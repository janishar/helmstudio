# Routeworn

A journey told on a hand-drawn map: a route inks itself across the land (invented by default, real if
the prompt names real places), a pin drops at each stop,
its name is lettered in and a stamp lands beside it. For travel, history and chases. 2D, canvas only.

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
  Draw in fractions of the frame's short side and in seconds of the shot, so a new size, length or option needs no
  new code. A portrait frame lays the journey along its height.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop. Start every frame with
  `ctx.reset()` so no canvas setting leaks from the frame before.
- Load fonts and pictures, make the land and everything random in `setup()`, from `seed` (the starter's `rng`).
  `render(t)` only reads what `setup()` made. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the cues.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text. Label only the places the user typed, in the stops or in the prompt ("a trip from
  Japan to India" labels Japan and India): never invent a town, a river's name, a country or a date. Unnamed stops
  stay unnamed pins.
- No map data files, tiles, satellite or street imagery. By default the land is invented from the seed; if the
  prompt names real places, draw their real geography as a recognisable hand-inked approximation (simplified coasts
  and borders from general knowledge), the stops at their rough real positions.

## Look

| Role | Parchment | Chart | Night |
|---|---|---|---|
| Sea | `#C4C6A2` | `#B9D3CC` | `#101A23` |
| Land | `#EEE1BE` | `#F2E9D2` | `#2F4253` |
| Ink (coast, hills, type) | `#3A2918` | `#1E3245` | `#D8CFB5` |
| Route, pins, notes | `#A3302A` | `#C4462E` | `#F2B23C` |
| Chaser | `#28507F` | `#6A3E9E` | `#E2645C` |
| Stamp | `#2F6450` | `#1D6E8A` | `#8CC9B6` |
| Hill shade, woods | `#8C6E48` | `#7C8A6A` | `#8796A0` |

- The map is drawn once, larger than the frame (1.6 times each side): sea, three fading ripple lines off every coast,
  land, a firm inked coast, hills as humps with a few shade strokes, small woods, wave ticks in open sea, a faint
  grid, one compass rose in the clearest sea, a double-ruled border.
- Wear on top: soft stains, paper fibres, specks and two fold creases. A vignette darkens the frame's edges.
- Hills and woods keep clear of the stops and the route, so names, pins and stamps sit on quiet ground.
- Type: `RouteName` (Cormorant SC SemiBold, bundled) for the title and place names, letter-spaced, with a halo of land
  colour; `RouteHand` (Caveat SemiBold, bundled) for the handwritten notes, in the route colour.
- The route is the strongest colour on the map; the stamp's colour appears only in stamps.

## Motion

- The title shows first, large in a ruled cartouche over the whole route, then settles into the top-left corner.
- Then the pen travels leg after leg: each leg's time follows its length, eased (slow off a stop, slow into the next).
  Linger sets the share of the shot spent waiting at stops.
- At a stop: the pin drops and settles with a small bounce; the name writes in from its first letter; the note
  writes in by hand under it; the stamp hits a beat later (big to its size in a few frames, a little turned, ink
  worn).
- The dashes are pinned to the route's start, so they never crawl as the line grows.
- Chase: a second, thinner trail of dots follows the route a moment behind, running beside it, with its own arrow.
- Photo: taped above the last stop just after it is reached.
- Every move is smooth on every frame; nothing holds on twos.

## Camera

Flat, top-down, never tilted or rotated. It opens on the whole route, follows the pen (a little behind it, at Zoom)
between the first and the last stop, then pulls back to show the whole journey for the end. It never leaves the
map's edge. No shakes, no whip pans.

## Sound

Ask for: a travelling score (acoustic guitar, accordion, upright bass, brushed snare, light strings, about 100 bpm),
made apart from the page: never time a pin to its beat. Effects: a push pin going into cork at each `pin` cue and a
rubber stamp hitting thick paper at each `stamp` cue (`window.EV`). Keep those types; a new kind of moment gets no
sound unless the brief lists it.

## Avoid (look rules: break one only where the prompt asks)

- Always: no map data files or imagery; no names, dates, distances or numbers the user did not give (no scale-bar
  figures, no invented towns).
- A globe, a tilted 3D map or a camera that spins.
- Crawling dashes, a route that jumps, or a pin that appears without its drop.
- Glossy, glowing or neon lines: everything is ink on paper.
- Text in a box over the map other than the title cartouche.

## Options

- `travel`: Foot (dashes with a little wander), Rail (a line with cross ties), Sea (dots; stops become islands and the
  route crosses open water) or Air (long dashes on arcs). Picking Sea sets `paper` to Chart; Air sets `zoom` to 1.1;
  the others set Parchment and 1.3.
- `paper`: Parchment, Chart or Night.
- `linger`: share of the moving time spent at stops (0.1-0.7).
- `zoom`: how close the camera follows the pen (1-1.6); a chase needs 1.4 or less so the chaser stays in frame.
- `chase`: a second trail follows the route.
- `stamps`: a stamp beside each named stop.

Texts: `title`, and `stops` (one line each, in order, `Place` or `Place: note`; at most 8). Input: `photo` (a
picture taped down at the last stop).

## Build

- `setup()` reads `helm.json`, loads the fonts and the photo, places the stops along the frame's long side, builds the
  route (Catmull-Rom on land and sea, arcs in the air, wander on foot), raises land under the route and the stops,
  marches the height grid into the land fill, coast and ripple lines, draws the whole map with its wear into one
  canvas, makes each stamp with worn ink, times every stop, and works out the fit view.
- `render(t)` finds how far along the route the pen is, sets the camera (fit view blended to follow), copies the
  map's part in view, then draws the route so far, the chaser, stamps, pins, labels and notes, the photo, the vignette
  and the title.
- Light: CPU canvas, about 10 ms a frame at 1080p; the map takes about 2 s to make in `setup()`.
- For many stops keep the list as data made in `setup()`; never build anything up frame by frame.
