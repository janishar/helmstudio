# FilterChips

The Gallery's filters (and the picker's): a one-of choice is a Segmented control, an on/off narrowing is a chip.

- **Kind:** a Segmented (`seg`, `aria-label="Kind"`): All, Images, Video, Audio (plan 49). Exactly one is lit; All is every kind, and it never clears the chips. With Audio lit a second Segmented (`aria-label="Audio"`) follows: All, Voice, Music, Sound (the API 1.79 classes); Audio stays lit while a class is picked, and the grid shows TakeRows.
- **Filter ▾:** a `chip bevel` with the list-filter glyph, "Filter" and the count of what is on (mono 11px). It opens a `pop` (popover, anchored `bottom span-right`, 6px under it) with From (a small `t2` label, then a Segmented: Any, Create, Pipelines, Timeline, Uploads), the chips ★ Starred and This project (on or off, `aria-pressed`), and Clear (right, greyed when nothing is on). Plan 49 phase 3 adds Magic to From and Place.
- **Stack:** after Filter ▾, a `chip bevel` with only the Layers glyph (`aria-label` and `title` "Stack", `aria-pressed`, lit `t1` fill); on by default, its off remembered per viewer (plan 49 phase 2, API 1.126).
- **On chips:** under the bar, each filter that is on is a `chip bevel` with `t1` fill, `panel` text, weight 600 and an ×: "Stack · <name>" (an opened stack, first; × or Esc goes back, `aria-label` "Close stack"), Create, Starred, This project, "Sort · <name>", "Batch · <title>"; a press clears it (`aria-label` "Clear <label>").
- Never mix a one-of choice with on/off chips in one row of the same chips (owner, 2026-11-30: "starred is subfilter").
- All batches' state chips (Pipelines, Search.dc.html frame 5) are FilterChips beside the SearchField, one pressed at a time: All, Running, Waiting for you, Paused, Done, Failed (Failed keeps the stopped ones too), 30px tall.

The consumer provides the label and the pressed state; a filter that cannot apply now is disabled with a `title` saying why.
