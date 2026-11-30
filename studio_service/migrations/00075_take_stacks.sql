-- +goose Up
-- Stacks (API 1.126, plan 49 phase 2; contracts/README.md "Stacks"): a take's versions and seeds share a stack_id.
-- The rule lives in two triggers so every path that stores a take or a lineage edge follows it:
--   * a new take: its run's first take of its kind's stack (seeds), else its own id;
--   * a first-parent edge (idx 0) to a parent of the same kind, from a take made without a run (a tool's edit, Save
--     with the video, an import's lineage that lands later): the child, and the takes stacked under it, move to the
--     parent's stack. A run's take is stacked by gallery.Record (Output.Version: Upscale, Revoice, Make views, an
--     offered edit given its take directly); exports, baked clips and a reference's takes never follow a parent.
-- cover_at: Make cover (TakePatch cover) marks the stack's cover; the latest one wins.
ALTER TABLE takes ADD COLUMN stack_id uuid, ADD COLUMN cover_at timestamptz;

-- +goose StatementBegin
CREATE FUNCTION takes_stack_new() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stack_id IS NULL THEN
    NEW.stack_id := coalesce((SELECT s.stack_id FROM takes s WHERE NEW.run_id IS NOT NULL AND s.run_id = NEW.run_id
      AND s.kind = NEW.kind AND s.id <> NEW.id ORDER BY s.output_idx, s.created_at, s.id LIMIT 1), NEW.id);
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER takes_stack_new BEFORE INSERT ON takes FOR EACH ROW EXECUTE FUNCTION takes_stack_new();

-- +goose StatementBegin
CREATE FUNCTION take_parents_stack() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF NEW.idx <> 0 THEN
    RETURN NEW;
  END IF;
  SELECT p.stack_id INTO target FROM takes p JOIN takes c ON c.id = NEW.take_id
    WHERE p.id = NEW.parent_id AND p.kind = c.kind AND p.stack_id <> c.stack_id
      AND c.run_id IS NULL AND c.source IN ('tool', 'create', 'import');
  IF target IS NOT NULL THEN
    UPDATE takes SET stack_id = target WHERE id = NEW.take_id OR (stack_id = NEW.take_id AND owner_id = NEW.owner_id);
  END IF;
  RETURN NEW;
END $$;
-- +goose StatementEnd
CREATE TRIGGER take_parents_stack AFTER INSERT ON take_parents FOR EACH ROW EXECUTE FUNCTION take_parents_stack();

-- the backfill, as System (forced row-level security; set_config is local to this transaction): each take's stack is
-- the top of its same-kind first-parent chain, following only versions (the triggers' takes without a run; a run's
-- Upscale, Revoice or Make views; offered edits from before are not told apart from references here, so they stay
-- alone); a chain top that is not its run's first take of its kind joins that one
SELECT set_config('app.role', 'system', true);
WITH RECURSIVE up (id, top, depth) AS (
  SELECT id, id, 0 FROM takes
  UNION ALL
  SELECT up.id, e.parent_id, up.depth + 1 FROM up
    JOIN takes c ON c.id = up.top
    JOIN take_parents e ON e.take_id = c.id AND e.idx = 0
    JOIN takes p ON p.id = e.parent_id AND p.kind = c.kind
  WHERE up.depth < 50 AND ((c.run_id IS NULL AND c.source IN ('tool', 'create', 'import'))
    OR c.made_with->>'workflow_id' IN ('revoice', 'revoice-audio', 'echo-revoice', 'echo-revoice-audio', 'upscale',
      'echo-upscale')
    OR EXISTS (SELECT 1 FROM magic_runs m WHERE m.run_id = c.run_id AND m.asset IS NOT NULL))
)
UPDATE takes t SET stack_id = s.top
FROM (SELECT DISTINCT ON (id) id, top FROM up ORDER BY id, depth DESC) s WHERE t.id = s.id;
UPDATE takes t SET stack_id = f.stack_id
FROM takes h
JOIN LATERAL (SELECT s.stack_id FROM takes s WHERE s.run_id = h.run_id AND s.kind = h.kind
  ORDER BY s.output_idx, s.created_at, s.id LIMIT 1) f ON true
WHERE h.run_id IS NOT NULL AND h.stack_id = h.id AND f.stack_id <> h.id AND t.stack_id = h.id;
ALTER TABLE takes ALTER COLUMN stack_id SET NOT NULL;
CREATE INDEX takes_stack ON takes (owner_id, stack_id, created_at DESC) WHERE deleted_at IS NULL AND ready;

-- +goose Down
DROP INDEX takes_stack;
DROP TRIGGER take_parents_stack ON take_parents;
DROP FUNCTION take_parents_stack;
DROP TRIGGER takes_stack_new ON takes;
DROP FUNCTION takes_stack_new;
ALTER TABLE takes DROP COLUMN cover_at, DROP COLUMN stack_id;
