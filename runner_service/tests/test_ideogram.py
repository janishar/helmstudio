"""The ideogram pack without a real run (plan 77): its models entry equals the canonical fixture (nodes and workflows in
test_packs), the vendor patches (split q/k/v = the official fused attention, no mask for one sample on MPS = the
segment mask, the MPS schedule = float64's; CUDA on the official paths), the size rules (references on the 32 px grid, scaled into the token budget, the
auto canvas = the first reference's size), the palette (a plain prompt wrapped into the minimal caption, a JSON one
merged, both passing the official verifier), the cv2-free snapback, and every checkpoint key in its meta module (the
real headers, when the weights are on this host)."""

import json
import math
import types

import numpy as np
import pytest
from conftest import CONTRACTS
from PIL import Image

from core import pack
from core.graph import RunError

ig = pytest.importorskip("packs.ideogram.torch", reason="the torch env")
torch = pytest.importorskip("torch")
from ideogram4 import modeling_ideogram4_6 as M  # vendor/, on sys.path once the pack imports
from ideogram4.caption_verifier import CaptionVerifier
from ideogram4.scheduler import LogitNormalSchedule
from ideogram4.snapback import diff_snapback

ROOT = pack.models_root() / "Ideogram-4.6-dev"


def test_models_entry_matches_the_fixture(torch_values):
    (got,) = [m for m in torch_values["models"]["models"] if m["family"] == "ideogram-4-6"]
    (want,) = json.loads((CONTRACTS / "fixtures/registry/ideogram-4-6.models.valid.json").read_text())["models"]
    keys = ("id", "family", "title", "media", "runtimes")
    assert {k: got.get(k) for k in keys} == {k: want.get(k) for k in keys}
    assert got["variants"][0]["source"] == want["variants"][0]["source"]


def fused_attention(att: M.Ideogram4_6Attention, x, segment_ids, cos, sin):
    """The official attention (commit 8d4685de): one fused qkv Linear, o, the segment mask always."""
    b, n, _ = x.shape
    qkv = x @ torch.cat([att.to_q.weight, att.to_k.weight, att.to_v.weight]).T
    q, k, v = qkv.view(b, n, 3, att.num_heads, att.head_dim).unbind(dim=2)
    q, k = att.norm_q(q).transpose(1, 2), att.norm_k(k).transpose(1, 2)
    q, k = M._apply_rotary_pos_emb(q, k, cos, sin)
    mask = (segment_ids.unsqueeze(2) == segment_ids.unsqueeze(1)).unsqueeze(1)
    out = torch.nn.functional.scaled_dot_product_attention(q, k, v.transpose(1, 2), attn_mask=mask)
    return out.transpose(1, 2).reshape(b, n, att.hidden_size) @ att.to_out[0].weight.T


def test_split_qkv_and_no_mask_equal_the_official_attention():
    torch.manual_seed(0)
    att = M.Ideogram4_6Attention(128, 4).eval()
    x = torch.randn(1, 10, 128)
    rope = M.Ideogram4_6MRoPE(32, 10000, (6, 5, 5))
    cos, sin = rope(torch.randint(0, 50, (1, 10, 3)))
    ones = torch.ones(1, 10, dtype=torch.long)
    with torch.no_grad():
        want = fused_attention(att, x, ones, cos, sin)
        assert torch.allclose(att(x, ones, cos, sin), want, atol=1e-5)
        assert torch.allclose(att(x, None, cos, sin), want, atol=1e-5)  # one sample: no mask


@pytest.mark.skipif(not torch.backends.mps.is_available(), reason="MPS")
def test_mps_schedule_matches_float64():
    s = LogitNormalSchedule(mean=1.25 + 0.25 * math.log(4), std=2.25)
    t = torch.linspace(0, 1, 13)
    assert (s(t.to("mps")).cpu() - s(t)).abs().max() < 1e-5


class OnDevice:
    """A CPU tensor that reports another device type (no CUDA on this host): the vendor's branches read only that."""

    def __init__(self, t, kind: str) -> None:
        self.t, self.device = t, types.SimpleNamespace(type=kind)

    def to(self, dtype):
        return self.t.to(dtype)


