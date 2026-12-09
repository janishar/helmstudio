"""The yue2 pack against upstream's own code path (runner_service/tests/golden/yue2/, recorded by
tests/golden/record_yue2.py: one YuE2Pipeline call, bf16 model, fp32 VAE): runs the pack's workflow in-process
(graph.run with a real residency manager, test_qwen_golden.Bench) with the golden's settings and compares the score
(exact), then the whole PCM by hash (the same seed repeats exactly on the same machine) and its first 2 s byte for
byte, else RMS and peak within 2 %; the take carries its score. Loads about 7.3 GB, peaks near 10: one YuE2 run at a
time, never beside another process that holds a model.

    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 python tests/test_yue2_golden.py
    uv run --extra torch --extra revoice --extra seedvr2 --extra yue2 pytest -m gpu -s tests/test_yue2_golden.py

Also a cover (a made-up 32 s tune as the Source, SheetSage2 in its child: needs the Covers add-on and `make
sheetsage`) and a score render (the golden's own ABC through yue2-score). They have no upstream reference, so they
check the score and that the audio is sound, not a hash.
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

import test_qwen_golden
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


SRC_KEY = "u/golden/cover-source.wav"
LYRICS = "[Verse]\nSmall lights wake along the street\nMorning on my tired feet\n\n[Chorus]\nCarry me on, carry me home\nI will not walk alone"


def source_wav(seconds: int = 32, rate: int = 22050) -> bytes:
    """A made-up tune (C major, 100 BPM, decaying tones over a bass): enough notes for SheetSage2, no repo file."""
    tune = [60, 62, 64, 67, 64, 62, 60, 64, 67, 69, 67, 64, 62, 64, 62, 60]
    beat = 0.6
    x = np.zeros(seconds * rate)
    t = np.arange(int(beat * rate)) / rate
    for i in range(int(seconds / beat)):
        t0 = int(i * beat * rate)
        for note, gain in ((tune[i % 16] + 12, 0.5), (tune[i // 4 * 4 % 16] - 12, 0.3)):
            f = 440 * 2 ** ((note - 69) / 12)
            tone = sum(np.sin(2 * np.pi * f * k * t) / k for k in (1, 2, 3)) * np.exp(-3 * t)
            x[t0 : t0 + len(t)] += gain * tone[: len(x) - t0]
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1), w.setsampwidth(2), w.setframerate(rate)
        w.writeframes((x / np.abs(x).max() * 0.8 * 32767).astype("<i2").tobytes())
    return buf.getvalue()


def audio_value(data: bytes, seconds: float) -> dict:
    return {"take_id": "00000000-0000-4000-8000-0000000000a1", "kind": "audio", "key": SRC_KEY,
            "content_type": "audio/wav", "bytes": len(data), "etag": hashlib.sha256(data).hexdigest()[:32],
            "duration_s": seconds, "has_audio": True}  # fmt: skip


def workflow(bench: SongBench, wid: str) -> dict:
    wf = next(w for p in bench.packs for w in p.workflows if w["id"] == wid)
    return json.loads(json.dumps(wf["nodes"]))


def check_audio(r: dict) -> float:
    """48 kHz stereo, finite, audible; the length in seconds."""
    pcm, rate = frames(r["png"])
    x = np.frombuffer(pcm, "<i2").astype(np.float64) / 32767
    assert rate == 48000 and len(x) and np.isfinite(x).all() and np.abs(x).max() > 0.05 and (x**2).mean() ** 0.5 > 0.005
    return round(len(pcm) / 4 / rate, 1)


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


@pytest.fixture
def source(monkeypatch):
    """The made-up tune as a Source value, served to the graph in place of tests/golden files."""
    data = source_wav()

    async def fetch(key, limit, etag=None):
        return data[: limit + 1] if key == SRC_KEY else None

    monkeypatch.setattr(test_qwen_golden, "fetch", fetch)  # Bench.run hands this to ctx.fetch
    return audio_value(data, 32.0)


@pytest.mark.gpu
def test_a_cover_of_a_made_up_tune_sings_its_melody(bench, source):
    nodes = workflow(bench, "yue2-cover")
    nodes["prompt"]["params"]["text"] = "English, gentle folk, acoustic guitar, warm male voice, 100 BPM"
    nodes["seed"]["params"]["seed"] = 831001
    nodes["transcribe"]["params"] |= {"source": source, "plan": "melody"}
    nodes["compose"]["params"]["lyrics"] = LYRICS
    t = time.monotonic()
    r = bench.run(nodes)
    abc, plan = r["meta"]["score"]
    assert plan == "melody" and b"K:" in abc and b"V:Vocal" in abc.replace(b"V: ", b"V:")
    print("cover", {"duration_s": check_audio(r), "abc_chars": len(abc), "s": r["s"], "peak_gb": r["peak_gb"],
                    "total_s": round(time.monotonic() - t, 1)})  # fmt: skip


@pytest.mark.gpu
def test_a_score_render_keeps_its_score_and_sings_it(bench, source):
    s = json.loads((GOLDEN / f"{NAME}.json").read_text())
    abc = (GOLDEN / f"{NAME}.abc").read_bytes()
    nodes = workflow(bench, "yue2-score")
    nodes["prompt"]["params"]["text"] = s["prompt"]
    nodes["seed"]["params"]["seed"] = s["seed"]
    nodes["score"]["params"] |= {"abc": abc.decode(), "source": source}  # the stage reads only the ABC
    nodes["compose"]["params"] |= {"lyrics": s["lyrics"], "plan": s["plan"]}
    t = time.monotonic()
    r = bench.run(nodes)
    assert r["meta"]["score"] == (abc, "full")  # sung as it is
    dur = check_audio(r)
    assert abs(dur - s["duration_s"]) < 0.25 * s["duration_s"]
    print("score", {"duration_s": dur, "s": r["s"], "peak_gb": r["peak_gb"], "total_s": round(time.monotonic() - t, 1)})


if __name__ == "__main__":
    b = SongBench()
    r = case(b)
    print(NAME, {k: r[k] for k in KEYS})
    b.residency.unload()
