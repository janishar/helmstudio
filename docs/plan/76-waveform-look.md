# Plan 76 · Waveform look: Wave or Bars

[← Plan index](../README.md)

Owner, 2026-12-10: "next releast better waveform not just laudness swichable in setting current vs the frequency
waveform"; 2026-12-11, after the first board (Loudness vs Frequency): "i dont like the wafe form", then, shown
Audacity's standard waveform: "current and audacity version only, audacity default". alpha.15 row 4. Plan and board
only (boards first): this doc, its index row, the release row, the board WaveformLook and the design system. No
service code.

**Status:** alpha.18 row 10 (owner, 2026-12-15: "move 1, 2, 3, 13, 14, 18, 19, 20, 22, 36  to alpha.18"); with zoom
and follow (§6, owner 2026-12-11); board W1-W7 approved (owner, 2026-12-16: "Approve, build it", all defaults as
written). **Built** on `feat/waveform-look` (W2-W6, W8-W10, web_service only; review fixes in): web make test lint
2449 passed, 1 failed (hosts-add, row 6, failing before this build), lint 0 errors; contracts-check clean; no contract
test touches the changed texts. Next: the real user test on dev and the merge. Decisions and gaps: "Left open" at the end.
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

## 6. Zoom and follow (owner, 2026-12-11; alpha.18 row 10)

Owner, 2026-12-11: zoom in Create's player and the full-screen viewer. Both show the same `WavePlayer`
(`components/create/audio.tsx:110`; the viewer at `components/media.tsx:438`), so one change covers both. About **7.5 h**
on top of §3.

### Design

- **Control**: TimelineTools' Zoom group `tl-zf` (− value +, Fit behind a rule), as the Timeline and the Mixer's player
  bar; no new component. It sits at the right end of the player's control row. The value is `×2`, `×8` …; Fit shows
  only when zoomed. Board W6 (Create) and W7 (viewer).
- **Input**: ⌘ / Ctrl + wheel and a trackpad pinch over the waveform zoom about the pointer; − / + and ⌘= / ⌘− (while
  the player has focus; the viewer always) zoom about the playhead; Fit and ⇧Z back to ×1. Plain sideways scroll
  (trackpad, shift + wheel) pans when zoomed.
