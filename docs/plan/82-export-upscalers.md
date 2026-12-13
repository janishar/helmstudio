# Plan 82 · Export's upscale choices

[← Plan index](../README.md)

Owner, 2026-12-13, after the upscaler test: "yes build the Export's upscale choices all these". alpha.16 row 17.
Boards first: this doc, its index row, the release row, the board
[RedesignTimelinePipelinesDeep](../mock/RedesignTimelinePipelinesDeep.dc.html) T1c (`t1c-a` to `t1c-d`) and the design
system (ExportDialog). No service code until the owner approves the frames.

**Status:** Built on feat/export-upscalers (owner, 2026-12-13: "Approve, build" on T1c a-d with open points 1-9 at their defaults, then "Approve, build" on T1c-e, open point 10 at its default). Contract-stack gates pending (see Build notes).

**Verdict.** Export's Upscale them first switch becomes an **Upscale** card with a popup: **Auto**, **Off**, **Fast**,
**Sharp**, **Natural**, **Best**, each with its added time. Off is today's resize made crisper (lanczos + a light
unsharp in place of bicubic). Fast and Sharp are Real-ESRGAN (anime video and general models) in a new torch pack
on the runner's torch env; Natural is PiperSR on the Apple Neural Engine through a small Swift Core ML caller of our
own (Mac only); Best is SeedVR2 as today. Auto picks per shot: Fast on LTX and Code shots, Natural elsewhere on a Mac,
Sharp elsewhere off a Mac. All of them reuse today's flow: one upscale run per shot below the output size, the shots'
takes replaced in one revision, then the export. About **29 h**.

## Corrections from the scout

1. **Upscale them first is not in export.go.** `pictureSteps` / `FitFilter` (`studio_service/api/timeline/export.go:411`,
   `:437`) only fit each clip with ffmpeg `flags=bicubic`. The switch sends `upscale {model: "3b"}`
   (`web_service/components/timeline/dialogs.tsx:1428`); studio starts one SeedVR2 **run** per shot
   (`studio_service/api/studio/export_upscale.go` `exportUpscales`), the export job waits `queued`, then the projector
   replaces each shot's take with its upscale in one revision and sends the export (`chainExport`). The new methods
   plug into that same flow, not into the ffmpeg graph.
