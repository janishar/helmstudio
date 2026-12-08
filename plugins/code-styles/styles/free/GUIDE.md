# Free

Any shot no other style fits: a filler, a title, a chart, a map line, a caption card, or an overlay on a clip. No set
look: you pick it from the prompt, the Look when one is given, and the inputs. 2D, canvas (or SVG drawn to it).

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
  Draw in fractions of the width and height and of the length, so a new size or length needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no `Date`, no animation loop, no state kept between frames. It may be async
  (the starter awaits the Under frame).
- Load fonts and pictures and make everything random in `setup()`, from `seed` (the starter's `rng`). `render(t)`
  only reads what `setup()` made. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t`; `window.EV` lists cues `{t, type}` (type `hit`, and any type the brief lists) for sound.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text, exactly as typed. Never invent a name, a brand, a logo, a credit or a quote.

## Look

Yours to choose, one look for the whole shot:

- Palette: 3-5 colours that fit the prompt (the Look's colours when given), one of them an accent for the one thing
  each moment is about. Over a clip, colours that read on its pictures.
- Type: from the bundled fonts (OFL, `fonts/`): `FreeSans` (Inter, 100-900), `FreeDisplay` (Barlow Condensed Bold),
  `FreeSerif` (Libre Caslon Text Italic), `FreeRound` (Nunito Bold). At most two in a shot. Text at least 3.5 % of
  the height, on screen long enough to read twice.
- Shapes, paths, gradients, simple charts, maps from data you write in `setup()`; pictures from the inputs.

## Motion and camera

- Ease every move (cubic in-out or out); hold still between moves. A move takes 0.3-0.8 s.
- Pick the camera from the prompt: flat and still by default; slow push in or drift (scale 1.0 to 1.08 over the
  shot) for a filler; a pan along a wide drawing for a map or a timeline.
- Cuts between cards: a straight cut, a short fade, or a wipe.

## Under (an overlay on a clip)

- When `inputs.under` is set, its frames are `inputs/under/<n>.jpg` (frame n at the shot's fps). The starter finds
  the last frame in `setup()` and draws frame `floor(t × fps)` under everything, cropped to cover. Keep that.
- Draw on top only what the prompt asks: a lower third, a title, a caption, an arrow or a ring on something, a
  highlight, a map line, a counter. Leave the clip readable: keep marks to the edges and thirds, never over faces.
- The length is set (`duration_s`); past the clip's end its last frame holds. The clip's own sound is kept.

## Inputs and texts

- Inputs: `under` (a video), `image1`, `image2`, `image3` (pictures: logos, photos, a map). Use only those given:
  a picture is shown or restyled as itself, never drawn again beside itself.
- An SVG input (a take made by Image → SVG) is `inputs/<name>.svg`. To move its parts, fetch its text in `setup()`
  and inline it (DOMParser): draw strokes on with `stroke-dasharray` and `stroke-dashoffset`, cut with a `clipPath`,
  morph between two paths with the same point count, recolour by `fill`. Else draw it as a picture, like any input.
- Texts: `title` and `lines` (one row each). The starter is only a start: it shows them one after another, the
  length split evenly. With many lines, group them (several on screen at once) so each stays long enough to read
  twice; keep every one of them on screen somewhere.

## Avoid (look rules: break one only where the prompt asks)

Text under 3.5 % of the height; 3D (Free is 2D). Always: no brand, logo or name the user did not give; no copy
of a known title sequence; nothing drawn from a clock.

## Build

- `setup()` reads `helm.json`, loads the fonts and pictures, plans every moment as data (what is on screen from when
  to when) and seeds every random choice. `render(t)` finds the moments that hold `t` and draws them.
- Light: a few ms a frame at 1080p, plus one picture load a frame with Under.
