package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"math"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Regenerate part (API 1.155, contracts/README.md "Mixer: regenerate"; plan 66 phases 2-4): a range or a whole clip
// of a mix made again by ACE-Step. A stem goes Via song (its song repainted or covered, split again, the stem's part
// kept), else the clip's own take. The runs chain on their success (chainRegen, from the projector's Chain); the
// result is filed as a version of the clip's take and placed as its own clip with 30 ms crossfades, one revision.

const (
	regenWindow    = 30.0 // plan 66: seconds of context each side of a repaint's range (owner: "30 s each side")
	regenCrossfade = 0.03 // seconds, equal power, centred on each cut
	regenEdge      = 0.05 // a range edge this close to the clip's own is not split
	regenGone      = "Clip changed · in Gallery"
	regenChanged   = "That clip changed." // alpha.15 row 7: moved, trimmed, slipped or another version since base_revision
	regenShort     = "New take too short" // plan 69 review: a YuE2 New take that leaves under regenMinS of the clip
	regenMinS      = 1.0
	legoPerS       = 0.76 // plan 66 phase 7: the 2B base's Lego, warm, per second heard (66.4 + 3.3 s for 92 s on the M5 Pro)
	legoXLPerS     = 0.85 // the XL base (alpha.13): 74.3 + 3.6 s for 92 s warm, 23.1 GB peak
)

// regenMoved are the refusals a mix saved since the caller read it can cause (409 then, else 422).
var regenMoved = []string{"That clip is gone.", "Outside the clip", "Clips out of line"}

// regenModels: the workflows a mode runs, in order of preference (the pack's, then the fake: a cover's fake is a
// repaint of the whole take).
var regenModels = map[string][]string{"repaint": {"ace-step-repaint", "echo-repaint"},
	"cover": {"ace-step-cover", "echo-repaint"}, "new_take": {"ace-step-cover", "echo-repaint"},
	"lego": {"ace-step-lego", "echo-repaint"}} // API 1.156

var variantTitles = map[string]string{"turbo-2b": "ACE-Step 2B turbo", "xl-turbo": "ACE-Step XL turbo", "xl-sft": "ACE-Step XL sft",
	"base-2b": "ACE-Step 2B base", "xl-base": "ACE-Step XL base", "yue2": "YuE2"}

// yue2Workflows made a YuE2 take (plan 69): New take on one reruns its own workflow; yue2Cover covers any song.
var yue2Workflows = []string{"yue2", "yue2-cover", "yue2-score"}

const yue2Cover, yue2Whole = "yue2-cover", "YuE2: whole song only"

// yue2CoverMaxS is YuE2 Cover's longest Source (API 1.162): 6 min, YuE2's own cap.
const yue2CoverMaxS, yue2SourceOver = 360.0, "Source over 6:00"

// legoOf is a stem's part as Lego names it (plan 66: piano is keyboard; `other` has none).
var legoOf = map[string]string{"vocals": "vocals", "drums": "drums", "bass": "bass", "guitar": "guitar", "piano": "keyboard"}

// partWord is a Lego part as a track's name: "Strings", "Backing vocals", "FX".
func partWord(track string) string {
	if track == "fx" {
		return "FX"
	}
	w := strings.ReplaceAll(track, "_", " ")
	return strings.ToUpper(w[:1]) + w[1:]
}

// regenPlan is a regenerate as asked and resolved (mix_regens.plan).
type regenPlan struct {
	Mode     string      `json:"mode"`
	Via      string      `json:"via"` // song | stem (stem also for a take that is not a stem) | lego
	Clips    []regenClip `json:"clips"`
	Track    *string     `json:"track,omitempty"` // Lego's part
	Title    string      `json:"title,omitempty"` // new_part: its take's title
	Part     string      `json:"part,omitempty"`  // new_part: the take placed (a second take is its version)
	From     *float64    `json:"from"`            // mix seconds; nil: the whole clip
	To       *float64    `json:"to"`
	Song     string      `json:"song"`  // the take repainted or covered
	Split    string      `json:"split"` // Via song: the split model
	Session  string      `json:"session"`
	Estimate float64     `json:"estimate_s"`
	Model    string      `json:"model,omitempty"` // the model it runs: an ACE-Step variant or yue2 (plan 69)
	Paths    []regenPath `json:"paths"`           // one per song run
	Placed   bool        `json:"placed"`
}

// regenClip is a clip as it was asked on: its take (the old one) and that take's stem part.
type regenClip struct {
	ID     string  `json:"id"`
	TakeID string  `json:"take_id"`
	Stem   *string `json:"stem,omitempty"`
}

// regenPath is one song run, its split run (Via song) and the takes filed per clip once done.
type regenPath struct {
	Song  string            `json:"song"`
	Split string            `json:"split,omitempty"`
	Filed map[string]string `json:"filed,omitempty"`
}

// regenEstimate is the warm GPU seconds of one run of plan (plan 66's measured rates on the M5 Pro: a 30 s window
// repaint of 92 s 12.7 s on XL turbo, 116 s on XL sft; a whole-song XL turbo pass 32 s for 210 s; htdemucs 7.8 s and
// BS-Roformer-SW 97 s for 210 s). ponytail: linear in the seconds heard, the 2B turbo guessed at 0.7x XL turbo.
func regenEstimate(mode, variant, split string, songS, rangeS float64) float64 {
	perS, heardS := map[string]float64{"turbo-2b": 0.1, "xl-turbo": 0.15, "xl-sft": 1.0, "yue2": 2.0}[variant], songS // yue2: plan 69, ~2x
	switch {
	case variant == "base-2b" || variant == "xl-base": // Lego (plan 66 phase 7): measured on the seconds heard, a range's window or the whole
		perS = map[string]float64{"base-2b": legoPerS, "xl-base": legoXLPerS}[variant]
		if rangeS > 0 {
			heardS = min(songS, rangeS+2*regenWindow)
		}
	case mode == "repaint":
		perS = map[string]float64{"turbo-2b": 0.1, "xl-turbo": 0.14, "xl-sft": 1.26}[variant]
		heardS = min(songS, rangeS+2*regenWindow)
	}
	s := perS * heardS // the split runs on the whole song
	switch split {
	case "htdemucs":
		s += 0.037 * songS
	case "bs-roformer-sw":
		s += 0.46 * songS
	}
	return math.Round(s)
}