2. **"Below" is the sequence canvas, not the export size.** `belowCanvas` (`export_upscale.go:78`) compares each take
   with `doc.Target` (the canvas), and the upscale goes to the canvas: a 720p sequence exported at YouTube 1080p
   upscales 960×540 shots only to 1280×720, then bicubic does the rest. Fixed here: below and the upscale's size are
   the **output** size (the export's Size setting).
3. **Best has two caps the others don't need.** SeedVR2 refuses takes over 20 s (`upscaleMaxS`) and sizes over 2048
   a side (`upscaleMaxSide`): shots over 20 s are silently left out of `below_canvas` today, and a 4K export cannot use
   it. The new models have no length cap (frames stream through) and go to 4096 a side.
4. **Stop leaves the upscales running.** Cancelling a waiting export ends it at once; its runs go on and their takes
   stay (contracts/README.md, "Upscale: the Timeline and Export"). With minutes-long runs per shot that wastes the
   GPU; changed (open point 4).
5. **coremltools can't run in our envs.** coremltools 9.0 has wheels for CPython up to 3.13; the runner envs are
   3.14. So Natural's Core ML call is a ~80-line Swift CLI (`swiftc`, no Python package, no new env), built like the
   app's other native binaries (`desktop/Makefile` copies `vendor/h3c/h3` and `zonos3-server`). PiperSR's own code is
   AGPL-3.0 and is not used; only its weights (CC BY 4.0) and its model card's I/O spec.
6. **Real-ESRGAN's weights are on GitHub releases, not the Hub.** `core/download.py` fetches from Hugging Face only;
   there is no official Hub copy (xinntao). A pack source gains a pinned URL with its SHA-256 (open point 6).
7. **The test's numbers are idle-GPU numbers.** During an LTX render the GPU models ran 4-5× slower (anime 3.9-11.6 fps);
   PiperSR on the ANE barely slowed (10.4-15.9 fps). Estimates use idle numbers and say so (the time is an estimate).
8. **The native runner runs one thing at a time.** Natural leaves the GPU free, but on the native runner it queues
   behind an H3 or SeedVR2 run; beside LTX (mlx runner) it runs at once. Noted, not changed.

## 1. Research (the 2026-12-13 test; scratch notes and code, not in the repo)

960×5xx → 2×, 5 s clips, idle GPU, M5 Pro 64 GB; "4-min" is a 4-min 24 fps video.

| Choice | Model | Device | fps | 4-min | Peak | Look | Licence |
|---|---|---|---|---|---|---|---|
| Off | ffmpeg lanczos + unsharp 5:5:0.6 (luma) | CPU | ~125 | ~45 s | 1 GB | a bit crisper than bicubic | ffmpeg |
| Fast | Real-ESRGAN realesr-animevideov3 (×4, fp16) | MPS / CUDA | 18-19 | ~5 min | 1.5 GB | best on anime and LTX; smears real texture | BSD-3 |
| Sharp | Real-ESRGAN realesr-general-x4v3 | MPS / CUDA | 12-13 | ~8 min | 1.5 GB | sharpest; outlines and halos | BSD-3 |
| Natural | PiperSR 2× video (720p) | ANE | 13-14 | ~7 min | 0.5 GB | truest, least flicker | weights CC BY 4.0 (credit); code AGPL (not used) |
| Best | SeedVR2 3B / 7B | MPS | — | ~40 min | 30+ GB | best | Apache-2.0 + ComfyUI GPL (today) |

Official usage notes and licences (the packs' `assistant.md` are written from these; none of these models take a
prompt):

- Real-ESRGAN: [README](https://github.com/xinntao/Real-ESRGAN#readme),
  [anime video models](https://github.com/xinntao/Real-ESRGAN/blob/master/docs/anime_video_model.md) (realesr-animevideov3:
  XS, ×4, `--outscale` down-scales after), [model zoo](https://github.com/xinntao/Real-ESRGAN/blob/master/docs/model_zoo.md),
  [BSD-3-Clause](https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE). Weights:
  [v0.2.5.0 realesr-animevideov3.pth](https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-animevideov3.pth)
  (SHA-256 `b8a83768…b75d`, 2.5 MB),
  [v0.2.5.0 realesr-general-x4v3.pth](https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth)
  (SHA-256 `8dc7edb9…6292`, 4.9 MB). Arch: `SRVGGNetCompact` (`realesrgan/archs/srvgg_arch.py`, 64 feat, 16 convs
  anime / 32 general, PReLU, ×4).
- PiperSR: [repo README](https://github.com/ModelPiper/PiperSR#readme) and
  [model card](https://huggingface.co/ModelPiper/PiperSR-2x) (revision `7bc566a6`): use
  `.cpuAndNeuralEngine`, not `.all` (`.all` puts ANE ops on the GPU, 23.6 % slower); the video model takes
  640×360, 854×480 or 1280×720 (and portrait), float NCHW in [0, 1], `input` → `clip_0`; the 256 px tile model
  for anything larger. Weights [CC BY 4.0](https://huggingface.co/ModelPiper/PiperSR-2x) (credit: "Powered by PiperSR
  from ModelPiper — https://modelpiper.com"); code [AGPL-3.0](https://github.com/ModelPiper/PiperSR/blob/main/LICENSE).
- Weights are already on the Mac: `~/GenAI/models/Real-ESRGAN` (the two `.pth` plus x2plus, unused) and
  `~/GenAI/models/PiperSR-2x` (three `.mlpackage`, 0.9 MB each). Small, so they stay on the Mac (not the T9).

## 2. Behaviour

- **Which shots**: each V1 clip, on and not offline, whose take is a video smaller than the **output** size on a side
  (the export's Size; Match sequence = the canvas). The warning chip says "3 shots below 1920×1080 ›" (its shot
  numbers in the CountPopup as today).
- **The card** (board T1c-a): Upscale, value "Auto · 3 shots"; off "—" with title "All shots at size" when none
  (T1c-c). The popup's rows each show the time they add (the sum of their shots' runs, idle estimate); Off none.
  A row that can't run is greyed with its reason in place of the time: Natural "Mac only" when no live Mac runner
  can run it, Best "Shot 3 over 20 s" (or "Over 2048 a side" on a 4K export), "No Upscale model: Models" when the
  weights are missing (T1c-b).
- **Auto**, per shot, from the take's workflow family: LTX and Code → Fast; anything else (H3, uploads, other video) →
  Natural where it can run, else Sharp. A greyed method is never Auto's pick.
- **How a shot is upscaled**: one run per shot (as today) in the sequence's session, to the output size with the
  take's aspect kept (snapped to 8, the export's fit does the rest). Real-ESRGAN runs its ×4 model, then scales to
  the size on the GPU (antialiased bicubic); PiperSR runs ×2, then lanczos to the size (one pass, open point 5). The
  sound is copied back. The take is the upscale (made_with the new workflow); Use on clip / `replace` rules as today.
- **Off** (and every export): `pictureSteps` uses `flags=lanczos` (accurate_rnd, bitexact and the colour matrix kept),
  followed by `unsharp=5:5:0.6:5:5:0` only on a clip whose picture is scaled up. bake.go's `FitSteps` (Magic's bake)
  stays bicubic (its output is resized again on export).
- **Running** (T1c-d): the bar is the upscales' frames (all shots), then the export's; the line "Upscaling 2 / 3 ·
  Shot 4" then "· Natural · ≈ 3 min". Stop cancels the export and its upscale runs not yet done (finished takes stay).
- **Remembered**: the last pick (browser, as the last preset); the first time Auto.
- **NVIDIA**: Fast and Sharp run on the torch runner's CUDA (untested there: backlog, as SeedVR2's); Natural greyed;
  Best as today (CUDA untested).
- **Credit**: Natural's row title, the pipersr pack's licence page on Models, NOTICE and the docs site's credits carry
  "Powered by PiperSR from ModelPiper — https://modelpiper.com".
- No right-click menu change: nothing new to act on (Upscale… on a clip keeps SeedVR2; open point 7).

## 3. Contracts (API 1.170.0; number at merge, plans 79 and 80 take 1.168 and 1.169)

- `UpscaleModel` enum `[3b, 7b, anime, general, natural]` (labels Best 3B, Best 7B, Fast, Sharp, Natural). The take
  route accepts them too (one enum); `size` objects up to 4096 a side for anime, general and natural (2048 stays for
  3b and 7b, refused per model).
- `TimelineExportCreate.upscale.model` adds `auto`; absent = Off (as today).
- `ExportPlan.upscales` (always sent): `[{model, seconds, reason?}]` in the popup's order (auto, anime, general,
  natural, 3b); `below_canvas` measured against the output size, each item gains `model` (Auto's pick) and its
  `seconds` is at the asked model (Auto: each item's own).
- `MediaJob.upscale.runs[]` gains `model`; README: Stop cancels the unfinished runs.
- Registry: two packs (`realesrgan`, `pipersr`), fixtures `contracts/fixtures/registry/{realesrgan,pipersr}.*.valid.json`;
  a variant `source` gains the URL form `{url, sha256, bytes, licence}` (registry.schema.json, `check_*.py`).
- tools/catalog.json: `export_timeline.upscale.model` enum and description (Auto, Off = omit); `upscale.model` enum
  and description (Fast, Sharp and Natural have no 20 s cap). helm mcp and the Assistant read the catalog: no code.
- contracts/README.md: "Upscale: the Timeline and Export" rewritten for the choices, output size and Stop.

## 4. Runner

- **`packs/realesrgan`** (runtime `torch`, devices `[mps, cuda]`, env torch; no new package): `model.yaml` variants
  `anime` (dir `Real-ESRGAN`, file `realesr-animevideov3.pth`) and `general` (`realesr-general-x4v3.pth`), source the
  pinned release URL; `torch.py` stage `upscale` (`source` video, `width`, `height`): our own `SRVGGNetCompact`
  (~40 lines from the BSD-3 arch, its notice kept in `licences/`), fp16, ffmpeg decode → batches of 8 frames → model →
  resize → ffmpeg x264 crf 16 encode, the sound copied; `ctx.progress(frames, total)` and a cancel point per batch;
  peak_gb `1 + 1.6 * out_mp` (measured 1.5 GB at 2 MP, refit in the build). Workflow `realesrgan-upscale`.
- **`packs/pipersr`** (runtime `native`, devices `[mps]` so it is published only on a Mac; env native): variant
  `natural` (dir `PiperSR-2x`, Hub `ModelPiper/PiperSR-2x` @ `7bc566a6`, `licence` CC BY 4.0, must_accept false);
  `native.py` stage `upscale` runs `bin/pipersr` (Swift, `MLModel.compileModel`, `.cpuAndNeuralEngine`; reads raw RGB
  frames on stdin, pads to the video model's shape or tiles with the 256 model, writes 2× frames on stdout) between the
  same ffmpeg decode and encode; Stop kills the child (`core.child`). `make -C runner_service pipersr` builds it with
  `swiftc -O`; the app's Makefile copies it beside `h3` and `zonos3-server` (codesigned there). Workflow
  `pipersr-upscale`.
- **echo**: `echo/upscale` takes the new variants (the fake's model node lists them), so the test stack plans and
  runs every choice.
- **Downloads**: `core/download.py` fetches a `url` source with a free-space check and its SHA-256 (no Hub token).

## 5. Studio

- `upscalePick(model)`: 3b, 7b → `upscale`; anime, general → `realesrgan-upscale`; natural → `pipersr-upscale`;
  the fake `echo-upscale` only where none is published (as today).
- `upscaleCost` per model: SeedVR2 as today; Real-ESRGAN `5 + frames × in_mp / (0.5 × fps)` with fps 19 (anime) and
  12 (general); PiperSR `5 + frames / 14` up to 1280×720 input, tiled above (`× in_mp / 0.92`). Peak from the pack.
  Caps per model (20 s and 2048 only for SeedVR2).
- `belowCanvas` → against the output size; `ExportPlan.upscales` per choice; `auto` resolved per shot from the take's
  `made_with.workflow_id` family (ltx, code → anime; else natural if it can run, else general).
- `exportUpscales`: each shot's run at its own model, to the output size; the job's `upscale.runs[].model`.
- Cancel of a waiting export cancels its runs still queued or running (the existing run cancel), in the same
  transaction.
- `pictureSteps`: lanczos, and `unsharp` when the clip's stream is smaller than its fitted size.

## 6. Web

- Export dialog (`components/timeline/dialogs.tsx`): the Upscale card and popup in place of the switch; Runs on one
  column; the chip "N shots below W×H"; the foot's time from `plan.upscales`; last pick in `helm.export.upscale`.
- Job state: the upscales' line and bar from the job's runs (their progress events, already streamed).
- `lib/upscale.ts`: labels, `belowCanvas` text, no SeedVR2-only formula on the client (times come from the plan).
- Design system ExportDialog updated (done with this board).

## 7. Tests

- Runner: unit tests for each pack (shapes, batching, cancel, sound copied); **goldens** (`-m gpu`, Mac): 8 frames of
  two fixture clips (an LTX anime and an H3 real one, 960×512 / 960×544) per method, PSNR ≥ 40 dB against recorded
  frames (`tests/golden/{realesrgan,pipersr}/`, recorded by a `record_*.py` script as `record_yue2.py`); ffmpeg
  lanczos/unsharp args in studio's export tests.
- Studio: plan `upscales` and Auto's per-shot pick, output-size below, caps per model, cancel stops runs.
- Contract tests: the export with `upscale {model: auto}` and `natural` on the fake (grep `contract_tests/tests` for
  `below_canvas` and `upscale`), the tools catalog.
- Web: card, popup greyed rows, job line (export-upscale.test.tsx).
- Real user test on dev (owner watching): a 3-shot LTX + H3 sequence exported at YouTube 1080p with Auto.

## 8. Phases

| # | Phase | Est. |
|---|---|---|
| 0 | Contracts: API, registry source URL, fixtures, README, tools catalog; `make contracts-check` | 3 h |
| 1 | Runner `realesrgan` pack, URL downloads, goldens | 5 h |
| 2 | Runner `pipersr` pack, Swift caller, `make pipersr`, app Makefile, goldens | 6 h |
| 3 | Studio: pick, costs, Auto, output-size below, plan choices, Stop, lanczos + unsharp | 6 h |
| 4 | Web: card, popup, job line, tests | 4 h |
| 5 | Assistant and helm mcp: catalog enums and words (no code) | 1 h |
| 6 | Combined review and fix, full `make test`, dev user test | 4 h |
| | **Total** | **29 h** |

## 9. Save to (built, 2026-12-13)

Owner, 2026-12-13: "also export to either save in gallery or just download"; on T1c-e: "Approve, build". Board
[T1c-e](../mock/RedesignTimelinePipelinesDeep.dc.html) (`t1c-e`), design system ExportDialog "Save to".

**Today** (scout):

- Every export is a Gallery take. The projector's `succeeded` branch calls `storeMediaTake`
  (`studio_service/api/studio/media_jobs.go:1054`), which inserts a `video` take with `source 'export'` from
  `u/<owner>/exports/<job>/export.mp4|mov` (`:1147`, insert `:1177`) and sets `media_jobs.take_id` (`:1069`).
- Nothing downloads by itself. The web's done state (`web_service/components/timeline/dialogs.tsx:1028`) shows
  "Exported", size and mode, **Show in Gallery** and **Open** (`:1040`-`:1053`); a file is saved from the Gallery's
  Download (`components/gallery/gallery.tsx:2456`).
- helm mcp `export_timeline` / `helm timeline export` (`cli/timeline.go:380`) follow the job and, with `out`, also
  save the file to a local path (`contracts/tools/catalog.json:6308`); the take stays.
- The Assistant's `export_timeline` (`studio_service/api/studio/assistant_tools.go:750`) refuses `out` and `upscale`;
  its export is always a take.
- `MediaJob.url` already exists for a mix's signed `stems.zip` (openapi `MediaJob`, from 1.149): a file a job hands
  back without a take.
- A deleted take keeps its object for `Grace` = 1 h, then the take sweep removes object and row
  (`studio_service/api/gallery/sweep.go`).

**As built** (alpha.16 row 17): contracts (API 1.171, README "Timeline: Save to"), studio (`media_jobs.save`,
migration 00097; the projector's deleted take; `url` signed until finished + `Grace`, then absent; ListExports and
GET sign it), web (the foot's Seg, `helm.export.save`, Downloaded with its size from a HEAD of the link), helm mcp
(`save`, download needs `out`) and `helm timeline export --download` (needs `-o`), the Assistant refuses download.
Tests: studio TestTimelineExportDownload, web export-upscale (Save to), cli TestMCPExportDownload, contract
test_export_download.

**Change**:

- Dialog foot: Seg **Gallery · Download** (title "Save to"); last pick remembered (`helm.export.save`), first time
  Gallery. Gallery = today. Download: when the job succeeds the browser saves the file (the job's `url`, an `<a
  download>` named after the file name field); done state "Downloaded", "88 MB · re-encode", **Again** and Close.
- Contracts: `TimelineExportCreate.save` enum `[gallery, download]`, absent = gallery; `MediaJob.save` and, for a
  succeeded download, `url` (signed, as the stems' zip) with `take_id` null. tools/catalog.json `export_timeline.save`
  (same enum). In the API 1.171 bundle.
- Studio: on `save: download` the projector inserts the take already deleted (`deleted_at` = now), so the existing
  sweep removes the file after 1 h with no new sweep code; the job keeps `url` (signed from the stored key),
  `take_id` null. Exports list (`ListExports`, show_timeline) shows it with its `url` for that hour.
- helm mcp: `save: download` with `out` = the local file only, no take; without `out` refused ("download needs out").
  The Assistant: Gallery only (it has no browser to save to); `save` refused there like `out`.
- Tests: studio projector (deleted take, url, take_id null), contract test for the `save` field and the catalog, web
  done state, cli `out` + download. About **4 h** on top of the 29 h (contracts 0.5, studio 1.5, web 1, cli and
  catalog 0.5, tests in each).

## Open points (decided by me, 2026-12-13; the owner may change any)

1. **Labels**: Auto, Off, Fast, Sharp, Natural, Best; the model names only in row titles. Alternative: model names as
   labels (longer, less clear).
2. **Default**: the last pick, first time **Auto** (adds ~5-7 min on a 4-min video). Alternative: Off first time (no
   wait; today's switch was on by default with SeedVR2, so a wait is expected).
3. **Auto's rule**: LTX and Code → Fast; else Natural on a Mac, Sharp elsewhere. Alternative: Natural for everything on
   a Mac (safest look, a little softer on anime).
4. **Stop** cancels the export's unfinished upscale runs (finished takes stay). Alternative: today's (runs go on).
5. **Ratios above 2×** (e.g. 960×540 to 4K): one model pass, then lanczos to the size. Alternative: PiperSR twice
   (≈ 4× the time of its second pass).
6. **Real-ESRGAN weights**: the pinned GitHub release URL with SHA-256 (a small downloader change). Alternative: copy
   them to the owner's Hub account (like the LTX and H3 int8 repos) and keep downloads Hub-only.
7. **Upscale… on a clip, a take, a shot** (the Upscale dialog): keeps SeedVR2 only for now; Fast, Sharp and Natural
   there go to the backlog (the route and the `upscale` tool accept them from this build).
8. **Best and long shots**: greyed "Shot 3 over 20 s" when any below-size shot is over 20 s. Alternative: Best on the
   short ones, Auto's pick on the rest (mixed look).
9. **Credit placement**: Natural's row title, Models' licence line, NOTICE, docs credits. Alternative: also a line in
   the dialog when Natural is picked (more words on screen).
10. **Save to** (T1c-e, approved and built at this default): Seg Gallery · Download in the foot, last pick remembered, first time
    **Gallery** (today's behaviour, nothing lost by default). Download = the browser saves the file and **no take is
    kept**: the take is made already deleted, so the existing 1 h sweep removes the file (Again works for that hour;
    ~4 h, no new table or sweep). Alternatives: (a) a hidden take (a new `takes.hidden` column and every Gallery,
    search and picker query filters it; ~7 h, files pile up unless swept); (b) Download also keeps the take (just a
    download after Gallery; ~2 h, but not what "just download" asks).

## Build notes (2026-12-13)

Calls made in the build (the owner's approval covered the open points; these are the builders' own):

- Contracts: `ExportUpscaleModel` [auto, anime, general, natural, 3b, 7b] for export; `UpscaleModel` gains anime, general, natural on the take and board-shot routes; Magic's Draft, then upscale stays 3b/7b. `ExportPlan.upscales` is 5 rows (auto, anime, general, natural, 3b). Auto falls back: anime greyed → natural, else general, else 3b, else anime; Auto is greyed only when every row is.
- pipersr fetches only the 720p video model; bigger frames are tiled with it (1280×720 tiles, 16 px overlap; joins bit-exact), so the 256 tile model is not used. The Swift caller reads the allowed shapes from the model and compiles it per run (~1 s).
- Real-ESRGAN peak refit from measurements: `0.6 + 2.3 × output MP` (1080p 5.4 GB). Weights load per run (2-5 MB); MPS cache emptied after each run.
- Shared model folder: two variants in one folder now own only their own files (deleting Fast no longer deletes Sharp's weights).
- A clip is below only when its aspect-kept target (following the clip's fit) is bigger than the take.
- Off: `flags=lanczos+accurate_rnd+bitexact`, `unsharp=5:5:0.6:5:5:0` only when scaled up; bake stays bicubic.
- Stop: the job ends first, then its queued or running upscale runs are cancelled in the same transaction (one deadlock retry); finished takes stay.
- Web: the pick is remembered when chosen (`helm.export.upscale`); a greyed remembered pick falls back to Auto, then Off. The job line's "≈ N min" is the current run's remaining time. The job's runs are polled each second while the export waits.
- Save to: `save` stored in `media_jobs.save` (migration 00097; renumber at merge: 00095 is on alpha.11, 00096 on feat/ace-music-flash). Download: the take is made already deleted, `take_id` null, a signed `url` until finished + 1 h; the dialog's Again greys "Link expired" after. The Assistant refuses download; helm mcp and `helm timeline export --download` need `out`.
- `make pipersr` added to the root Makefile (`runner-native`) and to the release dmg job with its binary check.

Left open: Fast and Sharp measured only with the GPU busy (an LTX render); idle numbers are the 2026-12-13 test's. NVIDIA untested (backlog, as SeedVR2's). Natural on the native runner queues behind H3 or SeedVR2 runs. The docs site's credits (helmstudio-docs repo) not updated. Upscale on a board shot accepts the new models through the API (the UI sends 3b/7b only).
