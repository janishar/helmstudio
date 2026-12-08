package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log"
	"maps"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// The Assistant's character voices (alpha.6; contracts/README.md "Magic: the Assistant", design_voice and save_voice):
// Create's Design a voice for a board's asset, then Save as voice of the take the user picked, set on the asset.

// designWorkflow is the voice design template: an audio template whose voice param takes design, one that takes only
// design (Qwen3-TTS Voice design) and a real one first; its prompt and voice keys. ok false: none is published.
func designWorkflow(ws []registry.Workflow) (w registry.Workflow, prompt, voice string, ok bool) {
	best := math.MaxInt
	for _, x := range ws {
		if x.Media != "audio" {
			continue
		}
		p, v, rank := "", "", math.MaxInt
		for _, id := range slices.Sorted(maps.Keys(x.Nodes)) {
			n := x.Nodes[id]
			if n.Kind == "prompt" && p == "" {
				p = id + ".text"
			}
			for _, par := range x.NodeSchemas[n.Kind].Params {
				accepts := par.Accepts
				if only, has := n.Only[par.Name]; has {
					accepts = slices.DeleteFunc(slices.Clone(accepts), func(a string) bool { return !slices.Contains(only, a) })
				}
				if par.Type == "voice" && v == "" && slices.Contains(accepts, "design") {
					v, rank = id+"."+par.Name, map[bool]int{true: 0, false: 1}[len(accepts) == 1]
				}
			}
		}
		if x.Env == "fake" {
			rank += 2
		}
		if p != "" && v != "" && (rank < best || rank == best && x.ID < w.ID) {
			w, prompt, voice, ok, best = x, p, v, true, rank
		}
	}
	return w, prompt, voice, ok
}

// voiceEstimate is a design run's GPU seconds for line: the owner's recent rate of workflow w (any host; render
// seconds per second of speech), else the pack's; nil unknown. limit is the ask rule's (ask_above_gpu_minutes).
func (s *Service) voiceEstimate(ctx context.Context, caller common.Caller, w registry.Workflow, line string) (*float64, float64, error) {
	var rate *float64
	limit := 5.0
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		if limit, err = askAbove(ctx, tx); err != nil {
			return err
		}
		type take struct{ RenderS, Seconds float64 }
		rows, err := collect[take](ctx, tx, `SELECT (made_with->>'render_s')::float8, coalesce((audio->>'duration_s')::float8, 0)
			FROM takes WHERE owner_id = $1 AND made_with->>'workflow_id' = $2 AND made_with ? 'render_s'
			AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5`, caller.ID, w.ID)
		if err != nil {
			return err
		}
		var rates []float64
		for _, t := range rows {
			if t.Seconds > 0 {
				rates = append(rates, t.RenderS/t.Seconds)
			}
		}
		if len(rates) > 0 {
			m := median(rates)
			rate = &m
		}
		return nil
	})
	if rate == nil && w.Standard != nil {
		rate = w.Standard.Seconds
	}
	if err != nil || rate == nil {
		return nil, limit, err
	}
	sec := math.Round(*rate*max(float64(len([]rune(line)))/15, 1)*10) / 10 // speech_seconds, at least 1 s
	return &sec, limit, nil
}

