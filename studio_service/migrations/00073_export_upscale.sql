-- +goose Up
-- Export's Upscale them first (contracts/README.md "Upscale: the Timeline and Export", API 1.124): an export job that
-- waits for its clips' upscale runs: {model, host, waiting, runs: [{clip, run_id, take_id, shot}]}; while waiting it
-- is queued and not sent.
ALTER TABLE media_jobs ADD COLUMN upscale jsonb;

-- +goose Down
ALTER TABLE media_jobs DROP COLUMN upscale;