// pickRun is the first published workflow of ids with a node whose kind ends with one of suffixes that can run now (its
// <family>/model node set to variant when given) and that node, else why in words: what is the verb ("split",
// "regenerate"), title the model's name.
func (s *Service) pickRun(ids, suffixes []string, variant, what, title string) (registry.Workflow, string, string) {
	templates, now := s.registry.Workflows(), time.Now()
	none := "Can't " + what + ": no runner that can " + what + " is on; start the Mac's runner and ask again."
	for _, id := range ids {
		i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id })
		if i < 0 {
			continue
		}
		w := templates[i]
		node := revoiceNode(w, suffixes)
		if node == "" {
			continue
		}
		graph := map[string]registry.Node{}
		for nid, n := range w.Nodes {
			n.Params = merged(w.NodeSchemas[n.Kind], n.Params)
			if variant != "" && strings.HasSuffix(n.Kind, "/model") {
				n.Params["variant"] = variant
			}
			graph[nid] = n
		}
		nodes, _ := json.Marshal(graph)
		_, _, reason := eligible(s.registry, s.registry.Hosts(), model.Run{WorkflowID: w.ID, Env: w.Env, Nodes: nodes}, now)
		switch {
		case reason == "":
			return w, node, ""
		case strings.HasPrefix(reason, "no live host for env") && !strings.Contains(reason, " has "):
			return registry.Workflow{}, "", none
		case strings.Contains(reason, " has model "):
			return registry.Workflow{}, "", "Can't " + what + ": " + title + " is not on this Mac; download it in Models and ask again."
		}
		return registry.Workflow{}, "", "Can't " + what + " now: " + reason + "."
	}
	return registry.Workflow{}, "", none
}

// RegenerateMix is POST /mixer/mixes/{id}/regenerate: its runs queued, the regenerate answered running.
func (s *Service) RegenerateMix(ctx context.Context, caller common.Caller, id string, body *dto.MixRegenerate) (dto.MixRegen, error) {
	return s.regenerate(ctx, caller, id, body, false)
}

// regenerate checks body against the mix and, unless dry (the Assistant's card: the estimate, nothing made), queues
// its runs and stores it.
func (s *Service) regenerate(ctx context.Context, caller common.Caller, id string, body *dto.MixRegenerate, dry bool) (dto.MixRegen, error) {
	var out dto.MixRegen
	if !s.registry.Ready() {
		return out, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var runs []dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if body.BaseRevision > row.Revision {
			return staleMix(row)
		}
		// alpha.15 row 7: an older revision rebases on the latest (its clips by id, its range checked there); a clip
		// gone, changed or a range that no longer fits since is a 409. The result is placed under the mix's lock at the time.
		if body.BaseRevision < row.Revision {
			if err := regenSameClips(ctx, tx, row, body); err != nil {
				return err
			}
		}
		plan, inputs, w, err := s.regenPlanOf(ctx, tx, row, body)
		var refused *network.APIError
		if body.BaseRevision < row.Revision && errors.As(err, &refused) && slices.Contains(regenMoved, refused.Message) {
			return network.NewConflictError(refused.Message, nil)
		}
		if err != nil {
			return err
		}
		out = dto.MixRegen{State: "running", Step: "repaint", Mode: plan.Mode, Via: plan.Via, Track: plan.Track, From: plan.From, To: plan.To,
			RunIDs: []string{}, EstimateS: plan.Estimate * float64(cmp.Or(deref(body.Takes), 1)), CreatedAt: time.Now(), Model: plan.Model}
		for _, c := range plan.Clips {
			out.Clips = append(out.Clips, c.ID)
		}
		if dry {
			return nil
		}
		for range cmp.Or(deref(body.Takes), 1) {
			run, err := s.createRun(ctx, tx, caller, plan.Session, &dto.RunRequest{WorkflowID: w.ID, Inputs: jsonInputs(inputs)})
			if err != nil {
				return err
			}
			runs = append(runs, run)
			plan.Paths = append(plan.Paths, regenPath{Song: run.ID})
			out.RunIDs = append(out.RunIDs, run.ID)
		}
		out.ID = utility.NewID()
		raw, _ := json.Marshal(plan)
		return tx.QueryRow(ctx, `INSERT INTO mix_regens (id, owner_id, mix_id, plan, run_ids)
			VALUES ($1, $2, $3, $4, $5::text[]::uuid[]) RETURNING created_at`, out.ID, caller.ID, row.ID, raw, out.RunIDs).Scan(&out.CreatedAt)
	})
	if err != nil {
		return out, err
	}
	for i := range runs {
		if err := s.placeQueued(ctx, &runs[i]); err != nil {
			return out, err
		}
	}
	return out, nil
}

// regenSameClips is nil when each clip of body still in the mix plays what it did at body's base revision, else 409:
// its take and, for a range, its take time under the mix (At - In; a trim that keeps it is fine, the range is checked
// on the latest), for the whole clip its At, In and Out. A base revision no longer kept is stale; a clip gone now is
// left to regenPlanOf.
func regenSameClips(ctx context.Context, tx pgx.Tx, row mixRow, body *dto.MixRegenerate) error {
	var raw []byte
	err := tx.QueryRow(ctx, `SELECT doc FROM mix_revisions WHERE mix_id = $1 AND revision = $2`, row.ID, body.BaseRevision).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return staleMix(row)
	} else if err != nil {
		return err
	}
	was, err := mixer.Parse(raw)
	if err != nil {
		return err
	}
	now := row.doc()
	for _, id := range body.Clips {
		c, _ := now.Clip(id)
		if c == nil {
			continue
		}
		b, _ := was.Clip(id)
		same := b != nil && b.TakeID == c.TakeID && math.Abs((b.At-b.In)-(c.At-c.In)) < 0.0005
		if same && body.From == nil {
			same = b.At == c.At && b.In == c.In && b.Out == c.Out
		}
		if !same {
			return network.NewConflictError(regenChanged, nil)
		}
	}
	return nil
}

