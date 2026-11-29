# 47 · Revoice a video take

alpha.9 row 26 (owner, 2026-11-29: "plan revoice as a feature in helmstudio", after the proof of concept: "yess the
revoice works"). Board: docs/mock/Revoice.dc.html; menus: docs/mock/ContextMenus.dc.html frame 16. Contract 1.122 (1.121 went to
model guide files on another branch). Owner, 2026-11-29: "Yes, build it"; built phase by phase (below).

## The feature

Revoice a video take: separate the speakers and give each one a chosen voice, keeping the timing so the lips still
match. The picture is never touched (its stream is copied), and the background stays under the new voices.

## What the proof of concept showed (2026-11-29, ~/GenAI/revoice-poc/REPORT.md)

On The Lost Lamb shot 1 (5.17 s, Tom then Pip), on the M5 Pro, times with model loads:

| Step | Tool | Time |
|---|---|---|
| Separate | htdemucs: vocals = dialogue, the rest = background (MPS) | 2.7 s |
| Diarize | DiariZen wavlm-large-s80-md (CPU) | 2.9 s |
| Convert | Seed-VC v2, timbre only so the length is fixed, 30 steps (MPS); Chatterbox VC as A/B: 8.5 s | 15.6 s |
| Fit, mix, mux | each segment cut or padded to its exact sample count, loudness matched, 10 ms fades, video copied | 0.8 s |

About 22 s for the whole shot. Timing exact to the sample; the video packets identical (same MD5); speaker similarity
at the same-voice baseline (Tom 0.77 against 0.69, Pip 0.54 against 0.47). The gaps: Pip's "Baa!" was not found as
speech and dropped out of the mix; Bandit v2 put the cartoon voice in effects; the take had no background to test; Seed-VC
crashed on MPS on a 3.9 s segment ("Output channels > 65536"). The four tools pin clashing torch and transformers
versions (torch 2.15, 2.1.1, 2.5.1, 2.6), so the POC ran four venvs.

## Where it shows

- **Gallery**: a video take's menu, **Revoice…** (`take.revoice`), after Edit. Also on an audio take (a voice line with
  two speakers works the same, with no picture to copy).
- **Magic**: a shot block with sound, **Sound › Revoice…** (`sound.revoice`, in `soundItems`, so the sound strip's
  own menu has it too). The result is a new take on the block, shown as its take, with a "Revoiced" mark; Compare
  takes has both. Speakers are guessed from a dialogue tied to the shot: each line's speaker (an asset) is matched to
  the speaker found at that time, and its voice is picked for it.
- **Timeline**: a V1 clip with sound, **Revoice…** (`clip.revoice`, beside Detach sound). The result is a new take; the
  toast "Revoiced · Shot 2" has **Use on clip** (the `replace` op on the clip, in and out kept: Undo puts the old one
  back). Greyed "Put sound back first" on a clip whose sound is detached.
- **The Assistant and helm mcp**: `find_speakers` and `revoice` (args per speaker), and the guides say when.

## The dialog (board frames 1 to 3)

- **Find speakers** runs by itself when the dialog opens (about 6 s for a short shot, under every limit, so no card):
  "Finding speakers… separating the dialogue". A take scanned before opens at once (the scan is kept, as take facts are).
- The take plays at the top with **All / Dialogue / Background** (the stems the scan made), and under it one row per
  speaker: a coloured time strip with its spans over the take's length, a play button that plays that speaker's
  spans, the seconds, and a **Voice** pick: the board's characters' voices (Magic), library voices with a clip, **Any
  take…** (the Gallery picker, audio takes and videos with sound, with a trim), or **Keep as is** (the default
  outside Magic).
- **Other sounds**: sound in the dialogue that is not anybody's speech (the "Baa!") is a grey row: "1 sound not found as
  speech · kept as it is", each span with **Give to ›** a speaker. Overlapping speech is a hatched row: "0.4 s where
  both speak · kept as it is".
