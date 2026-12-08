# SettingsDrawer

Create's settings drawer, the Inspector (create.tsx `#create-settings`): every setting of the workflow, opened by the All settings chip; it remembers whether it was open.

- An `aside` with basis `size-drawer`, `space-drawer-x` side padding, `space-drawer-top` / `space-drawer-bottom`, groups `space-drawer-gap` apart; 14px from the page edges.
- Each group: a `heading` and its controls: inspector tiles (`set`), choices (`opt`), sliders, fields.
- On a window 960px and up it sits beside the composer and scrolls on its own; narrower it wraps under it.

The consumer provides the groups and their fields. The fields shown are example content.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. The Inspector groups as Inputs, Shape, Quality (RedesignCreateDeep CD1).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Groups Inputs (a voice, a cast; each speaker's picture, @handle and a "Mara ▾" voice chip, + Style per line), Shape (canvas, length, a song's quick settings; speech's seed and pause), Quality; neighbours of one name merged.
- With a take shown the Inspector is Settings | Take; Take is TakePanel.
- Sliders: label, (i), an Auto chip, the value with its unit at the right ("Delay 300 ms"; a short length "2 s", a long one a clock). Length · BPM's popup: a slider row each with its own Auto.
- A reference list's head is its count with + (gallery) and Upload; the drop hint in its (i). A media input's total reads "8.0 / 15.0 s"; Set part… trims there. Avoid is a field with its −.
