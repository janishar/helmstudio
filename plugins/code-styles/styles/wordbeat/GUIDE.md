# Wordbeat

Lyrics, a quote or a speech as kinetic type: each word lands on its own moment, stacked in blocks laid out across a
wide type space, and the camera travels from block to block, then pulls back to show the whole text. 2D, canvas only.
Titles and credits suit Cutline better, but are made here if the prompt asks.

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
  Lay type out in type-space units (a block is 1000 wide) and let the camera fit it to the frame; times come from the
  words, else as fractions of `DUR`, so a new size, length or option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Load fonts and make every random choice in `setup()`, from `seed` (the starter's `rng`): word times, blocks, where
  each block sits and turns. `render(t)` only reads them. Set `window.READY = true` last.
- Draw on a CPU canvas (`getContext("2d", { willReadFrequently: true })`): large scaled type on the GPU path can
  differ in a few pixels from frame order alone.
- `window.TEXTS(t)` lists the words of the current block landed so far (and the name on the pull-back);
  `window.EV` lists the camera's moves and the stressed words.
- Keep your own globals inside the `helm` object.
- Draw the user's words as text, exactly as typed (case aside). Never add words, names, titles or a source.

## Look

| Role | Night | Paper | Cobalt |
|---|---|---|---|
| Ground | `#0E0F13` | `#F3EFE6` | `#1B2CC1` |
| Type (words in the current block) | `#F4F1EA` | `#17171A` | `#FFFFFF` |
| Accent (stressed words, the quote mark) | `#FF5A36` | `#2D5BFF` | `#FFD23F` |
| Ghost (blocks left behind, the grid) | `#33353D` | `#D6CFC1` | `#3747D0` |

- Type: `WordbeatSans` (Archivo Black) in capitals for most words; `WordbeatSerif` (DM Serif Display Italic), as
  typed, in the accent for stressed words. Two faces, no others.
- A block is a stack of rows, one word a row, each word sized so its ink fills the block's width (a short word is
  capped at 0.42 of the width tall). Rows sit tight: a gap of 0.035 of the width.
- Stress: a word typed `*like this*`. A block with none stresses its longest word of 5 letters or more.
- A faint baseline grid in the ghost colour lies under the type space: it shows the travel between blocks.
- Flat colour only: one ground, three inks.

## Motion

- Every word lands at its own time. Times come from the lines: `[12.5] a line` or `0:12.5 a line` times its first
  word, `word@12.5` times one word (write a voice or song take's word timestamps in this way). Words without a time
  are spread by length between the known ones, a line end a short pause. With no times at all in Lyric, words land
  on the eighth notes of Tempo.
- Lyric: a word punches in (1.18× to 1 over 0.16 s, no fade) and the lens kicks 3 %. Quote: a word rises a third of
  its row and fades in over 0.4 s. Speech: the same over 0.2 s; the word being said is full, the ones already said in
  the block settle to 55 %.
- A block holds at most Stack words of one line. When the camera leaves it, it fades to ghost (stressed words stay
  accent, at 45 %).
- The close: when the words leave room (2.6 s or more), the camera pulls back over 1.5 s to show every block, the
  ghosts brighten back to full, and the `by` name fades in under it (the words fit above it). A shorter shot fades
  the name in over its last 1.2 s. No lines: only the ground and the grid, never made-up words.
- Cuts: none inside the type space; everything is a camera move. Still cuts block to block instead.

## Camera

- Rests on the current block, upright, framed on the rows landed so far: as each row lands it eases down and back
  over 0.3 s. A slow push of 2.5 % a second while it rests.
- Travels to the next block so it arrives as the block's first word lands: Glide (0.7 s, ease in-out, pulls back 32 %
  midway) or Snap (0.24 s, a sharp ease, pulls back 18 %). A block turned a quarter makes the camera roll with it, so
  the block it rests on always reads upright.
- Blocks are placed beside the last one, never overlapping, picking the side that keeps the whole layout compact;
  Turn sets how often a block turns a quarter (never upside down).
- Still: no travel, one block at a time; only the pull-back moves.

## Avoid (look rules: break one only where the prompt asks)

- More than the two faces, gradients, glows, shadows, 3D extrusions or textures.
- A word on screen before its time. Always: no words the user did not type.
- Upside-down blocks; a block the camera rests on that is not upright.
- Lines in a lower-third box or as subtitles; the title-and-credits look of Cutline (bars, misprint, credits).
- Shake, strobe or flashes of the whole frame.

## Options

- `mode`: Lyric (punch, beat grid; sets Snap and Stack 2), Quote (rise and fade, opening quote mark; sets Glide and
  Stack 3) or Speech (said word full, the rest settle; sets Glide and Stack 4).
- `palette`: Night, Paper or Cobalt.
- `tempo`: beats per minute (70-160): the eighth-note grid for untimed lyrics, and the music's tempo.
- `camera`: Glide, Snap or Still.
- `stack`: words a block (1-6); Lyric needs 4 or less.
- `turn`: how often a block turns a quarter (0-1).

Texts: `lines` (one line each, with optional times), `by` (a name shown on the pull-back). Input: `music` (a song;
when its word timestamps are known, write them into the lines as `word@t`).

## Build

- `setup()` reads `helm.json`, loads the two fonts, parses the lines into words (times, stress), fills the missing
  times, groups words into blocks, measures each word to fit its row, places and turns the blocks, plans each move and
  the pull-back, and lists the cues.
- `render(t)` finds the current block, works out the camera (rest, travel or pull-back), draws the ground, the grid,
  every block in view with each word in its state, then the `by` name.
- Light: CPU only, about 1 ms a frame at 1080p (6 ms at most). Hundreds of words stay cheap: blocks out of view are
  skipped.

## Sound

The music is a modern minimal pop instrumental at Tempo (punchy kick, finger snaps, warm synth bass, soft electric
piano), or the user's `music` take. Effects: a short air whoosh at each `move` cue (the camera leaving a block, and
the pull-back) and a soft muted thump at each `land` cue (a stressed word). Keep those types; a new kind of moment
gets no sound unless the brief lists it.
