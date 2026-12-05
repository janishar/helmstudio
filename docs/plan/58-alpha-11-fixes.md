# helmstudio plan — alpha.11 fixes

[← Plan index](../README.md)

## 58. The six fixes of 0.1.0-alpha.11

Status: all six rows built 2026-12-05 (API 1.132, 1.133, 1.134; rows 1 and 8 web-only, row 7 runner-only); the
review's findings fixed the same day on `fix/alpha-11-final` (API 1.135, 58.10). Plan,
2026-12-04, on branch
`fix/alpha-11` (off `alpha.11`). Owner: "create a new fix branch and plan fixes" (2026-12-04). The rows are
[docs/release/0.1.0-alpha.11.md](../release/0.1.0-alpha.11.md) 1, 5, 6, 7, 8 and 9; the features 2, 3 and 4 are
planned separately. One row at a time, each with its own gates and commit; the full suite once at the end (CLAUDE.md).

### Corrections from the scout (2026-12-04, read-only)

- **Row 5's server path reads correct.** `checkAdd` (studio_service/api/studio/timelines.go:503-521) passes an
  audio take on A2 — `ruleTake` sets `HasAudio` true and the duration from the audio facts (:220-229) — and the
  add op places it at the track's end (api/timeline/edit.go:288-297). What is missing is coverage and the
  picker: no test posts clips with `track: A2` (studio_service/tests/timeline_audio_test.go only checks the V1
  422), and the editor's picker filters a page of every kind client-side
  (web_service/components/gallery/picker.tsx:184-185, the ponytail comment), so on an image-heavy gallery the
  A2 picker can look empty. The real cause is unconfirmed: reproduce first, then fix what the reproduction shows.
- **Row 6's compute and display read correct** end to end (`cache_hits` pipelines_service/providers.py:325-338,
  `cache_stats` assistant.py:1553-1575, the studio rate studio_service/api/studio/assistant.go:1678-1690, the
  chip web_service/components/assistant/assistant.tsx:3155-3162, the admin table
  web_service/components/assistant/page.tsx:744-805). "Always 100%" is not visible in the code; it is in the
  numbers the owner's provider reports or in which number the owner reads. The dev stack was not up on
  2026-12-04, so there were no live `assistant_spend` rows to read: measure first.
- **Row 9 confirmed.** contracts/tools/catalog.json gives `delete_take` (and `delete_run`, `delete_session`)
  `surfaces: ["mcp"]`, so the in-app Assistant is never offered them
  (pipelines_service/assistant.py:242-247, `offered()`); `helm mcp` has them (cli/mcp.go:328). The fix is the
  assistant surface plus a confirm card, not new server code.
- **Row 7:** the runner uploads an export with boto3 `upload_file` and multipart only past 1 GiB
  (runner_service/storage.py:44-56); a single PUT of a multi-GB reel that drops (`ConnectionClosedError`) fails
  after botocore's 3 standard attempts, and the rendered file lives in a per-job tempdir removed at the end
  (runner_service/messaging/media.py:89,132), so nothing resumes and the whole render is lost.
- **Row 8:** the per-shot lines are studio's export-plan reasons, one per problematic shot
  (studio_service/api/studio/media_jobs.go:288); the "N shots below canvas: 1, 2, 3…" line is web's
  web_service/lib/upscale.ts:149-160; both render as growing lists in the dialog
  (web_service/components/timeline/dialogs.tsx:641-660). The board docs/mock/TimelineDialogs.dc.html (Export
  frame, :186) still shows the old one-line-per-shot look: board first.
- **Row 1:** fixed-aspect cover crops found at web_service/components/gallery/gallery.tsx:405 (tile),
  create/visual-picker.tsx:193, media.tsx's `Thumb` default (:280), assistant/media.tsx:176, create/refs.tsx,
  create/source.tsx, pipelines/run-table.tsx and others (`grep object-cover`); the Timeline viewer stage already
  uses the sequence canvas (timeline/editor.tsx:1776). Which sites must contain the take's aspect and which
  tiles keep the board's cover crop is an owner decision (open point 1).

### 58.1 Row 5 — adding a clip to A2 (Fix)

Owner: "timeline add clip to a2 audio not working".

