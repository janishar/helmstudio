# 44 · A video's own sound, and turning things off

alpha.9 rows 9 and 10 (owner, 2026-11-29: "new features, 1. ability to see the video in its seperate vioice channel.
2. able to disable any element in the board - these 2 also in timeline"). Board: docs/mock/SoundAndDisable.dc.html;
contract 1.115 (contracts/README.md, Sound of a video and Turn off). Building waits for the owner's OK on the board.

## What is there today (checked in the code, 2026-11-29)

- **Timeline**: A1 already draws each V1 clip's own sound under it (lanes.tsx, "A1: the clips' own sound"), and a V1
  clip already has `gain_db` and `mute` (the inspector's Gain and Mute) and fades (1.106). An audio-track clip may hold
  a video take's sound, and `link` (1.50) ties an audio clip to a V1 clip so it follows ripples. Missing: a way to put
  a V1 clip's sound on a track of its own, a right-click menu on A1, and Unlink in a menu (only the inspector's
  "Linked to" select).
- **Magic**: a video block's sound has no place on the board and no level; `gain_db` is for voice, music and sound
  blocks only. **Play leaves a video's sound out** (lib/magic-play.ts `toSequence` says `has_audio: false` for every
  take), while Send keeps it (studio reads the real take, so it lands on A1). Board takes do not say whether a video
  has sound. "Make sound from video" makes a new sound with a model; there is no "use the video's own sound".
- **Turning off**: only an effect badge can be turned off (`MagicEffect.off`, "Turn off" / "Turn on" with the power
  icon). A lane's `hidden` folds the row away but still plays. Timeline audio tracks have Mute; nothing else.

## The feature

1. **A video's own sound.**
   - Magic: a video block whose take has sound shows a **sound strip** along its foot (waveform and "0 dB" /
     "−6 dB" / "muted"). Click selects the shot; its menu and the block dialog's new "Its sound" row set Mute and the
     level. Play now plays it; Send puts the level and mute on the V1 clip.
   - **Detach sound** (Magic and Timeline): the sound becomes its own block or clip on a sound lane or audio track,
     tied to the shot so it moves with it, and the shot's own sound goes off. There it can be faded, trimmed, moved,
     crossfaded, ducked like any sound. **Put sound back** undoes it in one edit.
2. **Turn off** any Magic block, a whole Magic lane, or any Timeline clip: it stays where it is, greyed, and is skipped
   in Play, Export, Send and every run plan. A V1 clip or a shot that is off plays as black and silence for its length;
   nothing ripples. Turn on brings it back. One key, ⇧E, on the selection.

## Calls made for the owner (2026-11-29, review on the board)

1. **The strip, not a lane, in Magic.** "Its separate voice channel" is drawn as a band inside the shot's own block
   (as A1 sits under V1), not as a separate lane: it is the shot's sound, so it moves, trims and splits with it and can
   never drift. A real lane of its own is what Detach gives.
2. **Detach makes a copy, tied.** The detached block or clip holds the shot's take as it was (a new take on the shot
   leaves it on the old one; Put sound back, then Detach again), is tied (Magic `links`) or linked (Timeline `link`)
   to the shot so it follows moves, and can be Unlinked to move freely. The shot's level and fades move onto it; the
   shot is muted.
3. **Where it lands.** Magic: the first Sound lane free over the shot's span, else a new "Sound" lane at the end; never
   over another block (owner, 2026-11-29, after the board: Overwrite would wipe the birdsong already under each shot).
   Detaching shots in a row puts their sounds side by side on one lane; a multi-select Detach uses one new lane for all
   when no lane is free for every one. Timeline: the first audio track free over the clip, else a new track.
4. **A sound block may hold a video take** (with sound), played and sent as its sound, drawn as the sound orb. No new
   kind.
