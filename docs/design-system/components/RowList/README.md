# RowList

Settings' and Models' row lists (plan 62, RedesignHubSystem S4, ModelsSystem M3, M10; `.rows` in `globals.css`): one panel, a row per item, its ⋯ at the end.

- The list: `s1`, radius 24 with a 10 bottom-left, 6px padding, 2px gaps.
- A row: min 56px, radius 14 with a 6 bottom-left; the name (13px 600), its tags (`.tg`: 11px `t2` pills on `s5`: kind, Assistant, Personal, disabled, remote off, add-on), one mono line (`.ln`: address, models, host or key file, timeout), then the ⋯ (`.mo`). Hover or current: `s3`.
- The row's right-click and ⋯ open the same shared menu. No buttons in the row.
- Used by Providers, Plugins, LoRAs (Yours · Shared with counts; uploads in progress above), a model's variants and its Add-ons (dashed rows). Empty: EmptyState.

The consumer provides the rows and each row's menu.

- 2026-12-08: Plugins rows lead with the kind's glyph alone, name, kind tag and status on one line, a one-line description under it (SettingsSection).

- 2026-12-13 (plan 78, board Storage; built in `components/storage.tsx`): size rows: a kind square, a count and a right mono size before the ⋯; a row opens (chevron) to 34px sub-rows; a dashed row for what is not the app's (StorageBar).
