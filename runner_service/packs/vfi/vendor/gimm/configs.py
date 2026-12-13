# Copyright (c) Meta Platforms, Inc. and affiliates.
# All rights reserved.

# This source code is licensed under the license found in the
# LICENSE file in the root directory of this source tree.
# --------------------------------------------------------
# References:
# ginr-ipc: https://github.com/kakaobrain/ginr-ipc
# --------------------------------------------------------

from typing import List, Optional
from dataclasses import dataclass, field

from .modules.module_config import HypoNetConfig, MISSING


@dataclass
class GIMMConfig:
    type: str = "gimm"
    ema: Optional[bool] = None
    ema_value: Optional[float] = None
    fwarp_type: str = "linear"
    hyponet: HypoNetConfig = field(default_factory=HypoNetConfig)
    coord_range: List[float] = MISSING
    modulated_layer_idxs: Optional[List[int]] = None


@dataclass
class GIMMVFIConfig:
    type: str = "gimmvfi"
    ema: Optional[bool] = None
    ema_value: Optional[float] = None
    fwarp_type: str = "linear"
    rec_weight: float = 0.1
    hyponet: HypoNetConfig = field(default_factory=HypoNetConfig)
    raft_iter: int = 20
    coord_range: List[float] = MISSING
    modulated_layer_idxs: Optional[List[int]] = None

