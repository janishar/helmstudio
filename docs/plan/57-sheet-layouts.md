# 57 · Dynamic sheets: a spec of boxes per asset

Owner, 2026-12-01: "whay animals draws in human poses?" (a lamb drawn standing up), "what is a charecter has wings, for
bird etc", "will charecter … not fit in 2k image when wings animan fullbosy is there, can we make the sheet dynamic to
slect the section of the sheet", "can be a fantasy charecter", "make the charecter sheet dynamic with poses and unit to
fit the style sheet to capture it", "how will it pan to our existing processing of charecter sheet", then "yes rewrite
plan 57 and start the board". Build after plan 55 (faster tests); the board first, for the owner's OK. Status:
**built** (alpha.10 row 42, merged from feat/dynamic-sheets; owner: "approve the board, start build"): board approved
(docs/mock/SheetSpec.dc.html), spike done (below); the contract (API 1.128), studio, the web's box editor, the
Assistant and helm mcp built, reviewed and fixed. Not yet: dragging a box or its corners and box outlines on a made
sheet (the editor sizes by fraction chips). Row 40 (natural standing pose) shipped first as a stopgap. Then "yes update plan 57 and
also for every image to define grid this way". Studio's own draft (GET …/sheet-draft) uses word lists, not a model:
studio has no synchronous call to the Assistant's model (session naming goes through pipelines and back as events);
the Assistant drafts with its own model through the Magic director skill and hands `make_views` a spec.

## What the spike showed (2026-12-01, Qwen Image 2.1 Turbo, 2048 × 2048; Create session 0020f68c…)

Three hard cases (a winged dragon, a brass lantern with states, a bus stop with views), each with and without a guide
picture, then two retests of the failed bus stop on its seed:

- **A guide picture (empty outlined boxes as a reference) doesn't help:** the model draws its outlines and letters
  into the result, and it ignores uneven boxes anyway. Never send one.
- **Pixels and percentages in words don't hold** uneven widths: 60 / 40 came out 50 / 50; an exact pixel grid came
  out as three columns.
- **Plain fractions do** (the owner's wording): "Each row has exactly two panels: a wide panel on the left taking two
  thirds of the width, and a narrow panel on the right taking one third of the width. The two rows are the same height.
  Exactly four panels, no more." The drawn split landed on two thirds in both rows. One run: the build still checks.
- **Strong view words work:** "camera inside the shelter, standing behind the bench, looking out at the road through
  the open front" gave a true inside view; the plan needs still stronger words ("seen straight down, no walls or roof
  sides visible").
- **The same subject holds across boxes** in every run.

## The grid wording rule (every multi-panel picture)

Every picture studio asks for in panels (the new specs, and today's Turnaround, prop sheet, place sheet and any other
grid prompt) describes its grid the same way, so the model draws it where the cuts expect:

1. Rows first: "The sheet is N panels in R rows, split by thin white lines."
2. Each row: "The top row has exactly K panels: …", each panel's width as a **simple fraction** of the row (a half, a
   third, two thirds, a quarter, three quarters, the full width), never pixels or percentages.
3. Row heights the same way ("the top row takes two thirds of the height").
4. "Exactly N panels, no more. No borders, no labels or letters."
5. Then each panel by its place ("Top left, the wide panel: …") and its pose or view words.

Boxes snap to those fractions in the editor (halves, thirds, quarters per row; row heights in the same steps), so a spec
can never ask for a size the wording can't say.