// designVoice is design_voice: the asset's designed voice (made, or voice_id's words changed) and one design run of
// the line in the board's session; within the limit (and not ask) at once, else the magic_run preview first.
func (s *Service) designVoice(ctx context.Context, caller common.Caller, call magicCall, base string, a magicArgs, confirmed, ask bool) message.ToolsReply {
	design, line := strings.TrimSpace(deref(a.Design)), strings.TrimSpace(deref(a.Line))
	switch {
	case design == "" || len([]rune(design)) > 2000:
		return toolErr("invalid", "args: design must be 1-2000 characters")
	case line == "" || len([]rune(line)) > 500:
		return toolErr("invalid", "args: line must be 1-500 characters")
	case a.VoiceID != nil && !utility.IsUUID(*a.VoiceID):
		return toolErr("invalid", "args: voice_id must be a uuid")
	}
	if refused := boardOrName(a); refused != nil {
		return *refused
	}
	name := strings.TrimSpace(deref(a.Name)) // alpha.13 row 11: without a board, the library voice's own name
	if a.BoardID != "" {
		var view dto.MagicAgentView
		if refused := call(http.MethodGet, base+"?view=agent", nil, &view); refused != nil {
			return *refused
		}
		if err := s.boardSince(ctx, caller, a.BoardID, a.Revision); err != nil {
			return apiRefused(err, "design_voice")
		}
		ai := slices.IndexFunc(view.Assets, func(x magic.AgentAsset) bool { return x.ID == a.Asset })
		if ai < 0 {
			return toolErr("invalid", "unknown asset %s", a.Asset)
		}
		if view.Assets[ai].Kind == "freeform" {
			return toolErr("invalid", "A freeform asset has no voice.")
		}
		name = view.Assets[ai].Name
	}
	w, promptKey, voiceKey, ok := designWorkflow(s.registry.Workflows())
	if !ok {
		return toolErr("conflict", "no voice design model is installed: get Qwen3-TTS in Models")
	}
	seconds, limit, err := s.voiceEstimate(ctx, caller, w, line)
	if err != nil {
		return apiRefused(err, "design_voice")
	}
	if !confirmed && (ask || seconds == nil || *seconds > limit*60 || limit == 0) {
		text := askText([]string{"voice"}, seconds)
		label := "the voice"
		if name != "" {
			label = name + "'s voice"
		}
		preview := map[string]any{
			"plan":   map[string]any{"limit_minutes": limit, "seconds": seconds, "ask": true, "ask_text": text},
			"frames": []any{}, "rest": map[string]any{"blocks": []string{}, "names": []string{label},
				"seconds": seconds, "host": nil, "ask_text": text}}
		if a.BoardID != "" {
			preview["revision"] = a.Revision
		}
		return message.ToolsReply{Preview: preview}
	}
	voice := map[string]any{"design": design}
	if a.Language != nil {
		voice["language"] = *a.Language
	}
	if a.SessionID != nil { // another user's session is a 404 before a voice is saved
		if refused := call(http.MethodGet, "/v1/studio/sessions/"+url.PathEscape(*a.SessionID), nil, nil); refused != nil {
			return *refused
		}
	}
	var item designedVoice
	if a.VoiceID == nil { // Create's Hear it: the description saved as a designed voice, named after the character
		name := string([]rune(name)[:min(len([]rune(name)), 80)])
		if refused := call(http.MethodPost, "/v1/studio/library", map[string]any{"kind": "voice", "group": "designed",
			"name": name, "voice": voice}, &item); refused != nil {
			return *refused
		}
	} else { // tried again with other words: the same voice (without a board, renamed when name is given)
		lib := "/v1/studio/library/" + url.PathEscape(*a.VoiceID)
		if refused := call(http.MethodGet, lib, nil, &item); refused != nil {
			return *refused
		}
		if refused := call(http.MethodPut, lib, map[string]any{"group": "designed", "name": cmp.Or(deref(a.Name), item.Name),
			"text": "", "images": []any{}, "voice": voice, "version": item.Version}, &item); refused != nil {
			return *refused
		}
	}
	inputs := map[string]any{promptKey: line, voiceKey: map[string]any{"voice_id": item.ID}}
	if a.BoardID == "" { // alpha.13 row 11: in the given session, else a new one named after the voice
		sid := deref(a.SessionID)
		if sid == "" {
			var sess struct {
				ID string `json:"id"`
			}
			if refused := call(http.MethodPost, "/v1/studio/sessions", map[string]any{"title": item.Name + " voice"}, &sess); refused != nil {
				return *refused
			}
			sid = sess.ID
		}
		var run dto.Run
		if refused := call(http.MethodPost, "/v1/studio/sessions/"+url.PathEscape(sid)+"/runs",
			map[string]any{"workflow_id": w.ID, "inputs": inputs}, &run); refused != nil {
			return *refused
		}
		return message.ToolsReply{Result: map[string]any{"voice_id": item.ID, "session_id": sid,
			"started": []map[string]any{{"run_id": run.ID}}, "seconds": seconds}}
	}
	run, err := s.voiceRun(ctx, caller, a.BoardID, a.Revision, w, inputs)
	if err != nil {
		return apiRefused(err, "design_voice")
	}
	return message.ToolsReply{Result: map[string]any{"revision": a.Revision, "voice_id": item.ID,
		"started": []map[string]any{{"run_id": run.ID}}, "seconds": seconds}}
}

