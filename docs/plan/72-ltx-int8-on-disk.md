# Plan 72 · LTX-2.5: int8 weights on disk

[← Plan index](../README.md)

Owner, 2026-12-10: "ltx2.5 we can also use int8", "yes add ltx to next plan i will give a go ahead for it". alpha.15
row 14. Go-ahead: "now ltx plan" (2026-12-10). Follows plan 71 (the same idea for MiniMax H3 and H3 Image).

**Status:** Built, 2026-12-10, on `feat/ltx-int8` (W1-W4; §6 Built, §7 Left open). Not merged.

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

## 6. Built (2026-12-10)

- **Loader** (`core/loaders_mlx.py` `load`): a `X.weight` uint32 with `X.scales` beside it is taken as stored (no
  `mx.quantize`), kept in the quantized set whatever the globs say, so `_bake` and `nn.quantize` treat it as before. A
  file whose metadata says `helm_quant: mlx` at other bits or group (int4, bf16) is refused when the component reads
  one of its uint32 weights: `<file> is int8: bf16 needs the bf16 file` (§7 item 2). bf16 files take the old path.
- **Files** (`core/pack.py`): a component's `files` (or a variant's) may hold a map `{int8: glob, bf16: glob}`, one
  file's alternatives: the run precision's file when present, else bf16's, else the first present. Every glob of a
  map counts for presence, ownership and deletes (`component_globs`). `size_gb` counts a stored U32 weight as it is.
- **Export** `runner_service/tools/mlx_int8_export.py PACK COMPONENT SRC OUT` (mlx env): the pack's rename and
  `quantize` globs, the loader's cast and `mx.quantize` (group 64, 8 bits), one tensor at a time; copied tensors byte
  for byte, the source's metadata kept (gemma_config, config, tokenizer assets), plus helm_quant, bits, group_size,
  source, source_bytes. Written to `.part`, renamed when whole. `make -C runner_service ltx-int8` runs all three
  (skips a file already there).
- **Pack** (`packs/ltx/model.yaml`): transformer, dev's transformer, text encoder and the connector's two files are
  `{int8, bf16}` maps. Download sources unchanged (bf16): a fresh download quantizes at load as before.
- Tests: `test_mlx.py` (an exported file loads to the same arrays as its bf16 file, a bake included, and is refused
  at int4 / bf16; the file choice per precision; the U32 size), `test_ltx_torch_keys.py` reads the maps' bf16 file.

**Converted** (T9, 2026-12-10, ~5 min for all three, peak ~1.6 GB):

| File | bf16 | int8 | Linears | Export |
|---|---|---|---|---|
| distilled transformer | 42.02 GB | 24.63 GB | 1632 | 78 s |
| dev transformer | 42.02 GB | 24.63 GB | 1632 | 149 s |
| Gemma text encoder | 26.26 GB | 16.05 GB | 328 | 83 s |
| **total** | **110.3 GB** | **65.3 GB** | | |

45.0 GB less on the T9 once the bf16 files go. The int8 transformer is 24.6 GB, not 21: the non-block parts
(connector, embedders, AdaLN tables, ~5.4 GB) stay bf16, as they do in memory.

**Bit for bit** (mlx 0.32.4, M5 Pro 64 GB). Component loads, sha256 over every parameter (name, dtype, bytes):

| Component | int8 file, new loader | bf16 file, new loader | bf16 file, base c9c6b1c5 |
|---|---|---|---|
| distilled transformer | dc1a2031… | same | same |
| dev transformer | d02a7a04… | — | same |
| dev + distilled LoRA baked (ltx/distill) | 29d92998… | same | same |
| Gemma text encoder | a62129af… | same | same |

Goldens (`tests/test_ltx_golden.py`): int8 files with this branch against bf16 files with base c9c6b1c5, and the
golden's own bars (the goldens were recorded on mlx 0.32.2, so against them only the bars apply on 0.32.4):

