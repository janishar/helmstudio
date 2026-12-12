package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// Create over the Assistant (alpha.13 rows 12-21; contracts/README.md "Assistant: Create tools"): the library, a
// video's frame, Save with the video, names, a plain run, deletes, an append and workflow variants, each through its
// own routes as the thread's owner (another user's id is the route's 404). A card tool answers its card's preview
// first ({title, rows, note?}: pipelines adds the kind and tags) only when there is something to ask; the Yes asks
// again with confirmed.

// createCards are the card tools of this file: the user's Yes, when they ask, comes back through magicConfirmed.
var createCards = map[string]bool{"add_to_library": true, "edit_library_item": true, "run_workflow": true,
	"delete_session": true, "delete_run": true, "save_workflow": true, "clear_caches": true}

// createTools are every tool of this file.
var createTools = func() map[string]bool {
	m := maps.Clone(createCards)
	for _, n := range []string{"frame_take", "mux_take", "edit_take", "rename_session", "add_to_timeline", "edit_model"} {
		m[n] = true
	}
	return m
}()

// jobWait bounds how long frame_take and mux_take wait for their job in process (studio.tools asks in 5 s).
var jobWait = 3 * time.Second

// cardPreview is a card tool's preview: what its card shows.
func cardPreview(title string, rows [][2]string, note string) message.ToolsReply {
	out := []map[string]string{}
	for _, r := range rows {
		if r[1] != "" {
			out = append(out, map[string]string{"label": r[0], "value": cut(r[1], 300)})
		}
	}
	p := map[string]any{"title": cut(title, 120), "rows": out}
	if note != "" {
		p["note"] = note
	}
	return message.ToolsReply{Preview: p}
}

func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n-1]) + "…"
	}
	return s
}

// createTool answers one tool of this file; confirmed is the user's Yes on its card.
func (s *Service) createTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest, confirmed bool) message.ToolsReply {
	raw := req.Args
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err != nil || top == nil {
		return toolErr("invalid", "args must be an object of the tool's input")
	}
	if refused := checkArgs(req.Tool, top); refused != nil {
		return *refused
	}
	call := s.magicCaller(ctx, caller)
	switch req.Tool {
	case "add_to_library":
		return s.addToLibrary(call, raw, confirmed)
	case "edit_library_item":
		return s.editLibraryItem(call, raw, confirmed)
	case "frame_take", "mux_take":
		return s.takeJob(ctx, call, req.Tool, raw)
	case "edit_take":
		return editTake(call, raw)
	case "edit_model":
		return editModel(call, raw)
	case "rename_session":
		var a struct {
			SessionID string `json:"session_id"`
			Title     string `json:"title"`
		}
		if err := strictArgs(raw, &a); err != nil {
			return toolErr("invalid", "args: %v", err)
		}
		var out json.RawMessage
		return orRefused(call(http.MethodPatch, "/v1/studio/sessions/"+a.SessionID, map[string]any{"title": a.Title}, &out), out)
	case "delete_session", "delete_run":
		return deleteByCard(call, req.Tool, raw, confirmed)
	case "add_to_timeline":
		return addToTimeline(call, raw)
	case "run_workflow":
		return s.runWorkflowTool(call, raw, confirmed)
	case "save_workflow":
		return saveWorkflow(call, raw, confirmed)
	case "clear_caches": // API 1.167: the delete card (what goes), then the host's runner clears
		return s.clearCachesTool(ctx, caller, raw, confirmed)
	}
	return toolErr("invalid", "studio does not serve %s", req.Tool)
}

// libraryArgs are add_to_library's and edit_library_item's args.
type libraryArgs struct {
	ItemID  string   `json:"item_id"`
	Kind    string   `json:"kind"`
	Name    *string  `json:"name"`
	Group   *string  `json:"group"`
	Handle  *string  `json:"handle"`
	Notes   *string  `json:"notes"`
	TakeIDs []string `json:"take_ids"`
	Loras   []struct {
		LoraID   string   `json:"lora_id"`
		Strength *float64 `json:"strength"`
	} `json:"loras"`
	FromTake *string         `json:"from_take"`
	VoiceID  json.RawMessage `json:"voice_id"` // edit_library_item: null clears it
	Clip     *struct {
		TakeID string   `json:"take_id"`
		In     *float64 `json:"in"`
		Out    *float64 `json:"out"`
	} `json:"clip"`
	Language *string `json:"language"`
	Consent  *bool   `json:"consent"`
	Delete   *bool   `json:"delete"`
}

