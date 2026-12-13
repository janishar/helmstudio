"""The vfi pack (plan 79, Slow-mo): its registry values equal the canonical fixtures; the frame plan (frame k at
in + k × span ÷ frames); the frame rate as ffmpeg's fraction; RIFE's IFNet (randomly initialised, tiny) on the CPU;
load_component from a synthetic flownet.pkl; the fill stage end to end on a synthetic clip; GIMM refused. No weights."""

import json

import numpy as np
import pytest
from conftest import CONTRACTS

from core import media, registry
from core.graph import RunError

torch = pytest.importorskip("torch")  # the torch env (make test-torch)
from packs.vfi import torch as vfi

FIXTURES = CONTRACTS / "fixtures/registry"


def fixture(key: str) -> dict:
    return json.loads((FIXTURES / f"vfi.{key}.valid.json").read_text())


def test_nodes_workflows_and_models_match_the_fixtures():
    values = registry.build("torch")[0]
    want = fixture("nodes")["nodes"]
    kinds = {n["kind"] for n in want}
    assert [n for n in values["nodes"]["nodes"] if n["kind"] in kinds] == want
    assert [w for w in values["workflows"]["workflows"] if w["family"] == "vfi"] == fixture("workflows")["workflows"]
    (got,) = [m for m in values["models"]["models"] if m["family"] == "vfi"]
    (wantm,) = fixture("models")["models"]
    keys = ("id", "family", "title", "media", "runtimes")
    assert {k: got[k] for k in keys} == {k: wantm[k] for k in keys}
    vk = ("id", "title", "dir", "precisions")
    assert [{k: v.get(k) for k in (*vk, "source")} for v in got["variants"]] == [
        {k: v.get(k) for k in (*vk, "source")} for v in wantm["variants"]
    ]


@pytest.mark.parametrize(
    ("frames", "n", "want"),
    [
        (4, 2, [(0, 1, 0.0), (0, 1, 0.5), (1, 1, 0.0), (1, 1, 0.0)]),  # 0.5×: every other frame new; the last held
        (6, 2, [(0, 1, 0.0), (0, 1, 1 / 3), (0, 1, 2 / 3), (1, 1, 0.0), (1, 1, 0.0), (1, 1, 0.0)]),
        (3, 3, [(0, 1, 0.0), (1, 2, 0.0), (2, 2, 0.0)]),  # 1×: the source as it is
    ],
)
def test_sources_put_frame_k_at_k_times_n_over_frames(frames, n, want):
    got = vfi.sources(frames, n)
    assert [(a, b) for a, b, _ in got] == [(a, b) for a, b, _ in want]
    assert all(abs(t - w) < 1e-9 for (_, _, t), (_, _, w) in zip(got, want, strict=True))


def test_rate_is_exact():
    assert vfi.rate(23.976) == "24000/1001" and vfi.rate(29.97) == "30000/1001" and vfi.rate(24) == "24/1"
    assert vfi.rate(12.5) == "25/2"


def tiny_net():
    torch.manual_seed(0)
    return vfi.IFNet().eval()


def test_ifnet_makes_a_frame_of_the_inputs_size_at_any_t():
    a = np.zeros((40, 56, 3), np.uint8)
    b = np.full((40, 56, 3), 200, np.uint8)
    out = vfi.interpolate(tiny_net(), a, b, 0.3, 1.0, "cpu")
    assert out.shape == (40, 56, 3) and out.dtype == np.uint8


class Ctx:
    node = "fill"
    device = "cpu"

    def __init__(self, net=None) -> None:
        self.net, self.seen = net, []

    def check(self) -> None:
        pass

    def progress(self, step, of, phase=None, phase_id=None) -> None:
        self.seen.append((phase_id, step, of))

    def component(self, model, name):
        return self.net


class Model:
    def __init__(self, variant="rife-4-25", path=None) -> None:
        self.variant, self.path = variant, path

    def files(self, component):
        return [self.path]


def test_load_component_reads_a_ddp_checkpoint_and_refuses_a_wrong_one(tmp_path):
    sd = {f"module.{k}": v for k, v in tiny_net().state_dict().items()}
    torch.save(sd, tmp_path / "flownet.pkl")
    net = vfi.load_component("rife", Model(path=tmp_path / "flownet.pkl"), Ctx())
    assert isinstance(net, vfi.IFNet) and not net.training
    torch.save({"nope": torch.zeros(1)}, tmp_path / "bad.pkl")
    with pytest.raises(RunError, match="not RIFE 4.25"):
        vfi.load_component("rife", Model(path=tmp_path / "bad.pkl"), Ctx())
    with pytest.raises(RunError, match="GIMM-VFI is not in this build yet"):
        vfi.load_component("gimm", Model(), Ctx())


def test_fill_renders_exactly_frames_at_fps_from_the_span(tmp_path):
    clip = tmp_path / "in.mp4"
    media.ffmpeg(["-f", "lavfi", "-i", "testsrc=s=64x48:r=8:d=2", "-f", "lavfi", "-i", "sine=f=330:d=2",
                  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(clip)])  # fmt: skip
    ctx = Ctx(tiny_net())
    src = {"take_id": "t", "kind": "video", "duration_s": 2.0, "in": 0.5, "out": 1.5, "data": clip.read_bytes()}
    out = vfi.fill(ctx, {"source": src, "frames": 16, "fps": 8, "scale": "auto"}, {"model": Model()})
    v = out["video"]
    assert v["frames"] == 16 and v["fps"] == 8 and v["poster"].size == (64, 48) and not v["has_audio"]
    assert [p for p, *_ in ctx.seen if p != "fill"] == ["decode", "encode"] and ctx.seen[0] == ("decode", 0, 16)
    assert ctx.seen[-2] == ("fill", 16, 16)


def test_fill_refuses_gimm_until_it_is_vendored():
    with pytest.raises(RunError, match="GIMM-VFI is not in this build yet"):
        vfi.fill(Ctx(), {"source": {"duration_s": 1}, "frames": 4, "fps": 24, "scale": "auto"},
                 {"model": Model("gimm-r")})  # fmt: skip


def test_the_fake_fill_makes_exactly_frames_and_fails_on_purpose():
    from packs.echo import fake

    src = {"take_id": "t", "kind": "video", "duration_s": 2.0, "width": 256, "height": 144, "in": 0, "out": 1}
    params = {"source": src, "frames": 48, "fps": 23.976, "model": "gimm", "fail": False, "delay_ms": 0}
    v = fake.fill(Ctx(), params, {})["video"]
    assert v["frames"] == 48 and v["fps"] == 24 and v["poster"].size == (256, 144)
    with pytest.raises(RunError, match="Out of memory"):
        fake.fill(Ctx(), params | {"fail": True}, {})
