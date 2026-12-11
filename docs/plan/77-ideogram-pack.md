# Plan 77 · Ideogram 4.6 Dev pack

[← Plan index](../README.md)

Owner, 2026-12-11: "plan ideogram pack for this alpha", after downloading Ideogram 4.6 Dev and two test images of the
same scene, the text "HELMSTUDIO" spelled right: bf16 on PyTorch MPS 126 s / 48 GB; int8 loaded in sequence (text
encoder int8, unload, transformer int8, unload, VAE) 83.5 s / 15.1 GB. Also: "ideogram has many edit feature have
you noted them" (yes: §4). alpha.15 row 16. Planning only: this doc, its index row and the release row. No code, no
board drawn yet.

**Status:** Planned, 2026-12-11; W0 spike done the same day (§5 W0, §7, Left open); W1, W2 and W4's contract part
built the same day on `feat/ideogram-pack` (§5 W1, W2 results, Left open); W3, the rest of W4 and W7's Create surfaces
(swatches, swatch menu, board redraws) the same day (§5 W3 results); W5, W6 and W8 the same day (§5 W5, W6, W8
results): built on `feat/ideogram-pack`. Advanced build W10–W16 (the board IdeogramAdvanced) started the
night of 2026-12-11, owner asleep. Next: W9 (the owner's real user test on dev).

**Verdict.** A new torch pack `ideogram` (family `ideogram-4-6`, workflow `ideogram-4-6`, title "Ideogram 4.6",
`action: Edit`) in the runner's own torch env: text to image and edit in one model, the mode set by `encode.refs` as
Qwen Image and H3 Image do. No new env and no new dependency: the runner's transformers 5.23 fits Ideogram's
`>=5.7,<5.40`; the official code is vendored (Apache-2.0), not installed. int8 at load on Macs first (the owner's
script, as Qwen Image); no int8 variant on disk (W8 dropped, owner 2026-12-11). Every edit feature of
the official docs is mapped (§4); the local magic prompt ships as an optional Enhance add-on; the hosted LLM path and
Hive safety do not (both send data out). Contract API 1.164 → 1.165 (registry data and a canvas rule). About
**100 h**.

## 1. Today

| What | Where | Fact |
|---|---|---|
| Weights | `~/GenAI/models/Ideogram-4.6-dev` | diffusers layout: transformer 9.3B bf16 (18.6 GB, 2 shards), text_encoder Qwen3-VL (16.3 GB), vae (0.17 GB), tokenizer, scheduler, magic_prompt_lora (2.9 GB) |
| Source | `ideogram-ai/Ideogram-4.6-dev` (Hub) | gated (auto); licence "Ideogram 4.6 Non-Commercial"; also an official fp8 repo (21 GB, not diffusers) and nf4 (CUDA/ROCm) |
| Official code | `github.com/ideogram-oss/ideogram4.6`, clone `~/GenAI/ideogram-test/src` | package `ideogram4`: pipeline, modeling, autoencoder, scheduler, snapback, latent_norm, caption_verifier, magic_prompt, lora_magic_prompt, safety; needs transformers `>=5.7,<5.40`, torch `>=2.11`, peft, bitsandbytes |
| Runner torch env | `runner_service/pyproject.toml:17-26`, `uv.lock` | torch 2.15.0, diffusers 0.43.0 (no Ideogram46Pipeline), transformers 5.23.0, Python 3.14 |
| Owner's int8 script | `~/GenAI/ideogram-test/int8_seq.py`, `out/int8.log` | per-row Int8Linear as `core/loaders_torch.py`; text encoder 252 Linears (36 layers, language part only for t2i), transformer 204 Linears (34 blocks incl. adaln_modulation; q/k/v quantized apart then fused); TE load + encode 7.5 s (11 GB), transformer load + 12 steps 72.5 s (13.4 GB), VAE 0.9 s; test venv transformers 5.27, Python 3.12, a `create_causal_mask(past_key_values=…)` deprecation (removed in 5.40) |
| MPS | official `scheduler.py` | `LogitNormalSchedule` uses float64 + `torch.special.ndtri`, not on MPS; fixed in the test as float32 + `sqrt(2)·erfinv(2t−1)` (max diff 3.6e-7) |
| Sampling | `docs/inference.md` §Sampler Preset | one preset `V4_6_TURBO_12`: 12 steps, no CFG, no negative prompt |
| Sizes | `docs/inference.md` §Supported Resolutions, §Reference image constraints | output sides multiples of 16, 256-8192, area ≤ 4096², aspect ≤ 6:1; references resized to the 32 px grid, area ≤ 4096², sides ≥ 256 (smaller raises), ≤ 20,480 reference tokens (32×32 px each) in all; prompt ≤ 2048 text tokens |
| Edits | `docs/inference.md:122-160` | no size given: the output is the first reference's size (made on the 32 grid, resized back); snapback restores unchanged pixels from it, on by default |
| Nearest packs | `packs/qwen_image`, `packs/minimax_h3_image` | Qwen: two add-on enhancers, both parts resident; H3 Image: own canvas kind (auto follows the first reference), `base-int8` mps-only variant with no download |
| Canvas rule in code | `web_service/lib/refs.ts:84-111`, `studio_service/api/studio/mentions.go:454-486`, `contracts/check_mentions.py:67-88` | `FIRST_REF_CANVAS = {"minimax-h3-image/canvas"}`: first reference's aspect at the canvas area, 32 grid. Core canvas: last reference at 1 MP |
| Loader | `runner_service/core/loaders_torch.py:460-621` | one checkpoint key to one module tensor (no fusing by rename); a pack may define `load_component`; stored I8 + `weight_scale` read as they are (plan 71) |

## 2. Pack design

### Env and code

- Runner torch env, no extra, no own venv (memory "minimise duplicate model libs"): no clash shown. peft and
  bitsandbytes are not needed: the magic-prompt LoRA runs through upstream's `HookedLora` forward hooks (which already
  work on non-`nn.Linear` layers, so on `Int8Linear`); nf4 (bitsandbytes) is CUDA only, out of scope.
- Vendor under `packs/ideogram/vendor/ideogram4/` with `VENDORED.md` (source commit, Apache-2.0, files changed), as
  `packs/ltx/vendor`: modeling, autoencoder, scheduler, snapback, latent_norm, caption_verifier, constants,
  sampler_configs, the magic-prompt system prompts, the HookedLora part of lora_magic_prompt. Not vendored: pipeline
  (our stages replace it), magic_prompt's hosted clients, safety.py, quantized_loading.
