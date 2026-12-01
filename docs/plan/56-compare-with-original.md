# 56 · Take dialogs everywhere: What went in, Compare with original

Owner, 2026-12-01: on an upscaled take, "when upscaled can i compare with orginal like it gets when created" and "yes
build it after the dialog"; then "what went in and upscale compare will be avilable everywhere like in create and magic
and timeline etc?" and "why not have a sepearte componenet for these and show as doalog whereever applicable?". Build
after plan 53 lands. Status: **built** (branch feat/take-dialogs; owner: "can it be done faster as gallery already has built it": reused, no new board).

## The idea

Two shared dialogs, one component each, mounted once at the app root (a dialog host), opened from any screen that
shows a take through one shared menu helper. No screen builds its own copy.

1. **What went in** (dialog): the prompt sent (three lines, click for all), the Inputs row (plan 54's component: the
   pictures in order, tags, cut cells), the main settings (model, variant, size, seed, steps and LoRA, render time),
   Made from. For a block with no take yet it shows what it would send (the block's `reads`).
2. **Compare with original** (dialog): for a take with a "Made from" (upscaled, edited, revoiced), Create's A/B wipe:
   both sides in sync, muted, looped, one play/pause, a slider, each side labelled (Original · 864 × 480,
   Upscaled · 1296 × 720); the original scaled to the same frame.

## Where (every screen that shows a take)

| Screen | Opened from |
|---|---|
| Gallery | the take's menu and its panel (Made with keeps its Inputs row; a Compare button beside Versions) |
| Create | a take's menu on the stage and strip; Explain run links to What went in |
| Magic | a take, panel, shot or block menu (plan 54's rows open the dialog) |
| Timeline | a clip's menu and the clip inspector |
| Batches | the review screen's take menu |

One helper gives a take's rows (`take.what_went_in`, `take.compare_original`), shown only when they apply (Compare
only with an original). The Assistant and helm mcp already read the inputs (get_take); the Assistant's menu list gets
the two ids.

## Work

- Web: `components/take/what-went-in-dialog.tsx`, `components/take/compare-dialog.tsx` (built from compare.tsx's
  wipe), a dialog host and `takeActions(take)`; the five screens wire the helper; plan 54's Magic dialog becomes the
  shared one. Tests per screen.
- Contract: `tools/actions.json` gets `take.compare_original`; no API change expected.
- Board and design system: a TakeDialogs frame set (both dialogs, the menu rows on each screen) and the ContextMenu
  rows; previews.
- Gates: web `make test`, the touched contract tests, the full suite once at the end. A release row.

Known limits as built:
- Timeline: Compare shows on upscaled and revoiced clips only; a tool-edited clip has no `parents` on `TimelineTake`.
- Magic: What went in shows on any done take, as plan 54's block row does; an uploaded one shows its size only.
