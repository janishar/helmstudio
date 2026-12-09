"""The yue2 pack against upstream's own code path (runner_service/tests/golden/yue2/, recorded by
tests/golden/record_yue2.py: one YuE2Pipeline call, bf16 model, fp32 VAE): runs the pack's workflow in-process
(graph.run with a real residency manager, test_qwen_golden.Bench) with the golden's settings and compares the score
(exact), then the whole PCM by hash (the same seed repeats exactly on the same machine) and its first 2 s byte for
byte, else RMS and peak within 2 %; the take carries its score. Loads about 7.3 GB, peaks near 10: one YuE2 run at a
time, never beside another process that holds a model.

    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 python tests/test_yue2_golden.py
    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 pytest -m gpu -s tests/test_yue2_golden.py
"""

import hashlib
import io
import json
import sys
import time
import wave
from pathlib import Path

import numpy as np
import pytest

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

from test_qwen_golden import Bench

GOLDEN = HERE / "golden" / "yue2"
NAME = "song-s831001"


class SongBench(Bench):
    def nodes(self, case: dict) -> dict:
        wf = next(w for p in self.packs for w in p.workflows if w["id"] == "yue2")
        nodes = json.loads(json.dumps(wf["nodes"]))
        nodes["prompt"]["params"]["text"] = case["prompt"]
        nodes["seed"]["params"]["seed"] = case["seed"]
        nodes["compose"]["params"] |= {"lyrics": case["lyrics"], "plan": case["plan"]}
        return nodes


def frames(wav: bytes) -> tuple[bytes, int]:
    with wave.open(io.BytesIO(wav)) as w:
        assert (w.getnchannels(), w.getsampwidth()) == (2, 2)
        return w.readframes(w.getnframes()), w.getframerate()


def case(bench: SongBench) -> dict:
    s = json.loads((GOLDEN / f"{NAME}.json").read_text())
    t = time.monotonic()
    r = bench.run(bench.nodes(s))
    r["total_s"] = round(time.monotonic() - t, 1)
    pcm, rate = frames(r.pop("png"))
    head, _ = frames((GOLDEN / f"{NAME}.wav").read_bytes())
    x = np.frombuffer(pcm, "<i2").astype(np.float64) / 32767
    abc, plan = r["meta"]["score"]
    r["score_exact"] = abc == (GOLDEN / f"{NAME}.abc").read_bytes() and plan == s["plan"]
    r["exact"] = hashlib.sha256(pcm).hexdigest() == s["sha256"]
    r["head_exact"] = pcm[: len(head)] == head
    r["duration_s"] = round(len(pcm) / 4 / rate, 4)
    r["rms"], r["peak"] = round(float(np.sqrt((x**2).mean())), 4), round(float(np.abs(x).max()), 4)
    close = abs(r["rms"] - s["rms"]) <= 0.02 * s["rms"] and abs(r["peak"] - s["peak"]) <= 0.02 * s["peak"]
    r["ok"] = (
        rate == s["sample_rate"] and r["duration_s"] == s["duration_s"] and r["score_exact"] and (r["exact"] or close)
    )
    return r


@pytest.fixture(scope="module")
def bench():
    pytest.importorskip("torch")
    pytest.importorskip("yue2", reason="the yue2 extra")
    from core import pack

    if not (pack.models_root() / "YuE2-3B").is_dir():
        pytest.skip("YuE2-3B is not in the models folder")
    b = SongBench()
    yield b
    b.residency.unload()


KEYS = ("ok", "score_exact", "exact", "head_exact", "duration_s", "rms", "peak", "s", "peak_gb", "total_s")


@pytest.mark.gpu
def test_matches_the_golden(bench):
    r = case(bench)
    print(NAME, {k: r[k] for k in KEYS})
    assert r["ok"] and r["exact"]


if __name__ == "__main__":
    b = SongBench()
    r = case(b)
    print(NAME, {k: r[k] for k in KEYS})
    b.residency.unload()
