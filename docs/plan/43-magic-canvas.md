# 43 · Change a Magic board's canvas after it is made

alpha.8 row 6 (owner, 2026-11-28: "add to next relase item changing frame and fps later as well"; decided
2026-11-29). Today New board sets the size and fps and locks them (plan 39).

## The feature

- The header's locked "848 × 480 · 24 fps" chip opens a Canvas dialog: New board's size presets (16:9 720p and
  1080p, 9:16 720 × 1280 and 1080 × 1920, 1:1, Custom) and fps. The change is one board edit: History shows it, Undo puts it back.
- Times stay in seconds: a new fps rescales every block's place and length, so shots, voice, music, fades and
  crossfades stay in step.
- Storyboard frames follow the new shape the next time they are made; asset views do not depend on the canvas.
- The Assistant and helm mcp get a `canvas` edit op (width, height, fps, fit); the memory check warns when the new
  size makes shots too big for the host.

## Decided by the owner (2026-11-29)

1. **Fit for a shape change** ("center crop or option to fit either width or height keeping spect ratio same"): a
   board setting with three choices: center crop (fills the canvas, cuts the edges), fit width or fit height (the
   footage keeps its aspect ratio, scaled to the canvas's width or height).
2. **Old shots stay, fitted** ("keep them fitted, if canvas size increate scale the footage"): shots made at another
   size play and export fitted to the canvas by that rule; when the canvas is larger, the footage is scaled up. No
   re-run is forced; a shot made at another size or fps shows a small badge ("made at 848 × 480") and one action runs
   them again at the new canvas, asking first above the run limit.
3. **Any fps** ("allow any fps and model generated fps will be adjusted when placed in the view"): the board takes
   any fps; a take made at the model's own fps is retimed to the board's fps when it is placed (play and export),
   keeping its length in seconds.

## Decided by the orchestrator for the owner (2026-11-29, review in the morning)

1. The three fit choices stay (Center crop, Fit width, Fit height), though for one shape pair one fit gives the same
   picture as crop.
2. A 9:16 · 1080 × 1920 preset in both the Canvas dialog and New board.
3. Shots fitted from another size or fps are neutral rows in the fix list (grey, not counted in the amber warning
   count; the icon stays grey while nothing else needs fixing), with Run on each and "Run again at the new size".
4. Fit is greyed with "same shape" when the new size keeps the canvas's shape (an fps-only change).
5. No per-shot fit override (backlog).
6. The run-limit text on boards is "10 min" (the alpha.7 default).
7. Width and height snap to steps of 8, not 16 (contract 1.112): 1080 is not a multiple of 16, so steps of 16 would
   turn the 1920 × 1080 and 1080 × 1920 presets into 1088. New board's own multiple-of-16 check has the same problem
   (its 1920 × 1080 preset cannot be made today) and moves to 8 in the build.

## Next

Board drawn (docs/mock/MagicCanvas.dc.html); contract 1.112 written (contracts/README.md, Magic: canvas). Next the
build in Magic, Play, Send and Export, the Assistant and helm mcp.

## Later (owner, 2026-11-29)

"also allow existing image, audio, video to match the frame and fps with modification like fit fill slow, fast": alpha.8 row 13, a per-block / per-clip fit (Fit, Fill, fit width, fit height) and time (Slow, Fast to fill the length) in Magic and on the Timeline; it replaces the overnight call "no per-shot fit override".

## How it is built (owner, 2026-11-29: "make these features accessible to assitant and mcp, write tools or use srandard libraries for the scaling and other things")

- Every canvas, fit and speed choice is an edit op the Assistant (try_board_edit / edit_board, try_timeline_edit /
  edit_timeline) and helm mcp can set, with its args in the tools catalog and studio's allow-lists.
- No hand-written image or audio maths: Export, bakes and conforms use ffmpeg's own filters (`scale` with
  `force_original_aspect_ratio` decrease or increase, `crop`, `pad`, `setsar`, `fps`, `setpts` for slow and fast,
  `atempo` for audio speed with pitch kept, chained past its 0.5 to 2 range); the player uses the browser's own
  `object-fit` (contain / cover) and `playbackRate` with `preservesPitch`.
