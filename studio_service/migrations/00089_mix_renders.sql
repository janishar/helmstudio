-- +goose Up
-- The Mixer's render (API 1.149, plan 64 phase 5; contracts/README.md "Mixer: render"): a media job of kind mix keeps
-- its mix (revision and mode in the job's own columns; a send's sequence in timeline_id once made).
ALTER TABLE media_jobs ADD COLUMN mix_id uuid;
CREATE INDEX media_jobs_mix ON media_jobs (mix_id, created_at DESC) WHERE kind = 'mix';

-- +goose Down
DROP INDEX media_jobs_mix;
ALTER TABLE media_jobs DROP COLUMN mix_id;
