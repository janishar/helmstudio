# Badge

Short pills that label or report state.

- Tag (`tag`): 11px/500 on `s4`, pill, 2px 8px. Accent tag (`tag-accent`): `a1` with `on1`.
- Status (`st`): 11px/600, pill, 2px 9px; plain `s4`; done `st-ok` (`a1`/`on1`); running `st-run` (`a2`/`on2`); waiting `st-wait` (1px `a1` ring, `a1` text: under 4.5:1 in parchment, 3.74 on `g` and 4.08 on `s1`, flagged); failed `st-bad` (`a2` text on `s5`: under 4.5:1 in some themes, flagged in its tokens).
- Kind badge: Music, Sound, Voice on a take card, 600 10/16, `radius-badge`, in `kind-music`, `kind-sound`, `kind-voice` with their `on-kind-*` text.

- Kind badge in a dialog's title (Magic, `kb k-<kind>`): 10px/600 on the kind's fill, black text; "Dialogue" for a dialogue block. See MagicBlockDialog.
- Made at (Magic, `mbg`, API 1.112, MagicCanvas frame 3a): a block's take made at another canvas, first in its foot row: 10px/500 `t1b` on `s5`, 5px corners, 0 5px, ellipsis. It says only what differs, without "made at" so it fits a small block (Janishar, 2026-11-29: "yes shorten the badge"): "848 × 480 · 24 fps", "848 × 480", "24 fps"; the fix list keeps "made at 848 × 480"; its tooltip "Made at 848 × 480 · 24 fps; fitted to this canvas". Grey, not a warning: the take plays fitted and retimed.

Every status carries its word; colour alone never says it. The consumer provides one or two words.
- Made at on a Timeline clip (API 1.113, ClipFit frame 2): the same grey words under a V1 clip's title (`cmark` look: 10px mono, white on 45% black, 5px corners) for a take a workflow made at another size or fps ("1280 × 720 · 24 fps", without "made at" as on Magic); an upload or import never has it. Its tooltip "Made at 1280 × 720; fitted to the sequence".
- Marks (`cmarks`, `cmark`, API 1.113, ClipFit frames 3 and 5): at a Timeline clip's or a Magic block's bottom right, the clip's own fit (a 10px `Scan` glyph and "Fill", "Fit width"…) and a fill's rate (a 10px `Gauge` glyph and "0.8×"); their tooltips "Fit: Fill (its own)", "Speed: 0.8× to fill".
- Asset kind badge (Magic, `kb k-char` / `k-prop` / `k-place` / `k-free`): in the Assets row beside the handle, 10px/600, 5px corners, black text: Character `#f2a8ff`, Prop `#ffd27a`, Place `#9fe0a8`, Freeform `kind-freeform` (teal `#5fd4c6`, text `on-kind-freeform`; alpha.10, plan 52, Preproduction frame 11). The asset dialog's title shows the kind as a grey `mbg` ("Freeform").

## Redesign (plan 62)

Approved 2026-12-08; wins over the lines above where they differ.

- Text is `text-micro` (11/14 500); nothing under 11px.
- Kind badges use the kind tokens (`kind-video`, `kind-image`, `kind-voice` pink, `kind-music`, `kind-sound`) with their `on-kind-*` text; state badges `warn`, `bad`, `stale`, `linked`.
- The Gallery corner badge holds the length and the stack count together: "8.0 s · ×3" (RedesignCards 2.3).
