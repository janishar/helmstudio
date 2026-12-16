package studio

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/gen"
	"github.com/helmstudio/studio_service/registry"
)

// The assistant's studio tools (contracts/README.md "Assistant: tools", API 1.44): tools/catalog.json's tools served
// by studio, each one or more of the API routes it names, asked in process (common.LocalEngine) as the thread's owner
// with the roles of its last input; their answers are the API's own shapes. An admin tool is checked against those
// roles first (forbidden). Idempotent on call_id (assistant_tool_calls): asking again returns the first final reply.

// catalogTool is one tool of tools/catalog.json, the fields studio reads.
type catalogTool struct {
	Surfaces []string `json:"surfaces"`
	ServedBy string   `json:"served_by"`
	Roles    []string `json:"roles"`
	Routes   []string `json:"routes"`
	Input    struct {
		Properties map[string]struct {
			Format string `json:"format"`
		} `json:"properties"`
		Required []string `json:"required"`
	} `json:"input"`
}

var toolCatalog = sync.OnceValue(func() map[string]catalogTool {
	var doc struct {
		Tools map[string]catalogTool `json:"tools"`
	}
	if err := json.Unmarshal(gen.ToolCatalog, &doc); err != nil {
		panic("gen/tools/catalog.json: " + err.Error())
	}
	return doc.Tools
})

// toolScreen is one screen of tools/actions.json: its own actions and the tools only it offers (alpha.12).
type toolScreen struct {
	Actions map[string]json.RawMessage `json:"actions"`
	Tools   []string                   `json:"tools"`
}

var toolScreens = sync.OnceValue(func() map[string]toolScreen {
	var doc struct {
		Screens map[string]toolScreen `json:"screens"`
	}
	if err := json.Unmarshal(gen.ToolActions, &doc); err != nil {
		panic("gen/tools/actions.json: " + err.Error())
	}
	return doc.Screens
})

// hiddenTools are the tools a turn's screen hides (contracts check.py hidden_tools, alpha.12): the turn's screens are
// those whose own actions it all holds; a tool some screen names is offered only on those; no screen known, none.
func hiddenTools(actions []string) map[string]bool {
	scoped, kept, on := map[string]bool{}, map[string]bool{}, false
	for name, sc := range toolScreens() {
		mine := name != "shell" && actions != nil
		for a := range sc.Actions {
			mine = mine && slices.Contains(actions, a)
		}
		on = on || mine
		for _, tool := range sc.Tools {
			scoped[tool], kept[tool] = true, kept[tool] || mine
		}
	}
	if !on {
		return nil
	}
	maps.DeleteFunc(scoped, func(tool string, _ bool) bool { return kept[tool] })
	return scoped
}

// offeredTools are the tools a turn offers (contracts check.py offered_tools): surface assistant, every role it needs
// held, web_search only when on, look_at only when an ask workflow can run now, listen only when a listen workflow can
// (API 1.108), use_skill and read_skill_file only while a skill is on (API 1.64), read_model_guide only while a model
// guide is published (API 1.71), none the turn's screen hides (its actions; alpha.12); sorted.
func offeredTools(roles []string, webSearch, lookAt, listen, skillOn, guides bool, actions []string) []string {
	out, hidden := []string{}, hiddenTools(actions)
	for name, t := range toolCatalog() {
		if slices.Contains(t.Surfaces, "assistant") && !slices.ContainsFunc(t.Roles, func(r string) bool { return !slices.Contains(roles, r) }) &&
			(name != "web_search" || webSearch) && (name != "look_at" || lookAt) && (name != "listen" || listen) &&
			(name != "use_skill" && name != "read_skill_file" || skillOn) && (name != "read_model_guide" || guides) && !hidden[name] {
			out = append(out, name)
		}
	}
	slices.Sort(out)
	return out
}

// OfferedTools is offeredTools, for the contract's offer fixtures.
func OfferedTools(roles []string, webSearch, lookAt, listen, skills, guides bool, actions []string) []string {
	return offeredTools(roles, webSearch, lookAt, listen, skills, guides, actions)
}

// turnGuides are a turn's model cards (API 1.71) and whether any guide is published (read_model_guide is offered); an
// off model's left out (API 1.161).
func (s *Service) turnGuides(off offSet) ([]message.TurnGuide, bool) {
	all, _ := s.registry.Guides()
	out := []message.TurnGuide{}
	for _, g := range s.registry.Cards() {
		if _, isOff := off[g.Family]; len(out) < 32 && !isOff {
			out = append(out, message.TurnGuide{Family: g.Family, Title: g.Title, Card: g.Card})
		}
	}
	return out, len(all) > 0
}

