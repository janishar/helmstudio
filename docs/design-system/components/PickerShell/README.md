# PickerShell

One shell for every picker: Looks, Elements, Voices, LoRAs, the Gallery picker, workflows, code styles (plan 62, RedesignCreateDeep CD7–CD13).

- A Modal of at most 880 × 760 that fits 1440 × 900; only the tile grid scrolls.
- Header: the title, a Seg All / Starter / Mine (Voices: tabs per engine with counts, open point 8 (a)), + New, the search field.
- Group chips under it (28px) when the set has groups.
- The grid of PickerTiles, at most 5 per row (tiles ≥ 156 px; owner, 2026-12-08: "5 items per row its cluttered other wise"); each tile's ⋯ opens its menu (Use, Edit…, Duplicate, Delete ⌫). A tile that can't be used is greyed with its reason inline under it.
- Footer (Modal `foot`): "0 / 8" picked on the left, ghost Cancel, the 40px Use key.
- New look, New element and New voice open as step 2 inside the same shell, with Back.
- Delete is Delete with Undo (Toast, 10 s); no confirm.

The consumer provides the items, the groups, the limit and the Use handler.

## As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Built on Looks and Elements (CD7, CD9), LoRAs (CD11), Voices (CD10), Add from gallery (every gallery picker) and the workflow picker (CD13).
- Header: the title, the `.seg` filter (All / Starter / Mine; LoRAs Shared / Mine), search, + New as a ghost; group chips at 28px under it.
- Footer (Modal `foot`): "n / max", Cancel, Use (LoRAs and the gallery picker: Add); no hint lines; help behind the foot's (i).
- A tile's ⋯ opens its shared menu (Use, Edit…, Duplicate, Delete ⌫), replacing ✎ and ✕. Delete with Undo (`useUndoDelete`, 10s); the Assistant's `look.delete`, `element.delete`, `lora.delete`, `voice.delete` press at once and hold the Undo.
- **Step 2** in the same dialog with Back (the list kept): the look editor is Name, Group, Images | LoRAs side by side each with +, Text (i) with Words, the problem at the footer's left; the element editor is Images | Voice (a Pick ▾ chip), Text (i).
- **Voices**: a tab per preset family with its count, then Mine (one scroll; the family that fits first; one that does not says "None fit X" once, each voice greyed with why). + New opens New voice with Design | Clone on its title line: Design is Describe (i), Name, Line to say with ▶ Hear; Clone is Clip (i) with ↑ Upload, the consent, Name, Line to say, its status. "Voices didn't load" with Retry; Mine empty "None yet".
- **LoRAs**: an Upload tile first; an upload's percent in its picture and line; a failed one's Retry in its picture (why on hover) and ×; "No LoRAs · ↑ Upload", "No match".
- **Add from gallery**: Any · Create · Pipelines · Uploads · Starred as one seg; tile shimmers; "Didn't load" with Retry; "Nothing yet", "No match".
- Loading is tile shimmers everywhere; a failed first read is one line with Retry.
