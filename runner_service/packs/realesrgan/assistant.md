# Real-ESRGAN (Upscale): notes for the Assistant

## Card
Export's **Fast** (realesr-animevideov3) and **Sharp** (realesr-general-x4v3): a video take made bigger frame by frame,
×4 by the model then scaled to the size, its aspect kept, the sound copied back. No prompt: the take is the only input.
Any length, up to 4096 px a side. Use it through the upscale tool (`model: anime` or `general`) or export_timeline's
`upscale: {model}`; Auto picks Fast for LTX and Code shots.

## Good at
- Fast: drawn, anime and LTX shots: clean lines, crisp signs and eyes, no flicker added. [pack]
- Sharp: the sharpest edges of all the choices. [pack]
- Tiny models (2.5 and 4.9 MB): on the GPU in about 1-9 GB. [pack]

## Weak at
- Fast on real footage: foliage, skin and asphalt smear into paint strokes. Natural or Best there. [pack]
- Sharp adds dark outlines and halos around bright light; a little more flicker than the others. [pack]
- Shares the GPU: beside an LTX render it runs 3-4× slower. [pack]

## Settings
- size: the take's aspect, up to 4096 a side (studio sets it). The model is ×4; a 2× job is scaled down after it
  (antialiased bicubic), as the official `--outscale` does.

## Speed and memory
- 960×5xx → 1920 wide, idle GPU (M5 Pro): Fast 18-19 fps, Sharp 12-13 fps (the 2026-12-13 test); beside an LTX render
  about 5 and 3 fps. Peak 0.6 + 2.3 GB per output megapixel (batches of 8 frames). [pack]

## Pitfalls
- Not on images. Not on a take already at that size.
- NVIDIA (CUDA) is untested.

## Sources
- Real-ESRGAN README: https://github.com/xinntao/Real-ESRGAN#readme
- Anime video models (realesr-animevideov3, X4, usable for X2 and X3):
  https://github.com/xinntao/Real-ESRGAN/blob/master/docs/anime_video_model.md
- Model zoo (realesr-general-x4v3: tiny, general scenes, light denoise and deblur):
  https://github.com/xinntao/Real-ESRGAN/blob/master/docs/model_zoo.md
- Licence BSD-3-Clause: https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE
- Plan 82 (docs/plan/82-export-upscalers.md): the measured fps, looks and memory.
