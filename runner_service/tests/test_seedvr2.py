"""The seedvr2 pack, phase 0 (plan 48): setup's refusal and the child's ComfyUI checks without the models; with
SEEDVR2_REAL=1 (the seedvr2 extra, ComfyUI fetched: make seedvr2; the 3B weights on disk, about 37 GB free) the parity
test: Lost Lamb shot 1's H3 draft (864x480, 124 frames) to 1280x736 against tests/golden/seedvr2/lost-lamb-shot1-3b-1280.json
(the frames bit-identical, else each frame's mean absolute difference from the POC's frames under 1.0 of 255; sharpness
and flicker within 5 %, the peak within 10 %). GOTCHAS.md "Moving the pin" says when to run it.

`python tests/test_seedvr2.py FRAMES.npy` prints a golden's values for frames (the POC's: --reseed by hand)."""

import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

from core.graph import RunError
from packs.seedvr2 import native

GOLDEN = Path(__file__).parent / "golden/seedvr2/lost-lamb-shot1-3b-1280.json"
REAL = os.environ.get("SEEDVR2_REAL") == "1"
MODELS = Path(os.environ.get("HELMSTUDIO_MODELS", "~/GenAI/models")).expanduser() / "seedvr2-3b-comfy"
POC = Path(os.environ.get("SEEDVR2_POC", "~/GenAI/upscale-poc")).expanduser()
B = 96  # the static block's side, for flicker


def metrics(frames: np.ndarray) -> dict:
    """Sharpness (the Laplacian's variance, mean over frames) and flicker (the mean frame-to-frame change in the block
    of B px that changes least), on luma; plus each frame's SHA-256."""
    g = (frames[..., :3].astype(np.float32) @ np.array([0.299, 0.587, 0.114], np.float32)).round()
    lap = g[:, :-2, 1:-1] + g[:, 2:, 1:-1] + g[:, 1:-1, :-2] + g[:, 1:-1, 2:] - 4 * g[:, 1:-1, 1:-1]
    d = np.abs(np.diff(g, axis=0)).mean(0)
    h, w = d.shape[0] // B, d.shape[1] // B
    by, bx = np.unravel_index(d[: h * B, : w * B].reshape(h, B, w, B).mean((1, 3)).argmin(), (h, w))
    block = g[:, by * B : (by + 1) * B, bx * B : (bx + 1) * B]
    return {"sharpness": round(float(lap.var(axis=(1, 2)).mean()), 1),
            "flicker": round(float(np.abs(np.diff(block, axis=0)).mean()), 3),
            "frames_sha256": [hashlib.sha256(f.tobytes()).hexdigest() for f in frames]}  # fmt: skip


def test_metrics_see_sharpness_and_flicker():
    rng = np.random.default_rng(0)
    flat = np.full((4, 192, 192, 3), 128, np.uint8)
    noisy = rng.integers(0, 255, (4, 192, 192, 3), dtype=np.uint8)
    m, n = metrics(flat), metrics(noisy)
    assert m["sharpness"] == 0 and m["flicker"] == 0 and n["sharpness"] > 1000 and n["flicker"] > 10
    assert len(set(n["frames_sha256"])) == 4


def test_setup_without_the_seedvr2_extra_names_the_fix(monkeypatch):
    monkeypatch.setattr(native, "EXTRA_MODULES", ("no_such_module_seedvr2",))
    assert not native.ready()
    with pytest.raises(RunError, match="--extra seedvr2"):
        native.setup()


def test_comfyui_is_fetched_by_its_commit_into_the_runner_cache(monkeypatch, tmp_path):
    got = []
    monkeypatch.setattr(native, "has_extra", lambda: True)
    monkeypatch.setattr(native.config, "CACHE", tmp_path)
    monkeypatch.setattr(native.child, "fetch_commit", lambda *a: got.append(a))
    native.setup()
    assert got == [
        (tmp_path / "seedvr2/comfyui-4fcb6625", native.COMFYUI_URLS, native.COMFYUI_REV, "Upscale", "ComfyUI")
    ]
    assert native.COMFYUI_URLS[0].startswith("https://github.com/janishar/")  # the owner's fork, then upstream


