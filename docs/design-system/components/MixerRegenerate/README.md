> approved 2026-12-08 (owner: "Approve, build it"), built in alpha.13 row 37 (plan 66 phase 5)

# MixerRegenerate

Regenerate part on the Mixer (board docs/mock/MixerRegenerateBoard.dc.html RG1-RG5; web_service
components/mixer/regen.tsx, tracks.tsx, menus.ts): the Range on a lane, the Regenerate popover, the running lane, the
Inspector's Range, Regenerating and Versions, the crossfade mark and the version badge.

## Range (RG1)

- **Drawn** with ⌥ drag on a clip, ⌥ click on a section chip (its Repaint section), or a menu's Repaint section (the
  section under the playhead within the clip). Edges snap to the beat when the mix has a bpm, else to 0.1 s.
- `rg-rng`: absolute in the lane (`top/bottom 2px`), 9px corners, 2px `t1` border, `t1` at 18% fill; handles `i.l` /
  `i.r` 6 × 20 `t1` bars (drag an edge, kept inside the clip).
- `rg-bar` above the first lane it is on (`top −42px`): a pill `s2`, 1px `s5`, the times in mono 11px `t2`, then a
  28px `key` "Regenerate". Right-click the range: Repaint section · Cover · New take · Clear (Esc). Esc clears it.
- Inspector, Clip tab: **Range** head (`mx-ih`), From and To rows in m:ss.t (`mx-iv`).

## Regenerate popover (RG2, RG5)

`mx-pop rg-pop`, 460px, fixed under the range (or the clip); fits one screen, chips for the rest.

- Top: Segmented Repaint · Cover · New take (Repaint greyed without a range), × (`mx-rst`).
- Head row (`zrw`): the track's colour square, its name (several stems: "3 stems"), "0:48 – 1:20 · 32 s" or "Whole
  clip · 2:58"; Repaint only: "Snap: beat ▾" (Beat greyed "No BPM" · 0.1 s).
- The style (`rg-ta`, 72px, `s1`, 1px `s4`; empty: the song's own), not on New take. Cover: Keep slider (`rg-sl`,
  `a1`) and its value, default 0.6.
- Chips (`c` ▾ menus): Via ▾ (stems only: Song, then split ✓ · Stem only · Lego greyed "base model"), Model ▾ (XL
  turbo ✓ · XL sft "best" · 2B turbo "fast"), Takes ▾ (1 take · 2 takes). Stem only adds the `warn` line "May add
  other instruments".
- Foot: "≈ 0:16" (mono `t2`, studio's estimate twin, × takes), or the refusal in `bad` ("Range 3-90 s", studio's
  answer); ghost Cancel; the `key` named by the mode.

## Running (RG3)

- `rg-run` over the range (or the whole clip) on each lane it works on: hatched black 135° stripes, a 2px white inset
  ring, "Repaint 42%" (bold 11px white; the step: the mode, Split, Place), × (`rg-x`, Stop), a 3px white progress bar
  at its foot. Failed: `bad` at 70% over black, its reason ("Clip changed · in Gallery"), × clears.
- Inspector: **Regenerating**, a row per step with `rg-dot` (8px `s5`; the current `a1` with a 4px 25% halo, its %),
  then Stop.

## Versions (RG4)

- `rg-vb` on a clip with versions: "3/3" (mono 600 9px white on black 35%, top right).
- `rg-xf` at a cut with a crossfade: a 12 × 46 white X, 85%.
- Inspector: **Versions**, Segmented A · Original | B · Take n (B the newest or the last heard; key B toggles), then a
  row per version: `rg-rd` radio (the one heard, at once while the mix plays, not saved), ✓ `a1` on the clip's take; the
  heard row's faint ✓ uses it (saved; ⌘Z takes it back). The clip menu's Versions › does the same.

## Menus

Clip: Regenerate part › Repaint section · Cover · New take, Versions › Original · Take n ✓ · Back to original (only
with versions). Strip: the same on the clip under the playhead. Section chip: Repaint section (flow 5: every stem of a
song there). Voice or sound track: Regenerate part greyed "Music only"; a clip running greyed "Running".

## Themes

Every piece uses tokens; the running lane and badges stay white on black stripes in every theme. Parchment: RG5.
