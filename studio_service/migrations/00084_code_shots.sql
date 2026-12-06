-- +goose Up
-- Code shots (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer"): a code shot's run keeps where
-- its writer is (step, round, stills, tokens, its style and writer, the bundle once packed); null for every other run.
-- A run whose code step is not render is held: the dispatcher never releases it.
ALTER TABLE runs ADD COLUMN code jsonb;
CREATE INDEX runs_code_held ON runs (id) WHERE status = 'queued' AND code IS NOT NULL AND code->>'step' <> 'render';

-- +goose Down
DROP INDEX runs_code_held;
ALTER TABLE runs DROP COLUMN code;