- Our changes are kept as `packs/ideogram/vendor/patches/mps.diff` (as `vendor/h3c/patches`): the scheduler's MPS
  path, split q/k/v (below), the mask kwarg if phase 0 needs it. Each changed file says so in its header (the licence
  asks for it).

### model.yaml

| Part | Value |
|---|---|
| Variant `dev` | dir `Ideogram-4.6-dev`, devices `[mps]`, source `ideogram-ai/Ideogram-4.6-dev` (gated, `must_accept`, licence `ideogram-4-6-non-commercial`, bytes ≈ 36 GB without the LoRA), `stored`: bf16 · int8 at load (plan 73). Precision `[int8, bf16]`, int8 the default on Macs |
| `transformer` | `transformer/*.safetensors`, quantize `transformer_blocks*` (204 Linears incl. adaln_modulation) |
| `text_encoder` | the full Qwen3-VL (vision tower too: edits need it), quantize `*.language_model.layers.*` (252 Linears); one entry shared by encode and enhance |
| `vae` | `vae/*.safetensors` through the pack's `load_component`: Ideogram's own AutoEncoder with its `convert_diffusers_state_dict`, not diffusers' |
| Add-on `magic_prompt` | adapter + `lm_head.safetensors` + `system_prompts.json` (2.7 GB), same repo, under the variant folder |
| Licence | `packs/ideogram/licences/ideogram-4-6-non-commercial.md`; Models card line "Non-commercial · commercial under US$1M revenue" (as YuE2's); weights never redistributed by us |
| No `lora` block | no Ideogram LoRAs yet (TurboTime to backlog) |

q/k/v: the checkpoint has diffusers `to_q/to_k/to_v/to_out.0`; upstream fuses them at load into one `qkv`. Our loader
maps one key to one module, so the vendored attention keeps three Linears. Per-row int8 makes split equal fused, and
the int8 export then needs no fuse either. Checked against the official fused module (W1).

### Stages (nodes)

| Node | Params | Notes |
|---|---|---|
| `ideogram-4-6/canvas` | `mode` auto \| fixed; `width`, `height` 256-8192 step 16 (default 1024 × 1024) | refused over 4096² area or past 6:1. auto with references = the first reference's own size (32 grid, resized back after decode); without = width × height |
| `model` | variant, precision | as Qwen |
| `enhance` (Magic prompt) | — | add-on `magic_prompt`; LoRA hooks on only while it generates. t2i: two calls (brief, then JSON caption) and picks the canvas aspect for auto; edit: one call with the references, an instruction caption. `reports: [text]`, `sees: {refs: text}`. Checked by the vendored CaptionVerifier. Bypassed in the template |
| `encode` | `refs` rows (0-8), `mention: "image {n}"`, `palette` (≤ 16 `#RRGGBB`) | refs resized to the 32 grid and scaled down to fit 20,480 tokens (not refused); a side under 256 refused with a short reason. Palette merged into the JSON caption's `style_description.color_palette` |
| `sample` | seed | 12 fixed steps, `V4_6_TURBO_12` (mu 1.25, std 2.25, alpha 0.25), no CFG: no steps or guidance param (the H3 Image way). Noise from a CPU generator as Qwen |
| `decode` | `snapback` bool, default on | the Latent carries the first reference, so no new wire |

Residency: in sequence, H3 Image's `alone` and `unload_after` (W0: peak 15.1 GB vs 28.9 GB with both parts
resident, for ≈ 10 s more a run). `peak_gb` and `standard.seconds` from W0 until W5 re-measures them.

### Surfaces (all from data)

- Create: the workflow's `studio` block. Composer: prompt + `encode.refs`. Quick: elements, `enhance.bypass`,
  `canvas.mode`, seed. Inspector groups: Canvas · Edit (`decode.snapback`) · Colour (`encode.palette`) · Enhance.
  No steps chip.
- Colour (`encode.palette`, board I4): swatches, no hex typing (owner, 2026-12-11: "entering code is difficult as
  hex"). `+` opens the system colour picker (`<input type="color">`; on the Mac its Colours panel has an eyedropper, so
  any colour on screen can be picked). **From image** takes 5 main colours from a reference or the current take (a
  menu when there is more than one): in the browser, the image drawn at 64 px on a canvas, k-means (k = 5, 12 passes,
  seeds spread over the pixels), the clusters biggest first, as `#RRGGBB`; no server call. Adds fill free slots only;
  a colour already there is skipped. Each swatch a 26 px dot, its hex in a tooltip on hover, × removes; "n / 16" at
  the heading, 16 at most (`+` and From image then off). The widget is picked from the param's schema (array of
  `#RRGGBB`, ≤ 16).
- "Use in…" on an image take offers `Edit · Ideogram 4.6` from `action: Edit` (contracts/README.md:2096, :2192),
  beside Qwen and H3 Image; POST `/takes/{id}/use` fills reference 1. The top bar label from `editLabel` (refs.ts).
- Magic: a `standard` block (kind image, model "Ideogram 4.6", fields prompt/refs/width/height/seed, `set
  canvas.mode fixed`).
- Assistant, helm run, helm mcp: from the node schemas (no code); `assistant.md` + `recipes` teach them (W6).
- Right-click: nothing new to act on (a take is a take); the Use in submenu gains the row on its own. ContextMenus
  board's Use in frame gets the row drawn.

## 3. Licence

Ideogram Non-Commercial Model Agreement (`model_licenses/LICENSE-IDEOGRAM-4-6-NON-COMMERCIAL`): commercial use only
under US$1,000,000 revenue; a "Model Service" (hosting, API or programmatic access for third parties) needs Ideogram's
written agreement. A product UI without a copy or programmatic access is not one. The admin accepts the licence
before download (`must_accept`); the host needs a Hub token (gated auto repo). A shared deployment that exposes helm
mcp or the API to others may count as a Model Service: one line in GOTCHAS.md and the licence file.

## 4. Edit features (official docs) and where each goes

