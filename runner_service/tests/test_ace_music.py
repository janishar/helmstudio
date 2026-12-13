"""The ace_music pack without the weights (plan 81): its published values equal the canonical fixtures, the score's
MIDI and MusicXML exports, Retake by bars' score prefix, the song stage's request to upstream (the child faked), the
Retake, Cover and Score stages' refusals and the Source's saved state, and the take's side files through the output
node and the consumer (API 1.170: <prefix><n>.state.zip, .mid, .musicxml; evt.run.output `state`, `score.midi`,
`score.musicxml`). The real runs: tests/test_ace_music_golden.py. The stage tests need numpy (the mlx env:
`uv run --project envs/mlx --extra llm --extra ace-music pytest -q tests/test_ace_music.py`); the export and consumer
tests run in every env."""

import asyncio
import dataclasses
import io
import json
import types
import wave
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import pytest
from conftest import CONTRACTS, IMPLS, FakeJS, FakeMsg, consumer
from test_voices import speak_command

from core import nodes
from core.graph import RunError
from messaging import schemas
from packs.ace_music import export

ABC = (Path(__file__).parent / "golden/ace_music/song-s7.abc").read_text()  # a score ACE Music wrote (3 min, seed 7)
FIXTURES = CONTRACTS / "fixtures/registry"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"ace-music.{key}.valid.json").read_text())


def common():
    pytest.importorskip("numpy")
    from packs.ace_music import common

    return common


# --- the contract


