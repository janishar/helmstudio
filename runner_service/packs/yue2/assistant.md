# YuE2: notes for the Assistant

## Card
YuE2-3B writes a whole song, vocals included, from a style and lyrics with section tags: a 3B model that first plans
melody and chords as a score (ABC), then the audio, 48 kHz stereo, up to about 12 minutes. Workflows: YuE2 (song),
YuE2 Cover (a source song's melody, sung in a new style), YuE2 Score (render an edited score). Top score on its makers'
song benchmark, but more sung-word errors than MiniMax Music 3. About 2x real time on a Mac (2 min of song in 4 min),
10-21 GB. No BPM, key or reference fields; the lyrics set the length, up to Length. Cannot Repaint, Extend or Lego: ACE-Step
does that on its takes. Mac path is experimental upstream.

## Good at
- Whole songs that follow the lyrics' [Verse] / [Chorus] tags, with a planned melody and chords. [maker]
- Style in plain words: genre, instruments, voice, language and tempo in one line. [maker]
- Faster than MiniMax Music 3 on a Mac: about 2x real time (MiniMax about 5x). [pack]
- Repeats: the same style, lyrics, Plan, Guidance and seed on the same machine give the same song. [maker]

## Weak at
- Sung words: phoneme errors 8.4 % (MiniMax 6.3 %, ACE-Step 7.5 %). Check the words of each take. [maker]
- Voice: the style guides the singer, it does not guarantee one; there is no voice reference. [maker]
- Length (`compose.seconds`): Auto (0) lets the lyrics set it, up to about 12:20 (a 5,500-token plan, 18,500 song
  tokens); set, the song is cut there (30 s to 12:20). Set it to stop a song running on past its words; at most 6:30
  keeps the words clear (they muffle past about 6 to 6.5 minutes). Untested past about 7 minutes: lyrics of 3,622
  characters sang 7:19, neither cut. `helm run yue2 -p compose.seconds=390`. [pack]
- Instrumentals are not guaranteed voice-free. [maker]
- Covers keep the melody, not the singer or the sound; transcription errors carry into the cover. [maker]
- No part edits: Repaint, Extend and Lego on a YuE2 take run on ACE-Step. A score edit renders the whole song again,
  and the singing outside the edit changes too. [maker] [pack]

## Modes and tasks
- **YuE2** (`yue2`): style + lyrics -> one song. [pack]
- **YuE2 Cover** (`yue2-cover`): a source song (up to 6:00) -> its melody as a score (SheetSage2) -> sung in a new
  style; Plan `transcribe.plan` Melody (default, the maker's pick for a new style) or Full (keeps the chords). Use the
  source's words in its section order, or new words with the same syllable counts; empty Lyrics make an instrumental
  cover. `run_workflow` with `use` puts the take in Source and its own lyrics in Lyrics. Needs the Covers add-on
  (Models). [maker] [pack]
- **YuE2 Score** (`yue2-score`): a take's edited score -> a new take. `get_score` reads the score, `render_score`
  renders an edited one. Change notes, chords, tempo (`Q:`) or section order; keep the two voices Vocal and Ins. A
  section moved or cut needs the same change in the lyrics. [maker]
- **Mixer**: `regenerate_part` new_take on a YuE2 clip reruns YuE2 (new seed); cover with `variant: yue2` (`plan`
  melody or full). Whole clip only. [pack]

## Settings
- **Plan** `compose.plan`: Full plans melody and chords (default, the maker's), Melody plans the melody only, Off
  skips the plan (faster, no score). [maker]
- **Lyrics** `compose.lyrics`: the words to sing, section tags on their own lines: [Intro], [Verse], [Chorus],
  [Bridge], [Outro]. Up to 4,000 characters; too long for the model's context: "Lyrics too long for YuE2".
  [maker] [pack]
- **Instrumental** `compose.instrumental`: empty lyrics; the planned melody moves to an instrument. Needs Plan Full or
  Melody. Listen before calling it voice-free. [maker] [pack]
- **Guidance** `compose.guidance`: Auto (1.0; 1.01 with Plan off). 1.2 is the maker's experiment, not a sure gain. [maker]
- **Seed** `seed.seed`: -1 picks a new one; keep a liked take's seed to remake it. [pack]

## Prompt style
- Style holds genre, instruments, vocal character, language and tempo, comma-separated. The maker's example:
  "English, warm piano pop, expressive female voice, acoustic piano, rounded bass and light drums, lyrical memorable
  melody, unhurried phrasing, 88 BPM". [maker]
- Name the language first ("English", "Mandarin"); the maker's demos are English and Mandarin. [maker]
- Tempo as words in the style ("88 BPM"); there is no BPM field. [maker]
- Keep implementation notes, singer names and pronunciation hints out of the lyrics: they are sung or ignored. [maker]
- One voice: name it once in the style with fixed words ("male lead vocal, gritty tenor") and keep the same words in
  every part of a long song. There is no Section Timeline: the lyric tags carry the structure, so describe per-section
  changes in the style ("quiet chest voice in verses, belted high notes in choruses"). [maker] [pack]
- Say what is there ("ends on a final hit"), not "no X": there is no negative prompt. For an instrumental the maker's
  own style starts "Instrumental," and names the lead instrument ("warm solo piano"). [maker] [pack]
- Lyrics budget: about 12 sung lines a minute at 120 BPM; the whole song's lyrics go in one take (684 words sang 7:19).
  [pack]

## Pitfalls
- Later lyrics missing: the plan hit its 5,500 tokens. Shorten the lyrics. [pack]
- Do not raise Guidance to fix words; rewrite the lyrics or try another seed. [maker]
- A take ends at its Length or near 12:20: it was cut; the take's length is the only sign. [pack]
- A score that fails the check: fix the bar or line the reason names; do not drop the Vocal or Ins voice. [maker]

## Recipes
- song, instrumental, fast (Plan off): model.yaml.

## Sources
- [maker] the official prompt guide, https://github.com/multimodal-art-projection/YuE/blob/main/docs/generation.md;
  covers, https://github.com/multimodal-art-projection/YuE/blob/main/docs/covers.md; editing,
  https://github.com/multimodal-art-projection/YuE/blob/main/docs/editing.md;
  the skill, https://github.com/multimodal-art-projection/YuE/blob/main/skills/yue2-music/SKILL.md and
  https://github.com/multimodal-art-projection/YuE/blob/main/skills/yue2-music/references/generation-and-covers.md;
  instrumentals, https://github.com/multimodal-art-projection/YuE/blob/main/skills/yue2-music/instrumental/SKILL.md;
  the model card, https://huggingface.co/m-a-p/YuE2-3B.
- [pack] this pack and its measured runs (GOTCHAS.md; plan 69).
