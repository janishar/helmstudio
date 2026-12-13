"""The pipersr pack (plan 82): its registry values equal the canonical fixtures; the upscale stage with a fake caller
(ffmpeg's 2x in place of pipersr: the pipeline, sizes, the sound copied, Stop, ffmpeg's failure in words); the real
caller (make pipersr) on a frame bigger than the model when the weights are on this Mac. The goldens:
tests/test_upscale_golden.py (-m gpu)."""

import json
import os
import subprocess
import time
from pathlib import Path

import numpy as np
import pytest
from conftest import CONTRACTS

from core import media
from core.graph import Cancelled, RunError
from packs.pipersr import native

FIXTURES = CONTRACTS / "fixtures/registry"
WEIGHTS = Path(os.environ.get("HELMSTUDIO_MODELS", "~/GenAI/models")).expanduser() / "PiperSR-2x" / native.MODEL


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"pipersr.{key}.valid.json").read_text())


def test_nodes_workflows_models_and_licence_match_the_fixtures():
    from core import registry

    values = registry.build("native")[0]
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "pipersr"] == fixture("workflows")[
        "workflows"
    ]
    (want,) = fixture("models")["models"]
    got = [m for m in values["models"]["models"] if m["family"] == "pipersr"]
    keys = ("id", "family", "title", "media", "runtimes")
    if got:  # published on a Mac only (devices [mps])
        assert {k: got[0][k] for k in keys} == {k: want[k] for k in keys}
        keys = ("id", "title", "dir", "source", "precisions")
        assert [{k: v[k] for k in keys} for v in got[0]["variants"]] == [
            {k: v[k] for k in keys} for v in want["variants"]
        ]
        (lic,) = [x for x in values["models"]["licences"] if x["id"] == "pipersr"]
        assert lic == fixture("models")["licences"][0]
        assert "Powered by PiperSR from ModelPiper — https://modelpiper.com" in lic["text"]


FAKE = """#!/bin/sh
[ -n "$PIPERSR_FAKE_SLEEP" ] && sleep "$PIPERSR_FAKE_SLEEP"
echo "upscale $4/$4" >&2
exec ffmpeg -v error -f rawvideo -pix_fmt rgb24 -s "$2x$3" -i - -vf scale=iw*2:ih*2:flags=neighbor -f rawvideo -pix_fmt rgb24 -
"""


class Ctx:
    node = "upscale"

    def __init__(self, stop_after: float | None = None) -> None:
        self.seen, self.t0, self.stop_after = [], time.monotonic(), stop_after

    def check(self) -> None:
        if self.stop_after is not None and time.monotonic() - self.t0 > self.stop_after:
            raise Cancelled

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((step, of, phase_id))


class Model:
    def __init__(self, folder: Path, n: int = 3) -> None:
        self.dir, self.n = folder, n

    def files(self, component):
        return [self.dir / native.MODEL / f"f{i}" for i in range(self.n)]

    def folder(self, component=None):
        return self.dir


@pytest.fixture
def fake(tmp_path, monkeypatch) -> Path:
    b = tmp_path / "pipersr"
    b.write_text(FAKE)
    b.chmod(0o755)
    monkeypatch.setattr(native, "BINARY", b)
    return b


