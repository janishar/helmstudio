# Vendored: Unlimited-SVG's remote code, patched for transformers 5 (plan 65)

The five `.py` files here are the remote code of [baidu/Unlimited-SVG](https://huggingface.co/baidu/Unlimited-SVG) at
revision `b639846504cd82058351bd2db65da17c4a848b6c` (MIT, `LICENSE` here), patched so they run on the runner's own
transformers 5.23 and torch 2.15 (plan 65 phase 0, 2026-12-08). `conversation.py` is unchanged; the other four carry
the patch `docs/plan/65-spike/tf5-mps.patch` (made by `docs/plan/65-spike/patch.py`; 76 changed lines):

1. `is_torch_fx_available` (gone in v5): its import removed, its `if` made `if False`.
2. v5 configs are dataclasses: `DeepseekV2Config`'s defaults restored as plain class attributes.
3. `use_mla: false` → a local multi-head attention (`MHAEagerAttention`) for v5's Cache API, instead of transformers'
   own `LlamaAttention`.
4. v5 builds the model on the meta device: CLIP's `position_ids` computed with `torch.arange` in forward.
5. Cache renames (`get_seq_length`), no legacy caches; `GenerationMixin` on the causal LM.
6. v5 `generate` passes full-length `position_ids`: sliced to the new tokens.
7. `masked_scatter_` → boolean index assignment.

Nothing else is changed: the device (`.cuda()`, `torch.autocast("cuda")`) is patched at run time by
`../child/to_svg.py`. ruff skips this folder (pyproject `extend-exclude`). Moving the pin: re-run `patch.py` on the
new revision, copy its `.py` files here, run `UNLIMITED_SVG_REAL=1 uv run pytest tests/test_unlimited_svg.py`.