def test_cuda_schedule_is_the_official_float64_ndtri():
    s = LogitNormalSchedule(mean=1.25 + 0.25 * math.log(4), std=2.25)
    t = torch.linspace(0, 1, 13)
    official = (1 - torch.special.expit(s.mean + s.std * torch.special.ndtri(t.double()))).clamp(
        1 / (1 + math.exp(9)), 1 / (1 + math.exp(-7.5))
    )
    assert torch.equal(s(OnDevice(t, "cuda")), official.float())
    assert torch.equal(s(t), official.float())  # CPU too: only MPS takes erfinv
    assert not torch.equal(s(OnDevice(t, "mps")), official.float())  # float32 erfinv, 3.6e-7 off


def test_cuda_attends_with_the_official_segment_mask(monkeypatch):
    """Only MPS drops the mask for one sample; any other device (CUDA, this CPU) passes the segment ids, as upstream."""
    cfg = M.Ideogram4_6Config(emb_dim=64, num_layers=1, num_heads=2, intermediate_size=64, adanln_dim=16,
                              llm_features_dim=8, mrope_section=(6, 5, 5))  # fmt: skip
    dit = M.Ideogram4_6Transformer(cfg).eval()
    seen = []
    block = dit.layers[0].forward
    monkeypatch.setattr(dit.layers[0], "forward", lambda h, **kw: seen.append(kw["segment_ids"]) or block(h, **kw))
    n = 6
    ind = torch.tensor([[3, 3, 2, 2, 2, 2]])
    args = {"llm_features": torch.randn(1, n, 8), "x": torch.randn(1, n, 128), "ref_latents": torch.zeros(1, n, 512),
            "t": torch.tensor([0.5]), "position_ids": torch.randint(0, 9, (1, n, 3)),
            "segment_ids": torch.ones(1, n, dtype=torch.long), "indicator": ind}  # fmt: skip
    with torch.no_grad():
        dit(**args)
    assert seen[0] is args["segment_ids"]


def test_references_go_on_the_32_px_grid_and_into_the_token_budget():
    assert ig.ref_sizes([(1000, 700)]) == [(992, 672)]
    sizes = ig.ref_sizes([(2048, 2048)] * 8)  # 8 × 4096 tokens: scaled down alike
    assert sum(w * h for w, h in sizes) // 32**2 <= ig.MAX_REF_TOKENS
    assert all(w % 32 == 0 and h % 32 == 0 for w, h in sizes) and len(set(sizes)) == 1
    with pytest.raises(RunError, match="image 2: under 256 px"):
        ig.ref_sizes([(1024, 1024), (200, 400)])
    with pytest.raises(RunError, match="image 1: wider than 6:1"):
        ig.ref_sizes([(4000, 600)])


def test_auto_canvas_is_the_first_reference_size():
    ref = Image.new("RGB", (1000, 700))
    assert ig.output_size({"mode": "auto", "width": 1024, "height": 1024}, ref) == ((992, 672), (1000, 700))
    assert ig.output_size({"mode": "auto", "width": 1024, "height": 1024}, Image.new("RGB", (832, 1216))) == (
        (832, 1216),
        None,
    )
    assert ig.output_size({"mode": "fixed", "width": 1024, "height": 768}, ref) == ((1024, 768), None)
    assert ig.output_size({"mode": "auto", "width": 1024, "height": 768}, None) == ((1024, 768), None)
    assert ig.check_canvas({"width": 4096, "height": 4112}, set(), {}) == ": over 4096 × 4096 pixels (4096 × 4112)"
    assert ig.check_canvas({"width": 1600, "height": 256}, set(), {}) == ": wider than 6:1 (1600 × 256)"
    assert ig.check_canvas({"width": 1024, "height": 1024}, set(), {}) is None


def test_palette_wraps_a_plain_prompt_and_merges_into_json():
    v = CaptionVerifier()
    colours = ig.palette_of("encode", [{"hex": "#1b1b2f"}, {"hex": "#E43F5A"}, {"hex": "#1B1B2F"}])
    assert colours == ["#1B1B2F", "#E43F5A"]
    plain = ig.with_palette('A sign that reads "HELMSTUDIO"', colours)
    assert v.verify_raw(plain) == [] and json.loads(plain)["style_description"]["color_palette"] == colours
    photo = {"aesthetics": "calm", "lighting": "soft", "photo": "35mm", "medium": "photograph"}
    caption = {"high_level_description": "A boat.", "style_description": photo,
               "compositional_deconstruction": {"background": "sea", "elements": []}}  # fmt: skip
    merged = json.loads(ig.with_palette(json.dumps(caption), colours))
    assert merged["style_description"] == photo | {"color_palette": colours}
    del caption["style_description"]
    added = ig.with_palette(json.dumps(caption), colours)
    assert v.verify_raw(added) == [] and list(json.loads(added)) == [
        "high_level_description",
        "style_description",
        "compositional_deconstruction",
    ]
    assert ig.with_palette("A boat.", []) == "A boat."
    with pytest.raises(RunError, match=r"encode.palette\[1\]: '#FFF' is not #RRGGBB"):
        ig.palette_of("encode", [{"hex": "#FFF"}])


