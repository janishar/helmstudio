# AssistantCard

A card in the Assistant's thread that waits for your OK (assistant/assistant.tsx `Card`, `cf`), and its Pick one choices (`opts`).

- Card `cf`: stretches the thread's width, `s2`, 18 / 8 corners, 12/14/14px padding, parts 10px apart, a 1px inner ring. `danger` turns the ring and the go key coral `#ff8a80` (text `#1a0d0c`).
- Title `h3`: 14px 600, an optional 16px icon (Cpu for work on the GPU) and tags `gpu` (10px 600 pills, `a2` text and ring).
- Rows `dl`: two columns 12px apart, names 12px `t2`, values `mono` 11/16 `t1`.
- Estimate `est`: `mono` 11px `t1b` on `s3`, 10px corners, a clock. Quote `qt`: 12/17 `t1b` with a 2px `ln` rule on its left. Thumbnails `thumbs`: four 16:10 columns, 7px corners.
- Keys `cfb`: go `go` (40px, 14 14 14 6 corners, `a1` with a gloss, `on1`; 0.45 disabled) and Not now `no` (40px, 12px corners, `s4`). Fine print `fine`: 11/15 `t2`.
- Pick one `opts`: 8px apart; each `opt` at least 44px, 14 / 6 corners, its number `kbd`, a 600 title and an 11px `t2` line; the recommended one has a 1px `a1` ring and an `a1` tag; picked is a 16% `a2` tint with a 2px `a2` ring; the others fade to 0.4 after a pick.

The consumer provides the title, rows, estimate, go label and handlers. Cards only run what they name; anything that uses the GPU always gets one.
- Always allow (built, alpha.9 row 14, plan 46; owner, 2026-11-29: "yes"): an Undo-able change's card (a Magic edit
  pressed from a menu: `board_edit`, Apply) has a third button `no` "Always allow" after Not now: it is the Yes, and
  that kind's next card in this chat runs without asking. Never on a run, a spend or a delete.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignAssistantGlobal G4: one confirm card with Always allow; the waiting card is pinned above the composer (G5); G6 "Claude limit reached · resets 4:30" is a notice bar with the composer off.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- One confirm card: the question and one tag (GPU, Board, Delete, Plugin, Web), rows, takes, the estimate, Yes · Not now · Always allow (sentence case). Only a delete says Can't be undone; only a search says what leaves.
- The waiting card pins above the box; answered, one line ("✓ Yes · Search the web"). Right-click Yes ↵, Not now esc, Always allow, Copy.
- Mixer change `mix_edit` (plan 68, alpha.13): Change, then one row per bus op: New bus, Rename, Effect, Bus, Route, Send, EQ band, Move bus, Remove bus ("Send −12 dB pre", "Route 2 → group").
