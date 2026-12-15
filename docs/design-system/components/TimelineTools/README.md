# TimelineTools

The Timeline's tool row (timeline/tools.tsx, `tl-bar`) and its shortcuts sheet (`tl-ks`).

- Tools: a radiogroup `tl-seg` (3px padding, 12px corners, `s3`) of five `tl-tb` buttons: Select A, Trim T, Blade B, Range R, Overwrite P. Each is 32px, 9px corners, its board icon (16px, stroke 1.75), its name 13/500 and its key in a `mono` 10px `kbd` on `s2`. Off: `t2` on nothing. On: `s5`, `t1` text, the icon in `a2`, a small raised shadow, its `kbd` on `s3`. Arrow keys move the choice.
- Toggles `tl-tg`: 36px squares, 10px corners, `s4`, `t2`; pressed is a 22% `a1` tint with `a1` glyph. Snapping (N) and Hover scrub (⇧S); "?" opens the sheet.
- `tl-sep`: a 1px × 24px `s5` rule.
- Zoom `tl-zf`: one 36px `s4` field, 10px corners, − and + around the value (`tl-zv`, `mono` 12px, 52px wide) and Fit behind a 1px `s5` rule (⇧Z). The Mixer's player bar uses the same group; so do Create's player and the full-screen viewer (WavePlayer), at the right end of the control row, the value `×1`, `×2`, `×8` …, Fit only when zoomed (plan 76 §6, WaveformLook W6, W7; built: `ZoomGroup` draws Fit only when its items have it). Its wheel and pinch are `useWheelZoom` (components/timeline/tools.tsx), shared by the Timeline, the Mixer, Magic's lanes and the player.
- The sheet `tl-ks`: four columns 20px apart, each a `heading` then key rows: a 96px key column (`mono` 11/18 `kbd` on `s3`, `t1`) and the action at 13px.

The consumer provides the current tool, the two toggles, the zoom text and the handlers. Names and keys are the app's.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignMagicTimeline S6–S9 and TimelinePipelinesDeep TD11: header with ↶ ↷, the tool row with Split, the I/O range chip, the shortcuts sheet on ? (shared with Magic, RedesignDialogs 4.7).

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- **Header**: name ⌄, the "size · fps · length" chip, ↶ ↷, Sequences, New sequence, Export; a sequence sent from Magic links "from <board>" (`Timeline.from_board`, API 1.145). One line: the name and "from <board>" shrink first (200px the least); too narrow for the keys, they take a line of their own at the right, never under the player panel (alpha.12 row 43).
- **Transport**: I and O, the range as a chip (× clears). **Tool row**: Split, Add › Shot · Line (`tool.split`, `tool.add.*`).
- **Side panel**: Inspect | Add tabs, the clip's ⋯; the sequence's facts (Length, fps, Size, Clips, Render; Size and fps…, Keys ?). The New shot dock holds Cast and Look, Cancel and Generate shot in its foot.
- **Sequences** (TD2): rows "size · fps · length · clips" with ⋯; New in the title line; Close in the foot; empty "No sequences · New sequence". **New sequence** (TD3): a name and a Size chip (From first clip, presets, Custom…). **Re-render** (TD5): its clips, Own settings or a preset, the runs in the foot; "Nothing to re-render".
- **Track panel** (TD7): name, what it holds, clips, ⋯, Gain with M, Duck on a music track; "Remove A2?" with its clip count. **Marker panel** (TD8): time, Go to, ⋯.
- **New line** (TD9): the header says time and track only; empty "No voice workflow · Models"; failed "! Line failed", its raw text, Retry, Remove, Copy.
- Shortcuts on the shared ShortcutsSheet (TD11). G8's "Fit ▾" is dropped as built (plan 63): the stage always fits
  and a ratio already fits the box.

### As built (plan 63 phase F)

- Sequences (TD2): each row starts with its first clip's picture, 48 × 27 with a 4px corner (`TimelineSummary.thumb_url`;
  an empty `s4` box when it has none), then the name over "size · fps · length · clips".

## Mixer snap (alpha.16 row 3; MixerBoard MX11, MX11b, MX11c; mixer/tracks.tsx, lib/mixer.ts `magnet`)

- The Mixer's player bar gets the Snapping toggle (`mx-sn`, the `tl-tg` look and magnet glyph) right before the zoom
  group: on by default, N toggles, hold ⌘ while dragging to skip. The Mixer's ruler and empty lane get a right-click
  menu: Snapping ✓ N, then Zoom in ⌘=, Zoom out ⌘−, Fit ⇧Z (as the Timeline's ruler menu).
- What snaps: a dragged clip's start or end, a trimmed edge and a range edge (RG1) snap to the playhead and to every
  clip's start and end on any track. The guide and tag are TimelineOverlays' (`sn-l` = `tl-snapl`, `sn-tag` =
  `tl-tag ok` with the magnet and the time); with ⌘ held the tag shows the free time in `a2`, no guide.
- Built: the toggle is `tl-tg` itself (item `ruler.snapping`, shared by the button, N and the ruler menu), remembered
  in this browser (`mixer-snap`). Reach 8px on screen, as the Timeline's (`MAGNET_PX`); section markers count, and
  with a bpm the nearest beat; the nearest target wins (the Timeline's `snapPoint`).
