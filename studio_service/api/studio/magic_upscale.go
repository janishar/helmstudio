package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Upscale in Magic (API 1.124, plan 48 phase 2; contracts/README.md "Upscale: Magic"): a shot's Upscale… as a board
// run (upscale_of the take, its key in magic_runs.upscale), and Draft, then upscale: the shot run at the draft size
// (draft true, the upscale to queue in magic_runs.upscale), its take upscaled to the canvas when it succeeds
// (ChainUpscale, from the projector).

// upscaleKey is an upscale's reuse key (an upscale run's), or the upscale a draft run queues (a draft run's; Error
// when it could not be made).
type upscaleKey struct {
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Model  string `json:"model"`
	Tiles  string `json:"tiles"`
	Error  string `json:"error,omitempty"`
}

// reusedUpscale is the take of a succeeded upscale run of block b from take at key, still on the block ("" none).
func reusedUpscale(b *magic.Block, runs []magicRunRow, take string, key upscaleKey) string {
	for i := len(runs) - 1; i >= 0; i-- {
		r := runs[i]
		if r.Block != b.ID || r.Status != "succeeded" || deref(r.UpscaleOf) != take || r.Upscale == nil ||
			r.Upscale.Width != key.Width || r.Upscale.Height != key.Height || r.Upscale.Model != key.Model ||
			key.Tiles != "" && r.Upscale.Tiles != key.Tiles {
			continue
		}
		for _, t := range r.Takes {
			if slices.Contains(b.Takes, t) {
				return t
			}
		}
	}
	return ""
}

// takeHash is the inputs hash of the run of block b that made take, else the block's now.
func takeHash(d magic.Doc, b *magic.Block, runs []magicRunRow, take string) string {
	for _, r := range runs {
		if r.Block == b.ID && slices.Contains(r.Takes, take) {
			return r.InputsHash
		}
	}
	return inputsHash(d, b)
}

// pinTake pins take on block b as studio's write (an upscale reused, nothing run).
func pinTake(ctx context.Context, tx pgx.Tx, row *boardRow, b *magic.Block, take string) error {
	doc := row.doc()
	nb := findBlock(doc, b.ID)
	if nb == nil || deref(nb.Pinned) == take {
		return nil
	}
	nb.Pinned = &take
	undo, redo, err := boardPointers(ctx, tx, row.ID, row.Revision)
	if err != nil {
		return err
	}
	return storeBoard(ctx, tx, row, doc, write{by: "studio", ops: "pin"}, undo, redo)
}

