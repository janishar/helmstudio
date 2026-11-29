# RevoiceDialog

Planned, not built (alpha.9 row 26, plan 47, API 1.121; docs/mock/Revoice.dc.html frames 1 to 6). Opened by Revoice…
on a Gallery take, a Magic shot's Sound › and a Timeline V1 clip. The classes are in `bundle.css` (Revoice block).

- **The dialog**: a Modal 640px wide; head `dh` with the revoice tile `rvi` (30px, the `a1` → `a2` gradient, the
  revoice glyph: three bars and an arrow), "Revoice" and the take's name and length in 11px mono `t2`.
- **The player** (`rvv`, `rvctl`): the take at the top with its own play, scrub and time; a `seg` "All / Dialogue /
  Background" plays the scan's stems. On the result two players sit side by side (A, B) and the `seg` reads "Hear A /
  Hear B" (sound only; the picture plays in step).
- **A speaker row** (`rvrow`, `--c` the speaker's colour): play button `rvplay` (28px round in `--c`), name and
  seconds (`rvn`), the time strip `rvs` (22px, `s1`, spans `sp` in `--c` placed on the take's length), and the Voice
  pick `rvp` (34px, `s4`; label, a small kind word "character", "library", "take · 0.4 to 3.1 s"; `aria-expanded`
  rings it in `a2`; `bad` rings it in coral). A ruler `rvrul` (seconds, 10px mono) sits over the first row. Speaker
  colours in order: amber `#f2b84b`, sky `#7cc7f2`, pink `#ff9ad0`, violet `#d59bf6`, then the kind colours again.
- **Other sound** (`rvrow oth`): grey `#8b958f`, a dashed `dash` ring, "kept as it is" in italic `t2` and a Give to pick.
  **Both speak** (`rvrow ovl`): its span hatched in amber `#e8c468`, kept, with the amber `warn` line under it.
- **The voice list** (`rvlist`, 290px, the menu look): heads Characters, Library voices; each voice with its orb (`mo`)
  and "designed · 6.6 s clip"; a starter voice greyed "starter · no clip"; then Any take… and Keep as is.
- **The clone tick** (`rvcon`, a `tog` and its line "I have the right to use this voice") shows when a target is a take.
- **Background** (`rvbg`): the measured level in mono `t2` ("−62 dB · almost none") and a slider −24 to +6 dB in `a1`.
- **Foot**: More (ghost), the reason in amber `why` when Run is greyed ("Nothing to change", "Tick the voice right
  first", "Pip needs a voice with a clip"), the estimate (`est`), Cancel, Run (`key sm`).
- **Finding speakers** (`rvwait` with the spinner `rvspin`, then two skeleton rows `sk-ln`); **running** (`rvsteps`: a
  row per step, done `rvok` tick in `a1`, running ringed in `a2` with a small spinner, waiting outlined), a 6px `pg`
  bar, "about 8 s left · mac-studio", Stop and Close.
- **The result**: `rvsum` (the `a1` tint, a big tick, "Timing exact · picture untouched"), a `nr` per speaker with its
  swatch `rvsw` ("Tom → Tom's voice"), Revoice again, Show in Gallery, Keep (`key sm`).
- **No speech** (`rvnone`): a mic glyph, "No speech found in this take" and why.
- **The Revoiced mark** (`rvtag`, an `a2` tinted pill with the glyph) on a Gallery tile and a Magic block's take.
