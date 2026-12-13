# Plan 81 · ACE Music V1 Flash song pack

**alpha.16 row 11** (owner, 2026-12-13: "plan ace music v1 flash integration is new pen weight model for music").
Planning only: this doc and the release row; no service code. Weights: the BF16 set downloaded to the T9 on the
owner's word (decision 1).

**Verdict.** ACE Music V1 Flash joins as a fourth song pack, `ace_music` (family `ace-music`, model
`ace-music-v1-flash`, Create name "ACE Music"): text to song (description + lyrics, up to 10 min, 48 kHz stereo) on
the **MLX runner** on the Mac, with its **ABC score** on the take (YuE2's score editing reused), **Cover** (new style,
same melody via the score) and **Retake** (keep up to a time, make the rest again). It is the best open model on its
makers' benchmark and much faster than YuE2 (about 0.3x real time on an M5 Max vs YuE2's 2x). Repaint, Extend and
Lego on its songs stay ACE-Step's, as for YuE2. About **54 h**.

## Decided by the owner (2026-12-13)

1. Weights: **BF16, the full version, on the T9** (owner: "use bf16 full version, download it to t9"): config.json
   + `lm/` (BF16) + `drafter/` + `dit/` + `decoder/`, 13.7 GB, at
   `/Volumes/ALI T9/models/ACE-Music-V1-Flash/` @ `24af681c`, linked into `~/GenAI/models/ACE-Music-V1-Flash`. The Mac
   variant runs the BF16 LM on MLX (upstream: 16-bit RTF 0.33 on an M5 Max, against 0.29 for 8-bit); the quantised
   LM folders are not fetched.

## Corrections from the scout

