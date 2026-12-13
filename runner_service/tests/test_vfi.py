"""The vfi pack (plan 79, Slow-mo): its registry values equal the canonical fixtures; the frame plan (frame k at
in + k × span ÷ frames); the frame rate as ffmpeg's fraction; RIFE's IFNet (randomly initialised, tiny) on the CPU;
load_component from a synthetic flownet.pkl; the fill stage end to end on a synthetic clip; GIMM-VFI-R (randomly
initialised) and its plain PyTorch splat. No weights."""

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
    with pytest.raises(RunError, match="not GIMM-VFI-R"):
        vfi.load_component("gimm", Model("gimm-r", tmp_path / "bad.pkl"), Ctx())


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


def test_softsplat_pushes_each_pixel_bilinearly_along_its_flow():
    from gimm.modules.softsplat import softsplat

    x = torch.zeros(1, 1, 3, 4)
    x[0, 0, 1, 1] = 1.0
    flow = torch.zeros(1, 2, 3, 4)
    flow[0, 0, 1, 1] = 0.5  # half a pixel right: split between (1, 1) and (1, 2)
    flow[0, 0, 0, 0] = float("nan")  # a non-finite target is dropped, as upstream's kernel
    out = softsplat(x, flow, None, "sum")
    assert out[0, 0, 1, 1] == 0.5 and out[0, 0, 1, 2] == 0.5 and out.sum() == 1.0
    w = torch.ones(1, 1, 3, 4)
    linear = softsplat(x, flow, w, "linear-zeroeps")[0, 0, 1, 1:3]
    assert torch.allclose(linear, torch.tensor([1.0, 1 / 3]))  # (1, 2) also keeps its own weight


def test_gimm_makes_every_t_of_a_pair_at_the_inputs_size():
    torch.manual_seed(0)
    net = vfi.gimm_r().eval()
    a = np.zeros((40, 56, 3), np.uint8)
    b = np.full((40, 56, 3), 200, np.uint8)
    out = vfi.gimm_frames(net, a, b, [0.25, 0.5], 1.0, "cpu")
    assert [f.shape for f in out] == [(40, 56, 3)] * 2 and out[0].dtype == np.uint8


def test_fill_with_gimm_makes_a_pairs_frames_in_one_call(tmp_path, monkeypatch):
    clip = tmp_path / "in.mp4"
    media.ffmpeg(["-f", "lavfi", "-i", "testsrc=s=64x48:r=8:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                  str(clip)])  # fmt: skip
    calls = []

    def fake(net, a, b, ts, scale, device):
        calls.append(list(ts))
        return [a] * len(ts)

    monkeypatch.setattr(vfi, "gimm_frames", fake)
    src = {"take_id": "t", "kind": "video", "duration_s": 1.0, "in": 0, "out": 1.0, "data": clip.read_bytes()}
    out = vfi.fill(Ctx(object()), {"source": src, "frames": 24, "fps": 24, "scale": "auto"}, {"model": Model("gimm-r")})
    assert out["video"]["frames"] == 24
    assert len(calls) == 7 and all(len(c) == 2 for c in calls)  # 8 source frames at 1/3 rate: 2 new per pair


def test_the_fake_fill_makes_exactly_frames_and_fails_on_purpose():
    from packs.echo import fake

    src = {"take_id": "t", "kind": "video", "duration_s": 2.0, "width": 256, "height": 144, "in": 0, "out": 1}
    params = {"source": src, "frames": 48, "fps": 23.976, "model": "gimm", "fail": False, "delay_ms": 0}
    v = fake.fill(Ctx(), params, {})["video"]
    assert v["frames"] == 48 and v["fps"] == 24 and v["poster"].size == (256, 144)
    with pytest.raises(RunError, match="Out of memory"):
        fake.fill(Ctx(), params | {"fail": True}, {})


def test_a_hard_cut_is_held_never_blended(tmp_path, monkeypatch):
    """A take that cuts between panels (owner, 2026-12-13: "the shots now jumps at cuts"): the new frames across the
    cut repeat the nearer real frame; the model only runs within a shot."""
    a, near = np.zeros((48, 64, 3), np.uint8), np.full((48, 64, 3), 6, np.uint8)
    b = np.full((48, 64, 3), 200, np.uint8)
    assert vfi.is_cut(a, b) and not vfi.is_cut(a, near)
    clip = tmp_path / "in.mp4"  # 4 black frames, then 4 white: one cut in the middle, at 8 fps
    media.ffmpeg(["-f", "lavfi", "-i", "color=black:s=64x48:r=8:d=0.5", "-f", "lavfi", "-i", "color=white:s=64x48:r=8:d=0.5",
                  "-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(clip)])  # fmt: skip
    pairs = []

    def fake(net, x, y, t, scale, device):
        pairs.append((int(x.mean()), int(y.mean())))
        return x

    monkeypatch.setattr(vfi, "interpolate", fake)
    src = {"take_id": "t", "kind": "video", "duration_s": 1.0, "in": 0, "out": 1.0, "data": clip.read_bytes()}
    vfi.fill(Ctx(object()), {"source": src, "frames": 32, "fps": 8, "scale": "auto"}, {"model": Model()})
    assert pairs and all(abs(x - y) < 20 for x, y in pairs)  # never called across black|white
