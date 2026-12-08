# Facetland

A journey over open land (by default; the prompt may ask for a city, a coast, another world): the camera flies a
long line through a full-scale landscape cut into flat facets, fog
softening every ridge toward a graded sky. Use it for an opening over the land, a road-trip or quest montage, the
leg between two places, or a closing pull-away. 3D (three.js), rendered on a GPU host only.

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
  picture, in any order, cold. The camera's place is a distance along the flight line (`speed × t`); clouds and
  words are set from `t` alone, then the frame renders once. No clock, no animation loop, no state kept between
  frames.
- Build the land, the flight line, the trees, the clouds and every random choice in `setup()`, from `seed` (the
  page's seeded random and seeded noise). Draw word textures there too, on a CPU canvas (`willReadFrequently`),
  and upload them there (`renderer.initTexture`): a texture first uploaded mid-shot can differ by a pixel. Set
  `window.READY = true` last.
- `window.TEXTS(t)` lists the title or place name on screen; `window.EV` lists the wind at the start and each place
  name's arrival.
- Keep your own globals inside the `helm` object.
- Show only the title and place names the user typed; no brands or signs. By default the land is invented; if the
  prompt names real places or landmarks, make a recognisable faceted approximation from general knowledge (no map
  or height data files).

## Look

| Role | Valley | Alpine | Dunes | Archipelago |
|---|---|---|---|---|
| Low ground | `#86B552` | `#7CA65A` | `#E8BD82` | `#74B95C` |
| Upper ground | `#5E8A3E` | `#557D48` | `#D69860` | `#4F9346` |
| Rock (steep faces) | `#8A8274` | `#7E7B78` | `#B9683F` | `#8E928A` |
| Shore | `#D8C68E` | `#B9B29C` | `#E6C08A` | `#EAD9A4` |
| Water | `#3F8DB0` | `#4BA6B8` | none | `#2E9CC4` |
| Snow | `#EEF1F3` | `#F3F5F8` | none | none |

- Every triangle is one flat colour, chosen by its height and steepness with a small seeded nudge in lightness.
  The grid is jittered so the facets are uneven, never a visible lattice.
- Trees are a few solid shapes, instanced: a six-sided cone (pine), a twenty-sided ball (broadleaf) or a low ball
  (shrub), each on a four-sided trunk. They grow in patches, off the water and the steep faces, under a tree line.
- Water is one faceted sheet with a slight seeded tilt per facet, the only surface with a sheen: the sun leaves a
  broken streak on it.
- Sky: a dome, top colour to horizon colour, a hard-edged sun disc and a soft glow round it. The fog is the horizon
  colour, so far ridges fade into the sky in layers.
- Clouds: flat puffs of four faceted blobs, lit by the sun and tinted by the horizon.
- Type: `FacetlandType` (Josefin Sans SemiBold), white, spaced wide, upper case, with a soft dark shadow. The title
  sits in the upper third; place names sit low left under a short rule.

## Motion

- The camera never stops: constant speed along a smooth line (`speed` in m/s). Words and clouds are the only
  other motion; the land is still.
- Banking: the camera rolls into each bend, at most about 11°.
- Words: the title fades and rises in over 0.7 s, holds, fades out by 45 % of the shot (at most 5.5 s). Each place
  name then gets an equal share of the rest: in over 0.7 s, out over 0.6 s.
- Moves to use: a crest reveal (the line climbs over a ridge and the next valley opens); a river follow (low over
  the water, banks sliding by); a pull-up (Climb: the land falls away to show the whole range).
- Cuts: none inside a shot; a journey of several legs is several shots, each one starting where the last one's
  line pointed.

## Camera

- Vertical fov 52°, a wide eye in the sky; far plane just past the fog.
- Height: Glide 70 m, Low pass 16 m, Climb from 30 m up to about 380 m. The line keeps clear of the ground under and
  ahead of it.
- Looks 140 m ahead along the line and a little down (more on Glide than on Low pass).
- Light: one sun from the time of day (low and in front for Dawn, Golden hour and Dusk, so the facets read against
  the light), a sky fill between the top and horizon colours. No shadow maps: the facets carry the light.

## Avoid (look rules: break one only where the prompt asks)

- Smooth shading, textures or photo detail: every surface is flat facets.
- By default no small model or board's edge (that is Tabletop): the land runs past the fog on every side.
- The camera stopping, reversing, shaking or passing through the ground or a tree.
- Always: no signs or words other than the user's.
- Text in a box or band.

## Options

- `terrain`: Valley (green hills, a river), Alpine (high walls, rock and snow, pines), Dunes (terraced sand and red
  rock, shrubs, no water) or Archipelago (islands in open sea); Dunes sets Forest 0.1.
- `time`: Dawn, Day, Golden hour or Dusk (sky, fog and sun).
- `flight`: Glide, Low pass or Climb (the line's height); Low pass sets Speed 40 and needs Speed 90 or less; Glide and Climb set 80.
- `speed`: m/s along the line (20-200).
- `haze`: 0 clear to 1 thick (how close the fog starts).
- `forest`: 0 bare to 1 thick; Dunes need 0.3 or less.

Texts: `title` (the shot's title), `places` (place names, shown one after another).

## Build

- `setup()` reads `helm.json`, loads the font, carves the flight line's valley into seeded noise relief, builds the
  ground (one non-indexed mesh, a colour per triangle, at most 200 × 700 cells), the water sheet, the trees (three
  instanced meshes), the clouds, the sky dome, the sun and fill, the flight line (a smoothed spline kept clear of the
  ground) and the word textures with their times.
- `render(t)` puts the camera on the line at `300 + speed × t` metres, aims it ahead, banks it, moves the sky with
  it and the clouds on the wind, sets each word's fade, then renders the land and the words over it.
- GPU only: about 2 ms a 1080p frame on Apple silicon (Metal), measured.

## Sound

The music is wide and calm: warm synth pads, soft piano, a slow low drum pulse and an airy choir, made apart from
the page: never time a place name to its beat. Effects: wind over open land at the `wind` cue and a single soft
chime at each `place` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
