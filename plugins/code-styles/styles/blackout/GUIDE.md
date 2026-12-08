# Blackout

By default a crime story's night monologue in black and white (any subject or setting the prompt asks for is lit
and staged the same way): a room lit by one hard light through window blinds, rain outside,
a figure standing in the stripes, the narrator's lines typed at the foot of the frame. 3D (three.js), rendered on a
GPU host only.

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

- `helm.json` (read at load) gives `width`, `height`, `fps`, `duration_s`, `seed`, `supersample`, `options`,
  `texts`, `inputs`. Render at `supersample` (`renderer.setPixelRatio`) and show at `width` × `height`.
- three.js is `./lib/three.module.min.js` (one ES module, the workspace puts it there): `import * as THREE from
  "./lib/three.module.min.js"`. Only its core: no addons (they import a bare `three`).
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. Every drop of rain, the lightning, the figure, the light and the camera are set from
  `t` alone, then the scene renders once. No clock, no animation loop, no state kept between frames.
- Build the room, the rain's seeds, the lightning's strike times and every random choice in `setup()`, from `seed`.
  Set `window.READY = true` last.
- `window.TEXTS(t)` lists the title or line on screen; `window.EV` lists the thunder and the typing.
- Keep your own globals inside the `helm` object.
- The words are drawn as text on the page's second canvas (`#words`), never baked into a texture. Show only the
  title and lines the user typed: no invented names, signs, plates or headlines.

## Look

| Role | Value |
|---|---|
| Key light (street lamp through the blinds) | white, hard, the only strong light |
| Deep shadow | black; most of the frame |
| Plaster (walls) | mid grey `#9A9690`, faint blotches |
| Cloth (the figure) | near black `#1B1A19` |
| Paper (desk) | `#E8E4DA`, the brightest thing in the room besides the stripes |
| Type | `#ECEAE4` on a soft black shadow |

- Black and white by default; colour only if the prompt asks, kept noir (low saturation, one hard light, mostly
  dark). The pass turns the picture to grey, sets the black and white points and an S-curve
  (option `contrast`), adds a faint tint (option `tint`), darkens the corners and lays grain new on every output
  frame, seeded by the frame number.
- Most of the frame is black. Light shows only where the key falls: the blinds' stripes across the back wall, the
  floor and the figure. A weak fill keeps the dark side just readable.
- The figure is a silhouette (hat, coat, shoulders); the face is never lit full on.
- Outside: rain streaks and the dark blocks of the street's far side, a few windows still lit, seen through the
  slats.
- Type: `BlackoutTitle` (Antonio Bold) for the title, upper case and widely spaced; `BlackoutType` (Courier Prime)
  for the monologue, typed letter by letter, centred, at the foot of the frame, wrapped to fit.

## Motion

- Slow and still. The figure barely moves: a breath, one slow half turn from the window toward the camera.
- The rain never stops: every drop falls on its own loop, a short slanted streak.
- Lightning: a double flicker that floods the stripes, lifts the room out of the dark for a beat and shows the far
  side of the street; the thunder follows about 0.7 s later.
- Words: the title fades up, holds and fades; each line is typed in (about 22 letters a second, at most 40 % of its
  slot), held, then gone before the next one starts.
- Moves to use: a light sweeping the stripes across the room (a car passing below); a match struck in the dark
  (a small light, a face for an instant); smoke turning in the key; the blinds tipping shut to end a scene.
- Cuts: a straight cut, a cut on the lightning, or a fade to black.

## Camera

Eye height or a little under, a 38° lens (about 35 mm), a slight tilt (about 4°) that settles as the shot goes on. One
slow push in toward the figure over the shot. Square and portrait frames aim at the figure itself. Light: one spot
light outside the window with sharp shadows (2048 map), a dim desk lamp, a faint fill; AgX tone mapping before the
grade.

## Avoid (look rules: break one only where the prompt asks)

Colour (beyond the faint tint); a bright, evenly lit room; soft daylight; a fast or shaky camera; rain that stops,
jumps or repeats in step; text in a box or banner; a lit, readable face held for long. Always: no copy of any real
film's shot, set or title.

## Options

- `rain`: how heavy the rain is (0-1); lightning needs 0.3 or more.
- `blinds`: how far the slats are open (0 nearly shut, thin stripes; 1 open, wide stripes).
- `contrast`: Soft, Hard or Crushed (the black and white points, the S-curve and the key's strength); each sets
  `grain` (0.3, 0.4, 0.6).
- `grain`: how much grain (0-1).
- `tint`: Silver (neutral), Steel (cold) or Bromide (warm).
- `lightning`: strikes, about one every 8 s.

Texts: `title` (shown near the start), `lines` (the monologue, one line each, sharing the rest of the shot).

## Build

- `setup()` reads `helm.json`, loads the fonts, builds the room (walls round the window, floor, ceiling, desk, lamp,
  chair, coat stand), the blinds, the figure, the far side of the street, the rain's seeds, the key and fill, the
  strike times, the words' timings and rows, and the render target and grade pass.
- `render(t)` places every drop, turns the figure, sets the key and fill from the lightning, moves the camera,
  renders the scene into the target and the pass to the screen, then draws the words.
- GPU only: a few ms a 1080p frame on Apple silicon (one shadowed spot light and the pass).

## Sound

The music is slow night jazz (muted trumpet, upright bass, brushed drums, a low piano, about 70 bpm), made apart from
the page: never time a moment to its beat. Effects: a distant thunder roll at each `thunder` cue and a short burst of
typewriter keys at each `keys` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
