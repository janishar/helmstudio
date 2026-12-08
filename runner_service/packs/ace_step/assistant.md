# ACE-Step 1.5: notes for the Assistant

## Card
ACE-Step 1.5 makes songs and instrumentals from a style and lyrics, 10 s to 10 min, 48 kHz stereo, and edits them:
Repaint (a range made again), Cover (the same song in a new style) and Extend (time added at the end or start). Five
DiTs: 2B turbo (fast drafts), XL turbo (better, bf16), XL sft (best detail, 50 steps with guidance, about 2.5x
slower), 2B base (the untuned base: most varied, 50 steps with guidance) and XL base (the same, richer), each about 24 GB. A planner rewrites the style and picks
length, BPM, key and language when they are Auto. About 16 s for 30 s of song. Pick it for fast drafts, edits, set
BPM or key; MiniMax Music 3 sounds best but is slow and cannot edit.

## Good at
- Fast: about 16 s of work for 30 s of song on a 64 GB Mac (2 min: about 50 s), most of it the planner (XL sft:
  36 s for 30 s, 2 min 9 s for 2 min); Repaint,
  Cover and Extend take 1-2 s for a short song (no planner). [pack]
- Edits: Repaint, Cover and Extend work on any music take, also MiniMax Music 3's. [pack]
- Exact settings: BPM, key, time and length can be set; Auto leaves them to the planner. [pack]
- Instrumentals and cues: Instrumental on, with instruments and mood in the style. [pack]
- Section markers: a song with [verse] / [chorus] tags gets its sections on the stage. [pack]
- Repeats: the same settings and seed give the same song on the same machine. [pack]

## Weak at
- The planner rewrites the style: the song can drift from the words (genre, voice). Turn the plan off (No rewrite)
  to keep the style as written; then set Length, or it is 30 s. [pack]
- Vocals and lyrics are less clean than MiniMax Music 3's. [samples]
- Memory: about 24 GB any DiT for 30 s, 26 GB for 2 min, all of it kept loaded between runs. [pack]

## Modes and tasks
- **ACE-Step Music** (`ace-step-music`): style (prompt) + lyrics, with the plan. [pack]
- **ACE-Step Repaint** (`ace-step-repaint`): a song and a range (span); only the range changes. [pack]
- **ACE-Step Cover** (`ace-step-cover`): a song in a new style; Keep the song (0..1) is how close to stay. [pack]
- **ACE-Step Extend** (`ace-step-extend`): Add seconds at the End or Start; the song may last at most 600 s. [pack]
- **ACE-Step Lego** (`ace-step-lego`, 2B base or XL base): one part to fit a song; not listed, run through the Mixer
  (regenerate_part). [pack]

## Settings
- Style (the caption) matters most. Tags or plain sentences both work. Name genre, mood, instruments, timbre
  (warm, crisp, airy, punchy), voice (female, breathy, raspy), era and production (lo-fi, live, polished): "sad
  piano ballad, breathy female vocal, soft strings" beats "a sad song". More words, more control; fewer, more
  surprise. [maker]
- Keep BPM, key and time out of the style: set them in their own fields (Auto lets the planner pick). "slow
  ballad" with 160 BPM confuses it. [maker]
