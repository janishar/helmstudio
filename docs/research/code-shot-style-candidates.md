# Code-shot styles: candidates for new packs

Research, 2026-12-06. Not built; owner picks. Format and rules: [code-shot-styles.md](code-shot-styles.md).
Speed budget: [code-shots-poc.md](code-shots-poc.md).

## How this list was made

Three sweeps, merged and deduplicated:

| Key | Sweep | What it gave |
|---|---|---|
| L | lemo-opuscar index (99 styles, 15 groups) | broad genre names only |
| F | film and art traditions (Wikipedia, title-design history) | genre, film use |
| R | render feasibility (our POC numbers, our five packs' code) | technique, cost, determinism |

**Licence.** lemo-opuscar's style docs are CC BY-NC 4.0. Only broad genre names were taken from its index; no text,
numbers, palettes or moves were read or reworded. Every name below is our own working name. Real artists, films and
traditions are genre references only; no pack may imitate a specific work, character or brand.

**Cost.** "ms" = estimated style draw time per frame at 4K (not measured unless the POC measured the family). The
screenshot adds about 66 ms per 4K frame anyway, so under 10 ms is nearly free, 30 ms costs about a third, 60 ms halves
speed.

**Rule for every candidate:** pure `render(t)`, seeded, no state between frames; sims baked in `setup()`; no live
video; user text drawn as text.

## Not new: covered by our five

| Genre | Ours |
|---|---|
| 1960s spy / iris titles, mid-century modernist titles | Cutline |
| East-Asian ink wash, sumi-e | Brushtale |
| Silent film, 1920s newsreel | Hand Crank (newsreel as an option) |
| Pop-up book | Foldstage |
| Tilt-shift miniature town | Tabletop |

## Top 10 next

Ranked by film value x feasibility x distance from our five.

| # | Name | Dim | For | Feas. | Technique | ms | Main risk | Src |
|---|---|---|---|---|---|---|---|---|
| 1 | Lampshade | 2D | Myth, folk tale, prologue (shadow-puppet theatre) | good | Jointed black shapes on a glowing layered screen; pivots from `t` | 2-8 | Never copy a known shadow film's figures | L F |
| 2 | Leadlight | 2D | Legend, chapter cards (stained glass) | good | Drawn cells, lead lines, light-beam and glow pass | 3-10 | No real religious or heraldic images | L F |
| 3 | Gougework | 2D | Folk tale, war, protest (woodcut / linocut) | good | Gouge hatching, 1-2 inks, grain tiles made in `setup()` | 3-10 | No named printmaker's look; near Brushtale only in being ink | L F R |
| 4 | Blackout | 3D | Crime, detective monologue (film noir) | ok | Hard lights, blind-slat shadows, rain particles, B/W grade, grain | 8-20 | Shadow cost; SwiftShader stills differ | F R |
| 5 | Facetland | 3D | Landscape flythrough, journey (low-poly) | good | Flat shading, fog, gradient sky, instanced trees | 3-10 | Keep full-scale; small islands drift to Tabletop | L F R |
| 6 | Deepfield | 3D | Sci-fi, cosmos, dream (space) | good | Instanced stars, fbm nebula, procedural planets | 3-10 | No franchise ships; wrap `t` for noise precision | F R |
| 7 | Eightfold | 2D | Game world, nostalgia, comedy (pixel art) | good | Low-res canvas, nearest-neighbour scale, fixed palette | 1-3 | No real game sprites or characters | L F R |
| 8 | Routeworn | 2D | Travel, history, chase (map journey) | good | Routes drawn on, pins, stamps, drawn geography | 2-8 | No real map data without a licence | L F |
| 9 | Chalkline | 2D | Explainer, lesson (chalk, whiteboard, marker: three boards) | good | Stroke-order reveal, smudge erase, board textures | 2-6 | Dust can look cheap | L F |
| 10 | Wordbeat | 2D | Lyrics, quotes, speech (kinetic type) | good | Per-word timing from word timestamps; camera in type space | 1-5 | Needs timestamps; keep apart from Cutline titles | L F R |

## The rest

Ranked loosely, good first.

| Name | Dim | Genre | For | Feas. | Technique | ms | Risk | Src | Overlap |
|---|---|---|---|---|---|---|---|---|---|
| Plotline | 2D | Blueprint | Heist plan, invention | good | Lines draw on, dimension callouts, grid | 1-5 | Low | L F | none |
| Neonwork | 2D | Neon signs | Night city, titles | good | Stroked tubes, bloom pass, seeded flicker | 3-8 | Flicker safety | L F | none |
| Twofold | 2D | Double exposure | Memory, dream | ok | Silhouette mask filled with a second scene | 3-10 | Generated silhouettes can look crude | L | none |
| Floatprint | 2D | Japanese woodblock genre | Travel, sea, calm | good | Flat fills, outlines, wave and cloud tiles, gradient wipes | 3-10 | Never recreate a famous print | L F | slight Brushtale |
| Dotscreen | 2D | Pop art / halftone comic | Action beats, "meanwhile" panels | good | Dot-screen shader, panels, sound words | 3-8 | No real characters or title lettering | L F | slight Cutline |
| Gridrun | 3D | Synthwave | Night drive, music, sci-fi intro | good | Grid plane, low sun, bloom, scanlines | 3-8 | No film logos | F | none |
| Seafloor | either | Underwater | Ocean calm or mystery | good | Caustics shader, fog, drifting particles, fish silhouettes | 3-12 | Low | F R | none |
| Empty Halls | 3D | Liminal found footage | Horror, uncanny | good | Plain rooms, fluorescent light, VHS pass | 5-15 | Don't copy known internet-fiction spaces | L F | none |
| Sunburst | 2D | Art Deco | Jazz era, period titles | good | Symmetry, gold lines, fans, metal sheen | 3-10 | Low | L F | none |
| Waxbox | 2D | Child's crayon drawing | Kids, memory, humour | good | Wax strokes, paper tooth, line boil | 2-8 | Low | L F | none |
| Graphite | 2D | Pencil sketchbook / animatic (coloured-pencil and line-boil options) | Diary, inventor, nature notes | good | Line boil seeded per frame index, erase | 2-6 | Low | L F | none |
| Wetedge | 2D | Watercolour | Storybook, travel, flashback | ok | Bleed via noise shader, colour bloom, paper edge | 3-8 | Must differ from Brushtale: colour, not ink | L F R | partial Brushtale |
| Inkhull | 3D | Cel-shaded toon | Establishing shots, objects | good | Toon ramp, inverted-hull outline, edge pass | 3-15 | Needs procedural models | F R | none |
| Thumbclay | 3D | Clay stop motion | Comedy, kids | ok | Soft shading, thumbprint normal noise, 12 fps steps | 5-15 | Looks like generic 3D without strong texture; no known clay characters | F | none |
| Burin | 2D | Engraving / etching | History, science, old maps | ok | Crosshatch from density maps | 10-25 | Line count at 4K | L F | none |
| Goldleaf | 2D | Illuminated manuscript | Fantasy, chapter cards | ok | Gold sheen shader, vine borders drawn on | 5-12 | Low | L | none |
| Diagonal | 2D | Constructivist / Bauhaus | Manifesto, history interlude | good | Diagonals, primaries, bold blocks | 1-5 | No real political emblems or known posters | L F | slight Cutline |
| Gridwork | 2D | Swiss typographic | Titles, culture, explainer | good | Strict grid, free sans, bold shapes | 1-5 | Generic if loose | L F | slight Cutline |
| Scrawl | 2D | 1990s thriller titles | Thriller openings | ok | Scratches, jitter, handwritten type, flicker | 3-8 | Never copy a known sequence; flicker safety | F | slight Cutline, Hand Crank |
| Scratchreel | 2D | Drawn-on-film | Music, experimental | good | Per-frame seeded marks, sprockets | 2-6 | Flicker safety | L | slight Hand Crank |
| Phosphor | 2D | CRT terminal | Hacker, sci-fi | good | Monospace text, scanline and bloom pass | 2-6 | Low | L F | none |
| Vectorline | 3D | Wireframe / vector display, holo HUD mode | Hacker, sci-fi, data reveal | good | Line rendering, glow, scan bars | 2-8 | No real brand UI | L F | none |
| Twoink | 2D | Risograph duotone | Music video, indie titles | good | 2-3 spot inks multiplied, grain, misregister | 2-8 | Must differ from Cutline: grain, overprint | L F | partial Cutline |
| Redcut | 2D | Folk paper-cut | Festival, folk tale | good | Symmetric cut shapes, light through paper | 2-8 | Use cultural symbols with care | L F | partial Cutline |
| Lanternbox | 3D | Back-lit papercut shadow box | Night, fairy-tale depth | good | Stacked planes, glow between | 5-15 | Near Foldstage | L F | partial Foldstage |
| Feltwork | 2D | Felt / fabric stop motion | Kids, soft story | good | Fabric textures, 8-12 fps steps, jitter edges | 3-10 | Must stay fabric, not paper | F | partial Cutline |
| Knifepaint | 2D | Impasto oil | Dream, drama | ok | Seeded stroke sprites, lit relief shader | 8-25 | Strokes seeded, never accumulated | L | none |
| Wayfarer | 2D | Pen and wash travel sketch | Travel, place | good | Ink line draws on, light washes | 3-10 | Low | L | none |
| Oneline | 2D | Single continuous line | Poetic beats, transitions | good | One path, drawn length from `t` | 1-4 | Low | L | none |
| Glowdot | 2D | Firefly pointillism | Night, dream | good | Seeded dot fields, additive blend | 3-10 | Overdraw at 4K | L | none |
| Sunprint | 2D | Cyanotype | Science, nature, nostalgia | good | Blue-white silhouettes, paper | 2-6 | Low | F | none |
| Vinework | 2D | Art Nouveau | Romance, fantasy, botanical | ok | Curves grown by `t` | 5-12 | No famous poster figures | F | none |
| Melt | 2D | 1960s psychedelic poster | Music, dream, trip | good | Warp shader, colour cycling | 2-6 | Flicker safety | F | none |
| Casefile | 2D | Halftone dossier | Mystery, investigation | good | Paper, stamps, string, halftone pass | 3-8 | No real people's photos | L | slight Cutline |
| Flatfolk | 2D | Mid-century flat cartoon (1950s ad palette) | Comedy, kids, retro | ok | Flat shapes, limited-animation holds | 2-8 | Character rigs are hard; no named cartoons | L F | none |
| Signfolk | 2D | Pictogram people | Explainer, wry interlude | good | Icon figures, flat | 1-4 | Don't copy real sign sets | L | none |
| Innards | 2D/3D | Cutaway, colour-coded mechanism, exploded parts | How it works | good (2D), ok (3D) | Line diagrams; 3D parts slide on axes | 2-10 | Product-leaning | L | none |
| Flatpack | 2D | Assembly-manual art | Comic step-by-step | good | Wordless panels, arrows | 1-4 | No furniture-brand look | L | none |
| Plotter | 2D | Pen plotter | Abstract, data art | good | Thin line fields, drawn in path order | 2-8 | Low | L | none |
| Windlines | 2D | Flow field | Weather, abstract, transitions | good | Particles on closed-form curl noise | 3-10 | No stepped sim | L F R | none |
| Molten | either | Liquid / metaballs | Backgrounds, music | good | Metaball shader field | 2-6 | Low | F R | none |
| Sprout | 2D | Botanical growth | Environment, growth | good | L-system grown by `t` | 2-8 | Low | F | none |
| Weatherglass | either | Weather and seasons | Rain, snow, storm moods | good | Parallax layers, closed-form particles, seeded lightning | 3-10 | Better as a layer too (see options) | F R | none |
| Swell | either | Seascape | Sea establishing shots | ok | Sum-of-waves shader, fake reflection | 3-15 | Planar reflection doubles cost | R | none |
| Meadowlight | 3D | Grass, meadow | Pastoral establishing | ok | Instanced blades, wind = noise(pos, t) | 3-15 | Blade flicker without supersampling | R | none |
| Dreamfield | 3D | Raymarched SDF worlds | Dream, abstract interlude | ok | Bounded steps, 1x or 0.75x res | 5-20 | SwiftShader slow or watchdog; wrap `t` | R | none |
| Knock-on | 3D | Domino / chain reaction | Playful set piece, tumbling letters | ok | Physics baked in `setup()`, interpolated | 5-15 + bake | Bake reruns per chunk; not stable across machines | R | none |
| Isoplan | 2D | Flat isometric | Process, city crowd | good | Projected 2D blocks | 3-10 | Keep flat or it becomes Tabletop | L F | partial Tabletop |
| Whitecity | 3D | Projection on white model | City history | ok | White instanced blocks, projected texture | 5-15 | Leans data | L | partial Tabletop |
| Cubeland | 3D | Voxel blocks | Game, build | ok | Instanced cubes | 3-10 | Must not look like a known block game | F | partial Tabletop |
| Spritestage | 3D | Pixel sprites in a lit 3D stage | Fantasy | ok | Billboard sprites, depth of field | 8-20 | DOF cost | L | partial Tabletop |
| Proscenium | 3D | Victorian toy theatre | Stage-play scenes | ok | Flat flats on a stage, footlights | 5-12 | Near Foldstage | F | partial Foldstage |
| Splitclock | 2D | Countdown split screen | Heist, tension | good | Panels, ticking clocks | 1-5 | Low | L | none |
| Sweepscope | 2D | Radar screen | Suspense, documentary | good | Sweep shader, blips | 1-4 | Low | L | none |
| Slidelife | 2D | Under the microscope | Science scenes | good | SDF cells, focus breathing, vignette | 2-8 | Low | L | none |
| Pointcloud | 3D | LiDAR scan | Place reveals, documentary | good | Points sampled from procedural geometry | 2-8 | Fake scans only | L | none |
| Tracewave | 2D | Oscilloscope | Science explainer, music | ok | Glowing parametric curves | 1-4 | Low | L | none |
| Orbitview | 3D | Satellite briefing | Geo explainer | ok | Globe, drawn terrain, labels | 3-10 | No real imagery without a licence | L | slight Tabletop |
| Nested Zoom | 2D | Endless scale zoom | Explainer, transitions | ok | Nested scenes, log zoom, local coords per level | 2-8 | Precision at depth | L | none |
| Traces | 2D | Circuit board | Tech inserts | ok | Glowing traces drawn on | 1-5 | Low | L | none |
| Lighttable | 2D | Archive light table | Documentary, memory | ok | User images on a lit table, loupe | 3-10 | User images only | L | none |
| Ticker | 2D | News captions / lower thirds | News parody, recaps | ok | Caption bars, crawl | 1-4 | No network branding | L F | none |
| Blockrepeat | 2D | Block-print textile | Festival, craft | ok | Repeated stamps, uneven ink | 2-8 | Cultural symbols with care | F | none |
| Spinloop | 2D/3D | Zoetrope loop | Intros, loops, history | ok | Slots and strobe from `t` | 3-10 | Low | F | none |
| Dialup | 2D | Vaporwave / Y2K web | Comedy, music | ok | Gradients, fake windows | 2-6 | No real OS look or logos | F | none |
| Celcity | 2D | 1980s cel anime genre | City mood | ok (hard) | Painted backgrounds, cel shading | 5-15 | Heavy to draw in code; no named series | L | none |
| Hoselimb | 2D | 1930s rubber-hose cartoon | Comic scenes | ok (hard) | Bendy limbs, B/W, holds | 2-8 | AI drawings drift to known mascots | L | partial Hand Crank |

## Options, not packs

Cheap post passes or layers any pack can switch on. Build once, share.

| Option | From |
|---|---|
| VHS / CRT (scanlines, tracking, chroma shift) | F R |
| Glitch (displacement, not true datamosh) | F |
| 1-bit dither | L |
| Halftone | L F |
| Anime speed lines and impact frames | F |
| Thermal and X-ray recolour | L |
| Weather layer (rain, snow, fog, light shafts) | F R |
| Seeded particles (embers, dust, sparks, confetti) | R |
| Rhythmic montage cuts ("city symphony") | L |

## Avoid

| Candidate | Why |
|---|---|
| Path tracing, photoreal product hero | Seconds per frame; accumulation is state |
| Live fluid or smoke sim | Stepped state breaks `render(t)` and chunks; fake with curl noise instead |
| Video textures, WebGPU | Not frame-exact; WebGPU untested in our headless shell |
| Origami, marionette | Hard geometry or string physics for little gain |
| Brick toy, sci-fi sitcom toon | Brand or show look-alike |
| Text flash cuts, comic history, manga panels | Need an image model; better as a board workflow than a code shot |
| Dark keynote, screencast mascot, app flythrough, glass product | Ads and UI demos, not film |
| Data dashboards, data objects, blob sims, transit map | Data, not film (charts could be a separate feature) |
| Sports hype, broadcast package, telestrator | Broadcast or needs footage; brand risk |
| Corporate flat vector | Generic; Gridwork covers it |
| Microgame, rhythm game show | Gag devices, thin |

## Self-check

- **lemo-opuscar:** only genre names from its index; no text, numbers, palettes or moves. All pack names are ours.
- **Imitation:** packs touching a known look carry a "never" rule in their risk cell (shadow film, woodblock prints,
  spy titles, thriller titles, block games, clay characters, mascots). Names checked against well-known titles; renamed
  where they clashed.
- **Measured vs guessed:** only the 2D (3-10 ms at 1080p) and simple 3D (3-15 ms at 4K) families were measured in the
  POC. All other ms figures are estimates; measure `style_ms` before any time plan.

## Gaps no sweep covered

| Gap | Note |
|---|---|
| Characters that act and talk (lip sync, rigs) | Biggest gap; most packs here are character-free |
| South Asian folk painting (Madhubani, Kalamkari, Pattachitra genres) | Needs cultural care; strong for Indian stories |
| Persian / Mughal miniature, Islamic geometric tile, mosaic | Flat, patterned, feasible in 2D |
| Sand animation, paint-on-glass, pinscreen | Classic animation crafts; shader-friendly |
| Embroidery, knitting, yarn | Craft family beyond felt |
| Western / desert, gothic horror, romance soft-focus | Genre moods only partly covered (noir, found footage) |
| Courtroom sketch | Pastel reportage; good for drama |
| Photo pans over user stills | Documentary staple; Lighttable is close |
| Music visualiser driven by the audio take | Envelope read in `setup()`; pairs with Wordbeat |
| 3D interiors (rooms, vehicles) beyond Empty Halls | Needs a procedural set kit |
