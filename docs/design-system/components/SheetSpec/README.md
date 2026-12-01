# SheetSpec

The boxes a sheet is drawn and cut by (alpha.10, plan 57; board `docs/mock/SheetSpec.dc.html`). Sits in the asset dialog's right column, above Make sheet (MagicBlockDialog).

- **Header** (`ss-row`): "Boxes" (13px/600), then for a character the layout chips (Segmented, 26px buttons): Tall · Wide · Flying · Serpent · Tiny; for a prop or a place a pill instead: **From scenes** (`ss-from`, spark glyph in `a1`, `a1` tint) or **Default** (`ss-def`, `s4`, `t2`). No scene numbers in the header: each box carries its own.
- **Box diagram** (`ss-dg`): the sheet's shape drawn to scale (400px on its long side; `g` with a 1px `ln` ring, 10px corners). Each box (`ss-bx`): `s4`, 9px corners, a 3px `g` gap, its name 11px/500 `t1b` at the foot. A box drafted from a scene (`dr`): `a1` tint and ring, with **one** scene tag on top (`ss-sc`, mono 9px on `a1`). Selected (`sel`): stronger tint, 2px `a1` ring, four corner handles (`ss-h`).
- **Snap steps**: a box's width is a half, a third, a quarter (or two thirds, three quarters, full) of its row; row heights the same. While sizing, dashed `a1` lines (`ss-snap`) show the steps. Never pixels or percentages: the prompt says the same fractions.
- **Beside it**: **Used in · N** (its `rc big lk` chips). Under it: **+ Box** and **Redraft** (`chip sm`; Redraft drafts again from the note and the scenes).
- **Box popup** (`ss-pop`, the ChipPopup look, 330px, opened by a click on a box): "Box" and ×, Name (`in1`), Pose (`in1`, grows), Width and Height (Segmented: ¼ ⅓ ½ ⅔ ¾ Full), Tags (`ss-tg` pills, the on ones `a1`; front, side, back, close-up, face, main, any word; "+ word" dashed), Remove (`chip sm`, coral; greyed on the last box). A name another box has shows **Name taken** under Name (not saved). A Width or Height that would leave the rest of the row (or the rows) no simple fraction is greyed. Turning on `main` or `face` takes it off the box that had it (one box each). A default pose's `{detail}` placeholder is not shown.
- **Right-click a box** (ContextMenu): Edit, Remove.
- **Built so far** (alpha.10 row 42): sizing by the Width and Height chips; dragging a box or its corners (`ss-h`, `ss-snap`) and the outlines on a made sheet (`ss-ov`) are not in the app yet.
- **Layout off** (on the sheet picture, top left, `ss-off`): an amber pill "Layout off" and a Redraw `chip sm`. Shown when the drawn panels don't match the boxes; the sheet shows no box outlines and panels send the whole picture.
- **On a made sheet**: each box outlined white with its name (`ss-ov`); What went in rings the box used (`on`, `a1`) and dims the rest.

The consumer provides the spec (layout, boxes with name, tags, pose, x, y, w, h), the asset's kind, whether it was drafted, and Used in.
