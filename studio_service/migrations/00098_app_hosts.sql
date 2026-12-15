-- +goose Up
-- App-added hosts (API 1.173, plan 83; contracts/README.md "App-added hosts"). The deployment's, like host_settings:
-- no owner, admin API only, read and written as the service (System). A host row is an app-added machine (added app,
-- with its machine kind) or only a label for any other host (added config: the stack's own or a make-secrets host).
CREATE TABLE hosts (
    host       text PRIMARY KEY,
    label      text,                                         -- shown in the name's place; null = the name
    added      text NOT NULL CHECK (added IN ('app', 'config')),
    machine    text CHECK (machine IN ('nvidia', 'mac')),    -- app only
    link       text CHECK (link IN ('tunnel', 'direct')),    -- app only: how its command joins
    ssh        jsonb,                                        -- tunnel: {target, port}
    hostname   text,                                         -- the machine's own name, from its last join
    created_by uuid,                                         -- the admin
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    joined_at  timestamptz,                                  -- its last redeemed token
    CHECK ((added = 'app') = (machine IS NOT NULL AND link IS NOT NULL))
);

CREATE TABLE host_creds (                                    -- an app host's NATS logins: runner_<host>_<env>
    host text NOT NULL REFERENCES hosts ON DELETE CASCADE,
    env  text NOT NULL,
    hash text NOT NULL,                                      -- argon2id (PHC string) of the password
    PRIMARY KEY (host, env)
);

CREATE TABLE host_joins (                                    -- an app host's current join token (a new one replaces it)
    host       text PRIMARY KEY REFERENCES hosts ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,                         -- sha256 hex of the token; the token is never kept
    machine    text NOT NULL,
    expires_at timestamptz NOT NULL,
    claimed_at timestamptz,                                  -- its one join login (the callout); a second is refused
    used_at    timestamptz                                   -- redeemed (only a claimed token is)
);

-- +goose Down
DROP TABLE host_joins, host_creds, hosts;
