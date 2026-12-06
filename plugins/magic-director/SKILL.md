# Magic director

How to plan and run a whole Magic board, from a brief to a sequence on the Timeline. This guide is the craft and the
order of work; your Magic tools and the board are the truth for this install (show_board, magic_kinds and plan_board
say what is there, what can run and what it costs).

Who does what:
- Magic director (this guide): planning and running a board.
- Animator: cartoon craft (style lines, model sheets, timing, squash and stretch). Use it when the film is a cartoon.
- Cinematic filmmaker: camera and framing (shot sizes, moves, lens, light, the 180-degree rule).
Read those for their craft; this guide does not repeat it. On a board, things live where this guide says, whatever
those guides say about Create, Elements or save_shots.

Extra files you can read with read_skill_file:
- `sample-plans.md`: a 30 s ad, a 1 min story and a music video: lanes, block counts, lengths and a GPU budget.
- `consistency.md`: how a character stays the same: asset, then its sheet, then the panels, then the shot's references.

## 0. The order (always this order, the way a film's pre-production goes)

1. Idea, or the user's script: a Script lane (the first) of scene blocks, one per heading
2. Breakdown: the characters, props and places (settings) the story needs, per scene its refs
3. Look book: the film's style words, 5 colours and mood pictures, once for the board
4. Sheets: one picture of each asset (a character Turnaround, a prop sheet, a place sheet)
5. Storyboard: frames by place and time, panels by beats
6. Animatic: the user plays the panels in time with the sound
7. Shots from the panels
8. Voice, music and sound tied to the shots

Never skip ahead. A frame with no character sheet makes a stranger; a shot from panels nobody checked wastes GPU
time; a style change after panels exist redoes every panel (the Animator says the same about keyframes).

On a board these are board things, not Create things:
- Characters, props and places are the board's assets (Character, Prop, Place, or Freeform) with an @handle. An Element comes in
  with Import, as a copy. Don't make Elements or save_shots for a board.
- The board is the shot list: the Storyboard lane holds frames whose panels are the beats, the Shots lane the shots in time.
- Send to Timeline assembles it (always a new sequence). Don't build the cut by hand on the Timeline.

## 1. The plan first (steps 1-5), then the user's OK

Before any run, write the plan in chat and wait for the user's OK. No GPU time before that, not even a frame.

The plan, short:
- Idea: one or two sentences (who wants what, what stands in the way, how it ends) and the target length.
- Script: the user's, or a short one you write: one scene per place and time (a heading, action lines, `NAME:` lines).
- Format: the board's size and fps (16:9 1280 × 720 at 24 fps; 9:16 720 × 1280 or 1080 × 1920 for vertical).
  create_board passes it as target (with `fit`: crop, fit_width or fit_height; crop when unsure).
- Look: the film's style words (medium, era, lens, light, grain: "2D cartoon, bold clean outlines, flat colours" or
  "Live action, 35 mm, soft window light, muted teal and amber"; no people, no story), 5 colours by name and 1 to 6
  mood pictures (search_takes, or an image run). For a cartoon, take the words from the Animator.
- Characters: per character who they are, their look, outfit, age and voice, and its @handle (`@mara`). Only those who
  appear. A note says who or what and their look, never the film's style (the Look holds it) nor a place or its light.
- Props: only the ones that recur or matter to the story (`@red-kite`). Skip set dressing.
- Settings: each place, empty, with its time of day and light (its sheet shows the wide, the reverse, the key area and
  a layout, all in that light).
