"""Chunked renders (API 1.136, contracts/README.md "Code shots"): a clip made in chunks that are kept in the object
store under u/<owner_id>/code/<run_id>/chunks/<k>.mp4 (k from 1) with an index (`index.json`: the layout's
fingerprint and each chunk's SHA-256), so a later attempt of the same run renders only the chunks it lacks. Shared by
the code pack (a page drawn by browsers) and the fake echo/code. Every chunk is encoded with the same libx264
settings (X264), so the chunks join by stream copy.

Runs on the GPU thread or a thread of its own: the object store is reached through `ctx._call` (the run's loop)."""

import hashlib
import json
import logging
import math
import shutil
import subprocess
import threading
from pathlib import Path

from PIL import Image

import config
from core import media
from core.graph import RunError

MAX_CHUNKS = 64  # evt.run.progress chunk.of
INDEX = "index.json"
CHUNK_LIMIT = 4 << 30  # a 30 s 4K60 chunk is ~60 MB; anything near this is not ours
# the encoder's bit-rate cap, in bits per pixel per frame: about 5x a planned chunk (phase 0: a 30 s 4K60 chunk ~60 MB,
# 0.032), so a page drawing noise every frame writes at most ~12 GB for 20 min at 4K60, not 100+
MAX_BPP = 0.16
SPARE = 1 << 30  # free disk always left over

log = logging.getLogger(__name__)


def run_dir(ctx) -> Path:
    """The run's own folder under the runner's cache (its chunks, the joined clip the output node stores, the
    page); the folders of earlier runs go first. ponytail: one run at a time per env, so the last run's folder stays
    on disk until the next render (a 20 min 4K take is ~2.5 GB)."""
    root = config.CACHE / "code-runs"
    if root.is_dir():
        for old in root.iterdir():
            if old.name != ctx.run_id:
                shutil.rmtree(old, ignore_errors=True)
    out = root / (ctx.run_id or "run")
    out.mkdir(parents=True, exist_ok=True)
    return out


