# FixList

What to fix on a board (Magic, MagicBoard frames 11 and 5b): one warning icon at the board's bottom left, in a fixed slot under the lane heads (left of "+ Lane"), so its showing or going moves nothing. It replaces the full-width warning bars, which pushed the board down.

- The icon (`fixb`): 34×30, `radius-field`, `s4` (`s5` while open), a 16px lucide `triangle-alert` and a 1px inset ring. Amber `#e8c468` while all is out of date or doesn't fit; coral `#ff8a80` (`fixb bad`) once any block failed. Hidden when there is nothing to fix.
- Its count (`fixc`): a 16px pill at the top right, the ring colour with `#111` text, the number of rows.
- It is a button with `aria-haspopup="dialog"`, `aria-expanded`, an `aria-label` "3 blocks to fix: 1 failed · 2 out of date" and that reason as its tooltip.
- The list is a `pop` opening upward (`top span-right`, 6px), 420px wide at most, labelled "Blocks to fix" with the reason beside it; rows scroll past about eight (60vh, 400px at most). Escape or a press outside closes it.
- A row (`fixr`, focusable, `s3` on hover or focus): the block's thumbnail (`fixt`, 40×26, the take's art, else its kind badge), its name over why ("failed: out of memory" in coral, "out of date" or "doesn't fit: runs 3 s past Shot 1" in amber), then its keys as small chips (28px): Retry and Open (failed); Run and Pin newest / Unpin / Pin take (out of date); Speed up, Trim, Unlink, Keep (doesn't fit). The name selects the block and scrolls to it; a right-click gives the block's own menu (ContextMenu, `blockMenu`).
- The foot: "Run all (n)" (`chip on`) runs every failed or out-of-date block.
- The block itself keeps its status badge ("Failed", "Out of date", "Doesn't fit").

- A crossfade that dips (API 1.106, AudioFades frame 2): its row reads "made before the crossfade: it dips instead" in amber with Run again and Keep dip; the count includes it ("1 dip").
- A shot made at another size or fps (MagicCanvas frame 3b, plan 43): a neutral row, "made at 848 × 480 · 24 fps" in `t2`, with Run; the foot reads "Run again at the new size" (`chip on`, or a plain chip beside "Run all (n)"). These rows are not counted in the amber warning count: with only them, the icon is grey (`t2`, a `ln` ring, its count a `s3` pill with `t1b` text) and its label reads "Blocks to fix: 4 at another size". Above the run limit Run and the foot ask first: a small ask above the foot, "Run 4 shots again?", "4 shots, about 14 min, over your 10 min limit.", Cancel and Run 4. With other rows too, the label adds it after the count's reasons ("1 block to fix: 1 out of date · 4 at another size").
- A fill block outside 0.25-4× (API 1.113): an amber row "needs 4.4× to fill; it plays at 4× and stops." with Trim / hold and Open; counted in the warning ("1 outside 0.25-4×").

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignMagicDeep MD16: the board's fix list opens from a "⚠ N" chip in the header (`warn`), not a corner icon.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- As built the list opens from "To fix ⚠ N" at the right of Magic's tool row (MagicHeader), in groups, each row with its Run and ⋯.

### Off (alpha.14 row 5, plan 70; RedesignMagicDeep MD16)

- A block whose model is off keeps it: a neutral group "Off · n" after Out of date, each row's name over "<Title> off", its key **Turn on** (turns the model on; the row then moves to its real state) and ⋯. Counted in the header's "To fix" total; Run all leaves these rows out. The block's model chip greys (55%) with an Off tag; Model › lists only on models and its own, ticked and greyed "Off".
