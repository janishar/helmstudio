# Tabletop

An establishing shot: by default a whole town, but any place or subject the prompt asks for (a real city, a
harbour, a factory, a stadium), built as a painted toy model, seen from high above through a lens that keeps only
a strip sharp, its life running in quick steps. 3D (three.js), rendered on a GPU host only.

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
  picture, in any order, cold. Every actor's place is a function of world time; set them, the lights and the camera
  from `t` alone, then render once. No clock, no animation loop, no state kept between frames.
- Build the town, its routes and every random choice in `setup()`, from `seed`. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the place name while it is on screen; `window.EV` lists the ratchet and the lights' waves.
- Keep your own globals inside the `helm` object.
- Show only the place name the user typed; no real brands or logos. A real landmark the prompt names is a simple
  painted model of it.

## Look

| Role | Hex |
|---|---|
| Roof brick | `#C8553D` |
| Wall chalk | `#F4ECDC` |
| Grass felt | `#7DBE5A` |
| Water gloss | `#4FA3C7` |
| Road grey | `#5B5F66` |
| Hero | option `hero` |

- Low-poly shapes, flat shaded: houses are boxes with pyramid roofs, trees are balls and cones on sticks, people are
  pegs. Many of one shape are one instanced mesh.
- Matte paint everywhere; water is the only gloss. Felt on the grass, faint brush streaks on the roads, clear shadows
  under every object.
- Grade (in the pass): saturation up, a slight warm cast, the darkest tones kept above 10 % brightness.
- Only the hero wears the hero colour.
- Type: `TabletopName` (Barlow Condensed Bold) for the place name, flown on a banner behind a small plane or on a
  sign by the road.

## Motion

- The world moves in steps: actors, lights and sun are placed at world time rounded down to the last step, each step
  lasting Hold output frames (`tw = speed × floor(t ÷ step) × step`). The camera moves every frame. At Speed 1 the
  hold drops to one frame: everything runs smoothly.
- Moves to use: focus follow (the sharp strip stays on the hero); a lights wave (at dusk and night, windows come on a
  street a beat); a slow-down (Speed falling to 1 as the hero arrives: keep world time continuous across it); a toy
  train circling with the camera and the strip riding along; a lift-off (the camera rises until the board's edge and
  the table show).
- Cuts: on a bar line, or the strip moves to another part of town and the next shot starts there.

## Camera

High, looking down 35-50°, a long lens (vertical fov 16-22°), 60-150 m up; a slow drift (at most 2 % of the frame a
second) or a slow turn about the town. The lens is a pass: blur grows with the distance from a horizontal strip
(option `strip`, % of the frame), up to about 2 % of the frame's height at the edges, the strip at the hero's height
on screen. One sun (its height and colour from Time of day) with clear shadows, and a sky fill.

## Avoid (look rules: break one only where the prompt asks)

Photoreal textures; the camera under 30 m (but a planned close-up of the hero); a frame sharp from top to bottom;
smooth world motion while sped up; a shaky camera.

## Options

- `place`: Canal town, Rail junction, Orchard village or Fairground (the town's plan and its hero: a barge, an engine,
  a cart); Rail junction sets Speed 60, Fairground sets Dusk.
- `time`: Dawn, Midday, Dusk or Night (the sun; windows light at dusk and night).
- `speed`: how fast the world runs (1-120×).
- `hold`: output frames a world step lasts (2-6).
- `strip`: the sharp strip's height (6-25 % of the frame); Lift-off needs 10 or more.
- `hero`: Red, Yellow, Blue or White.
- `lift_off`: the camera rises over the last quarter to show the model on its table.

Text: `place` (the place name on the banner).

## Build

- `setup()` reads `helm.json`, loads the font, plans the town (streets, houses, trees, the place's own feature and the
  hero's path), builds it as instanced meshes on a felt board on a table, the walkers, the hero, the banner plane,
  the sun and the render target with the lens pass.
- `render(t)` works out world time, places the walkers, the hero, the wheel and the plane, lights the windows, moves
  the camera, puts the strip on the hero, renders the scene into the target and the pass to the screen.
- GPU only: about 0.1-0.25 s a 1080p frame for a busy town with shadows and the pass.

## Sound

The music is cheerful steel drums, nylon guitar, shaker and a light synth arpeggio (about 118 bpm), made apart from
the page: never time a step or the lights to its beat. Effects: a wind-up toy's ratchet at each `ratchet` cue and a
small light switch's click at each `lights` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
