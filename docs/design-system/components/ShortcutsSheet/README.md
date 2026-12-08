# ShortcutsSheet

The shared keys sheet (plan 62, RedesignDialogs 4.7, TimelinePipelinesDeep TD11; `ShortcutsSheet` in `web_service/components/shortcuts.tsx`, `.sks`). Opens on `?` in Magic and the Timeline.

- A Modal titled Shortcuts with a Mac | Windows seg (the viewer's own first).
- Three columns of groups (20px row, 28px column gap); a group heading 12px 600 `t2`; each row a 13px label then its key caps.
- A cap (`kbd`): min 20px, 20px tall, `s3`, radius 5, 11px mono `t1`. `cap()` turns Mod, Shift, Option, Delete, Enter, Escape into ⌘ ⇧ ⌥ ⌫ ↵ ⎋ or Ctrl, Shift, Alt, Delete, Enter, Esc.
- Magic's groups follow the shared menu order (`MAGIC_SHORTCUTS`); the Timeline's are Play, Edit, Mark, Tools, View, Sequence. The Timeline's own sheet is gone.

The consumer provides the groups (`[title, [label, keys][]][]`).
