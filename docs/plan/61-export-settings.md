# 61 · Export settings

[← Plan index](../README.md)

Owner, 2026-12-07: "Approved, build it" — alpha.11 row 10 (board [ExportSettings](../mock/ExportSettings.dc.html)) and
row 25 (code shots render yuv420p). The board's two questions, answered by default until the owner says otherwise: no
ProRes 4444 (ProRes 422 HQ only); the export limit is 32 GB (owner: "make it 32 gb limit"; a 7-minute 4K ProRes, ~37 GB, is still blocked as `too_large`).

**Status:** Building on feat/export-settings (cut from alpha.11 at 635f1977). Contract done: API **1.140**
(contracts/README.md, "Timeline: export settings" — the normative rules; this plan points at it and does not repeat
the maths).

## The feature

Export gets presets and seven chips, one screen (frame 1 of the board):

- **Presets** (one row of chips; a preset sets the chips): Match sequence · YouTube 1080p · YouTube 4K · Reel 9:16 (shown
  only on a 9:16 sequence) · ProRes master.
- **Chips**: Video (H.264, HEVC, ProRes 422 HQ `.mov`; HEVC greyed "no host" when no live env has an HEVC encoder),
  Size (Sequence, 720p, 1080p, 4K, the sequence's shape kept; a row equal to Sequence is hidden), Frame rate
  (Sequence, 24, 25, 30, 60), Quality (Small, Auto, High, Max with their Mb/s; "—" for ProRes), Audio (AAC rate 44.1 /
  48 kHz, 128 / 192 / 256 / 384 kb/s), Range (Whole / In–out; In–out greyed with no marks, "No in–out marks (I, O)"),
  Runs on (Auto or a host, each with its encoder: VideoToolbox, NVENC, libx264…).
- **Name** field with the extension after it (`.mp4`, `.mov`).
- **Facts card**: "Stream copy" or "Re-encode", length · "about <size>", then the grouped reasons; the new **Settings**
  group lists the `settings` reasons joined by " · " ("3840 × 2160 · HEVC", "30 fps, sequence 24").
- **Export key** (Timeline header): "<preset> · <plan line>" ("Match sequence · stream copy").
- **Magic**: Export stays one click (Send, then export) with your last preset (browser storage; Reel falls back to
  Match on a sequence that is not 9:16).
- **Assistant and helm mcp**: `export_timeline` takes `settings` (a preset and fields); it joins the Assistant (no card).

Phase 2 (not now, only if the owner asks): audio only, saved presets, PCM, MP3, ProRes 4444.

## Contract (API 1.140, done)

| Where | What |
|---|---|
| openapi `TimelineExportCreate.settings` | `ExportSettings {preset, video, size, fps, quality, audio {sample_rate, kbps}, range {in, out} \| null, name}`, all optional; absent = the export exactly as before |
| openapi `ExportSettingsResolved` | every field filled (quality null for ProRes); `ExportPlan.settings` (when sent) and `MediaJob.settings` (export; null for an export without settings) |
| openapi `ExportPlan` | `output.container` mp4 \| mov, `output.video_codec` h264 \| hevc \| prores, `output.audio_bitrate` (required); `frames` / `duration_s` the output's with settings; `encoder` and `hosts [{host, env, encoders}]` (required, always sent) |
| openapi `ExportReason` | code `settings` (first, clip null) with `setting` size \| video \| fps \| quality \| range |
| openapi export routes | 422 `Reel 9:16 needs a 9:16 sequence`, `the range must be inside the sequence, at least one frame`, `host <h> cannot export HEVC` / `ProRes`; 409 blocked `no live host can export HEVC` / `ProRes` |
| `cmd.media.job` export | `video_codec` h264 \| hevc \| prores (absent = h264); `video_bitrate` max 2e9 (ProRes: nominal, not passed); `target`, `frames`, `samples` = the output's; ProRes writes `export.mov` |
| `evt.media.status` | `encoder` adds hevc_videotoolbox, hevc_nvenc, libx265, prores_ks; result key may be `export.mov` |
| `registry.schema.json` media.encoders | adds hevc_videotoolbox, hevc_nvenc, libx265, prores_ks (H.264 first, each codec's preferred first) |
| `tools/catalog.json` export_timeline | surfaces assistant + mcp; `settings` input; `upscale` and `out` helm mcp only |
| check.py | `export_settings(settings, doc)`, `export_plan(doc, takes, settings)`; fixtures `timelines/plan.settings.json` (9 cases), `cmd.media.job.valid.prores.json`, `evt.media.status.valid.prores.json`; `export_timeline` is a cardless write; offered tools fixtures |

Presets (studio resolves; the web shows `plan.settings`):

| id | video | size | fps | quality | audio |
|---|---|---|---|---|---|
| `match` | h264 | sequence | sequence | auto | sequence rate, 192 kb/s |
| `youtube_1080p` | h264 | 1080p | sequence | auto | 48 kHz, 384 kb/s |
| `youtube_4k` | h264 | 4k | sequence | auto | 48 kHz, 384 kb/s |
| `reel` (9:16 only) | h264 | 1080p | 30 | auto | 48 kHz, 256 kb/s |
| `prores_master` | prores | sequence | sequence | — | 48 kHz, 384 kb/s |

Quality (Mb/s at ≤ 30 fps; × 1.5 above 30; clamp 1–100), by the output's short side (≤ 720, ≤ 1080, else 4K):
720p 2.5 / 5 / 7.5 / 10, 1080p 4 / 8 / 12 / 16, 4K 20 / 40 / 50 / 60. ProRes estimate: w × h × fps × 3.54 b/s.
Auto with Match sequence keeps today's stream copy (no `settings` reason, so a copy when the clips allow).

## Build, per service (parallel after the contract)

### studio_service (Go)

- `api/timeline/plan.go`: `ResolveExport(settings *ExportSettings, doc Doc) (Resolved, error)` (= `export_settings`)
  and `ExportPlan(doc, takes, *Resolved)` (nil = today, unchanged); `Reason` gets `Setting` (3-element JSON when
  set). `Plan` gets `Output` (only with settings, as the fixture). Test: `TestPlanSettingsFixtures` on
  `plan.settings.json` (same `check` helper as `plan.json`).
- `api/timeline/export.go`: `BuildExport(..., *Resolved)`: replace the target's width, height and sample rate before
  building; append the In–out trim and `fps=` on `[vout]`, the `atrim` on `[aout]`; `-pix_fmt` and `-f` by codec;
  `-b:a <kbps>k`; `ExportJob.VideoCodec`, output frames and samples. Graph tests: a range, a rate change, ProRes args.
- `api/studio/media_jobs.go`: `mediaEnvOf` filters by the codec's encoders (`can`); the plan's `encoder`, `hardware`,
  `hosts`; `no_host` and the 422s with the codec's word; reason messages (contract's texts); the job stores `settings`
  (migration: `media_jobs.settings jsonb NULL`), `MediaJob.settings`; the take's title = `settings.name` else the
  sequence's name; the projector accepts `export.mov` (mime video/quicktime).
- `dto/timeline.go`: the new fields.
- `api/studio/assistant_tools.go`: `export_timeline` for the Assistant (no card): plan, then export the current
  revision with `host` and `settings`; `plan_only` answers the plan; `upscale` or `out` → `invalid` ("helm mcp only").
  Offered tools test fixture already updated.
- Gates: `make test lint`; contract tests touching export (`grep -l export contract_tests/tests`).

### runner_service (Python)

- `core/media.py`: `capabilities()` lists, after the H.264 encoders, `hevc_videotoolbox` (macOS), `hevc_nvenc` (test
  encode, as h264_nvenc), `libx265`, `prores_ks`, each only if `ffmpeg -encoders` has it; `venc(encoder, bitrate)` for
  the four new encoders (contract's args); the export picks its env's first encoder of `export.video_codec`; the
  output file `export.mov` for prores; FORMATS allows `mov`; the allowlist lets `-tag:v` and `-vendor` through only
  inside `{venc}` (they are runner-made); verify uses `target` (already the output). `evt.media.status.encoder` the
  encoder used.
- **Row 25**: code shots must come out yuv420p so they stop forcing a re-encode. `core/chunks.py` already passes
  `-pix_fmt yuv420p`; find what a real code take reports (`video.stream.pix_fmt`, its colour tags, profile, level,
  time base) by rendering one (fake/echo-code and the real code pack) and probing it, fix the root cause (the encode,
  the join, the sound mux, or the facts reported), and add a test that a code render probes `yuv420p` and passes the
  export plan's copy checks against another code take of the same style. If nothing is wrong, say so with the probe.
- Tests: venc per encoder, capabilities with a faked `-encoders` list, a ProRes export end to end with real ffmpeg
  (tiny: 64 × 32, 10 frames) probing `prores`/`yuv422p10le`/`.mov`, an HEVC one with libx265 when present.
- Gates: `make test lint`.

### web_service (TypeScript)

- `components/timeline/dialogs.tsx` `ExportBody`: the board's frame 1–4: name with extension, five presets (Reel only
  on a 9:16 sequence), seven chips with their popups (frame 2), the facts card with the Settings group (reason
  `settings` joined " · ", before the clips' groups), Upscale first and running/blocked states as today. Every change
  re-plans with `settings` = `plan.settings` plus the change (preset click: `{preset}` only); Export sends the same.
  Runs on lists `plan.hosts` (the encoder label of the codec; greyed without one); HEVC greyed "no host" when no host
  has an HEVC encoder. Range from the editor's `range` (I / O marks) passed into ExportBody.
- Export key: "<preset label> · <plan line>". Magic's one-click Export uses the last preset (localStorage
  `helm.export.preset`, set on each export).
- Right-click: no new actionable object (the chips are a dialog's), so no new menu rows.
- Design system: the ExportSettings dialog (preset chips, chip popups, Settings facts group) in the artifact and
  `docs/design-system/` together.
- `gen/api.ts` is regenerated (API 1.140, committed with the contract).
- Gates: `make test lint`.

### cli (helm mcp) and pipelines_service (the Assistant)

- `cli/mcp.go` `exportTimeline`: pass `settings` (`in.pick("host", "upscale", "settings")`); `out` saves `.mov` for
  ProRes (the take's key decides the extension; a path without one gets it). Test in `cli/mcp_test.go`.
- pipelines: the Assistant's tool list comes from the catalog (gen copied); add a line to the director/Timeline
  knowledge (`assistant_knowledge.md`): export with `export_timeline` and a preset; check the offered-tools test.
- `docs/guides/mcp.md`: the settings arg.
- Gates: `cli` `make test lint`; pipelines `make test lint`.

## Tests (contract stack)

`contract_tests`: extend the export tests (grep `export/plan`): a plan with each preset on the fake stack (resolved
settings, `output`, `settings` reasons, the estimate), Reel refused on 16:9, a range export that lands with the
output's frames, a ProRes export making a `.mov` take titled by `name`, HEVC blocked when the fake env has none.
Full `make test` once at the end of the build.

(alpha.11, API 1.142; owner 2026-12-07: "yes add mov for h.264 and h.265") Settings `container` mp4 | mov for H.264
and HEVC (ProRes mov only, else 422); the Video popup's `.mp4 | .mov`; a stream copy goes into either.
