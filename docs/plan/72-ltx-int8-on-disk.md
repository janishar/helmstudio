# Plan 72 · LTX-2.5: int8 weights on disk

[← Plan index](../README.md)

Owner, 2026-12-10: "ltx2.5 we can also use int8", "yes add ltx to next plan i will give a go ahead for it". alpha.15
row 14. Planning only: build waits for the owner's go-ahead. Follows plan 71 (the same idea for MiniMax H3 and H3
Image).

**Status:** Plan, 2026-12-10. Nothing built.

**Verdict.** LTX already runs int8 on a Mac (the default precision), but `core/loaders_mlx.py` quantizes the bf16
files at every load ("Nothing is written anywhere"). Write the int8 once, in MLX's own format, and let the loader read
it as it is. The loader already bakes LoRAs after quantizing (dequantize, add, requantize), so a pre-quantized file
gives the same bytes as today, LoRAs included. About **48 GB** less on the T9 and half the read on every load (the T9
is slower than the internal drive). About **13 h**.

## 1. Today

Weights: `~/GenAI/models/ltx-2.5` → `/Volumes/ALI T9/models/ltx-2.5` (T9 only on the Mac side; a copy on the Backup).

| Component | File | bf16 | int8 at load (`quantize` globs) |
|---|---|---|---|
| transformer (distilled) | `diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors` | ~39 GB | `transformer_blocks.*`; 19.18 GB |
| transformer (dev) | `diffusion_models/ltx-2.5-22b-dev-transformer-bf16.safetensors` | ~39 GB | the same |
| connector | read from the transformer file (its non-block parts) | — | not quantized |
| text encoder (Gemma 4 12B) | `text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors` | 24 GB | the attention and MLP projections; 12.66 GB |
| upscaler, VAEs, vocoder, duration head, LoRAs | as they are | ~16 GB | stored dtype, unchanged |

The loader (`core/loaders_mlx.py` `load`): `mx.load` lazily → for each matching 2-D `.weight`, `mx.quantize` (group 64,
8 bits) → optional LoRA bake (`_bake`: on a quantized layer dequantize, + delta, requantize, scales and biases kept at
their dtype) → `nn.quantize` on those Linears → `load_weights(strict=True)`. It is shared by every MLX pack (ltx, llm,
omni).

## 2. The int8 file

MLX's own QuantizedLinear layout, so `load_weights` takes it directly: for each quantized Linear `X`, `X.weight`
(uint32, 8 bits packed), `X.scales` and `X.biases` (the dtype `mx.quantize` gives today), `X.bias` as stored. Every
other tensor copied unchanged. `__metadata__`: `helm_quant: "mlx"`, `bits: "8"`, `group_size: "64"`, and the source
file's name and size.

Files sit next to the bf16 ones with `-int8` in place of `-bf16`
(`diffusion_models/ltx-2.5-22b-distilled-transformer-int8.safetensors`, …).

## 3. Work

### W1. Loader reads pre-quantized tensors (≈ 4 h)

`core/loaders_mlx.py` `load`: a `.weight` whose `.scales` sits next to it in the file is already quantized: skip its
`mx.quantize`, keep it in the quantized set (so `_bake` and `nn.quantize` treat it as today). Its bits and group come
from the file's metadata; a mismatch with the run's precision is refused (`int8 file, int4 asked: needs the bf16
file`). bf16 files keep the old path. Shared by every MLX pack; only LTX gets int8 files in this plan.

### W2. Export (≈ 3 h)

`runner_service/tools/mlx_int8_export.py` (mlx env): reads a bf16 file, quantizes the pack's `quantize` globs with the
same call the loader makes, writes §2 lazily, one tensor at a time (peak a few GB). Bit for bit what the loader builds
today, by construction.

### W3. Pack (≈ 2 h)

`packs/ltx/model.yaml`: each component's `files` names the int8 file first and the bf16 one after; the loader takes
the first present (the shape `connector.files` already uses). Precision `int8` then reads the int8 file; `int4` and
`bf16` need the bf16 file and are greyed with "bf16 file needed" when it is gone. `size_gb` and `peak_gb` unchanged
(the same tensors in memory).

### W4. Convert and check (≈ 4 h, mostly waiting)

- Convert the two transformers and the text encoder on the T9 (~54 GB written; the T9 has room once plan 71's H3
  Image file is placed, else on the Mac and moved).
- Goldens bit for bit with the int8 files: `ltx-text-to-video`, `ltx-image-to-video`, `ltx-lora` (bake), one dev
  golden (`ltx-retake` or `ltx-extend`, through `ltx/distill`'s prefused LoRA).
- Load time before / after, cold page cache, from the T9.
- `make test lint` in runner_service.

The owner removes the bf16 files afterwards, by hand (copies stay on the Backup).

## 4. Sizes

| Part | bf16 | int8 |
|---|---|---|
| distilled transformer | ~39 GB | ~21 GB |
| dev transformer | ~39 GB | ~21 GB |
| text encoder | 24 GB | ~13 GB |
| **T9 total for these** | **~102 GB** | **~55 GB** |

## 5. Open points (defaults)

1. **int4 and bf16 precision after the bf16 files go:** greyed ("bf16 file needed"). Default: yes.
2. **The other MLX packs (llm, omni):** they gain the loader for free; converting their files is a later row.
   Default: not in this plan.
3. **NVIDIA (torch) variants:** untouched; they keep their own files.
4. **Publishing on Hugging Face:** default: later, owner's call, after reading LTX-2.5's licence terms on
   redistribution.
