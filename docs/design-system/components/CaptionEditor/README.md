# CaptionEditor

Ideogram 4.6's caption editor (plan 77 advanced, board IdeogramAdvanced A1–A3; **built 2026-12-11**, web
`components/create/caption.tsx`, `lib/caption.ts`). It takes the inspector's column (a `Panel`, 340px, `s2`,
header "Caption" with a `seg` Fields · JSON and ✕), so the stage and composer stay in view. No scrolling but the
lists' own panes (dialogs-without-scrolling rule).

- **Opens** from the inspector's Caption card (an `InspectorRow`: "Caption · Plain", "Caption · 4 elements", Reset)
  and from a take's Magic prompt line (Edit). It starts from Enhance's caption, else the prompt as Summary.
- **Fields, text to image** (A1): Background, Summary (fields, `in`), Style: a medium `select` (Photograph ⌄ swaps
  Camera ↔ Art style), Look, Light, Camera; the palette (`Field` palette, ≤ 16, "3 / 16"); Elements (count, `+ Object`,
  `+ Text` chips) as list rows below.
- **Fields, edit** (A3): the reference chips (image 1, image 2, size), Summary (the instruction), then four lists:
  Change, Keep, Style change, Style keep, each "title n" with `+ Add` (a `ChipPopup` menu: Add › / Change › / Remove ›
  / Move › / Same › then the type: Object, Character, Text, Background, Spot, Layout, Style, Colour). `@` in a row's
  text opens the `MentionsPicker` with image 1, image 2.
- **List rows** (`RowList` look, 13px): the number (mono, ringed in its box colour), the type `tag`, the text in
  quotes (text rows), the description (`t2`, one line, ellipsis), ⋯ (the row's `ContextMenu`). A row without a box
  shows "No box" (`t2`). Click opens it in place (`in` fields); Escape closes.
- **JSON** (A1): the caption as JSON in a mono `textarea` (12px, line numbers `t2`), edited freely; an error turns
  the foot's line `bad`: "Line 7: unknown key "medim"".
- **Foot**: Valid (`a1` dot) or the error, the token count "612 / 2048" (mono, `bad` past 2048), Cancel (`chip`) and
  Run ≈ 1:25 (`key`). Run sends the caption; the take keeps the typed prompt.

## Box overlay (A2)

On the stage, over the take or an empty canvas of the run's size: each element with a box is a 2px rectangle in its
number's colour (8 colours from the palette's accents, then repeated), its number and type in a 20px tag at the top
left ("1 · Text"). Drag on empty stage to draw a new row's box (its size in mono at the cursor, "200 × 160"); drag a
box to move, its corners (8px handles) to resize; a selected box is solid with handles, the rest 70 %. Right-click a
box: Edit, Duplicate ⌘D, Delete ⌫ (`ContextMenu`, ContextMenus frame 34). Boxes store `[y0, x0, y1, x1]` 0–1000.

## As built (2026-12-11)

- The editor replaces the inspector's settings (the Settings | Take tabs stay above); the box stage replaces the
  stage while it is open on a text-to-image caption (the take on the stage, if any, under the boxes).
- Built later the same night: the take's Magic prompt line's Edit (a `chip sm` at the line's end, opens the editor
  with that caption), `@` in an edit row (a row of `chip sm` options under the row: image 1, image 2…; a pick writes
  "image n" over the `@`), From image in the caption's palette (`chip sm` after `+`, the stage take's 5 colours into
  free slots; off without a take). An edit's canvas size is the first reference's own (Auto).
- Not built: the reference sizes beside the image chips (the inspector's References rows are shared by every model).
- The token count is an estimate (3.5 characters a token); the runner counts exactly and refuses past 2048.
