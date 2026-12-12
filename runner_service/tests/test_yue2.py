"""The yue2 pack without the weights: its models entry equals the canonical fixture (nodes and workflows in
test_packs), the instrumental Vocal → Ins move on a planned score, the compose stage's request (plan, a wired score,
Plan off, instrumental, caps) with upstream's token loop faked (a cancel point and a progress step every token, "cut at
cap" logged), decode's Audio value with its score, and the score's side file through the output node and the consumer
(API 1.162: <prefix><n>.abc, evt.run.output `score`). The real run: tests/test_yue2_golden.py."""

import dataclasses
import json
import logging
import types
from pathlib import Path

import pytest
import yaml
from conftest import CONTRACTS, IMPLS, FakeJS, FakeMsg, consumer
from test_voices import speak_command

from core import nodes
from core.graph import Cancelled, RunError
from messaging import schemas

y = pytest.importorskip("packs.yue2.torch", reason="the torch env")
torch = pytest.importorskip("torch")
pytest.importorskip("yue2", reason="the yue2 extra")
from yue2 import protocol, sampling

FIXTURES = CONTRACTS / "fixtures/registry"
SPEC = yaml.safe_load((Path(__file__).parents[1] / "packs/yue2/model.yaml").read_text())
ABC = (Path(__file__).parent / "golden/yue2/song-s831001.abc").read_text()  # a score YuE2 planned (the golden's)


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"yue2.{key}.valid.json").read_text())