def test_encode_refuses_a_bad_caption_before_loading():
    ctx = types.SimpleNamespace(node="encode", component=lambda *a: pytest.fail("loaded"))
    with pytest.raises(RunError, match="encode: caption: root: 'compositional_deconstruction' must exist"):
        ig.encode(ctx, {"refs": [], "palette": []}, {"prompt": '{"high_level_description": "x"}', "model": None})
    with pytest.raises(RunError, match="encode: empty prompt"):
        ig.encode(ctx, {"refs": [], "palette": []}, {"prompt": " ", "model": None})


def test_snapback_restores_what_did_not_change():
    rng = np.random.default_rng(0)
    ref = Image.fromarray(rng.integers(0, 255, (256, 256, 3), dtype=np.uint8))
    assert np.array_equal(np.asarray(diff_snapback(ref, ref)), np.asarray(ref))
    out = np.asarray(ref).copy()
    out[96:160, 96:160] = 255  # an edit in the middle
    got = np.asarray(diff_snapback(Image.fromarray(out), ref))
    assert np.array_equal(got[:8, :8], np.asarray(ref)[:8, :8])  # far away: the reference
    assert (got[120:136, 120:136] > 200).all()  # the edit kept


def test_magic_prompt_hooks_add_the_lora_only_inside_the_block():
    """hooked: out + B(A(x)) · alpha / r on each target (by the flat parameter names lora_name gives), gone after."""
    torch.manual_seed(0)
    te = torch.nn.Sequential(torch.nn.Linear(8, 8), torch.nn.Linear(8, 4))
    key = ig.LORA_PREFIX + "1.lora_{}.weight"
    a, b = torch.randn(2, 8), torch.randn(4, 2)
    assert ig.rename("magic_prompt", key.format("A")) == "lora.1__A"
    mp = types.SimpleNamespace(lora={ig.lora_name(key.format("A")): a, ig.lora_name(key.format("B")): b})
    x = torch.randn(3, 8)
    plain = te(x)
    with ig.hooked(te, mp, 0.25):
        assert torch.allclose(te(x), plain + (te[0](x) @ a.T @ b.T) * 0.25, atol=1e-5)
    assert torch.equal(te(x), plain)
    with pytest.raises(RunError, match="magic_prompt: unknown key"):
        ig.rename("magic_prompt", "base_model.model.model.x.weight")


def test_auto_canvas_takes_the_brief_aspect_at_the_canvas_area():
    cv = {"mode": "auto", "width": 1024, "height": 1024}
    assert ig.auto_canvas(cv, "16:9") == {"width": 1360, "height": 768, "mode": "fixed"}
    assert ig.auto_canvas(cv, "9:16") == {"width": 768, "height": 1360, "mode": "fixed"}
    assert ig.auto_canvas(cv, "10:1") == {"width": 2496, "height": 416, "mode": "fixed"}  # at most 6:1
    assert ig.auto_canvas(cv, "auto") == cv and ig.auto_canvas(cv, None) == cv


def test_enhance_refuses_an_empty_prompt_before_loading():
    ctx = types.SimpleNamespace(node="enhance", component=lambda *a: pytest.fail("loaded"))
    cv = {"mode": "auto", "width": 1024, "height": 1024}
    with pytest.raises(RunError, match="enhance: empty prompt"):
        ig.enhance(ctx, {}, {"prompt": " ", "model": None, "canvas": cv, "seed": 1})