- **P0 reproduce — done 2026-12-04** on `helmstudio-test` (fake mode), user R5, one audio take (1.4 s), one
  video take (2.04 s) and 45 image takes made after them:
  - **The server adds fine.** `POST …/clips` with `track: A2` for the audio take: 200, the clip at the
    track's end (`at: 0`, `out: 1.4`); audio on V1 still 422s.
  - **The picker is not empty.** With 45 newer images the A2 picker still showed the audio take and the
    video-with-sound: the first page (40) holds no match, but the grid's sentinel loads page 2 by itself and
    the matches appear. The ponytail at picker.tsx:184 did not bite here.
  - **The real failure is the designed `past_end` rule.** Adding the same audio take a second time (the clip
    would end at 2.8 s, the sequence is 2.04 s): `POST …/clips` answers 422
    `timeline has 1 problem: clip lwsjwmhh: it ends after the sequence`; the dialog closes, nothing is added,
    and the only trace is that red line with an internal clip id. The rule is contract: README "Timeline
    problems" (`past_end`: an audio clip ending after the sequence) and fixtures/timelines/normalize.json
    ("past V1's end on A2 is past_end, as any sound"). So the owner's "not working" is: pick audio → Add →
    the clip is refused when it is longer than what the video leaves, and the refusal reads like a bug report,
    not a reason.
- **P1 fix the confirmed cause** — now an owner decision (open point 5): keep the rule and make the refusal
  human, or let audio run past the sequence's end (a contract change).
- **P1 fix the confirmed cause.** If the picker: query the API for what the track accepts — fetch `kind=audio`
  and `kind=video` pages and merge in web (no contract change), audio takes first; if the server: fix
  `checkAdd`/`ruleTake` with a test that fails first.
- **P1 coverage:** a studio test posting clips with `track: A2` for an audio take and a video with sound (the
  V1 422 stays), and a contract test in contract_tests/tests for the same.
- Gates: studio_service `make test lint`, web_service `make test lint`, `make contracts-check`, the timeline
  contract tests; browser check on the test stack.
- **Built 2026-12-05 (API 1.132)** — the owner's "Both". Contract: `past_end` guards V1 only; an audio-track clip
  may run past the sequence's end (a music or voiceover tail, trimmed at export — the export graph already mixes to
  the picture's length), and a fill cuts what it displaces (computed directly, not from `past_end`).
  check_timeline.py, fixtures (normalize.json, edits.canvas.json), README ("Timeline rules", "New line", "Markers"),
  openapi 1.132.0; the web mirror (lib/timeline.ts) matches and `make gen` refreshed web's api.ts. Studio: the rules
  as the contract; `problemsError` and `checkAdd` name the take by its title (API 1.117) and say what to do (the
  overlap and no_audio texts). Tests: studio `TestAudioTailOnA2` plus the updated V1 / image / no-sound messages;
  contract `test_audio_tail_on_a2` plus the named refusals in test_timeline_audio and test_video_source. Gates:
  contracts-check, studio `make test lint` (all green), web `make test lint` (1932), the timeline contract tests
  (test_timeline 121 passed; test_timeline_audio and test_video_source green in the three-file run); the browser
  check runs on the dev stack with the owner.

### 58.2 Row 6 — the cache hit rate always shows 100% (Fix)

Owner: "the cahce is always 100%".

- **P0 measure.** With the dev stack up, read `assistant_spend` (read-only): provider, model,
  `sum(prompt_tokens)`, `sum(hit_tokens)` over the last 30 days; and one chat on the owner's provider with the
  raw `token_usage` logged at debug for one call. Record the numbers.
- **P1 fix the mapping the measurement shows.** Suspects: a provider branch whose denominator collapses to the
  hits (providers.py:333-338 fallbacks `or hit`), or the chip showing the turn's last call (which on a
  cache-heavy turn is ~100% by truth) where the owner wants the model's rate (open point 2).
- **P2 tests:** a pytest case per provider branch of `cache_hits` with real-shaped payloads (including the
  bridge's `prompt_tokens_details.cached_tokens` and DeepSeek's hit/miss pair); vitest for the chip and the
  table.
