# PipelineGraph

The pipeline editor: the graph, its header and the 340 inspector (plan 62, RedesignPipelinesEntry P3, P4, RedesignTimelinePipelinesDeep PD2–PD6; `components/pipelines/editor.tsx`, `canvas.tsx`, `studio.tsx`, `chat.tsx`, `memory.tsx`).

- **Header**: Crumbs with the title menu, Saved, the facts, the problems chip and its menu, Director, Studio | Graph, the memory chip, Run ⌘↵ (its key drawn once hydrated).
- **Canvas** fills the page; the last batch is a drawer. The node menu has Disconnect (`node.disconnect`) and Remove (was Delete step).
- **Inspector** (340): nothing selected, the title, Remote calls and the keys; a node's head "Kind Title ⋯", its settings as InspectorRows, Next under them, its problem count. Judge: Checks | Outcome | Model tabs; Agent: Task | Tools | Limits (each fits 900 without scrolling). Inputs' columns one line each (name, Type ⌄ with ✓, label), + Column. Remote calls a seg, providers as checked rows, Calls and Tokens; "No providers · Settings › Providers". Memory node: Read | Write seg, Key, Newest, Open memory. Output: Collection; Next none. The model choice is a row whose menu gives each model its second line (where it runs). Words cut to the board's (Column, Label, Seeds, Picked, None, Retry, + Check, + Route, Max).
- **Add node**: lines in two words (runs workflow, waits for pick, checks takes, rewrites text, routes rows, reads memory, LLM with tools, names collection).
- **Studio view** (PD5): steps as chips with their menu (Open in graph, Run, Rename, Remove ⌫; `step.*`), + Step; the composer's workflow and seeds chips; the aside as Create's; empty "No takes" with Run step N. References / Quality layout not built.
- **Memory dialog** (PD2): Examples | Notes with counts; a line's menu Edit, Copy, Delete ⌫; edit in place; Note [Add]. `PATCH /v1/studio/memory/{item_id}`.
- **Director** (PD6): "Director · Batch", its state and wakes "3/100", ×; a notice as a "—" line; tool calls folded under "2 tool calls ›"; a message's right-click Copy; No messages; Message and Send ⌘↵.

### As built (plan 62, round 3)

- **Add node** (PD3.13, 260px): each line a kind tag (`kc n-<kind>`: 22px, 7px corners, 11/700, the kind colour 28% over `s3`) then its two words in `t2`. Colours: inputs `#9fb0c6`, step `#6cc4ff`, gate `#f2b84b`, judge `#d59bf6`, write `#b9e37a`, decide `#ff8552`, memory `#7af5d6`, agent `#ff7fa8`, output `#c9ced9`, custom `#a7b0c2`.
