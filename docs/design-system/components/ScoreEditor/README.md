> plan 69 phase 5; docs/mock/RedesignTakeDialogs.dc.html G19. Built: web_service/components/take/score.tsx (the ABC
> rules in lib/score.ts), opened through `openTakeDialog({score})` (components/take/dialogs.tsx).

# ScoreEditor

The Score dialog for a YuE2 take's ABC plan: read it, edit it, Render a new take (a version of this one). Opened by
the take's right-click "Edit score…" (`take.edit_score`, after Extend…; greyed "No score" on a YuE2 take
without one; absent on other models) and the take panel's Score fold (Plan, an Edit score… chip; YuE2 takes with a
score only). One screen: 1040 × 760 (TakeDialogs `z-dlg`),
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

## ABC text area with line numbers (AbcText)

Built in score.tsx, no dependency: a `textarea` (`wrap="off"`, mono 13/20, `t1`, no spellcheck, resize off) beside a
40px gutter (`t2` at .6, right-aligned, 12px right pad) in one `inset` box with 12px corners. The textarea scrolls; the
gutter has no scrollbar and follows its `scrollTop`. Jump to a line: caret at its start, `scrollTop = (line - 1) × 20`.
In a textarea the lines carry no colour: section comments in `a2` and the error line's `bad` tint are board-only.

## Behaviour (built)

- Sections and Tempo follow the text as typed (studio's rule: `% name` with a letter first, `%% [name]`, `P:name`;
  first letter upper; Tempo the first `Q:`, 20-400). The section at the pane's top is `s4`.
- Tempo (`.in`, "BPM" after it): typing 20-400 rewrites the first `Q:` line (`Q:1/4=N`, its note length kept; none:
  one added before `K:`).
- Plan: a `seg` of Full · Melody, the score's own first.
- Foot: "≈ m:ss" (2 × the take's length); while the run goes, "Rendering · 40%". A refusal (422 `Score empty`, `Score
  over 64 KB`, `No score`; 409 `Can't render: …`) or the run's check reason shows as `.why` with the triangle in the
  status, Render greyed with it on hover; an edit clears it. The run done, the dialog closes.

## ACE Music (plan 81, AceMusic AM1g; built)

An ACE Music take with a score (Score first on), from Create only. Same dialog; the right column drops Plan (YuE2
only) and adds Seed. Render makes a **new take** from the edited score (upstream `--score`; the take's description
and lyrics). Head: a **Download ▾** chip (ABC · MIDI · MusicXML) before ×.
Built: Seed is a box ("Random" empty: sent as `seed: -1`); the foot reads "≈ m:ss" (half the take + 15 s) and
Render carries "new take" under it; Download ▾ is the shared menu, MIDI and MusicXML only when the score converted.