- Gates: pipelines_service `make test lint`, studio_service `make test lint` if touched, web vitest,
  `make contracts-check`.
- **Measured 2026-12-05 (P0, read-only on the dev stack).** `assistant_spend`, 30 days: claude-code-bridge →
  claude-sonnet 218 calls, 91.2% hits; deepseek 1 call, 0%. The numbers are real — the chip reads the turn's last
  call, which on a cache-heavy turn is ~100% by truth. The mapping is correct (scout: compute and display read
  correct end to end). So P1 is open point 2(a), the owner's: the chip shows the model's 30-day rate.
- **Built 2026-12-05 (API 1.133).** `AssistantStatus.provider.name` (new, from 1.133) lets the chip match the
  model's row on GET `/v1/studio/admin/assistant/cache`; the chip's Cache shows that 30-day rate for an admin,
  the turn's rate as the fallback (no row, or not an admin — the endpoint is admin-only), – when neither is
  known. openapi 1.133.0, README ("Assistant: context and cache", the chip bullet), studio `assistantConfig`
  sets `Name` (test asserts it), web `useAssistant` reads the cache with the status and `refresh`, vitest: the
  admin's chip reads 91% where the turn's reads 100%, matched by provider name and model. The admin table and
  `cache_hits` are unchanged (its pytest branches already covered, test_assistant.py:1654).

### 58.3 Row 9 — the Assistant cannot delete takes (Fix)

Owner: "I can't delete takes" (screenshot: "cancel many export you have put"); helm mcp has `delete_take`.

- **P1 contract:** contracts/tools/catalog.json — `delete_take` surfaces gain `"assistant"` (`delete_run`,
  `delete_session` stay mcp-only unless the owner wants them too); `make gen` copies it to pipelines, studio and
  cli. The confirm card reuses the existing `delete` card kind (assistant.py:1159): rows are the take's title,
  kind and place, tag "can't be undone"; Auto mode keeps asking (`AUTO_ASKS` already holds "delete").
