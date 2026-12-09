# Plan 70 · Models: Turn off a model

Owner, 2026-12-09: "do we have the feature where i tun of a model and its options not shown in create and elsewhere?",
"yes add it", "Models: turn off a model do this". alpha.14 row 5. Planning only: this doc; the board frames listed
below are drawn next (board first). No service code.

**Verdict.** A per-user list of off models, kept in studio (a `model_off` table under row-level security). Studio
filters every list it serves by it (workflows, "Use in ›" offers, Magic kinds, the Assistant's model guides), so the
pickers, the Assistant and helm mcp lose the model with one rule in one place; runs that name an off model are
refused with 409 `<Title> is off`. The Models page keeps the model, dimmed with an "Off" tag, and turns it back on.
Weights, past takes and saved work are never touched. One route pair, one new field, one tool. About **50 h**.

## Corrections from the scout

| Assumed | Found |
|---|---|
| A "hidden" flag exists on models or workflows (plan 66: `ace-step-lego` "hidden: never listed") | No flag anywhere. Hidden workflows are a graph test: `registry.IsRevoice` (`studio_service/registry/types.go:747-757`, kinds ending `/lego`, `/split`, `/revoice`, `/upscale`), `IsText`, `IsCode`, applied in `ListWorkflows`' `keep()` (`api/studio/workflows.go:210-218`) and `offerable` (`workflows.go:271`). No `enabled`/`off` on models or workflows. |
| The Models list is per user | `GET /v1/studio/models` says "nothing in it is per user" (`contracts/openapi.yaml:2812`); `ListModels` reads under `common.System` (`api/studio/models.go:28-51`). It needs the caller for `off`. |
| A user settings table to add to | None. The per-user precedent is `magic_settings` (`migrations/00060_magic_runs.sql:21-35`: `owner_id` primary key, `app_can_see(owner_id)` policy, FORCE RLS), served by `GET/PUT /v1/studio/magic/settings` (`openapi.yaml:3901`). `WithUser` is `common/tx.go:12`; `app_can_see` is `00001_platform.sql:5`. Next migration **00093** (00092 is `mix_buses.go`). |
| "Model" and "family" differ | One model per family in every pack (18 packs; `qwen-image-2.1` is family `qwen-image`, `stems-v1` is `stems`). Workflows name a `family`; graph nodes are `<family>/<kind>`. A workflow is off when its family, or the family of any node kind in it, belongs to an off model. |
| Presets need their own filter | Presets are `Workflow.studio.presets` (`openapi.yaml:5310`, read at `assistant_create.go:555-573`, web `create.tsx:3815-3818`). Hiding the workflow hides them. |
| A studio-side default model to reset | None per user. Create's default workflow is client-side (`web_service/components/create/create.tsx:691-704`, picked from the list); Magic's per-kind models come from `GET /magic/kinds` (`magic_runs.go:354`); the Mixer's are hard-coded (`web_service/lib/mixer.ts:715` STEM_MODELS, `:903` LEGO_MODELS, VARIANTS). |
| One web fetch feeds the pickers | Four server reads: `GET /workflows` (Create `create.tsx:494-501`, Pipelines pages, Timeline `editor.tsx:315`, Assistant chips `answer.tsx:93`), `GET /models` (Magic variant chips `request.tsx:213-228`, Timeline `shot.tsx:136`), `GET /magic/kinds` (`use-board.ts:249`), `GET /takes/{id}/uses` (`lib/take-cache.ts:71-90`). Filtering on the server covers all but the Mixer's hard-coded lists. |
| Filter `/workflows` and done | Create looks old takes' workflows up in that list: Reuse (`create.tsx:566-602`, else "The workflow … is not available any more." `:577`), Retry's seed key (`:1630-1685`), `takeWorkflow` (`:1804`), `shownTake` (`:1775`). A plain filter breaks them for takes of an off model, so the list keeps them on request, flagged (below). |
| The run check needs many edits | `runnable` (`workflows.go:140`) is called by `probeRun` (`runs.go:119`, which serves CreateRun, PlanRun, code shots `code_shots.go:646`, `code_edit.go:150`, Magic `magic_runs.go:2586`, `:2698`), batches (`batches.go:69`), rerender (`rerender.go:78`), pipelines (`pipeline_batches.go:310`, `:536`) and timelines (`timelines.go:1130`). One check after `runnable` covers them. The Mixer (`mixer_regen.go:130-150`), stems, revoice, upscale and listen (`listen.go:61`) pick their workflow themselves: one call each. |
| The Models page is admin's | The page is for everyone (`app/(app)/models/page.tsx:6`); download and delete are `admin &&`. Its menu is per **variant** (`components/models/models.tsx:169-241` `cardMenuOf`); ids `variant.*` in `contracts/tools/actions.json:4128-4166`, screen `models` `roles: [admin]` (`:4026`). |
| Tool count 69 → 70 (plan 66) | The catalog has **98** tools (81 assistant, 84 mcp); the cap is 128 (`contracts/messages/cmd.assistant.turn.schema.json:20`), checked by `contracts/check_api.py:246-248`. |
| The Assistant prompt names models | `assistant_knowledge.md` names none per model; the held models come in as `guides` (`pipelines_service/assistant.py:734-739`), built by studio's `turnGuides` (`assistant.go:1169`). Drop off families there. |

## Rules

- **Off is per user, per model** (open points 1, 2). Turning off a model is the caller's own row; another user sees it
  as before.
- **Hidden** (default): an off model's workflows (templates and the caller's own that use it), their presets, its
  offers in Use in ›, its Magic models, its guide and its Mixer variants are not listed anywhere the user picks. The
  Models page still lists it, dimmed, tag **Off**, last in its section (open point 3).
