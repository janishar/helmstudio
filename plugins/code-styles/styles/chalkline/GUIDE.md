# Chalkline

An explainer or a lesson (by default; anything the prompt asks for can be written and drawn) on a board while you
watch: a title, numbered steps, a small diagram drawn line by
line, and an eraser wiping the board between pages. Three boards: chalk on slate, marker on a whiteboard, bright
markers on black glass. 2D, canvas only.

## The starter is a kit

The starter shows this style's look, palette, fonts, camera, motion and helpers with a sample scene. Keep the look
and the helpers; replace the sample scene and its objects with what the prompt, the scene brief, the cast and the
texts ask for. Anything can be built on top (a laptop reveal in Foldstage is a pop-up paper laptop). Change the
starter with `edit_file`, or rewrite a file whole with `write_file`.

This guide is a design guide, not a limit on what the shot shows. Its subjects, settings and worlds are defaults: if
the prompt asks for something else, make that in this style's look. The look (palette, textures, type, motion,
camera, sound) is the style; change a part of it only where the prompt asks in so many words ("in red tones").
Always fixed: the page rules, and safety: no brands, logos or trademarks; no real person's likeness; no names,
credits or dates the user didn't give (names in the prompt or scene brief are given); never a copy of a specific
film, game, character, artwork or a named artist's look.

## The page (never break these)

- `helm.json` (read at load) gives `width`, `height`, `fps`, `duration_s`, `seed`, `options`, `texts`, `inputs`.
  Draw in fractions of the width and height and time everything from the writing speed and `DUR`, so a new size,
  length or option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- In `setup()`: load the fonts, make the board, the eraser's smear and the chalk grain, lay out every row of text,
  every ring, arrow and underline as point lists, and give each one its start and length in time. `render(t)` only
  decides how much of each shows. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the title and each step while on the board; `window.EV` lists the writing and the wipes.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text, revealed letter by letter. Write only the words the user typed; the diagram's labels
  are the step numbers or words from the prompt, never invented names, figures or dates.

## Look

| Role | Chalk | Whiteboard | Glass |
|---|---|---|---|
| Board | `#2F3D37` | `#F4F5F2` | `#0E1114` |
| Ink (text, drawings) | `#ECEAE2` | `#1E2740` | `#F4F7F5` |
| Sun accent | `#F1D372` | `#E2811C` | `#FFD23F` |
| Rose accent | `#F0A3B5` | `#CF3767` | `#FF5FA2` |
| Sky accent | `#9FCBE6` | `#2A6BCF` | `#3FD0FF` |

- One ink and one accent a shot. The accent marks the title's underline and the step numbers, nothing else.
- Chalk: a grain pattern eats into every stroke, so the slate shows through; dust settles toward the bottom edge.
- Whiteboard: clean marker strokes, a soft sheen across the board, faint grey ghosts of old lessons.
- Glass: the inks glow (two soft copies added on top); a faint reflection runs across the black.
- Every board carries ghosts of earlier erasing; Wear sets how many.
- Type: `ChalklineHead` (Caveat Bold, a quick handwriting) for the title, numbers and labels; `ChalklineHand`
  (Mali Medium, a rounded print hand) for the steps. Both OFL, in `fonts/`.

## Motion

- Writing runs at a steady hand speed (Pace: 10 letters a second Calm, 17 Brisk): the title, its underline, then each
  step's number and text, then its ring in the diagram and the arrow to it. One thing is written at a time.
- A letter is revealed left to right as the hand passes it; lines and rings are drawn along their path from the start.
  A stub of chalk (or a marker) rides at the hand while it writes.
- Pages: `per_page` steps a board. When a page has been read, the eraser wipes it in six sweeps, left and right, top
  to bottom, leaving a smear where it went. The title stays.
- Short shots write faster; too many words for the shot speed the whole lesson up to fit. Long shots hold each page
  longer.
- Never fade text in or out, slide it, or pop it on whole.

## Camera

Front on, 1.04× in, leaning slightly toward the line being written and drifting a little across the shot. No cuts,
shakes or zooms: the board is the whole film.

## Avoid (look rules: break one only where the prompt asks)

Text that appears all at once; colours outside the board's ink and one accent; drop shadows or glow on chalk;
heavy dust or noise over the whole frame; more than one thing written at a time. Always: no diagram label with a
name, figure or date the user didn't give.

## Options

- `board`: Chalk, Whiteboard or Glass (each sets its usual accent and wear: 0.4 on Chalk, 0.2 on the others).
- `accent`: Sun, Rose or Sky.
- `pace`: Calm or Brisk hand speed.
- `per_page`: steps on one board before a wipe (1-6).
- `wear`: ghosts of old erasing, dust and how strongly a wipe smears (0-1).
- `diagram`: the numbered rings and arrows beside the list (4 steps a page or fewer; off on tall frames).

Texts: `title` (one line), `steps` (one step a line). No inputs.

## Build

- `setup()` reads `helm.json`, loads the two fonts, paints the board (base, mottle, ghost sweeps, dust, sheen,
  vignette), the smear canvas and the grain tile; wraps and fits each page's steps, measures every prefix of every
  row, makes the rings, arrows and underline as point lists, and lays out the timeline (writing, holds, wipes).
- `render(t)`: board at the camera; smears of the wipes so far; the ink layer (title, the current page's rows and
  drawings as far as written, cut by the eraser, grained for chalk); the glass glow; the chalk or marker at the hand,
  or the eraser.
- Light: CPU only, about 4 ms a frame at 1080p (14 ms at most at 4K).

## Sound

The music is a light bed made apart from the page: never time the writing to its beat. Effects: chalk writing at each
`chalk` cue, a marker squeak at each `marker` cue (Whiteboard and Glass), and a felt eraser at each `wipe` cue
(`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