// regenPlanOf resolves body on the mix: the clips and their takes, the route, the song, the range in take seconds,
// the workflow and its inputs; else the refusal.
func (s *Service) regenPlanOf(ctx context.Context, tx pgx.Tx, row mixRow, body *dto.MixRegenerate) (regenPlan, map[string]any, registry.Workflow, error) {
	var w registry.Workflow
	refuse := func(why string) (regenPlan, map[string]any, registry.Workflow, error) {
		return regenPlan{}, nil, w, network.NewUnprocessableError(why, nil)
	}
	doc := row.doc()
	plan := regenPlan{Mode: body.Mode, From: body.From, To: body.To, Via: "stem"}
	var clips []*mixer.Clip
	for _, cid := range body.Clips {
		c, _ := doc.Clip(cid)
		if c == nil {
			return refuse("That clip is gone.")
		}
		clips = append(clips, c)
	}
	takes, _, err := s.mixTakes(ctx, tx, row.OwnerID, mixer.TakeIDs(doc)) // every take: Lego's context reads the others
	if err != nil {
		return plan, nil, w, err
	}
	for _, c := range clips {
		t, ok := takes[c.TakeID]
		switch {
		case !ok:
			return refuse("That clip is gone.")
		case c.Stretch != nil: // API 1.174: a regenerated range must align with the take
			return refuse("Reset stretch first")
		case t.Sound == nil || *t.Sound != "music":
			return refuse("Music only")
		}
		plan.Clips = append(plan.Clips, regenClip{ID: c.ID, TakeID: c.TakeID, Stem: t.Stem})
	}
	first := takes[clips[0].TakeID]
	if first.Stem != nil {
		plan.Via = cmp.Or(deref(body.Via), "song")
	}
	if body.Mode == "new_part" { // API 1.156: Lego's part on a new track
		plan.Via, plan.Track = "lego", body.Track
		switch {
		case len(clips) > 1:
			return refuse("One clip for a new part")
		case len(doc.Tracks) >= mixer.MaxTracks:
			return refuse(fmt.Sprintf("%d tracks at most", mixer.MaxTracks))
		}
	} else if plan.Via == "lego" { // a stem's part made again against the song's others
		part, ok := legoOf[deref(first.Stem)]
		switch {
		case body.Mode == "cover":
			return refuse("Lego can't cover")
		case !ok:
			return refuse("Lego can't make " + deref(first.Stem))
		}
		plan.Track = &part
	}
	if deref(body.Variant) == "yue2" && (body.From != nil || plan.Via == "lego" || (first.Stem != nil && plan.Via == "stem") || body.Mode == "repaint") { // API 1.162; a stem alone: plan 69 review
		return refuse(yue2Whole)
	}
	// a range: 3-90 s inside every clip, at one take time on all (stems of one song line up)
	var span [2]float64
	if body.From != nil {
		a, b := *body.From, *body.To
		if b-a < 3-1e-9 || b-a > 90+1e-9 {
			return refuse("Range 3-90 s")
		}
		for i, c := range clips {
			if a < c.At-0.0005 || b > c.End()+0.0005 {
				return refuse("Outside the clip")
			}
			at := [2]float64{c.In + a - c.At, c.In + b - c.At}
			if i > 0 && math.Abs(at[0]-span[0]) > 0.001 {
				return refuse("Clips out of line")
			}
			span = at
		}
	} else if body.Mode == "repaint" || body.Mode == "new_part" {
		return refuse("Range 3-90 s")
	}
	if len(clips) > 1 {
		for _, c := range plan.Clips[1:] {
			t := takes[c.TakeID]
			if plan.Via != "song" || t.StemOf == nil || first.StemOf == nil || *t.StemOf != *first.StemOf {
				return refuse("Clips of different songs")
			}
		}
	}
	var lego []string
	if plan.Via == "lego" {
		heard := [2]float64{clips[0].At, clips[0].End()}
		if body.From != nil {
			heard = [2]float64{*body.From, *body.To}
		}
		if lego, err = legoContext(doc, takes, clips[0], heard, body.Mode != "new_part"); err != nil {
			return plan, nil, w, err
		}
	}
	plan.Song = clips[0].TakeID
	if plan.Via == "song" {
		if first.StemOf == nil {
			return refuse("Source deleted")
		}
		plan.Song = *first.StemOf
		// the newest song the clips' takes were cut from (a version's song_now, still there), so a range heard around
		// is what plays on the clip; clips that disagree keep their shared song
		var now []string
		ids := make([]string, len(clips))
		for i, c := range clips {
			ids[i] = c.TakeID
		}
		if err := tx.QueryRow(ctx, `SELECT coalesce(array_agg(DISTINCT coalesce(s.id::text, '')), '{}') FROM takes t
			LEFT JOIN takes s ON s.id::text = t.audio->>'song_now' AND s.deleted_at IS NULL WHERE t.id = ANY($1::uuid[])`,
			ids).Scan(&now); err != nil {
			return plan, nil, w, err
		}
		if len(now) == 1 && now[0] != "" {
			plan.Song = now[0]
		}
		var workflow string
		if err := tx.QueryRow(ctx, `SELECT coalesce(r.workflow_id, '') FROM takes t LEFT JOIN runs r ON r.id = t.run_id
			WHERE t.id = $1`, clips[0].TakeID).Scan(&workflow); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return plan, nil, w, err
		}
		plan.Split = "htdemucs"
		if strings.HasSuffix(workflow, "split-6") {
			plan.Split = "bs-roformer-sw"
		}
	}
	var made json.RawMessage
	var session *string
	var songS float64
	var title string
	// Lego reads the stem's song's made_with (its lyrics, its title) when it is still there, else the clip take's
	err = tx.QueryRow(ctx, `SELECT coalesce(s.made_with, t.made_with), t.session_id::text,
		coalesce((t.audio->>'duration_s')::float8, 0), coalesce(s.title, t.title)
		FROM takes t LEFT JOIN takes s ON $2 AND s.id::text = t.audio->>'stem_of' AND s.deleted_at IS NULL
		WHERE t.id = $1 AND t.deleted_at IS NULL AND t.ready AND t.kind = 'audio'`, plan.Song, plan.Via == "lego").
		Scan(&made, &session, &songS, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return refuse("Source deleted")
	} else if err != nil {
		return plan, nil, w, err
	}
	var origin struct {
		WorkflowID string `json:"workflow_id"`
	}
	_ = json.Unmarshal(made, &origin)
	mine := slices.Contains(yue2Workflows, origin.WorkflowID) // plan 69: New take on a YuE2 song reruns YuE2
	if deref(body.Variant) == "yue2" || (body.Variant == nil && body.Mode == "new_take" && body.From == nil && plan.Via != "lego" && mine) {
		return s.yue2Plan(ctx, tx, row.OwnerID, plan, body, made, title, songS, session, mine)
	}
	variant, model, suffixes := cmp.Or(deref(body.Variant), "xl-turbo"), body.Mode, []string{"/repaint", "/cover"}
	if plan.Via == "lego" {
		variant, model, suffixes = "base-2b", "lego", []string{"/lego", "/repaint"}
		if deref(body.Variant) == "xl-base" { // API 1.157: Lego's other model
			variant = "xl-base"
		}
	} else if strings.HasSuffix(variant, "base") { // a base is Lego's only
		return refuse("variant is turbo-2b, xl-turbo or xl-sft")
	}
	plan.Model = variant
	w, node, why := s.pickRun(regenModels[model], suffixes, variant, "regenerate", variantTitles[variant])
	if why == "" && plan.Split != "" {
		_, _, why = s.splitPick(plan.Split)
	}
	if why != "" {
		return plan, nil, w, network.NewConflictError(why, nil)
	}
	if plan.Session, err = splitSession(ctx, tx, row.OwnerID, session); err != nil {
		return plan, nil, w, err
	}

	var inputs map[string]any
	if plan.Via == "lego" {
		if span == [2]float64{} { // the whole clip (new_take via lego)
			span = [2]float64{clips[0].In, clips[0].Out}
		}
		inputs = legoInputs(w, node, *plan.Track, variant, lego, body, made, span, body.From != nil)
		plan.Estimate = regenEstimate("lego", variant, "", songS, rangeOf(body))
		if body.Mode == "new_part" {
			plan.Title = strings.TrimSpace(title + " · " + partWord(*plan.Track))
		}
		return plan, inputs, w, nil
	}
	inputs = regenInputs(w, node, plan, body, made, doc.BPM, title, span, songS)
	plan.Estimate = regenEstimate(body.Mode, variant, plan.Split, songS, span[1]-span[0])
	return plan, inputs, w, nil
}