func imageRefs(ids []string) []map[string]string {
	out := []map[string]string{}
	for _, id := range ids {
		out = append(out, map[string]string{"take_id": id})
	}
	return out
}

// addToLibrary is add_to_library (row 12): POST /library; a cloned voice asks the library card first (its Yes is the
// voice-rights OK), an element or a look is made at once (nothing is lost; deleting it undoes it).
func (s *Service) addToLibrary(call magicCall, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a libraryArgs
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	body := map[string]any{"kind": a.Kind, "name": deref(a.Name)}
	if a.Kind != "voice" && a.Group == nil {
		return toolErr("invalid", "args: group: an element's character, location or prop; a look's film, camera, colour or lighting")
	}
	if a.Kind != "voice" && (a.Clip != nil || a.Language != nil) {
		return toolErr("invalid", "args: clip and language are a voice's")
	}
	switch a.Kind {
	case "element":
		if a.Handle == nil {
			return toolErr("invalid", "args: an element needs its handle")
		}
		body["handle"], body["images"] = *a.Handle, imageRefs(a.TakeIDs)
	case "look":
		loras := []map[string]any{}
		for _, l := range a.Loras {
			strength := 1.0
			if l.Strength != nil {
				strength = *l.Strength
			}
			loras = append(loras, map[string]any{"lora": map[string]any{"lora_id": l.LoraID}, "strength": strength})
		}
		body["images"], body["loras"] = imageRefs(a.TakeIDs), loras
		if a.FromTake != nil {
			body["from_take"] = map[string]any{"take_id": *a.FromTake}
			if a.Loras == nil {
				delete(body, "loras") // the take's own LoRAs
			}
		}
	case "voice":
		if a.Clip == nil {
			return toolErr("invalid", "args: a cloned voice needs clip (a take and its 3-30 s)")
		}
		if a.Group != nil || a.Handle != nil || a.Notes != nil || len(a.TakeIDs) > 0 || a.Loras != nil || a.FromTake != nil {
			return toolErr("invalid", "args: a voice takes name, clip and language")
		}
		if !confirmed {
			span := "from 0 s"
			if a.Clip.In != nil || a.Clip.Out != nil {
				span = fmt.Sprintf("%g–%s s", deref(a.Clip.In), map[bool]string{true: fmt.Sprintf("%g", deref(a.Clip.Out)), false: "30"}[a.Clip.Out != nil])
			}
			return cardPreview("Clone this voice?", [][2]string{{"Voice", deref(a.Name)}, {"Clip", span}},
				"Yes means you have the right to use this voice.")
		}
		clip := map[string]any{"take_id": a.Clip.TakeID}
		if a.Clip.In != nil {
			clip["in"] = *a.Clip.In
		}
		if a.Clip.Out != nil {
			clip["out"] = *a.Clip.Out
		}
		voice := map[string]any{"clip": clip, "consent": true}
		if a.Language != nil {
			voice["language"] = *a.Language
		}
		body["group"], body["voice"] = "cloned", voice
	}
	if a.Group != nil {
		body["group"] = *a.Group
	}
	if a.Notes != nil {
		body["text"] = *a.Notes
	}
	if len(a.VoiceID) > 0 {
		body["voice_id"] = a.VoiceID
	}
	var out json.RawMessage
	return orRefused(call(http.MethodPost, "/v1/studio/library", body, &out), out)
}

// libraryItem is the part of a LibraryItem a PUT sends back.
type libraryItem struct {
	ID      string            `json:"id"`
	Kind    string            `json:"kind"`
	Group   string            `json:"group"`
	Name    string            `json:"name"`
	Handle  *string           `json:"handle"`
	Text    string            `json:"text"`
	Images  []json.RawMessage `json:"images"`
	Loras   []json.RawMessage `json:"loras"`
	Voice   map[string]any    `json:"voice"`
	VoiceID *string           `json:"voice_id"`
	Version int               `json:"version"`
	Source  string            `json:"source"`
}

