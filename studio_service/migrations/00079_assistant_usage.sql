-- +goose Up
-- The Assistant chip (contracts/README.md "Assistant: context and cache", API 1.127): the chat's last model call, its
-- prompt tokens and cache hits, from evt.assistant.step's usage.
ALTER TABLE assistant_threads ADD COLUMN usage jsonb;

-- +goose Down
ALTER TABLE assistant_threads DROP COLUMN usage;
