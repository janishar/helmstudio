"""The revoice pack without the models (plan 47): its registry values equal the canonical fixtures, the spans' checks,
the child's numpy side (mix.py's self-check), and both stages end to end with a fake child (the job each writes, the
stems uploaded under the owner's prefix, a video's picture copied with the new sound, an audio take's audio).

The real models run only with REVOICE_REAL=1 (the runner's venv with the revoice extra, Seed-VC fetched: make revoice;
the weights on disk): Lost Lamb shot 1 against tests/golden/revoice/lost-lamb-shot1.json, and a Hindi and a Hinglish line (macOS `say`)."""

import json
import os
import shutil
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest
from conftest import CONTRACTS

from core import child, media
from core.graph import RunError
from packs.revoice import native

FIXTURES = CONTRACTS / "fixtures/registry"
GOLDEN = Path(__file__).parent / "golden/revoice/lost-lamb-shot1.json"
OWNER = "0b8d6c1e-1f2a-4b3c-8d4e-5f6a7b8c9d0e"
REAL = os.environ.get("REVOICE_REAL") == "1"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"revoice.{key}.valid.json").read_text())


@pytest.fixture(scope="module")
def values():
    from core import registry

    return registry.build("native")[0]


def test_nodes_workflows_and_models_match_the_fixtures(values):
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "revoice"] == fixture("workflows")[
        "workflows"
    ]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "revoice"]
    (want,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes")
    assert {k: got[k] for k in keys} == {k: want[k] for k in keys}
    g, w = got["variants"][0], want["variants"][0]
    assert {k: g[k] for k in ("id", "title", "dir", "source", "sources", "precisions")} == {
        k: w[k] for k in ("id", "title", "dir", "source", "sources", "precisions")}  # fmt: skip


@pytest.mark.parametrize(
    ("spans", "why"),
    [
        ([{"speaker": "S1", "start": 1, "end": 0.5}], "the span 1-0.5 s of S1 is outside the take"),
        ([{"speaker": "S1", "start": 5, "end": 6}], "the span 5-6 s of S1 is outside the take"),
        ([{"speaker": "S1", "start": 4, "end": 5.232}], None),  # an end past the take is held to it
        (
            [{"speaker": "S1", "start": 0, "end": 2}, {"speaker": "S2", "start": 1.5, "end": 3}],
            "the spans of S1 and S2 overlap",
        ),
        ([{"speaker": "S1", "start": 0, "end": 2}, {"speaker": "S2", "start": 2, "end": 5}], None),
    ],
)
def test_spans_inside_the_take_and_apart(spans, why):
    assert native.spans_problem(spans, 5.0) == why


def test_the_childs_numpy_side_checks_itself():
    pytest.importorskip("numpy")
    r = subprocess.run([sys.executable, str(native.PACK / "child/mix.py")], capture_output=True, text=True, check=False)
    assert r.returncode == 0 and r.stdout.strip() == "mix ok", r.stderr


FAKE_CHILD = textwrap.dedent(
    """
    import json, shutil, sys
    mode, job = sys.argv[1], json.load(open(sys.argv[2]))
    print(f"{'separate' if mode == 'scan' else 'convert'} 1/1", file=sys.stderr, flush=True)
    work = job["work"]
    shutil.copy(job["audio"], work + "/dialogue.wav")
    shutil.copy(job["audio"], work + "/background.wav")
    json.dump(job, open(work + f"/{mode}.job.json", "w"))
    if mode == "scan":
        json.dump({"duration_s": 1.0, "speakers": [{"id": "S1", "spans": [{"start": 0.1, "end": 0.9}], "seconds": 0.8}],
                   "others": [], "overlaps": [], "background_db": -60.0, "dialogue_db": -20.0,
                   "stems": {"dialogue": work + "/dialogue.wav", "background": work + "/background.wav"}},
                  open(job["out"], "w"))
    else:
        shutil.copy(job["audio"], job["out"])
        json.dump({"notes": [], "timing": "exact", "speakers": [{"speaker": "S1", "match": 0.77}], "spans": []},
                  open(job["report"], "w"))
    """
)


class Ctx:
    node, owner = "revoice", OWNER

    def __init__(self) -> None:
        self.put_keys, self.seen = {}, []

    def check(self) -> None:
        pass

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((step, of, phase))

    def put(self, key: str, data: bytes, content_type: str) -> None:
        assert key.startswith(f"u/{OWNER}/")
        self.put_keys[key] = content_type


class Model:
    def folder(self, component=None):
        return Path("/models") / (component or "v1")


@pytest.fixture
def fake(tmp_path, monkeypatch):
    script = tmp_path / "fake_child.py"
    script.write_text(FAKE_CHILD)
    monkeypatch.setattr(native, "CHILD", script)
    monkeypatch.setattr(native, "python", lambda: Path(sys.executable))
    monkeypatch.setattr(native, "ready", lambda: True)
    monkeypatch.setattr(native.config, "CACHE", tmp_path / "cache")
    return tmp_path


def clip(tmp: Path, video: bool) -> bytes:
    out = tmp / ("clip.mp4" if video else "clip.wav")
    pic = ["-f", "lavfi", "-i", "color=c=gray:s=64x48:r=24:d=1"] if video else []
    media.ffmpeg([*pic, "-f", "lavfi", "-i", "sine=f=330:d=1:r=48000",
                  *(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"] if video else []), "-shortest", str(out)])  # fmt: skip
    return out.read_bytes()


def source(tmp: Path, video: bool) -> dict:
    v = {"take_id": "3f1e2d3c-4b5a-4678-9abc-def012345678", "kind": "video" if video else "audio",
         "key": f"u/{OWNER}/runs/r/0.mp4", "etag": "e1", "duration_s": 1.0, "has_audio": True,
         "data": clip(tmp, video)}  # fmt: skip
    return v | ({"width": 64, "height": 48, "fps": 24, "frames": 24} if video else {})


def test_scan_runs_the_child_and_uploads_the_stems(fake):
    ctx = Ctx()
    out = native.scan(ctx, {"source": source(fake, True), "separator": "htdemucs", "max_speakers": 2},
                      {"model": Model()})  # fmt: skip
    scan = json.loads(out["answer"])
    assert scan["speakers"][0]["id"] == "S1" and scan["separator"] == "htdemucs"
    prefix = native.stem_prefix(OWNER, {"key": f"u/{OWNER}/runs/r/0.mp4", "etag": "e1"}, "htdemucs")
    assert scan["stems"] == {"dialogue": prefix + "dialogue.m4a", "background": prefix + "background.m4a"}
    assert ctx.put_keys == dict.fromkeys(scan["stems"].values(), "audio/mp4")
    assert out["answer"].record["tries"][0]["text"] == str(out["answer"])
    (job,) = (fake / "cache/revoice/work").glob(f"{OWNER}/*/htdemucs/scan.job.json")
    j = json.loads(job.read_text())
    assert j["max_speakers"] == 2 and j["models"]["seedvc"] == "/models/seedvc" and j["separator"] == "htdemucs"
    assert "separating" in {p for *_, p in ctx.seen}


def test_revoice_copies_the_picture_with_the_new_sound(fake):
    ctx, src = Ctx(), source(fake, True)
    target = source(fake, False) | {"take_id": "4a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", "in": 0.1, "out": 0.9}
    spans = [{"speaker": "S1", "start": 0.1, "end": 0.5, "target": target},
             {"speaker": "S1", "start": 0.6, "end": 0.9, "target": target}]  # fmt: skip
    out = native.revoice(ctx, {"source": src, "separator": "htdemucs", "spans": spans, "converter": "seedvc",
                               "steps": 30, "background_db": -6}, {"model": Model()})  # fmt: skip
    assert json.loads(out["report"])["speakers"] == [{"speaker": "S1", "match": 0.77}]
    assert out["audio"]["sample_rate"] == 48000 and abs(out["audio"]["duration_s"] - 1.0) < 0.05
    v = out["video"]
    assert v["frames"] == 24 and v["poster"].size == (64, 48) and v["has_audio"]
    (job,) = (fake / "cache/revoice/work").glob(f"{OWNER}/*/htdemucs/run.job.json")
    j = json.loads(job.read_text())
    assert [s["start"] for s in j["spans"]] == [0.1, 0.6] and j["spans"][0]["target"] == j["spans"][1]["target"]
    assert j["background_db"] == -6 and j["steps"] == 30


def test_an_audio_take_makes_audio_only_and_a_silent_video_is_refused(fake):
    out = native.revoice(Ctx(), {"source": source(fake, False), "separator": "htdemucs", "spans": [],
                                 "converter": "seedvc", "steps": 30, "background_db": 3}, {"model": Model()})  # fmt: skip
    assert "video" not in out and out["audio"]["channels"] == 2
    with pytest.raises(RunError, match="No sound in this take"):
        native.scan(Ctx(), {"source": source(fake, True) | {"has_audio": False}, "separator": "htdemucs",
                            "max_speakers": 0}, {"model": Model()})  # fmt: skip


def repo(tmp: Path, text: str) -> tuple[str, str]:
    """A local git repo with one commit: (its file:// URL, the commit)."""
    tmp.mkdir()
    run = lambda *a: subprocess.run(["git", *a], cwd=tmp, check=True, capture_output=True, text=True).stdout.strip()
    run("init", "-q")
    (tmp / "inference_v2.py").write_text(text)
    run("add", ".")
    run("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "c")
    run("config", "uploadpack.allowAnySHA1InWant", "true")
    return tmp.as_uri(), run("rev-parse", "HEAD")


def test_seedvc_comes_from_the_fork_then_upstream_and_only_at_its_commit(tmp_path, monkeypatch):
    """The owner's fork first, upstream on a miss (a 404: here a repo that is not there); the commit is the check."""
    upstream, rev = repo(tmp_path / "upstream", "seed-vc")
    gone = (tmp_path / "fork-gone").as_uri()
    dest = tmp_path / "src/seed-vc"
    native.fetch_seedvc(dest, urls=(gone, upstream), rev=rev)
    assert (dest / "inference_v2.py").read_text() == "seed-vc" and (dest / native.OK).exists()
    assert not (dest / ".git").exists()
    other, _ = repo(tmp_path / "other", "not seed-vc")  # neither has the commit: refused, each reason named
    with pytest.raises(RunError, match=f"could not fetch Seed-VC at {rev[:12]}: .*fork-gone.*other"):
        native.fetch_seedvc(tmp_path / "src/x", urls=(gone, other), rev=rev)
    real_git = child.git  # a server that answers another commit than asked: refused
    monkeypatch.setattr(child, "git", lambda *a, cwd: "0" * 40 if a[0] == "rev-parse" else real_git(*a, cwd=cwd))
    with pytest.raises(RunError, match="gave commit 0000000000000000000000000000000000000000, not"):
        native.fetch_seedvc(tmp_path / "src/y", urls=(upstream,), rev=rev)
    assert not (tmp_path / "src/y").exists()


def test_old_work_folders_are_swept(fake):
    old, new = fake / "cache/revoice/work/a/old", fake / "cache/revoice/work/a/new"
    old.mkdir(parents=True)
    new.mkdir(parents=True)
    os.utime(old, (0, 0))
    native.sweep()
    assert not old.exists() and new.exists()


def test_setup_without_the_revoice_extra_names_the_fix(monkeypatch):
    monkeypatch.setattr(native, "EXTRA_MODULES", ("no_such_module_revoice",))
    assert not native.ready()
    with pytest.raises(RunError, match="--extra revoice"):
        native.setup()


# --- the real models (REVOICE_REAL=1) ------------------------------------------------------------------------------
MODELS = Path(os.environ.get("HELMSTUDIO_MODELS", "~/GenAI/models")).expanduser()
FOLDERS = {"htdemucs": "htdemucs", "diarizen": "diarizen-wavlm-large-s80-md",
           "wespeaker": "wespeaker-voxceleb-resnet34-LM", "seedvc": "Seed-VC", "astral": "ASTRAL-quantization",
           "campplus": "campplus", "bigvgan": "bigvgan_v2_22khz_80band_256x", "hubert": "hubert-large-ll60k",
           "whisper_tokenizer": "whisper-small-tokenizer"}  # fmt: skip
LAMB = Path(os.environ.get("REVOICE_LAMB", "~/GenAI/revoice-poc/out/original.mp4")).expanduser()
VOICES = Path(
    os.environ.get("REVOICE_VOICES", "~/GenAI/revoice-poc/work")
).expanduser()  # tom-library.wav, pip-library.wav


def real(tmp: Path, mode: str, mix48: Path, **job) -> dict:
    work = tmp / "work"
    out = tmp / ("scan.json" if mode == "scan" else "new.wav")
    j = {"audio": str(mix48), "work": str(work), "separator": "htdemucs", "max_speakers": 0,
         "models": {k: str(MODELS / v) for k, v in FOLDERS.items()}, "seedvc_src": str(native.seedvc_src()),
         "out": str(out), "report": str(tmp / "report.json"), "steps": 30} | job  # fmt: skip
    (tmp / f"{mode}.json").write_text(json.dumps(j))
    r = subprocess.run([str(native.python()), "-I", str(native.CHILD), mode, str(tmp / f"{mode}.json")],
                       capture_output=True, text=True, check=False, timeout=900)  # fmt: skip
    assert r.returncode == 0, r.stderr
    return json.loads(out.read_text()) if mode == "scan" else json.loads((tmp / "report.json").read_text())


def spans_for(scan: dict, voices: dict) -> list[dict]:
    return [{"speaker": g["id"], **s, "target": voices[g["id"]]} for g in scan["speakers"] for s in g["spans"]]


@pytest.mark.skipif(not REAL, reason="REVOICE_REAL=1: the revoice extra and the weights")
def test_real_lost_lamb_shot1_against_its_golden(tmp_path):
    mix48 = tmp_path / "mix48.wav"
    media.ffmpeg(["-i", str(LAMB), "-vn", "-ar", "48000", "-ac", "2", str(mix48)])
    scan = real(tmp_path, "scan", mix48)
    want = json.loads(GOLDEN.read_text())
    assert {k: scan[k] for k in want["scan"]} == want["scan"]
    voices = {"S1": str(VOICES / "tom-library.wav"), "S2": str(VOICES / "pip-library.wav")}
    report = real(tmp_path, "run", mix48, spans=spans_for(scan, voices))
    assert [(s["speaker"], s["samples"]) for s in report["spans"]] == [
        (s["speaker"], s["samples"]) for s in want["run_spans"]]  # fmt: skip
    assert all(s["match"] > 0.5 for s in report["speakers"]), report["speakers"]


@pytest.mark.skipif(not REAL or not shutil.which("say"), reason="REVOICE_REAL=1 on macOS (say)")
def test_real_hindi_and_hinglish_find_two_speakers_and_keep_the_timing(tmp_path):
    """Decided by the owner (2026-11-29): phase 1's tests include a Hindi or Hinglish line."""
    parts = []
    for voice, text in (("Lekha", "नमस्ते, आज हम बाज़ार चलेंगे और ताज़ी सब्ज़ियाँ लाएँगे।"),
                        ("Rishi", "Arre yaar, chalo jaldi, warna market band ho jayega.")):  # fmt: skip
        aiff = tmp_path / f"{voice}.aiff"
        subprocess.run(["say", "-v", voice, "-o", str(aiff), text], check=True)
        parts.append(aiff)
    mix48 = tmp_path / "mix48.wav"
    media.ffmpeg(["-i", str(parts[0]), "-f", "lavfi", "-t", "1.5", "-i", "anullsrc=r=48000:cl=stereo", "-i",
                  str(parts[1]), "-filter_complex", ("[0:a]aresample=48000,aformat=channel_layouts=stereo[a];"
                  "[2:a]aresample=48000,aformat=channel_layouts=stereo[c];[a][1:a][c]concat=n=3:v=0:a=1"),
                  str(mix48)])  # fmt: skip
    scan = real(tmp_path, "scan", mix48)
    assert len(scan["speakers"]) == 2, scan["speakers"]
    voices = {"S1": str(VOICES / "tom-library.wav"), "S2": str(VOICES / "pip-library.wav")}
    report = real(tmp_path, "run", mix48, spans=spans_for(scan, voices))
    assert report["timing"] == "exact" and len(report["spans"]) >= 2
