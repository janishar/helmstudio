package studio

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// YuE2 score editing (API 1.162, contracts/README.md "YuE2 songs"; plan 69 phase 5): a YuE2 take's ABC score read
// parsed (GET /takes/{id}/score) and an edit rendered as a new take (POST: a run of yue2-score, a version of the take).
// The runner's first stage checks the ABC; studio refuses only a blank or oversize one.

const (
	yue2Score     = "yue2-score"
	scoreMaxBytes = 65536
	// API 1.170 (contracts/README.md, ACE Music songs; plan 81)
	aceMusicCover, aceMusicRetake, aceMusicScore = "ace-music-cover", "ace-music-retake", "ace-music-score"
	aceMusicOnly                                 = "ACE Music takes only"
)

// coverMax is each cover workflow's longest Source and its 422: YuE2's 6 min (API 1.162), ACE Music's 10 (1.170).
var coverMax = map[string]struct {
	s    float64
	text string
}{yue2Cover: {yue2CoverMaxS, yue2SourceOver}, aceMusicCover: {600, "Source over 10:00"}}

var (
	errNoScore = network.NewUnprocessableError("No score", nil)
	// a section marker: `% verse` (YuE2's), `%% [chorus]`, `P:Bridge`; never a `%%` directive
	scoreSection = regexp.MustCompile(`^(?:%\s+\[?([A-Za-z][\w '-]*?)\]?|%%\s*\[([^\]]+)\]|P:\s*(.+?))\s*$`)
	scoreTempo   = regexp.MustCompile(`^Q:\s*(?:[0-9]+/[0-9]+\s*=\s*)?([0-9]+)`)
)

// scoreRefusal is the ABC's 422 (blank, over 64 KB of UTF-8) for yue2-score (and from API 1.170 ace-music-score), on
// POST …/score and POST …/runs alike.
func scoreRefusal(workflowID string, inputs map[string]any) error {
	if workflowID != yue2Score && workflowID != aceMusicScore {
		return nil
	}
	abc, _ := inputs["score.abc"].(string)
	switch {
	case strings.TrimSpace(abc) == "":
		return network.NewUnprocessableError("Score empty", nil)
	case len(abc) > scoreMaxBytes:
		return network.NewUnprocessableError("Score over 64 KB", nil)
	}
	return nil
}

// coverRefusal is a cover's 422 for a Source over its longest (coverMax: yue2-cover 6 min, API 1.162; ace-music-cover
// 10 min, 1.170), on POST …/runs before the media checks (its param reads up to 600 s, as any song input).
func coverRefusal(ctx context.Context, tx pgx.Tx, ownerID, workflowID string, inputs map[string]any) error {
	limit, ok := coverMax[workflowID]
	ids := mediaIDs(inputs)
	if !ok || len(ids) == 0 {
		return nil // the media checks name a missing one
	}
	rows, err := inputTakes(ctx, tx, ownerID, ids)
	for _, row := range rows {
		if t := gallery.Facts(row.ID, row.Kind, row.Width, row.Height, row.Video, row.Audio); t.DurationS > limit.s+0.0005 {
			return network.NewUnprocessableError(limit.text, nil)
		}
	}
	return err
}

