# Eightfold

A game world remembered from a small screen: a low-resolution picture blown up in hard square pixels, a short fixed
palette, by default a little hero running through it (any world, place or character the prompt asks for is drawn
the same way), and the words typed into a box. For a nostalgic aside, a playful opening,
a "level" in someone's story, or a comic beat. 2D, canvas only.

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
  Everything is drawn on a small canvas (`helm.lw` × `helm.lh` art pixels; 320 × 180 at 1080p with Pixel 6) and
  blown up to the frame nearest-neighbour. Lay out in art pixels and tiles (8 art pixels), measured from `lw` and
  `lh`, so a new size or Pixel option needs no new code.
- `window.DUR` is the length in seconds. `window.render(t)` draws second `t`: the same `t` always gives the same
  picture, in any order, cold. No clock, no state kept between frames, no animation loop.
- Make the world, the sprites, the text sprites and the whole run (jumps, pits, gems, line times) in `setup()`, from
  `seed` (the starter's `rng`). `render(t)` only reads them. Set `window.READY = true` last.
- `window.TEXTS(t)` lists the texts on screen at `t`; `window.EV` lists the cues (see Sound).
- Keep your own globals inside the `helm` object.
- Draw the user's text as text (the starter's `textSprite`). Show only the words the user typed: no invented names,
  no game titles, no button prompts, no brands.

## Look

| Role | Meadow | Dusk | Frost | Pea |
|---|---|---|---|---|
| Sky, top / mid / horizon | `#4A78C9` `#79AEE6` `#BFE3F2` | `#241C48` `#5E3A78` `#D9735A` | `#6FA6D6` `#A8D1EC` `#E3F2FA` | `#CBD98E` |
| Far hills | `#8DB7C9` | `#6B4470` | `#B5C9DC` | `#86A03A` |
| Near hills | `#4F9A5B` | `#3B2C55` | `#7E9AB5` | `#435C24` |
| Ground top (grass, snow) | `#86C94F` | `#5E8C52` | `#F5FAFF` | `#86A03A` |
| Soil / deep | `#9A6B43` `#5E3D2B` | `#6E4B3C` `#3A2730` | `#7C8BA3` `#4B566E` | `#435C24` `#1F2A14` |
| Ink (outlines, shadow, boxes) | `#1A1C2C` | `#0F0C1A` | `#1B2333` | `#1F2A14` |
| Light (words, highlights) | `#F7F3E3` | `#FBE6C4` | `#FFFFFF` | `#CBD98E` |
| Hero / accent / gem | `#E4573D` `#F5C04A` `#45D3D8` | `#F2B84B` `#EF6A4C` `#92E6D0` | `#D8443B` `#2F7FB0` `#F4C247` | `#435C24` `#86A03A` `#86A03A` |

- Only the palette's colours, every pixel: no alpha blending, no gradients, no soft edges, no smoothing. A frame
  without scanlines holds 13 colours or fewer. Pea is four greens.
- Shading is dither (a 4 × 4 ordered pattern between two palette colours) or flat steps, never a blend.
- Every sprite and tile is drawn pixel by pixel from a small grid of letters (the starter's `BODY`, `GEM`, `TREE`)
  in `setup()`. Outlines in ink, one art pixel wide. Light from the top left: one highlight pixel, not a gradient.
- Make every sprite yourself and keep it simple: round, readable at 12 to 16 art pixels tall. Never redraw a
  character, enemy, item or block from a real game.
- Type: `EightType` (Press Start 2P, bundled in `fonts/`), at exactly 8 or 16 art pixels so it sits on the grid. The
  title in the accent colour, words in light, each with a one-pixel ink shadow down-right, baked into the sprite.

## Motion

- Positions are whole art pixels on every frame: round before drawing.
- Sprites change pose 8 times a second (`helm.step`); the scroll and the camera move every frame. A walk is four
  poses, a jump one, an idle two (a one-pixel breath).
- A jump is a parabola in time: up and down in 0.6 s, 2.5 tiles high, no squash. Landings are instant.
- Things appear in steps, not fades: a box opens in three poses, a card drops, bounces once and settles, text types
  in at 24 characters a second with a small blinking pointer when the line is in.
- Moves to use: the level card (the title in an ink box drops in from the top and leaves upward); the run (the
  world scrolls, the hero hops a pit or a gem, a picked gem leaves a four-point sparkle); the dialog box (a line typed
  into a box across the top); the title screen (the title drops into place over a slow drift, lines type in below).
- Cuts: a hard cut, or the screen wiped by an ink band moving in whole tiles. Never a cross-fade, blur or zoom.

## Camera

Flat side view, no perspective. The camera only scrolls sideways (or up and down, a tile at a time, for a climb):
layers at 0.1 (clouds), 0.25 (far hills), 0.5 (near hills) and 1 (ground), each snapped to whole art pixels. No
rotation, no zoom, no shake bigger than one art pixel.

## Avoid (look rules: break one only where the prompt asks)

Blended or anti-aliased pixels; colours outside the palette (colours the prompt names make a new short palette);
smooth (bilinear) scaling; sub-pixel motion; text in a font that is not on the grid; rotation or scaling of sprites.
Always: no real games' characters, sprites, blocks, sounds, menus or logos; no invented on-screen words ("press
start", scores with names, "game over").

## Options

- `mode`: Scroll (a side-scrolling run: level card, gem counter, dialog box) or Title (a title screen: the title
  drops in over a slow drift, lines type in below). Picking one sets `speed`.
- `palette`: Meadow, Dusk, Frost or Pea.
- `pixel`: screen pixels per art pixel at 1080p (3-8); bigger is chunkier.
- `speed`: the run in tiles a second (2-12; Title drifts at a quarter of it). Pits appear from 5 up.
- `dither`: dithered sky and hill edges, or flat steps.
- `scanlines`: a dark line under every art-pixel row (needs Pixel 4 or more).

Texts: `title` (the level card or the title screen), `lines` (one each, typed into the box in turn; their slots share
the time after the card).

## Build

- `setup()` reads `helm.json`, loads the font, works out `scale`, `lw`, `lh`, makes the dithered sky, the parallax
  layers (hills built from whole-period sines so they tile), the clouds, the tiles and sprites from the palette, the
  text sprites (thresholded: each pixel is the colour, the ink shadow or clear), and the run: jump times, the pits and
  gems under them, every line's slot.
- `render(t)` draws the sky, the layers at their scroll, the ground tiles by world column, the gems, the hero's pose,
  the HUD, the card and the box onto the small canvas, then blows it up to the frame with smoothing off.
- Light: CPU only, about 1 ms a frame at 1080p on the Mac.

## Sound

Ask for: chiptune, square and triangle leads, a noise-channel drum kit, a bouncy bass, upbeat, looping; it is made
apart from the page, so never time a moment to its beat. Effects (`window.EV`): `title` when the card or title lands,
`jump` at each take-off, `pickup` at each gem, `text` when a line starts typing. Keep those types; a new kind of
moment gets no sound unless the brief lists it.
