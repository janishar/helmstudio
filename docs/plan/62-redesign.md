# 62 · Redesign

[← Plan index](../README.md)

Owner, 2026-12-08: "approve all redesign" (the 16 Redesign boards) and "Yes, build it" — alpha.12 row 16. Row 17
(a code-shot clip's menu shows "Re-render…" twice) and row 10 ("Claude limit reached · resets 4:30") are built inside
this plan (P7 and P9).

**Status:** Plan, 2026-12-08. Nothing built. API at plan time: 1.143.0.

## Corrections from the scout (2026-12-08, four read-only scouts over 184 frames)

Where a board, an original or the design system is wrong or two boards disagree, this is the call taken (logged; the
owner may overturn any in the open points):

- **Rail.** Shell 3.1 draws Hub, System and Settings; the code has the approved Setup gear (Rail option 4); HubSystem
  S1 removes Hub and System from the rail. HubSystem S1 wins (the board made for that area, newer): the gear becomes
  **Settings** and opens `/settings`; Shell 3.1 gives only the look (s3 pill for the current page, a 1.5 px `--ln`
  ring when the Assistant is open, a running-batch badge on Pipelines, the waiting dot in `--warn`). Create,
  CreateDeep and Shell Afters that still show Hub and System are redrawn in step 0.
- **"Hub" words in Afters** (Create S5 "Hub", AssistantGlobal G10 "Change in Hub", "Hub › Auto mode") read
  **Settings**. Memory lives under Settings › You (`/settings?tab=memory`); the Assistant page has no Memory card.
  Create S12 is not built (HubSystem S2 and HubFull H1–H5 replace it).
- **Kind colours.** RedesignCards (voice #7af5d6, music #86cdea…) disagrees with RedesignTokens 5.3. Tokens wins (the
  token board, existing token names): voice #f2b84b → #ff9ad0, image #b8abff, music and sound unchanged, video and
  image become per-theme vars, coral (#ff8a8a, #ff6b6b) folds into `--bad`, warn stays #f2c14e. Cards is redrawn.
- **Menu order.** Menus 1.3's Afters keep the old order; 1.2 and TakeDialogs G7 set the order, 1.3 only says how
  "Use in ›" behaves.
- **Stack edges.** Cards 2.3 drops them; Gallery2 frame 1 and the owner's 2026-11-30 note keep them. Edges stay, ×N
  moves into the corner badge.
- **Model cards vs rows.** Cards 2.10 draws model cards; HubSystem S5 and ModelsSystem M1–M4 draw rows. Rows win (the
  area's boards); from 2.10 only the solid/dashed (installed/empty) and the Add-on entry survive, as row looks.
- **Toast.** Dialogs 4.3 says 6 s, at most 2, bottom centre; AssistantGlobal G12 says 10 s in the main column. One
  `Toast`: bottom centre of the main column, at most 2, hover holds; **6 s, and 10 s when it holds Undo** (keeps
  today's Magic window).
- **Mac first run.** Tokens 5.4 (one sign-in), PipelinesEntry P10 (drops the admin pane) and P9 ("first run creates
  the admin") disagree. One pane, headed "Sign in" (email, password), between the models-folder step and Start: it
  writes the admin to `auth_service/.env` as today, then the app signs in for the user (POST `/auth/signin`, creds in
  memory only, session cookies set in Electron's `session` before the studio window loads). "First sign-in creates
  the admin" is rejected (a risk on web deploys, and a contract change).
- **VM settings.** P11 (steppers within `desktop/src/rules.ts` `vmLimits`) wins over G16's fixed ranges.
- **Canvas and Sequence settings.** MD18 and T4 are one dialog in `components/fit.tsx`: T4's layout, NTSC rates under
  More, the four Fit tiles; MD18's Draft line on Magic only; T4's "Re-render 2 at W×H…" on the Timeline only.
- **Export from Magic.** MD15 uses T1's Export dialog and presets (plan 61); MD15's own Format/Size chips are dropped;
  it keeps only "Sending the board · baking 1/2" and the inline bake error.
- **Timeline Undo/Redo.** S6 dropped them, T1 keeps ↶ ↷ icons: kept.
- **Drawer model menu.** Create S6 draws a model switch; AssistantGlobal G10 draws info only. Info only plus "Change
  in Settings" (no per-user model override exists; a switch is a contract change, open point 9).
- **Dock labels.** Tokens says 11 px minimum; the Shell board draws 10 px. 11 px, the rail checked at 805 px (admin).
- **Code already shared.** `take/dialogs.tsx` `takeActions` / `codeActions` are shared; one `takeMenu(t, place)` group
  builder replaces the per-screen orders. `.seg` keys on `aria-pressed` only: add `[aria-selected=true]`.
  `MenuItem.keys` doubles as a value column in ~35 call sites; the new `meta` is sent to the Assistant as `keys`
  (contract text already says "its shortcut, or a value shown on the right"), so no contract change.
- **Gallery TakeCard is a `<button>`.** The hover ⋯ cannot sit inside it: the card is wrapped in a div with the ⋯ as a
  sibling.
- **Delete with Undo** (Cards 2.11, Gallery S8) is browser-side: hide now, send the DELETE when the toast ends or the
  page is left; no restore API. The Assistant's deletes on those screens return an Undo line.
- **"~N min left"** (P2, P6) is estimated in the browser from rows already done; no ETA field.
- **Riskiest files** (`magic/board.tsx` 2.6k lines, `timeline/editor.tsx` 3.3k, `pipelines/editor.tsx` 2.5k,
  `assistant/assistant.tsx` 3.4k) are each touched by one phase at a time, never two agents on one file.
- **Scale of the per-screen sweep.** ~1,370 raw `text-[Npx]` classes in 98 files, ~80 off-scale chip heights, ~179
  off-scale icon sizes, ~45 hand-rolled dialog footers, ~16 inverted-chip tabs, ~10 page headers, 7 toast copies,
  hex colours in 22 files. No blind codemod (line-heights change, layouts reflow): P1 lands the tokens and classes,
  each area phase migrates its own screens.

## The spec: 16 boards

Each After frame is the spec; Before frames are the live app measured at 1440 × 900. Frames per board in brackets.

| Board | Frames | Phase |
|---|---|---|
| [RedesignTokens](../mock/RedesignTokens.dc.html) (10) | 5.1 type roles, 5.2 radius/size, 5.3 state and kind colours, 5.4 Mac one sign-in | P1, P10 |
| [RedesignShell](../mock/RedesignShell.dc.html) (7) | 3.1 rail, 3.2 button kinds × states, 3.3 selected, 3.4 focus, 3.5 page header, 3.6 Models link, 3.7 transitions | P1 |
| [RedesignDialogs](../mock/RedesignDialogs.dc.html) (16) | 4.1 modal footer, 4.2 New batch, 4.3 toast, 4.4 empty, 4.5 loading/error, 4.6 Timeline side panel, 4.7 Magic shortcuts | P1, P6, P7, P8 |
| [RedesignMenus](../mock/RedesignMenus.dc.html) (11) | 1.1–1.11 | P2 |
| [RedesignCards](../mock/RedesignCards.dc.html) (11) | 2.1–2.11 | P2, P3, P4, P6 |
| [RedesignTakeDialogs](../mock/RedesignTakeDialogs.dc.html) (18) | G1–G18 | P3 |
| [RedesignCreate](../mock/RedesignCreate.dc.html) (12) | S1–S12 | P3, P4, P9 |
| [RedesignCreateDeep](../mock/RedesignCreateDeep.dc.html) (16) | CD1–CD16 | P4 |
| [RedesignHubSystem](../mock/RedesignHubSystem.dc.html) (12) | S1–S12 | P5, P10 |
| [RedesignHubFull](../mock/RedesignHubFull.dc.html) (12) | H1–H12 | P5 |
| [RedesignModelsSystem](../mock/RedesignModelsSystem.dc.html) (17) | M1–M17 | P5 |
| [RedesignMagicTimeline](../mock/RedesignMagicTimeline.dc.html) (11) | S1–S5, S10, S11 Magic; S6–S9 Timeline | P6, P7 |
| [RedesignMagicDeep](../mock/RedesignMagicDeep.dc.html) (20) | MD1–MD20 | P6 (MD18 in P7) |
| [RedesignTimelinePipelinesDeep](../mock/RedesignTimelinePipelinesDeep.dc.html) (25) | TD1–TD11, PD1–PD10 | P7, P8 |
| [RedesignPipelinesEntry](../mock/RedesignPipelinesEntry.dc.html) (12) | P1–P8 Pipelines; P9–P12 entry and Mac | P8, P10 |
| [RedesignAssistantGlobal](../mock/RedesignAssistantGlobal.dc.html) (16) | G1–G10 Assistant; G11–G13 status, toast, errors; G14–G16 Mac | P1, P9, P10 |

## Step 0 · Originals and design system from the After frames (≈ 50 h, no code)

Before any phase builds its frames, that phase's originals and design-system entries are updated from its After frames
(step 0 can run per phase, just ahead of it; the shared part — tokens, Button, Chip, Modal, Toast, EmptyState,
ContextMenu, cards — goes first, with P1):

- **Redraw the boards that disagree** (corrections above): Cards' kind colours, the Create/CreateDeep/Shell rails
  without Hub and System, "Hub" words → Settings, Menus 1.3 in the 1.2 order, G16 to P11's limits, MD15 to T1.
- **Original boards** each After's note names: Rail, Main, Direct, Settings, Models, ModelDownload, ModelFolders,
  ModelsLoras, Hosts, Users, ApiKeys, AdminAgents, Providers, ProvidersModels, Plugins, ContextMenus, Gallery,
  Gallery2, GalleryNameStacks, GalleryPicker, TakeActions, Revoice, Upscale, TextToVideo, ImageToVideo,
  CreateMediaRefs, CreateAudio, CreateMusicSound, Looks, Elements, VoicePicker, LoraPicker, RunOn, CodeShots,
  CodeShotStyles, Graph, MagicBoard, Magic, Preproduction, SheetSpec, StoryboardPanels, BlockDialog, MagicCodeShots,
  MagicCanvas, Timeline, TimelineTools, TimelineAudio, AudioFades, ExportSettings, Pipelines, Pipeline,
  PipelineGraph, AgentSettings, AgentNodes, DirectorChat, JudgeReview, Execution, SubmitEgress, Landing, Desktop,
  SignIn, Assistant, AssistantControl, ErrorStates, Search.
- **docs/design-system/** and the published [design system artifact](https://claude.ai/artifact/ACz7ZcQyjdZ6NVFZc95Rk9),
  together: `tokens.json` (type roles display/title/body/ui/meta/micro, radius-field/pop/bubble, chip 36/28,
  icon 14/16/18, `warn`, `stale`, `linked`, `agent`, kind vars per theme, `size-menu` 180–320, no Hub dock tile),
  README Content fundamentals (verbs: Export…, Run again, Retry only after a failure, Re-render… always a dialog,
  Use in ›, Delete with Undo vs Remove; key glyphs ⌫ ↵ ⇧ and the Windows forms), Motion (open point 1), Depth (the
  `why` ring). Components: Button (ghost pill, danger, 40 px key, states table), Chip (inverted chip retired), Modal
  (footer), Toast, EmptyState, ErrorNote, Badge, KindTabs (in the header), Rail, PhoneDock, SettingsSection,
  SetupSteps, ContextMenu, MenuRow, TakeCard, TakeTile, TimelineClip, TakeDialogs, RevoiceDialog, UpscaleDialog,
  MediaViewer, FixList, CanvasDialog, ExportDialog, StatusBanner, StatusTile, AssistantMinBar, AssistantCard,
  SignIn, ProviderPick, PromptBox, SettingsDrawer, AssistantDrawer, FilterChips, CodeShot, GraphNode, LyricsBox,
  MentionsPicker, FolderStrip/FolderRow, Table; new: PageHeader, Seg, PickerShell, PickerTile.
- **Gate:** boards open styled (boards server on 8455), the artifact republished, `git diff --stat` touches only docs/.

## Phases

Each phase ships on its own: it builds, passes its gates, gets its row under alpha.12 (row 16a, 16b…), and leaves no
half-migrated screen. P1 then P2 come first (everything else uses them); P3–P10 may run in any order, two at a time
at most, never two on one risky file. Every phase: its screens' raw sizes, chips, icons, footers (Modal `foot`),
headers (`PageHeader`), tabs (`.seg`), empty states and hex colours migrate with it; every new actionable thing gets
its right-click menu (shared menu) and its board shows it; dialogs fit 1440 × 900.

Gates for every phase: `web_service` `make test lint` (plus each other touched service's), `make contracts-check`,
the contract tests the change touches (`make test T="…"`, found by grepping `contract_tests/tests` for the routes,
messages, menu ids and texts changed), and `web_service` `make e2e` for the touched specs (selectors move with
the headers and tabs). Full `make test` once at the end of the plan, and before pushing a day's run that never had
one.

### P1 · Foundations (≈ 67 h)

Tokens, shell, buttons, dialogs, toast, states — the central part; the screens inherit most of the look.

| Frames | Work | Files | h |
|---|---|---|---|
| Tokens 5.1 | `--text-display…--text-micro` (size + line-height) in `@theme`; the 58 sub-11 px tsx sizes and 23 CSS rules to 11 (Badge, dock labels, mono-sub, timeline dims) | `app/globals.css`, `styles/tokens.css` | 6 |
| Tokens 5.2 | radius/size/icon vars; `rounded-[10px]` → `rounded-field` codemod (278, same value) | globals.css, tokens.css | 3 |
| Tokens 5.3 | state and kind vars with parchment overrides; sweep `#f2c14e #e8c468 #86cdea #ff8a80 #ff8a8a #ff6b6b #7cc7f2 #f2b84b #d59bf6`; `on-kind-voice` redone; parchment contrast checked | tokens.css, globals.css, `components/magic/magic.css`, magic/lanes, timeline/lanes, graph, pipelines/* | 8 |
| Shell 3.1 | rail pill, Assistant ring, Pipelines badge (poll `GET /v1/studio/batches?state=queued&state=running`), Settings gear (Hub/System go, P5 moves their pages) | `components/shell.tsx`, globals.css | 4 |
| Shell 3.2 | `.key` (40 px size), `.chip`, `.ghost`, `.dashed`, `.danger` with hover/active/`[aria-expanded=true]`; ad-hoc Delete buttons → `.danger` | globals.css, callers | 8 |
| Shell 3.3 | `.seg` on `[aria-selected=true]`; the ~16 inverted `bg-t1 … text-panel` tabs → `.seg` (hub, users, models, pipelines, editor, gallery, audio, voices, visual-picker, form); option tiles a1 ring | listed files | 4 |
| Shell 3.4 | text-field focus (inset 1.5 px a1 + 4 px glow) on `.in`, `.sf`, prompt, composer, `textarea`; Magic t1 ring retired | globals.css, magic.css | 2 |
| Shell 3.5 | `PageHeader` (60 px: title, context chip, `.seg`, search, actions); pages adopt it in their phase | `components/kit.tsx` | 2 |
| Shell 3.6 | shared link style; `models?model=<id>` scroll + 1.5 s ring; the ~13 "Models ›" / "Not installed" spots | kit.tsx, `models/models.tsx`, assistant.tsx, admin/agents.tsx, create/workflows.tsx, create.tsx, status.tsx | 4 |
| Shell 3.7 | 120 ms ease on button/chip/seg/tab inside the reduced-motion guard; drawer slides 16 px; menus 0 ms (open point 1) | globals.css | 1 |
| Dialogs 4.1 | `Modal` `foot` prop (s5 line, status left mono 12 t2, ghost Cancel, 40 px key) | kit.tsx | 2 |
| Dialogs 4.3, Global G12 | one `Toast` + queue (glyph, ≤ 2 actions, 2 px timer bar, 6 s / 10 s with Undo, hover holds, ≤ 2); the 7 copies (magic/board ×1, magic/send ×2, gallery/edit ×1, timeline/editor ×3) | kit.tsx and the 7 sites | 6 |
| Dialogs 4.4 | `EmptyState` (line + one action) at the ~8 sites | kit.tsx; gallery, pipelines, magic/lanes, import, look-book, create/prompt, elements, looks | 5 |
| Dialogs 4.5, MT S11 | `.sk` / `.skg` shimmer grid replaces the 13 "Loading…"; shared editor skeleton; ErrorNote "!" | kit.tsx, magic/loading.tsx, timeline/screen.tsx | 4 |
| Global G11 | status banner "Studio not answering · retry in 8 s"; popover lists each runner and host | `components/status.tsx`, shell.tsx | 5 |

Contract: none. Assistant/helm mcp: none (no tool, arg or text changes). Design system: tokens, Button, Chip, Seg,
PageHeader, Modal, Toast, EmptyState, ErrorNote, Badge, Rail, StatusBanner/Tile. Gates as above; e2e: all specs
(the rail and tabs are everywhere). Risk: medium (reflow; Voice badges change colour everywhere).

### P2 · Menus and cards (≈ 47 h)

| Frames | Work | Files | h |
|---|---|---|---|
| Menus 1.1 | submenu hover intent (open 100 ms, close 250 ms, → / ↵ at once), tick slot on the left | `components/context-menu.tsx`, globals.css | 2 |
| Menus 1.2, TD G7 | one `takeMenu(t, place)` group builder: Open/Play · Run · Take (What went in) · Edit in time · Links · Organise · Turn off/Delete; "Save as… ›" (element, look, pipeline); every builder calls it: gallery `takeMenuOf`/`rowMenu`/`ROW_ITEMS`, create `takeMenuOf`/`soundMenuOf`/`failMenuOf`, magic/menus.ts `blockMenu`/`takeMenu`/`codeShotItems`/`multiMenu`/`laneMenu`, magic/press.ts, timeline/editor.tsx `menuFor`, fades.tsx, pipelines/review.tsx | `take/dialogs.tsx` and those | 10 |
| Menus 1.3 | "Use in ›" always a submenu: skeleton rows, the rows that fit, greyed "Nothing fits" | gallery.tsx `inItem`, context-menu.tsx | 2 |
| Menus 1.4 | `MenuItem.meta` (value column, then the key); ~35 `keys`-as-value sites move; `menu-press.ts` sends `meta` as `keys` | context-menu.tsx, `lib/menu-press.ts`, magic/menus.ts, fit, fades, references, revoice, models, sequence | 3 |
| Menus 1.5 | greyed row's reason in our own tip on hover and key focus, the `why` ring | context-menu.tsx, globals.css | 2 |
| Menus 1.6 | verbs and glyphs; `key()` beside `mod()`; a glyph only where the key is bound | every builder (labels only) | 4 |
| Menus 1.7 | width 180–320 fit to content; tight corner toward the anchor after a flip | globals.css `.cm`, context-menu.tsx | 1.5 |
| Menus 1.8 | "Level −3 dB ›" slider popover (−60…+12, Reset) replaces Louder/Quieter/Reset level | context-menu.tsx (`seconds` popover slider), magic/menus.ts, timeline A1 strip menu | 3 |
| Menus 1.9 | the ⋯ owns its menu: `aria-expanded`, second click closes, no flicker | context-menu.tsx | 1.5 |
| Menus 1.10 | native select picker looks like the menu (radius, shadow, 30 px rows, tick slot) | globals.css | 1 |
| Menus 1.11 | new menus: Looks tile, Sequences row, Batch run row, Workflows row, "Add to timeline ›" (sequences + New sequence); the own popovers in admin/providers.tsx and assistant.tsx `RowMenu` move onto the shared menu | create/looks.tsx, timeline/sequence.tsx, pipelines/pipelines.tsx, timeline/add.tsx (target id), the Add to timeline rows | 7 |
| Cards 2.1, 2.2 | one media look and states: take card kind dot, Magic block and Timeline clip on s3 with a 3 px kind edge; hover lift, a1 focus/selected ring, off 45 %, shimmer, failed ring + word; Magic `use`/`tied`/`old` still read apart | gallery `TakeCard`, create `TakeTile`, magic/lanes `BlockView`, magic.css, timeline/lanes.tsx, globals.css | 8 |
| Cards 2.6 | trim handles: 4 px bar on hover; a1 bar, ghost and readout while dragging | timeline/lanes.tsx, globals.css | 3 |

Contract (first): `contracts/tools/actions.json` — new parent `take.save_as` (children kept); `block.louder`,
`block.quieter`, `block.reset_level`, `sound.louder`, `sound.quieter`, `sound.reset_level` → `block.level`,
`sound.level` pressed with a value; 1.11's ids (`look.*`, `sequence.*`, `batch_run.*`, `workflow.*`,
`take.add_to_timeline` with a sequence target). Every other id is kept through the reorder. `make gen` in
pipelines_service, `make contracts-check`. Assistant: presses the new ids (level with a value); `useMenuTools` on
Looks, Sequences, Batches, Workflows. helm mcp: none. Tests: `tests/components/context-menu*.test.tsx`,
`magic-menus.test.tsx`, `assistant-*.test.tsx`, `menu-coverage.test.tsx` re-pinned to the new order. Design system:
ContextMenu, MenuRow, TakeCard, TakeTile, TimelineClip. Risk: medium (many tests pin the order).

### P3 · Gallery and take dialogs (≈ 76 h)

Frames: Create S7–S10 (Gallery header, select mode, take panel, no pick), TakeDialogs G1–G18, Cards 2.3 (corners,
select mode dimming), 2.4 (⋯ on the Gallery card), Create S11 (Gallery and Create key maps; P3 owns the Gallery map).

- `components/gallery/gallery.tsx`: header (short search, Kind ▾, Filter with a count and its popover, View ▾ Group
  None/Similar/Name and Sort Newest/Oldest/Longest/Starred, Upload, Select, count) (S7, G1, G2); audio rows with
  class tags (G3); upload tiles (G4); take panel: title and meta, Use in › · Reuse settings · Add to timeline, the
  rest in ⋯, Made with / Lineage / Versions fold, uploads show File and Length (S9, G5, G6) — Create uses the same
  panel; select mode with the floating bar and "Deleted 3 · Undo" (S8); empty "Nothing yet · Create · Upload" (S10);
  Star `S`, Delete ⌫, Download/Export › (G7, open point 6). 22 + 6 h.
- `gallery/edit.tsx`, `components/range.tsx`: Edit image (G8), Edit video and audio (G9), saved/failed (G10). 15 h.
- `components/media.tsx` MediaViewer: full screen with "12 / 48", timecode, take menu (G11). 4 h.
- `take/what-went-in.tsx` (G12), `take/dialogs.tsx` `CompareOriginal` + `create/compare.tsx` Wipe/side by side,
  reused by Upscale and Revoice (G13). 9 h.
- Rename and Save as look (G14, LoRAs toggle only when the take used LoRAs), Save as element (G15). 3.5 h.
- `gallery/revoice.tsx` 1040 × 760 (G16, open point 11), `gallery/upscale.tsx` (G17, open point 12),
  `take/code-edit.tsx` chips and "Re-render · 0 tokens" (G18). 12 h.

Contract (first): openapi `GET /v1/studio/takes` `order` adds `longest` (studio sorts by the take's duration);
actions.json gallery `sort` enum adds `longest`. studio_service: the order and a test. Assistant: the sort value.
helm mcp: none (`search_takes` keeps its args). Contract tests: grep `takes?order` / `order=`. e2e:
`create-gallery-journeys.spec.ts`, `studio.spec.ts`. Design system: TakeCard, TakeDialogs, MediaViewer,
RevoiceDialog, UpscaleDialog, FilterChips. Risk: medium.

### P4 · Create (≈ 145 h; may ship as P4a composer and inspector, P4b pickers, P4c code shot and graph)

- **P4a** (≈ 52 h): Create S1–S3 (session ▾ in a `PageHeader`, kind tabs and workflow ▾ on the header line, shape
  chips by Generate, strip as cards with "seed · length" and a 4 / 14 counter, one "2 problems · Graph ›" chip);
  CD1–CD6 (Inspector groups Inputs/Shape/Quality, music composer, voice modes, sound and media inputs, reference and
  first-frame chip menus). Files: `create/create.tsx`, sessions, workflows, prompt, form, refs, frame-in, audio,
  dialogue, rows, source.
- **P4b** (≈ 63 h): CD7–CD13 on one `PickerShell` (All/Starter/Mine + New, group chips, row ⋯, grey reason inline,
  "0 / 8 Cancel Use", step 2 for New look/element/voice), with Cards 2.4 (⋯ on tiles, replaces ✎ / ✕), 2.7 (one
  `PickerTile`, open point 3), 2.8 (voices: one scroll, open point 8), 2.11 (Delete with Undo on Looks, LoRAs,
  elements, voices; `assistant/tools.tsx` drops them from `confirms`); sessions menu; workflow picker with Get,
  memory bars, Run on. Files: `create/visual-picker.tsx`, looks, loras, elements, voices, style-picker, sessions,
  workflows, memory-chip, run-on, `gallery/picker.tsx`.
- **P4c** (≈ 30 h): CD14–CD16 (code shot in Create, its wait bar and failures, Graph header/toolbar/panel/Explain
  run/Compare). Files: `create/code.tsx`, code-form, `graph/graph.tsx`, panel.tsx, graph.css. The owner uses code
  shots live: warn before a dev restart.

Contract: none, unless CD5's "Set part…" needs a rows item's media in/out (checked first; if missing, a contract change
before CD5, logged as a 16-row). Assistant: the screen summary's `errors` lines (S3) and the Undo line on deletes
(2.11). helm mcp: none. e2e: `create-gallery-journeys`, `code-shots`, `style-picker`. Design system: KindTabs,
PromptBox, SettingsDrawer, PickerShell, PickerTile, LyricsBox, MentionsPicker, CodeShot, GraphNode. Risk: medium
(`create.tsx` 4.6k lines; e2e selectors).

### P5 · Settings, Models and system (≈ 160 h; may ship as P5a Settings shell and AI, P5b Models and LoRAs, P5c Studio admin)

- **P5a** (≈ 72 h): HubSystem S1 (one Settings: You — Account, Appearance, Memory; AI — Assistant, In pipelines,
  Providers, Plugins; Studio — Users, Hosts, API keys; counts; non-admins see You only; same URLs; `/hub` and
  `/system` redirect), S2–S4, HubFull H1–H12 (Assistant model setup side panel and key states, plugin setup states,
  editors as dialogs, In pipelines default model and session names, providers edit/add/menu/test, plugins panels
  and states), S11 (password as a dialog, Sign out), M17. Files: `app/(app)/settings`, hub and system pages,
  `components/settings.tsx`, hub.tsx (becomes the nav), shell.tsx, `assistant/page.tsx`, `admin/agents.tsx`,
  `admin/providers.tsx`, `plugins/plugins.tsx`.
- **P5b** (≈ 55 h): HubSystem S5–S7, ModelsSystem M1–M11 (rows with dots and tooltips, Downloads chip, variant
  panel and states, add-ons as rows, Copies ›, Download/Licence/Delete dialogs, folders popover and editor, LoRA rows
  and dialogs), Cards 2.10's installed/empty look on rows. Files: `models/models.tsx`, folders.tsx, loras.tsx.
- **P5c** (≈ 33 h): HubSystem S8–S10, ModelsSystem M12–M16 (hosts without a side panel, host settings dialog,
  resident list; users table and dialogs; API keys Active/Revoked with counts and Revoke; Run on menu states).
  Files: `admin/hosts.tsx`, users.tsx, apikeys.tsx, `create/run-on.tsx`.

Contract: none (Tavily deferred, open point 10). Assistant: text only — `pipelines_service/assistant_knowledge.md`
("Hub (/hub)…" → Settings › AI / Studio) and `web_service/lib/assistant.ts` labels; `navigate` routes unchanged.
helm mcp: none. Gates add pipelines_service `make test lint`. e2e: `admin-journeys`, `assistant-journeys`,
`skills-journeys`. Design system: Rail, PhoneDock, SettingsSection, SetupSteps, ProviderPick, FolderStrip/Row, Table.
Risk: medium (routing, admin 404s).

### P6 · Magic (≈ 157 h; may ship as P6a board shell, P6b dialogs, P6c stages and small surfaces)

- **P6a** (≈ 44 h): MagicTimeline S1–S5, S10 (compact header "16:9 · 24", stage chip, Versions popover, one main
  button by state + Send ▾, first use, player dock — open point 2, Magic ⇄ Timeline link), Cards 2.5 (dense block by
  width), 2.9 (board list rows), Dialogs 4.7 (shortcuts sheet on `?`, generalising timeline/tools.tsx `Sheet`), MD16
  (To fix list as a "⚠ N" chip), MD17. Files: `magic/board.tsx`, lanes.tsx, magic.css, player.tsx, send.tsx,
  use-board.ts, press.ts, boards.tsx.
- **P6b** (≈ 63 h): MD3–MD5 (asset dialog, box popup, asset menu), MD7 (frame dialog), MD9–MD11 (block dialog,
  Takes/History/Notes, code shot dialog), MD14–MD15 (Send dialog; Export through T1's dialog). Files:
  asset-dialog.tsx, sheet-spec.tsx, frame-dialog.tsx, block-dialog.tsx, request.tsx, code-dialog.tsx, send.tsx,
  `timeline/dialogs.tsx` (shared Export, after P7's TD1 if P7 runs first).
- **P6c** (≈ 50 h): MD1, MD2, MD6, MD8, MD12, MD13, MD19, MD20 (stage menu and pages, scene panel and dialog, Look
  as a stage page, Animatic in the dock, multi-select panel, Versions rows, Add dialog, small bars).

Contract (first): actions.json `board.export`, `board.send`; `multi.align` (open point 14); a `stage.*` item if MD1
needs one; MD19's `empty.*` ids kept. Assistant: presses them; MD17's card text. helm mcp: none (`edit_board` ops
unchanged). e2e: `magic-journey`, `magic-code`. Design system: FixList, MagicBoard header, CanvasDialog (with P7),
MagicBlockDialog. Risk: medium-high (`board.tsx`, `block-dialog.tsx`).

### P7 · Timeline (≈ 86 h)

Frames: MagicTimeline S6–S9 (header with ↶ ↷, tool row, short track labels; I/O range chip with Add Shot/Line, Split
in the tool row and S only; New shot as a dock; side panel Inspect/Add tabs and clip ⋯), TD1–TD11 (Export one height
in every state; Sequences popover; New sequence; Re-render with Own settings/Draft/Final; inspector deep states;
track panel and Duck; marker panel; New line as a dock; slip readout; shortcuts sheet), MD18 + T4 as one dialog in
`components/fit.tsx`, Dialogs 4.6 (side panel facts, "Size and fps…", "Keys ?"). Closes **row 17** (one Re-render…
in the rebuilt clip menu, with a test). Files: `timeline/editor.tsx`, tools.tsx, lanes.tsx, shot.tsx, add.tsx,
detail.tsx, dialogs.tsx, sequence.tsx, line.tsx, `fades.tsx`, `fit.tsx`, `magic/canvas.tsx`.

Contract (first): actions.json `marker.go_to`. Assistant: presses it; `ruler.*` labels; check `timeline/assistant.ts`
`open:"shot"` prefill against the dock. helm mcp: none. Contract tests: grep `export/plan`, `marker`. e2e: the
timeline parts of `studio.spec.ts`. Design system: TimelineClip, ExportDialog, CanvasDialog, TimelineTools.
Risk: medium (`editor.tsx`).

### P8 · Pipelines (≈ 120 h; may ship as P8a list and batches, P8b graph editor)

- **P8a** (≈ 52 h): PipelinesEntry P1, P2, P5–P8 (Pipelines | Batches tabs and table, one main button per row + row
  menu, breadcrumb and J/K, batch header and progress with browser "~N min left", Pick as culling, execution attempt
  tabs), PD7–PD10 (attempt grid, Run again, New batch with "Local only ⌄" = Dialogs 4.2, row and step menus).
  Files: `pipelines/pipelines.tsx`, batch.tsx, review.tsx, execution.tsx, run-table.tsx, new-batch.tsx,
  `app/(app)/pipelines/page.tsx`, kit.tsx (crumbs).
- **P8b** (≈ 68 h): P3, P4, PD1–PD6 (graph editor at 1440 × 900 and the last-batch drawer, aside 340, Memory dialog,
  one node inspector for every node kind, Judge test inline, Studio view like Create, director chat). Files:
  `pipelines/editor.tsx`, canvas.tsx, memory.tsx, judge-test.tsx, studio.tsx, chat.tsx, `graph/panel.tsx`.

Contract (first): openapi `PATCH /v1/studio/memory/{item_id}` (only DELETE exists; studio_service route, owner
scoped, test); actions.json `batch.*`, `row.*`, `step.*`, `pipeline.duplicate`, `node.disconnect`. Assistant: presses
them; the batch egress note in `pipelines/assistant.ts` keeps its text. helm mcp: none. Gates add studio_service.
Contract tests: grep `/batches`, `/memory`. Design system: SubmitEgress chip, PipelineGraph, JudgeReview, Execution.
Risk: medium-high (`pipelines/editor.tsx`).

### P9 · Assistant (≈ 61 h)

Frames: AssistantGlobal G1–G10 (drawer with Full screen/Float/Minimize, setup and off states, thread with "Best
next" and answer/step/take menus, one confirm card with Always allow and the waiting card pinned above the composer,
steer and stop, **G6 = row 10** "Claude limit reached · resets 4:30" as a notice bar with the composer off, chats list
with search and menu, Memory tabs with counts and inline edit, minimized pill, model card info only / Auto tip / @
picker), Create S4–S6 (docked header "Sees: Create", header menu, footer model info). Files:
`assistant/assistant.tsx`, answer.tsx, tools.tsx, library.tsx, `lib/assistant.ts`, shell.tsx, `magic/press.ts`.

Contract (first): a provider usage-limit `AssistantError` code with `resets_at` in openapi and
`messages/assistant.schema.json`; pipelines_service maps the bridge's 503 text to it; studio passes it through.
Assistant: the notice; helm mcp prints the same detail. Gates add pipelines_service and studio_service; contract
tests: grep the assistant error codes. e2e: `assistant-journeys`. Design system: AssistantDrawer, AssistantMinBar
(pill), AssistantCard (confirm card). Risk: medium (`assistant.tsx`).

### P10 · Mac app and entry (≈ 41 h)

Frames: Tokens 5.4 (one sign-in, see corrections), PipelinesEntry P9–P12 (Welcome page, Mac first run in a macOS look
with the models-folder step, VM settings steppers, trimmed Sign in), AssistantGlobal G13 (page error, sign-in error,
Session ended), G14–G16 (start/failure/down/load pages, warnings with the real volume name, update window and
native menus), HubSystem S12 (Mac Settings window follows the theme over the preload bridge; Not found gets Home;
`app/(app)/[...section]` removed). Files: `desktop/src/stack.ts`, main.ts, rules.ts, steps.ts, `ui/setup.ts`,
setup.css, `ui/settings.ts`, settings.html, `ui/update.ts`, `ui/studio-preload.ts`; `web_service/app/welcome`,
`app/(auth)/auth-form.tsx`, signin page, `app/(app)/error.tsx`, not-found.tsx.

Contract: none. Assistant/helm mcp: none. Gates add `desktop` `make test lint`, plus a Mac app build and one first-run
walk on a scratch stack (never the dev stack). Design system: SignIn, Desktop screens. Risk: medium (auth cookies in
Electron).

## Sizes

| Phase | h |
|---|---|
| Step 0 originals and design system | 50 |
| P1 foundations | 67 |
| P2 menus and cards | 47 |
| P3 Gallery and take dialogs | 76 |
| P4 Create | 145 |
| P5 Settings, Models, system | 160 |
| P6 Magic | 157 |
| P7 Timeline | 86 |
| P8 Pipelines | 120 |
| P9 Assistant | 61 |
| P10 Mac app and entry | 41 |
| **Total** | **≈ 1,010** |

Contract changes in all: one route (memory PATCH), one order value (`longest`), one `AssistantError` code, and
actions.json ids (P2, P3, P6, P7, P8). No message or registry change.

## Open points for the owner

Each has a default the build takes until the owner says otherwise.

1. **Menu open motion** (Menus 1.10 "120 ms open?", Shell 3.7). (a) Menus and popovers instant, 120 ms only on hover,
   press and selected; (b) 120 ms open on menus too. **Default (a)**: the design system's Motion rule today; (b) costs
   1 h (CSS) and a Motion rule change.
2. **Player dock** (MagicTimeline S5, owner decision). (a) Docks in the side panel when it is open, floats when
   closed (both Afters); (b) always floats. **Default (a)**, 8 h; (b) saves ~4 h.
3. **One shared picker tile vs Elements rows** (Cards 2.7 vs CreateDeep CD9). (a) One `PickerTile` for Look, LoRA,
   element and voice; (b) Elements keep rows. **Default (a)**: one component, ~5 h; (b) adds ~3 h for a second look.
   Where the LoRA strength slider goes on a tile: default a sub-line that opens a small slider popover.
4. **What went in's place in menus** (Menus 1.2, owner call). (a) Group 3 (Take), with "Save as… ›" holding element,
   look and pipeline; (b) first row as today. **Default (a)**, built in P2's 10 h; (b) costs the same.
5. **Settings API keys as a full-height panel**. (a) Full-width table with Active/Revoked and a row menu, Revoke as a
   dialog (HubSystem S10, M16); (b) a full-height side panel per key. **Default (a)**, 4.5 h; (b) adds ~4 h.
6. **Export… or Download** (Menus 1.6 vs G7, G11, 1.9). (a) "Export…" everywhere, audio "Export › MP3 · WAV";
   (b) "Download" for a take, Export only for sequences. **Default (b)**: a take is a file you fetch; Export means a
   render. Same cost.
7. **Rail tint per theme** (Shell 3.1, owner decision, not drawn). (a) None; (b) a rail panel tint per theme.
   **Default (a)**; (b) needs a board frame first, ~2 h build.
8. **Voices picker** (Cards 2.8, two Afters). (a) Tabs with counts; (b) sections with "Show all". **Default (a)**,
   4 h either way.
9. **Model switch in the Assistant drawer** (Create S6). (a) Info only, "Change in Settings"; (b) a per-user or
   per-thread model override. **Default (a)**; (b) is a contract change plus the agent, ~M 10 h.
10. **Tavily search** (HubFull H4). (a) Free (DuckDuckGo) and Brave only; (b) add Tavily. **Default (a)**; (b) is a
    contract change and a pipelines adapter, ~6 h.
11. **Revoice consent line** (G16: "I can use this voice", the cloning explanation dropped). (a) Keep one plain
    sentence that says the voice is cloned and you have the right to use it; (b) the board's short line. **Default
    (a)**: a consent text should say what it consents to; ~0.5 h.
12. **Upscale confirm** (G17 drops "Upscale … to W × H? Upscale / Not now"). (a) Dropped; the button shows
    "Upscale · ≈ 3 min" and Fits / Too big; (b) keep it above 4K. **Default (a)**; (b) 1 h.
13. **Toast timers** (Dialogs 4.3 6 s vs today's 10 s Magic / 8 s Gallery Undo). (a) 6 s, 10 s when it holds Undo;
    (b) 6 s for all. **Default (a)**.
14. **Multi-select Align** (MD12, undefined). (a) Starts to the first selected block; (b) to the playhead; (c) drop it.
    **Default (a)**, ~2 h, a new `multi.align` id.
15. **Kind colours** (Tokens 5.3): Voice goes orange → pink, Image becomes lavender, in every badge, orb and Dialogue
    block. (a) As drawn; (b) keep today's. **Default (a)**; parchment contrast checked.
16. **Dock labels 11 px** (Tokens) vs 10 px (Shell). **Default 11 px**; if the admin rail overflows at 900 px tall,
    labels hide under 860 px.
17. **Mac first-run heading** "Sign in" while it makes the admin. (a) "Sign in"; (b) "Your account". **Default (b)**:
    it is not signing in to anything yet; then the app signs in for you.
18. **Rail badge scope.** (a) Queued and running batches; (b) plus Create runs. **Default (a)**; (b) ~2 h. The
    Shell board's "Timeline 2" badge is not built (nothing defines it).
19. **Gallery "Longest" sort.** Kept, studio sorts by the take's duration (P3). Drop it to skip the contract change.
20. **Delete with Undo in the browser** (no restore API; closing the tab keeps the item). Default as is; a server
    restore endpoint is ~M 6 h and a contract change.
21. **Fast / Best model tags** (Cards 2.10): derived (smallest installed variant Fast, largest Best). A registry field
    is a contract change.
22. **Timeline header's Cast, Look and render total** (S6 drops them). Default: Cast and Look as chips in the New shot
    dock and Sequence settings; the render total in the sequence's ⋯ menu.
23. **G8's "live bugs 1 and 2"** are not named on the board. Default reading: the stuck "Reading…" with no error, and
    Memory tabs without counts; both are built in P9.
24. **Magic stage chip** shows the first stage not done (not a fixed order); **"Run N"** counts the selection when
    there is one, else the blocks to do.
25. **Composer shape chips** (16:9, 5 s) and the Inspector's Size and Length are the same controls (one popover each),
    not copies.
26. **Create's header** (S1 with a session chip) replaces the 40 px hero title.

## Decided by the owner (2026-12-08)

"Take all defaults": every open point above takes its recommended default; the owner may change any later.

## Decided overnight (2026-12-08, owner asleep: "take necessary decisions")

- Round 1 built P2 to P10 in worktrees and merged them on alpha.11 (pushed to alpha.12); one API bump, 1.143 to 1.144 (GET /takes order=longest, PATCH /memory/{item_id}, AssistantError provider_limit, AssistantThreadPatch title).
- Menus: one generic `menuGroups()` plus `takeGroups()`, not one `takeMenu(t, place)` (each place's rows differ). Greyed reasons show in our own tip (aria-describedby), not the browser title.
- Level: Louder, Quieter and Reset level became one "Level ›" slider (block.level, sound.level pressed with a dB value).
- Batch row menu uses place `batch` (the contract pattern rejects `batch_run`); "Copy inputs" copies the first 200 rows as JSON lines.
- Each Delete in the new menus (Looks, Workflows, Sequences, Memory) opens that place's own confirm.
- Every Settings link from the Assistant goes to the one Settings page (`/settings?tab=assistant`).
- Gallery delete runs with Undo: the take hides at once, the DELETE goes when the toast ends.
- Row 18: Play shows a dissolve, fade or wipe as a dissolve on the cut; a true fade through black or wipe in Play needs a new clip field (left open).
- G8's "Fit" chip and the card's "↔" mark were not built: the boards do not say what they do.
- Round 2 builds what each phase left (Create CD2 to CD16, Magic P6b and P6c, Gallery G16 and G8, Timeline TD6 and TD1, Settings H and M frames, Pipelines PD3 and PD5), then the design system and a signed-in browser check on the test stack.
- Round 2 (API 1.145: Timeline.from_board, actions speaker.*, media.*, stage.*, look.remove_colour, empty.add): Create CD2 to CD16 and S9 (Create's Take tab is the Gallery's TakePanel), Magic P6b and P6c, Gallery G16 and G8 handles, Timeline TD6 and TD1, Settings H and M frames, Pipelines PD3. Run on keeps CD13's one-line rows with M15's words.
- Round 3: Gallery header on one line, View ▾ holds Group and Sort (S7); Create first use as a chip row, All settings on the header line for every non-code view; video Size as W × H, the stage size on hover; Show in Gallery opens /gallery?take=; Create takes ?style= for a code style's Use in Create; PD5 rows only in the pipeline Studio (Create keeps CD1).
- Where boards disagree, the build follows: G15 Save as element as CD8; Fit wording left as is (Magic "Center crop", Timeline "Fill").
- The design system records what the code does ("As built" sections) where code and board differ.

Left open (small, for the owner's look): G12 a code take's prompt (studio sends none), G18 Edit code shot options as chips, G8 Fit ▾ (meaning unknown), G11 star button, G17 peak bars, TD1 Export as rows, TD2 thumbnails, Cards "↔" mark, the `helm run` line for code shots (no CLI path), Settings ids for the Assistant, CD15 and MD3 not seen in a browser, Playwright e2e not run (Chromium not installed), the Mac app frames (P10) not walked in a built app, a true fade through black or wipe in Play (row 18).