@pytest.mark.skipif(not (ROOT / "vae").is_dir(), reason="the Ideogram-4.6-dev weights are not on this host")
@pytest.mark.parametrize("component", ["transformer", "text_encoder", "vae", "magic_prompt"])
def test_every_checkpoint_key_has_its_place(component):
    """The real headers against the meta module (no weights read): every key renamed into a parameter or buffer of
    the right shape (the VAE's 2-D attention weights through tensor_hook), and every parameter filled."""
    model = types.SimpleNamespace(folder=lambda c=None: ROOT)
    meta = ig.build(component, model)
    names = dict(meta.named_parameters()) | dict(meta.named_buffers())
    hook = ig.tensor_hook(component, model) or (lambda n, t: t)
    keys = {}
    files = "magic_prompt_lora" if component == "magic_prompt" else component
    for p in sorted(ROOT.glob(f"{files}/*.safetensors")):
        for k, t in pack.header(p).items():
            keys[ig.rename(component, k)] = list(hook(ig.rename(component, k), torch.empty(t["shape"], device="meta")).shape)  # fmt: skip
    assert not set(keys) - set(names)
    assert [n for n, _ in meta.named_parameters() if n not in keys] == []
    assert all(list(names[k].shape) == s for k, s in keys.items())


def small_decoder():
    """Ideogram's VAE decoder at a toy width (ch 32, 4 levels, the same blocks), random weights, float32 on the CPU."""
    torch.manual_seed(0)
    from ideogram4.autoencoder import Decoder

    dec = Decoder(ch=32, out_ch=3, ch_mult=[1, 2, 4, 4], num_res_blocks=2, in_channels=3, resolution=256, z_channels=8)
    for m in dec.modules():
        if isinstance(m, torch.nn.GroupNorm):  # not the identity GroupNorm starts as
            torch.nn.init.normal_(m.weight, 1, 0.2), torch.nn.init.normal_(m.bias, 0, 0.2)
    return dec.eval()


@pytest.mark.parametrize("mode", ["full", "chunked"])
def test_chunked_decode_is_the_official_decode(monkeypatch, mode):
    """Chunked = Full where it runs the official modules (attention in several calls); past BAND_PX pixels out its row
    bands (GroupNorm statistics over the whole tensor, halo rows, nearest × 2 rows) give the same image to float
    rounding."""
    dec = small_decoder()
    z = torch.randn(1, 8, 24, 20)
    with torch.no_grad():
        want = dec(z)
        monkeypatch.setattr(ig, "ATTN_SCORES", 100)  # 480 queries → 256 a call
        assert torch.equal(ig.decode_pixels(dec, z, mode), want)
        monkeypatch.setattr(ig, "BAND_PX", 1000)
        monkeypatch.setattr(ig, "BAND_FROM", 100)
        monkeypatch.setattr(ig, "BAND_ROWS", 7)  # bands that split the halo and the × 2 rows unevenly
        got = ig.decode_pixels(dec, z, "chunked")
    assert got.shape == want.shape == (1, 3, 192, 160)
    assert torch.allclose(got, want, atol=1e-4)


def test_tiled_decode_blends_tiles_into_the_whole_image(monkeypatch):
    dec = small_decoder()
    z = torch.randn(1, 8, 24, 20)
    monkeypatch.setattr(ig, "TILE", 12)
    monkeypatch.setattr(ig, "OVERLAP", 4)
    assert ig.tile_starts(24) == [0, 8, 12] and ig.tile_starts(12) == [0]
    with torch.no_grad():
        got, want = ig.decode_pixels(dec, z, "tiled"), dec(z)
    assert got.shape == want.shape
    # seams, not another picture (W11: 31 dB at 2K)
    assert torch.corrcoef(torch.stack([got.flatten(), want.flatten()]))[0, 1] > 0.8
    w = ig.ramp(8, False, True, 4)
    assert w[0] > 0 and w[3] < 1 and torch.equal(w[4:], torch.ones(4))


def test_turbotime_keys_name_the_transformer_modules():
    key = "transformer.layers.3.attention.to_out.0.lora_{}.weight"
    assert ig.rename("turbotime", key.format("A")) == "lora.layers__3__attention__to_out__0__A"
    assert ig.lora_name(key.format("B"), ig.TURBO_PREFIX) == "layers__3__attention__to_out__0__B"
    with pytest.raises(RunError, match="turbotime: unknown key"):
        ig.rename("turbotime", "transformer.layers.3.attention.to_q.weight")


