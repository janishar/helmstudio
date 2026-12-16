# ChipPopup

A composer chip that opens its one setting in a popup under it (Create, alpha.5 item 10): the chip shows the value, the popup changes it.

- The chip is `chip sq bevel` with `aria-haspopup="dialog"`; `s5` while open.
- The popup is a `pop` (`s2`, `radius-pop` with a `radius-pop-tail` bottom-left, 14px padding, `shadow-pop`), anchored `bottom span-right` 6px under the chip; on a narrow window it flips or centres and scrolls. Rows inside sit `space-popup-gap` apart.
- Its last row can be the "All settings" link chip (`hs-link`, › last), which closes the popup and opens the settings drawer.
- Escape or a press outside closes it; Escape puts focus back on the chip.

The consumer provides the chip's value text, the popup's `aria-label` (the setting's name) and its controls (choices, a slider, a field).

**Setting chip** (the Magic block dialog's foot, alpha.10, plan 53; web `ChipPop` in components/magic/request.tsx): the chip (`cp`, 36px, 10px corners, `s4`) shows the setting's name (10px/500 `t2`) over its value (mono 12px `t1`: "Seed" over "42 · 1"); `s5` with a 1px `a2` inset ring while open (`aria-expanded`). A setting the model can't fill is 0.5 (`off`), its reason as the chip's title and on top of the popup, the controls disabled. The popup (`pop cpop`: 12px padding, 16px corners with a 6px tail, rows 10px apart, 13px) opens above the chip (`top span-right`, 6px gap), its width suited to its controls (180–340px). It is a native popover (`popover="auto"`, opened by `popovertarget`): Esc closes it before the dialog under it and puts the focus back on the chip; a press outside closes it. The top bar's tie chip opens the same popup under it.

A confirm the user just asked for from a toolbar key (Magic's "Run the board?" above the limit, "Stop 3 runs?") is the same `pop`, opened at once under its own key (`bottom span-left`) as an `alertdialog`: a bold question, one line of why, then the keys right-aligned (Cancel / Not now, then the act as `chip on`, focused). Escape or a press outside is Cancel. It never shows as a bar that pushes the page.

**Size popup, large and wide** (plan 77 advanced, board IdeogramAdvanced A6; **built 2026-12-11**, web
`CanvasPicker` with `LARGE_CANVAS`): for a model that offers it (Ideogram 4.6), the Size popup's aspect row grows to Auto · 1:1 · 3:2 · 2:3 ·
16:9 · 9:16 · 21:9 · 4:1 · 6:1 and a second `seg` of tiers 1K · 2K · 4K · 8K (K = the long side; 8K only from 4:1,
greyed with its reason otherwise). Under them the size in mono ("4096 × 2304") and the range "256–8192 · step 16"
(`t2`); typed sizes past the rules show the reason in `bad` ("Over 4096 × 4096", "Past 6:1"). The chip reads
"16:9 · 4K".

**Popups under the foot** (plan 83, Hosts A2, built): when a dialog's foot chips sit under its fields (Add a machine's
Link and Machine), their popups open **under** the chip (`bottom span-right`, outside the dialog), so they never cover a
field. Rows are `hopt`: a tick, the name, an optional mono `t2` line under it (Direct's link address), or greyed with
its reason at the right ("No link set"). Picking a row closes the popup.

**Link popup** (Hosts header, A10, built): `chip sm` "Link: off" / "Link: <address>" opens a 340px popup under it
(`bottom span-left`): Address (mono, "tailnet name or LAN IP"), "4443 NATS · TLS" and "8334 Storage · TLS" (mono 12
`t2`). In the Mac app (`helmDesktop.setLink`): a `warn` line "Restarts Kong and storage", Turn off (ghost, when set) and
Save (key). A compose stack: the command block `make up STACK_LINK=<address>` with Copy, and Turn off (clears the
field).
