# PageHeader

The 60px header on every page (plan 62, RedesignShell 3.5; kit.tsx `PageHeader`): title, a context chip, tabs, then search and actions, on one line.

- `ph`: 60px (`size-page-header`), `s1`, corners 20 / 8, 16px sides, 10px gaps.
- Title in `text-display` (22/28 Bricolage Grotesque 700). A context chip after it names what is open ("Shepherd · send 5 ⌄", a board, a session).
- Tabs are a Seg with 28px buttons (Gallery: All, Images, Video, Audio; Models: Models | LoRAs; Pipelines | Batches).
- Then a flexible gap, the search field, and the actions: chips and at most one 40px key (`key sm`).
- Create's header (a session chip, kind tabs and the workflow ▾) replaces the 40px hero title (open point 26).

The consumer provides the title, the context chip, the tabs and the actions.

## As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `PageHeader({title, context, tabs, search, children})` in `kit.tsx`: 60px (`h-header`), the title in `text-display`, then the context chip, the tabs, search, a grow, the actions.
- On Gallery, one line (short search, Kind with Audio ▾, Filter, View ▾ holding Group and Sort with Longest, Upload, Select, the count), Models (Models · LoRAs, search, Host chip, Downloads N while downloads run, Folders N ⌄), each Settings section, Create (session ▾ | kind seg with kind dots ▸ workflow ▾ … Studio | Graph, memory), Magic and the Timeline (their own compact headers).
- Pipeline pages use Crumbs in its place.

- Hosts (plan 83, built): Running N, Queued N and ⓘ as the context; at the right the Link chip (ChipPopup) and the 40px
  key "Add a machine".
