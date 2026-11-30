# FilterChips

The Gallery's filters (and the picker's): a one-of choice is a Segmented control, an on/off narrowing is a chip.

- **Kind:** a Segmented (`seg`, `aria-label="Kind"`): All, Images, Video, Voice, Music, Sound. Exactly one is lit; All is every kind, and it never clears the chips.
- **From:** a small `t2` label "From", then a Segmented (`aria-label="From"`): Any, Create, Pipelines, Timeline, Uploads.
- **Chips** (on or off, `chip bevel` with `aria-pressed`): ★ Starred (the star is filled when it's on) and This project. Pressed: `t1` fill, `p0` text, weight 600. Not pressed: `s3`, `t1` text.
- A sort or a batch shows as a clearable "Sort · <name>" or "Batch · <title>" chip.
- Never mix a one-of choice with on/off chips in one row of the same chips (owner, 2026-11-30: "starred is subfilter").
- All batches' state chips (Pipelines, Search.dc.html frame 5) are FilterChips beside the SearchField, one pressed at a time: All, Running, Waiting for you, Paused, Done, Failed (Failed keeps the stopped ones too), 30px tall.

The consumer provides the label and the pressed state; a filter that cannot apply now is disabled with a `title` saying why.
