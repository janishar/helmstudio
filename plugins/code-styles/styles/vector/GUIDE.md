# Vector

The user's own SVG (a logo, an icon, title art, often an Image → SVG take) brought to life as vectors: strokes that
draw on, parts that fly in, shapes that grow out of circles and squares, groups that pop on the beat; then it holds,
sharp at any size. With no SVG it does the same to the title, set as vector type. 2D, SVG in the page.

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

Here the mark is the user's: animate only the SVG they gave, as it is. Never draw, trace or rebuild a logo, brand or
trademark yourself (from memory, from a name in the prompt, or "in the style of" one); never add a mark, a slogan or
a ™ the SVG does not have. No SVG: the title as type, nothing else.

## The page (never break these)

- `helm.json` (read at load) gives `width`, `height`, `fps`, `duration_s`, `seed`, `options`, `texts`, `inputs`.
  The mark is fitted to the frame from its own box and times come from the tempo's beats and fractions of `DUR`, so a
  new size, length, SVG or option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop, no CSS animations or
  transitions, no SMIL (`<animate>` is stripped from the input).
- Parse, measure and make every random choice in `setup()`, from `seed` (the starter's `rng`). `render(t)` only sets
  attributes on nodes `setup()` made: no parsing, no `getBBox`, `getTotalLength` or other layout reads, no new nodes,
  no arrays built a frame. Set `window.READY = true` last.
- Keep the ground's width flip at the top of `render(t)`: it makes every call repaint the whole frame, so a GPU's
  partial raster never leaves an earlier frame's edges (the same `t`, the same pixels).
- `window.TEXTS(t)` lists the title and the SVG's own text once each is in; `window.EV` lists the hits.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text, exactly as typed (case aside).

## The input

- The first input whose path ends `.svg` is the mark. A picture that is not an SVG (PNG, JPEG, WebP) is one part,
  shown as itself, never redrawn. Neither: the title as type.
- `setup()` parses the SVG once (DOMParser) and strips what does not draw: scripts, `foreignObject`, `on*`
  attributes, SMIL, links out (an `href` is only `#id` or a `data:image/` picture). It lays the SVG out once, hidden,
  to read each part's computed styles (CSS classes included), its whole transform (every `<g>` above it baked into one
  matrix) and its box, then removes it. Gradients, patterns, clips and symbols are copied over as they are.
- Parts are the leaves (`path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `image`, `use`).
  Groups are the user's own `<g>`s at the shallowest level that splits the parts in two or more (at most 12).
- Caps: 240 parts animate one by one; past that the smallest move together as one detail part. Each shape's outline
  is sampled once into a `Float32Array` of 24 to 96 points (Morph). A 1,500-path SVG renders as fast as a 6-path one.
- A clip, mask or filter on a `<g>` above a part is not kept (on the part itself it is). Say so if the result looks
  off, rather than redrawing the mark.

## Look

| Role | Paper | Night | Blueprint |
|---|---|---|---|
| Ground | `#F3EFE6` | `#0F1115` | `#163A6B` |
| Ink (Mono, outlines, the title) | `#16161A` | `#F2EFE8` | `#EAF2FF` |
| Accents (Palette) | `#E4572E` `#2E86AB` `#F2B134` `#3B8B5A` | `#FF6B4A` `#5CC8FF` `#FFD166` `#7BE495` | `#FFFFFF` `#9CC9FF` `#FFD36E` `#7FE0D4` |

- One flat ground. The mark keeps its own colours (Keep), takes the ink (Mono), or each of its colours, darkest
  first, takes the ink then the accents in turn (Palette).
- Outlines (Draw) are the part's own stroke colour, else its fill, else the ink, about 0.5 % of the height wide.
- Type: `VectorType` (Inter, variable 100-900, bundled in `fonts/`): the title at 800 as the mark, at 700 under an
  SVG mark (7 % of the height, never wider than the frame). Palette colours the title's words in turn.
- Flat vectors only: no glows, blurs, shadows, bevels, 3D or textures.

## Motion

- Tempo 80-160 bpm (option `tempo`). The build starts half a beat in and ends by 70 % of the shot (8 s at most); the
  finished mark holds still to the end. A title under an SVG mark rises in over two beats as it lands.
- Draw: each part's outline draws on in the SVG's own order (ease in-out), then its fill fades in over a beat while
  the outline fades out. Letters of type draw every contour at once.
- Assemble: one group at a time, on the half-beat grid: its parts fly in from one side (each group its own side),
  turning a little, scaling 0.4 to 1 with a small overshoot, a few hundredths of a second apart.
- Morph: each group's parts start as one primitive (circle, square or diamond), grow from nothing, turn into the
  part's outline point by point, then hand over to the exact part. Text and pictures morph from their box.
- Pop: one group a beat (every other beat when there is room): its parts scale from nothing to 1 with an overshoot.
- Never a cross-fade of the whole frame, never a shake.

## Camera

Still, front on: the mark fills `size` of the height (80 % of the width at most), centred, a little higher with a
title under it. No pans or zooms; the parts move, the frame does not.

## Avoid (look rules: break one only where the prompt asks)

- A part changed in shape, a colour the options did not ask for, a part added or left out.
- Motion after the mark lands; a loop that never settles.
- Effects that hide the vectors (blur, glow, noise, film grain).
- Always: a logo, brand or trademark the user did not give; text the SVG and the title do not have.

## Options

- `motion`: Draw, Assemble, Morph or Pop.
- `colour`: Keep (the SVG's colours), Mono (the palette's ink) or Palette (the palette's inks).
- `palette`: Paper, Night or Blueprint (the ground, the ink, the accents).
- `tempo`: beats per minute (80-160).
- `size`: how much of the height the mark fills (0.3-0.9).

Texts: `title` (the type when there is no SVG; under the mark when there is). Inputs: `mark` (the SVG), `music` (its
beats may replace the tempo grid when you have them).

## Build

- `setup()` reads `helm.json`, loads the font, parses and lays out the SVG once (or sets the title as letters),
  bakes each part, groups and caps them, samples the outlines, recolours, fits the mark, makes each part's wrapper,
  outline (Draw) and proxy (Morph), plans every part's start from the beats, and lists the cues.
- `render(t)` flips the ground's width, then for each part works out its state at `t` and writes an attribute only
  when its value changed (the wrapper's transform and opacity, the part's opacity, the outline's dash offset, the
  proxy's `d` built from the sampled points while it morphs), then the title.
- Light: under 0.3 ms of script a frame at 1080p even at the 240-part cap; the frame's cost is the browser's paint.

## Sound

Ask for: a clean minimal electronic ident (soft synth plucks, light glassy percussion, warm sub bass) at the Tempo.
The Sound chip plays a short soft whoosh into a click at each `hit` (a group in, Assemble and Morph), a bright pop at
each `pop` (Pop) and a warm low hit at `land` (the mark complete). Keep those types; a new kind of moment gets no
sound unless the brief lists it.