def child(tmp: Path, comfyui: Path, **job) -> subprocess.CompletedProcess:
    j = {"input": str(tmp / "in.mp4"), "width": 64, "height": 64, "dit": "x", "vae": "x", "comfyui": str(comfyui),
         "out": str(tmp / "out.mp4"), "report": str(tmp / "report.json"), "log": str(tmp / "upscale.log")} | job  # fmt: skip
    (tmp / "job.json").write_text(json.dumps(j))
    return subprocess.run([str(native.python()), "-I", str(native.CHILD), str(tmp / "job.json")], capture_output=True,
                          text=True, check=False, timeout=600)  # fmt: skip


@pytest.mark.skipif(not native.ready(), reason="make seedvr2: the seedvr2 extra and ComfyUI")
def test_a_renamed_comfyui_internal_fails_in_words(tmp_path):
    """A copy of the pinned ComfyUI with the VAE's offload hook renamed: the child refuses, it never runs unpatched."""
    import shutil

    fake = tmp_path / "comfyui"
    shutil.copytree(native.comfyui_src(), fake, ignore=shutil.ignore_patterns("__pycache__"))
    vae = fake / "comfy/ldm/seedvr/vae.py"
    vae.write_text(vae.read_text().replace("_offload_caches_for", "_offload_renamed"))
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=s=32x32:d=0.2", str(tmp_path / "in.mp4")],
                   check=True)  # fmt: skip
    r = child(tmp_path, fake)
    import torch

    if torch.backends.mps.is_available():
        assert r.returncode == 1 and "seedvr2: ComfyUI changed: comfy.ldm.seedvr.vae._offload_caches_for" in r.stderr
    else:  # CUDA keeps ComfyUI's own offload: nothing patched, nothing to refuse (the weights then fail to load)
        assert r.returncode == 1


@pytest.mark.skipif(not REAL, reason="SEEDVR2_REAL=1: the seedvr2 extra, ComfyUI and the 3B weights")
def test_real_lost_lamb_shot1_3b_against_its_golden(tmp_path):
    want = json.loads(GOLDEN.read_text())
    r = child(tmp_path, native.comfyui_src(), input=str(POC / "in/draft864.mp4"), width=1280, height=736,
              dit=str(MODELS / "seedvr2_3b_fp16.safetensors"), vae=str(MODELS / "seedvr2_ema_vae_fp16.safetensors"),
              frames=str(tmp_path / "frames.npy"))  # fmt: skip
    assert r.returncode == 0, r.stderr
    report = json.loads((tmp_path / "report.json").read_text())
    frames = np.load(tmp_path / "frames.npy")
    got = metrics(frames)
    assert frames.shape == (124, 736, 1280, 3) and report["chunks"] == 1 and report["sound"]
    if got["frames_sha256"] != want["frames_sha256"]:  # not bit-identical: each frame close to the POC's
        ref = np.load(POC / want["poc_frames"], mmap_mode="r")
        mad = [float(np.abs(frames[i].astype(np.int16) - ref[i]).mean()) for i in range(len(ref))]
        assert max(mad) < 1.0, max(mad)
    assert abs(got["sharpness"] / want["sharpness"] - 1) < 0.05 and abs(got["flicker"] / want["flicker"] - 1) < 0.05
    assert abs(report["peak_gb"] / want["peak_gb"] - 1) < 0.10, report


if __name__ == "__main__":
    m = metrics(np.load(sys.argv[1]))
    print(json.dumps({k: v for k, v in m.items() if k != "frames_sha256"}), len(m["frames_sha256"]))
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if out:
        out.write_text(json.dumps(m))
