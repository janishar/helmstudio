# Long songs

How to turn long lyrics (a poem) into one song of 6 to 12+ minutes. One run is too short, so make parts that sound
like one singer and join them in the Mixer. Tools: run_workflow, wait_run, get_take, create_mix, show_mix,
try_mix_edit, edit_mix, mix_frame, render_mix, regenerate_part. Model rules live in the packs' guides; read them,
do not repeat them: `runner_service/packs/yue2/assistant.md`, `runner_service/packs/minimax_music3/assistant.md`.

## 1. Keep the user's words

Never change a word. You may repeat whole lines or stanzas (a chorus, the last line twice). Before any run, check
that every original line appears in order and that no new words were added. Show the user the check.

## 2. Why split

YuE2 (workflow yue2, plan Full) holds about 24,576 tokens per run: style, lyrics, score and song (25 tokens a
second). Past about 6 to 6.5 minutes the words turn muffled. The pack's cap is about 12 minutes; it only cuts, it
never stretches. A few lines with the max cap run on with music after the words end: set Length
(`compose.seconds`, 0 is Auto) to stop there. Length follows the words:
about 700 words with repeats is 11 to 12 minutes, so split.

## 3. Split at a section boundary

Each part is at most about 5.5 minutes: roughly 350 to 470 words with repeats. Cut between sections (verse,
chorus), never inside one. MiniMax Music 3 parts are at most 5 minutes (its cap, see its guide).

## 4. One style, one seed

Write one style text and use it word for word for every part: genre, BPM, key, the voice (for example "deep low
baritone male lead vocal ... the same singer throughout"), instruments, mood. Use the same seed for every part.

## 5. Test, then run

1. Show the user the exact style text and the lyrics split. Wait for the OK before spending GPU time.
2. Make a 30 second test of each part's opening (a few lines). Listen: the voice and sound must match.
3. Run the full parts in the same session (run_workflow with the session), part 1 first, each with
   `compose.seconds` at most 390 (6:30).
4. A part that comes out slow or dull: regenerate that part with stronger pace words and another seed. EQ cannot
   fix pace.

## 6. Join in the Mixer

create_mix with both takes (a track each). Always read show_mix first: note the current revision, the user edits
too, and never undo their changes. Then:
- Move part 2 so it overlaps the end of part 1 by 2 to 4 seconds.
- Set part 1's fade_out and part 2's fade_in to the whole overlap. Shorter fades leave both at full volume: a bump.
- Add section markers.
- Trim a run-on or muffled tail with clip_trim.
Use try_mix_edit, then edit_mix with the same ops and base_revision; mix_frame to check a time.

## 7. Match the parts

- Loudness: measure each part's integrated LUFS; lower the louder track's gain by the difference.
- Tone: compare octave-band energy of the two takes; move each band halfway toward the other with EQ bells and
  shelves. If the user says don't cut bass or treble, only boost the weaker side. Cap a boost at about +6 dB; the
  rest is the model's sound, not the mix.
- Shelves at normal q (about 0.7).
- Muddy: cut 250 Hz by about 3.5 dB; low cut at 30 to 35 Hz. Brighter voice: +2.5 dB at 3 kHz.
- The Mixer compressor has no attack setting, so it flattens punch. Leave it off unless asked.
- Reverb is heard only when tracks have a send to the bus (-18 to -12 dB).
- Master -14 LUFS with the limiter on, before export.

## 8. Finish

render_mix with mode mix, or Send to Magic for a music video.
