-- +goose Up
-- YuE2 songs (API 1.162, plan 69 phase 5; contracts/README.md "YuE2 songs"): score {key, bytes, plan} is the ABC side
-- file a YuE2 take was planned from (<prefix><n>.abc under the same owner prefix; Take.score). The sweep deletes it
-- with the take. Null for every other take.
ALTER TABLE takes ADD COLUMN score jsonb;

-- +goose Down
ALTER TABLE takes DROP COLUMN score;
