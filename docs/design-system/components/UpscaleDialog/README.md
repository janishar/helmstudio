# UpscaleDialog

alpha.9 row 28, plan 48, API 1.124; docs/mock/Upscale.dc.html frames 1 to 4 and 6. Built for the Gallery in phase 1
(web_service/components/gallery/upscale.tsx): opened by Upscale… on a Gallery video take; from phase 2 by Upscale… on
a Magic shot (its `at`: the board's place, the block route's plan and run); from phase 3 by Upscale… on a Timeline
V1 clip (its `at`: "<sequence> · Shot 2", the take route with the sequence's `timeline`). The classes are in `bundle.css` (the Upscale block, the same rules
as web_service/app/globals.css); the steps, waiting and summary rows are RevoiceDialog's (`rvsteps`, `rvwait`,
`rvsum`, `rvok`).

- **The dialog** (`upd`): a Modal 560px wide; head with the upscale tile `upi` (30px, the mint `#7af5d6` → `a1`
  gradient, the upscale glyph: two corners pulled apart), "Upscale" and the take's title and size in 11px mono `t2`.
  From Magic the head says "<board> · Shot 1 · 864×480 → 1280×736" (no poster on top, as the Gallery's).
- **Size** (`uprow`, label `lbx`): a `seg` of 720p, 1080p (the Gallery's default), 2× (Magic: Canvas, the default,
  1080p, 2×; the Timeline the same, its canvas the sequence's). The resulting size in mono `t2` beside it. A size not bigger than the take,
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
- **The Upscaled mark** (`uptag`, a mint tinted pill with the glyph) on a Gallery tile beside its facts; on a Magic
  block its glyph in the head's `rvtag` (as the Revoiced mark), when its shown take is an upscale; an upscaled take at
  the canvas has no made-at badge, a shown draft has "864×480".
- **Magic's Draft, then upscale** (built in phase 2): in the Canvas dialog under Fit, a rule then a `upsw` row with the
  `Switch` and "Draft, then upscale"; on, Draft (a `seg` of three sizes from the canvas's shape, its short side 360,
  480 or 576 on 16, the long side on 64: "640×368 832×480 1024×576" for 1280×736) and Model (3B | 7B), and the tinted
  `upsave` line "5 s shot: **~11 min** not ~20" (the board's video model's pack rate; hidden without one). A shot's
  own setting in its dialog, "Draft, then upscale": a `seg` Board's (on) | On | Off ("Off: full size" under it when
  off). The block's status chip while the pair runs: "Draft 40%" then "Upscaling 40%". Compare takes names each take
  "Take 3 · upscaled 1280×736", "Take 2 · draft 832×480".
- **The Timeline and Export** (built in phase 3): after the dialog, the toast (frame 3C) with the `uptag` glyph,
  "Upscaled · Shot 2", **Use on clip** (`chip bevel`: the clip's replace edit, Undo-able; never a silent replace),
  Show (the take full screen) and ×. Export (frame 5E): when shots are below the canvas, the amber `upwarn` line
  "139 shots below canvas" (the `#e8c468` ring on `s2`, 13px) with its shot numbers in a CountPopup (alpha.11 row 8,
  plan 58; docs/mock/TimelineDialogs.dc.html, Export), the `upsw` row with the `Switch` "Upscale them
  first" (on by default), and the foot's estimate in mono ("~16 min", the upscales' sum) before Cancel and Export;
  the export plan's reasons group the same way, one line per (code, detail) — "139 shots 480 × 864 · canvas
  720 × 1280" — each opening its numbers in its popup, so the dialog fits one screen at any count;
  while the upscales run the export's line says "upscaling 3 first". Magic's Export key does the same (its line
  "upscaling 3").

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTakeDialogs G17: no "Upscale … to W × H?" confirm (open point 12 (a)); the key reads "Upscale · ≈ 3 min" with Fits / Too big beside the sizes; Compare is TakeDialogs' shared one.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- No confirm; each model's time and peak with Fits or Too big (not downloaded: Models); Tiles · Auto ▾; the key "Upscale · ≈ 3 min"; running "40% · 1:50 left"; "Stopped · why"; the result Again, Show, Done.

### As built (plan 63 phase F)

- G17: under each model row, its peak as a bar against the memory budget (`.upbar` filled to peak ÷ budget, at most
  full; red `.over` past it) with Fits or Too big at its end.
