# Slow-mo (RIFE, GIMM-VFI): notes for the Assistant

## Card
Slow-mo fills a slowed video clip's new frames with a model instead of repeating them. Not a tool: a key. Timeline:
edit_timeline set {clip, speed: "fill", hold, frames: "rife"} (hold longer than what it plays). Magic: edit_board
block set {speed: "fill", frames: "rife"} with a longer trim. Studio renders a fill version from the original take
after the edit; repeated frames play until it is ready. A new length renders a new version from the original.
show_timeline / show_board list each clip's fills. Use rife unless asked for best (gimm). repeat goes back.

## Good at
- Smooth slow motion of real footage and drawn art at 0.25-0.75× (RIFE 4.25, Practical-RIFE's best general model).
  [upstream README]
- Any rate and any frame rate: frames are made at any time between two source frames. [upstream README]

## Weak at
- Fast motion with large occlusions: ghosting at edges (GIMM-VFI handles it better). [upstream README]
- Spans over 20 s are refused.
- GIMM-VFI is not in this build yet (its code is not vendored); its runs fail with that reason.

## Settings
- frames: `rife` (default pick) or `gimm` (best, several times slower); `repeat` as before.

## Speed and memory
- Estimates until the Mac is measured: RIFE about 20 s, GIMM-VFI about 3 min for a 5 s 864×480 shot at 0.5×.

Sources: https://github.com/hzwer/Practical-RIFE (README: models, inference_video.py), https://github.com/GSeanCDAT/GIMM-VFI (README).