// boardOrName checks the voice tools' two forms (alpha.13 row 11): on a board (board_id, revision and asset, no
// name or session) or without one (none of those; design_voice then needs name, or voice_id).
func boardOrName(a magicArgs) *message.ToolsReply {
	refuse := func(text string) *message.ToolsReply { r := toolErr("invalid", "%s", text); return &r }
	switch {
	case a.BoardID != "" && (a.Revision < 1 || a.Asset == ""):
		return refuse("args: on a board, board_id, revision and asset")
	case a.BoardID != "" && (a.Name != nil || a.SessionID != nil):
		return refuse("args: name and session_id are for a voice without a board")
	case a.BoardID == "" && (a.Revision != 0 || a.Asset != ""):
		return refuse("args: revision and asset need board_id")
	case a.Design != nil && a.BoardID == "" && a.VoiceID == nil && strings.TrimSpace(deref(a.Name)) == "":
		return refuse("args: without board_id, name the voice (name)")
	}
	return nil
}

// designedVoice is the part of a voice (LibraryItem) the voice tools read.
type designedVoice struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version int    `json:"version"`
	Group   string `json:"group"`
	Voice   *struct {
		Design   *string `json:"design"`
		Language *string `json:"language"`
		Style    *string `json:"style"`
	} `json:"voice"`
}

// saveVoice is save_voice: the picked take becomes its designed voice's clip and that voice goes on the asset (one
// edit); the preview is the edit's dry run (card board_edit), and the Yes on it is the voice rights tick.
func (s *Service) saveVoice(ctx context.Context, caller common.Caller, call magicCall, base string, a magicArgs, confirmed bool) message.ToolsReply {
	if a.TakeID == nil || !utility.IsUUID(*a.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	if refused := boardOrName(a); refused != nil {
		return *refused
	}
	var take struct {
		MadeWith struct {
			Voices []struct {
				ID     string `json:"id"`
				Source string `json:"source"`
			} `json:"voices"`
		} `json:"made_with"`
	}
	if refused := call(http.MethodGet, "/v1/studio/takes/"+*a.TakeID, nil, &take); refused != nil {
		return *refused
	}
	vi := slices.IndexFunc(take.MadeWith.Voices, func(v struct {
		ID     string `json:"id"`
		Source string `json:"source"`
	}) bool {
		return v.Source == "designed"
	})
	if vi < 0 {
		return toolErr("invalid", "take %s was not made with a designed voice: pick a take design_voice made", *a.TakeID)
	}
	lib := "/v1/studio/library/" + url.PathEscape(take.MadeWith.Voices[vi].ID)
	var item designedVoice
	if refused := call(http.MethodGet, lib, nil, &item); refused != nil {
		return *refused
	}
	ea := a
	ea.BaseRevision = a.Revision
	ea.Ops = json.RawMessage(toJSON([]map[string]any{{"op": "asset", "id": a.Asset, "set": map[string]any{"voice_id": item.ID}}}))
	if !confirmed && a.BoardID == "" { // alpha.13 row 11: the library card, the voice-rights Yes
		return message.ToolsReply{Preview: map[string]any{"voice_id": item.ID, "name": item.Name}}
	}
	if !confirmed {
		out, _, refused := s.magicEditPreview(ctx, caller, call, base, ea, false)
		if refused != nil {
			return *refused
		}
		out["ops"], out["voice_id"], out["name"] = ea.Ops, item.ID, item.Name
		return message.ToolsReply{Preview: out}
	}
	voice := map[string]any{"clip": map[string]any{"take_id": *a.TakeID}, "consent": true}
	if v := item.Voice; v != nil {
		for key, x := range map[string]*string{"design": v.Design, "language": v.Language, "style": v.Style} {
			if x != nil {
				voice[key] = *x
			}
		}
	}
	if refused := call(http.MethodPut, lib, map[string]any{"group": item.Group, "name": item.Name, "text": "",
		"images": []any{}, "voice": voice, "version": item.Version}, nil); refused != nil {
		return *refused
	}
	if a.BoardID == "" {
		return message.ToolsReply{Result: map[string]any{"voice_id": item.ID, "name": item.Name}}
	}
	var done struct {
		Revision int `json:"revision"`
	}
	if refused := call(http.MethodPost, base+"/edits", map[string]any{"base_revision": a.Revision, "ops": ea.Ops},
		&done); refused != nil {
		return *refused
	}
	var revs dto.MagicRevisionList
	summary := ""
	if call(http.MethodGet, base+"/revisions?limit=1", nil, &revs) == nil && len(revs.Revisions) > 0 {
		summary = revs.Revisions[0].OpsSummary
	}
	return message.ToolsReply{Result: map[string]any{"voice_id": item.ID, "revision": done.Revision, "summary": summary}}
}

// voiceRun makes one run of w with inputs in board id's session (revision current, asset on it), not on its sheet.
func (s *Service) voiceRun(ctx context.Context, caller common.Caller, id string, revision int, w registry.Workflow, inputs map[string]any) (dto.Run, error) {
	var run dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if err := boardAt(ctx, tx, row, revision); err != nil {
			return err
		}
		session, err := boardSession(ctx, tx, &row)
		if err != nil {
			return err
		}
		run, err = s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: w.ID, Inputs: inputs})
		return err
	})
	if err != nil {
		return run, err
	}
	return run, s.placeQueued(ctx, &run)
}

