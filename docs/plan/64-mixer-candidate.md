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

The board needs small additions for 3, 4 and 6 (delay and limiter popups, a reference-track control on the master,
send automation lanes) before the build.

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
