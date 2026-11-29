-- +goose Up
-- 00067's backfill ran under forced row-level security and set no rows, so no run from before API 1.112 had its canvas
-- and boards resized since never showed "made at". Each such run takes the board's target from the last revision saved
-- at or before it started (the board's current target when none is older). set_config is local to this transaction.
SELECT set_config('app.role', 'system', true);
UPDATE magic_runs m SET width = (t->>'width')::int, height = (t->>'height')::int, fps = (t->>'fps')::int
FROM (
	SELECT r.run_id, coalesce(
		(SELECT v.doc->'target' FROM magic_board_revisions v
			WHERE v.board_id = r.board_id AND v.saved_at <= r.created_at ORDER BY v.revision DESC LIMIT 1),
		(SELECT b.doc->'target' FROM magic_boards b WHERE b.id = r.board_id)) AS t
	FROM magic_runs r WHERE r.width IS NULL AND r.asset IS NULL
) s
WHERE m.run_id = s.run_id AND s.t IS NOT NULL;

-- +goose Down
SELECT 1;
