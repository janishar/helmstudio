-- +goose Up
-- A board's canvas changes (API 1.112, plan 43; contracts/README.md "Magic: canvas"): each run keeps the canvas it was
-- made for. Rows from before take the board's target, which could not change then.
ALTER TABLE magic_runs ADD COLUMN width int, ADD COLUMN height int, ADD COLUMN fps int;
UPDATE magic_runs m SET width = (b.doc->'target'->>'width')::int, height = (b.doc->'target'->>'height')::int,
	fps = (b.doc->'target'->>'fps')::int FROM magic_boards b WHERE b.id = m.board_id;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN width, DROP COLUMN height, DROP COLUMN fps;
