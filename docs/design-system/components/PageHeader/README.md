# PageHeader

The 60px header on every page (plan 62, RedesignShell 3.5; kit.tsx `PageHeader`): title, a context chip, tabs, then search and actions, on one line.

- `ph`: 60px (`size-page-header`), `s1`, corners 20 / 8, 16px sides, 10px gaps.
- Title in `text-display` (22/28 Bricolage Grotesque 700). A context chip after it names what is open ("Shepherd · send 5 ⌄", a board, a session).
- Tabs are a Seg with 28px buttons (Gallery: All, Images, Video, Audio; Models: Models | LoRAs; Pipelines | Batches).
- Then a flexible gap, the search field, and the actions: chips and at most one 40px key (`key sm`).
- Create's header (a session chip, kind tabs and the workflow ▾) replaces the 40px hero title (open point 26).

The consumer provides the title, the context chip, the tabs and the actions.
