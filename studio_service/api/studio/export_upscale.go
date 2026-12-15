package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Export's Upscale them first (API 1.124, plan 48 phase 3; contracts/README.md "Upscale: the Timeline and Export"):
// the V1 clips below the canvas (from 1.171 the output size, each at its own model: plan 82) upscaled first, one run each in the sequence's session; the export job waits queued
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
	Clip   string   `json:"clip"`
	RunID  string   `json:"run_id"`
	Model  string   `json:"model"`         // API 1.171: this clip's (Auto's pick)
	TakeID string   `json:"take_id"`       // the take it upscales
	Shot   string   `json:"shot"`          // "Shot 2", for the failure's words
	Was    *clipWas `json:"was,omitempty"` // the clip before its replace (alpha.18 row 3: a download puts it back)
}

// clipWas is a clip's length fields before the export's replace recomputed them.
type clipWas struct {
	In    *float64 `json:"in,omitempty"`
	Out   *float64 `json:"out,omitempty"`
	Hold  *float64 `json:"hold,omitempty"`
	Speed string   `json:"speed,omitempty"`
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

// exportChoices are Export's Upscale popup rows (API 1.171, plan 82), in its order; Off has none.
var exportChoices = []string{"auto", "anime", "general", "natural", "3b"}

// upscaleFit is a take of tw × th scaled to w × h by fit, its aspect kept, snapped to 8: crop covers, fit_width and
// fit_height to that side, contain inside (the export's fit does the rest).
func upscaleFit(fit string, tw, th, w, h int) (int, int) {
	sx, sy := float64(w)/float64(tw), float64(h)/float64(th)
	scale := min(sx, sy)
	switch fit {
	case "crop":
		scale = max(sx, sy)
	case "fit_width":
		scale = sx
	case "fit_height":
		scale = sy
	}
	return snap8(float64(tw) * scale), snap8(float64(th) * scale)
}

// takeFamily is the family of the workflow that made row: a code shot's code, else the registry's, else the id's first
// word ("" for an upload).
func (s *Service) takeFamily(row gallerymodel.Take) string {
	if len(row.Code) > 0 && string(row.Code) != "null" {
		return "code"
	}
	var made struct {
		WorkflowID string `json:"workflow_id"`
	}
	_ = json.Unmarshal(row.MadeWith, &made)
	templates := s.registry.Workflows()
	if i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == made.WorkflowID }); i >= 0 {
		return templates[i].Family
	}
	family, _, _ := strings.Cut(made.WorkflowID, "-")
	return family
}

// choiceWords are a popup row's words for upscalePick's why.
func choiceWords(why string) string {
	switch why {
	case natMacOnly:
		return "Mac only"
	case noUpscaler:
		return "No runner"
	}
	return why
}

// choiceRefused is the export's error for its greyed choice (README, Upscale: the Timeline and Export): the state is
// 409, the request's length or size 422.
func choiceRefused(why string) error {
	switch {
	case why == "Mac only":
		return network.NewConflictError(natMacOnly, nil)
	case why == "No runner":
		return network.NewConflictError(noUpscaler, nil)
	case strings.HasSuffix(why, " over 20 s") || strings.HasPrefix(why, "Over "):
		return network.NewUnprocessableError(why, nil)
	}
	return network.NewConflictError(why, nil)
}

