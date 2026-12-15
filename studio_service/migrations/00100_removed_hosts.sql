-- +goose Up
-- Plan 83 review fix: a removed app host's name, kept 2 h (its keys stay in the KV hosts up to their 1 h age and come
-- back into studio's registry at a restart): only keys written after removed_at make the name known again.
CREATE TABLE removed_hosts (
    host       text PRIMARY KEY,
    removed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- +goose Down
DROP TABLE removed_hosts;
