# 56 · Compare with original

Owner, 2026-12-01, on an upscaled take: "when upscaled can i compare with orginal like it gets when created", then
"yes build it after the dialog". Build after plan 53 lands. Status: **planned**, not built.

## The change

A take made from another take (upscaled, edited, revoiced; its lineage's "Made from") gets **Compare with original**:

- **Where:** the Gallery take panel (beside Versions / Lineage), the take's right-click menu, and Magic's take menu in
  the block dialog and on the board. It's shown only when the take has an original.
- **What:** Create's A/B wipe (web_service/components/create/compare.tsx): the original and the new take side by side,
  with a slider to wipe across. Videos play in sync, muted, looped, with one play/pause; the original is scaled to the
  same frame so detail differences show. Each side is labelled (Original · 864 × 480, Upscaled · 1296 × 720).
- **Fewest words:** the labels only.

## Work

- Web: reuse compare.tsx for any two takes; the button and menu rows; tests.
- Contract: none expected (Take lineage already names the original). Check `tools/actions.json` for the menu ids
  (`take.compare_original`, `block.compare_original`) and the Assistant's menu list.
- Board and design system: a frame on Gallery2.dc.html (the button, the wipe open on an upscaled clip) and the
  ContextMenu row; previews.
- Gates: web `make test`, the touched contract tests. A release row.
