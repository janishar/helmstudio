# FilterChips

The Gallery's filters (and the picker's): a one-of choice is a Segmented control, an on/off narrowing is a chip.

- **Kind:** a Segmented (`seg`, `aria-label="Kind"`): All, Images, Video, Audio (plan 49). Exactly one is lit; All is every kind, and it never clears the chips. With Audio lit a second Segmented (`aria-label="Audio"`) follows: All, Voice, Music, Sound (the API 1.79 classes); Audio stays lit while a class is picked, and the grid shows TakeRows.
- **Filter ▾:** a `chip bevel` with the list-filter glyph, "Filter" and the count of what is on (mono 11px). It opens a `pop` (popover, anchored `bottom span-right`, 6px under it) with From (a small `t2` label, then a Segmented: Any, Create, Magic, Pipelines, Timeline, Uploads), the chip ★ Starred (on or off, `aria-pressed`), Place (a `t2` label, a 32px SearchField "Search", then a list up to 192px tall of 32px rows: the title, its take count mono 11px `t2` at the right; the picked row `s3`, `aria-pressed`; right-click: the place menu) and Clear (right, greyed when nothing is on). Place replaces This project (plan 49 phase 3, API 1.126).
- **Stack:** after Filter ▾, a `chip bevel` with only the Layers glyph (`aria-label` and `title` "Stack", `aria-pressed`, lit `t1` fill); on by default, its off remembered per viewer (plan 49 phase 2, API 1.126).
- **Names:** after Stack, a `chip bevel` with only the tag glyph (`aria-label` and `title` "Stack names", `aria-pressed`, lit `t1` fill): takes whose names match after the extension and version markers stack (TakeCard, Name stacks). On by default, its off remembered per viewer; on, they show as one item each. Stack and Stack names are one choice: picking either switches the other off, and clicking the lit one turns grouping off; the two never both apply (alpha.11 row 4, GalleryNameStacks frame 4; owner 2026-12-06: move between them in one click).
- **On chips:** under the bar, each filter that is on is a `chip bevel` with `t1` fill, `panel` text, weight 600 and an ×: "Stack · <name>" (an opened stack, first; × or Esc goes back, `aria-label` "Close stack"), Create, Starred, the place's title ("Clear place <title>"), "Sort · <name>", "Batch · <title>"; a press clears it (`aria-label` "Clear <label>").
- Never mix a one-of choice with on/off chips in one row of the same chips (owner, 2026-11-30: "starred is subfilter").
- All batches' state chips (Pipelines, Search.dc.html frame 5) are FilterChips beside the SearchField, one pressed at a time: All, Running, Waiting for you, Paused, Done, Failed (Failed keeps the stopped ones too), 30px tall.

The consumer provides the label and the pressed state; a filter that cannot apply now is disabled with a `title` saying why.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTakeDialogs G1, G2: a short search, Kind ▾, Filter with a count and its popover, View ▾ (Group None / Similar / Name; Sort Newest / Oldest / Longest / Starred). Pressed filters are `s5` with an `ln` ring, never the inverted chip.

### As built (plan 62, round 3)

- Gallery (RedesignCreate S7): one header line; View ▾ is the shared menu with a Group section (None, Similar, Name) and a Sort section (Newest, Oldest, Longest, Starred, Name); the filters that are on wrap under it.