// apiRefused is err as a tool's refusal (a 4xx its text, else internal).
func apiRefused(err error, where string) message.ToolsReply {
	var refused *network.APIError
	if errors.As(err, &refused) && refused.Code < 500 {
		return toolErr(cmp.Or(toolCodes[refused.Code], "invalid"), "%s", refused.Message)
	}
	log.Printf("studio.tools %s: %v", where, err)
	return toolErr("internal", "internal error")
}

// MagicVoiceDesign is POST …/assets/{asset_id}/voice/design (API 1.102, helm mcp's design_voice): design_voice at
// once, with no card (the MCP client's own ask is the Yes).
func (s *Service) MagicVoiceDesign(ctx context.Context, caller common.Caller, id, asset string, body *dto.MagicVoiceDesign) (any, error) {
	a := magicArgs{BoardID: id, Revision: body.Revision, Asset: asset, Design: &body.Design, Line: &body.Line,
		Language: body.Language, VoiceID: body.VoiceID}
	return toolAnswer(s.designVoice(ctx, caller, s.magicCaller(ctx, caller), magicBase(id), a, true, false))
}

// MagicVoiceSave is POST …/assets/{asset_id}/voice (API 1.102, helm mcp's save_voice): save_voice once `consent` is
// true, the voice-rights OK that the card's Yes is in the app.
func (s *Service) MagicVoiceSave(ctx context.Context, caller common.Caller, id, asset string, body *dto.MagicVoiceSave) (any, error) {
	if !body.Consent {
		return nil, network.NewUnprocessableError("consent: say you have the right to use this voice (consent: true)", nil)
	}
	a := magicArgs{BoardID: id, Revision: body.Revision, Asset: asset, TakeID: &body.TakeID}
	return toolAnswer(s.saveVoice(ctx, caller, s.magicCaller(ctx, caller), magicBase(id), a, true))
}

// VoiceDesign is POST /voices/design (alpha.13 row 11, helm mcp's design_voice without a board): at once, no card.
func (s *Service) VoiceDesign(ctx context.Context, caller common.Caller, body *dto.VoiceDesignRun) (any, error) {
	a := magicArgs{Name: &body.Name, Design: &body.Design, Line: &body.Line, Language: body.Language,
		VoiceID: body.VoiceID, SessionID: body.SessionID}
	return toolAnswer(s.designVoice(ctx, caller, s.magicCaller(ctx, caller), "", a, true, false))
}

// VoiceSave is POST /voices/save (alpha.13 row 11, helm mcp's save_voice without a board): once `consent` is true.
func (s *Service) VoiceSave(ctx context.Context, caller common.Caller, body *dto.VoiceSave) (any, error) {
	if !body.Consent {
		return nil, network.NewUnprocessableError("consent: say you have the right to use this voice (consent: true)", nil)
	}
	return toolAnswer(s.saveVoice(ctx, caller, s.magicCaller(ctx, caller), "", magicArgs{TakeID: &body.TakeID}, true))
}

func magicBase(id string) string { return "/v1/studio/magic/boards/" + url.PathEscape(id) }

// toolAnswer is a tool's reply as a route's: its result, or its refusal as the status its code names.
func toolAnswer(r message.ToolsReply) (any, error) {
	if r.Error == "" {
		return r.Result, nil
	}
	return nil, network.NewAPIError(cmp.Or(toolStatuses[r.Code], http.StatusInternalServerError), r.Error, nil)
}