// yue2Plan is a whole clip by YuE2 (plan 69, API 1.162): New take on a YuE2 song reruns its own workflow with its own
// inputs and a new seed; a cover (or a New take on another song) runs yue2-cover on the song, the style the text (a
// cover's), else the song's own caption or title, its lyrics the song's own.
func (s *Service) yue2Plan(ctx context.Context, tx pgx.Tx, ownerID string, plan regenPlan, body *dto.MixRegenerate, made json.RawMessage,
	title string, songS float64, session *string, mine bool) (regenPlan, map[string]any, registry.Workflow, error) {
	var mw struct {
		WorkflowID string         `json:"workflow_id"`
		Prompt     *string        `json:"prompt"`
		Inputs     map[string]any `json:"inputs"`
		Typed      map[string]any `json:"typed"`
	}
	_ = json.Unmarshal(made, &mw)
	id := yue2Cover
	if body.Mode == "new_take" && mine {
		id = mw.WorkflowID
	}
	w, _, why := s.pickRun([]string{id}, []string{""}, "", "regenerate", "YuE2")
	if why == "" && plan.Split != "" {
		_, _, why = s.splitPick(plan.Split)
	}
	if why != "" {
		return plan, nil, w, network.NewConflictError(why, nil)
	}
	var err error
	if plan.Session, err = splitSession(ctx, tx, ownerID, session); err != nil {
		return plan, nil, w, err
	}
	if id == yue2Cover && songS > yue2CoverMaxS {
		return plan, nil, w, network.NewUnprocessableError(yue2SourceOver, nil)
	}
	plan.Model, plan.Estimate = "yue2", regenEstimate(body.Mode, "yue2", plan.Split, songS, 0)
	in := map[string]any{}
	if id == mw.WorkflowID { // the take's own settings, as Reuse (the prompt as typed), a new seed
		maps.Copy(in, mw.Inputs)
		maps.Copy(in, mw.Typed)
		for nid, n := range w.Nodes {
			for _, p := range w.NodeSchemas[n.Kind].Params {
				if p.Type == "seed" {
					in[nid+"."+p.Name] = -1.0
				}
			}
		}
		return plan, in, w, nil
	}
	text := title
	if mw.Prompt != nil && strings.TrimSpace(*mw.Prompt) != "" {
		text = *mw.Prompt
	}
	if body.Text != nil && strings.TrimSpace(*body.Text) != "" && body.Mode == "cover" {
		text = *body.Text
	}
	lyrics := gallery.SungLyrics(made) // none when it was instrumental (plan 69 review)
	source := false
	for _, nid := range slices.Sorted(maps.Keys(w.Nodes)) {
		n := w.Nodes[nid]
		for _, p := range w.NodeSchemas[n.Kind].Params {
			switch {
			case p.Type == "media" && slices.Contains(p.Accepts, "audio") && !source:
				in[nid+"."+p.Name], source = map[string]any{"take_id": plan.Song}, true
			case n.Kind == "prompt" && p.Name == "text":
				in[nid+".text"] = text
			case p.Name == "lyrics" && lyrics != "":
				if p.Max != nil && float64(utf8.RuneCountInString(lyrics)) > *p.Max { // the pack's own cap
					return plan, nil, w, network.NewUnprocessableError("Lyrics too long for YuE2", nil)
				}
				in[nid+".lyrics"] = lyrics
			case n.Kind == "yue2/transcribe" && p.Name == "plan" && body.Plan != nil: // the cover's Plan (API 1.162)
				in[nid+".plan"] = *body.Plan
			}
		}
	}
	return plan, in, w, nil
}

