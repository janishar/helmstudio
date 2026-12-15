# Wave

The sound mark (`wave`): one speech-like bar shape for every sound, not the real audio ("not exact but common in all audio", owner, 2026-11-25), on `s1` with a 1px `s5` border and `radius-field`; the bars are `s4`, tiled 120px wide.

- Used for an audio take's picture (card and tile) and under a source's trim bar.
- Playback on Create's stage and in full screen is the stage player (WavePlayer: the waveform with its playhead, play, time, scrubber, Loop, sound), never the browser's bare `<audio controls>` bar (alpha.12 row 43); video plays in native controls.

The consumer provides only the box size. No waveform data is drawn.

- **Sound strip** (API 1.115, plan 44, SoundAndDisable frame 1): a video block's own sound, an 18px `blk .snd` button along the block's foot (the Shots lane 10px taller when a block has one): the 12px waveform in sky `#86cdea` (Wave with `currentColor`) and the level in mono ("0 dB", "−6 dB"); muted `snd mu` (grey `s5` wave, "muted", "muted · detached" when a tied Sound block holds its take); ringed `snd on` while the shot is selected. A click selects the shot, a right-click opens the Sound rows. The waveform is the take's, drawn by the consumer.

The mark stays the same in both waveform looks (plan 76, Wave and Bars): it is not the take's audio.

Zoom and follow in the stage player (plan 76 §6, WaveformLook W6, W7; not built): zoomed, a canvas of the visible span only, sections stretched with it; playing, the playhead stays centred and the waveform scrolls under it; the scrubber shows the visible span as an `a2` band at 18% behind its thumb; the zoom is TimelineTools' `tl-zf`.
