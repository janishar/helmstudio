# Music video

How to turn a song into a music video on a Magic board, from the song to an exported file. Learned from an 11 minute
video made on a 64 GB Mac (2026-12-13). This guide is the order and the lessons; the other skills hold the craft:
- Magic director: the board, the order of work, cards, runs, review. Read it; this guide does not repeat it.
- Long songs: a song longer than one run (parts joined in the Mixer).
- Animator: cartoon or anime craft. Cinematic filmmaker: camera, framing, light.
Model rules live in the packs' guides (read_model_guide): ACE Music, YuE2, LTX `prompt-guide.md`, MiniMax H3
`ref-en.txt`, Code.

Extra file: `checklist.md`, the whole run on one page, to tick as you go.

## 0. The order

1. Song: make it or take the user's
2. Read it: listen, lyrics, sections, tempo
3. Script: one scene per section, timed to the song
4. Breakdown: characters, props, places
5. Look: the style, once
6. Sheets
7. Frames and panels
8. Review the panels (at most 2 redraw rounds)
9. Shots, one per frame
10. Slow-mo fill, shots muted under the song
11. Send, then Export with upscale

Show the plan (song map, scenes, assets, style, shot model, time) and wait for the user's OK before any GPU time.

## 1. The song

- None yet: make it with ACE Music (the default song model, up to 10 min, Score first on), or MiniMax Music 3 or
  YuE2. Longer than one run: the Long songs skill. Keep the user's words exactly.
- The user's own track: upload it.
- Put it on the board's Music lane as one music block at 0 s (a Mixer mix: Send to Magic). The board's length is the
  song's.

## 2. Read the song

Before any scene, know the song:
- get_score (ACE Music or YuE2 takes): sections, tempo, bars.
- listen: the words, the mood, where it lifts and drops. One clear question per call.
- Write a song map: each section's start and end in seconds, its lines, its mood. Scenes come from this map.

## 3. Script on the song's sections

- One scene per section (verse, chorus, bridge), its at and length the section's times. Name it by its line ("9.
  Meadows, danced").
- A story, not a lyric picture book: one hero, one want, a fall and a rise. Repeat a place for the chorus with a new
  angle rather than a new place.
- A shot is at most about 13-15 s and plays slowed to fill its frame, so keep a frame at or under about 30 s. Split a
  longer section into two frames (9a, 9b).

## 4. Breakdown, Look, sheets

- Assets only for what recurs: the hero, a key prop, each place. A faceless crowd or an effect is Freeform.
- Decide the style once, with the user: anime, cartoon or live action. The Look's words and the sheets carry it into
  every shot; a "live action" prompt on anime sheets still comes out anime. Changing it later redoes everything.
- Sheets at 2K (the default). Look once; one redraw if it is wrong, then keep it. When the user says take the first
  try, do not look or redraw.

## 5. Frames and panels

- Panels on Qwen Image Turbo, 1280 × 720, Film, the Look on. MiniMax H3 Image ran out of memory on panels; Ideogram
  drifted from the place.
- The frame's prompt is the place and light only. It goes to every panel, so a character named there turns up in an
  "empty" panel.
- The frame's refs go to every panel too: only the assets in that frame, and the prop's sheet whenever the prop shows
  (with no sheet the kite came out a red bird).
- Each panel's text, in full: the hero's outfit word for word from the sheet ("blue-grey jacket over a white tee,
  grey trousers, no backpack"), a dynamic pose, a clear camera (low, tilted, close on the feet). Short text gives
  neutral, standing poses. Never invent clothes.
- A crowd that must be faceless: say "faceless smooth white mannequins" in every panel it is in.

## 6. Review the panels

Look at each frame's panels before its shot. Check:
- Outfit: the sheet's, with no extra bag, headphones or new colours.
- Faceless crowds: no real people.
- Doubles: two lighthouses, two figures, a stray hand.
- The beat: the view and action the panel asks for (a close on the feet, not a full figure).
- The prop: the right thing, the right colour.
Redraw only the wrong panels. At most 2 rounds, then keep the best and note it. The shot copies its panels, so fix
a panel here, not in the shot's words.

## 7. Shots

One shot per frame, from all its panels, on LTX Keyframes. Never run a shot twice: a costly video is run once,
reviewed, and kept; a bad one is noted for the user, who decides.
- LTX (default): ltx-image-to-video, Distilled int8, 8 + 3 steps, 960 × 540 asked (it runs at 960 × 512), 321
  frames (13.4 s, the most), Look off. Its panels go in as keyframes, their times scaled to the clip. About 8 min a
  shot.
- MiniMax H3 References: closer to the sheets, but about 60-80 min a shot. Only when the user asks.
- The prompt, per LTX's guide: one present-tense paragraph. The style first, then each panel as "A hard cut
  shows …" in order, the hero described in full with his outfit, "His jacket stays the same blue-grey in every cut",
  and a last line for the sound.
- The block spans its whole frame, with Time Fill (speed fill): a 13.4 s clip plays at about half speed over 28 s.
- Mute every shot (mute true): the song is the sound.
- Watch for: cuts a little before each key, a morph where a cut was asked, the last seconds near still, a face smeared
  in a fast run. Note them; do not re-run.

## 8. Slow-mo fill

A shot slowed to fill needs new frames: set the block's `frames` to `rife` (seconds a shot). GIMM-VFI is far slower
(minutes) and only worth it on fast motion. Repeat frames stutters.

## 9. Title

A title at 0 s: a Code shot, Free style, about 6 s, plain black, the title fading in and out with a slow zoom. Large
text, one line. Move the first shot after it.

## 10. Send and export

- Read the board's statuses; list shots out of date or with no take; ask before Send.
- send_to_timeline, then export_timeline (youtube_1080p) with upscale: `anime` (Fast, Real-ESRGAN anime) for anime
  and LTX shots, `natural` for a live-action film on a Mac. Auto picks Natural for H3 shots, so name Fast for an
  anime film.
- The Assistant saves to the Gallery. The file alone: the user picks Download in Export's Save to.

## 11. Time and the GPU

- Run shots one at a time, in the background: a wait moves there by itself; with Auto on go on when it ends, else
  the user presses Continue. Never hold the chat for a render.
- plan_board estimates run high: LTX shots said 17-29 min and took 7-12; H3 said 100-150 min and took about 60.
  Say the estimate and what it really took.
- One GPU: a timing test or another big run beside a render slows both. Pause the shots (after the current one)
  while tests run, then resume.
- Whole video, 11 min: 21 frames (about 100 panels, about 80 min), shots about 8 min each on LTX.
