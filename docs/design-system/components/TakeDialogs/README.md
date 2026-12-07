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
