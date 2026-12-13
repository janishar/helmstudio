package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Upscale (API 1.124, contracts/README.md "Upscale"; plan 48): a video take made bigger with SeedVR2, its sound copied
// back. The plan's numbers (the memory plan, the estimate, Tiles: Auto) are studio's, per model and from the take's
// own frames; the run itself is planned at the host's whole budget (larger than the pack's plan_media), so it never
// runs beside another.

const (
	upscaleMaxS      = 20.0
	upscaleMaxSide   = 2048
	upscaleChunk     = 125
	untiledMaxMP     = 0.95 // the measured 1280×736: untiled above it is refused, Auto turns tiles on
	upscaleFloorGB   = 30.0 // the VAE encode's working set at 1280×736, whatever the length
	upscale7bGB      = 9.0  // 7B's weights over 3B's
	upscaleTiledSlow = 1.3
)

var upscaleModels = []string{"3b", "7b"} // the Upscale dialog's (SeedVR2's): UpscalePlan.models

// API 1.171 (plan 82): Fast (anime) and Sharp (general) are Real-ESRGAN, Natural PiperSR; no length cap, 4096 a side.
const fastMaxSide = 4096

// upscaleLabels are the models' words on the Assistant's card (API 1.171 labels).
var upscaleLabels = map[string]string{"3b": "3B", "7b": "7B", "anime": "Fast", "general": "Sharp", "natural": "Natural"}

// seedVR2 reports whether model is SeedVR2's (3b, 7b): 20 s, 2048 a side and tiles are only theirs.
func seedVR2(model string) bool { return model == "3b" || model == "7b" }

// upscaleWorkflows are model's upscale workflows in order of preference, the fake echo-upscale last.
func upscaleWorkflows(model string) []string {
	switch model {
	case "anime", "general":
		return []string{"realesrgan-upscale", "echo-upscale"}
	case "natural":
		return []string{"pipersr-upscale", "echo-upscale"}
	}
	return []string{"upscale", "echo-upscale"}
}

// upscaleSeconds is model's estimate (s) of a take of in_w × in_h over frames to w × h (README, Upscale: the Timeline
// and Export; idle GPU): SeedVR2's upscaleCost (tiled above the measured size), Real-ESRGAN at 19 (anime) or 12
// (general) fps per half MP, PiperSR at 14 fps up to a 1280×720 take, tiled above.
func upscaleSeconds(model string, inW, inH, w, h, frames int) float64 {
	inMP, f := float64(inW*inH)/1e6, float64(frames)
	switch model {
	case "anime":
		return math.Round(5 + f*inMP/(0.5*19))
	case "general":
		return math.Round(5 + f*inMP/(0.5*12))
	case "natural":
		s := f / 14
		if inW*inH > 1280*720 {
			s *= inMP / 0.92
		}
		return math.Round(5 + s)
	}
	_, seconds := upscaleCost(model, float64(w*h)/1e6 > untiledMaxMP, w, h, frames)
	return seconds
}

// upscaleTake is what the route reads of the take.
type upscaleTake struct {
	Kind          string
	SessionID     *string
	Title         string
	Width, Height int
	Frames        int
	Seconds       float64
	Workflow      string // what made it (made_with's workflow_id; "" for an upload)
}

func readUpscaleTake(ctx context.Context, tx pgx.Tx, ownerID, takeID string) (upscaleTake, error) {
	var t upscaleTake
	var w, h *int
	err := tx.QueryRow(ctx, `SELECT kind, session_id::text, title, width, height, coalesce((video->>'frames')::int,
		round((video->>'duration_s')::float8 * coalesce((video->>'fps')::float8, 24))::int, 0),
		coalesce((video->>'duration_s')::float8, 0), coalesce(made_with->>'workflow_id', '')
		FROM takes WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND ready`, takeID, ownerID).
		Scan(&t.Kind, &t.SessionID, &t.Title, &w, &h, &t.Frames, &t.Seconds, &t.Workflow)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, errNotFound
	}
	t.Width, t.Height = deref(w), deref(h)
	return t, err
}