| Case | MP4 + WAV bytes, int8 vs base | Every recorded point | Bars | vs golden (mean dB) |
|---|---|---|---|---|
| ltx-text-to-video t2v-448x256-49f-s42 | equal (also equal to bf16 + new loader) | equal | pass | 23.48 |
| ltx-image-to-video i2v-448x256-49f-s42 | equal | equal | pass | 37.92 |
| ltx-lora lora-448x256-49f-s42 (bake) | equal | equal | pass | 22.64 |
| ltx-retake retake-448x256-49f-s42 (dev) | equal | equal | pass | 35.28 |
| ltx-audio-to-video a2v-448x256-49f-s42 (dev, ltx/distill bake) | equal | equal | pass | 27.88 |

**Load time** (from the T9; "cold" = first read since the page cache last held it, "warm" = right after):

| Component | bf16 file | int8 file |
|---|---|---|
| distilled transformer, cold | 42-44 s | 22.0-24.1 s |
| distilled transformer, warm | 41.5-43.6 s (42 GB never stays cached beside the rest) | 0.7 s |
| Gemma text encoder, cold | 27.4-28.1 s | 15.0-16.3 s |
| Gemma text encoder, warm | 1.1 s | 0.4 s |
| dev + distilled LoRA baked | 58.0-58.7 s | 42.9-43.3 s |

Whole runs, cold, int8 vs bf16: t2v 71.1 vs 96.7 s, i2v 51.0 vs 58.9 s, lora 68.6 vs 70.3 s, retake 339.8 vs
355.8 s, a2v 202.9 vs 208.2 s. Memory unchanged (the same arrays): 19.18 GiB transformer, 12.66 GiB text encoder.

## 7. Left open (defaults taken)

1. **int4 / bf16 once the bf16 files go:** not greyed in the UI (§5.1's default was greyed): the model node still
   offers them and a run fails at load with "… is int8: bf16 needs the bf16 file". Greying needs the models key to
   say why (a contract field); left for when the owner removes the files.
2. **The connector reads the bf16 transformer and text encoder files while they are there** (it has no precision, so
   its map picks bf16); once they go it reads the int8 files, whose connector tensors are unquantized copies. The
   loader refuses an int8 file at another precision only when the component reads one of its stored quantized
   weights (a uint32 tensor), so the connector loads (fix after review, 2026-12-10; `tests/test_mlx.py`; proved with
   the three bf16 files left out: t2v and a2v byte-equal to the int8 runs).
3. ~~**No download source** for the int8 files.~~ Done 2026-12-13: see §8 Download.
4. **`tests/test_ltx_golden.py` builds its synthetic LoRA from the bf16 transformer's header** (and
   `tests/golden/record_ltx.py` reads the bf16 files): they need the bf16 files (or the Backup) after the owner
   removes them.
5. **llm and omni** (the other MLX packs) gain the loader but no int8 files (§5.2).
6. The owner removes the bf16 files by hand (copies on the Backup). `make ltx-int8` skips files already there.
7. Gates: runner_service tests 957 passed / 1 failed (`test_packs[yue2]`, fails at base too), the mlx env's
   `test_published_nodes_equal_the_canonical_palette[mlx]` (omni/listen) fails at base too (92 passed there); lint clean;
   `make contracts-check` passes. No contract or fixture changed, so no contract tests ran.

## 8. Download (2026-12-13, alpha.16)

Owner, 2026-12-13: "release the ltx int8 version on my huggingface as we did for minimax". The three int8 files are on
`Janishar/LTX-2.5-int8` (gated auto, the LTX-2 Community License; LICENSE, NOTICE, README.md) at `c5af43fa`, at the
same paths. `packs/ltx/model.yaml`: Distilled fetches the upscaler, VAEs and duration head from Lightricks/LTX-2.5
(2.82 GB) and its transformer and the text encoder from ours (40.67 GB); Dev fetches its int8 transformer from ours
(24.63 GB). The bf16 transformers and text encoder are no longer downloaded: int4 and bf16 (the Quality preset) then
fail at load with "… is int8: bf16 needs the bf16 file" (§7.1) unless the bf16 files are placed by hand.

§7.1 done 2026-12-13 (alpha.16 row 8): the bf16 files are the add-on `bf16_files` that `model.precision` bf16 and int4
ask for (API 1.41, an add-on per value): greyed "bf16 files not downloaded" and refused by the run check without them;
downloadable on Models.
