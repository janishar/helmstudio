# Plan 81 · ACE Music V1 Flash song pack

**alpha.16 row 11** (owner, 2026-12-13: "plan ace music v1 flash integration is new pen weight model for music").
Planning only: this doc and the release row; no service code. Weights: the BF16 set downloaded to the T9 on the
owner's word (decision 1).

**Verdict.** ACE Music V1 Flash joins as a fourth song pack, `ace_music` (family `ace-music`, model
`ace-music-v1-flash`, Create name "ACE Music"), on the **MLX runner** on the Mac. **Create offers every feature it has**
(decisions 9, 10): songs up to 10 min (the default song model), instrumental, Score first, Cover of any song, Retake
of its own songs (by time or bars), its ABC score edited, rendered and downloaded, per-stage sampling. Outside Create
nothing changes: the Mixer, the take menu's Cover… and score editing of other songs stay on ACE-Step 1.5 and YuE2.
Best open model on its makers' benchmark; a 3 min song in 90 s on this Mac (YuE2 ~2x real time). About **58 h**.

## Decided by the owner (2026-12-13)

1. Weights: **BF16, the full version, on the T9** (owner: "use bf16 full version, download it to t9"): config.json
   + `lm/` (BF16) + `drafter/` + `dit/` + `decoder/`, 13.7 GB, at
   `/Volumes/ALI T9/models/ACE-Music-V1-Flash/` @ `24af681c`, linked into `~/GenAI/models/ACE-Music-V1-Flash`. The Mac
   variant runs the BF16 LM on MLX (upstream: 16-bit RTF 0.33 on an M5 Max, against 0.29 for 8-bit); the quantised
   LM folders are not fetched.

2. Create's default song model: **ACE Music Flash** (owner: "ACE Music Flash"); MiniMax, ACE-Step and YuE2 stay in
   the list. The pack's `standard` block carries `default`, MiniMax's loses it; Magic's song default follows.