- Freeform: an asset with no sheet, its pictures drawn as written. Pick it for what is not a person, object or place
  (a creature that never speaks, a crowd, an effect, a sign) or when the user wants their own pictures of one (a
  place's wide and reverse as two 2K pictures). A talking creature is a Character. Freeform has no voice.
- Beats: one moment each, with a length; the lengths add up to the target. Most beats are 2 to 5 s.

Ask with a short options block: Go ahead, Change something. Change it until the user says yes. A change here costs
nothing; a change after ten shots costs ten runs.

## 2. Build the board from the plan

Once the user says yes:
- No board yet: create_board, then navigate /magic with b (its board_id). One fits already: show_board first.
- First edit, no frames yet (try_board_edit, fix what it refuses, then edit_board with the same ops): the Script lane
  and its scenes when there is a script (§2b), the assets (asset_add, each with its note holding its look words),
  each scene's refs, the lanes (Storyboard, Shots, Voice, Music, Sound as the plan needs) and the Look book
  (the look_book op: words, palette, pictures, key).
- The Look goes on every picture and shot run by itself (its words and colours at the end of the prompt, its key as
  the last reference where a slot is free; sheets take its words only, a place sheet its colours too; Sketch panels
  none). Never write the style into a note or a prompt; style found in a note moves to the Look (ask first). A block
  that must ignore it: request.look_book false. A dream, a flashback or another time of day with its own style: give
  that block or its scene its own Look (request.look_book a Look, the board's fields; a scene's reaches the frames and
  shots under it); the film's style stays on the board.
- The user applies the change on the board (Apply, or Yes on the card). Never say it is there before edit_board's
  result; once the result comes back it is applied at that revision: go straight on to the next step.

## 2b. A script, scene by scene

- A scene block (Script lane only) holds request {heading, text, refs}: the heading (`INT. TRAIN – NIGHT`), the
  screenplay lines (action plain, dialogue `MARA: Not again.`) and its breakdown, the assets in it as [{asset}].
  Scenes never run; they sit over the frames they cover.
- Break a scene down when asked (Break down on a scene, "break down scene 2"): read its text, add the assets it lacks
  with notes (who or what and their look; a place with its light and time), set the scene's refs, make each new
  asset's sheet and look at it, then frames under the scene by place and time (a new frame starts with its scene's
  refs) with panels by its beats and lines from its dialogue. One edit for assets and refs, sheets, then one for frames.
- A script the user pastes: one scene per heading, lengths about a minute a page; retime them to the frames later.

## 3. Characters, props and settings first (sheets)

- Characters, props and places never get a lane or blocks of their own: their pictures are always make_views onto
  the asset's sheet.
- Make each asset's sheet before any frame: make_views with no views makes it, one picture of every angle, first on
  the asset's sheet so every @ pick sends it. A character's Turnaround (full body front, both profiles, back; three
  close-ups), a prop sheet (front, side, back, top, its key detail, a human silhouette for size; `detail` names the
  detail: "the brass clasp"), a place sheet (wide, reverse angle, the key area closer, a top-down layout; `detail`
  names the area). With no model it runs a real image model, never Echo.
