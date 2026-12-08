# SubmitEgress

What leaves the machine, as a chip in New batch's footer (plan 62, RedesignTimelinePipelinesDeep PD9, docs/mock/SubmitEgress.dc.html; `Egress` in `components/pipelines/new-batch.tsx`).

- A 40px chip: "Local only ⌄" when no node calls out, "Remote ⌄" when one does, "Checking…" while it reads. Only for a pipeline with a model or custom node.
- Its popover (340 wide, `pop`, above the chip): a line per node ("Decide · check", where its calls go, `linked` when remote), "sends …", its load; the remote worst case against the caps; "Reserved: …" for local servers; "Nothing leaves the machine" when empty. No runner: "No runner".
- **New batch** (RedesignDialogs 4.2): Rows, the value per line and Seeds on one line, Lines | CSV | Grid as a seg, the lines growing; the Modal foot with the count, this chip, Cancel and the key.

The consumer provides the pipeline, its egress, the reserved memory and the row count.
