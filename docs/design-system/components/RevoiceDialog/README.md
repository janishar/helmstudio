# RevoiceDialog

Built for the Gallery (alpha.9 row 26, plan 47 phase 1, API 1.122; docs/mock/Revoice.dc.html frames 1 to 3 and 5;
web_service/components/gallery/revoice.tsx): opened by Revoice… on a Gallery video or audio take. Built for Magic and
the Timeline in phase 2 (API 1.123): a Magic shot's Sound › Revoice… opens it on the shot's shown take (the head reads
"<board> · <shot> · 5.2 s"; the scan asks with `board_id` and `block`, so each speaker is labelled with its guessed
asset and starts on that asset's voice, kind word "character"; the voice list has a Characters head first with the
board's characters' voices, then Library voices; Run posts the board run and the take joins the block); a Timeline V1
clip's Revoice… opens it on the clip's take ("Timeline · Shot 2"), and the new take's toast says "Revoiced · Shot 2"
with **Use on clip** (the replace edit; never a silent replace). Show in Gallery shows only in the Gallery. The classes
are in `bundle.css` and the app's `globals.css` (Revoice block, the same rules).

As built in phase 2: a speaker's strip is edited by hand (`rvs ed`, a crosshair): drag on it to draw a span (drawn as
`sp dr`, 55 % with a `t1` ring, while dragging; it joins the spans it touches), and each span has two edge handles
`eg` (8px, a 2px `t1` bar on hover or focus; drag, or arrow keys 0.1 s, Shift 1 s) held between its neighbours; the
row's seconds follow, and that speaker's `spans` are sent. **More** (a plain chip at the foot's left) opens `rvmore`
(an `s3` panel): "Speakers" and a `seg` Auto, 1 to 8, "wrong count? find them again": a pick scans again with
`max_speakers` and the picks start over. A guessed voice with no clip rings the pick `bad`, says why under the row
(`rvbad`, coral 12px) and greys Run "Pip needs a voice with a clip".

As built in phase 1: the Voice pick and Give to open the shared right-click menu (ContextMenu; the Voice pick with find
since alpha.9 row 32: "Search voices" on top, the voices in a list about 8 rows high that scrolls; Characters first, a
character's voice with no clip kept greyed with its reason on hover, then Library voices with a clip only (others left
out); each row the name and its clip's length ("5.4 s", "no clip"); then Any take… and Keep as is, the current one
ticked) in place of the drawn `rvlist` with orbs; Any take… opens the Gallery picker (audio takes and
videos with sound), then a trim under the row (RangeBar, at most 30 s); the clone tick is a checkbox in `rvcon`; the
scrub is the one slider (Range); Other sound is a row per span with a line over them ("1 sound not found as speech · kept
as it is"); the result's sync line is the report's ("Timing exact · voice match 0.71", the mean, then its notes).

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
- **The voice list** (`rvlist`, 290px, the menu look): "Search voices" (SearchField) on top; heads Characters, Library
  voices in a list about 8 rows high (`rvsc`, scrolls); each voice with its orb (`mo`) and its clip's length "6.6 s";
  voices with no clip left out (a character's own kept, greyed); then Any take… and Keep as is.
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
- **The Revoiced mark** (`rvtag`, an `a2` tinted pill with the glyph) on a Gallery tile (built: before the tile's
  facts line, a take whose `made_with.workflow_id` is `revoice`, `revoice-audio`, `echo-revoice` or
  `echo-revoice-audio`) and a Magic block's take (built in phase 2: the glyph alone in the block's head, titled
  "Revoiced", when its shown take's run has `revoice_of` or a revoice workflow); the Timeline toast leads with it too.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTakeDialogs G16: 1040 × 760; the consent line stays one plain sentence that says the voice is cloned and you have the right to use it (open point 11 (a)).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- One 1040 dialog: the picture left, All | Dialogue | Background over the player right; a ruler in m:ss; a lane per speaker (swatch that plays its spans, name, seconds, strip, a 150 wide pick chip); one Other lane; "Both kept as is" in `warn`; the Background lane with its slider and dB.
- Speakers · Auto ▾ and the consent ("I have the right to clone this voice") in the footer. Running keeps the lanes read-only with step marks and the foot's bar ("20 s left · host", Stop, Close). The result: speakers and sync in one line, Done.
