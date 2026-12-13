"""The ace_music pack with the real weights (MLX, BF16; plan 81): its workflows run in-process (graph.run, the
output node's value captured, a fake object store) as the runner runs them, each song through upstream's own Pipeline
in the pack's child. A 30 s song made twice with the same seed has the same PCM (upstream repeats bit for bit on the
same weights, backend and precision: phase 0); the take carries its score with MIDI and MusicXML, and its Retake state.
A Retake of it at 15 s keeps its samples up to the cut (rounded down to 0.08 s) and writes new ones after; the
take's own score rendered again through ace-music-score keeps that score. About 19 GB while a song runs: one at a
time, never beside another process that holds a model.

    uv run --project envs/mlx --extra llm --extra ace-music pytest -m gpu -s tests/test_ace_music_golden.py
"""

import asyncio
import hashlib
import io
import json
import time
import wave
import zipfile
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip("mlx.core")
pytest.importorskip("acemusic", reason="the ace-music extra")

from core import graph, pack, registry

KEY = "u/golden/run/0.wav"
CAPTION = "upbeat indie pop, bright female vocal, jangly electric guitars, driving drums, warm analog production"
LYRICS = "[Verse 1]\nStreetlights blur on the window glass\nI count the cars as the minutes pass\n\n[Chorus]\nRun with me, run with me\nInto the open sea"
SEED = 7


class Store:
    """The object store the stages read a Source's Retake state from (core.graph Ctx.store)."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    async def download(self, key, dest, limit, stop=None):
        if key not in self.objects:
            return None
        Path(dest).write_bytes(self.objects[key][: limit + 1])
        return len(self.objects[key]), hashlib.sha256(self.objects[key]).hexdigest()

    async def put(self, key, data, content_type):
        self.objects[key] = data


class Bench:
    def __init__(self) -> None:
        values, self.impls, self.packs = registry.build("mlx")
        self.schemas = registry.node_schemas(values)
        self.store = Store()

    def nodes(self, wid: str) -> dict:
        wf = next(w for p in self.packs for w in p.workflows if w["id"] == wid)
        return json.loads(json.dumps(wf["nodes"]))

    def run(self, nodes: dict) -> dict:
        """One graph; {wav, meta (the output's), s, phases}."""
        assert not graph.validate(nodes, self.schemas)
        nodes, _ = graph.resolve(nodes, self.schemas)
        out: dict = {"phases": []}

        async def progress(node, step, of, phase, eta, **extra):
            if extra.get("phase_id") and extra["phase_id"] not in out["phases"]:
                out["phases"].append(extra["phase_id"])

        async def output(index, data, **meta):
            out["wav"], out["meta"] = data, meta

        async def fetch(key, limit, etag=None):
            data = self.store.objects.get(key)
            return None if data is None else data[: limit + 1]

        ctx = graph.Ctx(progress=progress, output=output, check=lambda: None, owner="golden", device="gpu")
        ctx.fetch, ctx.store = fetch, self.store
        t = time.monotonic()
        asyncio.run(graph.run(nodes, self.impls, self.schemas, ctx, graph.Cache()))
        out["s"] = round(time.monotonic() - t, 1)
        return out

    def keep(self, r: dict, key: str = KEY) -> dict:
        """Store a take as the consumer does (its WAV, its state beside it); its media value."""
        self.store.objects[key] = r["wav"]
        self.store.objects[key[: -len(".wav")] + ".state.zip"] = r["meta"]["state"]
        return {"take_id": "00000000-0000-4000-8000-0000000000a1", "kind": "audio", "key": key,
                "content_type": "audio/wav", "bytes": len(r["wav"]), "etag": hashlib.md5(r["wav"]).hexdigest(),
                "duration_s": samples(r).shape[0] / 48000, "has_audio": True}  # fmt: skip


def samples(r: dict) -> np.ndarray:
    with wave.open(io.BytesIO(r["wav"])) as w:
        assert (w.getnchannels(), w.getsampwidth(), w.getframerate()) == (2, 2, 48000)
        return np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, 2)


def sound(r: dict) -> float:
    x = samples(r).astype(np.float64) / 32767
    assert len(x) and np.abs(x).max() > 0.05 and (x**2).mean() ** 0.5 > 0.005
    return round(len(x) / 48000, 2)


@pytest.fixture(scope="module")
def bench():
    if not (pack.models_root() / "ACE-Music-V1-Flash/lm/model.safetensors").is_file():
        pytest.skip("ACE-Music-V1-Flash is not in the models folder")
    return Bench()


def song_nodes(bench: Bench) -> dict:
    nodes = bench.nodes("ace-music")
    nodes["prompt"]["params"]["text"] = CAPTION
    nodes["seed"]["params"]["seed"] = SEED
    nodes["song"]["params"] |= {"lyrics": LYRICS, "seconds": 30}
    return nodes


@pytest.fixture(scope="module")
def first(bench):
    return bench.run(song_nodes(bench))


@pytest.mark.gpu
def test_a_seed_repeats_the_song_and_the_take_keeps_its_score_and_state(bench, first):
    again = bench.run(song_nodes(bench))
    pcm = [hashlib.sha256(samples(r).tobytes()).hexdigest() for r in (first, again)]
    print("song", {"duration_s": sound(first), "sha256": pcm[0][:16], "s": [first["s"], again["s"]],
                   "phases": first["phases"]})  # fmt: skip
    assert pcm[0] == pcm[1]
    assert first["phases"][0] == "load" and first["phases"][-1] == "music"  # plan: under 0.5 s, often not seen
    abc, plan, files = first["meta"]["score"]
    assert plan == "full" and b"V: Vocal" in abc and set(files) == {"midi", "musicxml"}
    assert files["midi"][:4] == b"MThd" and b"<score-partwise" in files["musicxml"]
    with zipfile.ZipFile(io.BytesIO(first["meta"]["state"])) as z:
        assert sorted(z.namelist()) == ["events.jsonl", "state.npz"]


@pytest.mark.gpu
def test_a_retake_keeps_the_start_and_writes_the_rest(bench, first):
    nodes = bench.nodes("ace-music-retake")
    nodes["seed"]["params"]["seed"] = 43
    nodes["retake"]["params"] |= {"source": bench.keep(first), "keep_s": 15}
    r = bench.run(nodes)
    a, b = samples(first), samples(r)
    cut = (15 * 25) // 2 * 2 * 1920  # upstream: an even music-token frame, rounded down
    print("retake", {"duration_s": sound(r), "s": r["s"]})
    assert np.array_equal(a[:cut], b[:cut]) and not np.array_equal(a[cut : cut + 48000], b[cut : cut + 48000])


@pytest.mark.gpu
def test_the_takes_own_score_renders_again(bench, first):
    abc = first["meta"]["score"][0].decode()
    nodes = bench.nodes("ace-music-score")
    nodes["seed"]["params"]["seed"] = SEED
    nodes["score"]["params"] |= {"source": bench.keep(first), "abc": abc}  # the take's description and lyrics
    r = bench.run(nodes)
    print("score", {"duration_s": sound(r), "s": r["s"]})
    assert r["meta"]["score"][0].decode().rstrip() == abc.rstrip()
