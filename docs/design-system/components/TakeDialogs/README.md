# TakeDialogs

alpha.10, plan 56; docs/mock/Gallery2.dc.html frame 9. Built: web_service/components/take/dialogs.tsx (`TakeDialogs`,
`openTakeDialog`, `takeActions`, `TakeButtons`, `originalOf`), take/what-went-in.tsx and create/compare.tsx `Wipe`.

One host, mounted once in the shell; any screen opens either dialog with `openTakeDialog()`. Both are a Modal.

- **What went in** (420px, titled with the take's name): Made with (the prompt, three lines until clicked), Inputs
  (TakeCard `mw-in`), LoRAs (name · strength), Template, Size · seed, Render time, Made from (the parents' thumbs; a
  click opens that take's own What went in). With no take yet (a Magic block): Model reads.
- **Compare with original** (titled so): the A/B wipe (`Wipe`: the original under, the version over right of the
  slider), each side labelled top corner in 11px mono on 65% black: "Original · 864 × 480", "Upscaled · 1296 × 720"
  (or Revoiced, Edited). Videos never autoplay; one Play/Pause drives both, the right following the left.
- **Rows** (`takeActions`): What went in on a take a run made; Compare with original only on an upscaled, revoiced or
  edited take, never on audio. `TakeButtons` shows the same rows as chips (Gallery beside Versions, Timeline clip
  inspector, Create's Explain run).
- Opened from Gallery, Create, Magic, Timeline and batch review (What went in only). Escape or × closes; one dialog
  opened from inside another sits on top.

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ. RedesignTakeDialogs G1–G18: take panel (title and meta; Use in › · Reuse settings · Add to timeline, the rest in ⋯; Made with / Lineage / Versions fold), Edit image (G8), Edit video and audio (G9), saved and failed (G10), full screen with "12 / 48" (G11), What went in (G12), Compare with Wipe and side by side (G13, shared by Upscale and Revoice), Rename and Save as look (G14; LoRAs toggle only when the take used LoRAs), Save as element (G15). Footers are the Modal `foot`.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- Full screen (G11): name, "12 / 48", a video's time, ⋯ and right-click for the take's menu.
- What went in (G12): picture, name and line ("Music · 3:30"), Prompt and Lyrics each with Copy, Inputs (thumbs, template, host, LoRAs or —, size · seed, render time, song), Made from; shimmer while it reads; Copy all and Reuse settings in the foot.
- Compare (G13): Wipe or Side by side, the handle on the line, both sides named with size, one play with the time, Hear A / Hear B for a revoice; shared by Compare with original, Upscale and Revoice.
- Save as look (G14): name, group, Copy as Prompt, LoRAs only when used, Picture as switches; saved "Saved · Lighting" with Open. Save as element (G15): titled so, Add, "Words after the prompt". Rename uses the shared footer.
- Edit (G8, G9): takes the main column; tools at the side with their values; the changes with ×; "Couldn't save" in the footer; Save frame and the playhead in the header; "Saved · name" with Undo. The crop box drags by its eight handles (a ratio keeps its shape), moves whole, or redraws outside.
- Edit code shot: Size and fps chips, "Re-render · 0 tokens" in the shared footer.

### As built (plan 63 phase F)

- Edit code shot's options stay the same controls, not chips (G18 dropped as built). What went in shows a code shot's
  prompt (`made_with.prompt`, G12; takes made before are backfilled).

### Image → SVG (alpha.13 row 2, plan 65; docs/mock/ImageToSvgBoard.dc.html SV2, SV3)

- **SVG view** (`openTakeDialog({svg, title})`, a Modal 960px): the title with the SVG badge (`svg-badge static`),
  three chips at the title's right, Preview · Code · Original (`chip` 28px, `aria-pressed`). Preview: the `.svg`
  through `<img>` on the checker stage (`svg-stage`: `in` with an `s1` checker, 20px squares, 14px corners). Code:
  the text read-only, `mono` 12px `t1b` on `inset`, its own scroll. Original: the take it was drawn from. Footer:
  "Exact · 18 KB" (Detail · size of the `.svg`), Copy SVG, Download ›. Opened by Full screen (F) on an SVG take.
- **Rows** (`svgActions`, in `takeActions`): Copy SVG on an SVG take. `svgDownload(t, base)` turns a Download row into
  Download › SVG · PNG on an SVG take (the `.svg`, the poster); any other take keeps its own.
