# PickerTile

One tile for a look, a LoRA, an element or a voice (plan 62, RedesignCards 2.7; open point 3 (a): Elements are tiles too, not rows).

- `ptile`: 112px wide, a 4:3 picture (`radius-field`), the name in `text-ui`, a sub-line in `text-meta` `t2` (a look's source, a LoRA's strength "0.80", an element's @handle, a voice's "warm · en").
- Picked: an `a1` ring on the picture and a ✓ disc top-left. Hover shows the ⋯ (Edit…, Delete ⌫), replacing the old ✎ and ✕.
- A LoRA's strength is its sub-line; a click on it opens a small slider popover.
- A voice tile plays its sample from a play mark on hover.
- Greyed: 0.5 with the reason as its sub-line.

The consumer provides the picture, name, sub-line and picked state.

## As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `.ptile`; Elements as tiles too (@handle, its group). A tile that can't be used is greyed with its reason inline.
- The Inspector's LoRAs are picker tiles (open point 3): the picture, the name, the strength as its line; a click opens a small slider popover with the mode as a seg; × on hover.

### As built (plan 62, round 3: pickers)

- A voice tile (VoicePicker, Presets and Mine, three to a row): its picture is the voice orb (`ki k-voice`, 44px) on a 16:10 `s2` box; with a sample the orb plays it (▶ / ❚❚ in `#14201a`), then the name and its line; Mine keeps its ⋯ at the top right.
