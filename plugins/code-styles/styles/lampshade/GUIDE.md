# Lampshade

A myth, folk tale or prologue (by default; any subject the prompt asks for, a city, a machine, a street today, is cut
the same way) played by shadow puppets: jointed black cut-outs pressed to a paper screen that one lamp
lights from behind. 2D, canvas only.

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
  Draw in fractions of the width and height and in fractions of `DUR`; build puppets in units of `H / 1000`. A new
  size, length or option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop. Every joint angle, the
  lamp's flicker and its sway are functions of `t` (sums of seeded sines).
- Load fonts and pictures and make everything random in `setup()`, from `seed` (the starter's `rng`): each puppet's
  parts as `Path2D`, its punched holes, the screen's skin, the far and middle layers, the tree's canopy. `render(t)`
  only poses and draws them. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t` (the reading-time check); `window.EV` lists the entrances, the
  gestures and the title's landing.
- Keep your own globals inside the `helm` object.
- Draw the user's text as text. Show only the words the user typed: no invented names, places or lettering.

## Look

| Role | Amber | Ember | Moonlight |
|---|---|---|---|
| Lamp, hot spot | `#FFE6B0` | `#FFCB9C` | `#E6EFF5` |
| Lamp, mid | `#EFA24A` | `#DD6A34` | `#93AEC2` |
| Screen edge | `#6E3410` | `#561A0C` | `#26384B` |
| Shadow ink (puppets, set) | `#1A1009` | `#170A06` | `#0D131A` |
| Stage frame | `#130B06` | `#110705` | `#0A0E13` |
| Lines on the rail | `#EBD9B4` | `#F0CFAE` | `#D5DFE8` |
| Dyed skin (holes, lantern glass) | `#C8372D` `#2E7F78` `#E0A21C` | `#D9A23A` `#3B6EA0` `#86A84C` | `#D1AE4C` `#B8473A` `#6FA08A` |

- One light: a warm (or cold) hot spot off centre, falling to dark at the screen's edges. Everything else is shadow.
- The screen is skin or paper: two sewn seams across it, fibres, a soft dark rim. A dark wooden frame holds it, with a
  deeper lower rail for the lines.
- Three depths, three looks: puppets pressed to the screen are sharp and solid; the middle set (ground, grass, a tree)
  is sharp too; the far layer (hills, distant trees, or the backdrop picture) is held back near the lamp, so it is
  soft and pale.
- Puppets are flat cut-outs with stiff joints: rounded bars for limbs, a profile head, a cut hem.
  Rows of punched holes (dots, diamonds) let the light through; with `tinted` the holes glow in the dyed-skin colours.
- Thin rods run from a hand and the body down out of the screen, paler than the puppet (they stand further back).
- Type: `LampshadeTitle` (Amarante) for the title, shadow ink on the screen; `LampshadeLine` (EB Garamond Italic) for
  the lines, in the rail colour on the frame below the screen.

## Motion

- Slow and deliberate, like hands working rods: a figure crosses in 2-4 s, holds, gestures, holds again.
- Every joint swings about its pivot from `t`; nothing slides without a joint moving. A walk keeps the legs in step
  with the ground covered (the stride comes from distance, not time), and the body bobs a little on each step.
- Easing: sine in-out on a figure's path; a gesture rises over about 0.6 s and settles over 0.8 s.
- In: figures walk in from the screen's sides, or rise from below its foot. Out: they walk off, or are drawn back
  toward the lamp (bigger, softer, paler) until they melt.
- Moves to use: a walk-on; a gesture (an arm lifts a staff, a lantern swings on its cord); a fly-past (a bird's wings
  flap in two joints); a sway (the tree's canopy moving about its trunk); a focus-in (the title starts large, blurred
  and pale near the lamp and comes to the screen sharp); a lamp-up at the start and a lamp-down at the end.
- Cuts: the lamp goes down to near dark and comes up on the next scene, or a figure crosses close to the lamp and its
  huge soft shadow wipes the screen. No cross-fades between unrelated pictures.

## Camera

The audience's seat: front on, the whole screen and its frame in view. One slow push-in a shot (at most 1.05×), the
layers drifting at their own small speeds (far least, puppets most). No pans that leave the screen, no shakes.

## Avoid (look rules: break one only where the prompt asks)

- Always: no copy of any known shadow film, puppet tradition's named characters or a real troupe's figures: every
  figure is built here from simple cut shapes.
- Shaded, lit or coloured figures (colour only through punched holes and dyed skin); more than one lamp.
- Smooth, boneless motion; a puppet with no visible joints or rods.
- Sharp far layers, or soft puppets that are meant to touch the screen.
- Text on a band or a box; text over the puppets' faces.

## Options

- `lamp`: Amber, Ember or Moonlight; picking one sets `flicker` (the user may change it after).
- `figures`: how many puppets play (1 the traveller, 2 with the elder, 3 with the bird).
- `sway`: how far the joints swing (0-1): walk, gestures, the lantern and the canopy.
- `flicker`: how much the lamp trembles (0-1); Moonlight keeps it at 0.6 or less.
- `tinted`: the punched holes and the lantern glass glow in dyed colours, or show the bare lamp.
- `layers`: 1 puppets only, 2 with the middle set, 3 with the far layer.

Texts: `title` (focused onto the screen near the middle of the shot), `lines` (one at a time on the lower rail, each
an equal share of the shot). Input: `backdrop` (a picture whose darks become the soft far layer; cut no
second copy of what it shows).

## Build

- `setup()` reads `helm.json`, loads the fonts and the backdrop, and makes: the stage frame (a hole for the screen),
  the lamp's glow (larger than the screen, so it can sway), the screen's skin, the far layer (blurred once), the middle
  layer, the tree's canopy (each leaf with its vein cut out), and each puppet's parts as `Path2D` with their pivots.
- `render(t)`: the frame colour; inside the screen clip, the glow at the lamp's sway, the skin (multiply), the far and
  middle layers at their drifts, the tree and its swaying canopy; each puppet posed joint by joint from `t` (back
  limbs, torso with holes, head, front arm and prop), then the rods; the title; the lamp's level as a dark veil; then
  the frame and the line on its rail.
- Light: CPU only, a few ms a frame at 1080p. Keep the blur to `setup()` (the title's focus-in is the one blur in
  `render`, and only while it lands).

## Sound

The music is a small folk-theatre band (frame drum, wooden flute, plucked lute, hand cymbals, about 72 bpm), made
apart from the page: never time a move to its beat. Effects: two wooden rods knocked together at each `clack` cue (a
figure's entrance and its gesture) and a small bronze gong at each `gong` cue (the title landing) (`window.EV`). Keep
those types; a new kind of moment gets no sound unless the brief lists it.
