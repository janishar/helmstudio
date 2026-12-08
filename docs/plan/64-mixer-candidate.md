# Plan 64 · Mixer (candidate)

**Scheduled for alpha.13 row 7** (owner, 2026-12-08: "plan our mixer for the next alpha"). Board approved (owner, 2026-12-08: "approve the mixer board"): docs/mock/MixerBoard.dc.html, the milimomusic-style look (stem-coloured clips with mirrored white waveforms, card strips, knob arcs, segmented meters, master with spectrum), dark and Parchment. Open points next, one at a time, when alpha.13 starts.

Candidate, not scheduled. Owner, 2026-12-08: "i want to add mixer new feature like magic - from
https://github.com/mainza-ai/milimomusic help me know the feasiblity we will port the ui as it it with our light theme
changes". Evaluation only; nothing built.

**Verdict: feasible.** The UI port is small (about 1,000–1,500 lines); the work is the audio engine, the offline render
and stems, and about 60% of that plumbing already exists (Magic's doc store, Timeline gain path and ffmpeg mix,
waveforms, htdemucs, the music packs). About 190 h.

## What milimomusic is

[milimomusic](https://github.com/mainza-ai/milimomusic): AI music generation plus a web DAW (Listen, Arrange, Piano
Roll, Notation, Mix, Lyrics), stem split, mastering and a video studio. React 19 + Vite + Tailwind 3 + raw Web Audio;
FastAPI backend. Created 2026-01-21, last push 2026-12-01, 26 stars, one author.

The part wanted is the **Mix** mode: `frontend/src/components/workspace/MultitrackMixer.tsx` (405 lines): channel strips
(fader, pan knob, mute, solo, automation toggle, LED peak meters), master strip (spectrum, LUFS), A/B original vs
mastered, a "Reference Master" button (-14 LUFS). Screenshot: `assets/screenshots/console-mixer.png`.

## Licence

| Part | Licence | Verdict |
|---|---|---|
| Platform code (UI, mixer, knob, spectrum, automation.ts) | Apache-2.0 (LICENSE full text; GitHub shows "Other" only for the custom copyright line) | **Allowed.** We take the design only and write our own code, so nothing to credit (owner, 2026-12-08: "why mention the repo its aphache i dont need so"); a credit is needed only if code is copied word for word |
| Matchering (`backend/app/transcription/mastering.py`) | GPL-3.0 | **Do not take.** Use ffmpeg `loudnorm` / pyloudnorm |
| MuScriptor weights, MelBand-Roformer checkpoints | CC BY-NC 4.0 | Not needed; if a separator is picked, it goes through the pack licence screen |
| `backend/data/caption-library` | none stated | Leave out |
| Logos, artwork, brand assets | unclear | Do not copy |

## Corrections from the scout

| Claim | Correction |
|---|---|
| "Port the UI as is" | Layout yes, code no: colours are hard-coded (`bg-[#f5f5f7] dark:bg-[#0d0f15]`, teal gradients), none map to our `data-theme` tokens; it is a prop-fed view of a 131 KB `SessionWorkspace.tsx` that owns the audio graph and state |
| "Light theme already done" | They have a light mode, but it is not Parchment; every class is remapped to `--s1..s5`, `--t1/--t2`, `--a1/--a2`, `--ln`, `--ok/--warn/--bad` (`web_service/styles/tokens.css`) |
| Their mix exports | It does not: mastering runs on the generated track, not the fader mix. We need our own mixdown |
| Their effects | Gain, pan, mute, solo only (plus a server-side vocal rack). No EQ, compressor, reverb, sends |
| Stems need a new model | htdemucs already runs in the revoice pack (4 stems; revoice uses vocals vs rest only) |
| Tailwind | Theirs is 3.4 config; ours is Tailwind 4 theme vars. Class names mostly carry, tokens do not |
| Their helper texts ("Multitrack gain staging…") | Dropped (fewest-words rule) |

## How it maps onto helmstudio

| Option | What | Verdict |
|---|---|---|
| A · Mix view in the Timeline | Pan, solo, effects, master on the Timeline doc; export exists | Lean, but crowds the Timeline doc and is not "like Magic" |
| **B · Mixer page next to Magic** | Own sessions, ops, revisions; sends a mixed take or stems to Timeline or a Magic music block | **Recommended** (what was asked) |
| C · Magic lane mode | Mixer as a view of a board's sound lanes | Ties mixing to boards; music made outside Magic has no home |

### Reuse

| Need | Have |
|---|---|
| Doc, revisions, undo, snapshots, RLS, named ops with dry run | `studio_service/migrations/00058_magic_boards.sql`, `00059_magic_snapshots.sql`, `api/magic/ops.go`, `rules.go` |
| Gain, mute, fades, ducking model | `web_service/lib/timeline.ts` (track and clip `gain_db`, `fade_in/out`, `DUCK_DB`, `MAX_AUDIO_TRACKS = 8`) |
| Live gain path | `web_service/lib/timeline-preview.ts` (AudioContext, GainNode per element) |
| Waveforms | `lib/timeline-detail.ts` `peaksOf`, `Waveform` in `components/timeline/detail.tsx` |
| Song sections | `AudioInfo.sections`, markers in `components/create/audio.tsx` |
| Offline mix | `studio_service/api/timeline/export.go` (ffmpeg `filter_complex`, `volume=eval=frame` via `duckExpr`, `amix normalize=0`), `bake.go` (media job → take) |
| Audio download | MP3/WAV media job (API 1.131) |
| Stems | htdemucs in `runner_service/packs/revoice` |
| Music to mix | `packs/ace_step` (text2music, repaint, cover, extract, lego), `minimax_music3`, `stable_audio_3`, `mmaudio`, voice packs |

### Gaps

