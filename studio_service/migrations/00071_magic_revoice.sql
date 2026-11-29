-- +goose Up
-- Revoice in Magic (contracts/README.md "Revoice: Magic and the Timeline", API 1.123): a shot's revoice run is one of
-- its block's runs; revoice_of is the take it changed.
ALTER TABLE magic_runs ADD COLUMN revoice_of uuid;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN revoice_of;
