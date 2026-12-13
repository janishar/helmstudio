# Vendored: Practical-RIFE 4.25 (IFNet)

`rife/ifnet.py` is Practical-RIFE's `train_log/IFNet_HDv3.py` for model 4.25 (`RIFE_HDv3.py` says `version =
4.25`), copied from the 4.25 release folder placed in `~/GenAI/models/RIFE` (2026-12-13), with two changes: it
imports `warp` from `.warplayer` (upstream: `model.warplayer`) and drops the module-level `device` (unused here).
`rife/warplayer.py` is upstream's `model/warplayer.py`, the grid made on the flow's device (MPS and CPU).
`Model.inference` (RIFE_HDv3.py: `scale_list = [16/scale, 8/scale, 4/scale, 2/scale, 1/scale]`, `merged[-1]`) and
the padding of `inference_video.py` (sides up to a multiple of `max(128, 128 / scale)`) are re-written in `../torch.py`.

- Licence: MIT, `rife/LICENSE` (hzwer). The weights (`flownet.pkl`) are MIT as well (the repo's licence).
- Before a release: check the LICENSE's copyright line against upstream's file (the folder on disk has none).

# Vendored: GIMM-VFI-R

`gimm/` is GIMM-VFI's model code from github.com/GSeanCDAT/GIMM-VFI (the paper's authors, NeurIPS 2024) at commit
`dbc56449994a3c2e045d46fd46bed570239913f8` (2025-06-05), fetched 2026-12-13: only what GIMM-VFI-R needs at inference,
`src/models/generalizable_INR/{configs,gimmvfi_r}.py`, `modules/{coord_sampler,fi_components,fi_utils,hyponet,layers,
module_config,utils}.py` and `raft/{__init__,raft,update,extractor,corr,utils/utils}.py`. Left out: the F variant
(FlowFormer), GIMM alone, training, datasets, LPIPS, demos. Changes, all for MPS and the runner's torch extra:

- `modules/softsplat.py` is re-written in plain PyTorch (upstream: a cupy CUDA kernel): forward only, the same
  bilinear splat as its `softsplat_out` kernel (non-finite and out-of-frame targets dropped) as a scatter_add, and
  upstream's modes and normalisation.
- `modules/fi_utils.py` `warp` makes its grid on the flow's device (upstream: a module-level cuda-or-cpu device).
- `raft/__init__.py` `initialize_RAFT` reads no checkpoint unless given a path (the GIMM-VFI-R checkpoint holds the
  RAFT weights; upstream reads `pretrained_ckpt/raft-things.pth` first, then overwrites it with them), and no print.
- `raft/raft.py` a no-op `autocast` (mixed precision is always off; upstream's torch.cuda.amp.autocast is
  deprecated); `torch.meshgrid` calls name `indexing="ij"` (upstream's default, without the warning).
- `raft/utils/utils.py` imports scipy only inside `forward_interpolate` (training only).
- No omegaconf: `configs.py` and `modules/module_config.py` are plain dataclasses (`field(default_factory=…)`,
  `MISSING = None`, no `create`); `hyponet.py` `list(...)` for `OmegaConf.to_object`; `gimmvfi_r.py` keeps the config
  object (upstream `config.copy()`). `../torch.py` builds the config of `configs/gimmvfi/gimmvfi_r_arb.yaml`.

- Licence: S-Lab License 1.0 (non-commercial), `gimm/LICENSE`; the weights (HF `GSean/GIMM-VFI`,
  `gimmvfi_r_arb_lpips.pt`) are under the same licence (`../licences/gimm.md`, accepted before the download).
