-- +goose Up
-- Your own subscription for your own jobs (contracts/README.md "Sessions: named by your own subscription", API 1.119):
-- the caller's own switches, kept with their own Assistant choice (a shared pick deletes the row: both off).
ALTER TABLE assistant_personal
    ADD COLUMN name_sessions boolean NOT NULL DEFAULT false, -- their new untitled sessions named through it
    ADD COLUMN run_pipelines boolean NOT NULL DEFAULT false; -- their pipeline steps on Auto run on it

-- +goose Down
ALTER TABLE assistant_personal DROP COLUMN name_sessions, DROP COLUMN run_pipelines;
