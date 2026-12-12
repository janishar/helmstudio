# Plan 71 · MiniMax H3 and H3 Image: int8 weights on disk

[← Plan index](../README.md)

Owner, 2026-12-10: "find out if we can quantize the minimax h3 to 8 bits so that the size on the disk and while loads
can be saved", "we will also do the same for minimax image h3", "lets focus on h3.c what will it take to remove in
memory int8 conversion", "can we support both modes?", "i will also use int8 only in minimax image", "ignore int4",
"write a plan", "okay begin in new branch". alpha.15 row 13.

**Status:** Built, 2026-12-10, on `feat/int8-on-disk` (W1-W7; §7 Built, §8 Left open). Not merged.

**Verdict.** Both models already run int8 on a Mac, but convert bf16 to int8 at every load. Store the int8 instead:
one-off converters write int8 weights plus per-row scales, the loaders read them as they are, and bf16 files keep
working (the loader follows each tensor's dtype). The transformers come out bit for bit as today (same quantizer);
H3's text encoder becomes int8 for the first time (a small, by-eye change). The owner then runs int8 only and removes
the bf16 files from the Mac (copies stay on the T9 and the Backup disk). About **96 GB** less on the Mac, about **40 GB**
less read on each H3 run. About **34 h**.

## 1. Today

| Model | Part | On disk (bf16) | At load |
|---|---|---|---|
| H3 (h3.c, `runner_service/vendor/h3c`) | FL2VA transformer | 66 GB | 4 linears a block (qkv, attn out, fc1, fc2; 34.5 GB) quantized to int8 on the GPU (`h3_dit.c` `quantize_block_*`, per-row absmax/127, rint, f32 scales), bf16 freed; the rest (AdaLN, norms, embedders; ~31 GB) stays bf16 |
| | Ref2VA transformer | 66 GB | the same |
| | text encoder (Qwen3-VL, `Ref2VA/text_encoder`, FL2VA links to it) | 62 GiB | bf16 only (`h3_text_encoder.c:225` refuses other dtypes); 7 `h3_gpu_linear_bf16` calls a layer |
| H3 Image (torch, `packs/minimax_h3_image/torch.py`) | transformer (`transformer_diffusers`) | 62 GiB | `Int8Linear.quantize` on `*blocks.*` (per-row absmax/127 rounded to a bf16 scale, round half to even) |
| | text encoder | links to H3's `Ref2VA/text_encoder` | `Int8Linear.quantize` on `*.language_model.layers.*` (51 of 64 layers used) |

Each H3 run reads ~118 GB (Qwen 45, AdaLN 25, DiT 34.5, VAE 8.7); DiT load + quantize took 10-67 s depending on the
page cache (docs/reference-notes/minimax-h3.md §5-6).

## 2. The int8 file format (one for both loaders)

safetensors, same tensor names as the bf16 files, with each quantized Linear's `X.weight` replaced by:

- `X.weight`: `I8`, `[out, in]`, row-major;
- `X.weight_scale`: `F32`, `[out]`; dequantized weight = `weight * weight_scale[:, None]`.

Every other tensor is copied unchanged (bf16 or f32). A `__metadata__` key `helm_int8: "1"` and `quantizer:
"h3-gpu"` or `"torch-bf16scale"` say which quantizer wrote it. Shards keep the original split and index file.

The shared text encoder uses the torch quantizer (its scale rounded to bf16, stored as f32: exact for both loaders),
so H3 Image's text encoder stays bit for bit as today; h3 reads the same file.

## 3. Work

### W1. h3.c: read int8 transformer weights (≈ 8 h)

Changed only in helmstudio's copy, `runner_service/vendor/h3c` (owner, 2026-12-10: "we will do changes only in our
copy"; the fork `janishar/h3.c` is not touched). The change is also saved as `patches/h3-int8.diff` next to
`h3-lora.diff` (VERSION lists both), so a re-vendor applies it again.

- `h3_gpu.m`: `h3_gpu_tensor_load_i8` (mapped zero-copy like `h3_gpu_tensor_load_bf16`, `h3_gpu.m:710`).
- `h3_weights.c`: `load_tensor` takes `I8`; `h3_weight_load_i8`; a `h3_weight_dtype(name)` lookup.
- `h3_dit.c` `load_block`: per linear, an `I8` tensor fills `*_int8` and `*_scales` directly and skips its
  `quantize_block_*`; a `BF16` one goes the old way. Mixed files are refused.
- Refused with a clear error when the file is int8 and: the GPU has no int8 path (not M5), `--ssd-streaming`, or a
  `--use-slower-bf16-*` / keep-bf16 diagnostic flag is set.

### W2. h3.c: int8 text encoder (≈ 8 h)

- `h3_text_encoder.c`: the 7 linears of a layer call `h3_gpu_linear_int8_bf16` when their weights are `I8`.
- That kernel needs ≥ 128 rows and sides in multiples of 128: Qwen3-VL's sides fit (5120, 25600, 8192, 1024); the
  rows (prompt tokens) are padded to 128 and the padding dropped after. Prompts over 128 tokens run as they are.
- The vision encoder (reference images) stays bf16.

### W3. h3.c: export (≈ 5 h)

`h3 --save-int8 <out-dir>` (FL2VA or Ref2VA, from the usual model flags): loads as today, reads back each block's
int8 weights and scales from the GPU, writes the §2 files with every other tensor copied. Bit for bit what the
loader makes today, by construction. The text encoder is not exported here (W5 writes it).

### W4. Turbo LoRA on int8 (≈ 4 h)

`h3_lora.c` merges into a weight as it loads. On an `I8` weight: dequantize the row (`q * s`), add the delta,
re-quantize with the same `s` and the patch's stochastic rounding (seeded by name, as today). Close to today's merge
but not identical (the row scale comes from the base weight, not the merged one); checked by eye (§5).

### W5. H3 Image and the shared text encoder (≈ 4 h)

- `tools/int8_export.py` in runner_service (runner env): reads a bf16 folder, applies `Int8Linear.quantize` to the
  pack's `quantize` globs (transformer `*blocks.*`; text encoder all 64 language layers, so h3 finds every one), writes
  §2 files.
- `core/loaders_torch.py` / `torch.py` `tensor_hook`: an `I8` `X.weight` with `X.weight_scale` fills `Int8Linear`'s
  `qweight` and `scale` (bf16) directly, as the base-fp8 path fills its own; no `quantize` call.

### W6. Packs (≈ 3 h)

- `minimax_h3/model.yaml`: variant `int8` (`dir: MiniMax-H3-int8`, `devices: [mps]`, title "Base int8"); components
  as Base's. Base stays.
- `minimax_h3_image/model.yaml`: variant `int8` (`dir: MiniMax-H3-Image-int8`); its `text_encoder/` links to
  `MiniMax-H3-int8/Ref2VA/text_encoder` (never delete one alone, as today).
- `peak_gb` re-measured for both (mapped int8 instead of mapped bf16): the formulas only go down, so the old ones
  stay until measured.
- No download source yet: the variant is present when its folder is (made by W3 and W5). Hugging Face is open point 2
  (since done: plan 73 §5).

### W7. Convert the owner's copies (≈ 2 h, mostly waiting)

`make -C runner_service h3-int8` runs W3 twice (FL2VA, Ref2VA) and W5 twice (H3 Image transformer, text encoder)
into the new folders, and copies the VAEs, tokenizer, processor and configs over (copied, not linked: the bf16
folders go). Needs ~50 GB free while it runs. The owner removes the bf16 folders afterwards, by hand.

## 4. Sizes

| Part | bf16 | int8 |
|---|---|---|
| H3 FL2VA transformer | 66 GB | ~49 GB |
| H3 Ref2VA transformer | 66 GB | ~49 GB |
| Text encoder (shared) | 62 GiB | ~33 GB |
| H3 Image transformer | 62 GiB | ~33 GB |
| **Mac total for these** | **~260 GB** | **~164 GB** |

VAEs, tokenizers and the enhancer (NVFP4, T9) are unchanged. Per H3 run: DiT 34.5 → ~17 GB, text encoder 45 → ~23 GB.

## 5. Checks

- **Bit for bit:** H3 goldens (`runner_service/tests/golden/minimax-h3-*`, t2v, fl2va-first, ref) with the int8
  transformer and the bf16 text encoder match today's bytes; H3 Image goldens (`tests/test_minimax_golden.py`) match
  with both int8 files.
- **By eye:** H3 with the int8 text encoder (one t2v, one references run), and H3 Turbo / Turbo 4 with int8 weights.
- `make test lint` in runner_service; h3's own `make test`. No contract change, no studio change.
- Timings and peak (`/usr/bin/time -l`) before and after, cold and warm page cache.

## 6. Open points (defaults)

1. **Where the int8 code lives:** decided (owner, 2026-12-10): only in helmstudio's copy, kept as a patch; the fork
   is not changed.
2. **Publish on Hugging Face** (so users download int8 instead of converting): licence allows it with the licence,
   a NOTICE file and "modified" notes; its territory excludes the EU, UK, South Korea and the US. Default: later,
   owner's call; H3's own licence text to be read first (only H3 Image's is on disk).
3. **Comfy-Org's int8 ConvRot files** (H3 34 GB / pruned 21 GB, text encoder 27.1 GB): h3 can't read ConvRot (input
   rotation per 256). Default: not used; our own files.
4. **Non-M5 Macs:** int8 variant refused there; they keep Base. Default: yes.
5. **int4:** dropped (owner, "ignore int4").

## 7. Built (2026-12-10)

- **h3.c** (`runner_service/vendor/h3c`, saved as `patches/h3-int8.diff` after `h3-lora.diff`; VERSION says so):
  `h3_gpu_tensor_load_i8` (mapped like BF16), `h3_weight_load_int8` (`X.weight` I8 + `X.weight_scale` F32),
  `h3_dit.c` reads a core block's four linears as stored (no `quantize_block_*`) and refuses an int8 file with no M5
  int8 path, `--ssd-streaming`, a `--use-slower-bf16-*` flag, `H3_DISABLE_FUSED_MLP`, the keep-bf16 / disable-int8
  settings or a sequence under 128 rows; a BF16 tensor where I8 is expected fails by its dtype ("mixed"). The text
  encoder runs its 7 language linears on `h3_gpu_linear_int8_bf16` when stored I8, its activations padded to 128 rows.
  `h3 --save-int8 SRC -o OUT` (`h3_int8.c`) writes the §2 files with the load-time kernel (refused with `H3_LORA`).
  `h3_lora_apply_int8`: dequantize, add, re-quantize with the seeded stochastic rounding and a new row scale
  (absmax / 127 of the merged row, not the base's: no clamping).
- **torch:** `core/loaders_torch.py` `int8_quantize` (Int8Linear's quantizer, shared); a Linear whose stored weight is
  I8 with an `X.weight_scale` beside it becomes an Int8Linear filled as stored (whatever the globs say); a bake there
  fails the run. `tools/int8_export.py` writes the §2 files with that quantizer on the device (MPS).
- **Packs:** variant `base-int8` (title Base int8, `devices: [mps]`) in both, so the UI shows "Base · int8" as it shows
  "Base · fp8"; `minimax_h3`'s h3-only params now show for every variant but base-fp8 (`model.variant != 'base-fp8'`),
  Turbo add-ons cover base-int8. Contract fixtures (registry nodes, palette) follow: the variant enum, help, `when`.
  peak_gb formulas kept (they only go down: re-measure later).
- **W7:** `make -C runner_service h3-int8` (INT8_MODELS = the models folder). Run on the owner's copies: all four parts.

| Part | Where | Size | Export |
|---|---|---|---|
| FL2VA transformer | `~/GenAI/models/MiniMax-H3-int8/FL2VA/transformer` | 47.0 GB (was 66.3) | 24 s (warm) |
| Ref2VA transformer | `~/GenAI/models/MiniMax-H3-int8/Ref2VA/transformer` | 47.0 GB | 43 s |
| Text encoder (448 linears, 64 layers) | `~/GenAI/models/MiniMax-H3-int8/Ref2VA/text_encoder` | 35.5 GB (was 66.7) | 26 s |
| H3 Image transformer (362 linears) | `/Volumes/ALI T9/models/MiniMax-H3-Image-int8` (linked from `~/GenAI/models`) | 33.3 GB (was 66.3) | 51 s |

The rest of `MiniMax-H3-int8` (VAEs, tokenizer, processor, model_index) is APFS-cloned from the bf16 folder (no extra
space, independent of it); H3 Image's small parts and VAE are copied; its `text_encoder/` links to
`MiniMax-H3-int8/Ref2VA/text_encoder`.

**Checks (M5 Pro 64 GB, 512 × 512 × 22, seed 42, exact flags):**

| Case | Result |
|---|---|
| t2v, int8 transformer + bf16 text encoder (raw h3) | bit for bit: MP4, RGB24, PCM and PPM hashes = golden |
| t2v, bf16 files, new binary | bit for bit (raw h3 and the pack's test_h3_golden) |
| t2v-turbo, bf16 files, new binary (LoRA merge refactored) | bit for bit |
| fl2va-first, int8 transformer | 38.7 dB vs golden (repeat runs of bf16: 37-40 dB) |
| ref2va-image, int8 Ref2VA transformer | 45.7 dB vs golden |
| t2v, all int8 (text encoder too) | 26.2 dB, by eye the same scene (repeats bit for bit) |
| t2v-turbo, int8 transformer | 20.3 dB, by eye the same fox and quality, framing shifted |
| H3 Image t2i-1024-s42, variant base-int8 (both int8 files) | bit for bit (PNG = golden on torch 2.15) |
| Text encoder file vs the torch loader's MPS quantize | 25 sampled linears equal; copied tensors equal |

**Time and memory (h3 t2v at the golden size, warm cache; child phys_footprint):**

| | bf16 files | int8 transformer | all int8 |
|---|---|---|---|
| Peak footprint | 18.47 GB | 9.78 GB | 9.82 GB (pack) |
| Wall | 37.8 s | 36.1 s | 33.2 s (pack) |
| load transformer core | 9.8 s, 34.5 GB read | 0.6 s (mapped; pages fault in during the first step) | |
| Turbo (8 steps) | 62 s, 23.2 GB (golden) | 56.3 s, 24.8 GB (merge 22 s vs 15 s) | |

H3 Image int8 t2i: 108.5 s total, peaks 26.5 / 37.0 GB (encode / sample) with the transformer read from the T9.

## 8. Left open (defaults taken)

1. **peak_gb** of both packs not re-measured for base-int8 (int8 H3 t2v peaks ~9 GB under bf16): the old formulas stay.
2. **Turbo on int8** is a new merge (row scale from the merged row): 20 dB from the bf16 Turbo golden, same look by
   eye; the merge takes ~7 s longer (CPU). No golden recorded for it yet.
3. **Int8 text encoder** in h3 is new maths (26 dB on t2v, by eye the same); a references run with it was not checked.
4. **Hugging Face** publishing (open point 2): done (owner, 2026-12-11: "we will push our converted weights on
   huggingface", "upload them now"). Public repos `Janishar/MiniMax-H3-int8` @ f260fef0 (FL2VA and Ref2VA
   transformers, Ref2VA text encoder, LICENSE, NOTICE, README) and `Janishar/MiniMax-H3-Image-int8` @ d0e57c54
   (transformer_diffusers, LICENSE, NOTICE, README). Both `base-int8` variants download from them (plan 73 §5).
   Non-M5 Macs (refused, keep Base) as §6.
5. `test_h3_golden.py` t2v ran Turbo by accident (the template's default LoRA): its old goldens now pin `lora: none`;
   both golden scripts take `--variant`.
6. The owner removes the bf16 folders by hand; `MiniMax-H3-Image-int8/text_encoder` links into `MiniMax-H3-int8`.
7. `test_packs.py::test_real_torch_packs_match_the_fixtures[yue2]` fails before this branch too (not touched).
8. **Base · int8 is the default** of both model nodes (owner, 2026-12-10: "Yes, int8 default"): model.yaml
   `model.variant.default: base-int8`, and the canonical workflows (3 H3, 1 H3 Image) and their fixtures (registry
   workflows and nodes, palette, graphs `valid.minimax-h3*`, mentions `resolve.minimax-h3-*`, the H3 copies in
   pipelines/workflows.json and timelines/shot-keyframes.json) pin `base-int8`. Base stays in the enum; fixtures about
   the bf16 variant itself (models.valid from_variant/shares, cmd.run.execute messages) keep `base`.
   NVIDIA hosts: unchanged. Nothing on the server swaps a variant: the dispatcher needs the run's variant present on
   the host (dispatcher.go eligibility). Create narrows the variant field to the variants present on a live host and
   sends the default when present, else the first (web `precisionPins`): an NVIDIA-only setup gets base-fp8 as it did
   when the workflows pinned Base (absent there too). Magic, MCP and the Assistant send the workflow's own variant
   unless one is picked, as before (Base was not on NVIDIA either).
9. **Saved things that still pin `base`** (user workflows, takes' "again" settings, a Magic request's Advanced
   variant) fail on a Mac without the bf16 folders ("model minimax-h3 variant base … missing"); Create re-pins them to
   the present default, Magic, MCP and the Assistant do not. No migration (they are the user's own choice of Base).
   Decided (owner, 2026-12-10: "ignore the backsupport"): no back support for them.
10. The H3 Image enhancer stage loads through `default_model` (the first variant, Base): it reads only the
    enhancer's own folder, so it works without the bf16 folder (not changed).
11. Fixed on the branch: the stored-int8 detection in `core/loaders_torch.py` also caught LTX's DmitryDB ConvRot files
    (I8 weight + `weight_scale`, the scale read by LTX's tensor_hook), failing
    `test_ltx_torch.py::test_int8_convrot_and_fp8_layouts_load_as_their_dequantized_selves`; it now requires the pack's
    rename to keep the scale.

## Big references shrink to fit (alpha.16 row 5)

H3 Image edits with several 2K references failed "does not fit in memory": the pipeline keeps each reference's VAE
copy up to a 2048 short side (~5 GB each in sample), and the estimate charged every reference at the largest's size
(the owner's panel: three 2048² sheets and a 2000 × 1118 Look counted as four sheets). Now sample's peak sums each
copy at its own size (`refs_mp`, short side brought into model.yaml `fit_refs: [1024, 2048]`), and when it does not
fit, core (graph.run, `Residency.admit_fit`) lowers the high edge in 128 px steps down to 1024 (the largest
references shrink first) and takes the largest that fits; the pack resizes only that run's VAE copies (aspect kept)
and the take says "References shrunk to N px to fit memory" (`resolved.texts["sample.refs"]`, no contract change).
Still short at 1024: the old refusal. Every surface (Create, Magic, MCP, Assistant) runs through graph.run, so all get
it. Not cached: a latent from shrunk references (the next run plans again).
