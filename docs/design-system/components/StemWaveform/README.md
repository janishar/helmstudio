> approved 2026-12-08, built in alpha.13 row 7

# StemWaveform

A stem's clip on the Mixer's tracks: a pill in the stem's colour with its real waveform as mirrored white bars (`mx-cl`; board docs/mock/MixerBoard.dc.html, MX1 Mixer page, MX2 Split stems, MX5 Automation, MX7 Parchment; the owner: "specilly the wave form").

## Anatomy

- **Pill** `mx-cl`: absolutely placed in its lane (`mx-lt`) by time, `top:4px; bottom:4px` (38px in the 46px lane `mx-ln`), 10px corners, `linear-gradient(90deg, --c1, --c2)` (the stem's two colours, set on the lane), `0 1px 3px rgba(0,0,0,.22)` shadow, opacity .94.
- **Bars**: one SVG the pill's width by 38, vertical lines centred on the mid line (mirrored up and down): 2px wide (`stroke-width 2`), 1.5px gap (a bar every 3.5px, the first at x 1.5), round caps (`stroke-linecap round`), at least 3px tall (a 1px line plus its two caps, so silence still shows a dot row). White: bars left of the playhead `rgba(255,255,255,.8)` (played), the rest `.42`.
- **Name** `b`: 11px 700 white at left 11px, `text-shadow 0 1px 2px rgba(0,0,0,.4)`. **Length** `em`: mono 600 9px white at 75%, right 8px.
- **Fades** `mx-fi in` / `mx-fi out`: a black 32% triangle over the head or tail, as wide as the fade.

## Peaks

The bars are the take's real peaks from `lib/timeline-detail.ts` (`peaksOf`, the Timeline's own cache): the audio decoded at 8 kHz, level 0 holds max |x| per 64 samples (8 ms), each next level the max of two. A bar covers 3.5px of time; its height is `peakAt(peaks, a, b)` (max over that span, from the coarsest level that still has four buckets in it) times 34px, floored at the 1px line. No peaks yet: the pill without bars; never fake bars in the app (the board's bars are drawn).

## Sizes

Lane 46px, pill 38px, bar pitch 3.5px. Narrower than 40px: name hidden, bars kept.

## States

- Rest; **selected** `sel`: `0 0 0 2px t1` ring plus a 6px black 24% grip at each end (trim handles).
- **Muted or not soloed**: the lane gets `mx-dim`, pills at opacity .3.
- **Splitting** `mx-skl`: a `t1` 6% pill pulsing (1.6 s) with grey bars, until the stems land (MX2).

## Themes

The pill keeps the stem's colours and white bars in every theme; parchment (MX7) changes only the track behind it (`s1`, lines `s3`). White on the stem gradients is 3:1 or more at the bar's 2px; the name is 700 with its shadow.
