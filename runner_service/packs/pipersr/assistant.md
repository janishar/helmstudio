# PiperSR (Upscale): notes for the Assistant

## Card
Export's **Natural**: a video take made 2× bigger frame by frame on the Apple Neural Engine, then lanczos to the size,
its aspect kept, the sound copied back. No prompt: the take is the only input. Any length, up to 4096 px a side. Mac
only. Use it through the upscale tool (`model: natural`) or export_timeline's `upscale: {model}`; Auto picks it for H3,
uploads and other real footage on a Mac. Credit: Powered by PiperSR from ModelPiper — https://modelpiper.com

## Good at
- Real footage (H3, uploads): the truest look, no halos, no invented detail, the least flicker of all. [pack]
- Leaves the GPU free: beside an LTX render it barely slows (about 12 fps against 14 idle). [pack]

## Weak at
- A little softer than Fast or Sharp on drawn lines; keeps the source's compression blocks. [pack]
- Takes bigger than 1280×720 go in 1280×720 tiles: slower in proportion to their size. [pack]
- On the native runner it waits behind an H3 or SeedVR2 run. [pack]

## Settings
- size: the take's aspect, up to 4096 a side (studio sets it); above 2× the rest is lanczos.

## Speed and memory
- 960×5xx → 1920 wide (M5 Pro): 13-15 fps, about 0.5 GB. [pack]

## Pitfalls
- Not on images. Not on a take already at that size. Not on NVIDIA hosts.

## Sources
- Model card (I/O, shapes, `.cpuAndNeuralEngine` not `.all`): https://huggingface.co/ModelPiper/PiperSR-2x
- Repo README: https://github.com/ModelPiper/PiperSR#readme (its AGPL-3.0 code is not used)
- Weights licence CC BY 4.0: https://creativecommons.org/licenses/by/4.0/
- Plan 82 (docs/plan/82-export-upscalers.md): the measured fps, looks and memory.
