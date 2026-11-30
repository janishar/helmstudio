"""The seedvr2 pack (plan 48): its registry values equal the canonical fixtures; the upscale stage end to end with a fake
child (the job it writes, the phases, the Video value and report); setup's refusal and the child's ComfyUI checks
without the models; with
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
from conftest import CONTRACTS

from core import media
from core.graph import RunError
from packs.seedvr2 import native

FIXTURES = CONTRACTS / "fixtures/registry"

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


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"seedvr2.{key}.valid.json").read_text())


def test_nodes_workflows_and_models_match_the_fixtures():
    from core import registry

    values = registry.build("native")[0]
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "seedvr2"] == fixture("workflows")[
        "workflows"
    ]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "seedvr2"]
    (want,) = fixture("models")["models"]
    assert {k: got[k] for k in ("id", "family", "title", "media", "runtimes")} == {
        k: want[k] for k in ("id", "family", "title", "media", "runtimes")}  # fmt: skip
    keys = ("id", "title", "dir", "source", "precisions")
    assert [{k: v[k] for k in keys} for v in got["variants"]] == [{k: v[k] for k in keys} for v in want["variants"]]


FAKE_CHILD = """
import json, subprocess, sys
job = json.load(open(sys.argv[1]))
json.dump(job, open(job["out"] + ".job.json", "w"))
for s in ("load", "encode", "dit", "decode", "post", "mux"):
    print(f"{s} 1/1", file=sys.stderr, flush=True)
subprocess.run(["ffmpeg", "-v", "error", "-i", job["input"], "-vf", f"scale={job['width']}:{job['height']}",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "copy", job["out"]], check=True)
json.dump({"frames": 24, "size": [job["width"], job["height"]], "tiles": job["tiles"], "chunks": 1, "sound": True,
           "seconds": {"dit": 1.0}, "total_s": 1.0, "peak_gb": 30.1}, open(job["report"], "w"))
"""


class Ctx:
    node = "upscale"

    def __init__(self) -> None:
        self.seen = []

    def check(self) -> None:
        pass

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((phase, phase_id))


class Model:
    def __init__(self, files: bool = True) -> None:
        self.has = files

    def files(self, component):
        return [Path(f"/models/{component}.safetensors")] if self.has else []


def test_upscale_runs_the_child_and_keeps_the_sound(tmp_path, monkeypatch):
    script = tmp_path / "fake_child.py"
    script.write_text(FAKE_CHILD)
    monkeypatch.setattr(native, "CHILD", script)
    monkeypatch.setattr(native, "ready", lambda: True)
    clip = tmp_path / "in.mp4"
    media.ffmpeg(["-f", "lavfi", "-i", "color=c=gray:s=64x48:r=24:d=1", "-f", "lavfi", "-i", "sine=f=330:d=1",
                  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(clip)])  # fmt: skip
    ctx = Ctx()
    out = native.upscale(ctx, {"source": {"data": clip.read_bytes()}, "width": 128, "height": 96, "tiles": "on",
                               "color": "lab"}, {"model": Model()})  # fmt: skip
    v = out["video"]
    assert v["poster"].size == (128, 96) and v["has_audio"] and v["frames"] == 24
    assert json.loads(out["report"])["tiles"] == native.TILE_PX
    assert ctx.seen[-1] == ("copying the sound", "mux")  # progress is polled: a quick child shows its last line
    with pytest.raises(RunError, match="No Upscale model: Models"):
        native.upscale(ctx, {"source": {"data": b""}, "width": 128, "height": 96, "tiles": "off", "color": "lab"},
                       {"model": Model(files=False)})  # fmt: skip


def test_the_peak_formula_is_the_measured_one():
    from core.pack import compile_formula, evaluate

    (node,) = [n for n in fixture("nodes")["nodes"] if n["kind"] == "seedvr2/upscale"]
    code = compile_formula(node["peak_gb"], {"width", "height", "tiles", "frames"})
    at = lambda w, h, t: evaluate(code, {"width": w, "height": h, "tiles": t, "frames": 124})
    assert 37 < at(1280, 736, "off") < 38.5 and 27 < at(1280, 736, "on") < 29  # measured 37.4 and 27.5
    assert at(640, 368, "off") == 30  # the encode's floor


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
