# PickerShell

One shell for every picker: Looks, Elements, Voices, LoRAs, the Gallery picker, workflows, code styles (plan 62, RedesignCreateDeep CD7–CD13).

- A Modal of at most 880 × 760 that fits 1440 × 900; only the tile grid scrolls.
- Header: the title, a Seg All / Starter / Mine (Voices: tabs per engine with counts, open point 8 (a)), + New, the search field.
- Group chips under it (28px) when the set has groups.
- The grid of PickerTiles; each tile's ⋯ opens its menu (Use, Edit…, Duplicate, Delete ⌫). A tile that can't be used is greyed with its reason inline under it.
- Footer (Modal `foot`): "0 / 8" picked on the left, ghost Cancel, the 40px Use key.
- New look, New element and New voice open as step 2 inside the same shell, with Back.
- Delete is Delete with Undo (Toast, 10 s); no confirm.

The consumer provides the items, the groups, the limit and the Use handler.
