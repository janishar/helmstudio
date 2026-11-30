# SeedVR2 (Upscale): notes for the Assistant

## Card
Upscale makes a video take bigger in one step and copies its sound back as it is: a new take beside the original,
its aspect kept. Use it when a draft looks right but is small: upscale it, never run the shot again at full size.
3B is the default (sharpest on drawn art); 7B only when the user asks (softer lines, more detail on real footage).
Call upscale with `plan: true` first for the time and memory; then without it (past the user's limit the card asks).
Up to 20 s a take and 2048 px a side. In Magic pass `board: {board_id, revision, block}` (size `canvas`, the default
there): the upscale is the shot's board run and shows on the block; the draft stays in Compare takes. Draft, then
upscale (the canvas op's `draft`) does the same for each shot in one Run.

## Good at
- An H3 draft at 864×480 to 1280×736: 4.7 min with 3B on the M5 Pro, sharper than H3 made at full size (sharpness
  949 against 182) with about the same flicker. [pack]
- Cartoon and drawn art with 3B: clean lines, no smearing. [pack]

## Weak at
- 7B on drawn art: softer lines (sharpness 611 against 3B's 949) for more time and memory. [pack]
- Takes longer than 5 s run in chunks of 125 frames: the joins are not measured yet. [pack]
- Tiles (when memory is tight): about 30 % slower, seams possible on flat colour.

## Settings
- size: `720p` or `1080p` (the short side), `2x`, or {width, height}; the aspect is always the take's own.
- model: `3b` (default) or `7b`.
- tiles: `auto` (default: on only when the untiled peak does not fit), `on`, `off`.
- timeline: `{timeline_id}` on a sequence's clip (size `canvas`, the sequence's); then edit_timeline's `replace` puts
  the take on the clip. helm mcp's export_timeline `upscale: {model}` upscales the shots below the canvas first.

## Speed and memory
- 3B: about 20 s + 2.4 s per megapixel-frame, 37 GB at 1280×736 × 124 frames (at least 30 GB whatever the length);
  7B about 25 s + 2.8 s per megapixel-frame, 47 GB; tiles on: 28 GB, × 1.3 time. [pack]
- Every upscale runs alone on its host (nothing beside it, not H3): queued behind a run it waits for it.

## Pitfalls
- Not on images, and not on a take already at that size or bigger.
- Above 1280×736 only tiled runs are allowed until bigger sizes are measured.
- The first run on a host fetches ComfyUI's code once (about 51 MB).

## Sources
- Plan 48 and the proof of concept (2026-11-30): core ComfyUI v0.46.4's SeedVR2 nodes, the Comfy-Org fp16 weights,
  one step, lab colour. [pack]
