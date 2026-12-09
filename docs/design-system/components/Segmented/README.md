# Segmented

The Seg: tabs and one-of choices over one panel (plan 62, RedesignShell 3.3), the `seg` track with 30px buttons. Every tab row in the app is a Seg: Models | LoRAs, Pipelines | Batches, the Settings sections, Gallery's kinds, Memory's tabs, the Edit tools (Crop, Resize, Rotate, Flip, Extend, Convert).

- Track: `s1`, 1px `s3` border, `radius-field`, 3px padding.
- Button: `text-ui` (13/500), `t2`, 12px side padding, `radius-small`; picked `s5` with `t1`, set by `aria-pressed` or `aria-selected` (tabs).
- A count rides in the label in `t2`: "All · 12".
- In the PageHeader the buttons are 28px.
- The stage tabs over a run with two outputs (Sound, Video with sound) use 34px buttons with 14px side padding.
- Hover, press and the pick ease over 120ms (Motion).

The inverted tab (a `t1` chip with `p0` text) is retired: about 16 places move to the Seg in plan 62.

The consumer provides the labels (one or two words each) and which is picked.

## Redesign (plan 62)

Seg is this component's name in the plan; it keys on `aria-selected` as well as `aria-pressed`.

- 2026-12-08 (owner, alpha.12 row 32): the Assistant's Memory tabs are flat inside `.ast` (no bevel), centred, 6px above the rows.
- 2026-12-09 (CD3c): Music's style field carries a compact Seg "Tags | Text" (28px buttons, 2px track padding); a button that can't apply is 0.5 with its reason as title ("Line breaks").
