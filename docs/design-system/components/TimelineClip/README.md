# TimelineClip

A clip on a Timeline lane (timeline/lanes.tsx, `tl-clip`): a box placed at its time, its title and a mono sub-line, its look from what it holds.

- Box: `tl-clip`, 8px corners, 6/8px padding, 11/14 text, a 3px `s1` outline drawn 1px inside so neighbours read apart; `a1` outline on keyboard focus. Title 12px 600, sub-line `mono` 10px, both one line.
- Looks (the consumer picks one): image `img` (1px `a1`, 14% `a1` fill), video `vid` (1px `a2`, a 14% coral fill `rgba(255,122,89,.14)`), audio `aud` (1px sky `#86cdea`, a 12% cyan fill), a shot being generated `shot` (1px `a2` on `s2`, with a 4px `a2` bar on `s5` and "Generating n / m"), no take yet `empty` (1px dashed `t2`, grey diagonal stripes of `dash` at 55%, 5px on 5px off, `t2` text: distinct from every kind's colour, owner 2026-12-07), offline `off` (dashed `bad`, `bad` text). The sky and coral values are literals in the code, not tokens.
- Selected: `on`, a 2px `t1` border.
- A V1 clip with a filmstrip is `fs` (text at the top, 4/7px padding); an audio take's clip is `wv` (its text on an 82% `s1` plate over the waveform).
- Trim handles: two 7px `tl-edge` strips at the left and right edges with the ew-resize cursor; drawn only while trimming is possible.

The consumer provides the position and width in pixels (time × pixels per second), the height (56 on video lanes, 36 on A1), the look and the text. The filmstrip and waveform canvases are not shown here. Every clip has its right-click menu (ContextMenu).

- **Fades** (API 1.106, AudioFades): an audio clip with a take draws its fade curve over the waveform, its fade handles at the top corners under the title row (hollow on hover, filled when selected), a blend tail and the crossfade badge at its end, and on a music clip the ducked stretches; see AudioFades. Its inspector gets Fade in and Fade out tiles beside Gain ("1.5 s", typed; "0 to 10 s each. Drag a top corner of the clip, or type here.").
- Fit and Time (API 1.113, ClipFit frames 2 and 3): a V1 clip made at another size or fps shows the grey made-at words under its title; a clip with its own fit or a fill shows its marks (`cmark`) at the bottom right. The inspector adds Fit (five `fitb` tiles, "Sequence" first, dashed) for a V1 picture and Time for a video or audio clip: Trim / Slow or fast to fill (`seg`), a Length field (s) and the rate line ("**0.8×** to fill 3.8 s · the take plays 3.0 s"); past 0.25-4× the line is amber with "make it 0.8 s or longer" and the length is not saved. The player fits each picture by its fit (object-fit) and plays a fill at its rate with its pitch kept (playbackRate, preservesPitch).
- Sound and Turn off (API 1.115, plan 44, SoundAndDisable frames 4 and 5): an A1 strip whose sound was detached is grey at 55 % ("muted · detached"); the detached clip is an ordinary audio clip with the chain mark. A clip turned off (any track) takes `is-off` (42 % opacity, desaturated, a 135° hatch) and the `offb` badge (power glyph, "Off") in its marks; its sub-line says "off · black 5.0 s" on V1 and "off" on an audio track, and a V1 clip draws no filmstrip (black, as it plays); the next clip's dissolve reads "dissolve in: a cut"; its A1 strip says "off". A V1 clip whose sound is detached adds " · sound detached" to its line, and its A1 strip says only "muted · detached". The inspector shows an Off row (the `offb` badge, "plays black and silence for 5.0 s", a Turn on chip); a detached clip's inspector has Put sound back (when its V1 clip still has its take and is muted) and Unlink chips under Linked to.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- A clip is `s3` with a 3px kind edge (`kedge k-*`), title and "LTX · 5.0 s" (RedesignCards 2.1); states as TakeCard; offline is the failed look with "Offline".
- **Trim handles** (2.6): a 4px bar shows on hover at each end; while dragging an `a1` bar, a ghost of the old edge and a readout "0:04.12 · −0:00.88".
- The clip menu holds one "Re-render…" (alpha.12 row 17).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Trim handles: a 4px bar at each end on hover; while dragging the edge bar is `a1`.
- Menu in the shared group order: the offers, Redo this shot and Re-render… under Run; What went in, Replace, Upscale…, Revoice…, the sound under Take; Fit, Speed, fades and cuts under Edit in time; Use in under Links; Turn off · Remove clip last. A code-shot clip shows Re-render… once (its own).
- **Clip inspector** (S9, TD6): the title, the take's thumb (its facts on hover), a Code tag on a code shot, Off's badge; one key and value list (In, Out, Transition, Range, Gain, Fades "0 s · 0 s", Fit, Time, Linked to; numbers typed in place); Fit, Speed, Mute, Off as chips (Fit and Speed open the menu's rows); What went in and the take's buttons; Generate from this clip and Clip as chip rows (Replace, Remove clip in `bad`).
- Audio clip: its lines as number, who, time and words; Make shot, Replace, Use in ›, Save as voice… as chips.
- A take action's form: the seg and "New 3.0 s · after S2" on one line; the stretch "0:01.00–0:02.00 · 1.0 s" (frames on hover); model and length chips by Generate.

- Slow-mo fill (plan 79, board SlowmoFill SF3, SF4, SF7; built on feat/slowmo, `components/timeline/lanes.tsx` FillBadge and FillBar, `sfb` and `sfbar` in globals.css; the same on a Magic shot, `components/magic/slowmo.tsx` BlockFill): rendering: a 4px `a2` bar on the clip's foot and a dark pill with a spinner "RIFE 42%" ("Waiting" when queued); done: an `a1` pill with the model ("RIFE", "GIMM-VFI") beside the other badges; failed: a coral pill "! Fill failed", the reason on hover. The clip plays repeat frames until a fill is ready.
