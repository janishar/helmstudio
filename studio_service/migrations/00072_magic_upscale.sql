-- +goose Up
-- Upscale in Magic (contracts/README.md "Upscale: Magic", API 1.124): a shot's upscale run is one of its block's runs
-- (upscale_of the take it upscaled, upscale its key: width, height, model, tiles); a Draft, then upscale pair's draft
-- run has draft true and upscale the upscale it queues when it succeeds.
ALTER TABLE magic_runs ADD COLUMN upscale_of uuid, ADD COLUMN draft boolean NOT NULL DEFAULT false,
    ADD COLUMN upscale jsonb;

-- +goose Down
ALTER TABLE magic_runs DROP COLUMN upscale_of, DROP COLUMN draft, DROP COLUMN upscale;
