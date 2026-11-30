# 48 · Upscale a video take

alpha.9 row 28 (owner, 2026-11-30, after the proof of concept in `~/GenAI/upscale-poc`: "plan to use 3b as default and 7b
when choosen. but how will it fit in h3 workflow"; "use the comfyui then clone when installed"). Board:
docs/mock/Upscale.dc.html; menus: docs/mock/ContextMenus.dc.html frame 17. Contract 1.124 (alpha.9 is at 1.123). Owner,
2026-11-30: "yes build it" (phases 0 to 3; NVIDIA, phase 4, in the backlog). Phases 0, 1 and 2 built (below).

## The feature

Upscale any video take with SeedVR2 (one-step video restoration): a new take at the size you pick, with the original's
sound copied back. In Magic it also makes MiniMax H3 cheaper: **Draft, then upscale** runs the shot at a small draft
size and upscales it to the board's canvas in the same Run, about 11 min a shot instead of about 20.

## What the proof of concept showed (2026-11-30, ~/GenAI/upscale-poc: scripts/comfy_seedvr2.py, out/run-*.log, out/mem.log, out/metrics-3b-1280.json)

The Lost Lamb shot 1, H3 at 864×480 (124 frames, 5.2 s) upscaled to 1280×736 on the M5 Pro (64 GB), in one temporal
pass, with **core ComfyUI v0.46.4** (commit 4fcb6625) run headless by calling its node functions (no server, no
custom nodes) and the Comfy-Org SeedVR2 fp16 safetensors:

| Run | Encode | DiT (1 step) | Decode | Total | Peak (phys footprint) |
|---|---|---|---|---|---|
| 3B fp16 | 68 s | 45 s | 167 s | 284 s (4.7 min) | 37.4 GB |
| 3B fp16, 512-px VAE tiles | 86 s | 49 s | 234 s | 373 s (6.2 min) | 26.4 GB |
| 7B fp16 | 72 s | 73 s | 178 s | 327 s (5.5 min) | 46.5 GB |

- The graph: ImageScale (lanczos) → SeedVR2Preprocess → VAEEncode → SeedVR2TemporalChunk → SeedVR2Conditioning →
  KSampler (1 step, euler, simple, cfg 1) → SeedVR2TemporalMerge → VAEDecode → SeedVR2PostProcessing (lab colour).
- **Quality** (metrics-3b-1280.json, Laplacian sharpness and frame-to-frame flicker): 3B 949 sharpness, 0.31 flicker;
  7B 611 and 0.40 (softer lines on the cartoon art); H3 made natively at 1280×736 182 and 0.32; Lanczos alone 170 and
  0.24. The 3B upscale of the draft is sharper than H3 at full size with about the same flicker.
- **Three run-time workarounds on MPS**, none editing ComfyUI: (1) the SeedVR2 VAE's cache offload is turned off
  (`_offload_caches_for` returns False: it uses CUDA events and streams, and unified memory gains nothing from it);
  (2) PyTorch SDPA attention (`use_pytorch_cross_attention`; ComfyUI's MPS default, sub-quadratic, sizes its chunks by
  free system RAM); (3) every node call inside `torch.inference_mode()`, as ComfyUI's own executor does (without it
  autograd keeps every activation).
- **The "double copy" fix raised the peak**: `--gpu-only` with the weights read straight onto MPS peaked at 44.3 GB
  against 37.4 GB with ComfyUI's default loading (weights on CPU, moved at first use). Default loading is kept.
- Time goes mostly to the VAE (85 %), which grows with pixels × frames; the DiT is one step. Weights load in under
  a second from the page cache, about 20 s cold from the T9.

## Where it shows

- **Gallery**: a video take's menu, **Upscale…** (`take.upscale`), after Revoice…. The result is a new take next to the
  original, titled "<original> · 1280×736", with the **Upscaled** mark.
- **Magic**: a shot block with a video take, **Upscale…** (`block.upscale`, after Compare takes). The result is a new
  take on the block (a board run, `MagicBlockRun.upscale_of` the take it upscaled), shown as its take; the draft stays
  in Compare takes and the run history. Opened from Magic the size starts on the board's canvas.
- **Magic, Draft, then upscale**: a board setting in the canvas popover and a shot's own setting (below).
- **Timeline**: a V1 clip, **Upscale…** (`clip.upscale`, after Re-render…). A new take; the toast "Upscaled · Shot 2"
  has **Use on clip** (the `replace` op, in and out kept; Undo puts the old one back), as Revoice does.
- **Export**: a sequence with shots below its canvas offers **Upscale 3 draft shots first** (below).
- **The Assistant and helm mcp**: the `upscale` tool (with `plan: true` for the estimate), and `draft` on the board's
  `canvas` op; the guides say when.

## The dialog (board frames 1 to 3)