func upscaleCheck(t upscaleTake, model string) string {
	switch {
	case t.Kind != "video" || t.Width == 0 || t.Height == 0:
		return "Not a video"
	case seedVR2(model) && t.Seconds > upscaleMaxS:
		return "Over 20 s"
	}
	return ""
}

// snap8 rounds to the nearest multiple of 8.
func snap8(v float64) int { return max(16, int(math.Round(v/8))*8) }

// upscaleSize is a named size from the take's own: 720p and 1080p the short side, 2x both sides.
func upscaleSize(named string, w, h int) (int, int) {
	short := float64(min(w, h))
	scale := 2.0
	switch named {
	case "720p":
		scale = 720 / short
	case "1080p":
		scale = 1080 / short
	}
	return snap8(float64(w) * scale), snap8(float64(h) * scale)
}

// sizeReason greys a size: not bigger than the take, or past model's side (2048 SeedVR2's, else 4096).
func sizeReason(w, h int, t upscaleTake, model string) *string {
	var why string
	side := fastMaxSide
	if seedVR2(model) {
		side = upscaleMaxSide
	}
	switch {
	case w <= t.Width && h <= t.Height:
		why = fmt.Sprintf("Already %d×%d or bigger", t.Width, t.Height)
	case w > side || h > side:
		why = fmt.Sprintf("Over %d a side", side)
	default:
		return nil
	}
	return &why
}

// upscaleCost is a model's planned peak (GB) and time (s) at w×h over frames, tiled or not (README Upscale).
func upscaleCost(variant string, tiled bool, w, h, frames int) (float64, float64) {
	mp, f := float64(w*h)/1e6, float64(min(frames, upscaleChunk))
	// past a chunk, the child's whole-take float32 copies at the new size (about 4 of 12 bytes a pixel; only the DiT
	// is chunked). ponytail: not measured past 124 frames, so it errs high; measure a long take and refit
	long := 0.048 * mp * float64(max(0, frames-upscaleChunk))
	peak := max(upscaleFloorGB, 7+0.26*mp*f) + long
	if tiled {
		peak = 7 + 0.18*mp*f + long
	}
	seconds := 20 + 2.4*mp*float64(frames)
	if variant == "7b" {
		peak, seconds = peak+upscale7bGB, 25+2.8*mp*float64(frames)
	}
	if tiled {
		seconds *= upscaleTiledSlow
	}
	return math.Round(peak*10) / 10, math.Round(seconds)
}

// upscaleTiles resolves Auto: on above the measured size or when the untiled peak is over the budget (hundredths, -1:
// none reported).
func upscaleTiles(asked string, untiled float64, w, h, budget int) bool {
	if asked != "auto" {
		return asked == "on"
	}
	return float64(w*h)/1e6 > untiledMaxMP || budget >= 0 && hundredths(untiled) > budget
}

// upscalePeak is the planned peak of workflow's upscale node: seedvr2/upscale's is upscaleCost (its pack's peak_gb
// cannot see the frames or the variant, so the long-take and 7B terms stay here); any other kind's (echo/upscale) is
// its own pack's peak_gb at the size and tiles, plus 7B's weights (the variant is studio's). No workflow: upscaleCost.
func (s *Service) upscalePeak(workflow registry.Workflow, node, variant string, tiled bool, w, h, frames int) float64 {
	peak, _ := upscaleCost(variant, tiled, w, h, frames)
	if node == "" && !seedVR2(variant) {
		return 0 // none published: the plan is refused anyway
	}
	if node == "" || workflow.Nodes[node].Kind == "seedvr2/upscale" {
		return peak
	}
	probe, _ := upscaleProbe(workflow, variant, w, h, map[bool]string{true: "on", false: "off"}[tiled])
	var graph map[string]registry.Node
	if json.Unmarshal(probe.Nodes, &graph) == nil {
		if own, ok := runPeak(graph, s.registry.Schemas()); ok {
			return own + map[bool]float64{true: upscale7bGB}[variant == "7b"]
		}
	}
	return peak
}

