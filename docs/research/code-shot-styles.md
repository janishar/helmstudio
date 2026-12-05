# Code-shot styles: five of our own

Research, 2026-12-06. Not built; no release row yet. Context: code shots (a page with `render(t)`, drawn frame by
frame in headless Chromium, encoded with ffmpeg); decisions in the code-shots design notes.

## What a style guide holds

A style guide fixes what stays the same in every film made with it. The film's story, text and timing are the
user's. Each guide pins down:

- **Use:** where in a film it goes.
- **Look:** palette with roles, fonts, textures.
- **Motion:** pace, easing, entries and exits, signature moves, transitions.
- **Camera:** framing and moves (3D: lens, depth of field, light).
- **Sound:** what to ask our models for, and where the beats land.
- **Never:** what breaks it.
- **Create options:** the knobs and inputs Create shows.
- **Build:** tech, how `render(t)` is laid out, cost.

**Licence:** all five are ours (Apache-2.0). They share only a broad genre with five looks in lemo-opuscar (spy
titles, ink wash, silent film, pop-up book, tilt-shift). That repo's style docs are CC BY-NC 4.0: nothing here is
copied or reworded from them, and the rules, numbers, palettes, moves and sound briefs were chosen afresh. All fonts
are free (OFL), from Google Fonts, bundled with the render page.

**Rules for every style:**

- `render(t)` is a pure function of `t` in seconds. It uses seeded random numbers, keeps no state between frames
  and never reads the clock.
- Assets load, and anything random is generated, in `setup()`; `render(t)` only reads them.
- Text the user supplies is drawn as text, never baked into a picture.
- Credits and signs show only what the user typed: no made-up names, no real brands, logos or landmarks.

## The five

| Name | Dim | For |
|---|---|---|
| Cutline | 2D | Opening titles and end credits |
| Brushtale | 2D | A legend, prologue or flashback told in ink |
| Hand Crank | 2D | A silent-era scene with title cards |
| Foldstage | 3D | A pop-up book scene on a sunlit table |
| Tabletop | 3D | A town built as a toy model, seen from above |

---

## 1. Cutline (2D)

**For:** opening titles and end credits in the look of a 1960s screen-printed poster: flat inks slightly out of
register, bold type, and shapes that hit on a caper score.

**Look**

| Role | Hex (Newsprint palette) |
|---|---|
| Key ink (type, figures) | `#15161A` |
| Stock (paper) | `#F1EBDD` |
| Field (scene ground, one per scene) | `#E8B23A` |
| Spot (one shape per scene) | `#D9412B` |

- Palettes (same four roles):
  - Newsprint: above.
  - Lagoon: key `#10202A`, stock `#EAF0EC`, field `#3FA7A3`, spot `#F08A5D`.
  - Plum: key `#1E1424`, stock `#F4EEE6`, field `#7D4E8C`, spot `#9FD36B`.
- Type: Big Shoulders Display Black (the title), Bebas Neue (names), Archivo Narrow (role lines).
- Textures:
  - Each ink is its own layer, nudged 1-3 px off register. The nudge comes from the shape's seed, so it holds
    still while the shape moves.
  - Ink density varies slightly across large areas (a low-frequency mottle).
  - The stock shows a faint fibre pattern under everything.
- Colour:
  - A scene uses the four roles only; the field changes from scene to scene.
  - The spot colour marks one thing: whatever the scene is about.

**Motion**

- Pace: 116-128 bpm. Every change starts on a beat.
- Easing: cubic ease-out over half a beat, then stillness until the next beat.
- Shapes and type are smooth on every frame; figures hold each pose for 3 frames (8 fps), which reads as hand-made.
- Signature moves:
  - **Bar build:** coloured bars slide in from the edges, and their gaps spell out the next name.
  - **Name slot:** a name drops into a gap in the bars and locks with a 2-frame jolt.
  - **Blind cut:** the frame splits into 6-10 slats that flip one after another to the next scene.
  - **Keyhole:** a shape (key, eye, lens) opens from a point to frame the next scene.
  - **Press run:** the title prints one ink at a time, each pass landing off register, the last pass snapping all
    inks into line on the final hit.