| # | Feature (docs/prompting.md, docs/inference.md) | In this alpha |
|---|---|---|
| 1 | Precise one-sentence edits | prompt + `encode.refs` |
| 2 | Several references by position, "image 1", "image 2"; ≤ 20,480 reference tokens | `encode.refs` (max 8), `mention: "image {n}"`; the pack fits the budget |
| 3 | Output defaults to the first reference's size | `canvas` auto rule (§2) |
| 4 | Snapback (on; off for subtle restyles) | `decode.snapback` under Edit |
| 5 | Text editing (quote text exactly) | plain prompt; assistant.md teaches it |
| 6 | Instruction caption JSON (high_level_instruction, content_change / content_that_stay_the_same, style_change / style_that_stay_the_same; entries `{type, desc}`) | written by Enhance (edit) or by the Assistant from assistant.md; checked by CaptionVerifier |
| 7 | t2i JSON caption (high_level_description, style_description, compositional_deconstruction with bboxes 0-1000) | written by Enhance (two calls) or the Assistant; no caption editor in the UI |
| 8 | Colour palette (≤ 16 per image, ≤ 5 per element) | `encode.palette` per image, swatches (system picker, From image); per-element palettes only through a JSON caption |
| 9 | Magic prompt, local (Qwen3-VL + LoRA) | `enhance` node + add-on `magic_prompt` |
| 10 | Magic prompt, hosted (OpenRouter) | not shipped: sends prompts out |
| 11 | Hive safety filter | not shipped: sends images out, needs keys |

## 5. Work

### W0. Spike on the runner env (≈ 3 h) · done 2026-12-11

Re-run `int8_seq.py` on the runner's env (transformers 5.23, Python 3.14): the mask kwarg name, MPS scheduler, one
edit with two references (full Qwen3-VL), and a plain prompt wrapped into a minimal caption with a palette through
CaptionVerifier (decides open point 2).

**Results.** Runner torch env (Python 3.14.10, torch 2.15.0, transformers 5.23.0), the official code with the MPS
schedule fix, int8 per row as `int8_seq.py`, M5 Pro 64 GB, 1024 × 1024, seed 42, 12 steps. Peak = process footprint
(`/usr/bin/time -l`); "MPS" = driver memory.

| Run | Time | Memory |
|---|---|---|
| t2i, in sequence (`int8_seq.py` as is) | 82 s (TE 7.9 s, transformer load + 12 steps 70.3 s, VAE 0.8 s) | peak 15.1 GB; pixels equal to the resident run |
| Load both parts + VAE together | 11 s (TE 4 s, transformer 6 s, VAE 0.5 s) | MPS 18.7 GB at rest |
| t2i, resident | 72 s (encode 3.8 s, 5.6 s/step, decode 0.6-1.1 s) | peak 28.9 GB (MPS 25.9) |
| Edit, 1 reference | 97 s (7.6 s/step) | MPS 23.8 GB |
| Edit, 2 references | 125 s (9.8 s/step) | peak 32.2 GB (MPS 26-29) |
| 4 / 8 / 20 references (1 MP each, timing steps) | 13.6 / 24.1 / 70.8 s per step (8 refs: ≈ 5 min a run; 20: ≈ 14 min) | MPS 27.8 / 34.0 / 44.0 GB; 20 refs peak 48.4 GB |

