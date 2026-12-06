package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
)

// Export's Upscale them first (API 1.124, plan 48 phase 3; contracts/README.md "Upscale: the Timeline and Export"):
// the V1 clips below the canvas upscaled first, one run each in the sequence's session; the export job waits queued
// (media_jobs.upscale, not sent) until the last succeeds (ChainUpscale → chainExport, from the projector), then the
// clips' takes are replaced in one revision and the job is planned and sent. One that fails or stops fails the job
// (runEnded → exportUpscaleEnded).

// exportUpscale is media_jobs.upscale.
type exportUpscale struct {
	Model   string           `json:"model"`
	Host    *string          `json:"host,omitempty"` // the export's Run on
	Waiting bool             `json:"waiting"`
	Runs    []exportUpscaled `json:"runs"`
}

type exportUpscaled struct {
	Clip   string `json:"clip"`
	RunID  string `json:"run_id"`
	TakeID string `json:"take_id"` // the take it upscales
	Shot   string `json:"shot"`    // "Shot 2", for the failure's words
}

// shotNames are V1's clips' "Shot n" (their number, else their place).
func shotNames(doc timeline.Doc) map[string]string {
	out := map[string]string{}
	if len(doc.Tracks) == 0 {
		return out
	}
	for i, c := range doc.Tracks[0].Clips {
		n := c.Number
		if n == 0 {
			n = i + 1
		}
		out[c.ID] = fmt.Sprintf("Shot %d", n)
	}
	return out
}

// upscaleTakeOf is a take row as the upscale route reads it.
func upscaleTakeOf(row gallerymodel.Take) upscaleTake {
	var v struct {
		Frames    int     `json:"frames"`
		DurationS float64 `json:"duration_s"`
		FPS       float64 `json:"fps"`
	}
	_ = json.Unmarshal(row.Video, &v)
	if v.Frames == 0 { // no frame count: its length at its fps (24 when unknown)
		v.Frames = int(math.Round(v.DurationS * cmp.Or(v.FPS, 24)))
	}
	return upscaleTake{Kind: row.Kind, SessionID: row.SessionID, Title: row.Title, Width: deref(row.Width),
		Height: deref(row.Height), Frames: v.Frames, Seconds: v.DurationS}
}

// belowCanvas are doc's V1 clips (on, not offline) whose video take is smaller than the canvas on a side and could be
// upscaled to it, with the upscale's estimate at model.
func belowCanvas(doc timeline.Doc, rows map[string]gallerymodel.Take, model string) []dto.BelowCanvas {
	out := []dto.BelowCanvas{}
	if len(doc.Tracks) == 0 {
		return out
	}
	w, h := doc.Target.Width, doc.Target.Height
	for _, c := range doc.Tracks[0].Clips {
		row, ok := rows[c.Take()]
		if !ok || c.Off || c.Offline {
			continue
		}
		t := upscaleTakeOf(row)
		if upscaleCheck(t) != "" || sizeReason(w, h, t) != nil {
			continue
		}
		tiled := float64(w*h)/1e6 > untiledMaxMP // ponytail: Auto without the host's budget; the run's plan resolves it
		_, seconds := upscaleCost(model, tiled, w, h, max(t.Frames, 1))
		out = append(out, dto.BelowCanvas{Clip: c.ID, TakeID: row.ID, Width: t.Width, Height: t.Height, Seconds: seconds})
	}
	return out
}

// waitingUpscale reports whether job is an export still waiting for its upscales.
func waitingUpscale(job mediaRow) bool {
	var u exportUpscale
	return len(job.Upscale) > 0 && json.Unmarshal(job.Upscale, &u) == nil && u.Waiting
}

