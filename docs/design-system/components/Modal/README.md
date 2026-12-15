# Modal

A modal dialog (kit.tsx `Modal`): a native `<dialog>` in the `pop` look, `size-modal` wide (92vw on a phone), `space-modal` padding, over a 50% black backdrop. It fits one 1440 × 900 screen: only a growing list scrolls, inside its own pane.

- Header row, 28px tall, `space-modal-head` above the body: an optional Back button (`hs-back`) for a dialog's second view, the title in `text-title` (Bricolage Grotesque 16/24 700), and the × close (`hs-x`).
- A `heading` option replaces the title text in the header with a node, for a badge beside the name (Magic's block dialog: kind badge + name); the dialog's accessible name stays the `title`.
- **Footer** (`foot` prop, plan 62, RedesignDialogs 4.1; class `hs-foot`): a 1px `s5` line above, `s2`; on the left a status in mono 12 `t2` ("16:9 · 24 fps", "12 rows = 12 runs · ≈ 6:20"; a long one, such as an error, wraps inside the dialog and never widens it; the buttons keep their size); on the right a ghost Cancel (40px) and the 40px key (`key sm`) with the verb ("Create", "Save", "Use"). Rarely changed settings sit in the footer as chips (`chip sm`) with popups. Every dialog uses it; the ~45 hand-rolled footers go.
- Escape, the × or a click on the backdrop closes it; Enter presses the key. Focus stays on the dialog when it opens, not on the ×.
- The title names the task in two or three words ("Rename take", "New sequence"); the body holds only what the task needs.

The consumer provides `open`, `onClose`, `title`, an optional `back`, `width` and `foot`, and the body.

## As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `Modal` foot: an `s5` line, a mono status at the left, ghost Cancel, the 40px key. An `end` slot sits before × (the asset dialog's Used in and ⋯). Confirms put a danger key in the foot.

## Add a machine (plan 83, alpha.18 row 6; Hosts A2–A8; built)

`web_service/components/admin/host-add.tsx`, 520px. Step 1: Name (mono, lower-cased as typed; "Name taken" in `bad`
under it, its field ringed `bad`), Label ("Optional"), for Tunnel SSH (mono, `user@address`) and Port (96px) side by
side. Foot: the Link and Machine chips (ChipPopup, popups under the foot), Cancel, the key "Make command" (greyed until
the name and, for Tunnel, SSH are good). Step 2: the id beside the title (mono 12 `t2`); then

- **Command block** (`hcmd`): a label line (12 `t2`, "On lab", an OS `tag` "Linux · WSL2" or "Mac"), the command in
  mono 12/18 `t1`, wrapping anywhere, selectable, on `in` with an inset shadow, 10px corners and padding; Copy
  (`chip sm`, "Copied" for 1.5 s) at its top right. Expired: the text `t2`, struck, no Copy. Tunnel adds "On this
  machine" with the tunnel line.
- **Join status line** (`hjs`): 40px, `s1`, 12px corners, 13px: the `spin` ring and "Waiting for the machine…" or
  "Joining…"; Connected: an 18px `a1` check disc, **Connected**, the GPU in mono `t2` ("NVIDIA RTX PRO 6000 · 96 GB");
  Expired in `bad` with a clock, "Command expired".
- Foot: "Expires in N min" (mono status) and Done; Expired: Close and the key "New command" (a new token).

**Rename host** (400px): Id (96px, mono, read-only) beside Label; Cancel, Save. Blank = no label.
**Remove lab?** (420px): one line "Its login and storage key stop now."; Cancel, danger Remove.