**Cutting:** after a sheet is drawn, studio finds the panel edges (thin white lines: a fine edge finder, not a
threshold) and checks the count matches the spec (rows, then each row's panels). On a match it cuts along the found
edges, even where the model drew a box wider than asked (owner, 2026-12-02, after a seal pup's lying box came out 40 / 60
twice); only a wrong count marks the sheet "Layout off" with a Redraw, and panels fall back to the whole picture.

## The idea

A sheet is a **spec**: a short list of boxes on one 2K picture, each box a pose of the asset sized to fit its body.

- **Box:** name ("Running, side"), tags (`front`, `side`, `back`, `top`, `close-up`, `face`, `main`, free words such as
  `running`, `flying`, `climbing`), pose words for the prompt, and a place and size (x, y, w, h as fractions).
- **Layouts to start from** (a spec with ready boxes; the user can edit any of them):

| Layout | For | Boxes |
|---|---|---|
| Tall | people, elves, robots on two legs, standing birds, ghosts | today's character grid: 4 full-body (front, left, right, back), 3 head close-ups |
| Wide | four-legged animals, centaurs, dragons, mermaids | 2 × 2: front, side, back, head close-up |
| Flying | fairies, angels, birds in flight, winged dragons | one large wings-spread box, plus front, back, close-up |
| Serpent | snakes, sea serpents, long bodies | one long coiled box across, plus head close-up and a detail |
| Tiny | small creatures | the body large, beside a known object for scale, plus close-up |
| Prop / Place | as today's prop and place sheets | their current grids |

- **Every sheet is drafted from its context** (owner, 2026-12-01: "make every sheet dynamic as per the context"):
  characters, props and places alike. At Make sheet (and when the Assistant builds the breakdown), the spec is drafted
  from the asset's note and the scenes it's used in:
  - a character: the poses and expressions the scenes need (running, climbing, crying, flying), sized to its body;
  - a prop: the states and handling the scenes show (closed and open, held in a hand, broken, lit), plus scale;
  - a place: the camera angles the scenes need (from the door, toward the window, the counter close, night and day if
    both appear), plus a layout plan.
  The fixed layouts are starting points only; a sheet with no context (no scenes yet) uses its kind's default.
  Make sheet shows the drafted boxes before it runs; Make sheet again after the script changes offers a fresh draft.
  If the scenes show the character running or climbing, those poses get boxes. The user edits it in the asset dialog: pick a layout, change a
  box's pose words, add or remove a box, then Make sheet.
- **Body wording** in every prompt: the natural resting pose for its body (a person in a relaxed A-pose, a four-legged
  animal on all fours, a bird on its feet with wings folded, a swimmer or floater with no ground line, a snake coiled;
  wings, tails, fins and horns uncropped).
- **Anything with no fitting boxes** (a swarm, a living cloud) is a Freeform asset (plan 52).

## How it fits today's sheet processing

| Step | Today (fixed tables in magic_assets.go) | With the spec |
|---|---|---|
| Make sheet prompt | `sheetWords` per kind | built from the boxes in order: place, size, pose words |
| The sheet described to a model | `sheetLayout` per kind | built from the box names |
| One box cut for a panel | `sheetCells` fixed crops | the box's own x, y, w, h |
| Angle pick (row 30) | words → a fixed cell | words → a box by its tags or name; none → the box tagged `main` |
| Face kept (row 30) | the fixed front cell plus the pick | the box tagged `face` (else `main`) plus the pick |
| What went in (plan 54) | cell names from the table | the box's name |
| Which picture is a sheet | the view name (Turnaround…) | the same, plus the spec stored with that picture |

**Nothing existing breaks:** a sheet with no spec (every sheet made before this) reads as its kind's default spec
(Tall, Prop or Place), which matches today's grids exactly, so old panels cut the same boxes. No data migration.

## Work

1. **Board** (first; owner's OK before code): the asset dialog with the box diagram above Make sheet (layout chips,
   the boxes drawn to scale with their names, a box's pose words and tags in a popup, add and remove), a Wide sheet
   (a dragon or a horse), a Flying sheet (a fairy), the Assistant's drafted spec, and the panel that cuts a named box.
   One screen, no scrolling (CLAUDE.md "Dialogs without scrolling"). Real pictures where the board has them.
2. **Contract:** `MagicSheetSpec {layout, boxes[{name, tags[], pose, x, y, w, h}]}` stored with a sheet picture on
   the asset (beside its view name); Make views takes `spec` or `layout`; the default specs; README "Magic: sheets";
   fixtures; `make contracts-check`.
3. **Studio:** the three tables become reads from the spec (prompt, layout words, crops); the angle pick and face
   rule by tags; What went in names; the default spec for sheets without one; tests for every layout.
4. **Web:** the box editor in the asset dialog; What went in shows box names.
5. **Assistant and helm mcp:** draft a spec from the note and the script; make_views takes it.
6. **Design system:** the asset dialog entry and a SheetSpec component.
7. **Gates:** studio, web, pipelines, cli `make test lint`; `make contracts-check`; the touched contract tests; the
   full suite once. A release row.

## Follow-up: Save as layout

Owner, 2026-12-01 ("fine", to "Save as layout, so a custom layout shows up with Tall, Wide and the others"): a spec
the user built can be saved under a name and offered beside the built-in layouts for the next assets of that kind.
Built right after the main build lands (it is not in the first workflow's brief). Status: **built** (alpha.10 row 43; owner: "keep save as layout"; dragging boxes and outlines dropped: "dragging boxes was not part of the plan"). One table (migration 00082, owner-scoped), GET and POST /v1/studio/magic/sheet-layouts, PATCH and DELETE …/{layout_id} (API 1.129); saved chips after the built-in ones, Save as layout after Redraft, a saved chip's menu Rename, Delete; magic_kinds lists them and make_views takes `saved_layout` (board SheetSpec frame 9).
