# RowsBar

A batch's rows as one bar in segments, with "12/20" done (plan 62, RedesignPipelinesEntry P1, P6; `RowsBar` in `components/pipelines/batch-menu.tsx`, `.sbar`).

- 6px tall (10 on the batch page, `tall`, no count), `s4` track, 2px gaps: done (`t2` mixed toward `s4`), running `linked`, waiting `warn`, failed `bad`, the rest the track.
- The count after it in mono `text-meta` `t2`.
- **Count chips** (`.cntb`) on the batch page: 28px pills on `s3` with a 7px dot and "Failed 3"; pressed (`aria-pressed`) `s5` with a 1px `ln` ring filters the rows. "~N min left" beside them.

The consumer provides `counts` (BatchCounts).