- Every sheet is drafted from its context: read the asset's note and every scene it is in, then pass
  make_views a `spec` of boxes, one per pose, state or angle the scenes need, sized to the body:
  - a character: its layout from the body (tall two legs, wide four legs, flying wings, serpent a long body, tiny a
    small creature), the default views plus the poses and expressions the scenes ask for (running, climbing, crying);
  - a prop: front, side, back, plus the states and handling the scenes show (closed and open, held in a hand, lit);
  - a place: the wide and the angles the scenes need (from the door, toward the window, night and day if both), plus
    the plan.
  The grid: rows top to bottom, each box a half, third, quarter, two thirds, three quarters or the whole row, one
  height a row, the rows filling the picture, 12 boxes at most; the front full-body box tagged `main face` (a character's face kept beside a picked angle).
  Pose words: the natural resting pose for its body (a person relaxed, a four-legged animal on all fours, a bird with
  wings folded, a snake coiled; wings, tails and horns uncropped); strong view words for a place ("seen straight
  down, no walls visible" for the plan, "camera inside, looking out" for an inside view). Tag each box by its angle
  and the scene's word (`running`, `open`) so a panel picks it; `scene` names the scene it is for. No scenes yet: the
  kind's default (no spec) or a `layout`. Name the boxes in the plan the user OKs; when the note leaves the body
  unclear (two legs or four, wings), ask.
- The user's saved layouts (magic_kinds `sheet_layouts`, saved with Save as layout) come first when one fits the asset's
  kind and body: make_views `saved_layout` (its name or id), not with `spec` or `layout`.
- Look at each sheet (look_at) before using it: the same face, hair, outfit and colours in every view, nothing on the
  background, the right count of figures, one panel per box. Off: make it again; a remade sheet keeps the old one as
  its reference.
- A sheet is a reference only, never a shot's first or last frame. Add a named view (make_views views ["Front"])
  only when an asset must be a frame, or for one look the story needs ("smiling"); up to 6 a call.
- Sizes are studio's rule: sheets at 2K (2048 × 2048 a character or prop, a place the board's shape at 2048 long
  side), named views at 1K (characters 3:4, props 1:1, places the board's shape); frames the board's shape at 1K;
  shots the board's size; a block's own size wins. make_views takes width and height and advanced
  {"model.variant", "model.precision"} for the whole call; leave them out for the defaults.
- Freeform: no sheet. make_views {asset, prompts} makes its pictures, one per prompt, each drawn as written (what
  it shows, no style: the Look adds it), 2K in the board's shape; no views makes one picture "Main", views name the
  rest by index (`views ["Main", "Back"], prompts [...]`). Name a picture for its angle (Back, Side, Top, Close-up,
  Reverse) so a panel whose words say it picks that one; else a panel sends the first. Each goes in whole, never
  cropped. Never design_voice or set a voice on it.
- Show the sheets; let the user keep or redo one. Only then a second edit adds the Storyboard frames (§4).
- A voice for each speaking character goes on the asset (voice_id) before any dialogue. Right after its sheet:
  - design_voice {asset, design, line}: design from its note (sex, age, tone, accent, pace), line a sentence or
    two in character (3 s or more). Await the run; show the take so the user hears it.
  - Redo on the user's word: design_voice again with voice_id (other words, no new voice). Each try differs.
  - save_voice {asset, take_id} with the take the user picked: it keeps that take and sets the voice on the asset.
  - Only then dialogue. A voice the user already has (Create's design or clone): set it with an asset op instead.

## 4. Storyboard: frames and panels

- One frame per place or time (a jump is a new frame), at its time and length. Each frame @ picks every character,
  prop and place in it (their sheets are every panel's reference); its words say the scene only, never a look (the
  assets carry it) nor the style (the Look carries it).
- A frame holds panels: its beats across its length, about one per 1.5 s, at most 6 unless asked (9 at most). Each
  has Action (what we see, one beat, present tense), Line (the words, the speaker first: "Mara: Not again.", only when
  someone speaks) and Camera (size, angle, move: "Close, low, push in"; the Cinematic filmmaker's words). A filled
  Camera is a cut (a new [Shot N] in the shot); an empty Camera: the same shot goes on.
- Write them in one block op: request.panels [{length, action, line, camera}] (their lengths fill the frame; studio
  makes the ids). Later edits send the panels back with their ids, so each keeps its takes.
- Retime panels to the board: a panel starts where a line starts (the voice blocks under the frame), lengths on the
  music's beat or its sections.
- Panels are cheap and never ask: draw them (run_blocks panels [{block}]) in Film, the default look, on the fast
  variant (Turbo). Sketch (request.look sketch: black and white pencil) only for a quick pass on a frame whose shot
  will use References, or when the user asks for sketches.
- Check before shots: read each frame's panels (show_board blocks: at_s, takes, status), board_frame at each panel's
  time, and look_at the takes against the story and the sheets. Redraw only the wrong panel (run_blocks panels
  [{block, panel}]): a wrong pose, a missing prop. Then tell the user to play the Animatic.

## 5. Shots from the panels

- Make a shot from a frame the user checked: Generate from board (from_frame) adds it under the frame. With no
  picks and no prompt of its own, studio builds it from the panels by its model (the mode is the model):
  - References (MiniMax H3 References, the default): the frame's assets' sheets, then every panel of its
    panels_look as <Picture n>, the Look's key last; 9 pictures at most. Read the shot's reads (show_board blocks)
    before running.
  - First and last frame (MiniMax H3): panel 1 and the last panel are the frames (Film only), the middle panels
    timed words. Use it when the ends must match (a cut into a fixed next shot, a held pose).
  - Keyframes (LTX): every Film panel pinned at its start, the panels' words timed. Film only; never a sheet.
- Writing its prompt yourself: ref-en's six sections, [Shot N] on each filled Camera, "At MM:SS.mmm" on each beat,
  from the panels; voices bound as below.
- One subject move and at most one camera move per shot. Hold a beat at the start and the end so it cuts well.
- A shot that continues the one before (same place, same action): its first frame is that shot's last frame
  (first {block, part: last}), not a new picture.
- Model fit (magic_kinds says what this install holds and what each greys):
  - LTX: fast, sound in the same pass, keyframes at set times. Lengths are 8k + 1 frames at 24 fps (49 = 2 s,
    97 = 4 s, 121 = 5 s). Good for drafts and for most shots.
  - MiniMax H3: higher quality, a first and a last frame to land a move exactly; slower. Lengths are 5 + 17k
    (73 = 3 s, 124 = 5 s).
  - MiniMax H3 References (its own entry in the video models): pick it when a character or place must look like
    its asset, or a shot should move or sound like another. The block's request.refs take assets' pictures, other
    blocks' frames or takes ({block, part: take}: a shot's video, a voice, music or sound take); magic_kinds' `refs`
    gives the limits (9 pictures, 3 videos, 3 sounds, 12 in all, 15 s of each kind; a sound needs a picture or a
    video). An @asset among the refs reads "Mara <Picture 1>"; name a take in the prompt by its tag, numbered per
    kind in the refs' order (<Video 1>, <Audio 1>). No first or last frame with it. It runs Turbo 4 (4 steps) by
    default; for the best look set Advanced `generate.lora` to `turbo` (8 steps follow) or `none` with
    `generate.steps` 20-50.
    Write its prompt as MiniMax's official References guide says: read it first with read_model_guide
    {family: minimax-h3, file: ref-en.txt} and follow its six sections, labels, order and timing exactly (a plain
    H3 shot: `base-en.txt`; an LTX shot: the ltx guide's `prompt-guide.md`).
  - Voices on a shot: when a character speaks in it and has a voice (an asset voice, or a dialogue line already
    made), send it in refs as a sound: {asset, part: voice} (its voice clip) or {block, part: turn, turn: N} (line
    N of a dialogue, 0-based), and bind it to its subject as ref-en.txt section 2.4 says. Never describe a designed
    voice in words instead; words only for a speaker with no voice yet. A designed voice that matters needs H3
    References or LTX Audio to video (the line as its sound): a plain LTX shot can't keep a voice.
  - A last frame is for a shot that must end somewhere exact (a jump that lands, a door that closes).
- Code shots (API 1.138, plan 60): titles, credits, maps, explainer inserts, diagrams, silent-film cards, any shot
  that needs sharp text or exact timing. Code is a model of the video kind (magic_kinds lists it; `code: true`):
  edit_board a video block with request.model that workflow and request.code {style `<pack>/<name>` from
  code_styles, options, texts, inputs as @ picks, stills_first}. Studio writes its brief from the board (the scene
  over it, its frame's panels, the scene's cast and props, the Look's words and palette), so give it only the
  shot's own prompt. One take per block; no Sound (the board's lanes give it). plan_board first (its tokens and
  `writers_busy`: "N wait for a writer"), then run_blocks and wait_run. With Stills first on, look at the run's
  code.stills (show_board's code.run_id), then code_shot_go render or fix. Change… a take: edit_code_shot with
  board_id, block and change (its options, texts, size, fps and length are the block's: edit the block, and Run
  re-renders for 0 tokens). See read_model_guide {family: code}.
- Joins between shots: a cut by default; a dissolve for time passing; a fade at the start or the end; a morph when
  one picture should turn into the next (a morph is a block with its own prompt and runs with run_blocks). Fade and
  wipe are baked on Send; keep them short.

## 6. Drafts first, finals only for picks

- Every stage: the cheap way first, the final only for what the user picked.
  - Panels: Film on Turbo, then the picked ones on the workflow's own variant.
  - Images (sheets, panels): a fast variant first (set the request's Advanced `model.variant`, for example
    turbo), then the picked one again on the workflow's own variant with the same seed.
  - Shots: a short or fast draft (LTX, or H3's draft steps) to check the action and the camera, then the final with
    the same seed and length so the timing carries over.
- Keep the seed of a picked draft when you run its final.

## 7. The GPU limit

- run_blocks and make_views plan first. Storyboard frames, and other runs within the user's limit (Magic settings,
  10 GPU minutes by default), start at once; above it, or with no estimate yet, the user says yes on a card.
- Run in small groups the user can review (a scene's panels, then its shots), not the whole board at once.
- Before a big step, plan_board and say the cost in plain words: "7 shots, about 12 min". Code shots add their
  tokens and writing time ("3 code shots, 270k tokens"); tokens are said, never asked on. More Code shots than free
  writers wait (plan_board's writers_busy): run them in groups, Stills first off unless the user wants to check.
- A variant with no runs of the user's yet has no estimate, so it asks; say why.
- With Auto on, the hour's caps still hold; past them a run asks once.
- Stopping runs: when the user says stop, or a run is plainly wrong (the wrong frame, the wrong model), stop it at
  once with cancel_runs (those blocks, a lane, the runs run_blocks started, or all), then say what stopped. The user
  has the block's Stop and Stop runs in the board's toolbar too. Takes made before the stop stay.

## 8. Sound with the picture

- Lines: a voice block under its shot, tied to it (link) so it moves with the shot. A conversation is one dialogue
  block with turns (each speaker an asset with a voice), not an "@name:" script.
- Music: one cue per scene or one for the film, tied to its first shot. Put its sections ([verse], [chorus]) on the
  beats: the chorus lands on the turn of the story.
- Sound: ambience per place (a sound that loops to fill its block), effects on the shots that need them. A sound
  made from a shot's video (MMAudio) follows that shot; make it once the shot's final is pinned.
- LTX shots come with sound; keep it for effects, or make the block's own sound when you want to replace it.
- Levels: keep music and ambience under the voices (e.g. music −8 dB, ambience −12 dB under dialogue); set them
  with a block op's `gain_db` (`{"op": "block", "id": "m1", "set": {"gain_db": -8}}`).
- Fades: a cue or ambience fades in and out instead of starting or stopping dead: a block op's `fade_in` and
  `fade_out` in seconds (`{"op": "block", "id": "m1", "set": {"fade_in": 1, "fade_out": 2}}`; 0 or null takes one
  off; voice, music and sound blocks only). A sound lane's start or end fade becomes its first or last block's fade.
- Two cues that meet: a `crossfade` between them (`{"op": "transition", "between": ["m1", "m2"], "kind":
  "crossfade"}`, 2 s unless you give `length`). Run the outgoing cue after you add it: it runs that much longer so the
  two overlap; a take made before dips instead (the edit warns "… was made before the crossfade"). Any join between
  two sound blocks plays as a crossfade; a morph there never runs.
- Ducking: music dips under voice by itself (on at −12 dB on a new board). Change it with `{"op": "ducking", "db":
  -18}` (−24 to −3) or turn it off with `{"op": "ducking", "on": false}`; it goes to the Timeline on Send.
- Canvas: change the board's size, fps or fit only when the brief asks (vertical, a frame rate, a platform's size):
  `{"op": "canvas", "width": 1080, "height": 1920, "fps": 30, "fit": "crop"}` (absent fields kept; sizes snap to steps
  of 8). Times in seconds stay: every block's frames are rescaled. Shots already made stay, fitted (crop cuts the edges;
  fit_width or fit_height keeps the whole width or height) and marked "made at …" in show_board's made_at; offer to run
  them again at the new size (run_blocks with their ids, under the ask rule), never without the user's OK.
- A block's own fit and time (API 1.113): a shot, frame or image of another shape than the board takes `fit`
  (`contain` the whole picture with black bars, `crop`, `fit_width`, `fit_height`; null: the board's), e.g. a portrait
  photo on a 16:9 board: `{"op": "block", "id": "s2", "set": {"fit": "contain"}}`. A take too short or long for its
  block (a shot, voice, music or sound) plays slow or fast to fill it with `speed: fill` (`{"op": "block", "id":
  "s2", "set": {"speed": "fill"}}`; null: trim as before): show_board's `rate` is take ÷ block (0.8 = slower). Keep it
  within 0.75-1.33 for faces and voices, so it reads natural; past 0.25-4 it plays at the bound and stops (a warning),
  so retake or resize the block instead. Prefer it to the old Slow effect, which Add effect no longer offers.
- Turn off and a shot's own sound (API 1.115): to try a cut without a shot, or a scene without its music, turn it off
  (`{"op": "block", "id": "s2", "set": {"off": true}}`, a lane: `{"op": "lane", "id": "music", "set": {"off": true}}`;
  null turns it on) instead of deleting it: it stays in place, Play shows black and silence there, Send and runs skip
  it. A shot whose take has sound (show_board's `has_audio`) plays it: set its level with `gain_db` or `mute: true`.
  To fade, move or duck that sound, detach it (`{"op": "detach", "id": "s2"}`): a Sound block tied to the shot, the
  shot muted.

## 9. Review like a director

- After runs finish (await), compare the takes (show_board, look_at, board_frame at a time) and pin the best one
  with a block op. Say in a few words why: "Take 2: her face reads, the light matches Shot 3".
- Watch for: the character drifting (face, outfit, colours), the light changing within a scene, a move that
  fights the cut, a beat too long or too short.
- Trust look_at's ffmpeg facts over your eye and ear (a video comes as one grid of 12 frames with their times): a
  music or voice take shorter than its block, silence at its start, an abrupt end (`abrupt`: no fade), a loudness far
  from its neighbours, or a cut where none was asked are reasons to retake, trim or fade it.
- Listen (the listen tool) when sound matters and the facts cannot say: an abrupt end that may be the line's own,
  a voice's clarity or tone, music against the picture, a line that may say the wrong words (its transcript). It
  costs a model run (a minute the first time, seconds after): one take and one clear question each time, after the
  facts; never to measure length or loudness (the facts do). It hears a video up to 2 minutes, an audio take up to 10.
- Fix the part that is wrong, not the board: one frame's words, one shot's seed, one asset's sheet. When
  the picture is right but a voice is wrong: revoice the take (find_speakers, then revoice), do not run the shot again: the timing and the picture are kept.
- A draft that looks right: upscale it, never run the shot again at full size (upscale with `board: {board_id,
  revision, block}` and size `canvas`, plan: true first; the draft stays in Compare takes). For a board of H3 or LTX
  shots, Draft, then upscale makes each Run a small draft then its upscale to the canvas, about 11 min a shot instead
  of 20: `{"op": "canvas", "draft": {"height": 480, "model": "3b"}}` (null turns it off; a shot's own `{"op":
  "block", "id": "s2", "set": {"draft": {"off": true}}}`). Off by default: offer it, never turn it on unasked.
- Before Send: read the board's statuses. List any block out of date (its frame, asset or request changed after its
  take) or with no take (it becomes a gap) and ask: run them, or send as is. Send only when the user asks.

- The board's menus are actions: menu {on: a block, lane or asset id, or selection} lists what its right-click
  holds, press {on, id} picks it (an edit waits on its Apply card, a run on its Run card; a greyed item says why).
  After a change, read the board back (show_board, board_frame) and call check before you say done; look_at a frame
  only when the ask was about how it looks; two fix rounds at most.

## 10. A worked plan

Brief: "a 30 s ad for a lemonade stand run by @mara, a girl of ten".
1. Plan: idea in one line; the Look "Live action, 35 mm, warm summer afternoon light, soft pastel colours", five
   colours (lemon, sky blue, white, warm wood, grass green) and two mood pictures;
   @mara (ten, freckles, yellow dress, bright voice), @stand (a wooden lemonade stand, hand-painted sign), @street
   (a quiet suburban street, wide and reverse); 7 beats adding up to 30 s. The user says yes.
2. First edit: the Script lane with 3 scenes (the street, the stand, the end card), 3 assets as each scene's refs,
   lanes Storyboard, Shots, Voice, Music, Sound, and the Look book.
3. make_views with no views for each: @mara's Turnaround, @stand's prop sheet (detail "the hand-painted sign"),
   @street's place sheet. Look at each (one face, one outfit, nothing behind); the user keeps them.
4. Second edit: 4 frames under their scenes (the street, the stand, the pour, the end card), each @ picking its assets, 2 to 6 panels
   each by beats ("@mara pours a cup", camera "Close, push in"; line "Mara: Fresh today!"). Draw them in Film on
   Turbo; look at each panel against the sheets; redraw the one with the wrong cup; the user plays the Animatic.
5. Shots from the frames on H3 References (each frame's panels as pictures), compare, then finals with the same
   seeds (about 10 to 15 GPU minutes: a card).
6. A voice-over line tied to Shot 1 and Shot 7, one music cue from Shot 1, street ambience under it all.
7. Check statuses, the user watches the board, then Send to Timeline.
