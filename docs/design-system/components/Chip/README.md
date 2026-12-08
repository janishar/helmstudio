# Chip

A chip is a short setting or action: 36px tall, 13px/500 text, `space-chip-x` side padding and `space-chip-gap` between icon and label.

- Plain (`chip`): pill, `s3`. Used for small actions ("Retry", "Undo", "Done") and as the base of every other chip.
- Composer chip (`chip sq bevel`): `radius-field` corners, `s4`; `s5` while its popup is open (`aria-expanded`). Its text is the value alone ("16:9", "5 s", "Seed 42"), never "Aspect: 16:9".
- Warned (`chip warn`): a choice that cannot run now (Run on a machine that went offline): `bad` text and 1px ring on a 10% `bad` tint over `s4`.
- All settings (`chip sq icon drawer`): opens the settings drawer; while open, `s5` with a 1px `a2` inset ring.
- Disabled: 0.55 opacity. A greyed toolbar button's tooltip says what it does, then why it is greyed: "Runs every block that isn't done · Nothing to run" (every button drawn from a menu item).
- Setting chip (`cp`, the Magic block dialog's foot, alpha.10): the setting's name (10px `t2`) over its value (mono 12px), 36px, 10px corners, `s4`; it opens its ChipPopup above it. The dialog's small actions (Pin, Compare, Turn on, Random, Detach sound, Unlink) are `chip sm`: 28px, 10px corners, `s4`, 12px; `on` (Pinned) a 1.5px `a1` ring on an `a1` tint.
- Auto (`chip sq bevel` with a 14px cpu glyph): where a run goes; "Run on: Auto picks a free machine" on hover.
- A chip the picked model cannot use stays in place, greyed (`aria-disabled="true"`, 0.45, not-allowed), with "Not on <model>" in its `title` ("Not on MiniMax Music 3"). It is not removed, so the row never jumps when the model changes. The group chip "90 BPM · A minor" opens TempoKey.

The consumer provides the value text, `aria-expanded` when it opens something, and an `aria-label` when it is icon only.
- A key's estimate is its short suffix, not a loose label beside it: "Run board · ≈ 1:35" (the suffix in mono `t2` after a dot), the words in its tooltip ("About 1 min 35 s on mac, from your own recent runs of these models"); with no estimate, just "Run board".

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- Two heights only: 36 (`chip`) and 28 (`chip sm`, 12px text, 10px sides).
- States as the Button table: hover `s4`, press `s5`, open (`aria-expanded`) `s5` with a 1px `ln` ring.
- **The inverted chip is retired**: a pressed filter (`aria-pressed`) is `s5` with a 1px `ln` ring, never `t1` with `p0` text. Tabs are a Seg.

## Link chip (alpha.12 row 37)

Owner, 2026-12-08: "see wherever underline replace with better ui". No link is underlined.

- **Link chip** (kit `LinkChip`, `chip h-chip-sm`; `chip link` here): a link that goes somewhere from a card, a head or a line. 28px pill, `s3`, 12px/500 `t2`, an optional 13px glyph first, a 13px `›` last; hover `s4` and `t1`; focus the 2px `a1` ring. "Turned on in Settings › Assistant ›" (Bot), a settings card head's "Plugins ›" (Puzzle), "Set in Providers ›", the composer's "Style is off · Plugins ›".
- A button that goes somewhere takes the same look (kit `LINK_CHIP`): the setting popup's "All settings ›".
- **Inline** (`lk`): inside a sentence or a tooltip a chip is too heavy: `a2`, 500, brighter on hover, no underline ("Open the batch", "Added 2 clips to Trailer · Open ›", "Set per model in Providers").
- **Leaves the app** (Terms, docs): a 13px `↗` in place of `›`; opens a new tab.
- A value that opens a popup (a LoRA's strength) is a small `s4` pill, never a dotted underline; a link-like value in an Inspector row is `t2`, `t1` on hover.
- The one underline left is not a link: an unknown mention's wavy `bad` underline (PromptBox).
