# 50 · Storyboard panels

alpha.10 row 2. Owner, 2026-12-01: "right now story board is single img it should be like a story board right with
action and scene for that duration", then, after the industry standard and an example, "yes plan it, ask me one by
one", "note make the assistant rich in using these" and "in character, inplace of front, side etc give an alternate
option to use turnaround image". Board: docs/mock/StoryboardPanels.dc.html (frames 1-7). **Built** (2026-12-01) as plan 51's phase
3; the owner's go-ahead: "Yes, build it". Since 2026-12-01 this is the storyboard stage of the umbrella plan
[51-magic-preproduction.md](51-magic-preproduction.md), which builds it in its phase 3, removes what it replaces and
deletes old boards (no reading of old frames).

## The problem

A storyboard frame is one picture for the whole block (8 s of a bus stop is one still). A real storyboard is a row of
panels across the shot's length: each beat its own picture with what happens, what is said and what the camera does.
The shot made from a frame then sees only one picture and the frame's words, so H3 and LTX guess the beats.

## Decisions (owner, 2026-12-01, asked one by one)

1. **Panels by length**: a new frame gets about one panel per 1.5 s of its block, at most 6; add and remove allowed.
2. **Look**: "both with option to choose which": a frame holds panels in both looks, Sketch and Film, and the user
   picks which set a shot uses. Film is the default (it works in every mode). Sketch suits only H3 References (H3's
   own guide reads a picture as a "storyboard reference" for viewpoint, placement and shot order, not a frame); in
   first / last frame (H3) or as an LTX keyframe the panel becomes a real frame, so it must be Film.