- **Refused**: a new run, batch, Magic block run, pipeline batch, Mixer regenerate or split, revoice, upscale, listen or
  code shot that names an off model is 409 `<Title> is off`. A refused Magic board run lists the blocks in Blocks to fix
  with `Off` (MD16's list).
- **Kept as is**: past takes (Made with still names the model), saved workflows, pipelines, Magic boards and their
  block settings, mixes and their versions. Nothing is deleted or rewritten. Turning the model on brings it all back.
- **Already queued or running**: runs on (open point 5). Off acts on what starts next.
- **Retry / Reuse / Again / Use in on a take of an off model**: refused, a toast `<Title> is off` with **Turn on**
  (one press turns it on and retries) (open point 4).
- **Weights**: untouched; not unloaded, not deleted (open point 6). Admin's Download and Delete stay as today, off or
  on.
- **System runs** (a session's naming run, `purpose: name`; the admin's pick in AI agents) ignore off: they are not a
  user's pick.
- **Defaults**: Create's remembered workflow falls back to the first visible one of that kind; a kind with no visible
  workflow leaves Create's kind row (it is derived from the list, `create.tsx:935`). A Magic block whose model is off
  keeps it, its model chip greyed **Off**; new blocks take the first visible model of the kind. The Mixer's Model chip
  skips off variants' model; with ACE-Step off, Regenerate part is greyed `ACE-Step off`; with Stems off, Split stems
  is greyed `Stems off`.

## Contracts first (API 1.158 → 1.159)

`contracts/openapi.yaml` is at 1.158.0 (verified). Changes:

- `PUT /v1/studio/models/{model}/off` → 204: turn off for the caller. `DELETE /v1/studio/models/{model}/off` → 204:
  turn on. Idempotent; any signed-in user (not admin). 404 for a model no host publishes.
- `Model.off: boolean` (required from 1.159): the caller's switch. `GET /v1/studio/models` keeps listing off models.
- `Workflow.off: boolean` (absent = false). `GET /v1/studio/workflows` leaves off workflows out; new query
  `off=include` lists them too with `off: true` (Create's lookups for old takes). `GET /v1/studio/workflows/{id}`
  always answers, with `off`.
- `GET /v1/studio/takes/{id}/uses`, `GET /v1/studio/magic/kinds`: off workflows left out.
- 409 `<Title> is off` on: `POST …/sessions/{id}/runs`, `/runs/plan`, batches, Again, rerender, pipeline batches,
  Magic `run_blocks` (per block in Blocks to fix), timelines' New shot, `…/mixer/mixes/{id}/regenerate`, `…/takes/{id}/stems`,
  revoice, upscale, listen, code shots; `GET /v1/studio/model-guides/{family}` 409 for an off family.
- `cmd.assistant.turn` `guides`: off families left out (no schema change).
- `contracts/README.md` new section "Models: off" (the rules above, **API 1.159**, the owner's quote).
- `contracts/tools/catalog.json`: tool **`edit_model`** (below); `models` result documents `off`.
- `contracts/tools/actions.json` screen `models`: items `model.turn_off`, `model.turn_on` (`on: ["variant"]`, acting on
  its model), open to every role (the screen's `roles: [admin]` moves onto the admin items).
- `make contracts-check`; `make gen` in studio, pipelines, web, cli.

## Services touched

| Service | Change |
|---|---|
| studio_service | Migration `00093_model_off.sql`: `model_off (owner_id uuid, model text, created_at, PRIMARY KEY (owner_id, model))`, `app_can_see` policy, FORCE RLS. `offModels(ctx, tx) map[family]title` read once per request. Filters in `ListWorkflows` `keep()`, `offerable`, `MagicKinds`, `turnGuides`, `listen.go:61`, `assistant_tools.go:179`. `refuseOff(workflow, off)` after `runnable` and in the Mixer, stems, revoice, upscale, listen paths. `ListModels` gains the caller's `off`. Routes PUT/DELETE. Go tests with `.tools/test-db`. |
| web_service | Models page: Off tag and dimmed card, Turn off / Turn on in the variant menu and the panel's ⋯, the **Off** filter chip. Create: `off=include` load, pickers and presets filter `off`, Reuse/Retry/Use in toast with Turn on. Magic: greyed Off chip on a block, Blocks to fix row. Mixer: Model chip, Regenerate and Split stems greyed from `GET /models` `off`. Pipelines, Timeline, Assistant chips: nothing (the server list). Screen summary: `off` per model. Design system: the Off tag on the model card, the toast with an action. |
| pipelines_service | `edit_model` status string (`assistant.py:89-91`); regenerated catalog. |
| cli | `helm mcp` `edit_model` handler (`PUT`/`DELETE …/off`); `models` passes `off` through. |
| contract_tests | New `tests/test_model_off.py`; touched tests listed below. |
| runner_service, kong, auth, files, code | None. |

## Assistant and helm mcp

- New tool **`edit_model {model, set: {off: true | null}}`** (assistant and mcp; `set {off: true}` as blocks and
  clips use; null turns it on). Returns the model with `off`. No card: nothing is lost and one call undoes it. Tool
  count 98 → 99 (cap 128).
- `models` lists every model with `off` (so the agent can turn one on); `list_workflows`, `get_workflow` (answers with
  `off`), `magic_kinds`, Use in offers and the turn's `guides` leave off models out, all from studio. `read_model_guide`
  on an off family: 409 `<Title> is off`.
- `run_workflow` and `run_blocks` on an off model: the 409, so the agent says it is off and offers `edit_model`.
- Menu ids for `press`: `model.turn_off`, `model.turn_on`.
- `assistant_knowledge.md`: one line, "an off model is the user's choice: never turn one on without asking".

## Right-click menus

- Models › a variant card and the panel's ⋯: **Turn off** (on) or **Turn on** (off), above Download/Delete, for every
  user; acts on the whole model. Header `<Title> · Off` when off.
- Create's take menu Retry / Reuse settings / Use in on an off model: enabled; the press shows the toast (one rule,
  no greyed rows to explain).
- Magic block › Model ›: off models not listed; the block's own off model shown greyed `Off`.
- Mixer clip/strip › Regenerate part: greyed `ACE-Step off`; take › Split stems: greyed `Stems off` (RedesignMenus 1.5,
  "say why").

## Board frames (for the board drawer)

| Frame | What | Board |
|---|---|---|
| M18 · Model off | A model section with its variant cards dimmed, `Off` tag, last in the section; the panel's switch On/Off | RedesignModelsSystem |
| M19 · Off filter | The Library header's chip `Off 2` (pressed: only off models) | RedesignModelsSystem |
| M20 · Variant menu, on and off | M4's menu with Turn off; the same on an off model with Turn on | RedesignModelsSystem |
| 10 redrawn + 31 · Turn off a model (alpha.14 row 5) | The model card menu with Turn off / Turn on | ContextMenus |
| CD13b · Picker without an off model | CD13's workflow picker with LTX-2.5 gone; the kind row without a kind whose models are all off | RedesignCreateDeep |
| CD17 · Retry or Reuse on an off model | Toast `LTX-2.5 is off` · **Turn on** | RedesignCreateDeep |
| MD16 redrawn | Blocks to fix with a row `Off` and the block's greyed model chip | RedesignMagicDeep |
| RG greyed | Regenerate part greyed `ACE-Step off`; Split stems greyed `Stems off` | MixerRegenerateBoard |

ModelsLoras is LoRAs only: nothing there. Dark and Parchment for each, as the boards do.

## Phases

| # | Phase | Hours | Risk |
|---|---|---|---|
| 0 | Plan (this) and board (frames above), design system copy | 6 | |
| 1 | Contract 1.159: routes, `Model.off`, `Workflow.off`, `off=include`, 409s, README section, `edit_model`, actions ids; contracts-check, gen | 5 | |
| 2 | Studio: migration 00093, `offModels`, list filters (workflows, offers, kinds, guides, listen, assistant picks), `refuseOff` on every run path, routes, `ListModels.off`; Go tests | 14 | A run path missed (the scout's list is the checklist) |
| 3 | Web: Models page (tag, dim, menu, filter, summary), Create (include load, pickers, fallback default, toast with Turn on), Magic (greyed chip, Blocks to fix), Mixer (chips, greyed items); design system | 16 | Create's many lookups of a take's workflow |
| 4 | Assistant and helm mcp: `edit_model`, cli handler, status string, knowledge line | 4 | |
| 5 | Tests: contract tests, full `make test` once, real user test on dev | 5 | |
| | **Total** | **~50** | |

## Tests

- **New contract test** `tests/test_model_off.py` (fake mode, the `echo` model): PUT off → `GET /models` `off: true`;
  `GET /workflows` without echo, with `off=include` flagged; `uses` and `magic/kinds` without it; a run, a batch and a
  Magic `run_blocks` 409 `Echo (fake) is off`; a queued run still finishes; another user still sees echo; DELETE → back.
  Restores in a `finally` (echo is every test's model; serial in `conftest.py` if it cannot be per user).
- **Touched contract tests**: `test_models.py:155`, `test_workflows.py:6`, `test_user_workflows.py`,
  `test_model_guides.py:48`, `test_mcp.py:100-106` (tool names), `test_assistant.py`, `test_magic.py`.
- **Unit**: studio Go (`refuseOff` on each path, filters, RLS: another user's row unseen); web vitest (Models menu
  and filter, Create picker filter and toast, Mixer greyed items, `assistant-models.test.tsx` summary); cli
  `mcp_test.go` (catalog parity, handler); pipelines `test_messages.py`.
- **e2e / user test**: on dev in the in-app browser: turn LTX-2.5 off, see it gone from Create, Magic and Use in, Retry
  a past LTX take → toast → Turn on.

## Risks

- A run path that picks its own workflow skips the check: the scout's list (above) is the build checklist, and the
  contract test hits runs, batches, Magic and the Mixer.
- Create reads old takes' workflows from the list: `off=include` keeps them; a missed lookup shows "not available any
  more" instead of the toast.
- The Mixer's hard-coded model lists drift from the registry: map them by model id (`ace-step-1.5`, `stems-v1`) in one
  place in `lib/mixer.ts`.
- Turning off the model the contract tests use: a test that forgets to turn it back on breaks the suite; `finally`
  plus a session fixture that clears the user's `model_off`.

## Open points

1. **Per user or per install.** **A per user** (row-level security; the owner's "kept per user") · B per install,
   admin only (one setting). Default A; cost as planned.
2. **Model or variant.** **A whole model** (one switch; Stems off hides Split stems) · B per variant (Roformer off,
   htdemucs kept; variant chips in Create, Magic and the Mixer filter too, +8 h). Default A.
3. **Hidden or greyed.** **A hidden everywhere the user picks; the Models page lists it dimmed with an Off filter** ·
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

## Not in this plan

Per-variant off (open point 2 B), hiding a model for all users (point 1 B), unloading or deleting on turn off, LLM
providers' models (Hub › Providers has its own Disable).
