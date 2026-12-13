"""The pipersr pack (plan 82, Export's Natural; runtime native): PiperSR's 2x video model on the Apple Neural Engine
through our own Swift caller (pipersr.swift → build/pipersr, `make -C runner_service pipersr`; the app ships it beside
h3 and zonos3-server). One child (core.child), a shell pipeline: ffmpeg decodes the take to raw RGB, pipersr makes
each frame 2x, ffmpeg scales it to the size asked (lanczos) and encodes it (x264 crf 16), the take's sound copied
(core.media raw_decode / raw_encode). pipersr's `upscale n/N` lines are the progress; Stop kills the whole group.
Nothing stays resident.

Credit: Powered by PiperSR from ModelPiper — https://modelpiper.com (weights CC BY 4.0; PiperSR's own code, AGPL-3.0,
is not used)."""

import json
import shlex
import tempfile
import time
from pathlib import Path

from core import child, media
from core.graph import RunError

PACK = Path(__file__).resolve().parent
BINARY = PACK / "build/pipersr"
MODEL = "PiperSR_2x_video_720p.mlpackage"
IDLE_S = 300  # the first frame waits for Core ML's compile (about 1 s); a frame takes under 0.5 s
PHASES = {"upscale": ("upscaling", "upscale")}


def pipeline(src: Path, model: Path, size: tuple[int, int], frames: int, rate: str, to: tuple[int, int],
             out: Path, logs: Path) -> list[str]:  # fmt: skip
    """The child's argv: sh running decode | pipersr | encode, each ffmpeg's stderr in its own log (pipefail: any
    failing part fails the child)."""
    q = lambda argv: " ".join(shlex.quote(a) for a in argv)
    up = [str(BINARY), str(model), str(size[0]), str(size[1]), str(frames)]
    enc = media.raw_encode(src, (2 * size[0], 2 * size[1]), rate, out, to)
    line = f"{q(media.raw_decode(src))} 2>{shlex.quote(str(logs / 'decode.log'))} | {q(up)} | {q(enc)} 2>{shlex.quote(str(logs / 'encode.log'))}"  # fmt: skip
    return ["/bin/sh", "-c", f"set -o pipefail; {line}"]


def upscale(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    to = (int(params["width"]), int(params["height"]))
    if not BINARY.is_file():
        raise RunError(f"{ctx.node}: pipersr is not built (make pipersr in runner_service)")
    if len(model.files("video")) < 3:
        raise RunError(f"{ctx.node}: No Upscale model: Models")
    t0 = time.monotonic()
    ctx.progress(1, 1, "loading the model", "load")
    with tempfile.TemporaryDirectory(prefix="pipersr-") as tmp:
        tmp = Path(tmp)
        (tmp / "in.mp4").write_bytes(src["data"])
        try:
            info = media.probe(tmp / "in.mp4")
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take cannot be read ({e})") from None
        if info["stream"] is None:
            raise RunError(f"{ctx.node}: the take has no picture")
        size = (info["stream"]["width"], info["stream"]["height"])
        frames, rate = max(info["frames"], 1), info["stream"]["frame_rate"]
        argv = pipeline(tmp / "in.mp4", model.folder("video") / MODEL, size, frames, rate, to, tmp / "out.mp4", tmp)
        t1 = time.monotonic()
        try:
            child.run(ctx, argv, cwd=tmp, name="pipersr", phases=PHASES, idle_s=IDLE_S)
        except RunError as e:
            # pipersr's own line first; else ffmpeg's reason (the encoder's, then the decoder's: a broken pipe there
            # follows a failure after it) before the shell's status
            for log in () if "pipersr: " in str(e) else ("encode.log", "decode.log"):
                if (p := tmp / log).is_file() and p.read_text().strip():
                    raise RunError(f"{ctx.node}: ffmpeg failed: {media.last_line(p.read_text())}") from None
            raise
        up_s = time.monotonic() - t1
        ctx.progress(1, 1, "copying the sound", "mux")
        try:
            video = media.video_value(tmp / "out.mp4", tmp)
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: reading back the upscaled video failed: {e}") from None
    report = {"model": "natural", "frames": video["frames"], "size": list(to), "from": list(size),
              "sound": video["has_audio"], "fps": round(video["frames"] / max(up_s, 1e-3), 2),
              "seconds": {"upscale": round(up_s, 1)}, "total_s": round(time.monotonic() - t0, 1)}  # fmt: skip
    return {"video": video, "report": json.dumps(report)}
