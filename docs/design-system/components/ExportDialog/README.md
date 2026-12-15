# ExportDialog

## Upscale card (plan 82; RedesignTimelinePipelinesDeep #t1c-a to #t1c-d; approved 2026-12-13, built)

Replaces the notes' Upscale them first switch. Wins over the lines below. Built: web_service
`components/timeline/dialogs.tsx` (ExportBody's Upscale Chip, `up`: opens upward), `lib/upscale.ts`
(`EXPORT_UPSCALES`, `upscalePick`, `exportProgress`, `approx`); last pick in `helm.export.upscale`, a greyed one falls
back to Auto. Orb glyph: lucide `maximize-2` (the same two corners).

- **Card**: an eighth settings card, Upscale, so Runs on no longer spans both columns (four rows of two; the dialog's
  height does not change). Orb: the upscale glyph (UpscaleDialog's two corners pulled apart), `--k` mint `#7ee0c8`.
  Value: the pick and the count, "Auto · 3 shots"; off (0.5, "—", title "All shots at size") when no V1 shot is
  below the output size.
- **Popup** (ChipPopup rows, 250 wide, opens upward from the card): Auto, Off, a rule, Fast, Sharp, Natural, Best;
  each with its added time in `mono` `t2` at the right (Off none). A row that can't run is 0.45 with its reason in
  place of the time: Natural "Mac only", Best "Shot 3 over 20 s". Each row's title names the model (Real-ESRGAN
  anime, Real-ESRGAN general, PiperSR, SeedVR2 3B); Natural's adds "Powered by PiperSR from ModelPiper".
- **Notes**: the below-size warning chip reads "3 shots below 1920×1080 ›" (the output size), its CountPopup as
  before; no switch.
- **Foot**: `clock` + the export's time with the upscales · host.
- **Upscaling first** (job state): the bar is the upscales, then the export; the line "Upscaling 2 / 3 · Shot 4"
  then `t2` "· Natural · ≈ 3 min"; Stop (stops the upscales too) and Close.

## Save to (plan 82; RedesignTimelinePipelinesDeep #t1c-e; built, alpha.16 row 17)

- **Foot**: a Seg (`.seg`, 30px) between the time and Cancel: `image` Gallery, `download` Download (13px glyphs);
  title "Save to". The last pick is remembered (browser, as the preset); the first time Gallery. The dialog's size
  does not change.
- **Download + an Upscale** (#t1c-f, alpha.18 row 3): the Seg and, under it, `mono` 11px `t2` "Upscales cleared after
  download", stacked in a centred column. None for Gallery or Upscale Off.
- **Done, Download**: "Downloaded" (display 18px) over `mono` `t2` "88 MB · re-encode"; foot: ghost `download` Again
  (the file again while its link lasts) and Close (primary). No Show in Gallery, no Open. Done, Gallery: as today.
- **Code**: `components/timeline/dialogs.tsx` (ExportBody: `SAVE_KEY` `helm.export.save`, `saveFile`); the Seg's buttons
  use `aria-pressed` (lucide `Image`, `Download` at 13px); the size is the link's Content-Length (none if it fails); Again
  is off once the job has no `url`.

## As built (alpha.12 row 42) — wins over everything below

docs/mock/RedesignTimelinePipelinesDeep.dc.html #t1b-a (owner, 2026-12-08: "this dialog looks very basic", "Option
A"). web_service `components/timeline/dialogs.tsx` (Export, Hero, Orb, Chip, ExportBody); classes `.fname` and `.xset`
(`orb`, `xhero`, `xth`, `xhc`, `xstats`, `prs`, `pt`, `sets`, `sc`, `xnotes`, `xn`, `xct`, popups `cpop`, `vr`, `sep2`,
`prow`) in `app/globals.css`. Modal 760 wide; fits 1440 × 900, nothing scrolls.

- **Title row**: "Export" and ×, nothing else.
- **Preview strip** (in every state, Magic's send too): the first V1 shot's take thumbnail (208 × 117, `TimelineTake.thumb_url`;
  `s2` when none) with its length (`shortTime` of the plan's duration) in a dark pill bottom right; beside it the file
  name Field (`s4`, 36px, a `file` glyph, the extension in `mono` `t2`), under it three `s1` tiles, each a 13px glyph over
  a `mono` value: size "1280×720" (`scan`), rate "24 fps" (`gauge`), ≈ file size "≈ 39 MB" (`file`, the wide one,
  `a1` 14% tint, 20px). Before the plan: "—". Each tile's name is its title.
- **Presets**: five equal tiles (`s3`, `bevel`, radius 16 with a 6 tail): a 30px orb (radial gradient of its `--k`,
  ring and glow), the name 12px 600, what it makes in `mono` 10px `t2`. Match sequence `link-2` `--kind-image`;
  YouTube 1080p `monitor-play`, YouTube 4K `tv` (`--kind-video`); Reel 9:16 `smartphone` `--kind-music`; ProRes master
  `clapperboard` `--warn`. Picked: `s5` with a 1.5px `a1` ring; others' orbs at 0.55. Reel off a 9:16 sequence: 0.4,
  title "Needs a 9:16 sequence".
- **Settings**: a two-column grid of 52px `s1` cards (radius 14): a 26px orb, the name 11px `t2` over the value `mono`
  13px 500, › at the right; Runs on spans both columns. Orbs: Video `film`, Size `scan`, Frame rate `gauge`, Quality
  `gem` (`--kind-video`); Audio `audio-lines` (`--kind-sound`); Range `scissors`, Runs on `cpu` (`--ok`). Popups and
  `off` as before.
- **Notes**: one wrapping row of 26px chips: "Re-encode" / "Stream copy" (`s5`, `a1` ring); "Settings" with its values;
  each plan reason as a warning chip (`--warn` 14% tint, a `--warn` triangle); a counted one opens its shot numbers
  (CountPopup), as does the below-canvas chip, then the Upscale them first switch; a blocking reason in `bad`.
- **Foot**: at the left `cpu` + host (`clock` + the upscale time · host when upscaling), "Plan changed · Replan" after;
  Cancel and Export. Job, done, failed and Magic's "Sending the board" states keep the strip above them.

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

### As built (alpha.13 row 7, the Mixer)

- The Mixer's Export (MX6) uses the option-A parts: presets Mix WAV (16-bit: the render's format), Mix MP3, Stems
  ZIP, Master −14; cards Format, Range (Whole only: the render has no range yet), Loudness, Runs on. Export renders
  (a master when a loudness is picked) and saves the file. Send to Timeline: Mix to a new or picked sequence (an
  audio track), Stems to a new sequence only.
- Rendering (MX6b; alpha.15 row 8, built: dialogs.tsx `ExportDialog`): Export is off (0.55) and reads "Rendering… 40%" until the
  render is done, then the save dialog opens with the name as typed and the picked format's extension.
- Send to Magic (MX10; plan 64 "Send to Magic, small"): the same small dialog as Send to Timeline: Mix | Stems, cards
  Board (New board, then the 8 newest boards) and Lane (Music, or Music… · new for stems), foot "at 0:00", Send
  (Sending… while it renders). Done: the header's status line "Sent to <board> · Open board" (a link).
