# SlowmoFill

alpha.16 row 9, plan 79; docs/mock/SlowmoFill.dc.html SF1, SF2, SF6, SF9, SF10. Built on feat/slowmo: `components/slowmo.tsx` (SlowmoDialog, SlowmoConfirm), `lib/slowmo.ts`; the `sfi`, `sfms`, `best`, `sfdim` classes in globals.css. Reuses UpscaleDialog's
classes (`upd`, `upm`, `df`, `foot`).

- **The popup** ("Slow-mo", "Shot 2 · 0.5×" in mono `t2`): a Modal 600px; head tile `sfi` (amber → `a2`, lucide Clock). Three option cards in one row (`sfms`): Repeat frames "Now"; RIFE with the `a1` DEFAULT tag and its
  estimate; GIMM-VFI with a grey BEST tag and its estimate. The picked card has the `a1` ring. Foot: Cancel, Fill
  (`key`). No scroll.
- **Greyed card**: 45 % opacity, its reason in amber `why`: "Not downloaded · Models" (a link), "Runner off",
  "NVIDIA only", "Not in this build". The pick falls to the next card that can run, else Repeat frames. When the
  span itself cannot fill ("Over 20 s", "Not a video") both model cards show that reason and Repeat frames is picked.
- **Delete version confirm** (SF6): the shared confirm, "Delete RIFE · 0.5×?", "Used by 2 clips", Cancel, Delete
  in coral; then the toast "Deleted · Shot 2 on Original".
- **Plain drag** (SF9, SF10): above the cards a `seg` for the extra length, Slow-mo (preselected) | Black (Magic) or
  Keep 5.0 s (the Timeline). The other picked: the cards at 40 % (`sfdim`), the key reads Done.
- **Magic drag** (SF9): the drag tip adds the rate ("Trim end · 5.0 s → 10.0 s · 0.5×"); the dashed `a1` outline and grip are not drawn yet.
- **Delete unused confirm** (SF6C): the shared confirm, "Delete 3 unused? · 1.2 GB", "Keeps RIFE · 0.5× and
  Original", Delete in coral; then the toast "Deleted 3 · 1.2 GB".