// exportUpscales starts the upscale of each of p's below_canvas clips and stores the export job waiting for them.
func (s *Service) exportUpscales(ctx context.Context, tx pgx.Tx, caller common.Caller, row timelineRow, p planned,
	body *dto.TimelineExportCreate) (mediaRow, []dto.Run, error) {
	session, err := s.timelineSession(ctx, tx, &row)
	if err != nil {
		return mediaRow{}, nil, err
	}
	canvas := &magic.Target{Width: p.doc.Target.Width, Height: p.doc.Target.Height}
	model, names := body.Upscale.Model, shotNames(p.doc)
	u := exportUpscale{Model: model, Host: body.Host, Waiting: true, Runs: []exportUpscaled{}}
	var runs []dto.Run
	for _, b := range p.out.BelowCanvas {
		plan, workflow, node, err := s.upscalePlan(ctx, tx, caller.ID, upscaleTakeOf(p.rows[b.TakeID]),
			&dto.UpscaleRequest{Size: &dto.UpscaleSize{Named: "canvas"}, Model: &model}, canvas)
		if err != nil {
			return mediaRow{}, nil, err
		}
		if plan.Reason != nil {
			why := names[b.Clip] + ": " + *plan.Reason
			if plan.Host == nil {
				return mediaRow{}, nil, network.NewConflictError(why, nil)
			}
			return mediaRow{}, nil, network.NewUnprocessableError(why, nil)
		}
		run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: workflow.ID,
			Inputs: upscaleInputs(workflow, node, b.TakeID, plan)})
		if err != nil {
			return mediaRow{}, nil, err
		}
		runs = append(runs, run)
		u.Runs = append(u.Runs, exportUpscaled{Clip: b.Clip, RunID: run.ID, TakeID: b.TakeID, Shot: names[b.Clip]})
	}
	raw, _ := json.Marshal(u)
	parents, _ := json.Marshal([]string{})
	job, err := insertMediaJob(ctx, tx, mediaRow{ID: utility.NewID(), OwnerID: caller.ID, Kind: "export", Host: p.env.Host,
		Env: p.env.Env, TimelineID: &row.ID, TimelineName: &row.Name, Revision: &row.Revision, Parents: parents, Upscale: raw,
		Settings: settingsJSON(p.rules.Settings)},
		mediaCommand{}) // not sent: chainExport sends it
	return job, runs, err
}

// waitingFor is the waiting export job (locked) that run is one of the upscales of; errNotFound when none.
func waitingFor(ctx context.Context, tx pgx.Tx, runID string) (mediaRow, exportUpscale, error) {
	var u exportUpscale
	job, err := one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE kind = 'export' AND status = 'queued'
		AND (upscale->>'waiting')::boolean AND upscale->'runs' @> jsonb_build_array(jsonb_build_object('run_id', $1::text))
		FOR UPDATE`, runID)
	if err == nil {
		err = json.Unmarshal(job.Upscale, &u)
	}
	return job, u, err
}

// exportUpscaleEnded fails the export waiting for run when run ended without succeeding (runEnded calls it).
func exportUpscaleEnded(ctx context.Context, tx pgx.Tx, run model.Run) error {
	if run.Status == "succeeded" {
		return nil
	}
	job, u, err := waitingFor(ctx, tx, run.ID)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	why := "stopped"
	if run.Status == "failed" {
		why = "it failed"
		if run.Error != nil {
			why = *run.Error
		}
	}
	shot := "a shot"
	for _, r := range u.Runs {
		if r.RunID == run.ID {
			shot = r.Shot
		}
	}
	u.Waiting = false
	raw, _ := json.Marshal(u)
	if _, err := tx.Exec(ctx, `UPDATE media_jobs SET upscale = $2 WHERE id = $1`, job.ID, raw); err != nil {
		return err
	}
	return endMedia(ctx, tx, &job, "failed", map[string]string{"class": "input", "detail": "Upscale of " + shot + ": " + why})
}

// chainExport sends the export waiting for run once its last upscale succeeded (the projector's Chain, in the
// transaction that made run terminal): as the owner, in a savepoint; a refusal fails the job with its words.
func (s *Service) chainExport(ctx context.Context, tx pgx.Tx, run model.Run) error {
	job, u, err := waitingFor(ctx, tx, run.ID)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	ids := []string{}
	for _, r := range u.Runs {
		ids = append(ids, r.RunID)
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM runs WHERE id = ANY($1::uuid[]) AND status <> 'succeeded'`, ids).
		Scan(&open); err != nil || open > 0 {
		return err
	}
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	if _, err := sp.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.role', 'user', true)`, job.OwnerID); err != nil {
		return err
	}
	err = s.sendWaiting(ctx, sp, job, u)
	var refused *network.APIError
	var edit *TimelineEditError
	if errors.As(err, &refused) && refused.Code < 500 || errors.As(err, &edit) {
		if rerr := sp.Rollback(ctx); rerr != nil {
			return rerr
		}
		u.Waiting = false
		raw, _ := json.Marshal(u)
		if _, err := tx.Exec(ctx, `UPDATE media_jobs SET upscale = $2 WHERE id = $1`, job.ID, raw); err != nil {
			return err
		}
		if err := endMedia(ctx, tx, &job, "failed", map[string]string{"class": "input", "detail": err.Error()}); err != nil {
			return err
		}
	} else if err != nil {
		return err
	} else if err := sp.Commit(ctx); err != nil {
		return err
	} else {
		log.Printf("timelines: export %s sent after its %d upscales", job.ID, len(u.Runs))
	}
	_, err = tx.Exec(ctx, `SELECT set_config('app.user_id', '', true), set_config('app.role', 'system', true)`)
	return err
}