def clip(tmp_path: Path, frames: int = 12, sound: bool = True) -> bytes:
    out = tmp_path / "in.mp4"
    args = ["-f", "lavfi", "-i", f"testsrc=s=64x36:r=24:d={frames / 24}"]
    args += ["-f", "lavfi", "-i", f"sine=f=330:d={frames / 24}", "-c:a", "aac"] if sound else []
    media.ffmpeg([*args, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest", str(out)])
    return out.read_bytes()


def test_upscale_pipes_the_frames_and_copies_the_sound(tmp_path, fake):
    ctx = Ctx()
    out = native.upscale(ctx, {"source": {"data": clip(tmp_path)}, "width": 200, "height": 112},
                         {"model": Model(tmp_path)})  # fmt: skip
    v, report = out["video"], json.loads(out["report"])
    assert v["poster"].size == (200, 112) and v["frames"] == 12 and v["has_audio"]  # 2x, then lanczos to the size
    assert ctx.seen[0][2] == "load" and (12, 12, "upscale") in ctx.seen and ctx.seen[-1][2] == "mux"
    assert report["from"] == [64, 36] and report["size"] == [200, 112] and report["sound"]
    (tmp_path / "o.mp4").write_bytes(v["mp4"])
    a, b = media.probe(tmp_path / "in.mp4")["audio"], media.probe(tmp_path / "o.mp4")["audio"]
    assert (a["codec_name"], a["duration_ts"]) == (b["codec_name"], b["duration_ts"])


def test_upscale_at_exactly_2x_without_sound(tmp_path, fake):
    out = native.upscale(Ctx(), {"source": {"data": clip(tmp_path, 3, sound=False)}, "width": 128, "height": 72},
                         {"model": Model(tmp_path)})  # fmt: skip
    assert out["video"]["poster"].size == (128, 72) and not out["video"]["has_audio"]


def test_stop_kills_the_pipeline(tmp_path, fake, monkeypatch):
    monkeypatch.setenv("PIPERSR_FAKE_SLEEP", "30")
    t = time.monotonic()
    with pytest.raises(Cancelled):
        native.upscale(Ctx(stop_after=0.5), {"source": {"data": clip(tmp_path)}, "width": 128, "height": 72},
                       {"model": Model(tmp_path)})  # fmt: skip
    assert time.monotonic() - t < 10
    ps = subprocess.run(["pgrep", "-f", str(fake)], check=False, capture_output=True, text=True).stdout
    assert not ps.strip()


def test_failures_in_words(tmp_path, fake, monkeypatch):
    with pytest.raises(RunError, match="No Upscale model: Models"):
        native.upscale(Ctx(), {"source": {"data": b""}, "width": 64, "height": 32}, {"model": Model(tmp_path, 0)})
    fake.write_text("#!/bin/sh\necho 'pipersr: cannot load the model (gone)' >&2\nexit 1\n")
    with pytest.raises(RunError, match="cannot load the model"):
        native.upscale(Ctx(), {"source": {"data": clip(tmp_path)}, "width": 128, "height": 72},
                       {"model": Model(tmp_path)})  # fmt: skip
    monkeypatch.setattr(native, "BINARY", tmp_path / "none")
    with pytest.raises(RunError, match="make pipersr"):
        native.upscale(Ctx(), {"source": {"data": b""}, "width": 64, "height": 32}, {"model": Model(tmp_path)})


@pytest.mark.skipif(not (native.BINARY.is_file() and WEIGHTS.is_dir()), reason="make pipersr and the PiperSR weights")
def test_the_real_caller_tiles_a_big_frame_as_it_runs_its_parts():
    """A 1340x760 frame goes in 4 tiles of 1280x720: each tile's core equals that 1280x720 part run alone."""
    rng = np.random.default_rng(0)
    f = rng.integers(0, 255, (760, 1340, 3), dtype=np.uint8)
    f = np.ascontiguousarray(np.repeat(np.repeat(f[::4, ::4], 4, 0), 4, 1)[:760, :1340])  # smooth enough to upscale

    def up(a):
        h, w, _ = a.shape
        r = subprocess.run([str(native.BINARY), str(WEIGHTS), str(w), str(h), "1"], input=a.tobytes(),
                           capture_output=True, check=True)  # fmt: skip
        assert r.stderr.decode().strip() == "upscale 1/1"
        return np.frombuffer(r.stdout, np.uint8).reshape(2 * h, 2 * w, 3)

    full, o = up(f), 2 * 16  # the overlap, at 2x
    tl, br = up(np.ascontiguousarray(f[:720, :1280])), up(np.ascontiguousarray(f[40:, 60:]))
    assert (full[: 1440 - o, : 2560 - o] == tl[: 1440 - o, : 2560 - o]).all()
    assert (full[80 + o :, 120 + o :] == br[o:, o:]).all()
    small = up(np.ascontiguousarray(f[:300, :500]))  # padded to 640x360, cropped back
    assert small.shape == (600, 1000, 3)
