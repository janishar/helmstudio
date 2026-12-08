# ExportDialog

alpha.11 row 10, plan 61; docs/mock/ExportSettings.dc.html frames 1 to 4. Built: web_service
`components/timeline/dialogs.tsx` (Export, ExportBody, keyLine), `lib/export-settings.ts` (presets, sizes, Mb/s, last
preset in `helm.export.preset`); classes `fname` and `.xset` (`prs`, `pt`, `sets`, `sc`, `cpop`, `vr`, `sep2`, `prow`,
`facts`, `fl`, `xline`) in `app/globals.css`; the chips are ChipPop (`below`). Replaces the Timeline's Export dialog (TimelineDialogs, Export); its job states, upscale first and
blocked lines stay as they are there. Magic's Export key stays one click, with the last preset.

A Modal (`s2`, `radius-pop` 18 with an 8 tail, `shadow-pop`), 760px wide, about 440px tall (about 500 with upscale
first): one screen at 1440 × 900, nothing scrolls.

- **Title row**: "Export", then the file name as a Field (`s4`, 36px) with the extension in `mono` `t2` (".mp4",
  ".mov": the container sets it); the default is the sequence's name.
- **Presets**: a row of 80 × 62 tiles (`s3`, `radius-field`, 16px lucide icon over an 11px name, at most two lines):
  Match sequence (`scan`), YouTube 1080p and YouTube 4K (`monitor-play`), Reel 9:16 (`smartphone`, title "Instagram
  reel"), ProRes master (`film`). Picked: `s5` with a 1.5px `a1` ring (as FitTiles). Reel on a sequence that is not
  9:16: greyed (0.45), title "Needs a 9:16 sequence". `role="radiogroup"`.
- **Setting chips**: a 4-column grid of full-width setting chips (ChipPopup's setting chip, 40px: the setting's name
  10px `t2` over its value `mono` 12px, a 14px chevron at the right): Video, Size, Frame rate, Quality, Audio, Range,
  Runs on. Each opens its popup under it (ChipPopup; rows as ContextMenu rows with a ✓ and a `mono` value on the
  right, or Segmented rows). A chip that can't apply is `off` (0.5) with its reason as title (Quality on ProRes: "—",
  "ProRes sets its own rate").
- **Popups**: Video (H.264, HEVC, under them a Segmented `.mp4 | .mov` (API 1.142; hidden on ProRes), a rule, ProRes
  422 HQ tagged `.mov`; HEVC greyed "no host" when no live host encodes it; the chip's value adds " · .mov" when
  picked: "H.264 · .mov") · Size (Sequence, then 720p, 1080p, 4K in the sequence's shape; a row equal to Sequence is hidden) ·
  Frame rate (Sequence, then 24, 25, 30, 60 less the sequence's own) · Quality (Small, Auto, High, Max with their
  Mb/s) · Audio (Rate 44.1 | 48 kHz, kb/s 128 | 192 | 256 | 384; AAC) · Range (Whole | In–out and its times; In–out
  greyed "No in–out marks (I, O)") · Runs on (Auto, then each live host with its encoder).
- **Facts** (`s1`, radius 12): "Stream copy" or "Re-encode" in bold, length · size at the right in `mono` `t2`; under
  it the plan's CountPopup lines, a flat "Settings" line naming the settings that stop a copy, the below-canvas
  warning with its Upscale them first switch, and a blocking reason in `bad`.
- **Every change re-plans**: a preset sends `{preset}` (the range kept); a chip sends the plan's resolved settings
  with that one change; Export sends the same with the name, host and upscale, and saves the preset.
- **Foot**: Cancel and Export (`a1`); the upscale time in `mono` at the left when it is on. Export disabled says why
  in its title.
- **Export key** (Timeline): second line "<preset> · <plan line>" ("YouTube 1080p · re-encode", "Match sequence ·
  stream copy").
- **Magic's Export key** (owner, 2026-12-07): opens this same dialog over the board, on the board's sequence (its
  send at this revision, else sent first); while it gets it, the key's second line is "sending" or "baking 1/2".

No right-click menu: nothing new to act on.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTimelinePipelinesDeep TD1: one height in every state (no jump between plan, job and done). Magic's Export uses this dialog and its presets (MD15), keeping only "Sending the board · baking 1/2" and the inline bake error.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Layout (TD1): presets as a column of rows on the left (240 wide), each with what it makes beside it ("1280×720 · 24", "1920×1080", "3840×2160", "9:16 only", ".mov"); settings on the right (as built in plan 63 phase F, below); the foot across. No Custom preset yet.
- One height in every state; status and actions in the foot: planning (a skeleton); running "Frame N / M · Upscaling N first" with Stop, Close; done "Exported" with its size · re-encode, Show in Gallery, Open; failed "Export failed" and why, Back, Retry; a plan older than the latest edit "Plan changed · Replan".
- From Magic (MD15): opens at once with the board's name as the file name; while the board sends, "Sending the board · baking 1/2" with its bar and Cancel (stops waiting; the send goes on), the settings a skeleton, Export greyed; a failed send inline with Retry (no toast).

### As built (plan 63 phase F)

- TD1: the settings are one column of rows (`.xset .sc`, TimelinePipelinesDeep T1 After `.lv`): the label left, its
  value right in mono, then ›; each opens the same popup as before (Video, Size, Frame rate, Quality, Audio, Range,
  Runs on).
