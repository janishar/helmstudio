# Plan 66 · Mixer: Regenerate part (Repaint, Cover, New take)

Owner, 2026-12-08: asked "Plan Mixer Regenerate (Repaint, Cover, New take) now?", answered "do it now". Planning only:
this doc and the board [MixerRegenerateBoard](../mock/MixerRegenerateBoard.dc.html) (RG1-RG5, dark and Parchment). No
service code. Builds on [plan 64](64-mixer-candidate.md) (the Mixer, its stems in phase 6).

**Verdict.** Regenerate a stem by **repainting the source song, splitting it again and swapping in only that stem's
range** ("Via song"), the range becoming its own clip whose takes are versions with A/B. Direct repaint of an isolated
stem stays a test option ("Stem only") until a listen test says it holds. **Lego** (one part made to fit the others)
is the better route for stems later, but needs the ACE-Step **base** checkpoint our pack does not have (phase 7, owner
OK on the download). About **78 h** for phases 1-6, plus 26 h for Lego.

## Corrections from the scout

| Assumed | Found |
|---|---|
| Plan 64 lists `packs/ace_step` as "text2music, repaint, cover, extract, lego" | Our pack has compose, repaint, cover, extend only. Lego, extract and complete run only on the **base** checkpoints (`acestep-v15-base` 2B, `acestep-v15-xl-base` 4B); we ship turbo-2b, xl-turbo, xl-sft. No base weights on the Mac, the T9 or Backup. |
| "~1-2 s warm" for a regenerate | That is a 6 s song on a turbo. XL sft (best) takes 9.6-10.8 s for the same 6 s song, about 1.2 s of work per second of song; XL turbo about 0.5 s/s. Repaint conditions on the **whole source**, so a 3:12 song costs about 95 s (XL turbo) to 230 s (XL sft) whatever the range, unless we repaint a window (below). |
| A result "lands as a new take on the same track" | `MixClip` holds one `take_id`; there are no clip versions. But **stacks** exist (API 1.126): a Repaint run given a take directly is stored as a **version** in that take's stack. Versions = the clip take's stack; picking one = changing the clip's `take_id` (the `clip` op has no `take_id` today). |
| Stem names map onto ACE-Step's | `MixStem` is vocals, drums, bass, guitar, piano, other; ACE-Step's 12 tracks are vocals, backing_vocals, drums, bass, guitar, keyboard, percussion, strings, synth, fx, brass, woodwinds. piano → keyboard; `other` has no track (Lego cannot make it; Via song can). |
| A splice needs a new media job | Not needed. Both the old and new stem takes are full length and sample-aligned (repaint and cover keep the length), so the range becomes its own clip with a short crossfade at each edge, like the Timeline's audio `crossfade` (API 1.106). |
| Re-splitting changes the rest of the stem | The stems pack runs htdemucs with `shifts=1` and a fixed seed, and repaint splices the source samples back outside the range: the new song equals the old outside the range, so its stems differ only within about one separator window (~8 s) of the edges. The clip split keeps the old stem's own samples outside the range anyway. |
| MiniMax Music 3 regenerates too | It composes only (no repaint or cover). Its songs are **sources**: ACE-Step repaints or covers any music take (pack guide). |
| Menus | `menus.ts` greys `strip.regenerate.*`, `clip.regenerate.*` and `section.repaint` with `NOT_YET`; the Inspector has "Regenerate part ›"; the ids are in `contracts/tools/actions.json`. `regenerate_part` was named in plan 64 but never built. |

## Upstream (ACE-Step 1.5)