- Transitions: blind cut, keyhole, or a straight cut on a hit. No cross-fades.

**Camera**

- Flat front view with no perspective.
- Sideways trucks across a long set: 1 screen width per 2 bars.
- A snap zoom (1.0 to 1.6 in 4 frames) on a hit.
- End roll: a slow vertical roll, its speed fitted to the music length.

**Sound pairing**

- ACE-Step: "1960s crime caper soundtrack, baritone sax riff, hammond organ, tight snare, finger snaps, electric
  bass, 124 bpm, instrumental". Ask for a riff that repeats every 2 bars; names change on the riff's first note,
  the title lands on the closing chord.
- Stable Audio SFX: "rubber stamp thud", "screen print squeegee pull", "light switch click", "typewriter bell"
  (end roll).
- Voice: none, or one spoken title line just before the title lands.

**Never**

- Soft shadows, glows, bevels or anything that looks lit.
- Colours outside the scene's four roles.
- Credits in a lower-third box.
- Cross-fades.
- A copy of any real film's title, lettering or opening.

**Create options**

| Knob | Type | Default | Range |
|---|---|---|---|
| Mode | choice | Opening | Opening, End roll |
| Palette | choice | Newsprint | Newsprint, Lagoon, Plum |
| Tempo | number (bpm) | 120 | 96-144 |
| Per screen | number | 1 | 1-3 |
| Misprint | slider | 0.4 | 0-1 |

- Inputs:
  - Title text.
  - Credits list (role, name).
  - Optional logo take (flattened to two inks).
  - Optional music take, used for its beat times.

**Build**

- Canvas 2D.
- In `setup()`:
  - Give every shape a seed, its register offsets and mottle tile.
  - Measure the type.
  - Read the music take's beat times, or make a grid from Tempo.
- `render(t)` finds the current beat and scene. It draws the stock, then one pass per ink (field, spot, key) with
  that ink's offset, then the fibre layer. Each element's position comes from its beat time and the easing.
- Cost: CPU only; light on the Mac's `code` runner env. 1080p at 24 fps renders faster than real time.

**Sample prompt**

> Cutline opening for "The Glass Orchid", 45 s. Lagoon palette. A cat burglar climbs a tower of names, one floor
> per credit. The title prints on the closing chord.

---

## 2. Brushtale (2D)

**For:** a legend, prologue or flashback: black ink and a faint indigo wash on warm paper, painted while you watch.

**Look**

| Role | Hex |
|---|---|
| Paper | `#EEE6D3` |
| Dense ink (near forms, figures) | `#1E1B18` |
| Mid ink (middle ground) | `#6B6560` |
| Pale ink (far forms, haze) | `#B9B2A6` |
| Indigo wash (water, night sky, low alpha) | `#4E6680` |
| Seal red (the title seal only) | `#C0392B` |

- Type:
  - Zhi Mang Xing for the title, written in by revealing each character from its first stroke to its last.
  - Spectral Italic (or Noto Serif SC for Chinese) for narration lines.
- Textures:
  - A paper sheet larger than the frame, made in `setup()`: fibres, a few watermarks of slightly darker pulp.
  - Ink darkens the paper below it (multiply).
  - A wet stroke spreads 1-3 px into the paper over its first half second, then stops.
  - A fast stroke runs out of ink near its end and leaves streaks.
- Colour:
  - Big quiet areas (sky, water, haze) stay as bare paper.
  - Indigo only for water and night.
  - Red appears once: the seal.

**Motion**

