"""The seedvr2 pack's child (docs/plan/48-upscale.md): `python -I upscale.py JOB.json`, run on the runner's interpreter
(the runner_service venv with the seedvr2 extra). The only file that imports ComfyUI (GPL-3.0, fetched by native.py;
this driver is ours, Apache-2.0), and only in this process.

JOB: {input (a video file), width, height (the size, the take's aspect), dit, vae (safetensors paths), comfyui (the
source folder), tiles (VAE tile in px, 0 = untiled), color (lab), chunk (pixel frames a DiT pass, 4n+1; default 125),
overlap (latent frames shared by two chunks; default 2), out (the MP4), report (JSON), log, frames? (an .npy of the
frames, for the parity test), max_frames? (only the first ones: a short check)}.

The graph (core ComfyUI's own nodes, headless, no server): ImageScale (lanczos) → SeedVR2Preprocess → VAEEncode →
SeedVR2TemporalChunk → per chunk SeedVR2Conditioning + KSampler (1 step, euler, simple, cfg 1) → SeedVR2TemporalMerge →
VAEDecode → SeedVR2PostProcessing (lab); frames cut to the size → libx264 crf 14, the source's sound copied.

The three MPS workarounds (plan 48), none editing ComfyUI, each asserted so a renamed internal fails as
"ComfyUI changed: <name>" instead of running wrong: (1) the SeedVR2 VAE's cache offload off (CUDA events and streams;
unified memory gains nothing); (2) PyTorch SDPA attention (ComfyUI's MPS default, sub-quadratic, sizes its chunks by
free system RAM); (3) every node call in torch.inference_mode(), as ComfyUI's executor does. On CUDA ComfyUI keeps its
own offload and attention.

stderr is the runner's protocol (core/child.py): progress `<phase> <n>/<total>` (load, encode, dit, decode, post, mux)
and, on a failure the user reads, one line `seedvr2: <plain words>`, then exit 1. Everything else goes to the log."""

import ctypes
import gc
import json
import os
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

PROTO = os.fdopen(os.dup(2), "w", buffering=1)
T0 = time.monotonic()
SEED = 959948902156062  # fixed: the parity golden depends on it


class Refusal(Exception):
    """A failure in words the user can act on."""


def say(line: str) -> None:
    PROTO.write(line + "\n")
    print(f"[{time.monotonic() - T0:6.1f} s] {line}", flush=True)


def need(obj, name: str, where: str):
    """obj.name, or the run fails naming what ComfyUI renamed."""
    if not hasattr(obj, name):
        raise Refusal(f"ComfyUI changed: {where}.{name}")
    return getattr(obj, name)


class _RU(ctypes.Structure):  # rusage_info_v2 up to and past ri_phys_footprint (the kernel writes all of it)
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [(n, ctypes.c_uint64) for n in (
        "user_time", "system_time", "pkg_idle_wkups", "interrupt_wkups", "pageins", "wired_size", "resident_size",
        "phys_footprint", "proc_start_abstime", "proc_exit_abstime", "child_user_time", "child_system_time",
        "child_pkg_idle_wkups", "child_interrupt_wkups", "child_pageins", "child_elapsed_abstime", "diskio_bytesread",
        "diskio_byteswritten")]  # fmt: skip


class Peak:
    """This process's footprint (macOS phys_footprint, else RSS), sampled 5 times a second; the peak per stage."""

    def __init__(self):
        self.lib = ctypes.CDLL("/usr/lib/libproc.dylib") if sys.platform == "darwin" else None
        self.now = self.stage = 0.0
        threading.Thread(target=self._loop, daemon=True).start()

    def gb(self) -> float:
        if self.lib:
            ru = _RU()
            self.lib.proc_pid_rusage(os.getpid(), 2, ctypes.byref(ru))
            return ru.phys_footprint / 2**30
        import resource

        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20

    def _loop(self):
        while True:
            self.stage = max(self.stage, self.gb())
            time.sleep(0.2)

    def take(self) -> float:
        p, self.stage = round(max(self.stage, self.gb()), 2), 0.0
        return p


def probe(path: str) -> dict:
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate",
                        "-of", "json", path], capture_output=True, text=True, check=False)  # fmt: skip
    if r.returncode:
        raise Refusal("The take cannot be read")
    streams = json.loads(r.stdout)["streams"]
    v = next((s for s in streams if s["codec_type"] == "video"), None)
    if not v:
        raise Refusal("Not a video")
    return {"width": v["width"], "height": v["height"], "fps": v["r_frame_rate"],
            "audio": any(s["codec_type"] == "audio" for s in streams)}  # fmt: skip


