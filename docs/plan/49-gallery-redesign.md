# 49 · Gallery redesign

Owner, 2026-11-30, with a screenshot of the Gallery: "gallery is getting overwhelming plan a better ui/ux". A plan
to choose from; nothing is built. Board: docs/mock/Gallery2.dc.html (frames 1 to 5 the merge, 6 A only, 7 B only).
Two directions were drafted on their own; this plan sets them side by side and recommends a merge.

## The problems, worst first

1. **One thing shows many times.** Every edit, upscale, revoice, retake and seed is its own tile; a Magic asset's
   views are separate tiles with the same title ("Toy repair shop (The cozy to…").
2. **Titles are cut-off prompts** (the first 80 characters), so tiles from one place all start the same.
3. **The second line says nothing.** "Qwen Image · Create" on almost every tile; Magic takes say "Create" too (they
   run in the board's hidden session and no Take field names the board).
4. **Audio tiles look the same.** Every voice orb and every sound orb is alike; you play each to find one.
5. **The filter bar is heavy**: Kind (6) + From (5) + Starred + This project, wrapping to two rows when the Assistant
   drawer is open.
6. **Lineage is hidden** in the inspector, one take at a time; the Upscaled and Revoiced text marks push out the
   second line.
7. **Wordy states**: "Loading…" text and a helper sentence when empty.

## The options

| | A · Fewer tiles | B · Find faster | **Merge (recommended)** |
|---|---|---|---|
| Idea | Each thing once; versions behind it | Sections and names to scan | A's stacks + B's names and place |
| Duplicates | **Stacks** (`×5`, offset edges) | Not fixed (only named better) | **Stacks** |
| Magic | **Board tile** (2×2 mosaic) | Place sub-headers; names at creation | **Place on line 2**, names at creation |
| Titles | First take's title | **Short name** (cut at `(` `:` `,`, 6 words) | **Short name** |
| Line 2 | Only what differs ("Upscaled · 2h") | **Place · time** | **Place · time** |
| Marks | Text tags kept | **Icons** (⇧ ✎ ◐) | **Icons** |
| Audio | Words on the face; rows when Kind is audio | Rows (List view) by default | **Words on the face; rows for Audio** |
| Bar | From becomes a menu chip; Stack toggle | Kind 4 (Audio sub-group); **Filter ▾ popover** (From, Starred, Place); Group; sizes | **Kind 4 + Filter ▾ + Stack toggle** |
| Grouping | — | **Day sections**, collapse | Skipped |
| Sizes | — | S / M / L / List | Skipped (List for audio only) |
| Inspector | **Versions strip**; board view | Prompt row, Place row, "From" thumbs | **Versions strip, Prompt, Place** |
| New menus | Stack, board, version | Section header, place | Stack, version, audio row, place |
| API | `stack_id`, `stack`, `board`, 3 params | `place`, places endpoint, Magic names | `stack_id`, `place`, places endpoint, Magic names |
| Size | ~23 h | ~17 h | **~26 h** |

## Recommendation: the merge

- **Stacks are the one change that makes the wall smaller.** B names things better but still shows every edit,
  upscale and seed; the screenshot's main problem is the count.
- **Place · time is the most useful second line.** It answers "where did this come from" for every take, Magic
  included, so A's board tile is not needed: a board's takes say its name, and Filter → Place narrows to it.
- **Short names and icon marks** are cheap (client only) and fix the "…" wall at once.
- **Skip day sections and tile sizes.** Sections break the grid's windowing (`useGridWindow` assumes one row
  height; it is the largest risk in B), and with stacks the wall is short enough to scan. Sizes add a control few
  will use; audio gets rows, which is where size mattered.
- Phase 1 is client only and can ship before the other agent's contract work lands.

## The merge, in short (board frames 1 to 5)

- **Bar** (one row): Gallery · Search · Kind (All | Images | Video | Audio; Audio shows Voice | Music | Sound) ·
  **Filter ▾** with a count · **Stack** toggle (Layers icon, on, remembered per viewer) · Upload · Select. Active
  filters show as chips with × under the bar.
- **Filter ▾**: From (Any, Create, Magic, Pipelines, Timeline, Uploads), Starred, Place (search, list with counts),
  Clear. Place replaces This project.
