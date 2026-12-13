# LyricsBox

The Lyrics box under Music's style prompt, with section tag chips that insert at the caret and an Instrumental switch.

- Box `lyr`: `s1`, 1px `s4` border, `radius-field`, 8px 10px padding, parts 6px apart.
- Bar `lyr-bar`: the `heading` "Lyrics", then one tag chip `tg` per section the model knows ([verse], [chorus], [bridge], [intro], [outro]): 26px, 1px dashed `dash`, 7px corners, `mono` 11px `t2`. A click inserts the tag at the caret.
- Instrumental: 13px `t2` and a `sw a2` switch at the end of the bar. On hides the lyrics text and greys the Language chip.
- Text `lyr-text`: 14/21 `t1`; a tag line reads `lyr-tag` (`mono` 12px `a2`).
- The text keeps 6 lines (126px) and takes twice the style's share of the composer's free height (never its text's: owner, 2026-11-27), and scrolls; in a short window it gives way to the stage down to 2 lines (42px), (the box 92px), so an audio stage keeps its 300px; shorter still, the composer scrolls in itself (alpha.12 row 43); the tag colours scroll with it. The Expand button (the prompt's: 28px `s3` square, top right, shown while the words overflow or on focus) opens them in the big editor dialog, titled "Lyrics" (owner, 2026-11-27).

The consumer provides the tags (from the model's `tags`), the text and the Instrumental state. Not every model has tags: no tags, no chips.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignCreateDeep CD3: the music composer's lyrics and tags.

- 2026-12-09 (CD3b): the style field in Text uses the same body type and the same Expand editor, titled "Style" (PromptBox).

## Counter with a cap (plan 69, built in phase 7)

Board: CreateMusicSound 8, 8c, 8d. For a model with a lyrics cap (YuE2: 4,000 characters, owner 2026-12-09 "use maximum limits as tested"; Length caps it, plan 75).

- Counter `lyr-ct` under the text, right-aligned: `mono` 12px `t2`, "3,812 / 4,000" (thousands comma), `aria-live`.
- From 3,900 (cap − 100): `warn`, weight 600. At the cap typing stops (a hard cap, no error line).
- Instrumental on: text and counter go, the box shows "Instrumental" in `t2`. Greyed (opacity .45) when the model's
  mode can't make one (YuE2 Plan Off), "Needs a plan" on hover.
- No cap from the model: no counter.

- Built: LyricsBox `max` (the param's cap; from `max` alone, no studio flag) sets the textarea `maxLength` and the counter. A value chip that is an enum reads "Plan: Full" on a song (label, colon, value).

## Shared cap (plan 81, ACE Music)

AceMusic AM1, AM1d. ACE Music caps description + lyrics together at 4,096: the counter counts both ("1,543 / 4,096", `title` "Description + lyrics"). Tags [Verse] [Pre-Chorus] [Chorus] [Bridge] [Outro]. Over the cap (pasted text): counter and the line "Description + lyrics over 4,096" in `bad`, Generate greyed with that reason; no hard stop (either field can be cut). Built: the counter is `warn` in the last 100, `bad` over; the reason sits in
Generate's slot (`gen-why`), not under the box.
