"""ffmpeg on this host for media jobs (contracts/README.md, Timeline: media jobs) and video outputs: what it can do
(the hosts key's `media`), ffprobe's stream facts (defs videoStream), an exact frame as a PNG, the `{venc}`
arguments, and the check of studio's argument list (placeholders substituted, everything else refused). Calls are
blocking: callers run them in a thread."""

import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import wave
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

FFMPEG, FFPROBE = shutil.which("ffmpeg"), shutil.which("ffprobe")
# preferred first: the Mac's media engine, NVIDIA's (a cuda container whose GPU encodes), then software
H264 = ("h264_videotoolbox", "h264_nvenc", "libx264")
HEVC = ("hevc_videotoolbox", "hevc_nvenc", "libx265")  # API 1.140: export settings' HEVC and ProRes, after H.264
CODECS_OF = {"h264": H264, "hevc": HEVC, "prores": ("prores_ks",)}
NEEDS = ("xfade", "apad", "amix")  # filters the export graph uses


class MediaError(Exception):
    """A job failure (media and model jobs; core.download names it JobError) of class `cls` (media: input, invalid,
    ffmpeg, verify, internal; models: download.classify's); the text is one line without paths."""

    def __init__(self, cls: str, detail: str) -> None:
        super().__init__(detail[:500])
        self.cls = cls


def _out(*args: str) -> str:
    return subprocess.run(args, capture_output=True, text=True, check=False, timeout=30).stdout


def detect() -> dict | None:
    """{ffmpeg: version, encoders: [...], thumbs: true, facts: true, stretch: true with pedalboard} when ffmpeg >= 6 has xfade, apad, amix, aac and an H.264
    encoder, else None (this env runs no media jobs). Encoders as `usable` finds them, preferred first; `thumbs`
    (API 1.48): this runner also runs thumbs jobs; `facts` (API 1.104) facts jobs."""
    if not (FFMPEG and FFPROBE):
        return None
    m = re.search(r"version\s+n?(\d+(?:\.\d+)*)", _out(FFMPEG, "-hide_banner", "-version"))
    if not m or int(m.group(1).split(".")[0]) < 6:
        return None
    names = lambda text: {ln.split()[1] for ln in text.splitlines() if len(ln.split()) > 2}
    filters, encoders = (
        names(_out(FFMPEG, "-hide_banner", "-filters")),
        names(_out(FFMPEG, "-hide_banner", "-encoders")),
    )
    h264 = [e for e in H264 if e in encoders and usable(e)]
    if not h264 or "aac" not in encoders or not all(f in filters for f in NEEDS):
        return None
    more = [e for e in (*HEVC, "prores_ks") if e in encoders and usable(e)]
    return {"ffmpeg": m.group(1)[:40], "encoders": h264 + more, "thumbs": True, "facts": True} | stretch()


def stretch() -> dict:
    """API 1.174: {stretch: true} when pedalboard imports (the Rubber Band time_stretch), else {}."""
    try:
        import pedalboard  # noqa: F401
    except ImportError:
        return {}
    return {"stretch": True}


def encoder_for(encoders: list[str], codec: str) -> str | None:
    """The first of `encoders` (the env's order, preferred first) that makes `codec` (h264, hevc or prores)."""
    return next((e for e in encoders if e in CODECS_OF.get(codec, ())), None)


def usable(encoder: str) -> bool:
    """videotoolbox only on macOS; NVENC only when a tiny encode works (ffmpeg lists it wherever it was built in,
    GPU or not); libx264 always."""
    if encoder.endswith("_videotoolbox"):
        return sys.platform == "darwin"
    if encoder.endswith("_nvenc"):
        argv = [FFMPEG, "-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=s=256x256:d=0.2",
                *venc(encoder, 1_000_000), "-f", "null", "-"]  # fmt: skip
        return subprocess.run(argv, capture_output=True, check=False, timeout=30).returncode == 0
    return True


