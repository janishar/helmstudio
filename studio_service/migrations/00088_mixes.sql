-- +goose Up
-- Mixes (API 1.148, plan 64 phase 2; contracts/README.md "Mixer"): one document per mix, edited by named ops, stored
-- as revisions (the last 100) with the undo and redo pointers, as a Magic board (00058). Owner-scoped by app_can_see,
-- so another user's mix is 404.
CREATE TABLE mixes (
    id         uuid PRIMARY KEY,
    owner_id   uuid NOT NULL,
    name       text NOT NULL,
    doc        jsonb NOT NULL,                               -- MixDoc at revision
    revision   int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deleted_at timestamptz                                   -- soft delete
);
CREATE INDEX mixes_owner ON mixes (owner_id, updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE mix_revisions (
    mix_id      uuid NOT NULL REFERENCES mixes ON DELETE CASCADE,
    owner_id    uuid NOT NULL,
    revision    int NOT NULL,
    doc         jsonb NOT NULL,
    by          text NOT NULL,                               -- user | studio
    via         text,                                        -- a user write: web | api | mcp | assistant
    ops_summary text NOT NULL,                               -- an /edits call's op names, else the write's kind
    undo_to     int,
    redo_to     int,
    saved_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (mix_id, revision)
);

-- +goose StatementBegin
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mixes', 'mix_revisions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY owner ON %I USING (app_can_see(owner_id)) WITH CHECK (app_can_see(owner_id))', t);
  END LOOP;
END $$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE mix_revisions, mixes;
