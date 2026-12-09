> board, not built (plan 69; docs/mock/RedesignTakeDialogs.dc.html G19)

# ScoreEditor

The Score dialog for a YuE2 take's ABC plan: read it, edit it, Render a new take (a version of this one). Opened by
the take's right-click "Edit score…" and the take panel's Score tab. One screen: 1040 × 760 (TakeDialogs `z-dlg`),
fits 1440 × 900; only the ABC pane scrolls.

- Head (`z-dh`): music icon in `z-ic bg`, "Score", the take's name · seed (`z-m`), ×.
- Body (`z-db`, a row, 16px gap):
  - ABC pane, grows to fill: `in`, 12px corners, `mono` 13/20 `t1`, scrolls in itself. Gutter 40px, line numbers
    right-aligned `t2` at .6. Section comments (`%% [chorus]`) `a2`; header and `w:` lines `t2`.
  - Error line: `bad` at 14% behind the line, its number in `bad`.
  - Right column 220px: Sections (`z-lb`), rows as `mi` 30px with the section name and its line (`z-m`), the one in
    view on `s4`, click jumps; Tempo (`z-in`, "92" and "BPM", the `Q:` line); Plan Segmented Full · Melody.
- Foot (`z-df`): the check's reason as `z-err` with the warn triangle ("Bar 12: 5 beats", one at a time), the
  estimate (`z-m`, "≈ 4:20"), Cancel (`b gh`), Render (`b pk`; greyed .45 with the reason on hover while the check
  fails).
- No staff view in v1 (would need abcjs).
