# 60 · Code shots in Magic

[← Plan index](../README.md)

Owner, 2026-12-06: "plan integration with magic". Plan 59 (code shots) said "Create first, then Magic": Create is built
and merged into alpha.11; this is the Magic half.

**Status:** Built, merged into alpha.11 2026-12-06 (owner: "Yes, merge it too"); phases 1–4 (API 1.138, 2026-12-06): contract, studio, any even size; the
web (Code shots on the board); the Assistant and helm mcp; phase 4 (close): full `make test` green 2026-12-06. Release row 19 on alpha.11. Board: [MagicCodeShots](../mock/MagicCodeShots.dc.html) (approved by the owner
2026-12-06: "approved"). Open points answered by the owner (Decided by the owner).

## The feature

A shot on a Magic board can be **drawn by code**: **Code** is a model of the `video` kind, so a Code shot is a normal
video block (lanes, links, transitions, effects, Play, Send all unchanged). Its request carries the style, options,
texts and inputs; its brief comes from the board (the scene's words, the frame's panels, the cast and props, the
Look). Its run is plan 59's held code run, posted in the board's session, so the block shows Writing → Stills
(waiting) → Rendering, with Render and Fix on the block. Uses: titles, credits, maps, explainer inserts, diagrams,
silent-film cards, any shot that needs sharp text or exact timing.

## Boards

**MagicCodeShots** (docs/mock/MagicCodeShots.dc.html, to draw before any code; each frame one 1440 × 900 screen):

1. **Board**: a script scene, a Code title card at its start and a Code map insert on the shots lane; badges:
   Writing, Stills · waiting, Rendering 3/8, Out of date · re-render, Failed, Done.
2. **Block dialog, Code** (no scrolling, plan 53): model chip Code, the style card and quick thumbs (row 18's picker),
   options as chips, Text rows, inputs as @ pick tiles, Brief line (Scene · 3 panels · Look), Stills first, the cost
   on the key ("≈ 3 min · 90k tokens").
3. **Waiting at the stills**: the dialog's stills strip, the change line, Fix (its token guess) and Render; the
   block's own Render / Fix in its menu.
4. **Right-click**: the block menu of a Code shot (waiting, failed, done) and its take menu (below).
5. **Plan and ask**: the Run card with tokens and render time beside GPU minutes; "N wait for a writer" past the slots.

Link rows on ContextMenus and MagicBoard; design system: MagicBlockDialog (Code mode) and CodeShot (block badge),
docs/design-system/ and the artifact together.

## Facts (from the maps, HEAD at API 1.137)

- A block's run today is a standard-block workflow resolved by studio (magic_runs.go: `magicModel`, `whyNot`,
  `magicPrompt`); the code workflow has no `standard` block and is hidden from GET /workflows; a client may not post
  `code/render` runs. So Code needs its own resolver branch, as Upscale has (magic_upscale.go `boardUpscaleRun`).
- `holdCode` (code_shots.go) makes a held run in any session: the board path calls it with the board's session and adds
  the `magic_runs` row; the projector then adds the take to the block as for any run.
- `magic_runs.via` is the caller's channel (web, api, mcp, assistant: `common.ViaOf`), not the kind of run. Code runs
  are told apart by joining `runs.code` in `boardRuns`; no migration.
- MagicBlockRun (openapi, dto/magic.go) has **no `code` field** today, so the board cannot see a run's step, stills or
  tokens. MagicStatus has `step` only for Draft, then upscale.
- `magic_runs` has one `inputs_hash`; `sameInputs` (magic_runs.go) compares it. API 1.112: the canvas (size, fps) is not
  an input; a take made at another canvas shows `made_at` (`atCanvas`, `madeAt`), not out of date.
- `fixFailed` (code_edit.go:346, CodeGo fix on a failed write) and `codeEdit` make a new run in the source run's session
  with no `magic_runs` row: on a board its take would never join the block.
- Writer slots: `CODE_SLOTS` 8 (code_service/exec/agent.py:25; 4 with the Claude bridge). A held run keeps its slot
  while waiting at the stills (up to 45 min, then parks). A write with no free slot waits 30 min, then fails "Every
  workspace is busy" (code_writer.py:444-457). MaxOpenRuns is 100 (runs.go:30): not the limit.
