# Button

Every press in helmstudio is one of six kinds: the key, a chip, an action, a ghost, an icon button or a text link.

- **Key** (`key`): the one primary action on a screen, Generate. Fill `a1`, label `on1` in `key-label` (Bricolage Grotesque 700, 0.04em), gloss on top, `shadow-key`, corners `radius-key` with a `radius-key-tail` bottom-left, `size-key` tall with 24px side padding. A video or audio workflow's key is the second accent: fill `a2`, label `on2`. Disabled at 0.55 opacity, and its label says why in two or three words ("Write a prompt", "Pick a voice", "Not downloaded", "2 problems"); a second mono line can say what to fix ("Fix line 2 first"). Busy: "Sending…". With runs going it reads "Add to queue". Magic's Run board is a chip whose estimate is a mono suffix, "Run board · ≈ 1:35", the words in its tooltip (Chip); Play sits beside it and turns into Pause. Magic's header key is Export (a Download glyph, "MP4 · new sequence" under it; while it works "Exporting…" over the step: sending, baking 1/2, frame n / total; a toast ends it).
- **Chip** (`chip bevel`): a secondary action ("Retry", "Undo"), 13px/500, `s3`, pill. See Chip.
- **Action** (`act`): a take action in a side panel, 40px, `s3`, `radius-field`, `shadow-bevel`, left aligned.
- **Ghost**: a dialog footer's quiet press, 36px, transparent, 13px/500 `t2`, `radius-field`: Cancel beside the key. Greyed at 0.5 with why as its hover reason ("The Gallery is in studio").
- **Icon button**: Magic's Send to Timeline (36px square beside the Export key, both the header chips' height (owner, 2026-12-07: "make button size timeline and export smaller"), the Timeline rail's Clapperboard glyph at 18px, tooltip "Send to Timeline", or "Open in Timeline · <send>" when the board is unchanged since that send, and a click opens it), Magic's Undo and Redo (square header chips, 36px, the Undo2 / Redo2 glyph, the name in aria-label and the shortcut in the tooltip), the composer's square chips (`chip sq icon`: 36px, `s4`, `radius-field`), the modal's close (`hs-x`, 28px, transparent, `s3` on hover) and back (`hs-back`, 32px, `s3`, `t2` glyph). Always give an `aria-label`; the glyph is a 14 or 16px lucide icon.
- **Link chip** (`hs-link` on a button, kit `LINK_CHIP`): "All settings ›" under a chip's popup; never underlined. See Chip › Link chip.

The consumer provides the label (shortest words that say it, no repeated context), the disabled reason, and for icon buttons the accessible name. One key per screen; never two accents side by side.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

Every press is one of five kinds, each with four states drawn on RedesignShell 3.2 (rest, hover, press, open = `aria-expanded="true"`):

| Kind | Class | Rest | Hover | Press | Open |
|---|---|---|---|---|---|
| Primary (key) | `key`, `key sm` (40px) | `a1`, gloss, `shadow-key` | brighter, lifts 1px | sinks 2px, inner shadow | as press |
| Chip | `chip bevel` | `s3`, pill, bevel | `s4` | `s5`, sinks 1px | `s5` with a 1px `ln` ring |
| Ghost | `ghost` | transparent, `t2`, pill | `s3`, `t1` | `s4`, sinks 1px | `s4` |
| Dashed | `dashed` | 1px dashed `dash`, `radius-field` | `s3` | `s4` | solid `ln` border |
| Danger | `danger` | `bad` text on 12% `bad` over `s3`, pill | 20% | 28% | 28% with a 45% `bad` ring |

- The 40px key (`size-key-sm`) is the dialog footer's and the PageHeader's primary; the 56px two-line key stays Generate's.
- Every ad-hoc Delete button becomes `danger`; "Use in…" and "+ Add" become `dashed`; Cancel is `ghost`.
- States ease over 120ms (reduced motion: none). Disabled: key 0.55, others 0.5, with the reason in a visible line or the label.
