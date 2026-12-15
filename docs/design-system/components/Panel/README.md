# Panel

The four surfaces things float on. Each has three round corners and one tight bottom-left: the organic radius.

- `panel`: `s1` with a soft top sheen, `radius-panel` / `radius-panel-tail`, `shadow-panel`. The rail, the composer's base.
- `aside`: `p0`, `radius-aside` / `radius-aside-tail`, `shadow-aside`. The side panel (Inspector, a take's panel). On a window 960px and up it sits beside the page and scrolls on its own.
- `pop`: `s2`, 14px padding, `radius-pop` / `radius-pop-tail`, `shadow-pop`. Popovers, menus, the modal.
- `set`: an inspector tile, label over value: `s2` with the sheen, 10px 12px padding, `radius-pop` / `radius-pop-tail`.

- **More text** (`MoreText` in `components/expand-text.tsx`): long read-only text in a side panel (a block's prompt, a take's Made with) shows 4 lines (3 in the Gallery), then a `More` text button in `a1`, 12px semibold; `Less` folds it. Measured, so short text has no button; the button has `aria-expanded` (owner, 2026-12-08: "the text is big in these cases show few line and a button to expand it").

Borders are not used to separate surfaces: tone and shadow do it. The consumer provides the content and padding.

**Host card title** (plan 83, Hosts A1, built): the label (`text-title`) with the id beside it in mono 12 `t2`; the line
wraps, the label is never cut. No label: the id alone. A machine still waiting gets its own small card: a muted tile,
"Tunnel" or "Direct", a `tag` Waiting / Joining (`warn` dot) or Expired (`bad`), then "Expires in N min" and Copy command.