def upscale(job: dict) -> None:
    W, H = int(job["width"]), int(job["height"])
    tile, color = int(job.get("tiles", 0)), job.get("color", "lab")
    chunk, overlap = int(job.get("chunk", 125)), int(job.get("overlap", 2))
    src_info = probe(job["input"])
    peak, tm, peaks = Peak(), {}, {}
    say("load 0/1")
    sys.path.insert(0, job["comfyui"])
    import numpy as np
    import torch

    mps = torch.backends.mps.is_available() and not torch.cuda.is_available()
    from comfy.cli_args import args as cargs

    for f in ("fp16_unet", "fp16_vae", "use_pytorch_cross_attention", "use_split_cross_attention"):
        need(cargs, f, "comfy.cli_args.args")
    cargs.fp16_unet = cargs.fp16_vae = True  # the fp16 weights (ComfyUI computes the DiT in bf16 where it can)
    if mps:  # workaround 2: SDPA, set before comfy.model_management is imported
        cargs.use_pytorch_cross_attention, cargs.use_split_cross_attention = True, False
    import comfy.ldm.modules.attention as cattn
    import comfy.ldm.seedvr.vae as svae
    import comfy.model_management as mm
    import comfy.sd
    import comfy.utils
    import nodes
    from comfy_extras import nodes_seedvr as sv

    if mps:
        need(svae, "_offload_caches_for", "comfy.ldm.seedvr.vae")
        svae._offload_caches_for = lambda frame_pixels: False  # workaround 1: the VAE's caches stay on the device
        if need(cattn, "optimized_attention", "comfy.ldm.modules.attention").__name__ != "attention_pytorch":
            raise Refusal(f"ComfyUI changed: attention is {cattn.optimized_attention.__name__}, not attention_pytorch")
    names = ("SeedVR2Preprocess", "SeedVR2TemporalChunk", "SeedVR2Conditioning", "SeedVR2TemporalMerge",
             "SeedVR2PostProcessing")  # fmt: skip
    node = {n: need(sv, n, "comfy_extras.nodes_seedvr") for n in names}
    for n in ("ImageScale", "VAEEncode", "VAEDecode", "VAEEncodeTiled", "VAEDecodeTiled", "common_ksampler"):
        need(nodes, n, "nodes")

    def sync():
        torch.mps.synchronize() if mps else torch.cuda.synchronize() if torch.cuda.is_available() else None

    def step(name, fn, *a):
        s = time.time()
        with torch.inference_mode():  # workaround 3: without it autograd keeps every activation
            assert torch.is_inference_mode_enabled()
            r = fn(*a)
        sync()
        tm[name] = round(time.time() - s, 2)
        gc.collect()
        mm.soft_empty_cache()  # as between the POC's stages (its peaks were measured so)
        return r

    s = time.time()
    model = comfy.sd.load_diffusion_model(job["dit"])  # default loading: weights on CPU, moved at first use
    vae = comfy.sd.VAE(sd=comfy.utils.load_torch_file(job["vae"]))
    tm["load"] = round(time.time() - s, 2)
    peaks["load"] = peak.take()
    say("load 1/1")

    first = ["-frames:v", str(job["max_frames"])] if job.get("max_frames") else []  # a short check run
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", job["input"], *first, "-f", "rawvideo", "-pix_fmt", "rgb24",
                          "-"], capture_output=True, check=True).stdout  # fmt: skip
    src = np.frombuffer(raw, np.uint8).reshape(-1, src_info["height"], src_info["width"], 3)
    img = torch.from_numpy(src.copy()).float() / 255.0  # IMAGE: T,H,W,C
    del raw, src
    T = len(img)
    say("encode 0/1")
    resized = step("resize", lambda x: nodes.ImageScale().upscale(x, "lanczos", W, H, "disabled")[0], img)
    pre = step("preprocess", lambda x: node["SeedVR2Preprocess"].execute(x).args[0], resized)
    del img
    to = tile // 4 // 32 * 32  # the tiles' overlap; temporal size 4096 = no temporal tiling
    if tile:
        lat = step("encode", lambda x: nodes.VAEEncodeTiled().encode(vae, x, tile, to, 4096, 8)[0], pre)
    else:
        lat = step("encode", lambda x: nodes.VAEEncode().encode(vae, x)[0], pre)
    del pre
    peaks["encode"] = peak.take()
    say("encode 1/1")

    def dit():
        latents = lat["samples"].shape[2]
        per = chunk if T > chunk else 4 * (latents - 1) + 1  # one pass when it fits
        chunks, ov = node["SeedVR2TemporalChunk"].execute(
            lat, overlap, {"chunking_mode": "manual", "frames_per_chunk": per}).args  # fmt: skip
        outs = []
        say(f"dit 0/{len(chunks)}")
        for c in chunks:
            pos, neg = node["SeedVR2Conditioning"].execute(model, c).args
            outs.append(nodes.common_ksampler(model, SEED, 1, 1.0, "euler", "simple", pos, neg, c, denoise=1.0)[0])
            sync()
            mm.soft_empty_cache()
            say(f"dit {len(outs)}/{len(chunks)}")
        tm["chunks"] = len(chunks)
        return node["SeedVR2TemporalMerge"].execute(outs, [ov]).args[0]

    samp = step("dit", dit)
    peaks["dit"] = peak.take()
    say("decode 0/1")
    if tile:
        dec = step("decode", lambda x: nodes.VAEDecodeTiled().decode(vae, x, tile, to, 4096, 8)[0], samp)
    else:
        dec = step("decode", lambda x: nodes.VAEDecode().decode(vae, x)[0], samp)
    del samp
    peaks["decode"] = peak.take()
    say("decode 1/1")
    say("post 0/1")
    out = step("post", lambda x, r: node["SeedVR2PostProcessing"].execute(x, r, color).args[0], dec, resized)
    del dec, resized
    frames = (out.reshape(-1, *out.shape[-3:])[:T, :H, :W, :3].clamp(0, 1) * 255).round().byte().cpu().numpy()
    del out
    peaks["post"] = peak.take()
    say("post 1/1")
    if job.get("frames"):
        np.save(job["frames"], frames)
    say("mux 0/1")
    s = time.time()
    ff = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r",
                           src_info["fps"], "-i", "-", "-i", job["input"], "-map", "0:v", "-map", "1:a?", "-c:v",
                           "libx264", "-crf", "14", "-preset", "medium", "-pix_fmt", "yuv420p", "-c:a", "copy",
                           "-shortest", job["out"]], stdin=subprocess.PIPE)  # fmt: skip
    ff.stdin.write(frames.tobytes())
    ff.stdin.close()
    if ff.wait():
        raise Refusal("The upscaled video cannot be written")
    tm["mux"] = round(time.time() - s, 2)
    say("mux 1/1")
    import comfyui_version

    report = {"comfyui": comfyui_version.__version__, "device": str(mm.get_torch_device()), "frames": T,
              "size": [W, H], "tiles": tile, "chunks": tm.pop("chunks"), "sound": src_info["audio"], "seconds": tm,
              "total_s": round(sum(tm.values()), 2), "peak_gb": max(peaks.values()), "peaks_gb": peaks,
              "dit_dtype": str(model.model.get_dtype()), "workarounds": mps}  # fmt: skip
    Path(job["report"]).write_text(json.dumps(report, indent=1))


def main() -> int:
    if len(sys.argv) != 2:
        say("seedvr2: usage: upscale.py JOB.json")
        return 2
    try:
        job = json.loads(Path(sys.argv[1]).read_text())
        log = open(job["log"], "a", buffering=1)  # noqa: SIM115  (kept open: the process's stdout and stderr)
    except (OSError, ValueError, KeyError, TypeError) as e:
        say(f"seedvr2: The job file cannot be read ({e})")
        return 1
    os.dup2(log.fileno(), 1)
    os.dup2(log.fileno(), 2)
    sys.stdout = sys.stderr = log
    print(f"--- {time.strftime('%F %T')} {sys.argv[1]}", flush=True)
    try:
        upscale(job)
        return 0
    except Refusal as e:
        say(f"seedvr2: {e}")
    except Exception as e:  # noqa: BLE001  (the one line the user sees; the trace goes to the log)
        traceback.print_exc()
        say(f"seedvr2: The upscale failed ({type(e).__name__}: {str(e)[:200]})")
    return 1


if __name__ == "__main__":
    sys.exit(main())
