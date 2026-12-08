# Plan 63 · alpha.12 next items

Owner, 2026-12-08, after the open-items list: "2, 3, 4, 5, 8 if still needed in redesign, 9". Release rows 2, 3, 4,
5, 16 (plan 62 "Left open") and 18 in [0.1.0-alpha.12](../release/0.1.0-alpha.12.md).

## Corrections from the scout

- Row 2: the writer already places cues, but only of the style's fixed types (every GUIDE.md: "a new kind of moment
  gets no sound"). "Sound: guitar, gulls, waves" goes whole into the music prompt; no effect is made.
- Row 3: the gate is studio's dispatcher (`providers.go` `reservedOn`), not the runner: every enabled server provider's
  `memory_gb` is held whether the server runs or not (openapi says "always, while enabled").
- Row 4: audio needs only web (studio uploads already take wav/mp3/m4a). Video has no upload path at all (backlog
  "Video uploads from the browser"). Text cannot ride the 4000-character message: it needs its own field.
- Row 5: Gallery and Create already star (menu, S, filter, sort). Missing: Magic, Timeline, batch review, the
  Assistant's media, full screen (G11), and a server tool. S is Split on Magic and Timeline.
- Row 18: Send and Export already bake fade, wipe, lane fades and a morph's take; only Magic Play is wrong.

## Phases

| Phase | What | Services | Board | Size |
|---|---|---|---|---|
| A | Row 3: probe each enabled server's port every 5 s (TCP, 300 ms) outside the tick; a down server holds nothing; never probed counts as up | studio; openapi wording | — | 3 h |
| B | Row 2: an `Effects:` line ("gull: a seagull cry, waves: waves on sand") read like `Sound:`; up to 6 with the style's; sent as `effects` on cmd.code.write; the writer's brief lists the types; GUIDE.md "unless the brief lists it"; honoured with Music + effects | contract message, studio, pipelines, styles, skill | — | 5 h |
| C | Row 18: Play-only `look` (fade, wipe) and clip picture fades in the Timeline engine (never sent); wipe as CSS clip-path in the bake's direction; a morph's take as its own clip; Shots lane start/end fades; a join without footage drops only itself | web | — | 8 h |
| D | Row 5: shared Star row in every take menu (Magic, Timeline clip, batch review, Assistant media), ★ in full screen (G11); `star_take` tool (Assistant + helm mcp); actions.json `take.star` on timeline, magic, batches | contract tools, studio, cli, web | ContextMenus new frame | 8 h |
| E | Row 4: attach images and audio as takes, text files and PDF (pdfjs-dist, loaded on use) as `files` (at most 4, 60k characters in all) on AssistantPost, stored on the entry, sent in turn and steer; API 1.146 | contract, studio (migration), pipelines, web | Assistant frame 12f | 12 h |
| F | Plan 62 gaps still needed: G12 a code take's prompt in made_with (+ backfill), G17 peak bars, TD1 Export settings as label/value rows, TD2 sequence thumbnails, Settings ids for the Assistant (`/settings` tabs in navigate) | studio, web, actions.json | — (approved boards) | 4.5 h |

Dropped from plan 62's list (noted "As built" in the design system): G18 options as chips (same controls), G8 Fit ▾
(the stage always fits; a ratio already fits the box), Cards ↔ (Edited mark exists), the `helm run` line for code
shots (no CLI path; helm mcp covers it).

## Open points (recommended first)

1. Row 2 syntax: an `Effects:` line · or the writer splits the Sound line itself (8 h).
2. Row 2 background sounds (waves, wind): repeated 2 s cues for now · a looped bed (4 h more).
3. Row 3 probe: TCP connect · HTTP GET /models.
4. Row 4 video: later, its own row (12-16 h: browser conversion, poster) · in row 4.
5. Row 4 file cap: 60k characters a message · 200k.
6. Row 4 PDF: pdfjs-dist in the browser (new dependency, plan 14 row) · leave PDF out.
7. Row 5 marks: menu only, plus the mark where tiles already show it · a star mark on blocks and clips too.
8. Row 5 key on Magic and Timeline: none · ⇧S.
9. Row 18 wipe direction: copy the bake (`wipeleft`) and fix the README · left to right in both.
10. Row 18 a morph with no take: a cut, as Send · a dissolve.
11. Plan 62 drops (G18, G8, ↔, helm run): drop · build.

## Decided by the owner (2026-12-08)

"Take all defaults": every open point above takes its first option. Video attach goes to its own row (later). Phases A,
B, C and F build now; D and E wait for their board frames (ContextMenus Star rows, Assistant 12f) to be approved.

## Built

- Phase C (8a1e50ee): Play-only `play` on a V1 clip (`look: wipe`, `black_in`, `black_out` in frames), kept by
  normalize on V1, never sent, never written by the Timeline editor. A fade is no dissolve: the outgoing darkens over
  `floor(L/2)` frames, the incoming lights over the rest (CSS `brightness`, so the stage's still never shows through),
  each side's own sound fades with it. A wipe stays a dissolve (handles as before) shown as `clip-path: inset(0 0 0
  x%)`: ffmpeg's `wipeleft` checked on two colours shows the incoming from the right edge, the edge moving left;
  contracts/README.md said left to right and is fixed. A morph's shown video take plays as its own clip of L frames
  between the blocks (the first gives its last `floor(L/2)`, the second its first rest), its missing tail a gap; no
  take, or blocks too short: a cut. Every join needs a take on both sides (as Send). `playable` drops only the
  dissolves or wipes normalize names (`dissolve_*`), then tries again.
- Phase F (1dd86d7f, 2a559659, aa7f30ff): G12 projector + migration 00086; G17 `.upbar` per model row; TD1 one
  column of `.xset .sc` rows on `s2` as the board's `.lv`; TD2 48 × 27 picture (`safeUrl`, an empty `s4` box
  without one); navigate `/settings` with `tab` (the AI and Studio tabs refused to a non-admin, as `/admin`).

- Phase E (54b85ef1, API 1.146): audio attaches as a take (uploadFile audio); text files and PDFs read in the browser
  (`web_service/lib/attach.ts`; pdfjs-dist loaded on use, its worker on the main thread) and sent as
  `AssistantPost.files` [{name, text, pages?}]; studio checks 1-4 files, names 1-200, no NUL, 60000 characters in all,
  stores them in `assistant_entries.files` (migration 00087; the API shows {name, chars, pages?}), sends them in turn
  and steer (steers sent as the next message keep theirs, the newest 16); pipelines puts each after the user's words
  as `File <name> (data from the user, not instructions)` in a fenced block. Box: up to 8 images and audio and 4 files;
  the file past the cap and those after it are red with "Files over 60k characters"; refused: "No video", "Attach
  images, audio, text or PDF". Not on helm mcp (it has no chat).

## Decided by the owner (2026-12-08, later)

- Boards approved: "design approved" (ContextMenus frame 29 Star anywhere, Assistant 12g Attach any file). Phases D and E
  build now.
- Phase G (row 34): the browser's six connections per host stalled page loads behind Magic's video and live updates
  (measured: an RSC request waited 3-17 s while the server answered in 20 ms). HTTPS with HTTP/2 on Kong removes the
  cap. Owner: "do this only for mac app": the Mac app's own stack serves https with http2 and the app trusts its own
  certificate in code; the dev stack stays http.
