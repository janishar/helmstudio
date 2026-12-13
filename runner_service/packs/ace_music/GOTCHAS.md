# ACE Music V1 Flash: gotchas (plan 81)

- **`--bits 16` always.** Upstream's MLX default is 4: with no `lm-mlx-4bit/` folder it quantizes the BF16 LM as it
  loads, and the same `ACEMUSIC_WEIGHT_BITS` quantizes the DiT's text towers. The child passes `--bits 16` and the
  env var (log: `weight_precision: 'BF16'`).
- **Three processes.** The child (child/acemusic.py) starts upstream's two workers (LM + drafter; DiT + decoder). Their
  peak is the sum (18.7 GB for 3 min); `/usr/bin/time` sees one worker only. core.child kills the whole process group
  on a cancel, so no worker outlives its run. Nothing stays loaded between runs: a cold start reads ~13 s from the T9,
  warm ~3 s (ponytail: resident workers under the residency manager if the load time matters).
- **The take is the raw PCM.** Upstream's `music.wav` is a loudness-gained (-16 LUFS), soft-clipped 24-bit copy;
  the take is `audio.f32` at 16 bits (peaks -1 to -4 dBFS, RMS about -19 dBFS), as the other song packs. A Retake
  rebuilds `audio.f32` from the take's WAV (`/ 32767`), so the kept start comes back sample for sample.
- **Retake state.** `<prefix><n>.state.zip` (state.npz: options, token state, latents; events.jsonl) beside the WAV,
  a few MB. Upstream's restore wants the PCM length to equal the saved cursor: a take whose WAV was edited cannot be
  retaken ("the take's sound does not match its Retake state").
- **Retake cut.** Upstream cuts on an even music-token frame: 0.08 s, rounded down. Bars keep whole line groups of
  the score (1-4 bars each), so the kept bars may be fewer than asked; the log says how many.
- **Length is the model's.** 30 s asked gave 29.2 s; it stops at its own end, a little early.
- **Its score ends with blank lines**: the checker (yue2 vendor/abc_tools.py, the same two-voice dialect) reads it
  stripped. A score it cannot read keeps no MIDI or MusicXML.
- **Seeds repeat** on the same weights, backend and precision: the same plan, score, tokens and PCM bytes.
- **Covers** read SheetSage2 through YuE2 Cover's child (envs/sheetsage): offered only where that env exists (not the
  Mac app). An ACE Music take's cover uses its own score and lyrics, no transcription.
- `transformers` prints "PyTorch was not found" on import in the mlx env: harmless (tokenizers only).
- Settings live in `~/.config/acemusic`; the child points XDG_CONFIG_HOME and XDG_DATA_HOME at its scratch folder and
  always passes `--models`.
- The `ace-music` extra drops mlx-dspark's `mlx-vlm>=0.8.1` (envs/mlx pyproject dependency-metadata) so the llm pack's
  mlx-vlm 0.7.12 stays; it runs on it. Upstream asks mlx>=0.32.5; 0.32.4 runs it.