// editLibraryItem is edit_library_item (row 13): GET the item, PUT it back with the changes (version: a stale one is
// the route's 409); delete: true asks the delete card first, then DELETE.
func (s *Service) editLibraryItem(call magicCall, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a libraryArgs
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	path := "/v1/studio/library/" + url.PathEscape(a.ItemID)
	var item libraryItem
	if refused := call(http.MethodGet, path, nil, &item); refused != nil {
		return *refused
	}
	if a.Delete != nil {
		if a.Name != nil || a.Notes != nil || a.Handle != nil || a.TakeIDs != nil || a.VoiceID != nil {
			return toolErr("invalid", "args: delete goes alone")
		}
		if !confirmed {
			return cardPreview("Delete this "+item.Kind+"?", [][2]string{{strings.ToUpper(item.Kind[:1]) + item.Kind[1:], item.Name}},
				"Past takes keep what they were made with.")
		}
		if refused := call(http.MethodDelete, path, nil, nil); refused != nil {
			return *refused
		}
		return message.ToolsReply{Result: map[string]any{"deleted": a.ItemID}}
	}
	if a.Name == nil && a.Notes == nil && a.Handle == nil && a.TakeIDs == nil && a.VoiceID == nil {
		return toolErr("invalid", "args: name, notes, handle, take_ids, voice_id or delete")
	}
	body := map[string]any{"group": item.Group, "name": cmp.Or(deref(a.Name), item.Name), "text": item.Text,
		"version": item.Version, "voice_id": item.VoiceID}
	if a.Notes != nil {
		body["text"] = *a.Notes
	}
	if item.Kind == "element" {
		body["handle"] = cmp.Or(deref(a.Handle), deref(item.Handle))
	} else if a.Handle != nil {
		return toolErr("invalid", "args: only an element has a handle")
	}
	ids := a.TakeIDs
	if ids == nil {
		for _, im := range item.Images {
			var x struct {
				TakeID string `json:"take_id"`
			}
			_ = json.Unmarshal(im, &x)
			ids = append(ids, x.TakeID)
		}
	}
	body["images"] = imageRefs(ids)
	if item.Kind == "look" {
		loras := []json.RawMessage{}
		for _, l := range item.Loras {
			var x struct {
				Lora     json.RawMessage `json:"lora"`
				Strength float64         `json:"strength"`
			}
			if json.Unmarshal(l, &x) == nil && len(x.Lora) > 0 && string(x.Lora) != "null" { // a deleted LoRA drops
				loras = append(loras, json.RawMessage(toJSON(map[string]any{"lora": x.Lora, "strength": x.Strength})))
			}
		}
		body["loras"] = loras
	}
	if item.Kind == "voice" { // its fields as stored (a clip's consent was given when it was made)
		voice := map[string]any{}
		for _, k := range []string{"design", "clip", "consent", "language", "style"} {
			if v, ok := item.Voice[k]; ok {
				voice[k] = v
			}
		}
		body["voice"] = voice
	}
	if len(a.VoiceID) > 0 {
		body["voice_id"] = a.VoiceID
	}
	var out json.RawMessage
	return orRefused(call(http.MethodPut, path, body, &out), out)
}

