# 46 · The Assistant gets full control of the app

alpha.9 row 14 (owner, 2026-11-29: "how can we make assitant have more control over the app"; to the five-point
proposal: "Yes, write the plan"). Design only; board docs/mock/AssistantControl.dc.html (how it shows it checked).

Today (plan 18 §22.4-22.7): each screen registers a hand-picked list of named actions (`contracts/tools/actions.json`,
`useScreenTools` in web_service/components/assistant/tools.tsx) and a summary that `fitScreen` cuts silently to fit
15 000 characters; Magic registers four actions (select, openBlock, play, scrub) and edits through the server tools
(`try_board_edit` / `edit_board`). The right-click menus (web_service/components/magic/menus.ts, the Timeline's in
editor.tsx, the rest through `openMenu`) can do far more than the Assistant, and nothing notices when a new item
lands without an Assistant twin. Two failures on 2026-11-29 came from this: "check the error" in Create missed the
red line on an audio reference under 2 s (the summary had no errors), and a board read was cut at 8000 characters
before its Shots lane.

## Built on, not redone (one fix done, two in flight)

- Done (alpha.9 row 13, merged): `show_board` reads `blocks` / `lane`, a big board comes short with every block id,
  a tool result keeps 32 000 characters and a cut one says how to read less.
- Create's summary starts with `errors` (never cut) and each value says `default: true`; `greyed_options`
  (fix/assistant-create-errors).
- MiniMax H3 audio references under 2 s are padded, not refused (fix/h3-short-audio-refs, API 1.117).

This plan makes those three one rule for every screen.

## 1. The menu is the action list

- **One item type.** The shared menu's `MenuItem` (components/context-menu.tsx) gains `id`: a stable dotted name
  written in the builder (`block.turn_off`, `clip.split`, `lane.add_block`, `take.use_in.first_frame`), never taken
  from the label (labels change with state: Turn off / Turn on, "Extend · LTX-2.5 Extend"). Everything else the
  Assistant needs is already on the item: `label`, `keys`, `off` (the greyed reason), `checked`, `danger`, submenus
  (`items`) and `seconds` (the small value popover).
