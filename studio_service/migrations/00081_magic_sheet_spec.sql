-- +goose Up
-- Sheet specs (contracts/README.md "Magic: sheets", API 1.128, plan 57): the spec a Make views run draws an asset's
-- sheet in (MagicSheetSpec), then, when its take lands, with the boxes found on the picture or layout_off; it goes on
-- the asset's `specs` by take, and back there when an undo or restore puts the take back. NULL: a named view, or a
-- run from before 1.128 (its sheet reads as its kind's default spec).
ALTER TABLE magic_runs ADD COLUMN spec jsonb;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN spec;