// sendWaiting replaces each upscaled clip's take (those still holding the take they were upscaled from) in one
// revision, then plans the export at that revision and sends it as job.
func (s *Service) sendWaiting(ctx context.Context, tx pgx.Tx, job mediaRow, u exportUpscale) error {
	row, err := readTimeline(ctx, tx, deref(job.TimelineID), true)
	if errors.Is(err, errNotFound) {
		return network.NewNotFoundError("the sequence is gone", nil)
	} else if err != nil {
		return err
	}
	doc := row.doc()
	var ops []timeline.Op
	ids := docTakeIDs(doc)
	for _, r := range u.Runs {
		var made string
		err := tx.QueryRow(ctx, `SELECT take_id::text FROM run_outputs WHERE run_id = $1 AND take_id IS NOT NULL
			ORDER BY idx LIMIT 1`, r.RunID).Scan(&made)
		if errors.Is(err, pgx.ErrNoRows) {
			return network.NewConflictError("Upscale of "+r.Shot+": it made no take", nil)
		} else if err != nil {
			return err
		}
		for _, c := range doc.Tracks[0].Clips {
			if c.ID == r.Clip && c.Take() == r.TakeID {
				ops, ids = append(ops, timeline.Op{Op: "replace", Clip: r.Clip, TakeID: made}), append(ids, made)
			}
		}
	}
	if len(ops) > 0 {
		rules, rows, err := loadTakes(ctx, tx, row.OwnerID, ids)
		if err != nil {
			return err
		}
		next, _, err := applyOps(doc, ops, rules, rows)
		if err != nil {
			return err
		}
		before := row.Revision // Undo goes back before it
		if err := store(ctx, tx, &row, next, write{by: "studio", ops: "replace"}, &before, nil); err != nil {
			return err
		}
	}
	p, err := s.plan(ctx, tx, row, row.Revision, row.doc(), &dto.TimelineExportCreate{Host: u.Host,
		Settings: exportSettings(job.Settings)})
	if err != nil {
		return err
	}
	if len(p.out.Blocked) > 0 {
		return network.NewConflictError(p.out.Blocked[0].Message, nil)
	}
	j, command, err := exportJob(p, row, job.ID)
	if err != nil {
		return err
	}
	u.Waiting = false
	raw, _ := json.Marshal(u)
	if _, err := tx.Exec(ctx, `UPDATE media_jobs SET host = $2, env = $3, revision = $4, parents = $5, mode = $6, frames = $7,
		upscale = $8, heard_at = clock_timestamp() WHERE id = $1`, job.ID, j.Host, j.Env, j.Revision, j.Parents, j.Mode,
		j.Frames, raw); err != nil {
		return err
	}
	command.host, command.env = j.Host, j.Env
	return enqueueMedia(ctx, tx, job.ID, job.OwnerID, command)
}