- **Tile**: picture; star top right; marks as icons bottom left (⇧ Upscaled, ✎ Edited, ◐ Revoiced, tooltips);
  length; `×N` bottom right and two offset edges for a stack. Name: the short name. Line 2: place · time (date when
  not today).
- **Stack**: the starred member, else the newest, is the cover. Click selects (inspector); double-click, Enter or
  `×N` opens it in the grid with a "Stack · Toy repair shop ×" chip; × or Esc goes back. Members show a label
  (Ref, Front, Side, Edit, Up, Seed 2).
- **Audio**: in a mixed grid the face is its words (first line of the text, 2 lines) with a mic or wave icon. Under
  Audio the grid becomes 44 px rows: ▶ · name · class · length · place · time · ★ or `×N`. Space plays. Rows are one
  height, so the window keeps working.
- **Inspector**: Versions strip (lineage order; clicking one shows it and the star and menu act on it), Prompt (3
  lines), Place (links to the board or project), Made with, Used in.
- **States**: skeleton tiles (no text); "Nothing yet" + Upload; "No match" + Clear; an opened stack that empties goes
  back by itself.
- **Menus** (shared menu, ContextMenus board too): stack tile = the cover's menu, then Open stack, Star all, Add all
  to timeline, Delete N takes… (confirm names the count); version = take menu + Show in stack, Make cover; audio row =
  Play, Revoice…, Star, Add to timeline, Delete; place (in Filter) = Only this, Open board/project.
- **Select**: a closed stack selects its cover only; the bulk bar counts members when a stack is picked whole.

## API and contract changes

Contract first (`contracts/openapi.yaml`), then `make contracts-check`; the version is the next free one after the
other agent's alpha.9 work.

| Change | A | B | Merge |
|---|---|---|---|
| `Take.stack_id` (uuid, always sent) + `Take.stack {count}` on list items | ✓ | | ✓ |
| `GET /takes` `stack=true` (one item per group), `stack_id=` (members) | ✓ | | ✓ |
| `Take.board {id, title}`, `board_id=` param | ✓ | | (covered by `place`) |
| `Take.place {kind: create, magic, batch; id; title}` | | ✓ | ✓ |
| `GET /v1/studio/takes/places?kind=&q=` (≤50, newest first, counts) | | ✓ | ✓ |
| `source=magic` (filter only; no new TakeSource) | ✓ | ✓ | ✓ |
| Magic take titles at creation ("Toy shop · Front", "Toy shop · Shot 3", block label); new takes only | | ✓ | ✓ |
| Assistant and helm mcp: `search_takes` gets `stack_id`, `place`; `list_places` tool | ✓ | ✓ | ✓ |

- **The stack rule**, set when a take is stored: same kind as its first parent (edit, upscale, revoice, retake,
  asset view) → the parent's `stack_id`; else the first take of its run (seeds); else its own id. A video made from
  an image starts a new stack. One column, an index on (owner, stack_id, created_at), a one-time backfill walking
  parents.
- **Grouping is on the server**: lists are newest first, so an edit's original is often on a later page; client
  grouping would give wrong counts. Filters apply to members before grouping (a stack shows when any member matches;
  its count is the matching members). The cursor gains the group key.
- **Place** is one join (session → MagicBoard.session_id, or batch); absent for uploads. Picking a place reuses the
  existing `session_id` and `batch_id` filters.

## Phases (agent-hours)

0. **Board and design system** (≈ 3 h): Gallery2 frames to the owner's picks; ContextMenus frames; the design
   system's TakeCard (stack, marks as icons, audio words), FilterChips (Filter ▾ and chips), new TakeRow; the artifact
   and docs/design-system together. Owner approves.
