"""The realesrgan pack (plan 82, Export's Fast and Sharp; runtime torch): Real-ESRGAN's compact video models on the
runner's torch device. The source is decoded by ffmpeg to raw RGB, BATCH frames at a time go through the ×4 model in
fp16, are scaled to the size asked on the device (antialiased bicubic) and piped to ffmpeg (x264 crf 16), the
source's sound copied (core.media raw_decode / raw_encode). A cancel point and a progress line per batch; nothing
stays resident (2-5 MB of weights, loaded per run).

The report (Text, resolved.texts `upscale.report`): frames, size, model, seconds, fps and the device's peak."""

import contextlib
import json
import subprocess
import tempfile
import time
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

from core import media
from core.graph import RunError

BATCH = 8  # frames per model call
CONVS = {"anime": 16, "general": 32}  # realesr-animevideov3 / realesr-general-x4v3 body convs (64 feat, PReLU, ×4)


class SRVGGNetCompact(nn.Module):
    """Real-ESRGAN's compact VGG-style net (realesrgan/archs/srvgg_arch.py, Copyright (c) 2021 Xintao Wang,
    BSD-3-Clause: licences/srvgg_arch.LICENSE), PReLU only: convs at the input size, then a PixelShuffle ×4 added to
    the nearest-upsampled input. Module names (body.<i>) match the release weights."""

    def __init__(self, convs: int, feat: int = 64, scale: int = 4) -> None:
        super().__init__()
        body: list[nn.Module] = [nn.Conv2d(3, feat, 3, 1, 1), nn.PReLU(feat)]
        for _ in range(convs):
            body += [nn.Conv2d(feat, feat, 3, 1, 1), nn.PReLU(feat)]
        body.append(nn.Conv2d(feat, 3 * scale * scale, 3, 1, 1))
        self.body, self.up, self.scale = nn.ModuleList(body), nn.PixelShuffle(scale), scale

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out = x
        for m in self.body:
            out = m(out)
        return self.up(out) + F.interpolate(x, scale_factor=self.scale, mode="nearest")


def load(path: Path, variant: str, device: str) -> tuple[nn.Module, torch.dtype]:
    sd = torch.load(path, map_location="cpu", weights_only=True)
    sd = sd.get("params_ema") or sd.get("params") or sd
    net = SRVGGNetCompact(CONVS[variant])
    net.load_state_dict(sd)
    dtype = torch.float32 if device == "cpu" else torch.float16  # CPU (tests): fp16 convs are slow or missing
    return net.to(device, dtype).eval(), dtype


@torch.inference_mode()
def frames_up(net: nn.Module, dtype: torch.dtype, raw: bytes, n: int, size: tuple[int, int], to: tuple[int, int],
              device: str) -> bytes:  # fmt: skip
    """`n` RGB24 frames of `size` → the same frames at `to` (×4 by the model, then antialiased bicubic), RGB24."""
    w, h = size
    x = torch.frombuffer(bytearray(raw), dtype=torch.uint8).to(device).view(n, h, w, 3).permute(0, 3, 1, 2)
    y = net(x.to(dtype) / 255).float()
    if y.shape[-2:] != (to[1], to[0]):
        y = F.interpolate(y, size=(to[1], to[0]), mode="bicubic", antialias=True)
    return (y.clamp(0, 1) * 255).round().to(torch.uint8).permute(0, 2, 3, 1).contiguous().cpu().numpy().tobytes()


def peak_gb(device: str) -> float | None:
    """The device memory the run holds now (MPS: the driver's, caches included; CUDA: the allocator's peak)."""
    if device == "mps":
        return round(torch.mps.driver_allocated_memory() / 1e9, 2)
    if device == "cuda":
        return round(torch.cuda.max_memory_allocated() / 1e9, 2)
    return None


def upscale(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    to = (int(params["width"]), int(params["height"]))
    files = model.files("net")
    if not files:
        raise RunError(f"{ctx.node}: No Upscale model: Models")
    t0 = time.monotonic()
    ctx.progress(1, 1, "loading the model", "load")
    net, dtype = load(files[0], model.variant, ctx.device)
    with tempfile.TemporaryDirectory(prefix="realesrgan-") as tmp:
        tmp = Path(tmp)
        (tmp / "in.mp4").write_bytes(src["data"])
        try:
            info = media.probe(tmp / "in.mp4")
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: the take cannot be read ({e})") from None
        if info["stream"] is None:
            raise RunError(f"{ctx.node}: the take has no picture")
        size = (info["stream"]["width"], info["stream"]["height"])
        total, rate = max(info["frames"], 1), info["stream"]["frame_rate"]
        log = (tmp / "ffmpeg.log").open("wb")
        dec = subprocess.Popen(media.raw_decode(tmp / "in.mp4"), stdout=subprocess.PIPE, stderr=log)
        enc = subprocess.Popen(media.raw_encode(tmp / "in.mp4", to, rate, tmp / "out.mp4"), stdin=subprocess.PIPE,
                               stderr=log)  # fmt: skip
        one, done, peak, t1 = size[0] * size[1] * 3, 0, None, time.monotonic()
        try:
            while raw := dec.stdout.read(one * BATCH):
                ctx.check()
                n = len(raw) // one
                if n == 0:
                    break
                enc.stdin.write(frames_up(net, dtype, raw[: n * one], n, size, to, ctx.device))
                done += n
                peak = max(peak or 0, peak_gb(ctx.device) or 0) or None
                ctx.progress(min(done, total), total, "upscaling", "upscale")
            enc.stdin.close()
            ctx.progress(1, 1, "copying the sound", "mux")
            failed = enc.wait() or dec.wait()
        except BrokenPipeError:  # the encoder quit
            failed = True
        finally:  # Cancelled, RunError: both ffmpegs go
            for p in (dec, enc):
                if p.poll() is None:
                    p.kill()
                    p.wait()
            for f in (dec.stdout, enc.stdin, log):
                with contextlib.suppress(OSError):
                    f.close()
            del net
            if ctx.device == "mps":
                torch.mps.empty_cache()
        if failed:
            raise RunError(f"{ctx.node}: ffmpeg failed: {media.last_line((tmp / 'ffmpeg.log').read_text())}")
        up_s = time.monotonic() - t1
        try:
            video = media.video_value(tmp / "out.mp4", tmp)
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: reading back the upscaled video failed: {e}") from None
    report = {"model": model.variant, "frames": done, "size": list(to), "from": list(size), "sound": video["has_audio"],
              "fps": round(done / max(up_s, 1e-3), 2), "seconds": {"upscale": round(up_s, 1)},
              "total_s": round(time.monotonic() - t0, 1), "peak_gb": peak}  # fmt: skip
    return {"video": video, "report": json.dumps(report)}