// GetModelGuide answers GET /model-guides/{family} (API 1.71): the newest guide a known host publishes.
func (s *Service) GetModelGuide(family string) (dto.ModelGuide, error) {
	all, held := s.registry.Guides()
	g, ok := all[family]
	if !ok {
		return dto.ModelGuide{}, network.NewNotFoundError("no guide for "+family, nil)
	}
	g.Recipes = append([]registry.Recipe{}, g.Recipes...) // [] never null
	return dto.ModelGuide{Guide: g, Files: slices.Sorted(maps.Keys(g.Files)), Downloaded: held[family]}, nil
}

// GetModelGuideFile answers GET /model-guides/{family}/files/{file} (API 1.121): one of the newest guide's files.
func (s *Service) GetModelGuideFile(family, file string) (dto.ModelGuideFile, error) {
	all, _ := s.registry.Guides()
	g, ok := all[family]
	if !ok {
		return dto.ModelGuideFile{}, network.NewNotFoundError("no guide for "+family, nil)
	}
	text, ok := g.Files[file]
	if !ok {
		return dto.ModelGuideFile{}, network.NewNotFoundError("no file "+file+" in the "+family+" guide", nil)
	}
	return dto.ModelGuideFile{Family: family, Title: g.Title, File: file, Text: text}, nil
}

// askWorkflow is the ask workflow look_at runs now: a template answering text whose ask node takes media (Qwen Image's
// first), on a machine that can run it now (the judge test's runnable check, as Create's list counts it); off models
// skipped (API 1.161).
func (s *Service) askWorkflow(off offSet) (registry.Workflow, bool) {
	templates, now := off.visible(s.registry.Workflows()), time.Now()
	rank := func(w registry.Workflow) int { return map[bool]int{true: 0, false: 1}[w.ID == "qwen-image-ask"] }
	slices.SortFunc(templates, func(a, b registry.Workflow) int {
		return cmp.Or(cmp.Compare(rank(a), rank(b)), strings.Compare(a.ID, b.ID))
	})
	for _, workflow := range templates {
		ask, ok := workflow.Nodes[askNode(workflow)]
		if !ok || !registry.IsText(workflow.Nodes) ||
			!slices.ContainsFunc(workflow.NodeSchemas[ask.Kind].Params, func(p registry.Param) bool { return p.Name == "media" }) {
			continue
		}
		graph := map[string]registry.Node{}
		for id, node := range workflow.Nodes {
			node.Params = merged(workflow.NodeSchemas[node.Kind], node.Params)
			graph[id] = node
		}
		nodes, _ := json.Marshal(graph)
		if _, _, reason := eligible(s.registry, s.registry.Hosts(), model.Run{WorkflowID: workflow.ID, Env: workflow.Env, Nodes: nodes}, now); reason == "" {
			return workflow, true
		}
	}
	return registry.Workflow{}, false
}

// localGet asks the in-process API as caller: the 2xx body, or the tool's refusal.
func (s *Service) localCall(ctx context.Context, caller common.Caller, method, path string, body any) (json.RawMessage, *message.ToolsReply) {
	if s.local == nil {
		out := toolErr("internal", "studio is starting; try again")
		return nil, &out
	}
	var reader *bytes.Reader = bytes.NewReader(nil)
	if body != nil {
		reader = bytes.NewReader(toJSON(body))
	}
	request := httptest.NewRequestWithContext(common.WithLocalCaller(ctx, caller), method, path, reader)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	s.local.ServeHTTP(recorder, request)
	if recorder.Code < 300 {
		return recorder.Body.Bytes(), nil
	}
	var failure struct {
		Detail  string `json:"detail"`
		OpIndex *int   `json:"op_index"` // an edit's refusal (MagicEditError, TimelineEditError): the op it names
	}
	_ = json.Unmarshal(recorder.Body.Bytes(), &failure)
	if failure.OpIndex != nil {
		failure.Detail = fmt.Sprintf("ops[%d]: %s", *failure.OpIndex, failure.Detail)
	}
	code := toolCodes[recorder.Code]
	if code == "" {
		out := internalErr(ctx, method+" "+strings.SplitN(path, "?", 2)[0], fmt.Errorf("%d %s", recorder.Code, failure.Detail))
		return nil, &out
	}
	out := toolErr(code, "%s", failure.Detail)
	if out.Error == "" {
		out.Error = code
	}
	return nil, &out
}