// upscaleProbe is the run of workflow at the size and variant, for eligibility (its node id too).
func upscaleProbe(w registry.Workflow, variant string, width, height int, tiles string) (model.Run, string) {
	graph, node := map[string]registry.Node{}, ""
	for nid, n := range w.Nodes {
		n.Params = maps.Clone(merged(w.NodeSchemas[n.Kind], n.Params))
		switch {
		case strings.HasSuffix(n.Kind, "/model"):
			n.Params["variant"] = variant
		case strings.HasSuffix(n.Kind, "/upscale"): // seedvr2, echo, from 1.171 realesrgan and pipersr
			n.Params["width"], n.Params["height"], node = float64(width), float64(height), nid
			if _, ok := n.Params["tiles"]; ok { // SeedVR2's and the fake's only
				n.Params["tiles"] = tiles
			}
		}
		graph[nid] = n
	}
	nodes, _ := json.Marshal(graph)
	return model.Run{WorkflowID: w.ID, Env: w.Env, Nodes: nodes}, node
}

// upscalePick is variant's first published upscale workflow (its own pack's over the fake: upscaleWorkflows) with a live
// host holding variant (its node and host), else why in words; the fake echo-upscale only where no real one is published
// (the test stack). Natural with no live runner that publishes it is `Natural is Mac only` (API 1.171).
// It probes at the smallest size, tiled: memory is the plan's own check against that host ("Doesn't fit"), never a
// reason to fall through to the next workflow (dev's fake echo-upscale was picked when SeedVR2 was too big for the Mac).
func (s *Service) upscalePick(variant string) (registry.Workflow, string, string, string) {
	templates, now := s.registry.Workflows(), time.Now()
	reasons := []string{}
	for _, id := range upscaleWorkflows(variant) {
		i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id })
		if i < 0 {
			continue
		}
		probe, node := upscaleProbe(templates[i], variant, 16, 16, "on")
		if node == "" {
			continue
		}
		slots, _, reason := eligible(s.registry, s.registry.Hosts(), probe, now)
		if reason == "" {
			return templates[i], node, slices.Sorted(maps.Keys(slots))[0], ""
		}
		reasons = append(reasons, reason)
		break // the first one published is the upscaler: never fall through to the fake (dev's echo-upscale) for a real take
	}
	switch noRunner := len(reasons) == 0 || strings.HasPrefix(reasons[0], "no live host for env") && !strings.Contains(reasons[0], " has "); {
	case noRunner && variant == "natural":
		return registry.Workflow{}, "", "", natMacOnly
	case noRunner:
		return registry.Workflow{}, "", "", noUpscaler
	case strings.Contains(reasons[0], " has model "):
		return registry.Workflow{}, "", "", "No Upscale model: Models"
	}
	return registry.Workflow{}, "", "", "Can't upscale now: " + reasons[0] + "."
}

const (
	noUpscaler = "Can't upscale: no runner that can upscale is on; start the Mac's runner and ask again."
	natMacOnly = "Natural is Mac only"
)