- **Background**: the level the scan measured ("−62 dB · almost none") and a slider −24 to +6 dB, 0 by default.
- **Run** shows the estimate ("about 20 s on mac-studio") and is greyed "Nothing to change" while every speaker keeps
  and the background is at 0 dB. A target from a take asks the clone tick first: "I have the right to use this voice"
  (the cloned voices' rule); library voices already have it.
- **Running** (frame 4): Separate, Find speakers (done from the scan), Convert Tom, Convert Pip, Mix, each ticked as it
  ends; Stop. **The result** (frame 5): the new take next to the original, both players in step, A/B switch, the
  timing line ("Timing exact · picture untouched") and per speaker "Tom → Tom's voice".

## How it runs: a runner pack, `revoice`, in the native env

**Picked: a runner pack, not the media-tools plugin.** Media tools is a 512 MB Alpine container with no GPU (Docker
cannot reach the Apple GPU), a 30 s cap per call and every risk flag false; revoice needs about 4 GB of weights, the
GPU and more than 20 s. A pack also gets the Models page, downloads, presence, the memory plan, placement on GPU hosts,
progress and Stop for free.

**Picked: the `native` env, the models in a child Python process** (`core.child.run`, as zonos3 and SGLang run), not
the torch runner itself:

1. Their pins clash with the torch env (Seed-VC wants transformers 4.46 and numpy < 2; the env holds transformers
   ≥ 5.23 and numpy ≥ 2): planned as a child venv of its own. Built (2026-11-30, alpha.9 row 30): Seed-VC runs on
   the env's pins, so the models' packages are the runner's `revoice` extra on the runner's own torch, Python 3.14
   (no second venv); the child is still its own process (`python -I`).
2. Seed-VC's code is GPL-3.0: it runs in its own process from a pinned download and is never vendored into this
   Apache-2.0 repo nor imported by the runner.
3. Nothing stays resident after a run (the child exits), and the run's memory is measured with the child's.

The cost is the model load on every run (a few seconds, already inside the POC's times).

- **Layout**: `runner_service/packs/revoice/`: `model.yaml` (variants, components, stages, peak), `native.py` (the
  stages: write inputs, call the child, build the Video value as ltx does), `child/` (the scripts: separate, diarize,
  convert, mix, from the POC's), `workflows/1-revoice-scan.json` and
  `workflows/2-revoice.json`, `assistant.md`, `GOTCHAS.md`, `licences/`. The models' packages are the `revoice` extra
  of runner_service/pyproject.toml (DiariZen a git dependency pinned by commit), synced with the torch one
  (`uv sync --extra torch --extra revoice`; uv sync is exact, so a sync without it removes them). `make revoice`
  fetches Seed-VC's pinned commit into the runner's cache, never into git (the runner does it on
  the first Revoice too).
- **One venv if it holds**: phase 0 tries htdemucs, DiariZen and Seed-VC (and Chatterbox) together on torch 2.15; only
  a model that will not run there gets a venv of its own, with a reason in GOTCHAS.md.
- **Two stages**:
  - `revoice/scan` {source (media: video or audio, up to 120 s), separator, max_speakers (0 = auto, up to 8)} → a text
    answer (JSON): the speakers and their spans, other sounds, overlaps, background and dialogue levels. The stems
    stay in the runner's cache under the take's hash, so the run on the same host skips separating.
  - `revoice/revoice` {source, spans (rows), separator, converter, steps, background_db} → Video (or Audio for an audio
    source). `spans` are rows of {speaker (string, a name for people), start, end, target (media, optional, accepts
    audio, trim)}: every span with a target is converted; anything not converted keeps the original dialogue.
- **Steps inside the child**: separate (htdemucs by default; **Bandit v2** as the option for real-voice films, which
  kept ambience better) → diarize (DiariZen; skipped when the scan's stems and speakers are given) → convert each span
  (**Seed-VC v2** timbre only, 30 steps, by default; **Chatterbox VC** as the option) → fit each to its exact sample
  count, match its loudness, 10 ms fades → mix (background at its level + the converted spans + the original dialogue
  everywhere else) → mux with ffmpeg, `-c:v copy`, AAC 192k.
- **The MPS crash**: a span longer than 3 s is cut at its quietest 20 ms within 0.5 s of each 3 s mark (word gaps first),
  converted piece by piece and joined with a 40 ms crossfade; each piece is still fitted to its exact length. A piece
  that MPS still refuses is run again on CPU (`PYTORCH_ENABLE_MPS_FALLBACK=1` is set too, for missing ops), and the
  run's note says "1 piece ran on CPU". A 10 s single-speaker golden covers it.
- **Mac MPS and NVIDIA**: `devices: [mps, cuda]`. Diarize stays on CPU (it was 2.9 s there). On NVIDIA the same child
  venv with CUDA wheels, as a host process (NVIDIA native runners rule); untested until a GCP slot.
- **Times** (POC, 5 s shot): scan about 6 s, revoice about 17 s after a scan (22 s cold). The estimate until owners
  have their own rate: 10 s + 2.5 × the take's seconds. Peak memory not measured in the POC: phase 0 measures it,
  `peak_gb` 6 until then.
- **Weights** (about 4.3 GB, no gated model, no token): htdemucs 84 MB, DiariZen wavlm-large-s80-md 278 MB, wespeaker
  27 MB, Seed-VC v2 712 MB with hubert-large-ll60k 1262 MB, bigvgan_v2_22khz 449 MB, ASTRAL 156 MB, campplus 28 MB,
  the whisper-small tokenizer 4 MB; options: Bandit v2 DnR v3 447 MB, Chatterbox 1057 MB. Each a component with its
  repo and pinned revision, so the Models page shows presence, size and licence and downloads it. On the owner's Mac they
  are already on the T9 (`/Volumes/ALI T9/models/<name>/`, linked from `~/GenAI/models/<name>`), which is in the host's
  folder list (plan 40), so nothing is downloaded again; elsewhere Download puts them in the folder the user picks.
  The POC's SpeechBrain ECAPA (89 MB) was only for measuring and is not a component.
- **Licences** (noted; the owner's rule is that licence is not a filter): DiariZen weights CC BY-NC 4.0, Bandit v2 CC
  BY-SA 4.0, Seed-VC code GPL-3.0, htdemucs MIT, Chatterbox MIT (it adds Resemble's inaudible Perth watermark). The
  Models page shows each before a download, as for MMAudio's CC BY-NC.

## The take it makes

- A run's take, so `source` stays `create` (no new TakeSource): `made_with` is the revoice workflow with its spans and
  targets as resolved, `parents` the source take then each target take (a voice's clip take), the run's note says what
  was kept ("1 other sound kept, 1 piece on CPU").
- In the Gallery it sits next to the original, titled "<original> · revoiced", with the "Revoiced" mark (from
  `made_with.workflow_id`). In Magic it is a board run of the block (`MagicBlockRun.revoice_of` the take it changed),
  so it joins the block's takes like any run's; Run again makes a fresh take without the revoice.

## The gaps

- **A sound not found as speech** (the "Baa!"): the scan reports dialogue-stem sound outside every speaker's spans as
  `others`. By default the mix keeps the original dialogue there, so nothing drops out (the POC's mix lost it). **Give
  to ›** a speaker turns that span into one of theirs; in phase 2 a span can also be drawn on a speaker's strip by
  dragging, and its edges moved.
- **More than 2 speakers**: up to 8 rows; DiariZen finds the count, and **Speakers: Auto, 1 to 8** under More in the
  dialog runs the scan again with a hint when it got the count wrong. More than 8 is refused in words.
- **Overlapping speech**: one stem holds two voices there, and converting it would smear both. Kept as it is, hatched,
  with the warning; phase 3 tries a speech separation model on just those spans.
- **A speaker set to Keep**: their spans are not converted, the original dialogue plays there. All keep and background
  at 0 dB is "Nothing to change".
- **Errors in words**: "No speech found in this take" (the scan found no speaker); "Pip's voice has no clip: pick one of
  Pip's lines, or save a take as Pip's voice" (as 1.120); a target take that is gone; a source over 120 s.

## The contract (API 1.122)

- **The pack**: no new param type: rows, media and text answers as they are; `contracts/fixtures/registry/revoice.
  {nodes,workflows}.valid.json` canonical, test_packs checks them.
- **The scan**: `POST /v1/studio/takes/{take_id}/speakers` {separator?, max_speakers?} → 202 {run_id}; `GET
  /v1/studio/takes/{take_id}/speakers` → `SpeakerScan` {state: none | scanning | ready | failed, run_id, separator,
  speakers: [{id, label, spans: [{start, end}], seconds, guess?: {asset, voice_id}}], others: [{start, end}],
  overlaps: [{start, end}], background_db, dialogue_db, stems: {dialogue_url, background_url} (signed, 15 min), error?}.
  Kept per take and separator, as take facts are (on demand, then kept). Another user's take is 404.
- **The run**: `POST /v1/studio/takes/{take_id}/revoice` {speakers: [{id, target: {voice_id} | {take_id, in?, out?} |
  {keep: true}, spans?}], others?: [{start, end, to}], background_db?, separator?, converter?, consent?} → 202 {run_id}.
  Studio expands speakers into the workflow's `spans` rows (as a script expands into lines), resolves a voice to its
  clip, refuses overlapping spans, and runs it in the take's session. Magic: `POST /v1/studio/magic/boards/{board_id}/
  blocks/{block}/revoice` {revision, …the same} → a board run under the ask rule; `MagicBlockRun.revoice_of`.
- **Assistant tools** (`tools/catalog.json`, surfaces assistant and mcp, served by studio): `find_speakers` {take_id,
  separator?, max_speakers?} (waits up to 20 s, answers the scan; no card) and `revoice` {take_id, speakers: [{id,
  voice_id? | take {take_id, in?, out?} | keep}], others?, background_db?, separator?, converter?, board?: {board_id,
  revision, block}} → {run_id, seconds}, card `run` under the ask rule (as run_workflow). helm mcp lists both. The
  revoice `assistant.md` guide, and one line in the MiniMax H3 and LTX guides and the Magic director skill: "the
  picture is right but a voice is wrong: revoice the take, do not run the shot again".
- **Menu ids** (plan 46, listed in `tools/actions.json` items): `take.revoice` (on take), `sound.revoice` (on block,
  under `block.sound`), `clip.revoice` (on clip). Each opens the dialog; the Assistant uses the tools for the dialog's
  choices. Greyed reasons: "No sound in this take", "Turned off", "Put sound back first", "No Revoice model: Models".

## Phases (smallest useful first)

0. **Spike** (≈ 4 h): the child venv on torch 2.15 with htdemucs, DiariZen and Seed-VC v2 (one venv if it holds); the
   peak memory; the MPS chunking and the CPU retry on the POC's 3.9 s crash; pinned sources with SHA-256.
1. **Gallery Revoice, automatic speakers, Seed-VC** (≈ 16 h): contract 1.122; the pack (scan and revoice, htdemucs,
   DiariZen, Seed-VC, other sounds and overlaps kept, the Lost Lamb golden); studio's scan store, expansion and
   refusals; the web dialog, running state and result, `take.revoice`; `find_speakers` and `revoice` for the Assistant
   and helm mcp; the guides; the design system and the menus board. The full `make test` once at the end.
2. **Magic and the Timeline, spans by hand** (≈ 10 h): `sound.revoice` with the board run and the speaker guesses from
   a tied dialogue; `clip.revoice` and Use on clip; Give to › and drawn or moved spans; the Speakers hint.
3. **Options and the hard cases** (≈ 8 h): Bandit for real films, tested on a shot with an ambient bed against
   htdemucs; Chatterbox as the converter; a speech separation model for overlaps; the NVIDIA check on GCP.

## Calls made for the owner (2026-11-29, review on the board)

1. A runner pack, not the media-tools plugin (GPU, weights, time).
2. The native env with a child venv, not the torch runner: the clashing pins, GPL code kept out of the repo and the
   runner, nothing resident after.
3. Scan first, then run: two workflows; the dialog needs the speakers before you can pick voices, and the stems are
   reused.
4. Spans as rows of existing params (no new param type); per-speaker args only in studio's route and the tool.
5. Anything not converted keeps the original dialogue, so a sound not found as speech never drops out.
6. Overlaps kept as they are, with a warning, until phase 3.
7. Targets are clips: a character's voice and a library voice resolve to their clip; any audio take or a video's sound
   with a trim needs the clone tick; a starter voice with no clip is greyed (the 1.120 rule).
8. Defaults: htdemucs, Seed-VC v2 timbre only at 30 steps; Bandit and Chatterbox as options under More.
9. No new take source: a run's take, with `made_with` and `parents`.
10. Magic: a new take on the block; Timeline: a new take and Use on clip, never a silent replace.
11. The MPS fix: pieces of at most 3 s at quiet points, a CPU retry per piece.
12. Limits: 8 speakers, 64 spans, a source of 120 s at most.
13. The scan runs at once without a card (seconds of GPU); the revoice run follows the ask rule like any run.

## Decided by the owner (2026-11-29)

1. The child venv is built on first use, not shipped in the Mac app. (Since alpha.9 row 30 there is no child venv:
   the Mac app's runner venv carries the `revoice` extra; only Seed-VC's source is fetched on first use.)
2. No per-speaker Try; the full run is the preview.
3. The separated stems are not kept as Gallery takes (playable in the dialog only).
4. The result shows a small sync line (e.g. "timing exact · voice match 0.77").
5. The overlapping-speech model is picked in phase 3 after a test.
6. Phase 1's tests include a Hindi or Hinglish line.

## Phase 0: what the spike found (2026-11-29; packs/revoice/GOTCHAS.md)

- **One venv holds**: htdemucs, DiariZen and Seed-VC v2 on torch 2.15, torchaudio 2.11, transformers 5, numpy 2,
  Python 3.11 (`envs/revoice`, `make revoice`; since alpha.9 row 30 the runner's `revoice` extra on Python 3.14,
  bit-identical output); every fix is at run time in the child, nothing fetched is edited.
  Seed-VC's source and DiariZen come from the owner's forks (janishar/seed-vc, janishar/DiariZen; Seed-VC falls back
  to upstream), verified by commit: Seed-VC 51383efd, DiariZen 844f5555 (owner, 2026-11-30).
- **Diarize runs on the GPU, batch 2** (a departure: the plan said CPU): its own batch of 32 peaked at 28 GB on a
  120 s take; batch 2 holds 3.6 GB at the same speed, CPU is 4× slower; the speakers are the same.
- **Peaks**: scan 2.6-4.3 GB (120 s: 4.1 GB), run 5.2-5.4 GB, 6.9 GB when a piece reruns on CPU: `peak_gb` 4.5 and 7.
- **The MPS crash** is fixed as planned: the POC's 3.9 s segment ran in 2 pieces, 1 on CPU, timing exact.
- **Hindi and Hinglish** (`say -v Lekha`, `say -v Rishi`): 2 speakers found, timing exact.
- Lost Lamb: 9.5 s scan, 13 s run, the video packets identical. Pip's "Baa!" is too quiet in this take's dialogue
  stem to be reported as another sound; it still plays, as everything not converted keeps the original dialogue.

## Phase 1: as built (2026-11-30)

Built as planned, with these departures:

- **API 1.122**, not 1.121 (another branch took it). The registry's `sources` allow 8 repos (Revoice's helpers).
- **Two run workflows**, `revoice` (Video) and `revoice-audio` (Audio), on one stage with both outputs: a stage's
  output type is fixed, so studio picks the workflow by the take's kind. The fakes: `echo-revoice-scan`,
  `echo-revoice`, `echo-revoice-audio`.
- **Speakers are `S1`, `S2`, …** in the scan and in the spans rows, labelled "Speaker 1", …; a tied dialogue's names
  come with Magic (phase 2). The route already takes a speaker's own `spans` (for phase 2's drawn spans).
- **The stems** are uploaded as AAC under `u/<owner>/revoice/<hash>/<separator>/` for the dialog to play (never
  takes); the runner keeps its work folder (the sound and the stems) for the revoice run and sweeps it after 7 days.
- **The sync line's voice match** is the CAM++ cosine (Seed-VC's own speaker encoder, no extra model), not the POC's
  ECAPA: 0.71 and 0.66 on Lost Lamb.
- **htdemucs is not on the Hub**: the Models page downloads the other eight repos; htdemucs is placed by hand
  (GOTCHAS.md). Its licence block shows all of them (`revoice-weights`, must accept: DiariZen is CC BY-NC).
- **The Assistant's card** is the existing `magic_run` card ("Revoice “<take>”, about 23 s?"); a voice from a take
  always asks, and its Yes is the clone tick. helm mcp sends `consent`.
- **A revoice workflow is never a "Use in…" offer** (it has its own dialog); it still lists in Create and the Graph
  palette like any workflow (hiding it there is a follow-up).
- **The revoiced take** is titled "<original> · revoiced".
- **The web** (web agent): the Voice pick and Give to › use the shared menu instead of the drawn list with orbs; no
  host in the estimate; Close while running just closes.

## Phase 2: as built (2026-11-30)

- **API 1.123.** Magic: Sound › Revoice… (`sound.revoice`) posts `…/magic/boards/{board_id}/blocks/{block}/revoice`, a
  board run of the shot (the block's inputs hash, `MagicBlockRun.revoice_of`), so its take joins the block.
- **Guesses** come from the dialogues tied to the shot, by order of first speech (ponytail: not by the lines' times),
  on the scan routes' `board_id` and `block`: `ScanSpeaker.guess` and the asset's name as the label.
- **Timeline**: Revoice… (`clip.revoice`) and the toast's Use on clip. `replace` now also takes a revoice of the clip's
  own take (the fact `revoice_of`, `TimelineTake.revoice_of`), in check_timeline.py, edit.go and lib/timeline.ts; the
  web sends it straight to studio (the new take is not among the sequence's takes yet).
- **Spans by hand** and **Speakers** under More in the dialog; the routes already took `spans` and `max_speakers`.
- **Seams**: the child picks its separator, diarizer and converter from three tables (child/models.py), so another
  model is one entry (the owner is choosing the models again: phase 3's model work waits for that).
- The tools take `board`; helm mcp posts the Magic route for it.

## Open questions (answered above)

1. The child venv is about 2 to 4 GB: build it in the Mac app on the first Revoice (with progress) or ship it inside?
   The plan says on first use.
2. A short **Try** per speaker (3 s converted) before the full run, or is the full run (about 20 s for a shot) the preview?
3. Keep the stems (Dialogue only, Background only) as Gallery takes? The plan keeps them only in the runner's cache.
4. Show a measured sync line on the result (the loudness envelope against the original, the words Whisper hears)?
5. Phase 3's speech separation model for overlaps: pick on quality and size as usual, or skip overlaps?
6. Other languages (Hindi, Hinglish): Seed-VC is meant to be language-free; worth a check in phase 1's goldens?
