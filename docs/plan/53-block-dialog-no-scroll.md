# 53 · Block dialog without scrolling

Owner, 2026-12-01, on the Shot 1 dialog: "can we think of a non scrolling ui", then on the sketch: "yes plan it after
freeform". Build after plan 52 (Freeform) lands. Status: **built** (alpha.10 row 37; board approved, owner 2026-12-01: "Approve it", with the prompt box growing to fill the left column and Generate renamed Run).

## The layout

One screen and no scrolling, for every Magic block dialog (shot, image, frame, voice, music, sound):

| Area | Holds |
|---|---|
| Top bar | kind badge, name, time and status; then the model, variant, Run on and mode (with Film / Sketch) as small dropdowns; close |
| Left | the prompt; the reference pictures row ("From Street · 6 of 9", +) |
| Right | the preview; tabs Takes · History · Notes; Pin |
| Bottom row | one chip per rarely changed setting, showing its value: length, size, seed, fit, time, upscale, sound (and the kind's own, e.g. a voice's voice); a click opens a small popup (design system ChipPopup); Run on the right |

Removed or folded:
- the helper lines ("Not with references…", "puts it on a Sound lane", "the block's length, 4.0 s…"); the fewest-words rule;
- the "@ References: None" line, which repeats the references row;
- First and last frame are shown only in that mode;
- Detach sound and the sound level move into the Sound chip's popup.

## Work

1. **Board** (first): docs/mock, a frame per block kind (shot, image or frame, voice, music) at 1440 × 900 with no
   scroll, plus the open chip popups. Owner's OK before any code.
2. **Design system:** MagicBlockDialog rewritten to the layout; ChipPopup used for settings; previews.
3. **Web:** web_service's block dialog to the board; every setting still reachable (each chip's popup holds what the
   old section had); keyboard and focus; tests.
4. **Gates:** web `make test`, the contract tests that drive the dialog (grep contract_tests for its texts), and the
   full `make test` once at the end. A release row.

No API change: the same fields, laid out differently. The Assistant and helm mcp are untouched.