// belowOutput are doc's V1 clips (on, not offline) whose video take is smaller than the output w × h, each at asked
// (absent or auto: Auto's pick for it) with its estimate; Export's Upscale rows; and why asked is greyed (nil: it can
// run, or nothing is below). API 1.171 (plan 82; before it below_canvas was the canvas's, up to 20 s).
func (s *Service) belowOutput(doc timeline.Doc, rows map[string]gallerymodel.Take, w, h int, asked string) ([]dto.BelowCanvas,
	[]dto.UpscaleChoice, *string) {
	out, choices := []dto.BelowCanvas{}, []dto.UpscaleChoice{}
	for _, m := range exportChoices {
		choices = append(choices, dto.UpscaleChoice{Model: m})
	}
	var takes []upscaleTake
	var families []string
	for i := 0; len(doc.Tracks) > 0 && i < len(doc.Tracks[0].Clips); i++ {
		c := doc.Tracks[0].Clips[i]
		row, ok := rows[c.Take()]
		if !ok || c.Off || c.Offline {
			continue
		}
		t := upscaleTakeOf(row)
		if upscaleCheck(t, "anime") != "" { // not a video
			continue
		}
		tw, th := upscaleFit(doc.Target.FitOf(c), t.Width, t.Height, w, h)
		if tw <= t.Width && th <= t.Height {
			continue
		}
		out = append(out, dto.BelowCanvas{Clip: c.ID, TakeID: row.ID, Width: t.Width, Height: t.Height, ToWidth: tw, ToHeight: th})
		takes, families = append(takes, t), append(families, s.takeFamily(row))
	}
	if len(out) == 0 {
		return out, choices, nil
	}
	picked := map[string]string{} // upscalePick's why per model
	why := func(m string) string {
		if _, ok := picked[m]; !ok {
			_, _, _, picked[m] = s.upscalePick(m)
		}
		return picked[m]
	}
	names := shotNames(doc)
	clipWhy := func(m string, i int) string {
		side := fastMaxSide
		if seedVR2(m) {
			side = upscaleMaxSide
		}
		switch {
		case why(m) != "":
			return choiceWords(why(m))
		case seedVR2(m) && takes[i].Seconds > upscaleMaxS:
			return names[out[i].Clip] + " over 20 s"
		case out[i].ToWidth > side || out[i].ToHeight > side:
			return fmt.Sprintf("Over %d a side", side)
		}
		return ""
	}
	rowWhy := func(m string) *string {
		for i := range out {
			if r := clipWhy(m, i); r != "" {
				return &r
			}
		}
		return nil
	}
	// Auto, per clip: ltx and code → anime, else natural, else general; never a greyed one (3b when all of those are;
	// anime last, so a clip always has a pick while any row can run: auto is greyed only when every row is)
	auto := make([]string, len(out))
	for i := range out {
		prefs := []string{"natural", "general", "3b", "anime"}
		if families[i] == "ltx" || families[i] == "code" {
			prefs = []string{"anime", "natural", "general", "3b"}
		}
		auto[i] = prefs[0]
		if j := slices.IndexFunc(prefs, func(m string) bool { return clipWhy(m, i) == "" }); j >= 0 {
			auto[i] = prefs[j]
		}
	}
	cost := func(m string, i int) float64 {
		return upscaleSeconds(m, takes[i].Width, takes[i].Height, out[i].ToWidth, out[i].ToHeight, max(takes[i].Frames, 1))
	}
	for i := range out {
		out[i].Model = cmp.Or(asked, "auto")
		if out[i].Model == "auto" {
			out[i].Model = auto[i]
		}
		out[i].Seconds = cost(out[i].Model, i)
	}
	for k := range choices {
		m := choices[k].Model
		for i := range out {
			choices[k].Seconds += cost(map[bool]string{true: auto[i], false: m}[m == "auto"], i)
		}
		if m != "auto" {
			choices[k].Reason = rowWhy(m)
		}
	}
	if !slices.ContainsFunc(choices[1:], func(c dto.UpscaleChoice) bool { return c.Reason == nil }) {
		choices[0].Reason = choices[1].Reason // auto greyed only when every other row is
	}
	switch i := slices.Index(exportChoices, asked); {
	case asked == "":
		return out, choices, nil
	case i >= 0:
		return out, choices, choices[i].Reason
	}
	return out, choices, rowWhy(asked) // 7b: API and tools only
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
	if p.upscaleWhy != nil { // API 1.171: a greyed choice
		return mediaRow{}, nil, choiceRefused(*p.upscaleWhy)
	}
	names := shotNames(p.doc)
	u := exportUpscale{Model: body.Upscale.Model, Host: body.Host, Waiting: true, Runs: []exportUpscaled{}}
	var runs []dto.Run
	for _, b := range p.out.BelowCanvas { // each at its own model, to the output size (API 1.171)
		plan, workflow, node, err := s.upscalePlan(ctx, tx, caller.ID, upscaleTakeOf(p.rows[b.TakeID]),
			&dto.UpscaleRequest{Size: &dto.UpscaleSize{Width: b.ToWidth, Height: b.ToHeight}, Model: &b.Model}, nil)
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
		u.Runs = append(u.Runs, exportUpscaled{Clip: b.Clip, RunID: run.ID, Model: b.Model, TakeID: b.TakeID, Shot: names[b.Clip]})
	}
	raw, _ := json.Marshal(u)
	parents, _ := json.Marshal([]string{})
	job, err := insertMediaJob(ctx, tx, mediaRow{ID: utility.NewID(), OwnerID: caller.ID, Kind: "export", Host: p.env.Host,
		Env: p.env.Env, TimelineID: &row.ID, TimelineName: &row.Name, Revision: &row.Revision, Parents: parents, Upscale: raw,
		Settings: settingsJSON(p.rules.Settings), Save: body.Save},
		mediaCommand{}) // not sent: chainExport sends it
	return job, runs, err
}

