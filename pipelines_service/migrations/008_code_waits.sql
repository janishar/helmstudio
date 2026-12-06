-- API 1.137 (plan 59): a code shot waiting at its stills, its page kept as a bundle: a restart resumes the wait from
-- here (the same round, stills and bundle) instead of writing the shot again. Cleared at every end of the shot.
CREATE TABLE IF NOT EXISTS code_waits (
    run_id uuid PRIMARY KEY,
    round  integer NOT NULL,
    stills jsonb NOT NULL,                         -- the round's stills [{t, key}]
    bundle jsonb NOT NULL,                         -- pack's reply: {bundle_key, manifest_key, manifest, sha256}
    at     timestamptz NOT NULL DEFAULT now()
);