def test_models_entry_matches_the_fixture(torch_values):
    (got,) = [m for m in torch_values["models"]["models"] if m["family"] == "yue2"]
    (want,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes", "sound")
    assert {k: got.get(k) for k in keys} == {k: want.get(k) for k in keys}
    (lic,) = [x for x in torch_values["models"]["licences"] if x["id"] == "yue2-cc-by-nc"]
    assert lic["title"] == "CC BY-NC 4.0 · creators may sell songs" and "creators" in lic["text"]
    vkeys = ("id", "title", "precisions", "source", "sources", "dir")
    assert [{k: v[k] for k in vkeys} for v in got["variants"]] == [{k: v[k] for k in vkeys} for v in want["variants"]]
    for g, w in zip(got["variants"], want["variants"], strict=True):
        if g["presence"] == "present":  # on a host with the weights: the same sizes and memory plans
            assert (g["components"], g["memory"]) == (w["components"], w["memory"])


# --- the score


def test_instrumental_moves_the_vocal_melody_to_ins():
    from packs.yue2.vendor.abc_tools import parse_abc

    before = parse_abc(ABC)
    score, plan, style, lyrics = y.instrumental(ABC, "warm solo piano.")
    after = parse_abc(score)
    assert before.voices["Vocal"].notes and not after.voices["Vocal"].notes
    assert all(n in after.voices["Ins"].notes for n in before.voices["Vocal"].notes)
    assert plan == "full"  # the planned chords stay on the Vocal line
    assert style == "Instrumental, warm solo piano, no vocals, no singing, no choir, no spoken words."
    assert lyrics.startswith("[") and lyrics.endswith("]\n") and "\n\n[" in lyrics
    assert y.instrumental(ABC, "Instrumental, harp, no vocals")[2].count("no vocals") == 1


def test_progress_estimates_the_song_from_its_score_else_its_lyrics():
    assert 200 < y.song_tokens(ABC, "", 18500) < 9000
    assert y.song_tokens(None, "x" * 100, 18500) == 500  # 0.2 s a character, 25 tokens a second
    assert y.song_tokens("not a score", "", 18500) == 200 and y.song_tokens(None, "x" * 5000, 18500) == 18500


def test_the_score_stage_checks_the_abc_and_fails_short():
    """yue2-score's first stage (plan 69 phase 5): the ABC passes on as it is, or fails at once with a short reason."""
    ctx = types.SimpleNamespace(node="score")
    assert y.score(ctx, {"abc": ABC, "source": None}, {}) == {"score": ABC}
    bad = ABC.replace('"G"B2d6d6B2B6d6d4-|', '"G"B2d6d6B2B6d6d4d8-|', 1)  # one bar 5 beats long
    with pytest.raises(RunError, match=r"^Bar \d+: over the bar$"):
        y.score(ctx, {"abc": bad, "source": None}, {})
    with pytest.raises(RunError, match="^Score empty$"):
        y.score(ctx, {"abc": " \n", "source": None}, {})
    assert y.reason("group 3, Vocal, bar 12: duration 5 quarter notes != meter duration 4") == "Bar 12: 5 beats"
    assert y.reason("group 1, Ins, bar 2: duration 9/2 quarter notes != meter duration 4") == "Bar 2: 4.5 beats"
    assert y.reason("group 2: voices have different measure counts") == "Group 2: voices have different measure counts"
    assert y.reason("x" * 200).endswith("…") and len(y.reason("x" * 200)) == 80


def test_the_score_workflow_wires_the_checked_score_into_compose():
    wf = json.loads((Path(y.__file__).parent / "workflows/yue2-score.json").read_text())
    assert wf["nodes"]["compose"]["in"]["score"] == "score.score" and wf["nodes"]["score"]["kind"] == "yue2/score"
    assert "studio" not in wf and "standard" not in wf  # studio's POST …/score runs it, never Create


# --- compose, with upstream's token loop faked


class Tok:
    """Bytes as token ids (all under EOD, as ABC ids must be)."""

    def encode(self, text: str) -> list[int]:
        return list(text.encode())

    def decode(self, ids) -> str:
        return bytes(ids).decode()


@pytest.fixture
def fake(monkeypatch):
    """compose with generate_tokens faked: the abc phase plans ABC, the semantic one 300 codes; records each call."""
    calls, steps, loads = [], [], []
    state = {"cut": False, "cancel_at": None}

    def generate_tokens(model, prefix, sampling, seed, phase, cancelled=None, on_token=None, **kw):
        calls.append({"phase": phase, "prefix": prefix, "seed": seed, "max": sampling.max_tokens} | kw)
        ids = Tok().encode(ABC) if phase == "abc" else [protocol.CODEC_OFFSET + i % 7 for i in range(300)]
        for i, t in enumerate(ids):
            if state["cancel_at"] == i:
                cancelled()
            on_token(phase, t)
        return ids, {}, state["cut"]

    monkeypatch.setattr(sampling, "generate_tokens", generate_tokens)
    monkeypatch.setattr(y, "tokenizer", lambda folder: Tok())

    def check():  # cancelled once the loop asks at cancel_at
        if state["cancel_at"] is not None:
            raise Cancelled

    model = types.SimpleNamespace(folder=lambda component=None: Path("/nowhere"),
                                  pack=types.SimpleNamespace(spec=SPEC))  # fmt: skip
    ctx = types.SimpleNamespace(node="compose", check=check, component=lambda m, c: loads.append(c) or "lm",
                                progress=lambda *a: steps.append(a))  # fmt: skip

    def run(prompt="English, piano pop", score=None, **params):
        p = {"lyrics": "[Verse]\nla la", "instrumental": False, "plan": "full", "guidance": 0} | params
        inputs = {"model": model, "prompt": prompt, "seed": 7} | ({"score": score} if score is not None else {})
        return y.compose(ctx, p, inputs)["song"]

    return types.SimpleNamespace(run=run, calls=calls, steps=steps, state=state, model=model, loads=loads)


def text(prefix: list[int]) -> str:
    return bytes(t for t in prefix if t < 256).decode(errors="replace")


def test_compose_plans_then_sings_the_plan_as_upstream_does(fake):
    song = fake.run()
    abc, sem = fake.calls
    assert (abc["phase"], abc["max"], sem["phase"], sem["max"]) == ("abc", 5500, "semantic", 18500)
    assert abc["seed"] == sem["seed"] == song.seed == 7
    assert sem["cfg_scale"] == 1.0 and sem["negative"] is None and not sem["legacy_off"]  # Auto: 1.0, no CFG pass
    assert song.abc == ABC and song.plan == "full" and song.tokens == [i % 7 for i in range(300)]
    request = protocol.SongRequest("English, piano pop", "[Verse]\nla la", "full", 7)
    assert song.prefix == protocol.token_prefixes(request, Tok(), Tok().encode(ABC)) == sem["prefix"]
    assert [s[2] for s in fake.steps] == ["planning"] * len(Tok().encode(ABC)) + ["singing"] * 300
    assert all(step <= of for step, of, _ in fake.steps)


def test_guidance_and_plan_off(fake):
    song = fake.run(plan="off", guidance=1.2)
    (sem,) = fake.calls  # no plan
    assert song.abc is None and song.plan == "off" and sem["legacy_off"] and sem["cfg_scale"] == 1.2
    assert sem["negative"] is not None and "Generate music with codec tokens" in text(sem["negative"])
    fake.calls.clear()
    fake.run(plan="off")
    assert fake.calls[0]["cfg_scale"] == 1.01  # Auto with Plan off: upstream's 1.01, so a CFG pass
    with pytest.raises(RunError, match="compose: External ABC requires nonempty text and cot=melody/full"):
        fake.run(plan="off", score=ABC)


def test_a_wired_score_is_sung_as_it_is(fake):
    song = fake.run(plan="melody", score=ABC)
    (sem,) = fake.calls
    assert sem["phase"] == "semantic" and song.abc == ABC and song.plan == "melody"
    assert "Generate a melody-only ABC" in text(song.prefix) and ABC in text(song.prefix)
    with pytest.raises(RunError, match="compose: the score is over 5,500 tokens"):
        fake.run(score="X" * 5501)
    with pytest.raises(RunError, match="compose: describe the song"):
        fake.run(prompt="  ")


def test_a_wired_scores_plan_follows_its_chords(fake):
    """Plan 69 phase 4: Full needs chords (a melody-only transcription sings as Melody); Melody stays Melody."""
    from packs.yue2.vendor.abc_tools import strip_chords

    melody_only = strip_chords(ABC)
    assert fake.run(plan="full", score=melody_only).plan == "melody"
    assert fake.run(plan="full", score=ABC).plan == "full" and fake.run(plan="melody", score=ABC).plan == "melody"


def test_a_cover_with_no_lyrics_is_sung_as_an_instrumental(fake):
    song = fake.run(lyrics="  ", score=ABC)
    (sem,) = fake.calls  # no plan run: the wired score, moved to Ins
    moved, cot, style, _ = y.instrumental(ABC, "English, piano pop")
    assert song.abc == moved and song.plan == cot and style in text(sem["prefix"])


def test_instrumental_plans_from_tags_then_sings_the_moved_score(fake):
    song = fake.run(instrumental=True, lyrics="ignored words")
    plan, sem = fake.calls
    assert "[Intro]\n\n[Verse]\n\n[Chorus]\n\n[Outro]" in text(plan["prefix"]) and "ignored" not in text(plan["prefix"])
    moved, cot, style, lyrics = y.instrumental(ABC, "English, piano pop")
    assert song.abc == moved and song.plan == cot and moved in text(sem["prefix"])
    assert style in text(sem["prefix"]) and lyrics in text(sem["prefix"]) and "ignored" not in text(sem["prefix"])
    with pytest.raises(RunError, match="compose: Instrumental needs a plan"):
        fake.run(instrumental=True, plan="off")


def test_the_budgets_are_the_packs_config(fake, monkeypatch):
    """Owner, 2026-12-09: the maximum limits as tested (abc 5,500, semantic 18,500), read from model.yaml `sampling`;
    the other sampling values stay upstream's."""
    assert SPEC["sampling"] == {"abc": {"max_tokens": 5500}, "semantic": {"max_tokens": 18500}}
    config = y.generation_config(fake.model)
    assert config.abc == dataclasses.replace(protocol.GenerationConfig().abc, max_tokens=5500)
    assert config.semantic == dataclasses.replace(protocol.Sampling(), max_tokens=18500)
    monkeypatch.setitem(SPEC, "sampling", {"abc": {"max_tokens": 3000}, "semantic": {"max_tokens": 12000}})
    fake.run()
    assert [c["max"] for c in fake.calls] == [3000, 12000]


def test_lyrics_too_long_for_the_context_are_refused_before_the_weights(fake):
    """The prefix, the plan and the song's 18,500 tokens share the 24,576 context: the plan gets what the prefix
    leaves (up to 5,500); lyrics leaving less than the plan they need are refused before the weights load."""
    request = protocol.SongRequest("English, piano pop", "a" * 2500, "full", 7)
    room = protocol.CONTEXT - len(protocol.token_prefixes(request, Tok(), [])) - 18500
    assert 2500 <= room < 5500  # one test token a character: 2,500 characters leave a smaller plan budget
    fake.run(lyrics="a" * 2500)
    assert [c["max"] for c in fake.calls] == [room, 18500]
    fake.calls.clear()
    for lyrics, plan in (("a" * 4000, "full"), ("a" * 6100, "off")):
        with pytest.raises(RunError, match="^Lyrics too long for YuE2$"):
            fake.run(lyrics=lyrics, plan=plan)
    assert fake.calls == [] and fake.loads == ["model"]  # only the first run's
    fake.run(lyrics="a" * 4000, plan="off")  # Plan off needs no plan room
    assert [c["max"] for c in fake.calls] == [18500]


def test_a_length_lowers_the_song_cap_for_the_run(fake):
    """Plan 75: compose.seconds caps the song at 25 tokens a second, never above the pack's 18,500; Auto (0) keeps it.
    The plan's room and the progress estimate use the run's cap."""
    for seconds, cap in ((390, 9750), (0, 18500), (740, 18500), (800, 18500)):
        fake.calls.clear()
        fake.run(seconds=seconds)
        assert fake.calls[-1]["max"] == cap
    request = protocol.SongRequest("English, piano pop", "a" * 2500, "full", 7)
    room = protocol.CONTEXT - len(protocol.token_prefixes(request, Tok(), [])) - 9750
    assert y.plan_budget(request, Tok(), y.with_length(y.generation_config(fake.model), 390)) == min(5500, room)
    fake.run(lyrics="a" * 4000, seconds=360)  # refused at Auto, fits under a 6:00 Length
    fake.steps.clear()
    fake.run(plan="off", lyrics="x" * 5000, seconds=60)
    assert {of for _, of, phase in fake.steps if phase == "singing"} == {1500}


def test_a_cap_hit_still_sings_and_is_logged(fake, caplog):
    fake.state["cut"] = True
    with caplog.at_level(logging.WARNING, logger="yue2"):
        song = fake.run()
    assert len(song.tokens) == 300
    assert [r.getMessage() for r in caplog.records] == [f"compose: cut at cap (abc, {len(Tok().encode(ABC))} tokens)",
                                                        "compose: cut at cap (semantic, 300 tokens)"]  # fmt: skip


def test_cancel_stops_the_token_loop(fake):
    fake.state["cancel_at"] = 5
    with pytest.raises(Cancelled):
        fake.run()
    assert len(fake.steps) == 5


# --- decode, and the score's side file


class Vae:
    def decode_tiled(self, z, core_frames, halo_frames, output_device, on_progress):
        assert (core_frames, halo_frames, output_device, tuple(z.shape[:2])) == (1024, 16, "cpu", (1, 64))
        on_progress(1, 1)
        return torch.full((1, 2, 4800), 2.0)  # clamped to 1


def test_decode_makes_48k_stereo_with_its_score():
    steps = []
    ctx = types.SimpleNamespace(node="decode", check=lambda: None, component=lambda m, c: Vae(),
                                progress=lambda *a: steps.append(a))  # fmt: skip
    latent = y.Latent(torch.zeros(10, 64), ABC, "full")
    audio = y.decode(ctx, {}, {"model": None, "latent": latent})["audio"]
    assert (audio["sample_rate"], audio["channels"], audio["duration_s"]) == (48000, 2, 0.1)
    assert audio["wav"][:4] == b"\xff\x7f\xff\x7f" and audio["score"] == {"abc": ABC, "plan": "full"}
    assert steps == [(1, 1, "decoding")]
    plain = y.decode(ctx, {}, {"model": None, "latent": y.Latent(torch.zeros(10, 64), None, "off")})["audio"]
    assert "score" not in plain


def test_the_output_node_passes_the_score_on():
    got = []
    ctx = types.SimpleNamespace(node="output", output=lambda data, **kw: got.append(kw))
    audio = {"wav": bytes(4 * 480), "sample_rate": 48000, "channels": 2, "duration_s": 0.01}
    nodes.output(ctx, {}, {"media": audio | {"score": {"abc": "X:1\n", "plan": "melody"}}})
    nodes.output(ctx, {}, {"media": audio})
    assert got[0]["score"] == (b"X:1\n", "melody") and "score" not in got[1]


async def test_the_consumer_stores_the_score_beside_the_wav_and_names_it():
    speak = IMPLS["echo/speak"]

    def singing(ctx, params, inputs):
        out = speak.fn(ctx, params, inputs)
        return {"audio": out["audio"] | {"score": {"abc": "X:1\nK:C\n", "plan": "full"}}}

    js = FakeJS()
    c = consumer(js, impls=IMPLS | {"echo/speak": dataclasses.replace(speak, fn=singing)})
    cmd = speak_command(10)
    await c.handle(FakeMsg(cmd, js))
    evts = js.events()
    assert all(schemas.message_errors(e) == [] for e in evts)
    out = next(e for e in evts if e["type"] == "evt.run.output")["data"]
    key = cmd["data"]["output_prefix"] + "0.abc"
    assert out["score"] == {"key": key, "bytes": 8, "plan": "full"}
    assert c.store.objects[key] == (b"X:1\nK:C\n", "text/plain; charset=utf-8")


# --- covers: the transcribe stage (plan 69 phase 4)


def test_transcribe_runs_sheetsage_in_its_child_and_hands_the_score_on(tmp_path, monkeypatch):
    covers = tmp_path / "SheetSage2"
    (covers / "MERT-v2-FullSong").mkdir(parents=True)
    model = types.SimpleNamespace(folder=lambda c=None: covers if c == "covers" else tmp_path)
    ctx = types.SimpleNamespace(node="transcribe", check=lambda: None, progress=lambda *a: None)
    params = {"source": {"take_id": "t", "data": b"RIFF"}, "plan": "melody"}
    with pytest.raises(RunError, match="transcribe: Covers not downloaded: Models"):
        y.transcribe(ctx, params, {"model": model})
    for f in (covers / "model.safetensors", covers / "MERT-v2-FullSong/model.safetensors"):
        f.write_bytes(b"x")
    monkeypatch.setattr(y, "SHEETSAGE", tmp_path / "nope/python")
    with pytest.raises(RunError, match="Covers are not set up: make -C runner_service sheetsage"):
        y.transcribe(ctx, params, {"model": model})
    monkeypatch.setattr(y, "SHEETSAGE", covers / "model.safetensors")  # any file stands in for the venv's python
    monkeypatch.setattr(y.media, "ffmpeg", lambda args: Path(args[-1]).write_bytes(b"wav"))
    seen = {}

    def run(ctx, argv, *, cwd, name, phases, idle_s, env):
        job = json.loads(Path(argv[-1]).read_text())
        seen.update(job=job, argv=argv, name=name, env=env)
        (cwd / "score.abc").write_text(ABC)

    monkeypatch.setattr(y.child, "run", run)
    assert y.transcribe(ctx, params, {"model": model}) == {"score": ABC}
    assert seen["name"] == "sheetsage" and seen["argv"][1:3] == ["-I", str(y.PACK / "child/transcribe.py")]
    assert seen["job"]["melody_only"] and seen["job"]["mert"] == str(covers / "MERT-v2-FullSong")
    y.transcribe(ctx, params | {"plan": "full"}, {"model": model})
    assert not seen["job"]["melody_only"]
    if y.media.FFMPEG:  # SheetSage2 shells out to ffmpeg: the runner's own first on PATH
        assert seen["env"]["PATH"].startswith(str(Path(y.media.FFMPEG).parent))


def test_the_cover_workflow_wires_the_transcription_into_compose():
    w = json.loads((Path(y.__file__).parent / "workflows/yue2-cover.json").read_text())
    n = w["nodes"]
    assert (w["action"], n["compose"]["in"]["score"], n["transcribe"]["params"]["plan"]) == (
        "Cover", "transcribe.score", "melody")  # fmt: skip
    assert n["compose"]["params"]["plan"] == "full"  # Full only when the transcription has chords (Plan Full)


def test_the_cover_is_offered_only_where_its_env_is_set_up(monkeypatch, tmp_path):
    """plan 69 decision 11: the Mac app's bundle has no envs/sheetsage, so its runner never publishes yue2-cover."""
    from core import registry

    ids = lambda: {w["id"] for w in registry.build("torch")[0]["workflows"]["workflows"] if w["family"] == "yue2"}
    monkeypatch.setattr(y, "SHEETSAGE", tmp_path / "python")
    assert ids() == {"yue2", "yue2-score"}
    (tmp_path / "python").touch()
    assert ids() == {"yue2", "yue2-cover", "yue2-score"}
