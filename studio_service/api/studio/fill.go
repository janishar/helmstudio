package studio

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Slow-mo (API 1.168, contracts/README.md "Slow-mo"; plan 79): a slowed video clip's or block's new frames rendered by
// RIFE or GIMM-VFI as a fill version, a take made from the clip's original by a fill workflow. Nothing is stored
// beside the takes and runs: a version's original and key are read from its made_with (a run's from its inputs), a
// clip's key from the clip. A sequence or board write starts the runs its clips need (startFills); its answer lists
// each clip's versions (timelineFills, boardFills); a fill version's delete puts its clips back on their original
// (FillDeleted); Delete unused deletes the versions no clip plays.

const fillMaxS = 20.0

var fillModels = []string{"rife", "gimm"}

// fillCost is a model's estimate (seconds, GB) for frames new frames at w×h. Estimate until plan 79's P0 measures the
// Mac, fitted to the board's ~20 s and ~3 min for a 5 s 864×480 shot at 0.5× (README, Slow-mo: estimates).
func fillCost(m string, w, h, frames int) (float64, float64) {
	mp := float64(w*h) / 1e6
	if m == "gimm" {
		return math.Round(10 + 1.7*mp*float64(frames)), math.Round((3+2.5*mp)*10) / 10
	}
	return math.Round(5 + 0.15*mp*float64(frames)), math.Round((1.5+0.6*mp)*10) / 10
}

// fillProbe is the run of workflow w for model m (eligibility: the model's variant on a live host).
func fillProbe(w registry.Workflow, m string) model.Run {
	graph := map[string]registry.Node{}
	for nid, n := range w.Nodes {
		n.Params = maps.Clone(merged(w.NodeSchemas[n.Kind], n.Params))
		switch {
		case strings.HasSuffix(n.Kind, "/model"):
			n.Params["variant"] = gallery.FillVariants[m]
		case n.Kind == "echo/fill":
			n.Params["model"] = m
		}
		graph[nid] = n
	}
	nodes, _ := json.Marshal(graph)
	return model.Run{WorkflowID: w.ID, Env: w.Env, Nodes: nodes}
}

// fillPick is the first published fill workflow that can run model m now, else the popup's reason (`Runner off`,
// `Not downloaded`) and the route's refusal. The fake echo-fill only where no real one is published (the test stack).
func (s *Service) fillPick(m string) (registry.Workflow, string, string) {
	templates := s.registry.Workflows()
	for _, id := range gallery.FillWorkflows {
		i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id })
		if i < 0 {
			continue
		}
		_, _, reason := eligible(s.registry, s.registry.Hosts(), fillProbe(templates[i], m), time.Now())
		switch {
		case reason == "":
			return templates[i], "", ""
		case strings.Contains(reason, " has model "):
			return registry.Workflow{}, "Not downloaded", "No slow-mo model: Models"
		}
		break // the first one published is the filler: never fall through to the fake for a real take
	}
	return registry.Workflow{}, "Runner off", "Can't fill: no runner that can fill is on; start the Mac's runner and ask again."
}

// fillInputs are a fill run's inputs: the span as the stage's source trim, frames, fps and the model (the vfi model
// node's variant, the fake stage's own param).
func fillInputs(w registry.Workflow, takeID string, key gallerydto.FillKey) map[string]any {
	inputs := map[string]any{"fill.source": map[string]any{"take_id": takeID, "in": key.In, "out": key.Out},
		"fill.frames": key.Frames, "fill.fps": key.FPS}
	if _, ok := w.Nodes["model"]; ok {
		inputs["model.variant"] = gallery.FillVariants[key.Model]
	} else {
		inputs["fill.model"] = key.Model
	}
	return jsonInputs(inputs)
}

// fillCheck is why the span of take t cannot be filled to key ("" when it can).
func fillCheck(t upscaleTake, key gallerydto.FillKey) string {
	switch {
	case t.Kind != "video" || t.Width == 0:
		return "Not a video"
	case key.Out-key.In > fillMaxS+1e-6:
		return "Over 20 s"
	case key.In < 0 || key.Out > t.Seconds+0.05:
		return "in and out are outside the take"
	case float64(key.Frames) <= (key.Out-key.In)*key.FPS+1e-6:
		return "Not slower: frames must be more than the span's own"
	}
	return ""
}