// assistantTool answers one assistant call (req.ThreadID set).
func (s *Service) assistantTool(ctx context.Context, req *message.ToolsRequest) message.ToolsReply {
	ctx = withCall(ctx, req.CallID)
	tool, known := toolCatalog()[req.Tool]
	switch {
	case !utility.IsUUID(req.OwnerID) || !utility.IsUUID(req.ThreadID) || !assistantCallID.MatchString(req.CallID) ||
		!strings.HasPrefix(req.CallID, req.ThreadID+":") || req.BatchID != "" || req.Node != "":
		return toolErr("invalid", "owner_id, thread_id and call_id (<thread_id>:<turn>:<n>) are required")
	case !known || tool.ServedBy != "studio" || !slices.Contains(tool.Surfaces, "assistant"):
		return toolErr("invalid", "studio does not serve %s", req.Tool)
	case !s.registry.Ready():
		return toolErr("internal", "studio is starting; try again")
	}
	var owner string
	var roles []string
	var first []byte
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT owner_id::text, roles FROM assistant_threads WHERE id = $1`, req.ThreadID).Scan(&owner,
			&roles); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, `SELECT reply FROM assistant_tool_calls WHERE call_id = $1 AND thread_id = $2`, req.CallID,
			req.ThreadID).Scan(&first)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows) || (err == nil && owner != req.OwnerID):
		return toolErr("not_found", "not found")
	case err != nil:
		log.Printf("studio.tools %s: %v", req.CallID, err)
		return toolErr("internal", "internal error")
	}
	var out message.ToolsReply
	var asked *message.ToolsReply // API 1.87: the preview a card tool answered before the user's Yes
	if first != nil && json.Unmarshal(first, &out) == nil {
		if out.Preview == nil || !req.Confirmed {
			return out // asked again: the first reply, nothing done twice
		}
		asked = &out
	}
	// the assistant's writes are labelled via assistant (a Magic revision's "by Assistant", a run's by)
	caller := common.Caller{ID: owner, Roles: roles, Via: "assistant"}
	switch {
	case slices.ContainsFunc(tool.Roles, func(r string) bool { return !slices.Contains(roles, r) }):
		out = toolErr("forbidden", "%s needs the %s role", req.Tool, strings.Join(tool.Roles, " and "))
	case req.Tool == "look_at":
		return s.lookAt(ctx, caller, req) // it keeps its reply with its run
	case asked != nil: // delete_take's Yes too (1.135): under the call's lock, its answer kept for a replay
		return s.magicConfirmed(ctx, caller, req)
	case req.Tool == "delete_take": // API 1.134: the delete card first, then the take leaves the gallery
		out = s.deleteTakeTool(ctx, caller, req, false)
	case createTools[req.Tool]: // alpha.13 rows 12-21: Create's tools (a card's preview first when it asks)
		out = s.createTool(ctx, caller, req, false)
	case req.Tool == "listen": // API 1.107: no card; it costs a model run, the director skill says when
		out = s.listenTool(ctx, caller, req.Args)
	case req.Tool == "split_stems": // API 1.150: no card; seconds to minutes of GPU, it answers the run
		out = s.splitStemsTool(ctx, caller, req.Args)
	case req.Tool == "get_score": // API 1.162: read only
		out = s.getScoreTool(ctx, caller, req.Args)
	case req.Tool == "render_score": // API 1.162: the generate card's preview first; the Yes renders
		out = s.renderScoreTool(ctx, caller, req)
	case req.Tool == "find_speakers": // API 1.122: no card; seconds of GPU, it answers the scan
		out = s.findSpeakersTool(ctx, caller, req.Args)
	case req.Tool == "revoice": // API 1.122: the magic_run card's preview first (revoiceTool says when)
		out = s.revoiceTool(ctx, caller, req)
	case req.Tool == "upscale": // API 1.124: plan: true answers; otherwise the magic_run card's preview first
		out = s.upscaleTool(ctx, caller, req)
	case req.Tool == "code_styles": // API 1.137: code shots
		out = s.codeStylesTool(ctx, caller, req.Args)
	case req.Tool == "code_style_guide": // alpha.11 row 18: the picker's Open guide
		out = s.codeStyleGuideTool(ctx, caller, req.Args)
	case req.Tool == "make_code_shot": // plan: true answers; otherwise the magic_run card's preview first when it asks
		out = s.makeCodeShotTool(ctx, caller, req)
	case req.Tool == "code_shot_go": // no card: the shot was approved when it was made
		out = s.codeShotGoTool(ctx, caller, req.Args)
	case req.Tool == "edit_code_shot": // plan 59 phase 4: as make_code_shot
		out = s.editCodeShotTool(ctx, caller, req)
	case req.Tool == "export_timeline": // API 1.140: no card (ffmpeg only, nothing lost)
		out = s.exportTimelineTool(ctx, caller, req.Args)
	case req.Tool == "cancel_runs": // no card: stopping needs no asking
		out = s.cancelRunsTool(ctx, caller, req.Args)
	case req.Tool == "manage_hosts": // API 1.173: remove's delete card first; add and rename at once
		out = s.manageHostsTool(ctx, caller, req)
	case isMixTool(req.Tool): // API 1.148: the Mixer's (edit_mix, restore_mix and delete_mix preview first)
		out = s.mixTool(ctx, caller, req)
	case isMagicTool(req.Tool):
		out = s.magicTool(ctx, caller, req, nil)
	default:
		out = s.readTool(ctx, caller, req.Tool, req.Args)
	}
	if out.Code == "internal" {
		return out
	}
	if out.Code == "" {
		out.Tool = req.Tool
	}
	{
		if err := common.System(ctx, s.db, func(tx pgx.Tx) error {
			// the reply as it came first (a preview's answer after the Yes is magicConfirmed's)
			_, err := tx.Exec(ctx, `INSERT INTO assistant_tool_calls (call_id, thread_id, owner_id, tool, reply)
				VALUES ($1, $2, $3, $4, $5) ON CONFLICT (call_id) DO NOTHING`, req.CallID, req.ThreadID, owner, req.Tool,
				toJSON(out))
			return err
		}); err != nil {
			log.Printf("studio.tools %s: %v", req.CallID, err)
		}
	}
	return out
}

// toolArgs are every read tool's args (tools/catalog.json input); each tool takes only its own.
type toolArgs struct {
	SessionID  *string `json:"session_id"`
	Limit      *int    `json:"limit"`
	WorkflowID *string `json:"workflow_id"`
	RunID      *string `json:"run_id"`
	Inputs     any     `json:"inputs"`
	Host       *string `json:"host"`
	Q          *string `json:"q"`
	Kind       *string `json:"kind"`
	Starred    *bool   `json:"starred"`
	BatchID    *string `json:"batch_id"`
	StackID    *string `json:"stack_id"` // search_takes (API 1.126)
	Place      *string `json:"place"`    // search_takes (API 1.126)
	Group      *string `json:"group"`    // search_takes (API 1.139)
	NameKey    *string `json:"name_key"` // search_takes (API 1.139)
	Order      *string `json:"order"`
	TakeID     *string `json:"take_id"`
	PipelineID *string `json:"pipeline_id"`
	Row        *int    `json:"row"`
	TimelineID *string `json:"timeline_id"`
	Revision   *int    `json:"revision"` // timeline_revisions (API 1.49)
	Before     *int    `json:"before"`
	Skill      *string `json:"skill"` // use_skill, read_skill_file (API 1.64)
	File       *string `json:"file"`
	Family     *string `json:"family"` // read_model_guide (API 1.71)
}

// deleteTakeTool is the Assistant's delete_take (API 1.134, alpha.11 row 9; owner: "I can't delete takes"): asked
// without the user's Yes it answers its card's preview — the take's title, kind and place; confirmed, the take
// leaves the gallery through its own route (another user's or a gone take: a 404 as everywhere).
func (s *Service) deleteTakeTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest, confirmed bool) message.ToolsReply {
	var a struct {
		TakeID          string `json:"take_id"`
		UnusedFills     bool   `json:"unused_fills"`     // API 1.168: an original's Slow-mo versions no clip plays
		UnusedStretches bool   `json:"unused_stretches"` // API 1.174: a source's Mixer stretch versions no clip plays
	}
	if err := json.Unmarshal(req.Args, &a); err != nil || !utility.IsUUID(a.TakeID) {
		return toolErr("invalid", "args: take_id is required")
	}
	path := "/v1/studio/takes/" + a.TakeID
	if !confirmed {
		body, failed := s.localCall(ctx, caller, http.MethodGet, path, nil)
		if failed != nil {
			return *failed
		}
		var t struct {
			Title string `json:"title"`
			Kind  string `json:"kind"`
			Place *struct {
				Title string `json:"title"`
			} `json:"place"`
		}
		if json.Unmarshal(body, &t) != nil {
			return toolErr("internal", "the take did not read")
		}
		preview := map[string]any{"kind": t.Kind} // 1.135: an untitled take is its kind and place, never its id
		if t.Title != "" {
			preview["title"] = t.Title
		}
		if a.UnusedFills { // 1.168: the card names what goes
			preview["title"] = "Unused slow-mo of " + cmp.Or(t.Title, t.Kind)
		}
		if a.UnusedStretches { // 1.174
			preview["title"] = "Unused stretches of " + cmp.Or(t.Title, t.Kind)
		}
		if t.Place != nil {
			preview["place"] = t.Place.Title
		}
		return message.ToolsReply{Preview: preview}
	}
	if a.UnusedFills || a.UnusedStretches { // 1.168, 1.174: Delete unused, the used check studio's
		what := "/fills"
		if a.UnusedStretches {
			what = "/stretches"
		}
		body, failed := s.localCall(ctx, caller, http.MethodDelete, path+what+"?unused=true", nil)
		if failed != nil {
			return *failed
		}
		var out dto.FillsDeleted
		_ = json.Unmarshal(body, &out)
		return message.ToolsReply{Result: map[string]any{"deleted": out.Deleted, "bytes": out.Bytes}}
	}
	if _, failed := s.localCall(ctx, caller, http.MethodDelete, path, nil); failed != nil {
		return *failed
	}
	return message.ToolsReply{Result: map[string]any{"deleted": a.TakeID}}
}

// readTool runs one read tool through its routes.
func (s *Service) readTool(ctx context.Context, caller common.Caller, name string, raw json.RawMessage) message.ToolsReply {
	var top map[string]json.RawMessage
	var args toolArgs
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	if err := json.Unmarshal(raw, &top); err != nil || top == nil || strictArgs(raw, &args) != nil {
		return toolErr("invalid", "args must be an object of the tool's input")
	}
	if refused := checkArgs(name, top); refused != nil {
		return *refused
	}
	limit := 10
	switch {
	case args.Limit != nil && (*args.Limit < 1 || *args.Limit > MaxToolResults):
		return toolErr("invalid", "args: limit must be 1 to 20")
	case args.Limit != nil:
		limit = *args.Limit
	case args.Row != nil && (*args.Row < 1 || *args.Row > MaxRows || args.BatchID == nil):
		return toolErr("invalid", "args: row must be 1 to %d, with batch_id", MaxRows)
	case args.WorkflowID != nil && (len(*args.WorkflowID) < 1 || len(*args.WorkflowID) > 80):
		return toolErr("invalid", "args: workflow_id must be 1-80 characters")
	}
	result := map[string]any{}
	var refused *message.ToolsReply
	get := func(key, path string) json.RawMessage {
		if refused != nil {
			return nil
		}
		var body json.RawMessage
		body, refused = s.localCall(ctx, caller, http.MethodGet, "/v1/studio"+path, nil)
		if refused == nil && key != "" {
			result[key] = body
		}
		return body
	}
	esc := func(p *string) string { return url.PathEscape(deref(p)) }
	switch name {
	case "sessions":
		if args.SessionID == nil {
			get("sessions", fmt.Sprintf("/sessions?limit=%d", limit)) // API 1.92: the list pages
		} else {
			get("runs", fmt.Sprintf("/sessions/%s/runs?limit=%d", esc(args.SessionID), limit))
			get("takes", fmt.Sprintf("/sessions/%s/takes?limit=%d", esc(args.SessionID), limit))
		}
	case "list_workflows":
		return orRefused(refused, get("", "/workflows"))
	case "get_workflow":
		body := get("workflow", "/workflows/"+esc(args.WorkflowID))
		var wf struct {
			Env   string                   `json:"env"`
			Nodes map[string]registry.Node `json:"nodes"`
		}
		if refused == nil && json.Unmarshal(body, &wf) == nil {
			var palette struct {
				Groups []struct {
					Nodes []map[string]any `json:"nodes"`
				} `json:"groups"`
			}
			used := map[string]bool{}
			for _, n := range wf.Nodes {
				used[n.Kind] = true
			}
			if json.Unmarshal(get("", "/nodes?env="+url.QueryEscape(wf.Env)), &palette) == nil {
				nodes := []map[string]any{}
				for _, g := range palette.Groups {
					for _, n := range g.Nodes {
						if kind, _ := n["kind"].(string); used[kind] {
							delete(n, "envs") // PaletteNode is a NodeSchema plus envs
							nodes = append(nodes, n)
						}
					}
				}
				result["nodes"] = nodes
			}
		}
	case "get_run":
		return orRefused(refused, get("", "/runs/"+esc(args.RunID)))
	case "plan_run":
		body, failed := s.localCall(ctx, caller, http.MethodPost, "/v1/studio/runs/plan",
			map[string]any{"workflow_id": *args.WorkflowID, "inputs": cmp.Or[any](args.Inputs, map[string]any{}), "host": args.Host})
		return orRefused(failed, body)
	case "models":
		return orRefused(refused, get("", "/models"))
	case "hosts":
		hosts := get("", "/hosts")
		var list map[string][]map[string]any
		if refused == nil && json.Unmarshal(hosts, &list) == nil {
			for _, h := range list["hosts"] {
				delete(h, "admin") // redacted: no pins or settings
			}
			result["hosts"] = list
		}
		get("queue", "/queue")
	case "search_takes":
		query := url.Values{"limit": {fmt.Sprint(limit)}}
		for key, value := range map[string]*string{"q": args.Q, "kind": args.Kind, "session_id": args.SessionID,
			"batch_id": args.BatchID, "order": args.Order, "stack_id": args.StackID, "place": args.Place,
			"group": args.Group, "name_key": args.NameKey} {
			if value != nil {
				query.Set(key, *value)
			}
		}
		if args.Starred != nil {
			query.Set("starred", fmt.Sprint(*args.Starred))
		}
		return orRefused(refused, get("", "/takes?"+query.Encode()))
	case "list_places": // API 1.126 (contracts/README.md, Places)
		query := url.Values{}
		for key, value := range map[string]*string{"kind": args.Kind, "q": args.Q} {
			if value != nil {
				query.Set(key, *value)
			}
		}
		return orRefused(refused, get("", "/takes/places?"+query.Encode()))
	case "get_take":
		get("take", "/takes/"+esc(args.TakeID))
		get("uses", "/takes/"+esc(args.TakeID)+"/uses")
		get("decisions", "/takes/"+esc(args.TakeID)+"/decisions")
	case "list_library":
		switch {
		case args.PipelineID != nil:
			get("memory", "/memory?pipeline_id="+esc(args.PipelineID))
		case args.Kind != nil && *args.Kind == "lora":
			get("loras", "/loras")
		case args.Kind != nil && slices.Contains([]string{"element", "look", "voice"}, *args.Kind):
			get("items", "/library?kind="+*args.Kind)
		case args.Kind != nil:
			return toolErr("invalid", "args: kind must be element, look, voice or lora")
		default:
			get("items", "/library")
			get("loras", "/loras")
		}
	case "pipelines":
		if args.PipelineID == nil {
			get("pipelines", "/pipelines")
		} else {
			get("pipeline", "/pipelines/"+esc(args.PipelineID))
		}
	case "batch_status":
		switch id := esc(args.BatchID); {
		case args.BatchID == nil:
			get("batches", fmt.Sprintf("/batches?limit=%d", limit))
		case args.Row != nil:
			get("execution", fmt.Sprintf("/batches/%s/rows/%d/execution", id, *args.Row))
			get("decisions", fmt.Sprintf("/batches/%s/rows/%d/decisions", id, *args.Row))
		default:
			get("batch", "/batches/"+id)
			get("rows", fmt.Sprintf("/batches/%s/rows?limit=%d", id, limit))
			get("review", "/batches/"+id+"/review")
			get("chat", "/batches/"+id+"/chat")
		}
	case "list_timelines":
		return orRefused(refused, get("", "/timelines"))
	case "show_timeline": // API 1.49: the agent view
		get("timeline", "/timelines/"+esc(args.TimelineID)+"?view=agent")
		get("exports", "/timelines/"+esc(args.TimelineID)+"/exports")
	case "timeline_revisions":
		switch base := "/timelines/" + esc(args.TimelineID) + "/revisions"; {
		case args.Revision != nil && (*args.Revision < 1 || args.Before != nil):
			return toolErr("invalid", "args: revision must be 1 or more, without before")
		case args.Revision != nil:
			get("revision", fmt.Sprintf("%s/%d", base, *args.Revision))
		case args.Before != nil && *args.Before < 1:
			return toolErr("invalid", "args: before must be 1 or more")
		case args.Before != nil:
			get("revisions", fmt.Sprintf("%s?limit=%d&before=%d", base, limit, *args.Before))
		default:
			get("revisions", fmt.Sprintf("%s?limit=%d", base, limit))
		}
	case "use_skill": // API 1.64
		return orRefused(refused, get("", "/skills/"+esc(args.Skill)))
	case "read_skill_file":
		return orRefused(refused, get("", "/skills/"+esc(args.Skill)+"/files/"+esc(args.File)))
	case "read_model_guide": // API 1.71; `file` from 1.121
		if args.File != nil {
			return orRefused(refused, get("", "/model-guides/"+esc(args.Family)+"/files/"+esc(args.File)))
		}
		return orRefused(refused, get("", "/model-guides/"+esc(args.Family)))
	case "custom_nodes":
		return orRefused(refused, get("", "/custom-nodes"))
	case "model_sources":
		return orRefused(refused, get("", "/model-sources"))
	case "model_jobs":
		return orRefused(refused, get("", "/admin/model-jobs"))
	case "storage": // API 1.167: as the page shows the caller
		return orRefused(refused, get("", "/storage"))
	}
	if refused != nil {
		return *refused
	}
	return message.ToolsReply{Result: result}
}

// checkArgs checks a tool's args against its catalog input: no key it does not take, every key it needs, and each uuid
// key a uuid (null only when the key is optional).
func checkArgs(name string, top map[string]json.RawMessage) *message.ToolsReply {
	input := toolCatalog()[name].Input
	refuse := func(format string, a ...any) *message.ToolsReply { r := toolErr("invalid", format, a...); return &r }
	for key := range top {
		if _, ok := input.Properties[key]; !ok {
			return refuse("args: %s does not take %s", name, key)
		}
	}
	for _, key := range input.Required {
		if _, ok := top[key]; !ok {
			return refuse("args: %s is required", key)
		}
	}
	for key, p := range input.Properties {
		var id *string
		if raw, ok := top[key]; ok && p.Format == "uuid" &&
			(json.Unmarshal(raw, &id) != nil || (id == nil && slices.Contains(input.Required, key)) || (id != nil && !utility.IsUUID(*id))) {
			return refuse("args: %s must be a uuid", key)
		}
	}
	return nil
}

// withFacts adds look_at's `facts` (API 1.104) when any of its takes has them, and (API 1.108) `facts_note`, why some
// have none yet.
func withFacts(result map[string]any, facts []any, note string) map[string]any {
	if len(facts) > 0 {
		result["facts"] = facts
	}
	if note != "" {
		result["facts_note"] = note
	}
	return result
}

// lookAt is look_at after the user's Yes: one interactive ask run of the takes (the owner's image and video takes, in
// order) in the first take's session, else the owner's newest; the reply is kept with the run in one transaction.
func (s *Service) lookAt(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var args struct {
		TakeIDs  []string `json:"take_ids"`
		Question string   `json:"question"`
	}
	switch err := strictArgs(req.Args, &args); {
	case err != nil:
		return toolErr("invalid", "args: %v", err)
	case len(args.TakeIDs) < 1 || len(args.TakeIDs) > 8 || len(slices.Compact(slices.Sorted(slices.Values(args.TakeIDs)))) < len(args.TakeIDs):
		return toolErr("invalid", "args: take_ids: 1 to 8 takes, none twice")
	case strings.TrimSpace(args.Question) == "" || len([]rune(args.Question)) > 500:
		return toolErr("invalid", "args: question must be 1-500 characters")
	}
	for _, id := range args.TakeIDs {
		if !utility.IsUUID(id) {
			return toolErr("invalid", "args: take_ids: each a uuid")
		}
	}
	off, err := s.callerOff(ctx, caller)
	if err != nil {
		return internalErr(ctx, "reading off models", err)
	}
	workflow, ok := s.askWorkflow(off)
	if !ok {
		return toolErr("conflict", "no ask workflow can run now: install Qwen Image or start its machine")
	}
	// API 1.108: the takes without facts are measured on demand first; a note says why some have none
	note := MeasureFacts(ctx, s.db, s.registry, caller.ID, args.TakeIDs)
	var out message.ToolsReply
	var run dto.Run
	var facts []any // API 1.104: the facts of its takes that have them, in order
	err = s.tx(ctx, caller, func(tx pgx.Tx) error {
		type takeRow struct {
			ID        string
			Kind      string
			SessionID *string
			Facts     json.RawMessage // API 1.104: takes.facts->'facts'
		}
		takes, err := collect[takeRow](ctx, tx, `SELECT id::text, kind, session_id::text, facts->'facts' FROM takes
			WHERE id = ANY($1::uuid[]) AND owner_id = $2 AND deleted_at IS NULL AND ready`, args.TakeIDs, caller.ID)
		if err != nil {
			return err
		} else if len(takes) != len(args.TakeIDs) {
			out = toolErr("not_found", "not found")
			return nil
		}
		slices.SortFunc(takes, func(a, b takeRow) int {
			return slices.Index(args.TakeIDs, a.ID) - slices.Index(args.TakeIDs, b.ID)
		})
		media, thumbs := make([]any, len(takes)), 0
		facts = []any{}
		for i, t := range takes {
			if t.Kind != "image" && t.Kind != "video" {
				out = toolErr("invalid", "take %s is %s; look_at looks at images and videos (get_take has a sound's facts)", t.ID, t.Kind)
				return nil
			}
			media[i] = map[string]any{"take": map[string]any{"take_id": t.ID}}
			if len(t.Facts) > 0 && string(t.Facts) != "null" {
				facts = append(facts, map[string]any{"take_id": t.ID, "facts": t.Facts})
			}
			thumbs++ // a video is one grid
		}
		sessionID := takes[0].SessionID
		if sessionID == nil {
			if err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE owner_id = $1 ORDER BY updated_at DESC LIMIT 1`,
				caller.ID).Scan(&sessionID); errors.Is(err, pgx.ErrNoRows) {
				out = toolErr("invalid", "open Create once first: a look needs a session")
				return nil
			} else if err != nil {
				return err
			}
		}
		ask := askNode(workflow)
		inputs := map[string]any{ask + ".system": "Answer the user's question about the takes shown, in plain words.",
			ask + ".prompt": strings.TrimSpace(args.Question), ask + ".media": media}
		if run, err = s.createRun(ctx, tx, caller, *sessionID, &dto.RunRequest{WorkflowID: workflow.ID, Inputs: inputs, Ask: true}); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE runs SET thumbs = $2 WHERE id = $1`, run.ID, thumbs); err != nil {
			return err
		}
		out = message.ToolsReply{Tool: "look_at", Result: withFacts(map[string]any{"run_id": run.ID, "session_id": run.SessionID,
			"workflow_id": run.WorkflowID, "host": nil, "position": nil}, facts, note)}
		_, err = tx.Exec(ctx, `INSERT INTO assistant_tool_calls (call_id, thread_id, owner_id, tool, reply) VALUES ($1, $2, $3, $4, $5)`,
			req.CallID, req.ThreadID, caller.ID, req.Tool, toJSON(out))
		return err
	})
	var refused *network.APIError
	switch {
	case errors.As(err, &refused) && refused.Code < 500:
		return toolErr(map[bool]string{true: "not_found", false: "invalid"}[refused.Code == 404], "%s", refused.Message)
	case err != nil:
		log.Printf("studio.tools %s: %v", req.CallID, err)
		return toolErr("internal", "internal error")
	case out.Code != "":
		return out
	}
	if err := s.placeQueued(ctx, &run); err == nil {
		result := withFacts(map[string]any{"run_id": run.ID, "session_id": run.SessionID, "workflow_id": run.WorkflowID,
			"host": run.Host, "position": run.Position}, facts, note)
		out = message.ToolsReply{Tool: "look_at", Result: result}
		_ = common.System(ctx, s.db, func(tx pgx.Tx) error {
			_, err := tx.Exec(ctx, `UPDATE assistant_tool_calls SET reply = $2 WHERE call_id = $1`, req.CallID, toJSON(out))
			return err
		})
	}
	return out
}

// exportTimelineTool is the Assistant's export_timeline (API 1.140, plan 61): the plan of the current revision, then
// its export with host and settings; plan_only answers the plan. out is helm mcp's only; from 1.171 (plan 82) upscale
// {model} is the Upscale card's choice; save is gallery only here (download is helm mcp's: no browser to save to).
func (s *Service) exportTimelineTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var a struct {
		TimelineID string                   `json:"timeline_id"`
		Settings   *timeline.ExportSettings `json:"settings"`
		Host       *string                  `json:"host"`
		PlanOnly   bool                     `json:"plan_only"`
		Upscale    *dto.ExportUpscale       `json:"upscale"`
		Out        *string                  `json:"out"`
		Save       *string                  `json:"save"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	if a.Out != nil {
		return toolErr("invalid", "args: out is helm mcp only")
	}
	if a.Save != nil && *a.Save == "download" {
		return toolErr("invalid", "args: save download is helm mcp only")
	}
	if !utility.IsUUID(a.TimelineID) {
		return toolErr("invalid", "args: timeline_id must be a sequence id")
	}
	body := &dto.TimelineExportCreate{Host: a.Host, Settings: a.Settings, Upscale: a.Upscale, Save: a.Save}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	plan, err := s.PlanExport(ctx, caller, a.TimelineID, body)
	if err != nil {
		return apiRefused(err, "export_timeline")
	}
	if a.PlanOnly {
		return message.ToolsReply{Result: map[string]any{"plan": plan}}
	}
	body.Revision = &plan.Revision
	job, err := s.ExportTimeline(ctx, caller, a.TimelineID, body)
	if err != nil {
		return apiRefused(err, "export_timeline")
	}
	return message.ToolsReply{Result: map[string]any{"plan": plan, "job": job}}
}
