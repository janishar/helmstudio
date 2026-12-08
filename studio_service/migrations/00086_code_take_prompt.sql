-- +goose Up
-- A code shot's take names its prompt (plan 62 G12, alpha.12 row 25): the projector now copies runs.code's prompt into
-- made_with.prompt; the takes made before get it here.
UPDATE takes t SET made_with = jsonb_set(t.made_with, '{prompt}', to_jsonb(r.code->>'prompt'))
FROM runs r
WHERE t.run_id = r.id AND t.made_with IS NOT NULL AND t.made_with->>'prompt' IS NULL
  AND coalesce(r.code->>'prompt', '') <> '';

-- +goose Down
SELECT 1;
