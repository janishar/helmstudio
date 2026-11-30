-- +goose Up
-- Magic sheets (contracts/README.md "Magic: sheets and the Look book", API 1.127, plan 51 phase 1): a Make views run
-- of an asset's sheet whose take goes first on the asset's sheet.
ALTER TABLE magic_runs ADD COLUMN first boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN first;