def plan(frames: int, fps: int, workers: int) -> list[range]:
    """The chunks' frame ranges: about `clamp(length ÷ workers, 2 s, 30 s)` each (plan 59 phase 0), so a short shot
    still uses every worker; the frames split evenly between them (never a 1-frame tail)."""
    seconds = min(30.0, max(2.0, frames / fps / max(1, workers)))
    count = max(1, round(frames / max(1, round(seconds * fps))))
    return [range(frames * i // count, frames * (i + 1) // count) for i in range(count)]


def max_kbps(w: int, h: int, fps: int) -> int:
    return math.ceil(w * h * fps * MAX_BPP / 1000)


def max_bytes(w: int, h: int, fps: int, frames: int) -> int:
    """The most a chunk of `frames` can weigh under the bit-rate cap (+10 % for the VBV buffer and the container)."""
    return int(max_kbps(w, h, fps) * 125 * frames / fps * 1.1) + (1 << 20)


def room(ctx, need: int, where: Path) -> None:
    """`need` bytes free on `where`'s disk, besides SPARE, or the run fails before writing them."""
    free = shutil.disk_usage(where).free
    if free < need + SPARE:
        raise RunError(f"{ctx.node}: Disk full: {(need + SPARE) / 2**30:.1f} GB needed, {free / 2**30:.1f} GB free")


def x264(fps: int, w: int, h: int) -> list[str]:
    """The encoder settings of every chunk (plan 59 phase 0: veryfast, 2 threads, closed GOP of 2 s), capped at
    MAX_BPP (a 2 s buffer). Sliced threads: frame threads under the cap code the same frames differently from run to
    run (alpha.11 row 17: Facetland, Blackout); sliced ones give the same bytes, about 1.5x the encode time.
    alpha.11 row 41: the SPS/PPS equal the ltx pack's (libx264 defaults, CRF 18: its PPS carries ref 3, init QP 18,
    chroma QP offset -2), so a code shot and an LTX shot of one size and fps join by stream copy (`parameter_sets`)."""
    rate = max_kbps(w, h, fps)
    return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", f"{rate}k", "-bufsize", f"{2 * rate}k",
            "-x264-params", "open-gop=0:sliced-threads=1:ref=3:chroma-qp-offset=-2", "-threads", "2",
            "-g", str(fps * 2), "-pix_fmt", "yuv420p", "-movflags", "+faststart"]  # fmt: skip


def jpeg_encoder(fps: int, w: int, h: int, out: Path) -> list[str]:
    """ffmpeg reading JPEG frames on stdin (a page's screenshots) into one chunk. A JPEG is full range BT.601 and
    `-pix_fmt yuv420p` alone kept it full range (yuvj420p, alpha.11 row 25: every export of a code take re-encoded on
    `pixel_format`): the filter converts it to limited range. alpha.11 row 41: as every model take (ffmpeg's rgb24 to
    yuv420p: limited range BT.601, untagged), so an export of code and model shots is a stream copy (`colour`): no
    colour tags and no SAR (a JPEG's 1:1 would add one to the SPS)."""
    return [media.FFMPEG or "ffmpeg", "-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(fps),
            "-i", "-", "-vf", TV, *x264(fps, w, h), str(out)]  # fmt: skip


TV = ("scale=in_range=pc:in_color_matrix=bt601:out_range=tv:out_color_matrix=bt601,format=yuv420p,"
      "setparams=range=unknown:color_primaries=unknown:color_trc=unknown:colorspace=unknown,setsar=0")  # fmt: skip


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    return h.hexdigest()


class Chunks:
    """One run's chunks: what a resumed attempt keeps, what is left, each finished chunk stored and reported."""

    def __init__(self, ctx, ranges: list[range], fps: int, fingerprint: str, tmp: Path):
        if len(ranges) > MAX_CHUNKS:
            raise RunError(f"{ctx.node}: {len(ranges)} chunks; at most {MAX_CHUNKS}")
        self.ctx, self.ranges, self.fps, self.fingerprint, self.tmp = ctx, ranges, fps, fingerprint, tmp
        self.prefix = f"u/{ctx.owner}/code/{ctx.run_id}/chunks/"
        self.frames = sum(len(r) for r in ranges)
        self.done: dict[int, dict] = {}  # k → {k, key, sha256}
        self.drawn = 0  # frames of chunks not done yet, drawn so far (progress)
        self.lock = threading.RLock()  # workers store and report from threads of their own

    def file(self, k: int) -> Path:
        return self.tmp / f"{k}.mp4"

    def resume(self) -> list[int]:
        """Keep each chunk the stored index lists for this fingerprint whose stored bytes still hash to it; the ks
        left to render, in order."""
        ctx = self.ctx
        raw = ctx._call(ctx.store.get(self.prefix + INDEX, 1 << 20))
        try:
            index = json.loads(raw) if raw else {}
        except ValueError:
            index = {}
        if index.get("fingerprint") == self.fingerprint:
            for entry in index.get("done", []):
                k = entry.get("k")
                if not isinstance(k, int) or not 1 <= k <= len(self.ranges) or entry.get("key") != self._key(k):
                    continue
                got = ctx._call(ctx.store.download(self._key(k), self.file(k), CHUNK_LIMIT))
                if got and got[1] == entry.get("sha256"):  # a changed chunk is drawn again
                    self.done[k] = {"k": k, "key": self._key(k), "sha256": got[1]}
                else:
                    self.file(k).unlink(missing_ok=True)
        return [k for k in range(1, len(self.ranges) + 1) if k not in self.done]

    def _key(self, k: int) -> str:
        return f"{self.prefix}{k}.mp4"

    def listed(self) -> list[dict]:
        with self.lock:
            return [self.done[k] for k in sorted(self.done)]

    def frames_done(self) -> int:
        with self.lock:
            return sum(len(self.ranges[k - 1]) for k in self.done) + self.drawn

    def progress(self, k: int) -> None:
        """Step = frames done of the shot; phase `render chunk k/K · n/frames`."""
        with self.lock:
            n = self.frames_done()
            self.ctx.progress(max(1, n), self.frames, f"render chunk {k}/{len(self.ranges)} · {n}/{self.frames}",
                              "render", chunk={"k": k, "of": len(self.ranges)}, chunks_done=self.listed())  # fmt: skip

    def store(self, k: int) -> None:
        """Chunk k is encoded at file(k): check its frames, store it, then the index, then report it."""
        ctx, path = self.ctx, self.file(k)
        try:
            got = media.probe(path)["frames"]
        except media.MediaError:
            got = 0
        if got != len(self.ranges[k - 1]):
            raise RunError(f"{ctx.node}: Chunk {k} failed: {got} of {len(self.ranges[k - 1])} frames")
        digest = sha256(path)
        ctx._call(ctx.store.upload(self._key(k), path, "video/mp4"))
        with self.lock:  # one index write at a time, each listing every chunk stored so far
            self.done[k] = {"k": k, "key": self._key(k), "sha256": digest}
            index = {"fingerprint": self.fingerprint, "done": self.listed()}
            ctx._call(ctx.store.put(self.prefix + INDEX, json.dumps(index).encode(), "application/json"))
            self.progress(k)

    def drop(self) -> None:
        """The whole chunks/ folder deleted once the shot is joined (the take keeps the only copy): every k up to
        MAX_CHUNKS, so an earlier attempt's higher chunks go too; best effort: a host whose store key may not delete
        leaves them (logged; studio's code sweep deletes a succeeded run's chunks/ later)."""
        try:
            keys = [self._key(k) for k in range(1, MAX_CHUNKS + 1)] + [self.prefix + INDEX]
            self.ctx._call(self.ctx.store.delete(keys))
        except Exception as e:  # noqa: BLE001 - never fails a joined shot
            log.warning("code chunks of run %s left in the store: %s", self.ctx.run_id, e)

    def join(self, out: Path) -> Path:
        """Every chunk joined by stream copy into `out`, its frame count checked."""
        if len(self.done) != len(self.ranges):
            raise RunError(f"{self.ctx.node}: {len(self.ranges) - len(self.done)} chunks missing")
        if len(self.ranges) == 1:
            self.file(1).replace(out)
        else:
            room(self.ctx, sum(self.file(k).stat().st_size for k in self.done), self.tmp)
            (self.tmp / "chunks.txt").write_text("".join(f"file '{self.file(k)}'\n" for k in sorted(self.done)))
            r = subprocess.run([media.FFMPEG or "ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i",
                                str(self.tmp / "chunks.txt"), "-c", "copy", "-movflags", "+faststart", str(out)],
                               capture_output=True, text=True, check=False, timeout=600)  # fmt: skip
            if r.returncode:
                raise RunError(f"{self.ctx.node}: joining the chunks failed: {media.last_line(r.stderr)}")
        if (got := media.probe(out)["frames"]) != self.frames:
            raise RunError(f"{self.ctx.node}: the joined clip has {got} of {self.frames} frames")
        return out


RATE = 48000  # the shot's sound
CUE_GAP = 0.12  # a cue this soon after the last one of its type is skipped (s)
FX_GAIN = 0.5  # effects at half the music's level
FX_FADE = 0.05  # each effect's last seconds faded out
MUSIC_FADE = 1.5  # the music's fade-out at the shot's end when it is cut or looped
MAX_CUES = 300  # cues mixed in all (the manifest holds up to 2000): 1000 took 68 s to mix on an M5 Pro


def cue_effects(rows: list, events: list, scale: float = 1.0) -> list[tuple[bytes, list[float]]]:
    """Plan 59 phase 6: each `effects` row ({audio: {data}, type}) with the times of the page's cues of its type
    (manifest `events`, scaled to the shot's length); rows no cue names are left out."""
    out = []
    for row in rows:
        times = [float(e["t"]) * scale for e in events if e.get("type") == row.get("type")]
        if times:
            out.append((row["audio"]["data"], times))
    return out


def cue_times(times: list[float], seconds: float) -> list[float]:
    """An effect's cues kept: inside the shot, in order, none within CUE_GAP of the last kept."""
    out: list[float] = []
    for t in sorted(times):
        if 0 <= t < seconds and (not out or t - out[-1] >= CUE_GAP):
            out.append(t)
    return out


def mux(
    video: Path,
    audio: bytes | None,
    seconds: float,
    tmp: Path,
    effects: list[tuple[bytes, list[float]]] = (),
    bed: Path | None = None,
) -> Path:
    """The sound under the clip (contracts/README.md, Code shots: sound), one ffmpeg graph: the music looped when
    shorter, cut when longer, faded out over its last MUSIC_FADE seconds unless it fits (silence without one); each effect at its
    cues (cue_times; its last FX_FADE faded, at FX_GAIN), mixed over it; limited to -1 dBFS; AAC 192k at 48 kHz; the
    picture copied. `bed` (alpha.11 row 20): a video input's own sound from 0 at its level, padded or cut to the
    length, the music at FX_GAIN over it and the effects at half that. A music or effect take that can't be read is left out (logged). Without
    music, effects or bed: the clip as it is. ponytail: a branch per cue (at most MAX_CUES), a mix of them all; a
    premixed track if long cue lists prove slow. The graph goes inline (-filter_complex): `-/filter_complex <file>` needs ffmpeg 7."""
    if not audio and not effects and not bed:
        return video
    out = tmp / "shot.music.mp4"
    extra = len(audio or b"") + sum(len(a) for a, _ in effects) + (bed.stat().st_size if bed else 0)
    if shutil.disk_usage(tmp).free < video.stat().st_size + extra + SPARE:
        raise RunError("music: Disk full")
    args, parts, mix = [media.FFMPEG or "ffmpeg", "-v", "error", "-y", "-i", str(video)], [], []
    norm = f"aresample={RATE},aformat=sample_fmts=fltp:channel_layouts=stereo"
    if audio:
        src = tmp / "music.in"
        src.write_bytes(audio)
        try:
            length = media.probe(src)["seconds"]
        except media.MediaError:
            log.warning("music: the audio take cannot be read: left out")
            audio = None
    if audio:
        if length < seconds:
            args += ["-stream_loop", "-1"]
        args += ["-i", str(src)]
        fade = (
            f",afade=t=out:st={max(0.0, seconds - MUSIC_FADE):.3f}:d={min(MUSIC_FADE, seconds):.3f}"
            if abs(length - seconds) > 0.05
            else ""
        )
        level = f",volume={FX_GAIN}" if bed else ""
        parts.append(f"[1:a]{norm},apad,atrim=0:{seconds:.3f}{level}{fade}[m]")
    else:
        parts.append(f"anullsrc=r={RATE}:cl=stereo,atrim=0:{seconds:.3f},aformat=sample_fmts=fltp[m]")
    mix.append("[m]")
    fx_gain = FX_GAIN * FX_GAIN if bed else FX_GAIN  # effects at half the music, which a bed halves too
    n, left = (2 if audio else 1), MAX_CUES  # the next input's index (video 0, music 1)
    if bed:
        args += ["-i", str(bed)]
        parts.append(f"[{n}:a]{norm},apad,atrim=0:{seconds:.3f}[b]")
        mix.append("[b]")
        n += 1
    for i, (data, times) in enumerate(effects):
        kept = cue_times(times, seconds)[:left]
        if not kept:
            continue
        src = tmp / f"fx{i}.in"
        src.write_bytes(data)
        try:
            d = media.probe(src)["seconds"]
        except media.MediaError:
            log.warning("sound: effect %d cannot be read: left out", i)
            continue
        left -= len(kept)
        args += ["-i", str(src)]
        split = "".join(f"[e{i}_{j}]" for j in range(len(kept)))
        fade = f",afade=t=out:st={max(0.0, d - FX_FADE):.3f}:d={min(FX_FADE, d):.3f}"
        parts.append(f"[{n}:a]{norm},volume={fx_gain}{fade},asplit={len(kept)}{split}")
        for j, t in enumerate(kept):
            parts.append(f"[e{i}_{j}]adelay={round(t * 1000)}:all=1[d{i}_{j}]")
            mix.append(f"[d{i}_{j}]")
        n += 1
    parts.append(f"{''.join(mix)}amix=inputs={len(mix)}:normalize=0:duration=first,alimiter=limit=0.891:level=false[a]")
    r = subprocess.run([*args, "-filter_complex", ";".join(parts), "-map", "0:v", "-map", "[a]", "-c:v",
                        "copy", "-c:a", "aac", "-b:a", "192k", "-ar", str(RATE), "-t", f"{seconds:.3f}", "-movflags",
                        "+faststart", str(out)], capture_output=True, text=True, check=False, timeout=1800)  # fmt: skip
    if r.returncode:
        raise RunError(f"music: muxing failed: {media.last_line(r.stderr)}")
    for f in [tmp / "music.in", *tmp.glob("fx*.in")]:
        f.unlink(missing_ok=True)
    return out


def video_value(shot: Path, chunks: Chunks) -> dict:
    """The Video value of the joined shot, kept on disk (`path`): its poster from the first chunk, its last frame
    from the last chunk (never decoding the whole clip), its stream facts."""
    info = media.probe(shot)
    first, last = chunks.file(1), chunks.file(len(chunks.ranges))
    if not first.exists():  # a one-chunk shot: the chunk became the shot
        first = last = shot
    media.frame_png(first, 0, chunks.tmp / "poster.png")
    media.frame_png(last, len(chunks.ranges[-1]) - 1 if last != shot else info["frames"] - 1, chunks.tmp / "last.png")
    with Image.open(chunks.tmp / "poster.png") as im:
        poster = im.copy()
    with Image.open(chunks.tmp / "last.png") as im:
        last_frame = im.copy()
    return {"path": str(shot), "poster": poster, "last": last_frame, "frames": info["frames"], "fps": chunks.fps,
            "has_audio": info["audio"] is not None, "stream": info["stream"]}  # fmt: skip
