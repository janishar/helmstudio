-- +goose Up
-- Saved sheet layouts (contracts/README.md "Magic: sheets", Saved layouts; API 1.129, plan 57 follow-up): a spec kept
-- under a name for its owner's next assets of its kind. One name per owner and kind, in any case.
CREATE TABLE magic_sheet_layouts (
    id       uuid PRIMARY KEY,
    owner_id uuid NOT NULL,
    kind     text NOT NULL CHECK (kind IN ('character', 'prop', 'place')),
    name     text NOT NULL,
    spec     jsonb NOT NULL,
    made_at  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX magic_sheet_layouts_name ON magic_sheet_layouts (owner_id, kind, lower(name));
ALTER TABLE magic_sheet_layouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE magic_sheet_layouts FORCE ROW LEVEL SECURITY;
CREATE POLICY owner ON magic_sheet_layouts USING (app_can_see(owner_id)) WITH CHECK (app_can_see(owner_id));

-- +goose Down
DROP TABLE magic_sheet_layouts;
