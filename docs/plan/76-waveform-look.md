# Plan 76 · Waveform look: Loudness or Frequency

[← Plan index](../README.md)

Owner, 2026-12-10: "next releast better waveform not just laudness swichable in setting current vs the frequency
waveform"; 2026-12-11: "parallely work on this Waveform look as a setting (loudness / frequency)". alpha.15 row 4.
Plan and board only (boards first): this doc, its index row, the release row, the board WaveformLook and the design
system. No service code.

**Status:** Planned, 2026-12-11. Board drawn: [WaveformLook](../mock/WaveformLook.dc.html) W1-W5, to show the owner.

**Verdict.** One setting, Settings › Appearance › **Waveform**: Loudness (today, the default) or Frequency. Kept on this
device, as the theme is. Frequency keeps every bar's height (the loudness) and colours it by the take's low, mid and high
bands, as DJ apps do (red, green, blue: three new tokens). The band data is made in the browser next to today's peaks,
in the same decoder and cache, only while Frequency is on. Nothing is stored, so old takes need no backfill: they draw
in Frequency the first time they are shown. No contract, service, Assistant or helm mcp change. About **23 h**.

## 1. Today

| What | Where | Fact |
|---|---|---|
| Peaks | `web_service/lib/timeline-detail.ts:178-271` | made only in the browser (plan 23 chose it, `docs/plan/23-timeline-tools.md:143-145, 288`): `decodeAudioData` in a mono 8 kHz `OfflineAudioContext`, a max-\|x\| pyramid (level 0 = 64 samples = 8 ms, each level the max of two), `peakAt(p, a, b)`; cached per take in memory, 2 decoders, 3 tries, takes over 20 min skipped. A redraw is heard by `followDetail` (also on a theme change) |
| Real waveforms | `components/timeline/detail.tsx:175` (canvas `Waveform`, `t2` at 70%), `create/audio.tsx:110` (WavePlayer, 100 bars, played `a2`), `:328` (Bars: variation cards, Repaint stage), `mixer/tracks.tsx:409` (ClipPill SVG, one white path per played/unplayed), `:752` (MiniWave, one `a1` path) | each reads `peaksOf` / `peakAt` (Create via `usePeaks`, keyed by url) |
| Fixed shapes | `magic/icons.tsx:122` `Wave` (Magic blocks, `magic/lanes.tsx:928, 1061`), `assistant/media.tsx:262`, the `.wave` mask (`app/globals.css:996`; Create's source and voice-try tiles) | one speech-like shape for every sound, not the audio |
| Settings | `components/settings.tsx:99-190`, `lib/settings-tabs.ts` | Appearance holds only the theme radio group ("Theme · this device", next-themes in localStorage) |
| Per-user prefs | `contracts/openapi.yaml` | none: `User` has no prefs; the only per-user server setting is Magic's `ask_above_gpu_minutes` |
| Device prefs | `lib/hydrated.ts` | `stored` (localStorage, never throws) and `useSyncExternalStore` hooks such as `useStoredFlag` |

## 2. Design

### The setting

- Appearance, under Theme: a second radio group "Waveform · this device", two cards in the theme cards' look, each
  painted in its look: **Loudness** (default) and **Frequency** (board W1). Applies at once.
- Kept on this device: `stored` key `hs-wave` (`"frequency"`, else Loudness), read by `useWaveLook()` in
  `lib/hydrated.ts` (`useSyncExternalStore`, subscribed to `storage` and to a local event so every waveform redraws on
  a change). Why not per user on the server: there is no prefs API (a contract change, studio code and an Assistant arg
  for a look), and the theme beside it is already per device. Open point 1.
- Assistant and helm mcp: nothing. It is a display choice of this browser with no API; the "features to Assistant and
  MCP" rule covers things you make or run, not how a screen looks.

### Band data (`lib/timeline-detail.ts`)

- `bandsOf(take, url, duration)`, the twin of `peaksOf`: same queue (2 decoders), tries and listeners; cached per take
  next to the peaks; asked only by a component in Frequency.
- Decode at **22.05 kHz** mono (8 kHz cuts everything above 4 kHz, so the highs would be empty), bucket **176 samples**
  (8 ms, as today), so zoom levels and `peakAt` keep their meaning (`PEAK_RATE`, `PEAK_BUCKET` per look).
- One pass over the samples with two JS biquads (low-pass 250 Hz, high-pass 2 kHz; mid = x − low − high): each bucket
  keeps max \|x\| (the peak, as today) and max \|band\| for low, mid and high; four pyramids built as today.
  `bandAt(b, a, b)` returns `[peak, low, mid, high]` over the span. About 0.1-0.2 s for a 10 min song.
- Memory while decoding: about 5.3 MB a minute of mono at 22.05 kHz (twice for a stereo file before mixing); Frequency
  is skipped over **12:30** (YuE2's longest song is 12:20), the take keeps its Loudness bars. Open point 3.
- Colour: shares squared, then normalised (the main band leads; plain shares give a grey mix), then
  `low·wave-low + mid·wave-mid + high·wave-high` in sRGB. One helper `waveColor(low, mid, high, el)` reads the three
  tokens from the element's theme (cached per theme). Height stays the loudness.

### Each waveform

| Where | Frequency (board) |
|---|---|
| Create's stage player (WavePlayer) | each bar's background is its band colour; not played yet at 40% (W2) |
| Variation cards and Repaint's stage (Bars) | band colour in place of `a2`; Repaint's dimmed outside part stays at 35% (W3) |
| Timeline audio clips (canvas) | `strokeStyle` per bar (one short path each); alpha 0.7 as today |
| Mixer pill (StemWaveform) | the pill's stem colours mixed 30% into near black; one path per bar with its colour, not played yet at 55%; the dark band values in every theme (W4, W5) |
| Mixer Inspector (MiniWave) | one path per bar with its colour |
| Magic audio blocks | today a fixed shape: they get the take's real waveform (the Timeline's canvas `Waveform`, both looks), then Frequency as above. Open point 2 |

Not changed: the `.wave` tiles (Create sources, voice tries), the Assistant's media card, Magic's sound strip mark and
the Mixer's level meters: they are marks, not the audio (design system Wave). While bands load, a waveform shows its
Loudness bars (no flash of nothing); where bands fail, it stays on Loudness.

### Board and design system (done in this plan)

- Board `docs/mock/WaveformLook.dc.html`: **W1** Settings › Appearance (Theme, then Waveform; Loudness picked), **W2**
  Create player, **W3** take card (Sound's variation cards), **W4** Mixer clips (Vocals, Drums, Bass), each Loudness
  (today, copied from CreateMusicSound and MixerBoard) beside Frequency, **W5** the same in parchment.
- Design system: tokens `wave-low` `#ff5d5d` / parchment `#c62828`, `wave-mid` `#8fe36a` / `#2e7d32`, `wave-high`
  `#5eb6ff` / `#1565c0` (tokens.json, README "Waveform bands"); StemWaveform, Variations, Wave and SettingsSection
  READMEs say the Frequency look (marked not built).

## 3. Work

### W1. Board and design system (≈ 3 h; done 2026-12-11)

As above. Owner looks at the board before W2.

### W2. The setting (≈ 2 h)

`useWaveLook` and the `hs-wave` key in `lib/hydrated.ts`; the Waveform radio group in `components/settings.tsx`
`Appearance` (two cards, the theme cards' classes); the three tokens in `app/globals.css` per theme. Test: picking
Frequency stores it and a mounted waveform hears it.

### W3. Band data (≈ 5 h)

`bandsOf`, the 22.05 kHz decode, the crossover pass, the band pyramids, `bandAt`, `waveColor`, the 12:30 limit, in
`lib/timeline-detail.ts`. Test (`web_service/tests/timeline-tools.test.ts`, beside the pyramid tests): synthetic 80 Hz, 1 kHz and 6 kHz sines come out
mostly low, mid and high; `bandAt`'s peak equals `peakAt`'s on the same samples; a take over 12:30 asks nothing.

### W4. Drawing (≈ 5.5 h)

WavePlayer and Bars (`usePeaks` returns bands in Frequency) 2 h; Timeline canvas 1.5 h; ClipPill and MiniWave 2 h.
Tests: each draws band colours in Frequency and today's colours in Loudness (snapshot of a few bars' styles).

### W5. Magic blocks' real waveform (≈ 4 h)

Magic's Sound, Music and Voice blocks draw the Timeline's canvas `Waveform` over their take (fixed `Wave` while
loading or without a take); then they follow the look. Redraw the Magic board frames that show an audio block
(Magic, SoundAndDisable 1) in both looks (boards follow design changes).

### W6. Docs (≈ 1 h)

Design-system READMEs from "not built" to built, the release row, this plan's "Left open".

### W7. Gates and the real user test (≈ 2.5 h)

web_service `make test lint`; no contract change, so `make contracts-check` only to show it is clean. On dev, the owner
watching in the in-app browser: Settings › Appearance › Frequency, then one song in Create (player and a card), the same
take in the Mixer and on Magic: the bass parts red, the voice green, the hats blue; back to Loudness: today's look.

## 4. Checks

- Loudness draws exactly as today (same peaks, same colours, no 22.05 kHz decode).
- Frequency: bar heights equal Loudness's; colours follow the bands; a theme change recolours.
- Old takes: no job, no backfill; the first view decodes them.
- A take over 12:30, offline or undecodable: Loudness bars (or none, as today).
- Two decoders at most, as today; a Gallery or board full of audio does not stall.

## 5. Open points (defaults)

1. Per device or per user? Default: per device (localStorage, as the theme); a server pref needs an openapi change.
2. Magic blocks: make them real (W5, 4 h) so the look reaches them? Default: yes, the release row names Magic.
3. Frequency limit: 12:30, longer takes stay Loudness. Default: as stated (20 min at 22.05 kHz is about 200 MB while
   decoding a stereo file).
4. Band colours red, green, blue (Serato-like) or Rekordbox's blue, amber, white? Default: red, green, blue.
5. Mixer pill in Frequency: darkened stem colours (W4)? Default: yes; the other choice is keeping the bright pill with
   white-edged bars, harder to read.
6. Crossovers 250 Hz and 2 kHz. Default: as stated.
7. The `.wave` tiles and the Assistant's card stay fixed marks. Default: yes (they are marks; making them real would
   decode every take in a list).

## Total

W1 3 + W2 2 + W3 5 + W4 5.5 + W5 4 + W6 1 + W7 2.5 = **23 h**.