def venc(encoder: str, bitrate: int) -> list[str]:
    """`{venc}`: the video encoder arguments (README, Timeline: media jobs; HEVC and ProRes: Timeline: export
    settings). ProRes has no rate: `bitrate` is only studio's estimate."""
    b = str(bitrate)
    if encoder == "prores_ks":
        return ["-c:v", encoder, "-profile:v", "3", "-vendor", "apl0"]
    if encoder == "hevc_videotoolbox":
        return ["-c:v", encoder, "-profile:v", "main", "-allow_sw", "1", "-b:v", b, "-tag:v", "hvc1"]
    if encoder == "hevc_nvenc":
        return ["-c:v", encoder, "-preset", "p5", "-profile:v", "main", "-b:v", b, "-maxrate", b,
                "-bufsize", str(2 * bitrate), "-tag:v", "hvc1"]  # fmt: skip
    if encoder == "libx265":
        return ["-c:v", encoder, "-preset", "medium", "-b:v", b, "-maxrate", b, "-bufsize", str(2 * bitrate),
                "-tag:v", "hvc1"]  # fmt: skip
    if encoder == "h264_videotoolbox":
        return ["-c:v", encoder, "-profile:v", "high", "-allow_sw", "1", "-b:v", str(bitrate)]
    preset = "p5" if encoder == "h264_nvenc" else "medium"
    return ["-c:v", encoder if encoder == "h264_nvenc" else "libx264", "-preset", preset, "-profile:v", "high",
            "-b:v", str(bitrate), "-maxrate", str(bitrate), "-bufsize", str(2 * bitrate)]  # fmt: skip


def _null(v):
    return None if v in (None, "", "unknown", "0:1", "N/A") else v


def probe(path: Path) -> dict:
    """ffprobe of a file: {container, video (first video stream or None), audio (first audio or None), stream (the
    video's defs videoStream facts or None), frames (video packets counted), seconds (the file's length)}. MediaError input when unreadable."""
    r = subprocess.run([FFPROBE, "-v", "error", "-protocol_whitelist", "file", "-show_data_hash", "sha256", "-count_packets", "-show_format",
                        "-show_streams", "-of", "json", str(path)],
                       capture_output=True, text=True, check=False, timeout=300)  # fmt: skip
    try:
        d = json.loads(r.stdout) if r.returncode == 0 else None
    except ValueError:
        d = None
    if not d or "format" not in d:
        raise MediaError("input", "ffprobe cannot read the file")
    fmt = d["format"]
    first = fmt.get("format_name", "").split(",")[0]
    if first == "mov":  # one demuxer for both: the brand tells them apart
        first = "mov" if fmt.get("tags", {}).get("major_brand", "").strip() == "qt" else "mp4"
    pick = lambda t: next((s for s in d.get("streams", []) if s.get("codec_type") == t), None)
    v, a = pick("video"), pick("audio")
    stream = None
    if v is not None:
        h = v.get("extradata_hash", "")
        stream = {
            "container": first,
            "codec": v.get("codec_name", ""),
            "profile": v.get("profile", ""),
            "level": int(v.get("level", 0)),
            "pix_fmt": v.get("pix_fmt", ""),
            "width": v["width"],
            "height": v["height"],
            "sar": _null(v.get("sample_aspect_ratio")),
            "field_order": _null(v.get("field_order")),
            "frame_rate": v.get("r_frame_rate", "0/0"),
            "time_base": v.get("time_base", "0/0"),
            "color": {k: _null(v.get(f"color_{k}")) for k in ("range", "space", "primaries", "transfer")},
            "extradata_sha256": h.split(":")[1] if h.startswith("SHA256:") else hashlib.sha256(b"").hexdigest(),
        }
    frames = int(v.get("nb_read_packets", 0)) if v else 0
    seconds = float(fmt.get("duration") or 0)  # API 1.104: the file's real length (Take facts)
    return {"container": first, "video": v, "audio": a, "stream": stream, "frames": frames, "seconds": seconds}


