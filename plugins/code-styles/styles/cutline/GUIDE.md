# Cutline

Opening titles and end credits that look like a 1960s screen-printed poster: flat inks a little out of register,
bold type, shapes that land on the beat. Titles and credits by default; any subject the prompt asks for is printed
the same way. 2D, canvas only.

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
  Draw in fractions of the width and height and in beats of the tempo, so a new size, length or option needs no new
  code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Load fonts and pictures and make everything random in `setup()`, from `seed` (the starter's `rng`). `render(t)`
  only reads what `setup()` made. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the hits.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text. Show only the names and words the user typed: never invent a name, a studio, a
  brand, a logo or a real film's lettering.

## Look

| Role | Newsprint | Lagoon | Plum |
|---|---|---|---|
| Key ink (type, figures) | `#15161A` | `#10202A` | `#1E1424` |
| Stock (paper) | `#F1EBDD` | `#EAF0EC` | `#F4EEE6` |
| Field (one ground per scene) | `#E8B23A` | `#3FA7A3` | `#7D4E8C` |
| Spot (one shape per scene) | `#D9412B` | `#F08A5D` | `#9FD36B` |

- Four inks a scene, no others. The spot marks the one thing the scene is about.
- Every ink is its own pass, nudged 1-3 px off register by the shape's seed (Misprint scales it), so the nudge holds
  still while the shape moves. A faint fibre lies over everything; big areas of ink can mottle a little.
- Type: `CutlineType` (Inter, variable 100-900, bundled in `fonts/`), drawn condensed (scaled to 0.82 across): the
  title at 900, names at 800-900, roles at 500, all capitals.

## Motion

- Tempo 96-144 bpm (option `tempo`); every change starts on a beat.
- Ease out (cubic) over half a beat, then hold still until the next beat.
- Moves to use: bars that slide in from the edges and leave a gap for the name; a name that drops into the gap and
  locks with a two-frame jolt; a blind cut (6-10 slats flipping one after another) between scenes; a keyhole (a shape
  opening from a point onto the next scene); the title printed one ink at a time, every ink snapping into line on the
  last hit.
- Cuts: blind cut, keyhole, or a straight cut on a hit. Never a cross-fade.

## Camera

Flat, front on, no perspective. Sideways trucks along a long set (one screen width every two bars); a snap zoom 1.0
to 1.6 over 4 frames on a hit. End roll: a slow upward roll whose speed fits the length.

## Avoid (look rules: break one only where the prompt asks)

Soft shadows, glows, bevels or anything lit; a colour outside the scene's four inks (colours the prompt names become
the four inks); credits in a lower-third box; cross-fades. Always: no copy of a real film's titles.

## Options

- `mode`: Opening (credit scenes, then the title on the last hit, held to the end) or End roll (title, then every
  credit rolling up).
- `palette`: Newsprint, Lagoon or Plum.
- `tempo`: beats per minute; scenes are whole numbers of beats.
- `per_screen`: credits on one screen (1-3).
- `misprint`: how far the inks sit off register (0-1).

Texts: `title`, and `credits` (one line each, `Role: Name`). Inputs: `logo` (a picture, under the title,
shown as itself, never redrawn), `music` (its beats may replace the tempo grid when you have them).

An SVG input (a take made by Image → SVG) is `inputs/<name>.svg`. To move its parts, fetch its text in `setup()`
and inline it (DOMParser): draw strokes on with `stroke-dasharray` and `stroke-dashoffset`, cut with a `clipPath`,
morph between two paths with the same point count, recolour by `fill`. Else draw it as a picture, like any input.

## Sound

Ask for: a 1960s crime caper band (baritone sax riff, hammond organ, tight snare, finger snaps, electric bass) at
the Tempo. Names change on the riff's first note; the title lands on the closing chord. The Sound chip plays a
stamp's thud at each `window.EV` cue of type `hit`. Keep that type; a new kind of moment gets no sound unless the brief lists it.

## Build

- `setup()` reads `helm.json`, loads the font and the logo, gives every scene its seed, bars, spot and ink nudges,
  and makes the fibre tile. `render(t)` finds the scene by `t`, draws stock, field, spot and key passes with their
  nudges, the transition, then the fibre.
- Light: CPU only, a few ms a frame at 1080p.
- For a long roll or many credits, keep the scene list as data made in `setup()`; never build it up frame by frame.
