# Plan 70 · Models: Turn off a model

Owner, 2026-12-09: "do we have the feature where i tun of a model and its options not shown in create and elsewhere?",
"yes add it", "Models: turn off a model do this". alpha.14 row 5. Planning only: this doc and the board frames listed
below (drawn, 8f61c10e; reviewed). No service code.

**Verdict.** A per-user list of off models, kept in studio (a `model_off` table under row-level security). Studio
filters every list it serves by it (workflows, "Use in ›" offers, Magic kinds, the Assistant's model guides), so the
pickers, the Assistant and helm mcp lose the model with one rule in one place; runs that name an off model are
refused with 409 `<Title> is off`. The Models page keeps the model, dimmed with an "Off" tag, and turns it back on.
Its memory is freed on the hosts at once (owner's point 6: B); weights, past takes and saved work are never touched.
One route pair, one new field, one tool. About **56 h**.

## Corrections from the scout

| Assumed | Found |
|---|---|
| A "hidden" flag exists on models or workflows (plan 66: `ace-step-lego` "hidden: never listed") | No flag anywhere. Hidden workflows are a graph test: `registry.IsRevoice` (`studio_service/registry/types.go:747-757`, kinds ending `/lego`, `/split`, `/revoice`, `/upscale`), `IsText`, `IsCode`, applied in `ListWorkflows`' `keep()` (`api/studio/workflows.go:210-218`) and `offerable` (`workflows.go:271`). No `enabled`/`off` on models or workflows. |
| The Models list is per user | `GET /v1/studio/models` says "nothing in it is per user" (`contracts/openapi.yaml:2812`); `ListModels` reads under `common.System` (`api/studio/models.go:28-51`). It needs the caller for `off`. |
| A user settings table to add to | None. The per-user precedent is `magic_settings` (`migrations/00060_magic_runs.sql:21-35`: `owner_id` primary key, `app_can_see(owner_id)` policy, FORCE RLS), served by `GET/PUT /v1/studio/magic/settings` (`openapi.yaml:3901`). `WithUser` is `common/tx.go:12`; `app_can_see` is `00001_platform.sql:5`. Next migration **00093** (00092 is `mix_buses.go`). |
| "Model" and "family" differ | One model per family in every pack (18 packs; `qwen-image-2.1` is family `qwen-image`, `stems-v1` is `stems`). Workflows name a `family`; graph nodes are `<family>/<kind>`. A workflow is off when its family, or the family of any node kind in it, belongs to an off model. |
| Presets need their own filter | Presets are `Workflow.studio.presets` (`openapi.yaml:5310`, read at `assistant_create.go:555-573`, web `create.tsx:3815-3818`). Hiding the workflow hides them. |
| A studio-side default model to reset | None per user. Create's default workflow is client-side (`web_service/components/create/create.tsx:691-704`, picked from the list); Magic's per-kind models come from `GET /magic/kinds` (`magic_runs.go:354`); the Mixer's are hard-coded (`web_service/lib/mixer.ts:715` STEM_MODELS, `:903` LEGO_MODELS, VARIANTS). |
| One web fetch feeds the pickers | Four server reads: `GET /workflows` (Create `create.tsx:494-501` and home `app/(app)/page.tsx:32`, Pipelines `pipelines/page.tsx:21`, `pipelines/[id]/page.tsx:26`, `pipelines/batches/[id]/rows/[row]/page.tsx:39`, `new-batch.tsx:140`, Timeline `editor.tsx:315`, Assistant chips `answer.tsx:93`), `GET /models` (Magic variant chips `request.tsx:213-228`, Timeline `shot.tsx:136`: variants of a workflow already listed), `GET /magic/kinds` (`use-board.ts:249`), `GET /takes/{id}/uses` (`lib/take-cache.ts:71-90`). Filtering on the server covers the pickers, all but the Mixer's hard-coded lists. |
| Only Create looks a workflow up by id | Also Pipelines (a step's workflow: `editor.tsx:440`, `:1046`, `pipelines/studio.tsx:165`, `new-batch.tsx:150`), Timeline (a take's: `timeline/actions.tsx:157`, `dialogs.tsx:523`, `shot.tsx:149`) and the Assistant's ref chips (`answer.tsx:88-100`, which re-reads when a ref is missing). Every web read of `GET /workflows` loads `off=include`; only pickers drop `off`. |
| Filter `/workflows` and done | Create looks old takes' workflows up in that list: Reuse (`create.tsx:566-602`, else "The workflow … is not available any more." `:577`), Retry's seed key (`:1630-1685`), `takeWorkflow` (`:1804`), `shownTake` (`:1775`). A plain filter breaks them for takes of an off model, so the list keeps them on request, flagged (below). |
| The run check needs many edits | `runnable` (`workflows.go:140`) is called by `probeRun` (`runs.go:119`), batches (`batches.go:69`), rerender (`rerender.go:78`), pipelines (`pipeline_batches.go:310`, `:536`) and timelines (`timelines.go:1130`). Every other run goes through `createRun` → `probeRun` too: the Mixer (`mixer_regen.go:192`, `:737`), stems (`stems.go:85`), revoice (`revoice.go:223`, `:547`), upscale (`upscale.go:340`, `magic_upscale.go:87`, `export_upscale.go:130`), listen (`listen.go:164`), Magic (`magic_runs.go:2115`, `:2169`, `magic_panels.go:268`, `magic_assets.go:789`), code (`code_shots.go:719`, `code_sound.go:364`), voices (`assistant_voice.go:337`), the Assistant's ask (`assistant_tools.go:702`). So **one check inside `runnable`** covers every run path. Two exceptions: a session's naming run inserts directly (`names.go:534`, a system run: exempt, as wanted), and batch **Again** reads the old batch's snapshot, not `runnable` (`batch_again.go:47-58`): its own check in `againHosts` (`batch_again.go:128`). |
| A batch checks its workflow per row | A batch snapshots its workflows at Submit; each row's run is made from the snapshot (`batches.go:680-761`, `createBatchRun` `:787`). A batch already started keeps running its rows after Off, like a queued run. |
| Studio picks a model only when asked | Studio picks a default itself: a Magic block with no `model` runs the kind's first (`magicModel`, `magic_runs.go:390-428`), Make views the image kind's first (`viewModel`, `magic_assets.go:684-695`), listen and look-at the first eligible (`listen.go:51-73`, `assistant_tools.go:170-183`). These read `s.registry.Workflows()` with no caller (`listenWorkflow`, `askWorkflow`, `turnGuides` at `assistant.go:1169-1179`): they take the caller's visible list instead, so an off default is skipped, not refused. |
| The Models page is admin's | The page is for everyone (`app/(app)/models/page.tsx:6`); download and delete are `admin &&`. Its menu is per **variant** (`components/models/models.tsx:169-241` `cardMenuOf`); ids `variant.*` in `contracts/tools/actions.json:4128-4166`, screen `models` `roles: [admin]` (`:4026`). |
| Tool count 69 → 70 (plan 66) | The catalog has **98** tools (81 assistant, 84 mcp); the cap is 128 (`contracts/messages/cmd.assistant.turn.schema.json:20`), checked by `contracts/check_api.py:246-248`. |
| The Assistant prompt names models | `assistant_knowledge.md` names none per model; the held models come in as `guides` (`pipelines_service/assistant.py:734-739`), built by studio's `turnGuides` (`assistant.go:1169`). Drop off families there. |

## Rules

- **Off is per user, per model** (open points 1, 2). Turning off a model is the caller's own row; another user sees it
  as before. Read with `WHERE owner_id = $caller` as well as RLS (`ListModels` reads under `common.System`,
  `models.go:33`: `off` comes from a second `s.tx`).
- **Hidden** (default): an off model's workflows (templates and the caller's own that use it), their presets, its
  offers in Use in ›, its Magic models, its guide and its Mixer variants are not listed anywhere the user picks. The
  Models page still lists it last in the list: its header and variant rows at 50% (full on hover or pick), the cube
  greyed, the **Off** tag after the media tag kept at full opacity (open point 3).
- **Refused**: a new run, batch, Magic block run, pipeline batch, Mixer regenerate or split, revoice, upscale, listen or
  code shot that names an off model is 409 `<Title> is off`. A refused Magic board run lists the blocks in Blocks to fix
  with `Off` (MD16's list).
- **Kept as is**: past takes (Made with still names the model), saved workflows, pipelines, Magic boards and their
  block settings, mixes and their versions. Nothing is deleted or rewritten. Turning the model on brings it all back.
- **Already queued or running**: runs on, and so does a batch already started (its rows come from its snapshot)
  (open point 5). Off acts on what starts next; batch Again is refused.
- **Retry / Reuse settings / Again on a take of an off model**: refused, a toast with the ! glyph `<Title> is off` and
  **Turn on** (one press turns it on and does the press again; then `Turned on · <Title>`) (open point 4). **Use in ›**
  is not refused: it lists other workflows for the take, already without off ones.
- **Other tabs**: no event. The web reloads its lists after its own switch; another open tab learns on its next load,
  and a stale pick meets the 409 (the toast).
- **Weights**: not deleted, but **unloaded from the hosts' memory at once** on turn off (open point 6 B). Studio does
  it itself, as a system action (the caller need not be admin): for every present hosts key, the resident entries
  whose `model` is the off model go into one `req.runner.unload` per env (`components` named, `by: admin`), queued
  through the dispatcher exactly as the admin's Unload is (`Dispatcher.AdminUnload`, `dispatcher_admin.go`: sent at
  once to an idle env, after its run to a busy one; a run in progress is never cut). A pinned entry is unloaded too;
  its pin stays set. Memory is shared, so another user's next run on that model loads it again. Turning on loads
  nothing. Nothing resident: nothing sent. Admin's Download and Delete stay as today, off or on.
- **System runs** (a session's naming run, `purpose: name`; the admin's pick in AI agents) ignore off: they are not a
  user's pick.
- **Defaults**: Create's remembered workflow falls back to the first visible one of that kind; a kind with no visible
  workflow leaves Create's kind row (it is derived from the list, `create.tsx:935`). A Magic block that names an off model
  keeps it, its model chip greyed with **Off**, and is listed in To fix (open point 8); a block with no `model` and new
  blocks take the kind's first visible model (studio's `magicModel` reads the visible list). The Mixer's Model chip
  lists only on models' variants (a note in RG7, not drawn); with ACE-Step off, Regenerate part is greyed `ACE-Step off`
  (clip menu; the inspector's button greyed, the reason on hover); with Stems off, Add + › Split stems is greyed
  `Stems off`.

## Contracts first (API 1.158 → 1.161)

`contracts/openapi.yaml` is at 1.158.0 (verified); 1.159 and 1.160 are taken by other branches. Changes:

- `PUT /v1/studio/models/{model}/off` → 204: turn off for the caller. `DELETE /v1/studio/models/{model}/off` → 204:
  turn on. Idempotent; any signed-in user (not admin). PUT also unloads the model's resident entries on every host
  (the existing `req.runner.unload`, by studio; no message change). PUT is 404 for a model no host publishes; DELETE is always 204 (a model
  whose host is away can still be turned on).
- `Model.off: boolean` (required from 1.161): the caller's switch. `GET /v1/studio/models` keeps listing off models.
- `Workflow.off: boolean` (absent = false). `GET /v1/studio/workflows` leaves off workflows out; new query
  `off=include` lists them too with `off: true` (Create's lookups for old takes). `GET /v1/studio/workflows/{id}`
  always answers, with `off`.
- `GET /v1/studio/takes/{id}/uses`, `GET /v1/studio/magic/kinds`: off workflows left out.
- 409 `<Title> is off` on: `POST …/sessions/{id}/runs`, `/runs/plan`, batches, Again, rerender, pipeline batches,
  Magic `run_blocks` (per block in Blocks to fix), timelines' New shot, `…/mixer/mixes/{id}/regenerate`, `…/takes/{id}/stems`,
  revoice, upscale, listen, code shots, batch Again (`…/batches/{id}/again`); `GET /v1/studio/model-guides/{family}`
  and `…/model-guides/{family}/files/{file}` 409 for an off family.
- `cmd.assistant.turn` `guides`: off families left out (no schema change).
- `contracts/README.md` new section "Models: off" (the rules above, **API 1.161**, the owner's quote).
- `contracts/tools/catalog.json`: tool **`edit_model`** (below); `models` result documents `off`.
- `contracts/tools/actions.json` screen `models`: items `model.turn_off`, `model.turn_on` (`on: ["variant"]`, acting on
  its model), open to every role (the screen's `roles: [admin]` moves onto the admin items).
- `make contracts-check`; `make gen` in studio, pipelines, web, cli.

## Services touched

| Service | Change |
|---|---|
| studio_service | Migration `00093_model_off.sql`: `model_off (owner_id uuid, model text, created_at, PRIMARY KEY (owner_id, model))`, `app_can_see` policy, FORCE RLS. `offModels(ctx, tx, caller) map[family]title` read once per request; `visible(off)` = the registry's workflows without them. Filters in `ListWorkflows` `keep()`, `offerable`, `MagicKinds`, and the visible list fed to `magicModel`, `viewModel`, `listenWorkflow`, `askWorkflow`, `turnGuides` (these gain the caller). The 409 inside `runnable` (covers every `createRun` path) and in `againHosts`. `ListModels` gains the caller's `off`. Routes PUT/DELETE; PUT also queues the unload of the model's resident entries (above, Rules: Weights) through `Dispatcher.AdminUnload`. Go tests with `.tools/test-db`. |
| web_service | Models page: Off tag and dimmed rows, off model last, the panel's first row "On" switch, Turn off / Turn on in the variant menu and the panel's ⋯, the **Off n** filter chip (pressed `Off n ×`). Every `GET /workflows` read (10 sites, above) loads `off=include`; pickers and presets drop `off`. Create: fallback default, Retry/Reuse settings/Again toast with Turn on. Magic: greyed Off chip on a block (title from `GET /models`), To fix Off group (Turn on; Run all skips it). Mixer: Model chip, Regenerate and Add + › Split stems greyed from `GET /models` `off`. Pipelines and Timeline: lookups keep off workflows' titles; their pickers drop them. Screen summary: `off` per model. Design system: the Off tag on the model card, the toast with an action. |
| pipelines_service | `edit_model` status string (`assistant.py:89-91`); regenerated catalog. |
| cli | `helm mcp` `edit_model` handler (`PUT`/`DELETE …/off`); `models` passes `off` through. |
| contract_tests | New `tests/test_model_off.py`; touched tests listed below. |
| runner_service, kong, auth, files, code | None (the runner already answers `runner.unload.<host>.<env>` with named `components`). |

## Assistant and helm mcp

- New tool **`edit_model {model, set: {off: true | null}}`** (assistant and mcp; `set {off: true}` as blocks and
  clips use; null turns it on). Off also frees its memory on the hosts, as the page's switch does. Returns the model
  with `off`. No card: nothing is lost and one call undoes it. Tool
  count 98 → 99 (cap 128).
- `models` lists every model with `off` (so the agent can turn one on); `list_workflows`, `get_workflow` (answers with
  `off`), `magic_kinds`, Use in offers and the turn's `guides` leave off models out, all from studio. `read_model_guide`
  on an off family: 409 `<Title> is off`.
- `run_workflow` and `run_blocks` on an off model: the 409, so the agent says it is off and offers `edit_model`.
- Menu ids for `press`: `model.turn_off`, `model.turn_on`.
- `assistant_knowledge.md`: one line, "an off model is the user's choice: never turn one on without asking".

## Right-click menus

- Models › a variant row and the panel's ⋯: **Turn off** (on) or **Turn on** (off), lucide `Power`, after Open and
  above Download/Delete, for every user; acts on the whole model. Header `<Title> · Off` when off.
- Create's take menu Retry / Reuse settings / Again on an off model: enabled; the press shows the toast (one rule,
  no greyed rows to explain). Use in › lists other workflows, never off ones.
- Magic block › Model ›: off models not listed; the block's own off model shown greyed `Off`.
- Mixer clip › Regenerate part: greyed `ACE-Step off`; Add + › Split stems: greyed `Stems off` (RedesignMenus 1.5,
  "say why").

## Board frames (for the board drawer)

| Frame | What | Board |
|---|---|---|
| M18 · Model off | The off model last in the list, rows at 50%, `Off` tag full opacity; the panel's first row "On" switch, on and off | RedesignModelsSystem |
| M19 · Off filter | The header's chip `Off 2`; pressed `Off 2 ×` lists only off models | RedesignModelsSystem |
| M20 · Variant menu, on and off | M4's menu with Turn off; the same on an off model with Turn on | RedesignModelsSystem |
| 10 redrawn + 31 · Turn off a model (alpha.14 row 5) | The model card menu with Turn off / Turn on | ContextMenus |
| CD13b · Picker without an off model | CD13's workflow picker with LTX-2.5 gone; the kind row without a kind whose models are all off | RedesignCreateDeep |
| CD17 · Retry or Reuse on an off model | Toast ! `LTX-2.5 is off` · **Turn on**; then ✓ `Turned on · LTX-2.5` | RedesignCreateDeep |
| MD16 redrawn | To fix with an `Off · 2` group (rows `<Title> off`, key Turn on, counted, Run all skips them) and the greyed model chip | RedesignMagicDeep |
| RG7 · Model off | Clip › Regenerate part greyed `ACE-Step off`, the inspector's button greyed; Add + › Split stems greyed `Stems off` | MixerRegenerateBoard |

ModelsLoras is LoRAs only: nothing there. Dark and Parchment for each, as the boards do.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Plan (this) and board (frames above), design system copy | 6 | |
| 1 | Contract 1.161: routes, `Model.off`, `Workflow.off`, `off=include`, 409s, README section, `edit_model`, actions ids; contracts-check, gen | 5 | |
| 2 | Studio: migration 00093, `offModels`, visible list (workflows, offers, kinds, guides, Magic and Make views defaults, listen, ask), the 409 in `runnable` and `againHosts`, routes, `ListModels.off`, the unload on off (+2 h); Go tests | 17 | Callers of the no-caller pickers (`listenWorkflow`, `askWorkflow`, `turnGuides`) |
| 3 | Web: Models page (tag, dim, order, switch, menu, filter, summary), `off=include` at the 10 list reads, Create (pickers, fallback default, toast with Turn on), Magic (greyed chip, To fix Off group), Mixer (chips, greyed items), Pipelines and Timeline pickers; design system | 19 | A lookup of a take's or step's workflow missed |
| 4 | Assistant and helm mcp: `edit_model`, cli handler, status string, knowledge line | 4 | |
| 5 | Tests: contract tests, full `make test` once, real user test on dev | 5 | |
| | **Total** | **~56** | |

## Tests

- **New contract test** `tests/test_model_off.py` (fake mode, the `echo` model): PUT off → `GET /models` `off: true`;
  `GET /workflows` without echo, with `off=include` flagged; `uses` and `magic/kinds` without it; a run, a batch and a
  Magic `run_blocks` 409 `Echo (fake) is off`; a Mixer regenerate and batch Again 409; a queued run still finishes; another user still sees echo; DELETE → back.
  Restores in a `finally` (echo is every test's model; serial in `conftest.py` if it cannot be per user).
- **Touched contract tests**: `test_models.py:155`, `test_workflows.py:6`, `test_user_workflows.py`,
  `test_model_guides.py:48`, `test_mcp.py:100-106` (tool names), `test_assistant.py`, `test_magic.py`.
- **Unit**: studio Go (the 409 in `runnable` and `againHosts`, filters, a Magic block with no model skips an off
  default, RLS: another user's row unseen, DELETE on an unpublished model 204); web vitest (Models menu
  and filter, Create picker filter and toast, Mixer greyed items, `assistant-models.test.tsx` summary); cli
  `mcp_test.go` (catalog parity, handler); pipelines `test_messages.py`.
- **e2e / user test**: on dev in the in-app browser: turn LTX-2.5 off, see it gone from Create, Magic and Use in, Retry
  a past LTX take → toast → Turn on.

## Risks

- A run path that picks its own workflow skips the check: the scout's list (above) is the build checklist, and the
  contract test hits runs, batches, Magic and the Mixer.
- Create, Pipelines, Timeline and the Assistant's chips read workflows by id from the list: `off=include` at every
  read keeps them; a missed one shows "not available any more" or a bare id instead of the toast.
- The Mixer's hard-coded model lists drift from the registry: map them by model id (`ace-step-1.5`, `stems-v1`) in one
  place in `lib/mixer.ts`.
- Turning off the model the contract tests use: a test that forgets to turn it back on breaks the suite; `finally`
  plus a session fixture that clears the user's `model_off`.

## Decided by the owner (2026-12-09)

Owner: "Models: turn off a model do this", then the answers below, then "Approve, build it".

1. Per user: "Accept all" (A).
2. "Whole model (Recommended)": one switch per model, not per variant (A).
3. Hidden in pickers; listed dimmed and last on the Models page: "Accept all" (A).
4. "Toast with Turn on (Recommended)": `<Title> is off` · Turn on, which turns it on and retries (A).
5. Queued runs and started batches finish: "Accept all" (A).
6. **"Unload it too"** (B): turning a model off also frees its memory at once, through the existing unload message,
   sent by studio as a system action (Rules: Weights). +2 h.
7. The `Off n` filter on the Models page when anything is off: "Accept all" (A).
8. Magic blocks on an off model: greyed `Off` chip, listed in To fix with Turn on: "Accept all" (A).
9. No confirm card when the Assistant turns a model off: "Accept all" (A).
10. "Refuse at start (Recommended)": a pipeline with a step on an off model refuses at Start batch (A).

API: **1.161** (1.159 and 1.160 go to other alpha.14 branches).

## Decisions during the build

- **Phase 1 (contract 1.161).** The unload on off reuses `req.runner.unload` unchanged (`components` named,
  `by: admin`): no message change, no runner change. `actions.json` screen `models` keeps `roles: [admin]`: that gates
  only its screen actions (openRow, download, cancelJob, delete); Turn off / Turn on are menu items pressed through the
  shell's `press`, which no role gates, so they are open to every user with no schema change. `edit_model` is offered
  on every screen (not scoped to Models) and joins `check_api.py` `CARDLESS_WRITES` (point 9). YAML: `off` is quoted
  (`'off'`) wherever it is a key, a name or a value, or it parses as false.
- **Phase 2 (studio).** Migration `00093_model_off.sql` (model id per row, `app_can_see` policy, FORCE RLS). Off is
  read as `owner_id = current_setting('app.user_id')` plus RLS, so `runnable` needs no new caller argument and a System
  transaction (a session's naming run) sees nothing off. The off check sits in `runnable` (every `createRun` path) and
  `againHosts`; a run that names an off model is 409 `<Title> is off`. Magic: a block that names an off model is
  skipped with `<Title> is off` (named in `run_blocks`: 409 `<Block>: <Title> is off`; the plan lists the same reason
  for To fix); a block with no `model` resolves among the models not off (run, plan, turns, panels and Make views
  alike), so an off default is skipped, not refused. The informational reads (`bigWarnings`, a shot's `reads`) keep
  the full list. The model guides' 409 is a check in the handler before the guide read. Unload on off: studio sends,
  for each present hosts key (not `server`), one `req.runner.unload` per env naming its resident entries of the model,
  through the admin's queue (`queueUnloads`, split out of `AdminUnload`; a busy env after its run); a PUT on a model
  already off unloads nothing (only a new row unloads: review fix, so repeated PUTs don't evict a shared model or
  fill the host queue). Another user may still have the model on: it just loads again on their next
  run (accepted: memory is shared). `edit_model` is served by studio through its own PUT/DELETE and answers the model
  as `GET /models` lists it; a model no host publishes is `<model> not found` (review fix: the output stays `Model`).
- **Phase 3 (web).** Create keeps two lists: every workflow (`off=include`: old takes' and runs' lookups, Retry's seed,
  Made with) and the pickable ones (picker, kind row, default, the Assistant's). The remembered workflow, or the
  session's last, on an off model falls back to the first one left of its kind, else the first left. Retry finds the
  off model from the 409 `<Title> is off` (by title in `GET /models`), so a stale list meets the same toast; Reuse
  finds it before filling (the workflow's family or a node kind's family). Turn on reads the workflows again, then
  repeats the press. Pipelines: the server reads load `off=include`; the step's Workflow select, the new step's
  default, the ask list and New batch drop off ones (New batch's own read is a picker, left without `off=include`).
  Timeline: the read loads `off=include`; Make shot and Line pickers drop off ones. Magic: one shared read
  (`components/models/off.tsx`: `GET /workflows?off=include` + `GET /models`, 30 s) maps each off workflow to its
  model; To fix's Off group rows' ⋯ hold Open; the block dialog's Run says `<Title> is off`. Mixer: the two model ids
  (`ace-step-1.5`, `stems-v1`) and their words live in `lib/mixer.ts` (`mixerOff`), read once from `GET /models` when
  the Mixer opens. The design-system copy already matches the build (no change).
- **Review fixes.** A turn on the Models page reads Magic's off map again (no 30 s stale map); the Off filter drops
  when the last off model is turned on; a Timeline redo from a clip on an off model shows the CD17 toast (Turn on fills
  the composer); a Generate refused 409 `<Title> is off` (a stale pick) meets the same toast; `edit_model` on a model no
  host publishes answers `<model> not found` (its output stays `Model`); the contract says `<Block>: <Title> is off`
  for a named Magic block. **For the owner (not changed):** the workflows studio picks itself in Magic revoice and
  upscale and the Mixer (`pickRun`, `designWorkflow`, `soundWorkflow`) refuse with 409 `<Title> is off` when their
  model is off, rather than falling back to the next candidate not off.

## Open points (resolved above)

1. **Per user or per install.** **A per user** (row-level security; the owner's "kept per user") · B per install,
   admin only (one setting). Default A; cost as planned.
2. **Model or variant.** **A whole model** (one switch; Stems off hides Split stems) · B per variant (Roformer off,
   htdemucs kept; variant chips in Create, Magic and the Mixer filter too, +8 h). Default A.
3. **Hidden or greyed.** **A hidden everywhere the user picks; the Models page lists it dimmed, last, with an Off
   filter** ·
   B greyed with `Off` in every picker (more rows to read; the not-downloaded rows already grey). Default A, as asked.
4. **Retry / Reuse on an off model.** **A toast `<Title> is off` · Turn on** (turn on, then retry) · B refuse with
   the toast only · C run it anyway. Default A (+1 h over B).
5. **Queued or running when turned off.** **A they run on** · B cancelled. Default A (no lost work, no code).
6. **Memory and disk.** **A nothing: weights stay, not unloaded** · B also unload it from the hosts' memory now (admin
   unload route exists: `/admin/hosts/{host}/unload`; non-admins can't, +2 h and a rule) · never delete weights.
   Default A.
7. **The Off filter.** **A a chip `Off n` in the Library header** (only when n > 0) · B none (dimmed and last is
   enough). Default A (+1 h).
8. **Magic blocks already on an off model.** **A keep the model, chip greyed Off, run refused in Blocks to fix** ·
   B switch them to the kind's first visible model. Default A (nothing changes behind the user's back).
9. **Assistant card for `edit_model`.** **A none** (one call undoes it) · B a confirm card. Default A.
10. **A saved pipeline with a step on an off model.** **A nothing new in the editor**: the step keeps its title
    (`off=include`), Start batch shows the 409 `<Title> is off` as today's errors do (+0 h) · B the step greyed with an
    Off tag and the CD17 toast on Start (+2 h, one more board frame). Default A.

## Not in this plan

Per-variant off (open point 2 B), hiding a model for all users (point 1 B), deleting weights on turn off, LLM
providers' models (Hub › Providers has its own Disable).
