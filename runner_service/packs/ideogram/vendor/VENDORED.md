# Vendored: Ideogram 4.6's official code (plan 77)

`ideogram4/` is a subset of the package `ideogram4` from
[ideogram-oss/ideogram4.6](https://github.com/ideogram-oss/ideogram4.6) (`src/ideogram4`), commit
`8d4685de27e2ba222dee8c757842c923f4cbb67d` (2026-12-09). Licence: Apache-2.0, `LICENSE.md` here (the code only; the
weights are under Ideogram's own non-commercial licence, `../licences/ideogram-4-6-non-commercial.md`).

- **Copied unchanged:** `constants.py`, `sampler_configs.py`, `latent_norm.py`, `autoencoder.py`,
  `caption_verifier.py`.
- **Changed** (each says so in its header, as the licence asks; the whole change is `patches/mps.diff`, made against
  the commit above and applied with `patch -p1` from the repo root):
  - `scheduler.py`: on MPS (no float64, no `ndtri`) the logit-normal schedule runs in float32 as
    `sqrt(2) · erfinv(2t − 1)` (max diff 3.6e-7 from float64).
  - `modeling_ideogram4_6.py`: the attention keeps the checkpoint's split `to_q` / `to_k` / `to_v` / `to_out.0`
    Linears instead of fusing them into `qkv` / `o` (the runner's loader maps one key to one module; per-row int8 of
    the split weights is exactly the fused weight's); on MPS only, a batch whose segment ids are one sample attends
    with no mask (W0: the same latents, 5-12 % faster). Any other device (CUDA) runs upstream's float64 `ndtri`
    schedule and segment-masked attention; the split Linears and the numpy snapback are on every device.
  - `snapback.py`: OpenCV (not in the runner's env) replaced by numpy + scipy.ndimage: the Gaussian blur, an exact
    Euclidean distance transform (OpenCV's is a 5 × 5 mask), the elliptical dilation as the pixels within `feather`
    of the core, and OpenCV's sRGB ↔ Lab formulas. Checked against the official cv2 output on the W0 edits: 69-71 dB,
    at most 1 level apart, 98-99 % of pixels equal.
  - `lora_magic_prompt.py` (plan 77 W3, its own `patches/magic_prompt.diff`): only the prompt building and answer
    parsing of the local magic prompt, with the three helpers it imports from `magic_prompt.py` inlined; the model
    classes, `HookedLora` and the hub download left out (`../torch.py` loads the adapter through the runner's loader
    and adds its `B(A(x)) · alpha / r` hooks itself), so no peft, accelerate, requests or huggingface_hub.
- **Not vendored:** the package `__init__` (it imports peft, bitsandbytes and the hosted magic prompts), the pipeline
  (`../torch.py` holds its stages), `quantized_loading`, `magic_prompt` (hosted: OpenRouter, never shipped), the
  system prompts (the add-on's own `system_prompts.json` is read, the ones the LoRA was trained with), `safety`
  (Hive: never shipped).

`../torch.py` puts this folder on `sys.path`, so the modules import each other as `ideogram4.*`, as upstream. ruff
skips it (pyproject `extend-exclude`). Moving the pin: copy the files again from the new commit, re-apply
`patches/mps.diff` and `patches/magic_prompt.diff` and re-run `tests/test_ideogram.py`.