// rangeOf is body's range in seconds, 0 for the whole clip.
func rangeOf(body *dto.MixRegenerate) float64 {
	if body.From == nil {
		return 0
	}
	return *body.To - *body.From
}

// legoContext is what Lego plays against for clip c over mix seconds heard (API 1.156): a stem's song's stems on the
// mix, a take per part, the clip under most of heard (in line with c, else `Clips out of line`), without c's own part when
// `others` (via lego: the part made anew, not copied); a take that is not a stem, itself. None: `No other parts on
// the mix`.
func legoContext(doc mixer.Doc, takes map[string]dto.MixTake, c *mixer.Clip, heard [2]float64, others bool) ([]string, error) {
	t := takes[c.TakeID]
	if t.Stem == nil || t.StemOf == nil {
		return []string{c.TakeID}, nil
	}
	var out, stems []string
	most := map[string]float64{}
	for _, tr := range doc.Tracks {
		for _, x := range tr.Clips {
			xt, ok := takes[x.TakeID]
			over := min(x.End(), heard[1]) - max(x.At, heard[0])
			switch {
			case !ok || xt.Stem == nil || xt.StemOf == nil || *xt.StemOf != *t.StemOf, over <= 0.0005,
				others && *xt.Stem == *t.Stem:
				continue
			case math.Abs((x.In-x.At)-(c.In-c.At)) > 0.001:
				return nil, network.NewUnprocessableError("Clips out of line", nil)
			}
			// one take a part: the clip under most of heard (a stem cut by an earlier regenerate is in pieces)
			if i := slices.Index(stems, *xt.Stem); i < 0 {
				stems, out = append(stems, *xt.Stem), append(out, x.TakeID)
				most[*xt.Stem] = over
			} else if over > most[*xt.Stem] {
				out[i], most[*xt.Stem] = x.TakeID, over
			}
		}
	}
	if len(out) == 0 {
		return nil, network.NewUnprocessableError("No other parts on the mix", nil)
	}
	return out, nil
}

// legoInputs are a Lego run's inputs (API 1.156): the context takes, the part, the span in take seconds (a range
// hears 30 s each side, the whole clip all of it), the text (absent: the part's name), the lyrics only for a sung part
// (BPM and key never: upstream's Lego sets none), the 2B base. The fake (echo-repaint) repaints the first context
// take over the span.
func legoInputs(w registry.Workflow, node, track, variant string, context []string, body *dto.MixRegenerate, made json.RawMessage,
	span [2]float64, ranged bool) map[string]any {
	in := map[string]any{node + ".span": map[string]any{"start": span[0], "end": span[1]}}
	if strings.HasSuffix(w.Nodes[node].Kind, "/lego") {
		var rows []map[string]any
		for _, id := range context {
			rows = append(rows, map[string]any{"audio": map[string]any{"take_id": id}})
		}
		in[node+".context"], in[node+".track"] = rows, track
		if ranged {
			in[node+".context_s"] = regenWindow
		}
	} else {
		in[node+".source"] = map[string]any{"take_id": context[0]}
	}
	text := strings.ReplaceAll(track, "_", " ")
	if body.Text != nil && strings.TrimSpace(*body.Text) != "" {
		text = *body.Text
	}
	if _, ok := w.Nodes["prompt"]; ok {
		in["prompt.text"] = text
	}
	if _, ok := w.Nodes["song"]; ok {
		sung := track == "vocals" || track == "backing_vocals"
		in["song.instrumental"] = !sung
		var mw struct {
			Inputs map[string]any `json:"inputs"`
		}
		_ = json.Unmarshal(made, &mw)
		for _, k := range []string{"lyrics", "language"} {
			if v, ok := mw.Inputs["song."+k]; ok && sung && hasParam(w, "song", k) {
				in["song."+k] = v
			}
		}
	}
	if m, ok := w.Nodes["model"]; ok && strings.HasSuffix(m.Kind, "/model") {
		in["model.variant"] = variant
	}
	return in
}

// regenInputs are the run's inputs: the source take and span (repaint, with its window; a cover: Keep, its fake a
// repaint of the whole take), the style (the text, else the source's own caption, else its title), the source's
// song settings when ACE-Step made it (BPM else the mix's), the model.
func regenInputs(w registry.Workflow, node string, plan regenPlan, body *dto.MixRegenerate, made json.RawMessage,
	bpm *float64, title string, span [2]float64, songS float64) map[string]any {
	var mw struct {
		Prompt *string        `json:"prompt"`
		Inputs map[string]any `json:"inputs"`
	}
	_ = json.Unmarshal(made, &mw)
	set := func(key string, v any) map[string]any { return map[string]any{key: v} }
	in := set(node+".source", map[string]any{"take_id": plan.Song})
	cover := strings.HasSuffix(w.Nodes[node].Kind, "/cover")
	switch {
	case cover && body.Mode == "cover":
		in[node+".strength"] = cmp.Or(deref(body.Keep), 0.6)
	case cover:
		in[node+".strength"] = 0.9 // a new take: the same song, another seed
	case body.Mode == "repaint":
		in[node+".span"] = map[string]any{"start": span[0], "end": span[1]}
	default: // the fake's cover: the whole take repainted
		in[node+".span"] = map[string]any{"start": 0, "end": songS}
	}
	if body.Mode == "repaint" && hasParam(w, node, "context_s") {
		in[node+".context_s"] = regenWindow
	}
	text := title
	if mw.Prompt != nil && strings.TrimSpace(*mw.Prompt) != "" {
		text = *mw.Prompt
	}
	if body.Text != nil && strings.TrimSpace(*body.Text) != "" && body.Mode != "new_take" {
		text = *body.Text
	}
	if _, ok := w.Nodes["prompt"]; ok {
		in["prompt.text"] = text
	}
	if _, ok := w.Nodes["song"]; ok {
		for _, k := range []string{"lyrics", "instrumental", "bpm", "key", "time", "language"} {
			if v, ok := mw.Inputs["song."+k]; ok && hasParam(w, "song", k) {
				in["song."+k] = v
			}
		}
		if v, ok := in["song.bpm"].(float64); (!ok || v == 0) && bpm != nil && hasParam(w, "song", "bpm") {
			in["song.bpm"] = math.Round(*bpm)
		}
	}
	if m, ok := w.Nodes["model"]; ok && strings.HasSuffix(m.Kind, "/model") {
		in["model.variant"] = cmp.Or(deref(body.Variant), "xl-turbo")
	}
	return in
}