IMAGE_CODECS = {"png", "mjpeg", "webp", "bmp", "tiff"}


def check_kind(info: dict, kind: str) -> None:
    """Refuse (input) a file that is not the media type the command says: a video = mp4/mov with a video stream
    that is not an image codec; an image = one still picture; (1.32) an audio = a WAV (1.38: or an mp3, an m4a; 1.160 a flac) with a
    sound and no picture."""
    v = info["video"]
    if kind == "audio":
        ok = v is None and info["audio"] is not None and info["container"] in ("wav", "mp3", "mp4", "flac")
    elif kind == "video":
        ok = v is not None and info["container"] in ("mp4", "mov") and v.get("codec_name") not in IMAGE_CODECS
    else:
        ok = v is not None and v.get("codec_name") in IMAGE_CODECS and info["frames"] <= 1
    if not ok:
        raise MediaError("input", f"an input is not a {kind}")


def frame_png(video: Path, index: int, dest: Path) -> None:
    """Frame `index` (from 0, in decode-output order, no frame dropped or duplicated) of `video` as an RGB PNG at
    its size. MediaError input when the video has no such frame."""
    # ponytail: select decodes up to the frame; seek to the keyframe before it if long exports make this slow
    r = subprocess.run([FFMPEG, "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-i", str(video), "-map", "0:v:0",
                        "-vf", f"select=eq(n\\,{index})", "-fps_mode", "passthrough", "-frames:v", "1",
                        "-pix_fmt", "rgb24", "-f", "image2", "-c:v", "png", str(dest)],
                       capture_output=True, text=True, check=False, timeout=600)  # fmt: skip
    if r.returncode:
        raise MediaError("ffmpeg", last_line(r.stderr))
    if not dest.is_file() or dest.stat().st_size == 0:
        raise MediaError("input", f"the video has no frame {index}")


def video_value(mp4: Path, tmp: Path) -> dict:
    """The Video value of an MP4 a native child wrote: frame 0 as the poster, the last frame, the stream facts
    (MediaError when it cannot be read back)."""
    from PIL import Image

    info = probe(mp4)
    frame_png(mp4, 0, tmp / "poster.png")
    frame_png(mp4, info["frames"] - 1, tmp / "last.png")
    with Image.open(tmp / "poster.png") as im:
        poster = im.copy()
    with Image.open(tmp / "last.png") as im:
        last = im.copy()
    num, den = (int(x) for x in info["stream"]["frame_rate"].split("/"))
    return {"mp4": mp4.read_bytes(), "poster": poster, "last": last, "frames": info["frames"], "fps": num / den,
            "has_audio": info["audio"] is not None, "stream": info["stream"]}  # fmt: skip


def last_line(stderr: str) -> str:
    """ffmpeg's last error line without local paths (never a path in a failure)."""
    lines = [ln.strip() for ln in stderr.splitlines() if ln.strip()]
    line = lines[-1] if lines else "ffmpeg failed"
    return re.sub(r"(/[^\s:'\"]+)+", "<file>", line)[:500]


