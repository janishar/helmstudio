# EmptyState

What a list says when it has nothing to show (plan 62, RedesignDialogs 4.4): one short `t2` line and one action, centred.

- Empty: the line and the way to add one: "Nothing yet" + Upload, "No sequences" + New sequence, "No boards" + New board, "No batches" + New batch, "No looks" + New look. No explaining sentence.
- Filtered to nothing: "No match" + Clear.
- Loading is not an empty state: show the skeleton (`sk`, `skg`; RedesignDialogs 4.5), a shimmer of the cards to come, never the word "Loading…".

The consumer provides the line and the action.

## Redesign (plan 62)

Replaces the one-sentence empty state ("Nothing here yet. What you make in Create lands here…") and the 13 "Loading…" lines.

### As built (plan 62, rounds 1–2)

Merged on alpha.11 (tip 4616a2bc, API 1.145). The code is the reference where this differs from the Redesign lines above.

- `EmptyState({children, action})` in Gallery, Pipelines, Magic import and Look book, Elements, Looks, the @ menu, Models ("No models yet · Open Hosts"), LoRAs, Providers, Plugins, Sequences.
- `Skeleton` (the `sk` shimmer) replaces ten "Loading…" lines; `EditorSkeleton` for Magic and the Timeline; picker tiles, graph nodes and menu rows shimmer the same way. Reduced motion stops the shimmer.