// regenRow is a mix_regens row.
type regenRow struct {
	ID, OwnerID, MixID, State string
	Error                     *string
	Plan                      json.RawMessage
	RunIDs                    []string
	CreatedAt                 time.Time
}

const regenCols = `id::text, owner_id::text, mix_id::text, state, error, plan, run_ids::text[], created_at`

// mixRegens are the mix's regenerates as they go, oldest first: a running one whose run failed or was cancelled shows
// failed with the run's error; step and progress from its newest run.
func mixRegens(ctx context.Context, tx pgx.Tx, mixID string) ([]dto.MixRegen, error) {
	rows, err := collect[regenRow](ctx, tx, `SELECT `+regenCols+` FROM mix_regens WHERE mix_id = $1 ORDER BY created_at, id`, mixID)
	out := []dto.MixRegen{}
	for _, r := range rows {
		var p regenPlan
		_ = json.Unmarshal(r.Plan, &p)
		g := dto.MixRegen{ID: r.ID, State: r.State, Step: "repaint", Mode: p.Mode, Via: p.Via, Track: p.Track, From: p.From, To: p.To,
			RunIDs: r.RunIDs, EstimateS: p.Estimate * float64(len(p.Paths)), Error: r.Error, CreatedAt: r.CreatedAt}
		for _, c := range p.Clips {
			g.Clips = append(g.Clips, c.ID)
		}
		type runRow struct {
			ID, Status string
			Error      *string
			Step, Of   *float64
		}
		runs, err := collect[runRow](ctx, tx, `SELECT id::text, status, error, (progress->>'step')::float8,
			(progress->>'of')::float8 FROM runs WHERE id = ANY($1::uuid[])`, r.RunIDs)
		if err != nil {
			return out, err
		}
		done, dead := 0, map[string]bool{}
		var why *string
		for _, id := range r.RunIDs {
			i := slices.IndexFunc(runs, func(x runRow) bool { return x.ID == id })
			if i < 0 {
				continue
			}
			x := runs[i]
			switch x.Status {
			case "failed", "cancelled":
				dead[id] = true
				if why == nil {
					why = cmp.Or(x.Error, ptrTo("The run was stopped."))
				}
			case "succeeded":
				done++
			}
			if slices.ContainsFunc(p.Paths, func(q regenPath) bool { return q.Split == id }) {
				g.Step = "split"
			}
			if x.Step != nil && x.Of != nil && *x.Of > 0 {
				g.Progress = min(1, *x.Step / *x.Of)
			}
		}
		// takes 2: failed once no path can still place; a placed one whose other take failed is done
		if g.State == "running" && why != nil && !slices.ContainsFunc(p.Paths, func(q regenPath) bool { return regenOpen(q, dead) }) {
			if p.Placed {
				continue
			}
			g.State, g.Error = "failed", why
		}
		if done == len(r.RunIDs) && g.State == "running" {
			g.Step, g.Progress = "place", 1
		}
		out = append(out, g)
	}
	return out, err
}

func ptrTo[T any](v T) *T { return &v }

// regenOpen: q can still place (nothing filed yet, none of its runs failed or cancelled).
func regenOpen(q regenPath, dead map[string]bool) bool {
	return len(q.Filed) == 0 && !dead[q.Song] && !dead[q.Split]
}

// StopRegenerate is DELETE …/regenerate/{regen_id}: its open runs cancelled, the row gone; takes made stay.
func (s *Service) StopRegenerate(ctx context.Context, caller common.Caller, mixID, regenID string) error {
	if !utility.IsUUID(regenID) {
		return errNotFound
	}
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		if _, err := readMix(ctx, tx, mixID, false); err != nil { // no lock: the chain locks the row, then the mix
			return err
		}
		q := `SELECT ` + regenCols + ` FROM mix_regens WHERE id = $1 AND mix_id = $2`
		r, err := one[regenRow](ctx, tx, q, regenID, mixID)
		if err != nil {
			return err
		}
		// the runs before the row, as the projector (a run, then the row in chainRegen); then any it queued meanwhile
		if err := s.cancelRegenRuns(ctx, tx, r.RunIDs, false); err != nil {
			return err
		}
		if r, err = one[regenRow](ctx, tx, q+` FOR UPDATE`, regenID, mixID); errors.Is(err, errNotFound) {
			return nil // the chain finished it
		} else if err != nil {
			return err
		}
		if err := s.cancelRegenRuns(ctx, tx, r.RunIDs, false); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM mix_regens WHERE id = $1`, r.ID)
		return err
	})
}

// cancelRegenRuns cancels ids' open runs; skip: those another transaction holds (Stop, cancelling them itself).
func (s *Service) cancelRegenRuns(ctx context.Context, tx pgx.Tx, ids []string, skip bool) error {
	lock := "FOR UPDATE"
	if skip {
		lock += " SKIP LOCKED"
	}
	for _, id := range ids {
		run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 AND status IN ('queued', 'running') `+lock, id)
		if errors.Is(err, errNotFound) {
			continue
		} else if err != nil {
			return err
		}
		if _, err := s.cancelRun(ctx, tx, run); err != nil {
			return err
		}
	}
	return nil
}