# ffmpeg options a studio argument list may use: name (before any :stream specifier) → takes a value
OPTIONS = {
    "-hide_banner": False, "-nostdin": False, "-y": False, "-nostats": False, "-shortest": False,
    "-an": False, "-vn": False, "-sn": False, "-dn": False, "-loglevel": True, "-v": True,
    "-progress": True, "-f": True, "-safe": True, "-i": True, "-filter_complex": True, "-vf": True,
    "-af": True, "-filter": True, "-map": True, "-c": True, "-codec": True, "-vcodec": True, "-acodec": True,
    "-b": True, "-ar": True, "-ac": True, "-map_metadata": True, "-map_chapters": True, "-movflags": True,
    "-fflags": True, "-flags": True, "-loop": True, "-framerate": True, "-t": True, "-ss": True, "-to": True,
    "-pix_fmt": True, "-r": True, "-fps_mode": True, "-vsync": True, "-frames": True, "-profile": True,
    "-level": True, "-tag": True, "-threads": True, "-max_muxing_queue_size": True, "-avoid_negative_ts": True,
    "-video_track_timescale": True, "-color_range": True, "-colorspace": True, "-color_primaries": True,
    "-color_trc": True, "-g": True, "-bf": True, "-preset": True, "-crf": True, "-maxrate": True,
    "-bufsize": True, "-allow_sw": True, "-itsoffset": True, "-display_rotation": True,
}  # fmt: skip
CODECS = {"copy", "aac", "rawvideo", "pcm_s16le"}  # outside {venc}
FORMATS = {"concat", "mp4", "mov", "image2", "wav"}  # never lavfi (its sources can open files); wav: a mix (1.149)
# filters (and filter options) that open a file, a device or a URL
DENY = re.compile(r"\b(a?movie|subtitles|ass|lut1d|lut3d|haldclutsrc|a?sendcmd|a?zmq|ladspa|lv2|frei0r|drawtext|"
                  r"lensfun|sofalizer|coreimagesrc|openclsrc|vidstab\w*|file|filename|textfile|fontfile)\b")  # fmt: skip
SLOT = re.compile(r"\{in:(\d+)\}")


OUTPUT_LIMIT = 48 << 30  # bytes: the largest output ffmpeg may write (studio blocks an export estimated over 32 GiB)


def build(args: list[str], inputs: list[Path], *, out: Path, venc_args: list[str], listfile: Path | None) -> list[str]:
    """Studio's argument list with `{in:n}`, `{list}`, `{out}` and `{venc}` substituted (whole arguments only),
    after checking it. MediaError invalid for an unknown option, an `-i` not followed by a placeholder, a codec
    other than CODECS outside {venc}, a format other than FORMATS, -progress other than pipe:1, a filter that opens
    a file, or any output other than one `{out}` at the end."""
    result, outs, i = [], 0, 0
    while i < len(args):
        a = args[i]
        if a == "{venc}":
            result += venc_args
        elif a == "{out}":
            outs += 1
            result += [
                "-fs",
                str(OUTPUT_LIMIT),
                str(out),
            ]  # ffmpeg stops writing past it (verify then fails)
        elif a.startswith("-"):
            name = a.split(":")[0]
            if name not in OPTIONS:
                raise MediaError("invalid", f"option {a[:40]} is not allowed")
            if OPTIONS[name]:
                if i + 1 >= len(args):
                    raise MediaError("invalid", f"option {a[:40]} has no value")
                value = args[i + 1]
                if name == "-i":
                    m = SLOT.fullmatch(value)
                    if value == "{list}" and listfile is not None:
                        value = str(listfile)
                    elif m and int(m.group(1)) < len(inputs):
                        value = str(inputs[int(m.group(1))])
                    else:
                        raise MediaError("invalid", "-i must name {in:<n>} of an input or {list}")
                elif name in ("-c", "-codec", "-vcodec", "-acodec") and value not in CODECS:
                    raise MediaError("invalid", f"codec {value[:40]} is not allowed")
                elif name == "-f" and value not in FORMATS:
                    raise MediaError("invalid", f"format {value[:40]} is not allowed")
                elif name == "-progress" and value != "pipe:1":
                    raise MediaError("invalid", "-progress must be pipe:1")
                elif name in ("-filter_complex", "-vf", "-af", "-filter") and DENY.search(value):
                    raise MediaError("invalid", "a filter that opens a file is not allowed")
                elif value.startswith("{") and value.endswith("}"):
                    raise MediaError("invalid", f"placeholder {value[:40]} is not allowed there")
                if name == "-i":  # every input reads local files only (a playlist cannot reach out)
                    result += ["-protocol_whitelist", "file"]
                result += [a, value]
                i += 1
            else:
                result.append(a)
        else:  # a positional argument is an output file
            raise MediaError("invalid", "the only output may be {out}")
        i += 1
    if outs != 1 or args[-1] != "{out}":
        raise MediaError("invalid", "the arguments must end with the one output {out}")
    return result


