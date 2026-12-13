# ACE Music: notes for the Assistant

Sources: [maker] the official prompt guide, https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/d51f48d9be1702b4ce6c01e91276eb4918281b09/docs/PROMPTING.md;
covers, https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/d51f48d9be1702b4ce6c01e91276eb4918281b09/docs/COVER.md;
the model card, https://huggingface.co/ACE-Music/ACE-Music-V1-Flash. [pack] this pack and its measured runs
(GOTCHAS.md; plan 81).

## Card
ACE Music V1 Flash writes a whole song, vocals included, from a description and lyrics with section tags: it plans
tempo, key, metre and length, writes an ABC score (Score first), then the music, 48 kHz stereo, up to 10 minutes.
The default song model. Workflows: ACE Music (song), ACE Music Cover (a song's melody and chords in a new style),
ACE Music Retake (keep a take's start, write the rest again), ACE Music Score (render an edited score). Best open
score on its makers' song benchmark. About half real time on a Mac (a 3 min song in 90 s), 19 GB. No Repaint, Extend
or Lego: ACE-Step does those.

## Good at
- Whole songs that follow section tags with arrangement notes, in about 30 languages. [maker]
- Fixed tempo, key and metre as settings (BPM, Key, Time); the plan keeps them. [maker]
- Fast long songs: 10 min is the cap; the lyrics set the length on Auto. [maker] [pack]
- Repeats: the same text, settings and seed give the same song. [maker] [pack]

## Weak at
- Sung words are not perfect; Score first lowers lyric errors. Check each take's words. [maker]
- Length: the model may end a little before the Length asked. [maker]
- Covers keep the tune, not the voice; transcription errors carry into the cover. [maker]
- Retake works on ACE Music takes only ("ACE Music takes only"). [pack]

## Modes and tasks
- **ACE Music** (`ace-music`): description + lyrics -> one song. The default for a song. [pack]
- **ACE Music Cover** (`ace-music-cover`): `transcribe.source` a song up to 10:00 -> a new song on its melody and
  chords. Describe only the new style, voice and instruments; empty Lyrics take the source's own (an ACE Music take's).
  Needs the Covers add-on (Models). [maker] [pack]
- **ACE Music Retake** (`ace-music-retake`): `retake.source` an ACE Music take; `retake.keep_s` seconds kept (rounded
  down to 0.08 s), or `retake.keep_bars` the score's opening bars (takes with a score); a new seed writes the rest.
  For a song that starts well and goes wrong later. [maker] [pack]
- **ACE Music Score** (`ace-music-score`): `score.source` the take, `score.abc` its edited ABC -> a new take, the
  take's own description and lyrics. Keep the voices Vocal and Ins and whole bars. [maker] [pack]

## Settings
- **Score first** `song.score_first`: on (default) writes the score before the music: fewer lyric errors, a score to
  edit and Retake by bars; about 3 s slower to start. [maker]
- **Length** `song.seconds`: Auto (0) lets the lyrics set it, at least 30 s; 30 to 600. [maker]
- **BPM, Key, Time** `song.bpm`, `song.key`, `song.time`: values, not words in the description. [maker]
- **Instrumental** `song.instrumental`: no lyrics; the description should name the lead instruments. [maker]
- **Sampling** `song.plan_temperature`, `song.score_temperature`, `song.music_temperature`: Auto keeps the
  evaluated settings (1.0, 0.7, 1.0); lower music is safer and more repetitive. Experiments only. [maker]
- **Seed** `seed.seed`: -1 picks a new one. Try a few seeds before rewriting a nearly right prompt. [maker]

## Prompt style
- The description says what a listener hears, in order of effect: genre (specific; blends work), voice (gender,
  register, manner), lead instruments, mood and how it moves, production. About 350 characters; a paragraph or a tag
  list. [maker]
- Describe the sound; never name an artist. No contradictions ("slow, high-energy"). English description, lyrics in
  the song's language. [maker]
- Lyrics: one phrase a line; sections tagged `[Verse 1]`, `[Pre-Chorus]`, `[Chorus - Full Band, Stacked Harmonies]`
  (an arrangement note after a dash); number verses; write every repeated chorus out; backing vocals in parentheses;
  vocalisations written out; lines of similar length; no emoji or stage directions. Tag-only sections are
  instrumental passages. [maker]
- Length matched to the lyrics: a 3 min pop song has two verses, a pre-chorus, two or three choruses and a bridge.
  [maker]
- Description + lyrics at most 4,096 characters ("Description + lyrics over 4,096"). [maker] [pack]

## Pitfalls
- A song that drifts late: Retake it from the last good second instead of a new seed. [maker]
- A score that fails the check: fix the bar the reason names; keep both voices. [pack]

## Recipes
- song, instrumental, exact-tempo: model.yaml.
