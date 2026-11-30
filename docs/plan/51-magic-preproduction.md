# 51 · Magic pre-production

alpha.10 row 3. Owner, 2026-12-01: "i want to think a magic creation with character sheet, prop sheet, story board like
an actual high budget movie", then answers asked one by one (below), then "remove redundant features with coming of
this new feature", "delete older boards no migration" and "also update the skills with these new changes and
assistant instruction". Board: docs/mock/Preproduction.dc.html (frames 1-9). **Built** (2026-12-01, owner: "Yes, build
it"), phases 0 to 6 on branch feat/preproduction; the full suite and the release wait for the owner.

This is the umbrella plan. Plan 50 ([50-storyboard-panels.md](50-storyboard-panels.md)) is its storyboard stage and is
not repeated here; plan 50's Turnaround moved into this plan's Sheets section.

## The idea

A film studio does not shoot from a one-line brief. It goes, in order:

**script → breakdown → look book → character / prop / set sheets → storyboard → animatic → shot list → production.**

Magic today jumps from a brief to assets with loose views, one-picture frames and shots. This plan gives a board each
of those stages, joined so each feeds the next, and makes the Assistant use all of them.

| Stage | What it is on the board | Feeds |
|---|---|---|
| 1 Script | a Script lane: scene blocks (heading, action, dialogue) | the breakdown |
| 2 Breakdown | per scene: its characters, props and places (assets with notes) | sheets, frames' refs |
| 3 Look book | one Look per board: mood pictures, 5 colours, style words | every picture and shot run |
| 4 Sheets | one picture per asset: character, prop, place sheet | every reference |
| 5 Storyboard | frames with timed panels (plan 50) | shots |
| 6 Animatic | the panels played in time with the sound (plan 50) | the check before shots |
| 7 Shots | shots made from panels (plan 50's modes) | the Timeline |
| later | Shot list view | — |

## Decisions (owner, 2026-12-01, asked one by one)

1. **Order**: "Sheets" first.
2. **Character sheet**: "keep what we agreed earlier": plan 50's Turnaround, now this plan's character sheet.
   Expressions, outfits and a profile sheet: later.
3. **Prop sheet**: "One picture, like the turnaround": front, side, back and top views, a close-up of its key detail,
   a small human-scale silhouette for size, plain light background.
4. **Place (set) sheet**: "One picture, 4 views": wide establishing, reverse angle, a closer key area, a top-down
   layout sketch; the same light and time of day.
5. **Look book**: "Yes, in this plan": one Look per board, added to every run's prompt and references.
6. **Storyboard**: plan 50 as written; its open question 1 answered "Filled = a cut" (an empty Camera: the same setup
   goes on; a filled one: a new setup inside the same shot, `[Shot N]`). Plan 50's props question is answered by 3.
7. **Script and breakdown**: "Yes, last phase": a Script lane, and the Assistant breaks it into characters, props and
   places (assets with notes), then frames and panels.
8. **The Assistant**: "make the assistant rich in using these": every stage, through its tools and helm mcp, checking
   its own work by looking at the sheets and panels.
9. **Remove what this replaces**: "remove redundant features with coming of this new feature" (What goes away).
10. **Old boards**: "delete older boards no migration" (Old boards).
11. **LTX**: "ltx can also take storyboard references and character sheet like h3 verify from the internet":
    checked, it cannot; LTX takes the Film panels as timed keyframes (Storyboard, "LTX: keyframes, not references").

## Sheets (phase 1, built first)

A sheet is **one picture** of an asset showing every angle the film needs. It lands on the asset's sheet (its list of
takes) first, so it is the asset's reference picture everywhere. It is **only ever a reference**: never a shot's first
or last frame, never sent to the Timeline. The asset's sheet keeps separate views too: a view added by name ("Front",
"smiling", "in the rain coat") is its own take beside the sheet picture, as today.

Make views on an asset makes **its kind's sheet** by default (no view names needed). Names on the sheet:
`Turnaround` (a character), `Prop sheet`, `Place sheet`. "Sheet" (any case) as a view name means the kind's sheet.

### Character sheet (`Turnaround`)

Layout (plan 50, agreed): top row the full body four times in a relaxed A-pose, same scale and floor line: front, left
profile, right profile, back. Bottom row three head-and-shoulders close-ups: front, 3/4 left, 3/4 right. Plain light
grey or white studio background.

```
%s. %s. A character turnaround sheet in one square image, two rows. Top row: the same character four times, full
body, head to feet, neutral relaxed A-pose, same scale, feet on one floor line, evenly spaced: front view, left
profile, right profile, back view. Bottom row: three equal panels of head-and-shoulders close-ups of the same
character: facing the camera; head turned three-quarters toward the left edge of the picture; head turned three-quarters toward the right edge of the picture (the two turned heads face opposite ways). Plain light grey or white studio background, soft even
light, no scenery, no props, no text or labels. The same face, hair, outfit and colours in every view.
```

