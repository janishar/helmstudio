-- +goose Up
-- The Mixer's stretch versions (API 1.174, plan 85; contracts/README.md "Mixer: stretch, sidechain and record"): a
-- stretch is a media job of kind stretch (its source in source_take_id, its key {ratio, semitones, formants} here); its
-- version is an audio take with stretch {of, ratio, semitones, formants}, hidden from the gallery, deleted with its source.
ALTER TABLE media_jobs ADD COLUMN stretch jsonb;
CREATE INDEX media_jobs_stretch ON media_jobs (source_take_id, created_at DESC) WHERE kind = 'stretch';
ALTER TABLE takes ADD COLUMN stretch jsonb;
CREATE INDEX takes_stretch_of ON takes ((stretch->>'of')) WHERE stretch IS NOT NULL AND deleted_at IS NULL;

-- +goose Down
DROP INDEX takes_stretch_of;
ALTER TABLE takes DROP COLUMN stretch;
DROP INDEX media_jobs_stretch;
ALTER TABLE media_jobs DROP COLUMN stretch;
