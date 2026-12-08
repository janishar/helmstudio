> approved 2026-12-08, built in alpha.13 row 7

# SectionMarkers

The song's sections as coloured pills over the tracks (`mx-secs`, `mx-sec`; board docs/mock/MixerBoard.dc.html, MX1, MX5 looped Chorus 2, MX7), with the ruler above them (`mx-rul`).

## Anatomy

- **Ruler** `mx-rul`: 24px, `t1` 3% wash, ticks every `--tk` px (a 1px `t2` 45% line, 7px tall, along the foot), time labels mono 700 10px `t2` ("0:32"), 1px `s3` foot line. Starts after the 132px lane heads. The ruler, the sections row and the corner stay pinned at the top while the tracks scroll up (owner, 2026-12-09). Scrolled sideways, a label whose start passes under the lane-head corner fades out (no half labels); the corner and the heads get a 1px `s3` right line and a soft shadow (`4px 0 8px -3px` `shd` 45%, class `sx` on the scroller) so clips read as going under the names.
- **Row** `mx-secs`: 28px, 1px `s3` foot line.
- **Marker** `mx-sec`: 20px tall at `top:4px`, placed and sized by its start and end; 6px corners; colour `--h` per kind: border `--h` 40%, fill `--h` 15%, text `--h` mixed 50% with `t1`, 11px 800. Its start time on the right, `em` mono 600 9px at 75%.
- Kinds: Intro `#6366f1`, Verse `#0ea5e9`, Chorus `#f59e0b`, Bridge `#10b981`, Outro `#a855f7`.

## States

- **Chorus** `ch`: fill 22%.
- **Picked** `on`: `0 0 0 1px t1` ring.
- **Looped** `lp`: `0 0 0 2px a1` ring; playback loops it (MX5).
- Right-click (ContextMenu, MX3): Loop, Repaint section, Rename.

## Themes

`--h` stays the same in every theme; the text mix with `t1` keeps it readable on dark and on parchment.
