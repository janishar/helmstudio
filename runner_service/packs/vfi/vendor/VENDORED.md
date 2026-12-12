# Vendored: Practical-RIFE 4.25 (IFNet)

`rife/ifnet.py` is Practical-RIFE's `train_log/IFNet_HDv3.py` for model 4.25 (`RIFE_HDv3.py` says `version =
4.25`), copied from the 4.25 release folder placed in `~/GenAI/models/RIFE` (2026-12-13), with two changes: it
imports `warp` from `.warplayer` (upstream: `model.warplayer`) and drops the module-level `device` (unused here).
`rife/warplayer.py` is upstream's `model/warplayer.py`, the grid made on the flow's device (MPS and CPU).
`Model.inference` (RIFE_HDv3.py: `scale_list = [16/scale, 8/scale, 4/scale, 2/scale, 1/scale]`, `merged[-1]`) and
the padding of `inference_video.py` (sides up to a multiple of `max(128, 128 / scale)`) are re-written in `../torch.py`.

- Licence: MIT, `rife/LICENSE` (hzwer). The weights (`flownet.pkl`) are MIT as well (the repo's licence).
- Before a release: check the LICENSE's copyright line against upstream's file (the folder on disk has none).

GIMM-VFI-R (S-Lab License 1.0, non-commercial) is not vendored yet: its source (GSeanCDAT/GIMM-VFI) was not on this
machine and fetching it was outside this build's limits (plan 79, Decided while building). `../torch.py` refuses a
gimm-r run with `GIMM-VFI is not in this build yet` until `gimm/` is added here with its LICENSE and a pure PyTorch
warp and correlation in place of cupy.
