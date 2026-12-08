"""The stems pack (plan 64 phase 6, contracts/README.md "Stems") without the weights: its registry values equal the
canonical fixtures, the split stage end to end with a fake child (the job, one tagged Audio value per stem in order),
the refusals, the child's own refusals, our BS-Roformer's self-check, the fake echo split and the output node passing
a stem on."""

import json
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest
from conftest import CONTRACTS

from core import media, nodes
from core.graph import RunError
from packs.echo import fake as echo
from packs.stems import native

FIXTURES = CONTRACTS / "fixtures/registry"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"stems.{key}.valid.json").read_text())


def test_nodes_workflows_and_models_match_the_fixtures():
    from core import registry

    values = registry.build("native")[0]
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    got_wf = [w for w in values["workflows"]["workflows"] if w["family"] == "stems"]
    assert got_wf == fixture("workflows")["workflows"]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "stems"]
    (want,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes")
    assert {k: got[k] for k in keys} == {k: want[k] for k in keys}
    vk = ("id", "title", "dir", "precisions")
    assert [{k: v[k] for k in vk} for v in got["variants"]] == [{k: v[k] for k in vk} for v in want["variants"]]
    assert got["variants"][1]["source"] == want["variants"][1]["source"]  # the download waits for the owner's OK
    # each workflow's outputs are its variant's stems, in the order native.MODELS gives them; the output nodes are
    # o1..oN so the order holds in studio's jsonb (it sorts keys by length, then bytes)
    for w in got_wf:
        variant = w["nodes"]["model"]["params"]["variant"]
        outs = [(n, x["in"]["media"]) for n, x in w["nodes"].items() if x["kind"] == "output"]
        assert outs == [(f"o{i}", f"split.{s}") for i, s in enumerate(native.MODELS[variant][1], 1)]


FAKE_CHILD = textwrap.dedent(
    """
    import json, shutil, sys
    job = json.load(open(sys.argv[1]))
    json.dump(job, open(job["out"] + "/job.seen.json", "w"))
    print("load 1/1", file=sys.stderr, flush=True)
    print("separate 1/1", file=sys.stderr, flush=True)
    for s in job["stems"]:
        shutil.copy(job["audio"], job["out"] + f"/{s}.wav")
    shutil.copy(job["out"] + "/job.seen.json", job["out"] + "/../stems-job.json")
    """
)


class Ctx:
    node = "split"

    def __init__(self) -> None:
        self.seen = []

    def check(self) -> None:
        pass

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((step, of, phase))


class Model:
    def __init__(self, variant: str, files: list[Path]) -> None:
        self.variant, self._files = variant, files

    def files(self, component):
        assert component == native.MODELS[self.variant][0]
        return self._files

    def folder(self, component=None):
        return Path("/models") / self.variant


@pytest.fixture
def fake(tmp_path, monkeypatch):
    script = tmp_path / "fake_child.py"
    script.write_text(FAKE_CHILD)
    monkeypatch.setattr(native, "CHILD", script)
    monkeypatch.setattr(native, "has_extra", lambda variant: True)
    monkeypatch.setattr(native.tempfile, "tempdir", str(tmp_path))
    return tmp_path


def song(tmp: Path) -> dict:
    out = tmp / "song.wav"
    media.ffmpeg(["-f", "lavfi", "-i", "sine=f=330:d=1:r=48000", "-ac", "2", str(out)])
    return {"take_id": "3f1e2d3c-4b5a-4678-9abc-def012345678", "kind": "audio", "duration_s": 1.0, "has_audio": True,
            "data": out.read_bytes()}  # fmt: skip


@pytest.mark.parametrize("variant", ["htdemucs", "bs-roformer-sw"])
def test_split_runs_the_child_and_tags_each_stem(fake, variant):
    ctx = Ctx()
    weights = [Path("/models/x.th")] if variant == "htdemucs" else [Path("/m/a.ckpt"), Path("/m/a.yaml")]
    out = native.split(ctx, {"source": song(fake)}, {"model": Model(variant, weights)})
    stems = native.MODELS[variant][1]
    assert list(out) == list(stems)
    for s, v in out.items():
        assert v["stem"] == s and v["sample_rate"] == 44100 and v["channels"] == 2
        assert abs(v["duration_s"] - 1.0) < 0.01 and len(v["wav"]) == round(v["duration_s"] * 44100) * 4
    job = json.loads((fake / "stems-job.json").read_text())
    assert job["model"] == variant and job["stems"] == list(stems) and job["files"] == [str(w) for w in weights]
    assert "separating" in {p for *_, p in ctx.seen}  # the last line before a quick exit


def test_a_missing_model_or_extra_is_refused(fake, monkeypatch):
    with pytest.raises(RunError, match="BS-Roformer-SW is not downloaded: Models"):
        native.split(Ctx(), {"source": song(fake)}, {"model": Model("bs-roformer-sw", [])})
    monkeypatch.setattr(native, "has_extra", lambda variant: False)
    with pytest.raises(RunError, match="--extra revoice"):
        native.split(Ctx(), {"source": song(fake)}, {"model": Model("htdemucs", [Path("/m/x.th")])})


def run_child(tmp: Path, job: dict) -> subprocess.CompletedProcess:
    (tmp / "job.json").write_text(json.dumps(job | {"out": str(tmp)}))
    return subprocess.run([sys.executable, "-I", str(native.CHILD), str(tmp / "job.json")], capture_output=True,
                          text=True, check=False, timeout=120)  # fmt: skip


def test_the_child_refuses_in_words(tmp_path):
    pytest.importorskip("soundfile")
    quiet = tmp_path / "quiet.wav"
    media.ffmpeg(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-t", "1", "-c:a", "pcm_f32le", str(quiet)])
    r = run_child(tmp_path, {"model": "htdemucs", "audio": str(quiet), "folder": "", "files": [], "stems": []})
    assert r.returncode == 1 and r.stderr.strip().splitlines()[-1] == "stems: No sound in this take"
    r = run_child(tmp_path, {"model": "nope", "audio": str(quiet), "folder": "", "files": [], "stems": []})
    assert r.stderr.strip().splitlines()[-1] == "stems: The model nope is not in this version"


def test_our_bs_roformer_checks_itself():
    pytest.importorskip("torch")
    pytest.importorskip("rotary_embedding_torch")
    r = subprocess.run([sys.executable, str(native.PACK / "child/roformer.py")], capture_output=True, text=True,
                       check=False, timeout=300)  # fmt: skip
    assert r.returncode == 0 and r.stdout.strip() == "roformer ok", r.stderr


def test_the_fake_split_tags_six_tones_and_the_output_node_passes_the_stem(monkeypatch):
    monkeypatch.setattr(echo.time, "sleep", lambda s: None)
    out = echo.split(Ctx(), {"source": {"duration_s": 0.2}, "delay_ms": 0}, {})
    assert list(out) == list(echo.STEMS) and all(v["stem"] == s for s, v in out.items())
    sent = []

    class Out(Ctx):
        def output(self, data, **kw):
            sent.append(kw)

    nodes.output(Out(), {}, {"media": out["drums"]})
    assert sent[0]["kind"] == "audio" and sent[0]["audio"]["stem"] == "drums" and sent[0]["audio"]["channels"] == 2
