-- +goose Up
-- Revoice (contracts/README.md "Revoice", API 1.122; plan 47): a take's scans per separator,
-- {"<separator>": {run_id, max_speakers, scan?}}: the scan run, its hint, and its answer once read (then kept).
ALTER TABLE takes ADD COLUMN speakers jsonb;

-- +goose Down
ALTER TABLE takes DROP COLUMN speakers;
