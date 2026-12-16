"""cmd.media.job deliveries from the durable media-<host>-<env> (contracts/README.md, Timeline: media jobs), one at a
time, in a worker beside the runs and model jobs: ffmpeg on the CPU or the media engine, no model, no GPU, never a
weight holder.

- invalid → copied to dlq.<subject> and `term`; cancel key `<job_id>` already written → cancelled;
- else `running` → each input downloaded once into a 0700 temp dir under a name the runner makes (in<n>.<ext>),
  probed and refused (input) when it is not the kind the command says → export: the plan's copy re-checked against
  `expect` (any fact differs: conform_args), the placeholders substituted and the argument list checked (invalid),
  ffmpeg in its own process group with progress from `-progress pipe:1`, the output verified, poster (a tenth in)
  and last frame written; frame: that exact frame as a PNG (each with its thumbnail, API 1.48); thumbs: each input's
  thumbnail (README, Thumbnails); mux (API 1.79, README Music and sound: Save with the video): the video's picture
  copied with the audio as its AAC stereo sound fitted to the picture's length, poster at frame 0 and the last frame;
  bake (API 1.82, README Magic: Send to Timeline): an export's conform with studio's own graph, bake.mp4 and its pictures;
  facts (API 1.104, README Take facts): each video or audio take's facts and a video's frame grid; audio (API 1.131,
  README Audio downloads): one audio take as audio.mp3 (320 kbps CBR) or audio.wav (16-bit PCM); mix (API 1.149,
  README Mixer: render): studio's graphs of a mix, its master's reference match and loudness passes, as WAVs
  → uploads under output_prefix → one terminal status →
  ack (after the status is acked). The temp dir is removed on every path. A redelivery starts over."""

import asyncio
import contextlib
import hashlib
import json
import logging
import math
import os
import shutil
import signal
import tempfile
import time
import zipfile
from fractions import Fraction
from pathlib import Path

from PIL import Image

from config import ENV, HOST
from core import facts, images, media, mixmatch
from core.graph import Cancelled
from core.media import MediaError
from messaging import cancels
from messaging.delivery import dead_letter, decode, keep_alive
from messaging.models import ModelEvents

log = logging.getLogger("media")

DURABLE = f"media-{HOST}-{ENV}"
SUBJECT = f"cmd.media.{HOST}.{ENV}"
ACK_WAIT = 60  # seconds
WIP = 10  # seconds between +WIP
PROGRESS = 2.0  # seconds: progress at most this often, and only when the frame count moved (a stall goes silent)
POLL = 0.25  # seconds between looks at ffmpeg and the cancel flag
KILL_AFTER = 10.0  # seconds from SIGTERM to SIGKILL
LIMIT = 8 << 30  # bytes: the largest input
BUDGET = 32 << 30  # bytes: every input of one job together
RESERVE = 2 << 30  # bytes: the disk space a download never takes
DEADLINE_BASE, DEADLINE_PER_FRAME, DEADLINE_MAX = (
    600.0,
    1.0,
    6 * 3600.0,
)  # seconds: how long ffmpeg may run
RATE = 48000  # Hz: the stretch job works at this rate
IMAGE_EXT = {"png": "png", "mjpeg": "jpg", "webp": "webp", "bmp": "bmp", "tiff": "tif"}


class MediaEvents(ModelEvents):
    KIND = "media"


class _Quiet:
    """No progress events (an audio job has no frames to count)."""

    async def publish(self, *_a, **_k) -> None:
        return None


