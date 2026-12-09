-- +goose Up
-- Models: off (API 1.161, plan 70): each user's own off models, by model id. Row-level security on owner_id.
CREATE TABLE model_off (
    owner_id   uuid NOT NULL,
    model      text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (owner_id, model)
);
ALTER TABLE model_off ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_off FORCE ROW LEVEL SECURITY;
CREATE POLICY owner ON model_off USING (app_can_see(owner_id)) WITH CHECK (app_can_see(owner_id));

-- +goose Down
DROP TABLE model_off;
