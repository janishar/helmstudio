# 57 · Sheet layouts: Tall and Wide

Owner, 2026-12-01: "whay animals draws in human poses?" (a lamb drawn standing up), then "what is a charecter has
wings, for bird etc", "will charecter … not fit in 2k image when wings animan fullbosy is there, can we make the sheet
dynamic to slect the section of the sheet", "can be a fantasy charecter" and "yes plan it now". Build after plan 55
(faster tests). Status: **planned**, not built. Row 40 (natural standing pose) shipped first, as a stopgap.

## The idea

A character sheet has one of two layouts, picked per character:

| | **Tall** (today's) | **Wide** (new) |
|---|---|---|
| For | upright and narrow: people, elves, robots on two legs, birds standing, ghosts | wings, more than two legs, a long body: four-legged animals, centaurs, dragons, fairies and angels, mermaids, sea serpents, hydras |
| Picture | 2K square: top row four full-body views (front, left profile, right profile, back), bottom row three head close-ups | 2K square, 2 × 2: front, side, back, head close-up, each 1024 × 1024 |
| Cells (crop) | as today | front (0, 0, .5, .5), side (.5, 0, .5, .5), back (0, .5, .5, .5), close-up (.5, .5, .5, .5) |

Anything neither fits (a living cloud, a swarm, a talking teapot) is a **Freeform** asset (plan 52).

## Body wording (both layouts)

Every character sheet prompt asks for the asset's natural resting pose for its body, and the model picks the line that
fits the note:

> in its natural resting pose for its body: a person in a relaxed A-pose; a four-legged animal standing on all fours;
> a bird standing on its feet, wings folded; a swimming or floating creature as it rests in water or air, no ground
> line; a snake coiled. Wings, tails, fins and horns fully visible and uncropped in every view; wings half open in the
> back view.

## How it works

- **The choice:** a **Tall · Wide** chip by Make sheet in the asset dialog (and on New asset for a character). Default
  Tall. The Assistant sets it from the description by the rule above; the user can flip it and Make sheet again.
- **Each sheet remembers its layout** by its view name: "Turnaround" (Tall) or "Wide turnaround" (Wide). `isSheet`
  knows both; the cells, the angle pick (plan 51 row 30: words to a cell; Wide has one side view), the front-plus-view
  rule (row 30) and What went in's cell names (plan 54) all read the sheet's own layout, never the chip's current value.
- **Prompts:** the role line and sheet layout words describe the Wide grid for a Wide sheet.
- **Props and places** are unchanged.

## Work

1. Contract (first): the view name "Wide turnaround", the layout on MagicViewsCreate (`layout: tall | wide`, optional,
   default tall, character only), the asset's chosen layout if it's stored (or derive it from the newest sheet);
   README "Magic: sheets"; fixtures; `make contracts-check`.
2. Studio: sheetWords for Wide, the body wording for both; sheetCells and sheetLayout by view; the angle pick and the
   extra view for Wide; cell names; tests for both layouts.
3. Web: the Tall · Wide chip (asset dialog, New asset), fewest words; What went in shows Wide cells right.
4. Assistant and helm mcp: make_views takes `layout`; the skill's rule for picking it.
5. Board and design system: a frame with a Wide sheet (a dragon or a horse) and the chip, per the dialogs-without-
   scrolling rule; MagicBlockDialog / asset dialog entry.
6. Gates: studio, web, pipelines, cli `make test lint`; `make contracts-check`; the touched contract tests; the full
   suite once. A release row.
