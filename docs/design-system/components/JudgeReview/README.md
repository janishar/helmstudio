# JudgeReview

Picking and judging a batch's candidates (plan 62, RedesignPipelinesEntry P5, P7, RedesignTimelinePipelinesDeep PD4, PD7; `components/pipelines/review.tsx`, `judge-test.tsx`).

- **Pick** is a culling screen: Crumbs ("… › Batch 12 › Pick"), Memory · N, "3 of 20"; a strip of waiting rows (and those picked here, done); the row's candidates as a grid filling the page, each with its judge checks ("Hands ✓ Text ✗") and the judge's pick marked; Note, Reject R, Agree A, Pick ↵.
- Keys: arrows move, Space picks, Enter sends, R rejects, A agrees, F full screen, J / K the next and previous row. A row leaves once picked; the last ends "Batch 12 · all picked".
- **Judge attempts** (PD7): tabs per attempt, the takes as a grid.
- **Test on takes** (PD4) inline in the Judge's Model tab: "Test · 4 takes · 1 kept", Test again, Clear; a line per take: Kept / Pass / Fail, its number, the failed must and the reason. The picker without its help line.
- **Run again** (PD8): two choices in a dialog. A batch row's one main button by state (Pick · 4, Retry failed, Resume, Open collection, Run again) beside its ⋯.
