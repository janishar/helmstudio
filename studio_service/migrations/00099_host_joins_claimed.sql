-- +goose Up
-- Plan 83 review fix: a join token allows one login (the callout claims it). 00098 has the column for a new
-- database; a database that ran 00098 before the fix gets it here.
ALTER TABLE host_joins ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

-- +goose Down
SELECT 1; -- the column belongs to 00098 on a new database
