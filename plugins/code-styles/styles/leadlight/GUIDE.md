# Leadlight

A legend told as a leaded glass window: coloured pieces held by dark lead lines, dark at first, then lit from behind
piece by piece, with the words painted on a glass banner. 2D, canvas only.

## Use

The opening of a legend or a fable, a chapter card between parts of a story, a "long ago" interlude. By default the
window shows a landscape (sky, sun, hills, water, trees); any subject the prompt asks for (a ship, a city, a beast)
is cut into glass the same way. By default one window per shot;
a new chapter is a new line on the banner and a fresh sweep of light, not a new window.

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
  Draw in fractions of the width and height (round shapes by the short side) and of `DUR`, so a new size, length or
  option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Load fonts and pictures, cut the glass and bake it in `setup()`, from `seed` (the starter's `rng`): the pieces, their
  colours, the streaks and bubbles, the lead and the glow are drawn once. `render(t)` only decides how lit each piece
  is and where the light falls. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the cues.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text, painted on the banner glass. Show only the words the user typed: no invented names,
  dates, mottos or inscriptions.

## Look

| Role | Jewel | Ember | Tide | Dusk |
|---|---|---|---|---|
| Sky, top | `#1D3C7A` | `#7A2430` | `#145A66` | `#1B1640` |
| Sky, horizon | `#3F78C0` | `#C0573A` | `#3FA39A` | `#5A3C82` |
| Sun (or moon) | `#F2B33D` | `#FFD45E` | `#F48C5A` | `#F3E7C0` |
| Rays | `#F7D774` | `#F59B3A` | `#F7C46A` | `#B9A6D9` |
| Far hills | `#6E4A9E` | `#3E5F78` | `#2D4A7A` | `#2B2F66` |
| Near hills | `#2E8A57` | `#2F7A6C` | `#5E9E48` | `#22405A` |
| Water | `#3FA0C8` | `#58B4C4` | `#8FD3E0` | `#7B8FD0` |
| Leaves | `#1F6640` | `#1E5A4E` | `#2F6E3A` | `#163248` |
| Banner glass | `#F1E4C3` | `#F4E6C8` | `#EEF0DA` | `#E9DEC4` |
| Border / jewel | `#A8263B` / `#E08A2E` | `#2E3F73` / `#E8B23A` | `#C2563A` / `#3E7FC2` | `#7A2A5A` / `#C9A23A` |

- Lead `#1A1918`, glass paint `#2A1A10`; nothing else.
- Every area is cut into pieces (a seeded jittered cell pattern, finer for small forms like leaves) or is one whole
  piece (a sun, a ray, a trunk, the banner). Every piece and every region edge carries lead.
- A piece is brighter at its heart and darker near its lead; the glass has uneven density, faint streaks and seed
  bubbles. Each piece's colour drifts a little from its neighbours'.
- The lead is a dark line with a soft shade on the glass beside it and a thin sheen on one edge.
- Unlit glass is the lit glass at about a sixth of its light: the design reads, the colour sleeps.
- A border of long and short pieces in two colours with a small roundel in each corner frames the window.
- Type: `LeadlightTitle` (Amarante) for the title, `LeadlightLine` (EB Garamond Italic) for chapter lines, both in
  glass paint on the banner. A long title breaks onto two rows.

## Motion

- Light-up: the window starts dark and lights piece by piece over the first third of the shot, spreading from the sun
  (or rising from the bottom). Each piece takes about 0.25-0.7 s and flares once as it catches.
- The banner lights just before the title; the title is painted in a letter at a time.
- Chapter lines: one at a time under the title, each painted in, held, then fading as the next arrives; the last holds.
- Sweep: a soft band of brighter glass crosses the window once when the title is done and once at each new chapter.
- Shafts of warm light fall from the upper left in front of the glass, drifting very slowly, with dust drifting down
  them.
- Nothing flickers or strobes. Light changes are slow swells.

## Camera

Flat, front on, the whole window in frame. One slow push-in over the shot (at most 1.05×) towards the sun. No pans,
shakes or cuts inside a window.

## Sound

The music is a slow folk ballad (hurdy-gurdy drone, recorder, lute, frame drum, about 72 bpm), made apart from the
page: never time a piece to its beat. Effects: a soft glass shimmer swelling at the `light` cue (the window starts to
light) and a soft glass chime at each `card` cue (the title and every chapter line), from `window.EV`. Keep those
types; a new kind of moment gets no sound unless the brief lists it.

## Avoid (look rules: break one only where the prompt asks)

- Always: no religious symbols (halos, crosses or other faith symbols) and no real crests, coats of arms or banners of
  real houses, orders or places; an invented crown or shield the prompt asks for is fine.
- Always: no copy of any real window, building's glass, artist's design or brand.
- Glass with no lead between colours, or flat fills with no texture.
- Text across lead lines, text outside the banner, or words the user did not type.
- Flicker, strobing or fast light changes; fast camera moves.
- More than one window in a shot (unless the prompt asks).

## Create options

| Knob | Type | Default | Range |
|---|---|---|---|
| Glass (`scheme`) | choice | Jewel | Jewel, Ember, Tide, Dusk |
| Reveal (`reveal`) | choice | From sun | From sun, Rising, None |
| Pieces (`pieces`) | number | 16 | 8-28 across |
| Lead (`lead`) | slider | 1 | 0.5-2 |
| Beam (`beam`) | slider | 0.6 | 0-1 |

- `scheme`: the four palettes above; Dusk sets Beam to 0.35 (a dimmer light), the others 0.6.
- `reveal`: lit from the sun outwards, rising from the bottom, or already lit (None: a chapter card mid-film).
- `pieces`: how many pieces across the window; more pieces need thinner lead (over 22 needs Lead 1.5 or less).
- `lead`: the lead's width.
- `beam`: the strength of the glow, the sweeps and the shafts (0: none).

Texts: `title` (on the banner), `chapters` (one line each, shown in turn under the title). Input: `picture` (its
colours, read at each piece, become the glass inside the border; the cut and the lead stay; draw no second copy of
what it shows).

## Build

- `setup()` reads `helm.json`, loads the fonts and the picture, builds the scene as a list of regions back to front
  (`scene()`: each a path, `cells` or `whole`, a colour or a colour function, and `over` for whole pieces lying on
  the cut glass), cuts the cell pattern, paints the lit glass, the texture and the lead (each region wipes the lead
  behind it, then lays its own), and makes a small blurred glow. It also gives every piece the time it lights.
- To change the picture, change `scene()`: add regions as paths and pick `cells` or `whole`. Keep the border, the lead
  and the banner.
- `render(t)` draws the dark glass, then the lit pieces through one clip (pieces still lighting one by one), the whole
  pieces on top, the glow and the sweep, the painted words, then the shafts and the dust. Once every piece is lit it
  draws the glass in one go.
- Light: CPU only, about 4 ms a frame at 1080p (7 ms at most; the light-up is the busy part).