- **Range**: ×1 (fit, today's view) to one 8 ms bucket a pixel column (`len / (0.008 × width)`, at least ×1). Each step
  ×1.25. Not stored: a new take opens at fit.
- **Drawing**: zoomed, the waveform is a canvas of the visible span only (a 10 min song at the deepest zoom is
  ~75,000 px wide, past canvas limits), inside a native sideways scroller with a spacer of the full width, as the
  Timeline's lanes. Wave: one column a device pixel from `waveAt`. Bars: 3 px bars, 2 px gaps, each from `peakAt` over
  its slice (more, thinner bars as it zooms; at fit 100 bars as today). Played split, cue colours and section
  markers keep their meaning; cues and sections are placed by the same time-to-x map, so they move and grow with the
  zoom.
- **Click to seek**: a click on the waveform seeks there (today it does nothing). Open point 9.
- **Follow**: zoomed and playing, the playhead stays at the centre and the waveform scrolls under it; near the start and
  end the view stops at the edge and the playhead moves. A manual pan stops following until the next play, seek or
  zoom. Paused: nothing scrolls.
- **Overview**: the scrubber under the waveform is the whole take; zoomed, it shows the visible span as an `a2` band
  at 18% behind its thumb (W6).

### Reuse

- `wheelZoom` and `zoomAbout` (`lib/timeline-tools.ts:402-412`, plan 23 §27.4): log steps, pointer-anchored zoom,
  pinch as a ctrlKey wheel.
- The wheel and Safari `gesturestart` / `gesturechange` listeners of `components/magic/lanes.tsx:304-347` (passive:
  false), moved into one hook `useWheelZoom(el, onZoom)` in `lib/timeline-tools.ts` that Magic's lanes and the player
  both call (no second copy).
- `waveAt` / `peakAt` and `drawWave` from W3 / W4.

### Work

#### W8. Zoom (≈ 3 h)

`useWheelZoom` (Magic's lanes switched to it); zoom state, range and the `tl-zf` group in `WavePlayer`; keys in the
viewer; the canvas of the visible span with its scroller; cues and sections on the shared time-to-x map; click to
seek; the scrubber's span band.

#### W9. Follow (≈ 1.5 h)

Centre the playhead while zoomed and playing (one `scrollLeft` per animation frame from `currentTime`, clamped at the
ends); a user's pan sets `follow = false`, play / seek / zoom set it back.

#### W10. Tests (≈ 1.5 h)

Unit (`web_service/tests/timeline-tools.test.ts`): the zoom range (fit ×1, the bucket limit, a 5 s take still ×1 at
least), the follow scroll (centred mid-take, clamped at both ends), the time-to-x map at a zoom. Component: − / + / Fit
change the value; a pinch zooms about the pointer (the time under it stays within half a pixel); Bars at fit still 100
bars.

#### W11. Board (≈ 1.5 h; done 2026-12-15)

WaveformLook W6 Create player zoomed (Wave and Bars, following while playing), W7 the full-screen viewer zoomed; the
TimelineTools README names the player as a user of `tl-zf`.

### Open points (defaults)

7. Zoom stored per take or per device? Default: neither; each take opens at fit.
8. Follow: a switch to turn it off? Default: no switch; a manual pan stops it until the next play, seek or zoom.
9. Click on the waveform seeks (new, also at fit)? Default: yes.
10. A minimap strip over the waveform? Default: no; the scrubber shows the visible span.
11. Variation cards, Repaint's stage, Timeline, Mixer and Magic: no new zoom here (the Timeline and Mixer have their
    own). Default: as stated.

## Total

W1 3 + W2 1.5 + W3 3 + W4 4.5 + W5 2.5 + W6 0.5 + W7 1.5 = 16.5 h, plus zoom and follow W8 3 + W9 1.5 + W10 1.5 +
W11 1.5 = 7.5 h: **24 h**. W7's real user test adds one case: zoom a song in Create and the viewer, play, watch it
follow.

## Left open (build, 2026-12-16)

Decisions taken in the build (owner: "decide yourself"):

- **Hook place.** `useWheelZoom` already lived in `components/timeline/tools.tsx` (the Timeline and the Mixer); Magic's
  lanes and the player now call that one, not a new copy in `lib/timeline-tools.ts`. Magic's lanes now also zoom on
  ⌥ + wheel, as the Timeline and the Mixer do.
- **Zoom group.** The player reuses `ZoomGroup` and `zoomItems` (Zoom out ⌘−, Zoom in ⌘=, Fit ⇧Z); `ZoomGroup` draws
  Fit only when its items have it. The value is `×1.3`, `×1.6` under ×2, then whole (`×2` … `×19`). The keys are bound
  while focus is in the player (the player takes focus on a click) and always in the viewer (`zoomKeys`).
- **Scale.** Wave scales as each place's Bars do: Create's player, the cards and Repaint, and the Mixer's Inspector to
  the take's (span's) loudest; the Timeline, Magic and the Mixer's pills linear to full scale.
- **Canvas tones.** The canvas gets its two tones from the token's hex (`waveTones`: 60% with black, 70% with white),
  the SVGs use `color-mix` as the board does.
- **Mixer pill.** A column a pixel, at most 4,000 columns a pill (a long clip at a deep zoom gets wider columns).
- **Magic blocks.** The real waveform starts at the lanes' time under the wave (the orb covers the take's first 40 px),
  drawn only over the lanes' virtual window (the screen and one each side, as the Timeline); a sound block with speed
  "fill" draws at its play rate (`rateOf`, held to 0.25-4). The fixed shape stays while loading and without a take. A
  dialogue shows its first line's take; a looped block shows the take once, then a flat line. The board redraw is
  MagicBoard.dc.html's 21 audio blocks in Wave; Magic.dc.html, AudioFades, MagicReferences and SoundAndDisable keep
  their old bars (they show the same blocks; redraw when those boards are next touched).
- **Canvas drawing** is two fillRect passes a waveform (no path strings); the SVGs (cards, Repaint, Mixer) use
  `wavePaths`, the pill's memoised on its peaks, look, in point, width and zoom.
- **Player zoom anchor**: the scroll the zoom keeps still is read from the scroller (kept in a ref as seen or set), not
  React state, so a fast pinch or a zoom out does not drift.
- **Zoomed Bars** are positioned 3 px bars every 5 px on the waveform's own grid, so they do not shimmer while panning.

Left open:

- The player's wheel zoom also fires on ⌥ + wheel (the shared `useWheelZoom`, as the Timeline and the Mixer); kept.
- A variation card in Wave shows an empty `s1` box while its take loads (Bars shows flat bars); cosmetic, kept.

- W7: the contract tests that touch changed texts (the caller runs them) and the real user test on dev.
- A pinch "within half a pixel" is tested on `zoomAbout` (unit), not through the DOM (jsdom has no scroll).
- `tests/components/hosts-add.test.tsx` fails on this branch before and after this build (row 6's Add a machine, not
  this plan).
