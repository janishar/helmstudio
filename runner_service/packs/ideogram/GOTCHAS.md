# ideogram pack: gotchas

Measured 2026-12-11 (M5 Pro 64 GB, torch 2.15 MPS; `tests/test_ideogram_golden.py`, one process a case, cold;
phys_footprint per node and `/usr/bin/time -l` for the process). Plan 77 holds the history (W0-W8).

- **Goldens are the pack's own** (`tests/golden/ideogram-4-6`): no reference stack runs it as the pack does. The pack
  encodes the text tokens alone and draws noise on the CPU; the official pipeline encodes the whole packed sequence
  and draws on the device. With both switched to the official way the pack's PNG equals the official run bit for bit
  (plan 77 W2); as shipped, the same prompt and seed give another picture than upstream's (10.6 dB, other noise). Runs
  repeat bit for bit across processes (the W2 run and the goldens a day apart: identical).
- **MPS scheduler.** Upstream's logit-normal schedule uses float64 and `ndtri`, neither on MPS: the vendored scheduler
  runs float32 `sqrt(2) · erfinv(2t − 1)` on MPS (`vendor/patches/mps.diff`).
- **Split q/k/v.** The checkpoint has `to_q/to_k/to_v/to_out.0`; upstream fuses them at load. The loader maps one key
  to one module, so the vendored attention keeps them split; per-row int8 makes split equal fused.
- **In sequence.** encode is `alone` and unloads the text encoder after itself: a run holds the text encoder, then the
  transformer + VAE (peak 15-19 GB int8 instead of 29 GB with both resident).
- **Per case** (int8 unless said, 1024², seed 42):

| Case | Total | Per step | Process peak |
|---|---|---|---|
| t2i | 74.6 s (encode 6.3, sample incl. load 62.4, decode 5.8) | 5.2 s | 17.6 GB |
| t2i bf16 | 66.9 s (encode 3.2, sample 58.1, decode 5.4) | 4.8 s | 26.0 GB |
| edit, 1 reference, snapback | 94-148 s | 6.6-11.7 s | 18.6 GB |
| edit, 1 reference, no snapback | 94.6 s | 6.9 s | 18.2 GB |
| edit, 2 references | 111-206 s | 8.3-15.5 s | 18.4 GB |

  The edit step times swing with whatever else uses the GPU (the low ends: plan 77 W2, the high: the golden runs).
- **int8 vs bf16**: the same composition, 21.7 dB apart (t2i). bf16 is no slower on MPS once loaded, but needs ~26 GB.
- **Snapback** (on by default with references) kept 92.9 % of image 1's pixels exactly in the text edit (mean
  difference 0.53); off: 0.3 % (mean 6.44). Ported from OpenCV to numpy + scipy (no cv2 in the env).
- **dev-int8** (`make ideogram-int8`, ~15 s, 19 GB): `tools/int8_export.py` with the pack's globs (`layers.*`,
  `language_model.layers.*`: the real module names). It holds the bytes dev quantizes at load, so its runs equal the
  int8 goldens bit for bit. It shares the Magic prompt add-on with dev (read from dev's folder, where it downloads).
- **Licence.** Ideogram 4.6 Non-Commercial: commercial use only under US$1M revenue; a "Model Service" (hosting, API
  or programmatic access for third parties) needs Ideogram's written agreement. A shared deployment that exposes helm
  mcp or the API to others may be one.
- **Nothing is sent out.** The hosted magic prompt (OpenRouter) and the Hive safety filter are never vendored or
  shipped; Enhance is the local LoRA only.
