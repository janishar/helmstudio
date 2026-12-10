"""Ideogram 4.6 Dev stages on torch: the official pipeline (vendor/, Ideogram4_6Pipeline.__call__ at commit 8d4685de)
split into enhance, canvas, encode, sample and decode, every component loaded by the core loader (plan 77).

Same settings as the official pipeline: the chat-formatted prompt (with the generation prompt only without
references) through Qwen3-VL's language model, its hidden states at layers 0, 3, … 35 stacked; references snapped to
the 32 px grid and VAE-encoded (the latent mean, normalised); the packed sequence [text][references][image]; the
V4_6_TURBO_12 preset (12 steps, mu 1.25, std 2.25, alpha 0.25), Euler, no CFG; the latent un-normalised and decoded;
an edit with no size comes back at its first reference's size, snapback on by default. What differs, none of it
changing the result: the text encoder reads the text tokens only (the causal mask makes the trailing positions
irrelevant to them), the noise comes from a CPU generator (the same seed, the same noise on every device), the vendor
patches (VENDORED.md: MPS schedule, split q/k/v, no mask for one sample, snapback without OpenCV), and references over
the 20,480-token budget are scaled down to fit instead of refused. A palette (text to image only) wraps a plain prompt
into the minimal JSON caption (plan 77 W0) or is merged into a JSON prompt's style_description. Enhance is the
official local magic prompt (W3): its LoRA hooked onto the loaded text encoder only while it generates, the prompts
built and the answers parsed as the LoRA was trained (vendor/ideogram4/lora_magic_prompt.py); nothing is sent out."""

import json
import logging
import math
import re
import struct
import sys
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import accelerate
import torch
import torch.nn.functional as F
from PIL import Image

from core.graph import RunError

sys.path.append(str(Path(__file__).parent / "vendor"))  # the vendored package: `import ideogram4` (VENDORED.md)

from ideogram4.autoencoder import AutoEncoder, AutoEncoderParams, _rewrite_diffusers_key
from ideogram4.caption_verifier import CaptionVerifier
from ideogram4.constants import (
    IMAGE_POSITION_OFFSET,
    INPUT_IMAGE_LATENT_INDICATOR,
    LLM_TOKEN_INDICATOR,
    OUTPUT_IMAGE_INDICATOR,
    QWEN3_VL_ACTIVATION_LAYERS,
)
from ideogram4.latent_norm import get_latent_norm
from ideogram4.lora_magic_prompt import (
    DEFAULT_MAX_NEW_TOKENS,
    expand_as_trained,
    load_system_prompts,
    lowest_terms_aspect,
)
from ideogram4.modeling_ideogram4_6 import Ideogram4_6Config, Ideogram4_6Transformer
from ideogram4.sampler_configs import PRESETS_4_6
from ideogram4.scheduler import get_schedule_for_resolution, make_step_intervals
from ideogram4.snapback import diff_snapback

PRESET = PRESETS_4_6["V4_6_TURBO_12"]
PATCH = 2  # output latent patch (patch_size)
REF_PATCH = 4  # reference latent patch (reference_patch_size)
AE_SCALE = 8
GRID = PATCH * AE_SCALE  # 16 px per output token
REF_GRID = REF_PATCH * AE_SCALE  # 32 px per reference token
MAX_TEXT = 2048
MAX_REF_TOKENS = 20480
MAX_PIXELS = 4096 * 4096
MIN_SIDE, MAX_SIDE, MAX_RATIO = 256, 8192, 6
AE_CHANNELS = 32
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
LORA_DIR = "magic_prompt_lora"  # the add-on's folder in the variant's (the official repo's layout)
LORA_PREFIX = "base_model.model.model."  # PEFT's wrapper, then the generator's `model`: the text encoder

log = logging.getLogger(__name__)


@dataclass
class Cond:
    features: torch.Tensor  # [1, text tokens, 13 × 4096] bf16 on the device: the stacked hidden states
    refs: torch.Tensor | None  # [reference tokens, 512] float32 on the device, the references' latents in order
    grids: list  # each reference's (grid_h, grid_w) in 32 px tokens
    first: Image.Image | None  # the first reference as given (RGB): the auto size and snapback