1. Stems workflow and grouping (take field `stem_of` plus `role`).
2. Pan (live `StereoPannerNode`; offline ffmpeg `pan`) and solo (client; mutes on export).
3. Small fixed effect set per channel: EQ (3-band), compressor, reverb send; each with a defined ffmpeg match.
4. One aux bus (reverb) plus master; more buses later if asked.
5. Volume and pan automation (milimo's `automation.ts` shape; live `linearRampToValueAtTime`, offline eval expression like `duckExpr`).
6. Master: gain, `alimiter`, two-pass `loudnorm` to a LUFS target (replaces Matchering).
7. Meters: `AnalyserNode` per channel and master.
8. Engine: decoded `AudioBufferSourceNode`s (sample-accurate) in a new `lib/mixer-engine.ts`; the per-element sync drifts on long songs.
9. Render: a `mix` media job (Go, ffmpeg) → audio take (class music).

## Port approach

- **Rewrite on our stack, copy the layout.** Next/React 19 + design-system tokens; write our own code for every
  part (knob, meters, spectrum, automation), nothing copied word for word. Their audio graph
  stays behind: we copy the idea, not `SessionWorkspace.tsx`.
- **Board first:** `docs/mock/MixerBoard.dc.html` in Parchment: page, channel strip, master, effects chip popups,
  stems split, empty and loading states, right-click menus (channel, stem, clip). Owner approves before code.
- **Design system:** fader, knob, meter, channel strip, spectrum added to the artifact and `docs/design-system/`.
- **One screen, no page scroll:** strips scroll sideways in their own pane; effects open as chip popups.

## Services

| Service | Change |
|---|---|
| studio_service (Go) | `mixer_sessions`, `mixer_session_revisions` (copy of 00058/00059); `api/mixer/` ops, rules, render (from `api/magic`, `api/timeline/export.go`); `mix` media job. No new service (Go-first met) |
| runner_service | `split` workflow in the revoice pack (htdemucs). New pack only if the owner picks another separator |
| web_service | `components/mixer/`, `lib/mixer.ts` (doc, rules), `lib/mixer-engine.ts` (Web Audio); entries "Open in Mixer" on a music take, a Magic music block, a Timeline audio clip |

## Contracts

- `openapi.yaml`: `MixerDoc` (channels, buses, master, automation), ops, render plan, `/v1/studio/mixer/...`
  (list, create, get, try, edit, revisions, restore, render).
- `messages/`: media job kind `mix`.
- Take fields `stem_of`, `stem_role`; the `split` workflow in the registry if new standard fields are needed.
- `make contracts-check`, then services.

## Assistant and helm mcp

The whole Mixer runs from the Assistant and helm mcp, not only the page (owner, 2026-12-08: "make sure entire thing
can run via our assitant and mcp"): every action a user can take on the page has a tool or an op, built in the same phase
as its UI, never left to a last phase.

- Tools (surfaces assistant and mcp, served by studio): `list_mixes`, `create_mix`, `show_mix` (tracks, clips, strips,
  effects, automation, master, revision), `try_mix_edit` and `edit_mix` (base_revision; ops: add/move/trim/remove clip,
  add/remove/rename track, set gain, pan, mute, solo, eq, compressor, reverb send, automation points, master target and
  limiter, sections), `mix_frame` (levels and loudness at a time, like board_frame), `split_stems`, `regenerate_part`
  (a stem through ACE-Step Repaint or Cover), `render_mix` (mix, stems or master; LUFS target) with `wait_run`,
  `send_to_timeline`, `mix_revisions` and `restore_mix`, `delete_mix` (destructive, confirm).
- The Assistant also presses every menu item on the page (contracts/tools/actions.json: mix.*, strip.*, clip.*, master.*).
- Done means: a contract test drives a full mix (create, add takes, split stems, set levels and effects, automate, render,
  send to Timeline) through the tools alone, and helm mcp's tools/list carries them.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Board, design-system parts, owner approval | 16 | Rework if the "as is" look fights Parchment |
| 1 | Contract: doc, ops, endpoints, `mix` job, stem fields | 12 | |
| 2 | Store and ops (tables, ops, rules, revisions, RLS, tests) | 28 | Low: copy of Magic |
| 3 | Page UI: strips, fader, knob, meters, master, menus | 36 | |
| 4 | Live engine: buffers, gain, pan, solo, effects, bus, meters, automation | 36 | Sync with long songs; CPU with 8+ strips |
| 5 | Offline render (Go, ffmpeg) → take; Send to Timeline / Magic | 28 | Preview vs export not sounding alike |
| 6 | Stems: htdemucs `split` workflow, grouping, "Split" entry | 16 | htdemucs quality below Roformer |
| 7 | Assistant + helm mcp end-to-end contract test (each earlier phase ships its own tools), release row, full `make test` | 16 | |
| | **Total** | **~190** | |

Top risks: preview/export mismatch (keep effects few, each with a tested ffmpeg twin); single-author upstream that churns
(pin the commit, no sync); GPL leakage (no Matchering anywhere); scope creep toward a full DAW (no piano roll, notation,
MIDI in this plan).

## Open points

1. **Placement.** A Timeline view · **B own page next to Magic** · C Magic lane mode. Default **B**.
2. **Separator.** **htdemucs (installed, 4 stems)** · BS-Roformer 6 stems (new pack, checkpoint licences vary). Default
   htdemucs now; a comparison table if better stems are wanted.
3. **Effects per channel.** None · **EQ 3-band, compressor, reverb send** · plugin chain. Default the fixed three.
4. **Mastering.** **ffmpeg loudnorm + limiter, LUFS chips (-14, -16, -9)** · reference matching (needs a non-GPL
   library, owner pick). Default loudnorm.
5. **A/B audition.** **Mix vs mastered** · drop. Default keep.
6. **Automation.** **Volume and pan** · volume only · none. Default volume and pan.
7. **Track count.** 8 like Timeline · **16** · unlimited. Default 16.
8. **Output.** **One mixed take** · stems on Timeline tracks · both. Default mixed take, stems as a second action.
9. **How much to copy.** Decided (owner, 2026-12-08): design only, our own code, no credit needed.
10. **Release.** alpha.13 rows · later. Default: a release row only once the owner says build.

## Decided by the owner (2026-12-08)

1. Placement: own page next to Magic.
2. Stems: both, picked per split: htdemucs (4 stems, installed) by default, BS-Roformer (6 stems) as an option once its
   pack is added (research its checkpoints and licences first; the owner picks the model).
3. Effects per channel: EQ 3-band, compressor, reverb send, **plus delay and limiter** (each with a matching ffmpeg
   filter for the export).
4. Mastering: ffmpeg loudnorm + true-peak limiter with LUFS chips (−14, −16, −9), **plus matching a reference track**
   (needs a non-GPL library: research and compare, the owner picks; Matchering stays out).
5. A/B: Mix vs Master.
6. Automation: volume, pan **and the effect sends** (reverb, delay).
7. Tracks: 16 per mix.
8. Output: one mixed (and mastered) take; Send stems to Timeline as a second action.
9. Copy: design only, our own code.

10. 6-stem model (owner, 2026-12-08): BS-Roformer-SW, run with our own code on the runner's torch (~0.7 GB to the T9,
    linked into ~/GenAI/models; `rotary-embedding-torch` added); htdemucs stays the default. The download waits for the
    build and the owner's OK at that time.
11. Reference mastering (owner, 2026-12-08): our own matcher (tone curve clamped ±9 dB with a strength slider, width,
    loudness) rendered by ffmpeg (firequalizer, stereotools, loudnorm two-pass, alimiter −1 dBTP).

Board additions for 3, 4 and 6 are drawn (39265a4b). 

## Built

Phases 1 and 2 (2026-12-08, branch feat/mixer-store; alpha.13 row 7). API 1.148: `/v1/studio/mixer/mixes` (list,
create empty, from audio takes or a document, get, rename, delete, edits with dry run, revisions, undo, redo,
restore), `MixDoc` and 23 ops (contracts/README.md, Mixer); studio `api/mixer`, migration 00088; tools list_mixes,
create_mix, show_mix, try_mix_edit, edit_mix, mix_revisions, restore_mix, delete_mix, rename_mix (assistant and mcp); the
`mixer` screen's actions and menu ids in tools/actions.json. Decisions taken while building:

- Times are seconds (kept to the ms), not frames: a mix has no fps.
- Effects are absent (no chip value) or set with `on` (Bypass); an op's `set` merges over what is there, null is
  Reset. Defaults: EQ 0 dB at 120 Hz, 1.2 kHz, 8 kHz; compressor -18 dB 3:1; reverb send -18 dB; delay 1/8, 35 %,
  20 %; limiter -1 dB 50 ms; a new mix's master -14 LUFS with its limiter on.
- One reverb bus: its room (`reverb_kind` room, hall, plate) is the mix's, set with the `mix` op with `bpm`.
- Automation lanes are set whole (`automation` op); the delay lane automates the delay's mix.
- Clips are audio takes only (a video's sound waits for a Detach-like step); a clip's out within its take is a 422.
- Undo and redo routes added (the board's ↶ ↷); snapshots left out (Versions lists revisions).
- The Assistant's edit_mix and restore_mix ask with a new card `mix_edit` (MX8), delete_mix with `delete`;
  create_mix needs no card. The card's look on the page comes with phase 3.
- No fixture replay with the web yet: `lib/mixer.ts` (phase 3) adds `fixtures/mixer/edits.json` as Magic's.
- No design-system change: nothing on screen changed in these phases.

Phase 5 (2026-12-08, branch feat/mixer-render; alpha.13 row 7). API 1.149: `POST …/mixes/{mix_id}/render` (mix,
master, stems, send) as a media job of kind `mix`, `GET …/mixes/{mix_id}/frame`; studio `api/mixer/render.go`
(BuildRender, golden and real-ffmpeg tests) and `frame.go`; the runner's `mix` job and `core/mixmatch.py`; tools
render_mix, send_mix_to_timeline, mix_frame (contracts/README.md, Mixer: render). Decisions taken while building:

- One route, four modes; `send` is a stems render whose success makes the sequence (no second route).
  send_mix_to_timeline is its own tool: send_to_timeline is the board's, with its `send` card and bakes.
- mix = the audible tracks, the reverb bus and the master fader; master = mix, then reference match, the loudness
  gain, the master's limiter and a last limiter at -1 dB. Solo applies to mix and master, not to stems or send.
- Loudness: loudnorm measures (pass 1), then a plain gain to the target and the limiters hold the peaks (pass 2):
  the gain loudnorm's linear mode would apply, never its dynamic fallback, so the web engine can play the same thing.
  A hot target (-9) can land up to about 1 LU under after the limiter.
- The reference match runs in the runner, not Go: studio holds no audio or ffmpeg, and a round trip of the band
  levels through studio would need a second job. No numpy either (the runner's base env has none): ffmpeg measures
  30 band-passes; the curve is a few lines of Python. The whole file is measured, not its loudest 30 s.
- render_mix waits by itself over helm mcp when given `out` (as export_timeline): wait_run reads runs, not media jobs.
  render_mix and send_mix_to_timeline have no card (ffmpeg only, nothing lost), as export_timeline.
- mix_frame estimates loudness from each take's measured loudness (Take facts) plus its level: no effects, no pan
  law; null where a take was never measured.
- Outputs are 48 kHz 16-bit stereo WAV (the runner's allowed codecs); a mono take is upmixed as ffmpeg does (-3 dB
  each side).
- Not built here: Send to Magic, split_stems and regenerate_part (phase 6), the 6-stem option (waits for the owner).

Phase 6, stems (2026-12-08, branch feat/mixer-stems from feat/mixer-store; API 1.150; contracts/README.md, Stems).
`POST /v1/studio/takes/{take_id}/stems {model}` runs workflow `split` (htdemucs, 4 stems) or `split-6`
(BS-Roformer-SW, 6) of a new `stems` pack (runtime native, a child process on the runner's venv like Revoice); each
output is a take tagged `audio.stem`, filed by studio with `stem_of` (the source take) as a music take titled
`<song> · <Stem>`; tool `split_stems` (assistant and mcp). Decisions:

- A pack of its own (`stems`), not a stage of Revoice: Revoice's variant needs its 3 GB of speaker and voice models
  to be present; the stems pack's variants are the two separators. htdemucs reads the folder Revoice reads
  (`~/GenAI/models/htdemucs`), so nothing new is downloaded for 4 stems.
- BS-Roformer-SW runs on our own model code (`packs/stems/child/roformer.py`, from the paper and the checkpoint's
  layout: the state dict loads by name; strict by name, the rotary tables rebuilt). Built from the published config
  it has 174,656,500 weights (698.6 MB in float32 against the checkpoint's 699.4 MB), its self-check (shapes, a
  state dict round trip, the overlap-add) passes; the real weights have not been loaded (not downloaded).
- `rotary-embedding-torch` 0.9.2 joins the runner's `revoice` extra (one sync line for the Mac app; demucs is
  there already); plan 14 row.
- The stem tag rides on the output: `evt.run.output` `audio.stem` (the runner's Audio value `stem`); studio keeps it
  only on a split workflow's output and adds `stem_of` itself (the run's source take). No migration: `takes.audio`
  holds both.
- A run may now have 6 output nodes (was 4: a split's 6 stems are one stage's outputs); check_graph, runner, studio
  and web move together.
- Stems are sound class `music`; a split workflow is never listed nor offered (as Revoice's and Upscale's); a stem is
  not split again (422 `Already a stem`).
- The Mixer side: `MixTake.stem` and `stem_of`; `create_mix` names a stem's track by its part with `stem` set; the
  page groups tracks whose takes share `stem_of` (MX2's "grouped under the source take"). No MixDoc field was
  needed: the grouping is read from the takes.
- No card for `split_stems` (seconds to minutes of GPU, nothing lost), as `find_speakers`.
- Not measured: time and peak of either model on this pack (`peak_gb` "4" is a placeholder, as the pack's comment
  says); measure once the owner OKs the download.

**Waiting for the owner's OK: the BS-Roformer-SW download (~0.7 GB)**, to the T9 and linked into the models folder:

```sh
hf download enerjazzer/BS-ROFO-SW-Fixed BS-Rofo-SW-Fixed.ckpt BS-Rofo-SW-Fixed.yaml \
  --revision a443a2985534b3bc815ef54a5d446c6a0390f974 --local-dir "/Volumes/ALI T9/models/BS-Roformer-SW" \
  && ln -s "/Volumes/ALI T9/models/BS-Roformer-SW" ~/GenAI/models/BS-Roformer-SW
```

(or Models › Stems › BS-Roformer-SW › Download, which asks to accept its licence note: unknown, a mirror). The
runner then needs `uv sync --extra torch --extra revoice --extra seedvr2` once for rotary-embedding-torch.

Phases 3 and 4 (2026-12-08, branch feat/mixer-web from feat/mixer-store; alpha.13 row 7): the page in web_service
(`components/mixer/`, `lib/mixer.ts`, route /mixer, rail item after Magic) to MX1-MX8, and the live engine on Tone.js
(`lib/mixer-engine.ts`, loaded only on the page). Decisions taken while building:

- Studio keeps the mix rules; the page has no local copy of the 23 ops (no TS replay fixture, unlike Magic). A drag
  (fader, knob, switch, lane point) is shown and heard at once by laying its value ops over the mix
  (`preview`: track, effect, master, mix, automation sets) and saved on release; anything structural waits for
  studio's answer. Edits queue one after another; a 409 reads the mix again and tries once more.
- Contract gaps fixed (API stays 1.148): openapi's AssistantCard (the twin of assistant.schema.json) lacked kind
  `mix_edit` and its `mix`; actions.json lacked the submenu parents `strip.regenerate`, `clip.fade`,
  `clip.regenerate`, `master.target` (the menu coverage test needs every item's id listed).
- The Assistant's `press` holds a menu edit for a `mix_edit` card (Apply), a delete for the `delete` card; the page
  reads the mix again whenever the chat moves on (a card answered).
- Reference A/B: the Reference popup's **Hear** switch plays the reference take in place of the mix. Tone matching is
  the render's (server matcher); live B (Master) is the master gain, a loudness gain toward the target from the
  K-weighted loudness measured since Play (±24 dB), then the limiter.
- Not ready yet, greyed with that reason: Regenerate part and Repaint section (music pack), Send to Magic. Export,
  Send to Timeline and Split stems are wired at the merge (below, "Merged").
- The Inspector lists Delay and Limiter too; the delay's tempo is a number field; the first clip of a track carries
  its name (design system ChannelStrip and MasterStrip "As built").

### Merged (2026-12-08, into alpha.11)

The four branches merged in order (store, render, stems, web). Stems took API 1.150 (render had 1.149); migrations
00088 and 00089 kept. Wired at the merge:

- Export (MX6) renders: Stems ZIP is mode `stems` (the job's `url` saved); any other preset is `master` when a
  loudness is picked, else `mix`, and the take is saved as WAV or MP3 through the audio download (API 1.131). The
  render has no range: Range shows Whole only. WAV is 16-bit (the render's format).
- Send to Timeline: Stems is mode `send` (a new sequence only); Mix renders `mix`, then adds the take on an audio
  track of a new or picked sequence (`addToTimeline`).
- Split stems (the empty state's tile, Add › Split stems, a strip's Split stems) opens a dialog (MX2): the source
  take (Change picks from the Gallery), the parts to keep, the model (htdemucs 4, BS-Roformer-SW 6); "Splitting n%"
  from the run's progress; a model not on this Mac is studio's 409 shown inline with a Models link. The kept stems
  become tracks named by part with `stem` set (a new mix when none is open). A stem's strip greys "Already a stem".
- The live engine moved to the render's numbers (this section is normative): compressor attack 3 ms, release 250 ms,
  knee 18 dB (ffmpeg's ratio 8); limiter `level=false:latency=true`; rooms hall 2.5 s, pre-delays 5/20/0 ms; at
  most 32 delay taps. The impulse's noise differs (mulberry32 live, ffmpeg's random in the render) under the same
  envelope and energy.
- `contract_tests/tests/test_mixer_e2e.py`: a full mix through the tools alone (split stems in fake mode, create_mix,
  levels, pan, every effect, automation, master, section, mix_frame, render_mix master to a file, send_mix_to_timeline)
  and tools/list carrying every Mixer tool.
- Fixed at the merge (found by the contract tests): a split workflow's output nodes are `o1`..`oN` so the stems keep
  their order through studio's jsonb (it sorts keys by length, then bytes: "bass" came first); `cmd.assistant.turn`
  `tools` allows 128 (the Mixer's tools made 69 > 64, every turn was rejected), and check_api.py now checks the cap;
  two contract tests' user names had spaces (invalid e-mails).
- Left: the ≈ time line under Split (no estimate yet), per-stem progress lanes (one percent for the run), Export's
  range, Send's stems into an existing sequence; MX2's pulsing "Splitting" placeholder clips in the tracks (the
  Split dialog stays open over the page with its percentage while the run goes, so they would sit under it).
- Fixed after the merge review (2026-12-08): the loudness pass measured a quarter of the mix (loudnorm's 192 kHz
  against the 48 kHz trim: `aresample=48000` after it); the live compressor and limiters divide out Web Audio's own
  make-up gain and centre the compressor's knee (preview was 5–7 dB louder than export); ping-pong built by hand to
  the render's taps (Tone's sent the right side at full level); a saved edit no longer rebuilds the graph (a new
  take restarts only the players, clips and lanes restart the players and lanes, the impulse is kept per room);
  lanes as linear ramps per point instead of 50 values a second; track meters read 1024 samples; Export's "As
  mixed" renders `master` with `lufs: null` (no loudness step, API: lufs null) when the reference match or the master
  limiter is on; Export resets with the mix; a split's tracks use the mix as it is when the split ends; a soloed
  muted track no longer silences the others live (studio's Audible); delay echoes stop at 90 s (aecho's limit);
  `rename_mix` (assistant and mcp, no card).

## Send to Magic, small (2026-12-09; alpha.13 row 50)

Owner, 2026-12-09, on "a small version is about a day … A live link back adds ~4 h": "okay do it". Board
docs/mock/MixerBoard.dc.html MX10.

- **Dialog** (MX10, a sibling of Send to Timeline): Mix | Stems; Board (New board, then the 8 newest); Lane (shown
  only); foot "at 0:00"; Send. Done: the header's status "Sent to <board> · Open board".
- **Mix**: render `mix` (as Send to Timeline's Mix), one music block at 0:00 named as the mix, on the first music
  lane free over its length, else a new music lane named as the mix.
- **Stems**: render mode `takes` (API 1.154: send's stem takes without the sequence; `MediaJob.take_ids` in track
  order; studio sends the runner `mode: send`, so no message or runner change), one new music lane per track named as
  it, a music block each at 0:00.
- **New board**: named as the mix. All blocks go in one board edit (`lane_add` + `add`, overwrite) on the board's
  revision: one undo takes it back.
- **Kind**: music blocks (the mix's takes are sound `music`; Magic's music lane default), not sound blocks.
- **Reach**: the menu item `mix.send_to_magic` (mix menu and Export ▾) opens the dialog, so the Assistant's `press`
  reaches it as Send to Timeline's; `render_mix` gains mode `takes` (helm mcp waits for its take_ids), then
  `edit_board` places them. No new tool.
- **Later option**: a live link back (the board's blocks follow the mix: re-send on change, ~4 h) is not built.

## Render mapping (normative for the web engine, phase 4)

The offline render (`studio_service/api/mixer/render.go`) and the live engine must sound alike: each control maps
to one ffmpeg filter, and the web engine builds the same node with the same numbers. Times are mix seconds;
automation is linear in the lane's unit between points, the first value before the first point, the last after the
last; a lane replaces the control it automates.

| Stage | Parameters | ffmpeg | Web engine |
|---|---|---|---|
| Clip | take `in`..`out` at `at`; `gain_db`; `fade_in`, `fade_out` | `atrim=start:end,asetpts,aresample=48000,aformat=fltp:stereo`, `volume=<g>dB`, `afade=t=in:st=0:d:curve=tri`, `afade=t=out:st=len-d:d:curve=tri`, `adelay=delays=<at·48000>S:all=1` | AudioBufferSourceNode `start(at, in, out-in)`; GainNode with linear ramps over the fades; a mono buffer at 0.7071 into both sides |
| Track sum | the track's clips | `amix=inputs=n:normalize=0:duration=longest`, `apad=whole_len=<total>` | the clips into one GainNode |
| EQ | `low_db`@`low_hz`, `mid_db`@`mid_hz`, `high_db`@`high_hz`; bands at 0 dB skipped | `lowshelf=f:t=s:w=1:g`, `equalizer=f:t=q:w=1:g`, `highshelf=f:t=s:w=1:g` (RBJ biquads) | BiquadFilterNode lowshelf, peaking (Q 1), highshelf |
| Compressor | `threshold_db`, `ratio`, `makeup_db` | `acompressor=threshold=<lin>:ratio:attack=3:release=250:makeup=<lin>:knee=8:link=maximum:detection=peak` | DynamicsCompressorNode (attack 0.003, release 0.25, knee 18 dB: 20·log10 of ffmpeg's knee ratio 8, its threshold 9 dB lower so the knee is centred as ffmpeg's), its own make-up gain divided out ((gain at 0 dBFS)^0.6, the spec's), then a GainNode of `makeup_db` |
| Delay | step = `time_ms`, or `note` at `bpm` (120 absent): 1/4 = 60/bpm s, 1/8 half, 1/8. three quarters, 1/16 a quarter; `feedback` %; `mix` % (lane `delay`) | `asplit` → dry `volume=1-m`; wet `aecho=0:1:<step·k>…:<fb^(k-1)>…` (echo k at k·step, level fb^(k-1), down to -60 dB, at most 32, none past 90 s: aecho's longest); ping-pong: the wet from `pan=mono|c0=0.5*c0+0.5*c1`, odd echoes left, even right, `join`; wet `volume=m`; `amix` | DelayNode (max 3 s) + feedback GainNode (fb) → wet GainNode (m), dry GainNode (1-m); ping-pong: the mono sum ((L+R)/2) into the left delay only, two delays crossing L→R→L each × fb, merged L/R |
| Limiter (track) | `ceiling_db`, `release_ms` | `alimiter=limit=<lin>:attack=5:release:level=false:latency=true` | DynamicsCompressorNode ratio 20, knee 0, attack 0.005, threshold the ceiling, then a GainNode dividing out its own make-up |
| Fader | `gain_db` (lane `volume`) | `volume=<g>dB`; a lane: `volume=eval=frame:volume='pow(10,(<lane>)/20)'` | GainNode; a lane: linear ramps between its points, 8 more inside each segment (dB lanes) |
| Pan | `pan` -100..100 (lane `pan`) | StereoPannerNode's law for stereo: p ≤ 0: L' = L + R·cos((p+1)π/2), R' = R·sin((p+1)π/2); p > 0: L' = L·cos(pπ/2), R' = R + L·sin(pπ/2). Fixed: `pan=stereo|c0=a*c0+b*c1|c1=e*c0+c*c1`; a lane: `channelsplit`, the four gains as `volume=eval=frame` expressions, `amix`, `join` | StereoPannerNode |
| Reverb send | `send_db` (lane `reverb`), post-fader, post-pan | `asplit`, `volume=<s>dB` (a lane: `pow(10,…/20)`) into the bus | GainNode into the bus |
| Reverb bus | the mix's `reverb_kind`: room 0.8 s, plate 1.6 s, hall 2.5 s decay (-60 dB); pre-delay room 5 ms, plate 0, hall 20 ms | the sends `amix`ed, `afir=irnorm=2:irfmt=input` with the impulse `aevalsrc`: stereo white noise (two decorrelated sequences of ffmpeg's `random`) × `exp(-6.907755·(t-pre)/decay)` after the pre-delay, scaled to unit energy | ConvolverNode (`normalize: false`) with the same impulse made in JS (any seeded noise) scaled to unit energy (Σh² = 1 per channel) |
| Master fader | `gain_db` | `volume=<g>dB` after the sum (tracks and the reverb return) | GainNode |
| Reference match (master) | `reference.take_id`, `strength` %, `match` | `{match}` = `firequalizer=gain_entry='entry(<Hz>,<dB>);…',stereotools=slev=<s>` (README, Mixer: render) | the runner's curve and side level, read back from the master take; live A/B plays the rendered Master |
| Loudness (master) | `lufs` (-14, -16, -9; the render's own; or the reference's) | pass 1 `loudnorm=I:TP=-1:LRA=50:print_format=json,aresample=48000` (loudnorm outputs 192 kHz; the last `atrim` counts 48 kHz samples) reads `input_i`; pass 2 `volume=<target − input_i>dB` | the gain from the last render; live A/B plays the rendered Master |
| Master limiter | `limiter.ceiling_db`, `release_ms` | `alimiter` as a track's | as a track's |
| Last stage (master) | — | `alimiter=limit=0.891251` (-1 dB), then `atrim=end_sample=<total>` | DynamicsCompressorNode ratio 20 at -1 dB |
| Length | the last clip's end + the longest ring-out of what plays (reverb decay + pre-delay; the delay's last echo), at most 10 s | every chain padded to it, the output cut to it | the transport's end |

Mute and solo: a mix or master plays the tracks not muted (soloed ones when any is soloed); stems and send each
unmuted track alone (its own copy of the reverb bus).

### Live engine mapping (the render's twin)

The live graph per track: clips (players, linear fades) → EQ → compressor → delay → limiter → fader (or its volume
lane) → mute/solo → pan (or its lane) → sum; a post-fader send (or its lane) → the one reverb bus → sum. Master: gain
→ A (as is) or B (loudness gain → limiter). Each function in `lib/mixer-engine.ts` names its ffmpeg twin, so the render
(phase 5) agrees by calling the same numbers:

| Part | Live (Tone.js / Web Audio) | Render (ffmpeg) |
|---|---|---|
| Level | Gain, 10^(dB/20); −60 dB is silence | `volume=<dB>dB` (−60: `volume=0`) |
| Pan | StereoPannerNode on stereo (equal power) | `pan=stereo|c0=ll*c0+rl*c1|c1=lr*c0+rr*c1` from `panMatrix` |
| EQ | three biquads: low shelf S 1, peak Q 1, high shelf S 1 | `lowshelf=f:t=s:w=1:g`, `equalizer=f:t=q:w=1:g`, `highshelf=f:t=s:w=1:g` |
| Compressor | threshold, ratio, attack 3 ms, release 250 ms, knee 18 dB (20·log10 of ffmpeg's ratio 8), make-up gain | `acompressor=threshold=<amp>:ratio:attack=3:release=250:makeup=<amp>:knee=8:link=maximum:detection=peak` |
| Delay | feedback line (ping-pong alternates), dry 1 − mix, wet mix; synced: 60/bpm × 1, ½, ¾, ¼ | taps at n × time, feedback^(n−1), to −60 dB (≤ 32; `delayTaps`), `adelay` + `volume`, `amix normalize=0` |
| Reverb | convolver with `reverbImpulse`: mulberry32 noise (seed 1 L, 2 R), exp fall to −60 dB at decay (room 0.8 s, hall 2.5 s, plate 1.6 s), pre-delay 5/20/0 ms, energy 1 | the same envelope over ffmpeg's own noise (`aevalsrc` random), `afir=irnorm=2` (Render mapping) |
| Limiter | compressor, ratio 20, knee 0, attack 5 ms, its release, ceiling as threshold | `alimiter=limit=<amp>:attack=5:release=<ms>:level=false:latency=true` |
| Automation | value curves, linear between points in the lane's units, then mapped | `volume=eval=frame` (and the sends' gains) interpolating the same way |
| Fades | linear | `afade` `tri` |
| Loudness | live gain toward the target (±24 dB) | pass 1 `loudnorm` measures, pass 2 a plain `volume` gain to the target (Render mapping) |

At the merge the live numbers moved to the render's (the Render mapping is normative): compressor 3/250 ms and knee,
limiter string, rooms hall 2.5 s and pre-delays 5/20 ms, at most 32 delay taps.

Known gaps: the live limiter has no look-ahead (a transient may pass that `alimiter` catches); live loudness is a
running estimate, not `loudnorm`'s two passes.

## Alternatives (2026-12-08)

Owner: "any other laternaitive to this repo any where similar features". Research only. Copy = can code go into our
Apache-2.0 repo.

| Name | What | Licence (copy?) | Stack | Stars · last commit | Mixer features | Mixdown | Fit |
|---|---|---|---|---|---|---|---|
| [milimomusic](https://github.com/mainza-ai/milimomusic) (reference) | AI music + 6-mode web DAW | Apache-2.0 (LICENSE file, with credit); its Matchering use is GPL (do not take) | React 19, Vite, Tailwind, Python | 26 · 2026-12-01 | Gain, pan, mute/solo, peak meters, reference master | Stems; mix unclear | Baseline, thin mixer |
| [waveform-playlist](https://github.com/naomiaro/waveform-playlist) | Multitrack web editor, React components | MIT (with credit) | TS, React 19, Tone.js | 1702 · 2026-12-08 | Volume, pan, mute/solo, 20+ effects per track and master, VU, spectrum | Yes: offline WAV, mix or per track | Best base; add EQ/comp UI, send bus, LUFS, vol/pan lanes; load client-only in Next |
| [Tone.js](https://github.com/Tonejs/Tone.js) | Web Audio engine | MIT (with credit) | TS, Web Audio | 15030 · 2026-12-05 | Channel, solo, EQ3, compressor, reverb, sends, meter, automation | Yes: Tone.Offline | Engine for our own strips |
| [openDAW](https://github.com/andremichelle/openDAW) | Full browser DAW + SDK | AGPL-3.0, commercial on request (no) | TS, own UI, AudioWorklet | 2531 · 2026-12-08 | Most complete: strips, aux sends, EQ, comp, reverb, limiter, automation | Yes: mix and stems | UX checklist only |
| [ai-daw](https://github.com/heshengtao/ai-daw) | AI-native desktop DAW with MCP | Apache-2.0 (with credit) | Rust desktop | 11 · 2026-12-06 | Strips, sends, buses, inserts, automation, master chain (loudness, true-peak, width) | WAV, MP3, MIDI | Reference for master chain order and MCP tools; not web |
| [audio/ui](https://github.com/ouestlabs/audio-ui) | Knob, fader, meter, waveform components | MIT (with credit) | React, shadcn install | 227 · 2026-12-07 | UI only | No | Strip controls in our Tailwind; young, check a11y |
| [wavesurfer.js](https://github.com/katspaugh/wavesurfer.js) | Waveform + plugins | BSD-3 (with credit) | TS, React wrapper | 10493 · 2026-12-07 | Envelope (volume curve), regions; multitrack volume only | No | Waveform and automation lane only |
| ffmpeg loudnorm + [libebur128](https://github.com/jiixyj/libebur128) / [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm) | Loudness measure and normalise | MIT libs (with credit); ffmpeg LGPL (call binary, no copy) | C, Python, ffmpeg CLI | 504 / 798 · 2026-11-20 / 2026-01-04 | LUFS, true peak, loudness range | Yes: ffmpeg graph renders mix, stems, master | Server mastering, Go-friendly |

Take: engine pattern (channels, sends, offline bounce) from Tone.js; timeline, clip view and offline WAV export from
waveform-playlist; strip controls from audio/ui (or our own); console look and feature list from openDAW; master chain
order from ai-daw; mastering from ffmpeg loudnorm + alimiter, LUFS meter from libebur128 math. Skip Matchering and
Pedalboard (GPL).

Default: our own strips on Tone.js, borrowing waveform-playlist patterns, Go + ffmpeg for the render. Fits the plan's
"own code" decision; MIT/BSD parts can be copied with credit if the owner wants.

## Reference mastering (2026-12-08)

Owner: match a mix to a reference track (tone, loudness), non-GPL. Research only. Licences checked on GitHub/PyPI
2026-12-08. Matchering stays out (GPL-3.0); do not read or port its code.

| # | Option | Licence | Matches | Evidence | Maintenance | Run | Size | Verdict |
|---|---|---|---|---|---|---|---|---|
| 1 | **Own matcher**: average spectrum of mix vs reference (numpy/scipy `welch`, or librosa STFT), smoothed 1/3-octave ratio, clamped, applied with ffmpeg `firequalizer` (`gain_entry`); mid/side RMS ratio for width via `stereotools`/`pan`; then loudnorm + alimiter | Our code (Apache-2.0); numpy/scipy BSD, librosa ISC | Tone curve, loudness, width, peak | Textbook "average-spectrum match", same idea Matchering uses (a method, not its code); we can unit-test it on synthetic tilt | Ours | Python (runner env, one torch) for analysis; ffmpeg for render. Go-only possible with gonum FFT (BSD) | ~200 lines, no model | **Default** |
| 2 | ffmpeg only: `loudnorm` (2-pass, target = reference LUFS/LRA from its first pass) + `alimiter` + a fixed tilt/EQ preset | LGPL/GPL build flags: call the binary, no copy | Loudness, peak only (no tone) | Standard EBU R128 | Active | ffmpeg CLI, Go-friendly | 0 | Fallback / "loudness only" mode |
| 3 | [pyloudnorm](https://github.com/csteinmetz1/pyloudnorm) | MIT | Loudness measure and normalise (BS.1770) | 798 stars, in papers | Last commit 2026-01 | Python | tiny | Use for measuring reference LUFS; ffmpeg `ebur128` is equal |
| 4 | [libebur128](https://github.com/jiixyj/libebur128) | MIT | Loudness, true peak | Reference C impl | Active (2026-11) | C, via Go cgo or ffmpeg | tiny | Only if we want in-Go metering |
| 5 | [librosa](https://github.com/librosa/librosa) | ISC | Spectrum analysis (not matching) | 9.8k stars | Active | Python | ~ few MB | Building block for #1 |
| 6 | [songmatch](https://github.com/jkarenko/songmatch) | MIT label, but requires `matchering` (GPL-3.0), audio-separator, yt-dlp | Per-stem EQ match | 0 stars, young | 2026-03 | Python | heavy deps | No: GPL by dependency |
| 7 | [Matchering](https://github.com/sergree/matchering) | GPL-3.0 | RMS, EQ curve, peak, width | 2.8k stars, good results | 2026-10 | Python | small | No (owner) |
| 8 | [Pedalboard](https://github.com/spotify/pedalboard) | GPL-3.0 | Effects only, no matching | 6.5k stars | 2026-11 | Python | ~30 MB | No (GPL); effects covered by ffmpeg |
| 9 | [ST-ITO](https://github.com/csteinmetz1/st-ito) (+ [dasp-pytorch](https://github.com/csteinmetz1/dasp-pytorch), [automix-toolkit](https://github.com/csteinmetz1/automix-toolkit)) | Apache-2.0 code; checkpoint licence unchecked | Neural style match: EQ, comp, widening via optimised effect params | Paper (ISMIR 2024); research quality, 62 stars | Last commit 2026-07 | Python + torch, GPU/MPS; slow optimisation per song | Hundreds of MB, plus weights | Later upgrade; needs checkpoint licence and a listening test |
| 10 | [DeepAFx-ST](https://github.com/adobe-research/DeepAFx-ST) | Adobe Research Licence: noncommercial research only | Style transfer of EQ, comp | Paper (ICASSP 2022) | Last commit 2023-05 | Python + torch | ~ 100s MB | No: noncommercial |
| 11 | ITO-Master (Sony Research) | "Other", unclear | Mastering style transfer | Paper 2025 | New | Python + torch | Large | No until licence clear |

### Pick

**Default: #1 own matcher, with #2's loudnorm + alimiter as the last stage, #3 or ffmpeg `ebur128` for the readout.**
It is the only option that gives tone, loudness and width with no GPL and no model, and it renders through the same
ffmpeg graph as the rest of the mixdown (so preview and export stay a twin).

Recipe: analyse reference and mix (loudest 30 s, mid and side) → per-band gain = reference / mix average spectrum in dB,
smoothed (1/3 octave), clamped to about ±9 dB, strength slider 0-100% → `firequalizer` on the mix → side gain from
the mid/side RMS ratio (`stereotools`) → `loudnorm` two-pass to the reference's LUFS (or chip) → `alimiter` at -1 dBTP.
The master shows the target curve and a strength slider; A/B is Mix vs Master as decided.

Cost: about 200 lines (Python analysis in the runner env, or Go with gonum FFT; ffmpeg graph in Go), about 20-24 h
including tests (synthetic-tilt unit test, a loudness assert), no new dependency beyond what the env has, 0 MB of weights.
Risks: tone matching can over-brighten a very different genre (clamp + strength slider); full-length spectra are slower
than the 30 s loudest-section window.

Upgrade path, only if listening tests say the curve match is too crude: ST-ITO, after checking its checkpoint licence;
owner picks.

## Stem models (2026-12-08)

Owner: stems "both, picked per split"; BS-Roformer needs its checkpoints researched, the owner picks. Research only.

Local first (names only): `htdemucs` is on the Mac and the T9 (80 MB, 4 stems, `955717e8-8726e21a.th`). No Roformer, SCNet or 6-stem
checkpoint exists in `~/GenAI/models` or the T9, so every row below except htdemucs 4-stem is a new download.

Facts that decide it: only one open 6-stem Roformer exists (BS-Roformer-SW, ZFTurbo/jarredou lineage, on MVSEP). All
MelBand, SCNet and other BS-Roformer checkpoints are 2 or 4 stems. Roformer weights have no clear licence; code licences
are MIT. SDR is MVSEP Multisong unless noted; guitar and piano figures come from MVSEP's separate leaderboards, so only
roughly comparable. Speed and size not measured by us (marked ~ = derived, not stated by source).

| # | Candidate | Stems | Quality (SDR dB) | Size | Speed (Mac / NVIDIA) | Code licence | Weights licence | Maintained | Runs via |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **BS-Roformer-SW** (`BS-Roformer-SW.ckpt` + yaml; mirror HF `enerjazzer/BS-ROFO-SW-Fixed`; MVSEP default model) | 6: vocals, drums, bass, guitar, piano, other | vocals 11.30, bass 14.62, drums 14.11, other 8.71, guitar 9.05, piano 7.83 ([MVSEP](https://mvsep.com/news/64)) | ~0.7 GB fp32 (~0.2B params; an F16 GGUF is 350 MB) | Not published. Heavier than htdemucs (transformer over bands); expect slower on MPS, fine on CUDA | MIT (ZFTurbo MSST, audio-separator) | Unknown / unlicensed on the mirror; one catalogue says CC-BY-NC-SA-4.0; origin repo (jarredou) deleted, mirror only | Checkpoint frozen; runners active | audio-separator (`BS-Roformer-SW.ckpt`), MSST, unblend ONNX |
| 2 | htdemucs_6s (Meta) | 6, same stems | bass 11.22, drums 10.22, vocals 8.05 (MSST doc); guitar and piano weak, known poor | ~55 MB (`5c90dfd2-34c22ccb.th`, ~0.05 GB) | Already proven in our runner on MPS and CUDA | MIT (demucs 4.1.0, already pinned) | MIT (as listed in `revoice-weights.md`) | demucs archived by Meta; stable | Already installed (`demucs`), no new dep |
| 3 | htdemucs (4 stems, installed) | 4 | avg 9.16 | 80 MB, local | Proven | MIT | MIT | Stable | Installed |
| 4 | SCNet XL IHF (MSST) | 4 only | avg 10.08 (Multisong 9.92) | not stated, ~0.3 to 0.5 GB | Not published | MIT | Unlicensed | Community | MSST, audio-separator |
| 5 | MelBand-Roformer (Kim, viperx) | 2 (vocals/other) | vocals 9.67 to 10.98 | ~0.9 GB | Not published | MIT | Kim's is MIT; viperx unlicensed | Community | audio-separator |
| 6 | BS-Roformer (viperx 317, ep_17 MUSDB) | 2 / 4 | vocals ~10.9 to 12.98; 4-stem avg 9.65 | ~0.7 GB | Not published | MIT | Unlicensed | Frozen | audio-separator, MSST |
| 7 | MVSEP Mega 53-stem BS-Roformer | 53 | not published | large | n/a | n/a | MVSEP (non-public weights via bs-roformer-infer) | Closed | Not usable |

Runners compared (how a Roformer would run in our `runner_service`):

| Option | Licence | MPS | CUDA | Weight | Maintenance | Take |
|---|---|---|---|---|---|---|
| [python-audio-separator](https://github.com/nomadkaraoke/python-audio-separator) | MIT | Yes (torch 2.13+) | Yes | ~1.5k stars, 393 commits; pulls onnx, onnxruntime, librosa, pydub | Active | Easiest: downloads checkpoint and config by name; adds deps we do not need |
| [ZFTurbo MSST](https://github.com/ZFTurbo/Music-Source-Separation-Training) | MIT | Not stated (CUDA documented) | Yes | 1.7k stars, 693 commits; training repo, heavy deps | Active | Reference code; vendor only the Roformer model file |
| [unblend](https://huggingface.co/Ryan5453/unblend) (Python + ONNX) | MIT code | Via onnxruntime CoreML, untested | Yes | Small; ONNX fp16 or fp32 | New | Also ships htdemucs_6s and bs_roformer_sw behind one API; weights "unlicensed" |
| [bs-roformer-infer](https://github.com/openmirlab/bs-roformer-infer) | MIT | No: MPS removed, CPU and CUDA only | Yes | 66 stars | Young | Rejected: no MPS |
| Own code (port BS-Roformer, ~300 lines, `rotary-embedding-torch`, `einops`) | Ours | Yes if ops allow | Yes | Smallest | Ours | Best fit for "our own code" and a shared torch; most work |

Recommendation:
- Default stays htdemucs 4-stem (installed, MIT, proven). Keep htdemucs_6s as the free 6-stem fallback: 55 MB, same dep, but guitar and piano are weak.
- Add **BS-Roformer-SW** as the quality 6-stem option: clearly the best open 6-stem (vocals 11.3 vs 8.05, drums 14.1 vs 10.2, bass 14.6 vs 11.2). Run it with **own code** (vendored Roformer model file in the pack, on the runner's torch, like revoice does for demucs), or audio-separator if speed of build matters more than deps.
- Cost: download ~0.7 GB (to the T9, linked into `~/GenAI/models`); new deps `einops` (already in the torch extra) and `rotary-embedding-torch`; with audio-separator add onnx, onnxruntime, librosa, pydub (avoid). No new torch.
- Risk for the owner: SW weights licence is unknown, possibly non-commercial; mirror only, origin deleted. Licence is not a filter per the owner's rule, so noted, not blocking. The pack should show a licence note and keep the checkpoint out of the app bundle (download on demand).
- Not worth it: 2-stem Roformers and 4-stem SCNet (htdemucs already gives 4 stems at 80 MB; SCNet XL gains ~1 dB).
- Downloaded 2026-12-08 to the T9: `/Volumes/ALI T9/models/bs-roformer-sw/` (linked at `~/GenAI/models/bs-roformer-sw`; the pack's `BS-Roformer-SW` dir resolves to it), `BS-Rofo-SW-Fixed.ckpt` 699412152 bytes, sha256 `24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e` (matches the Hub's LFS hash); licence still unknown.
- Unverified, measure at build: MPS speed and memory of SW on the 64 GB Mac, and fp16 on CUDA. Open: pick runner (own code vs audio-separator).
