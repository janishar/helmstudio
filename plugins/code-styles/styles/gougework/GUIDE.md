# Gougework

A folk tale, a war or a protest (by default; any subject the prompt asks for is cut the same way) cut into a block
and printed: gouge hatching, one or two inks on warm paper, the
block landing with a thump. 2D, canvas only.

## Use

Openings, chapter cards and story beats that should feel told by hand and handed round: a village tale, a march, a
war remembered, a crowd with one demand. Good for a title over a scene and a few short lines under it.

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
  Draw in fractions of the width and height and in fractions of `DUR`, so a new size, length or option needs no new
  code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Load fonts and pictures, cut every gouge and make the paper, the wood grain and the ink voids in `setup()`, from
  `seed` (the starter's `rng`). `render(t)` only decides what shows and where. End `setup()` with two throwaway
  `render` calls (Chromium settles how it backs each canvas on the first draws), then set `window.READY = true`.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the presses and the
  carves.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text. Show only the words the user typed: no invented slogans, names, flags or emblems
  (a real flag the prompt names may be cut, simply).

## Look

| Role | Hex |
|---|---|
| Paper | `#EFE7D6` |
| Key ink (the block: sky, ground, figures, type) | `#1A1714` |
| Second ink, Red | `#B5372A` |
| Second ink, Ochre | `#C98B2B` |
| Second ink, Blue | `#2E5A86` |

- Two blocks, two inks at most: the second ink (land, sun, smoke) prints first, the key block over it. Both multiply
  into the paper. With `second` None the second block prints in key ink.
- Everything is a cut: light is where wood was taken away. Skies are rows of gouges, wider toward the light; land
  shows its contours as rows of cuts; ground carries short upright cuts like grass.
- Each figure is a flat silhouette with a cleared rim (a line of bare paper round it) and one cut along its back.
  Overlapping figures keep a cut between them.
- The block shows its wood: long grain streaks bent round a knot or two, lifted out of every ink, and specks and skips
  where the roller missed. The grain stays put; the voids change on every print.
- Type: `GougeTitle` (Alfa Slab One) for the title, on a banner carried by the crowd or a ribbon cut at the top;
  `GougeLine` (Castoro Italic) for lines, cut out of the calm band at the foot of the block.

## Motion

- The world moves a print at a time (option `prints`, prints a second): `floor(t × prints) ÷ prints`, never smooth.
  Figures step about 2.5 times a second; each print is pulled a hair off register from the last.
- Moves to use: the first pass (the second ink alone on the paper); the press (the key block lands on a thump, a
  small jolt, its register settling over three prints); the carve (the sky cut row by row, alternate rows from the
  other side); the march (figures cross a little of the frame, the banner with them); the rising sun; a line cut in
  a letter at a time.
- Cuts: a new press (paper, second ink, then the key block), or a hard cut on a thump. No cross-fades, no blur.

## Camera

Flat and square to the block, no perspective. A slow push (at most 1.05× a shot) toward the middle; a jolt only on a
press. The subject stands on the ground line, the title above it, the lines at the foot.

## Sound

The music is made apart from the page: a folk ensemble (frame drum, fiddle, low brass, hand claps), steady and
marching; never time a cut to its beat. Effects: a heavy wooden press thud at each `press` cue and a gouge biting
into wood at each `carve` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.

## Avoid (look rules: break one only where the prompt asks)

Gradients, glows, soft shadows or anything that looks lit; more than two inks; smooth motion; text over a picture
without a cleared ground. Always: no hate symbols, real emblems, uniforms' insignia, slogans the user didn't type,
a known print's figures, or gore; a real flag only when the prompt names it.

## Create options

- `mood`: Folk tale (a walker on a hill road, trees, the sun), War (a column with staves, smoke on the ridge) or
  Protest (a crowd carrying the title on a banner under a rising sun); picking one sets `second` and `crowd`.
- `second`: the second ink: Red, Ochre, Blue or None.
- `crowd`: how many figures (1-12); a protest needs 3 or more. Over 3 they stand in two rows.
- `prints`: prints a second (4-12): how often the world steps and the ink voids change.
- `grain`: how much wood grain and roller skips show (0-1).

Texts: `title`, `lines` (one line each, cut in turn across the last two thirds of the shot). Input: `photo` (a
picture cut into the key block as a line screen, rows of ink as thick as the picture is dark, in place of the sky
and land; it is the subject: cut nothing again that it already shows).

## Build

- `setup()` reads `helm.json`, loads the fonts and the photo, makes the paper (mottle and fibres), the wood grain and
  four void tiles, the land and its contour cuts, the sun and its rings, the sky as a solid block and as a carved
  one, the ground and its cuts, the figures and the banner or ribbon.
- `render(t)` builds two layers: the second ink (the sun, cut by the land, then the land) and the key block (the sky
  as far as it is carved, the sun's clearing and rays, the ground, trees, figures, the title, the line being cut),
  lifts grain and voids out of each, then multiplies both into the paper under the push, the press jolt and the
  register.
- Light: CPU only, about 5-7 ms a frame at 1080p (measured, Chromium headless shell on Apple silicon).