@dataclass
class Latent:
    z: torch.Tensor  # [1, image tokens, 128] float32 on the device
    grid: tuple  # (grid_h, grid_w) in 16 px tokens
    size: tuple | None  # (width, height) to resize to after decode (an auto edit: the first reference's), or None
    first: Image.Image | None  # snapback's reference


# --- components


def lora_name(key: str) -> str:
    """An adapter key `base_model.model.model.<module>.lora_A.weight` → its MagicPrompt.lora entry `<module with __
    for .>__A` (a parameter name holds no dot)."""
    path, part, _ = key[len(LORA_PREFIX) :].rsplit(".", 2)
    return f"{path.replace('.', '__')}__{part[-1]}"


def rename(component: str, key: str) -> str | None:
    """The diffusers VAE keys → Ideogram's AutoEncoder (its own convert_diffusers_state_dict, key by key); the magic
    prompt's adapter keys → MagicPrompt's flat parameters (lm_head as it is)."""
    if component == "magic_prompt":
        if key.startswith(LORA_PREFIX) and key.endswith((".lora_A.weight", ".lora_B.weight")):
            return f"lora.{lora_name(key)}"
        if key == "lm_head.weight":
            return key
        raise RunError(f"magic_prompt: unknown key {key}")
    if component == "vae":
        if (name := _rewrite_diffusers_key(key)) is None:
            raise RunError(f"vae: unknown key {key}")
        return name
    return key


def tensor_hook(component: str, model):
    """The VAE's mid attention 1 × 1 convolutions are stored as 2-D Linear weights (convert_diffusers_state_dict)."""
    if component != "vae":
        return None
    return lambda name, t: (
        t[..., None, None] if ".mid.attn_1." in name and name.endswith(".weight") and t.ndim == 2 else t
    )


class MagicPrompt(torch.nn.Module):
    """The magic prompt add-on: the language-model head the text encoder is stored without, and the LoRA's A and B
    per target module (`lora` keys from lora_name), hooked onto the text encoder by `hooked` while it generates."""

    def __init__(self, shapes: dict, vocab: int, hidden: int) -> None:
        super().__init__()
        self.lm_head = torch.nn.Linear(hidden, vocab, bias=False)
        self.lora = torch.nn.ParameterDict(
            {n: torch.nn.Parameter(torch.empty(shape), requires_grad=False) for n, shape in shapes.items()}
        )


def safetensors_shapes(path: Path) -> dict:
    with open(path, "rb") as f:
        header = json.loads(f.read(struct.unpack("<Q", f.read(8))[0]))
    return {k: v["shape"] for k, v in header.items() if k != "__metadata__"}


def build(component: str, model):
    """The component on the meta device (buffers made in __init__, the rotary frequencies, stay real float32)."""
    folder = model.folder(component)
    if component == "magic_prompt":
        lora = folder / LORA_DIR
        shapes = {lora_name(k): s for k, s in safetensors_shapes(lora / "adapter_model.safetensors").items()}
        vocab, hidden = safetensors_shapes(lora / "lm_head.safetensors")["lm_head.weight"]
        with torch.device("meta"):
            return MagicPrompt(shapes, vocab, hidden)
    with accelerate.init_empty_weights(include_buffers=False):
        if component == "transformer":
            return Ideogram4_6Transformer(Ideogram4_6Config())
        if component == "vae":
            return AutoEncoder(AutoEncoderParams())
        from transformers import AutoConfig, Qwen3VLModel

        config = AutoConfig.from_pretrained(folder / "text_encoder")
        config._attn_implementation = "sdpa"  # what from_pretrained picks
        return Qwen3VLModel(config)


@lru_cache(maxsize=2)
def tokenizer(folder: Path):
    from transformers import AutoTokenizer

    return AutoTokenizer.from_pretrained(folder / "tokenizer")


# --- sizes (the official pipeline's checks)


def size_error(width: int, height: int) -> str | None:
    if min(width, height) < MIN_SIDE:
        return f"under {MIN_SIDE} px"
    if max(width, height) > MAX_SIDE or width * height > MAX_PIXELS:
        return "over 4096 × 4096 pixels"
    if max(width, height) > MAX_RATIO * min(width, height):
        return "wider than 6:1"
    return None


