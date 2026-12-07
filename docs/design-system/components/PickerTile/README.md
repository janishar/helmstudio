# PickerTile

One tile for a look, a LoRA, an element or a voice (plan 62, RedesignCards 2.7; open point 3 (a): Elements are tiles too, not rows).

- `ptile`: 112px wide, a 4:3 picture (`radius-field`), the name in `text-ui`, a sub-line in `text-meta` `t2` (a look's source, a LoRA's strength "0.80", an element's @handle, a voice's "warm · en").
- Picked: an `a1` ring on the picture and a ✓ disc top-left. Hover shows the ⋯ (Edit…, Delete ⌫), replacing the old ✎ and ✕.
- A LoRA's strength is its sub-line; a click on it opens a small slider popover.
- A voice tile plays its sample from a play mark on hover.
- Greyed: 0.5 with the reason as its sub-line.

The consumer provides the picture, name, sub-line and picked state.
