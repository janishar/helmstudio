# Stems: notes for the Assistant

## Card
Split stems cuts an audio take (a song) into its parts, each a new music take titled `<song> · <Stem>` and tied to
the song: htdemucs (the default) makes vocals, drums, bass and other; BS-Roformer-SW also guitar and piano, cleaner,
once the user has downloaded it in Models. Call split_stems with the take, await the run, then create_mix with its
takes (a track per stem, each tagged with its stem) or add them to a mix with edit_mix. Up to 600 s a take.

## Good at
- Vocals against the band: both models; BS-Roformer-SW is about 3 dB cleaner on vocals (MVSEP: 11.3 against 8.1 dB
  SDR). [maker]
- Drums and bass: BS-Roformer-SW 14.1 and 14.6 dB SDR. [maker]

## Weak at
- Guitar and piano are the hardest stems (BS-Roformer-SW 9.1 and 7.8 dB SDR); htdemucs leaves them in other. [maker]
- Not measured on this pack yet: time and memory per minute of song. [pack]

## Settings
- model: `htdemucs` (default, 4 stems) or `bs-roformer-sw` (6 stems; "not on this Mac" until downloaded).
