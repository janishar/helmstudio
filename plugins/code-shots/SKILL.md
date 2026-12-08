# Code shots

A code shot is video drawn by code: a writer model writes a web page whose `render(t)` draws each frame, and the
Mac renders it frame by frame. It never needs a video model, it is exact (text is crisp, a map is a map, the same
page always draws the same film), and it is cheap to re-render. Read this as craft advice; the tools' answers are the
truth for this install.

Extra files you can read with read_skill_file:
- `styles.md`: the built-in styles, what each is for and how to prompt it.
- `recipes.md`: worked examples (a title card, a filler, an overlay, a map, a lesson).

## 1. When to use one

Use a code shot when the shot is made of **shapes, text, diagrams or a designed look**: titles and credits, chapter
cards, maps and routes, charts and explainers, lyrics and quotes, a stylised scene (paper, ink, woodcut, pixel art,
low-poly, space), a filler between shots, or an overlay on a clip.

Use a video model (LTX, MiniMax H3) for **live action, real people and faces, natural motion, photoreal light**.
When unsure, say which you would use and why, and let the user pick.

## 2. Pick a style

1. Call `code_styles` (the picker's order). Match the shot to a style's `for` line; `styles.md` says more.
2. A style is a **design guide, not a template**: its starter shows the look with a sample scene. The writer keeps
   the look and builds what the prompt asks: "a laptop reveal" in Foldstage is a pop-up paper laptop. Subjects are
   the style's defaults; the prompt can ask for anything in that look.
3. No style fits: use **free** (the writer designs the look from the prompt). Free is the fallback, never the first
   choice when a style fits.
4. Read a style's guide (`code_style_guide`) before a long or important shot: its options, texts and what to avoid.

## 3. Write the prompt

- Say **what the viewer sees and when**: the subject, the beats in order, the mood, where the text sits. "The title
  fades in at the middle", "the pen draws the route, a pin drops at each stop".
- **Names in the prompt count as typed**: places, people, titles you name may be shown (Routeworn labels "Japan" and
  "India" from "a trip from Japan to India"). The writer never invents a name, credit, brand or logo.
- Ask plainly for what breaks a style's default: "on a real map of Asia", "in red tones", "in colour".
- Put words that must appear exactly in the style's **texts** (title, credits, lines, stops), not only the prompt.
- Keep one shot to one idea. A 2 min piece is better as several shots, or one long shot written in parts.

## 4. Make it (make_code_shot)

- **Length** 2 s to 20 min; default 10 s. **Size**: any even size up to 3840 × 2160 (1920 × 1080 by default; match
  the sequence or board). **fps** 24, 25, 30 or 60.
- **Stills first** stops at six stills before the render so the user can check the look: Render, or Fix with one
  line (at most 3 fixes). It is on for 3D and for shots over 20 s. For a quick or obvious shot, turn it off.
- **Sound**: off, music, or music + effects (our music and sound models, mixed under the shot).
  A `Sound:` line in the prompt is the music ("Sound: soft guitar, calm"). An `Effects:` line adds sounds the style
  lacks, `type: what it sounds like` separated by commas ("Effects: gull: a seagull cry, waves: waves on sand"):
  with music + effects only, up to 6 with the style's; the writer places a cue of each type where it fits.
- **Cost**: tokens to write (a 10 s shot is about 50k to 150k; longer shots more) plus render time (seconds for 10 s at
  1080p). The plan shows both; say them before a long shot. A writer that runs past its budget stops with
  "Token budget spent".
- While it works: `wait_run`; a shot at its stills returns early so you can show them.

## 5. Overlays and fillers (free)

- **Overlay on a clip**: style free, the clip as `inputs.under`, and leave `length_s` out: the shot takes the clip's
  length, plays the clip underneath and draws on top (lower thirds, titles, arrows, highlights, captions). The clip's
  own sound is kept. Say where on screen and when.
- **Filler**: style free (or a fitting style), a short prompt of mood and motion, 3 to 10 s.

## 6. Change, fix, re-render (do not pay twice)

- A done take: `edit_code_shot`.
  - Without a change line it **re-renders for 0 tokens** (new size, fps, length, options or texts).
  - With a change line, the writer edits the page (tokens again).
- A shot at its stills: `code_shot_go` render, or fix with one line.
- A failed render: `code_shot_go` retry (it keeps the chunks already drawn, 0 tokens).
- A failed write ("Page unchanged", "Token budget spent"): fix if the run kept its page, else make it again with a
  clearer or shorter prompt.

## 7. On a Magic board

- A Code shot is a video block whose model is **Code**; follow the Magic director skill for the board's order.
- The writer's brief comes from the board: the scene above the block, its frame's beats, the cast and props, and the
  Look (words and palette). Write the block's prompt as the shot's own idea on top of that.
- The block's length and size are used; any even size works. Stills first is off on boards unless asked.
- Running again with only options, texts, length or size changed re-renders for 0 tokens; a prompt, scene or style
  change writes again.
- Many Code blocks at once share a few writers (about 4 with the Claude subscription, 8 otherwise): the plan says how
  many wait.

## 8. Rules

- Never promise a real logo, brand, a real person's likeness or a copy of a known film, game or artist's look:
  the writer refuses them.
- Show the user the result (get_take, a still or the take) and say what you would change before spending more tokens.