- transformers 5.23: `create_causal_mask(past_key_values=None)` runs with no warning; nothing to patch for now (the
  5.40 removal is outside the runner's pin).
- Edits need **no vision tower**: references go through the VAE only; the pipeline uses `text_encoder.language_model`
  alone. The vision part is used only by the magic prompt on edits (W3).
- Attention mask: at batch 1 the segment mask is all True; passing `attn_mask=None` gives the same latents (max diff
  0.0) and is 5-12 % faster (2 refs 10.0 → 9.5 s/step, 8 refs 27.3 → 24.1). Goes into `patches/mps.diff` (W1).
- Palette, t2i: CaptionVerifier accepts a plain prompt wrapped as `{"high_level_description": <prompt>,
  "style_description": {"aesthetics": "", "lighting": "", "photo": "", "medium": "", "color_palette": [...]},
  "compositional_deconstruction": {"background": "", "elements": []}}` (all five style keys, in order, are required
  once `style_description` is there; `compositional_deconstruction` is required). It moves the colours (pixels near
  the palette 19 % → 31 %; mean RGB 139/135/133 → 124/128/144) and the sign text stays right. Hexes appended as plain
  text moved them too (36 %) but drew a red star from `#E43F5A` on the sign: the JSON wrap is the way.
- Palette, edits: no effect. As a `style_change_instructions` entry `{"type": "color_palette", ...}` in a minimal
  instruction caption (verifier ok), or as the whole edit ("Recolour image 1 to the palette …"): pixels near the
  palette 19 % → 22 %, the image unchanged. Text editing works ("HELMSTUDIO" → "IDEOGRAM" with a red scarf); two
  references by position work (the hat from image 2 on the fox of image 1).
- Snapback (official, cv2): 92-97 % of pixels restored exactly; mean difference from the reference 7.9 → 0.7. **cv2
  (OpenCV) is not in the runner env**, nor are peft and bitsandbytes (the package `__init__` imports them; the spike
  stubbed all three).

### W1. Vendor and port (≈ 14 h)

`vendor/ideogram4` (§2), `VENDORED.md`, `patches/mps.diff`: float32 erfinv schedule on MPS, split q/k/v attention.
Check: our module vs the official fused one in bf16, same seed, ≥ 30 dB.

### W2. torch.py stages (≈ 24 h)

`canvas`, `encode` (text taps layers 0, 3, … 35; 13 hidden states; reference tokens through the VAE; token budget fit),
`sample`, `decode` (snapback), `build`, `rename`, `load_component` for the VAE, Cond and Latent dataclasses as Qwen's.

**W1-W2 results** (2026-12-11, `packs/ideogram`, 9d25a7ad). Built as planned, with these facts:

- `patches/mps.diff` holds the MPS schedule, the split q/k/v, no mask for one sample, and snapback ported to numpy +
  scipy (OpenCV's 4 calls): 69-71 dB against the official cv2 output on the W0 edits (at most 1 level apart, 98-99 %
  of pixels equal). One fix past a straight port: with nothing changed, scipy's distance transform measures to the
  image border (OpenCV answers "far"), so an empty core now restores the whole reference.
- The VAE needs no `load_component`: `rename` uses Ideogram's own key rewrite and `tensor_hook` makes the mid
  attention's 2-D weights 4-D. Every checkpoint key lands in its meta module (tests/test_ideogram.py, real headers).
- quantize globs are the real names: `layers.*` (transformer, 272 Linears split) and `language_model.layers.*`
  (W8's `int8_export.py` takes these, not `transformer_blocks*` / `*.language_model.layers.*`).
- Real runs, M5 Pro 64 GB, int8, 1024², seed 42, through graph.run with a real residency manager (cold start):

| Run | Time | Steps | Footprint peak |
|---|---|---|---|
| t2i (encode 5.8 s, sample incl. transformer load 62.2 s, decode 5.7 s) | 73.8 s | 5.1 s/step | 16.5 GB sampled, 18.6 GB process peak |
| edit, 1 reference ("HELMSTUDIO" → "IDEOGRAM", red scarf; snapback kept 92.9 % of pixels) | 91.1 s | 6.6 s/step | 17.3 GB |
| edit, 2 references (the hat from image 2 on the fox) | 111.1 s | 8.3 s/step | 17.2 GB |
| t2i with a 5-colour palette | 72.6 s | 5.1 s/step | 17.1 GB |

- **Parity**: with the official full-length text encoding and device noise, the pack's PNG is bit-identical to the W0
  official run (inf dB): split q/k/v, no mask, int8, sampling and decode are exact. The pack encodes the text tokens
  alone (Left open): text features differ by bf16 noise (0.2 % relative), and that drift gives 23.2 dB against the
  official image, same composition.
- Memory plan (models fixture): int8 17.13 GB, bf16 25.49 GB at 1024² (`peak_gb` fitted from these runs).

### W3. Enhance (≈ 14 h)

The add-on, HookedLora on the resident text encoder (on only while generating), t2i two calls and edit one call with
the official system prompts, `max_new_tokens` 4096, CaptionVerifier, palette merge, canvas aspect for auto.

**W3 results** (2026-12-11, owner: "Build it"). `ideogram-4-6/enhance` (in `model`, `prompt`, `canvas`, `seed`; no
params; bypassed in the template) with the add-on `magic_prompt` (`magic_prompt_lora/` of the official repo into the
variant's folder, 2.7 GB): the adapter (loaded bf16) and `lm_head` load through the core loader (`build` from the
safetensors headers, `rename` to flat parameters), `hooked` adds `B(A(x)) · alpha / r` on the 368 target modules
(vision tower too) only inside the call, then removes the hooks, so encode reads the plain encoder. Prompts, parsing
and the two t2i calls are upstream's (`vendor/ideogram4/lora_magic_prompt.py`, a subset, `patches/magic_prompt.diff`);
the processor, chat template, sampling settings and system prompts come from the add-on's own folder. The caption is
checked by the verifier; t2i on auto takes the brief's aspect at the canvas area. Real runs (int8, seed 42, through
graph.run; the GPU was shared with other work on the Mac, so the times are high):

| Run | Enhance | Whole run | Footprint peak |
|---|---|---|---|
| t2i, "a neon sign that reads "HELMSTUDIO" above a rainy alley at night", auto | 230 s (brief 435 tokens in 29 s, caption 659 in 183 s); aspect 16:9 → 1360 × 768; sign spelled right | 517 s | 18.8 GB process |
| edit, 1 reference, "change the sign text to "IDEOGRAM"" | 65 s (1320 prompt tokens, 266 new) | 224 s | 17.5 GB |

Enhance holds 13.1 GB (text encoder int8 + add-on 1.94 + 2.5): `peak_gb: "2.5 + 0.5 * images"`; the run's plan stays
17.13 GB int8.

### W4. Contracts and data (≈ 14 h)

Contracts first: README family section `ideogram-4-6` (like minimax-h3-image's), API 1.165,
`fixtures/registry/ideogram-4-6.{nodes,workflows,models}.valid.json`, `graphs/palette.json`,
`check_core.py:34` CANONICAL, `check_video.py:428` palette prefixes, `test_packs.py:26-31`. The canvas rule's three
copies (`refs.ts`, `mentions.go`, `check_mentions.py`) become a small kind table: `minimax-h3-image/canvas` "first
reference's aspect" and `ideogram-4-6/canvas` "first reference's own size", one fixture
`contracts/fixtures/mentions/resolve.ideogram-canvas.json`. Then `model.yaml`, `workflows/ideogram-4-6.json`
(studio + standard blocks), licence file. Upload limits (`check_graph.py:72`) unchanged.

### W5. Goldens and measures (≈ 10 h)

Recorded on MPS under `tests/golden/ideogram-*` with a Bench harness (as `test_minimax_golden.py`), 30 dB bar: t2i
(text spelled), edit with one reference, two references by position, snapback on/off, int8 vs bf16. `peak_gb` and
`standard.seconds` measured.

**W5 results** (2026-12-11, `tests/test_ideogram_golden.py`, `tests/golden/ideogram-4-6/`). Five cases, recorded by
the pack itself (`--record`; Left open: no reference stack runs the pack's way), each run in its own process, cold,
int8 unless said, 1024², seed 42; the edits read the t2i golden as image 1 and `input-hat.png` (W0's hat) as image 2:

| Case | Total | Per step | Process peak | Check |
|---|---|---|---|---|
| `t2i-1024-s42` ("HELMSTUDIO" spelled) | 74.6 s (encode 6.3, sample incl. load 62.4, decode 5.8) | 5.2 s | 17.6 GB | bit for bit with the W2 run |
| `t2i-bf16-1024-s42` | 66.9 s | 4.8 s | 26.0 GB | 21.7 dB from int8, same composition |
| `edit1-s42` (text and scarf, snapback) | 148.2 s | 11.7 s | 18.6 GB | 92.9 % of image 1's pixels kept exactly (W2: identical PNG) |
| `edit1-nosnap-s42` | 94.6 s | 6.9 s | 18.2 GB | 0.3 % kept; 30.5 dB from the snapback take |
| `edit2-s42` (hat from image 2) | 205.5 s | 15.5 s | 18.4 GB | hat on the fox |

- The edit step times swing with other GPU work on the Mac: W2's same runs took 6.6 and 8.3 s a step. The memory plan
  (int8 17.13 GB, bf16 25.49) holds: the sampled footprints peak at 16.4-17.3 GB (int8) and 24.2 (bf16); `peak_gb`
  unchanged. The standard block's `seconds: 90` stays (t2i 75 s, a one-reference edit 91-95 s).
- A snapback change re-runs decode only (0.6 s in one process).
- Against the official pipeline the shipped pack gives another picture for the same seed (10.6 dB: CPU noise and
  text encoded alone, Left open); both switched to upstream's way it is bit for bit (W2).

### W6. Prompt guide (≈ 6 h)

`assistant.md` from the official `docs/prompting.md` and `docs/inference.md` (sources linked; `## Card` ≤ 800 chars,
file ≤ 24,576): plain vs JSON, the two caption schemas, "image N", quoted text, palette rules (uppercase, ≤ 16),
snapback off for restyles. `recipes` (t2i, edit, two-reference, palette). `GOTCHAS.md` (MPS scheduler, split q/k/v,
licence and Model Service, no hosted paths).

**W6 results** (2026-12-11). `assistant.md` rewritten from `docs/prompting.md`, `docs/inference.md` and the magic
prompt's two system prompts (commit 8d4685de, linked under Sources; card 579 chars, file 9.3 KB): plain vs JSON, the
t2i caption's key orders (photo / art_style), element key orders and bbox, palette rules, the instruction caption with
the system prompt's entry types, desc tips, settings, speed and memory, pitfalls, licence. `GOTCHAS.md` new (the
items above plus the W5 numbers). The recipes stay `standard`, `edit`, `restyle` (a palette and a second reference
are rows, not recipe values; said under Recipes). The encode `wording` lines were checked against the docs' "name the
image" rule ("the man from image 2, …"): kept.

### W7. Board, design system, docs (≈ 8 h)

Board first, before W2's UI-facing data: `docs/mock/IdeogramOptions.dc.html`, fewest words, no scrolling:

| Frame | Shows |
|---|---|
| I1 | Create, image: Ideogram 4.6 row, composer, quick chips (Enhance, Size, Seed) |
| I2 | Edit with references: image 1, image 2 chips, "image 1" in the prompt, auto size = image 1 |
| I3 | Inspector: Canvas · Edit (Snapback) · Colour (Palette) · Enhance |
| I4 | Palette field: empty, system picker, swatches, From image (menu, result), 16 at most, hex on hover |
| I5 | Enhance result: the caption shown on the take (reports text) |
| I6 | Models card: dev, licence line, accept before download |

Plus: ContextMenus Use in frame gets `Edit · Ideogram 4.6`; design-system copy in `docs/design-system/` and the
artifact updated for the palette field; README models table; docs index; release row.

### W8. int8 on disk and `dev-int8` (≈ 4 h): dropped

**Dropped** (owner, 2026-12-11: "was it necessary qwen image we dont do such", "yes drop it and delete the folder"):
as Qwen Image, bf16 files on disk, int8 made at load (the default), bf16 through the Precision chip. The variant, its
make target, contract lines and board I6's row are removed; the goldens run on `dev` (int8 at load). Re-checked on
`dev` after the drop: all five goldens bit for bit (no re-record). The text below
is the record of what was built and removed.

`tools/int8_export.py --quantize "transformer_blocks*" "*.language_model.layers.*"`, a `make ideogram-int8` target,
the variant. Folder ~36 → ~26 GB; no quantize pass at load. Check: bit for bit with int8 at load.

**W8 results** (2026-12-11). `make -C runner_service ideogram-int8`: `tools/int8_export.py` with the real globs
(`layers.*`: 272 Linears, 9.6 GB, 7 s; `language_model.layers.*`: 252 Linears, 9.3 GB, 6 s), VAE, tokenizer,
scheduler, model_index and licence APFS-cloned. Made on the owner's Mac (229 GB free):
`~/GenAI/models/Ideogram-4.6-dev-int8`, 18 GB (dev 35 GB; the bf16 folder untouched). Variant `dev-int8` (title Dev
int8, `devices: [mps]`, `precision: [int8]`, `shares: [magic_prompt]`: the add-on is read from dev's folder, where
it downloads and where its presence is checked). Contract: the model node's variant enum and help, the models
fixture's variant, palette group, README (API 1.165, still unreleased). Check: the four int8 goldens on dev-int8 bit
for bit (t2i, edit1, edit1-nosnap, edit2); process peak 17.9 GB, encode's footprint ~2 GB lower (9.4 vs 11.5 GB).

### Advanced scope (board `docs/mock/IdeogramAdvanced.dc.html`, A1–A7)

A1–A6: caption editor (JSON view), layout boxes, edit instruction lists, palette on edits, Turbo steps, large and
wide sizes. A7 adds **Decode**, a setting card in the inspector's Quality group (beside Precision and Steps), popup
Chunked (default) · Full · Tiled, each with its memory at 2K.

Owner, 2026-12-11, after a 2K decode test: "okay then do this give 3 option full, chunked, tiled and default ot
chunked". Measured at 2048² (same latent):

| Decode | How | Peak | Time | Pixels |
|---|---|---|---|---|
| Chunked (default) | the VAE mid-block attention split into query chunks of 4096 | 19.7 GB | 10.8 s | byte-identical to Full |
| Full | the official VAE decode | 58 GB | ~18 s | reference |
| Tiled | 1024 px tiles, 256 px overlap, linear blend | 7.2 GB | 7 s | slight colour drift per tile |

Owner, 2026-12-11: "Decode · 4K allow chunked": Chunked stays allowed (and the default) at 4K; only Full is greyed "Too big" there. Measure Chunked at 4K; if it would exceed the host budget, reduce its memory (smaller attention chunks, freeing between up-blocks) rather than refuse it, and record the measured peak.
A choice that would not fit this Mac's memory (Full, or Chunked at very large sizes) is greyed "Too big" in the
popup and Generate is refused with "Decode Full · too big" (A7).

**In this build** (owner, 2026-12-11, before sleeping: "i will go to sleep you continue with the coding and take
necessary decision"; earlier "put all the feaures ideogram offer in the dev", A1–A6 "Board OK", Steps "yes add 8 step
option", A7 above; "i dont need any outside api calls"): the caption editor, layout boxes, edit instruction lists,
Turbo 8 / 4 steps, large and wide sizes and Decode move from "later" into this build as W10–W16. A4 (palette on
edits) stays out: W0 measured no effect and the board ships it only if a retest moves the colours.

### W10. Boards and design system (≈ 2 h)

ContextMenus frame 34 (layout box; element row; edit-instruction row with Move to ›), design-system pages
CaptionEditor (editor, list rows, box overlay), ChipPopup (large Size popup), InspectorRow (Decode card), ContextMenu
(the three menus), each marked built later; this plan.

### W11. Decode: Chunked · Full · Tiled (≈ 8 h)

`decode.mode` enum (chunked default, full, tiled) with option lines; Chunked = the mid-block attention split into
4096-query chunks (byte-identical to Full), and at sizes where that alone would pass the host budget the full-size
levels in row bands with the GroupNorm statistics of the whole tensor; Tiled = 1024 px tiles, 256 px overlap, linear
blend. A rule greys Full above 2K ("Full · too big"); `peak_gb` per mode. Measured on the saved 2K latent and a 4K one.

### W12. Turbo 8 / 4 steps (≈ 8 h)

Add-on `turbotime` (akhaliq/Ideogram-4.6-dev-TurboTime at a7d16281, 0.93 GB, Ideogram non-commercial, community):
its LoRA hooked onto the loaded transformer while sampling (as Enhance's), `sample.steps` 12 · 8 Turbo · 4 Turbo
(the preset with only its step count changed, as the model card), the add-on asked for by 8 and 4 (`addons`). Real
runs at 8 and 4 steps, times and pixels.

### W13. Large and wide sizes (≈ 8 h)

The Size popup gains 21:9, 4:1, 6:1 and the tiers 1K · 2K · 4K · 8K (K = the long side; 8K from 4:1, area ≤ 4096²);
Ideogram leaves the 4 MP cap (`HIGH_MP_CANVAS`). `sample`'s `peak_gb` measured at 2K and a 4K run.

### W14. Caption editor (≈ 20 h)

Contract: `encode.caption` (text, JSON; when set encode reads it instead of the prompt; the take keeps the prompt).
Web: the Caption card in the inspector, the editor in the inspector's column (Fields · JSON), the text-to-image
caption (Summary, Background, Style by medium, palette, Elements) and the edit caption (Summary and the four lists, `+
Add` menu, `@` image n), the verifier's rules mirrored for the foot's Valid / error line, the token count, Run with the
caption (Enhance bypassed), the take's Magic prompt Edit.

### W15. Layout boxes (≈ 10 h)

The box overlay on the stage (draw, move, resize, number tags), boxes ↔ rows, the box and row menus (frame 34) in
the shared menu, bbox `[y0, x0, y1, x1]` 0–1000.

### W16. Gates and review (≈ 4 h)

Touched services' `make test lint`, `make contracts-check`, the contract tests touched, one review pass.

**W10–W15 results** (2026-12-11 night, owner asleep; every call below is mine, listed in Left open).

- **W10**: ContextMenus frame 34; design-system pages CaptionEditor (new), ChipPopup, InspectorRow, ContextMenu, the
  index (all marked built).
- **W11 Decode** (`decode.mode`, runner `decode_pixels`): measured on the VAE alone, MPS driver peak, the 2K latent of
  the owner's test:

| Mode | 1 MP | 2K (2048²) | 4096 × 2304 | 4096² | Pixels |
|---|---|---|---|---|---|
| Chunked (default) | 4.9 GB, 0.7 s | 19.2 GB, 3.3 s | 27.3 GB, 18 s | 31.8 GB, 44.5 s | = Full to 2K (byte-identical); past 2K row bands 61.4 dB |
| Full | 7.1 GB | 58 GB | MPS refuses | MPS refuses | official |
| Tiled | 7.1 GB | 7.1 GB, 5.1 s | 7.1 GB | 7.1 GB, 13.8 s | 31.2 dB at 2K |

  Chunked at 4K needed more than chunked attention: past 2048² out, every activation from 1 MP on runs in row bands
  of 256 (GroupNorm statistics over the whole tensor), kept as separate tensors because MPS's convolutions refuse a
  tensor of 2^31 elements (a 512-channel 2048² activation at 4K: Full cannot run there at all). The attention chunk
  is 2^28 scores (4096 queries at 2K, 1024 at 4K). The 1 MP golden stayed bit for bit with Chunked the default.
- **W12 Turbo** (`sample.steps` "12" | "8" | "4", add-on `turbotime`): goldens `t2i-turbo8-1024-s42` (57.4 s cold,
  sample incl. load 45.5 s, 5.5 s a step) and `t2i-turbo4-1024-s42` (sample 16.7 s with the transformer resident,
  ≈ 40 s cold); "HELMSTUDIO" spelled at both. The hooks cost ~0.45 s a step over 12-step's 5.06.
- **W13 Sizes**: the Size popup and inspector draw Auto · 1:1 · 3:2 · 2:3 · 16:9 · 9:16 · 21:9 · 4:1 · 6:1 and 1K ·
  2K · 4K · 8K (greyed "Over 4096 × 4096", "Under 256 px"); the chip reads "16:9 · 4K". 4K run (`t2i-turbo4-4k-wide-s42`, 4096 × 2304, 4 steps, Chunked): 640 s (encode 5.4, sample
  incl. load 464.5 at 152 s a step, decode 169.8), process peak 40.0 GB (sample 25.4, decode 37.3 footprint); the
  sign spelled, one ghost fox behind the first (4 steps at 4K). Decode in the run took 170 s against 18 s on the VAE
  alone: the transformer stays resident beside it (Left open). `sample`'s `peak_gb` (0.3 + 3.4 × mp ≈ 32 GB at
  9.4 MP) holds over the measured 25.4. The 4K golden (11.7 MB) is not committed: a by-name case, recorded locally.
- **W14 / W15 Caption**: `encode.caption` (contract); web `lib/caption.ts` (the verifier's rules with lines, key
  orders, element and list edits, box maths, the three menus) and `components/create/caption.tsx` (the inspector's
  Caption card, the editor in the inspector's column with Fields · JSON, the box stage); Run sends the caption with
  Enhance bypassed. Tests: `tests/caption.test.ts`, `tests/components/ideogram-create.test.tsx`.

### W9. Gates and the real user test (≈ 3 h)

runner `make test lint`, `make contracts-check`, the contract tests touched (canvas, registry, mentions), the full
`make test` once at the end. On dev, the owner signs in and watches in the browser pane: one text-to-image with a
spelled word, one "Use in › Edit · Ideogram 4.6" with two references and snapback.

## 6. In this alpha and later

| In | Later (backlog) |
|---|---|
| t2i, edit with up to 8 references, snapback, text editing, palette (per image), local Enhance, int8 at load | Palette on edits (A4; only if a retest moves the colours) |
| Assistant, helm run, helm mcp from schemas + assistant.md | A `lora` block (user LoRAs) |
| Use in, Magic standard block | |
| Caption editor (Fields · JSON), layout boxes, edit instruction lists (W14, W15) | |
| Turbo 8 / 4 steps with the TurboTime add-on (W12); large and wide sizes (W13); Decode Chunked · Full · Tiled (W11) | |
| | CUDA: official fp8 / nf4 (no NVIDIA host now, memory gcp-for-cuda) |
| | An Ask workflow; batch runs (plan 74) |
| never | hosted magic prompt (OpenRouter), Hive safety |

## 7. Open points (settled by W0, 2026-12-11)

1. Max references: **8**. 8 at 1 MP ≈ 5 min a run, MPS 34 GB resident; 20 ≈ 14 min and 44 GB.
2. Palette: **t2i only, wrapped into the minimal JSON caption** (W0); a JSON prompt (Enhance, Assistant) gets it merged
   into `style_description.color_palette`. With references it does nothing, so the Colour group is off then (Left open).
3. Text encoder: **one full entry** kept (simplest; the vision tower, ~1.2 GB bf16, is needed by Enhance on edits);
   `encode` calls `language_model` only.
4. q/k/v: **split in the vendored module** (unchanged).
5. Variants: **`dev`** only (`dev-int8` built in W8, then dropped by the owner).
6. Residency: **in sequence** (H3 Image's `alone`, `unload_after`): peak 15.1 GB vs 28.9 GB resident (32 GB with two
   references) for ≈ 10 s more a run (82 vs 72 s); the board's "int8 15 GB" stays true.

## Left open

- **Advanced build calls (2026-12-11 night, owner asleep)**:
  - **Caption as its own param** `encode.caption`, not JSON in the prompt: "the take keeps the prompt" (A1); the
    editor's Run sends it with `enhance.bypass` true (a caption is already what Enhance would write). A caption that
    is not a JSON object is refused `encode: caption: not a JSON object`.
  - **Steps as an enum of strings** "12" | "8" | "4" (`addons` is enum-only); option lines carry the measured times.
    The add-on's own folder `Ideogram-4.6-TurboTime`, `must_accept` (Ideogram's licence), `gated: false` (the cached
    repo listing shows no gate; to re-check on a fresh download). Hooked at run time, never merged: 12 steps needs no
    reload, and int8 stays the plain weights.
  - **A value's add-on is not its node's own** (runner `core/pack.py`): before, any add-on in a stage's `uses` became
    the node's `addons`, so sample would have needed TurboTime at 12 steps. No other family changes (checked: no
    fixture node had a value add-on in its own list).
  - **Full is refused over 2048² by a rule**, not by this host's memory: past that MPS cannot run it at all. The menu
    greys an enum value its own rules refuse (web `optionRuleBlocks`, generic): "Too big".
  - **Chunked past 2K is not byte-identical** (61.4 dB, at most 2 levels): the row bands' GroupNorm statistics are
    summed in another order. Up to 2K it is the official modules, byte-identical.
  - **Sizes**: `LARGE_CANVAS` by kind (as `HIGH_MP_CANVAS`); no typed width / height fields (the width rules show
    "at most 4096 × 4096 pixels", "at most 6:1" under Canvas).
  - **Caption editor gaps closed (second pass, same night)**: the take's Magic prompt (Enhance prompt) line has
    Edit, `@` in an edit row offers the references, From image in the caption's palette, the edit's size is the first
    reference's (Auto). Still not built: the reference sizes on the inspector's References rows (shared by every
    model; the editor's own chips carry them only as data). The token count is an estimate (3.5 characters a token).
  - **A6 typed sides built**: Width × Height fields in the large Size popup, kept as typed, the refusal under them
    ("Over 4096 × 4096", "Past 6:1", "256–8192", "Step 16"; web `sizeWhy`, the runner's rules); Generate is blocked
    by the param rules as before.
  - **A5 Get ›**: any option greyed for a missing add-on now has Get › to its model in Models beside it, for every
    model (LTX's Detail, H3's too); the "… not downloaded" line stays under the option (the board draws only Get ›,
    but other models' tests and boards keep the line).
  - **4K decode beside the transformer**: decode ran 9× slower in the 4K run than alone (37 GB footprint with the
    transformer still resident). `decode` could unload the transformer first at large sizes (`unload_after` on
    sample, or `alone` on decode): not done, it would cost every 1 MP run a reload on the next seed.
  - **A4 palette on edits** stays out (W0: no effect; no retest run).
  - **Contract tests**: none touch the ideogram family or the changed rules (`grep` of contract_tests/tests); not
    run. `make contracts-check` passes.

- **Colour with references** (W0, my call): hex palettes do not change edits, so the Colour group shows only without
  references (as Edit shows only with one). Board I2/I3 draw "Colour 3 / 16" in the edit state: redraw those frames
  in W7 (boards follow design changes).
- **Snapback without cv2** (my call): port its four OpenCV calls (GaussianBlur, distanceTransform, dilate, Lab
  conversion) to numpy + scipy.ndimage (scipy 1.18 is in the env), checked against the official output (≥ 40 dB) in
  W1; no new dependency. Fallback if it falls short: `opencv-python-headless` in the runner env.
- **Vendoring** leaves out the package `__init__` (it imports peft, bitsandbytes, requests via the hosted paths).
- **Text encoded alone** (W2, my call): encode runs Qwen3-VL over the prompt's tokens only, not the whole packed
  sequence the official pipeline feeds it (text + 4096 image slots at 1 MP); the causal mask makes the result the same
  up to bf16 noise, encode no longer depends on the canvas (a new size re-runs sample only) and it is ~3 s faster.
  Cost: 23.2 dB against the official pixels instead of bit-identical. Switching back is a few lines in `encode` if the
  goldens (W5) should match upstream exactly.
- **Noise from a CPU generator** (plan §2), so pixels repeat across devices; the official pipeline draws on the device.
- **Palette as rows** (W4): the registry has no array-of-strings param, so `encode.palette` is rows of `{hex}` (0-16,
  `#RRGGBB`, upper-cased by the runner); W7's swatch widget is picked from that shape. Hidden with references by
  `when: "len(refs) == 0"`; Snapback shown only with them by `when: "len(encode.refs) > 0"` (the board's I2/I3 redraw
  still stands).
- **Studio layout** (W4): quick `elements`, `model.variant`, `canvas.mode`; inspector Canvas (width, height), Edit
  (snapback), Colour (palette), Quality (precision, seed). The board's Quality also lists Variant, but a path may sit
  in one place only (`studio_duplicate`): Variant stays the quick chip. No Enhance node yet: W3 adds it (nodes,
  workflow and palette fixtures change then).
- **Reference budget**: references over 20,480 tokens are scaled down alike (2 % under the bound each try) instead of
  refused; a side under 256 px or past 6:1 after that is refused `image <n>: …`.
- **assistant.md and recipes** are minimal now (every pack must have them: tests/test_guides.py); W6 writes the guide.
  The `wording` lines (role "Use {tag} as {layout}.", role_view "{name} is from {tag}.", …) are mine, from
  docs/prompting.md's "image N" rule: W6 to review.
- **Devices**: the runtime publishes on `mps` and, since 2026-12-11, `cuda` (below); fp8/nf4 is the backlog's.
- The kind table also feeds web `lib/mentions.ts` (a fourth reader of refs.ts's `FIRST_REF_CANVAS`, now a Map).
- Runner gates ran on the main checkout's torch venv from the worktree (`make test`'s own `uv run` would build a new
  venv): `tests/test_plugin_runs.py` fails 4 there with or without this change.
- **Enhance is a quick chip only** (W3, my call): the board drew a quick "Enhance" chip and an inspector "Magic prompt"
  switch, but a path may sit in one place only (`studio_duplicate`) and `enhance.bypass` reads as Qwen's and H3's
  "No enhance on / off" (board CreateEnhance). The chip it is; I1-I3 redrawn (no inspector Enhance group, the missing
  add-on drawn on the chip).
- **From image reads the take on the stage only** (W7, my call): the palette shows only without references, so the
  board's source menu (Image 1, Image 2, Take) can never have references in it; no stage image: From image is off.
  The image is the take's thumbnail drawn at 64 px; a host that won't share its pixels (CORS) gives no colours.
- **Colour heading has no (i)**: the param's help names `#RRGGBB`; the board draws none.
- **The enhance's seed** samples on the device RNG (as H3 Image's): the same text on the same device only.
- **Enhance time**: 1-4 min on the Mac at 4-15 tokens/s (int8 kernel, one token at a time); measured with the GPU
  shared, so W5 re-measures it alone.
- **Design-system artifact**: the copy in `docs/design-system/` is updated (Field, palette as built); the published
  artifact is not (no write from an agent run): sync it with the copy.
- **pipelines_service gen**: `make gen` also rewrote `gen/messages/evt.media.progress.schema.json` (stale since API
  1.163, not this work): left as it was; only `gen/tools/actions.json` committed.
- **Palette with @elements** (review fix): an @element in a text-to-image prompt adds references at run time, where a
  palette does nothing (W0). A rule on `encode.palette` refuses the two together (`encode: palette: text to image
  only, no references or @elements`) instead of dropping the palette silently; the form shows it after Generate (its
  own rules see the typed references only).
- **Size above 4 MP**: Ideogram is measured at 1 MP only, so its Size chip stops at 4 MP (web `HIGH_MP_CANVAS` lists
  only MiniMax H3 Image) until tiled decode and larger sizes are measured.
- **Goldens are the pack's own** (W5): they guard the pack against itself, not upstream. The edits read the t2i golden:
  re-record them after it. Edit step times were noisy (other GPU work).
- **Design system**: W5 and W6 add no UI element; the copy in `docs/design-system/` needs no change past the palette
  field.
- **W16 review fixes** (2026-12-11 night): (1) an auto edit is made and decoded at the first reference's size (up to
  4096²), which the Decode Full rule (canvas params) and `peak_gb`'s `mp` never saw: runner `graph._canvas_mp` sizes an
  `OWN_SIZE_CANVAS` (`ideogram-4-6/canvas`) from the first reference (capped at 4096²), and `decode_pixels` refuses Full
  past 2048² (`Decode Full · too big (W × H): use Chunked`) at run time; the form's rule still reads the canvas only
  (my call: a param rule can't see a reference's size). (2) encode checks for an empty prompt after the caption
  replaces it, so the caption editor's Run with an empty prompt works (no web guard needed). (3) a rule-greyed option's
  tooltip is its reason (the add-on hint only on "not downloaded"). (4) an aspect click in the large Size popup keeps
  the largest allowed tier below when the current one is off (8K at 4:1 → 1:1 is 4K, was 1K). No model run: none of
  these change a sampled pixel.
- **NVIDIA (CUDA), untested** (2026-12-11 night; owner: "for nvidia do this without runing anywhere, use the bf16
  versoin without the patch we have for mac"): the torch runtime publishes `devices: [mps, cuda]`; no new variant (the
  `dev` variant is the official bf16 weights). Never run on NVIDIA (no host) nor anything else: every CUDA number is
  unmeasured, `peak_gb` is MPS's, published there as before. My calls: (1) on CUDA the vendored code takes the
  official paths: the float64 `ndtri` schedule (MPS: float32 `erfinv`) and the segment-masked attention (MPS alone
  drops the mask for one sample; `modeling_ideogram4_6.py`, `patches/mps.diff`); tests mock the device type. (2) the
  split `to_q/k/v/to_out.0` stays on every device: it is the checkpoint's own layout, what the loader maps and what
  TurboTime targets, and equals the fused Linear exactly (not a Mac workaround). (3) the numpy + scipy snapback stays
  everywhere (cv2 is not in the runner's env; device-agnostic). (4) int8 at load stays offered on CUDA (precision is
  per variant, not per device: limiting it would need a cuda-only second variant over the same folder) and the
  default stays int8: `Int8Linear` runs there by dequantizing a layer at a time where the build has no int8 kernel
  (slower, correct, as Qwen Image and H3 Image base on CUDA); bf16 is a Precision pick. Owner, 2026-12-11: "int8 on
  nvidia is fine" (no NVIDIA variant). (5) Decode keeps its three
  options and Chunked the default on CUDA: Chunked is Full's pixels up to 2K and needs far less memory on any device;
  the Full limit (2048²) stays too (a model.yaml rule can't be per device, and CUDA's memory there is unmeasured).
  (6) TurboTime's hooks are plain Linear hooks, device-agnostic. First NVIDIA run: a t2i 1024² golden at bf16 (keep
  CUDA goldens apart, compare by PSNR), measure `peak_gb`, try Full at 2K.
- Spike outputs and script are not kept in the repo (they ran from a scratch folder against
  `~/GenAI/ideogram-test`); W5 records the goldens.

## 8. Total

| Item | Hours |
|---|---|
| W0 spike | 3 |
| W1 vendor and port | 14 |
| W2 stages | 24 |
| W3 Enhance | 14 |
| W4 contracts and data | 14 |
| W5 goldens and measures | 10 |
| W6 prompt guide | 6 |
| W7 board, design system, docs | 8 |
| W8 int8 on disk (dropped) | 4 |
| W9 gates, real user test | 3 |
| W10 boards, design system | 2 |
| W11 Decode modes | 8 |
| W12 Turbo 8 / 4 steps | 8 |
| W13 large and wide sizes | 8 |
| W14 caption editor | 20 |
| W15 layout boxes | 10 |
| W16 gates, review | 4 |
| **Total** | **≈ 160 h** (156 without W8; the advanced build W10–W16 60 h) |
