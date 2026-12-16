# Plan 85 · Mixer: record from a mic, stretch and pitch a clip, sidechain

[← Plan index](../README.md)

Owner, 2026-12-09: Mixer extras "add to backlog"; 2026-12-15: "move 1, 2, 3, 13, 14, 18, 19, 20, 22, 36 to
alpha.18" (row 9); 2026-12-16: "Mic, stretch, sidechain" (MIDI, virtual instruments and third-party plugins stay in
the backlog: not planned here). Boards first: this doc, its index row, the release row, the board
[MixerExtrasBoard](../mock/MixerExtrasBoard.dc.html) (XR1-XR12), [ContextMenus](../mock/ContextMenus.dc.html) frame 39
and the design system. No service code until the owner approves the frames.

**Status:** Built on feat/mixer-extras (2026-12-16; owner: "Approve, build it", all 14 defaults as written), review fixes in; gates green: touched contract tests 159 passed, full `make test` 989 passed, 118 skipped. Real user test next.

**Verdict.** Three Mixer features on plans 64-68's mix document. **Record**: arm a track (R on its head), press
Record (R): an optional one-bar count-in, then the browser's input is captured as lossless PCM, and on Stop it
uploads as a WAV take and lands as a clip at the point recording started (latency taken off); no contract change.
**Stretch and pitch**: a clip gets `stretch {ratio, semitones, formants}`; a **stretch version** (a hidden take, the
whole source take through Rubber Band) is rendered by the runner as a media job, and both the page and the render
play that version, so preview equals render sample for sample (the Timeline's fill-version pattern, plan 79). Until
it is ready the clip shows "Stretch 42%" and plays the original. **Sidechain**: a compressor gets a `key` (a track or
a group); the render uses ffmpeg's `sidechaincompress` (the same code as today's `acompressor`), the page an
AudioWorklet that ports that code, keyed from the source's pre-fader tap. About **86 h**.

## Corrections from the scout

