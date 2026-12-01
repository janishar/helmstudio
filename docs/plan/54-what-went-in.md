# 54 · What went in

Owner, 2026-12-01, on a panel: "how to see what went into generation images, prompt etc?", then "yes plan it after
freeform". Build after plan 52 (Freeform), before plan 53 (owner: "what went in first"). Status: **built** (alpha.10 row 36): `made_with.sent` (studio derives each input's tag; a Magic sheet cell's name is
kept on the panel run), the agent view's `reads` refs carry their `take_id`; the web's Inputs row and What went in (a
Magic panel or shot opens a small dialog: its take's Made with, or with no take Model reads).

## Today

- The Gallery's Made with shows the prompt sent (a click shows it whole), plus the model, size, seed and render time.
- The input pictures, their order, their tags and a sheet's cut cell are kept on the take (MadeWith `inputs`, the
  resolved reference rows with their `crop`), but nothing shows them.
- The Assistant can read a block's `reads` (agent view).

## The change

1. **Inputs in Made with** (Gallery take panel, and wherever Made with shows): a row of small pictures, in the order
   sent, each with its tag (`<image3>`, `<Picture 2>`) and, when cut, its cell ("Nia · back view"); a click opens the
   picture (the cut shown as a box on the sheet). Video and audio inputs are shown as their thumbnail and length.
   First and last frame inputs are labelled so.
2. **"What went in"** in the shared right-click menu of a take, a panel and a shot: it opens the take's panel at Made
   with, or for a block with no take yet, its `reads` (the prompt and pictures it would send).
3. **Fewest words**: labels only; the prompt stays three lines until clicked.

## Work

- Contract: check that MadeWith `inputs` carries each row's crop and tag in a form the web can read. If the tag is not
  stored, derive it from the pack's `mention` (no new field when it can be derived); a block's `reads` already crosses
  for the Assistant. Expose it to the web if needed (contract first, `make contracts-check`).
- Web: the Inputs row, the menu item, tests.
- Board and design system: a Made with frame with Inputs (docs/mock Gallery2 or Preproduction), the ContextMenu row,
  previews.
- Assistant and helm mcp: get_take already returns Made with; check that the inputs read well there.
- Gates: web `make test`, studio if touched, the touched contract tests. A release row.
