-- +goose Up
-- A user entry's attached text files and PDFs, as text (API 1.146, alpha.12 row 4): [{name, text, pages?}], kept so a
-- steer sent as the next message still carries them; the API shows only their names and sizes.
ALTER TABLE assistant_entries ADD COLUMN files jsonb;

-- +goose Down
ALTER TABLE assistant_entries DROP COLUMN files;
