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

Windowed repaint: the runner cuts the source to the range plus **15 s** each side, repaints the middle, and splices the
window back into the full source (its samples outside the range kept bit for bit, as now), so the take stays full
length and aligned while the DiT sees about 62 s instead of 192 s. Phase 1 measures whether 15 s of context holds the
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

## Contracts (API 1.152 → 1.153)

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
| 2 | Contract 1.153: MixRegenerate, MixRegen, `Mix.regens`, `crossfade`, clip `take_id`, the repaint stage's `context_s`, tool `regenerate_part`, actions ids; contracts-check | 8 | |
| 3 | Runner: windowed repaint (`context_s`); studio: the regen chain (repaint → split → place), stop, rebase onto the latest revision, the crossfade and take_id rules, Go tests in fake mode | 22 | A place edit racing a user edit |
| 4 | Render and live engine: crossfades (ffmpeg twin and Tone ramps), preview of a version without saving | 10 | Preview vs export mismatch at the edges |
| 5 | Page: range on a lane (⌥ drag, section chip, snap), the popover (RG2), running lane (RG3), Versions with A/B (RG4), menus, Parchment; design system: Range, Regenerate popover, Versions list | 20 | |
| 6 | Assistant and mcp: `regenerate_part`, show_mix's versions, a contract test (fake mode) from range to A/B to undo; pack guide; release row; full `make test` | 10 | |
| | **Total (1-6)** | **~78** | |
| 7 | Lego (after the owner's OK on the base download): base variant, `lego` stage, context sum, "New part to fit", Via Lego; listen test against Via song | 26 | Base quality and speed on the Mac unknown |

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
