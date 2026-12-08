# Brushtale

A legend, prologue or flashback (by default; any subject the prompt asks for, a city or a machine, is painted the
same way) in black ink and a faint indigo wash on warm paper, painted while you watch. 2D, canvas only.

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
- Load fonts and pictures and make every stroke in `setup()`, from `seed` (the starter's `rng`): its path, its
  pressure along the path and its bristles. `render(t)` only decides how much of each stroke shows. Set
  `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the brush strokes and
  the seal.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text. Show only the words the user typed: no invented names, places or seals.

## Look

| Role | Hex |
|---|---|
| Paper | `#EEE6D3` |
| Dense ink (near forms, figures) | `#1E1B18` |
| Mid ink (middle ground) | `#6B6560` |
| Pale ink (far forms, haze) | `#B9B2A6` |
| Indigo wash (water, night sky; low alpha) | `#4E6680` |
| Seal red (the seal only) | `#C0392B` |

- Ink multiplies into the paper (`multiply`), so it darkens what is under it.
- The paper is a sheet larger than the frame (the camera drifts over it): fibres and a few watermarks of darker pulp.
- Leave big quiet areas (sky, water, mist) as bare paper. Put detail in one place, not spread evenly.
- By default indigo only for water and night, and red once, in the seal; colours the prompt asks for come in as
  sparing washes.
- Type: `BrushtaleTitle` (Yuji Boku, a brush face with Latin and kanji) for the title, written in a character at a
  time from its first stroke down; `BrushtaleLine` (Cormorant Garamond Italic) for narration.
- The starter's `layTitle` measures the title: a vertical one goes into columns (a word never split) that end above
  the narration's band, smaller as it grows; the narration fits the width. Keep it: never a fixed size or step.

## Motion

- Slow: shots of 4-8 s with long holds. Figures move on threes (8 fps); paint, water and the camera every frame.
- A stroke starts slow, runs fast and slows at its tail (smoothstep). A dry brush (option `dry_brush`) ends some
  bristles early: streaks near the stroke's end.
- In: forms are painted on or bloom from a drop. Out: they pale back into the paper.
- Moves to use: a bloom (a drop spreading into a mountain, a cloud, a crowd); a mirror (what stands at the water's
  edge painted again upside down, paler, broken by streaks of bare water); the seal (pressed beside the title with a
  small paper shake); a written line (narration written in, held, then paled away); a moon wipe (a disc of bare paper
  growing to fill the frame, the next scene painted inside it).
- Cuts: the moon wipe, a slow pale-out to bare paper, or a cut on a drum hit. Never fast cuts, whip pans or zooms.

## Camera

Wide, plenty of sky and water; the subject small, off centre, on a thirds line. A slow sideways drift with the three
ink depths at their own speeds, and a slow push-in (at most 1.15× a shot). No shakes but the seal's.

## Avoid (look rules: break one only where the prompt asks)

Hard digital edges, perfect circles or flat fills; a hue other than indigo and the seal's red; even detail over the
whole frame; fast cuts; text over a band or a panel.

## Options

- `ink`: how dark the ink sits (0.2-1).
- `dry_brush`: how often a bristle runs dry before the stroke ends (0-1).
- `indigo`: the indigo wash on sky and water, or ink alone.
- `layout`: the title written down the frame (Vertical) or across it (Horizontal).
- `pace`: Slow (painted over half the shot) or Very slow (over 70 % of it).

Texts: `title`, `narration` (one line each, written in turn across the shot). Input: `photo` (the subject itself,
washed in pale ink and revealed by strokes along its own edges; moves happen at its forms: mist over its cliffs, a
beam from its lamp. Never paint a second copy of what it shows; painted forms go only where it has none).

## Build

- `setup()` reads `helm.json`, loads the fonts and the photo, makes the paper, every ridge stroke (far, middle, near),
  the boat, the moon's uneven edge and the streaks that break the reflections.
- `render(t)` draws the paper at the camera's drift, the indigo washes, the moon, each stroke as far as it has got
  (its wash, then its bristles) and its reflection, the boat, the title, the seal and the narration.
- Light: CPU only, a few ms a frame at 1080p. Long shots: keep the strokes as data made in `setup()`; a busy frame
  of many strokes may take 0.1-0.3 s.

## Sound

The music is a slow erhu and pipa duet over a low string drone and distant temple bells, made apart from the page:
never time a stroke to its beat. Effects: a brush sweeping on rice paper at each `brush` cue and one far temple bell at
each `seal` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
