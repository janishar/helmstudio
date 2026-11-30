-- +goose Up
-- Auto mode's caps more lenient (owner, 2026-11-30: "make auto more lenient"; contracts/README.md "Assistant: Auto
-- mode"): the defaults go from 8 takes and 30 GPU minutes an hour to 40 and 120; a stored row still at the old
-- defaults moves up, a cap the admin set otherwise stays.
UPDATE assistant_settings SET limits = limits || '{"auto_takes_per_hour": 40}'::jsonb
WHERE (limits->>'auto_takes_per_hour')::int = 8;
UPDATE assistant_settings SET limits = limits || '{"auto_gpu_minutes_per_hour": 120}'::jsonb
WHERE (limits->>'auto_gpu_minutes_per_hour')::int = 30;

-- +goose Down
SELECT 1;
