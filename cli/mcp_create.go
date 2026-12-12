package main

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

// helm mcp's Create tools (alpha.13 rows 11-22; contracts/README.md "Assistant: Create tools"): the library, a video's
// frame, Save with the video, names, workflow variants, LoRAs and the reads the Assistant had alone, each through the
// API as the signed-in user. No card here: a delete deletes at once (destructiveHint: the client asks first) and a
// cloned voice takes the voice-rights OK as consent: true.

// jobWaitMCP bounds frame_take's and mux_take's wait for their media job.
var jobWaitMCP = time.Minute

func (s *mcpServer) createHandlers() map[string]toolFunc {
	return map[string]toolFunc{
		// row 18: the reads the Assistant had alone
		"hosts": plain(func(ctx context.Context, _ args) (any, error) {
			var hosts map[string][]map[string]any
			if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio/hosts", nil, http.StatusOK, &hosts); err != nil {
				return nil, err
			}
			for _, h := range hosts["hosts"] {
				delete(h, "admin") // as the Assistant's: no pins or settings
			}
			queue, err := s.get(ctx, "/queue")
			if err != nil {
				return nil, err
			}
			return map[string]any{"hosts": hosts, "queue": queue}, nil
		}),
		"models": plain(func(ctx context.Context, _ args) (any, error) { return s.get(ctx, "/models") }),
		// API 1.167 (plan 78): disk use as Settings › Storage shows the caller; an admin's clear (no card over MCP)
		"storage": plain(func(ctx context.Context, _ args) (any, error) { return s.get(ctx, "/storage") }),
		"clear_caches": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/admin/storage/clear-caches", in.pick("host"), http.StatusAccepted)
		}),
		"get_run": plain(func(ctx context.Context, in args) (any, error) { return s.get(ctx, "/runs/"+in.esc("run_id")) }),
		"sessions": plain(func(ctx context.Context, in args) (any, error) {
			limit := 10
			if l, ok := in["limit"].(float64); ok {
				limit = int(l)
			}
			if id := in.esc("session_id"); id != "" {
				return s.gets(ctx, "runs", fmt.Sprintf("/sessions/%s/runs?limit=%d", id, limit),
					"takes", fmt.Sprintf("/sessions/%s/takes?limit=%d", id, limit))
			}
			return s.gets(ctx, "sessions", fmt.Sprintf("/sessions?limit=%d", limit))
		}),
		// row 14
		"read_model_guide": plain(func(ctx context.Context, in args) (any, error) {
			if in.str("file") != "" {
				return s.get(ctx, "/model-guides/"+in.esc("family")+"/files/"+in.esc("file"))
			}
			return s.get(ctx, "/model-guides/"+in.esc("family"))
		}),
		// rows 12, 13
		"add_to_library":    plain(s.addToLibrary),
		"edit_library_item": plain(s.editLibraryItem),
		// rows 15, 16
		"frame_take": plain(func(ctx context.Context, in args) (any, error) {
			return s.takeJob(ctx, "/takes/"+in.esc("take_id")+"/frame", in.pick("at"))
		}),
		"mux_take": plain(func(ctx context.Context, in args) (any, error) {
			return s.takeJob(ctx, "/takes/"+in.esc("take_id")+"/mux", in.pick("video_take_id"))
		}),
		// row 19
		"edit_take": plain(func(ctx context.Context, in args) (any, error) {
			body := in.pick("title", "starred")
			if len(body) == 0 {
				return nil, errors.New("title or starred")
			}
			var t struct {
				Title   string `json:"title"`
				Starred bool   `json:"starred"`
			}
			if err := s.c.callCtx(ctx, http.MethodPatch, "/v1/studio/takes/"+in.esc("take_id"), body, http.StatusOK, &t); err != nil {
				return nil, err
			}
			return map[string]any{"take_id": in.str("take_id"), "title": t.Title, "starred": t.Starred}, nil
		}),
		"rename_session": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPatch, "/sessions/"+in.esc("session_id"), in.pick("title"), http.StatusOK)
		}),
		// row 21
		"save_workflow": plain(s.saveWorkflow),
		// row 22
		"upload_lora": plain(func(ctx context.Context, in args) (any, error) {
			p, err := in.localPath("path")
			if err != nil {
				return nil, err
			}
			l, err := s.c.uploadLora(ctx, p)
			if err != nil || in.str("name") == "" {
				return l, err
			}
			return s.send(ctx, http.MethodPatch, "/loras/"+url.PathEscape(l.ID), in.pick("name"), http.StatusOK)
		}),
		"edit_model": plain(s.editModel),
		"edit_lora": plain(func(ctx context.Context, in args) (any, error) {
			path := "/loras/" + in.esc("lora_id")
			switch {
			case (in["delete"] == true) == (in.str("name") != ""):
				return nil, errors.New("name or delete: true")
			case in["delete"] == true:
				if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+path, nil, http.StatusNoContent, nil); err != nil {
					return nil, err
				}
				return map[string]string{"deleted": in.str("lora_id")}, nil
			}
			return s.send(ctx, http.MethodPatch, path, in.pick("name"), http.StatusOK)
		}),
	}
}