3. Licence credit: **none in the app** (owner: "no credit when we publish somewhere it will be the responsibility of
   the publisher"). The Models card shows the licence (title and link) before the download, as every pack; no "ACE
   Music" link on the player, About or CLI help.
4. ~~Retake: its own item~~ (superseded by 9), "Retake from here" in the clip's right-click menu (owner: "Own menu item").
5. NVIDIA: **declared, untested** (torch, transformers LM backend, no vLLM) (owner: "Declare, untested").
6. Score first: **on by default** (owner: "On").
7. Mac app: **ships in it** (the existing mlx env, phase 0) (owner: "Ship in Mac app").
8. Defaults: **Flash wherever it can do the job** (outside Create superseded by 9) (owner, 2026-12-13: "what ever it can do make it default"): Create's
   song model, instrumental, Cover of any song (SheetSage2's score; a take's Cover… opens ACE Music Cover, replacing
   plan 69 decision 10's YuE2 Cover, which stays a choice) and Retake on its own songs. ACE-Step 1.5 stays the default
   only where Flash cannot: Repaint, Extend, Lego, and every edit but Cover on YuE2 or uploaded songs. The Assistant
   and helm mcp pick the same defaults (phase 5: `regenerate_part` without a variant, `run_workflow` cover).

9. Scope: **Flash in music creation only** (owner, 2026-12-13: "keep ace 1.5 on other features as in and this new
   model only in music creation part"). Flash is Create's song model (the default, with instrumental and Score first);
   every other music feature stays as it is today: the Mixer's Regenerate (New take, Repaint, Extend, Lego) on
   ACE-Step 1.5 (YuE2's own New take unchanged), a take's Cover… as plan 69 (YuE2 Cover), score editing YuE2's.
   **Supersedes** decision 4 (no Retake item, no `ace-music-retake`) and decision 8 outside Create (no Flash Cover, no
   Mixer default changes). Retake and Cover come back in Create only (decision 10); the board drops AM2-AM2d and ContextMenus 36.
10. Cover and Retake: **both in Create** for ACE Music (owner, 2026-12-13: "Yes, both in Create", to "Add Cover and
    Retake to Create for ACE Music Flash?"). Cover: a Source song (any take or upload, up to 10:00), its score from
    SheetSage2 (or its own on an ACE Music take), a new description, the source's length. Retake: an ACE Music take, a
    "Keep up to" time, a new seed: a new take, the start kept. Both run from Create only; the Mixer and the take
    menu's Cover… stay as today (decision 9). The take's right-click menu gains "Retake…" on ACE Music takes (menu rule),
    opening Create's Retake.
    Widened the same day (owner: "basically i want the crrate to offer all fetues the model offer outside it things
    remain as in"): **Create offers every Flash feature**: song and instrumental; BPM, key, time, length, seed; Score
    first; Cover; Retake by time or by the score's opening bars (`abc_prefix`); the take's ABC score edited and rendered
    again (`--score`, `ace-music-score`) and downloaded as ABC, MIDI or MusicXML; per-stage sampling (Plan, Score,
    Music temperature, Auto) in Advanced. Outside Create nothing changes.

## Decided in the build (2026-12-13)

Phases 1-3 (contracts, runner pack, studio's 422s), on feat/ace-music-flash. API **1.170.0** (plans 79 and 80 hold
1.168 and 1.169); studio migration **00096** (plan 80's branch holds 00095: merge that first, or renumber).

1. **Retake state**: every ACE Music take keeps upstream's session state as `<prefix><n>.state.zip` (a zip of
   `state.npz` and `events.jsonl`, a few MB) beside its WAV, named in `evt.run.output` `state {key, bytes}` (kind audio
   only), kept in `takes.state` (never served; the sweep deletes it). A take with a state is an ACE Music take: POST
   …/runs refuses `ace-music-retake` on any other (422 `ACE Music takes only`). The runner finds it from the Source
   alone (its key with `.wav` → `.state.zip`) and rebuilds `audio.f32` from the Source's WAV.
2. **The take is upstream's raw PCM at 16 bits** (`audio.f32`), not its loudness-gained 24-bit `music.wav` (as the other
   song packs; the Mixer masters). So a Retake's kept start repeats the take's samples exactly (golden).
3. **Score exports at render time, in the pack** (`export.py`, standard library, from the notes yue2's vendored checker
   reads: the same two-voice dialect): `<prefix><n>.mid` and `.musicxml`, `evt.run.output` `score.midi` /
   `score.musicxml`, `Take.score.midi` / `.musicxml` (`TakeScoreFile {url, bytes}`, signed). Nothing converts on
   request. Notes and rests only; chord symbols stay in the ABC (no MusicXML `<harmony>` yet). A score the checker
   cannot read keeps no exports.
4. **One child process per run** (`child/acemusic.py` on the env's own Python, core.child): upstream's Pipeline with its
   two workers, killed as a group on cancel. `uses: []`, `peak_gb: 19` (the summed peak), as MiniMax H3. No resident
   workers: each run loads (3 s warm, ~13 s cold from the T9).
5. **Stages**: `song` (Plan, Score, Music as one stage's phases: upstream streams the DiT windows while the LM writes, so
   they are not separate runner stages), `retake`, `transcribe` (cover), `score` (score render). A cover or score render
   wires a `source: Conditioning` (`{abc, caption, lyrics}`) into `song`; empty Lyrics take the source's, an empty
   description (a score render) the take's own.
6. **Cover**: an ACE Music take's own score and lyrics (no transcription); anything else SheetSage2 through YuE2 Cover's
   child (`envs/sheetsage`), Plan full (chords kept). The `covers` add-on is YuE2's, declared again (same folder and
   source: one download serves both; deleting it from either card removes it for both). Offered only where
   `envs/sheetsage` is set up, as `yue2-cover`: **not in the Mac app** (open question, below).
7. **Retake by bars** keeps whole line groups (1-4 bars) up to the asked bar; `keep_bars` > 0 wins over `keep_s`; no score:
   `No score`; all of it: `Bars past the score's end`. `keep_s` past the end keeps the whole take.
8. **Instrumental**: Lyrics empty and the description starts "Instrumental, " when it does not say so; Score first as set.
9. **Create's default song model**: the `ace-music` standard block carries `default`; MiniMax Music 3's lost it (its
   workflow and fixture; studio's Magic test now expects ACE Music, ACE-Step, MiniMax).
10. **4,096 characters**: refused in the run (`Description + lyrics over 4,096`), not by studio.
11. **NVIDIA** (`flash-cuda`, torch runtime, `--backend pytorch --lm-backend transformers`): declared only; the torch env
    has no `ace-music` extra, so the stage says it is not installed until a host adds it.
12. **Env**: the `ace-music` extra and the mlx-dspark metadata override exactly as phase 0; the lock is phase 0's
    (`uv lock --check` passes with uv 0.13.8); desktop/stack.json and the root Makefile's mlx runner sync the extra.
    Locally synced offline without `protobuf` and `tinytag` (not in the cache; unused on this path).
13. YuE2's short ABC reasons moved to `packs/yue2/abc_check.py` (standard library), shared by both score stages.
14. `ace-music-score` is never a "Use in" offer (as `yue2-score`); ~~`ace-music-retake` is offered for any music take~~
    (superseded by 15) and refused (422) on another model's: the take menu's Retake… is the web's (phase 4).

Phases 4-5 (studio leftovers, web, Assistant and helm mcp), same branch, API still 1.170.0:

15. **Use in** offers `ace-music-retake` only on a take with a Retake state (`Take.Retake`, `t.state IS NOT NULL`).
    `POST …/use` into `ace-music-cover` fills `song.lyrics` with the source's sung words (as `yue2-cover`).
16. **Score render** (`POST …/takes/{id}/score`, `render_score`): an ACE Music take runs `ace-music-score` with its own
    description, lyrics, instrumental and sampling; `ScoreRender.seed` (absent: the take's own; the editor's Random sends
    -1); `plan` ignored. Its take, and a Retake's, is a **new take** beside the source (parents kept, no stack: AM1f,
    AM1g); YuE2's render stays a version. The estimate is half the song plus 15 s (board: 2:10 → ≈ 1:20).
17. **Mac app Cover**: `ace-music-cover` is published on every runner (the sheetsage gate dropped) and its transcribe
    stage lists no add-on, so the Mac app covers ACE Music takes from their own score; an outside song needs SheetSage2
    and envs/sheetsage, still dev only (plan 69 decision 11): the run fails `Covers not downloaded: Models` / `Covers
    are not set up` there, and the Mac app greys outside sources "ACE Music songs only". A take's Cover… in the Mac app
    opens ACE Music Cover on an ACE Music take with a score; elsewhere Cover… keeps YuE2 Cover (decision 9). ~~Trade-off: on dev without the Covers add-on an outside song is no longer
    greyed before Generate~~ (review, 23).
18. **Create**: ACE Music first and "Default" in the model popup, then ACE Music Cover and Retake; YuE2 Cover after
    YuE2. Model title "ACE Music", variants "V1 Flash" / "V1 Flash (NVIDIA)". One Description + Lyrics counter (lyrics not
    counted with Instrumental on), Generate greyed "Description + lyrics over 4,096". Advanced › Sampling: one tile
    (Auto / Custom), Score greyed "Score first off". Seed in the inspector's ~~Shape~~ Song section (review, 23) (no composer tile; Cover and
    Retake keep theirs).
19. **Retake** in Create: a Keep up to chip (Time | Bars; Bars greyed "No score"), the take's waveform with a draggable
    cut on the stage, greyed "ACE Music takes only" on another model's take.
20. **Score dialog** on an ACE Music take: no Plan, a Seed box (empty = Random), Download ▾ ABC · MIDI · MusicXML (the
    exports only when present), Render "new take". Create's take menu adds Retake… and Edit score… on ACE Music takes
    only (`scoreItem(t, true)` from Create); the stage strip gets Edit score on one with a score. Gallery, Magic,
    Timeline and Mixer unchanged.
21. **Models card**: ~~a model whose variants name one licence shows its title on the card line (every pack)~~ ACE
    Music's card only (review, 23).
22. **Assistant and helm mcp**: `run_workflow` already reaches the four workflows; `get_take` already carries
    `score.midi` / `.musicxml`; `render_score` takes `seed`; helm mcp's instructions and the Assistant's knowledge name
    ACE Music the default song model with Cover, Retake (`keep_s` / `keep_bars`) and score edits.

Review (2026-12-13), one fix commit:

23. **Calls**: (a) on dev, ACE Music Cover of an outside song (not an ACE Music take with a score) greys Generate
    "Covers not downloaded" when no live host has the Covers add-on (AM1e, as 8f); envs/sheetsage missing still fails in
    the run. (b) the card's licence title on ACE Music only; other cards as before. (c) the inspector section is "Song"
    for ACE Music: the title is the ace-music workflow's own studio block (not shared code), so only it changes; other
    song models keep theirs. (d) Retake by bars reads "Bar 36 · 1:04" on the Keep up to chip: the bar's end from the
    score's M: and Q: (lib/score barEnd; the score read once Bars is on). (e) "Default" in the model popup on Music only
    (it had reached Sound's Stable Audio 3 row). (f) the 4,096 count reads lyrics by code point, as the runner. (g) the 6
    runner mlx-env failures (palette omni/listen, 4 test_plugin_runs, 1 test_unlimited_svg) fail the same on 6ac1a3c9:
    not this branch.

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
| **ACE Music V1 Flash** | **6.582** | 9.5 % (8.1 % with score) | 13.7 GB (BF16) | 3 min song in 90 s (0.5x real time, BF16) | 18.7 GB | MLX | vLLM + torch, from 8 GB |
| YuE2-3B | 6.494 (ACE's run; paper 6.732) | 8.3 % | 7.3 GB | ~2x real time | 12-15 GB | torch MPS (upstream "experimental") | 24 GB baseline, 8 GB low-VRAM |
| MiniMax Music 3 | 6.283 | n/a | ~22 GB | 10 s song in 84 s cold | 27 GB | torch MPS | torch (untested here) |
| ACE-Step 1.5 (2B / XL) | 6.012 (2B, 1.7B planner) | 7.5 % | 9-26 GB by variant | XL turbo 30 s in 16 s warm; XL sft ~1.2 s per s | 24-27 GB | torch MPS | torch (untested here) |

Reading: Flash is the best open score on this benchmark, close to YuE2 on lyrics, and far faster than YuE2 for long
songs; ACE-Step stays the editing model (Repaint, Extend, Lego).

## Can Flash replace ACE-Step 1.5? (2026-12-13)

Owner: "will be need ace step 1.5 after this integration", "can flash do these things". Checked in upstream's code
(`acemusic` @ d51f48d9: session.py, timeline.py, backend/*/dit.py, docs/API.md, CLI.md, COVER.md) and on this Mac.

| Edit | Flash | Evidence |
|---|---|---|
| Repaint (a 3-90 s range, the rest kept) | **No** | No inpaint or range task. The DiT's source and mask inputs only lock the left overlap of its streaming windows. Nearest: Retake (keep the start, everything after is new). |
| Extend | **No** | No continue past the end. Probe: a Retake forked at the end of a 29 s song with the length raised to 45 s gave back 29.16 s (the LM had already ended its song). Extending at the start: nothing. |
| Lego (a new part on its own track) | **No** | It renders a whole mix only; no stem, track or part conditioning. |
| Retake (keep up to a time) | **Yes**, its own songs only | Phase 0: a cut at 15 s, bit-identical up to 14.96 s, 10 s. Needs the song's saved token state, so not on other models' songs. |
| Cover | **Yes**, any song | SheetSage2 transcribes it to a score, the new song follows it. Same idea as YuE2 Cover. |
| Edits on YuE2 (or any outside) songs | **Cover only** | No audio encoder: Flash cannot read an outside song's audio into its tokens or latents, so no Repaint, Extend, Lego or Retake on them. |

**Verdict: keep ACE-Step 1.5.** It stays the editing model for Repaint, Extend and Lego, on every song (Flash's, YuE2's,
MiniMax's, uploads). What could go: its text-to-song entries in Create (Flash is the new default, decision 2), if the
owner wants a shorter model list; the pack and at least one base variant (Lego runs on the bases) must stay.

## Where the weights go

The Mac set (config.json + `lm/` BF16 + `drafter/` + `dit/` + `decoder/`, 13.7 GB; decision 1) is over 5 GB: **the T9**,
`/Volumes/ALI T9/models/ACE-Music-V1-Flash/`, linked into `~/GenAI/models/ACE-Music-V1-Flash`. Its support files
(drafter, decoder, tokenizers) stay with it on the T9. Nothing is shared with ACE-Step 1.5's folders (different
models). The NVIDIA variant fetches `lm/` (BF16) or `lm-int8/` instead of `lm-mlx-8bit/`.

`model.yaml` sources: repo `ACE-Music/ACE-Music-V1-Flash`, revision pinned in phase 0, `allow_patterns` per variant
(never the whole 26.7 GB repo), `licence: ace-music-flash`, `must_accept: true` (the licence is shown before the
download: acceptance is by use), `gated: false`.

### Phase 0 result (2026-12-13)

**Env: shared.** ACE Music V1 Flash runs in the runner's mlx env as it is (Python 3.14.10, mlx 0.32.4, transformers
5.23.0, numpy 2.5.4, safetensors 0.8.0, scipy 1.18.1): **no shims, no patches, no pin moved**; no `envs/acemusic`.
Scratch venv: the runner's `envs/mlx` lock (`uv sync --frozen --extra llm`), plus upstream `acemusic` 0.1.2
(repo `d51f48d9be1702b4ce6c01e91276eb4918281b09`, 2026-12-13) with `--no-deps`. Weights: the BF16 set on the T9
(`24af681c`), loaded by path with `HF_HUB_OFFLINE=1`. ~1.5 h.

Upstream's own pins and what we have:

| Upstream (pyproject, `mlx` extra) | Runner mlx env | Result |
|---|---|---|
| mlx >=0.32.5 | 0.32.4 | runs; every song below is on 0.32.4 |
| mlx-lm >=0.32.2 | not in the env | new: mlx-lm 0.32.2 |
| mlx-dspark ==0.21.3 (needs mlx-vlm >=0.8.1) | mlx-vlm 0.7.12 (llm extra) | runs on 0.7.12 (it imports `mlx_vlm.models.rope_utils`, present) |
| transformers >=5.20, numpy >=2.3, safetensors >=0.8, scipy >=1.18 | 5.23.0, 2.5.4, 0.8.0, 1.18.1 | fine |
| Python >=3.12 | 3.14.10 | fine |

- **New dependencies:** mlx-lm 0.32.2, mlx-dspark 0.21.3, loguru 0.8.0, py3langid 0.3.0, soundfile 0.14.0,
  tinytag 2.3.x (cover upload tags only), protobuf (mlx-lm metadata; not imported on this path). mlx-vlm and
  sentencepiece come from the existing `llm` extra; mlx-dspark imports mlx-vlm at load, so the pack needs it too.
- **How the pack installs it** (call): an `ace-music` extra in `envs/mlx`: `acemusic @ git+https://github.com/ACE-Music/ACE-Music-V1-Flash@d51f48d9be1702b4ce6c01e91276eb4918281b09`,
  `mlx-lm==0.32.2`, `mlx-dspark==0.21.3`, `mlx-vlm>=0.7.12`, `scipy`, `soundfile`, `loguru`, `py3langid>=0.3,<0.4`,
  `tinytag`, plus `[[tool.uv.dependency-metadata]] name = "mlx-dspark"`, `version = "0.21.3"`,
  `requires-dist = ["mlx", "mlx-lm", "mlx-vlm", "numpy", "huggingface-hub"]` (drops its `mlx-vlm>=0.8.1`). Tried
  in a scratch project: `uv lock` resolves with mlx 0.32.4, transformers 5.23.0 and mlx-vlm 0.7.12 unchanged.
  Without the override the lock moves mlx-vlm 0.7.12 → 0.8.4 (the llm pack's pin). acemusic's own deps carry no mlx
  pin (only its `mlx` extra does, which we do not request). Repo 16 MB, no weights; it also holds a Rust CLI we
  do not need (the Python package runs alone).

How it runs (read from the code and docs):
- Entry: `python -m acemusic.generate --models DIR --bits 16 --caption … --lyrics … --duration S --seed N --abc
  --out DIR` (`--abc` = score first; `--score FILE.abc` = cover from a score; `--whole-song` = render once at the
  end instead of streaming windows). It starts **two worker processes** (LM + drafter; DiT + decoder) and talks to
  them over pipes; each run writes a session folder: `music.wav` (24-bit, loudness gain applied), `audio.f32` (the
  raw stereo PCM), `events.jsonl` (plan, ABC, first_pcm, timings), `state.npz`, `logs/`.
- **BF16 LM: `--bits 16`.** The MLX default is `--bits 4`: with no `lm-mlx-4bit/` folder it quantizes the BF16 LM as
  it loads, and the same `ACEMUSIC_WEIGHT_BITS` also quantizes the DiT's text encoders. 16 keeps both in BF16
  (log: `weight_precision: 'BF16'`).
- **Text encoder: inside `dit/`.** `dit/weights.safetensors` holds `prompt_encoder.*` and `lyrics_encoder.*` towers
  (config `text_tower`) beside the DiT; the tokenizer is `dit/tokenizer/`, loaded `local_files_only=True`. Nothing
  is fetched at run time on the MLX path (no hub calls; ran fully offline).
- **Score first / ABC:** `--abc` makes the LM write plan → ABC score (two voices, Vocal + Ins, chords) → music tokens.
  The ABC is the `abc` event in `events.jsonl` and `state["abc"]`. `--score` skips writing it (`abc: given`).
- **Cover from Python:** `generate` with `score=` an ABC (ours, or SheetSage2's transcription for an outside song;
  plan 69's `envs/sheetsage` already runs it). Tempo, key and metre come from the score.
- **Retake from Python:** `Session.restore(root, id).fork(root, seed, seconds)` → new session, then
  `Pipeline(worker_commands(args), logs).run(branch)` (no CLI flag for it in `generate`; the Rust `acemusic retake`
  does the same). `fork_score(root, seed, abc_prefix)` re-takes from a bar of the score instead.

Runs (M5 Pro 64 GB, idle: memory free 89-90 %, load average ~2; caption "upbeat indie pop, bright female vocal,
jangly electric guitars, driving drums, warm analog production", seed 7, BF16, `--abc` except where noted;
`/usr/bin/time -l`; memory = sum of the processes' footprint sampled every 2 s with `top`):

| Run | Wall | Audio | First audio | Peak (sum) |
|---|---|---|---|---|
| a. 30 s, cold (first read from the T9) | 31.8 s | 29.2 s | 28.7 s | 18.1 GB |
| b. 30 s again, warm | 19.1 s | 29.2 s | 15.9 s | 17.5 GB |
| c. ~3 min, 1,193-char lyric (2 verses, pre x2, chorus x3, bridge) | **90.5 s** (RTF **0.50**; 0.47 without load) | 179.9 s | **27.1 s** | **18.7 GB** |
| d1. 30 s instrumental (empty lyrics, no `--abc`) | 15.0 s | 30.0 s | 11.8 s | 17.1 GB |
| d2. Cover: (a)'s score, "acoustic folk, soft male vocal" | 14.8 s | 29.2 s | 11.7 s | 17.1 GB |
| d3. Retake of (a) at 15 s, seed 43 | 10.0 s | 29.0 s | — | 17.5 GB |

Stages of (c):

| Stage | Time |
|---|---|
| Worker start + load (warm: LM 1.2 s, drafter 0.15, DiT 0.4, decoder 0.1; cold from the T9: LM 4.2, drafter 3.5, decoder 1.5) | 2.8 s |
| Plan (165 tokens) → 136 bpm, D major, 4/4, 180 s | 1.4 s |
| ABC score (2,139 tokens, 176 tok/s) | 12.2 s |
| Music tokens (4,498, 70.6 tok/s; 130 tok/s when nothing else runs, as in the 30 s songs) | 63.7 s |
| DiT per 768-frame window (15 steps, ab3), 9 windows, overlapping the music tokens | 4.5 s each |
| Decoder per window | 1.9 s each |
| After the last music token (last window) | 3.8 s |

The DiT and decoder stream windows while the LM still writes music tokens; they share the GPU, so music tokens
halve in speed. Upstream says 16-bit RTF 0.33 on an M5 Max; 0.50 on the M5 Pro fits.

Outputs: all 48 kHz stereo, no NaN, no clipped samples, peaks −1.1 to −3.8 dBFS, RMS −18.4 to −19.1 dBFS.
- **Seed repeats:** (a) and (b) identical: same plan, ABC, 730 music tokens, sha256 of the PCM (`7d2e0057…`) and of
  `audio.f32` (`6ecad733…`).
- Retake: `audio.f32` bit-identical to (a) up to 14.96 s (the cut rounds down to an even music-token frame), new
  music after.
- Cover follows the score: plan took the score's tempo and key (135 bpm, D major).

Gotchas found:
- `--bits` defaults to 4 on MLX and silently quantizes the BF16 LM and the DiT text encoders: the pack always passes
  `--bits 16` (or sets `ACEMUSIC_WEIGHT_BITS=16` when driving the workers itself).
- Two child processes: `/usr/bin/time`'s own peak (7.4 GB max RSS) is only one worker; the real peak is the sum
  (~18.7 GB). Each MLX worker caps its buffer cache at 2 GiB (`mx.set_cache_limit`), so long songs do not grow it.
- Length is the model's: 30 s asked → 29.2 s (it stops music tokens at its own end); 180 → 179.9.
- `music.wav` is loudness-gained 24-bit (`write_wav` returns the gain); `audio.f32` is the raw PCM. Use `audio.f32`
  for goldens and hashes.
- The audio worker is started as `env MLX_CONV_WINOGRAD=0 python -m acemusic.backend.mlx.worker` (upstream sets it;
  keep it).
- Settings live in `~/.config/acemusic` and `~/.local/share/acemusic` (XDG): the stage sets `XDG_CONFIG_HOME` /
  `XDG_DATA_HOME` to the run's scratch so nothing is written in the user's home. Always pass `--models` (the default
  is the saved setting or `models/` in a checkout).
- transformers prints "PyTorch was not found…" on import: harmless (tokenizers only).
- `uv` in the env's pyproject wants 0.13.8; the scratch used 0.13.10 with that line removed (no effect on the lock).

**model.yaml `peak_gb`:** measured 18.7 GB total for a 3-min song (17-18 GB for 30 s), against 13.7 GB of weights:
`peak_gb: "19"` (total), i.e. ~5 GB above the weights. A 10-min song not measured; the 2 GiB cache caps keep it near.

Files (scratch, `/private/tmp/claude-501/s/121086985763/scratchpad/phase0/`): `src/` (clone), `shared/` (env),
`out/{a,b,c,inst,cover,retake}/<session>/music.wav`, `run.sh`, `retake.py`, `check.py`, `locktest/` (the lock with
the `ace-music` extra).

## Phases

| # | Phase | Hours |
|---|---|---|
| 0 | **Spike** (done 2026-12-13, result above; the BF16 set is on the T9, decision 1): scratch copy of `envs/mlx` + upstream `acemusic[mlx]` with `--no-deps`; read pyproject, API.md, COVER.md; find the text encoder; one 30 s and one ~3 min song with `/usr/bin/time -l` (time and peak per stage); a seed run twice (repeats?); MLX version clash check (`mlx>=0.32.4`, mlx-lm, mlx-dspark). Pass: runs in `envs/mlx` with no pin moved; else its own `envs/acemusic` (house rule: shared env first). Numbers written here. | 5 |
| 1 | **Pack** `runner_service/packs/ace_music`: model.yaml (one variant `flash` on mlx, the BF16 LM; `flash-cuda` declared on torch, untested), stages in upstream's order: **plan** (the LM's plan and optional score; cancel point per token), **music** (music tokens with the drafter), **render** (DiT + decoder, per window); params Description, Lyrics (with section tags), Instrumental, Length (Auto, 30-600 s), BPM, Key, Time, Score first (bool), seed; 4,096-character refusal ("Description + lyrics over 4,096"). The score rides on the Audio value as YuE2's (`score {abc, plan}`). GOTCHAS.md, licence text, goldens (`tests/test_ace_music_golden.py`, MLX, `-m gpu`), registry fixtures `ace-music.{models,nodes,workflows}.valid.json`, `"ace-music."` in `CANONICAL`, palette group. | 16 |
| 2 | **Cover, Retake and Score** workflows (decision 10): `ace-music-cover` (Source song, Description, Lyrics (empty: the source's), Seed; SheetSage2's score via YuE2 Cover's transcribe stage (`envs/sheetsage`), or the take's own score; the source's length), `ace-music-retake` (Source an ACE Music take, `keep_s`, Seed: upstream `Session.fork`, so the take keeps its session state: the pack saves it beside the take's audio; or `abc_prefix`, bars kept), `ace-music-score` (an edited ABC rendered as a new take); score export to MIDI and MusicXML; per-stage temperatures as Advanced params. | 14 |
| 3 | **Studio and contracts**: POST runs refuses `ace-music-retake` on a take of another model ("ACE Music takes only") and `ace-music-cover` on a Source over 10:00 ("Source over 10:00"), as plan 69's cover refusal; openapi texts for both 422s. `make contracts-check`. | 3 |
| 4 | **Web**: Create shows it from the registry; Create's default song model (decision 2: the pack's `standard` block carries `default`, MiniMax's loses it); Cover, Retake (time or bars) and Score (edit, render, download) in Create; Advanced temperatures; the take menu's Retake…; the Models card licence line. Design system and board. | 10 |
| 5 | **Assistant and helm mcp**: `assistant.md` (below); `models`/`read_model_guide` pick it up from the pack; `run_workflow` `ace-music` (the default song workflow), `ace-music-cover`, `ace-music-retake` (`keep_s` or `keep_bars`), `ace-music-score`; temperatures as args. | 5 |
| 6 | **Gates and test**: ace_music/studio/web `make test lint`, the touched contract tests, the full `make test` once; one real user test on dev in the browser pane (a 2-min song with lyrics, a Retake of it at 1:00, a Cover of a YuE2 song), owner signed in. | 3 |
| | **Total** | **58** |

CUDA: declared like the other packs, untested until an NVIDIA host exists (memory: no NVIDIA host now). vLLM is
not added to the runner's torch env; the CUDA variant uses upstream's transformers LM backend (open point 5).

## Contract changes

- Registry: the new pack's fixtures; no schema change expected (text, bool, enum, float params; Audio with `score`
  exists since plan 69).
- openapi: two 422 texts on POST runs ("ACE Music takes only", "Source over 10:00"); nothing else (decision 9).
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
  choruses, a bridge). Try seeds before rewriting.
- Tools: `run_workflow` (`ace-music`, the default for a song; `ace-music-cover`; `ace-music-retake` with `keep_s`). The
  Mixer's and score tools unchanged (decision 9). assistant.md adds: Cover, describe only the new style, voice and
  instruments; Retake for a song that goes wrong late.

## Boards

One board, [AceMusic](../mock/AceMusic.dc.html) (styled: the boards server on 8455), frames:
- **AM1** Create · ACE Music: the default song model; Description, Lyrics (one counter for both, 4,096), Score first
  chip (on), Length, BPM · key, Seed in the inspector; fits 1440 × 900, no scroll.
- **AM1b** Model popup (ACE Music first, Default), **AM1c** BPM · key popup, **AM1d** over the cap ("Description +
  lyrics over 4,096", Generate greyed).
- **AM1e** Create · Cover: ACE Music Cover (a model popup entry, as YuE2 Cover): Source, Seed, Description, Lyrics
  (empty: the source's); no Score first, Length or BPM · key; refused over 10:00. Not preselected from Cover… (YuE2
  Cover, as today; ACE Music Cover in the Mac app).
- **AM1f** Create · Retake: Take, Keep up to (Time | Bars, on the take's waveform or the score's bars), Seed; "ACE
  Music takes only"; Bars greyed without a score.
- **AM1g** Create · Score: the ScoreEditor on an ACE Music take, Render a new take, Download ABC · MIDI · MusicXML.
- **AM1h** Create · Sampling: Advanced › Sampling tile, popup with Plan, Score, Music temperature (Auto each).
- **AM3** Models card: ACE Music V1 Flash, 13.7 GB, T9, licence title and link, no credit line; the download dialog.

Also ContextMenus frame 36 (Create's take menu: Retake… and Edit score… on ACE Music takes) and docs/design-system
(README, ModelPopup, TempoKey, LyricsBox, ContextMenu, ScoreEditor). AM2-AM2d dropped (decision 9). Owner approves before phase 4.

## Open points for the owner (all answered 2026-12-13: "Decided by the owner" above)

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