5. **No fades on the strip.** The strip has Mute and level only; fades, crossfades and ducking come with Detach (the
   Timeline's A1 keeps its fades as today).
6. **Play plays a video's sound.** A fix that comes with row 9: Play left it out while Send kept it.
7. **One word, `off`**, the effect badge's (`off: true`, absent = on), on blocks, lanes and clips. Menu words "Turn off"
   / "Turn on" with the power icon, as the badge; key ⇧E (Premiere's Enable key; free in both editors).
8. **Off looks the same everywhere**: 40 % opacity, a diagonal hatch, a small power badge "Off"; an off lane's head
   greyed with "Off" under its name and its blocks hatched.
9. **Off skips, never moves.** A V1 clip or shot off is black and silence for its length; its dissolves and joins play
   as cuts; an off audio clip or sound block is silence. Send gives an off shot an empty slot and leaves other off
   blocks out.
10. **Off runs nothing.** Run board, Run lane, Run up to here, the estimate and the fix list leave off blocks out; a
    block's own Run is greyed "Turned off". Its takes stay usable as refs (a first or last frame).
11. **Linked pairs go together**: the menu acts on the selection, and selecting a V1 clip selects its linked sound
    (1.50), so both turn off; ⌥-click picks one.
12. **No V1 track off.** Audio tracks keep Mute; a whole picture off is not asked for (backlog if wanted).
13. **Lanes too** (the brief's "lanes too if it is simple": it is one field). `hidden` stays as the fold-away.

## Open questions for the owner

- Is the strip inside the block (call 1) what "its separate voice channel" means, or should every shot with sound get
  a real lane of its own under the Shots lane without detaching?
- Should Detach follow the shot's new takes (a live link) instead of a copy (call 2)?
- Is ⇧E fine, or a different key?

## Contract (1.115; contracts/README.md "Sound of a video and Turn off")

- Magic: `MagicTake.has_audio`; a video block's `gain_db` and `mute` (block op `set.mute`, `set.gain_db`);
  `off` on `MagicBlockNew`, `MagicLane`, the block, lane and lane_add ops; the op `detach {id, lane?, new_id?}`; the
  agent view's `has_audio`, `mute`, `off`.
- Timeline: `TimelineClip.off`, `set {clip, off}`, the op `detach {clip, track?, id?}`, the edit error `detach_track`
  (and normalize's `no_audio`, `overlap`, `too_many_tracks`), the agent view's `off` and `has_audio`, the diff's `off`.
- tools/catalog.json (try/edit board and timeline) and tools/actions.json (the timeline edit) carry the new op and
  fields, written out from openapi.

## How it is built

- **Contracts first** (done): openapi 1.115, README, tools. Then check.py's `t_detach`, the `off` branches of
  normalize, `t_frame_at` and the export plan, with fixtures `edits.detach.json`, `frame-at.off.json`,
  `fixtures/magic/edits.off.json`.
- **Timeline** (studio `api/timeline/edit.go`, `rules.go`, `export.go`; web `lib/timeline.ts`, `lanes.tsx`,
  `editor.tsx`): `detach` in the three ports; `off` read by normalize (kept), `frameAt` (no picture or sound), Export
  (an empty slot: black and `anullsrc`, as a slot today) and Re-render / Make shot (skipped). The A1 strip gets its
  own menu; V1 and audio clip menus get Turn off, Mute sound, Detach sound, Put sound back, Unlink. The clip draws the
  off look; the inspector shows "Off" with Turn on.
- **Magic** (studio `api/magic/ops.go`, `rules.go`, `send.go`, the run plan; web `lib/magic.ts`, `lib/magic-play.ts`,
  `components/magic/lanes.tsx`, `menus.ts`, `block-dialog.tsx`): `detach`, `mute`, `off` in ops and rules; Play reads
  `has_audio`, `gain_db`, `mute` for a video and skips `off`; Send skips `off` and sends `mute`; the run plan, estimate
  and fix list skip `off`; the strip is drawn by the existing `Wave` component in the block's foot.
- **The Assistant and helm mcp**: the new op and fields in try/edit for both editors and in show_board /
  show_timeline (from openapi); the Magic director skill and the Timeline tools' knowledge get two lines each (try a cut
  without a shot: turn it off; fade or move a shot's sound: detach).
- **Menus**: every new row in the shared menu (docs/mock/ContextMenus.dc.html frame 14; SoundAndDisable frame 6).
- **Design system**: docs/design-system gets the off look (`is-off`), the sound strip (`snd`), the Off badge and the
  new menu rows (README, TimelineClip, ContextMenu, MagicBlockDialog, Wave, bundle.css). **The artifact must be
  republished** from those files after the board is OK'd.
- Tools for the maths: ffmpeg's own `anullsrc` / `color` for off slots (as empty slots today); the browser's media
  element `muted` and the existing GainNode for mute and level. No new code for sound.

## Phases

1. Board and contract (this commit): owner review.
2. Timeline: `detach` and `off` in check.py, edit.go, lib/timeline.ts, export; menus and looks; touched tests.
3. Magic: has_audio, mute, level, the strip, Play's video sound, `detach`, `off` in ops, Play, Send, runs; menus.
4. Assistant and helm mcp knowledge lines; design system files; the full `make test` once.
