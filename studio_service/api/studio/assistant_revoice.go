package studio

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// The Assistant's Revoice tools (API 1.122, contracts/README.md "Revoice"): find_speakers posts the scan and waits
// for it (no card: seconds of GPU); revoice answers the magic_run card's preview first unless its estimate is within
// the ask rule's limit, Ask is off and no voice comes from a take (the card's Yes is the clone tick), then runs.

// findWait is how long find_speakers waits for a scan; a poll's step.
var findWait, findPoll = 20 * time.Second, 500 * time.Millisecond

func (s *Service) findSpeakersTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var args struct {
		TakeID      string  `json:"take_id"`
		Separator   *string `json:"separator"`
		MaxSpeakers *int    `json:"max_speakers"`
		Board       *struct {
			BoardID string `json:"board_id"`
			Block   string `json:"block"`
		} `json:"board"` // API 1.123: the guesses
	}
	if err := strictArgs(raw, &args); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	body := &dto.SpeakerScanRequest{Separator: args.Separator, MaxSpeakers: args.MaxSpeakers}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	} else if !utility.IsUUID(args.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	on := []string{"", ""}
	if args.Board != nil {
		on = []string{args.Board.BoardID, args.Board.Block}
	}
	scan, err := s.FindSpeakers(ctx, caller, args.TakeID, body, on...)
	until := time.Now().Add(findWait)
	for err == nil && scan.State == "scanning" && time.Now().Before(until) {
		select {
		case <-ctx.Done():
			return toolErr("internal", "cancelled")
		case <-time.After(findPoll):
		}
		scan, err = s.GetSpeakers(ctx, caller, args.TakeID, scan.Separator, on...)
	}
	if err != nil {
		return apiRefused(err, "find_speakers")
	}
	return message.ToolsReply{Result: scan}
}

// revoiceArgs are revoice's args (tools/catalog.json input).
type revoiceArgs struct {
	TakeID   string `json:"take_id"`
	Speakers []struct {
		ID      string  `json:"id"`
		VoiceID *string `json:"voice_id"`
		Take    *struct {
			TakeID string   `json:"take_id"`
			In     *float64 `json:"in"`
			Out    *float64 `json:"out"`
		} `json:"take"`
		Keep  *bool          `json:"keep"`
		Spans []dto.TimeSpan `json:"spans"`
	} `json:"speakers"`
	Others       []dto.RevoiceOther `json:"others"`
	BackgroundDB *float64           `json:"background_db"`
	Separator    *string            `json:"separator"`
	Converter    *string            `json:"converter"`
	Consent      *bool              `json:"consent"` // helm mcp's; in the app the card's Yes is the OK
	Board        *struct {
		BoardID  string `json:"board_id"`
		Revision int    `json:"revision"`
		Block    string `json:"block"`
	} `json:"board"` // API 1.123: a Magic shot's take, its run the block's
}

// request is the route's body; fromTake: a voice comes from a take (the card always asks then).
func (a revoiceArgs) request() (*dto.RevoiceRequest, bool) {
	body := &dto.RevoiceRequest{Others: a.Others, BackgroundDB: a.BackgroundDB, Separator: a.Separator, Converter: a.Converter}
	fromTake := false
	for _, sp := range a.Speakers {
		t := dto.RevoiceTarget{VoiceID: sp.VoiceID, Keep: sp.Keep}
		if sp.Take != nil {
			t.TakeID, t.In, t.Out, fromTake = &sp.Take.TakeID, sp.Take.In, sp.Take.Out, true
		}
		body.Speakers = append(body.Speakers, dto.RevoiceSpeaker{ID: sp.ID, Target: t, Spans: sp.Spans})
	}
	return body, fromTake
}

func (s *Service) revoiceTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var a revoiceArgs
	if err := strictArgs(req.Args, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	if !utility.IsUUID(a.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	body, fromTake := a.request()
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	seconds, limit, title, err := s.revoiceEstimate(ctx, caller, a.TakeID)
	if err != nil {
		return apiRefused(err, "revoice")
	}
	if !req.Confirmed && (req.Ask || fromTake || limit == 0 || seconds > limit*60) {
		text := fmt.Sprintf("“%s”, about %d s", title, int(math.Ceil(seconds)))
		if seconds >= 60 {
			text = fmt.Sprintf("“%s”, about %d min", title, int(math.Round(seconds/60)))
		}
		names := []string{}
		for _, sp := range a.Speakers {
			switch {
			case sp.Take != nil:
				names = append(names, sp.ID+" → a voice from a take")
			case sp.VoiceID != nil:
				names = append(names, sp.ID+" → a library voice")
			}
		}
		if len(names) == 0 {
			names = append(names, "the background level")
		}
		return message.ToolsReply{Preview: map[string]any{
			"plan":   map[string]any{"limit_minutes": limit, "seconds": seconds, "ask": true, "ask_text": text},
			"frames": []any{}, "rest": map[string]any{"blocks": []string{}, "names": names, "seconds": seconds,
				"host": nil, "ask_text": text}}}
	}
	body.Consent = req.Confirmed || (a.Consent != nil && *a.Consent)
	if a.Board != nil { // API 1.123: the shot's board run
		started, err := s.MagicRevoice(ctx, caller, a.Board.BoardID, a.Board.Block, &dto.MagicRevoice{Revision: a.Board.Revision,
			RevoiceRequest: *body})
		if err != nil {
			return apiRefused(err, "revoice")
		}
		return message.ToolsReply{Result: map[string]any{"started": []map[string]any{{"run_id": started.Started[0].RunID}},
			"seconds": seconds}}
	}
	run, err := s.Revoice(ctx, caller, a.TakeID, body)
	if err != nil {
		return apiRefused(err, "revoice")
	}
	return message.ToolsReply{Result: map[string]any{"started": []map[string]any{{"run_id": run.ID}}, "seconds": seconds}}
}

// revoiceEstimate is a revoice run's GPU seconds: the owner's recent rate (render seconds per second of take), else
// 10 + 2.5 × the take's seconds; with the ask rule's limit (minutes) and the take's title.
func (s *Service) revoiceEstimate(ctx context.Context, caller common.Caller, takeID string) (float64, float64, string, error) {
	var seconds, limit float64
	var title string
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := readRevoiceTake(ctx, tx, caller.ID, takeID, false)
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT title FROM takes WHERE id = $1`, takeID).Scan(&title); err != nil {
			return err
		}
		if limit, err = askAbove(ctx, tx); err != nil {
			return err
		}
		var rate *float64
		if err := tx.QueryRow(ctx, `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY r) FROM (
			SELECT (made_with->>'render_s')::float8 / nullif(coalesce((video->>'duration_s')::float8,
				(audio->>'duration_s')::float8), 0) AS r
			FROM takes WHERE owner_id = $1 AND made_with->>'workflow_id' = ANY($2) AND made_with ? 'render_s'
			AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5) x WHERE r IS NOT NULL`, caller.ID,
			append(append([]string{}, videoWorkflows...), audioWorkflows...)).Scan(&rate); err != nil {
			return err
		}
		seconds = 10 + 2.5*t.Seconds
		if rate != nil {
			seconds = *rate * t.Seconds
		}
		return nil
	})
	return math.Round(seconds*10) / 10, limit, strings.TrimSpace(title), err
}