| Assumed | Found |
|---|---|
| The Mac app is a WKWebView, needing a media-permission delegate | It is **Electron 45** (`desktop/src/main.ts`), Chromium inside. No `setPermissionRequestHandler` is set, so Electron grants every permission request; the shipped Info.plist carries Electron's generic `NSMicrophoneUsageDescription` ("This app needs access to the microphone"). Ad-hoc signed, no hardened runtime, so no `com.apple.security.device.audio-input` entitlement is needed today. macOS's own prompt (TCC) appears on the first capture. |
| ffmpeg's `rubberband` filter can stretch in the render | Only where ffmpeg was built with librubberband. The Docker runner's Debian trixie ffmpeg 7.1.6 has it (checked 2026-12-16 in `helmstudio/runner:dev`: `rubberband` and `sidechaincompress` listed); the Mac's runners use Homebrew's ffmpeg 9.0 (`runner_service/core/media.py` `shutil.which`), built **without** it (checked: `ffmpeg -filters` lists no `rubberband`). `atempo` (no pitch) and `asetrate` (pitch with length) exist everywhere but are not Rubber Band quality and cannot do pitch without length alone. |
| A stretch library is already in our deps | None in the runner's base deps (no numpy there); librosa (phase vocoder, lower quality) is only in the torch `revoice` extra, which the Docker runner lacks. |
| The web compressor can take a key | The engine's compressor is Tone's `Compressor` (Web Audio `DynamicsCompressorNode`, `lib/mixer-engine.ts` 1263): one input, no sidechain. Its law is already only an approximation of the render's `acompressor` (`autoMakeupUndo`, the knee offset). |
| ffmpeg needs a new filter for a key | `sidechaincompress` is built in (`af_sidechaincompress.c`, the same file and compressor function as `acompressor`; listed by Homebrew's and Debian's ffmpeg), same options: `[main][key]sidechaincompress=threshold:ratio:attack:release:makeup:knee:link:detection`. |
| Recording needs a new upload type | `POST /v1/studio/uploads` already takes `audio/wav` up to 300 MB and 600 s (1.159). But the web **optimises a WAV to AAC m4a** before upload (`lib/optimise.ts`); a recording must skip that to stay lossless. A 600 s 48 kHz stereo 24-bit WAV is 259 MB, under the cap. |
| MediaRecorder gives a usable file | Chromium records `audio/webm;codecs=opus` (lossy; webm is not an upload type). Capturing PCM with an AudioWorklet on a `MediaStreamAudioSourceNode` is lossless, the same in the browser and in Electron, and lets the page draw the input meter from the same samples. |
| A clip's length is `out − in` | `Clip.End()` (`api/mixer/doc.go`) and the engine's `clipEnd` are `at + out − in`; every overlap rule, crossfade, render `atrim` and player start reads them. A stretch makes the length `(out − in) × ratio`: one place in each (End and clipEnd) plus the render's and engine's source offsets. |
| R is taken | The Mixer's keys are Space, ⌘Z, ⌘G, S, B, Esc, ⌫ (`components/mixer/mixer.tsx` 856-883): R is free. ⌥ drag on a clip body is plan 66's Range; ⌥ drag on a clip **edge** is free. |
| Assistant needs new tools | No: stretch is a `clip` op field, the key a `compressor` op field (the catalog's MixOp copy). Recording uses the user's mic and stays theirs: no tool, no `press`. |

## 1. Record from a mic

- **Arm** (XR1): an `R` button on each lane head after M S (`mx-q r`, `bad` when armed); one armed track at a time
  (lane heads only: the console strip keeps S M A). Arm is page state per mix and device (`hs-mix-arm`), not in the document.
  Record with nothing armed arms a new track named "Mic" (`track_add`) first.
- **Record button** in the player bar after Play (a `bad` dot, R key). Right-click it: Input ›
  (the devices), Count-in › Off · 1 bar ✓ · 2 bars, Click (metronome while recording, off), Offset… .
- **Input** (Inspector, Track tab of an armed track; XR1): **Input** chip (device name ▾), **Level** meter (the
  LevelMeter, horizontal, from the captured samples, peak hold, clip light), **Count-in** segmented Off · 1 bar ·
  2 bars, **Monitor** toggle (hear the input through the track's strip; off by default: latency).
- **Count-in** (XR2): the playhead jumps back one bar (4 beats at the mix's bpm, 120 when absent) before the start;
  clicks play (accent on 1), a big beat number sits on the armed lane at the playhead, the record dot blinks. Space
  or Esc cancels; nothing is written.
- **Recording** (XR3): the other tracks play; a red clip (`rec-cl`) grows on the armed lane from the start with the
  live waveform and "● 0:14"; the time display turns `bad`. R or Space stops. At 600 s it stops by itself (the
  upload cap).
- **Landed** (XR4): Stop writes the samples as a 24-bit PCM WAV (mono when the input is mono), uploads it **as is**
  (no optimise step), completes, then one `edit_mix` `clip_add` at the start time (one undo). The clip shows
  "Saving 40%" while the bytes go; the take is titled "<track> <n>" ("Guitar 1"). If the span is taken on the armed
  track, the clip goes on a new track under it ("Guitar 2"), never over a clip.
- **Latency**: the clip is placed `outputLatency + baseLatency + the input track's latency` earlier (what the
  browser reports), plus the device's **Offset** (ms, default 0; a calibration knob, kept per device).
- **States** (XR5): **Mic blocked** (permission denied; Try again asks again; the Mac app: "Mic off in System
  Settings" with Open), **No mic** (no input device), **Needs HTTPS** (an insecure origin, e.g. a
  stack opened over plain http on the LAN: `navigator.mediaDevices` is missing), **Not saved** (upload failed: the
  clip stays red with Retry and Download WAV; the samples stay in memory until saved or the tab closes; leaving the
  page asks first).
- **Mac app** (phase 6): our own `NSMicrophoneUsageDescription` ("helmstudio records your mic in the Mixer.") via
  `plutil` in `desktop/Makefile`; `session.setPermissionRequestHandler` and `setPermissionCheckHandler` grant `media`
  (audio only) to the studio window's origin and deny the rest (today everything is granted);
  `systemPreferences.getMediaAccessStatus('microphone')` / `askForMediaAccess` before the first capture, and
  "Open" goes to System Settings › Privacy › Microphone (`x-apple.systempreferences:…Privacy_Microphone`) over the
  preload bridge.

## 2. Stretch and pitch one clip

- **Data**: `MixClip.stretch {ratio, semitones, formants}` (absent: none). `ratio` 0.5-2 (the clip's length ÷ its
  span's own), `semitones` −12..12 (0.01 steps), `formants` keep (true by default on a vocals stem or a voice take,
  else false). `in`/`out` stay in the **source** take's seconds; the clip's length on the mix is `(out − in) × ratio`;
  `End()` and `clipEnd` change, nothing else in the rules. `{ratio: 1, semitones: 0}` is dropped (= none).
- **Stretch version**: a take with `stretch_of: <source>` and `stretch: {ratio, semitones, formants}`, the **whole**
  source take processed (so trims never need a new render), FLAC 24-bit, hidden from the Gallery grid, counted in
  Storage under its source. The page and the render read the version from `in × ratio` to `out × ratio`.
- **Starting it**: an edit that sets or changes a clip's `stretch` starts a media job `stretch` after the commit
  when no ready or running version matches the key (idempotent on `(source, ratio, semitones, formants)`; another
  clip with the same key reuses it at once). `try_mix_edit` warns `Bass 1 renders a stretch (~4 s)`.
- **Runner**: media job kind `stretch`: ffmpeg decodes the take to 48 kHz float WAV, **pedalboard**
  `time_stretch(audio, sr, stretch_factor=1/ratio, pitch_shift_in_semitones, high_quality=True,
  preserve_formants=formants)` (Rubber Band Library v3, R3 engine; Spotify's maintained wrapper with macOS arm64,
  Linux and Windows wheels, numpy its only dependency), then `pedalboard.io.AudioFile` writes FLAC; progress by
  chunks. One new runner base dependency (pedalboard, GPL-3.0; licence noted, not a filter).
- **While it renders** (XR7): the clip already has its new length; a hatched band with "Stretch 42%" and × (Stop:
  the clip goes back to no stretch, one revision) covers it; play reads the original at 1× (cut at the new end).
  `render_mix` and Export answer 409 `Still stretching Bass 1.`. Failed: a `bad` "Stretch failed" badge, the reason on
  hover; menu Retry.
- **Done** (XR8): a badge on the clip "120% · +2 st" (`st-badge`); the Inspector's Clip tab shows Stretch "120 % ·
  +2.0 st".
- **Controls** (XR6): Clip menu **Stretch and pitch…** (and the Inspector row) opens a popup (`mx-pop`): Length knob
  (% and the new time "0:16.8"), Pitch knob (st), Formants switch, ↺ (Reset), Apply. **⌥ drag a clip edge** stretches
  (the length follows, the pitch kept; the cursor shows ↔ with %), released = one `clip` op. Snaps as edges do
  (MX11b).
- **Versions** (clip menu Stretch ›): Original (no stretch), the versions made of this source ("120% · +2 st ✓"),
  Delete unused… (as Slow-mo's: versions no clip in any mix plays; the source always stays). A source deleted takes
  its versions.
- **Regenerate** on a stretched clip: greyed "Reset stretch first" (a regenerated range must align with the source).

## 3. Sidechain

- **Data**: `MixCompressor.key` (optional): a track's or a group's id. Absent: the strip keys itself (today).
- **Tap**: the source's **pre-fader** point, the same as a pre send (after its inserts, before its fader, volume lane
  and pan), so a quiet or automated kick still ducks fully (Ableton's "Post FX" default). A muted or off source keys
  nothing (as its pre sends); solo does not silence a key (the source's chain runs for its key even when solo leaves it
  unheard).
- **Rules**: not itself (`Bass can't key itself.`); no loop through outputs and keys together (`That makes a loop: Drums
  keys Bass.`: a group keying a track inside it, two strips keying each other); deleting the source drops the key
  (one revision, summary `Bass key off (Kick deleted)`).
- **Render** (`api/mixer/render.go` `g.strip`): the source's pre tap `asplit` gains one output per key it feeds;
  the keyed strip's compressor becomes `[cur][key]sidechaincompress=` with the same options as today's
  `acompressor` (threshold, ratio, attack 3, release 250, makeup, knee 8, link maximum, detection peak). ffmpeg links
  labels by name, so strip order does not change; studio builds the source's chain even when solo leaves it out.
- **Page** (`lib/mixer-engine.ts`): a keyed compressor is an **AudioWorklet** (`keyed-comp`, two inputs: main and
  key) porting `af_sidechaincompress.c`'s `compressor()` (peak detection, link maximum, its knee, attack and release
  coefficients, makeup), so preview follows the render's law exactly (a null test against ffmpeg within −60 dB).
  It posts its gain reduction ~30 times a second to the existing `gr` meters. Unkeyed compressors stay as they are
  (open point 9).
- **UI** (XR9, XR10): the Comp popup gains a **Key** row: a chip "Kick ▾" (menu: Itself ✓, then tracks, then groups;
  the strip itself and loop makers greyed "Loop"); its GR bar shows the ducking. The strip's Comp LED row reads
  "Comp ← Kick"; the GR meter beside it. A keyed compressor's preset chips stay.

## 4. Contracts (API 1.174.0, or the next free at merge)

- `MixClip.stretch` (`MixStretch {ratio, semitones, formants}`), `MixCompressor.key` (`MixId`), `MixEffectSet`
  (compressor `key`, nullable), the `clip` op's `set.stretch` (null resets). Mix response `stretches[]`
  (`MixStretchState {take_id, ratio, semitones, formants, state: running | ready | failed, progress, version_id,
  error}`) for the clips' keys; `show_mix` returns it.
- Take: `stretch_of`, `stretch` (as `fill_of`/`fill`, 1.168); hidden from `GET /v1/studio/takes`.
- `POST /v1/studio/mixer/mixes/{mix_id}/stretch {clip}` (202: Retry after a failure, the Assistant's), `DELETE
  /v1/studio/takes/{take_id}/stretches?unused=true` (Delete unused).
- Messages: `cmd.media.job` kind `stretch` (one input, kind audio; `stretch {ratio, semitones, formants}`), its
  `evt.media.progress` / `evt.media.status` as other jobs. Studio migration (next free, 00101+): table
  `mix_stretches` (owner, source take, key, state, progress, version take, error; unique on owner + source + key).
- `contracts/README.md` Mixer: stretch, sidechain and record (the upload rule: a recording uploads its WAV as is);
  catalog MixOp copy; `tools/actions.json` ids below. `make contracts-check`, `make gen` in studio, pipelines, web,
  cli.

## 5. Right-click menu (shared menu; ContextMenus 39)

| Where | Items (new) | Ids |
|---|---|---|
| Lane head / strip | Arm to record (R) · Disarm | `strip.arm` |
| Record button | Input › (devices) · Count-in › Off, 1 bar, 2 bars · Click · Offset… | `mix.record.input.*`, `mix.record.count_in.*`, `mix.record.click`, `mix.record.offset` |
| Clip | Stretch and pitch… · Stretch › Original, versions, Delete unused… · (running) Stop stretch · (failed) Retry | `clip.stretch`, `clip.stretch.original`, `clip.stretch.version`, `clip.stretch.delete_unused`, `clip.stretch.stop`, `clip.stretch.retry` |
| Comp chip | Key › Itself, tracks, groups | `chip.key.*` |

The Assistant's `press` skips `strip.arm` and `mix.record.*` (the mic is the user's).

## 6. Assistant and helm mcp

No new tool. `edit_mix` / `try_mix_edit`: `clip {id, set: {stretch: {ratio, semitones, formants}}}` and
`compressor {track, set: {key: "t1"}}`; `show_mix` shows `stretch` on clips, `key` on compressors, `stretches[]`
states; summaries `Bass 1 stretch 120 % · +2 st`, `Bass compressor keyed by Kick`. helm mcp: a recording made
elsewhere goes in with `upload` then `clip_add`. The `mix_edit` card draws a stretch as the clip's new length with its
badge, a key as "Comp ← Kick". Done means a contract test stretches a clip (fake runner: the echo job writes a WAV of
the stretched length), keys a compressor and renders the mix, through the tools alone.

## 7. Tests

- Studio: stretch rules and End, key rules and loops, the version key reuse, render golden graphs (stretched input
  offsets, `sidechaincompress` with the split), a real-ffmpeg null test: a key equal to the main signal renders
  identical to today's `acompressor` (bit for bit).
- Runner: the `stretch` job (length within 1 ms of `ratio ×`, pitch of a 440 Hz sine +12 st → 880 Hz by FFT, mono
  and stereo, FLAC out, cancel).
- Web: `keyed-comp` worklet against a stored ffmpeg `sidechaincompress` output (−60 dB); record: WAV writer
  (24-bit, mono/stereo), latency placement, new-track fallback, states; stretch popup and ⌥ edge drag; menus.
- Desktop: the permission handler grants audio media to the studio origin only.
- Contract: `test_mixer_extras.py` (stretch + key + render through the tools), touched mixer tests; full `make test`
  once at the end.

## 8. Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Board (XR1-XR12, ContextMenus 39), design system, open points | 6 | |
| 1 | Contract: MixStretch, key, stretches, take fields, routes, media job kind, README, catalog, actions ids | 6 | |
| 2 | Studio: rules, End, key loops, versions table and job start/stop/retry, render (stretched inputs, `sidechaincompress`, solo-safe keys), 409s, tests | 18 | Every clip-length reader must use End |
| 3 | Runner: `stretch` media job on pedalboard, FLAC, progress, tests; pedalboard pinned in 14-dependencies | 6 | pedalboard's `preserve_formants` on the pinned version; Docker image size (+numpy) |
| 4 | Engine: version buffers and offsets, `keyed-comp` worklet (ffmpeg port) and parity test, key taps | 14 | Worklet CPU with many keyed strips |
| 5 | Page: record (capture worklet, meter, count-in, click, WAV, upload as is, latency, states, R key), stretch popup, ⌥ edge drag, states and badge, Key chip and GR, menus, Parchment, design system | 26 | Latency differs per device (Offset knob) |
| 6 | Mac app: usage text, permission handlers, TCC status and Open | 3 | Not testable on CI (manual check) |
| 7 | Assistant + helm mcp: card, contract e2e, touched contract tests, full `make test`, real user test | 7 | |
| | **Total** | **~86** | |

## Open points (each with my default)

1. **Stretch: version or live.** Rendered version, preview = render (the Timeline's fills) · live stretch in the
   browser (Signalsmith Stretch's WASM worklet) with the render running the same library (+16 h, a second engine,
   CPU per clip). Default **version**.
2. **Stretch library.** **pedalboard** (Rubber Band R3, maintained wheels, one dependency) · ffmpeg `rubberband`
   (missing on Homebrew's ffmpeg: the Mac's runners) · python-stretch (Signalsmith; smaller, newer). Default
   **pedalboard**.
3. **Stretch range.** 50-200 % length, ±12 st. Default those (the Timeline allows 25-400 % speed; Rubber Band holds
   up worse past 2×).
4. **Formants.** A switch, on by default for vocals stems and voice takes. Default yes.
5. **Fit to tempo** (stretch a clip to the mix's bpm from its own). Not in this row. Default backlog.
6. **Recording format.** 24-bit PCM WAV, uploaded as is (lossless, 259 MB at 600 s) · optimised to m4a like other
   uploads (smaller, lossy). Default **WAV as is**.
7. **Count-in.** 1 bar by default; Off and 2 bars in the menu; 4/4 assumed (the mix has no metre). Default 1 bar.
8. **Overlap on record.** A new track under the armed one when the span is taken · overwrite (trim) the old clips
   (DAW style, destructive). Default **new track**.
9. **Unkeyed compressors on the worklet too** (every compressor then matches the render exactly, not only keyed
   ones; +4 h, changes how existing mixes sound live). Default **no**, keyed only; backlog row.
10. **Key tap.** Pre-fader (a ghost kick still ducks) · post-fader (what you hear). Default **pre-fader**.
11. **Key sources.** Tracks and groups · plus FX buses. Default tracks and groups.
12. **Key filter** (a high-pass on the key, "listen to key"). Not in this row. Default backlog.
13. **Monitor.** Off by default (input latency); a toggle per armed track. Default off.
14. **Mac app permissions.** Grant only `media` (audio) to the studio window and deny the rest (today Electron
    grants all). Default yes.

## Built (2026-12-16)

Commits 1d22b6b5 (contracts, API 1.174.0), 0b3a6792 (delete_take unused_stretches), 2a08dd1c (Mac app), 7be3163e (helm
mcp), 3a90e7d2 (runner), 644fb9c6 (studio), dbba083d (web), 543a5102 (contract test).

- **Contracts**: as section 4, plus `MixStretchStart`, `MixStretchState.job_id` (Stop cancels through the existing
  media-job cancel), hosts `media.stretch`, catalog `delete_take.unused_stretches`, actions ids `clip.stretch*` and
  `chip.key.*` (not `strip.arm` or `mix.record.*`). The key is on the compressor op's set, not `MixEffectSet` (that is
  the FX buses').
- **Formant check**: pedalboard 0.9.26 (latest; cp314 wheels for macOS arm64 and Linux) has `time_stretch(...,
  preserve_formants=True)` (on by default); 4 s stereo in 0.2 s, length exact, 440 Hz +12 st → 880 Hz. Pinned in the
  runner's base (and envs code, mlx); docs/plan/14-dependencies.md. Plan kept.
- **Runner**: media job `stretch`: ffmpeg decode to 48 kHz float, `time_stretch(stretch_factor = 1/ratio, ...)`, cut or
  padded to round(n × ratio), FLAC 24-bit; progress 3 steps (decode, stretch, write), not by chunks (one call over the
  whole take; Rubber Band's offline call has no chunks).
- **Studio**: no `mix_stretches` table: a stretch is a `media_jobs` row (kind stretch, column `stretch`) and the version
  take carries `takes.stretch {of, ratio, semitones, formants}` (migration 00101), hidden from the Gallery, deleted with
  its source. Clip edges compare within 0.9 ms (a stretched end is off the ms grid). Formants default: a vocals stem or
  a `voice` take (the class every unclassed upload has). Split keeps the halves within 0.5 ms. Cancelled → "Stopped";
  a deleted version → "Stretch deleted"; the next write or Retry makes it again. Sidechain null test against
  `acompressor`: bit for bit (0 LSB, 2 s stereo, Homebrew ffmpeg).
- **Web**: record (capture worklet on the mix's audio context, 24-bit WAV uploaded as is, latency and Offset, new track
  when taken, states), stretch popup, ⌥ edge drag, bands and badges, Key chip, `keyed-comp` worklet (ffmpeg port: −149 dB
  against a stored ffmpeg `sidechaincompress` render), menus. Deviations: the Stretch › submenu shares `clip.stretch`
  (press picks a version by its label); the strip's Comp row reads "Kick" ("Comp ← Kick" on hover); the running and
  failed clip menus are ContextMenus 39's short ones; the Input block sits after the track rows; Delete unused… asks
  first; the mix_edit card draws stretch and key on the Mixer page (as Magic's cards), the chat card keeps its text rows.
- **Mac app**: our usage text, permissions: the studio origin gets media (audio only), plus clipboard read/write and
  fullscreen, which the page uses (deviation from "deny the rest": denying them would break Copy, Paste and
  fullscreen); everything else and every other origin denied. `helmDesktop.micAccess()` (TCC, asks once) and
  `openMicSettings()`.
- **Assistant and helm mcp**: stretch and key on the existing ops; helm mcp instructions; `delete_take unused_stretches`.

Gates: studio 647 passed, 1 skipped; runner 821 passed, 103 skipped, 1 failed (test_unlimited_svg needs the torch
extras, not in that venv; unrelated); web 2481 passed; desktop 71 passed; cli all passed but TestMCPManageHosts, which
fails at HEAD before this row too (plan 83's fixture: `port:22`); pipelines 212 passed; lint green everywhere;
`make contracts-check` green.

**Review fixes** (1b757998, 7405bb39): one mic open at a time (a late capture closed); Stop flushes the worklet's
last partial chunk; the popup keeps a ⌥-dragged ratio exact (sent only when Length is touched); a key behind a muted
group keys nothing on the page too; a stretch that shortens a clip drops fades longer than it (as a trim); a version's
channels at most 2.

**Left open**: the real user test in the
browser and the Mac app (worklets from Blob URLs, mic permission, latency, Monitor routing); keyed-worklet CPU with many
keyed strips unmeasured; a submenu id for Stretch › (contract follow-up); a failed auto-started stretch is tried again
on every write that keeps its key; Docker runner image not rebuilt (pedalboard + numpy, about 5 MB + numpy).
