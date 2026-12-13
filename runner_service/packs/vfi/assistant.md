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

## Settings
- frames: `rife` (default pick) or `gimm` (best, several times slower); `repeat` as before.

## Speed and memory
- Measured on an M5 Pro (5 s at 960×512): RIFE 4 s at 0.5×, 8 s at 0.38×, 1 GB; GIMM-VFI 2.7 min at 0.5×, 5.2 min at
  0.38×, 9 GB.

Sources: https://github.com/hzwer/Practical-RIFE (README: models, inference_video.py), https://github.com/GSeanCDAT/GIMM-VFI (README).
