# Plan 71 · MiniMax H3 and H3 Image: int8 weights on disk

[← Plan index](../README.md)

Owner, 2026-12-10: "find out if we can quantize the minimax h3 to 8 bits so that the size on the disk and while loads
can be saved", "we will also do the same for minimax image h3", "lets focus on h3.c what will it take to remove in
memory int8 conversion", "can we support both modes?", "i will also use int8 only in minimax image", "ignore int4",
"write a plan". alpha.15 row 13. Planning only.

**Status:** Plan, 2026-12-10. Nothing built.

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
- No download source yet: the variant is present when its folder is (made by W3 and W5). Hugging Face is open point 2.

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