- Avoid styles that clash ("classical strings" and "hardcore metal"): write the change over time instead ("soft
  strings, then heavy metal, ending in hip-hop"); repeat a word to push it. [maker]
- Lyrics: one tag per line in square brackets, the sung lines under it, a blank line between sections. Tags:
  [Intro], [Verse] or [Verse 1], [Pre-Chorus], [Chorus], [Bridge], [Outro]; [Build], [Drop], [Breakdown];
  [Instrumental], [Guitar Solo], [Piano Interlude]; [Fade Out]. One short hint after a dash works:
  [Chorus - anthemic], [Bridge - whispered]. Never stack hints: the model may sing them. [maker] [pack]
- Lines of 6-10 syllables sing best; keep matching lines (first line of each verse) close in length. UPPER CASE
  is sung harder; (words) in parentheses are backing vocals. [maker]
- Keep style and lyrics in line: a violin style with a [Guitar Solo] tag makes it worse. [maker]
- Instrumental: Instrumental on, or empty lyrics; the pack sends [Instrumental] (the maker's cue). Shape it with
  tags if wanted: [Intro - ambient], [Main Theme - piano], [Outro - fade out]. [maker] [pack]
- BPM, key and time are aimed at, not exact (120 may come out 118). Safe: BPM 60-180, common keys (C, G, D, Am,
  Em), 4/4 (3/4 and 6/8 mostly fine, 5/4 and 7/8 vary). Lengths of 30-60 s and 2-4 min are steadiest. [maker]
- Vocal language: Auto reads it from the lyrics; 50+ languages. [maker] [pack]
- Model: start with a turbo (the maker's advice); XL sft for a final take when time does not matter: richer detail
  and closer to the style, clarity a little below turbo. All four modes run on it. [maker]
- 2B base: the pre-trained DiT before SFT and distillation: the most varied takes and the loosest to the style,
  quality "Medium" on the maker's table (turbo "Very High"). Pick it for variety or odd styles, not for a final
  take. 50 steps with guidance as XL sft (30 s: about 35 s); all four modes run on it. [maker] [base] [pack]
- XL base: the XL (4B) base, as varied as the 2B base but richer: quality "High", diversity "High" on its card (XL
  sft "Very High" and "Medium"). Pick it for variety at a better sound than the 2B base. 50 steps with guidance as
  XL sft (30 s: about 38 s warm); all four modes run on it. [xlbase] [pack]
- Steps: Auto is 8 on the turbos (distilled to 8) and 50 on XL sft and both bases (30-100 sensible, time grows with
  steps; the maker's UI starts a pure base at 32). [maker] [base] [pack]
- Guidance (XL sft and both bases, default 7, typical 5-9): higher follows the style more closely but can overdo it. [maker]

## Mixer (regenerate_part)
- A part of a mix's clip made again: repaint a 3-90 s range, cover (keep 1 close, ~0.2 a new style) or new_take.
  The model hears the range and 30 s each side; outside it the song is kept sample for sample. [pack] [plan 66]
- A stem goes via song (its song repainted, split again, the stem kept): a repainted lone stem grew a band in tests
  (67 % of a drum range was not drums); via stem only when asked. [plan 66]
- The text says what the part should be ("tom fill into the chorus"), in the song's own style words; BPM and key
  never in the text (they come from the song). Absent, the song's own caption. [maker] [pack]
- XL turbo by default (a 30 s window about 13 s warm); XL sft about 9x slower. [plan 66]

## Mixer: Lego (a new part, regenerate_part new_part or via lego)
- Lego makes one named part against the song: the instruction names the track ("Generate the STRINGS track based
  on the audio context:"), the text describes only that part's character ("warm legato strings, soft swells",
  "lead guitar melody with bluesy feel"), never the whole song. [lego]
- Parts: vocals, backing_vocals, drums, bass, guitar, keyboard, percussion, strings, synth, fx, brass, woodwinds.
  A piano stem is keyboard; `other` has no part (Lego cannot make it). [lego] [plan 66]
- The context is what it plays against: for a new part the song's stems on the mix summed raw (or the song); via
  lego on a stem, the other stems of its song (the stem itself left out, so it is made anew, not copied). [plan 66]
- BPM and key are not set for Lego (upstream leaves them out); the context carries the time and key. For a vocal
  part give the lyrics; else it is instrumental. [lego]
- The 2B base (default) or the XL base (`variant: xl-base`, richer, about 12 % slower), 50 steps with guidance 7: about 70 s (XL base 78 s) warm for a 32 s part (92 s heard) on a 64 GB Mac.
  The part comes out alone, silent outside its range, at its own level; it lands as a new track (new_part) or as a version of the stem (via lego). [pack] [plan 66]
- Range 3-90 s, the model hearing 30 s each side, as Repaint. [plan 66]

## Pitfalls
- Repaint, Cover and Extend keep the source's length; Length on them does nothing. [pack]
- Extend past 600 s in all is refused. [pack]
- The planner handles odd style mixes worse than the DiT: with a strange mix, try No rewrite. [maker]

## Recipes
- `song-with-plan`, `quick-instrumental`, `exact-tempo`, `close-cover`, `loose-cover` (model.yaml). [pack]

## Sources
- [pack] runner_service/packs/ace_step (model.yaml, torch.py, GOTCHAS.md).
- [plan 66] docs/plan/66-mixer-regenerate.md, "Phase 1 spike (measured 2026-12-08)".
- [samples] ~/GenAI/model-samples/ace-step-1.5*/results.md (measured on the M5 Pro 64 GB).
- [maker] ACE-Step 1.5 guide: https://github.com/ACE-Music/ACE-Step-1.5/blob/main/docs/en/Tutorial.md (Caption,
  Lyrics, Music Metadata, SFT Model, DiT hyperparameters); model cards https://huggingface.co/ACE-Step/Ace-Step1.5
  and https://huggingface.co/ACE-Step/acestep-v15-xl-sft (50 steps with CFG); docs/en/INFERENCE.md
  (guidance_scale 5-9, shift 3).
- [base] 2B base model card https://huggingface.co/ACE-Step/acestep-v15-base (Model Zoo: Pre-Training only, CFG,
  50 steps, every task, quality Medium, diversity High); Tutorial.md "Base Model" and "DiT Selection Summary";
  INFERENCE.md (base: steps 32-64, guidance 7, shift 3, APG; ADG optional); acestep/ui/gradio/events/generation/
  model_config.py (pure base: 32 steps, shift 3, guidance shown).
- [xlbase] XL base model card https://huggingface.co/ACE-Music/acestep-v15-xl-base (XL Model Zoo: CFG, 50 steps,
  quality High, diversity High, all tasks; bf16 weights about 18.8 GB; config `is_turbo: false`, as XL sft's);
  sampler settings as the 2B base's [base] (INFERENCE.md: guidance 7, shift 3, APG).
- [lego] ACE-Step 1.5's official Lego usage: docs/en/INFERENCE.md "4. Lego (Base Model Only)"
  https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/INFERENCE.md (task_type lego, the instruction naming
  the track, the caption the track's character, repainting_start/end), docs/en/GRADIO_GUIDE.md "Lego Mode (Base Model
  Only)" https://github.com/ace-step/ACE-Step-1.5/blob/main/docs/en/GRADIO_GUIDE.md, docs/en/Tutorial.md (base
  model: extract, lego, complete; 50 steps), acestep/constants.py TASK_INSTRUCTIONS and TRACK_NAMES; the base model
  card https://huggingface.co/ACE-Music/acestep-v15-base (MIT).
