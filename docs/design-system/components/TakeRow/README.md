# TakeRow

An audio take as a row (plan 49, docs/mock/Gallery2.dc.html frame 3; gallery.tsx `AudioRow`): under Kind › Audio the grid is one column of these, one height (44px), so the grid's windowing still works.

- Left to right: a 28px `t1` disc with a `g` play glyph (plays it in the inspector), the short name (13px 600, one line), the marks (TakeCard's icons), the class (12px `t2`), the length (mono 11px `t2`), place · time (mono 11px `t2`, hidden under `md`), the star (13px `a1`) when starred.
- `radius-field`; hover `s2`; selected `s3`. While selecting, a ticked `a1` disc before the name. Space plays the selected one.
- Its right-click menu (ContextMenus frame 18): Play, Revoice…, Add to timeline, Star, Delete.

The consumer provides the take, `on`, `selecting`, `onClick` and `onPlay`.
