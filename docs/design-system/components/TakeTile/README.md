# TakeTile

A take in Create's take strip (create.tsx `TakeTile`): small, labelled by its seed, the current one ringed.

Built:
- Image or video: `size-take-tile-w` by `size-take-tile-h`, `radius-small`, `s1`, 1px `s5` border, `shadow-bevel`; the picture fills it; a mono 11px label bottom left on 90% `s2` ("seed 7", "seed 8 · 5 s"). Current: 2px `a1` border. An image tile drags into a reference slot. Since alpha.11 row 1 (plan 58): the strip tile shows the WHOLE picture on the tile's ground (`object-contain`, letterboxed on `s1`), never a crop — the stage likewise (the box carries the take's own width/height when known, else it contains on the ground). Grid tiles (Gallery grid, the picker's grid) keep the cover crop.
- Sound: `size-sound-tile-h` tall, the `wave` over "seed 12 · 0:07". Current: 2px `a2` border.
- A starred take shows a 12px `a1` star top right. Its ⋯ (Take actions) opens the take's right-click menu.

A music tile is a small cover with the disc peeking from the left; sound and voice tiles carry a 26px orb in `kind-sound` / `kind-voice`; the label stays mono "seed 31 · 2:10"; current is a 2px `a2` border. A run from a video (MMAudio, frame 5b) gives two tiles side by side: the video made with its sound (`tt pair`, its poster, "▶ with sound" in `mono` 11px) and the sound take's orb.

The consumer provides the take, whether it is current, and the pick handler; the aria-label reads "Take, seed 42, 0:06, starred".

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- Same media look as TakeCard: "seed · length" sub-line, the kind dot, the same five states (RedesignCards 2.1, 2.2). Create's strip shows tiles as cards with a "4 / 14" counter (RedesignCreate S3).
- A Magic block uses the same look on `s3` with a 3px kind edge (`kedge k-*`); dense by width (2.5): under 120px the title only, under 200px title and marks, wide adds "Done" and "5 s · 848×480". Tied, stale and failed keep their own rings (`linked`, `stale`, `bad`).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Create's strip tiles lift and ring `a1` when picked; the take bar above them: Use in › first, Add to timeline, Extend, the offers, "4 / 14".
- Magic block: `s3` with the 3px kind edge (`data-kind`); the kind word gives way to the edge; a Code shot keeps `</>`. Hover a `t2` ring, focus and selected `a1`; use, tied and old keep their rings; off 45%.
- Block dialog takes (MD10): tiles with their number and Pin; a run on one line ("Run 3 · 41 s · 12:52"), Show all N; Compare as A and B with Pin A, Pin B.

### Image → SVG (alpha.13 row 2, plan 65; ImageToSvgBoard SV4)

- An SVG take's tile: the SVG badge (`svg-badge sm`, 4px in). A To SVG run's tile while drawing reads "1,290 tokens"
  (not a share of the 30k cap); one cut off at the cap reads "Incomplete SVG", its tip "Incomplete SVG · try Loose or
  crop" (Retry in its menu).
