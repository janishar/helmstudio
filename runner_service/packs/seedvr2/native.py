"""The seedvr2 pack (plan 48, Upscale; runtime native): SeedVR2 runs through core ComfyUI's own nodes in a child Python
process (child/upscale.py, core.child.run) on the runner's interpreter, whose venv carries the seedvr2 extra
(runner_service/pyproject.toml). ComfyUI is GPL-3.0: setup fetches its pinned commit on first use (the owner's fork,
then upstream) into the runner's cache; only the child puts it on sys.path, nothing here imports it. Nothing stays
resident after a run (the child exits).

upscale: the source's MP4 → the child (ImageScale → SeedVR2 → the frames cut to the size → libx264, the source's sound
copied) → the Video value; the report (Text, resolved.texts `upscale.report`) holds each stage's time, the peak, the
chunks and the tiles. Stop kills the child at once (core.child); the partial output goes with the temp folder."""

import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

import config
from core import child, media
from core.graph import RunError

PACK = Path(__file__).resolve().parent
CHILD = PACK / "child/upscale.py"
COMFYUI_REV = "4fcb66254e833ef1f22a81f8bcdd033b57579618"  # v0.46.4
COMFYUI_URLS = ("https://github.com/janishar/Comfy-UI.git", "https://github.com/comfyanonymous/ComfyUI.git")
EXTRA_MODULES = ("av", "comfy_aimdo", "comfy_kitchen", "scipy", "torchsde")  # the seedvr2 extra
TILE_PX = 512  # tiles on: the VAE's tile (the POC's and phase 0's measured runs)
IDLE_S = 3600  # the child's own limit between progress lines: a 20 s decode at 1080p prints none for many minutes
# the child's stage → (the phase's words, the stage's phase id); post (the colour match) is part of Sound
PHASES = {"load": ("loading the model", "load"), "encode": ("encoding", "encode"), "dit": ("upscaling", "dit"),
          "decode": ("decoding", "decode"), "post": ("matching the colour", "mux"), "mux": ("copying the sound", "mux")}  # fmt: skip


def home() -> Path:
    return Path(os.environ.get("SEEDVR2_HOME") or config.CACHE / "seedvr2").expanduser()


def python() -> Path:
    """The runner's own interpreter: the child needs the runner_service venv synced with the seedvr2 extra."""
    return Path(sys.executable)


def comfyui_src() -> Path:
    return home() / f"comfyui-{COMFYUI_REV[:8]}"


def has_extra() -> bool:
    return all(importlib.util.find_spec(m) for m in EXTRA_MODULES)


def ready() -> bool:
    return has_extra() and (comfyui_src() / child.OK).exists()


def setup() -> None:
    """Fetch ComfyUI when missing (owner: "downloading comfyui in runner only"). Its packages are the runner's seedvr2
    extra, not installed here: a runner without them is refused with the fix."""
    if not has_extra():
        raise RunError(
            "Upscale is not installed: uv sync --extra torch --extra revoice --extra seedvr2 --extra yue2 (runner_service)"
        )
    if not (comfyui_src() / child.OK).exists():
        child.fetch_commit(comfyui_src(), COMFYUI_URLS, COMFYUI_REV, "Upscale", "ComfyUI")


def ensure(ctx) -> None:
    if not ready():
        ctx.progress(1, 1, "setting up Upscale (first use)")
        try:
            setup()
        except OSError as e:
            raise RunError(f"{ctx.node}: Upscale's setup failed ({e.strerror or e})") from None


def upscale(ctx, params: dict, inputs: dict) -> dict:
    src, model = params["source"], inputs["model"]
    ensure(ctx)
    dit, vae = model.files("dit"), model.files("vae")
    if not dit or not vae:
        raise RunError(f"{ctx.node}: No Upscale model: Models")
    with tempfile.TemporaryDirectory(prefix="seedvr2-") as tmp:
        tmp = Path(tmp)
        (tmp / "in.mp4").write_bytes(src["data"])
        job = {"input": str(tmp / "in.mp4"), "width": int(params["width"]), "height": int(params["height"]),
               "dit": str(dit[0]), "vae": str(vae[0]), "comfyui": str(comfyui_src()),
               "tiles": TILE_PX if params["tiles"] == "on" else 0, "color": params["color"],
               "out": str(tmp / "out.mp4"), "report": str(tmp / "report.json"), "log": str(tmp / "upscale.log")}  # fmt: skip
        (tmp / "job.json").write_text(json.dumps(job))
        child.run(ctx, [str(python()), "-I", str(CHILD), str(tmp / "job.json")], cwd=tmp, name="seedvr2",
                  phases=PHASES, idle_s=IDLE_S, env={"PYTORCH_ENABLE_MPS_FALLBACK": "1"})  # fmt: skip
        report = json.loads((tmp / "report.json").read_text())
        try:
            video = media.video_value(tmp / "out.mp4", tmp)
        except media.MediaError as e:
            raise RunError(f"{ctx.node}: reading back the upscaled video failed: {e}") from None
    return {"video": video, "report": json.dumps(report)}


if __name__ == "__main__":  # make seedvr2
    setup()
    print(f"seedvr2: the runner's venv has the extra, ComfyUI {comfyui_src()}")