// upscalePlan answers the plan for take t (its reason the words a run would be refused with); canvas is a board's
// (API 1.124, phase 2: the size `canvas`, listed first), nil elsewhere.
func (s *Service) upscalePlan(ctx context.Context, tx pgx.Tx, ownerID string, t upscaleTake, body *dto.UpscaleRequest, canvas *magic.Target) (dto.UpscalePlan, registry.Workflow, string, error) {
	variant, asked := cmp.Or(deref(body.Model), "3b"), cmp.Or(deref(body.Tiles), "auto")
	out := dto.UpscalePlan{Model: variant, Frames: max(t.Frames, 1), Chunks: max(1, int(math.Ceil(float64(t.Frames)/upscaleChunk)))}
	if canvas != nil {
		w, h := magic.Snap8(canvas.Width), magic.Snap8(canvas.Height)
		out.Sizes = append(out.Sizes, dto.UpscaleNamed{Size: "canvas", Width: w, Height: h, Reason: sizeReason(w, h, t, variant)})
	}
	for _, named := range []string{"720p", "1080p", "2x"} {
		w, h := upscaleSize(named, t.Width, t.Height)
		out.Sizes = append(out.Sizes, dto.UpscaleNamed{Size: named, Width: w, Height: h, Reason: sizeReason(w, h, t, variant)})
	}
	if body.Size.Named == "canvas" && canvas != nil {
		out.Width, out.Height = out.Sizes[0].Width, out.Sizes[0].Height
	} else if body.Size.Named != "" {
		out.Width, out.Height = upscaleSize(body.Size.Named, t.Width, t.Height)
	} else {
		out.Width, out.Height = body.Size.Width, body.Size.Height
	}
	workflow, node, host, why := s.upscalePick(variant)
	budget := -1
	if host != "" {
		out.Host = &host
		if budget, _ = budgets(s.registry.Hosts(), host); budget >= 0 {
			gb := float64(budget) / 100
			out.BudgetGB = &gb
		}
	}
	for _, v := range upscaleModels { // SeedVR2's, whatever was asked (API 1.171)
		wf, nd, _, missing := s.upscalePick(v)
		if seedVR2(variant) {
			wf, nd = workflow, node
		}
		untiled := s.upscalePeak(wf, nd, v, false, out.Width, out.Height, out.Frames)
		tiled := upscaleTiles(asked, untiled, out.Width, out.Height, budget)
		_, seconds := upscaleCost(v, tiled, out.Width, out.Height, out.Frames)
		peak := s.upscalePeak(wf, nd, v, tiled, out.Width, out.Height, out.Frames)
		out.Models = append(out.Models, dto.UpscaleCost{Model: v, Seconds: seconds, PeakGB: peak,
			Tiles: map[bool]string{true: "on", false: "off"}[tiled], Present: missing == ""})
		if v == variant {
			out.PeakGB, out.Seconds, out.Tiles = peak, seconds, map[bool]string{true: "on", false: "off"}[tiled]
		}
	}
	if !seedVR2(variant) { // API 1.171: Fast, Sharp, Natural: untiled, the pack's peak, studio's estimate
		out.Tiles, out.PeakGB = "off", s.upscalePeak(workflow, node, variant, false, out.Width, out.Height, out.Frames)
		out.Seconds = upscaleSeconds(variant, t.Width, t.Height, out.Width, out.Height, out.Frames)
	}
	limit, err := askAbove(ctx, tx)
	if err != nil {
		return out, workflow, node, err
	}
	out.Ask = limit == 0 || out.Seconds > limit*60
	if host != "" {
		var after dto.UpscaleAfter
		var wid string
		var title *string
		err := tx.QueryRow(ctx, `SELECT id::text, workflow_id, workflow_title FROM runs WHERE deleted_at IS NULL
			AND owner_id = $3 AND status IN ('queued', 'running') AND (host = $1 OR host IS NULL AND env = $2)
			ORDER BY status = 'running' DESC, created_at LIMIT 1`, host, workflow.Env, ownerID).Scan(&after.RunID, &wid, &title)
		if err == nil {
			after.Title = cmp.Or(deref(title), s.workflowTitle(wid), wid)
			out.After = &after
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return out, workflow, node, err
		}
	}
	reason := why
	if reason == "" {
		if r := sizeReason(out.Width, out.Height, t, variant); r != nil {
			reason = *r
		} else if seedVR2(variant) && out.Tiles == "off" && float64(out.Width*out.Height)/1e6 > untiledMaxMP {
			reason = "Untiled is measured up to 1280×736: tiles on"
		} else if budget >= 0 && hundredths(out.PeakGB) > budget {
			reason = fmt.Sprintf("Needs %.0f GB · has %.0f: a smaller size or another host", math.Ceil(out.PeakGB), float64(budget)/100)
		}
	}
	out.Fits = reason == ""
	if reason != "" {
		out.Reason = &reason
	}
	return out, workflow, node, nil
}

