# MenuRow

A row in a picker popup (Run on, docs/mock/RunOn.dc.html, `mi`): a label over a mono sub-line, and a reason at the end.

- 8px 12px padding, `radius-field`, 13px `t1`; the sub-line is 11px mono `t2`; the reason (`em`) 11px `t2`.
- Hover `s3`; chosen (`aria-checked="true"`) `s4` and weight 600.
- Dim (`mi dim`): greyed but still pickable. Not selectable (`aria-disabled`): the label fades to 0.4, no hover, the reason stays readable.

The consumer provides the label, sub-line and reason. The rows shown are from the RunOn board.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- Same 30px rows, tick slot and `meta` column as ContextMenu; a picker row's reason shows in the `why` tip as well as `em`.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- **Run on** (CD13, M15): one line per row, the machine's line at the right, ✓ on the row set, no heading; Auto's line only while the hosts that can take it are busy; no busy / free tags.
- **Workflow picker**: a row not downloaded shows "Get" on its own line with an off dot, a link to Models at its family; its ⋯ opens the workflow menu. Mine with none: "None · Graph ›".
- **Session menu** (CD12): title, how long ago ("1 h", read when it opens), ⋯.
- A greyed picker row explains itself in the ContextMenu `cm-tip`.
