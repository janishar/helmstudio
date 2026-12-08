# CanvasDialog

From alpha.8 rows 12 and 13 (API 1.113, ClipFit frame 1) the same dialog is the Timeline's **Sequence settings**:
titled "Sequence settings", "now 1280 × 720 · 24 fps · Fit" beside the title, the header's size chip (mono `s2` pill,
tooltip "Sequence settings: size, fps, fit") opens it. Differences from Magic's: the Fit has **four** tiles (`fits`,
`fitb`, as many columns as tiles): Fit (the whole picture with black bars, the sequence's default), Center crop, Fit
width, Fit height (Magic's Canvas shows the same four; a board's default stays Center crop); the frame rate also keeps
23.976, 29.97 and 59.94 typed; the new grid's dissolve changes show as amber lines (`cvwarn`) "Shot 3's dissolve is
now 10 frames: its clip is short of handles."; a clip too short refuses in `bad` "Shot 3 is too short for 12 fps.";
the note says "3 clips were made at 1280 × 720: they're fitted, not re-rendered." or "Clip times move onto the 23.976
grid; nothing is re-rendered."; the toast reads "Sequence is 1080 × 1920 · 30 fps" with Undo. The Fit is greyed
"same shape" only when the fps changes on the same shape; with nothing else changed the fit changes alone ("Sequence
fit: crop" in History). Both toasts' Undo takes back the canvas edit only while it is still the latest revision; once
another edit lands the toast goes.

A Magic board's size and fps after it is made (MagicCanvas frames 1 and 2, plan 43, API 1.112; web_service/components/magic/canvas.tsx).

- The chip (`cvchip`): the header's "848 × 480 · 24 fps" is a button, not a locked pill: a 30px pill on `s2`, `t1b` 12px mono, a 13px canvas glyph (two crossed rounded rectangles); `s4` and `t1` on hover or while open. Its tooltip "Canvas: change size or fps"; `aria-haspopup="dialog"`. The board's length follows it as plain 11px mono `t2`.
- The dialog: a Modal 440px wide, titled "Canvas" with "now 848 × 480 · 24 fps" (11px mono `t2`) beside the title.
- Size: a select with New board's presets (16:9 · 1280 × 720, 16:9 · 1920 × 1080, 9:16 · 720 × 1280, 9:16 · 1080 × 1920, 1:1 · 1024 × 1024) and Custom; Width and Height below it, two columns. A typed side snaps to the nearest multiple of 8 when the field is left (16 to 8192), with an 11px `t2` hint "Steps of 8: 1990 became 1992."
- Frame rate: a 110px field (a whole number, 1 to 120), quick picks 24, 25, 30 as a `seg`, and "fps" at the right in mono `t2`.
- Fit (`fits`, `fitb` each; four from 1.113, Fit first): a 48×36 diagram over its word: Center crop (the canvas dashed beyond the picture), Fit width (a band with a sideways arrow), Fit height (a column with an up-down arrow). `s3`, 12px corners; the picked one `s4` with a 2px `a1` ring. When the new size keeps the canvas's shape (an fps-only change) the group is greyed (opacity 0.45, `aria-disabled`) with "same shape" (`fitoff`, 11px mono `t2`) after the label.
- The memory check: studio's dry run, when the size is big for a host: the amber `warn` line "Big for mac-studio: shots may run out of memory." Apply still works.
- The note (`cvn`, 12px `t1b`, the canvas glyph in `t2`): "4 shots were made at 848 × 480: they're fitted, not re-run." for a new size; "… made at 24 fps: they're retimed, not re-run." for an fps only.
- A refusal (a block too short for the new fps) shows in `bad` and keeps Apply off. Apply stays off until something changed.
- Apply is one board edit (the `canvas` op); its toast (Toast) reads "Canvas · 1080 × 1920 · 30 fps" with Undo, which puts back the size, fps, fit and every frame.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. One dialog for Magic's Canvas and the Timeline's Sequence settings (MD18 + TimelinePipelinesDeep TD4, `components/fit.tsx`): TD4's layout, NTSC rates under More, the four Fit tiles; the Draft line on Magic only; "Re-render 2 at W×H…" on the Timeline only. Footer per Modal.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `components/fit.tsx`: size chips grouped by shape, then Custom; fps 24 25 30 60 and More (typed; the Timeline adds 23.976 29.97 59.94); the four Fit tiles.
- Magic: Draft on one line. Timeline: "N clips fitted · 0 re-rendered" and "Re-render N at W×H…" (applies the size, then Re-render on the clips made at another size).