3. **Shot mode**: a shot on MiniMax H3 made from a frame defaults to **References**: every panel of the chosen set as
   <Picture n> (the 9-picture limit is shared with the assets' pictures) and a timed prompt from the panel lines
   ([Shot N] / "At MM:SS.mmm", ref-en). The other mode, **First and last frame**, uses panel 1 and the last panel as
   the frames and the middle panels as words. Switchable per shot. LTX has no reference mode (checked 2026-12-01,
   plan 51 "LTX: keyframes, not references"): it takes the Film panels as timed keyframes.
4. **Each panel** carries Action, Line (dialogue) and Camera; empty ones hidden.
5. **Play as an animatic**: the panels in time, each for its length, with the board's sound.
6. **The Assistant is rich in using them** ("note make the assistant rich in using these"): its own section below.
7. **Turnaround** ("in character, inplace of front, side etc give an alternate option to use turnaround image"): moved
   to plan 51's sheets (the character sheet), which also gives props and places a sheet.

From the chat too: each panel is one image run (about 20 s on Qwen Image Turbo) with the frame's assets as references;
frames still never go to the Timeline; a panel's right-click menu
(Redraw, Move earlier / later, Use as first / last frame, Delete) on the shared menu and its board; the Assistant and
helm mcp write panels and pick the mode per shot.

## Design

### Data (contract)

API **1.128** (plan 51 takes 1.127 for sheets and the Look book; take the next free one when building).

- `MagicRequest.panels` on a frame block: `[{id, length, action?, line?, camera?, takes?: {film?, sketch?}}]`, 1 to 9
  (9 is H3's picture limit; the default count stays at most 6).
  - `id` `p<n>`, made by studio when absent; kept across edits, so a panel keeps its takes when moved.
  - `length` in frames at the board's fps. The panels fill the block: studio puts the remainder on the last one, and a
    block resize scales them (each at least 1 frame; Undo restores them).
  - `action` (what we see, ≤ 500), `line` (what is said, ≤ 500; "Mara: Every night…"), `camera` (≤ 120: size,
    angle, move in words, "Close, low, push in"). **An empty camera means the same shot goes on** (a beat); a filled
    one is a cut. That decides [Shot N] marks below.
  - `takes` are the panel's pinned take per look; absent: its newest run's take in that look.
- `MagicRequest.look` on a frame: `film | sketch`, the set the lane and dialog show and Draw draws (absent: film). It
  replaces `style` (`film | sketch | rough | full`), removed with `framing` and a frame's `line` (plan 51, What goes
  away).
- On a shot made from a frame (`from_frame`): `MagicRequest.panels_look` `film | sketch` (absent: film). **The mode
  is the model**: References is MiniMax H3 References, First and last frame is MiniMax H3; LTX is Keyframes.
  Sketch with any model but References is refused (422 `Sketch panels need References: pick Film or MiniMax H3
  References`) and greyed in the dialog.
- Runs: `magic_runs.panel` (text, null for everything else), as `turn` for a dialogue. A frame's Draw is one image
  run per panel without a take in the look; Redraw is one panel. A run follows its panel by id. `MagicBlockRun.panel`
  and `MagicStatus.panels` (`[{id, status, progress}]`) as `turns`.
- Contract text: README "Magic: storyboard panels (API 1.127)" beside "Magic: assets and the storyboard"; the "Board
  frames run" and "A shot made from a frame" bullets point to it.

### A panel's run

The frame's prompt as today (its style sentence for Sketch; none for Film; the frame's words as the scene), then the
panel's camera and action; `refs` the pictures (the sheet's first view) of the assets the frame's words or the panel's
action name (by @handle or name) and the frame's places (the named ones, else all), so every panel draws the same
people and a panel naming no one draws no one. Each picture gets a role line after the action (a sheet by its layout: "<image2> is the turnaround sheet of Nia: one
character shown in several views (top row …; bottom row …)."), then a line pointing at it, in positive words, no
re-description: "Exactly one Nia from <image2> appears, drawn once, in the single view that suits the camera." (a
place: "Show one view of Toys Repaired shop from <image1>."); `With @handle` only for a named pick with no picture. On MiniMax H3 Image (ref-en, its PE): each
picture is an element first, "<Subject 1> is Nia, taken from <Picture 2>, the turnaround sheet of Nia: …", the scene
names <Subject 1>, then "<Subject 1> appears exactly once, in a single pose."; the Look's key is a style-only subject
last, "<Subject N> is the colour, light and texture of <Picture n>, used for those only." (H3 References shots too).
(Decided 2026-12-01, owner: a
panel naming no one, sent every sheet with "With" all of them, drew two of each person.) Size: the board's shape at 1K, as frames today. About
20 s each on Qwen Image Turbo, so 6 panels ≈ 2 min. Frames run without a card as today (run_blocks' rule); the
estimate counts panels.

### A shot built from panels

The shot's own prompt and picks still win; with none, studio builds them from its frame.

**References (MiniMax H3 References, default on H3).** Pictures in order: the frame's assets (their sheet's first
view; the sheet when it is first, plan 51), then every panel of `panels_look`. Count shown before Run: "8 of 12 · 8
pictures (of 9): 2 assets, 6 panels"; over 9, Run is greyed with the pack's words ("10 pictures: at most 9. Take a
panel or an asset off."). The prompt, per ref-en (the h3-prompt-writing skill, references/ref-en.txt):

```
<Subject 1> is Mara, taken from <Picture 1>, the turnaround sheet of Mara: one character shown in several views (…). Mara: <her note>.
<Picture 2> is the storyboard panel for [Shot 1], 00:00.000 to 00:02.000, defining its viewpoint, subject placement and shot order. <action>. Camera: wide, low, push in.
<Picture 3> is the storyboard panel for [Shot 1], 00:02.000 to 00:04.000, … (owner 2026-12-01: each picture described with its panel's info)
[reference generation] <the frame's words in one line>.
[Shot 1] Wide, low, push in. <panel 1 action>. <Subject 1> (S1) says, <d>[English] Every night, the same bus.</d>
At 00:02.000, <panel 2 action> (empty camera: the same shot)
[Shot 2] At 00:04.000, close. <panel 3 action> …
```

Times are each panel's start in the shot (MM:SS.mmm). A panel's line names its speaker when it starts "Name:" and that
is an asset with a voice reference (plan 45's `<Audio n> is the voice-timbre reference for <Subject n> (S1)`). The
Assistant writes the full six sections itself; studio's built prompt is the short form above.

**First and last frame (MiniMax H3).** `first` is panel 1's Film take, `last` the last panel's (none with one
panel). The prompt: the first panel's camera and action, then the middle panels as timed words ("At 2 s, she looks up.
At 4 s, close: the bus lights fill the glass."), then the last, following base-en's instruction line. Middle panels'
pictures are not sent.

**Keyframes (LTX).** Plain LTX-2.5 has no reference mode: an image is a keyframe pinned to a frame
([ltx.io](https://ltx.io/blog/multimodal-conditioning)). Every Film panel is a keyframe at its start in the shot (the
last panel at the end when it is the last beat), the prompt the panels' words timed in LTX's own style. Film only;
sheets never (plan 51).

Out of date: the shot's inputs include the frame's panels (their words, lengths and the shown takes of its look), so
a redraw or a retime marks the shot out of date, as a frame's take does today.

### Play as an animatic (web only)

The frame dialog's Rough cut becomes **Animatic**, also on the Storyboard lane's head and a frame's menu: the
Storyboard lane in time, each panel for its length in the frame's look (an empty panel a numbered card), its line as a
caption, with the board's voice, music and sound lanes playing as in Play (levels, fades, off blocks skipped). Space
plays, the arrows step panels. Nothing is stored or rendered.

### Web

- **Lane**: a frame block shows its panels across its length, each thumb's width its length, a mono number and
  length on hover; an empty panel dashed with its number; the foot "4 / 6" while drawing. A click on a panel opens
  the dialog on it.
- **Frame dialog**: left, the selected panel big with the Film / Sketch `seg` and Draw (estimate); then the panel
  list: thumb, number, length (mono, editable, the next panel gives or takes), Action, Line, Camera (empty fields
  hidden behind "+ Line", "+ Camera"), Redraw, ⋯. Add panel (splits the selected one in half). Right: Who and
  where, What happens (the scene), Model and Variant, Shot model, Animatic.
- **Shot dialog** (made from a frame): "From Frame 2" row with Mode (References | First and last frame), Panels
  (Film | Sketch; Sketch greyed "Only with References"), and the count line. On LTX, Mode reads Keyframes and Sketch
  is greyed "LTX: Film only".
- **Menus** (shared menu, ContextMenus board): a panel: Redraw (R), Move earlier, Move later, Use as first frame in ›,
  Use as last frame in › (the board's shots), then Delete (danger; greyed on the only panel, "A frame keeps one
  panel"). A frame adds Draw panels and Animatic. Ids `panel.redraw`, `panel.move_earlier`, `panel.move_later`,
  `panel.use_first`, `panel.use_last`, `panel.delete`, `frame.draw_panels`, `frame.animatic`.
- Files: `components/magic/frame-dialog.tsx`, `rough-cut.tsx` (→ animatic), the lane's frame block, `block-dialog.tsx`
  (mode row), `menus.ts`, `lib/magic.ts` (panel defaults: `ceil(seconds / 1.5)`, at most 6, at least 1; even split).

### Runner

None. Panels are image runs on the models frames use today.

## The Assistant and storyboards

The owner wants the Assistant to use panels as a director would, not only write them.

**What it does**

1. **Break down** a scene or script into frames (a place or time jump is a new frame) and panels by beats, one per
   about 1.5 s, at most 6 per frame by default.
2. **Write each panel** from the story and dialogue: Action (what we see, present tense, one beat), Line (the words,
   the speaker's name first, only when someone speaks), Camera (size, angle, move; empty when the shot goes on).
3. **Keep people the same**: pick the frame's assets (`refs`) for every character, prop and place in it; make views
   first (each asset's sheet, plan 51).
4. **Choose looks and modes**: Film by default; Sketch for a quick pass on a frame whose shot will use References.
   Per shot: References on H3 by default; First and last frame when the ends must match (a cut into a fixed next
   shot, a held pose); on LTX the Film panels as keyframes.
5. **Draw and redraw** single panels (a wrong pose, a missing prop), not the whole frame.
6. **Retime** panels to the board: a panel starts where a line starts (the voice blocks under the frame), lengths
   on the music's beat (bpm) or section markers.
7. **Check before shots**: read the panels in order (show_board on the frame, board_frame at each panel's time),
   look_at the panel takes against the story; fix, then make shots. It tells the user to play the Animatic.
8. **Make shots** from frames with the timed H3 reference prompt in ref-en's six sections, voices bound as plan 45.

**Tools (Assistant and helm mcp, same args; no new tool)**

| Tool | Change |
|---|---|
| `try_board_edit` / `edit_board` | a frame's `request.panels` (ids keep takes; the whole request replaces, as today) and `request.look`; a shot's `request.panels_look`; the mode is the shot's `model` |
| `run_blocks` | `panels: [{block, panel?}]` (panel absent: the frame's panels with no take in its look) and `look`; frames' panels run without a card within the limit |
| `show_board` | a frame's `panels` with `at_s`, `end_s`, `takes {film, sketch}`, `status`; a shot asked by id (`blocks`) adds `reads` {prompt, refs: [{tag, what}]}: what the model will read |
| `board_frame` | on the Storyboard lane, `panel` {id, n, look, take, seconds_in, action, line} |
| `make_views` | sheets: plan 51 |
| screen actions | the panel and frame menu ids above (press), so "redraw panel 3" and "play the animatic" work as the user's clicks |

**Knowledge lines** (pipelines_service/assistant_knowledge.md, Magic boards; the Magic director skill and the H3 and
LTX guides follow):

- A frame holds panels: beats across its length, about one per 1.5 s, at most 6 unless asked (9 at most). Each has
  length (frames; together they fill the frame), action, line ("Name: words") and camera (empty: the same shot goes
  on; filled: a cut).
- Break a script into frames by place and time, then panels by beats; write action as one visible beat, never a look
  (the assets carry the look). Pick every asset in the frame as a ref so people stay the same.
- Draw with run_blocks panels; redraw one panel, not the frame. Retime panels to the lines under the frame and the
  music's beat with one block op.
- Before making shots, read the frame's panels and look_at their takes against the story; fix what is off.
- Shots from frames: H3 References by default (all panels of the look as pictures, assets first, 9 at most); MiniMax
  H3 first and last frame when the ends must match (Film only); LTX the Film panels as timed keyframes.
  Read the shot's `reads` before running; write
  its prompt in ref-en's six sections with [Shot N] and At MM:SS.mmm from the panels when you write it yourself.
- A sheet (plan 51) is a reference only: never a first or last frame.

## Turnaround (character sheet view)

Moved to plan 51, Sheets (the character sheet, `Turnaround`): its exact prompt, size, "Make it the first"
and the first-frame refusal; props and places get sheets there too.

## Phases (agent-hours)

Built as plan 51's phases 0, 3 and 6 (the Turnaround moved to plan 51's phase 1); these hours are inside plan 51's
total.

0. **Board and design system** (≈ 3 h): StoryboardPanels frames to the owner's picks; ContextMenus frame; the design
   system's MagicBlockDialog (panel list, look switch, mode row, animatic) and ContextMenu rows; artifact and
   docs/design-system together. Owner OKs.
1. **Contract and studio** (≈ 10 h): 1.128; panels in the request and normalise (fill, scale);
   `magic_runs.panel`, Draw and Redraw, status; panel prompt; the shot build in its three modes (refs order, the ref-en
   prompt, first / last, LTX keyframes, out of date); `reads`, board_frame's panel; contract tests for the touched routes.
2. **Web** (≈ 9 h): lane panels, frame dialog, shot mode row and count, menus, Animatic; web `make test lint`.
3. **Assistant and helm mcp** (≈ 4 h): args above, knowledge lines, director skill, H3 and LTX guides, the tools
   catalog; a short scene end to end in fake mode.
4. **Close** (≈ 1.5 h + the 16 min suite): full `make test` once, release-list rows, guides.

About 27.5 h.

## Risks

- **H3 copies sketch lines** into the video: the guide says a storyboard picture plans, it does not set the look;
  Film stays the default and Sketch is greyed where it would become a frame.
- **9 pictures** fill fast (6 panels + 3 assets); the count line and the greyed Run say so before a run.
- **Cost**: 6 panels × 20 s per look; Draw draws only the shown look and only panels without a take.
- **Panel likeness** on a fast Turbo model varies; the assets as refs (their sheets) hold it.
- **Out of date churn**: any redraw marks its shot out of date; intended.
- **Bigger boards**: panels add to show_board; the short form (1.114) keeps block ids and drops requests.
- **A sheet as a first frame** by mistake: refused in studio, not just hidden (plan 51).

## Open questions

1. ~~A filled Camera is a cut; an empty one continues the shot?~~ Answered (owner, 2026-12-01): "Filled = a cut": an
   empty Camera, the same setup goes on; a filled one, a new setup inside the same shot (`[Shot N]`).
2. Should panels after the first also take panel 1's picture as a reference? Planned default: no (the assets' sheets
   hold likeness; faster).
3. ~~Old Rough takes join Sketch and Full join Film?~~ Gone: old boards are deleted and Rough and Full removed (plan
   51).
4. ~~Props get a Turnaround too?~~ Answered by plan 51: a prop sheet and a place sheet.
