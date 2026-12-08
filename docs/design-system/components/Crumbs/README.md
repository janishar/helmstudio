# Crumbs

The pipeline pages' breadcrumb in place of a PageHeader title (plan 62, RedesignPipelinesEntry P5; `Crumbs` in `web_service/components/kit.tsx`, `.crumbs`).

- A link per level above (13px `t2`, `t1` on hover), a 14px chevron after each, then the page's own name as its `h1` in `text-display` `t1`.
- `after` sits on the same line: a version, or a row's stepper ("‹ Row 7 of 500 ›").
- Used on the pipeline editor (with its title menu), a batch, Pick ("… › Batch 12 › Pick") and a row's execution page.

The consumer provides `trail` (label, href pairs), `title` and `after`.
