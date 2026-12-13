"""Slow-mo fill on torch (plan 79, contracts/README.md "Slow-mo"): a span of a video take rendered to exactly `frames`
frames at `fps` by a frame-interpolation model. RIFE 4.25 is Practical-RIFE's own IFNet (vendor/rife, VENDORED.md),
run as its RIFE_HDv3.Model.inference runs it (the scale list, merged[-1]) with inference_video.py's padding. GIMM-VFI-R
is GSeanCDAT/GIMM-VFI's own model (vendor/gimm, VENDORED.md: a plain PyTorch splat for its cupy kernel), run as its
video_Nx.py runs it (padded to 32, replicate; every t of one source pair in one call, so RAFT's flow is made once per
pair; ds_factor = the scale).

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

from gimm.configs import GIMMVFIConfig
from gimm.gimmvfi_r import GIMMVFI_R
from gimm.modules.module_config import HypoNetActivationConfig, HypoNetConfig, HypoNetInitConfig
from rife.ifnet import IFNet

NTSC = {23.976: Fraction(24000, 1001), 29.97: Fraction(30000, 1001), 59.94: Fraction(60000, 1001)}
GIMM_TS = 8  # GIMM: at most this many new frames of one pair per call (each t adds a full-size synthesis)
HALF_ABOVE = 2048  # scale auto: half above this many px a side (RIFE's own advice for 4K)


def dtype_for(device) -> torch.dtype:
    """fp16 on NVIDIA (Practical-RIFE's --fp16); float32 elsewhere. ponytail: fp16 on Metal once P0 measures it."""
    return torch.float16 if torch.device(device).type == "cuda" else torch.float32


def load_component(component: str, model, ctx):
    """RIFE's IFNet from flownet.pkl (upstream's convert: a DDP checkpoint's `module.` prefix dropped; the training-only
    keys it may hold are left out, as upstream loads non-strict, but every key the net needs must be there). GIMM-VFI-R
    from gimmvfi_r_arb_lpips.pt, strict as upstream (its `state_dict` holds RAFT too, so raft-things.pth is not read)."""
    from core.loaders_torch import state_dict

    ctx.check()
    if component == "gimm":
        return load_gimm(model.files(component)[0], ctx)
    if component != "rife":
        raise RunError(f"{ctx.node}: component {component!r} is not loaded on its own")
    sd = {k.removeprefix("module."): v for k, v in state_dict(model.files(component)[0]).items()}
    net = IFNet()
    missing, _ = net.load_state_dict(sd, strict=False)
    if missing:
        raise RunError(f"{ctx.node}: flownet.pkl is not RIFE 4.25 (missing {missing[0]})")
    return net.to(ctx.device, dtype_for(ctx.device)).eval().requires_grad_(False)


def gimm_r() -> GIMMVFI_R:
    """GIMM-VFI-R as configs/gimmvfi/gimmvfi_r_arb.yaml builds it (the arch block; training keys left out)."""
    hypo = HypoNetConfig(
        type="mlp", n_layer=5, hidden_dim=[128], use_bias=True, input_dim=3, output_dim=2, output_bias=0.5,
        activation=HypoNetActivationConfig(type="siren", siren_w0=1.0),
        initialization=HypoNetInitConfig(weight_init_type="siren", bias_init_type="siren"),
    )  # fmt: skip
    return GIMMVFI_R(GIMMVFIConfig(type="gimmvfi_r", ema=True, hyponet=hypo, coord_range=[-1.0, 1.0],
                                   modulated_layer_idxs=[1]))  # fmt: skip


def load_gimm(path, ctx):
    sd = torch.load(path, map_location="cpu", weights_only=True)
    net = gimm_r()
    try:
        net.load_state_dict(sd.get("state_dict", sd), strict=True)
    except (RuntimeError, AttributeError) as e:
        raise RunError(f"{ctx.node}: gimmvfi_r_arb_lpips.pt is not GIMM-VFI-R ({str(e).splitlines()[0]})") from None
    return net.to(ctx.device).eval().requires_grad_(False)


def gimm_frames(net, a: np.ndarray, b: np.ndarray, ts: list[float], scale: float, device) -> list[np.ndarray]:
    """GIMM-VFI-R's frames at each t in ts between a and b (uint8 RGB), as video_Nx.py makes them: both frames padded to
    a multiple of 32 (replicate), one forward for all ts (RAFT's flow once), unpadded."""
    h, w, _ = a.shape
    x = torch.from_numpy(np.stack([a, b])).to(device).permute(3, 0, 1, 2)[None].float() / 255.0  # 1,3,2,h,w
    ph, pw = (-h) % 32, (-w) % 32
    pad = (pw // 2, pw - pw // 2, ph // 2, ph - ph // 2)
    x = torch.stack([F.pad(x[:, :, i], pad, mode="replicate") for i in (0, 1)], dim=2)
    ds = None if scale == 1.0 else scale
    with torch.inference_mode():
        coords = [(net.sample_coord_input(1, x.shape[-2:], [t], device=x.device, upsample_ratio=ds or 1.0), None)
                  for t in ts]  # fmt: skip
        steps = [torch.full((1,), t, device=x.device) for t in ts]
        preds = net(x, coords, t=steps, ds_factor=ds)["imgt_pred"]
    out = []
    for p in preds:
        p = p[0, :, pad[2] : pad[2] + h, pad[0] : pad[0] + w].clamp(0, 1).mul(255).round().byte()
        out.append(p.permute(1, 2, 0).cpu().numpy())
    return out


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


# A hard cut inside a take (LTX and H3 shots cut between panels): the mean absolute grey change between two frames,
# sampled every 8th pixel. Measured on the music video's shots: cuts 22-90, motion under 9 (2026-12-13).
CUT_DIFF = 15.0


def is_cut(a: np.ndarray, b: np.ndarray) -> bool:
    """True when a and b are on two sides of a cut: blending them makes a ghost of two shots."""
    grey = lambda f: f[::8, ::8].astype(np.float32).mean(axis=2)
    return float(np.abs(grey(a) - grey(b)).mean()) > CUT_DIFF


def fill(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    gimm = model.variant == "gimm-r"
    frames, fps = int(params["frames"]), float(params["fps"])
    start, end = float(src.get("in", 0)), float(src.get("out", src["duration_s"]))
    net = ctx.component(model, "gimm" if gimm else "rife")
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
            plan, k = sources(frames, len(clip)), 0
            while k < frames:
                ctx.check()
                a, b, t = plan[k]
                if t == 0:
                    made = [clip[a]]
                elif is_cut(clip[a], clip[b]):  # never blend across a cut: hold the nearer real frame
                    made = [clip[a] if t < 0.5 else clip[b]]
                elif gimm:  # every new frame of this pair (up to GIMM_TS) in one call
                    ts = [t]
                    while len(ts) < GIMM_TS and k + len(ts) < frames and plan[k + len(ts)][:2] == (a, b) \
                            and plan[k + len(ts)][2] > 0:  # fmt: skip
                        ts.append(plan[k + len(ts)][2])
                    made = gimm_frames(net, clip[a], clip[b], ts, scale, ctx.device)
                else:
                    made = [interpolate(net, clip[a], clip[b], t, scale, ctx.device)]
                for frame in made:
                    enc.stdin.write(np.ascontiguousarray(frame).tobytes())
                    k += 1
                    ctx.progress(k, frames, "filling", "fill")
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