1. **Client only** (≈ 6 h): `shortName()` in lib/takes.ts (with a test), line 2 as time, icon marks, the bar (Kind 4,
   Filter ▾ with today's From, Starred, This project), audio words and rows, the Versions strip from parents and
   children (`GET /takes/{id}` has them), skeletons and states, the audio-row menu. Gate: web `make test lint`.
2. **Stacks** (≈ 9 h): contract, studio migration and backfill, the grouped query and cursor, contract tests, the
   stack tile, Stack toggle, opening a stack, stack and version menus, select rules, Assistant and MCP args.
3. **Place and Magic names** (≈ 6.5 h): `Take.place`, the places endpoint, `source=magic`, Place in Filter, place ·
   time on line 2, the inspector's Place row, the place menu, Magic titles at creation, `list_places`.
4. **Close** (≈ 1.5 h + the 16 min suite): full `make test` once, alpha.9 release-list rows, guides.

About 26 h. Phases 2 and 3 wait for the other agent's contract and studio work (or rebase on it).

## Risks

- **Hidden work**: a version is one click deeper. The starred cover and search finding members keep it down.
- **Stack rule edges**: a take with several parents follows only its first; a composite may stack under the wrong
  thing. Fixable in the backfill.
- **Counts change with filters** (`×5` in All, `×2` under Starred): consistent, may surprise.
- **Short names can collide** ("Toy shop" twice); place · time and the Magic names fix most; full title on hover.
- **Grouped query cost** on large galleries: the index covers it; check with EXPLAIN. Place needs
  MagicBoard.session_id indexed.
- **Deletes**: deleting a stack's first take must not strand its `stack_id`; deleting board takes may break blocks
  (Delete N takes… says how many are used in Magic).
- **Concurrent work**: another agent is in contracts/, studio_service and web_service now.

## Decisions (owner, 2026-11-30, asked one by one)

1. **The merge.** 2. **Stacks on by default** (remembered per viewer). 3. **Versions and seeds** stack (lineage: edits,
upscales, revoices, views; and a run's other seeds). 4. **Four kinds**: All, Images, Video, Audio (Voice, Music, Sound
inside Audio). 5. **Starred inside Filter**, shown as a chip on the bar while on. 6. **Skip** day sections, tile sizes
and the board tile. 7. **Build it all at once** (phases 1-3 together, shown when done), not phase 1 first.
8. **Audio keeps the current icons** (owner, on the board's audio row: "use current icon"): the voice orb (mic) and
the sound orb (wave) the Gallery's tiles use today, not the board's small waveform circle.

## Calls made

- Phase 1's place is what made the take (Create, Pipeline, Timeline, Upload, Import, Frame, Tools, Magic for a bake)
  until `Take.place` lands; the time is 24 h `14:02` today, the weekday this week, `3 Nov` this year, else with the
  year (decided while building, 2026-11-30).
- Short name: cut at the first `(` `:` `,`, then 6 words, no "…"; a title that starts with one of them stays whole
  (decided while building, 2026-11-30).
- Audio's second segment starts with All (label "All audio" for screen readers); Audio stays lit while a class is
  picked; Upload under a class still gives that class (decided while building, 2026-11-30).
- Voice and sound faces show their words; music keeps its album cover, which already carries its title (decided while
  building, 2026-11-30).
- Versions strip in phase 1: same-kind parents, the take, same-kind children (from `GET /takes/{id}`), labelled Up,
  Edit, Voice or the short name; hidden with fewer than two. Stacks replace it with the whole stack in phase 2
  (decided while building, 2026-11-30).
- The prompt in the inspector is three lines; a click shows it whole (decided while building, 2026-11-30).
- "Select several" is now "Select"; the empty inspector says "Pick a take" / "Pick takes" (decided while building,
  2026-11-30).
- The audio row's menu is the take menu cut to Play, Revoice…, Add to timeline, Star, Delete, so the Assistant
  presses the same ids; no new menu ids in phase 1 (decided while building, 2026-11-30).
- Phase 2, the stack rule lives in two database triggers (a new take: its run's first take of its kind, else itself;
  a first-parent edge to a same-kind parent from a take made without a run: a tool's edit, Save with the video, an
  import's lineage) and gallery.Record (a run's take joins its first parent's stack only as a version); migration
  00074 backfills the same way (decided while building, 2026-11-30; narrowed after review, same day).
- Only versions stack under a parent: Upscale, Revoice, Make views, a tool's edit, Save with the video, and outside
  Magic boards a workflow offered as a take's action (Edit, Repaint, Extend, Retake a section…) given that take
  directly, not by a mention. References (an element, a board frame's asset sheet, a style picture, a voice's clip),
  exports and baked clips never do: an export or a bake used to become its first clip's cover, and one reference used
  for 40 shots made one tile ×40. The backfill cannot tell an action's run from a reference run, so those old takes
  stay alone (decided while building, 2026-11-30).
- `stack` and `stack_id` are separate params: `stack_id` is a filter like any other (an opened stack, the Versions
  strip, the Assistant's `search_takes`); with `stack=true` too it gives that stack's cover alone (how a tile is read
  again after its cover is deleted). Both only on `GET /v1/studio/takes`, not on a session's takes (decided while
  building, 2026-11-30).
- Stacks are ordered by their newest matching member, so a new edit brings its stack to the top; the cursor carries
  that stack's sort keys and `stack_id` (decided while building, 2026-11-30).
- Make cover is `PATCH …/takes/{take_id}` `{cover: true}` (a `cover_at` stamp; the latest wins), so a star is not
  overloaded; the cover is then the starred newest, else the newest (decided while building, 2026-11-30).
- The Stack toggle is a Layers icon chip after Filter ▾; an opened stack's chip reads "Stack · <name>", the cover's
  short name before " · " (an upscale's size, a revoice's mark) (decided while building, 2026-11-30).
- Enter on a stack's tile opens it (a click selects, as before); a double-click opens a stack and still opens a single
  take's full preview (decided while building, 2026-11-30).
- An opened stack's members show their mark · time on line 2 (Up, Edit, Voice); the view names (Ref, Front, Side)
  come with phase 3's Magic names (decided while building, 2026-11-30).
- The bulk bar does not count a stack's members: a closed stack selects its cover only; Star all, Add all to timeline
  and Delete N takes… on the stack's menu act on the members that match the list's filters and search, the same N
  as the tile's ×N (at most 200) (decided while building, 2026-11-30).
- A new version made in the Gallery (Edit, Upscale, Revoice) joins its stack's tile, read again at once (the server
  knows a made cover and the filters' count); the 5 s refresh replaces a stack's tile when its cover changed and
  moves a stack that grew to the top (decided while building, 2026-11-30).
- The Versions strip reads the whole stack (up to 200, oldest first) for every take and hides when it is the take
  alone; the tile's ×N counts only the filtered members, so it cannot decide that (decided while building,
  2026-11-30).
- The Assistant's screen action `filter` takes `stack` (the toggle) and `stack_id` (open a stack); `search_takes` and
  helm mcp take `stack_id` (decided while building, 2026-11-30).
- Phase 3 stays in API 1.126 (unreleased, the same branch as stacks): `Take.place`, `place`, `source=magic` and
  GET /v1/studio/takes/places are additive there (decided while building, 2026-11-30).
- `Take.place` is computed when read (one subquery in the take columns), not stored: a pipeline take's batch, else a
  Create take's session as its board's or as a project; absent for uploads, imports, exports, frames, tools' takes and
  baked clips, and for a deleted board's takes (its link would be dead) (decided while building, 2026-11-30).
- Picking a place sends one `place=<id>` (the board, project or batch id), not `session_id`: a board's id stands for
  its hidden session on the server, so the client never needs that session (decided while building, 2026-11-30).
- `source=magic` is a board's run takes and baked clips (deleted boards too); `source=create` now leaves a board's run
  takes out, so From: Create is the Create screen's; `source` also accepts `tool` and `bake`, which the server
  refused before (decided while building, 2026-11-30).
- Magic names: a board run's take is "<board> · <block name>", a Make views take "<asset> · <view>", set by the
  projector for every output; a board's Revoice and Upscale keep their own titles (decided while building,
  2026-11-30).
- An opened stack's member and a Versions thumb show a Magic name's last part (Front, Side, Shot 3) when it has no
  mark (decided while building, 2026-11-30).
- Place in Filter ▾ is read when Filter is first opened, again 200 ms after its search changes; a plain click toggles
  that place with the other filters kept; the menu's Only this keeps only Kind and the sort (decided while building,
  2026-11-30).
- The place chip is the place's title alone ("Toy shop board", as the board's frame 4A); This project and the
  "last project" memory are gone (Place covers it) (decided while building, 2026-11-30).
- The inspector's Place row sits after the prompt, a link to the board, project or batch, with the place menu on
  right-click (decided while building, 2026-11-30).
- Place menu ids `place.only` and `place.open` ("on": place); the Assistant reaches the same through the screen
  action `filter`'s `place` and `list_places`, so press has no place target (decided while building, 2026-11-30).
