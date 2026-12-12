# Field

A text field or select (`in`): `size-field` tall, full width, `s4`, `radius-field`, 13px `t1`, `space-chip-x` side padding, no border.

- A `label` (12px `t2`) sits above it.
- The theme select (`ThemeSelect`) is a native select in this style listing the seven themes by their names.
- Only fields and code select text; the rest of the app does not.
- A multi-line text box keeps a fixed height that suits it and scrolls inside; it never grows the page. Its Expand (the prompt's: a 28px `s3` square, top right, shown while the text overflows or on focus) opens the same text in the big editor dialog (owner, 2026-11-27: "check all the prompt and text section in create"). In Create: the prompt and every composer text 2 lines (44px); Advanced texts (the negative prompt) 2 lines; the Lyrics 6 lines (126px); the dialogue script 8 lines (176px) in both its views; an element's and a look's Text 3 and 2 lines; Describe the voice 3 lines; a take's Cover / Vary style 3 lines. In Magic: every text box 3 lines (Prompt, Line and Lyrics 84px; an asset's Note, a block's Notes, the Look's Style and send notes at least 3 lines; owner, 2026-12-01: "make board text box to fix 3 lines by default"; saved on leaving the box). Every multi-line box has Expand. None of them can be dragged taller.
- **Growing box** (alpha.10, plan 53, the Magic block dialog; web `GROW`): the one box that fills what its column leaves (a shot's Prompt, a voice's Line, music's Lyrics, the Notes tab), at least 3 lines (84px), scrolling inside past that; never dragged, never growing the dialog.

- **Palette field** (plan 77, board IdeogramOptions I3–I4; built: web `components/create/swatches.tsx`, picked for a
  rows param whose only item is a 7-character string): the Inspector's Colour field for `encode.palette`; no hex
  typing. A row of 26px round swatches (1px `t1` 28% inner ring), then `+` (26px dashed
  `dash` circle; it opens the system colour picker, `<input type="color">`, the Mac's with its eyedropper) and
  **From image** (26px `s3` pill, image glyph; 5 colours by k-means in the browser from the take on the stage, at 40%
  without one; new swatches ringed `a1`). Hover or focus: the hex in the tooltip, × at the top right removes (Delete
  too). Right-click: ContextMenu Copy hex · Remove (ContextMenus frame 33). "n / 16" at the heading's right (`a1` at
  16; `+` and From image then at 40%, "16 at most" under the row).

- A list's search is the SearchField (the Field look with a glyph, count, × and the `/` hint), not a plain field.

The consumer provides the label, value and placeholder.

## Dropdown (native select)

Its open menu is ours, not the system's (owner, 2026-12-06: "use our own theme"): `s2` panel, 1px `s5` border, 12px
radius, 4px padding, a soft shadow; rows 6 × 10px, 13px text, 8px radius, `s4` on hover or focus, the picked row
600 weight with an `a1` check; group headings as the browser draws them. Done in CSS (`appearance: base-select`,
web_service/app/globals.css), so every `<select>` gets it where the browser can style it (Chromium 135+: Chrome and the
Mac app); others keep their own menu.
