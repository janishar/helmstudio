-- +goose Up
-- Audio downloads (API 1.131, alpha.10 row 51): an audio media job keeps the format it makes of source_take_id; one
-- job per (take, format) is answered again while it runs or after it succeeded.
ALTER TABLE media_jobs ADD COLUMN format text;
CREATE INDEX media_jobs_audio ON media_jobs (source_take_id, format, created_at DESC) WHERE kind = 'audio';

-- +goose Down
DROP INDEX media_jobs_audio;
ALTER TABLE media_jobs DROP COLUMN format;
