"""The seedvr2 pack (plan 48, Upscale; runtime native): SeedVR2 runs through core ComfyUI's own nodes in a child Python
process (child/upscale.py, core.child.run) on the runner's interpreter, whose venv carries the seedvr2 extra
(runner_service/pyproject.toml). ComfyUI is GPL-3.0: setup fetches its pinned commit on first use (the owner's fork,
then upstream) into the runner's cache; only the child puts it on sys.path, nothing here imports it. Nothing stays
resident after a run (the child exits).

Phase 0 (the spike): the fetch and the child. The stage, model.yaml and the workflow are phase 1."""

import importlib.util
import os
import sys
from pathlib import Path

import config
from core import child
from core.graph import RunError

PACK = Path(__file__).resolve().parent
CHILD = PACK / "child/upscale.py"
COMFYUI_REV = "4fcb66254e833ef1f22a81f8bcdd033b57579618"  # v0.46.4
COMFYUI_URLS = ("https://github.com/janishar/Comfy-UI.git", "https://github.com/comfyanonymous/ComfyUI.git")
EXTRA_MODULES = ("av", "comfy_aimdo", "comfy_kitchen", "scipy", "torchsde")  # the seedvr2 extra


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
            "Upscale is not installed: uv sync --extra torch --extra revoice --extra seedvr2 (runner_service)"
        )
    if not (comfyui_src() / child.OK).exists():
        child.fetch_commit(comfyui_src(), COMFYUI_URLS, COMFYUI_REV, "Upscale", "ComfyUI")


if __name__ == "__main__":  # make seedvr2
    setup()
    print(f"seedvr2: the runner's venv has the extra, ComfyUI {comfyui_src()}")
