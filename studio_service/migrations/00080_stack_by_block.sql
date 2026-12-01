-- +goose Up
-- Stack by block (contracts/README.md "Stacks", owner 2026-12-01: "yes stack by block"): a take of a Magic board's run
-- (not Make views: an asset's run) stacks on the earliest live take of the same kind of the same board, block and
-- panel, so one panel or one shot is one stack; else as before (its run's first take of its kind, else its own id).
-- Versions (Upscale, Revoice) still join their parent's stack in gallery.Record, and their runs never set a block's
-- stack (their parent may be from outside the board). Two runs of a new panel finishing at once may make two stacks.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION takes_stack_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stack_id IS NULL AND NEW.run_id IS NOT NULL THEN
    NEW.stack_id := (SELECT s.stack_id FROM magic_runs m
      JOIN magic_runs o ON o.board_id = m.board_id AND o.block = m.block AND o.panel IS NOT DISTINCT FROM m.panel
        AND o.asset IS NULL AND o.upscale_of IS NULL AND o.revoice_of IS NULL
      JOIN takes s ON s.run_id = o.run_id AND s.kind = NEW.kind AND s.deleted_at IS NULL AND s.id <> NEW.id
      WHERE m.run_id = NEW.run_id AND m.asset IS NULL AND m.upscale_of IS NULL AND m.revoice_of IS NULL
      ORDER BY s.created_at, s.id LIMIT 1);
  END IF;
  IF NEW.stack_id IS NULL THEN
    NEW.stack_id := coalesce((SELECT s.stack_id FROM takes s WHERE NEW.run_id IS NOT NULL AND s.run_id = NEW.run_id
      AND s.kind = NEW.kind AND s.id <> NEW.id ORDER BY s.output_idx, s.created_at, s.id LIMIT 1), NEW.id);
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd

-- the backfill, as System (forced row-level security; set_config is local to this transaction): per board, block,
-- panel and kind, every stack holding one of its takes moves to the stack of its earliest live take (earliest take
-- when all are deleted), with the takes stacked under them (a tool's edit). cover_at is kept: the cover stays the
-- member made cover last.
SELECT set_config('app.role', 'system', true);
WITH g AS (
  SELECT t.id, t.owner_id, t.stack_id, t.kind, t.created_at, t.deleted_at, m.board_id, m.block, m.panel
  FROM takes t JOIN magic_runs m ON m.run_id = t.run_id AND m.asset IS NULL AND m.upscale_of IS NULL
    AND m.revoice_of IS NULL
), target AS (
  SELECT DISTINCT ON (board_id, block, panel, kind) board_id, block, panel, kind, stack_id
  FROM g ORDER BY board_id, block, panel, kind, deleted_at IS NOT NULL, created_at, id
), moves AS (
  SELECT DISTINCT ON (g.stack_id) g.owner_id, g.stack_id AS old, target.stack_id AS new FROM g
  JOIN target ON target.board_id = g.board_id AND target.block = g.block AND target.panel IS NOT DISTINCT FROM g.panel
    AND target.kind = g.kind
  ORDER BY g.stack_id, g.created_at, g.id
)
UPDATE takes t SET stack_id = moves.new FROM moves WHERE t.stack_id = moves.old AND t.owner_id = moves.owner_id
  AND moves.old <> moves.new;

-- +goose Down
-- the stack ids before cannot be told apart again: only the rule goes back
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION takes_stack_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stack_id IS NULL THEN
    NEW.stack_id := coalesce((SELECT s.stack_id FROM takes s WHERE NEW.run_id IS NOT NULL AND s.run_id = NEW.run_id
      AND s.kind = NEW.kind AND s.id <> NEW.id ORDER BY s.output_idx, s.created_at, s.id LIMIT 1), NEW.id);
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd
