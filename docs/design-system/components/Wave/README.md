# Wave

The sound mark (`wave`): one speech-like bar shape for every sound, not the real audio ("not exact but common in all audio", owner, 2026-11-25), on `s1` with a 1px `s5` border and `radius-field`; the bars are `s4`, tiled 120px wide.

- Used for an audio take's picture (card and tile) and under a source's trim bar.
- Playback is the browser's own `<audio controls>`, full width; video plays in native controls.

The consumer provides only the box size. No waveform data is drawn.

- **Sound strip** (API 1.115, plan 44, SoundAndDisable frame 1): a video block's own sound, an 18px `snd` band along the block's foot: the waveform in sky `#86cdea` and the level in mono ("0 dB", "−6 dB"); muted `snd mu` (grey wave, "muted"); the shot selected from it `snd on`. The waveform is the take's, drawn by the consumer.
