"""Plan 82's upscale packs against their goldens (runner_service/tests/golden/upscale/, recorded by
tests/golden/record_upscale.py): 8 frames of two clips, an LTX anime shot (480x256) and an H3 real one (480x272), both
cropped from 960x5xx shots with a short tone as their sound, made 2x by Fast (realesrgan anime), Sharp (realesrgan
general) and Natural (pipersr). Each run's frames against the recorded MP4's: PSNR at least 40 dB, the sound copied.
Mac only: the real weights in the models folder, MPS, pipersr built (make pipersr).

    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 pytest -m gpu tests/test_upscale_golden.py
"""

import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

from core import media

GOLDEN = Path(__file__).resolve().parent / "golden" / "upscale"
MODELS = Path(os.environ.get("HELMSTUDIO_MODELS", "~/GenAI/models")).expanduser()
CLIPS = {"s12-anime-ltx": (480, 256), "s7-real-h3": (480, 272)}
METHODS = {"anime": "realesr-animevideov3.pth", "general": "realesr-general-x4v3.pth", "natural": None}
MIN_PSNR = 40.0

pytestmark = pytest.mark.gpu


class Ctx:
    node, device = "upscale", "mps"

    def check(self) -> None:
        pass

    def progress(self, *a, **kw) -> None:
        pass


class Model:
    def __init__(self, variant: str) -> None:
        self.variant = variant

    def files(self, component):
        if self.variant == "natural":
            return [MODELS / "PiperSR-2x" / f for f in ("a", "b", "c")]  # the stage checks there are three
        return [MODELS / "Real-ESRGAN" / METHODS[self.variant]]

    def folder(self, component=None):
        return MODELS / "PiperSR-2x"


def run(method: str, name: str) -> dict:
    """The stage's output for one clip at 2x (the Video value and the report)."""
    w, h = CLIPS[name]
    params = {"source": {"data": (GOLDEN / f"{name}.mp4").read_bytes()}, "width": 2 * w, "height": 2 * h}
    if method == "natural":
        from packs.pipersr import native as stage
    else:
        from packs.realesrgan import torch as stage
    return stage.upscale(Ctx(), params, {"model": Model(method)})


def frames(mp4: Path, w: int, h: int) -> np.ndarray:
    raw = subprocess.run(media.raw_decode(mp4), capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, h, w, 3)


def psnr(a: np.ndarray, b: np.ndarray) -> float:
    mse = float(((a.astype(np.float64) - b.astype(np.float64)) ** 2).mean())
    return float("inf") if mse == 0 else 10 * np.log10(255**2 / mse)


def ready(method: str) -> bool:
    if method == "natural":
        from packs.pipersr import native

        return native.BINARY.is_file() and (MODELS / "PiperSR-2x" / native.MODEL).is_dir()
    torch = pytest.importorskip("torch")
    return torch.backends.mps.is_available() and (MODELS / "Real-ESRGAN" / METHODS[method]).is_file()


@pytest.mark.parametrize("name", list(CLIPS))
@pytest.mark.parametrize("method", list(METHODS))
def test_against_the_golden(method, name, tmp_path):
    if not ready(method):
        pytest.skip(f"{method}: weights, MPS or make pipersr")
    w, h = CLIPS[name]
    out = run(method, name)
    (tmp_path / "out.mp4").write_bytes(out["video"]["mp4"])
    got = frames(tmp_path / "out.mp4", 2 * w, 2 * h)
    want = frames(GOLDEN / f"{name}.{method}.mp4", 2 * w, 2 * h)
    assert got.shape == want.shape == (8, 2 * h, 2 * w, 3)
    assert out["video"]["has_audio"]
    assert psnr(got, want) >= MIN_PSNR
