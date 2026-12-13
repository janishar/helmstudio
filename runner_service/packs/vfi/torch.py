"""Slow-mo fill on torch (plan 79, contracts/README.md "Slow-mo"): a span of a video take rendered to exactly `frames`
frames at `fps` by a frame-interpolation model. RIFE 4.25 is Practical-RIFE's own IFNet (vendor/rife, VENDORED.md),
run as its RIFE_HDv3.Model.inference runs it (the scale list, merged[-1]) with inference_video.py's padding. GIMM-VFI-R
is declared for Models (its download, its licence) but its code is not vendored yet: a gimm-r run is refused.

Frame k of the new video is at source time in + k × (out − in) ÷ frames: with the span decoded to n frames, at
position p = k × n ÷ frames; frame ⌊p⌋ as it is when p is whole, else RIFE between ⌊p⌋ and the next at t = p − ⌊p⌋
(RIFE takes any t from 4.0). So any rate and any frame-rate change come out exact. Video only: the clip's sound stays
the original's (studio retimes it as before). The checkpoint is a torch.save file, so the pack loads it itself
(load_component, packs/README.md)."""

import math
import subprocess
import sys
import tempfile
from fractions import Fraction
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F

from core import media
from core.graph import RunError

sys.path.append(str(Path(__file__).parent / "vendor"))  # the vendored model code: `import rife`

from rife.ifnet import IFNet

NTSC = {23.976: Fraction(24000, 1001), 29.97: Fraction(30000, 1001), 59.94: Fraction(60000, 1001)}
HALF_ABOVE = 2048  # scale auto: half above this many px a side (RIFE's own advice for 4K)


def dtype_for(device) -> torch.dtype:
    """fp16 on NVIDIA (Practical-RIFE's --fp16); float32 elsewhere. ponytail: fp16 on Metal once P0 measures it."""
    return torch.float16 if torch.device(device).type == "cuda" else torch.float32


def load_component(component: str, model, ctx):
    """RIFE's IFNet from flownet.pkl (upstream's convert: a DDP checkpoint's `module.` prefix dropped; the training-only
    keys it may hold are left out, as upstream loads non-strict, but every key the net needs must be there)."""
    if component != "rife":
        raise RunError(f"{ctx.node}: GIMM-VFI is not in this build yet")
    from core.loaders_torch import state_dict

    ctx.check()
    sd = {k.removeprefix("module."): v for k, v in state_dict(model.files(component)[0]).items()}
    net = IFNet()
    missing, _ = net.load_state_dict(sd, strict=False)
    if missing:
        raise RunError(f"{ctx.node}: flownet.pkl is not RIFE 4.25 (missing {missing[0]})")
    return net.to(ctx.device, dtype_for(ctx.device)).eval().requires_grad_(False)


def sources(frames: int, n: int) -> list[tuple[int, int, float]]:
    """For each new frame k: (source frame a, source frame b, t between them), over a span decoded to n frames."""
    out = []
    for k in range(frames):
        p = k * n / frames
        a = min(math.floor(p + 1e-9), n - 1)
        t = p - a
        b = min(a + 1, n - 1)
        out.append((a, b, 0.0 if b == a or t < 1e-6 else t))
    return out


def rate(fps: float) -> str:
    """The frame rate as ffmpeg's exact fraction (23.976 is 24000/1001)."""
    near = next((r for f, r in NTSC.items() if abs(f - fps) < 1e-3), None)
    r = near or Fraction(fps).limit_denominator(1000)
    return f"{r.numerator}/{r.denominator}"


def decode(path: Path, start: float, end: float, w: int, h: int) -> np.ndarray:
    """The span's frames as uint8 RGB (n, h, w, 3), at the take's own frame rate, memory-mapped from a raw file beside
    `path`: a 20 s 4K span is ~15 GB, so it stays on disk and only the frames read are paged in. ponytail: a temp file
    as big as the span; stream two frames at a time from ffmpeg if disk ever runs short."""
    raw = path.with_suffix(".rgb")
    argv = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-ss", f"{start:.6f}", "-i", str(path), "-t", f"{end - start:.6f}",
            "-an", "-f", "rawvideo", "-pix_fmt", "rgb24", str(raw)]  # fmt: skip
    r = subprocess.run(argv, capture_output=True, check=False, timeout=600)
    if r.returncode != 0:
        raise RunError(f"decoding the take failed: {media.last_line(r.stderr.decode(errors='replace'))}")
    size = raw.stat().st_size if raw.exists() else 0
    if size == 0 or size % (w * h * 3):
        raise RunError("decoding the take failed: no whole frames in the span")
    return np.memmap(raw, np.uint8, "r").reshape(-1, h, w, 3)


def interpolate(net, a: np.ndarray, b: np.ndarray, t: float, scale: float, device) -> np.ndarray:
    """RIFE's frame at t between a and b (uint8 RGB), padded to its grid and cropped back."""
    h, w, _ = a.shape
    dtype = dtype_for(device)
    x = torch.from_numpy(np.concatenate([a, b], axis=2)).to(device).permute(2, 0, 1)[None].to(dtype) / 255.0
    grid = max(128, int(128 / scale))
    x = F.pad(x, (0, (w - 1) // grid * grid + grid - w, 0, (h - 1) // grid * grid + grid - h))
    with torch.inference_mode():
        _, _, merged = net(x, t, [16 / scale, 8 / scale, 4 / scale, 2 / scale, 1 / scale])
    out = merged[-1][0, :, :h, :w].float().clamp(0, 1).mul(255).round().byte()
    return out.permute(1, 2, 0).cpu().numpy()


def fill(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    if model.variant != "rife-4-25":
        raise RunError(f"{ctx.node}: GIMM-VFI is not in this build yet")
    frames, fps = int(params["frames"]), float(params["fps"])
    start, end = float(src.get("in", 0)), float(src.get("out", src["duration_s"]))
    net = ctx.component(model, "rife")
    with tempfile.TemporaryDirectory(prefix="vfi-") as tmp:
        tmp = Path(tmp)
        (tmp / "in.mp4").write_bytes(src["data"])
        try:
            stream = media.probe(tmp / "in.mp4")["stream"]
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take cannot be read: {e}") from None
        w, h = stream["width"], stream["height"]
        ctx.progress(0, frames, "decoding", "decode")  # 0%: only the fill phase moves the bar
        clip = decode(tmp / "in.mp4", start, end, w, h)
        scale = {"full": 1.0, "half": 0.5}.get(params["scale"], 0.5 if max(w, h) > HALF_ABOVE else 1.0)
        argv = ["ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}",
                "-r", rate(fps), "-i", "-", "-an", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:v", "libx264",
                "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
                str(tmp / "out.mp4")]  # fmt: skip
        enc = subprocess.Popen(argv, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            for k, (a, b, t) in enumerate(sources(frames, len(clip))):
                ctx.check()
                frame = clip[a] if t == 0 else interpolate(net, clip[a], clip[b], t, scale, ctx.device)
                enc.stdin.write(np.ascontiguousarray(frame).tobytes())
                ctx.progress(k + 1, frames, "filling", "fill")
            ctx.progress(frames, frames, "encoding", "encode")
            enc.stdin.close()
            err = enc.stderr.read().decode(errors="replace")
            if enc.wait(timeout=600) != 0:
                raise RunError(f"{ctx.node}: encoding failed: {media.last_line(err)}")
        finally:
            if enc.poll() is None:
                enc.kill()
        try:
            video = media.video_value(tmp / "out.mp4", tmp)
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: reading back the filled video failed: {e}") from None
    return {"video": video}