// chainRegen moves a regenerate on when one of its runs succeeded (the projector's transaction, as System): a song
// run Via song queues its split; a run whose result is the clip's new take files it and places it. A refusal fails
// the regenerate with its reason, never the projector.
func (s *Service) chainRegen(ctx context.Context, tx pgx.Tx, run model.Run) error {
	r, err := one[regenRow](ctx, tx, `SELECT `+regenCols+` FROM mix_regens WHERE run_ids @> ARRAY[$1]::uuid[]
		AND owner_id = $2 AND state = 'running' FOR UPDATE`, run.ID, run.OwnerID)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	sp, err := tx.Begin(ctx) // as the owner, in a savepoint (as a draft's upscale)
	if err != nil {
		return err
	}
	if _, err := sp.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.role', 'user', true)`, run.OwnerID); err != nil {
		return err
	}
	why, err := s.regenNext(ctx, sp, common.Caller{ID: run.OwnerID}, &r, run.ID)
	var refused *network.APIError
	keep := true // regenNext's own why comes after nothing or the filing (kept: the takes are versions, extras gone)
	if errors.As(err, &refused) && refused.Code < 500 {
		why, err, keep = refused.Message, nil, false
	}
	if err != nil {
		return err
	}
	if keep {
		if err = sp.Commit(ctx); err == nil {
			_, err = tx.Exec(ctx, `SELECT set_config('app.user_id', '', true), set_config('app.role', 'system', true)`)
		}
	} else {
		err = sp.Rollback(ctx)
	}
	if err != nil || why == "" {
		return err
	}
	log.Printf("mixer: regenerate %s failed: %s", r.ID, why)
	if _, err := tx.Exec(ctx, `UPDATE mix_regens SET state = 'failed', error = $2 WHERE id = $1`, r.ID, why); err != nil {
		return err
	}
	return s.cancelRegenRuns(ctx, tx, r.RunIDs, true) // nothing more can place: the other take stops
}

// regenNext is chainRegen's step as the owner: "" or why it stops.
func (s *Service) regenNext(ctx context.Context, tx pgx.Tx, caller common.Caller, r *regenRow, runID string) (string, error) {
	var p regenPlan
	if err := json.Unmarshal(r.Plan, &p); err != nil {
		return "", err
	}
	k := slices.IndexFunc(p.Paths, func(q regenPath) bool { return q.Song == runID || q.Split == runID })
	if k < 0 {
		return "", nil
	}
	path := &p.Paths[k]
	type output struct {
		TakeID string
		Stem   *string
	}
	outs, err := collect[output](ctx, tx, `SELECT o.take_id::text, t.audio->>'stem' FROM run_outputs o JOIN takes t ON t.id = o.take_id
		WHERE o.run_id = $1 ORDER BY o.idx`, runID)
	if err != nil {
		return "", err
	}
	if len(outs) == 0 {
		return "The run made no take.", nil
	}
	path.Filed = map[string]string{}
	switch {
	case path.Song == runID && p.Via == "song": // the new song: split it again
		w, node, why := s.splitPick(p.Split)
		if why != "" {
			return why, nil
		}
		split, err := s.createRun(ctx, tx, caller, p.Session, &dto.RunRequest{WorkflowID: w.ID,
			Inputs: jsonInputs(map[string]any{node + ".source": map[string]any{"take_id": outs[0].TakeID}})})
		if err != nil {
			return "", err
		}
		path.Split = split.ID
		r.RunIDs = append(r.RunIDs, split.ID)
		return "", s.saveRegen(ctx, tx, r, p)
	case path.Song == runID: // the clip's own take made again
		for _, c := range p.Clips {
			path.Filed[c.ID] = outs[0].TakeID
		}
	default: // the split: each clip's part, the other stems deleted
		var keep []string
		for _, c := range p.Clips {
			i := slices.IndexFunc(outs, func(o output) bool { return c.Stem != nil && o.Stem != nil && *o.Stem == *c.Stem })
			if i < 0 {
				return fmt.Sprintf("No %s in the split.", deref(c.Stem)), nil
			}
			path.Filed[c.ID] = outs[i].TakeID
			keep = append(keep, outs[i].TakeID)
		}
		if _, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE run_id = $1 AND deleted_at IS NULL
			AND NOT id = ANY($2::uuid[])`, runID, keep); err != nil {
			return "", err
		}
	}
	for _, c := range p.Clips { // a version of the clip's take: its stack, part, song and title; the old take a parent
		old := c.TakeID
		if p.Mode == "new_part" { // a new part is its own take; a second one is a version of the first placed
			if old = p.Part; old == "" {
				if _, err := tx.Exec(ctx, `UPDATE takes SET title = $2 WHERE id = $1`, path.Filed[c.ID], p.Title); err != nil {
					return "", err
				}
				continue
			}
		}
		if err := fileVersion(ctx, tx, r.OwnerID, path.Filed[c.ID], old); err != nil {
			return "", err
		}
	}
	if !p.Placed {
		if why, err := s.placeRegen(ctx, tx, r.MixID, p, path.Filed); err != nil || why != "" {
			return why, err
		}
		p.Placed = true
		if p.Mode == "new_part" {
			p.Part = path.Filed[p.Clips[0].ID]
		}
	}
	var dead map[string]bool
	if err := tx.QueryRow(ctx, `SELECT coalesce(jsonb_object_agg(id::text, true), '{}') FROM runs WHERE id = ANY($1::uuid[])
		AND status IN ('failed', 'cancelled')`, r.RunIDs).Scan(&dead); err != nil {
		return "", err
	}
	if slices.ContainsFunc(p.Paths, func(q regenPath) bool { return regenOpen(q, dead) }) {
		return "", s.saveRegen(ctx, tx, r, p) // a second take still runs
	}
	_, err = tx.Exec(ctx, `DELETE FROM mix_regens WHERE id = $1`, r.ID)
	return "", err
}

func (s *Service) saveRegen(ctx context.Context, tx pgx.Tx, r *regenRow, p regenPlan) error {
	raw, _ := json.Marshal(p)
	_, err := tx.Exec(ctx, `UPDATE mix_regens SET plan = $2, run_ids = $3::text[]::uuid[] WHERE id = $1`, r.ID, raw, r.RunIDs)
	return err
}

// fileVersion makes take a version of old: old's stack, stem part, song and title, old added to its parents; a stem
// split from a new song keeps that song as song_now (the next Via song repaints it; stem_of stays the shared one).
func fileVersion(ctx context.Context, tx pgx.Tx, ownerID, take, old string) error {
	if take == old {
		return nil
	}
	if _, err := tx.Exec(ctx, `UPDATE takes n SET stack_id = o.stack_id, title = o.title,
		audio = coalesce(n.audio, '{}'::jsonb) - 'stem' - 'stem_of' - 'song_now'
			|| jsonb_strip_nulls(jsonb_build_object('stem', o.audio->'stem', 'stem_of', o.audio->'stem_of',
				'song_now', CASE WHEN n.audio->'stem_of' IS DISTINCT FROM o.audio->'stem_of' THEN n.audio->'stem_of' END))
		FROM takes o WHERE n.id = $1 AND o.id = $2`, take, old); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx)
		SELECT $1, $2, $3, coalesce(max(idx) + 1, 0) FROM take_parents WHERE take_id = $1 ON CONFLICT DO NOTHING`, take, old, ownerID)
	return err
}

