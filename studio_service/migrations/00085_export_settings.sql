-- +goose Up
-- Export settings (API 1.140, plan 61; contracts/README.md "Timeline: export settings"): an export's settings as
-- resolved (MediaJob.settings); null for an export made without them and every other job.
ALTER TABLE media_jobs ADD COLUMN settings jsonb;

-- +goose Down
ALTER TABLE media_jobs DROP COLUMN settings;
