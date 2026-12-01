# Revoice: notes for the Assistant

## Card
Revoice changes the voices in a video or audio take and keeps everything else: the timing to the sample (so the lips
still match), the picture as it is, the background under the new voices. First find_speakers (seconds, no card): the
speakers S1, S2, … with their spans, other sounds, where two speak at once. Then revoice with a voice per speaker: a
library voice with a clip, a voice from any take (the user's OK first), or keep. Use it when the picture is right but
a voice is wrong: never run the shot again for that. About 10 s plus 2.5 s per second of the take; up to 600 s, 8
speakers and 512 spans.

## Good at
- Two or three speakers taking turns, each a few seconds: the Lost Lamb shot (5 s, two voices) took 9.5 s to scan
  and 13 s to revoice on the M5 Pro; the timing came out exact and the picture's packets identical. [pack]
- Any language: the timbre changes, the words and their timing do not (Hindi and Hinglish found two speakers and
  kept the timing). [pack]
- A take that keeps its music or ambience: only the dialogue stem changes, the background is mixed back at its level.

## Weak at
- Two people speaking at once: those spans are kept as they are (Both speak). [pack]
- Short non-speech sounds (a laugh, a "Baa!"): often not found as speech; they keep the original voice unless given
  to a speaker (Give to ›). [pack]
- A cartoon or very high voice next to an adult's may be heard as one speaker: run find_speakers again with
  max_speakers set to the number you hear.

## Settings
- Voice per speaker: a library voice with a clip is best (its clip is 3-30 s of clean speech; Seed-VC v2 hears its first 25 s). A voice from a take
  uses its in..out part (1-30 s, clean speech, one speaker) and needs the user's OK that they may use it.
- background_db: 0 keeps the background as it was; -6 makes the voices clearer; +3 brings an ambience up.
- Keep a speaker you do not need to change: nothing of theirs is converted.
- Only the timbre changes (Seed-VC v2 with its accent and emotion step off): the new voice keeps the original
  speaker's accent, emotion and pacing. To change those, make the line again with a voice model. [maker] [pack]
- No text prompt: the voice clip is the only control. The maker takes 1-30 s of reference speech. [maker]

## Speed and memory
- Scan about 6-10 s for a short shot (about 20 s for 120 s, 160 s for 600 s), 2.6-7.1 GB; revoice 13-25 s for a
  short shot, 5-7 GB (7.0 GB on a 600 s take). The first run on a Mac also builds Revoice's own Python setup once (a few minutes). [pack]

## Pitfalls
- A video with no sound cannot be revoiced (No sound in this take).
- find_speakers answers `scanning` after 20 s on a long take: ask it again in a moment.
- Never revoice to fix the picture: it only changes the voices.

## Sources
- Plan 47 and the proof of concept (2026-11-29): htdemucs separates, DiariZen finds the speakers, Seed-VC v2 changes
  the timbre only (so the length is fixed). [pack]
- [maker] Seed-VC README, https://github.com/Plachtaa/seed-vc (reference 1-30 s; convert-style, cfg rates 0.7,
  steps 25 default, 30-50 best).
