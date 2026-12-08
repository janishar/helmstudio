# StateDot

A batch's state as a 7px dot and a word (plan 62, RedesignPipelinesEntry P1, P6; `StateDot` in `components/pipelines/batch-menu.tsx`, `.sdot`).

- 12px 500, the dot in `currentColor`: `t2` (Done, Stopped, Paused), `warn` (`.wait`: Waiting, Picking), `linked` (`.run`: Running), `bad` (`.bad`: Failed).
- The batch's reason on hover (`title`).
- On the Batches table, the batch page and Recent batches. Open question: Run on and the folder menus may get the same dots.

The consumer provides the batch.
