# seedvr2 gotchas (plan 48)

- **Sync all three extras**: `uv sync --extra torch --extra revoice --extra seedvr2`. uv sync is exact: a sync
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