- **Two shell actions, not one per item.** `menu(on)` returns the menu of a thing as the user would see it: the
  screen builds it with its own builder (`blockMenu`, `laneMenu`, `assetMenu`, the Timeline's clip, gap, track and
  ruler menus, a Gallery tile's, …) from its live state, and answers `[{id, label, keys?, off?, checked?, danger?,
  value?, items?}]`. `on` is the thing's id (block, clip, take, lane, asset, join, track, marker) or `toolbar` for the
  screen's own buttons. `press(on, id, value?)` builds the same menu again at press time, finds the item, refuses it
  with its own `off` text when greyed ("Split at playhead · greyed: The playhead is not on this clip"), else calls
  its `onPick` (a `seconds` item gets `value`; a name asked with `askName` gets `value` as the typed name). The tool
  list stays small (the summary's 64-action cap holds) and a new item needs no Assistant code.
- **What the selection can do is in the summary.** The summary carries `items` for the current selection (or the
  open dialog): ids, labels and greyed reasons, one level deep, so the model rarely has to call `menu` first.
- **Shortcuts and toolbars use the same items.** A toolbar button renders from a `MenuItem` (`<ItemButton item>`: its
  icon, label as tooltip, `keys`, greyed with `off`), and one hook (`useItemKeys(items)`) binds each item's `keys` on
  the screen; the `?` shortcut sheet is listed from the same items. So a shortcut, a toolbar button and a menu item
  are one object with one id: the Assistant presses the id, whichever the user would have used.
- **Undo, greying and safety at the boundary, not per item.** When the Assistant presses, the screen hands the
  builder an `Act` whose costly calls are wrapped:
  - an edit (`edit(op)`) on Magic becomes the `board_edit` proposal it is today (drawn on the board, Apply /
    Discard); on the Timeline it is the typed `Op` save with Undo, as the `edit` action is;
  - a run (`run`, `views`, `fromBoard`, `rough`, Re-render, a shot kind) goes through `magic_run` or Generate under
    the ask rule and the Auto caps (API 1.93), never straight to the GPU;
  - a danger item that cannot be undone (delete a take, a board, a sequence, a snapshot) is the `delete` card; a
    danger item with Undo (Remove block, Remove clip) runs with Undo, as the user's own does;
  - a dialog item opens the screen's dialog and resolves on close, as `effect: dialog` does.
  Because the wrap is on `Act`, an item that forgets to say it spends still cannot spend without a card.
- **Yours only stays yours** (plan 18 decision 6): uploads, Export file, sign-in, theme, keys, providers, the
  licence tick. Such items carry `yours: true`; `menu` lists them so the Assistant can point at them, `press`
  refuses with "this one is yours: <label>".
- **Named actions stay.** The typed actions in actions.json (Create's `change`, the Timeline's `edit`, …) keep
  working; `press` is for everything else. helm mcp has no tab, so it keeps the server tools; the standing rule that
  every feature also ships as an MCP tool arg is unchanged.

## 2. It sees the whole screen

- **Every screen's summary has the same parts**, built from values the screen already holds:
  - `errors`: every red line as the user sees it, `{where, field?, row?, text}`, never cut. They come from one
    place: the shared ErrorNote / field-error component registers its text with the screen while shown, so a new
    form's errors reach the Assistant without extra code (Create's in-flight `errors` becomes this);
  - values with `default: true` when left at the default (Create's fix, on every form);
  - greyed controls with their reason (`off`), and `items` for the selection (above);
  - the selection, the open dialog (its name, fields, errors) and the player (`at_s`, playing, range, loop, muted);
  - notices shown in the last minute (toasts, the fix list's rows), runs and jobs going.
- **Short first, "read more" for the rest, never cut silently.** The summary aims at 6000 characters. A part that
  does not fit is left out whole and named in `more: [{part, what, chars}]` ("lanes.shots: 14 blocks, 9 400
  characters"). The shell action `readScreen(part, from?)` returns that part whole, in pages of 24 000 characters
  with `next`. `fitScreen`'s "…" cuts and its "the screen summary was too long" go; errors are never moved to
  `more`. The server side keeps the in-flight rule (a cut tool result says how to read less).

## 3. It checks its own work

- **After acting, read back.** When a step changed something (a line with Undo, an Apply, a card's Yes, a run that
  finished), the agent's next model call gets the screen as the actions left it (already sent) plus one plain
  instruction: compare it with what was asked before replying. The graph adds a `check` step: a reply that says done
  after a change with no read since is sent back once with "read it back first".
- **Look when it is a picture or video.** For a changed or new image or video take, it looks: `board_frame` /
  `timeline_frame` say what plays at a time (free), then `look_at` on that take or frame (the local vision ask, one
  per change). Sound is checked by its take facts (length, level, has sound); `listen` only when the ask was about
  how it sounds.
- **Only says done when it matches.** The action list gets a check line: "Checked · <what it compared>" with a
  small frame when it looked, or amber "Doesn't match · <what differs>". On a mismatch it tries a fix within the
  same rules (an Undo-able edit, or a card for anything that spends), at most two rounds, then stops and says what it
  saw and what is left. It never re-runs GPU work to fix without a card.
- **Limits, said plainly.** A remote model that cannot see images still checks through `look_at` locally; with no
  vision workflow runnable the line says "Not checked by eye: no vision model on your machines". `look_at` sees
  three keyframes of a video, not motion; it judges what is in the picture, not taste. Checks count in the existing
  caps (model calls per message, 200 `look_at` an hour).

## 4. A test fails when something has no Assistant twin

web_service vitest, no contract stack (the menus are pure builders):

- every menu builder, called over fixture boards, sequences, takes and forms (each item state: greyed, ticked,
  submenu), returns items that all have an `id`, and each id is listed under its screen in actions.json `items`
  (and each listed id is reachable from some builder: no stale ids);
- every toolbar button and every `?` sheet entry on each screen renders from an item with an id (a button with an
  `onClick` and no item fails, unless it is in the screen's short `yours` list);
- every error a form shows (fixtures in their error states) is in that screen's summary `errors`;
- `press` on a greyed item answers its `off` text; `press` on a spending item ends at a card in fake mode.

pipelines_service gets one test that every actions.json `items` entry is offered on its screen.

## 5. Today's failures become replay tests

Recorded from the 2026-11-29 chats (screen JSON, tool results, with the fake provider scripting the model's calls),
in pipelines_service/tests and web_service/tests:

1. **"check the error" in Create**: a Create screen with an audio reference under 2 s and its red line. The model
   must receive the error uncut and first ("fix these first"); the scripted reply names it. With the H3 pad (1.117)
   the same screen now has no error and the row reads `0.9 s · padded to 2.0 s`: the replay checks both.
2. **The board read cut at 8000 characters**: a board whose show_board answer is over 24 000 characters. The model
   gets it short with every block id and the note; the scripted `show_board lane=<shots>` gets the Shots lane whole;
   the scripted edit of a Shots block's request applies.
3. New ones join as they happen: a failed chat becomes a fixture before its fix is built.

Live-model evals (a real provider on the same fixtures) are a manual `make eval`, out of the gates.

## Contract changes (the next free API version after 1.118; the build picks the number)

- `contracts/tools/actions.json`: shell actions `menu` {on}, `press` {on, id, value?} (effect from the item) and
  `readScreen` {part, from?} (effect `read`: a quiet line "Read <part>"); per screen `items`: {id: {on: [thing
  kinds], effect: line | undo | card | dialog, card?, value?: schema, yours?}}.
- `AssistantScreen` (openapi.yaml and its twin in messages/assistant.schema.json): `errors` (≤ 100, never cut),
  `more` (≤ 32), `items` (≤ 64), `dialog`, `player`, `notices`; still at most 16 000 characters in all.
- `AssistantLine`: `check` {state: matched | differs | not_checked, text ≤ 200, frame?: {take_id} | {board_id,
  at_s} | {timeline_id, at_s}}; `evt.assistant.step` carries it.
- contracts/README.md, Assistant: the menu as actions, the summary's parts and read more, the check step.
- No new server tool; catalog.json unchanged (readScreen is answered by the tab, which built the summary).

## Phases (smallest useful first)

1. **Read more and errors everywhere** (≈ 6 h): `more` and `readScreen`, `fitScreen` without silent cuts, the
   ErrorNote registration, `default: true` beyond Create; replay tests 1 and 2.
2. **Magic and Timeline menus as actions** (≈ 12 h): `MenuItem.id` in menus.ts and the Timeline's menus, `menu` /
   `press`, the wrapped `Act`, actions.json `items`, `items` in the summary; the coverage test for these two screens.
3. **Check your work** (≈ 8 h): the graph's `check` step, the check line and its frame, the limits; the board's
   frames built; the design system's action list gets the check line.
4. **Toolbars and shortcuts from items, then every screen** (≈ 14 h): `<ItemButton>`, `useItemKeys`, the `?` sheet;
   Create, Gallery, Models, Pipelines, the libraries; the coverage test on every screen, toolbars and form errors.
5. **Assistant guide** (≈ 2 h): assistant_knowledge.md and the Magic director's guide say "use the menu: menu, then
   press; read more when `more` names it; check before done".

Full `make test` once at the end of the build.

## Risks

- **Cost.** A check adds about one model call per change and at most one `look_at` (local GPU, seconds). The
  smaller summary (6000 instead of up to 16 000) saves more tokens than the check adds on most turns. Both count in
  today's caps; two fix rounds at most.
- **Safety.** Anything that spends or deletes still asks through its card, enforced at the `Act` wrap, not by item
  tags; Auto mode's caps are unchanged; injected text in a block name or take title is data in the fence, and an
  item label is never an instruction.
- **Drift.** Ids are hand-written; the coverage test is what keeps them and actions.json in step.
- **Stale menus.** `press` rebuilds the menu at press time and checks `off` again, so an item greyed since `menu`
  is refused with the new reason.
- **Big refactor of toolbars** (phase 4) touches every screen; it comes last and goes screen by screen.

## Calls made for the owner (review in the morning)

1. Two generic actions (`menu`, `press`) instead of one action per menu item: the tool list stays small and a new
   item reaches the Assistant with no extra code.
2. Item ids are written by hand in each builder and listed in actions.json, never taken from labels.
3. Cards are enforced where the screen spends (the wrapped `Act`), not by tagging items.
4. A Magic edit pressed by the Assistant is the `board_edit` proposal (Apply / Discard) as edit_board is today; a
   Timeline edit has Undo with no card, as today.
5. The named actions stay; nothing the model uses well today is removed.
6. The summary aims at 6000 characters; anything left out is named in `more`; errors are never cut or moved.
7. The check looks at a frame only for pictures and video, one `look_at` per change, two fix rounds at most, never
   a new GPU run without a card.
8. The check shows as a line in the action list ("Checked" / "Doesn't match"), with a small frame when it looked.
9. The coverage test is a web vitest over the pure builders plus one pipelines test, not a contract-stack run.
10. Live-model evals are manual, out of the gates.
11. Release row 14 (13 is the show_board fix). The H3 pad's branch also says row 13 and needs a new number when it
    merges.

## Decided by the owner (2026-11-29)

Owner, 2026-11-29: "yes build it", with these picks for the open questions:

1. The check looks at a new or changed picture or shot only when the ask was about how it looks (not by default).
2. The checked frame shows on the line only on "Doesn't match".
3. "Always allow" for Undo-able presses in a chat: yes.
4. After Magic and the Timeline, Create and the Gallery come first.
5. `press` on a dialog item may fill and save the dialog.

## Build notes

- **Phase 1** (API 1.118): `AssistantScreen.errors` and `more` are top-level parts of the summary, and the shell
  action `readScreen` {part, from?} reads a part left out (camelCase: action names are `^[a-z][A-Za-z0-9]*$`). It is effect `line` (its line reads
  `Read more · <part>`), not a new `read` effect: the drawer shows it like any other line. The red lines are read from
  the page as shown (every `role="alert"` and `text-bad` line outside buttons and the drawer), not registered by
  ErrorNote alone: the app has no shared field-error component (about 48 red lines are drawn by hand), so reading what
  is shown covers them all with no code per form. A screen's own `errors` (Create's per field and row, with `key`)
  come first; a shown line with the same text is not repeated.
- **Phase 2** (API 1.118, same version: alpha.9 not released): `menu` and `press` are shell actions answered by the
  screen that has menus. `AssistantScreen.items` is an object `{on, title, items}` (the selection's top-level items,
  ≤ 64), not a bare list, so the model knows what `on` they belong to. Item ids were written into the builders once
  by a script from each item's place (`block.split`, `clip.mute_sound`, `lane.rename`) and are plain literals from
  then on; a part a thing names is its id (`block.move_to_lane.<lane>`). actions.json `items` lists them with the
  kinds of thing that hold them, and no `effect` per item: the wrapped Act decides what asks (an item that forgets
  to say it spends still cannot). Magic's press records the edit or run and shows the `board_edit` / `magic_run`
  card in the drawer (Apply / Run); it is not drawn on the board as the server's board_edit proposal is. The
  Timeline's menus moved out of the right-click handler into `menuFor(on)` (the same items), and a press there is the
  user's own pick with Undo counted in saved revisions. Pipelines asks the model again for a press id its screen
  does not list. A dialog item opens its dialog (pick 5, fill and save, comes with Create and the Gallery in phase 4).
- **Phase 3** (API 1.118): the model says what it checked through one new tool, `check` {state, text, frame?}
  (served by pipelines, read only, no card), because a line's state has to come from the model and a tool call is
  the one structured way it answers; catalog.json gains it (the plan's "catalog unchanged" was for readScreen). The
  `check` step is in the model node: a reply after a change with no check since is asked again once. Pipelines keeps
  the frame only on differs (owner pick 2). Look-only-when-asked (pick 1) is the tool's and the tail's wording, not a
  rule pipelines can test. "Always allow" (pick 3) is on the web's card of an Undo-able change (`ScreenCard.always`:
  Magic's pressed edits), per chat in this tab; Timeline presses never ask, so it is moot there.
- **Phase 4, first part** (owner pick 4: Create and the Gallery first): Create's take and failed-run menus and the
  Gallery's take menus moved out of their right-click handlers into builders (`takeMenuOf`, `failMenuOf`) with ids,
  and are `menu` / `press` actions (a generic press: the screen's own confirm dialogs stand for a delete, nothing in
  them spends); Download and Export file are `yours`. The Timeline's tool row is `on: toolbar`, built as items with
  the same callbacks and keys, and a test fails on a tool row button with no toolbar item. **Not built yet** (the rest
  of phase 4, each its own piece): toolbars *rendered* from items (`<ItemButton>`), `useItemKeys` and the `?` sheet
  listed from items; Magic's header as a toolbar; Models, Pipelines and the libraries; a dialog item filling and
  saving its dialog (owner pick 5). Phase 4 as planned refactors every toolbar; it goes screen by screen after this.
- **Phase 5**: assistant_knowledge.md has "The screen, its menus and checking your work" (errors first, readScreen for
  `more`, menu then press with what a greyed or yours item means, read back then check, look only when asked about
  looks, two fix rounds, never a GPU run to fix without a card); the Magic director's guide (§9) says the same for
  boards. A pipelines test holds both to it.
- **Phase 4, second part**: `ItemButton` and `useItemKeys` (components/item-button.tsx); Magic's header and board
  tools as `toolbar` items with Undo, Redo and Lane rendered from them (Run board and Stop runs ask on their cards);
  the Timeline's `?` sheet's Tools group listed from the tool row's items; Models' variant cards as actions (Cancel
  download on the stop card); owner pick 5 on the Gallery's Rename (fill and save with Undo). Each has a test, and
  a test fails on a Magic header or board-tools button with no toolbar item. **Still not built:** `useItemKeys` is
  not yet wired where a screen binds its own keys (moving Magic's and the Timeline's key handlers onto it is the next
  step: two handlers would fire twice); the Timeline's tool row and Magic's Snap, Insert / Overwrite, Play and Run
  board still render by hand (their items exist and the twin tests hold them); Pipelines (its list menu is not the
  shared menu yet; the canvas node menu has no ids) and the libraries' menus in Create (elements, LoRAs, voices);
  fill-and-save for dialogs other than the Gallery's Rename.
- **Phase 4, the rest** (owner, 2026-11-29: "complete all the assistant work then i will test"): Magic's own key
  handler is gone, its shortcuts are items bound by `useItemKeys`; the Timeline's tool row (`toolItems`, one builder
  for the buttons and the Assistant's toolbar) and Magic's board tools render from items; Pipelines' list menu on
  the shared menu and the canvas menus with ids as actions; Create's pickers' menus as actions (`useMenuTools`;
  the registry asks every screen on the path, newest first); Magic's board name menu; fill and save for every
  one-field name (above). **Left, and why:** the Timeline's keys stay on its own KEYMAP: it matches keys by their
  physical `code` (any keyboard layout), holds a tool while its key is down and merges key repeats into one edit,
  which `useItemKeys` (by `key`) does not do; its tool row's items take their keys from the same TOOLS list, so a
  key and its button still agree. Magic's snapshot menu (Restore, Rename, Delete) and Create's session list menu are
  not actions yet (no `on` reaches them). Multi-field dialogs open prefilled where they did and wait for you: an
  element's Edit, New batch, Re-render, Export, Make views' settings, the block and asset dialogs, Save as look,
  Clone and Design a voice, the Canvas and Sequence settings.