- Pace: slow. Shots of 4-8 s with long holds.
- Figures move on threes (8 fps); paint, water and the camera move every frame.
- Easing: sine in-out on the camera. A stroke starts slow, runs fast and slows again at its tail.
- Enter: forms are painted on, or grow from a drop. Leave: they pale into the paper colour.
- Signature moves:
  - **Bloom:** a drop lands and spreads into a mountain, a cloud or a crowd.
  - **Mirror:** whatever stands at the water's edge is painted again upside down, paler and broken by streaks.
  - **Seal:** a red seal is pressed beside the title, with a small paper shake.
  - **Written line:** narration is written in character by character, then pales away.
  - **Moon wipe:** a pale disc of bare paper grows until it fills the frame; the next scene is painted inside it.
- Transitions: moon wipe, a slow pale-out to bare paper and a new painting, or a cut on a drum hit.

**Camera**

- Wide, with plenty of sky and water.
- The subject is small and off-centre on a thirds line.
- Moves: a slow sideways drift with the three ink depths at different speeds, and a slow push-in (at most 1.15x per
  shot).
- No fast moves or shakes.

**Sound pairing**

- ACE-Step: "erhu and pipa duet, slow 66 bpm, soft low strings drone, distant temple bells, instrumental, calm".
  The seal lands on a bell; a big bloom sits under a held erhu note.
- Stable Audio SFX: "brush sweeping on paper", "rain on a paper umbrella", "bamboo creaking in wind", "single
  temple bell far away".
- Voice: one older narrator, slow, at most four lines in a shot.

**Never**

- Hard digital edges, perfect circles or flat-filled shapes.
- Any hue but indigo and the seal red.
- Detail spread evenly across the whole frame.
- Fast cuts, whip pans or zooms.
- Text over a band or panel.

**Create options**

| Knob | Type | Default | Range |
|---|---|---|---|
| Ink | slider | 0.6 | 0.2-1 |
| Dry brush | slider | 0.4 | 0-1 |
| Indigo | toggle | on | on, off |
| Title | choice | Vertical | Vertical, Horizontal |
| Pace | choice | Slow | Slow, Very slow |

- Inputs:
  - Title text.
  - Narration lines (or a voice take, whose word times set the line timings).
  - Optional photo take: its edges traced into strokes as a starting layout.

**Build**

- Canvas 2D: the paper, one offscreen layer for finished strokes (cached), one for strokes still being painted.
- Every stroke is built once in `setup()`: its path, its width along the path, and its streaks. `render(t)` only
  decides how much of each stroke shows.
- `render(t)`:
  1. Draw the paper at the camera offset.
  2. Blit the cached layer of finished strokes; draw strokes in progress cut at their progress.
  3. Add the spread for strokes younger than half a second.
  4. Draw the seal and the text.
- Cost: CPU. Busy frames take ~0.1-0.3 s; long shots lean on the chunked render. 3D is not needed.

**Sample prompt**

> Brushtale prologue, 30 s: a fisherman's boat on a misty river, the moon rises, the boat drifts into the cliffs.
> Title "The River Keeper" written vertically, seal on the bell. Narrator, three lines.

---

## 3. Hand Crank (2D)

**For:** a silent-era scene inside a modern film (a flashback, a dream, a film within a film): a worn tinted print,
jerky hand-cranked motion, and title cards instead of dialogue.

**Look**

| Role | Hex |
|---|---|
| Print black | `#0E0D0B` |
| Print white | `#E9E4D8` |
| Sepia tint | `#8A6A45` |
| Straw tint | `#C9B068` |
| Sea tint | `#3F7A74` |
| Dusk tint | `#6A4E78` |

- Type:
  - Limelight (the opening card, big shouts).
  - Libre Caslon Text Italic (story and dialogue cards).
  - Poiret One (the last card).
- Textures:
  - Grain that is new on every frame.
  - Brightness that pulses a few percent from frame to frame.
  - Specks and a few thin scratches that come and go.
  - Darker corners and a slight bloom on whites.
  - The picture is 4:3, centred on black.
- Colour:
  - Greys only, then the chosen tint over everything.
  - Wear rises over the last seconds, as if the reel is near its end.

**Motion**

- The scene is drawn at the Crank rate (default 20 fps) and repeated until the next crank step. Grain, specks and
  pulse still change on every output frame (24 fps).