// editModel is edit_model: set.off true is PUT, null is DELETE .../off; the answer is the model, re-read.
func (s *mcpServer) editModel(ctx context.Context, in args) (any, error) {
	set, _ := in["set"].(map[string]any)
	method := http.MethodDelete
	if set["off"] == true {
		method = http.MethodPut
	} else if v, ok := set["off"]; !ok || v != nil {
		return nil, errors.New("set {off: true} or {off: null}")
	}
	if err := s.c.callCtx(ctx, method, "/v1/studio/models/"+in.esc("model")+"/off", nil, http.StatusNoContent, nil); err != nil {
		return nil, err
	}
	b, err := s.get(ctx, "/models")
	if err != nil {
		return nil, err
	}
	var l struct {
		Models []json.RawMessage `json:"models"`
	}
	_ = json.Unmarshal(b, &l)
	for _, m := range l.Models {
		var id struct {
			ID string `json:"id"`
		}
		if _ = json.Unmarshal(m, &id); id.ID == in.str("model") {
			return m, nil
		}
	}
	return nil, errors.New(in.str("model") + " not found") // no host publishes it (its off row, if any, is gone)
}

func imageRefs(v any) []map[string]any {
	out := []map[string]any{}
	for _, id := range asList(v) {
		out = append(out, map[string]any{"take_id": id})
	}
	return out
}

// addToLibrary is add_to_library: POST /library; a cloned voice needs consent: true.
func (s *mcpServer) addToLibrary(ctx context.Context, in args) (any, error) {
	kind := in.str("kind")
	body := map[string]any{"kind": kind, "name": in.str("name")}
	maps.Copy(body, in.pick("group", "handle", "voice_id"))
	if n, ok := in["notes"]; ok {
		body["text"] = n
	}
	if kind != "voice" && (in["clip"] != nil || in["language"] != nil) {
		return nil, errors.New("clip and language are a voice's")
	}
	switch kind {
	case "element":
		body["images"] = imageRefs(in["take_ids"])
	case "look":
		body["images"] = imageRefs(in["take_ids"])
		loras := []map[string]any{}
		for _, x := range asList(in["loras"]) {
			l, _ := x.(map[string]any)
			strength := 1.0
			if v, ok := l["strength"].(float64); ok {
				strength = v
			}
			loras = append(loras, map[string]any{"lora": map[string]any{"lora_id": l["lora_id"]}, "strength": strength})
		}
		if in["from_take"] != nil {
			body["from_take"] = map[string]any{"take_id": in["from_take"]}
		}
		if in["loras"] != nil || in["from_take"] == nil {
			body["loras"] = loras
		}
	case "voice":
		if in["consent"] != true {
			return nil, errors.New("consent: say you have the right to use this voice (consent: true)")
		}
		if len(in.pick("group", "handle", "notes", "take_ids", "loras", "from_take", "voice_id")) > 0 {
			return nil, errors.New("a voice takes name, clip, language and consent")
		}
		if in["clip"] == nil {
			return nil, errors.New("a cloned voice needs clip (a take and its 3-30 s)")
		}
		voice := map[string]any{"clip": in["clip"], "consent": true}
		if l, ok := in["language"]; ok {
			voice["language"] = l
		}
		body["group"], body["voice"] = "cloned", voice
	}
	return s.send(ctx, http.MethodPost, "/library", body, http.StatusCreated)
}