- **Size**: a segmented pick. From Magic or the Timeline: **Canvas 1280×736** (the default), **1080p**, **2×**. From
  the Gallery (no canvas): **720p**, **1080p** (the default), **2×**. The aspect is always the take's own; the size is
  snapped to 16 (SeedVR2 pads to 16 and the result is cut back). 1080p = short side 1080. A size not bigger than the
  take is greyed "Already 864×480 or bigger".
- **Model**: two option cards, each with its time and peak for this take and size: **SeedVR2 3B** (the default, "about
  4.7 min · 37 GB peak · sharpest on drawn art") and **SeedVR2 7B** ("about 5.5 min · 47 GB peak · softer lines, more
  detail on real footage"). A model whose weights are missing says "Not downloaded: Models".
- **Memory line**: a bar of the peak against the host's budget ("37 GB of 60 GB on mac-studio"). When the untiled peak
  does not fit, **Tiles** turns on by itself and the line says so ("Tiles on: 26 GB, about 30 % slower, seams
  possible"); More has **Tiles: Auto | On | Off**.
- **Sound**: "The sound is copied back as it is" (no choice; a take with no sound says "No sound").
- **Upscale** shows the estimate ("about 4.7 min on mac-studio · runs after Shot 2") and follows the ask rule (above
  10 GPU minutes it asks, as any run).
- **Running** (frame 2): Load, Encode, Upscale, Decode, Colour and sound, each ticked as it ends, a bar, the time left
  and Stop; queued behind H3 it says "Waits for Shot 2 (MiniMax H3): one big run at a time on this Mac".
- **The result** (frame 3): before and after, a wipe you drag (draft left, upscale right) and two zoomed crops; "864×480
  → 1280×736 · SeedVR2 3B · 4.7 min · sound copied"; Upscale again, Show in Gallery, Keep.

## Draft, then upscale in the H3 flow (board frame 4)

The owner's question: "how will it fit in h3 workflow". The answer: one Run, two runs under it.

- **The setting**: the board's canvas popover (the canvas chip in Magic's header) gets **Draft, then upscale** with
  the draft size (from the canvas, short side 480, snapped to H3's grid of 32: 864×480 for a 1280×736 canvas; 360,
  480, 576 offered) and the model (3B, or 7B). It applies to video shots on MiniMax H3 and LTX (any video model whose
  run is slower than its upscale; images and other kinds ignore it). A shot's dialog has **Draft, then upscale: Board's
  (on) | On | Off**.
- **One Run**: studio runs the shot at the draft size (H3 at 864×480, about 6 min), and when that run succeeds it queues
  the upscale of its take to the canvas (about 5 min): about 11 min against about 20 at 1280×736. The block's status
  reads "Draft 1 of 2", then "Upscaling 2 of 2"; plan_board and Run's estimate count both ("2 runs · about 11 min").
  Stop stops whichever is running; a failed upscale leaves the draft as the block's take with the error on the block.
- **The block shows the final take**; the draft stays reachable: Compare takes lists it ("Draft · 864×480"), the run
  history has both runs, and the final take's `parents` start with the draft. Pinning the draft shows the draft.
- **A new take is only re-upscaled when it changes**: the upscale is keyed by (the draft take, width, height, model,
  tiles). Run again makes a new draft, so a new upscale; changing the board's canvas or the model upscales the same
  draft again without running H3; if a succeeded upscale with that key exists, its take is reused and nothing runs.
- **The made-at badge** counts the upscaled take at its own size: a take at the canvas shows no badge (it was made for
  this canvas); the draft, when pinned or shown, has the badge "made at 864×480". An upscaled take has the small
  **Upscaled** mark beside its facts.
- **Export**: the Timeline's Export, and Magic's Send to Timeline then Export, list the V1 shots whose take is smaller
  than the sequence's canvas: "3 shots are below 1280×736 · Upscale them first (about 15 min)". Ticked, studio runs
  those upscales, replaces each clip's take (one revision, Undo-able) and starts the export when the last ends; unticked,
  the export fits them as today.
- **Off by default** on new boards and existing ones until the owner answers open question 2; Magic's director and the
  H3 and LTX guides say "a draft that looks right: upscale it, never run the shot again at full size".

## How it runs: a runner pack, `seedvr2`, in the native env

**Picked: a runner pack in the native env, the model in a child Python process** (`core.child.run`), as Revoice runs:

1. ComfyUI is GPL-3.0: it runs in its own process from a pinned download and is never vendored into this Apache-2.0
   repo nor imported by the runner or any helmstudio service.
2. No venv of its own (owner, 2026-11-30: "we should try to minimise the duplicate libraries for model code",
   "downloading comfyui in runner only"): ComfyUI's few extra libraries are a `seedvr2` extra of the runner's
   pyproject (synced as `--extra torch --extra revoice --extra seedvr2`, always all three; a sync without it removes them), on the runner's one torch
   2.15 and Python 3.14. The child runs on the runner's own interpreter; the only download is ComfyUI's pinned source.
3. Nothing stays resident after a run (the child exits: about 37 GB freed), and the run's memory is the child's.
4. The pack gets the Models page, downloads, presence, the memory plan, placement on GPU hosts, progress and Stop.

- **Layout**: `runner_service/packs/seedvr2/`: `model.yaml` (variants 3b and 7b, components, the stage, the peak
  formula), `native.py` (write the input, call the child, build the Video value as revoice does), `child/upscale.py`
  (our driver, from the POC's comfy_seedvr2.py), `workflows/1-upscale.json`, `assistant.md`, `GOTCHAS.md`,
  `licences/`. The `seedvr2` extra in runner_service/pyproject.toml: `av>=17.0.0`, `comfy-aimdo==0.6.0`,
  `comfy-kitchen==0.2.41`, `scipy>=1.18.1`, `torchsde>=0.2.6` (the test of 2026-11-30: no runner pin moved, nothing
  failed on 3.14, all 124 frames bit-identical to the POC's 3.12 venv, 282 s, peak 44.2 GB). `make seedvr2` only
  fetches ComfyUI.
- **ComfyUI fetched at install, core only**: commit `4fcb66254e833ef1f22a81f8bcdd033b57579618` (v0.46.4, pinned in
  `native.py`), fetched by git on first use (or `make seedvr2`) into the runner's cache
  (`<cache>/seedvr2/comfyui-4fcb6625/`, `.commit-ok` marks it whole, about 51 MB, no `.git`, writable: Python
  keeps its bytecode there), never into git. No custom
  nodes: the SeedVR2 nodes (`comfy_extras/nodes_seedvr.py`, `comfy/ldm/seedvr/`) are in core.
- **The fork, then upstream** (replaces the planned mirror release asset; decided 2026-11-30): `git fetch --depth 1` of
  the commit from the owner's fork `github.com/janishar/Comfy-UI` (tag v0.46.4) first, upstream
  `github.com/comfyanonymous/ComfyUI` when the fork fails; kept only when HEAD is exactly the pinned commit (git checks
  every object by its hash, so a fork cannot hand over different code; GitHub's generated archives are not byte-stable,
  so no archive SHA-256). The same rule and code as Revoice's Seed-VC (`core.child.fetch_commit`). The fork is the
  unmodified source with its LICENSE, which is what GPL-3.0 asks of a copy passed on.
- **The GPL boundary, plainly**: ComfyUI is a separate program under GPL-3.0. helmstudio never ships it inside the
  app or the repo, never edits it, and its own code (runner, studio, web) never imports it. Our driver script,
  `child/upscale.py`, is ours under Apache-2.0; it is the only file that imports ComfyUI, and only inside the child
  process the runner starts. Apache-2.0 is compatible with GPL-3.0, so the two may run together; the runner talks to the
  child only through files (the job and its report, JSON) and progress lines on stderr, as with any other program. The Models page shows ComfyUI's
  licence before the first fetch, as it does for Seed-VC's.
- **The three MPS workarounds** live in the driver, at run time: the VAE cache offload off, SDPA attention, every
  node in `torch.inference_mode()`. On CUDA the offload stays on (it is what it is for) and ComfyUI picks its own
  attention.
- **The stage** `seedvr2/upscale` {source (media: video, up to 20 s), width, height (16-2048, steps of 16), tiles
  (auto | on | off), color (lab)} → Video. The model node's variant is 3b or 7b. Inside the child: read frames
  (ffmpeg rgb24) → the graph above → frames cut to the size → libx264 crf 14 → the source's audio stream copied
  (`-map 1:a -c:a copy`; a source with no sound: none). One temporal pass up to 125 frames; longer takes in chunks of
  125 with 2 latent frames shared (SeedVR2TemporalChunk and Merge), so the peak stays that of 5 s; phase 0 checks the
  joins on a 10 s take.
- **Progress per stage**: the child prints `<stage> <n>/<total>` on stderr (core/child.py's protocol, as revoice's) per
  stage (load, encode, dit, decode, post, mux) and per DiT chunk, and one `seedvr2: <words>` line on a failure; the
  runner reports them as the run's phases. Its report (JSON) has each stage's time and peak. **Stop**: the runner's cancel kills the child at
  once (it holds no state worth keeping); the partial output is deleted.
- **Weights** (Comfy-Org/SeedVR2 on the Hub, a pinned revision): `seedvr2_3b_fp16.safetensors` 6.78 GB,
  `seedvr2_7b_fp16.safetensors` 16.48 GB, `seedvr2_ema_vae_fp16.safetensors` 0.5 GB (shared by both). Each variant a
  component with its repo and revision, so the Models page shows presence, size and licence and downloads it. The
  owner's copies are already on the T9 (`/Volumes/ALI T9/models/seedvr2-3b-comfy`, `seedvr2-7b-comfy`, linked from
  `~/GenAI/models/`), which is in the host's folder list (plan 40), so nothing is downloaded again.
- **The memory plan** (`peak_gb`, measured as the child's phys footprint): 3B untiled `7 + 0.26 × MP × frames` (37.4
  at 1280×736 × 124), 7B `16 + 0.26 × MP × frames` (46.5), tiled 3B 26.4 at 1280×736; frames capped at 125 a chunk.
  1080p and 2× are not measured yet: phase 0 measures them with and without tiles and fixes the formulas. **Tiles:
  Auto** turns tiles on when the untiled peak is over the host's budget, and the plan refuses a run that does not fit
  even tiled ("needs about 42 GB with tiles; mac-mini has 24 GB": a smaller size, or another host).
- **Never beside H3 on a 64 GB Mac**: H3 (about 27 GB at 864×480) and an upscale (26 to 47 GB) do not fit together in 60
  GB. Both run in the native env, whose consumer (`runner-<host>-native`) takes one job at a time, so an upscale queued
  behind an H3 run starts when it ends; studio's GPU gate counts the upscale's peak against the host's budget, so a
  torch-env run (LTX) is not placed beside it either. Draft, then upscale across a board interleaves: Shot 1 draft,
  Shot 1 upscale, Shot 2 draft, … in the order they were asked.
- **Times** for the estimate: 3B `20 + 2.4 × MP × frames` s, 7B `25 + 2.8 × MP × frames` s, tiles × 1.3 (the POC: 284,
  327 and 373 s), until owners have their own rate.
- **NVIDIA**: `devices: [mps, cuda]`; the same pack, the same pinned ComfyUI, CUDA torch in the runner's env, as a host
  process (the NVIDIA native runners rule). Untested until the owner says yes to a paid GPU session; until then the
  Models page marks it "not tested on NVIDIA".
- **Moving the pin** (GOTCHAS.md): a new ComfyUI commit is taken only after the **parity test** passes on it
  (`SEEDVR2_REAL=1 pytest tests/test_seedvr2.py`): the Lost Lamb shot 1 draft against the kept POC result
  (`tests/golden/seedvr2/lost-lamb-shot1-3b-1280.json`: each frame's SHA-256, else per-frame mean absolute difference
  under 1.0 of 255 against the POC's frames; the sharpness and flicker within 5 %, the peak within 10 %); then the new
  commit is pinned, the fork gets its tag, and the three workarounds checked (each one is asserted in the driver: if ComfyUI renames what it patches, the child fails
  with "ComfyUI changed: <name>" instead of running wrong).

## The take it makes

- A run's take, so `source` stays `create`: `made_with` is the upscale workflow with its size, model and tiles,
  `parents` the source take, the run's note what it did ("tiles on", "2 chunks").
- Gallery: titled "<original> · 1280×736", the **Upscaled** mark (from `made_with.workflow_id`). Magic: a board run of
  the block (`MagicBlockRun.upscale_of`). Timeline: a take in the sequence's session, Use on clip.

## The contract (API 1.124)

- **The pack**: no new param type; `contracts/fixtures/registry/seedvr2.{nodes,workflows}.valid.json` canonical,
  test_packs checks them. The upscale workflow is internal (never listed in GET /workflows, as the revoice workflows:
  the registry's internal rule takes `seedvr2` too).
- **The run**: `POST /v1/studio/takes/{take_id}/upscale` {size: `canvas` | `720p` | `1080p` | `2x` | {width, height},
  model?: `3b` | `7b` (default 3b), tiles?: `auto` | `on` | `off`, timeline?: {timeline_id} (for `canvas`), plan?:
  true} → 202 {run_id}; with `plan: true` → 200 `UpscalePlan` {width, height, model, tiles (as resolved), seconds,
  peak_gb, budget_gb, host, fits, reason?, after?: {run_id, title} (the run it waits for)}. Refused in words: "Not a
  video", "Already 864×480 or bigger", "Over 20 s", "No Upscale model: Models", the plan's memory refusal. Another
  user's take is 404.
- **Magic**: `POST /v1/studio/magic/boards/{board_id}/blocks/{block}/upscale` {revision, size?, model?, tiles?,
  plan?} → a board run under the ask rule; `MagicBlockRun.upscale_of` (the take it upscaled) and `draft: true` on the
  draft run of a Draft, then upscale pair. **The doc field**: `MagicTarget.draft` `MagicDraft` {height: 360 | 480 |
  576, model: 3b | 7b} (absent: off), set by the `canvas` edit op's `draft` (null turns it off); a video block's
  `draft`: absent follows the board, `{off: true}` or its own `MagicDraft`. `MagicStatus` gains `step: draft |
  upscale` with `steps: 2`. The plan counts both runs.
- **Timeline export**: the export plan's `below_canvas: [{clip, width, height}]` and the export request's `upscale:
  {model}` (studio upscales those clips, replaces their takes in one revision, then exports).
- **Assistant tools** (`tools/catalog.json`, surfaces assistant and mcp, served by studio): `upscale` {take_id,
  size, model?, tiles?, plan?, board?: {board_id, revision, block}} → {run_id, seconds} or the plan; card `run` under
  the ask rule. `edit_board`'s canvas op takes `draft`. helm mcp lists it. The seedvr2 `assistant.md` guide; one line
  in the MiniMax H3 and LTX guides and the Magic director skill.
- **Menu ids** (plan 46, in `tools/actions.json` items): `take.upscale` (on take), `block.upscale` (on block),
  `clip.upscale` (on clip); each opens the dialog. Greyed reasons: "Not a video", "Already at the canvas size",
  "Turned off", "No Upscale model: Models".

## Phases (smallest useful first)

0. **Spike** (≈ 3 h; the shared env is already proven; built 2026-11-30, results below): the `seedvr2` extra with
   ComfyUI's commit fetched from the fork, then upstream; the driver from the POC with its three workarounds asserted; peaks and
   times at 1080p and 2×, tiled and untiled, and a 10 s take in two chunks (joins); the parity golden.
1. **Gallery Upscale, 3B and 7B** (≈ 14 h): contract 1.124; the pack (stage, variants, peak and time formulas,
   progress, Stop, the echo fake `echo-upscale`); studio's route with `plan`; the web dialog, running state and result,
   `take.upscale`, the Upscaled mark; `upscale` for the Assistant and helm mcp; the guide; the Models page entries; the
   design system and the menus board. The full `make test` once at the end.
2. **Magic: Upscale… and Draft, then upscale** (≈ 14 h): `block.upscale` and `upscale_of`; `MagicTarget.draft`, the
   block's `draft`, the chained runs, the reuse key, the two-step status and plan, the canvas popover and the shot
   setting, the draft in Compare takes, the made-at badge rule; `edit_board`'s `draft`; the director's and guides' line.
3. **Timeline and Export** (≈ 8 h): `clip.upscale`, Use on clip; the export plan's `below_canvas` and Upscale them
   first.
4. **NVIDIA** (≈ 3 h; in the backlog, owner 2026-11-30: "navidia later put in backlog"): the runner's CUDA env, the same parity golden.

About 42 h in all.

## Phase 0 results (2026-11-30, overnight)

Built: the `seedvr2` extra (relocked with uv 0.13.8: av 19.0.2, comfy-aimdo 0.6.0, comfy-kitchen 0.2.41, torchsde 0.2.6,
trampoline 0.1.2 added; scipy 1.18.1 was already there; no runner pin moved), synced everywhere `--extra revoice` is
(root Makefile, runner Makefile `test-torch`, desktop/stack.json, deploy/gpu-host/README.md, .env.example,
packs/README.md); `make seedvr2` fetched ComfyUI from the fork (51 MB, the same files as the POC's clone);
`packs/seedvr2/native.py` (the fetch and setup only; the stage is phase 1), `child/upscale.py` (the POC driver, the
three workarounds asserted), `tests/test_seedvr2.py` and the golden. The runner on Python 3.14, the Lost Lamb shot 1
draft (864×480, 124 frames) to 1280×736, 3B fp16, one pass, MPS:

| Run | Load | Encode | DiT | Decode | Total | Peak (phys footprint) | Frames against the POC |
|---|---|---|---|---|---|---|---|
| 3B, 512-px VAE tiles | 0.5 s (warm) | 85 s | 44 s | 227 s | 362 s | 27.5 GB | max per-frame MAD 0.19 of 255 against the POC's tiled frames; sharpness 927, flicker 0.304 |
| 3B untiled (the golden) | | | | | not run | | the free memory never reached the 45 GB the rule asks (41 to 44 GB all night beside the dev stack) |

- **The untiled parity run is still to do**: `SEEDVR2_REAL=1 uv run pytest -s tests/test_seedvr2.py` when about 45 GB is
  free (the golden is the POC's frames, which the Python 3.14 runner-env run of 2026-11-30 already matched bit for
  bit: sharpness 950.1, flicker 0.295 with the test's own numpy metrics, peak 37.4 GB with default loading).
- **The peak does not shrink with fewer frames**: a 9-frame untiled check passed 30 GB in the encode (the POC's 9-frame
  runs: 29 to 36 GB). The VAE encode's working set at 1280×736 is about 30 GB whatever the length, so the formula
  `7 + 0.26 × MP × frames` is wrong for short takes: phase 1 uses `max(30, 7 + 0.26 × MP × frames)` at 1280×736 untiled
  until more sizes are measured (decided overnight, 2026-11-30).
- **Not measured** (memory did not allow: 1080p untiled would need well over 60 GB by either formula): 1080p and 2×,
  tiled and untiled, and the 10 s take in two chunks. Phase 1 refuses untiled above the measured 1280×736 until these
  are measured, and Tiles: Auto turns tiles on there.

## Phase 1 as built (2026-11-30, overnight)

The Gallery's Upscale, 3B and 7B, on API 1.124 (contracts/README.md "Upscale"):

- **The pack**: `packs/seedvr2/model.yaml` (variants `3b` and `7b` from Comfy-Org/SeedVR2 at revision a31b4bb0, the
  `dit` and `vae` components matched flat, as the owner's copies are, or in the Hub's `diffusion_models/` and `vae/`;
  licence `seedvr2` with ComfyUI's GPL-3.0), the stage `seedvr2/upscale` {source up to 20 s, width and height 16-2048
  in steps of 8, tiles off | on, color lab} → video and report, phases Load model, Encode, Upscale, Decode, Sound (the
  child's `post` is part of Sound), the workflow `upscale`, `native.upscale` (the child on the runner's interpreter,
  512-px tiles when on, an idle limit of an hour), assistant.md, licences, GOTCHAS; the fake `echo/upscale`
  (`echo-upscale`). `core.media.video_value` is shared with Revoice.
- **Studio**: `POST /v1/studio/takes/{take_id}/upscale` (plan: true answers UpscalePlan, else a 202 Run) with the
  formulas above per model; the upscaled take titled `<original> · <w>×<h>`; upscale workflows internal (as Revoice's).
- **The Assistant and helm mcp**: `upscale` (plan: true without a card; otherwise the magic_run card past the limit);
  the guide line in the MiniMax H3 and LTX guides; the Assistant's knowledge.
- **Web**: Upscale… (`take.upscale`) on a Gallery video take and the dialog as the board's frames 1B, 1C, 2, 3A and 6;
  the Upscaled mark; UpscaleDialog, ContextMenu and the design system README as built.
- **The Models page** lists SeedVR2 (Upscale) with its two variants from the pack, with presence, size, licence and
  download, as any pack; nothing of its own.
- **Not measured yet** (memory): a real run through the app; the untiled golden; 1080p and 2× (so their peaks and times
  are the formulas' guesses, tiled).

## Phase 2 as built (2026-11-30, overnight)

Magic's Upscale… and Draft, then upscale, on API 1.124 extended (contracts/README.md "Upscale: Magic"):

- **Upscale…** (`block.upscale`, after Compare takes) opens the dialog on the shot's shown take, Size Canvas first:
  `POST …/magic/boards/{board_id}/blocks/{block}/upscale` (MagicUpscale; `plan: true` answers UpscalePlan with
  `canvas` first) makes a board run of the block (`magic_runs.upscale_of`, its key in `magic_runs.upscale`; migration
  00072). A succeeded upscale with that key still on the block is pinned and nothing runs.
- **Draft, then upscale**: `MagicTarget.draft` and a video block's `draft` (the canvas op's and the block op's
  `draft`, in api/magic and lib/magic.ts, edits.canvas.json's cases). Run makes the draft run at the draft size
  (`draft`, its made-at the draft's size); the projector's new `Chain` hook (studio's `ChainUpscale`, in the status
  transaction, as the owner, in a savepoint) queues its upscale to the canvas when it succeeds. Run with a current
  draft upscales it again when the canvas or the model changed; otherwise it makes a new draft.
- **Status and plan**: `MagicStatus.step` and `steps`, a failed or refused upscale's error on the block (done with
  `error`), out of date when a newer draft exists (studio and the web's statusOf); `MagicPlanBlock.steps` with the
  draft at its size plus the upscale's time.
- **Web**: the Canvas dialog's Draft, then upscale (board frame 4A), a shot's own setting in its dialog (4D), the
  block chip "Draft" then "Upscaling" (4B), the Upscaled mark on a block and Compare takes' names (4C), the dialog's
  Magic mode (1A).
- **The Assistant and helm mcp**: `upscale`'s `board`; `edit_board`'s and `try_board_edit`'s `draft`; the director
  skill's, the H3, LTX and seedvr2 guides' and the knowledge's lines.
- **Not done**: Magic's toast "Shot 1 upscaled · Undo" (board frame 3D): the dialog's result shows instead; not
  checked in a browser; no real H3 → SeedVR2 pair run.

## Phase 3 as built (2026-11-30, overnight)

The Timeline and Export, on API 1.124 extended (contracts/README.md "Upscale: the Timeline and Export"):

- **Upscale…** (`clip.upscale`, a V1 video clip's row after Re-render…; greyed Turned off, No Upscale model: Models, At
  canvas size) opens the dialog on the clip's take with Canvas first: the take route with `timeline {timeline_id}`
  (the sequence's canvas, listed first in the plan's sizes; the run in the sequence's session). The toast "Upscaled ·
  Shot 2" has Use on clip (the replace op; Undo puts the old take back), Show (full screen) and ×.
- **Use on clip**: `replace` takes an upscale of the clip's own take (`TimelineTake.upscale_of`, from the run's
  `<node>.source` as Revoice's `revoice_of`), in edit.go, lib/timeline.ts and check_timeline.py (`made_from`), with
  two edits.detach.json cases.
- **Export**: the plan's `below_canvas` ({clip, take_id, width, height, seconds}); the export's `upscale {model}`
  starts a run per clip and stores the job queued with `MediaJob.upscale {model, waiting, runs}`, not sent (migration
  00073, `media_jobs.upscale`; the sweep skips it). When the last run succeeds the projector's `Chain` (ChainUpscale,
  then chainExport, as the owner in a savepoint) replaces the clips still on their old take in one revision
  (studio's write, Undo-able) and plans and sends the job at it; a failed or stopped run fails it ("Upscale of Shot
  2: <why>", from runEnded); cancelling a waiting job ends it at once. The dialog (board frame 5E): the amber line "3
  shots below canvas: 2, 4, 5", Upscale them first (on by default) and its time in the foot; Magic's Export key does
  the same.
- **The Assistant and helm mcp**: `upscale`'s `timeline`, then `edit_timeline`'s replace; helm mcp's
  `export_timeline` `upscale`; the knowledge's and the seedvr2 guide's lines.
- **Not done**: not checked in a browser; no real run; Magic's Export key has no switch (it always upscales the shots
  below the canvas first, 3B).

## Calls made for the owner (2026-11-30, review on the board)

1. SeedVR2 3B is the default and 7B the choice (owner); 7B is shown with its time and peak, never picked by itself.
2. Core ComfyUI, fetched at install (owner): pinned to one commit, checked by git, in the runner's cache, no custom
   nodes; we do not port ByteDance's code.
3. A runner pack in the native env with a child process, as Revoice: the GPL boundary (its own process, on the runner's env), nothing resident.
4. The owner's fork first, upstream as the fallback, both by the pinned commit (replaces the mirror release asset).
5. Default loading, not `--gpu-only` (it raised the peak by 7 GB).
6. Untiled by default; Tiles: Auto turns them on only when the untiled peak does not fit.
7. The sound is always copied back as it is; no sound choices in the dialog.
8. One Run makes both runs; the block shows the final take and keeps the draft in Compare takes.
9. Re-upscale only on a new draft, a new size, model or tiles; an existing match is reused.
10. An upscaled take at the canvas size has no made-at badge; it gets the Upscaled mark.
11. Upscale runs never beside H3 on one Mac: the native consumer's one job at a time and the GPU gate's budget.
12. Draft size from the canvas, short side 480, snapped to 32; 360 and 576 offered.
13. Limits: 20 s a take, 2048 a side; longer takes in 125-frame chunks.
14. The pin moves only after the parity test passes.
15. A new take beside the original, never a replace; the Timeline's Use on clip is Undo-able.
16. ComfyUI by git from the owner's fork, then upstream, by the commit (no mirror release asset, no archive SHA-256);
    the fetch is shared with Revoice (`core.child.fetch_commit`) (decided overnight, 2026-11-30).
17. The child's protocol is Revoice's: progress `<stage> <n>/<total>` and one `seedvr2: <words>` line on stderr, a JSON
    report file; not JSON lines on stdout (decided overnight, 2026-11-30).
18. The cache copy of ComfyUI is not made read-only (Python writes its bytecode there) (decided overnight, 2026-11-30).
19. The parity golden keeps each frame's SHA-256 and the metrics in the repo; the POC's frames (350 MB) stay in
    ~/GenAI/upscale-poc for the per-frame MAD fallback (decided overnight, 2026-11-30).

20. Phase 1's size is `720p | 1080p | 2x | {width, height}`; `canvas` (with a `timeline_id`) waits for phases 2 and
    3, where a canvas exists (decided overnight, 2026-11-30).
21. Sizes are snapped to 8, not 16 (1080p is 1080 tall, as the board's 1920×1080; SeedVR2 pads inside and the frames
    are cut back) (decided overnight, 2026-11-30).
22. The stage's peak_gb formula is 3B's at a whole 125-frame chunk: a stage's formula cannot see the model node's
    variant. Studio's plan (the dialog's numbers) adds 7B's 9 GB and uses the take's own frames; 7B's floor is 39 GB.
    Every real run is larger than `plan_media` (864×480), so studio plans it at the host's whole budget: an upscale
    never runs beside another run, which is the plan's "never beside H3" without a gate of its own (decided overnight,
    2026-11-30).
23. Tiled peak `7 + 0.18 × MP × frames` (28 GB at 1280×736, measured 27.5) and untiled refused above MP 0.95 (the
    measured 1280×736): Tiles: Auto turns tiles on there (decided overnight, 2026-11-30).
24. The Assistant's card is `magic_run` (the card revoice uses; there is no `run` card): "Upscale “<title>” to
    1280×736?", its row "3B · about 5 min · <host>" (decided overnight, 2026-11-30).
25. The plan answers 200 with `reason` for every refusal but the take's own (404, Not a video, Over 20 s), so the
    dialog can show it; without `plan`, no runner or no model is 409 and the rest 422 (decided overnight, 2026-11-30).
26. `after` is the caller's oldest open run on that host (a running one first), titled by its workflow; a Magic
    block's name comes with phase 2 (decided overnight, 2026-11-30).
27. The Gallery dialog has no poster on top and no Sound line (the board's 1B has neither) (decided overnight,
    2026-11-30).
28. `canvas` is the board's canvas as it is (snapped to 8), not the take's aspect fitted: the draft was made for the
    canvas's shape, and the final take then has no made-at badge; the take route refuses it (`canvas is a board's
    size`) (decided overnight, 2026-11-30).
29. The chain runs in the projector's status transaction (a `Chain` hook set to studio's `ChainUpscale`), as the
    owner (RLS) in a savepoint: no new loop, no outbox message; a refusal is kept on the draft's row and shown as the
    block's error, the draft staying its take (decided overnight, 2026-11-30).
30. Draft, then upscale applies to a video shot whose model is on a runner (not a `server` env) with a width and
    height field, whose request has no own size, on a canvas whose short side is above the draft's; dialogues and
    other kinds ignore it (decided overnight, 2026-11-30).
31. The draft's size is the canvas's shape with its short side the draft's height, then the model's grid; the dialog
    labels it with the short side on 16 and the long on 64 (640×368, 832×480, 1024×576 for 1280×736: the board's
    864×480 is H3's own grid, which the web cannot know) (decided overnight, 2026-11-30).
32. The reuse key is (take, width, height, model, tiles as resolved); Run's re-upscale of a current draft matches any
    tiles. A reused take is pinned (studio's write `pin`) (decided overnight, 2026-11-30).
33. Run on a block whose shown take is already its current draft's upscale at the canvas and model makes a new
    draft ("Run again"); otherwise a current draft is upscaled again (the canvas or the model changed) (decided
    overnight, 2026-11-30).
34. The plan always counts both steps for a draft-on block (the draft at its size by the model's rate, plus the
    Upscale time formula at the canvas over the block's frames), even when Run would only re-upscale (decided
    overnight, 2026-11-30).
35. A pinned take stays shown when a pair finishes (pins win, as for any run); the status is out of date when the
    pinned upscale's draft is no longer the newest (board 6C) (decided overnight, 2026-11-30).
36. The Canvas dialog's time line uses the board's first shot's model's pack rate (else the kind's first) and hides
    without one; the shot's setting shows "Off: full size" without a time (decided overnight, 2026-11-30).
37. The block chip reads "Draft 40%" and "Upscaling 40%" (the board's 4B words with the progress) (decided overnight,
    2026-11-30).
38. Export's Upscale them first is on by default when shots are below the canvas (the board's frame 5E switch is on;
    open question 5), 3B; Magic's one-step Export key does the same, with no switch (decided overnight, 2026-11-30).
39. `below_canvas` lists the V1 clips, on and online, whose video take is under the canvas on either side (not
    "Already … or bigger" at the canvas) and up to 20 s; its `seconds` use Auto tiles without the host's budget (the
    run's own plan resolves them) (decided overnight, 2026-11-30).
40. The export waits as one media job, queued with `upscale.waiting` and not sent, rather than a second object; its
    revision is the one it planned until it is sent, then the replace's (decided overnight, 2026-11-30).
41. When the upscales end, only clips still holding the take they were upscaled from are replaced (a clip changed
    meanwhile keeps its own); the replace is studio's write with an undo pointer, so one Undo puts all of them back
    (decided overnight, 2026-11-30).
42. A failed or stopped upscale fails the whole export ("Upscale of Shot n: <why>"); cancelling the waiting export
    leaves its runs going (their takes stay in the Gallery) (decided overnight, 2026-11-30).
43. The Timeline's toast has Use on clip, Show (the take full screen; the Timeline has no Gallery link) and ×, as
    Revoice's (decided overnight, 2026-11-30).
44. The Timeline's clip.upscale sits after Re-render… (the board's 5C), not beside Revoice… (decided overnight,
    2026-11-30).
45. After review: past 125 frames the plan's peak adds the child's whole-take copies at the new size (about
    0.048 GB a megapixel a frame; not measured, so it errs high and a long take at 1280×736 may be refused until one
    is measured); a take with no frame count is planned at its length × fps (24 when unknown) (decided overnight,
    2026-11-30).
46. After review: a draft's upscale goes to the board's canvas as it is when the draft ends, and queues nothing when
    the draft is already stale (its block off, its inputs changed, Draft, then upscale off, or a newer draft), the
    reason kept as the block's error; Run on a block whose draft's upscale is refused makes a new draft instead of
    refusing (decided overnight, 2026-11-30).

## Open questions

1. **The default size** outside Magic: 1080p (planned), or 2×?
2. **Draft, then upscale on by default for new boards?** The plan keeps it off until you say; on would make every new
   H3 board about 45 % faster per shot.
3. **Tiles when memory is tight**: automatic (planned), or ask each time ("Turn tiles on? About 30 % slower")?
4. **The draft size**: 864×480 for a 1280×736 canvas (planned), or smaller (640×368, faster H3, more for SeedVR2 to
   invent)?
5. **Export's Upscale them first**: ticked by default when shots are below the canvas, or unticked? (Built ticked, as board frame 5E; call 38.)
6. **The drafts' takes**: kept like any take (planned), or swept after the upscale is kept, to save disk?
7. **Upscale on images** (SeedVR2 restores single frames too): add it now as a Gallery image's Upscale…, or later?