// boardUpscaleRun makes the upscale of take on block b as one of its board runs (upscale_of, its key), hashed hash.
func (s *Service) boardUpscaleRun(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, d magic.Doc,
	b *magic.Block, take, hash string, plan dto.UpscalePlan, workflow registry.Workflow, node string) (dto.Run, error) {
	session, err := boardSession(ctx, tx, row)
	if err != nil {
		return dto.Run{}, err
	}
	run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: workflow.ID,
		Inputs: upscaleInputs(workflow, node, take, plan)})
	if err != nil {
		return run, err
	}
	key, _ := json.Marshal(upscaleKey{Width: plan.Width, Height: plan.Height, Model: plan.Model, Tiles: plan.Tiles})
	_, err = tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, width,
		height, fps, upscale_of, upscale) VALUES ($1, $2, $3, $4, $5, -1, $6, $7, $8, $9, $10, $11)`, run.ID, row.OwnerID,
		row.ID, b.ID, hash, common.ViaOf(caller.Via), d.Target.Width, d.Target.Height, d.Target.FPS, take, key)
	return run, err
}

// MagicUpscale is POST …/magic/boards/{id}/blocks/{block}/upscale (API 1.124): the shot's shown take upscaled as a
// board run, or its plan (plan: true); a matching upscale still on the block is pinned and nothing runs. takeID, when
// given (the Assistant's), must be the shown take.
func (s *Service) MagicUpscale(ctx context.Context, caller common.Caller, id, block, takeID string, body *dto.MagicUpscale) (*dto.UpscalePlan, dto.MagicRunStarted, error) {
	out := dto.MagicRunStarted{Started: []dto.MagicStarted{}, Skipped: []dto.MagicSkipped{}}
	if !s.registry.Ready() {
		return nil, out, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var plan dto.UpscalePlan
	var run *dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if err := boardAt(ctx, tx, row, body.Revision); err != nil {
			return err
		}
		d := row.doc()
		b := findBlock(d, block)
		if b == nil {
			return errNotFound
		}
		name := strings.Split(b.Name, " · ")[0]
		take := b.Shown()
		switch {
		case b.Kind != "video":
			return network.NewUnprocessableError(name+" is not a shot", nil)
		case take == "":
			return network.NewUnprocessableError(name+" has no take yet", nil)
		case d.IsOff(b):
			return network.NewUnprocessableError(name+" is turned off", nil)
		case takeID != "" && takeID != take:
			return network.NewUnprocessableError(name+" shows another take: pass its shown take", nil)
		}
		runs, err := boardRuns(ctx, tx, row.ID, d)
		if err != nil {
			return err
		}
		if !body.Plan && blockStatuses(d, runs)[b.ID].Status == "running" {
			return network.NewConflictError(name+" is already running", nil)
		}
		t, err := readUpscaleTake(ctx, tx, caller.ID, take)
		if err != nil {
			return err
		}
		if why := upscaleCheck(t, cmp.Or(deref(body.Model), "3b")); why != "" {
			return network.NewUnprocessableError(why, nil)
		}
		var workflow registry.Workflow
		var node string
		if plan, workflow, node, err = s.upscalePlan(ctx, tx, caller.ID, t, body.Request(), &d.Target); err != nil || body.Plan {
			return err
		}
		key := upscaleKey{Width: plan.Width, Height: plan.Height, Model: plan.Model, Tiles: plan.Tiles}
		if done := reusedUpscale(b, runs, take, key); done != "" {
			if err := pinTake(ctx, tx, &row, b, done); err != nil {
				return err
			}
			out.Board, err = s.boardDTO(ctx, tx, row)
			return err
		}
		if err := planRefused(plan); err != nil {
			return err
		}
		made, err := s.boardUpscaleRun(ctx, tx, caller, &row, d, b, take, takeHash(d, b, runs, take), plan, workflow, node)
		if err != nil {
			return err
		}
		run = &made
		out.Started = append(out.Started, dto.MagicStarted{Block: b.ID, RunID: made.ID})
		out.Board, err = s.boardDTO(ctx, tx, row)
		return err
	})
	if err != nil {
		return nil, out, err
	}
	if body.Plan {
		return &plan, out, nil
	}
	if run != nil {
		err = s.placeQueued(ctx, run)
	}
	return nil, out, err
}

// ------------------------------------------------------------------ Draft, then upscale

// draftFor is block b's Draft, then upscale when it applies (API 1.124): a video shot on a model run by a runner
// (not a server env) with a width and height field, no own size in its request, on a canvas bigger than the draft.
func draftFor(ws []registry.Workflow, d magic.Doc, b *magic.Block) *magic.Draft {
	g := d.DraftOf(b)
	if g == nil || isDialogue(b) || isCodeShot(b) { // API 1.138: a Code shot renders at its size
		return nil
	}
	if _, ok := reqNumber(b.Request, "width"); ok {
		return nil
	}
	if _, ok := reqNumber(b.Request, "height"); ok {
		return nil
	}
	w, _ := magicModel(ws, b.Kind, b.Request)
	_, hasW := w.Standard.Fields["width"]
	_, hasH := w.Standard.Fields["height"]
	if !hasW || !hasH || w.Env == "server" || min(d.Target.Width, d.Target.Height) <= g.Height {
		return nil
	}
	return g
}

// draftDoc is d with the canvas at draft g's size: the canvas's shape, its short side g.Height (the model's grid
// then snaps it, standardInputs).
func draftDoc(d magic.Doc, g *magic.Draft) magic.Doc {
	dd := d.Clone()
	short := float64(min(d.Target.Width, d.Target.Height))
	k := float64(g.Height) / short
	dd.Target.Width, dd.Target.Height = int(math.Round(float64(d.Target.Width)*k)), int(math.Round(float64(d.Target.Height)*k))
	return dd
}

// currentDraft is the take of block b's newest succeeded draft run made from its inputs as they are, still on the
// block ("" none).
func currentDraft(d magic.Doc, b *magic.Block, runs []magicRunRow) string {
	for i := len(runs) - 1; i >= 0; i-- {
		r := runs[i]
		if r.Block != b.ID || !r.Draft || r.Status != "succeeded" || !sameInputs(d, b, r.InputsHash) {
			continue
		}
		for _, t := range fitTakes(b, r) {
			if slices.Contains(b.Takes, t) {
				return t
			}
		}
	}
	return ""
}

// upscaleDraft is Run on a block whose draft is current (API 1.124): when its shown take is not that draft's upscale
// at the canvas and model, the draft is upscaled again (a match still on the block is pinned instead); done reports
// that, else Run makes a new draft.
func (s *Service) upscaleDraft(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, d magic.Doc, b *magic.Block, g *magic.Draft) ([]dto.Run, bool, error) {
	runs, err := boardRuns(ctx, tx, row.ID, d)
	if err != nil {
		return nil, false, err
	}
	draft := currentDraft(d, b, runs)
	if draft == "" {
		return nil, false, nil
	}
	w, h := magic.Snap8(d.Target.Width), magic.Snap8(d.Target.Height)
	key := upscaleKey{Width: w, Height: h, Model: g.Model}
	shown := shownTake(b)
	if done := reusedUpscale(b, runs, draft, key); done == shown {
		return nil, false, nil // already the final take: Run again makes a new draft
	} else if done != "" {
		return nil, true, pinTake(ctx, tx, row, b, done)
	}
	t, err := readUpscaleTake(ctx, tx, caller.ID, draft)
	if err != nil {
		return nil, false, err
	}
	model := g.Model
	plan, workflow, node, err := s.upscalePlan(ctx, tx, caller.ID, t, &dto.UpscaleRequest{
		Size: &dto.UpscaleSize{Named: "canvas"}, Model: &model}, &d.Target)
	if err != nil {
		return nil, false, err
	}
	if plan.Reason != nil {
		return nil, false, nil // refused: Run makes a new draft (its upscale's refusal is then the block's error)
	}
	run, err := s.boardUpscaleRun(ctx, tx, caller, row, d, b, draft, takeHash(d, b, runs, draft), plan, workflow, node)
	return []dto.Run{run}, true, err
}

// ChainUpscale queues a draft run's upscale when it succeeds (API 1.124; the projector calls it in the transaction
// that made run terminal): the draft's first take to the board's canvas as it is then, as a board run of its block, made
// as the run's owner. One that cannot be made leaves the draft as the block's take, the reason kept on the draft's
// row (its block's status error).
func (s *Service) ChainUpscale(ctx context.Context, tx pgx.Tx, run model.Run) error {
	if run.Status != "succeeded" {
		return nil
	}
	if err := s.chainRegen(ctx, tx, run); err != nil { // API 1.155: a mix's regenerate moves on
		return err
	}
	if err := s.chainExport(ctx, tx, run); err != nil { // API 1.124 (phase 3): Upscale them first's export
		return err
	}
	var boardID, block, hash string
	var via *string
	var key upscaleKey
	err := tx.QueryRow(ctx, `SELECT board_id::text, block, inputs_hash, via, upscale FROM magic_runs WHERE run_id = $1
		AND owner_id = $2 AND draft AND upscale IS NOT NULL`, run.ID, run.OwnerID).Scan(&boardID, &block, &hash, &via, &key)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	// as the owner, in a savepoint: a refusal is kept on the draft's row, never the projector's failure
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	if _, err := sp.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.role', 'user', true)`, run.OwnerID); err != nil {
		return err
	}
	made, why, err := s.chainIn(ctx, sp, common.Caller{ID: run.OwnerID, Via: deref(via)}, run.ID, boardID, block, hash, key)
	var refused *network.APIError
	if errors.As(err, &refused) && refused.Code < 500 {
		why, err = refused.Message, nil
	}
	if err != nil || why != "" {
		if rerr := sp.Rollback(ctx); rerr != nil {
			return rerr
		}
		if err != nil {
			return err
		}
		key.Error = why
		raw, _ := json.Marshal(key)
		_, err = tx.Exec(ctx, `UPDATE magic_runs SET upscale = $2 WHERE run_id = $1`, run.ID, raw)
		return err
	}
	if err := sp.Commit(ctx); err != nil {
		return err
	}
	if made != "" {
		log.Printf("magic: draft run %s queued its upscale %s", run.ID, made)
	}
	_, err = tx.Exec(ctx, `SELECT set_config('app.user_id', '', true), set_config('app.role', 'system', true)`)
	return err
}

