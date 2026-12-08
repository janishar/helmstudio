# MediaViewer

The full-screen media viewer (media.tsx `FullScreen`): one take on black, opened with F or a take's Full screen.

- A modal dialog the size of the window on black (`#000`, backdrop black too), no padding, the take centred.
- An image keeps its own size up to the window, contained; a video fills the window, contained, plays at once in native controls; a sound plays as Create's stage plays it (below).
- Close: a 32px button 12px from the top right, 8px corners, `s3`, a 16px `x` in `t1`. Escape or a click on the black closes; ← and → step to the previous or next take.
- Opening it pauses every other video and sound on the page, so one copy plays.

The consumer provides the take and the step handler. The picture here is a neutral stand-in.

A cut input (alpha.10, plan 54; Gallery2 frame 8B; `hs-cut` in bundle.css): opened from Made with's Inputs, the viewer shows the whole sheet with the cell that was sent boxed: a 2px `a1` outline (`hs-cut .box`, placed from the row's crop in percent), the rest dimmed to 50% black, and the cell's name in an `a1` pill under the box's right edge ("Mara · back view", 11px 600 `on1`). Close and keys as above.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTakeDialogs G11: full screen with "12 / 48", a timecode, and the take menu on ⋯.

## Star (alpha.12 row 5, ContextMenus frame 29)

- ★ in the header between the counter (and time) and ⋯: a 32px `s3` button, 8px corners, a 16px star in `t1`; starred, the star filled in `a1` with a 1px `a1` inset ring (`aria-pressed`). Its tip "Star · S" / "Unstar · S"; S toggles it anywhere in the viewer. A failed star goes back, its reason in `bad` before the button.

## A sound (alpha.12 row 43, RedesignTakeDialogs G11b)

- Centred on black, 24px apart: the take's cover (music: the album cover with its disc; sound and voice: the orb), up to 240px square (28% of the window height), `radius-bubble`; then the stage player (Create's WavePlayer: sections or line cues, the waveform with its playhead, play / pause, "1:54 / 5:00", the scrubber, Loop, sound), up to 860px wide.
- ‹ ›, ★, ⋯ and × as for any take; Space plays and pauses. Never the browser's bare audio bar.
- No focus lines: the dialog, audio and video show no outline; only a control's key focus shows the 2px `a1` ring.