// placeRegen puts filed (clip → its new take) on the mix at its latest revision as one revision by studio: a range
// split out of each clip at from and to with 30 ms crossfades on the cuts, else the clip's take swapped; "" or why
// not (a clip gone, its take changed, the range no longer inside it).
func (s *Service) placeRegen(ctx context.Context, tx pgx.Tx, mixID string, p regenPlan, filed map[string]string) (string, error) {
	row, err := readMix(ctx, tx, mixID, true)
	if errors.Is(err, errNotFound) {
		return regenGone, nil
	} else if err != nil {
		return "", err
	}
	before := row.doc()
	lens := map[string]float64{} // YuE2 (plan 69) makes its own length: the clip is cut to the shorter
	if p.Model == "yue2" {
		type length struct {
			ID string
			S  float64
		}
		got, err := collect[length](ctx, tx, `SELECT id::text, coalesce((audio->>'duration_s')::float8, 0) FROM takes
			WHERE id = ANY($1::uuid[])`, slices.Collect(maps.Values(filed)))
		if err != nil {
			return "", err
		}
		for _, l := range got {
			lens[l.ID] = l.S
		}
	}
	ops, why := regenOps(before, p, filed, lens)
	if why != "" {
		return why, nil
	}
	doc, err := s.applyMix(ctx, tx, row, before, ops)
	var refused *MagicEditError
	if errors.As(err, &refused) {
		return regenGone, nil
	} else if err != nil {
		return "", err
	}
	undo := row.Revision
	return "", storeMix(ctx, tx, &row, doc, write{by: "studio", ops: "regenerate"}, &undo, nil)
}

// regenOps are the place's ops on d, else why not: regenGone when a clip changed since it was asked, regenShort.
func regenOps(d mixer.Doc, p regenPlan, filed map[string]string, lens map[string]float64) ([]mixer.Op, string) {
	var ops []mixer.Op
	add := func(v map[string]any) {
		raw, _ := json.Marshal(v)
		ops = append(ops, mixer.Op{Name: v["op"].(string), Raw: raw})
	}
	var taken []string
	if p.Mode == "new_part" { // API 1.156: a new track after the clip's, named by the part, one clip on the range
		rc := p.Clips[0]
		c, tr := d.Clip(rc.ID)
		if c == nil || c.TakeID != rc.TakeID || c.Stretch != nil || *p.From < c.At-0.0005 || *p.To > c.End()+0.0005 {
			return nil, regenGone
		}
		tid := d.FreshID("t")
		in := c.In + *p.From - c.At
		add(map[string]any{"op": "track_add", "after": tr.ID, "track": map[string]any{"id": tid, "name": partWord(*p.Track)}})
		add(map[string]any{"op": "clip_add", "track": tid, "clip": map[string]any{"id": d.FreshID("c", tid),
			"take_id": filed[rc.ID], "at": *p.From, "in": in, "out": in + *p.To - *p.From}})
		return ops, ""
	}
	for _, rc := range p.Clips {
		c, tr := d.Clip(rc.ID)
		if c == nil || c.TakeID != rc.TakeID || c.Stretch != nil { // API 1.174: stretched since it was asked
			return nil, regenGone
		}
		take := filed[rc.ID]
		if p.From == nil {
			add(map[string]any{"op": "clip", "id": c.ID, "set": map[string]any{"take_id": take}})
			// never longer (the arrangement stays); cut so its crossfade out (half past its out) stays inside the take
			_, xf := mixer.Xfades(tr, slices.Index(tr.Clips, c))
			if n, ok := lens[take]; ok && n > 0 && n < c.Out+xf/2 {
				if n-xf/2 < c.In+regenMinS {
					return nil, regenShort
				}
				add(map[string]any{"op": "clip_trim", "id": c.ID, "out": n - xf/2})
			}
			continue
		}
		a, b := *p.From, *p.To
		if a < c.At-0.0005 || b > c.End()+0.0005 {
			return nil, regenGone
		}
		mid, left, right, edge := c.ID, "", "", regenEdge
		if p.Via == "lego" { // Lego is silent outside the range: split at any edge a split can make (10 ms)
			edge = 0.01
		}
		if a > c.At+edge {
			left, mid = c.ID, d.FreshID("c", taken...)
			taken = append(taken, mid)
			add(map[string]any{"op": "clip_split", "id": c.ID, "at": a, "new_id": mid})
		}
		if b < c.End()-edge {
			right = d.FreshID("c", taken...)
			taken = append(taken, right)
			add(map[string]any{"op": "clip_split", "id": mid, "at": b, "new_id": right})
		}
		set := map[string]any{"take_id": take}
		if right != "" {
			set["crossfade"] = regenCrossfade
		}
		add(map[string]any{"op": "clip", "id": mid, "set": set})
		if left != "" {
			add(map[string]any{"op": "clip", "id": left, "set": map[string]any{"crossfade": regenCrossfade}})
		}
	}
	return ops, ""
}
