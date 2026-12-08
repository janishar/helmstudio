# Execution

One row's execution page (plan 62, RedesignPipelinesEntry P5, P8, RedesignTimelinePipelinesDeep PD10; `Execution` in `components/pipelines/execution.tsx`).

- Crumbs: Pipelines › the pipeline › the batch › "‹ Row 7 of 500 ›"; J / K the next and previous row; "Go to row" with Row # and the next failed or waiting row.
- Attempts as tabs. The graph as the row ran it (passed nodes marked, untaken edges faint, the loop's count, the current node outlined), the step list, the chosen step's details.
- A step's right-click: Show state, Retry from here, Copy state (`step.*`, pressed by the Assistant). Studio | Graph opens the pipeline's Studio view; the memory chip is Create's.