def concat_list(paths: list[Path], durations: list[str | None] | None = None) -> str:
    """The concat demuxer's list: `file '<path>'` lines, `'` written as `'\\''`, each with its picture's `duration`
    when known: without it the demuxer starts the next file at this one's longest stream (its sound, AAC padding
    included), leaving a gap in the picture's timestamps (an irregular frame rate)."""
    return "".join("file '" + str(p).replace("'", "'\\''") + "'\n" + (f"duration {d}\n" if d else "")
                   for p, d in zip(paths, durations or [None] * len(paths)))  # fmt: skip


_SENTENCE = re.compile(r"(?<=[.!?…。！？])\s+|(?<=[。！？])")
_CUTS = ",，、;；:："  # a long sentence is cut after one of these (or at a space): Chinese and Japanese have no spaces


def pieces(text: str, limit: int) -> list[str]:
    """Speech text (the voice packs) split on sentence ends and packed into pieces of at most `limit` characters; a longer sentence is cut
    at its last space (or comma, semicolon or colon, CJK ones too) before the limit, else hard."""
    out, cur = [], ""
    for sentence in (s.strip() for s in _SENTENCE.split(text.strip())):
        if len(sentence) > limit:
            out, cur = [*out, cur] if cur else out, ""
            while len(sentence) > limit:
                cut = max(
                    sentence.rfind(" ", 0, limit),
                    *(sentence.rfind(c, 0, limit - 1) + 1 for c in _CUTS),
                )
                cut = cut if cut > 0 else limit
                out.append(sentence[:cut].strip())
                sentence = sentence[cut:].strip()
        if not sentence:
            continue
        if cur and len(cur) + 1 + len(sentence) > limit:
            out, cur = [*out, cur], sentence
        else:
            cur = f"{cur} {sentence}" if cur else sentence
    return [*out, cur] if cur else out