// takeJob is frame_take (row 15) and mux_take (row 16): the take's media job, waited for jobWait; the new take's id
// when it is done (a frame made at once has no job), else null and the job to await.
func (s *Service) takeJob(ctx context.Context, call magicCall, tool string, raw json.RawMessage) message.ToolsReply {
	var a struct {
		TakeID      string `json:"take_id"`
		At          string `json:"at"`
		VideoTakeID string `json:"video_take_id"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	var got struct {
		Take *struct {
			ID string `json:"id"`
		} `json:"take"`
		Job *mediaJobState `json:"job"`
	}
	path, body := "/v1/studio/takes/"+url.PathEscape(a.TakeID)+"/frame", map[string]any{"at": a.At}
	if tool == "mux_take" {
		path, body = "/v1/studio/takes/"+url.PathEscape(a.TakeID)+"/mux", map[string]any{"video_take_id": a.VideoTakeID}
	}
	if refused := call(http.MethodPost, path, body, &got); refused != nil {
		return *refused
	}
	if got.Take != nil {
		return message.ToolsReply{Result: map[string]any{"take_id": got.Take.ID}}
	}
	if got.Job == nil {
		return toolErr("internal", "no take and no job")
	}
	job, refused := waitJob(ctx, call, got.Job, jobWait)
	if refused != nil {
		return *refused
	}
	return message.ToolsReply{Result: map[string]any{"take_id": job.doneTake(), "job": job.Raw}}
}

// mediaJobState is a MediaJob as the tools read it.
type mediaJobState struct {
	ID     string          `json:"id"`
	Status string          `json:"status"`
	TakeID *string         `json:"take_id"`
	Raw    json.RawMessage `json:"-"`
}

func (j *mediaJobState) UnmarshalJSON(b []byte) error {
	type plain mediaJobState
	if err := json.Unmarshal(b, (*plain)(j)); err != nil {
		return err
	}
	j.Raw = append(json.RawMessage{}, b...)
	return nil
}

func (j *mediaJobState) doneTake() *string {
	if j.Status == "succeeded" {
		return j.TakeID
	}
	return nil
}

// waitJob polls the job until it ends or wait is up.
func waitJob(ctx context.Context, call magicCall, job *mediaJobState, wait time.Duration) (*mediaJobState, *message.ToolsReply) {
	until := time.Now().Add(wait)
	for job.Status == "queued" || job.Status == "running" {
		if time.Now().After(until) {
			break
		}
		select {
		case <-ctx.Done():
			return job, nil
		case <-time.After(200 * time.Millisecond):
		}
		next := &mediaJobState{}
		if refused := call(http.MethodGet, "/v1/studio/media-jobs/"+job.ID, nil, next); refused != nil {
			return nil, refused
		}
		job = next
	}
	return job, nil
}

// editTake is edit_take (row 19, was star_take): the take's title and star through its own PATCH.
// editModel is edit_model (API 1.161, no card: one call undoes it): set {off: true} is PUT …/models/{model}/off (it
// also unloads the model), {off: null} DELETE; the result is the model as GET /models lists it, with off.
func editModel(call magicCall, raw json.RawMessage) message.ToolsReply {
	var a struct {
		Model string `json:"model"`
		Set   struct {
			Off *bool `json:"off"`
		} `json:"set"`
	}
	if err := strictArgs(raw, &a); err != nil || a.Model == "" || (a.Set.Off != nil && !*a.Set.Off) {
		return toolErr("invalid", "args: model and set {off: true | null}")
	}
	method := http.MethodDelete
	if a.Set.Off != nil {
		method = http.MethodPut
	}
	if refused := call(method, "/v1/studio/models/"+url.PathEscape(a.Model)+"/off", nil, nil); refused != nil {
		return *refused
	}
	var list struct {
		Models []map[string]any `json:"models"`
	}
	if refused := call(http.MethodGet, "/v1/studio/models", nil, &list); refused != nil {
		return *refused
	}
	for _, m := range list.Models {
		if m["id"] == a.Model {
			return message.ToolsReply{Result: m}
		}
	}
	return toolErr("not_found", "%s not found", a.Model) // no host publishes it (its off row, if any, is gone)
}

func editTake(call magicCall, raw json.RawMessage) message.ToolsReply {
	var a struct {
		TakeID  string  `json:"take_id"`
		Title   *string `json:"title"`
		Starred *bool   `json:"starred"`
	}
	if err := strictArgs(raw, &a); err != nil || (a.Title == nil && a.Starred == nil) {
		return toolErr("invalid", "args: take_id and title or starred")
	}
	body := map[string]any{}
	if a.Title != nil {
		body["title"] = *a.Title
	}
	if a.Starred != nil {
		body["starred"] = *a.Starred
	}
	var t struct {
		Title   string `json:"title"`
		Starred bool   `json:"starred"`
	}
	if refused := call(http.MethodPatch, "/v1/studio/takes/"+a.TakeID, body, &t); refused != nil {
		return *refused
	}
	return message.ToolsReply{Result: map[string]any{"take_id": a.TakeID, "title": t.Title, "starred": t.Starred}}
}

// deleteByCard is delete_session and delete_run (row 20): the delete card (what goes) first, then the DELETE.
func deleteByCard(call magicCall, tool string, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a struct {
		SessionID string `json:"session_id"`
		RunID     string `json:"run_id"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	id, path := a.SessionID, "/v1/studio/sessions/"+a.SessionID
	if tool == "delete_run" {
		id, path = a.RunID, "/v1/studio/runs/"+a.RunID
	}
	if !confirmed {
		var x struct {
			Title      string `json:"title"`
			WorkflowID string `json:"workflow_id"`
			Status     string `json:"status"`
		}
		if refused := call(http.MethodGet, path, nil, &x); refused != nil {
			return *refused
		}
		if tool == "delete_run" {
			return cardPreview("Delete this run?", [][2]string{{"Workflow", x.WorkflowID}, {"Status", x.Status}},
				"Its takes stay in the gallery.")
		}
		return cardPreview("Delete this session?", [][2]string{{"Session", x.Title}}, "Its takes stay in the gallery.")
	}
	if refused := call(http.MethodDelete, path, nil, nil); refused != nil {
		return *refused
	}
	return message.ToolsReply{Result: map[string]any{"deleted": id}}
}

// addToTimeline is add_to_timeline (row 20; helm mcp's): the takes appended to a sequence, or a new one of them.
func addToTimeline(call magicCall, raw json.RawMessage) message.ToolsReply {
	var a struct {
		TimelineID *string  `json:"timeline_id"`
		TakeIDs    []string `json:"take_ids"`
		Track      *string  `json:"track"`
		Name       *string  `json:"name"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	var out json.RawMessage
	if a.TimelineID == nil {
		if a.Track != nil && *a.Track != "V1" {
			return toolErr("invalid", "a new sequence starts on V1: add sound to it after")
		}
		body := map[string]any{"take_ids": a.TakeIDs}
		if a.Name != nil {
			body["name"] = *a.Name
		}
		return orRefused(call(http.MethodPost, "/v1/studio/timelines", body, &out), out)
	}
	body := map[string]any{"take_ids": a.TakeIDs}
	if a.Track != nil {
		body["track"] = *a.Track
	}
	return orRefused(call(http.MethodPost, "/v1/studio/timelines/"+*a.TimelineID+"/clips", body, &out), out)
}

// runArgs are run_workflow's args (rows 17, 20).
type runArgs struct {
	WorkflowID *string        `json:"workflow_id"`
	Inputs     map[string]any `json:"inputs"`
	Looks      []string       `json:"looks"`
	Host       *string        `json:"host"`
	SessionID  *string        `json:"session_id"`
	Use        *struct {
		TakeID string  `json:"take_id"`
		Param  *string `json:"param"`
	} `json:"use"`
	Again  *string `json:"again"`
	Preset *string `json:"preset"`
	Count  *int    `json:"count"`
}

// resolveRun turns run_workflow's args into the workflow and each run's inputs, as Generate does (helm mcp's
// runWorkflow does the same through the API): again (the take's settings) under use (the take in its input) under
// the preset under inputs; count runs on consecutive seeds from the seed set (random stays random).
func resolveRun(call magicCall, a runArgs) (string, []map[string]any, []string, *message.ToolsReply) {
	inputs, looks := map[string]any{}, a.Looks
	wid := deref(a.WorkflowID)
	if a.Again != nil {
		var r struct {
			WorkflowID string         `json:"workflow_id"`
			Inputs     map[string]any `json:"inputs"`
			Looks      []string       `json:"looks"`
		}
		if refused := call(http.MethodPost, "/v1/studio/takes/"+url.PathEscape(*a.Again)+"/reuse", nil, &r); refused != nil {
			return "", nil, nil, refused
		}
		if wid != "" && wid != r.WorkflowID {
			r := toolErr("invalid", "args: again repeats its take's workflow (%s); leave workflow_id out", r.WorkflowID)
			return "", nil, nil, &r
		}
		wid, inputs = r.WorkflowID, r.Inputs
		if looks == nil {
			looks = r.Looks
		}
	}
	if wid == "" {
		r := toolErr("invalid", "args: workflow_id (or again)")
		return "", nil, nil, &r
	}
	if a.Use != nil {
		body := map[string]any{"workflow_id": wid}
		if a.Use.Param != nil {
			body["param"] = *a.Use.Param
		}
		var r struct {
			Inputs map[string]any `json:"inputs"`
		}
		if refused := call(http.MethodPost, "/v1/studio/takes/"+url.PathEscape(a.Use.TakeID)+"/use", body, &r); refused != nil {
			return "", nil, nil, refused
		}
		maps.Copy(inputs, r.Inputs)
	}
	n := cmp.Or(deref(a.Count), 1)
	var wf struct {
		Nodes map[string]struct {
			Kind   string         `json:"kind"`
			Params map[string]any `json:"params"`
		} `json:"nodes"`
		NodeSchemas map[string]struct {
			Params []struct {
				Name    string `json:"name"`
				Type    string `json:"type"`
				Default any    `json:"default"`
			} `json:"params"`
		} `json:"node_schemas"`
		Studio *struct {
			Presets map[string]map[string]any `json:"presets"`
		} `json:"studio"`
	}
	if a.Preset != nil || n > 1 {
		if refused := call(http.MethodGet, "/v1/studio/workflows/"+url.PathEscape(wid), nil, &wf); refused != nil {
			return "", nil, nil, refused
		}
	}
	if a.Preset != nil {
		var set map[string]any
		if wf.Studio != nil {
			set = wf.Studio.Presets[*a.Preset]
		}
		if set == nil {
			names := []string{}
			if wf.Studio != nil {
				names = slices.Sorted(maps.Keys(wf.Studio.Presets))
			}
			r := toolErr("invalid", "args: preset: %s has no preset %q (it has: %s)", wid, *a.Preset, strings.Join(names, ", "))
			return "", nil, nil, &r
		}
		maps.Copy(inputs, set)
	}
	maps.Copy(inputs, a.Inputs)
	runs := []map[string]any{inputs}
	if n > 1 {
		key, first := "", -1.0
		for _, id := range slices.Sorted(maps.Keys(wf.Nodes)) {
			node := wf.Nodes[id]
			for _, p := range wf.NodeSchemas[node.Kind].Params {
				if p.Type == "seed" && key == "" {
					key = id + "." + p.Name
					v, ok := inputs[key]
					if !ok {
						v, ok = node.Params[p.Name]
					}
					if !ok {
						v = p.Default
					}
					if f, ok := v.(float64); ok && f >= 0 {
						first = f
					}
				}
			}
		}
		runs = nil
		for i := range n {
			one := maps.Clone(inputs)
			if key != "" {
				one[key] = map[bool]float64{true: -1, false: first + float64(i)}[first < 0]
			}
			runs = append(runs, one)
		}
	}
	return wid, runs, looks, nil
}

// runWorkflowTool is the Assistant's run_workflow (row 20): the generate card (the run's plan) first, then the runs
// in session_id or a new session, as helm mcp's.
func (s *Service) runWorkflowTool(call magicCall, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a runArgs
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	wid, runs, looks, refused := resolveRun(call, a)
	if refused != nil {
		return *refused
	}
	if !confirmed {
		var plan struct {
			Host   *string  `json:"host"`
			PeakGB *float64 `json:"peak_gb"`
			Reason *string  `json:"reason"`
		}
		if refused := call(http.MethodPost, "/v1/studio/runs/plan", map[string]any{"workflow_id": wid, "inputs": runs[0],
			"host": a.Host}, &plan); refused != nil {
			return *refused
		}
		if plan.Reason != nil {
			return toolErr("conflict", "%s", *plan.Reason)
		}
		prompt, mem := "", ""
		for _, k := range slices.Sorted(maps.Keys(runs[0])) {
			if t, ok := runs[0][k].(string); ok && prompt == "" && (strings.HasSuffix(k, ".text") || strings.HasSuffix(k, ".prompt")) {
				prompt = t
			}
		}
		if plan.PeakGB != nil {
			mem = fmt.Sprintf("%.1f GB", *plan.PeakGB)
		}
		return cardPreview("Generate?", [][2]string{{"Workflow", wid}, {"Runs", fmt.Sprint(len(runs))},
			{"Machine", cmp.Or(deref(plan.Host), "Auto")}, {"Memory", mem}, {"Prompt", prompt}}, "")
	}
	sid := deref(a.SessionID)
	if sid == "" {
		var sess struct {
			ID string `json:"id"`
		}
		if refused := call(http.MethodPost, "/v1/studio/sessions", map[string]any{"title": wid}, &sess); refused != nil {
			return *refused
		}
		sid = sess.ID
	}
	out := []json.RawMessage{}
	for _, in := range runs {
		body := map[string]any{"workflow_id": wid, "inputs": in}
		if looks != nil {
			body["looks"] = looks
		}
		if a.Host != nil {
			body["host"] = *a.Host
		}
		var run json.RawMessage
		if refused := call(http.MethodPost, "/v1/studio/sessions/"+url.PathEscape(sid)+"/runs", body, &run); refused != nil {
			if len(out) == 0 {
				return *refused
			}
			// runs already made stay queued: answer them, never a bare error a second Yes would repeat
			return message.ToolsReply{Result: map[string]any{"runs": out, "error": refused.Error}}
		}
		out = append(out, run)
	}
	if len(out) == 1 {
		return message.ToolsReply{Result: out[0]}
	}
	return message.ToolsReply{Result: map[string]any{"runs": out}}
}

// saveWorkflow is save_workflow (row 21): a copy (from), a change (workflow_id: title alone is a rename; graph is
// checked by validate first and saved by PUT) or a delete (the delete card first).
func saveWorkflow(call magicCall, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a struct {
		From       *string                    `json:"from"`
		WorkflowID *string                    `json:"workflow_id"`
		Title      *string                    `json:"title"`
		Graph      map[string]json.RawMessage `json:"graph"`
		Delete     *bool                      `json:"delete"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	switch {
	case (a.From == nil) == (a.WorkflowID == nil):
		return toolErr("invalid", "args: from (a copy) or workflow_id (yours)")
	case a.Delete != nil && (a.WorkflowID == nil || a.Title != nil || a.Graph != nil):
		return toolErr("invalid", "args: delete goes alone, with workflow_id")
	case a.WorkflowID != nil && a.Delete == nil && a.Title == nil && a.Graph == nil:
		return toolErr("invalid", "args: title, graph or delete")
	}
	if a.Delete != nil {
		path := "/v1/studio/workflows/" + url.PathEscape(*a.WorkflowID)
		if !confirmed {
			var w struct {
				Title string `json:"title"`
			}
			if refused := call(http.MethodGet, path, nil, &w); refused != nil {
				return *refused
			}
			return cardPreview("Delete this workflow?", [][2]string{{"Workflow", w.Title}},
				"Past runs and takes keep their copy.")
		}
		if refused := call(http.MethodDelete, path, nil, nil); refused != nil {
			return *refused
		}
		return message.ToolsReply{Result: map[string]any{"deleted": *a.WorkflowID}}
	}
	id := deref(a.WorkflowID)
	var out json.RawMessage
	if a.From != nil && a.Graph == nil {
		body := map[string]any{"based_on": *a.From}
		if a.Title != nil {
			body["title"] = *a.Title
		}
		return orRefused(call(http.MethodPost, "/v1/studio/workflows", body, &out), out)
	} else if a.From == nil && a.Graph == nil {
		return orRefused(call(http.MethodPatch, "/v1/studio/workflows/"+url.PathEscape(id), map[string]any{"title": *a.Title}, &out), out)
	}
	// a graph: the source (from) or yours merged and checked first, so a refused graph leaves no copy behind
	path := "/v1/studio/workflows/" + url.PathEscape(cmp.Or(id, deref(a.From)))
	var doc map[string]json.RawMessage
	if refused := call(http.MethodGet, path, nil, &doc); refused != nil {
		return *refused
	}
	put := map[string]json.RawMessage{}
	for _, k := range []string{"title", "family", "env", "nodes", "studio", "version"} {
		if v, ok := doc[k]; ok && string(v) != "null" {
			put[k] = v
		}
	}
	maps.Copy(put, a.Graph)
	if a.Title != nil {
		put["title"] = json.RawMessage(toJSON(*a.Title))
	} else if a.From != nil {
		var t string
		_ = json.Unmarshal(doc["title"], &t)
		put["title"] = json.RawMessage(toJSON(cutRunes(t+" copy", 80)))
	}
	check := maps.Clone(put)
	delete(check, "version")
	var v struct {
		CanSave  bool              `json:"can_save"`
		Problems []json.RawMessage `json:"problems"`
	}
	if refused := call(http.MethodPost, "/v1/studio/workflows/validate", check, &v); refused != nil {
		return *refused
	}
	if !v.CanSave {
		return toolErr("invalid", "the graph cannot be saved: %s", cut(string(toJSON(v.Problems)), 1500))
	}
	if a.From != nil {
		check["based_on"] = json.RawMessage(toJSON(*a.From))
		return orRefused(call(http.MethodPost, "/v1/studio/workflows", check, &out), out)
	}
	return orRefused(call(http.MethodPut, path, put, &out), out)
}