// chainIn makes the upscale of draft run runID's take on its block (the run's id, or why not in words).
func (s *Service) chainIn(ctx context.Context, tx pgx.Tx, caller common.Caller, runID, boardID, block, hash string, key upscaleKey) (string, string, error) {
	var take string
	err := tx.QueryRow(ctx, `SELECT take_id::text FROM run_outputs WHERE run_id = $1 AND take_id IS NOT NULL
		ORDER BY idx LIMIT 1`, runID).Scan(&take)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "the draft made no take", nil
	} else if err != nil {
		return "", "", err
	}
	row, err := readBoard(ctx, tx, boardID, true)
	if errors.Is(err, errNotFound) {
		return "", "", nil // the board is gone: the draft stays in the gallery
	} else if err != nil {
		return "", "", err
	}
	d := row.doc()
	b := findBlock(d, block)
	if b == nil {
		return "", "", nil
	}
	// a draft already stale queues nothing: its block off, its inputs changed, Draft, then upscale turned off, or a
	// newer draft asked for
	var newer bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM magic_runs WHERE board_id = $1 AND block = $2 AND draft
		AND created_at > (SELECT created_at FROM magic_runs WHERE run_id = $3))`, boardID, block, runID).Scan(&newer); err != nil {
		return "", "", err
	}
	switch {
	case d.IsOff(b):
		return "", "the block is off", nil
	case !sameInputs(d, b, hash):
		return "", "the inputs changed", nil
	case draftFor(s.registry.Workflows(), d, b) == nil:
		return "", "Draft, then upscale is off", nil
	case newer:
		return "", "a newer draft", nil
	}
	t, err := readUpscaleTake(ctx, tx, caller.ID, take)
	if err != nil {
		return "", "", err
	}
	if why := upscaleCheck(t, key.Model); why != "" {
		return "", why, nil
	}
	// at the canvas as it is now (it may have changed while the draft ran), so magic_runs' size is the upscale's
	plan, workflow, node, err := s.upscalePlan(ctx, tx, caller.ID, t, &dto.UpscaleRequest{
		Size: &dto.UpscaleSize{Named: "canvas"}, Model: &key.Model, Tiles: &key.Tiles}, &d.Target)
	if err != nil {
		return "", "", err
	}
	if plan.Reason != nil {
		return "", *plan.Reason, nil
	}
	run, err := s.boardUpscaleRun(ctx, tx, caller, &row, d, b, take, hash, plan, workflow, node)
	return run.ID, "", err
}
