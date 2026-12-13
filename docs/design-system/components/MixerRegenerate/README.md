> approved 2026-12-08 (owner: "Approve, build it"), built in alpha.13 row 37 (plan 66 phase 5)

# MixerRegenerate

Regenerate part on the Mixer (board docs/mock/MixerRegenerateBoard.dc.html RG1-RG6; web_service
components/mixer/regen.tsx, tracks.tsx, menus.ts): the Range on a lane, the Regenerate popover, the running lane, the
Inspector's Range, Regenerating and Versions, the crossfade mark and the version badge.

## Range (RG1)

- **Drawn** with ⌥ drag on a clip, ⌥ click on a section chip (its Repaint section), or a menu's Repaint section (the
  section under the playhead within the clip). Edges snap to the beat when the mix has a bpm, else to 0.1 s.
- `rg-rng`: absolute in the lane (`top/bottom 2px`), 9px corners, 2px `t1` border, `t1` at 18% fill; handles `i.l` /
  `i.r` 6 × 20 `t1` bars (drag an edge, kept inside the clip).
- `rg-bar` on the first lane it is on, right of the range (`top 4px`, `left` = the range's end + 8px; user test
  2026-12-09: above, it sat on the lane over): a pill `s2`, 1px `s5`, the times in mono 11px `t2`, then a
  28px `key` "Regenerate". Right-click the range: Repaint section · Cover · New take · New part · Clear (Esc). Esc clears it.
- Inspector, Clip tab: one **Range** row, "0:48.0 – 1:20.0" (m:ss.t, `mx-iv`).
- Lanes (`mx-lt`) are isolated: the range, its bar, clips and badges never draw over the sticky lane heads (z 5); a
  sticky corner (`mx-cor`) covers the ruler and sections left of the lanes when scrolled sideways.

## Regenerate popover (RG2, RG5)

`mx-pop rg-pop`, 460px, fixed under the range (or the clip); fits one screen, chips for the rest.

- Top: Segmented Repaint · Cover · New take · New part (Repaint and New part greyed without a range), ×
  (`mx-rst`).
- Head row (`zrw`): the track's colour square, its name (several stems: "3 stems"), "0:48 – 1:20 · 32 s" or "Whole
  clip · 2:58"; New part: the part's name ("Strings"); Repaint and New part: "Snap: beat ▾" (Beat greyed "No BPM" ·
  0.1 s).
- The style (`rg-ta`, 72px, `s1`, 1px `s4`; empty: the song's own; Lego: "The part's sound"), not on New take (but
  on New take via Lego). Cover: Keep slider (`rg-sl`,
  `a1`) and its value, default 0.6.
- Chips (`c` ▾ menus): Via ▾ (stems only: Song, then split ✓ · Stem only · Lego "2B base"; Lego greyed "Repaint or
  New take" on Cover, "Not for other", "One stem"), Model ▾ (XL turbo ✓ · XL sft "best" · 2B turbo "fast"; Lego: `c` "2B base ▾",
  menu 2B base ✓ · XL base "richer"), Takes ▾ (1 take · 2 takes). New part: Part ▾ (ACE-Step's twelve: Vocals · Backing
  vocals · Drums · Bass · Guitar · Keyboard · Percussion · Strings ✓ · Synth · FX · Brass · Woodwinds) instead of Via
  ▾. Stem only adds the `warn` line "May add
  other instruments".
- Foot: the Modal footer (`mfoot rg-ft`): "≈ 0:16" (`mfoot-st`, studio's estimate twin, × takes), or the refusal in
  `bad` ("Range 3-90 s", studio's answer), wrapping inside; ghost Cancel and the `key` named by the mode, both 40px
  (`h-key`), on one line.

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

## New part (RG6, plan 66 phase 7)

Lego on the 2B base (or the XL base): one part made to fit the song in the range, landing on a new track named by the part, after the
clip's (one clip on the range). Opened from Add + › New part (the picked music clip, else the one under the playhead;
greyed "16 tracks at most", "No music"), the range menu, or Regenerate part › New part. The popover opens on its New
part tab; the running lane reads "New part 42%".

## Menus

Clip: Regenerate part › Repaint section · Cover · New take · New part, Retake from here (ACE Music clips; plan 81), Versions › Original · Take n ✓ · Back to original (only
with versions). Strip: the same on the clip under the playhead. Section chip: Repaint section (flow 5: every stem of a
song there). Voice or sound track: Regenerate part greyed "Music only"; a clip running greyed "Running".

## Themes

Every piece uses tokens; the running lane and badges stay white on black stripes in every theme. Parchment: RG5.

### Model off (alpha.14 row 5, plan 70; MixerRegenerateBoard RG7)

- Each Regenerate item greys on its own model (alpha.14 row 10), the reason on the right: "ACE-Step is off" (Repaint, New part, a range, Lego, Cover and New take on other songs), "YuE2 is off" (New take on a YuE2 song, YuE2 Cover), "ACE Music is off" (New take on an ACE Music song, ACE Music Cover, Retake). All items off: Regenerate part greyed with the reason, the inspector's button too (reason on hover). Popover: the same on its tabs, Model and Via rows, and the footer reason with the key greyed. Stems off: Add + › Split stems and Via › Song, then split greyed "Stems is off". No fallback to another model.

## A YuE2 clip (RG8, plan 69, built in phases 6 and 4)

- New take reruns YuE2 with the take's own inputs and a new seed, whole clip; chips YuE2 ▾ · Takes ▾ (no Via).
- Cover: Model ▾ lists YuE2 after 2B turbo; on YuE2: `Plan: Melody ▾` (popup Melody "melody only" ✓ · Full "melody
  and chords"; sent as `plan`), Keep greyed (its readout "–"). Not in the Mac app (covers dev only).
  With a range drawn, YuE2 is greyed in Model ▾, "whole song".
- Repaint and New part stay ACE-Step, as on any song; only YuE2 itself is whole clip only.
- Inspector, Clip tab: "Made with" row (`mx-iv`, "YuE2 · Plan Full") instead of Range.

## An ACE Music clip (AceMusic AM2-AM2d, plan 81; board, not built)

- Retake tab (after New take, only on ACE Music clips): opened by the clip menu's Retake from here; range from the
  playhead to the clip's end (`rg-rng` with a left handle only), its times "1:04 – 3:06 · 2:02", chips Seed ▾ ·
  Takes ▾, the estimate, key "Retake". The start stays bit for bit; the result is a version (Versions ›).
- New take reruns ACE Music, whole clip; chips ACE Music ▾ · Takes ▾. Model ▾ (whole clip) lists ACE Music first.
- Cover on any song (owner 2026-12-13): ACE Music by default; Model ▾ lists ACE Music ✓, YuE2, then ACE-Step's;
  with a range drawn ACE Music and YuE2 are greyed "whole song".
- Repaint, New part (Lego) and any range stay ACE-Step.
- Inspector, Clip tab: "Made with" "ACE Music · Score first"; a Retake from here button after Regenerate part ›.