// editLibraryItem is edit_library_item: GET the item, PUT it back changed; delete: true deletes it at once.
func (s *mcpServer) editLibraryItem(ctx context.Context, in args) (any, error) {
	path := "/library/" + in.esc("item_id")
	changes := in.pick("name", "notes", "handle", "take_ids", "voice_id")
	if in["delete"] == true {
		if len(changes) > 0 {
			return nil, errors.New("delete goes alone")
		}
		if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+path, nil, http.StatusNoContent, nil); err != nil {
			return nil, err
		}
		return map[string]string{"deleted": in.str("item_id")}, nil
	}
	if len(changes) == 0 {
		return nil, errors.New("name, notes, handle, take_ids, voice_id or delete")
	}
	var item map[string]any
	if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio"+path, nil, http.StatusOK, &item); err != nil {
		return nil, err
	}
	kind, _ := item["kind"].(string)
	body := map[string]any{"group": item["group"], "name": cmp.Or(in.str("name"), fmt.Sprint(item["name"])),
		"text": item["text"], "version": item["version"], "voice_id": item["voice_id"]}
	if n, ok := in["notes"]; ok {
		body["text"] = n
	}
	if kind == "element" {
		body["handle"] = item["handle"]
		if h := in.str("handle"); h != "" {
			body["handle"] = h
		}
	} else if in["handle"] != nil {
		return nil, errors.New("only an element has a handle")
	}
	ids := asList(in["take_ids"])
	if in["take_ids"] == nil {
		for _, im := range asList(item["images"]) {
			m, _ := im.(map[string]any)
			ids = append(ids, m["take_id"])
		}
	}
	body["images"] = imageRefs(ids)
	if kind == "look" {
		loras := []any{}
		for _, x := range asList(item["loras"]) {
			if l, _ := x.(map[string]any); l["lora"] != nil { // a deleted LoRA drops
				loras = append(loras, map[string]any{"lora": l["lora"], "strength": l["strength"]})
			}
		}
		body["loras"] = loras
	}
	if v, ok := item["voice"].(map[string]any); ok && kind == "voice" {
		voice := map[string]any{}
		for _, k := range []string{"design", "clip", "consent", "language", "style"} {
			if x, ok := v[k]; ok {
				voice[k] = x
			}
		}
		body["voice"] = voice
	}
	if v, ok := in["voice_id"]; ok {
		body["voice_id"] = v
	}
	return s.send(ctx, http.MethodPut, path, body, http.StatusOK)
}

// takeJob posts a take's frame or mux and waits (bounded) for its media job: {take_id, job?}.
func (s *mcpServer) takeJob(ctx context.Context, path string, body map[string]any) (any, error) {
	var got struct {
		Take *struct {
			ID string `json:"id"`
		} `json:"take"`
		Job json.RawMessage `json:"job"`
	}
	if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio"+path, body, anyOK, &got); err != nil {
		return nil, err
	}
	if got.Take != nil {
		return map[string]any{"take_id": got.Take.ID}, nil
	}
	raw, until := got.Job, time.Now().Add(jobWaitMCP)
	for {
		var j mediaJob
		if err := json.Unmarshal(raw, &j); err != nil {
			return nil, err
		}
		var take *string
		if j.Status == "succeeded" {
			take = j.TakeID
		}
		if (j.Status != "queued" && j.Status != "running") || time.Now().After(until) {
			return map[string]any{"take_id": take, "job": raw}, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(pollEvery):
		}
		var err error
		if raw, err = s.get(ctx, "/media-jobs/"+url.PathEscape(j.ID)); err != nil {
			return nil, err
		}
	}
}

// resolveRun is run_workflow's use, again, preset and count as Generate has them (studio's resolveRun for the
// Assistant, the same steps): again's settings under use's take under the preset under inputs; count runs on
// consecutive seeds from the seed set (random stays random). It answers the workflow, each run's inputs and looks.
func (s *mcpServer) resolveRun(ctx context.Context, in args) (string, []map[string]any, any, error) {
	inputs, looks, wid := map[string]any{}, in["looks"], in.str("workflow_id")
	if again := in.str("again"); again != "" {
		var r struct {
			WorkflowID string         `json:"workflow_id"`
			Inputs     map[string]any `json:"inputs"`
			Looks      []string       `json:"looks"`
		}
		if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio/takes/"+url.PathEscape(again)+"/reuse", nil, http.StatusOK, &r); err != nil {
			return "", nil, nil, err
		}
		if wid != "" && wid != r.WorkflowID {
			return "", nil, nil, fmt.Errorf("again repeats its take's workflow (%s); leave workflow_id out", r.WorkflowID)
		}
		wid, inputs = r.WorkflowID, r.Inputs
		if looks == nil && r.Looks != nil {
			looks = r.Looks
		}
	}
	if wid == "" {
		return "", nil, nil, errors.New("workflow_id (or again)")
	}
	if use, ok := in["use"].(map[string]any); ok {
		body := map[string]any{"workflow_id": wid}
		if p, ok := use["param"]; ok {
			body["param"] = p
		}
		var r struct {
			Inputs map[string]any `json:"inputs"`
		}
		if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio/takes/"+url.PathEscape(fmt.Sprint(use["take_id"]))+"/use", body, http.StatusOK, &r); err != nil {
			return "", nil, nil, err
		}
		maps.Copy(inputs, r.Inputs)
	}
	n := 1
	if c, ok := in["count"].(float64); ok {
		n = int(c)
	}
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
	preset := in.str("preset")
	if preset != "" || n > 1 {
		if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio/workflows/"+url.PathEscape(wid), nil, http.StatusOK, &wf); err != nil {
			return "", nil, nil, err
		}
	}
	if preset != "" {
		var set map[string]any
		names := []string{}
		if wf.Studio != nil {
			set, names = wf.Studio.Presets[preset], slices.Sorted(maps.Keys(wf.Studio.Presets))
		}
		if set == nil {
			return "", nil, nil, fmt.Errorf("preset: %s has no preset %q (it has: %s)", wid, preset, strings.Join(names, ", "))
		}
		maps.Copy(inputs, set)
	}
	if extra, ok := in["inputs"].(map[string]any); ok {
		maps.Copy(inputs, extra)
	}
	runs := []map[string]any{inputs}
	if n > 1 {
		key, first := "", -1.0
		for _, id := range slices.Sorted(maps.Keys(wf.Nodes)) {
			node := wf.Nodes[id]
			for _, p := range wf.NodeSchemas[node.Kind].Params {
				if p.Type != "seed" || key != "" {
					continue
				}
				key = id + "." + p.Name
				v, ok := inputs[key]
				if !ok {
					if v, ok = node.Params[p.Name]; !ok {
						v = p.Default
					}
				}
				if f, ok := v.(float64); ok && f >= 0 {
					first = f
				}
			}
		}
		runs = nil
		for i := range n {
			one := maps.Clone(inputs)
			if key != "" {
				one[key] = -1.0
				if first >= 0 {
					one[key] = first + float64(i)
				}
			}
			runs = append(runs, one)
		}
	}
	return wid, runs, looks, nil
}

