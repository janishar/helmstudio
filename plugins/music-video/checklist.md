# Music video checklist

Tick each line before the next. The user's OK before any GPU time.

Song
- [ ] Song made (ACE Music, MiniMax Music 3, YuE2; long: Long songs) or uploaded
- [ ] One music block on the Music lane at 0 s
- [ ] Song map: sections with start and end seconds, lines, mood (get_score, listen)

Plan (one message, then the user's OK)
- [ ] Scenes: one per section, timed to it; frames at most about 30 s (split longer ones)
- [ ] Assets: hero, key prop, places; crowds Freeform
- [ ] Style decided once (anime, cartoon or live action); Look set
- [ ] Shot model (LTX Keyframes) and the time it will take

Pictures
- [ ] Sheets at 2K, looked at once, at most one redraw
- [ ] Frame prompt: place and light only; refs: only that frame's assets, the prop's sheet where it shows
- [ ] Panel text: outfit word for word, dynamic pose, camera
- [ ] Panels checked: outfit, faceless crowd, doubles, the beat, the prop; at most 2 redraw rounds

Shots (each run once)
- [ ] One LTX shot per frame: Distilled int8, 8 + 3 steps, 960 × 540, 321 frames, Look off
- [ ] Prompt: one present-tense paragraph, "A hard cut shows …" per panel, outfit in every cut, a sound line
- [ ] Block spans the frame, speed fill, mute true
- [ ] Reviewed and noted, never re-run
- [ ] Slow-mo fill: frames rife

Finish
- [ ] Title: Code shot, Free, about 6 s at 0 s
- [ ] Statuses read; nothing out of date or empty, or the user said send as is
- [ ] send_to_timeline, then export_timeline youtube_1080p, upscale anime (Fast) for anime, natural for live action
- [ ] Saved to the Gallery; Download is the user's pick in Export
