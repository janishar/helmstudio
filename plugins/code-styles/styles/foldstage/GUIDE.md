# Foldstage

A storybook scene: a pop-up book open on a table by a window (by default; the prompt may set it anywhere), its
printed card pieces standing up to stage whatever the prompt asks for. 3D (three.js), rendered on a GPU host only.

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
  picture, in any order, cold. Set every hinge angle, the camera, the light and the page prints from `t` alone, then
  render once. No clock, no animation loop, no state kept between frames.
- Build the scene, the card art (Canvas 2D into textures) and every random choice in `setup()`, from `seed`. Set
  `window.READY = true` last.
- `window.TEXTS(t)` lists the title or caption on screen; `window.EV` lists the cover's creak and each card's snap.
- Keep your own globals inside the `helm` object.
- Print only the user's title and captions; no invented names or signs.

## Look

| Role | Hex |
|---|---|
| Table (pale oak) | `#C9A67A` |
| Page | `#F7F1E3` |
| Cover board | `#2F6F73` |
| Ink (outlines on the art) | `#2B2622` |
| Colour A / B | from the scheme |

Schemes (A / B): Orchard `#E4572E` / `#7FB069`, Harbour `#2E86AB` / `#F6C445`, Snowfield `#8DB8D8` / `#C8553D`,
Lantern `#3B2F63` / `#F2A541`.

- Every piece is printed card: a thin plane with its art in front and a flat print of colour A behind (pop-ups are
  printed on both sides); `alphaTest` with a matching depth material, so its shadow takes the art's outline. Matte.
- A spread uses the page, colour A, colour B and the ink of its drawings; the table and room stay light and neutral.
- Type: `FoldTitle` (Fredoka SemiBold) on the cover and signs in the book; `FoldCaption` (Nunito Bold) for captions
  printed on the page.

## Motion

- Gentle. A piece stands up with an ease-out over the Pop time, then flutters ±2° for 0.3 s as the card settles.
- In: the set rises first, props next, the hero last. Out: the hero folds first, the set last, then the page turns.
- Moves to use: the spread opening (the cover lifts about the spine, the pieces stand); a pull tab (a character
  sliding along a slot); a wheel (a paper disc turning behind a window to change the sky); a flap lifting to show
  what was behind it; paper snow or petals drifting down and resting on the page.
- Cuts: a page turn, or the camera lifts away and finds the next spread already open.

## Camera

A 34° lens (about 50 mm), 0.3-0.7 m from the book: from above the closed book down to the pieces' height on a slow
arc (at most 30°), a focus pull between pieces. Depth of field from the post pass (a disc of taps by the distance from
the focus; option `focus`). Light: a window's daylight from one side (a directional light with soft shadows), a white
bounce (hemisphere light), AgX tone mapping with the page just under white.

## Avoid (look rules: break one only where the prompt asks)

Glossy, plastic or rounded forms (everything is printed card); pieces passing through each other or the page; text
floating outside the book. By default a light room (night lives in the book's art) and at most 3 spreads.

## Options

- `spreads`: 1-3; the book turns a page between them.
- `scheme`: Orchard, Harbour, Snowfield or Lantern (colours A and B); Lantern sets the Late light.
- `light`: Morning (low, warm, from the left), Noon (high, neutral) or Late (low, golden, from the right).
- `focus`: 0 deep, 1 shallow; three spreads need 0.8 or less.
- `pop`: Gentle, Normal or Snappy (how fast a piece stands).

Texts: `title` (the cover), `captions` (one per spread). Input: `hero` (a picture printed on the hero's card).

## Build

- `setup()` reads `helm.json`, loads the fonts and the hero picture, builds the table, the book's two halves (the
  right one turning about the spine), the leaf that turns, each spread's page prints and pieces with their times, and
  the render target and depth-of-field pass.
- `render(t)` sets the cover's lift, the open spread, the leaf's turn, each piece's stand, the camera on its path and
  the focus on the hero, then renders the scene into the target and the pass to the screen.
- GPU only: about 0.05-0.15 s a 1080p frame at 2× on Apple silicon (shadows and the pass).

## Sound

The music is chamber music for a picture book (harp, clarinet, bassoon, light hand percussion), made apart from the
page: never time a fold to its beat. Effects: an old book spine's creak at each `creak` cue and card stock snapping
upright at each `snap` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