| Assumed (brief) | Found |
|---|---|
| A new model to add from scratch | ACE-Step **1.5** is already a pack (`packs/ace_step`, five DiT variants, Repaint, Cover, Extend, Lego). Flash is a **different model** from the same makers (ACE-Music, TimeDomain Inc.), not a sixth ACE-Step variant: it gets its own pack. |
| "ACE Music v1 Flash" is the hosted ACE Music v1 | Flash is the open-weight edition of ACE Music v1, trained for local use. The AA leaderboard Elo (1158, 2026-12-03) is the hosted v1's, not Flash's. |
| An ACE-Step-like DiT with a planner | Three models: a **looped Qwen3.5-2B LM** (24 layers run as 32; plan, optional ABC score, then music tokens at 25/s), a **DSpark drafter** (5 layers, speculative decoding), and a **2B flow-matching DiT** (16 evaluations per 30.72 s window) with a spectral decoder (iSTFT, 48 kHz stereo). Built on YuE2, SheetSage2 and ACE-Step 1.5 ideas. |
| Runs on torch like the other song packs | Upstream runs Apple silicon on **MLX for all three models** (no MPS path) and NVIDIA on **vLLM** (LM) + torch (DiT, decoder). The LM also has a transformers backend (`--lm-backend transformers`). So the Mac pack goes in the **mlx env** (`envs/mlx`), not the torch env. |
| Open licence (MIT, as ACE-Step 1.5) | Code Apache-2.0; **weights under the ACE Music v1 Flash Community License**: commercial use allowed; notify the licensor past USD 500 k yearly revenue; a "music generation service" needs a separate licence; **attribution required**: "ACE Music" linked to acemusic.ai on the creation or playback screen and the about/credits page, and in CLI help. No training other models on its outputs. Acceptance by use (no HF gate). Licence is not a filter: it shapes the UI line and open point 3. |
| Edit tasks like ACE-Step (repaint, extend, lego) | Only **cover** (from the song's transcribed score), **retake** (keep up to a time) and **score edit and re-render**. No repaint, extend, lego, stems or reference-audio timbre. No guidance or steps setting (evaluated without CFG). |
| One size | Repo 26.7 GB, but a run needs four folders: LM (BF16 3.9 GB, MLX 8-bit 2.1, MLX 4-bit 1.1, INT8/FP8/MXFP8 2.6, INT4 1.9), drafter 3.1, DiT 5.9, decoder 0.8. **Mac set: 11.9 GB (MLX 8-bit LM)**, 10.9 GB (4-bit). |
| Text encoder | Not named in the docs read; the DiT folder has its own tokenizer. Phase 0 finds it (and whether it is inside `dit/`). |

## The model, from its sources

- Inputs: a **description** (required: genre, voice, instruments, mood, production; ~30-600 characters, median
  ~350), **lyrics** (optional; empty or tags only = instrumental), together at most **4,096 characters**; **duration**
  up to 600 s (Auto: from the lyrics, at least 30 s); **bpm**, **key** ("F# minor"), **time signature**; **seed**
  (repeats on the same weights, backend and precision); per-stage sampling temperature (plan, score, music).
- Outputs: 48 kHz stereo audio; the **plan** (tempo, key, metre, length, language, caption); the **ABC score** when
  score-first is on (also MIDI and MusicXML upstream).
- Languages: about 30.
- Speed (upstream RESULTS.md, ~3 min songs): M5 Max 48 GB MLX 8-bit RTF 0.29 (4-bit 0.25, 16-bit 0.33), first audio
  10.7-16.9 s; RTX 4090 INT4 RTF 0.18; 8 GB RTX 5060 laptop RTF 0.56.
- Memory (M5 Max, MLX): LM + drafter 7.9 GB (4-bit), DiT + decoder 17 GB with MLX's buffer cache; about 25 GB peak.
- Upstream package: the `acemusic` Python package (models and inference, Apache-2.0) plus a Rust CLI; `uv sync
  --extra mlx` (Apple) or `--extra pytorch --extra vllm` (NVIDIA); Python 3.12+. Entry seen:
  `python -m acemusic.generate --models DIR --bits 8 --caption … --lyrics … --duration 30 --seed 7`.

Sources: [model card](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash) (main @ `24af681c6be59f85cca8213a898de2e0b854ea04`, 2026-12-12),
[licence](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE),
[repo](https://github.com/ACE-Music/ACE-Music-V1-Flash) (README, docs/HOW_IT_WORKS.md, docs/INSTALL.md,
docs/RESULTS.md, docs/PROMPTING.md), community builds
[MLX 8-bit](https://huggingface.co/cguldogan/ACE-Music-V1-Flash-MLX-8bit) and
[GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF) (not used: the official folder has its own MLX LMs).
Not yet read: docs/API.md, docs/COVER.md, docs/CLI.md, pyproject.toml (phase 0 reads them).

## Against the current music models

Quality: WildSongBench SongBench mean (makers' table, 192 prompts, no CFG; self-reported) and PER (lyric errors,
lower is better). Speed and memory: measured on our M5 Pro 64 GB unless marked.

| Model | SongBench | PER | Weights | Speed (Mac) | Peak (Mac) | Mac | NVIDIA |
|---|---|---|---|---|---|---|---|
| **ACE Music V1 Flash** | **6.582** | 9.5 % (8.1 % with score) | 13.7 GB (BF16) | ~0.3x real time (M5 Max, upstream) | ~25 GB (upstream) | MLX | vLLM + torch, from 8 GB |
| YuE2-3B | 6.494 (ACE's run; paper 6.732) | 8.3 % | 7.3 GB | ~2x real time | 12-15 GB | torch MPS (upstream "experimental") | 24 GB baseline, 8 GB low-VRAM |
| MiniMax Music 3 | 6.283 | n/a | ~22 GB | 10 s song in 84 s cold | 27 GB | torch MPS | torch (untested here) |
| ACE-Step 1.5 (2B / XL) | 6.012 (2B, 1.7B planner) | 7.5 % | 9-26 GB by variant | XL turbo 30 s in 16 s warm; XL sft ~1.2 s per s | 24-27 GB | torch MPS | torch (untested here) |

Reading: Flash is the best open score on this benchmark, close to YuE2 on lyrics, and far faster than YuE2 for long
songs; ACE-Step stays the editing model (Repaint, Extend, Lego).

## Where the weights go

The Mac set (config.json + `lm/` BF16 + `drafter/` + `dit/` + `decoder/`, 13.7 GB; decision 1) is over 5 GB: **the T9**,
`/Volumes/ALI T9/models/ACE-Music-V1-Flash/`, linked into `~/GenAI/models/ACE-Music-V1-Flash`. Its support files
(drafter, decoder, tokenizers) stay with it on the T9. Nothing is shared with ACE-Step 1.5's folders (different
models). The NVIDIA variant fetches `lm/` (BF16) or `lm-int8/` instead of `lm-mlx-8bit/`.

`model.yaml` sources: repo `ACE-Music/ACE-Music-V1-Flash`, revision pinned in phase 0, `allow_patterns` per variant
(never the whole 26.7 GB repo), `licence: ace-music-flash`, `must_accept: true` (the licence is shown before the
download: acceptance is by use), `gated: false`.

## Phases

| # | Phase | Hours |
|---|---|---|
| 0 | **Spike** (the BF16 set is on the T9, decision 1): scratch copy of `envs/mlx` + upstream `acemusic[mlx]` with `--no-deps`; read pyproject, API.md, COVER.md; find the text encoder; one 30 s and one ~3 min song with `/usr/bin/time -l` (time and peak per stage); a seed run twice (repeats?); MLX version clash check (`mlx>=0.32.4`, mlx-lm, mlx-dspark). Pass: runs in `envs/mlx` with no pin moved; else its own `envs/acemusic` (house rule: shared env first). Numbers written here. | 5 |
| 1 | **Pack** `runner_service/packs/ace_music`: model.yaml (one variant `flash` on mlx, the BF16 LM; `flash-cuda` declared on torch, untested), stages in upstream's order: **plan** (the LM's plan and optional score; cancel point per token), **music** (music tokens with the drafter), **render** (DiT + decoder, per window); params Description, Lyrics (with section tags), Instrumental, Length (Auto, 30-600 s), BPM, Key, Time, Score first (bool), seed; 4,096-character refusal ("Description + lyrics over 4,096"). The score rides on the Audio value as YuE2's (`score {abc, plan}`). GOTCHAS.md, licence text, goldens (`tests/test_ace_music_golden.py`, MLX, `-m gpu`), registry fixtures `ace-music.{models,nodes,workflows}.valid.json`, `"ace-music."` in `CANONICAL`, palette group. | 16 |
| 2 | **Cover and Retake** workflows: `ace-music-cover` (a Source song, new description; lyrics from the source if empty; length the source's), `ace-music-retake` (a Source take of this model and a time: the start kept, the rest made again, new seed). Score render: `ace-music-score` (an edited ABC rendered as a version of the take). | 10 |
| 3 | **Studio and contracts**: `regenModels` and `regenVariants` gain `ace-music` (New take on an ACE Music song reruns it; Repaint, Extend, Lego stay ACE-Step's; "Retake from here" maps to `ace-music-retake` when the range runs to the song's end); GET/POST `/takes/{id}/score` accept ACE Music takes (pickRun by the take's workflow, not only `yue2-score`); a Source over 10 min refused on Cover. openapi: the regenerate `variant` enum + `ace-music`, mode `retake`; score endpoints' text. `make contracts-check`. | 9 |
| 4 | **Web**: Create shows it from the registry (no code); the **attribution** "ACE Music" link on a take of this model (Create result, Gallery player) and on About/credits, per the licence; the Models card licence line; the Mixer's regenerate model picker and the Retake item in the clip's right-click menu (shared menu). Design system and boards updated. | 7 |
| 5 | **Assistant and helm mcp**: `assistant.md` (below); `models`/`read_model_guide` pick it up from the pack; `regenerate_part` accepts `variant: ace-music` and mode `retake`; `get_score`/`render_score` accept ACE Music takes; helm CLI help carries the "ACE Music" credit line (licence: CLI help). | 4 |
| 6 | **Gates and test**: ace_music/studio/web `make test lint`, the touched contract tests, the full `make test` once; one real user test on dev in the browser pane (a 2-min song with lyrics, then a Retake at 1:00), owner signed in. | 3 |
| | **Total** | **54** |

CUDA: declared like the other packs, untested until an NVIDIA host exists (memory: no NVIDIA host now). vLLM is
not added to the runner's torch env; the CUDA variant uses upstream's transformers LM backend (open point 5).

## Contract changes

- Registry: the new pack's fixtures; no schema change expected (text, bool, enum, float params; Audio with `score`
  exists since plan 69).
- openapi: regenerate body `variant` + `ace-music`; `mode` + `retake` (only for ACE Music takes; others 422 "Retake:
  ACE Music only"); score GET/POST descriptions widened to ACE Music takes. Minor API bump.
- messages: none (runs and takes as today).

## Assistant and MCP

- `packs/ace_music/assistant.md`, written from docs/PROMPTING.md (sources linked at its top): the description covers,
  in order of effect, genre (specific, blends fine), voice (gender, register, manner; "instrumental" with empty
  lyrics), lead instruments, mood and how it moves, production; about 350 characters; describe the sound, never name
  an artist; no contradictions; English description, lyrics in the song's language. Lyrics: one phrase a line,
  `[Verse 1]`, `[Pre-Chorus]`, `[Chorus - Full Band, Stacked Harmonies]` (arrangement note after a dash), repeated
  choruses written out each time, verses numbered, backing vocals in parentheses, vocalisations written out, lines of
  similar length, no emoji or stage directions; tag-only sections for instrumental passages. Tempo, key and metre as
  values (BPM, Key, Time), not words. Length matched to the lyrics (3-min pop: two verses, pre-chorus, two or three
  choruses, a bridge). Try seeds before rewriting. Cover: describe only the new style, voice and instruments. Retake
  for a song that goes wrong late.
- Tools: `run_workflow` (`ace-music`, `ace-music-cover`), `regenerate_part` (`variant: ace-music`, mode `retake`),
  `get_score` / `render_score` on its takes. Every new arg also in helm mcp.

## Boards

One board, **AceMusic AM1-AM4**: AM1 Create with ACE Music picked (Score first chip, the credit line), AM2 the
take's player with the "ACE Music" credit, AM3 Mixer regenerate with ACE Music and the Retake item in the clip menu
(ContextMenus), AM4 Models card (licence line, 11.9 GB, T9). Owner approves before phase 4.

## Open points for the owner

1. ~~Download~~: decided, BF16 on the T9 (above).
2. **Create's default song model**: Recommended: **keep MiniMax** until phase 6's test; then revisit (Flash may beat it).
3. **Licence**: ship with the attribution the licence asks ("ACE Music" link on the take's player and About; a Models
   card line "Community licence · credit ACE Music · >$500k revenue: notify"). helmstudio is a studio, not mainly a
   music generation service, so no separate licence is assumed. Recommended: **ship with the credit line**.
4. **Retake** as its own Mixer item (clip menu "Retake from here") or folded into New take with a start time?
   Recommended: **its own item** (one thing, clear name).
5. **NVIDIA path**: transformers LM backend in the torch env (no vLLM), untested until a host exists. Recommended:
   **declare it, untested** (as the other packs); vLLM only if an NVIDIA host shows it is needed.
6. **Score first default**: on (better lyrics, PER 8.1 % vs 9.5 %, ~2.6 s slower start, and the take gets an
   editable score) or off (best SongBench)? Recommended: **on**.
7. **Mac app**: ship in the Mac app at once, or dev only until tested (as YuE2 Cover)? Recommended: **with the Mac
   app** (it uses the mlx env the app already has), if phase 0 needs no new env.