Size: square, **2048 × 2048** (owner, 2026-12-01: "2k"; the model's nearest on its grid, under its max).

### Prop sheet (`Prop sheet`)

```
%s. %s. A prop design sheet in one square image, two rows. Top row: the same object four times at one scale on one
base line, evenly spaced: front view, side view, back view, top view. Bottom row: a large close-up of its key
detail%s, and beside it the object next to a plain grey human silhouette for scale. Plain light grey or white
background, soft even light, no scenery, no hands, no text or labels. The same shape, materials and colours in every
view.
```

The third `%s` is ` (<the user's words>)` when typed ("the brass clasp"), else empty: the model picks the detail.
Size: square, **2048 × 2048** (owner: "2k").

### Place sheet (`Place sheet`)

```
%s. %s. A location sheet in one image, four equal panels in a two by two grid. Top left: a wide establishing view of
the place. Top right: the reverse angle: the camera turned around 180 degrees, looking back toward where the first view's camera stood, so the far wall of the first view is not seen. Bottom left: a closer view of its key area%s. Bottom
right: a simple top-down layout plan of the place, drawn as a clean line floor plan. The same place, light, weather
and time of day in every panel, no people, no text or labels.
```

The third `%s` as the prop's (" (the ticket window)"). Size: **the board's shape at 2048 long side** (owner: "2k") (16:9: 2048 × 1152,
so each panel is 1024 × 576; the model's nearest under its max). A place's note says its light and time of day
("rainy night, sodium street lights"), so every panel shares them.

### Common rules

- The first `%s` is the name with its note, as today's views; the second the Look book's style words when the board
  has a Look (`Style: hand-painted 2D animation, soft grain`), else empty. A sheet takes the Look's **words only**: no palette (it
  would tint the plain background) and no mood picture (it would bring scenery). A place sheet also takes the palette.
- Reference: the asset's first sheet take, unless No reference is on (kept, What goes away e). A remade sheet uses the
  old one as its reference, so a fix keeps the face.
- First on the sheet: making a sheet asks "Make it the first" (on by default); it then is the asset's picture for
  H3's `<Picture n>`, image refs and panel draws.
- Refused as a frame: an asset picked as a first or last frame uses its first view that is not a sheet; with only a
  sheet, 422 `Mara has only a sheet: add a Front view for a first frame`. "Use as first frame" is absent from a sheet
  take's menu.
- Not cropped into views: the model's grid is not exact; a needed single view is made by name.
- Cost: one image run per sheet. **Measured (phase 1, 2026-12-01)**: one 2048² Turnaround on Qwen Image Turbo int8
  (tiled decode, this Mac, in-process through the pack): **169 s** (encode 9 s, sample 151 s, decode 8 s), **peak
  30.9 GB** (decode; 21.9 GB while sampling). The layout came out right first time: four full bodies on one floor
  line, three close-ups, the same face and outfit, a plain background. A place at 2048 × 1152 is about 56% of the
  pixels: about 1 min 40 s.

## Look book (phase 2)

One **Look** per board: the film's visual rules, written once and put on every run that makes a picture.

- **Mood pictures**: 1 to 6 (uploads, Gallery takes, a board's takes). One is the **key** (the first by default),
  the only one ever sent to a model.
- **Palette**: 5 colours, each a hex and a short name ("rust", "deep navy"). Picking pictures fills it from them
  (the web finds 5 main colours, names each from a small colour table); each colour can be edited or typed.
- **Style words**: up to 400 characters: medium, era, lens, light, grain ("35 mm film, low-key light, wet streets,
  teal and amber, soft grain"). No people, no story.
- **Import from Looks**: a library Look (API 1.10) fills the words and pictures, as a copy.

### How it goes into runs

The Look's words are added once, at the end of the prompt: `Look: <style words>. Palette: rust, deep navy, warm
cream, bone, black.` The key picture is a reference only where a slot is free and the run is not a sheet of a person
or thing.

| Run | Words | Palette | Key picture |
|---|---|---|---|
| Character and prop sheets, named views | yes | no | no |
| Place sheet | yes | yes | no |
| Film panels, image blocks | yes | yes | yes, after the assets' pictures, when the model takes references |
| Sketch panels | no (the sketch sentence sets the look) | no | no |
| Shots, H3 References | yes | yes | yes, **at most 1 slot**, last, only when a slot is free |
| Shots, first and last frame (H3), LTX keyframes | yes | yes | no (the Film panels already carry it) |
| Voice, music, sound | no | no | no |

- **H3's 9 pictures**: the order is assets, panels, then the Look's key. The Look never pushes a run over 9: when
  the 9 are full it is left out, and the count line says so ("9 pictures (of 9): 2 assets, 7 panels · Look left
  out"). Its line in the prompt: `<Picture 9> is a look reference for colour, light and texture only, not for people
  or places.`
- **A frame's Sketch look**: Sketch panels skip the Look (the pencil sentence wins; a palette would fight it). The
  shot made from Sketch panels still gets the Look's words and key picture, so the film has the Look even when its
  storyboard is pencil.
- **Off for one block**: `request.look_book: false` (the dialog's Look switch; on by default).
- **Own Look** (owner, 2026-12-01: "own look option we can build"): a block (a frame, an image block, a shot) or,
  from phase 4, a scene can have its own Look, for a dream, a flashback or another time of day. `request.look_book`
  is `false` (off), absent (the board's) or a Look object (its own: same fields and limits as `MagicDoc.look_book`).
  An own Look **replaces** the board's for that block, never mixes with it; a scene's own Look reaches the frames and
  shots under it unless they have their own. The dialog's Look switch reads **Board · Own · Off**; Own opens the same
  Look panel for that block ("Copy board's" fills it). Right-click: **Look › Board / Own / Off**. The block shows a
  small Look dot when its Look is its own. Changing an own Look puts only its blocks out of date. The Assistant gives
  a block or scene its own Look only for a change of style the story asks for; the film's style stays on the board.
- **Change the Look**: every block it reaches goes out of date (its inputs include the Look), as a frame's change does
  today; the bar says "Look changed: 6 blocks out of date" with Run them.

## Storyboard, animatic, shots (phase 3, plan 50)

As written in [plan 50](50-storyboard-panels.md): frames hold timed panels (Action, Line, Camera; Film and Sketch
sets), Play as an animatic, shots built from panels in References (H3 default), First and last frame (H3) or Keyframes (LTX, below). Its open
question 1 is answered (a filled Camera is a new setup, `[Shot N]`); the sheets replace its Turnaround section. Panels
draw with their frame's assets' sheets as references and the Look (table above).

### LTX: keyframes, not references (checked 2026-12-01)

The owner asked whether LTX can take storyboard references and character sheets like H3. It cannot today:

- **Base LTX-2.5** (what helmstudio runs) has no reference mode: every image is a keyframe pinned to a frame index; a
  character sheet given as an image becomes a frame of the video
  ([ltx.io: character reference sheets](https://ltx.io/blog/character-reference-sheets-video-models),
  [ltx.io: multimodal conditioning](https://ltx.io/blog/multimodal-conditioning)).
- **No LTX option reads panels as a storyboard**; only H3's References mode does.

So in Magic: an **LTX shot from a frame uses its Film panels as timed keyframes**: each panel pinned at its start in
the shot (panel 1 at 0, the last panel at the end when it is the last beat), the panels' words as the timed prompt.
Sketch panels never go to LTX (they would become pencil frames): the dialog greys Sketch on LTX, "LTX: Film only".
Sheets never reach plain LTX.

Two LoRAs would let LTX take sheets as references; **neither is built in these phases**. They are a later model
choice for the owner (options shown, the owner decides; licence is not a filter):

| | Lightricks "Ingredients" IC-LoRA | Licon MSR V2 (community) |
|---|---|---|
| Takes | one composite reference sheet: each character a face close-up and a body turnaround, each prop a clean render, one location panel, on black, no text | up to 5 separate reference images |
| Model | LTX-2.3 22B only (no 2.5 version published) | LTX-2.5 |
| Use | strength 1.4, prompt `Reference sheet: … / Generated video: …` | a ComfyUI node we would port |
| Licence, access | ltx-2-community-license, gated | Apache-2.0 |
| Link | [huggingface.co/Lightricks/LTX-2.3-22b-IC-LoRA-Ingredients](https://huggingface.co/Lightricks/LTX-2.3-22b-IC-LoRA-Ingredients) | [huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference](https://huggingface.co/LiconStudio/LTX-2.5-Multiple-Subject-Reference) |

The Ingredients layout is close to our sheets; keep sheets one asset per picture with plain backgrounds so they can be
put together into one Ingredients-style sheet later (a studio composite, no model run).

## Script and breakdown (phase 4, the last)

- **Script lane** (lane role `script`, at most one, first on the board): **scene** blocks in time over the frames they
  cover. A scene block's request: `heading` (≤ 120: `EXT. BUS STOP – NIGHT`) and `text` (≤ 8000, screenplay lines:
  action as plain lines, dialogue as `MARA: Not again.`). The lane shows the heading and the first line; the dialog
  is a plain script editor (mono 13px).
- **Breakdown**: a scene's `refs` are its assets (the existing `MagicRef`, so no new field): its cast, props and
  places, shown as chips under the heading ("Cast 2 · Props 1 · Place 1"). A frame under a scene starts with the
  scene's refs.
- **The Assistant breaks it down** (the user presses Break down on a scene, or asks): reads the scene, adds the
  assets it lacks with notes (who or what and their look; places with light and time), sets the scene's refs, makes
  each asset's sheet, then frames by place and time and panels by beats (plan 50), lines from the dialogue.
- A pasted or uploaded script (a text or .fountain file) becomes scene blocks, one per heading; the board's length
  grows to fit (about 1 minute a page until frames say otherwise).
- Scene blocks never run, never go to the Timeline; Send skips the lane.

## Data (contract)

API: the next free after 1.126 for each phase as it is built; this plan assumes **1.127** for sheets and the Look book,
**1.128** for plan 50's panels (plan 50 said 1.127; it moves one), **1.129** for the script. Contract text: README
"Magic: sheets and the Look book (API 1.127)", "Magic: storyboard panels (API 1.128)", "Magic: script (API 1.129)",
beside "Magic: assets and the storyboard", whose Make views, Board frames run, shot from a frame and rough cut bullets
are rewritten to point to them (What goes away).

- **Sheets** (1.127): `MagicViewsCreate.views` absent or `[]` → the kind's sheet; a name `Sheet`, `Turnaround`, `Prop
  sheet` or `Place sheet` (any case) → the kind's sheet, stored under its kind's name; `detail` (≤ 120, prop and place:
  the key detail or area). `first` (default true): the take goes first on the sheet. `MagicAsset.views` names it. A
  sheet as first or last: 422 as above.
- **Look book** (1.127): `MagicDoc.look_book` `{words ≤ 400, palette: [{hex "#rrggbb", name ≤ 24}] ≤ 5, pictures:
  [take id] ≤ 6, key?: one of pictures}`; op `look_book {set}` (null clears; refusals `A look book keeps at most 6
  pictures.`, `Pick the key from its pictures.`, `A colour is #rrggbb.`). `MagicRequest.look_book: false` on any
  picture or video block. A run's inputs hash includes the parts of the Look it used.
- **Panels** (1.128): plan 50's Data section, without its "Old frames" bullet and its kept `style` (What goes away).
- **Script** (1.129): lane role `script`; block kind `scene` with `request.heading`, `request.text`, `request.refs`;
  `run_blocks` refuses a scene (`A scene doesn't run: break it down into frames.`).
- `GET …/boards/{id}?view=agent` and `show_board` carry `look_book`, sheets by name, scenes with refs.

## Studio

- `magic_assets.go`: `sheetWords` (the three prompts above) beside `viewWords`; `viewBlocks` picks the sheet's size
  (2048² character and prop; the board's shape at 2048 long side for a place); a sheet takes the Look's words (place: palette).
- `magic_runs.go`: the Look's words and palette appended in the standard request's prompt build; the key picture added
  to refs by the table; the H3 count leaves it out first; inputs hash; `look_book: false`.
- The first-frame refusal for a sheet; scene blocks never planned or run; Send skips the script lane.
- Plan 50's studio work as written there (panels, runs, shot build, `reads`, board_frame's panel).
- The old-boards migration (Old boards).

## Web

- **Asset dialog** (frame 1-3): Make sheet (one `key`, its estimate), the sheet big, the sheet's other views as
  thumbs; Add a view (the free name field, as today); the prop's and place's Detail field (one line); No reference
  kept; the settings chip shows the sheet's size.
- **Look book** (frame 4): a board toolbar chip "Look" (palette swatches in it) opens a side panel: mood pictures
  (6 slots, key marked, + adds from Gallery or upload), the 5 swatches with names, the style words box, Import from
  Looks, Clear. A block dialog's References area shows the Look's key as its last thumb (tag "Look") and a Look switch.
- **Script lane** (frames 5-6): scene blocks, the script dialog, breakdown chips, Break down (asks the Assistant).
- **Pipeline strip** (frame 5): over the board, the stages as steps with counts (Script 3 scenes · Assets 4 · Sheets
  3/4 · Look ✓ · Frames 5 · Panels 22 · Shots 2/5); a click goes to the lane or opens the panel. One line, no help text.
- Plan 50's web work as written there.
- **Menus** (shared menu, ContextMenus board): a sheet take: Open full screen, Make again, Make it the first, Take off
  the sheet (no "Use as first frame"); the Look chip: Edit look, Import from Looks, Clear look; a Look picture: Make it
  the key, Remove; a scene: Break down, Make frames, Edit script, Delete. Ids `sheet.open`, `sheet.remake`,
  `sheet.first`, `sheet.remove`, `look.edit`, `look.import`, `look.clear`, `look.key`, `look.remove_picture`,
  `scene.break_down`, `scene.make_frames`, `scene.edit`, `scene.delete`.

## The Assistant and helm mcp

The Assistant works the stages in order, the way a production does, and looks at what it made before moving on.

1. **Script**: writes or takes the script; scene blocks by heading.
2. **Breakdown**: per scene, its cast, props and places; adds the missing assets with notes (who or what and their
   look, never the film's style: that is the Look's); sets the scene's refs.
3. **Look book**: proposes a Look from the brief (style words, a palette, mood pictures from the Gallery or made with
   an image run); the user keeps or edits it.
4. **Sheets**: make_views for each asset (the sheet, no names needed), awaits, **looks at each sheet** (look_at): the
   same face in every view, the right outfit, nothing on the background; remakes with the old one as reference when
   off.
5. **Storyboard**: frames and panels per plan 50, each frame's refs from its scene; draws, looks at each panel against
   the scene and the sheets, redraws single panels; retimes to the lines and music.
6. **Animatic**: tells the user to play it before shots.
7. **Shots**: per plan 50, the H3 prompt in ref-en's six sections; the Look's words in it; asks on the card above the
   limit.

**Tools (same args in the Assistant and helm mcp; no new tool)**

| Tool | Change |
|---|---|
| `make_views` | `views` optional (absent: the kind's sheet); `detail`; `first`; the description says the sheet is the default |
| `try_board_edit` / `edit_board` | op `look_book`; a block's `request.look_book`; scene blocks on the script lane; plan 50's panel fields |
| `show_board` | `look_book`; each asset's sheet by name (which take is the sheet); scenes with heading, text, refs |
| `run_blocks` | refuses scenes; plan 50's `panels` |
| screen actions | the menu ids above (press): "make Mara's sheet", "break down scene 2", "clear the look" |

**Knowledge lines** (pipelines_service/assistant_knowledge.md, Magic boards; the Magic director skill follows):

- Work like a film: script → breakdown → Look → sheets → storyboard → animatic → shots. Do each stage before the next.
- A scene block is the script (heading, action, NAME: lines); its refs are its cast, props and places. Break a scene
  down by adding the assets it lacks (notes say who or what and their look, never the film's style) and setting refs.
- The Look book holds the film's style words, 5 colours and mood pictures; it is added to every picture and shot run.
- A block or scene can have its own Look (it replaces the board's there): only for a style change the story asks for
  (a dream, a flashback).
  Put style there, not in notes or prompts. Sketch panels skip it.
- make_views with no views makes the asset's sheet (a character Turnaround, a prop sheet, a place sheet): one picture,
  first on the sheet. Look at it before using it; remake it when the face, outfit or object differs between views.
- A sheet is a reference only, never a first or last frame; add a named view ("Front") when an asset must be a frame.
- H3 References: assets, then panels, then the Look's key, 9 pictures at most; the Look drops out first.

## Instructions and skills (each ships with its phase, never before)

Owner: "also update the skills with these new changes and assistant instruction". Every file below changes in the
phase that builds the feature it describes, in the same commit, so the Assistant never knows a feature that is not
there yet (or keeps teaching one that is gone).

| File | Phase | What changes | Check |
|---|---|---|---|
| `pipelines_service/assistant_knowledge.md` (Magic boards) | 1 | "Build from a brief in this order" becomes the pre-production order (breakdown → assets → sheets → Look → storyboard panels → shots; script added in 4); the Make views lines: no views = the kind's sheet, first on the sheet, a reference only, named views only when needed; "Still sizes" adds the sheet sizes; the white-background line covers added views | `test_assistant.py`: new asserts on the sheet lines; `"Front", "Side"` gone |
| same | 2 | the Look book lines (table's rule in two lines; style in the Look, not notes; Sketch panels skip it; the H3 order with the Look last) | asserts on "look_book" and "the Look drops out first" |
| same | 3 | plan 50's panel lines (Action / Line / Camera, filled Camera = a cut, References default, first and last, Animatic); the old frame lines go: "the words say the action, framing and move", "starting from its frame's picture", "style" | asserts the old phrases are gone |
| same | 4 | the script lines (scene blocks, refs = breakdown, Break down) | asserts on "scene" |
| `pipelines_service/assistant.py` | 1, 3 | `CHANGES` and the progress words already hold `make_views` and `run_blocks`; only the waiting line for make_views ("Making the sheet…") and, in 3, any `rough` / `style` words found by grep; no new tool | `test_assistant.py` system-prompt test |
| `contracts/tools/catalog.json` (`make gen` copies it to studio and pipelines) | 1, 2, 3, 4 | `make_views` description and mcp_description: the sheet by default, `detail`, `first`; `edit_board` / `try_board_edit`: the `look_book` op (2), panel fields (3), scene blocks (4); `show_board`: look_book, sheets by name, panels, scenes; `run_blocks`: panels (3), scenes refused (4) | `make contracts-check` (catalog schema), studio `assistant_magic_test.go` |
| `docs/guides/mcp.md` (Magic boards table) | 1-4 | the `make_views` row (sheet by default); `try_board_edit` and `show_board` rows name the Look, panels, scenes; one line on the pre-production order | read by hand; the catalog drives the tools |
| `plugins/magic-director/SKILL.md` (in-app skill) | 1-4 | §0 "The order" becomes script → breakdown → Look → sheets → storyboard → animatic → shots → sound; §1 notes hold who or what, never the style line (the Look holds it); §3 views → sheets (make_views with no views, look at each sheet, named views only for a frame); §4 frames → panels (plan 50); §5 shots from panels in References or First and last frame; the "style film / Sketch only when asked" lines rewritten to the frame's look | `test_assistant.py` director asserts (kept phrases stay; new: "make_views with no views", "filled Camera") |
| `plugins/magic-director/consistency.md` | 1, 3 | the chain becomes asset → sheet → panel → the shot's references (or panel 1 / last as frames); the "style line in every frame" rule becomes "the Look book" | same test reads it if a phrase is asserted |
| `plugins/magic-director/sample-plans.md` | 3 | block counts as frames × panels; sheets instead of views in the GPU budget | — |
| `plugins/cinematic-filmmaker/SKILL.md`, `character-sheet.md` | 1 | on a Magic board, use make_views' sheet (not the `character-sheet` recipe); Create keeps the recipe | skills test (`read_model_guide` phrases kept) |
| `plugins/animator/SKILL.md`, `model-sheet.md` | 1, 2 | the same board note; on a board the style line lives in the Look book | same |
| `runner_service/packs/minimax_h3/assistant.md` | 3 | a Magic panels line: in References, each panel is `<Picture n> is a storyboard reference for [Shot N] …` per ref-en 2.x (its own words quoted, not restated), assets first, panels, the Look last; a sheet picture is a subject reference, never a frame; in First and last frame, panel 1 and the last panel are the frames, the middle panels timed words | `test_guides.py`: caps (card ≤ 800, guide ≤ 24576) and new phrase asserts |
| `runner_service/packs/ltx/assistant.md` | 3 | Magic: the Film panels as timed keyframes (each at its start), their words timed; Film only; never a sheet (plain LTX has no reference mode) | `test_guides.py` caps and asserts |
| `runner_service/packs/qwen_image/assistant.md`, `minimax_h3_image/assistant.md` | 1, 2 | the three sheet layouts in one line each (studio writes the prompt; the guide says what a good sheet looks like and that it is reference only); Film panels take the Look's key after the assets' pictures | `test_guides.py` caps |
| h3-prompt-writing skill | — | **Not edited.** It is MiniMax's official skill: the synced copy under `~/.claude/skills/synced/…/h3-prompt-writing` is byte-identical to upstream (github.com/MiniMax-AI/MiniMax-H3), and the pack's `guide/ref-en.txt` and `base-en.txt` are copies that `test_guides.py` pins. Our Magic rules go in the minimax_h3 pack guide above instead | — |
| `docs/design-system/` and the artifact | 0-4 | as each phase's UI lands | — |

In-app skills (plugins of kind skill) that mention Magic views or frames: **magic-director** (SKILL.md,
consistency.md, sample-plans.md), **cinematic-filmmaker** (SKILL.md, character-sheet.md: turnaround and storyboard
words) and **animator** (SKILL.md, model-sheet.md: model sheet, style line). media-tools, web-search and
claude-code-bridge do not.

## What goes away

Owner: "remove redundant features with coming of this new feature". Removed means removed from code, contract, tests,
design system and the Assistant, not hidden. Since old boards are deleted (Old boards), nothing needs reading into a
new shape. Takes made by removed features stay in the Gallery.

| | Feature | Decision | Why | Replaced by |
|---|---|---|---|---|
| a | Make views' fixed toggles (character Front, Side, Back, Full figure; prop Front, Side, Back; place Wide, Reverse angle), `VIEWS` and `missingViews` (lib/magic-assets.ts), "Make n" | **Remove** | the sheet shows all of them in one picture, the same face across views; separate runs drifted | Make sheet; **Add a view** (free name) **kept** as the escape hatch for a needed single view (a Front for a first frame, "smiling") |
| a | `angleWords` (studio) | **Keep** | turns a typed "front" or "wide" into clear words for an added view | — |
| b | A frame's single picture and its Style list Film / Sketch / Rough / Full (`MagicRequest.style`, `magicStyle` rough and full, the lane's `rough` art, menu `block.style.*`) | **Remove** | panels in Film and Sketch sets (plan 50) do it; Rough and Full were never used apart from Sketch and Film | plan 50's `look` (film, sketch) and `frame.look.*` menu rows; `MagicBlockRun.style` becomes the panel's look (film, sketch) |
| b | A frame's Framing (Size, Angle, Move selects; `MagicRequest.framing`, `magicFraming`, `framingWords`) and its `line` | **Remove** | each panel's Camera and Line say it per beat; one framing for 8 s was the problem | panel Camera and Line |
| b | A shot from a frame built from framing, words and move | **Remove** | plan 50's build from panels | References / First and last frame modes |
| c | Rough cut (`rough-cut.tsx`, `roughCut`, menu `block.rough_cut`, the frame dialog's button, README "The rough cut") | **Remove** | the Animatic plays panels with all the sound | Animatic (`frame.animatic`, the Storyboard lane head) |
| d | The Assistant's knowledge lines on frames' "framing and move" and "its frame's picture", make_views' "Front… up to 6" wording (catalog.json, mcp description) | **Rewrite** | they teach the old flow | the knowledge lines above and plan 50's |
| e | The "No reference" switch | **Keep** | a fresh sheet from the words alone is still needed (a new look for a character) | — |
| e | The plain white background view words (`viewWords`) | **Keep, for added views only** | an added view must match the sheet's plain background; the sheets have their own words | `sheetWords` for sheets |
| f | Style words written in an asset's Note or a block's prompt | **Merge into the Look** | one place for the film's style; a note says who or what only | the Look book; the Note's placeholder "Who or what, and their look"; the Assistant moves style words it finds in notes to the Look (asking first) |
| — | MagicBoard boards' frames 6 (asset sheet) and 7 (rough cut) | **Mark superseded** | the boards are the record | a line on each pointing to Preproduction and StoryboardPanels |

Goes with them: tests (studio `magic_runs_test.go` style and framing cases, `assistant_magic_test.go` make_views,
contract_tests `test_magic_assets.py` default views, any `fixtures/magic/edits.json` case with `style` or `framing`,
pipelines `test_assistant.py`, web tests of `missingViews` and `roughCut`); the openapi fields; the design system's
MagicBlockDialog bullets "Make views" (toggles), "Frame style" and the frame dialog's Rough cut, and the ContextMenu
rows `block.style.*` and `block.rough_cut`, in the artifact and docs/design-system together.

## Old boards

Owner: "delete older boards no migration". No code reads old boards or old fields into the new shape (plan 50's
"Old frames" bullet goes too).

- **One studio migration** at the release: every Magic board made before it is removed: its revisions, snapshots,
  runs index (`magic_runs`), sends and document. The board row stays only as a deleted tombstone (`deleted_at` set,
  `doc` emptied) so its hidden session and the Gallery's From: Magic still find its takes; it never lists or opens.
- **Takes stay**: every take a board made (sheets, views, frames, shots, sounds, baked clips) stays in the Gallery
  with its name ("Toy shop · Shot 3") and its stack; only its Place link goes (a deleted board has none today).
- **Release note** (a breaking change, top of the release's notes): "Magic boards made before 0.1.0-alpha.10 are
  removed; their takes stay in the Gallery." (alpha.N if this lands later.)
- **When**: the migration is the Close phase's, so it runs on the dev stack once, at the end of the build, and on the
  owner's Mac app only when that release is installed. During the build, old boards on the dev stack may show wrong
  (no back-compat code); that is expected.

## Calls made

- One API version, **1.127**, for all of plans 50 and 51 (sheets, the Look book, panels, the script): none is released,
  so one bump covers the build; the README sections keep their names with 1.127 (decided while building, 2026-12-01).
- Boards: sheet sizes and estimates at 2K (2048 × 2048 ≈ 1 min 40 s; a place 2048 × 1152 ≈ 1 min; measured in phase
  1); StoryboardPanels frame 4's LTX shot reads Mode Keyframes and Panels Film with Sketch greyed "LTX: Film only";
  its frame 1 "Old frames" line and frame 7 (Turnaround) marked gone or superseded; MagicBoard frames 6 and 7 marked
  superseded; ContextMenus frames 21 (panels, frames) and 22 (sheet, Look, scene) (decided while building, 2026-12-01).
- Design system: the new parts go in MagicBlockDialog and ContextMenu as "planned, built in phase N"; the removed
  parts (view toggles, frame Style, Framing, Rough cut, `block.style.*`, `block.rough_cut`) leave the design system in
  the phase that removes them from code; the claude.ai artifact is republished once the boards are OK'd, as for
  earlier boards (decided while building, 2026-12-01).
- Phase 1 (sheets) as built: `first` applies to a sheet only (default true); a named view is always appended, as
  before. The "Make it the first" choice is not a toggle in the dialog (always on; the sheet menu's Make it the first
  and the API's `first: false` cover the rest). The asset dialog's Make sheet sends the size chip's size; Add a view
  sends none, so a named view stays at studio's 1K. A sheet's reference is the asset's last sheet picture (a remade
  sheet keeps its face), else its first take. A sheet run's `first` is kept on `magic_runs.first` (migration 00076).
  An asset's menu row keeps its id `asset.make_views`, labelled "Make sheet". The Look's words slot in the sheet
  prompt stays empty until phase 2, and the knowledge's order leaves the Look out until it is built (decided while
  building, 2026-12-01).
- The measured sheet time (≈ 2 min 50 s at 2048², ≈ 1 min 40 s for a place) replaces the boards' guessed estimates
  (Preproduction frames 2-4, the design system preview) (decided while building, 2026-12-01).
- Phase 2 (Look book) as built: `look_book {set}` replaces the Look whole (no partial merge); extra refusals beside the
  plan's three: `A look book keeps at most 5 colours.`, `A colour's name is 1-24 characters.`, `A look's words are at
  most 400 characters.`, `A look's pictures are take ids, each once.`; a picture that is not your image take is 422 `A
  look picture is an image.` Until panels exist (phase 3) the table's "Film panels" row applies to today's frames (all
  but `sketch`), and "Shots, first and last frame" to any shot with a first or last pick or made from a frame. A named
  view takes the Look's words only (as a character sheet), every kind. The inputs hash counts the key on every run
  the table gives one, even when a full run leaves it out (no model is known when hashing): a key change then marks
  such a shot out of date too. The Look panel is a dialog (Modal), not a fixed side panel; Clear lives in the Look
  menu only; the colours fill from the pictures in the browser (a picture its host won't share leaves them to typing);
  "Look changed · N out of date" counts the out-of-date blocks the Look reaches (whatever changed them) (decided while
  building, 2026-12-01).
- Phase 3 (storyboard, plan 50) as built: still API 1.127 (one version for all). A panel's takes live in the document:
  a panel run's take becomes its look's take when it lands (the newest wins; an undo that brings runs' takes back gives
  a panel without one its take); a block op may pick another. A frame's shown take is its first panel's in its look.
  Studio fills panels after every op (NormPanels, the web's normPanels, fixtures/magic/edits.panels.json): a frame with
  none gets ceil(s / 1.5) (1-6) even panels, remainder on the last; lengths that don't add up are scaled (floor, each
  ≥ 1, the remainder on the last); a frame's Draw is `run` with `blocks` or the new `panels: [{block, panel?}]` and
  `look`; magic_runs.panel (migration 00077), `label` the look; MagicBlockRun keeps the name `style` (film, sketch). A
  panel's inputs are the frame's words and picks, the look and its own words, not its length. The mode is read from
  the model's fields: refs and no first frame is References, a first frame of timed rows is Keyframes, else First and
  last frame. A shot's own picture picks (a picture or video ref, a first or last) win whole; voice picks go with the
  panels. Studio's built References prompt is the short form (Subject lines, storyboard lines, [reference generation],
  [Shot N] / At MM:SS.mmm); a line's "Name:" speaks as its Subject when it names an asset the frame picks; no
  `<Audio n>` voice-timbre line is written (the Assistant writes the full six sections). Keyframes pin every Film panel
  at its start (not the last at the end). Sketch on a model without references is the run's reason, not an edit
  refusal. A frame's Replace with an image and the dialog's Drop your own image go with the single frame picture (b);
  `block.redraw` is now `frame.draw_panels`. The Assistant's press target for a panel is `<frame>/<panel id>`. The web's
  new shot from a frame takes MiniMax H3 References when a host has it. The Animatic plays through the Timeline's
  preview engine (levels, fades, ducking) with one Film | Sketch switch for all frames. Not built: the shot dialog's
  "Model reads" box (show_board's `reads` carry it for the Assistant), the lane's "3 / 4" foot while drawing (the
  status chip shows it running), and the real H3 run that checks a sheet as a reference (no H3 run here: the dev stack
  and its runners are the owner's) (decided while building, 2026-12-01).
- Phase 4 (script and breakdown) as built: still API 1.127 (one version for all; README "Magic: script (API 1.127)").
  The board rules: one `script` lane, the first (a `lane_add` of one goes first, whatever its `after`), only scenes on
  it and scenes only there; a scene's request holds `heading`, `text` and `refs` only, its refs `{asset}` only, no takes
  (fixtures/magic/edits.script.json, replayed by Go and TS). "A frame under a scene starts with the scene's refs" is the
  `add` op's: a frame with no refs whose start is inside a scene (studio and the web alike), never a later move. A scene
  named in a run or plan is 422 `A scene doesn't run: break it down into frames.`; a lane's and stale picks leave scenes
  out; Send skips the Script lane. Break down sends "Break down scene N." to the Assistant (the drawer opens; a screen's
  ask, `askAssistant`), no new tool or route. Make frames is the web's: one frame over the scene on the Storyboard lane
  (added after the script when there is none), its prompt the heading, its refs the scene's, a panel per action line
  with the next `NAME: words` as its line (9 at most); greyed "It has frames already." where a frame overlaps it. Import
  script (the Script lane's menu, its empty spot, the strip's Script with none): pasted or a .txt / .fountain file, one
  scene per `INT.` / `EXT.` / `INT./EXT.` / `I/E.` / `EST.` heading or Fountain's `.HEADING`, a cue and its lines as
  `NAME: words`, about a minute a page of 55 lines (at least 2 s), after the last scene. An empty spot on the Script lane
  adds an 8 s scene and opens it (no Add dialog). The strip shows once a board has a scene, an asset or a frame; its
  Animatic is done once shots exist (the web can't know it was played). Not built: a scene's own Look (phase 2's own
  Look per block is not built either) (decided while building, 2026-12-01).
- Phase 5 (the Assistant across the stages) as built: still API 1.127. The knowledge's "Work like a film" and "Build
  from a brief" lines are one numbered flow (script, breakdown, Look, sheets, storyboard, animatic, shots, each looked
  at before the next); "Before shots, read …" became "Looking at panels" (the how; the flow holds the when). The
  magic-director's script section moved before the sheets (§2b) and the first edit holds the Script lane, its scenes
  and their refs; the worked plan has the script. helm mcp's instructions say the same flow in one sentence (get_take
  looks at a sheet, board_frame at a panel). Fake-mode end to end: the Assistant (test_assistant.py, brief → script,
  breakdown and Look in one edit → sheets → a look at one and a remake → frames with a dream frame's own Look → panels
  drawn, looked at, one redrawn → the Animatic line → a shot on a card) and helm mcp (TestMCPStages). **Own Look built
  here** (left by phases 2 and 4): `request.look_book` is `false`, absent or a Look (MagicLookBook's fields and
  refusals, each `blocks[<i>]: look_book: …`; unknown fields `… words, palette, pictures and key only`); a scene takes
  only a Look (`a scene's look_book is a Look`), reaching the blocks whose start is under it and that have none (the
  same rule as a new frame's refs: by start); its pictures are checked as the board's (your image takes, kept by
  TakeIDs). Studio's LookFor and the web's lookFor pick it for every run part and the inputs hash. The dialog's Look
  switch is a `seg` Board · Own · Off shown when the board has a Look or the block its own; Own copies the board's (no
  separate "Copy board's" step needed there; the own Look panel still has Copy board's). On a frame the own-Look rows
  sit after a divider in its existing Look › (Film, Sketch) rather than a second "Look" submenu. The Own Look's panel
  has no out-of-date bar (decided while building, 2026-12-01).
- Phase 6 (close) as built: migration **00078** (00076 and 00077 went to phases 1 and 3) as System: deletes every
  row of `magic_snapshots`, `magic_board_revisions`, `magic_runs` and `magic_sends`, and sets every board row
  `deleted_at` (kept if already set) and `doc` `{}`; name and `session_id` stay, so the session stays hidden, the
  Gallery's From: Magic filter still finds its takes, and their Place is null (as for any deleted board). Takes,
  sessions, runs and sent sequences are not touched; a run or bake finishing after it finds no row and is ignored (the
  code already did that). Down is a no-op. Test: `TestMagicOldBoardsDeleted` (decided while building, 2026-12-01).
- Review fixes: a remade sheet's reference is the asset's newest sheet (the first in its list, where a new sheet goes);
  the Assistant's `run_blocks` with `panels` keeps the panel pick when it asks first; LTX keyframes that land on one
  frame (1-frame panels, a shot shorter than its frame) keep the first and drop the rest, so the run is not refused.
  Kept as is: the inputs hash of a First and last frame or Keyframes shot still counts the Look's key (the hash has no
  model, as for every shot), so a key change can mark such a shot out of date though its run never sends the key
  (decided while building, 2026-12-01).

## Phases (agent-hours; the owner's order, plan 50's phases folded in once)

0. **Boards and design system** (≈ 5 h): Preproduction (this) and StoryboardPanels frames to the owner's picks;
   ContextMenus rows; the design system's MagicBlockDialog (sheet, Look panel, script dialog, plan 50's parts) and
   ContextMenu, artifact and docs/design-system together; MagicBoard frames 6 and 7 marked superseded. Owner OKs.
1. **Sheets** (≈ 9 h): 1.127 sheets; studio sheet words, sizes, first, the frame refusal; asset dialog; sheet menu;
   remove (a); make_views args and wording; contract tests for the views route; the phase-1 rows of Instructions and
   skills (knowledge, catalog, mcp.md, magic-director §0/§1/§3, cinematic-filmmaker, animator, image pack guides)
   with their tests.
2. **Look book** (≈ 10 h): 1.127 Look; the op; prompt and refs by the table, H3 count, out of date; Look chip and
   panel, palette from pictures, Import from Looks; References' Look thumb and switch; a block's own Look (Board · Own · Off, its menu, the dot; a scene's own Look in 4); remove (f) in the Note's
   placeholder; the phase-2 rows (knowledge, catalog, mcp.md, director, animator, image guides).
3. **Storyboard** (≈ 23 h): plan 50's phases 1-3 (1.128, studio, web, Assistant) without its Turnaround (moved to 1)
   and old-frame reading; remove (b), (c), (d); the phase-3 rows (knowledge, catalog, mcp.md, director §4/§5,
   consistency.md, sample-plans.md, the minimax_h3 and ltx guides) with `test_guides.py` and `test_assistant.py`.
4. **Script and breakdown** (≈ 10.5 h): 1.129; script lane and scene blocks, the script dialog and import, breakdown
   chips; Break down to the Assistant; the pipeline strip; the phase-4 rows; the Assistant's breakdown end to end in
   fake mode.
5. **The Assistant across the stages** (≈ 4 h): read the director skill and knowledge lines as one flow and trim
   repeats; a brief → script → sheets → Look → panels → shots run in fake mode over helm mcp and the Assistant; it
   looks at its sheets and panels.
6. **Close** (≈ 3 h + the 16 min suite): the old-boards migration and its test; full `make test` once; release-list
   rows; the breaking-change note; README and helmstudio.in when released.

About **64.5 h** (plan 50's 27.5 h is inside phases 0, 3 and 6).

## Risks

- **Sheets on a fast model**: a Turbo model may draw 3 or 5 figures, or mix views. Words are exact and the Assistant
  looks before using; the remake uses the old sheet as reference. Measured in phase 1 on Qwen Image; a stronger model
  for sheets is the fallback (the user's pick).
- **A sheet as a reference** shows many figures; H3 or an image model may copy several people into a shot. H3's
  `<Picture n> is Mara` line names one subject; checked in phase 3 with a real H3 run before the default is set.
- **Run time and memory at 2K** (2048²): measured in phase 1: 169 s, peak 30.9 GB on Turbo int8 (Sheets, Cost). Size is a setting (Make views' size chip).
- **9 pictures** fill faster with the Look; it drops out first and says so.
- **Look out of date churn**: one Look change marks many blocks; the bar counts them and nothing reruns by itself.
- **Deleted boards**: the owner's own boards go at install; the note says so before the release.

## Open questions

1. ~~Sheet size~~: answered 2026-12-01, "2k": 2048 × 2048 for characters and props, 2048 long side for a place;
   the size chip still changes it. Stage order answered too: the Look book before the sheets (as written).
2. Character expressions, outfits and a profile sheet: later items (decision 2).
3. Shot list view (shot size, lens, move, length, who is in it, from the panels): later.
4. Sheets on LTX: Ingredients IC-LoRA (LTX-2.3) or Licon MSR V2 (LTX-2.5), or neither: later, the owner's pick.
