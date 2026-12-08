# MagicHeader

Magic's board shell: the compact header, the tool row and the stage pages (plan 62, RedesignMagicTimeline S1–S4, RedesignMagicDeep MD1, MD6, MD8, MD16; `components/magic/header.tsx`, `stage-page.tsx`).

- **Header**: name ▾, the canvas chip "16:9 · 24", the length; the **stage chip**; Versions (Snapshots, History and Sends in one popover); Undo, Redo; Send ▾ (Send to Timeline, Open in Timeline, Export; the primary key once all is done).
- **Stage chip** list: each stage ticked when done, why it can't start under its name, its count; a click opens its page in the side panel, a right-click Open and Run this stage (`stage.open`, `stage.run`; the Assistant presses `stage:<id>`, read from the summary's stages).
- **Stage page**: its scenes, assets, sheets, frames or shots with their menus, and one action: Make N sheets, Draw N frames, Run N shots, Break down.
- **Look page**: mood with the key starred, colours as swatches (right-click Remove, `look.remove_colour`, target `look:colour/<n>`), style, "N blocks use an older look · Run them".
- **Tool row**: snap, Insert | Overwrite, Lane, Look, side panel, the transport, one main button by state ("Run N ≈ time", then Stop and the runs' %), then "To fix ⚠ N" (FixList) and Zoom at the right.
- First use: Import script, Lane, Asset. The player docks at the side panel's top while it is open; the Animatic plays there with its panel's name, length and action. The Assets row folds to a line. Blocks are dense by width.
- Board list rows: "edited 2 h · 5 lanes · 0:42", the open board's dot. The shortcuts sheet on `?`. Multi-select panel: Align (`multi.align`), Turn off, Run N. Asks: "Run N?", Stop.
- Toolbar ids: `board.send`, `board.open_timeline`, `board.export`, `board.versions`, `board.shortcuts`.
- Not checked in a browser yet.
