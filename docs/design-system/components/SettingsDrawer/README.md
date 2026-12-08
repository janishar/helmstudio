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

### As built (plan 62, round 3)

- The All settings toggle sits on Create's header line, after Studio | Graph (RedesignCreate S1); a code shot keeps it in its composer.
- A video's Size tile reads "256 × 128", no megapixels and no line under the picker (stage 1's size on hover); Auto length has no helper sentence (the span on hover) (CD1).
- A media input's head is its count with + (gallery) and, for audio, ↑ Upload; the dashed Add button is gone (CD5).
- A pipeline's Studio aside (`rows`, PD5): one setting a row, label left and value right; references counted in their heading ("References · 0/10") with Add from gallery and Upload as text chips.