def snap(width: int, height: int, scale: float = 1.0) -> tuple[int, int]:
    """A reference's size on the 32 px token grid, at most 4096² pixels (_snap_reference_size), times `scale`."""
    scale *= min(1.0, (MAX_PIXELS / (width * height)) ** 0.5)
    return (max(REF_GRID, int(width * scale) // REF_GRID * REF_GRID),
            max(REF_GRID, int(height * scale) // REF_GRID * REF_GRID))  # fmt: skip


def ref_sizes(sizes: list[tuple[int, int]]) -> list[tuple[int, int]]:
    """Each reference's encoded size: snapped, then all scaled down alike until they fit 20,480 tokens (the official
    pipeline refuses instead); refused when one breaks the size rules."""
    scale = 1.0
    while True:
        out = [snap(w, h, scale) for w, h in sizes]
        tokens = sum(w * h for w, h in out) // REF_GRID**2
        if tokens <= MAX_REF_TOKENS:
            break
        scale *= 0.98 * (MAX_REF_TOKENS / tokens) ** 0.5
    for i, (w, h) in enumerate(out, start=1):
        if why := size_error(w, h):
            raise RunError(f"image {i}: {why}")
    return out


def output_size(canvas: dict, first: Image.Image | None) -> tuple[tuple[int, int], tuple[int, int] | None]:
    """(the size it is made at, the size to resize to after decode or None): auto with references = the first
    reference's own size, made at its snapped size (check_sizes, __call__)."""
    if canvas.get("mode") == "auto" and first is not None:
        made = snap(*first.size)
        return made, (first.size if first.size != made else None)
    return (canvas["width"], canvas["height"]), None


def check_canvas(params: dict, wired: set, models: dict) -> str | None:
    """Before anything loads: width × height (auto keeps it without references)."""
    w, h = params["width"], params["height"]
    if w % GRID or h % GRID:
        return f": width and height must be multiples of {GRID}"
    why = size_error(w, h)
    return f": {why} ({w} × {h})" if why else None


def canvas(ctx, params: dict, inputs: dict) -> dict:
    return {"canvas": {"width": params["width"], "height": params["height"], "mode": params["mode"]}}


# --- enhance (the local magic prompt)


@lru_cache(maxsize=1)
def magic_tools(lora: Path):
    """The processor, sampling settings and system prompts the LoRA was trained with (its own folder)."""
    from transformers import AutoProcessor, GenerationConfig

    config = GenerationConfig.from_pretrained(lora)
    config.max_new_tokens = DEFAULT_MAX_NEW_TOKENS  # the cap upstream serves it with (one config, no extra kwargs)
    return AutoProcessor.from_pretrained(lora), config, load_system_prompts(str(lora))


class hooked:
    """The LoRA on the text encoder for the `with` block: each target module's output plus B(A(x)) · alpha / r, as
    upstream's HookedLora (PEFT cannot wrap Int8Linear); the hooks are gone after it, so encode reads the plain
    encoder."""

    def __init__(self, te, mp: MagicPrompt, scale: float) -> None:
        self.te, self.mp, self.scale = te, mp, scale

    def __enter__(self):
        def hook(a, b):
            return lambda module, args, out: (out + F.linear(F.linear(args[0].to(a.dtype), a), b) * self.scale).to(
                out.dtype
            )

        names = {n[: -len("__A")] for n in self.mp.lora if n.endswith("__A")}
        self.handles = [
            self.te.get_submodule(n.replace("__", ".")).register_forward_hook(
                hook(self.mp.lora[f"{n}__A"], self.mp.lora[f"{n}__B"]))
            for n in sorted(names)
        ]  # fmt: skip
        return self

    def __exit__(self, *exc) -> None:
        for h in self.handles:
            h.remove()


class _Tokens:
    """A cancel point per generated token, progress every 16 (one bar over the whole enhance)."""

    def __init__(self, ctx, start: int, done: list) -> None:
        self.ctx, self.start, self.done = ctx, start, done

    def __call__(self, input_ids, scores, **kwargs) -> bool:
        self.ctx.check()
        n = self.done[0] + input_ids.shape[1] - self.start
        if n % 16 == 0:
            self.ctx.progress(min(n, DEFAULT_MAX_NEW_TOKENS), DEFAULT_MAX_NEW_TOKENS, "enhancing")
        return False


class _Failed(Exception):
    """A failure inside generation, passed through the parsers' except as itself."""


def auto_canvas(cv: dict, ratio: str | None) -> dict:
    """The brief's aspect at the canvas's area on the 16 px grid (auto, text to image); else the canvas as it is."""
    try:
        w, h = (int(x) for x in str(ratio).split(":"))
        r = min(max(w / h, 1 / MAX_RATIO), MAX_RATIO)
    except ValueError, ZeroDivisionError:
        return dict(cv)
    area = cv["width"] * cv["height"]
    height = max(MIN_SIDE, round(math.sqrt(area / r) / GRID) * GRID)
    width = max(MIN_SIDE, round(height * r / GRID) * GRID)
    return {"width": width, "height": height, "mode": "fixed"}


@torch.no_grad()
def enhance(ctx, params: dict, inputs: dict) -> dict:
    from transformers import Qwen3VLForConditionalGeneration, StoppingCriteriaList

    prompt, model, cv, seed = inputs["prompt"], inputs["model"], inputs["canvas"], inputs["seed"]
    if not prompt.strip():
        raise RunError(f"{ctx.node}: empty prompt")
    images = [r["image"].convert("RGB") for r in params.get("refs") or []]
    mp = ctx.component(model, "magic_prompt")  # first: a missing add-on fails here with its title
    te = ctx.component(model, "text_encoder")
    lora = model.folder("magic_prompt") / LORA_DIR
    processor, config, system = magic_tools(lora)
    scale = json.loads((lora / "adapter_config.json").read_text())
    scale = scale["lora_alpha"] / scale["r"]
    with accelerate.init_empty_weights():
        gen = Qwen3VLForConditionalGeneration(te.config)
    gen.model, gen.lm_head = te, mp.lm_head
    gen.eval()
    torch.manual_seed(seed)
    answers, done = [], [0]

    def generate(system_prompt: str, content: list) -> str:
        try:
            return generated(system_prompt, content)
        except RuntimeError as e:  # the device's (out of memory): not a parse error below
            raise _Failed() from e

    def generated(system_prompt: str, content: list) -> str:
        turns = [{"role": "system", "content": system_prompt}, {"role": "user", "content": content}]
        batch = processor.apply_chat_template(turns, add_generation_prompt=True, tokenize=True, return_dict=True,
                                              return_tensors="pt").to(ctx.device)  # fmt: skip
        n_in = batch["input_ids"].shape[1]
        t = time.monotonic()
        out = gen.generate(**batch, generation_config=config,
                           stopping_criteria=StoppingCriteriaList([_Tokens(ctx, n_in, done)]))  # fmt: skip
        new = out[0, n_in:]
        done[0] += len(new)
        log.info("enhance: %d prompt tokens, %d new in %.0f s", n_in, len(new), time.monotonic() - t)
        eos = config.eos_token_id if isinstance(config.eos_token_id, list) else [config.eos_token_id]
        if len(new) >= DEFAULT_MAX_NEW_TOKENS and int(new[-1]) not in eos:
            raise RunError(f"{ctx.node}: the magic prompt ran past {DEFAULT_MAX_NEW_TOKENS} tokens")
        answers.append(processor.decode(new, skip_special_tokens=True))
        return answers[-1]

    # auto without references: the brief picks the aspect (its system prompt: never "auto"); else the canvas's own
    aspect = "auto" if cv["mode"] == "auto" else lowest_terms_aspect(cv["width"], cv["height"])
    ctx.progress(0, DEFAULT_MAX_NEW_TOKENS, "enhancing")
    try:
        with hooked(te, mp, scale):
            caption = expand_as_trained(generate, system, lambda im: {"type": "image", "image": im}, prompt, aspect,
                                        images).caption  # fmt: skip
    except _Failed as e:
        raise e.__cause__ from None
    except (RuntimeError, json.JSONDecodeError) as e:  # the vendored parsers' refusals
        log.warning("magic prompt answer without a caption: %s", (answers or [""])[-1][-2000:])
        raise RunError(f"{ctx.node}: the magic prompt gave no caption") from e
    if issues := verifier().verify_raw(caption):
        log.warning("magic prompt caption refused (%s): %s", issues[0], caption[:2000])
        raise RunError(f"{ctx.node}: the magic prompt gave no valid caption ({issues[0]})")
    ctx.progress(DEFAULT_MAX_NEW_TOKENS, DEFAULT_MAX_NEW_TOKENS, "enhancing")
    if images or cv["mode"] != "auto":
        return {"text": caption, "canvas": dict(cv)}
    try:
        ratio = json.loads(answers[0].strip().removeprefix("```json").removesuffix("```")).get("aspect_ratio")
    except json.JSONDecodeError, AttributeError:
        ratio = None
    return {"text": caption, "canvas": auto_canvas(cv, ratio)}


# --- encode


def with_palette(prompt: str, colours: list[str]) -> str:
    """A text-to-image prompt with its palette: a plain prompt wrapped into the minimal JSON caption, a JSON one's
    style_description.color_palette set (a minimal style_description added after high_level_description)."""
    if not colours:
        return prompt
    style = {"aesthetics": "", "lighting": "", "photo": "", "medium": "", "color_palette": colours}
    if not prompt.lstrip().startswith("{"):
        caption = {"high_level_description": prompt, "style_description": style,
                   "compositional_deconstruction": {"background": "", "elements": []}}  # fmt: skip
    else:
        try:
            caption = json.loads(prompt)
        except json.JSONDecodeError:
            return prompt  # the verifier refuses it with its own reason
        if not isinstance(caption, dict) or "instruction_caption" in caption:
            return prompt
        if isinstance(caption.get("style_description"), dict):
            caption["style_description"]["color_palette"] = colours  # last in both key orders
        else:
            caption = {k: v for k, v in caption.items() if k == "high_level_description"} | {"style_description": style} | {
                k: v for k, v in caption.items() if k not in ("high_level_description", "style_description")}  # fmt: skip
    return json.dumps(caption, separators=(",", ":"), ensure_ascii=False)


def palette_of(node: str, rows: list) -> list[str]:
    out = []
    for i, r in enumerate(rows, start=1):
        if not HEX.match(hex := str(r.get("hex", ""))):
            raise RunError(f"{node}.palette[{i}]: {hex!r} is not #RRGGBB")
        if (hex := hex.upper()) not in out:
            out.append(hex)
    return out


def text_features(te, ids: torch.Tensor) -> torch.Tensor:
    """_get_qwen3_vl_embeddings + _encode_text over the text tokens alone: [1, n, 13 × 4096] in the model's dtype."""
    from transformers.masking_utils import create_causal_mask

    lm = te.language_model
    embeds = lm.embed_tokens(ids)
    pos = torch.arange(ids.shape[1], device=ids.device)[None]
    mask = create_causal_mask(config=lm.config, inputs_embeds=embeds, attention_mask=torch.ones_like(ids),
                              past_key_values=None, position_ids=pos)  # fmt: skip
    rope = lm.rotary_emb(embeds, pos[None].expand(3, 1, -1))
    taps, hidden = {}, embeds
    for i, layer in enumerate(lm.layers):
        hidden = layer(hidden, attention_mask=mask, position_ids=pos, past_key_values=None, position_embeddings=rope)
        if i in QWEN3_VL_ACTIVATION_LAYERS:
            taps[i] = hidden
    return torch.stack([taps[i] for i in QWEN3_VL_ACTIVATION_LAYERS], dim=-1).flatten(-2)


def ref_latent(vae, image: Image.Image, size: tuple[int, int], shift, scale) -> torch.Tensor:
    """_encode_reference_image: [grid_h × grid_w, 512] float32, the mean latent normalised and packed."""
    if image.size != size:
        image = image.resize(size, Image.Resampling.BICUBIC)
    dev = shift.device
    x = torch.frombuffer(bytearray(image.tobytes()), dtype=torch.uint8).view(size[1], size[0], 3)
    x = x.permute(2, 0, 1)[None].to(device=dev, dtype=torch.float32) / 127.5 - 1.0
    z = vae.encoder(x.to(torch.bfloat16))[:, :AE_CHANNELS].float()
    s = shift.view(PATCH, PATCH, AE_CHANNELS).permute(2, 0, 1)
    k = scale.view(PATCH, PATCH, AE_CHANNELS).permute(2, 0, 1)
    _, _, lh, lw = z.shape
    tiles = (1, lh // PATCH, lw // PATCH)
    z = (z - s.repeat(tiles)) / k.repeat(tiles)
    gh, gw = lh // REF_PATCH, lw // REF_PATCH
    z = z.view(1, AE_CHANNELS, gh, REF_PATCH, gw, REF_PATCH).permute(0, 2, 4, 3, 5, 1)
    return z.reshape(gh * gw, AE_CHANNELS * REF_PATCH**2)


@lru_cache(maxsize=1)
def verifier() -> CaptionVerifier:
    return CaptionVerifier()


@torch.no_grad()
def encode(ctx, params: dict, inputs: dict) -> dict:
    prompt, model = inputs["prompt"], inputs["model"]
    if not prompt.strip():
        raise RunError(f"{ctx.node}: empty prompt")
    images = [r["image"].convert("RGB") for r in params["refs"]]  # alpha dropped, as the official pipeline
    sizes = ref_sizes([im.size for im in images])
    if not images:  # a palette moves nothing in an edit (W0): text to image only
        prompt = with_palette(prompt, palette_of(ctx.node, params.get("palette") or []))
    if prompt.lstrip().startswith("{") and (issues := verifier().verify_raw(prompt)):
        raise RunError(f"{ctx.node}: caption: {issues[0]}")
    text = f"<|im_start|>user\n{prompt}<|im_end|>\n" + ("" if images else "<|im_start|>assistant\n")
    ids = tokenizer(model.folder())(text, return_tensors="pt", add_special_tokens=False)["input_ids"]
    if ids.shape[1] > MAX_TEXT:
        raise RunError(f"{ctx.node}: the prompt is {ids.shape[1]} tokens, at most {MAX_TEXT}")
    te = ctx.component(model, "text_encoder")
    ctx.check()
    features = text_features(te, ids.to(ctx.device)).to(torch.bfloat16)
    ctx.progress(1, 1 + len(images), "encoding")
    refs, grids = None, []
    if images:
        vae = ctx.component(model, "vae")
        shift, scale = (t.to(ctx.device) for t in get_latent_norm())
        parts = []
        for i, (im, size) in enumerate(zip(images, sizes), start=2):
            ctx.check()
            parts.append(ref_latent(vae, im, size, shift, scale))
            grids.append((size[1] // REF_GRID, size[0] // REF_GRID))
            ctx.progress(i, 1 + len(images), "encoding")
        refs = torch.cat(parts)
    return {"cond": Cond(features.clone(), refs, grids, images[0] if images else None)}


# --- sample


def ref_positions(grids: list, start: int) -> torch.Tensor:
    """_reference_position_ids: each reference's (t, h, w) grid one past the previous block, from `start`."""
    blocks, nxt = [], 0
    for gh, gw in grids:
        off = nxt + 1
        h = torch.arange(gh).view(-1, 1).expand(gh, gw).reshape(-1)
        w = torch.arange(gw).view(1, -1).expand(gh, gw).reshape(-1)
        blocks.append(torch.stack([torch.zeros_like(h), h, w], dim=1) + off)
        nxt = off + max(gh, gw)
    pos = torch.cat(blocks)
    return pos - int(pos.min()) + start


def packed(cond: Cond, gh: int, gw: int, dev) -> dict:
    """_build_inputs for one prompt (no padding): [text][references][image]."""
    n_text = cond.features.shape[1]
    n_ref = 0 if cond.refs is None else cond.refs.shape[0]
    cond_len, n_img = n_text + n_ref, gh * gw
    total = cond_len + n_img
    h = torch.arange(gh).view(-1, 1).expand(gh, gw).reshape(-1)
    w = torch.arange(gw).view(1, -1).expand(gh, gw).reshape(-1)
    pos = torch.zeros(total, 3, dtype=torch.long)
    pos[:n_text] = torch.arange(n_text)[:, None]
    if n_ref:
        pos[n_text:cond_len] = ref_positions(cond.grids, n_text)
    pos[cond_len:] = torch.stack([torch.zeros_like(h), h, w], dim=1) + IMAGE_POSITION_OFFSET
    ind = torch.full((total,), OUTPUT_IMAGE_INDICATOR, dtype=torch.long)
    ind[:n_text], ind[n_text:cond_len] = LLM_TOKEN_INDICATOR, INPUT_IMAGE_LATENT_INDICATOR
    features = torch.zeros(1, total, cond.features.shape[2], dtype=torch.bfloat16, device=dev)
    features[:, :n_text] = cond.features
    refs = torch.zeros(1, total, AE_CHANNELS * REF_PATCH**2, dtype=torch.float32, device=dev)
    if n_ref:
        refs[0, n_text:cond_len] = cond.refs
    return {"llm_features": features, "ref_latents": refs, "position_ids": pos[None].to(dev),
            "segment_ids": torch.ones(1, total, dtype=torch.long, device=dev), "indicator": ind[None].to(dev),
            "cond_len": cond_len, "n_img": n_img}  # fmt: skip


def noise(seed: int, n: int, dev) -> torch.Tensor:
    """The start noise from a CPU generator (the official pipeline draws it on the device)."""
    return torch.randn(1, n, PATCH**2 * AE_CHANNELS, generator=torch.Generator().manual_seed(seed)).to(dev)


@torch.no_grad()
def sample(ctx, params: dict, inputs: dict) -> dict:
    model, cond = inputs["model"], inputs["cond"]
    (width, height), resize = output_size(inputs["canvas"], cond.first)
    if why := size_error(width, height):
        raise RunError(f"{ctx.node}: {why} ({width} × {height})")
    dit = ctx.component(model, "transformer")
    gh, gw = height // GRID, width // GRID
    x = packed(cond, gh, gw, ctx.device)
    schedule = get_schedule_for_resolution((height, width), known_mean=PRESET.mu, std=PRESET.std, alpha=PRESET.alpha)
    steps = make_step_intervals(PRESET.num_steps).to(ctx.device)
    z = noise(inputs["seed"], x["n_img"], ctx.device)
    pad = torch.zeros(1, x["cond_len"], z.shape[2], device=ctx.device)
    for k, i in enumerate(range(PRESET.num_steps - 1, -1, -1), start=1):
        ctx.check()
        t = float(schedule(steps[i + 1 : i + 2]).item())
        s = float(schedule(steps[i : i + 1]).item())
        v = dit(llm_features=x["llm_features"], x=torch.cat([pad, z], dim=1), ref_latents=x["ref_latents"],
                t=torch.full((1,), t, device=ctx.device), position_ids=x["position_ids"],
                segment_ids=x["segment_ids"], indicator=x["indicator"])  # fmt: skip
        z = z + v[:, x["cond_len"] :] * (s - t)
        ctx.progress(k, PRESET.num_steps, "sampling")  # .item() above waits for the GPU each step
    return {"latent": Latent(z.clone(), (gh, gw), resize, cond.first)}


# --- decode


@torch.no_grad()
def decode(ctx, params: dict, inputs: dict) -> dict:
    model, latent = inputs["model"], inputs["latent"]
    vae = ctx.component(model, "vae")
    ctx.check()
    shift, scale = (t.to(ctx.device) for t in get_latent_norm())
    gh, gw = latent.grid
    z = (latent.z * scale + shift).view(1, gh, gw, PATCH, PATCH, AE_CHANNELS)
    z = z.permute(0, 5, 1, 3, 2, 4).reshape(1, AE_CHANNELS, gh * PATCH, gw * PATCH)
    px = vae.decoder(z.to(torch.bfloat16)).float().clamp(-1, 1)
    px = ((px + 1) * 127.5).round().to(torch.uint8)[0].permute(1, 2, 0).cpu().numpy()
    image = Image.fromarray(px)
    if latent.size:
        image = image.resize(latent.size, Image.Resampling.BICUBIC)
    if params.get("snapback", True) and latent.first is not None and image.size == latent.first.size:
        image = diff_snapback(image, latent.first)
    ctx.progress(1, 1, "decoding")
    return {"image": image}
