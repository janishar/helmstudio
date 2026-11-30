# Revoice and Upscale proofs of concept (2026-11-29 / 30)

Two tests run outside the repo on the owner's Mac (M5 Pro, 64 GB unified memory) before plan 47 (Revoice) and plan 48
(Upscale) were built. The input was Magic board "The Lost Lamb", shot 1: a 2D cartoon made by MiniMax H3, 5.2 s,
124 frames at 24 fps, Tom (an old shepherd) then Pip (a lamb) speaking, with almost no background sound. All
voice-match figures are ECAPA cosine similarity to the target voice (higher is closer); a lamb's voice reads loosely
on a model trained on adult speech, and the listening test is the owner's.

## Revoice: separate the speakers, give each a new voice, keep the timing

Pipeline: split dialogue from background → find who speaks when → convert each speaker's segments to a target voice →
fit each segment to its exact original length → mix over the background → mux with the video stream copied.
In every run the timing matched to the audio sample and the video stream was byte-identical (same MD5), so the lips
keep matching.

| Run | Speaker finder | Voice converter | Speakers / words | Lip-sync (envelope corr.) | Tom match (orig. 0.64) | Pip match | Convert time / peak |
|---|---|---|---|---|---|---|---|
| v1 | DiariZen | Seed-VC v2 | 2, all words | 0.90 | 0.77 | 0.54 (whole line) | 15.6 s / 6.4 GB |
| v2 | pyannote Community-1 | Chatterbox VC | 1 stock (Pip merged into Tom); 2 at a 10 % speaker floor, "Baa! Hello," missed | 0.68 | 0.60 | 0.46 | 9.0 s / 3.2 GB |
| v3 | NVIDIA Nemotron-3-Diarization (Sortformer) | Chatterbox VC | 2, all words | 0.90 | 0.69 | "Baa!" 0.33, "Hello, Tom!" 0.46 | 6.6 s / 3.3 GB |
| v4 | Nemotron-3-Diarization | Seed-VC v2 | 2, all words | 0.80 | 0.64 | "Baa!" 0.30, "Hello, Tom!" 0.46 | 20.0 s / 6.3 GB |

Findings:

- **Separation:** htdemucs (Demucs, maintained at adefossez/demucs) worked. Bandit v2 put the lamb's whole line in its
  effects stem, so it was dropped for this content.
- **pyannote** drops any speaker with under 20 % of its 10 s analysis window (Pip speaks about 1.3 s), and its speech
  detector missed Pip's first 1.6 s. pyannote 4 also sends usage data (model name, audio length) to
  otel.pyannote.ai unless `PYANNOTE_METRICS_ENABLED=0`.
- **Whisper word times** ran 0.1-0.4 s early on this shot; with the known line order they find every word but need
  about 0.4 s of padding, so diarization is the safer way to place the cuts.
- **Seed-VC** has no fixed seed; its v1 Tom score did not come back in v4 on a slightly different cut.
- **Chatterbox** adds Resemble's PerTh watermark (inaudible, detectable); it can be replaced by a no-op watermarker
  in the caller (the owner chose that for the v2-v4 tests), confirmed by the resemble-perth detector.
- **Nemotron-3-Diarization** needed NeMo from git main (the 3.0.0 release cannot load its rotary encoder).
- **Environments:** all three models of the built Revoice run in one Python environment on torch 2.15 (about 1.3 GB);
  the test folders' separate environments were deleted afterwards.
  Since 2026-11-30 (alpha.9 row 30) that environment is the runner's own: Revoice is the `revoice` extra of the torch
  runner's venv on Python 3.14, with the same output, and its separate 1.3 GB environment is gone.

Decision (owner, 2026-11-30): keep Revoice as built (htdemucs, DiariZen, Seed-VC in one environment on torch 2.15).
The main way to get a character's voice into a shot stays MiniMax H3 with the voice as an `<Audio n>` reference
(row 23); Revoice is the add-on for changing voices afterwards.

## Upscale: SeedVR2 on the Mac

Job: shot 1 at 864×480 upscaled to 1280×736 (or 1728×960), compared with a Lanczos resize and with a take H3 made
directly at 1280×736 (about 20 min in H3 Turbo on this Mac).

| Run | How | Result |
|---|---|---|
| MLX ports (community) | mflux, 8-bit, 1728×960 | MLX's 3D conv unfolds its input (im2col): 9 frames asked for about 136 GB; a process reached 72 GB and swapped. Patched to 2D convs per temporal tap with 512 px tiles it fit under 20 GB but ran about 20 s a frame. Stopped. |
| 3B fp16, core ComfyUI v0.46.4, default loading | whole 124 frames in one pass | about 4.7 min, peak 37.4 GB, sharpness 949 (Lanczos 170), flicker 0.31 |
| 3B fp16, `--gpu-only` | same | peak 44.3 GB: higher, no gain (the weights were never held twice for long) |
| 3B fp16, VAE tiles 512 | same | peak 26.4 GB, about 30 % slower, possible seams |
| 7B fp16, default loading | same | about 5.5 min + 22 s load, peak 46.5 GB, sharpness 611, softer lines and grainy flat areas on this cartoon |

Findings:

- Weights: Comfy-Org/SeedVR2 (ByteDance's official SeedVR2-3B and -7B converted to safetensors, Apache-2.0); the
  community 1.4B distillation and MLX conversions were tried first and deleted.
- Core ComfyUI on MPS needed three run-time workarounds, none editing ComfyUI: the VAE's cache offload off (it uses
  CUDA-only events), PyTorch SDPA attention (its default sub-quadratic attention sizes itself by free RAM), and
  `torch.inference_mode()` around node calls.
- The peak is the VAE's short-lived activations at the output size, not double-held weights.
- Verdict: drafting at 864×480 and upscaling with the 3B (about 6 + 5 min) beats making the shot at 1280×736 in H3
  (about 20 min) on time, and looked sharper while keeping the approved take.

Decision (owner, 2026-11-30): SeedVR2 3B by default, 7B when chosen; run core ComfyUI pinned in its own process
(cloned at install, from the owner's fork with the upstream as fallback, verified by commit). See plan 48.

## Licences of what was tried

| Model or code | Code | Weights |
|---|---|---|
| htdemucs (Demucs) | MIT | MIT |
| DiariZen | MIT | CC BY-NC 4.0 |
| pyannote Community-1 | MIT | CC BY 4.0 (gated: accept the terms) |
| Nemotron-3-Diarization (NeMo) | Apache-2.0 | OpenMDW 1.1 |
| Seed-VC | GPL-3.0 | GPL-3.0 |
| Chatterbox | MIT | MIT |
| SeedVR2 (ByteDance; Comfy-Org repack) | Apache-2.0 | Apache-2.0 |
| ComfyUI | GPL-3.0 | n/a |

GPL code (Seed-VC, ComfyUI) is never vendored or imported by helmstudio's own code: it is fetched pinned into its own
folder and run as a separate process. MIT, BSD and Apache code may be vendored with its notices (as h3.c and ZONOS3
are).
