-- +goose Up
-- ACE Music songs (API 1.170, plan 81; contracts/README.md "ACE Music songs"): state {key, bytes} is the Retake state an
-- ACE Music take keeps beside its WAV (<prefix><n>.state.zip under the same owner prefix: upstream's session state.npz
-- and events.jsonl). Never served; a take with one is an ACE Music take (POST /runs refuses ace-music-retake on any
-- other: 422 "ACE Music takes only"). The sweep deletes it with the take. Null for every other take.
ALTER TABLE takes ADD COLUMN state jsonb;

-- +goose Down
ALTER TABLE takes DROP COLUMN state;
