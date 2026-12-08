-- +goose Up
-- Regenerate part (API 1.153, plan 66 phase 3; contracts/README.md "Mixer: regenerate"): one row per regenerate of a
-- mix's clip, its runs chained by the projector (repaint, then split, then place). `plan` keeps what was asked and
-- resolved (the clips with their takes, the song, the range in take seconds, the split model) and, per song run,
-- its split run and the take filed. Owner-scoped by app_can_see. A done one is deleted; a failed one stays until
-- cleared.
CREATE TABLE mix_regens (
    id         uuid PRIMARY KEY,
    owner_id   uuid NOT NULL,
    mix_id     uuid NOT NULL REFERENCES mixes ON DELETE CASCADE,
    state      text NOT NULL DEFAULT 'running',            -- running | failed
    error      text,
    plan       jsonb NOT NULL,
    run_ids    uuid[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX mix_regens_mix ON mix_regens (mix_id, created_at);
CREATE INDEX mix_regens_runs ON mix_regens USING gin (run_ids);

ALTER TABLE mix_regens ENABLE ROW LEVEL SECURITY;
ALTER TABLE mix_regens FORCE ROW LEVEL SECURITY;
CREATE POLICY owner ON mix_regens USING (app_can_see(owner_id)) WITH CHECK (app_can_see(owner_id));

-- +goose Down
DROP TABLE mix_regens;
