# InspectorRow

One setting per row in the pipeline inspector (plan 62, RedesignTimelinePipelinesDeep PD3, PD5; `.irow`). The Export dialog's settings rows are `.prow`, a different class.

- Min 42px, 0 12px padding, `radius-field`, `s2`, 13px. The name at the left (ellipsis), the value at the right in mono (`select`, `input` or `.v`, at most 62%), ending in › when it opens something.
- A missing required value reads Needed in `bad`. Focus within shows the text-field focus.
- Headings above groups: Columns, Inputs, Flow. A Step's binds read "Prompt ← Workflow's value"; the Gate's Flow "Picked →", "None → Retry ×N → step"; Custom's "field ←" rows.

The consumer provides the name and the control.

**Decode card** (plan 77 advanced, board IdeogramAdvanced A7; **built 2026-12-11**: the enum tile, its value
greyed from its own rule, web `optionRuleBlocks`): Create's
Quality group gains a setting card "Decode · Chunked" (the inspector's setting card, as Steps). Its popup lists
Chunked · Full · Tiled, each with its memory at 2K on the right (mono "20 GB", "58 GB", "7 GB"); a choice over this
Mac's memory is greyed with "Too big" in place of its GB, and a form that holds it shows the reason under the card and
blocks Generate ("Decode Full · too big"). Chunked is the default.