// cancelUpscales cancels the upscale runs of a cancelled export job not yet done (API 1.171: Stop), each by the run
// cancel; finished ones and their takes stay. The job has ended, so a run ending here fails no export.
func (s *Service) cancelUpscales(ctx context.Context, tx pgx.Tx, job mediaRow) error {
	var u exportUpscale
	if err := json.Unmarshal(job.Upscale, &u); err != nil {
		return err
	}
	ids := []string{}
	for _, r := range u.Runs {
		ids = append(ids, r.RunID)
	}
	rows, _ := tx.Query(ctx, `SELECT `+model.RunCols+` FROM runs WHERE id = ANY($1::uuid[])
		AND status IN ('queued', 'running') ORDER BY id FOR UPDATE`, ids)
	open, err := pgx.CollectRows(rows, pgx.RowToStructByPos[model.Run])
	if err != nil {
		return err
	}
	for _, run := range open {
		if _, err := s.cancelRun(ctx, tx, run); err != nil {
			return err
		}
	}
	return nil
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
	for i, r := range u.Runs {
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
				u.Runs[i].Was = &clipWas{In: c.In, Out: c.Out, Hold: c.Hold, Speed: c.Speed}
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

// clearUpscales undoes a Save to download export's Upscale them first once its file is stored (the projector, in the
// transaction that makes the export take already deleted; alpha.18 row 3): each clip still on the take its run made
// goes back to the take it was upscaled from, its in, out, hold and speed as before the replace (studio's write: undo
// skips it), then each made take no live sequence or board of the owner holds is soft-deleted as a take delete does
// (its Slow-mo versions too), so the take sweep removes it after Grace with the export's own. Only this job's runs'
// takes are touched, never their originals.
func clearUpscales(ctx context.Context, tx pgx.Tx, job mediaRow) error {
	var u exportUpscale
	if len(job.Upscale) == 0 || json.Unmarshal(job.Upscale, &u) != nil {
		return nil
	}
	made := map[string]string{} // run id → the take it made
	for _, r := range u.Runs {
		var id string
		err := tx.QueryRow(ctx, `SELECT take_id::text FROM run_outputs WHERE run_id = $1 AND take_id IS NOT NULL
			ORDER BY idx LIMIT 1`, r.RunID).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) { // deleted meanwhile
			continue
		} else if err != nil {
			return err
		}
		made[r.RunID] = id
	}
	if len(made) == 0 {
		return nil
	}
	row, err := readTimeline(ctx, tx, deref(job.TimelineID), true)
	if err != nil && !errors.Is(err, errNotFound) {
		return err
	}
	if doc := row.doc(); err == nil && len(doc.Tracks) > 0 {
		changed := false
		for i := range doc.Tracks[0].Clips {
			c := &doc.Tracks[0].Clips[i]
			for _, r := range u.Runs {
				if m := made[r.RunID]; c.ID == r.Clip && m != "" && c.Take() == m { // its replace listed m as a pick too
					c.TakeID, changed = new(r.TakeID), true
					if w := r.Was; w != nil { // as before the replace (it recomputed them from the upscale's length)
						c.In, c.Out, c.Hold, c.Speed = w.In, w.Out, w.Hold, w.Speed
					}
					c.Alternatives = slices.DeleteFunc(slices.Clone(c.Alternatives), func(a string) bool { return a == m })
				}
			}
		}
		if changed {
			if err := storeStudio(ctx, tx, &row, doc, "replace"); err != nil {
				return err
			}
		}
	}
	for _, id := range made {
		tag, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1 AND owner_id = $2
			AND deleted_at IS NULL
			AND NOT EXISTS (SELECT 1 FROM timelines WHERE owner_id = $2 AND deleted_at IS NULL AND strpos(doc::text, $1::text) > 0)
			AND NOT EXISTS (SELECT 1 FROM magic_boards WHERE owner_id = $2 AND deleted_at IS NULL AND strpos(doc::text, $1::text) > 0)`,
			id, job.OwnerID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() > 0 {
			if _, err := tx.Exec(ctx, `DELETE FROM run_outputs WHERE take_id = $1`, id); err != nil {
				return err
			}
			if err := deleteFillsOf(ctx, tx, id); err != nil { // its Slow-mo versions go with it, as FillDeleted's
				return err
			}
		}
	}
	return nil
}
