-- +goose Up
-- Assistant background runs (API 1.169, plan 80; contracts/README.md "Assistant: background runs"): a run the chat
-- stopped waiting on (its await answered still_running) is watched here; its end writes the chat's result card and
-- may start a run_done turn. `next` is the turn command kept from the results that moved it (as a steer's `next`).
CREATE TABLE assistant_runs (
    thread_id  uuid NOT NULL REFERENCES assistant_threads ON DELETE CASCADE,
    owner_id   uuid NOT NULL,
    run_id     uuid NOT NULL,
    title      text NOT NULL,
    state      text NOT NULL DEFAULT 'running',          -- running | done | failed | cancelled
    stopped    boolean NOT NULL DEFAULT false,           -- its wait was stopped: never continues by itself
    read       boolean NOT NULL DEFAULT false,           -- its end went to the model in a turn
    next       jsonb NOT NULL,                           -- cmd.assistant.turn data to start a run_done turn from
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    ended_at   timestamptz,
    PRIMARY KEY (thread_id, run_id)
);
CREATE INDEX assistant_runs_run ON assistant_runs (run_id) WHERE state = 'running';
ALTER TABLE assistant_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE assistant_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY owner ON assistant_runs USING (app_can_see(owner_id)) WITH CHECK (app_can_see(owner_id));

ALTER TABLE assistant_entries ADD COLUMN run jsonb;           -- an entry of kind run: AssistantRunCard

-- +goose Down
ALTER TABLE assistant_entries DROP COLUMN run;
DROP TABLE assistant_runs;