def rnd(x: float) -> int:
    """Round half away from zero, exactly (contracts check.py rnd)."""
    return int(Decimal(x).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def pcm16(samples) -> bytes:
    """Float samples in [-1, 1] (a numpy array: (n,) mono or (n, channels), so stereo comes out interleaved) as PCM
    signed 16-bit little-endian, clipped, then rounded half to even."""
    return (samples.clip(-1, 1) * 32767).round().astype("<i2").tobytes()


def wav(pcm: bytes, rate: int, channels: int) -> bytes:
    """PCM 16-bit samples (interleaved when stereo) as a RIFF WAVE file."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


def stitch(lines: list[dict], spoken: list[bytes], rate: int) -> tuple[bytes, list[dict]]:
    """A dialogue's take (contracts/README.md, Dialogue: cues; check.py echo_dialogue): each line's PCM 16-bit
    samples, then rnd(pause_s × rate) samples of silence before the next line (none after the last), and one cue per
    line {line, start_s, end_s, voice_id, text: the trimmed text spoken} in the take's seconds."""
    out, cues, at = [], [], 0
    for i, (row, pcm) in enumerate(zip(lines, spoken, strict=True), 1):
        end = at + len(pcm) // 2
        cues.append({"line": i, "start_s": at / rate, "end_s": end / rate,
                     "voice_id": row["voice"]["item_id"], "text": row["text"].strip()})  # fmt: skip
        gap = rnd(row["pause_s"] * rate) if i < len(lines) else 0
        out += [pcm[: len(pcm) // 2 * 2], bytes(2 * gap)]
        at = end + gap
    return b"".join(out), cues


MAX_TAKE_S = 600  # the longest audio take the output node stores (core.nodes._wav)


def lines_problem(lines: list[dict]) -> str | None:
    """A dialogue stage's check before loading (`check_<stage>` text, after the node id): its lines planned as
    speech_seconds plans them (15 characters a second plus the pauses), refused above MAX_TAKE_S."""
    planned = sum(len(r.get("text", "")) for r in lines) / 15 + sum(r.get("pause_s", 0) for r in lines[:-1])
    return f": about {planned:.0f} s of speech; a take is at most {MAX_TAKE_S} s" if planned > MAX_TAKE_S else None


def ffmpeg(args: list[str], stdin: bytes | None = None, timeout: float | None = 300) -> bytes:
    """Run ffmpeg (-v error -nostdin -y first) on local temp files only (-protocol_whitelist file); its stdout.
    MediaError ffmpeg on failure (packs wrap it in RunError)."""
    r = subprocess.run([FFMPEG or "ffmpeg", "-v", "error", "-nostdin", "-y", *args], input=stdin,
                       capture_output=True, check=False, timeout=timeout)  # fmt: skip
    if r.returncode:
        raise MediaError("ffmpeg", last_line(r.stderr.decode(errors="replace")))
    return r.stdout


def pcm(data: bytes, rate: int, channels: int) -> bytes:
    """API 1.79 (packs share it, contracts/README.md Music and sound): an audio file's sound (a WAV, mp3 or m4a, or a
    video's sound track) as PCM signed 16-bit little-endian samples at `rate` Hz, `channels` 1 (mono, downmixed) or 2
    (stereo; a mono source on both)."""
    import tempfile

    with tempfile.TemporaryDirectory(prefix="pcm-") as tmp:
        src = Path(tmp) / "source"
        src.write_bytes(data)
        return ffmpeg(["-protocol_whitelist", "file", "-i", str(src), "-map", "0:a:0", "-f", "s16le",
                        "-acodec", "pcm_s16le", "-ar", str(rate), "-ac", str(channels), "pipe:1"])  # fmt: skip


def mux(mp4: bytes, wav: bytes) -> bytes:
    """API 1.79 (Save with the video, MMAudio's video take): the MP4's picture copied (H.264) with `wav` (any audio
    file ffmpeg reads) as its only sound, AAC 48 kHz stereo, padded with silence or cut to the picture's length;
    moov first. The facts of the result come from probe()."""
    import tempfile

    with tempfile.TemporaryDirectory(prefix="mux-") as tmp:
        tmp = Path(tmp)
        (tmp / "video.mp4").write_bytes(mp4)
        (tmp / "sound").write_bytes(wav)
        ffmpeg(["-protocol_whitelist", "file", "-i", str(tmp / "video.mp4"), "-protocol_whitelist", "file",
                 "-i", str(tmp / "sound"), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-af", "apad",
                 "-c:a", "aac", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart",
                 str(tmp / "out.mp4")])  # fmt: skip
        return (tmp / "out.mp4").read_bytes()


def raw_decode(src: Path) -> list[str]:
    """Plan 82 (the upscale packs): ffmpeg argv writing `src`'s frames to stdout as raw RGB24 at its own size (the
    source's colour matrix and range read from its tags, as swscale does)."""
    return [FFMPEG or "ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file", "-i", str(src),
            "-map", "0:v:0", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]  # fmt: skip


def raw_encode(src: Path, size: tuple[int, int], rate: str, out: Path, to: tuple[int, int] | None = None) -> list[str]:
    """Plan 82: ffmpeg argv reading raw RGB24 frames of `size` on stdin at `rate` (the source's r_frame_rate) into
    `out`: x264 crf 16, yuv420p (bt601, untagged: what export reads an untagged take as), `src`'s sound copied as it
    is (none when it has none); `to` lanczos-scales the frames to that size first."""
    w, h = size
    scale = ["-vf", f"scale={to[0]}:{to[1]}:flags=lanczos+accurate_rnd"] if to and to != size else []
    return [FFMPEG or "ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", f"{w}x{h}", "-r", rate, "-i", "pipe:0", "-protocol_whitelist", "file", "-i", str(src),
            "-map", "0:v:0", "-map", "1:a:0?", *scale, "-c:v", "libx264", "-preset", "medium", "-crf", "16",
            "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", str(out)]  # fmt: skip
