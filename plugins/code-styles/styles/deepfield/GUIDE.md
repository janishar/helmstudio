# Deepfield

Deep space for sci-fi, cosmos and dream moments: a still field of stars, a nebula of soft layered gas, planets made in
the shader, the camera drifting slowly past them while a title lights up. 3D (three.js), rendered on a GPU host only.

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
  picture, in any order, cold. Set the camera, each body's turn and orbit, the shader uniforms and the texts from `t`
  alone, then render once. No clock, no animation loop, no state kept between frames.
- Time never reaches a shader as raw seconds: wrap it first (`t mod period`, as an angle) and move the noise around a
  small circle, so a long shot's noise stays exact and still loops smoothly.
- Build the stars, the bodies, the text strips and every random choice in `setup()`, from `seed`. Set
  `window.READY = true` last.
- `window.TEXTS(t)` lists the title or line on screen; `window.EV` lists each line's `chime` and the title's `swell`.
- Keep your own globals inside the `helm` object.
- Show only the user's title and lines. No ships, emblems, alien designs or places from any film, show or game; no
  real mission names or logos.

## Look

| Role | Glacier | Ember | Orchid | Verdigris |
|---|---|---|---|---|
| Void | `#02050B` | `#070407` | `#050310` | `#020806` |
| Gas A | `#2467A8` | `#B5392A` | `#8E3AA6` | `#1C7D6E` |
| Gas B (hot core) | `#7ED3E6` | `#F2A65A` | `#F07FB8` | `#BEE27E` |
| Cold dust | `#2A1E5C` | `#3A1A4E` | `#1E2C6E` | `#272456` |
| Star white | `#E2F2FF` | `#FFEBD6` | `#F5E8FF` | `#EAFFF3` |
| Glow (sun, air, text halo) | `#8FD8FF` | `#FFB070` | `#FF9BD2` | `#A8F5C4` |

- The void stays near black: most of the frame is dark, light comes in pools.
- Stars: one draw of points. Most are faint pin-points on a far shell; a few are bright; some sit near the camera's
  path and slide past it. Tints lean a little warm or cold around the palette's white; twinkle is slight.
- Nebula: a sky sphere whose colour is a warped fbm, densest along one band across the sky, cut by darker dust lanes.
  Gas A fills it, Gas B only in the densest parts of the band.
- Planets: spheres coloured in their own space by noise (rocky: sea, land, small ice caps; giant: bands bent by
  noise), lit by one sun with a soft terminator, a thin atmosphere rim and a halo just past the limb. A ring is banded
  by noise along its radius and dark where the planet's shadow falls.
- Lens: a soft glow from the bright parts, a gentle vignette, ACES tone map. Grain comes from the encoder: never draw it.
- Type: `DeepTitle` (Lexend Exa Light) for the title, upper case, wide tracking, a halo in the glow colour;
  `DeepLine` (Jura Medium) for lines, sentence case, in the lower part of the frame.

## Motion

- Slow and steady. The camera's move eases over the whole shot (sine in and out); nothing starts or stops sharply.
- Planets turn on tilted axes, a few hundredths of a radian a second; moons run an arc around their planet across the
  shot (fractions of `DUR`).
- The nebula breathes: its noise moves around a small loop (90 s) and never visibly scrolls.
- Text: a soft sweep reveals each item left to right (title 1.6 s, line 0.9 s), and it fades out at the end of its
  span. Lines share the first half of the shot one after another; the title holds from just after them to the end
  (from 30 % with no lines).
- Moves to use: a planet rising into the lower frame as the camera tilts down; a slow orbit past a ringed giant; a
  moon crossing its planet's lit limb; a push through the stars where the near ones slide by; a cut to black between
  shots.

## Camera

A 40° vertical lens (wider in a tall frame so the bodies still fit). Moves are slow pushes, tilts and arcs over the
whole shot, plus option `drift` pushing along the view. No shake, no fast pans, no zooms. The sky sphere and the sun
ride with the camera (they are infinitely far); planets and near stars give the parallax. One sun lights every body;
put it to the side or behind for a crescent and a lit rim, never flat from the camera.

## Sound

The music is a slow ambient space score (soft analogue synth pads, a deep sub drone, a glassy arpeggio, a distant
choir pad, around 70 bpm), made apart from the page: never time a move to its beat. Effects: a soft glassy shimmer at
each `chime` cue (a line appears) and a deep sub swell at each `swell` cue (the title's reveal), from `window.EV`. Keep
those types; a new kind of moment gets no sound unless the brief lists it.

## Avoid (look rules: break one only where the prompt asks)

Always: no spaceships, stations or emblems that echo any franchise (ships the prompt asks for are designed here).
By default the planets are invented; real ones the prompt names (Earth, Saturn) are drawn recognisably in the
shader. Look: a busy
frame with no dark; fast camera moves, shake, lens flares that streak; text on a band or panel; raw `t` in a shader.

## Options

- `scene`: Planet rise (a world's limb rises into the lower frame), Ringed giant (a banded giant, its ring and a
  moon), Twin moons (a half-lit world, two moons crossing), Nebula drift (a push through stars and gas, a far small
  world); Nebula drift sets Nebula 0.9, the others 0.6.
- `palette`: Glacier, Ember, Orchid or Verdigris (the table above).
- `nebula`: how much gas (0 none, 1 full); Nebula drift needs 0.4 or more.
- `stars`: how many, in thousands (4-40).
- `drift`: how far the camera pushes along its view over the shot (0-1).
- `dream`: a stronger glow, a slight colour fringe at the edges and a slow roll; needs Nebula 0.3 or more.

Texts: `title` (the title), `lines` (up to 4 short lines shown in turn).

## Build

- `setup()` reads `helm.json`, loads the fonts, picks the scene and palette, builds the sky sphere (nebula shader),
  the star points (positions, sizes, tints, twinkle phases), the sun's glow sprite, each body (planet shader, halo
  shell, ring), the render target with mips and the lens pass, and one text strip per title and line (Canvas 2D drawn
  pixel for pixel, on a quad over the pass).
- `render(t)` eases the camera along the scene's move, puts the sky and sun at the camera, sets the wrapped time
  uniforms (nebula loop, twinkle), turns and places the bodies, sets each text's reveal and fade, renders the scene
  into the target and the pass and texts to the screen.
- GPU only, light: about 2-4 ms a 1080p frame on Apple silicon (Metal), whatever the scene.
