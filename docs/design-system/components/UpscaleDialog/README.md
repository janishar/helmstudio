# UpscaleDialog

Planned (alpha.9 row 28, plan 48, API 1.123; docs/mock/Upscale.dc.html frames 1 to 4 and 6): opened by Upscale… on a
Gallery video take, a Magic shot and a Timeline V1 clip. The classes are in `bundle.css` (Upscale block).

- **The dialog**: a Modal 600px wide; head `dh` with the upscale tile `upi` (30px, the mint `#7af5d6` → `a1`
  gradient, lucide `Maximize2`), "Upscale" and the take's name, length and size in 11px mono `t2`. The take's
  poster on top (`upv`) with "864×480 → 1280×736" in a dark pill.
- **Size**: a `seg`: Canvas 1280×736 (from Magic and the Timeline), 1080p, 2×; from the Gallery 720p, 1080p, 2×. The
  resulting size in mono `t2` beside it. A size not bigger than the take, or over 2048 a side, is greyed with its
  reason on hover and in the foot.
- **Model**: two option cards (`upms`, `upm`): "SeedVR2 3B" with a small `a1` DEFAULT tag, then its time and peak for
  this take in mono, then a line on its look; "SeedVR2 7B" the same. The ticked card has the `a1` ring.
- **Memory** (`upmem`): "37 GB of 60 GB on mac-studio" over a bar (`upbar`, `a1`); `tight` (amber ring) when tiles
  turned on by themselves ("Tiles on: 42 GB of 60 GB · about 30 % slower, seams possible"); `bad` (coral ring, the bar
  full in coral) when it does not fit even tiled, with what would.
- **Sound**: one `t2` line, "The sound is copied back as it is."
- **Foot**: More (ghost; Tiles: Auto | On | Off), the reason in `why` when Upscale is greyed, the estimate (`est`,
  "about 4.7 min · after Shot 2 (H3)"), Cancel, Upscale (`key sm`). Above the ask line it asks on the run card.
- **Running and queued**: RevoiceDialog's `rvsteps` (Load, Encode, Upscale, Decode, Colour and sound), the `pg` bar,
  "about 1.7 min left", Stop and Close; queued: `rvwait` "Waits for Shot 2 (MiniMax H3)" and the host's bar with the
  H3 run's share in the video kind colour `#ff9a6e`.
- **The result**: the compare wipe (`upcmp`: draft left, upscale right, a white line with a round ⇆ handle, a mono
  label in each top corner), the shared player row, four crops draft over upscale, `rvsum` "864×480 → 1280×736 ·
  SeedVR2 3B · 4.7 min · sound copied", Upscale again, Show in Gallery, Keep.
- **The Upscaled mark** (`uptag`, a mint tinted pill with the glyph) on a Gallery tile, a Magic block's take and a
  take list; an upscaled take at the canvas has no made-at badge.
- **Magic's Draft, then upscale**: a `tog` row in the canvas popover with Draft (a `seg` of three sizes) and Model
  (3B | 7B), and a tinted line with the time saved; a shot's own `seg` Board's (on) | On | Off in its dialog; the
  block's two-step status ("Draft · 1 of 2", "Upscaling · 2 of 2", in `a2` with a small spinner).
