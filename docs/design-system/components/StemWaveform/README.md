> approved 2026-12-08, built in alpha.13 row 7

# StemWaveform

A stem's clip on the Mixer's tracks: a pill in the stem's colour with its real waveform as mirrored white bars (`mx-cl`; board docs/mock/MixerBoard.dc.html, MX1 Mixer page, MX2 Split stems, MX5 Automation, MX7 Parchment; the owner: "specilly the wave form").

## Anatomy

- **Pill** `mx-cl`: absolutely placed in its lane (`mx-lt`) by time, `top:4px; bottom:4px` (38px in the 46px lane `mx-ln`), 10px corners, `linear-gradient(90deg, --c1, --c2)` (the stem's two colours, set on the lane), `0 1px 3px rgba(0,0,0,.22)` shadow, opacity .94.
- **Bars**: one SVG the pill's width by 38, vertical lines centred on the mid line (mirrored up and down): 2px wide (`stroke-width 2`), 1.5px gap (a bar every 3.5px, the first at x 1.5), round caps (`stroke-linecap round`), at least 3px tall (a 1px line plus its two caps, so silence still shows a dot row). White: bars left of the playhead `rgba(255,255,255,.8)` (played), the rest `.42`.
- **No text** on the pill (owner, 2026-12-08: "remove text for the spectrogram"): the lane head names the track; the clip's name and times are its tooltip and aria-label.
- **Fades** `mx-fi in` / `mx-fi out`: a black 32% triangle over the head or tail, as wide as the fade.

## Peaks

The bars are the take's real peaks from `lib/timeline-detail.ts` (`peaksOf`, the Timeline's own cache): the audio decoded at 8 kHz, level 0 holds max |x| per 64 samples (8 ms), each next level the max of two. A bar covers 3.5px of time; its height is `peakAt(peaks, a, b)` (max over that span, from the coarsest level that still has four buckets in it) times 34px, floored at the 1px line. No peaks yet: the pill without bars; never fake bars in the app (the board's bars are drawn).

## Frequency look (plan 76, board WaveformLook W4, W5; not built)

With Settings › Appearance › Waveform on Frequency: the pill keeps its stem's two colours mixed 30% into near black
(`#0b0f0d`), and each bar is coloured by the take's bands at that span: `wave-low`, `wave-mid` and `wave-high` mixed by
their shares squared (the dark values in every theme, the pill being dark). Height, pitch and the played split stay; the
bars not played yet are at 55%. No band data yet: the Loudness bars.

## Sizes

Lane 46px, pill 38px, bar pitch 3.5px. Any width: bars only.

## States

- Rest; **selected** `sel`: `0 0 0 2px t1` ring plus a 6px black 24% grip at each end (trim handles).
- **Loop handle** `mx-lp` (selected only; MX3): a 14px black 30% circle with a white 10px ↻ (lucide Repeat), top 3px,
  right 10px (left of the trim grip), opacity .75, 1 on hover. Drag right: whole repeats back to back, up to the next
  clip; **ghosts** `mx-gh` (the pill's size, 1.5px dashed `t2`, 10px corners) show them while dragging. Same as the
  clip menu's Loop › (×2, ×4, ×8, To end).
- **Muted or not soloed**: the lane gets `mx-dim`, pills at opacity .3.
- **Splitting** `mx-skl`: a `t1` 6% pill pulsing (1.6 s) with grey bars, until the stems land (MX2).

## Themes

The pill keeps the stem's colours and white bars in every theme; parchment (MX7) changes only the track behind it (`s1`, lines `s3`). White on the stem gradients is 3:1 or more at the bar's 2px; no text on the pill.
