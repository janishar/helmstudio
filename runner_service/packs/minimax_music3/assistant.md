# MiniMax Music 3: notes for the Assistant

## Card
MiniMax Music 3 writes a whole song, vocals included, from a style in words and lyrics with section tags: 8B
language model, 2.4B flow-matching transformer and a vocoder, 44.1 kHz stereo, up to 5 minutes. One workflow,
MiniMax Music 3. The owner liked it best of the music models, so it is Create's default. Slow: about 5 s of work per
second of song on a Mac (30 s in about 2:30), about 27 GB. Pick ACE-Step instead for quick drafts, BPM or key, a
reference song, or Repaint, Cover and Extend, which this model cannot do.

## Good at
- Full songs with sung lyrics that follow the [verse] / [chorus] structure of the lyrics. [card] [pack]
- Style in plain words: genre, mood, voice, instruments, arrangement; tempo as words in the style ("100 bpm"). [pack]
- Instrumental pieces when the style says so and names the lead instrument. [pack]
- Repeats bit for bit: the same style, lyrics, Length and seed on the same machine give the same song. [pack]

## Weak at
- No BPM, key, time signature, language or reference-song fields: write BPM and key in the style instead (the
  maker's own example: "BPM: 96. Key: C major."). [card] [pack]
- Tags and style steer, they do not guarantee: tempo, key, instruments, words and structure may not all match.
  [card]
- No editing: Repaint, Cover and Extend on a MiniMax take run on ACE-Step. [pack]
- Slow (about 5x real time) and heavy (about 27 GB); a 5-minute song takes about 25 minutes. [pack]
- Length is an upper bound: the model may end a song earlier (a 30 s instrumental cue stopped at 22 s; two
  300 s songs of about 400 and 450 lyric words ended at 3:49 and 4:27). [pack]
- Owner's takes: the samples were listened to ("minimax i liked the best"); no per-take notes yet.

## Modes and tasks
- **MiniMax Music 3** (`minimax-music3`): style (the prompt) + lyrics -> one song. Text to music only. [pack]

## Settings that matter
- **Lyrics** `lm.lyrics`: the words to sing, up to 4000 characters. Put each section tag on its own line; text
  after a tag on the same line is dropped. The maker's tags: [Intro], [Verse], [Pre-Chorus], [Chorus],
  [Post-Chorus], [Bridge], [Instrumental], [Solo], [Outro]; its own example also uses free hints such as
  [interlude] or [bass-quartet-rumbles-in]. [card] [pack]
- **Instrumental** `lm.instrumental`: no vocals. The pack adds "Instrumental, no vocals." to the style and sings only
  [instrumental]; empty lyrics do the same. Name the lead instrument in the style. [pack]
- **Length** `lm.seconds`: 10-300 s, or 0 = Auto (up to 5 minutes, the model ends it). Time grows with it, about
  5 s of work per second; start with 30 s to try a style. [pack]
- **Seed** `seed.seed`: -1 picks a new one; keep a liked take's seed to remake it exactly. [pack]

## Prompt style
- The prompt is the style, never the lyrics. A short line works ("warm indie pop, acoustic guitar, female vocal,
  100 bpm"); for more control the maker recommends a structured caption in three parts: [card] [maker]
  - Global Metadata: genre and subgenre, BPM, key and scale, the emotional arc, the scene, the production sound.
  - Vocal Details: gender, timbre, register, delivery, harmonies or backing vocals, vocal effects.
  - Arrangement: lead and second instruments, what enters, changes or leaves in each section, groove, bass,
    drums, textures, space.
  The maker's own example: "Genre: acoustic pop. BPM: 96. Key: C major. Warm and intimate, building gently into
  the chorus. Vocals: soft female lead, close and breathy, light stacked harmonies in the chorus. Arrangement:
  fingerpicked guitar and soft piano; brushed drums and upright bass enter in the chorus." [card]
- The maker's caption rewriter writes it in English, about 250-450 words, as a section-by-section timeline. It
  gives an exact BPM or key only when asked or clearly fitting (else a range or "mid-tempo"), never invents a
  vocal gender, keeps an instrumental instrumental, and never puts lyric lines, a title or a singer's name in it.
  [maker]
- Section hints in the lyrics ([Chorus], [Solo]) and the Arrangement part should tell the same story. [maker]
- The maker's own caption fields (its rewriter's templates), in this order: [maker]
  - Global Metadata: "Basic Attributes: bpm is 120. key is E, and scale is minor." then the genre, the time
    signature; "Sonics & Production Profile": the mix, space, loudness.
  - Vocal Details: "Vocal Gender & Timbre: Singer A (Male)." with the timbre; "Vocal Style"; "Harmony/Backing
    Vocals"; "Vocal FX".
  - Arrangement: "Instrument Lifecycle Description (Primary/Secondary Layering)"; "Emotional Progression";
    "Section Timeline": one line per lyric tag, in the lyrics' order and count (Verse 1, Verse 2, ...).
- Keep one voice: name it "Singer A (Male)" (or Female) and repeat that label in every sung line of the timeline
  with one of two fixed phrases (e.g. "quiet chest voice", "belted tenor"); backing vocals as "self-harmonies of
  Singer A (Male) only". A quiet section with no gender named is where a second voice slips in (a 5-minute take
  drifted to a female voice there). [maker] [pack]
- Say what is there, never "no X": the maker's templates use no negatives (only the pack's "Instrumental, no
  vocals."); "no female vocals" puts the word in front of the model. "Ends abruptly on a final hit" over "no
  fade". [maker] [pack]
- Longer than 5 minutes: make parts and join them in the Mixer. Every part gets the same Global Metadata, Vocal
  Details and instrument lines word for word and the same seed; only Emotional Progression and the timeline
  change. The first part ends abruptly at full volume, the next opens at full volume, then the quiet verse. Try
  30 s of each part first (same seed) and listen that the voices match. [pack]
- Lyrics separately, one line per sung line, with section tags on their own lines. [card] [pack]
- For an instrumental, say so and what carries the melody: "strings carry the melody, then piano". [maker] [pack]
- The style text is cut at 5,000 tokens. [card]

## Sources
- [card] the model card, https://huggingface.co/MiniMaxAI/MiniMax-Music3 (Fine-Grained Music Control, Prompt
  Enhancement, Limitations, scripts/end_to_end/minimax_ttm_test.py).
- [maker] the maker's caption rewriter skill,
  https://github.com/MiniMax-AI/MiniMax-Music3/blob/main/skills/music-caption-rewriter/SKILL.md. [pack] this pack and its measured runs
  (GOTCHAS.md, ~/GenAI/model-samples/minimax-music3/results.md).