def test_sample_hooks_turbotime_only_below_12_steps():
    """12 steps: the transformer alone; 8 and 4: TurboTime asked for (an add-on) before the transformer."""
    asked = []

    def component(model, name):
        asked.append(name)
        raise RunError("stop")

    ctx = types.SimpleNamespace(node="sample", component=component, device="cpu")
    cond = ig.Cond(torch.zeros(1, 2, 8), None, [], None)
    inputs = {"model": None, "cond": cond, "canvas": {"mode": "fixed", "width": 512, "height": 512}, "seed": 1}
    for steps, first in (("12", "transformer"), ("8", "turbotime"), ("4", "turbotime")):
        asked.clear()
        with pytest.raises(RunError, match="stop"):
            ig.sample(ctx, {"steps": steps}, inputs)
        assert asked == [first]


def test_encode_reads_the_caption_instead_of_the_prompt():
    ctx = types.SimpleNamespace(node="encode", component=lambda *a: pytest.fail("loaded"))
    params = {"refs": [], "palette": []}
    with pytest.raises(RunError, match="encode: caption: not a JSON object"):
        ig.encode(ctx, params | {"caption": "a fox"}, {"prompt": "x", "model": None})
    with pytest.raises(RunError, match="encode: caption: root: 'compositional_deconstruction' must exist"):
        ig.encode(ctx, params | {"caption": '{"high_level_description": "x"}'}, {"prompt": "x", "model": None})


def test_a_value_addon_is_not_the_node_own(torch_values):
    """sample needs TurboTime only at 8 and 4 steps (its steps' addons), so the node lists no add-on of its own."""
    (sample,) = [n for n in torch_values["nodes"]["nodes"] if n["kind"] == "ideogram-4-6/sample"]
    assert "addons" not in sample
    (steps,) = sample["params"]
    assert steps["addons"] == {"8": ["turbotime"], "4": ["turbotime"]}


def test_encode_takes_a_caption_with_an_empty_prompt():
    ctx = types.SimpleNamespace(node="encode", component=lambda *a: pytest.fail("loaded"))
    params = {"refs": [], "palette": []}
    with pytest.raises(RunError, match="encode: empty prompt"):
        ig.encode(ctx, params | {"caption": ""}, {"prompt": " ", "model": None})
    # the caption replaces the prompt: an empty prompt reaches the caption's own check
    with pytest.raises(RunError, match="encode: caption: root: 'compositional_deconstruction' must exist"):
        ig.encode(ctx, params | {"caption": '{"high_level_description": "x"}'}, {"prompt": "", "model": None})


def test_full_decode_refuses_over_2k_whatever_the_canvas():
    """An auto edit decodes at the first reference's size, which the Full rule on the canvas params never sees."""
    side = 2048 // ig.AE_SCALE
    assert ig.decode_pixels(lambda z: "ok", torch.zeros(1, 1, side, side), "full") == "ok"
    with pytest.raises(RunError, match=r"Decode Full · too big \(2048 × 2064\)"):
        ig.decode_pixels(lambda z: pytest.fail("decoded"), torch.zeros(1, 1, side + 2, side), "full")


def test_peak_sizes_an_auto_edit_from_the_first_reference(torch_values):
    from core import graph

    schemas = {n["kind"]: n for n in torch_values["nodes"]["nodes"]}
    wfs = json.loads((CONTRACTS / "fixtures/registry/ideogram-4-6.workflows.valid.json").read_text())["workflows"]
    nodes = wfs[0]["nodes"]
    big = {"take_id": "a", "key": "u/x/a.png", "width": 3000, "height": 2000}
    small = {"take_id": "b", "key": "u/x/b.png", "width": 512, "height": 512}
    nodes["encode"]["params"]["refs"] = [{"image": big}, {"image": small}]
    for nid in ("sample", "decode"):
        assert graph._canvas_mp(nodes, schemas, nid) == pytest.approx(6.0)
    nodes["encode"]["params"]["refs"][0]["image"] |= {"width": 8000, "height": 4000}
    assert graph._canvas_mp(nodes, schemas, "decode") == pytest.approx(4096 * 4096 / 1e6)  # snapped under 4096²
    nodes["canvas"]["params"]["mode"] = "fixed"
    assert graph._canvas_mp(nodes, schemas, "decode") == pytest.approx(1024 * 1024 / 1e6)


def test_no_progress_step_zero():
    """evt.run.progress needs step >= 1 (a step 0 failed every Enhance on dev, 2026-12-11)."""
    import pathlib
    import re

    src = pathlib.Path(ig.__file__).read_text()
    assert not re.search(r"\.progress\(\s*0\s*,", src)
