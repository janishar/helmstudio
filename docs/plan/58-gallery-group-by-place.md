# 58 · Gallery: Group by place

Owner, 2026-12-02, on the Gallery full of "The Keeper and the Seal" cards: "i want to group them if names matches all
the keeper and the seal in one stack", then "plan first group be name similarity?" and, to grouping by place rather
than by similar names, "another option group". Status: **planned**; the board first, for the owner's OK.

## Why place, not name similarity

Every take already has its place (plan 49: the board, Create session or batch it came from; line 2 of a card). Grouping
by it is exact. Name similarity guesses: it merges takes that only sound alike ("Mara street" from two projects) and
splits ones that belong together (titles are cut prompts; a timeline export, a sound and a music cue start differently).

## The idea

The Gallery's stack button becomes a three-way choice, remembered per viewer like Stack today:

| Choice | Grid |
|---|---|
| Off | every take (today's off) |
| Stack | versions of one thing as one card (today's, row 39: per board block and panel) |
| **Group** | one card per place: its newest picture as the cover, `×N`, the place's name; uploads (no place) stay single |

- Opening a group card shows that place's takes with Stack on (its blocks' stacks), a `← All` back link and the
  place's name in the header; Back in the browser closes it (as an opened stack does).
- The All / Images / Video / Audio tabs and Filter apply inside: a group counts and covers only what matches.
- A group card's right-click (shared menu, CLAUDE.md "Right-click menus"): Open (the board, session or batch),
  Only this place (the existing filter), Select all, Delete all… (confirm, as Delete does for a stack).
- Assistant and helm mcp: `search_takes` takes `group: place` and returns one row per place (id, title, kind, count,
  cover take); `place` already filters to one.

## Work

1. **Board** (first; owner's OK before code): Gallery2 gains frames for the three-way choice, a Group grid, an opened
   group, the group card's menu. Fewest words; real pictures from this board.
2. **Contract:** `GET /v1/studio/takes?group=place` → `TakeGroup {place, count, cover}` rows (paged, newest first);
   README; fixtures; `make contracts-check`. No migration: place is already a join.
3. **Studio:** the grouped query (one GROUP BY on the place join, owner-scoped), tests.
4. **Web:** the choice, the group card (two offset edges as a stack, the place name), the opened group, the menu.
5. **Assistant and helm mcp:** `search_takes` `group`.
6. **Design system:** the Gallery entry (Group) and the menu row.
7. **Gates:** studio, web, pipelines, cli `make test lint`; `make contracts-check`; the touched contract tests; a
   release row on the current alpha.
