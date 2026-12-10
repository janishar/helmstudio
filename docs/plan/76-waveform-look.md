# Plan 76 · Waveform look: Wave or Bars

[← Plan index](../README.md)

Owner, 2026-12-10: "next releast better waveform not just laudness swichable in setting current vs the frequency
waveform"; 2026-12-11, after the first board (Loudness vs Frequency): "i dont like the wafe form", then, shown
Audacity's standard waveform: "current and audacity version only, audacity default". alpha.15 row 4. Plan and board
only (boards first): this doc, its index row, the release row, the board WaveformLook and the design system. No
service code.

**Status:** Planned, 2026-12-11. Board redrawn: [WaveformLook](../mock/WaveformLook.dc.html) W1-W5, to show the owner.
The Frequency (RGB band) look and its tokens `wave-low`, `wave-mid`, `wave-high` are dropped.

**Verdict.** One setting, Settings › Appearance › **Waveform**, two values: **Wave** (Audacity's look, the default) and
**Bars** (today's look). Kept on this device, as the theme is. Wave is the new default, so **every user's waveforms
change look on update** until they pick Bars. Wave draws, per pixel column, the slice's signed min to max in a darker
tone and −RMS to +RMS over it in a lighter tone, edge to edge, linear, centred on zero (manual:
https://manual.audacityteam.org/man/audacity_waveform.html). The data comes from today's decode (same 8 kHz, same 8 ms
buckets, same cache): each bucket keeps signed min, max and the sum of squares in place of max |x|, and Bars reads its
height from them. Nothing is stored server-side, so no backfill. No contract, service, Assistant or helm mcp change.
About **16.5 h**.

## 1. Today

| What | Where | Fact |
|---|---|---|
| Peaks | `web_service/lib/timeline-detail.ts:178-271` | made only in the browser (plan 23): `decodeAudioData` at 8 kHz (`PEAK_RATE`), level 0 = max \|x\| per 64 samples (`PEAK_BUCKET`, 8 ms) over all channels, each next level the max of two (`pyramid`); `peakAt(p, a, b)` reads the coarsest level with 4 buckets in the span; cached per take in memory, 2 decoders, 3 tries, takes over 20 min (`MAX_PEAK_S`) skipped. `followDetail` redraws (also on a theme change) |
| Real waveforms | `components/timeline/detail.tsx:175` (canvas `Waveform`, `t2` at 70%), `create/audio.tsx:110` (WavePlayer, 100 bars, played `a2`, rest `s5`), `:328` (Bars: variation cards, Repaint stage), `mixer/tracks.tsx:409` (ClipPill SVG, white bars, played 0.8, rest 0.42), `:752` (MiniWave, one `a1` path) | each reads `peaksOf` / `peakAt` (Create via `usePeaks`) |
| Fixed shapes | `magic/icons.tsx:122` `Wave` (Magic blocks), `assistant/media.tsx:262`, the `.wave` mask (`app/globals.css:996`) | one speech-like shape for every sound, not the audio |
| Settings | `components/settings.tsx:99-190` | Appearance holds only the theme radio group ("Theme · this device", next-themes in localStorage) |
| Device prefs | `lib/hydrated.ts` | `stored` (localStorage, never throws) and `useSyncExternalStore` hooks such as `useStoredFlag` |
| Per-user prefs | `contracts/openapi.yaml` | none: `User` has no prefs |

## 2. Design

### The setting

- Appearance, under Theme: a radio group "Waveform · this device", two cards in the theme cards' look, each painted in
  its look in `a2`: **Wave** (first, the default) and **Bars** (board W1). Applies at once.
- `stored` key `hs-wave` (`"bars"`, else Wave), read by `useWaveLook()` in `lib/hydrated.ts` (`useSyncExternalStore` on
  `storage` and a local event, so every mounted waveform redraws).
- Assistant and helm mcp: nothing; it is how this browser draws, with no API.

### The Wave look

- One column per device pixel (canvas) or per SVG unit at 1 unit a pixel; columns touch, no gaps, no rounding; linear
  amplitude; centred on the box's middle (zero). Top and bottom are the slice's own signed max and min, so they differ.
- Two shapes per waveform: min..max in the **peak tone**, then −RMS..+RMS over it in the **RMS tone**. Silence shows a
  1-pixel zero line.
- Tones from the waveform's own colour C (no new tokens): peak `color-mix(in srgb, C 60%, #000)`, RMS
  `color-mix(in srgb, C 70%, #fff)` (darker outside, lighter core in every theme, as Audacity). On the Mixer's coloured
  pill C is white: peak white at 50%, RMS at 92%. The part not played yet: the whole wave at 40% (Mixer 55%, as today).
- Drawn as two filled paths (SVG) or two `fillRect` passes (canvas), not a path per bar: cheaper than Bars at the same
  width.

### Data (`lib/timeline-detail.ts`)

- Same decode as today (8 kHz, all channels). Level 0 per 64-sample bucket (8 ms): signed **min**, **max** over the
  channels and **sum of x²** with its count; each next level the min of mins, max of maxes, sum of sums. Three
  `Float32Array`s a level in place of one: a 10 min song is 75,000 buckets, about 1.8 MB with its pyramid (today 0.6 MB).
- `waveAt(p, a, b)` returns `[min, max, rms]` over the span from the same level choice as `peakAt`; `peakAt` becomes
  `max(−min, max)` of it, so Bars draws exactly as today from the new data.
- Why 8 kHz is enough: one column covers at least one 8 ms bucket at every zoom we have; the 4 kHz low-pass of the
  resample trims a peak's tip a little, as it does for Bars today. Open point 4.
- Cached per take in memory as today; no server job, no backfill: an old take decodes on its first view, as now. Takes
  over 20 min stay skipped (no wave, as no bars today).

### Where it applies

| Where | Wave (board) |
|---|---|
| Create's stage player (WavePlayer) | width-many columns, `a2` tones; not played yet at 40%; the head as today (W2) |
| Variation cards and Repaint's stage (Bars) | `a2` tones; Repaint's dimmed outside part stays at 35%; kept ring `a2` (W3) |
| Timeline audio clips (canvas `Waveform`) | `t2` tones, alpha 0.7 as today |
| Mixer pill (StemWaveform) | stem colours kept; white tones; not played yet at 55% (W4) |
| Mixer Inspector (MiniWave) | `a1` tones |
| Magic audio blocks | today a fixed shape; made real with the Timeline's canvas `Waveform`, then both looks. Open point 3 |

Not changed: the `.wave` tiles, the Assistant's media card, Magic's sound strip mark and the level meters: marks, not
the audio. While the data loads a waveform shows nothing, as today.

### Board and design system (done in this plan)

- Board `docs/mock/WaveformLook.dc.html`: **W1** Settings › Appearance (Theme, then Waveform: Wave picked, Bars),
  **W2** Create player, **W3** take cards, **W4** Mixer clips (Vocals, Drums, Bass), each "Bars · today" beside
  "Wave · default", **W5** the same three in parchment.
- Design system: README "Waveform look" (the two tones, no tokens); SettingsSection, Variations, StemWaveform and Wave
  READMEs (marked not built). The band tokens are removed.

## 3. Work

### W1. Board and design system (≈ 3 h; done 2026-12-11)

As above. Owner looks at the board before W2.

### W2. The setting (≈ 1.5 h)

`useWaveLook` and `hs-wave` in `lib/hydrated.ts`; the Waveform group in `components/settings.tsx` `Appearance` (two
cards, the theme cards' classes, Wave first). Test: picking Bars stores it and a mounted waveform hears it; no key means
Wave.

### W3. Data (≈ 3 h)

`pyramid` keeps min, max and sum of squares; `waveAt`; `peakAt` from it. Tests (`web_service/tests/timeline-tools.test.ts`,
beside the pyramid tests): a sine's min ≈ −max and RMS ≈ max/√2; an offset signal gives min ≠ −max; `peakAt` equals
today's values on the existing cases.

### W4. Drawing (≈ 4.5 h)

One helper `drawWave(ctx | svg, cols, tones)` beside `waveAt`. WavePlayer and Bars 1.5 h (`usePeaks` returns the
columns); Timeline canvas 1 h; ClipPill and MiniWave 2 h. Tests: Wave draws two shapes with the two tones; Bars draws
as today.

### W5. Magic blocks' real waveform (≈ 2.5 h)

Magic's Sound, Music and Voice blocks draw the Timeline's canvas `Waveform` over their take (the fixed `Wave` while
loading or without a take), so they follow the look. Redraw the Magic board frames that show an audio block (boards
follow design changes).

### W6. Docs (≈ 0.5 h)

Design-system READMEs from "not built" to built, the release row, this plan's "Left open".

### W7. Gates and the real user test (≈ 1.5 h)

web_service `make test lint`; no contract change, so `make contracts-check` only to show it is clean. On dev, the owner
watching in the in-app browser: one song in Create (player and a card), the same take in the Mixer and on Magic, in
Wave; then Settings › Appearance › Bars: today's look everywhere.

## 4. Checks

- Bars draws exactly as today (same heights, colours, played split).
- Wave: top and bottom differ, the RMS core sits inside the min..max shape, columns touch, silence is a line.
- A theme change recolours both tones.
- Old takes: no job, no backfill; the first view decodes them. Two decoders at most, as today.

## 5. Open points (defaults)

1. Card labels "Wave" and "Bars". Default: as stated.
2. Per device or per user? Default: per device (localStorage, as the theme); per user needs an openapi prefs change.
3. Magic blocks: make them real (W5, 2.5 h) so the look reaches them? Default: yes, the release row names Magic.
4. Decode rate: keep 8 kHz (no extra cost) or 22.05 kHz for exact peak tips (2.75× the decode memory)? Default: 8 kHz.
5. Long takes: keep today's 20 min limit, nothing drawn past it. Default: as stated.
6. Wave is the default, so every user sees the new look on update. Default: as the owner decided ("audacity default").

## Total

W1 3 + W2 1.5 + W3 3 + W4 4.5 + W5 2.5 + W6 0.5 + W7 1.5 = **16.5 h**.
