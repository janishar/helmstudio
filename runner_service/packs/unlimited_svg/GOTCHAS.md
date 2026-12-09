# unlimited_svg gotchas (plan 65)

- **The shared env, no own venv**: the child runs on the runner's interpreter with the torch extra (which carries
  `addict` and `easydict`, the only packages upstream's code adds). Sync as for every native pack: `uv sync --extra
  torch --extra revoice --extra seedvr2 --extra yue2`; without them native.py refuses with that command.
- **Upstream's code is vendored, patched**: `vendor/` holds the five `.py` files patched for transformers 5
  (VENDORED.md). The weights folder's own `.py` files are never loaded: each run builds a model folder in its temp
  folder (vendor copies + links to the weights folder's other files), so the weights folder is never written.
- **The device patch is at run time** (child/to_svg.py): `Tensor.cuda` → `.to(device)`, `torch.autocast("cuda")` →
  the device's. bf16 everywhere (phase 0: the same drawing as fp32 on MPS, 1.5x faster, half the memory).
- **The card's generate settings**: `no_repeat_ngram_size` 0 (upstream's `infer` sets 35; the card overrides it), repetition penalty 1,
  greedy for Exact, sampled at 0.6 for Loose. A 12 min clock stops a run that loops.
- **The viewBox**: the model draws the 2048² padded square (as a 1024 viewBox); native.py cuts it to the take's band
  (a 768×512 take: `0 171 1024 682`) and sets the take's size, so the poster has the take's shape.
- **The output is sanitised by the runner** (core/svg.py), never here: a pack hands back the model's SVG as it is.
- **NVIDIA untested**: the same child on CUDA in bf16 (upstream's own path) should work; not run yet (backlog).
