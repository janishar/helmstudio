# seedvr2 gotchas (plan 48)

- **Sync all four extras**: `uv sync --extra torch --extra revoice --extra seedvr2 --extra yue2`. uv sync is exact: a sync
  without `seedvr2` removes av, comfy-aimdo, comfy-kitchen and torchsde, and native.py then refuses with that command.
- **ComfyUI is fetched, never imported here**: `make seedvr2` (or the first Upscale) fetches commit
  `4fcb66254e833ef1f22a81f8bcdd033b57579618` (v0.46.4) by git from the owner's fork, then upstream, into
  `<RUNNER_CACHE>/seedvr2/comfyui-4fcb6625/` (`SEEDVR2_HOME` moves it). Only `child/upscale.py` imports it, in the
  child process. GPL-3.0: never vendored, never edited.
- **The three MPS workarounds** (child/upscale.py), each asserted: the SeedVR2 VAE's `_offload_caches_for` patched to
  False (it uses CUDA events and streams), SDPA attention (`use_pytorch_cross_attention`, set before
  comfy.model_management is imported), every node in `torch.inference_mode()`. A renamed internal fails as
  "ComfyUI changed: <name>" (tests/test_seedvr2.py checks it on a copy of the pin).
- **Default loading**: weights on CPU, moved at first use. `--gpu-only` with the weights read onto MPS gives the same
  frames but peaked 7 GB higher (44 against 37 GB).
- **Moving the pin**: take a new ComfyUI commit only after the parity test passes on it:
  `SEEDVR2_REAL=1 uv run pytest -s tests/test_seedvr2.py` (needs about 45 GB free; one big run at a time) against
  tests/golden/seedvr2/lost-lamb-shot1-3b-1280.json. Then pin the commit in native.py, tag it on the fork, and update
  the cache folder name.
- **The peak formula is 3B's**: a stage's peak_gb sees only its own params, not the model node's variant, so
  model.yaml plans 3B at a whole 125-frame chunk (`max(30, 7 + 0.26 × MP × 125)` untiled, `7 + 0.18 × MP × 125`
  tiled). Studio's Upscale plan adds 7B's 9 GB and counts the take's own frames. Every real run (any size above the
  plan's 864×480) is larger than `plan_media`, so studio plans it at the host's whole budget: it never runs beside
  another run (H3, LTX).
- **Long quiet stages**: the child prints one line per stage, and a 20 s decode at 1080p is quiet for many minutes,
  so the child's idle limit is an hour (`IDLE_S`); Stop still kills it at once.
- **Phases**: the child's `post` (the lab colour match) is shown as part of Sound (`mux`), as the board's five steps.
- **Sizes are multiples of 8** (1080 is not one of 16): SeedVR2 pads to its own grid inside and the frames are cut
  back to the size asked.
- **The fake** (`echo/upscale`, workflow `echo-upscale`) draws `upscaled to <w>x<h>` at the size asked, for the
  contract tests.
