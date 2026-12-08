# Hand Crank

A silent-era scene inside a modern film (a flashback, a dream, a film within a film): a worn tinted print, jerky
hand-cranked motion and title cards in place of dialogue. Any subject the prompt asks for, however modern, is staged
as a silent film would. 2D, canvas only.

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
  Draw in fractions of the picture (a 4:3 box in the middle of the frame) and of `DUR`.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Make the reel (cards and shots with their times), every set and the grain tiles in `setup()`, from `seed`. The
  print's wear is seeded by the output frame number, so the same frame always wears the same way. Set
  `window.READY = true` last.
- `window.TEXTS(t)` lists the card on screen at `t`; `window.EV` lists the cuts and the cards.
- Keep your own globals inside the `helm` object.
- Every word is on a card, as the user typed it. Never invent names, places or signs.

## Look

| Role | Hex |
|---|---|
| Print black | `#0E0D0B` |
| Print white | `#E9E4D8` |
| Sepia tint | `#8A6A45` |
| Straw tint | `#C9B068` |
| Sea tint | `#3F7A74` |
| Dusk tint | `#6A4E78` |

- Draw in greys only, then lay the tint over the picture (`color` blend): one tint for the reel.
- The picture is 4:3, centred on black.
- The print: grain new on every frame, brightness pulsing a few percent, specks for a single frame, thin scratches
  that last a few frames, darker corners. Wear rises over the last seconds, as if the reel is near its end.
- Type: `CrankShout` (Cinzel Decorative Bold) for the title card and big shouts; `CrankStory` (Libre Caslon Text
  Italic) for story and dialogue cards.

## Motion

- The scene moves at the crank rate (option `crank`, frames a second): `floor(t × crank) ÷ crank`, held until the
  next crank step. Grain, specks and pulse still change on every output frame.
- Big gestures, readable from the back of a hall; a reaction is a pose held for about a second; play toward the
  camera.
- Moves to use: the iris (a soft circle closing on the subject to end a shot, opening from a point to start one); a
  title card (black, a thin cream rule inset from the edge, at most 15 words, held 1 s plus 0.3 s a word); a fast
  crank for a chase (toward 26); a gate jump (the picture slips up a few pixels for 2 frames on a gag); a splice (a
  white line flashing once at a cut).
- Cuts: an iris, a 0.5 s fade through black, or a card between two shots.

## Camera

Where the front row would sit, still inside a shot; framing changes only on a cut. Most shots show the players head
to toe. One slow pan a scene at most, to follow someone walking. No handheld shake.

## Avoid (look rules: break one only where the prompt asks)

Spoken words or a voice-over; full colour (colour the prompt asks for is a faded, stencilled hand-tint); a 16:9
picture; camera moves inside a shot (beyond one slow pan); cards over 15 words.

## Options

- `mood`: Comedy, Drama or Chase; picking one sets `crank` and `tint` (the user may change them after).
- `tint`: None, Sepia, Straw, Sea or Dusk.
- `crank`: the scene's frames a second (14-26); a chase needs 18 or more.
- `wear`: grain, pulse, specks and scratches (0-1).
- `iris`: irises at the shots' ends, or fades through black.
- `cards`: how many of the user's card lines are used (0-6).

Texts: `title` (the opening card), `cards` (one line each, between the shots). Input: `photo` (a picture used as the
set, in greys under the print; it is the set: never draw again what it shows).

## Build

- `setup()` reads `helm.json`, loads the fonts and the photo, lays out the reel (card times from their words, the
  shots sharing the rest), each shot's street, and the grain tiles and corner shade.
- `render(t)` finds the card or shot at `t`, draws it (a shot at crank time), the iris or fade, the print's wear for
  this output frame, the splice, then the tint, and keeps the sides black.
- Light: CPU only, a few ms a frame at 1080p.

## Sound

The music is a 1920s theatre pit band (upright piano, clarinet, muted cornet, tuba, brushed snare, about 104 bpm),
made apart from the page: never time a moment to its beat. Effects: a wood block knock at each `card` cue and an old
projector's click at each `cut` cue (`window.EV`). Keep those types; a new kind of moment gets no sound unless the brief lists it.