- Performance:
  - Gestures big enough to read from the back of a hall.
  - A reaction is a pose held for about a second.
  - Actors play toward the camera.
- Signature moves:
  - **Iris:** a soft circle shrinks onto the subject to end a scene, and grows from a point to start one.
  - **Title card:** black, with a thin cream rule inset from the edge. At most 15 words; it holds 1 s plus 0.3 s
    per word.
  - **Fast crank:** the crank rises toward 26 fps for a chase.
  - **Gate jump:** the picture slips 4-8 px up for 2 frames, on a gag beat.
  - **Splice:** 2 frames go missing at a cut and a white splice line flashes once.
- Transitions:
  - Iris.
  - A 0.5 s fade through black.
  - A title card between two shots.

**Camera**

- The camera sits where the front row would be and does not move inside a shot. Framing changes only on a cut.
- Most shots show the actors head to toe.
- One slow pan is allowed per scene, to follow someone walking.

**Sound pairing**

- ACE-Step: "1920s theatre pit band, upright piano, clarinet, muted cornet, tuba, brushed snare, 104 bpm,
  instrumental". For soft scenes ask for "solo piano, slow, tender". Gags land on the band's accents; title cards
  sit on held notes.
- Stable Audio SFX: "old film projector whirring" (low, under everything), "wood block knock", "cymbal swell"
  (sparingly).
- Voice: none. Every word is on a card.

**Never**

- Spoken dialogue or voice-over.
- Full colour.
- A 16:9 picture.
- Camera moves inside a shot (beyond one slow pan), handheld shake.
- Cards longer than 15 words.

**Create options**

| Knob | Type | Default | Range |
|---|---|---|---|
| Tint | choice | Sepia | None, Sepia, Straw, Sea, Dusk |
| Crank | number (fps) | 20 | 14-26 |
| Wear | slider | 0.4 | 0-1 |
| Iris | toggle | on | on, off |
| Cards | number | 3 | 0-6 |

- Inputs:
  - Card lines.
  - Optional title text (first card).
  - Optional photo or video take, used as the picture under the print look, so any take can become a silent
    scene.

**Build**

- Canvas 2D for drawn scenes and cards. A WebGL2 pass for the print look (grain, pulse, specks, scratches, tint,
  bloom).
- `render(t)`:
  1. Snap time to the crank: `tc = floor(t * crank) / crank`.
  2. Draw the scene at `tc`.
  3. Run the print pass, seeded by the output frame number.
  4. Draw the black sides.
- A plate take is decoded to frames before rendering and indexed by `tc`.
- Cost: light. The print pass runs in Chromium's software GL for the VM's stills, faster on the runner.

**Sample prompt**

> Hand Crank flashback, 25 s: a baker chases a runaway cake down a hill, fast crank. Straw tint. Cards: "Sunday,
> 1925." / "Not my cake!" Iris out on the cake landing in a pond.

---

## 4. Foldstage (3D)

**For:** a storybook scene: a pop-up book lies open on a table by a window, and printed card pieces stand up to
stage the moment.

**Look**

| Role | Hex |
|---|---|
| Table (pale oak) | `#C9A67A` |
| Daylight | `#EAF2FF` |
| Page | `#F7F1E3` |
| Cover board | `#2F6F73` |
| Spread colour A | per scheme |
| Spread colour B | per scheme |

- Schemes (A / B): Orchard `#E4572E` / `#7FB069`, Harbour `#2E86AB` / `#F6C445`, Snowfield `#8DB8D8` / `#C8553D`,
  Lantern `#3B2F63` / `#F2A541`.
- Type:
  - Grandstander (title on the cover, signs inside the book).
  - Nunito (captions printed on the page).
- Materials:
  - Card stock 0.4 mm thick. The front carries printed art (drawn with Canvas 2D into a texture); the back is a
    flat print of colour A, as real pop-ups are printed both sides.
  - Matte, with a faint paper bump.
  - A board cover with the title printed on it.
  - A pale oak table, a window out of frame.
  - Shadows take each card's printed outline.
