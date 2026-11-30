-- +goose Up
-- Old Magic boards go (plan 51 "Old boards", owner: "delete older boards no migration"; API 1.127): every board made
-- before this release loses its revisions, snapshots, runs index, sends and document. Its row stays as a deleted,
-- emptied record, so its session stays hidden from Create's list and its takes stay in the Gallery (From: Magic, the
-- board's name in their titles; no Place link, as for any deleted board). Sequences already sent stay. Takes are not
-- touched. As System (forced row-level security; set_config is local to this transaction).
SELECT set_config('app.role', 'system', true);
DELETE FROM magic_snapshots;
DELETE FROM magic_board_revisions;
DELETE FROM magic_runs;
DELETE FROM magic_sends;
UPDATE magic_boards SET deleted_at = coalesce(deleted_at, clock_timestamp()), doc = '{}';

-- +goose Down
SELECT 1;
