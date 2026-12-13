"""The realesrgan pack (plan 82): its registry values equal the canonical fixtures; the upscale stage on the CPU with
random weights (sizes, batches, cancel, the sound copied); URL downloads (core/download.py fetch_url) with a faked
fetch, never the network. The real weights: tests/test_upscale_golden.py (-m gpu)."""

import hashlib
import io
import json
from pathlib import Path

import pytest
from conftest import CONTRACTS

from core import download, media, models
from core import pack as packs
from core.graph import Cancelled, RunError

torch = pytest.importorskip("torch")
from packs.realesrgan import torch as rtorch

FIXTURES = CONTRACTS / "fixtures/registry"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"realesrgan.{key}.valid.json").read_text())


def test_nodes_workflows_models_and_licence_match_the_fixtures():
    from core import registry

    values = registry.build("torch")[0]
    kinds = {n["kind"] for n in fixture("nodes")["nodes"]}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == fixture("nodes")["nodes"]
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "realesrgan"] == fixture("workflows")[
        "workflows"
    ]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "realesrgan"]
    (want,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes")
    assert {k: got[k] for k in keys} == {k: want[k] for k in keys}
    keys = ("id", "title", "dir", "source", "precisions")
    assert [{k: v[k] for k in keys} for v in got["variants"]] == [{k: v[k] for k in keys} for v in want["variants"]]
    (lic,) = [x for x in values["models"]["licences"] if x["id"] == "realesrgan"]
    assert lic == fixture("models")["licences"][0]


def test_the_net_takes_the_release_weights_keys():
    """The release .pth keys are body.<i>.weight / .bias (convs) and body.<i>.weight (PReLU): 16 convs anime."""
    sd = rtorch.SRVGGNetCompact(16).state_dict()
    assert len(sd) == 2 * 18 + 17 and "body.0.weight" in sd and "body.33.weight" in sd and "body.34.bias" in sd
    assert len(rtorch.SRVGGNetCompact(32).state_dict()) == 2 * 34 + 33


class Ctx:
    node, device = "upscale", "cpu"

    def __init__(self, stop_at: int | None = None) -> None:
        self.seen, self.checks, self.stop_at = [], 0, stop_at

    def check(self) -> None:
        self.checks += 1
        if self.stop_at and self.checks >= self.stop_at:
            raise Cancelled

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((step, of, phase_id))


class Model:
    def __init__(self, path: Path | None, variant: str = "anime") -> None:
        self.path, self.variant = path, variant

    def files(self, component):
        return [self.path] if self.path else []


@pytest.fixture
def weights(tmp_path) -> Path:
    torch.manual_seed(0)
    p = tmp_path / "net.pth"
    torch.save({"params": rtorch.SRVGGNetCompact(16).state_dict()}, p)
    return p


def clip(tmp_path: Path, frames: int = 10, sound: bool = True) -> bytes:
    out = tmp_path / "in.mp4"
    args = ["-f", "lavfi", "-i", f"testsrc=s=32x16:r=24:d={frames / 24}"]
    args += ["-f", "lavfi", "-i", f"sine=f=330:d={frames / 24}", "-c:a", "aac"] if sound else []
    media.ffmpeg([*args, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-shortest", str(out)])
    return out.read_bytes()


def test_upscale_sizes_batches_and_copies_the_sound(tmp_path, weights):
    src = clip(tmp_path)
    ctx = Ctx()
    out = rtorch.upscale(ctx, {"source": {"data": src}, "width": 72, "height": 40}, {"model": Model(weights)})
    v, report = out["video"], json.loads(out["report"])
    assert v["poster"].size == (72, 40) and v["frames"] == 10 and v["has_audio"]
    assert [s for s in ctx.seen if s[2] == "upscale"] == [(8, 10, "upscale"), (10, 10, "upscale")]  # 8 + 2
    assert ctx.seen[0][2] == "load" and ctx.seen[-1][2] == "mux"
    assert report["frames"] == 10 and report["size"] == [72, 40] and report["from"] == [32, 16]
    (tmp_path / "o.mp4").write_bytes(v["mp4"])
    a, b = media.probe(tmp_path / "in.mp4")["audio"], media.probe(tmp_path / "o.mp4")["audio"]
    assert (a["codec_name"], a["sample_rate"], a["duration_ts"]) == (
        b["codec_name"],
        b["sample_rate"],
        b["duration_ts"],
    )


def test_upscale_without_sound_and_at_the_model_size(tmp_path, weights):
    out = rtorch.upscale(Ctx(), {"source": {"data": clip(tmp_path, 3, sound=False)}, "width": 128, "height": 64},
                         {"model": Model(weights)})  # fmt: skip
    assert out["video"]["poster"].size == (128, 64) and not out["video"]["has_audio"]


def test_stop_ends_the_run_at_a_batch(tmp_path, weights):
    ctx = Ctx(stop_at=2)
    with pytest.raises(Cancelled):
        rtorch.upscale(ctx, {"source": {"data": clip(tmp_path, 20)}, "width": 64, "height": 32},
                       {"model": Model(weights)})  # fmt: skip
    assert [s for s in ctx.seen if s[2] == "upscale"] == [(8, 20, "upscale")]


def test_no_weights_says_where_to_get_them():
    with pytest.raises(RunError, match="No Upscale model: Models"):
        rtorch.upscale(Ctx(), {"source": {"data": b""}, "width": 64, "height": 32}, {"model": Model(None)})


# --- URL downloads (plan 82)


class Reply(io.BytesIO):
    def __init__(self, data: bytes, url: str) -> None:
        super().__init__(data)
        self.url = url

    def geturl(self) -> str:
        return self.url


@pytest.fixture
def pack(tmp_path, monkeypatch):
    import config

    monkeypatch.setattr(config, "MODELS", tmp_path / "models")
    (tmp_path / "models").mkdir()
    p, _ = packs.load(packs.PACKS / "realesrgan", "torch")
    return p


def fake_fetch(monkeypatch, data: bytes, url: str | None = None) -> list:
    seen = []

    def urlopen(req, timeout):
        seen.append(req.full_url)
        return Reply(data, url or req.full_url)

    monkeypatch.setattr(download, "urlopen", urlopen)
    return seen


def pin(pack, vid: str, data: bytes) -> dict:
    src = pack.spec["variants"][vid]["source"]
    src |= {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    return src


def test_url_download_lands_the_file_and_skips_it_after(pack, monkeypatch, tmp_path):
    data = b"weights" * 1000
    src = pin(pack, "anime", data)
    seen = fake_fetch(monkeypatch, data)
    p = download.Progress()
    got = download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h", progress=p)
    f = tmp_path / "models/Real-ESRGAN/realesr-animevideov3.pth"
    assert got == {"bytes": len(data), "files": 1} and f.read_bytes() == data and seen == [src["url"]]
    assert p.data()["done_bytes"] == len(data) and not (f.parent / models.MARKER).exists()
    assert models.variant_entry(pack, "anime")["presence"] == "present"
    assert models.variant_entry(pack, "general")["presence"] == "missing"  # its own file only
    got = download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h",
                            progress=download.Progress())  # fmt: skip
    assert got == {"bytes": 0, "files": 0} and len(seen) == 1


@pytest.mark.parametrize(
    ("sent", "reply_url", "cls"),
    [
        (b"other bytes", None, "hash_mismatch"),
        (b"short", None, "network"),
        (b"x" * 100, None, "network"),  # more than `bytes`
        (b"weights", "http://example.invalid/w.pth", "network"),  # redirected off https
    ],
)
def test_url_download_failures(pack, monkeypatch, tmp_path, sent, reply_url, cls):
    pin(pack, "anime", b"weights")
    if sent == b"other bytes":
        pin(pack, "anime", b"other_bytes")  # same size, another hash
    fake_fetch(monkeypatch, sent, reply_url)
    with pytest.raises(download.JobError) as e:
        download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h",
                          progress=download.Progress())  # fmt: skip
    assert e.value.cls == cls
    folder = tmp_path / "models/Real-ESRGAN"
    assert (
        not (folder / "realesr-animevideov3.pth").exists() and not (folder / "realesr-animevideov3.pth.part").exists()
    )


def test_url_download_http_errors_and_cancel(pack, monkeypatch, tmp_path):
    from urllib.error import HTTPError, URLError

    pin(pack, "anime", b"weights")
    for exc, cls in ((HTTPError("u", 404, "nf", {}, None), "not_found"), (URLError("down"), "network")):

        def urlopen(req, timeout, exc=exc):
            raise exc

        monkeypatch.setattr(download, "urlopen", urlopen)
        with pytest.raises(download.JobError) as e:
            download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h",
                              progress=download.Progress())  # fmt: skip
        assert e.value.cls == cls
    fake_fetch(monkeypatch, b"weights")
    p = download.Progress()
    p.cancel.set()
    with pytest.raises(Cancelled):
        download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h", progress=p)


def test_url_download_refuses_a_full_disk_and_plain_http(pack, monkeypatch, tmp_path):
    pin(pack, "anime", b"weights")
    monkeypatch.setattr(download, "disk_free", lambda p: 10)
    with pytest.raises(download.JobError) as e:
        download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h",
                          progress=download.Progress())  # fmt: skip
    assert e.value.cls == "disk_full"
    pack.spec["variants"]["anime"]["source"]["url"] = "http://example.invalid/realesr-animevideov3.pth"
    with pytest.raises(download.JobError, match="https"):
        download.download(pack, "anime", endpoint="", token=None, cache=tmp_path / "c", host="h",
                          progress=download.Progress())  # fmt: skip


def test_a_changed_file_is_a_mismatch(pack, tmp_path):
    f = tmp_path / "models/Real-ESRGAN/realesr-animevideov3.pth"
    f.parent.mkdir(parents=True)
    f.write_bytes(b"not the release")
    models.hashes.compute(f)
    assert models.variant_entry(pack, "anime")["presence"] == "mismatch"