- DeleteMagicBoard (magic.go:444) only soft-deletes; board runs live in a hidden session. Nothing stops a block's
  held run when the block or board goes.
- Blocks have their own request.width/height (absent: the board's). Run length is block + `magic.Tail` (crossfade).
- Code styles' options are their own enums (Cutline palette: Newsprint, Lagoon, Plum), not hex: the Look does not
  map onto them field by field.
- Code sizes are six fixed sizes, fps 24/25/30/60, length 2–1200 s (dto/code.go); Magic targets are free (16–8192,
  fps 1–120). CodeEdit re-renders for 0 tokens when there is no change.
- Send to Timeline needs no change: a code take is a video take.

## What comes in

- **Code as a `video` model** in GET /magic/kinds, always listed; a block without a `code` runner is greyed "No render
  runner" through `whyNot`.
- **`request.code`** on a Code shot: style, options, texts, inputs (@ picks), stills first.
- **The brief from the board**, built by studio and shown in the agent view's `reads`.
- **Held-run lifecycle on the block**: steps, stills, Render / Fix / Retry from the board, failed writes fixed onto the
  block, held runs stopped when their block goes.
- **Smart Run**: options, texts or length changed → re-render (0 tokens); prompt, brief, inputs or style changed →
  write again.
- **Change…**: a one-line AI edit of the block's take; the new take joins the block (same stack).
- **plan_board** with code cost (tokens, write and render time) and writer slots.
- **Menus**, the Assistant and helm mcp, the design system.

## What does not come in

- A new block kind or lane role; changes to Send, transitions, effects.
- TTS or the style's Sound in a board's code shot: Sound is off and the chip hidden; voice, music and effects come from
  the board's lanes.
- Panel or sheet pictures sent to the writer (styles draw their own look); later if asked.
- Credits filled from the board (credits only name what the user typed: plan 59's rule).
- A new token ask setting: the minutes ask and the Assistant's daily caps cover it (plan 59); tokens shown on the card.
- Count above 1 (each is a full write).
- Later rows: the Animatic and Play showing stills (a block with stills and no take plays as a block with no take);
  the scene menu's Title card (the Assistant or Add covers it).
- Row 17's ten styles (they arrive as packs; nothing here depends on them).

## Design

### Where it fits the film flow

Script → Breakdown → Look → Sheets → Storyboard → Animatic → Shots.

| Stage | What a Code shot takes from it |
|---|---|
| Script | The scene above the block (its span covers the block): heading and text into the brief. |
| Breakdown | The scene's cast, props and places: names and notes into the brief as words. |
| Look | Board's (or the block's own) Look: words and palette hexes into the brief; no key picture (open point 1). |
| Sheets | Nothing by default; an asset's picture may be picked into a style's image input (Logo, Picture) with @. |
| Storyboard | A frame above the shot: each panel as a timed beat ("0.0–1.5 s: action. Line: … Camera: …"). **Generate from board** with the frame's `shot_model` Code makes the shot with the picker's first style. |
| Animatic | Unchanged: a Code block with no take plays as any block with no take. |
| Shots | The take is a video take: Play, pin, compare, Send as today. |

### Contract (next free API minor when built; 1.137 is row 18's)

- **MagicRequest.code** (a `video` block whose `model` is the code workflow; another kind or model: 422
  `blocks[<i>]: request.code is a Code shot's`): `style` (`<pack>/<name>`), `options` (flat map, checked as in
  CodeShot), `texts`, `inputs` {name → MagicRef} (resolved to the ref's take at run time: an asset's picture, a
  block's first/last frame or take; kind must match the slot), `stills_first` (absent: off on boards, open point 3).
  `prompt`, `seed` stay the shared fields. `count` above 1 on a Code shot: 422 `Code shots make one take`.
- **GET /magic/kinds**: `video` lists Code (`code: true`, fields prompt and seed; styles from GET /code/styles). No
  model-level greyed reason (MagicModel has none): "No render runner" comes from the block's `whyNot`.
- **Size, fps, length**: the block's own width/height when set, else the board's, snapped to the nearest allowed size
  of the same orientation; fps snapped to the nearest of 24/25/30/60. The take plays fitted with the made-at badge
  (open point 2). Length = (block frames + `magic.Tail`) ÷ board fps; under 2 s greyed "Under 2 s", over 20 min refused.
- **MagicBlockRun.code** (`$ref RunCode`: step, round, stills, tokens, chunks): `boardRuns` reads `runs.code`. This is
  the one place the board reads a code run's state: no MagicStatus.step extension (status stays `running`; the badge
  reads the block's running run). `step` `wait` = waiting for the user.
- **Out-of-date hash** of a Code shot, two parts in the one `inputs_hash` column: `"<write>:<render>"`.
  - write: style (pack and name, **not version**, so a pack update does not make takes out of date), prompt, inputs'
    resolved take ids, the brief (scene words, panels' words, asset notes, the Look parts when on).
  - render: options, texts, length (with tail).
  - `sameInputs` compares both parts; only the render part changed → `out_of_date` with `rerender: true`.
  - Size and fps are **not** in it, as for every Magic shot (API 1.112): a canvas change shows `made_at`, and Run on
    such a block re-renders at the new canvas (0 tokens). One rule across the board beats a Code-only exception.
- **POST …/boards/{id}/run** for a Code shot: `rerender` (or made-at) → a code-edit of the shown take with no change
  (0 tokens, new run in the board session); else a new held write (`holdCode`). A Code block already writing or waiting
  is skipped as running (`pickBlocks`), so Run lane never doubles it.
- **POST /v1/studio/magic/boards/{board_id}/blocks/{block}/code-edit** {take?, change, plan?} (as …/upscale): the
  AI edits the take's bundle (absent take: the shown one) with the block's current options, texts, size; the new
  take joins the block, parent = the old take. 422 `Not a code shot`; another user's board 404.
- **Render / Fix / Retry**: the existing POST /runs/{run_id}/code {render | fix, note}; the block's run id is on
  MagicBoard.runs. Fix on a **failed** write goes through `fixFailed`; Retry is Run. No new route. Stop: cancel_runs as
  today (cmd.code.stop).
- **Board edits while a run is held**: Render renders the brief it was written from; the take lands and shows out of
  date if the board changed meanwhile. A block deleted, dropped by restore_board or undo, or turned off, and a board
  deleted: studio cancels that block's (or board's) open code runs on the same path as cancel_runs.
- **MagicPlan**: a Code block's entry gets `code` (RunPlanCode: tokens, write_s, render_s); `seconds` = write +
  render; source `style` (the style's guess) until the user has history, then `yours`; the lane and total add
  tokens. Render minutes count toward `ask_above_gpu_minutes`; tokens are shown, not asked on. `writers_busy`: Code
  blocks past the free writer slots ("N wait for a writer").
- **Agent view** (show_board): a Code block's `code` {style, run_id, rerender} (step and stills from its run's `code`)
  and its brief in `reads`.
- **Tools catalog**: edit_board's request.code; magic_kinds; plan_board's code cost; `edit_code_shot` gains
  `board_id` and `block` (then it calls the board route). `code_shot_go` unchanged (run id from show_board).
- **Ops**: none new; `block set` carries request.code. contracts/fixtures/magic/edits*.json get Code cases so web's
  lib/magic.ts `apply` stays equal to Go.

### Studio

- `boardCodeRun` beside `boardUpscaleRun`: builds a CodeShot from the block (request.code + brief + snapped size,
  fps, length with tail), runs plan 59's checks, then `holdCode` in the board session and inserts the `magic_runs` row
  (via = the caller's channel, the two-part hash). `whyNot`: "No render runner", "Style is off: Plugins", "Under 2 s".
- `draftFor` (Draft, then upscale) and Run on `host` skip Code blocks.
- `fixFailed` and `codeEdit`: when the source run has a `magic_runs` row, copy it to the new run (one INSERT … SELECT),
  so the take joins the block.
- Board edit, restore, undo, delete: after the doc changes, cancel the open code runs of blocks gone or off (and all of
  a deleted board's), through the existing cancel path.
- `codeBrief(doc, block)`: the prompt, then the scene, the panels' beats, the cast and props, the Look, as plain
  sections, capped at the CodeShot prompt's 8000 chars (the block's prompt kept whole, the rest trimmed).
- `boardRuns` joins `runs.code` into MagicBlockRun.code.

### Web

- Add offers Code under Video; the block dialog in Code mode reuses the style form pulled out of create/code.tsx (1158
  lines; one shared piece for Create and Magic) and row 18's style-picker.tsx: style card, options chips, Text rows,
  inputs as @ pick tiles, the Brief line (opens what the writer reads), Stills first; Count and Sound hidden. One
  screen, no scrolling (plan 53).
- Lane badges from the block's run `code.step`; at `wait`, the stills strip, Fix line and Render in the dialog.

### Right-click menus (components/magic/menus.ts; ContextMenus board)

- Block menu, a Code shot: **Render** (only at the wait), **Fix…** (at the wait or failed), **Retry** (failed),
  **Change…** (has a code take: the code-edit route with the change line focused), **Style ›** (the picker),
  **Download code** (the shown take's bundle), with the usual Run, Pin, Compare takes, What went in. Greyed:
  Upscale… "Change size"; no Sound › (a code take has no sound, as any silent shot). Other greyed reasons: "Not waiting",
  "No code take"; Run "No render runner", "Style is off: Plugins", "Under 2 s".
- Take menu on the board: **adds** `take.code_edit` and `take.code_rerender` (the board route, so the take joins the
  block) and `take.code_download` (none are on the board's take menu today).
- tools/actions.json: the new ids, so the Assistant can press them (plan 46).

### The Assistant and helm mcp

No new tools. The director skill and the code-shots skill learn: titles, credits, maps, inserts and diagrams on a
board are Code shots; plan_board first (tokens, writers busy), run_blocks, wait_run, look at `code.stills` when Stills
first is on, then code_shot_go render or fix; Change… is edit_code_shot with board_id and block.
pipelines_service/assistant_magic.py: Code blocks in run_blocks count tokens for the `magic_run` card.

## Phases (agent-hours)

| # | Phase | Hours | Ships | Gates |
|---|---|---|---|---|
| 0 | **Board and design system**: MagicCodeShots frames 1–5, ContextMenus and MagicBoard link rows, MagicBlockDialog (Code mode) and CodeShot badge in docs/design-system and the artifact. Owner OKs. | 3 | the spec | owner's OK |
| 1 | **Contract and studio**: openapi and contracts/README "Magic: code shots" first; request.code, kinds, MagicBlockRun.code, `boardCodeRun`, `codeBrief`, snapping, two-part hash and `rerender`, draftFor/host skips, fixFailed/codeEdit row copy, cancel on block or board gone, code-edit board route, plan cost and writers busy, agent view, tools catalog, ops fixtures. | 17 | Code shots via API and mcp | studio `make test lint`, `make contracts-check`, the touched contract tests |
| 2 | **Web**: shared style form out of create/code.tsx, Add, the Code block dialog, badges, stills at the wait, menus with greyed reasons. | 11 | Code shots on the board | web `make test lint` |
| 3 | **Assistant**: skills and guides, edit_code_shot board args, card token count; a title card and a map insert end to end in fake mode. | 4 | the Assistant makes them | pipelines and cli `make test lint`, touched contract tests |
| 4 | **Close**: full `make test` once, plan index, release row on the owner's word. | 2 + suite | — | full suite |

**About 40 h** (37 + 3 for any even size). Order 0 → 1 → 2 and 3 in parallel → 4. After row 18 (the picker) is merged.

## Tests

- **contract_tests/tests/test_magic_code.py** (helmstudio-test, fake writer, `echo-code`): a Code shot runs, waits at
  the stills, Render via /runs/{id}/code, its take joins the block and pins; Fix waits again; a failed write, Fix, and
  the take lands on the block; an options change → `rerender` → Run makes a 0-token run (no cmd.code.write); a prompt
  or scene text change → writes again; a board fps change → made-at, Run re-renders; Change… makes a take whose parent
  is the old one, on the same block; a held run's block deleted, restored away, undone away, turned off, and its board
  deleted → the run is cancelled (cmd.code.stop); a board edit while held → Render, take out of date; Run on a waiting
  block skips it; Run lane with more Code blocks than writer slots (test stack CODE_SLOTS small) → plan shows writers
  busy and every block lands; plan_board shows tokens and render time and asks above the minutes; Send includes the
  code take fitted; request.code on another kind 422; count 2 → 422; a style off → "Style is off: Plugins"; a block
  under 2 s greyed; no code runner → "No render runner". Isolation: another user's board or block on the code-edit
  route 404; an @ pick input naming another board's block refused.
- **studio_service/tests/magic_code_test.go**: `codeBrief` (scene, panels, assets, Look; the 8000 cap keeps the
  prompt), snapping (block size over board size), length with tail, the two-part hash and `sameInputs`, draftFor and
  host skips, the row copy in fixFailed and codeEdit.
- **web_service/tests/magic-code.test.ts** (vitest): the dialog from a style schema, badges per step, the menus and
  their greyed reasons, the ops fixtures equal to Go.
- **pipelines_service/tests/test_assistant_magic.py**: run_blocks with Code blocks counts tokens on the card.

## Risks

- **Writer slots, not MaxOpenRuns**: 8 slots (4 with the Claude bridge); a block waiting at its stills holds one up to
  45 min. A Run lane of 9+ Code blocks with Stills first makes the 9th wait 30 min, then fail "Every workspace is
  busy". Mitigation: Stills first off on boards by default (open point 3), plan_board's "N wait for a writer", a test.
  Option if it still bites: studio holds back Code writes past the free slots (≈ 2 h).
- **Orphaned held runs** when a block or board goes: cancelled on those edits (above), each case tested.
- **Token spend from Run lane / Run stale**: many writes at once. Mitigation: tokens on the card, the Assistant's daily
  caps.
- **Size snapping crops** a little (1280 × 736 board → 1280 × 720 take). Mitigation: made-at badge and fit; open
  point 2 offers exact sizes.
- **Sharing Create's form**: code.tsx is 1158 lines; the style form is pulled out once, used by both; Create's tests
  must stay green.
- **Out-of-date churn**: a scene edit makes its Code shots out of date (intended, as frames).

## Open points

1. **The Look on a Code shot?** Recommended: Board's Look on, words and palette hexes into the brief only; the
   style's options stay the user's; no key picture.
2. **Board size not one of Code's six?** Recommended: nearest allowed size and fps, played fitted (no contract change
   to sizes). Option: allow any even size up to 3840 for code shots (≈ 2 h, manifest enum widened).
3. **Stills first on boards?** Recommended: off by default (a waiting block holds a writer slot up to 45 min); on per
   block when wanted. Option: studio holds back writes past the free slots instead.
4. **Smart Run** (re-render with 0 tokens when only options, texts or length changed, or the canvas)? Recommended: yes.
5. **Count**: Recommended: 1 only, chip hidden, count above 1 refused 422.
6. **Release**: a row on alpha.11 or the next alpha? Recommended: the next alpha (alpha.11 is closing on rows 14–18).

## Decided (engineering; the owner may overrule)

- **Code is a model of `video`, not a new kind**: Send, Play and links stay unchanged; a new kind touches every lane
  path.

## Decided by the owner

Owner, 2026-12-06, the open points one by one:

1. **Look**: words and palette into the brief; the style's options stay the user's (recommended).
2. **Size**: **any even size up to 3840** for code shots, so they match the board exactly (not the recommended
   snapping). This widens code shots everywhere: the bundle manifest's size enum becomes any even width and height
   (even, 320 to 3840 each side, at most 3840 × 2160 pixels), Create's size chip keeps its six presets plus a custom
   size, the runner's memory and time formulas already take megapixels; new goldens at 2.39:1 and 4:5. +2 h in
   phase 1, +1 h in phase 2.
3. **Stills first on boards**: off by default, on per block (recommended).
4. **Smart Run**: yes, 0-token re-render when only options, texts, length or the canvas change (recommended).
5. **Count**: one take per code block; count above 1 refused 422 (recommended).
6. **Release**: **alpha.11** (not the next alpha). Row 19 on the alpha.11 list.

## Calls made while building

Phase 1, 2026-12-06 (owner's go-ahead: "approved", then "yes" to "Merge the style picker into alpha.11 and start
building plan 60?"):

1. **API 1.138**, the next free minor (1.137 is row 18's).
2. **Code's fields** in GET /magic/kinds are prompt, length, size and seed (the plan said prompt and seed): with any even
   size the block's size and length are what the shot is made at. Greyed: refs, first, last. Listed last under video,
   always; its `workflow_id` is `code-shot`, or `echo-code` where only the fake is published.
3. **`request.code.style` is `<pack>/<name>` only** (no bare name, no version), so the hash never follows a pack update.
4. **Size on a board**: the block's or the board's, made even (down); a side outside 320–3840 or over 3840 × 2160 pixels
   is refused `Size: 320 to 3840, at most 3840 × 2160` (never scaled down). fps: the nearest of 24, 25, 30, 60, ties up.
5. **The seed is in the write part** of the hash (a new seed writes again; a re-render keeps the bundle's seed).
6. **Re-render texts**: the block's texts go over the take's; a text the block no longer has keeps the take's value
   (a known limit; clearing it means writing an empty text). Replaced by review fix 12 below.
7. **Plan**: source `style` always (no `yours` from history yet); `writers_busy` counts studio's `CODE_SLOTS` (env,
   default 8, as code_service's) less the owner's own shots being written or waiting, not other users'. Since review
   fix 6 one compose value (deploy/.env `CODE_SLOTS`) feeds both.
8. **Brief**: the Look's palette as `name #hex`; the agent view's `reads` is the brief with no refs.
9. **`rerender` also on a take made at another canvas** (made_at), so Run's 0-token path is visible before it runs.
10. **edit_code_shot on a board** takes `board_id`, `block`, `change` (and `take_id` for another take); options, texts,
    size, fps and length are refused there (edit the block, then Run re-renders).
11. **Input copies**: a block's run refused inside Run's savepoint drops its copied inputs; if the whole Run then fails,
    copies stay in the run's folder (ponytail; swept with the run never made only by hand).
12. **Runner size rule**: even sides as `gcd(width, 2) != 2` (the rule language has no `%`), plus the runner's own
    backstop `size_error` on the params and the manifest.
13. **Not in phase 1**: Generate from board with `shot_model` Code (web and Assistant, phases 2–3), the Assistant's
    skills and `magic_run` card token count (phase 3), Create's custom size chip (phase 2), the web's lib/magic.ts
    `usedIn` counting code input picks (phase 2).
14. **Create's newest session skips board sessions**: a code shot made with no `session_id` (Create, the Assistant)
    went into the newest session, which could be a board's hidden one once its Code shots ran there; it now takes the
    newest listed session (found by the contract suite: the Assistant's shot landed in a board's session).

Phase 1 review fixes, 2026-12-06 (same go-ahead; review of d64bb7f0 and b8f15835, every must- and should-fix done):

1. **Change… and a re-render keep the source take's write part** (must-fix 1): their `magic_runs` row is
   `<write of the run that made the take>:<render now>` (`-`, never current, when no board run made it). Edit the
   scene, Change… an old take: the block stays out of date, no `rerender`.
2. **The take route on a board's take** (should-fix 2): a take still on its Code shot is Change… there
   (`codeEditOnBlock`: 409 running, 422 off, the block's settings, item 1's hash); `options`, `texts`, `width`,
   `height`, `fps`, `length_s`, `sound` or `stills_first` are 422. Once its board, block or the take itself is off the
   board, it is a library shot's edit (no board index), not a refusal. Fix on a failed write: 422 off, 409 running;
   its index stays the failed run's whole hash (it renders that run's page with its options, as made); a gone block
   makes it a library shot. Fix reads the board unlocked (the run is locked first; Edit locks board then runs).
3. **A board's delete stops every open code run on it** (should-fix 3), no block filter.
4. **The write part's brief has no beat seconds** (should-fix 4), not shares as the review suggested: whole frames
   refit by another fps move a rounded share too (35 of 48 frames is 73%, refit 43 of 60 is 72%). So a panel's
   length alone writes nothing again; Change… re-times it.
5. **The hash's seed and maps are normalised** (should-fix 5): no seed or a negative one is -1, no options or texts
   `{}`.
6. **`CODE_SLOTS` in deploy/.env** passed to code-exec and studio (should-fix 6); a block already writing or waiting is
   not counted again in `writers_busy`.
7. **Tests** (should-fix 7): DB test: fps 24 → 30 with uneven panels (made_at, rerender, 0 tokens, re-render lands),
   Change… after a scene edit, the take route on a running block (409) and with settings (422), Fix off (422) then on
   the block, unknown block 404, an @ pick of another board's block, Run lane past 8 slots with every block landing and
   `writers_busy` not counting them again. Contract: held run stopped by undo, restore and its lane off; nine Code
   shots Run past the slots, all land.
8. **Runners out of reach don't fail an edit** (nit 8): a 503 from the cancel is logged and the edit goes on. The
   cancel is still sent before the edit commits (an edit that then fails leaves its run cancelled): left, ponytail.
9. **Agent view `code.run_id`** is the newest code run only (nit 9).
10. **helm mcp `edit_code_shot`** refuses a board call with no block, and a take's settings, before posting (nit 10).
11. **Left: whyNot doesn't grey `Style is off: Plugins`** (nit 11): it needs the styles from the database; it stays
    Run's and the plan's refusal until phase 2's greyed reasons need it.
12. **A re-render or Change… on the board sends the block's options and texts only** (nit 12): one the block no longer
    has is the style's default, not the take's (`CodeEdit.Block`, internal). Replaces call 6.

Phases 2 and 3, 2026-12-06 (same go-ahead: "approved", then "yes" to "Merge the style picker into alpha.11 and start
building plan 60?"):

1. **The shared style form** is `components/create/code-form.tsx`: OptionControl, CodeOptions (tiles and the rules'
   red lines), CodeTexts (a line, or Rows of credits), CustomSize. Create's Inspector and Edit code shot use
   CodeOptions and CodeTexts (Edit's copy of both is gone); Magic uses CodeTexts, the rules and CustomSize. Magic's
   options are foot chips whose popups are the choices themselves (an enum's rows, Off · On, a number): a Tile in a
   chip's popup would be a popup in a popup.
2. **request.code holds only what the user set**: opening a block writes no defaults (the render hash reads options
   and texts as written, so a default written on open would make the take out of date).
3. **Add**: Code is a chip under Video (beside "Start from … last frame"), not a ninth tile (the kind grid stays 4 × 2).
   It adds the block as a draft named "Code N" and opens its dialog; the style is the list's first until picked.
4. **Model** in the dialog lists every video model; picking another drops request.code (studio's 422 otherwise).
5. **Length** is read-only "5.0 s · 120 f": a video block has no tail (magic.Tail is music and sound only), so the
   board's "renders 5.5 s · 0.5 s tail" does not apply.
6. **Advanced** shows Writer · Assistant, read-only: MagicCode has no writer; a board's code shots use the Assistant's
   model.
7. **Fix…** in the menu (and the side panel) opens the dialog, where the change line is at the wait; a failed write
   that kept its page shows the Fix line in the dialog's left pane; Retry is Run.
8. **Change…** (block menu) and the take's **Edit code shot…** open a small Change dialog: one line, the token guess
   from the board route's plan, Change. **Re-render…** posts the take route with nothing (a board re-render, 0
   tokens). The shared Edit dialog is not used on a board (its options, texts and size are 422 there); the board's
   take menu has its own three rows with the same ids.
9. **The Run card** says the Code shots under the ask line: "Code 3 · write ≈ 7 min · 270k tokens · 1 waits for a
   writer". The board's "Writers 2 of 4 free" is left out: the plan says who waits, not how many slots are free (a
   plan field when wanted). The Run board key's title adds the tokens ("About 19 min on mac-studio and 270k tokens").
10. **Style ›**: the quick picks (the chosen one, your recent ones, the list), then "All N…" (the dialog). A pick
    starts from the style's own options, texts and inputs (Create's).
11. **Estimates keep studio's reason**: a block the plan can't run keeps its `reason`; a Code shot's Run (dialog,
    menu) is greyed with it ("Pick a style", "No render runner", "Under 2 s").
12. **Generate from board** with the frame's `shot_model` Code gives the shot the picker's first style.
13. **The input picks** are pick tiles; a click lists the board's picks of the input's kind (pictures: assets, shots'
    first and last frames, stills' and frames' takes; a video: shots; audio: lines, cues, sounds) and None.
14. **The Assistant's card**: run_blocks' magic_run card adds Code, Tokens and Writers rows from the plan
    (pipelines `code_rows`); no new tools. The director skill and the code pack's guide say how to make, run, wait at
    the stills and Change… a board's code shot.
15. **Edit code shot** (Create, Gallery) keeps its six size buttons; a take of a custom size shows none pressed and
    keeps its size. Create's Size chip has the six and Custom.
16. **The Run key keeps the saved request's cost while the dialog edits it** (style, size and length set it; a fair
    guess until Run saves and the plan is asked again); studio's reason shows only for the saved request.
17. **Greyed menu rows say why on the right** (Change… and Download code "No code take", Fix… "Not waiting", Upscale…
    "Change size"), as every Magic menu row.

Phases 2–3 review fixes, 2026-12-06 (same go-ahead; review of 29fbddfc, every must- and should-fix done, the nits
too):

1. **Generate from board** (must-fix 1): the board loads the code styles once studio lists Code (a frame's Generate
   may make a Code shot), not only once it has one. A made shot moved to another model goes through `withModel`
   (lib/magic-code): to Code it keeps its own `request.code` or takes the first style; off Code it drops it (422).
2. **Run's time and tokens on the real stack** (must-fix 2): the cause was older than plan 60. The board's plan sent
   every block id, scenes too, and studio refuses the whole plan when a scene is named (API 1.127); use-board swallowed
   the 422, so a board with a script had no estimates at all. The web now leaves scenes out (the mock refuses them as
   studio does). CodeWait takes the board plan's render time when its own plan gives none. The dialog's Run still
   shows the saved request's cost (call 16): a new block's cost shows once its prompt is saved.
3. **One Stop at the wait** (should-fix 3): the header's status chip has none there; the foot's stays.
4. **Side panel at the wait** (should-fix 4): the still as its picture with the amber pill, the stills under it
   (CodeStills; a click shows one), a Size row; no Status row (the pill says it), no Run or Run up to here (Render is
   there). A Code shot's Run is greyed with studio's reason, said under it. Tokens hides with nothing to show.
5. **Download code is yours** on the block menu too (should-fix 5).
6. **One popup at a time** (should-fix 6): CodeOptions takes the screen's `open`/`setOpen`.
7. **Edit code shot… on a take made on a board** (should-fix 7): Create and the Gallery show only the change line and
   "On its board", and send only the change. "Made on a board" is the take's `place.kind` magic (no contract change):
   a take whose block is gone also gets only the line (its settings could be edited there; ponytail, a plan field
   when wanted).
8. **Screenshots** (should-fix 8): the e2e now shoots Writing, Rendering, the side panel at the wait, the dialog's
   cost, Tabletop (7 options: the foot one row, the dialog inside 1440 × 900), Change, Re-render, Style ›, Out of date ·
   re-render with its 0-token menu row, the ask card and the Assistant's magic_run card. Not shot: Failed (the fake
   writer has no failing turn), Create's Size › Custom.
9. **Design system** (should-fix 9): docs and the artifact together; the artifact had the Free style's lines from
   row 20, so its files were edited, not replaced.
10. **Nits**: the ask card's rows GPU (the total less writing), Code, Tokens and the amber writers line (replaces call
    9's one line; `planCodeLine` and its unused `only` are gone); Fix… focuses the change line; Length reads "5.0 s";
    the sample's caption, "No take yet." and the foot's dividers; no running row in Takes at the wait; Pin take before
    Edit code shot…; the card's "write ≈ 7 min" (none with no writing); Retry after a failed newest run with an older
    take; helm mcp's Instructions and mcp.md name Code shots; greyed Pin take and Compare takes say why on the right.

Phase 4, 2026-12-06: the full `make test` on feat/magic-code passed first time (811 passed, 117 skipped in the 4
workers; 115 passed, 1 skipped serial); nothing to fix.
