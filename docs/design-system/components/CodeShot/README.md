# CodeShot

The parts a code shot adds to Create, the Gallery and Plugins (plan 59, not built; board `docs/mock/CodeShots.dc.html`). Everything else on those screens is an existing component: the phase chips are the run strip's steps, the options are Create's setting chips (`set`), Stills first is the Toggle (`sw sm`) inside a Chip, the cost is the Generate key's second line, the menu rows are ContextMenu.

- **StyleTile** (`cs-st`): a style in Create's inspector, three to a row. The style's thumb (16:9, 8px corners, 1px `s5` ring; picked: 2px `a1` ring) with its dim badge top right (`u`: "2D" on `s2`, "3D" on `a2` / `on2`, 10px/600), the name under it (12px/600). The last tile is dashed "+ Styles" (admins only; opens Hub › Plugins).
- **StillsStrip** (`cs-ss`): the writer's still previews in a row under the run strip, 132px 16:9 each, the time on each (`em`, mono 10px on black 62%). A still from the latest round is ringed `a2` (`new`); the one on the stage `a1` (`aria-current`); one still being drawn is dashed with its time and "…" (`pend`). With Stills first the run waits: the strip, then one row with the change line (Field), **Fix** (with its token guess) and the **Render** key ("≈ 2 min · 0 tokens"); the run strip shows "Preview · waiting".
- **Code mark** (`cs-cm`): a small `a2` pill with the `</>` glyph, mono 10px/600: "Code" on the stage tag and in Made with, the length on a strip tile. Marks a take that can be edited from its code.

The consumer provides the styles that are on (`GET /v1/studio/code/styles`), the run's `code` block (step, round, stills, tokens) and the take's `code` block.