- **P2 pipelines:** the card's Yes runs `DELETE /v1/studio/takes/{id}` through the existing call path; a
  refusal (another user's take) is a 404 as everywhere.
- **P2 tests:** pipelines pytest (the tool is offered on the assistant surface, the card confirms, the delete
  runs); a contract test that the assistant is offered `delete_take` and the card's yes deletes; helm mcp
  unchanged.
- Gates: `make contracts-check`, pipelines_service `make test lint`, studio_service `make test lint` (gen copy),
  the assistant contract tests.
- **Built 2026-12-05 (API 1.134).** Contract: `delete_take` surfaces gain `"assistant"`, `card: "delete"` and
  `mcp_description` (a write on both surfaces needs it, check_api.py). Studio's `deleteTakeTool` answers an
  unconfirmed call with the take's title, kind and place (GET /takes/{id}); the confirmed call runs
  DELETE /v1/studio/takes/{take_id}; another user's or a gone take is a 404 as everywhere. Pipelines builds the
  delete card (Take/Kind/Place, tag "can't be undone") from that preview; the Yes sends `confirmed`, the refusal
  reaches the model. `delete_run`/`delete_session` stay mcp-only (owner). Web needs no change: the delete card
  kind is already drawn.

### 58.4 Row 7 — long export fails at the end (Fix)

Owner: "note this as well" (7:00 vertical reel, 10080 of 10080 frames, then ConnectionClosedError, no MP4).

- **P1 runner:** multipart past 64 MiB instead of 1 GiB (chunk 64 MiB) so a big reel uploads in parts, each
  part retried on its own; botocore `max_attempts` 5 with adaptive mode; the upload step retried around
  `store.upload` (media.py:248, 298, 419) — 3 attempts with backoff, retrying the upload only, never the
  render; the verified output stays on disk until the upload lands.
- **P2 tests:** a runner pytest with a fake store failing twice then succeeding (the upload retried, ffmpeg not
  re-run); one long export on the test stack once, under the 16 GB cap, to record the finish.
- **P3 (open point 3):** optionally a studio re-queue of a failed export job ("Retry export" on the failed
  job): contract, studio and web.
- Gates: runner_service `make test lint`, `make contracts-check` if the contract moves, the media-job contract
  tests.
- **Built 2026-12-05 (runner only, no contract change).** P1: `storage.py` — multipart past 64 MiB in 64 MiB parts
  (was 1 GiB), so a long reel uploads in parts, each part on its own retry budget; botocore
  `retries={"max_attempts": 5, "mode": "adaptive"}`. `media.py` — `_upload` wraps the three `store.upload` sites
  (export, mux, audio): at most 3 attempts, 5 s and 20 s apart, the upload retried alone — never the render, and
  the verified output stays on disk until the upload lands; a cancel between attempts ends the job. P2: runner
  pytest — a store failing twice then succeeding (upload tried 3 times, each input downloaded exactly once, so
  ffmpeg ran once) and one that never lands (the job fails internal after 3 tries, the temp dir still goes); on
  the test stack, one long export — a noise still held 240 s at 720 × 1280 (5760 frames, conform) rendered,
  uploaded and became a take in 16 s — and the Store against the stack's SeaweedFS with a 100 MiB file: a two-part
  multipart (etag `…-2`), the bytes back sha256-identical (the export's own output was 7.2 MB, static content, so
  the multipart proof is the direct check). Gates: runner `make test` 810 passed — after `make gen` for the gen/
  stale since API 1.132-1.134 (row 9 moved the schemas; committed separately) — and lint clean; the media-job
  contract tests on the test stack (test_timeline, test_timeline_audio, test_timeline_clipfit, test_mux,
  test_thumbs, test_magic_send): 141 passed + 2 serial. P3 (studio re-queue) stays backlog per the owner's option
  (a) (2026-12-05).

### 58.5 Row 8 — the export dialog scrolls with many shots (Fix)

Owner screenshot, 7:00 vertical reel: 139 one-line reasons and a 139-number list.

- **P0 board first:** docs/mock/TimelineDialogs.dc.html, Export frame: reasons grouped in one line per shape
  ("139 shots 480 × 864 · canvas 720 × 1280"), the shot numbers in a popup; the below-canvas line likewise
  ("139 shots below canvas" + popup). Publish with the design system in step (CLAUDE.md).
- **P1 web:** group `plan.reasons` by (code, shape) in the dialog and render one line each with a popup of the
  numbers; `belowCanvas` (lib/upscale.ts) returns the short text plus the numbers for the popup; the dialog
  fits one screen (1440 × 900), no scrolling.
- **P2 the estimate:** check the "~419.3 min" Upscale estimate against the measured seedvr2 3b times studio
  keeps; record the numbers, fix a units bug if there is one. **Checked (2026-12-05): no units bug.** The chain
  (studio `export_upscale.go` → `upscaleCost`, 3B `20 + 2.4 × MP × frames` s) is the contract's normative formula;
  the owner's reel works out exactly: canvas 720 × 1280 (MP 0.9216), 139 clips ≈ 7:00 at 24 fps →
  139 × 20 s + 2.4 × 0.9216 × 10,080 ≈ 25,100 s ≈ 418 min, the dialog's ~419.3 min. Against the POC's measured
  times (plan 48, M5 Pro, 1280 × 736 × 124 frames) the formula errs high by 5–8% (284 measured vs 300 planned,
  373 vs 390, 327 vs 352): the ~7 h for a 7-min reel is honest at ~2.2 s a frame, not a bug. Refitting the
  constants on the owner's own machine stays the backlog note plan 48 already carries ("until owners have their
  own rate").
- Gates: web_service `make test lint`, the dialog vitest, `make contracts-check` (no contract change expected),
  browser check against the updated board.
- **Built 2026-12-05 (web only, no contract change).** Board: the Export frame's reasons are one full-width line
  per (code, shape) ("139 shots 480 × 864 · canvas 720 × 1280") with the shot numbers in a popup that scrolls in
  its own pane, the below-canvas warning the same line in the amber `upwarn` look; the design system gains the
  CountPopup component (docs/design-system/components/CountPopup). Web: `groupedReasons` (dialogs.tsx) groups
  `plan.reasons` by code and the take's shape — a reason that happens once, or with no known shape, stays a plain
  line; `CountLine` draws the line and popup (Escape or a press outside closes); `belowCanvas` returns the short
  text plus the numbers. P2 checked: no units bug, the numbers are in the P2 note below. Gates: web `make test`
  1937 passed, lint clean (one pre-existing warning), contracts-check green, browser check on the dev stack:
  "3 shots 1280 × 736 · canvas 1280 × 720" and "2 trimmed …" as count lines with the popup "1, 2, 3", empty-slot
  reasons as plain lines, the dialog fits one screen.

### 58.6 Row 1 — vertical media keeps its aspect (Fix)

Owner: "vertical view not shows in right aspect ration, verify in timeline and magic, and other places as well".

- **P0 open point 1** decides the rule (viewers contain, tiles as the board draws them); boards first for any
  tile look that changes (Gallery, the picker frames).
- **P1 fix the sites to the rule:** the Timeline viewer and clips (fit per API 1.113), the Magic player and
  blocks, the Gallery detail pane, the pickers' picked tiles, the Assistant's media, Create's stage and strip,
  batch review — each with the take's own width/height, contain on the surface's ground; tiles per the decision.
- **P2 browser walk** with a 9:16 take over the list the owner named (Timeline viewer and clips, Magic,
  Gallery, pickers) plus the ones touched; cropped screenshots of each.
- Gates: web_service `make test lint`, the vitest for the changed components, `make contracts-check`, browser
  check against the boards.
- **Built 2026-12-05 (web only, no contract change).** The rule (owner, open point 1 option a): viewers, detail
  panes, pickers and the Assistant contain the take's aspect on the surface's ground; grid tiles keep the 16:10
  cover crop. Code: `objectFit` (lib/magic.ts) defaults to contain, so Magic's player, blocks and animatic show
  the whole picture unless the board sets a fit (reverted in review, 58.10: a board's absent fit is crop, as Send); the Assistant's media tile contains its picture (video
  object-contain, thumb background contain in `.pv`); Create's stage and strip contain (stage Media
  object-contain, TakeTile/RunTile thumbs object-contain). Timeline viewer and Gallery detail already contained
  (API 1.113 fit and the aspect-boxed stage). Boards: Magic.dc.html and MagicBoard.dc.html `.pic` contain with
  `.take .pic`/`.inp .pic` still cover; Assistant.dc.html `.med .pic` contain; GalleryPicker.dc.html picked tiles
  (`.pk i.on`, the picked reference chip) contain, the grid cover. Design system: TakeTile README carries the
  rule. Browser walk: a 720 × 1280 take uploaded in the Gallery shows whole in the viewer (screenshot); the
  Assistant is not set up on the dev stack, so its tile is code-and-CSS verified. Gates: web `make test` 1937
  passed, lint clean, contracts-check green.

### 58.7 Order, gates and commits

Order: 5, 6, 9 (no boards) → 8 (board first) → 1 (boards first) → 7 last (needs a long run). Per change: the
touched service's `make test lint`, `make contracts-check`, and only the contract tests the change touches; the
full `make test` once at the end of the six; one combined review then a fix commit; browser checks on rows 1
and 8; commit by path naming the gates and the suite count, pushing only on the owner's word; each fix updates
its release-list row (state with the commit).

### 58.8 Open points (owner, one at a time)

1. **Row 1, the tile look.** (a) Recommended: viewers, detail panes, pickers and the Assistant contain the
   take's aspect; grid tiles keep the board's 16:10 cover crop so grids stay even — about 4 h plus the boards.
   (b) Tiles contain too, on a neutral ground: about 6 h, letterboxed tiles in every grid.
2. **Row 6, what the chip shows.** (a) Recommended: the chip shows the model's 30-day rate from
   GET /v1/studio/admin/assistant/cache (the turn's rate as fallback), the admin table unchanged — about 2 h.
   (b) The chip keeps the turn's rate and only the mapping is fixed — about 1 h, and cache-heavy turns still
   read ~100% because they are.
3. **Row 7, the scope.** (a) Recommended: the in-job upload retry and multipart above — about 3 h, no contract
   change, fixes the drop. (b) Also a studio re-queue of a failed export ("Retry export" on the failed job) —
   about a day, contract, studio and web.
4. **Row 5:** no decision needed: reproduce first, then fix what the reproduction shows; a contract change
   would come back to the owner as an open point of its own.
5. **Row 5, the cause the reproduction found (2026-12-04).** Adding an audio clip to A2 works when it fits
   inside the video, but is refused when the audio would end after the sequence's last frame (the `past_end`
   rule, contracts/README "Timeline problems"); the 422 reads `timeline has 1 problem: clip cxaaen22: it ends
   after the sequence` — an internal id, no reason a user can act on. Two ways to fix:
   (a) Recommended: keep the rule, make the refusal human — name the take and both lengths and say what to do
   ("the audio is 5.5 s but the sequence is 2.0 s; trim it or lengthen the video"), shown in the dialog; studio
   message + a test, no contract change — about 1-2 h.
   (b) Also let audio run past the sequence's end (a music or voiceover tail, trimmed at export): a contract
   change (rules.go, check_timeline.py, fixtures, README, an API bump) — about half a day.

### 58.9 Decided by the owner

- **Open point 1 (row 1), 2026-12-04:** viewers, detail panes, pickers and the Assistant contain the take's
  aspect; grid tiles keep the board's 16:10 cover crop so grids stay even (option a).
- **Open point 2 (row 6), 2026-12-04:** the chip shows the model's 30-day rate from
  GET /v1/studio/admin/assistant/cache, the turn's rate as fallback; the admin table unchanged (option a).
- **Open point 3 (row 7), 2026-12-04:** the in-job upload retry and multipart in the runner only (option a);
  a studio re-queue of failed exports stays a backlog candidate.
- **Open point 5 (row 5), 2026-12-04:** both (owner picked "Both"): audio clips may run past the sequence's end
  (a music/voiceover tail, trimmed at export) — a contract change — and the refusals that still fire (overlap and
  the rest) get a human message naming the take and what to do.

### 58.10 Review fixes (2026-12-05, branch `fix/alpha-11-final`, API 1.135)

Owner: "finalyse the fixes". One commit per finding group; contracts first.

- **Row 5, fill (blocker).** A fill cut or removed every audio-track clip past the new picture end, so a music
  tail was lost on the next New shot or re-render; with no V1 clips it removed every audio clip. Now a fill cuts
  only what it displaced: a clip that ended inside the old picture and now passes the new end is cut there, one
  starting at or after the new end goes, a tail already past the old end keeps its length (edit.go,
  check_timeline.py, lib/timeline.ts; fixtures: fill keeps a tail, shorter fill keeps a tail, fill with no V1).
- **Row 5, past_end.** It was dead (V1 never passes its own end). Now: an audio-track clip starting at or after
  the picture's end, refused by the take's name ("it starts after the picture ends; put it earlier or on another
  audio track"), so Add to A2 never appends a clip that cannot play; a refusal names the clip the op itself adds.
  Fixture: a tail kept, a clip at the end frame refused. The lanes reach a tail's end.
- **Row 5, export.** A tail's `fade_out` sits at the picture's end (the final atrim cut it before); a clip wholly
  past the end is skipped (TestExportTailFade).
- **Row 1 (blocker).** `objectFit`'s default goes back to crop (`boardFit`): the contract, studio's FitOf and
  Send crop, so Magic's player shows what Send makes; the Magic boards' `.pic` back to cover.
- **CLI.** delete_take's MCP text says "No card over MCP" (TestMCPToolsAreTheCatalogs).
- **Row 9.** The confirmed delete_take goes through `magicConfirmed` (FOR UPDATE, answer kept): a replayed Yes
  answers the first, never a second DELETE's "not found"; an untitled take's card shows Kind and Place, not its id.
- **Row 8.** Grouped lines say each code's own words: size and aspect by the take's size, the frame rate by the
  take's rate ("30 fps, sequence 24"), the others by a short fact ("not H.264"); each popup has its own id; the
  board's helper sentence is gone.
- **Row 7.** `_upload` retries only what can land later (connection, 5xx, 429, throttle); a 403 fails at once.
- **Row 6.** The 30-day rate reads "Cache 30d", the turn's "Cache".
- **openapi** gains the 1.132 and 1.133 history lines and 1.135.
