# 52 · Freeform assets

Owner, 2026-12-01: "how about adding a free kind, which allows to generate it freely, i can use it to character, prop,
place, or anything else", then "yes plan it after angle pick and name it freeform". Build after the panel angle pick
(alpha.10, panels pick the sheet cell from their words) lands. Status: **planned**, decisions taken (below), not built.

## The idea

A fourth asset kind, **Freeform**, beside Character, Prop and Place. There's no fixed sheet: you write what it looks
like and it draws exactly that. Use it for things the three sheets don't fit, such as a creature, a vehicle, a crowd,
a sign or an effect, or when you want your own pictures of a character, prop or place. One example is a place's wide
and reverse views as separate 2K pictures instead of cells of a sheet.

## What it does

| | Character / Prop / Place | Freeform |
|---|---|---|
| New asset | kind, name, handle | the same, plus a prompt box (what it looks like) |
| First picture | the kind's sheet, 2K | one picture from its own prompt, at the size picked (default 2K, the board's shape) |
| More pictures | Make views (named angles) | Add picture: its own prompt and size each time, or upload / pick from the gallery |
| In panels and shots | a sheet goes as one cell (angle pick) | each picture goes in whole: "<image2> is @dragon." (role_view) |
| Which picture a panel sends | the cell its words pick | the first; a picture named for the panel's words when one is ("Reverse", "Back") |
| Voice | Character only | none |
| Look | its sheet takes the Look's words | its pictures take the Look's words like a named view (Board · Own · Off as the asset's runs today) |

## Work

1. **Contract** (first): the asset `kind` enum gets `freeform` (openapi.yaml, messages if the kind crosses them,
   contracts/README.md "Magic: sheets and the Look book"); Make views on a freeform asset takes a `prompt` per
   picture and an optional size; fixtures. `make contracts-check`.
2. **Studio:** freeform is accepted wherever a kind is checked (breakdown, panelCast: it's cast when its words name it,
   like a prop); viewBlocks draws its own prompt (no sheetWords, no sheet cell), default 2K in the board's shape; its
   pictures go in whole with the pack's role_view wording; a named picture is picked by the panel's words, with the
   same word table as the angle pick.
3. **Web:** a fourth tab in New asset ("Freeform") with a prompt box; the asset dialog's Add picture (prompt, size);
   the Assets row badge; the right-click menu (same rows as other assets); fewest words.
4. **Assistant and helm mcp:** the skill's asking rules know when to pick freeform (not a person, object or place, or
   the owner asks for own pictures); make_views and edit_board take it.
5. **Boards and design system:** Preproduction / MagicReferences frames for New asset (four kinds) and a freeform
   asset opened; the design system's MagicBlockDialog and Badge.
6. **Gates:** studio and web `make test lint`, `make contracts-check`, the touched contract tests, then the full
   `make test` once at the end. A release row in the current alpha.

## Decisions to ask the owner (one by one, before building)

1. ~~The first picture's default size~~ **Decided:** 2K in the board's shape (owner: "board shape").
2. ~~Voice~~ **Decided:** no voice (owner: "no voice"); a talking creature is a Character.
3. ~~All pictures or one~~ **Decided:** only one, the one the panel's words pick, else the first (owner: "only one").