// retakeRefusal is ace-music-retake's 422 (API 1.170): its Source must be an ACE Music take, one with a Retake state
// (takes.state); an unknown or another user's take is left to the media checks.
func retakeRefusal(ctx context.Context, tx pgx.Tx, ownerID, workflowID string, inputs map[string]any) error {
	ids := mediaIDs(inputs)
	if workflowID != aceMusicRetake || len(ids) == 0 {
		return nil
	}
	var other bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM takes WHERE id = ANY($1::uuid[]) AND owner_id = $2
		AND deleted_at IS NULL AND ready AND state IS NULL)`, ids, ownerID).Scan(&other)
	if err == nil && other {
		err = network.NewUnprocessableError(aceMusicOnly, nil)
	}
	return err
}

// mediaIDs are the take ids of a run request's media values, by value: a cover's or a Retake's one Source.
func mediaIDs(inputs map[string]any) []string {
	var ids []string
	for _, v := range inputs {
		if m, ok := v.(map[string]any); ok {
			if id, _ := m["take_id"].(string); utility.IsUUID(id) {
				ids = append(ids, id)
			}
		}
	}
	return ids
}

// parseScore is abc as the editor reads it: its section markers in order with their first line (from 1), and the
// first Q: line's BPM (null without one, or outside 20-400).
func parseScore(abc, plan string) dto.Score {
	out := dto.Score{ABC: abc, Plan: plan, Sections: []dto.ScoreSection{}}
	for i, line := range strings.Split(abc, "\n") {
		line = strings.TrimSpace(line)
		if m := scoreSection.FindStringSubmatch(line); m != nil && len(out.Sections) < 200 {
			if name := strings.TrimSpace(m[1] + m[2] + m[3]); name != "" && len(name) <= 60 {
				r := []rune(strings.ToLower(name))
				r[0] = unicode.ToUpper(r[0])
				out.Sections = append(out.Sections, dto.ScoreSection{Name: string(r), Line: i + 1})
			}
		}
		if m := scoreTempo.FindStringSubmatch(line); m != nil && out.Tempo == nil {
			if bpm, err := strconv.Atoi(m[1]); err == nil && bpm >= 20 && bpm <= 400 {
				out.Tempo = &bpm
			}
		}
	}
	return out
}

// scored is a take with a score as scoreTake reads it: the score, session, made_with and (API 1.170) whether it is an
// ACE Music take (a Retake state).
type scored struct {
	file    gallerydto.ScoreFile
	session *string
	made    json.RawMessage
	ace     bool
}

// render is the take's score render: yue2-score, or on an ACE Music take ace-music-score (API 1.170), with the model's
// name for a 409, the made_with inputs it repeats and its time for a song of `s` seconds (YuE2 ~2x, ACE Music ~0.5x
// plus its load).
func (t scored) render() (id, model string, again []string, est func(s float64) float64) {
	if t.ace {
		return aceMusicScore, "ACE Music", []string{"prompt.text", "seed.seed", "song.lyrics", "song.instrumental",
			"song.plan_temperature", "song.score_temperature", "song.music_temperature"}, func(s float64) float64 { return s/2 + 15 }
	}
	return yue2Score, "YuE2-3B", []string{"prompt.text", "seed.seed", "compose.lyrics", "compose.instrumental", "compose.guidance"},
		func(s float64) float64 { return 2 * s }
}

// scoreTake is a ready take of the caller's with its score: 404 when not found, 422 No score.
func scoreTake(ctx context.Context, tx pgx.Tx, ownerID, takeID string) (scored, error) {
	var out scored
	var raw json.RawMessage
	if !utility.IsUUID(takeID) {
		return out, errNotFound
	}
	err := tx.QueryRow(ctx, `SELECT score, session_id::text, made_with, state IS NOT NULL FROM takes
		WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND ready`, takeID, ownerID).Scan(&raw, &out.session, &out.made, &out.ace)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return out, errNotFound
	case err != nil:
		return out, err
	}
	if json.Unmarshal(raw, &out.file) != nil || out.file.Key == "" {
		return out, errNoScore
	}
	return out, nil
}

// GetScore is GET /takes/{id}/score: the take's ABC, parsed. 404 `No score` for a take without one.
func (s *Service) GetScore(ctx context.Context, caller common.Caller, takeID string) (dto.Score, error) {
	var out dto.Score
	var file gallerydto.ScoreFile
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := scoreTake(ctx, tx, caller.ID, takeID)
		file = t.file
		return err
	})
	if errors.Is(err, errNoScore) {
		return out, network.NewNotFoundError("No score", nil)
	} else if err != nil {
		return out, err
	}
	if !common.Owns(caller.ID, file.Key) {
		return out, network.NewNotFoundError("No score", nil)
	}
	body, err := s.store.Get(ctx, file.Key)
	if err != nil {
		return out, network.NewNotFoundError("No score", err)
	}
	defer body.Close()
	abc, err := io.ReadAll(io.LimitReader(body, scoreMaxBytes*2))
	if err != nil {
		return out, err
	}
	return parseScore(string(abc), file.Plan), nil
}

// RenderScore is POST /takes/{id}/score: yue2-score with the take in Source, the ABC, the plan (absent: the score's
// own) and the take's own style, lyrics, guidance and seed (as again), in the take's session, else the caller's newest.
// From API 1.170 an ACE Music take's runs ace-music-score: its own description, lyrics and sampling, body.Seed (absent:
// the take's own), no plan; its take is a new one (versionRule).
func (s *Service) RenderScore(ctx context.Context, caller common.Caller, takeID string, body *dto.ScoreRender) (dto.Run, error) {
	var run dto.Run
	if !s.registry.Ready() {
		return run, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := scoreTake(ctx, tx, caller.ID, takeID)
		if err != nil {
			return err
		}
		id, name, keys, _ := t.render()
		in := map[string]any{"score.abc": body.ABC}
		if err := scoreRefusal(id, in); err != nil {
			return err
		}
		workflow, _, why := s.pickRun([]string{id}, []string{"/score"}, "", "render", name)
		if why != "" {
			return network.NewConflictError(why, nil)
		}
		var mw struct {
			Inputs map[string]any `json:"inputs"`
			Typed  map[string]any `json:"typed"`
		}
		_ = json.Unmarshal(t.made, &mw)
		again := map[string]any{}
		maps.Copy(again, mw.Inputs)
		maps.Copy(again, mw.Typed) // the prompt as typed, as Reuse
		for _, key := range keys {
			if v, ok := again[key]; ok && hasParam(workflow, strings.Split(key, ".")[0], strings.Split(key, ".")[1]) {
				in[key] = v
			}
		}
		if t.ace {
			if body.Seed != nil {
				in["seed.seed"] = *body.Seed
			}
		} else {
			in["compose.plan"] = t.file.Plan
			if body.Plan != nil {
				in["compose.plan"] = *body.Plan
			}
		}
		in["score.source"] = map[string]any{"take_id": takeID}
		sid, err := splitSession(ctx, tx, caller.ID, t.session)
		if conflict := (*network.APIError)(nil); errors.As(err, &conflict) && conflict.Code == http.StatusConflict {
			return network.NewConflictError("open Create once first: Render needs a session", nil)
		} else if err != nil {
			return err
		}
		run, err = s.createRun(ctx, tx, caller, sid, &dto.RunRequest{WorkflowID: workflow.ID, Inputs: jsonInputs(in)})
		return err
	})
	if err != nil {
		return run, err
	}
	return run, s.placeQueued(ctx, &run)
}

// getScoreTool is get_score (read only): the Score, or "No score".
func (s *Service) getScoreTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var args struct {
		TakeID string `json:"take_id"`
	}
	if err := strictArgs(raw, &args); err != nil {
		return toolErr("invalid", "args: %v", err)
	} else if !utility.IsUUID(args.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	out, err := s.GetScore(ctx, caller, args.TakeID)
	if err != nil {
		return apiRefused(err, "get_score")
	}
	return message.ToolsReply{Result: out}
}

// renderScoreTool is render_score: without the Yes the generate card's preview (the take, the plan, the model, the
// time: ~2x the song; an ACE Music take's: no plan, ~half the song), with it the render run, answered at once
// (wait_run waits for its take).
func (s *Service) renderScoreTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var args struct {
		TakeID string  `json:"take_id"`
		ABC    string  `json:"abc"`
		Plan   *string `json:"plan"`
		Seed   *int64  `json:"seed"` // API 1.170: ACE Music takes
	}
	if err := strictArgs(req.Args, &args); err != nil {
		return toolErr("invalid", "args: %v", err)
	} else if !utility.IsUUID(args.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	body := &dto.ScoreRender{ABC: args.ABC, Plan: args.Plan, Seed: args.Seed}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	if req.Confirmed {
		run, err := s.RenderScore(ctx, caller, args.TakeID, body)
		if err != nil {
			return apiRefused(err, "render_score")
		}
		return message.ToolsReply{Result: run}
	}
	var title string
	var seconds float64
	var t scored
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		t, err = scoreTake(ctx, tx, caller.ID, args.TakeID)
		id, name, _, _ := t.render()
		if err == nil {
			err = scoreRefusal(id, map[string]any{"score.abc": args.ABC})
		}
		if err != nil {
			return err
		}
		if _, _, why := s.pickRun([]string{id}, []string{"/score"}, "", "render", name); why != "" {
			return network.NewConflictError(why, nil)
		}
		return tx.QueryRow(ctx, `SELECT title, coalesce((audio->>'duration_s')::float8, 0) FROM takes WHERE id = $1`,
			args.TakeID).Scan(&title, &seconds)
	})
	if err != nil {
		return apiRefused(err, "render_score")
	}
	_, _, _, est := t.render()
	if t.ace {
		return cardPreview("Render score?", [][2]string{{"Take", title}, {"Model", "ACE Music"}, {"Time", secsText(est(seconds))}}, "")
	}
	plan := t.file.Plan
	if args.Plan != nil {
		plan = *args.Plan
	}
	return cardPreview("Render score?", [][2]string{{"Take", title}, {"Plan", map[string]string{"full": "Full",
		"melody": "Melody"}[plan]}, {"Model", "YuE2"}, {"Time", secsText(est(seconds))}}, "")
}
