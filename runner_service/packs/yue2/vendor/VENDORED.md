# Vendored: YuE2's instrumental skill scripts (plan 69)

`abc_tools.py`, `common.py`, `compile_score.py` and `instrumentalize.py` are upstream's
[skills/yue2-music/instrumental/scripts](https://github.com/multimodal-art-projection/YuE/tree/1116bea76032bee5668e5f097294d082fa0b84f0/skills/yue2-music/instrumental/scripts)
at commit `1116bea76032bee5668e5f097294d082fa0b84f0` (MIT, `LICENSE` here; standard library only). They move a
planned score's Vocal melody to the Ins voice for an instrumental (`instrumentalize.convert_score`) and check ABC
(`abc_tools.parse_abc`).

The only change: their sibling imports are made relative (`from abc_tools import` → `from .abc_tools import`, six
lines in `compile_score.py` and `instrumentalize.py`, one of them inside a function) so the folder imports as `packs.yue2.vendor`. ruff skips this
folder (pyproject `extend-exclude`). Moving the pin: copy the four files again and redo the imports.