// saveWorkflow is save_workflow: a copy (from), a rename (title alone), a graph checked by validate then PUT, or a
// delete at once.
func (s *mcpServer) saveWorkflow(ctx context.Context, in args) (any, error) {
	from, id := in.str("from"), in.str("workflow_id")
	_, hasGraph := in["graph"]
	switch {
	case (from == "") == (id == ""):
		return nil, errors.New("from (a copy) or workflow_id (yours)")
	case in["delete"] == true && (id == "" || in["title"] != nil || hasGraph):
		return nil, errors.New("delete goes alone, with workflow_id")
	case id != "" && in["delete"] == nil && in["title"] == nil && !hasGraph:
		return nil, errors.New("title, graph or delete")
	}
	if in["delete"] == true {
		if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio/workflows/"+url.PathEscape(id), nil, http.StatusNoContent, nil); err != nil {
			return nil, err
		}
		return map[string]string{"deleted": id}, nil
	}
	if !hasGraph {
		if from == "" {
			return s.send(ctx, http.MethodPatch, "/workflows/"+url.PathEscape(id), in.pick("title"), http.StatusOK)
		}
		body := map[string]any{"based_on": from}
		if t := in.str("title"); t != "" {
			body["title"] = t
		}
		return s.send(ctx, http.MethodPost, "/workflows", body, http.StatusCreated)
	}
	// a graph: the source (from) or yours merged and checked first, so a refused graph leaves no copy behind
	var doc map[string]any
	if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio/workflows/"+url.PathEscape(cmp.Or(id, from)), nil, http.StatusOK, &doc); err != nil {
		return nil, err
	}
	put := map[string]any{}
	for _, k := range []string{"title", "family", "env", "nodes", "studio", "version"} {
		if v, ok := doc[k]; ok && v != nil {
			put[k] = v
		}
	}
	if g, ok := in["graph"].(map[string]any); ok {
		maps.Copy(put, g)
	}
	if t := in.str("title"); t != "" {
		put["title"] = t
	} else if from != "" {
		t, _ := doc["title"].(string)
		if r := []rune(t + " copy"); len(r) > 80 {
			t = string(r[:80])
		} else {
			t = string(r)
		}
		put["title"] = t
	}
	check := maps.Clone(put)
	delete(check, "version")
	var v struct {
		CanSave  bool            `json:"can_save"`
		Problems json.RawMessage `json:"problems"`
	}
	if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio/workflows/validate", check, http.StatusOK, &v); err != nil {
		return nil, err
	}
	if !v.CanSave {
		return nil, fmt.Errorf("the graph cannot be saved: %s", v.Problems)
	}
	if from != "" {
		check["based_on"] = from
		return s.send(ctx, http.MethodPost, "/workflows", check, http.StatusCreated)
	}
	return s.send(ctx, http.MethodPut, "/workflows/"+url.PathEscape(id), put, http.StatusOK)
}