Sources: [README](https://github.com/ace-step/ACE-Step-1.5) (task table per checkpoint),
[Tutorial](https://raw.githubusercontent.com/ace-step/ACE-Step-1.5/main/docs/en/Tutorial.md),
[INFERENCE](https://raw.githubusercontent.com/ace-step/ACE-Step-1.5/main/docs/en/INFERENCE.md),
[GRADIO_GUIDE](https://raw.githubusercontent.com/ace-step/ACE-Step-1.5/main/docs/en/GRADIO_GUIDE.md),
[constants.py](https://raw.githubusercontent.com/ace-step/ACE-Step-1.5/main/acestep/constants.py) (TASK_INSTRUCTIONS,
TRACK_NAMES).

- Tasks: text2music, cover, repaint (all checkpoints); **extract, lego, complete: base and xl-base only**. Base runs
  32-64 steps with CFG (turbo 8, sft 50).
- Repaint and lego take `repainting_start` / `repainting_end` (s). Cover takes `audio_cover_strength` 0..1 (1 close to
  the source, ~0.2 for style transfer). Upstream suggests a repaint range of 3-90 s; length 10-600 s.
- Instructions the model was trained on: repaint "Repaint the mask area based on the given conditions:"; lego "Generate
  the {TRACK} track based on the audio context:"; extract "Extract the {TRACK} track from the audio:"; complete
  "Complete the input track with {TRACKS}:".
- Prompt guide (official): repaint, the caption says what the repainted part should be; lego, the new track's
  character; cover, the target style; BPM and key in the metadata, never the caption; `[Instrumental]` as the lyrics
  for instrumentals; caption and lyrics must agree. The planner's "think" is ignored for repaint and cover.
- Nothing upstream on repaint or cover of an **isolated stem**: the model was trained on full mixes, so it may add
  instruments or drift (the reason for Via song). Lego is the trained way to make one part against the rest.
- Mac: the README lists MPS and MLX; our pack already runs on MPS (fp32 2B, bf16 XL).

## Flows

Range = a span on one clip, in mix seconds: dragged on a clip with ⌥, a section chip's Repaint section, or the menus
(RG1). It snaps to beats when the mix has a `bpm`, else to 0.1 s; 3-90 s (upstream's range). Without a range, Cover
and New take take the whole clip.

1. **Repaint a section of a stem** (RG1 → RG2 → RG3 → RG4). Via song: repaint the stem's source song (`stem_of`) at
   the range mapped into take time (`in + t − at`), with a window of context each side; split the new song with the
   stem's own model; keep only the stem's part. Place: the clip splits at the range edges; the middle clip plays the
   new stem take (same `in`/`out` mapping), 30 ms equal-power crossfades into its neighbours.
2. **Repaint a section of a whole song** (a track that is not a stem): direct repaint, no split; placed the same way.
3. **Cover** (whole clip or range): cover the source song at Keep (default 0.6), split, take the stem; placed on the
   whole clip (a take swap) or as a range clip. Structure and tempo hold (the cover keeps the source's audio codes).
4. **New take**: the same style, another seed: Cover at Keep 0.9 with the source's own caption and lyrics (Via song);
   for a whole song made by a run, its own workflow again with a new seed. Never a fresh compose for a stem (it would
   not line up with the other stems).
5. **Repaint section from a section chip** with no track selected: one repaint of the song for that section, then
   every stem of that song on the mix gets its own range clip from the one split (one run, all parts in time).
6. **Lego, "New part to fit"** (phase 7): Add › New part (strings, brass, synth…) or a stem's Repaint/New take Via
   Lego: the context is the mix's other tracks of that song summed raw (no effects), the instruction names the track,
   the range is `repainting_start/end`; the output is the part alone, so no split.

Voice and sound tracks: Regenerate greys "Music only". A stem whose source song was deleted: Via song greys "Source
deleted"; Stem only still works.

## Pipeline: mix, split, swap vs stem alone vs Lego

| Route | How | Fits the other stems | Cost (3:12 song, 32 s range, XL turbo, warm) | Needs |
|---|---|---|---|---|
| **Via song** (default) | repaint/cover the source song, split, swap the range | Yes in time and key; the new part was made against a *new* bass and vocal in the range, which we drop, so a fill may not answer the old parts | ≈ 1:10 (repaint 62 s window ≈ 30 s, split ≈ 40 s) | what ships |
| Stem only | repaint/cover the stem take itself | Time and key from the stem's own audio; may add other instruments or drift (untested) | ≈ 30 s | what ships |
| Lego (phase 7) | base model, context = other stems, instruction names the track | Best: made against the parts actually in the mix | ≈ 1:00-1:30 (32-64 steps, window) | base checkpoint (4.7 GB 2B or ~9 GB XL), a new stage |

Windowed repaint: the runner cuts the source to the range plus **30 s** each side (owner), repaints the middle, and splices the
window back into the full source (its samples outside the range kept bit for bit, as now), so the take stays full
length and aligned while the DiT sees about 92 s instead of the whole song. Phase 1 measured that 30 s holds the
style at the edges.

## Where results land

- Each run's new stem is a take stored as a **version** of the clip's take (parents the old stem; its stack). The
  repainted full song is a version of the source song (useful on its own; open point 6). The split's other stems are
  not kept (open point 6).
- A range result becomes its own clip (split at the edges, crossfaded); a whole-clip result swaps the clip's take. One
  mix revision per result: ⌘Z takes it back. Repaint again on that clip adds Take 3, 4…
- **Versions** (RG4): the Inspector's Clip tab lists the stack (Original, Take 2, Take 3 ✓); a row plays at once while
  the mix plays (a preview, not saved); the ✓ row is the clip's take. A/B: A is the original, B the newest or the last
  heard; `B` key toggles. The clip menu's Versions › picks and saves one; "Back to original".
- Running (RG3): the range on the lane hatched with "Repaint 42%" and ×; the Inspector shows Repaint, Split, Place.
  Play and edits go on. When done, studio applies the place edit at the latest revision if the clip is still there
  with its take; else the takes stay in the Gallery and the lane line says "Clip changed · in Gallery".
- Two takes (×2): both are stored; the first is placed, the second waits in Versions.

## Edges, tempo, key

- Crossfade: 30 ms equal-power, centred on each range edge, both takes having material there (they are full length).
  Render: `acrossfade`-equivalent with `afade` pairs in the existing filter graph; live: gain ramps (plan 64's render
  mapping, extended). ACE-Step's own 10 ms ramp stays inside the song.
- Tempo and key: taken from the source song's `made_with` (bpm, key, time signature) when ACE-Step or MiniMax made it,
  else the mix `bpm`, else Auto. Length is the source's (repaint and cover keep it), so stems stay sample-aligned; a
  clip's trim or move is honoured by the take-time mapping.
- Lyrics: the source's own lyrics go with a repaint whose range covers sung words; the caption is the popover's text,
  pre-filled with the source's caption plus nothing else (the user adds the part's wish: "tom fill into the chorus").

## Contracts (API 1.154 → 1.155; written as 1.153, renumbered at the merge)

- `POST /v1/studio/mixer/mixes/{mix_id}/regenerate` `MixRegenerate {clips: [MixId] (one, or several stems of one song
  for flow 5), mode: repaint|cover|new_take, from?, to? (mix seconds; absent: the whole clip), text?, keep? (cover
  0..1), via?: song|stem (absent: song for a stem, else stem), variant?: turbo-2b|xl-turbo|xl-sft, takes?: 1|2,
  base_revision}` → 202 `MixRegen {id, state, step: repaint|split|place, progress, clips, from, to, run_ids, error?}`.
  409 no runner, model missing (the Split dialog's texts); 422 `Music only`, `Range 3-90 s`, `Outside the clip`,
  `Source deleted`, `Clips of different songs`.
- `DELETE …/regenerate/{regen_id}` stops it (cancels its runs). `Mix.regens` lists running and failed ones (the page and
  show_mix read them).
- `MixClip.crossfade` (seconds into the clip touching it, ≤ 1 s, both takes long enough; else 422) and the `clip` op's
  `set.take_id` (a member of the clip take's stack, same length within 1 ms; else 422 `Not a version of this clip`).
- Stem split runs stay as they are; the repaint stage gains `context_s` (runner param, default 15; 0 = whole source).
  No new message kinds: studio chains the runs on `evt.run.*` as it files split stems today.
- Phase 7: the ace_step pack's `base` variant(s) and a `lego` stage (`track` enum of the 12 names, `span`, `context`
  media); the mix render's mode `context` (the song's other stems, raw) if studio cannot ask the runner to sum takes.
- `make contracts-check`; fixtures for MixRegenerate and the crossfade in `fixtures/mixer/`.

## Assistant and helm mcp

- `regenerate_part` (assistant and mcp, plan 64's name): `mix_id`, `clip` (or `clips`), `mode`, `from`/`to`, `text`,
  `keep`, `via`, `variant`, `takes`; returns the regen; `wait: true` waits (as render_mix's `out`). No card: nothing
  is lost (the original stays, ⌘Z) and split_stems has none; it does use GPU minutes, so its reply states the estimate.
- `show_mix` (agent view) adds a clip's `versions` (take ids, the picked one) and `regens`; `edit_mix` clip op
  `take_id` picks a version. Tool count 69 → 70 (cap 128).
- The page's menu items press as today (`clip.regenerate.*`, `strip.regenerate.*`, `section.repaint`, new
  `clip.versions.*`, `range.*`).
- The ace_step pack's `assistant.md` gains a Mixer section: Via song vs Stem only, ranges 3-90 s, captions per the
  official guide above.

## Right-click menus (RG1, RG4)

- Clip: Regenerate part › Repaint section · Cover · New take (enabled); new **Versions ›** Original · Take n ✓ · Back to
  original (only when the stack has more than one).
- Strip: Regenerate part › the same, on the track's clip under the playhead (else the first).
- Range (new, on a selected range): Repaint section · Cover · New take · Clear (Esc).
- Section chip: Loop · Repaint section · Rename (Repaint section enabled; flow 5 with no track selected).
- Voice or sound track: Regenerate part greyed "Music only".

## Mac and NVIDIA

- Mac (64 GB): ACE-Step resident 18.4-18.7 GB, a repaint peak 15.6-24.6 GB; htdemucs about 1-2 GB; BS-Roformer-SW
  ~0.7 GB of weights. The memory gate runs repaint and split one after the other; nothing new to fit.
- NVIDIA: the same packs as native runners; XL sft fits 24 GB cards with the bf16 DiT. Lego's XL base needs about 20 GB
  without offload (upstream), so the 2B base is the default there and on smaller Macs.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Plan and board (this) | done | |
| 1 | Spike: on a 3:12 song, repaint whole vs 15 s and 30 s window (XL turbo, XL sft), split, swap; listen test of Via song vs Stem only on drums, bass, vocals; times and peaks into GOTCHAS | 8 | Window loses the style at the edges |
| 2 | Contract 1.155: MixRegenerate, MixRegen, `Mix.regens`, `crossfade`, clip `take_id`, the repaint stage's `context_s`, tool `regenerate_part`, actions ids; contracts-check | 8 | |
| 3 | Runner: windowed repaint (`context_s`); studio: the regen chain (repaint → split → place), stop, rebase onto the latest revision, the crossfade and take_id rules, Go tests in fake mode | 22 | A place edit racing a user edit |
| 4 | Render and live engine: crossfades (ffmpeg twin and Tone ramps), preview of a version without saving | 10 | Preview vs export mismatch at the edges |
| 5 | Page: range on a lane (⌥ drag, section chip, snap), the popover (RG2), running lane (RG3), Versions with A/B (RG4), menus, Parchment; design system: Range, Regenerate popover, Versions list | 20 | |
| 6 | Assistant and mcp: `regenerate_part`, show_mix's versions, a contract test (fake mode) from range to A/B to undo; pack guide; release row; full `make test` | 10 | |
| | **Total (1-6)** | **~78** | |
| 7 | Lego (after the owner's OK on the base download): base variant, `lego` stage, context sum, "New part to fit", Via Lego; listen test against Via song | 26 | Base quality and speed on the Mac unknown |

## Phase 1 spike (measured 2026-12-08)

M5 Pro 64 GB, MPS, torch 2.15, runner venv, in-process (AceBench) and the stems child; a dev runner's stems split ran
beside it at the start. Song: made by the pack itself, XL turbo, seed 11, 3:30, 120 BPM, A minor, pop rock with drums,
bass, guitars, piano, female vocal (plan 74 s + compose 45 s + decode 10 s, 25.9 GB). Range 96-128 s (16 bars, on
downbeats), the source's own caption and lyrics, seed 7. Script and outputs: scratchpad, not kept.

| Repaint (32 s range) | DiT s data | Repaint + decode, warm | Peak |
|---|---|---|---|
| XL turbo, whole song | 210 | 20.5 + 11.8 = **32 s** (cold load 52 s) | 23.5 GB |
| XL turbo, **30 s window** | 92 | 8.1 + 4.5 = **12.7 s** (twice: 12.5, 12.9) | 23.5 GB |
| XL turbo, 15 s window | 62 | 5.2 + 2.9 = 8.2 s | 23.7 GB |
| XL sft, 30 s window | 92 | 112.6 + 3.5 = 116 s | 32.0 GB (both XL DiTs resident) |
| XL sft, whole song | 210 | 190.7 + 8.2 = 199 s | 32.8 GB |

| Split | 3:30 song | 92 s window |
|---|---|---|
| htdemucs | 7.8 s, 2.8 GB | 4.7 s, 2.3 GB |
| BS-Roformer-SW | 97 s, 6.5 GB | 50 s, 6.1 GB |

- **Via song, warm: about 18 s** (window repaint 12.7 s + htdemucs on the window 4.7 s), 63 s with BS-Roformer-SW;
  the plan's 1:10 guess was high. Whole-song repaint + whole split: 40 s / 130 s.
- **Edges hold at 30 s.** Band levels 3 s either side of each range edge change 1.0 / 1.3 dB (15 s: 1.7 / 1.3; whole
  song: 3.2 / 1.9; the source itself at the same points: 3.2 / 1.4). The repainted range stays on the source's beat
  grid: onset cross-correlation lag 0 ms in every case; similarity to the source's onsets 0.89 whole, 0.76 at 30 s,
  0.66 at 15 s, 0.75 XL sft at 30 s. The range comes out about 1.5 dB louder than the source's (whole: 0.4 dB).
- **The pack's levelling moves the whole output** (-1 dBFS peak): the samples outside the range came back 1.0 dB
  quieter (0.76 dB on XL sft), whole song or window, not bit for bit. Dividing that gain out leaves them at -83 dB of
  the source. Phase 3: a windowed repaint skips `level` (or divides the gain out) before the splice.
- **A re-split changes the stem only near the range**: the new song's htdemucs drums differ from the old by -29 dB 2 s
  out and -75 to -81 dB (float noise) from 4 s; BS-Roformer-SW -16 to -27 dB up to 8 s, -38 to -59 dB beyond (its
  chunking). Splitting only the 92 s window instead of the song gives drums within -20 dB (htdemucs) / -24 dB
  (Roformer) of the whole-song split inside the range, at about half the time. **Split the window** (design change).
- **Swap, 30 ms equal-power**: the largest sample step inside each fade is 0.4-1.2 times the 99.9th percentile step of
  the 4 s around it (the old stem: 0.3-0.8), no click; the new drums sit on the old grid (lag 0 ms, onset similarity
  0.88 htdemucs, 0.86 Roformer). Beat-snapped edges put the fade on a downbeat hit (the exit edge's 1.24): left as is.
- **Stem only fails on drums.** The isolated htdemucs drum stem repainted (30 s window, caption "punchy acoustic drum
  kit, solo drums, no other instruments", instrumental): re-split, the range is **67 % not drums** (bass -3.4 dB,
  other -6.7 dB of the total); the old drum stem and Via song's new one: 0.0 % (bass and other under -42 dB). Timing
  holds (lag 0 ms) but it adds a band. Via song stays the route; Stem only is kept as the owner's chip with a warning
  (open question to the owner: hide it).
- Memory: repaint then split one after the other, as planned; ACE-Step resident 23 GB plus a Roformer child 6.5 GB fits.

## Phases 2-4 as built (2026-12-08, branch feat/mixer-regenerate)

Owner: "Approve, build it". API 1.155 (contracts/README.md "Mixer: regenerate"). Calls made while building:

- **Split the whole new song, not the 92 s window** (spike design change 2 not taken). A window split gives a stem as
  long as the window, so its take would need an offset in the clip mapping and Versions could no longer require one
  length; the whole song keeps every version full length and aligned. Cost: +3 s with htdemucs, +47 s with
  BS-Roformer-SW on a 3:30 song. Revisit if the Roformer time matters (an `offset_s` on a stem take).
- **The window goes back unlevelled** (spike design change 1): `context_s` > 0 skips the pack's -1 dBFS levelling
  and puts the decoded window into the whole source; a peak over 1 is still divided out of the generated part first.
  `context_s` defaults to 0 (Create's Repaint unchanged); studio sends 30.
- **Versions**: the clip take's stack, filtered to the same `audio.stem` and a length within **10 ms** (the plan said
  1 ms; a 44.1 kHz split of a 48 kHz song can round past it). A split's stems share one stack, hence the stem filter.
- **The filed stem** joins the old stem's stack with its `stem`, `stem_of` (the original song, so the page still
  groups it) and title; the old stem is added as a parent. The split's other stems are soft-deleted.
- **Placing**: an edge within 50 ms of the clip's own is not split; the 30 ms crossfades are centred on the cuts
  (each side plays 15 ms past). A changed clip fails the regenerate with `Clip changed · in Gallery`.
- **The fake**: no echo cover; echo-repaint of the whole take stands in for Cover and New take.
- **Tool arg**: regenerate_part's take count is `count` (create_mix already has a `takes` list in the same args).
- **Card**: the generate card (Part, Mode, Route, Model, Takes, Time); Stem only notes "may add other instruments".
- **Estimate**: plan 66's measured rates, linear in the seconds heard; the 2B turbo is a guess (0.7x XL turbo).
- **Stop** deletes the row after cancelling its runs; a failed one is cleared the same way. No message kinds added.
- **A failed run** shows the regenerate failed when read (no projector hook on failure).
- Migration `00091_mix_regens.sql` (00090 is taken by plan 65's branch).

Left for later phases: the page (phase 5: range, popover, running lane, Versions with A/B, menus, design system),
the ace_step GOTCHAS numbers, Lego (phase 7), a contract test from range to undo (phase 6).

## Phase 5 as built (2026-12-09, branch feat/mixer-regenerate-web)

The page (web_service components/mixer/regen.tsx, tracks.tsx, menus.ts, mixer.tsx; lib/mixer.ts). Calls made:

- **Range**: ⌥ drag on a clip, ⌥ click on a section chip (its Repaint section), or a menu. Edges snap to the beat when
  the mix has a bpm, else 0.1 s (the popover's Snap chip switches to 0.1 s); the edge handles drag inside the clip.
  Esc or the range menu's Clear drops it. A menu's Repaint section with no range drawn takes the section under the
  playhead within the clip (else 16 s from it).
- **Popover**: the style box starts empty (empty sends no `text`: studio uses the source's caption; the page has no
  caption to pre-fill). Repaint is greyed without a range. The estimate is studio's `regenEstimate` twin, times the
  takes; no "· Mac" (the page does not know the host). Via ▾ shows on stems only; Lego greyed "base model" until
  phase 7. A refusal from studio shows in the foot.
- **Running**: the page reads the mix every 2 s while a regenerate runs (ponytail: polling; the run events if slow).
- **Versions**: a row's press plays it at once (MixEngine.preview, not saved); the heard row's faint ✓ saves it (the
  `clip` op's take_id). The board's per-row mode word ("Repaint") is left out: MixTake has no mode.
- **Menus**: Regenerate part (clip, strip on the clip under the playhead) greyed "Music only" for a take that is not
  music and "Running" while one runs on it; Versions › (wildcard `clip.versions.*`); the range menu (`range.*`, `on:
  range`); Repaint section on a section chip: the picked track's clip under the whole section, else every stem of one
  song there in line (flow 5), else the first music clip.
- **Assistant**: the summary adds `range`, `regens` and a clip's `version` ("3/3"); `range` is a menu name. The run card
  for regenerate_part is studio's generate card (built in phase 4); the page reads the mix again when the chat moves.

## Phase 7 as built: Lego (2026-12-09, branch feat/mixer-lego)

Owner: "Approve, build it" (decision 8: Lego now, the 2B base first). API 1.156 (contracts/README.md "Mixer:
regenerate", Lego). Official usage followed: ACE-Step 1.5 INFERENCE.md "4. Lego (Base Model Only)", GRADIO_GUIDE.md
"Lego Mode", constants.py TASK_INSTRUCTIONS / TRACK_NAMES (linked in the pack's assistant.md).

- **Runner**: ace-step variant `base-2b` (row 49's; `ACE-Step/acestep-v15-base` at e432212f, MIT; component `transformer_base`,
  fp32 as the 2B turbo, 50 steps with APG guidance 7) and stage `lego` (`track` of the twelve, `context` rows summed
  from 0 s, `span`, `context_s`), workflow `ace-step-lego` (hidden: never listed, never an offer; runs via the Mixer).
  The part comes out alone, as long as the context, silent outside the range (10 ms ramps), at its own level (no
  -1 dBFS levelling: it sits in a mix). BPM, key and time are not sent (upstream's Lego sets none); lyrics only for
  a vocal part. Any other variant: `Lego runs on the 2B base model`.
- **Weights**: at the merge into alpha.11 (2026-12-09) the variant is alpha.13 row 49's `base-2b` (already built:
  `ACE-Step-1.5/acestep-v15-base/`, beside the turbo, `ModelRef.files` counting it apart); the branch's own
  `ACE-Step-1.5-Base` folder was moved back there (same volume, a rename) and its link removed. Lego adds only its stage.
- **Studio**: `mode: new_part` + `track` on one clip and a 3-90 s range: the context is the clip's song (a stem: every
  stem of its song on the mix covering the range, in line; else the clip's own take); placed as a new track after the
  clip's, named by the part ("Strings"), one clip on the range; take titled "<song> · Strings"; a second take is its
  version. `via: lego` on a stem (repaint, new_take): its part made against the song's other stems (itself left out,
  so it is made anew, not copied), filed and placed as Via song's result. Refusals: `Name the part`, `One clip for a
  new part`, `16 tracks at most`, `Lego can't cover`, `Lego can't make other`, `No other parts on the mix`.
  Estimate: 0.76 s per second heard (measured below). Fake: echo-repaint on the first context take.
- **Page**: the popover's New part tab (Part ▾ of twelve, the "2B base" chip, Takes, Snap), Via ▾ Lego on a stem
  (greyed on Cover, for `other`, on several stems), Add + › New part, range › New part, Regenerate part › New part.
  Board RG6 drawn first; design system MixerRegenerate (and the artifact) updated.
- **Assistant and helm mcp**: regenerate_part `mode: new_part`, `track`, `via: lego`; the card's Route "Lego ·
  Strings", Model "2B base".
- Decided alone: no Lego for `other`; text default the part's name; a whole-clip New take via Lego hears the whole
  song (no window); the part keeps its own level; Lego never offered in Create (its rows context does not fit Create's
  one-source span editor).

**Measured** (M5 Pro 64 GB, MPS, torch 2.15, in-process bench, the dev runner idle): a 2:00 instrumental made by the
pack (XL turbo, plan 83 s + compose 54 s + decode 15 s, 25.4 GB), then Lego "strings" on 48-80 s with 30 s each side
(92 s heard), 50 steps, guidance 7:

| Lego, 2B base | Lego s | Decode s | Peak | Resident |
|---|---|---|---|---|
| first ever load (weights read from the T9) | 139.6 | 10.0 | 22.0 GB | 11.5 GB |
| cold, files cached | 77.1 | 3.3 | 22.0 GB | 11.5 GB |
| **warm** (another seed) | **66.4** | **3.3** | 22.6 GB | 11.5 GB |

The part is not a copy of the song (correlation with it in the range -0.01); silent outside the range (peak 0);
-11 to -18 dB RMS inside; its energy sits in the cello range (seed 7) or the upper mids (seed 8). **No listen test
yet** (open point below). Files: scratchpad, not kept.

### Open after phase 7

1. Listen test: is it strings, does it fit the song; Lego vs Via song on a stem (plan row 7's "listen test").
2. XL base (~9 GB) after the owner's OK on its download (not downloaded).
3. New part on a song that is not split hears the whole song, its own part included (fine for a part it lacks).

### Review fixes (2026-12-09)

A read-only review of phases 2-7 found nine points; fixed on feat/mixer-lego:

1. A cover (and New take, which runs a cover) lasts exactly its source's samples (decode pads or cuts; the VAE rounds
   to 1920-sample frames, up to 40 ms off, more than the 10 ms a version may differ).
2. Takes 2: a failed run no longer fails the regenerate while the other take can still place; a chain that fails
   cancels the open runs; a placed one whose other take failed is done (it leaves the list).
3. A refused placement keeps the filing: the take is a version, the split's other stems are deleted.
4. The estimate costs the re-split on the whole song (studio and page).
5. A stem split from a regenerated song keeps that song as `audio.song_now` (stem_of stays the shared original, for
   siblings); the next Via song repaints song_now when all clips agree, so the model hears what plays.
6. Lego's context: one take per part, the clip under most of the range (a stem cut into pieces still counts).
7. Stop cancels the runs before locking the regenerate (the projector's order: a run, then the row); the chain's
   cancel skips runs Stop holds.
8. Via lego splits at any edge over 10 ms (Lego is silent outside the range); song and stem keep 50 ms.
9. Call: `base-2b` stays in Create's Model chooser (the base does every task upstream: compose, repaint, cover,
   extend; slower, 50 steps). The Assistant card's Time is the estimate times takes (the phase 7 report said the
   reverse).

## Open points

1. **Default route for a stem.** **A Via song** (mix, split, swap; ≈ 1:10) · B Stem only (≈ 30 s, may drift) · C hide
   Stem only until the spike. Default **A, with Stem only offered** (one chip item, no extra code).
2. **Repaint window.** None (whole song, ≈ 95-230 s) · **15 s each side** · 30 s each side. Default 15 s, set by the
   phase 1 spike; cost 4 h in the runner.
3. **Default model for regenerate.** **XL turbo** (fast) · XL sft (best, ~2.5× slower) · 2B turbo. Default XL turbo;
   the chip keeps the others.
4. **Where a range result lands.** **Its own clip with crossfades** (versions per section, Undo native; `crossfade` and
   `take_id` in the mix doc, ~12 h) · a spliced whole-stem take by a media job (~8 h, one clip, versions of the whole
   stem). Default the clip.
5. **Takes per run.** **1** · 2 (A/B at once, double time). Default 1, chip for 2.
6. **Intermediate takes.** Keep the repainted full song as a version of the source **yes**; keep the split's other
   stems **no** (deleted after place). Default as bolded; costs nothing.
7. **Flow 5, a section on every stem of a song.** **Build it in phase 5** (one run serves all stems) · later. Default
   build (~3 h).
8. **Lego.** Phase 7 after the spike · **candidate only, owner decides after phase 6** · now. Default candidate; when
   picked, **2B base** first (4.7 GB, Mac and NVIDIA) then XL base (~9 GB). The download waits for the owner's OK.
9. **Snap.** **Beat when the mix has a bpm**, else 0.1 s · bar · off. Default beat.
10. **Card for regenerate_part.** **None** (as split_stems) · a run card with the estimate. Default none.

## Not in this plan

Extract (ACE-Step's own stem separation: we have htdemucs and BS-Roformer), Complete (a whole arrangement from one
part), MIDI or piano roll, Extend inside the Mixer (Create has it).

## Decided by the owner

1. Route for a stem: **Via song** (mix, split, swap), Stem only kept as a chip (owner, 2026-12-08: "Via song").
2. Repaint window: **30 s each side** of the range; phase 1 measures the time (owner, 2026-12-08: "30 s each side").
3. Default model: **XL turbo**; the chip keeps XL sft and 2B turbo (owner, 2026-12-08: "XL turbo").
4. Range result: **its own clip with crossfades**, versions per section (owner, 2026-12-08: "Own clip + crossfades").
5. Takes per run: **1**, a chip for 2 (owner, 2026-12-08: "1 (chip for 2)").
6. Intermediate takes: **keep the repainted full song** as a version of the source; **drop the split's other stems** after placing (owner, 2026-12-08: "Yes").
7. A section on every stem of a song: **build it in phase 5** (one run serves all stems) (owner, 2026-12-08: "Build it now").
8. Lego: **now**; download the **2B base** (`ACE-Music/acestep-v15-base`, MIT) first, XL base after (owner, 2026-12-08: "Now (download base)"). Lego moves from candidate to a phase of this build.
9. Snap: **beat** when the mix has a bpm, else 0.1 s (owner, 2026-12-08: "yes beat").
10. Card: **a run card** with the estimate before regenerate_part runs, in the Assistant (helm mcp runs it as asked) (owner, 2026-12-08: "Run card").

## Lego on the XL base (alpha.13 row 57, 2026-12-09)

Owner: "The XL base model for Lego download it" (downloaded to `ACE-Step-1.5-XL-Base`; the Create variant `xl-base` is
row 56). API 1.157: `variant` `base-2b` (default) or `xl-base` picks Lego's model; the bases are for Lego only (422
`variant is turbo-2b, xl-turbo or xl-sft` elsewhere). Same stage and settings (50 steps, APG 7); only the model differs.
Page: the New part popover's Model chip is "2B base ▾" (2B base ✓ · XL base "richer"); the Assistant card and
`regenerate_part`/helm mcp take `variant: xl-base`.

**Default decided: 2B base.** The XL base card says "higher quality ... richer audio" in general and names no Lego
advantage; XL base is about 12 % slower (0.85 vs 0.76 s per second heard) and has the larger peak (23.0 vs 22.1 GB).
No listen test says it holds for Lego, so the cheaper one stays the default; the chip is one tap. Revisit after the
open listen test.

Measured (M5 Pro 64 GB, MPS, 92 s heard: 32 s part, 30 s each side, 50 steps, guidance 7, a synthetic context):

| Lego, XL base | Lego s | Decode s | Peak | Resident |
|---|---|---|---|---|
| first run, DiT already read once | 91.2 | 3.3 | 21.7 GB | 11.8 GB |
| **warm** (another seed) | **74.3** | **3.6** | 23.0 GB | 11.8 GB |

Estimate: 0.85 s per second heard (studio `legoXLPerS`, web `LEGO_PER_S`).