def test_the_mlx_runner_publishes_the_canonical_fixtures(monkeypatch):
    pytest.importorskip("mlx.core")
    common()
    from core import registry

    values, _, _ = registry.build("mlx")
    want = fixture("nodes")["nodes"]
    kinds = {n["kind"] for n in want if n["kind"].startswith("ace-music/")}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == [n for n in want if n["kind"] in kinds]
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "ace-music"] == fixture("workflows")[
        "workflows"
    ]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "ace-music"]
    (m,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes", "sound")
    assert {k: got.get(k) for k in keys} == {k: m.get(k) for k in keys}
    vkeys = ("id", "title", "precisions", "source", "dir")
    assert [{k: v[k] for k in vkeys} for v in got["variants"]] == [{k: v[k] for k in vkeys} for v in m["variants"]]
    (lic,) = [x for x in values["models"]["licences"] if x["id"] == "ace-music-flash"]
    assert lic["title"] == "ACE Music v1 Flash Community License" and "500,000" in lic["text"]


def test_the_cover_is_offered_without_sheetsage(monkeypatch, tmp_path):
    """plan 81 build: the Mac app (no envs/sheetsage) covers ACE Music takes from their own score, so the cover is
    always published and its transcribe stage asks for no add-on (an outside song fails in the run)."""
    c = common()
    monkeypatch.setattr(c, "SHEETSAGE", tmp_path / "python")
    assert not hasattr(c, "offered")
    (node,) = [n for n in fixture("nodes")["nodes"] if n["kind"] == "ace-music/transcribe"]
    assert "addons" not in node


# --- the score's exports


def test_the_score_exports_as_midi_and_musicxml():
    files = export.exports(ABC)
    mid = files["midi"]
    assert mid[:4] == b"MThd" and int.from_bytes(mid[10:12], "big") == 3 and mid.count(b"MTrk") == 3
    assert int.from_bytes(mid[12:14], "big") == export.PPQ and b"Vocal" in mid and b"Ins" in mid
    root = ET.fromstring(files["musicxml"].split(b"\n", 2)[2])
    div = int(root.find(".//divisions").text)
    parts = root.findall("part")
    assert [p.get("id") for p in parts] == ["P1", "P2"] and root.find(".//fifths").text == "2"  # D major
    for p in parts:  # every 4/4 bar adds up, ties come in pairs
        measures = p.findall("measure")
        assert len(measures) == 102
        assert all(sum(int(n.find("duration").text) for n in m.findall("note")) == 4 * div for m in measures)
        ties = [t.get("type") for t in p.iter("tie")]
        assert ties.count("start") == ties.count("stop")
    assert export.exports("not a score") == {}


# --- Retake by bars


def test_bars_keep_whole_line_groups_of_the_score():
    c = common()
    head, kept = c.bars_prefix(ABC, 0)
    assert kept == 0 and head.endswith("K:D\n") and ABC.startswith(head)
    prefix, kept = c.bars_prefix(ABC, 10)
    assert 0 < kept <= 10 and prefix.rstrip().endswith("|") and ABC.startswith(prefix)
    assert prefix.rstrip().split("\n")[-2] == "V: Ins"  # a whole group: its Ins line too
    whole, total = c.bars_prefix(ABC, 10_000)
    assert total == 102 and whole == ABC.rstrip() + "\n"


# --- the song stage's request


class Run:
    """common._run faked: the job it got; a session folder with a 1 s song, its state and a score."""

    def __init__(self, tmp: Path, abc: str | None = ABC) -> None:
        import numpy as np

        self.np, self.tmp, self.abc, self.jobs = np, tmp, abc, []

    def __call__(self, ctx, model, job, tmp):
        np = self.np
        self.jobs.append(job)
        s = self.tmp / f"s{len(self.jobs)}"
        s.mkdir()
        (s / "audio.f32").write_bytes(np.full((48000, 2), 0.25, "<f4").tobytes())
        (s / "events.jsonl").write_text('{"event": "status"}\n')
        meta = {"id": "x", "options": job.get("options", {}), "state": {"abc": self.abc, "stage": "music"},
                "status": "complete", "committed": 48000}  # fmt: skip
        np.savez(s / "state.npz", metadata=json.dumps(meta), latent=np.zeros((0, 128), "f4"))
        return s


SONG = {"lyrics": "[Verse 1]\nla la", "instrumental": False, "score_first": True, "seconds": 0, "bpm": 0,
        "key": "auto", "time": "auto", "plan_temperature": 0, "score_temperature": 0, "music_temperature": 0}  # fmt: skip


def test_the_song_asks_upstream_for_the_settings_and_keeps_score_and_state(tmp_path, monkeypatch):
    c = common()
    run = Run(tmp_path)
    monkeypatch.setattr(c, "_run", run)
    ctx = types.SimpleNamespace(node="song")
    inputs = {"model": None, "prompt": " synth pop ", "seed": 7}
    params = SONG | {"seconds": 120, "bpm": 96, "key": "Bb minor", "time": "6/8", "music_temperature": 0.9}
    audio = c.song(ctx, params, inputs)["audio"]
    o = run.jobs[0]["options"]
    assert (o["caption"], o["lyrics"], o["seed"], o["abc"], o["duration"]) == (
        "synth pop",
        "[Verse 1]\nla la",
        7,
        True,
        120,
    )
    assert (o["bpm"], o["keyscale"], o["timesignature"]) == (96, "B♭ minor", "6")
    assert o["sampling"] == {"music": {"temperature": 0.9}} and "score" not in o
    assert (o["sampler"], o["steps"], o["cfg_scale"]) == ("ab3", 15, 1)
    assert (audio["sample_rate"], audio["channels"], audio["duration_s"]) == (48000, 2, 1.0)
    assert audio["wav"][:4] == (8192).to_bytes(2, "little") * 2  # 0.25 at 16 bits
    assert (
        audio["score"]["abc"] == ABC
        and audio["score"]["plan"] == "full"
        and set(audio["score"]) >= {"midi", "musicxml"}
    )
    with zipfile.ZipFile(io.BytesIO(audio["state"])) as z:
        assert sorted(z.namelist()) == ["events.jsonl", "state.npz"]
    c.song(ctx, SONG | {"instrumental": True}, inputs)
    o = run.jobs[1]["options"]
    assert (o["caption"], o["lyrics"], o["keyscale"], o["timesignature"], o["duration"]) == (
        "Instrumental, synth pop", "", None, None, None)  # fmt: skip
    # a wired score (a cover): followed, and the source's lyrics fill empty Lyrics
    c.song(ctx, SONG | {"lyrics": ""}, inputs | {"source": {"abc": ABC, "caption": "", "lyrics": "[Chorus]\nhey"}})
    assert run.jobs[2]["options"]["score"] == ABC and run.jobs[2]["options"]["lyrics"] == "[Chorus]\nhey"
    with pytest.raises(RunError, match="^Description \\+ lyrics over 4,096$"):
        c.song(ctx, SONG | {"lyrics": "x" * 4090}, inputs)
    with pytest.raises(RunError, match="song: describe the song"):
        c.song(ctx, SONG, inputs | {"prompt": " "})


# --- a Source's Retake state


class Store:
    def __init__(self, objects: dict) -> None:
        self.objects = objects

    async def download(self, key, dest, limit, stop=None):
        if key not in self.objects:
            return None
        Path(dest).write_bytes(self.objects[key])
        return len(self.objects[key]), ""


def stage_ctx(node: str, objects: dict):
    return types.SimpleNamespace(node=node, store=Store(objects), _call=asyncio.run, check=lambda: None)


def take(tmp_path, monkeypatch, abc=ABC, score_first=True, frames=48000):
    """An ACE Music take (its WAV) and its Retake state, made by the faked song stage."""
    c = common()
    run = Run(tmp_path, abc)
    monkeypatch.setattr(c, "_run", run)
    audio = c.song(types.SimpleNamespace(node="song"), SONG | {"score_first": score_first},
                   {"model": None, "prompt": "pop", "seed": 1})["audio"]  # fmt: skip
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(48000)
        w.writeframes(audio["wav"][: frames * 4])
    src = {"take_id": "t", "key": "u/o/runs/r/0.wav", "data": buf.getvalue()}
    return c, run, src, {"u/o/runs/r/0.state.zip": audio["state"]}


def test_a_retake_restores_the_take_and_forks_it(tmp_path, monkeypatch):
    c, run, src, objects = take(tmp_path, monkeypatch)
    assert c.state_key(src["key"]) == "u/o/runs/r/0.state.zip"
    seen = {}

    def forked(ctx, model, job, tmp):
        d = Path(job["fork"]["root"]) / job["fork"]["id"]
        seen["pcm"] = (d / "audio.f32").read_bytes()
        seen["files"] = sorted(p.name for p in d.iterdir())
        return run(ctx, model, job, tmp)

    monkeypatch.setattr(c, "_run", forked)
    params = {"source": src, "keep_s": 30, "keep_bars": 0}
    c.retake(stage_ctx("retake", objects), params, {"model": None, "seed": 43})
    job = run.jobs[-1]
    assert job["seed"] == 43 and job["fork"]["seconds"] == 1.0  # past the end: the whole take
    assert seen["files"] == ["audio.f32", "events.jsonl", "state.npz"]
    import numpy as np

    pcm = np.frombuffer(seen["pcm"], "<f4")
    assert len(pcm) == 48000 * 2 and pcm[0] == np.float32(8192 / 32767)  # the WAV's samples, back as upstream's PCM
    c.retake(stage_ctx("retake", objects), params | {"keep_bars": 10}, {"model": None, "seed": 43})
    assert run.jobs[-1]["fork"]["abc_prefix"] == c.bars_prefix(ABC, 10)[0] and "seconds" not in run.jobs[-1]["fork"]
    with pytest.raises(RunError, match="^Bars past the score's end$"):
        c.retake(stage_ctx("retake", objects), params | {"keep_bars": 400}, {"model": None, "seed": 43})
    with pytest.raises(RunError, match="^ACE Music takes only$"):
        c.retake(stage_ctx("retake", {}), params, {"model": None, "seed": 43})


def test_a_retake_refuses_bars_without_a_score_and_an_edited_wav(tmp_path, monkeypatch):
    c, _, src, objects = take(tmp_path, monkeypatch, abc=None, score_first=False)
    with pytest.raises(RunError, match="^No score$"):
        c.retake(stage_ctx("retake", objects), {"source": src, "keep_s": 0, "keep_bars": 4}, {"model": None, "seed": 1})
    (tmp_path / "b").mkdir()
    c, _, src, objects = take(tmp_path / "b", monkeypatch, frames=24000)  # a WAV shorter than its saved cursor
    with pytest.raises(RunError, match="does not match its Retake state"):
        c.retake(stage_ctx("retake", objects), {"source": src, "keep_s": 5, "keep_bars": 0}, {"model": None, "seed": 1})


def test_a_cover_of_an_ace_music_take_uses_its_own_score_and_lyrics(tmp_path, monkeypatch):
    c, _, src, objects = take(tmp_path, monkeypatch)
    out = c.transcribe(stage_ctx("transcribe", objects), {"source": src}, {"model": None})["source"]
    assert out == {"abc": ABC, "caption": "", "lyrics": "[Verse 1]\nla la"}
    model = types.SimpleNamespace(folder=lambda comp=None: tmp_path / "nope")
    with pytest.raises(RunError, match="transcribe: Covers not downloaded: Models"):
        c.transcribe(stage_ctx("transcribe", {}), {"source": src}, {"model": model})


def test_the_score_stage_checks_the_abc_and_hands_on_the_takes_words(tmp_path, monkeypatch):
    c, _, src, objects = take(tmp_path, monkeypatch)
    out = c.score(stage_ctx("score", objects), {"source": src, "abc": ABC}, {})["source"]
    assert out == {"abc": ABC, "caption": "pop", "lyrics": "[Verse 1]\nla la"}
    bad = ABC.replace('"D"z24"G"z8|', '"D"z24"G"z8z8|', 1)  # one bar 5 beats long
    with pytest.raises(RunError, match=r"^Bar \d+: "):
        c.score(stage_ctx("score", objects), {"source": src, "abc": bad}, {})
    with pytest.raises(RunError, match="^Score empty$"):
        c.score(stage_ctx("score", objects), {"source": src, "abc": " "}, {})


# --- the take's side files (API 1.170)


def test_the_output_node_passes_the_state_and_exports_on():
    got = []
    ctx = types.SimpleNamespace(node="output", output=lambda data, **kw: got.append(kw))
    audio = {"wav": bytes(4 * 480), "sample_rate": 48000, "channels": 2, "duration_s": 0.01}
    score = {"abc": "X:1\n", "plan": "full", "midi": b"MThd", "musicxml": b"<x/>"}
    nodes.output(ctx, {}, {"media": audio | {"score": score, "state": b"PK"}})
    assert got[0]["score"] == (b"X:1\n", "full", {"midi": b"MThd", "musicxml": b"<x/>"}) and got[0]["state"] == b"PK"


async def test_the_consumer_stores_the_state_and_exports_beside_the_wav_and_names_them():
    speak = IMPLS["echo/speak"]

    def singing(ctx, params, inputs):
        out = speak.fn(ctx, params, inputs)
        score = {"abc": "X:1\nK:C\n", "plan": "full", "midi": b"MThd..", "musicxml": b"<score/>"}
        return {"audio": out["audio"] | {"score": score, "state": b"PK\x03\x04"}}

    js = FakeJS()
    c = consumer(js, impls=IMPLS | {"echo/speak": dataclasses.replace(speak, fn=singing)})
    cmd = speak_command(10)
    await c.handle(FakeMsg(cmd, js))
    evts = js.events()
    assert all(schemas.message_errors(e) == [] for e in evts)
    out = next(e for e in evts if e["type"] == "evt.run.output")["data"]
    p = cmd["data"]["output_prefix"] + "0"
    assert out["score"] == {"key": p + ".abc", "bytes": 8, "plan": "full", "midi": {"key": p + ".mid", "bytes": 6},
                            "musicxml": {"key": p + ".musicxml", "bytes": 8}}  # fmt: skip
    assert out["state"] == {"key": p + ".state.zip", "bytes": 4}
    assert c.store.objects[p + ".state.zip"] == (b"PK\x03\x04", "application/zip")
    assert c.store.objects[p + ".mid"] == (b"MThd..", "audio/midi")
    assert c.store.objects[p + ".musicxml"][1] == "application/vnd.recordare.musicxml+xml"
