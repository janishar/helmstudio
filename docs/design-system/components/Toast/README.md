# Toast

One short status after an action, from one shared `Toast` and its queue (plan 62, RedesignDialogs 4.3, AssistantGlobal G12; replaces the seven copies in Magic, Gallery and the Timeline): bottom centre of the main column, `size-toast` wide (92vw on a phone), `s3`, `radius-bubble`-like corners 12 / 6, 48px tall at the least, `role="status"`.

- A glyph first: ✓ done (`a1` disc, `on1`), ! failed (`bad` disc), a `warn` dot while working ("Exporting… · 1/2").
- The text: what happened, then the thing's name after " · " ("Deleted · Noir", "Exported · re-encode"); one line, truncated.
- At most two actions as 28px chips (Undo; Open, Show; Retry after a failure).
- A 2px `t2` timer bar along the bottom. **6 s, 10 s when it holds Undo**; hover holds it. At most two toasts stacked; a third pushes the oldest out.
- Delete with Undo (Cards 2.11, Gallery S8) hides the thing at once and sends the delete when the toast ends or the page is left.

The consumer provides the glyph, text and actions; the queue handles timing.

## Redesign (plan 62)

This page is the plan 62 Toast; the older `SavedToast` (8px `saving` dot, one toast at a time) is retired as each phase migrates its screens.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- One `Toast` in `kit.tsx` replaces seven copies (Magic undo, send and export errors, Gallery Saved as new, Timeline upscaled, revoiced, sequence size): a glyph, up to two actions, a 2px timer, 6s or 10s with Undo, hover holds, two at most, bottom centre of the page column.

### A refused press with its fix (alpha.14 row 5, plan 70; RedesignCreateDeep CD17)

- The ! glyph, "<Title> is off", one action **Turn on**: it turns the model on and does the refused press again (Retry runs, Reuse fills the form), then "✓ Turned on · <Title>". 6 s; × or the timer ends it with nothing run.