- Colour:
  - Each spread uses the page, colour A, colour B and the ink of its drawings.
  - The table and room stay light and neutral.

**Motion**

- Pace: gentle.
- Easing:
  - A piece opens with a cubic ease-out over 0.6 s, then flutters ±2° for 0.3 s as the card settles.
  - Hanging pieces sway on a slow sine that dies away.
- Enter: the set rises first, props next, the hero last. Leave: the hero folds first, the set last, then the
  page turns.
- Signature moves:
  - **Spread open:** the cover lifts, pages fan, a spread settles and the pieces stand up.
  - **Pull tab:** a paper tab slides out and a character slides along a slot.
  - **Wheel:** a paper disc turns behind a window to change sky, season or face.
  - **Flap lift:** a flap hinges up to show what was behind it.
  - **Paper fall:** cut-paper snow, leaves or petals drift down and rest on the page.
- Transitions: a page turn, or the camera lifts away and finds the next spread already open.

**Camera**

- three.js PerspectiveCamera, vertical fov 30-38° (about a 50 mm lens), 0.3-0.7 m from the book.
- Depth of field: a bokeh pass focused on the hero piece, aperture about f/4.
- Moves:
  - A slow arc around the book (at most 30°).
  - A push from above the book down to the height of the pieces.
  - A focus pull from one piece to another.
- Light:
  - Daylight from a window on one side: a large soft area light, shadows 2048 map.
  - A white bounce from the other side.
  - A soft room environment map.
  - AgX tone mapping, exposure set so the page sits just under white.

**Sound pairing**

- ACE-Step: "chamber music for a picture book, harp, clarinet, bassoon, light hand percussion, 84 bpm,
  instrumental, gentle". The hero stands up on a harp note; a page turn sits at a phrase end.
- Stable Audio SFX: "page flip", "card stock snap", "paper rustle", "book spine creak".
- Voice: one narrator, one line for each beat of the story.

**Never**

- Glossy, plastic or rounded modelled forms: every piece is printed card.
- Pieces passing through each other or through the page.
- A dark room or night light on the table (night lives in the book's art).
- More than 3 spreads in one shot.
- Text floating outside the book.

**Create options**

| Knob | Type | Default | Range |
|---|---|---|---|
| Spreads | number | 1 | 1-3 |
| Scheme | choice | Orchard | Orchard, Harbour, Snowfield, Lantern |
| Light | choice | Morning | Morning, Noon, Late |
| Focus | slider | 0.5 | 0 (deep)-1 (shallow) |
| Pop | choice | Normal | Gentle, Normal, Snappy |

- Inputs:
  - Book title text.
  - One caption per spread.
  - Optional character or prop takes: printed onto card and trimmed to their outline.

**Build**

- three.js. Card art is drawn with Canvas 2D in `setup()` into one texture atlas.
- Cards use `alphaTest` with a matching depth material, so shadows follow the art.
- The scene is built once. `render(t)` works out each piece's hinge angle, the camera spline (position, target,
  fov, focus) and the light from `t`, then calls `composer.render()`. Nothing depends on the previous frame.
- Cost: GPU runner only (soft shadows plus a bokeh pass). About 0.05-0.15 s per 1080p frame on Apple silicon.

**Sample prompt**

> Foldstage, 20 s, one spread, Harbour: a lighthouse stands up, a paper sea rolls on a pull tab, a gull circles on
> a wire. Book title "The Last Lamp". Narrator: "Every night, Mara climbed the hundred steps."

---

## 5. Tabletop (3D)

**For:** an establishing shot: a whole town built as a painted toy model, seen from above through a lens that keeps
only a strip sharp, with life running in quick steps.

**Look**

| Role | Hex |
|---|---|
| Roof brick | `#C8553D` |
| Wall chalk | `#F4ECDC` |
| Grass felt | `#7DBE5A` |
| Water gloss | `#4FA3C7` |
| Road grey | `#5B5F66` |
| Hero | per Create |

