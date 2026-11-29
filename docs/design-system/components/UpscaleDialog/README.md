# UpscaleDialog

alpha.9 row 28, plan 48, API 1.124; docs/mock/Upscale.dc.html frames 1 to 4 and 6. Built for the Gallery in phase 1
(web_service/components/gallery/upscale.tsx): opened by Upscale… on a Gallery video take. Magic (a shot) and the
Timeline (a V1 clip) are planned (phases 2 and 3). The classes are in `bundle.css` (the Upscale block, the same rules
as web_service/app/globals.css); the steps, waiting and summary rows are RevoiceDialog's (`rvsteps`, `rvwait`,
`rvsum`, `rvok`).

- **The dialog** (`upd`): a Modal 560px wide; head with the upscale tile `upi` (30px, the mint `#7af5d6` → `a1`
  gradient, the upscale glyph: two corners pulled apart), "Upscale" and the take's title and size in 11px mono `t2`.
  From Magic (planned) the take's poster on top (`upv`) with "864×480 → 1280×736" in a dark pill.
- **Size** (`uprow`, label `lbx`): a `seg` of 720p, 1080p (the Gallery's default), 2× (Magic and the Timeline:
  Canvas 1280×736, 1080p, 2×; planned). The resulting size in mono `t2` beside it. A size not bigger than the take,
  or over 2048 a side, is greyed (`aria-disabled`, 45 % opacity) with its reason on hover ("Already 1280×720 or
  bigger", "Over 2048 a side"); the dialog starts on the first size that is not.
- **Model**: two option cards (`upms`, `upm`): "SeedVR2 3B" with a small `a1` DEFAULT tag (`df`), then its time and
  peak for this take in mono ("~4.7 min · 37 GB"); "SeedVR2 7B" the same. The ticked card has the `a1` ring
  (`aria-checked`); one whose weights are missing says "Not downloaded: Models" (half opacity).
- **Memory** (`upmem`): "Memory", "37 of 60 GB" over a bar (`upbar`, `a1`); `tight` (amber ring) with a mono "tiles"
  when tiles are on; `bad` (coral ring, the bar full in coral, `upbar over`) when it does not fit even tiled: "Needs
  42 GB · has 24" and "Try a smaller size".
- **Foot**: More (a chip; it shows Tiles: Auto | On | Off), the reason in amber `why` when Upscale is greyed ("Doesn't
  fit" when it is the memory), else the estimate ("**~4.7 min** · after Shot 2"), Cancel, Upscale (`key`). When the
  estimate is above the ask rule's limit, Upscale first shows the ask (`ask`): "Upscale “Fox at dusk” to 1920×1080?",
  "7B · ~14 min", Upscale and Not now.
- **Running** ("Upscaling", "<title> · → 1280×736"): the `rvsteps` Load model, Encode, Upscale, Decode, Sound
  (ticked, running, waiting from the run's phases), the bar and "~1.7 min left", the host, Stop and Close (it keeps
  running). Queued: `rvwait` "After Shot 2" (the run it waits for), Cancel and Close.
- **Stopped** (frame 6B): the steps with the failed one ringed in coral (`rvstep fail`, a "!" and its words), Close
  and, when it ran untiled, Run tiled (`key`).
- **The result** ("Upscaled", the `rvok big` tick): the compare wipe (`upcmp`: the take left, the upscale right, the
  two videos in step, a white line with a round ⇆ handle to drag or move with the arrow keys, a mono label "draft" and
  "upscaled" in the top corners), the shared player row (`rvctl`), four crops of each poster (`upcrops`, `upcrop`),
  `rvsum` "864×480 → 1280×736 · 4.7 min", Again, Show (selects it in the Gallery), Keep (the take is already saved).
- **The Upscaled mark** (`uptag`, a mint tinted pill with the glyph) on a Gallery tile beside its facts; planned on a
  Magic block's take; an upscaled take at the canvas has no made-at badge.
- **Magic's Draft, then upscale** (planned, phase 2): a `tog` row in the canvas popover with Draft (a `seg` of three
  sizes) and Model (3B | 7B), and a tinted line with the time saved; a shot's own `seg` Board's (on) | On | Off in its
  dialog; the block's two-step status ("Draft · 1 of 2", "Upscaling · 2 of 2", in `a2` with a small spinner).