// Fill is POST /takes/{id}/fill: the plan (plan: true), else one fill run.
func (s *Service) Fill(ctx context.Context, caller common.Caller, takeID string, body *dto.FillRequest) (*dto.FillPlan, *dto.Run, error) {
	if !utility.IsUUID(takeID) {
		return nil, nil, errNotFound
	}
	if !s.registry.Ready() {
		return nil, nil, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var plan *dto.FillPlan
	var run *dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := readUpscaleTake(ctx, tx, caller.ID, takeID)
		if err != nil {
			return err
		}
		key := gallerydto.FillKey{Model: deref(body.Model), In: body.In, Out: body.Out, Frames: body.Frames, FPS: body.FPS}
		if why := fillCheck(t, key); why != "" {
			return network.NewUnprocessableError(why, nil)
		}
		var sid string
		switch {
		case body.TimelineID != nil:
			row, err := readTimeline(ctx, tx, *body.TimelineID, false)
			if err == nil {
				sid, err = s.timelineSession(ctx, tx, &row)
			}
			if err != nil {
				return err
			}
		case body.BoardID != nil:
			row, err := readBoard(ctx, tx, *body.BoardID, false)
			if err == nil {
				sid, err = boardSession(ctx, tx, &row)
			}
			if err != nil {
				return err
			}
		}
		if body.Plan {
			plan = &dto.FillPlan{Frames: key.Frames}
			for _, m := range fillModels {
				seconds, peak := fillCost(m, t.Width, t.Height, key.Frames)
				_, short, _ := s.fillPick(m)
				c := dto.FillCost{Model: m, Seconds: seconds, PeakGB: peak, Present: short != "Not downloaded"}
				if short != "" {
					c.Reason = &short
				}
				plan.Models = append(plan.Models, c)
			}
			return nil
		}
		workflow, _, why := s.fillPick(key.Model)
		if why != "" {
			return network.NewConflictError(why, nil)
		}
		if sid == "" {
			if t.SessionID != nil {
				sid = *t.SessionID
			} else if err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE owner_id = $1 ORDER BY updated_at DESC
				LIMIT 1`, caller.ID).Scan(&sid); errors.Is(err, pgx.ErrNoRows) {
				return network.NewConflictError("open Create once first: Slow-mo needs a session", nil)
			} else if err != nil {
				return err
			}
		}
		out, err := s.createRun(ctx, tx, caller, sid, &dto.RunRequest{WorkflowID: workflow.ID,
			Inputs: fillInputs(workflow, takeID, key)})
		run = &out
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	if run != nil {
		return nil, run, s.placeQueued(ctx, run)
	}
	return plan, nil, nil
}

// ------------------------------------------------------------------ what exists

type fillTake struct {
	id, runID string
	key       gallerydto.FillKey
	bytes     int64
}

type fillRun struct {
	id, status string
	key        gallerydto.FillKey
	progress   *float64
	err        *string
}

// fillSet is the caller's fill versions (ready takes) and fill runs (open or failed) of some originals, newest first.
type fillSet struct {
	takes map[string][]fillTake
	runs  map[string][]fillRun
}

// readFills reads the fill versions and runs of originals (the tx is the owner's).
func readFills(ctx context.Context, tx pgx.Tx, originals []string) (fillSet, error) {
	set := fillSet{takes: map[string][]fillTake{}, runs: map[string][]fillRun{}}
	if len(originals) == 0 {
		return set, nil
	}
	// ponytail: a jsonb path filter over the owner's fill takes and runs (RLS); an expression index if they grow
	rows, err := tx.Query(ctx, `SELECT t.id::text, coalesce(t.run_id::text, ''), t.bytes, t.made_with FROM takes t
		WHERE t.deleted_at IS NULL AND t.ready AND t.made_with->>'workflow_id' = ANY($1)
		AND t.made_with->'inputs'->'fill.source'->>'take_id' = ANY($2) ORDER BY t.created_at DESC, t.id DESC`,
		gallery.FillWorkflows, originals)
	if err != nil {
		return set, err
	}
	for rows.Next() {
		var t fillTake
		var raw []byte
		if err := rows.Scan(&t.id, &t.runID, &t.bytes, &raw); err != nil {
			rows.Close()
			return set, err
		}
		var made gallerydto.MadeWith
		_ = json.Unmarshal(raw, &made)
		if of, key, ok := gallery.FillOf(made.WorkflowID, made.Inputs); ok {
			t.key = key
			set.takes[of] = append(set.takes[of], t)
		}
	}
	rows.Close()
	rows, err = tx.Query(ctx, `SELECT id::text, status, workflow_id, inputs, progress, error FROM runs
		WHERE deleted_at IS NULL AND workflow_id = ANY($1) AND inputs->'fill.source'->>'take_id' = ANY($2)
		AND status IN ('queued', 'running', 'failed') ORDER BY created_at DESC, id DESC`, gallery.FillWorkflows, originals)
	if err != nil {
		return set, err
	}
	defer rows.Close()
	for rows.Next() {
		var r fillRun
		var wid string
		var inputs, progress []byte
		if err := rows.Scan(&r.id, &r.status, &wid, &inputs, &progress, &r.err); err != nil {
			return set, err
		}
		var in map[string]any
		_ = json.Unmarshal(inputs, &in)
		var p struct {
			Node     string `json:"node"`
			Step, Of int
		}
		if json.Unmarshal(progress, &p) == nil && p.Node == "fill" && p.Of > 0 {
			r.progress = new(math.Round(float64(p.Step)/float64(p.Of)*100) / 100)
		}
		if of, key, ok := gallery.FillOf(wid, in); ok {
			r.key = key
			set.runs[of] = append(set.runs[of], r)
		}
	}
	return set, rows.Err()
}

// ready is the newest ready version of orig with key, nil when none.
func (set fillSet) ready(orig string, key gallerydto.FillKey) *fillTake {
	for i, t := range set.takes[orig] {
		if t.key.Same(key) {
			return &set.takes[orig][i]
		}
	}
	return nil
}

// run is the newest open or failed run of orig with key, nil when none.
func (set fillSet) run(orig string, key gallerydto.FillKey) *fillRun {
	for i, r := range set.runs[orig] {
		if r.key.Same(key) {
			return &set.runs[orig][i]
		}
	}
	return nil
}

// ------------------------------------------------------------------ clips and blocks

// fillWant is a clip's or block's original and own key (Model "" when it plays repeated frames).
type fillWant struct {
	id, orig string
	key      gallerydto.FillKey
}

// timelineWants are doc's slowed V1 video clips with a take (Slowed: speed fill, rate < 1).
func timelineWants(doc timeline.Doc, rules map[string]timeline.Take) []fillWant {
	var out []fillWant
	if len(doc.Tracks) == 0 {
		return nil
	}
	g := timeline.NewGrid(doc.Target)
	for _, c := range doc.Tracks[0].Clips {
		if timeline.Kind(c, rules) != "video" || c.Take() == "" || !c.Slowed(g) || c.In == nil || c.Out == nil {
			continue
		}
		out = append(out, fillWant{id: c.ID, orig: c.Take(), key: gallerydto.FillKey{Model: c.Frames, In: *c.In,
			Out: *c.Out, Frames: g.F(*c.Hold), FPS: doc.Target.FPS}})
	}
	return out
}

// boardWants are d's video blocks with speed fill whose shown take plays slower than 1× (its seconds ÷ the block's).
func boardWants(d magic.Doc, seconds func(string) (float64, bool)) []fillWant {
	var out []fillWant
	for _, b := range d.Blocks {
		take := magic.Shown(b)
		dur, ok := seconds(take)
		if b.Kind != "video" || !ok || magic.FillRate(d, b, seconds) >= 1 || magic.FillRate(d, b, seconds) == 0 {
			continue
		}
		out = append(out, fillWant{id: b.ID, orig: take, key: gallerydto.FillKey{Model: b.Frames, In: 0, Out: dur,
			Frames: b.Length, FPS: float64(d.Target.FPS)}})
	}
	return out
}

// usedKeys are the keys every clip and block of the caller plays a fill with, by original (Delete unused keeps them).
// ponytail: reads every live sequence and board of the caller; a used-fills table if that grows slow.
func usedKeys(ctx context.Context, tx pgx.Tx, ownerID string) (map[string][]gallerydto.FillKey, error) {
	out := map[string][]gallerydto.FillKey{}
	add := func(wants []fillWant) {
		for _, w := range wants {
			if w.key.Model != "" {
				out[w.orig] = append(out[w.orig], w.key)
			}
		}
	}
	docs, err := collect[json.RawMessage](ctx, tx, `SELECT doc FROM timelines WHERE deleted_at IS NULL
		AND doc::text ~ '"frames": ?"'`)
	if err != nil {
		return nil, err
	}
	for _, raw := range docs {
		var d timeline.Doc
		if json.Unmarshal(raw, &d) == nil {
			add(timelineWants(d, nil)) // stored documents are normalized: frames is only on slowed video clips
		}
	}
	boards, err := collect[json.RawMessage](ctx, tx, `SELECT doc FROM magic_boards WHERE deleted_at IS NULL
		AND doc::text ~ '"frames": ?"'`)
	if err != nil {
		return nil, err
	}
	for _, raw := range boards {
		d, err := magic.Parse(raw)
		if err != nil {
			continue
		}
		secs, err := takeSeconds(ctx, tx, ownerID, d)
		if err != nil {
			return nil, err
		}
		add(boardWants(d, secs))
	}
	return out, nil
}

// fillsOf answers each want's fill versions (every ready version of its original, newest first) and its own run
// while it waits, runs or failed; with the ready versions' ids.
func fillsOf(set fillSet, wants []fillWant, used map[string][]gallerydto.FillKey) (map[string][]dto.SlowmoFill, []string) {
	out, ids := map[string][]dto.SlowmoFill{}, []string{}
	for _, w := range wants {
		list := []dto.SlowmoFill{}
		var current *fillTake
		if w.key.Model != "" {
			current = set.ready(w.orig, w.key)
		}
		for _, t := range set.takes[w.orig] {
			f := slowmoFill(t.key)
			f.TakeID, f.State, f.Bytes = &t.id, "ready", t.bytes
			if t.runID != "" {
				f.RunID = &t.runID
			}
			f.Current = current != nil && current.id == t.id
			f.Used = slices.ContainsFunc(used[w.orig], t.key.Same)
			list = append(list, f)
			if !slices.Contains(ids, t.id) {
				ids = append(ids, t.id)
			}
		}
		if r := set.run(w.orig, w.key); w.key.Model != "" && current == nil && r != nil {
			f := slowmoFill(r.key)
			f.RunID, f.State, f.Progress, f.Error, f.Current = &r.id, map[string]string{"queued": "waiting"}[r.status], r.progress, r.err, true
			if f.State == "" {
				f.State = r.status
			}
			if f.State != "running" {
				f.Progress = nil
			}
			if f.State == "failed" && f.Error == nil {
				f.Error = new("the run failed")
			}
			list = append([]dto.SlowmoFill{f}, list...)
		}
		if len(list) > 0 {
			out[w.id] = list
		}
	}
	return out, ids
}

func slowmoFill(k gallerydto.FillKey) dto.SlowmoFill {
	return dto.SlowmoFill{Model: k.Model, Rate: math.Round(k.Rate()*1000) / 1000, In: k.In, Out: k.Out,
		Frames: k.Frames, FPS: k.FPS}
}

// fillsAnswer reads wants' fills and their ready versions' takes as the answer signs them (take).
func fillsAnswer[T any](ctx context.Context, tx pgx.Tx, ownerID string, wants []fillWant, take func(gallerymodel.Take) T) (map[string][]dto.SlowmoFill, map[string]T, error) {
	if len(wants) == 0 {
		return nil, nil, nil
	}
	var origs []string
	for _, w := range wants {
		if !slices.Contains(origs, w.orig) {
			origs = append(origs, w.orig)
		}
	}
	set, err := readFills(ctx, tx, origs)
	if err != nil {
		return nil, nil, err
	}
	used := map[string][]gallerydto.FillKey{}
	if len(set.takes) > 0 {
		if used, err = usedKeys(ctx, tx, ownerID); err != nil {
			return nil, nil, err
		}
	}
	fills, ids := fillsOf(set, wants, used)
	_, rows, err := loadTakes(ctx, tx, ownerID, ids)
	takes := map[string]T{}
	for id, row := range rows {
		takes[id] = take(row)
	}
	return fills, takes, err
}

// ------------------------------------------------------------------ starting, deleting

// startFills starts a fill run for each want with a model whose key has no ready version and no open or failed run
// (Try again is the route), in session's session; a span over 20 s, a take that cannot be read or a model that
// cannot run now starts nothing (the clip plays repeated frames). Each run is made under a savepoint, so a refusal
// (the open-runs cap) leaves the write as it is.
func (s *Service) startFills(ctx context.Context, tx pgx.Tx, caller common.Caller, wants []fillWant, session func() (string, error)) error {
	var origs []string
	for _, w := range wants {
		if w.key.Model != "" && !slices.Contains(origs, w.orig) {
			origs = append(origs, w.orig)
		}
	}
	if len(origs) == 0 || !s.registry.Ready() {
		return nil
	}
	set, err := readFills(ctx, tx, origs)
	if err != nil {
		return err
	}
	var started []gallerydto.FillKey
	for _, w := range wants {
		if w.key.Model == "" || set.ready(w.orig, w.key) != nil || set.run(w.orig, w.key) != nil ||
			slices.ContainsFunc(started, w.key.Same) {
			continue
		}
		t, err := readUpscaleTake(ctx, tx, caller.ID, w.orig)
		if errors.Is(err, errNotFound) || err == nil && fillCheck(t, w.key) != "" {
			continue
		} else if err != nil {
			return err
		}
		workflow, why, _ := s.fillPick(w.key.Model)
		if why != "" {
			continue
		}
		sid, err := session()
		if err != nil {
			return err
		}
		sp, err := tx.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := s.createRun(ctx, sp, caller, sid, &dto.RunRequest{WorkflowID: workflow.ID,
			Inputs: fillInputs(workflow, w.orig, w.key)}); err != nil {
			if rb := sp.Rollback(ctx); rb != nil {
				return rb
			}
			continue
		}
		if err := sp.Commit(ctx); err != nil {
			return err
		}
		started = append(started, w.key)
	}
	return nil
}

// startTimelineFills is startFills for a stored sequence, in its session.
func (s *Service) startTimelineFills(ctx context.Context, tx pgx.Tx, caller common.Caller, row *timelineRow) error {
	doc := row.doc()
	rules, _, err := loadTakes(ctx, tx, row.OwnerID, docTakeIDs(doc))
	if err != nil {
		return err
	}
	return s.startFills(ctx, tx, caller, timelineWants(doc, rules), func() (string, error) {
		return s.timelineSession(ctx, tx, row)
	})
}

// startBoardFills is startFills for a stored board, in its session.
func (s *Service) startBoardFills(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow) error {
	doc := row.doc()
	secs, err := takeSeconds(ctx, tx, row.OwnerID, doc)
	if err != nil {
		return err
	}
	return s.startFills(ctx, tx, caller, boardWants(doc, secs), func() (string, error) {
		return boardSession(ctx, tx, row)
	})
}

// FillDeleted is the take delete's hook (gallery.Deleted): when the take was a fill version, every clip and block
// that played it and has no other ready version of its key goes back to its original (frames removed, a studio
// revision of each sequence and board), in the delete's transaction.
func (s *Service) FillDeleted(ctx context.Context, tx pgx.Tx, ownerID, takeID string) error {
	var wid string
	var raw []byte
	if err := tx.QueryRow(ctx, `SELECT coalesce(made_with->>'workflow_id', ''), made_with FROM takes WHERE id = $1`,
		takeID).Scan(&wid, &raw); err != nil {
		return err
	}
	if !slices.Contains(gallery.FillWorkflows, wid) {
		return nil
	}
	var made gallerydto.MadeWith
	_ = json.Unmarshal(raw, &made)
	orig, key, ok := gallery.FillOf(made.WorkflowID, made.Inputs)
	if !ok {
		return nil
	}
	set, err := readFills(ctx, tx, []string{orig})
	if err != nil || set.ready(orig, key) != nil { // another ready version of the key still plays
		return err
	}
	hit := func(w fillWant) bool { return w.orig == orig && w.key.Model != "" && w.key.Same(key) }
	timelines, err := collect[timelineRow](ctx, tx, `SELECT `+timelineCols+` FROM timelines WHERE deleted_at IS NULL
		AND doc::text ~ '"frames": ?"' FOR UPDATE`)
	if err != nil {
		return err
	}
	for _, row := range timelines {
		doc := row.doc()
		rules, _, err := loadTakes(ctx, tx, ownerID, docTakeIDs(doc))
		if err != nil {
			return err
		}
		changed := false
		for _, w := range timelineWants(doc, rules) {
			if i, ci := findClip(doc, w.id); hit(w) && i == 0 {
				doc.Tracks[0].Clips[ci].Frames, changed = "", true
			}
		}
		if changed {
			if err := storeStudio(ctx, tx, &row, doc, "slow-mo deleted"); err != nil {
				return err
			}
		}
	}
	boards, err := collect[boardRow](ctx, tx, `SELECT `+boardCols+` FROM magic_boards WHERE deleted_at IS NULL
		AND doc::text ~ '"frames": ?"' FOR UPDATE`)
	if err != nil {
		return err
	}
	for _, row := range boards {
		doc := row.doc()
		secs, err := takeSeconds(ctx, tx, ownerID, doc)
		if err != nil {
			return err
		}
		changed := false
		for _, w := range boardWants(doc, secs) {
			if b := findBlock(doc, w.id); hit(w) && b != nil {
				b.Frames, changed = "", true
			}
		}
		if !changed {
			continue
		}
		undo, redo, err := boardPointers(ctx, tx, row.ID, row.Revision)
		if err == nil {
			err = storeBoard(ctx, tx, &row, doc, write{by: "studio", ops: "slow-mo deleted"}, undo, redo)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// DeleteUnusedFills is DELETE /takes/{id}/fills?unused=true: every fill version of the original no clip or block
// plays is soft-deleted as a take delete does.
func (s *Service) DeleteUnusedFills(ctx context.Context, caller common.Caller, takeID string) (dto.FillsDeleted, error) {
	out := dto.FillsDeleted{}
	if !utility.IsUUID(takeID) {
		return out, errNotFound
	}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var found bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM takes WHERE id = $1 AND deleted_at IS NULL)`,
			takeID).Scan(&found); err != nil || !found {
			return cmpErr(err, errNotFound)
		}
		set, err := readFills(ctx, tx, []string{takeID})
		if err != nil || len(set.takes[takeID]) == 0 {
			return err
		}
		used, err := usedKeys(ctx, tx, caller.ID)
		if err != nil {
			return err
		}
		for _, t := range set.takes[takeID] {
			if slices.ContainsFunc(used[takeID], t.key.Same) {
				continue
			}
			if _, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1`, t.id); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `DELETE FROM run_outputs WHERE take_id = $1`, t.id); err != nil {
				return err
			}
			out.Deleted, out.Bytes = out.Deleted+1, out.Bytes+t.bytes
		}
		return nil
	})
	return out, err
}

// cmpErr is err, else other.
func cmpErr(err, other error) error {
	if err != nil {
		return err
	}
	return other
}

// exportFills is each slowed clip's ready fill version by clip id (an export reads its picture 1:1); their takes join
// rules and rows. ponytail: a fill still running exports repeated frames (open point 5a, waiting for it, not built).
func exportFills(ctx context.Context, tx pgx.Tx, ownerID string, doc timeline.Doc, rules map[string]timeline.Take,
	rows map[string]gallerymodel.Take) (map[string]string, error) {
	wants := timelineWants(doc, rules)
	var origs []string
	for _, w := range wants {
		if w.key.Model != "" && !slices.Contains(origs, w.orig) {
			origs = append(origs, w.orig)
		}
	}
	if len(origs) == 0 {
		return nil, nil
	}
	set, err := readFills(ctx, tx, origs)
	if err != nil {
		return nil, err
	}
	out, ids := map[string]string{}, []string{}
	for _, w := range wants {
		if t := set.ready(w.orig, w.key); w.key.Model != "" && t != nil {
			out[w.id], ids = t.id, append(ids, t.id)
		}
	}
	more, moreRows, err := loadTakes(ctx, tx, ownerID, ids)
	maps.Copy(rules, more)
	maps.Copy(rows, moreRows)
	return out, err
}