// workflowTitle is a template's title ("" when unknown).
func (s *Service) workflowTitle(id string) string {
	templates := s.registry.Workflows()
	if i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id }); i >= 0 {
		return templates[i].Title
	}
	return ""
}

// Upscale is POST /takes/{id}/upscale: the plan (plan: true), else one run of the upscale workflow.
func (s *Service) Upscale(ctx context.Context, caller common.Caller, takeID string, body *dto.UpscaleRequest) (*dto.UpscalePlan, *dto.Run, error) {
	if !utility.IsUUID(takeID) {
		return nil, nil, errNotFound
	}
	if !s.registry.Ready() {
		return nil, nil, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var plan dto.UpscalePlan
	var run *dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := readUpscaleTake(ctx, tx, caller.ID, takeID)
		if err != nil {
			return err
		}
		if why := upscaleCheck(t, cmp.Or(deref(body.Model), "3b")); why != "" {
			return network.NewUnprocessableError(why, nil)
		}
		// API 1.124 (phase 3): a Timeline clip's: canvas is the sequence's, the run in its session
		var canvas *magic.Target
		var seq *timelineRow
		if body.Timeline != nil {
			row, err := readTimeline(ctx, tx, body.Timeline.TimelineID, false)
			if err != nil {
				return err
			}
			d := row.doc()
			canvas, seq = &magic.Target{Width: d.Target.Width, Height: d.Target.Height}, &row
		} else if body.Size.Named == "canvas" {
			return network.NewUnprocessableError("canvas is a board's size", nil)
		}
		var workflow registry.Workflow
		var node string
		if plan, workflow, node, err = s.upscalePlan(ctx, tx, caller.ID, t, body, canvas); err != nil || body.Plan {
			return err
		}
		if err := planRefused(plan); err != nil {
			return err
		}
		var sid string
		if seq != nil {
			sid, err = s.timelineSession(ctx, tx, seq)
		} else {
			sid, err = upscaleSession(ctx, tx, caller.ID, t.SessionID)
		}
		if err != nil {
			return err
		}
		out, err := s.createRun(ctx, tx, caller, sid, &dto.RunRequest{WorkflowID: workflow.ID,
			Inputs: upscaleInputs(workflow, node, takeID, plan)})
		run = &out
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	if run != nil {
		return nil, run, s.placeQueued(ctx, run)
	}
	return &plan, nil, nil
}

// planRefused is a refused plan's error: no runner or no model is the state (409), the rest the request (422).
func planRefused(plan dto.UpscalePlan) error {
	switch {
	case plan.Reason == nil:
		return nil
	case plan.Host == nil:
		return network.NewConflictError(*plan.Reason, nil)
	}
	return network.NewUnprocessableError(*plan.Reason, nil)
}

// upscaleInputs are the run's inputs: the stage's source, size and tiles, the model node's variant.
func upscaleInputs(workflow registry.Workflow, node, takeID string, plan dto.UpscalePlan) map[string]any {
	inputs := map[string]any{node + ".source": map[string]any{"take_id": takeID}, node + ".width": plan.Width,
		node + ".height": plan.Height}
	n := workflow.Nodes[node]
	if _, ok := merged(workflow.NodeSchemas[n.Kind], n.Params)["tiles"]; ok { // SeedVR2's and the fake's (API 1.171)
		inputs[node+".tiles"] = plan.Tiles
	}
	if _, ok := workflow.Nodes["model"]; ok {
		inputs["model.variant"] = plan.Model
	}
	return jsonInputs(inputs)
}

// upscaleSession is the take's session, else the caller's newest.
func upscaleSession(ctx context.Context, tx pgx.Tx, ownerID string, sessionID *string) (string, error) {
	if sessionID != nil {
		return *sessionID, nil
	}
	var id string
	err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE owner_id = $1 ORDER BY updated_at DESC LIMIT 1`, ownerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", network.NewConflictError("open Create once first: Upscale needs a session", nil)
	}
	return id, err
}

// upscaleTool is the Assistant's upscale (API 1.124): plan: true answers the plan (no card); otherwise the magic_run
// card's preview first unless the estimate is within the ask rule's limit and Ask is off, then the run.
func (s *Service) upscaleTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var a struct {
		TakeID string           `json:"take_id"`
		Size   *dto.UpscaleSize `json:"size"`
		Model  *string          `json:"model"`
		Tiles  *string          `json:"tiles"`
		Plan   bool             `json:"plan"`
		Board  *struct {
			BoardID  string `json:"board_id"`
			Revision int    `json:"revision"`
			Block    string `json:"block"`
		} `json:"board"` // API 1.124: a shot's upscale as its board run
		Timeline *dto.UpscaleTimeline `json:"timeline"` // API 1.124 (phase 3): a sequence clip's (canvas the sequence's)
	}
	if err := strictArgs(req.Args, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	if !utility.IsUUID(a.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	if a.Board != nil && a.Timeline != nil {
		return toolErr("invalid", "args: board or timeline, not both")
	}
	body := &dto.UpscaleRequest{Size: a.Size, Model: a.Model, Tiles: a.Tiles, Plan: true, Timeline: a.Timeline}
	var board *dto.MagicUpscale
	if a.Board != nil {
		board = &dto.MagicUpscale{Revision: a.Board.Revision, Size: a.Size, Model: a.Model, Tiles: a.Tiles, Plan: true}
		body = board.Request()
	}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	upscale := func(plan bool) (*dto.UpscalePlan, []string, error) {
		if board == nil {
			body.Plan = plan
			p, run, err := s.Upscale(ctx, caller, a.TakeID, body)
			if run != nil {
				return p, []string{run.ID}, err
			}
			return p, nil, err
		}
		board.Plan = plan
		p, started, err := s.MagicUpscale(ctx, caller, a.Board.BoardID, a.Board.Block, a.TakeID, board)
		ids := []string{}
		for _, st := range started.Started {
			ids = append(ids, st.RunID)
		}
		return p, ids, err
	}
	plan, _, err := upscale(true)
	if err != nil {
		return apiRefused(err, "upscale")
	}
	if a.Plan {
		return message.ToolsReply{Result: plan}
	}
	if plan.Reason == nil && !req.Confirmed && (req.Ask || plan.Ask) { // a refused one is refused by the run below
		var title string
		var limit float64
		if err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
			if limit, err = askAbove(ctx, tx); err != nil {
				return err
			}
			return tx.QueryRow(ctx, `SELECT title FROM takes WHERE id = $1`, a.TakeID).Scan(&title)
		}); err != nil {
			return apiRefused(err, "upscale")
		}
		text := fmt.Sprintf("“%s” to %d×%d", strings.TrimSpace(title), plan.Width, plan.Height) // the card: Upscale <text>?
		return message.ToolsReply{Preview: map[string]any{
			"plan":   map[string]any{"limit_minutes": limit, "seconds": plan.Seconds, "ask": true, "ask_text": text},
			"frames": []any{}, "rest": map[string]any{"blocks": []string{}, "names": []string{upscaleLabels[plan.Model]},
				"seconds": plan.Seconds, "host": plan.Host, "ask_text": text}}}
	}
	_, ids, err := upscale(false)
	if err != nil {
		return apiRefused(err, "upscale")
	}
	started := []map[string]any{}
	for _, id := range ids {
		started = append(started, map[string]any{"run_id": id})
	}
	return message.ToolsReply{Result: map[string]any{"started": started, "seconds": plan.Seconds}}
}