class MediaJobs:
    """Runs this runner's media jobs with `encoders` (the hosts key's media.encoders, preferred first)."""

    def __init__(self, *, js, cancels_kv, store, encoders: list[str]) -> None:
        self.js, self.cancels_kv, self.store, self.encoders = js, cancels_kv, store, encoders
        self.job: str | None = None

    async def handle(self, msg) -> None:
        cmd, errs = decode(msg, "cmd.media.job", "media job")
        if errs:
            await dead_letter(self.js, msg, errs)
            return
        meta = getattr(msg, "metadata", None)
        events = MediaEvents(self.js, cmd, getattr(meta, "num_delivered", None) or 1)
        job_id, data = cmd["job_id"], cmd["data"]
        self.job, cancel = job_id, asyncio.Event()
        beat = asyncio.create_task(keep_alive(msg, WIP))
        tmp = Path(tempfile.mkdtemp(prefix="media-"))  # 0700
        stop = failure = result = None
        extra: dict = {}
        try:
            if await cancels.requested(self.cancels_kv, job_id):
                status = "cancelled"
            else:
                stop = await cancels.watch(self.cancels_kv, job_id, cancel.set)
                if data["kind"] == "export":
                    planned = "copy" if data["export"]["mode"] == "copy" else self.encoder(data["export"])
                    await events.publish("status", {"status": "running", "encoder": planned})
                    result, encoder = await self.export(data, events, tmp, cancel)
                    extra = {"encoder": encoder}
                elif data["kind"] == "bake":  # API 1.82: an export's conform with studio's own graph
                    await events.publish("status", {"status": "running", "encoder": self.encoder(data["bake"])})
                    result, encoder = await self.export(data, events, tmp, cancel, "bake")
                    extra = {"encoder": encoder}
                elif data["kind"] == "mux":
                    await events.publish("status", {"status": "running", "encoder": "copy"})
                    result = await self.mux(data, events, tmp, cancel)
                    extra = {"encoder": "copy"}
                else:
                    await events.publish("status", {"status": "running"})
                    job = {"thumbs": self.thumbs, "facts": self.facts, "audio": self.audio, "mix": self.mix,
                           "stretch": self.stretch}.get(data["kind"], self.frame)  # fmt: skip
                    result = await (
                        job(data, events, tmp, cancel) if job in (self.mix, self.stretch) else job(data, tmp, cancel)
                    )
                status = "succeeded"
        except Cancelled:
            status = "cancelled"
        except MediaError as e:
            status, failure = "failed", e
        except Exception as e:
            log.exception("media job %s failed", job_id)
            status, failure = (
                "failed",
                MediaError("internal", f"the runner failed ({type(e).__name__})"),
            )
        finally:
            beat.cancel()
            if stop:
                with contextlib.suppress(Exception):
                    await stop()
            shutil.rmtree(tmp, ignore_errors=True)
            self.job = None
        log.info("media job %s: %s%s", job_id, status, f" ({failure.cls}: {failure})" if failure else "")
        body: dict = {"status": status}
        if failure is not None:
            body["failure"] = {"class": failure.cls, "detail": str(failure) or failure.cls}
        if status == "succeeded":
            body |= extra | {"result": result}
        try:
            await events.publish("status", body)
            await msg.ack_sync()
        except Exception:  # not acked: redelivered after ACK_WAIT, and the job runs again
            log.exception("media job %s: could not report %s", job_id, status)

    async def _fetch(
        self, inputs: list[dict], tmp: Path, cancel: asyncio.Event, done=None
    ) -> tuple[list[Path], list[dict]]:
        """Each input downloaded once (at most LIMIT each, BUDGET in all, never into the disk's last RESERVE; a cancel
        stops it between and during downloads), probed, checked against its kind and named in<n>.<ext> by its
        content; `done(n)` after each."""
        paths, infos, total = [], [], 0
        for n, it in enumerate(inputs):
            if cancel.is_set():
                raise Cancelled
            raw = tmp / f"in{n}"
            free = shutil.disk_usage(tmp).free - RESERVE
            limit = min(LIMIT, BUDGET - total, free)
            if limit < 1:
                raise MediaError(
                    "input",
                    f"no room for input {n} (inputs over {BUDGET >> 30} GB or the disk full)",
                )
            got = await self.store.download(it["key"], raw, limit, stop=cancel.is_set)
            if cancel.is_set():
                raise Cancelled
            if got is None:
                raise MediaError("input", f"input {n} is missing")
            if got[0] > limit:
                why = f"larger than {LIMIT >> 30} GB" if limit == LIMIT else "past the job's room on disk"
                raise MediaError("input", f"input {n} is {why}")
            total += got[0]
            info = await asyncio.to_thread(media.probe, raw)
            media.check_kind(info, it["kind"])
            ext = info["container"] if it["kind"] in ("video", "audio") else IMAGE_EXT[info["video"]["codec_name"]]
            paths.append(raw.rename(tmp / f"in{n}.{ext}"))
            infos.append(info)
            if done:
                await done(n)
        return paths, infos

    async def _upload(self, key: str, path: Path, content_type: str, cancel: asyncio.Event) -> tuple[int, str]:
        """The rendered file at `path` to `key`: the store retries a transient failure for about 2 min (alpha.11 row
        7, alpha.18 row 4) — the upload alone, never the render; the verified output stays on disk until it lands. A
        cancel while it waits ends it (Cancelled)."""
        if cancel.is_set():
            raise Cancelled
        try:
            return await self.store.upload(key, path, content_type, stop=cancel.is_set)
        except Exception as e:
            if cancel.is_set():
                raise Cancelled from None
            raise MediaError("internal", f"could not save the file ({type(e).__name__})") from e

    async def export(
        self,
        data: dict,
        events: MediaEvents,
        tmp: Path,
        cancel: asyncio.Event,
        name: str = "export",
    ):
        """An export, or (API 1.82, `name` bake) a bake: the same conform, verify and pictures, named <name>.*."""
        ex = data[name]
        last = [time.monotonic()]

        async def fetched(
            _n: int,
        ) -> None:  # a download is progress too: frames 0 until ffmpeg runs
            if time.monotonic() - last[0] >= PROGRESS:
                await events.publish("progress", {"frames": 0, "total": ex["frames"]})
                last[0] = time.monotonic()

        paths, infos = await self._fetch(data["inputs"], tmp, cancel, fetched)
        mode, args, reason, listfile = ex.get("mode", "conform"), ex["args"], None, None
        if mode == "copy":
            for e in ex["expect"]:
                if e["input"] >= len(infos):
                    raise MediaError("invalid", f"expect names input {e['input']}, which is not an input")
                got = infos[e["input"]]["stream"] or {}
                if diff := next((k for k, v in e["stream"].items() if got.get(k) != v), None):
                    mode, args = "conform", ex["conform_args"]
                    reason = f"clip input {e['input']}: {diff} differs"
                    break
            if mode == "copy":
                if any(i >= len(paths) for i in ex["concat"]):
                    raise MediaError("invalid", "concat names an index that is not an input")
                listfile = tmp / "list.txt"
                listfile.write_text(media.concat_list([paths[i] for i in ex["concat"]],
                                                      [(infos[i]["video"] or {}).get("duration") for i in ex["concat"]]))  # fmt: skip
        chosen = self.encoder(ex)
        encoder = "copy" if mode == "copy" else chosen
        # API 1.142: H.264 and HEVC may be mov too
        ext = ex.get("container") or ("mov" if ex.get("video_codec") == "prores" else "mp4")
        mime = "video/quicktime" if ext == "mov" else "video/mp4"
        out = tmp / f"{name}.{ext}"
        argv = media.build(args, paths, out=out, listfile=listfile,
                           venc_args=media.venc(chosen, ex["video_bitrate"]))  # fmt: skip
        await self._ffmpeg(argv, ex["frames"], events, cancel, tmp)
        if cancel.is_set():
            raise Cancelled
        info = await asyncio.to_thread(self.verify, out, ex)
        v, frames, target = info["video"], info["frames"], ex["target"]
        prefix = data["output_prefix"]
        pictures = {}
        job = name
        for pic, index in (("poster", frames // 10), ("last", frames - 1)):
            png = tmp / f"{pic}.png"
            try:
                await asyncio.to_thread(media.frame_png, out, index, png)
            except MediaError as e:  # the output, not an input, lacks the frame
                raise MediaError("verify", str(e)) from None
            key = f"{prefix}{job}.{pic}.png"
            body = png.read_bytes()
            if pic == "poster":  # API 1.48: its thumbnail first, export.thumb.webp
                thumb = await self._thumb(body, f"{prefix}{job}.thumb.webp")
            await self.store.put(key, body, "image/png")
            pictures[pic] = {
                "key": key,
                "width": v["width"],
                "height": v["height"],
                "bytes": len(body),
            }
        key = f"{prefix}{job}.{ext}"
        size, etag = await self._upload(key, out, mime, cancel)
        fps = float(Fraction(target["rate"]))
        video = {"duration_s": frames / fps, "fps": fps, "frames": frames, "has_audio": info["audio"] is not None,
                 **pictures, "stream": info["stream"]}  # fmt: skip
        result = {"key": key, "width": v["width"], "height": v["height"], "bytes": size, "etag": etag,
                  "video": video} | ({"thumb": thumb} if thumb else {}) | ({"mode": mode} if name == "export" else {})  # fmt: skip
        if reason:
            result["reason"] = reason
        return result, encoder

    def encoder(self, ex: dict) -> str:
        """This env's first encoder of the export's `video_codec` (API 1.140; absent: h264). MediaError invalid when it
        has none (studio sends a codec only to an env that lists one of its encoders)."""
        codec = ex.get("video_codec", "h264")
        if (e := media.encoder_for(self.encoders, codec)) is None:
            raise MediaError("invalid", f"this host cannot encode {codec}")
        return e

    async def mux(self, data: dict, events: MediaEvents, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.79: inputs[0]'s picture copied with inputs[1] as its only sound (core.media.mux's arguments, here on
        files with progress and cancel), mux.mp4 with mux.poster.png (frame 0) and mux.last.png."""
        (video, sound), (vinfo, _) = await self._fetch(data["inputs"][:2], tmp, cancel)
        total = vinfo["frames"]
        if total < 1:
            raise MediaError("input", "the video has no frames")
        out = tmp / "mux.mp4"
        argv = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-progress", "pipe:1", "-nostats",
                "-protocol_whitelist", "file", "-i", str(video), "-protocol_whitelist", "file", "-i", str(sound),
                "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-af", "apad", "-c:a", "aac", "-ar", "48000",
                "-ac", "2", "-shortest", "-movflags", "+faststart", "-f", "mp4", str(out)]  # fmt: skip
        await self._ffmpeg(argv, total, events, cancel, tmp)
        if cancel.is_set():
            raise Cancelled
        try:
            info = await asyncio.to_thread(media.probe, out) if out.is_file() else None
        except MediaError:
            info = None
        if info is None or info["video"] is None or info["audio"] is None:
            raise MediaError("verify", "the output has no picture or no sound")
        v, frames = info["video"], info["frames"]
        if abs(frames - total) > 1:
            raise MediaError("verify", f"the output has {frames} frames, not {total}")
        prefix, pictures = data["output_prefix"], {}
        for name, index in (("poster", 0), ("last", frames - 1)):
            png = tmp / f"{name}.png"
            try:
                await asyncio.to_thread(media.frame_png, out, index, png)
            except MediaError as e:
                raise MediaError("verify", str(e)) from None
            key, body = f"{prefix}mux.{name}.png", png.read_bytes()
            await self.store.put(key, body, "image/png")
            pictures[name] = {
                "key": key,
                "width": v["width"],
                "height": v["height"],
                "bytes": len(body),
            }
        key = f"{prefix}mux.mp4"
        size, etag = await self._upload(key, out, "video/mp4", cancel)
        fps = float(Fraction(v.get("r_frame_rate", "0/1")))
        if fps <= 0:
            raise MediaError("verify", "the output has no frame rate")
        video = {"duration_s": frames / fps, "fps": fps, "frames": frames, "has_audio": True, **pictures,
                 "stream": info["stream"]}  # fmt: skip
        return {
            "key": key,
            "width": v["width"],
            "height": v["height"],
            "bytes": size,
            "etag": etag,
            "video": video,
        }

    @staticmethod
    def verify(out: Path, ex: dict) -> dict:
        """The output's probe when it has the target's size, frame rate and sample rate and is within one frame
        of `frames`, else MediaError verify."""
        if not out.is_file():
            raise MediaError("verify", "ffmpeg wrote no output")
        try:
            info = media.probe(out)
        except MediaError:
            raise MediaError("verify", "the output cannot be read") from None
        v, a, t = info["video"], info["audio"], ex["target"]
        if v is None or (v["width"], v["height"]) != (t["width"], t["height"]):
            raise MediaError("verify", f"the output is not {t['width']}x{t['height']}")
        if Fraction(v.get("r_frame_rate", "0/1")) != Fraction(t["rate"]):
            raise MediaError("verify", f"the output's frame rate {v.get('r_frame_rate')} is not {t['rate']}")
        if a is None or int(a.get("sample_rate", 0)) != t["sample_rate"]:
            raise MediaError("verify", f"the output's sound is not {t['sample_rate']} Hz")
        if abs(info["frames"] - ex["frames"]) > 1:
            raise MediaError("verify", f"the output has {info['frames']} frames, not {ex['frames']}")
        return info

    async def _ffmpeg(
        self, argv: list[str], total: int, events, cancel: asyncio.Event, tmp: Path, at: tuple[int, int] | None = None
    ) -> str:
        """ffmpeg in its own process group (a list, never a shell), progress from its `frame=N` lines only when the
        count moved (`at` (done, of), API 1.163 a mix's passes: done + the seconds of its `out_time_us=` lines of of); a cancel stops the group (SIGTERM, KILL_AFTER, SIGKILL) and raises Cancelled; past its deadline
        (DEADLINE_BASE + DEADLINE_PER_FRAME × total, at most DEADLINE_MAX) it is stopped: MediaError ffmpeg; a
        non-zero exit is MediaError ffmpeg with its last error line. Its stderr's last 64 KB is answered."""
        proc = await asyncio.create_subprocess_exec(
            media.FFMPEG, *argv, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, cwd=tmp, start_new_session=True,
        )  # fmt: skip
        state = {"frames": at[0] if at else 0}
        err = bytearray()
        key, scale = (b"out_time_us=", 1_000_000) if at else (b"frame=", 1)

        async def read_progress() -> None:
            async for line in proc.stdout:
                if line.startswith(key):
                    with contextlib.suppress(ValueError):  # out_time_us=N/A before the first packet
                        state["frames"] = (at[0] if at else 0) + int(line[len(key) :].strip()) // scale

        async def read_err() -> None:
            while chunk := await proc.stderr.read(1 << 14):
                err.extend(chunk)
                del err[: max(0, len(err) - (1 << 16))]

        readers = asyncio.gather(read_progress(), read_err())
        waiter = asyncio.create_task(proc.wait())
        start = last = time.monotonic()
        deadline = start + min(DEADLINE_BASE + DEADLINE_PER_FRAME * total, DEADLINE_MAX)
        sent = at[0] if at else None  # a mix's next pass starts where the last one was sent
        try:
            while not waiter.done():
                await asyncio.wait({waiter}, timeout=POLL)
                if cancel.is_set():
                    await self._stop(proc, waiter)
                    raise Cancelled
                n, now = state["frames"], time.monotonic()
                if now > deadline:
                    await self._stop(proc, waiter)
                    raise MediaError("ffmpeg", f"timed out after {round(now - start)} s at frame {n} of {total}")
                if n != sent and now - last >= PROGRESS:
                    of = at[1] if at else total
                    d = {"frames": min(n, of), "total": of}
                    if 0 < n < of and not at:
                        d["eta_s"] = round((now - start) / n * (of - n), 1)
                    await events.publish("progress", d)
                    sent, last = n, now
            await readers
        finally:
            if proc.returncode is None:  # cancelled from outside (shutdown) or a publish failed
                await self._stop(proc, waiter)
            readers.cancel()
        if proc.returncode:
            raise MediaError("ffmpeg", media.last_line(err.decode(errors="replace")))
        if not at and sent != total:  # alpha.18 row 4: every frame written, so the job reads Saving, not a stale count
            await events.publish("progress", {"frames": total, "total": total})
        return err.decode(errors="replace")

    @staticmethod
    async def _stop(proc, waiter) -> None:
        for sig, wait in ((signal.SIGTERM, KILL_AFTER), (signal.SIGKILL, None)):
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, sig)
            done, _ = await asyncio.wait({waiter}, timeout=wait)
            if done:
                return

    async def audio(self, data: dict, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.131 (README, Audio downloads): the input's first sound as audio.mp3 (libmp3lame, 320 kbps CBR) or
        audio.wav (16-bit PCM), its sample rate and channels kept, no picture or tags."""
        (src,), _ = await self._fetch(data["inputs"][:1], tmp, cancel)
        fmt = data["audio"]["format"]
        out = tmp / f"audio.{fmt}"
        codec = ["-c:a", "libmp3lame", "-b:a", "320k"] if fmt == "mp3" else ["-c:a", "pcm_s16le"]
        argv = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i", str(src),
                "-map", "0:a:0", "-vn", "-map_metadata", "-1", *codec, "-f", fmt, str(out)]  # fmt: skip
        try:
            await self._ffmpeg(argv, 1, _Quiet(), cancel, tmp)
        except MediaError as e:
            if fmt == "mp3" and "libmp3lame" in str(e):
                raise MediaError("ffmpeg", "this ffmpeg cannot write MP3") from None
            raise
        if cancel.is_set():
            raise Cancelled
        try:
            info = await asyncio.to_thread(media.probe, out) if out.is_file() else None
        except MediaError:
            info = None
        if info is None or info["audio"] is None:
            raise MediaError("verify", "the output has no sound")
        key = f"{data['output_prefix']}audio.{fmt}"
        size, etag = await self._upload(key, out, "audio/mpeg" if fmt == "mp3" else "audio/wav", cancel)
        return {"key": key, "bytes": size, "etag": etag}

    async def stretch(self, data: dict, events: MediaEvents, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.174 (README, Mixer: stretch): the input decoded to 48 kHz float (channels kept, over 2 downmixed to
        stereo), pedalboard's time_stretch (Rubber Band R3, high quality; its factor shortens, so 1/ratio), cut or
        padded to round(n × ratio) samples, written as stretch.flac 24-bit. Progress: 3 steps (decode, stretch, write)."""
        (src,), (info,) = await self._fetch(data["inputs"][:1], tmp, cancel)
        st, wav, out = data["stretch"], tmp / "in.wav", tmp / "stretch.flac"
        channels = min(int((info["audio"] or {}).get("channels") or 2), 2)
        argv = ["-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i", str(src),
                "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-ar", str(RATE), "-ac", str(channels),
                "-c:a", "pcm_f32le", "-f", "wav", str(wav)]  # fmt: skip
        await self._ffmpeg(argv, 1, _Quiet(), cancel, tmp)
        step = 0

        async def done() -> None:
            nonlocal step
            step += 1
            if cancel.is_set():
                raise Cancelled
            await events.publish("progress", {"frames": step, "total": 3})

        await done()
        await asyncio.to_thread(_stretch, wav, out, st)  # a failure: handle() reports internal
        await done()
        await done()
        key = f"{data['output_prefix']}stretch.flac"
        size, etag = await self._upload(key, out, "audio/flac", cancel)
        probed = await asyncio.to_thread(media.probe, out)
        return {"key": key, "bytes": size, "etag": etag, "seconds": round(probed["seconds"], 3)}

    async def frame(self, data: dict, tmp: Path, cancel: asyncio.Event) -> dict:
        paths, infos = await self._fetch(data["inputs"][:1], tmp, cancel)
        index, frames = data["frame"]["index"], infos[0]["frames"]
        if index >= frames:
            raise MediaError("input", f"the video has {frames} frames, no frame {index}")
        png = tmp / "frame.png"
        await asyncio.to_thread(media.frame_png, paths[0], index, png)
        body = png.read_bytes()
        with Image.open(png) as im:
            w, h = im.size
        key = f"{data['output_prefix']}frame.png"
        thumb = await self._thumb(body, f"{data['output_prefix']}frame.thumb.webp")  # API 1.48
        await self.store.put(key, body, "image/png")
        return {
            "key": key,
            "width": w,
            "height": h,
            "bytes": len(body),
            "etag": hashlib.md5(body).hexdigest(),
        } | ({"thumb": thumb} if thumb else {})

    async def _thumb(self, body: bytes, key: str) -> dict | None:
        """The thumbnail of the image file `body` written at `key` (README, Thumbnails), or None when it needs none."""
        made = await asyncio.to_thread(images.thumb_of, body)
        if made is None:
            return None
        webp, w, h = made
        await self.store.put(key, webp, "image/webp")
        return {"key": key, "width": w, "height": h, "bytes": len(webp)}

    async def thumbs(self, data: dict, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.48, kind thumbs (README, Thumbnails): each input's thumbnail at <output_prefix><i>.webp, or `skip`
        when it needs none, or `error` when it cannot be read (the job goes on). Only PIL: no download to disk."""
        prefix, out = data["output_prefix"], []
        keys = {it["key"] for it in data["inputs"]}
        for i, it in enumerate(data["inputs"]):
            if cancel.is_set():
                raise Cancelled
            key = f"{prefix}{i}.webp"
            body = await self.store.get(it["key"], images.MAX_BYTES)
            if key in keys:  # never overwrite an input
                out.append({"index": i, "error": f"input {i} is an output key"})
            elif body is None:
                out.append({"index": i, "error": f"input {i} is missing"})
            elif len(body) > images.MAX_BYTES:
                out.append({"index": i, "error": f"input {i} is larger than {images.MAX_BYTES >> 20} MB"})
            else:
                try:
                    made = await self._thumb(body, key)
                except ValueError as e:
                    out.append({"index": i, "error": f"input {i}: {e}"[:300]})
                    continue
                out.append({"index": i} | (made or {"skip": True}))
        return {"thumbs": out}

    async def facts(self, data: dict, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.104, kind facts (README, Take facts): each video or audio input's facts, and a video's frame grid at
        <output_prefix><i>.jpg; `error` when it cannot be read (the job goes on)."""
        out = []
        for i, it in enumerate(data["inputs"]):
            work = tmp / str(i)
            work.mkdir()
            try:
                paths, infos = await self._fetch([it], work, cancel)
                got = {"index": i, "facts": await asyncio.to_thread(facts.facts, paths[0], infos[0])}
                if it["kind"] == "video":
                    jpg, w, h, at = await asyncio.to_thread(facts.grid, paths[0], infos[0])
                    key = f"{data['output_prefix']}{i}.jpg"
                    await self.store.put(key, jpg, "image/jpeg")
                    got |= {"key": key, "width": w, "height": h, "bytes": len(jpg), "at": at}
                out.append(got)
            except MediaError as e:
                why = str(e).replace("input 0", f"input {i}", 1)  # _fetch names its one input 0
                out.append({"index": i, "error": (why if why.startswith("input") else f"input {i}: {why}")[:300]})
            finally:
                shutil.rmtree(work, ignore_errors=True)
        return {"facts": out}

    async def mix(self, data: dict, events: MediaEvents, tmp: Path, cancel: asyncio.Event) -> dict:
        """API 1.149 (README, Mixer: render): each of studio's outputs rendered to a 48 kHz stereo WAV; a master's
        `{match}` filled from the reference match (core.mixmatch on a first pass with it and `{loudness}` as anull)
        and its `{loudness}` from a measuring pass (loudnorm's integrated loudness at that point): the gain to the
        target (the reference's own loudness when the target is null). mix and master: mix.wav; stems: stems.zip of
        <name>.wav; send: <i>.wav each. API 1.163: progress in seconds rendered over every pass."""
        mx = data["mix"]
        paths, _ = await self._fetch(data["inputs"], tmp, cancel)
        budget = max(1, round(mx["seconds"]))  # ffmpeg's deadline: DEADLINE_BASE + a second per second of the mix
        prefix, mode = data["output_prefix"], mx["mode"]
        done, of = 0, budget * sum(map(_passes(mx), mx["outputs"]))

        async def render(args: list[str], out: Path, fill: dict[str, str], loglevel: str = "error") -> str:
            nonlocal done
            args = [a if a.startswith("{") else _fill(a, fill) for a in args]
            if loglevel != "error":
                args = [loglevel if i and args[i - 1] == "-loglevel" else a for i, a in enumerate(args)]
            if "-progress" not in args:  # the runner's own: studio's mix graphs carry none
                args = ["-progress", "pipe:1", *args]
            argv = media.build(args, paths, out=out, venc_args=[], listfile=None)
            err = await self._ffmpeg(argv, budget, events, cancel, tmp, at=(done, of))
            if cancel.is_set():
                raise Cancelled
            done += budget
            return err

        files = []
        for i, o in enumerate(mx["outputs"]):
            graph = next((a for a in o["args"] if "{match}" in a or "{loudness}" in a), "")
            fill = {"{match}": "anull", "{loudness}": "anull"}
            target = (mx.get("loudness") or {}).get("lufs")
            if "{match}" in graph and (m := mx.get("match")):
                pre, ref = tmp / "pre.wav", paths[m["reference"]]
                await render(o["args"], pre, fill)
                fill["{match}"] = await asyncio.to_thread(mixmatch.filters, pre, ref, m["strength"])
                if target is None:
                    target = await asyncio.to_thread(facts.loudness, ref)
                pre.unlink(missing_ok=True)
            if "{loudness}" in graph and target is not None:
                # loudnorm outputs 192 kHz; back to 48 kHz so the graph's sample-count trim measures the whole mix
                fill["{loudness}"] = (
                    f"loudnorm=I={target:g}:TP=-1:LRA=50:print_format=json,aresample={mx['sample_rate']}"
                )
                err = await render(o["args"], tmp / "pass.wav", fill, "info")
                measured = _measured(err)
                fill["{loudness}"] = f"volume={round(target - measured, 2):g}dB" if measured is not None else "anull"
            out = tmp / f"{i}.wav"
            await render(o["args"], out, fill)
            info = await asyncio.to_thread(media.probe, out) if out.is_file() else None
            a = (info or {}).get("audio")
            if a is None or int(a.get("sample_rate", 0)) != mx["sample_rate"] or a.get("channels") != 2:
                raise MediaError("verify", f"output {o['name']} is not a {mx['sample_rate']} Hz stereo WAV")
            if abs(info["seconds"] - mx["seconds"]) > 0.05:
                raise MediaError("verify", f"output {o['name']} is {info['seconds']:.2f} s, not {mx['seconds']:g} s")
            files.append((o["name"], out, info["seconds"]))
        if mode in ("mix", "master"):
            key = f"{prefix}mix.wav"
            size, etag = await self._upload(key, files[0][1], "audio/wav", cancel)
            return {"key": key, "bytes": size, "etag": etag, "seconds": round(files[0][2], 3)}
        if mode == "stems":
            zipped = tmp / "stems.zip"
            await asyncio.to_thread(_zip, zipped, [(f"{name}.wav", path) for name, path, _ in files])
            key = f"{prefix}stems.zip"
            size, etag = await self._upload(key, zipped, "application/zip", cancel)
            return {"key": key, "bytes": size, "etag": etag}
        stems = []
        for i, (_, path, seconds) in enumerate(files):
            key = f"{prefix}{i}.wav"
            size, etag = await self._upload(key, path, "audio/wav", cancel)
            stems.append({"index": i, "key": key, "bytes": size, "etag": etag, "seconds": round(seconds, 3)})
        return {"stems": stems}


def _stretch(src: Path, dest: Path, st: dict) -> None:
    """src (48 kHz float WAV) stretched, pitched and written to dest as 24-bit FLAC (blocking: in a thread)."""
    import numpy as np
    from pedalboard import time_stretch
    from pedalboard.io import AudioFile

    with AudioFile(str(src)) as f:
        x = f.read(f.frames)  # (channels, n)
    n = round(x.shape[1] * st["ratio"])
    y = time_stretch(x, RATE, stretch_factor=1 / st["ratio"], pitch_shift_in_semitones=st["semitones"],
                     high_quality=True, preserve_formants=st["formants"])  # fmt: skip
    y = y[:, :n] if y.shape[1] >= n else np.pad(y, ((0, 0), (0, n - y.shape[1])))
    with AudioFile(str(dest), "w", RATE, y.shape[0], bit_depth=24) as f:
        f.write(y)


def _passes(mx: dict):
    """An output's ffmpeg passes: a master's match pass (with a reference), its loudness pass (with a target, or the
    reference's), then the output."""
    target = (mx.get("loudness") or {}).get("lufs")

    def passes(o: dict) -> int:
        graph = next((a for a in o["args"] if "{match}" in a or "{loudness}" in a), "")
        match = "{match}" in graph and bool(mx.get("match"))
        return 1 + match + ("{loudness}" in graph and (target is not None or match))

    return passes


def _fill(arg: str, fill: dict[str, str]) -> str:
    for k, v in fill.items():
        arg = arg.replace(k, v)
    return arg


def _measured(stderr: str) -> float | None:
    """loudnorm's measured integrated loudness from its JSON on stderr; None for silence or none found."""
    try:
        text = stderr[stderr.rindex("{") : stderr.rindex("}") + 1]
        v = float(json.loads(text)["input_i"])
    except ValueError, KeyError:
        return None
    return v if math.isfinite(v) and v > -70 else None


def _zip(dest: Path, members: list[tuple[str, Path]]) -> None:
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_STORED) as z:  # WAV hardly compresses
        for name, path in members:
            z.write(path, name)