- Type: Barlow Condensed (the place name).
- Materials:
  - Everything is built from simple low-poly shapes with bevelled edges: houses are boxes with pitched roofs,
    trees are cones and balls on sticks, people are pegs.
  - Matte painted surfaces; water is the only gloss.
  - Grass is a felt texture; roads have a faint brush-paint streak.
  - Soft contact shadows under every object.
- Colour:
  - Grade: saturation up, a slight warm cast; the darkest tones stay above 10% brightness.
  - Only the hero uses the Hero colour.

**Motion**

- The world moves in steps: actors, lights and sun are placed at world time rounded down to the last step, and each
  step lasts Hold output frames (default 4). The camera moves every frame.
- At Speed 1 the hold drops to 1 frame, so everything runs smoothly.
- Signature moves:
  - **Focus follow:** the sharp strip stays on the hero as it moves.
  - **Lights wave:** at dusk, windows switch on street by street, one street per beat.
  - **Slow-down:** Speed falls to 1 as the hero arrives.
  - **Toy train:** a train circles the town; the camera and the sharp strip ride along with it.
  - **Lift-off:** the camera rises until the edge of the model and the table it stands on come into view (an
    optional end beat).
- Transitions: a cut on a bar line, or the strip moves to another part of town and the next shot starts there.

**Camera**

- High, looking down 35-50°.
- three.js PerspectiveCamera with a vertical fov of 16-22° (a long lens), 60-150 world metres up.
- Depth of field: a custom shader. Blur grows with distance from a sharp horizontal strip (default 14% of the frame
  tall), up to 24 px at the frame edges.
- Moves:
  - A slow drift (at most 2% of the frame per second).
  - A slow turn around the town centre.
  - Straight down for a board-game view.
- Light:
  - One sun, its height and colour from Time of day, with clear shadows.
  - A sky fill.

**Sound pairing**

- ACE-Step: "cheerful steel drums, nylon guitar, shaker, light synth arpeggio, 118 bpm, instrumental". Set Hold so a
  world step lands on an eighth note at the music's tempo; the lights wave follows its beats.
- Stable Audio SFX: "wind-up toy ratchet", "small train whistle", "busy town square, distant", played sped up
  while time runs fast.
- Voice: optional, one line naming the place.

**Never**

- Photoreal textures: it is a model.
- The camera lower than 30 world metres, except a planned close-up of the hero.
- A frame sharp from top to bottom.
- Smooth world motion while sped up, or a shaky camera.

**Create options**

| Knob | Type | Default | Range |
|---|---|---|---|
| Place | choice | Canal town | Canal town, Rail junction, Orchard village, Fairground |
| Time of day | choice | Midday | Dawn, Midday, Dusk, Night |
| Speed | number (x) | 30 | 1-120 |
| Hold | number (frames) | 4 | 2-6 |
| Sharp strip | slider (%) | 14 | 6-25 |
| Hero | colour | `#E63946` | any |
| Lift-off | toggle | off | on, off |

- Inputs:
  - Place name text (flown on a banner behind a small plane, or on a sign by the road).
  - Optional hero take (a picture shown on a vehicle or roof).
  - Optional events: a list of times and things (e.g. "18:00 lights on") placed on the world clock.

**Build**

- three.js with instanced meshes.
- Every actor's route is a function of world time, made in `setup()`.
- `render(t)`:
  1. World time: `tw = speed * floor(t * 24 / hold) * hold / 24` (no snap when Speed is 1).
  2. Place instances, sun and lights at `tw`; the camera at `t`.
  3. Render, then the strip blur and grade.
- Cost: GPU runner only. Thousands of instances plus shadows and the blur run about 0.1-0.25 s per 1080p frame.

**Sample prompt**

> Tabletop, 12 s: a canal town at dusk, x60, windows light up street by street, a red barge stays in the sharp strip
> as it docks, Speed falls to 1 as it touches. A small plane flies the banner "Porto Lume".
