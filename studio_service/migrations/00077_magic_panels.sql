-- +goose Up
-- Storyboard panels (contracts/README.md "Magic: storyboard panels", API 1.127, plan 50 as plan 51 phase 3): a frame's
-- run of one panel (its id; `label` keeps the look it drew in, film or sketch).
ALTER TABLE magic_runs ADD COLUMN panel text;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN panel;
