package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

// helm mcp's Mixer tools (API 1.148, plan 64 phase 2; contracts/README.md, Mixer): the mix routes as the signed-in
// user. No card over MCP: edit_mix, restore_mix and delete_mix apply at once (destructiveHint: the client asks).
func (s *mcpServer) mixerHandlers() map[string]toolFunc {
	mix := func(in args) string { return "/mixer/mixes/" + in.esc("mix_id") }
	edit := func(dry bool) toolFunc {
		return plain(func(ctx context.Context, in args) (any, error) {
			body := in.pick("base_revision", "ops")
			body["dry_run"] = dry
			var r struct {
				Revision int             `json:"revision"`
				Diff     json.RawMessage `json:"diff"`
				Warnings []string        `json:"warnings"`
				Summary  string          `json:"summary"`
			}
			if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio"+mix(in)+"/edits", body, http.StatusOK, &r); err != nil {
				return nil, err
			}
			return map[string]any{"revision": r.Revision, "diff": r.Diff, "warnings": r.Warnings, "summary": r.Summary}, nil
		})
	}
	return map[string]toolFunc{
		// API 1.150 (contracts/README.md, Stems): the split run; wait_run gives its takes, the stems in order
		"split_stems": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/takes/"+in.esc("take_id")+"/stems", in.pick("model"), http.StatusAccepted)
		}),
		// API 1.162 (YuE2 songs; 1.170 ACE Music songs): a take's score, and an edited one rendered (the run; wait_run)
		"get_score": plain(func(ctx context.Context, in args) (any, error) {
			return s.get(ctx, "/takes/"+in.esc("take_id")+"/score")
		}),
		"render_score": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/takes/"+in.esc("take_id")+"/score", in.pick("abc", "plan", "seed"), http.StatusAccepted)
		}),
		"list_mixes": plain(func(ctx context.Context, in args) (any, error) {
			if q := in.str("q"); q != "" {
				return s.get(ctx, "/mixer/mixes?q="+url.QueryEscape(q))
			}
			return s.get(ctx, "/mixer/mixes")
		}),
		"create_mix": plain(func(ctx context.Context, in args) (any, error) {
			var m struct {
				ID       string `json:"id"`
				Name     string `json:"name"`
				Revision int    `json:"revision"`
			}
			if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio/mixer/mixes", in.pick("name", "takes"), http.StatusCreated, &m); err != nil {
				return nil, err
			}
			return map[string]any{"mix_id": m.ID, "name": m.Name, "revision": m.Revision}, nil
		}),
		"show_mix": plain(func(ctx context.Context, in args) (any, error) {
			raw, err := s.get(ctx, mix(in))
			if err != nil {
				return nil, err
			}
			return map[string]any{"mix": raw}, nil
		}),
		"try_mix_edit": edit(true),
		"edit_mix":     edit(false),
		"mix_revisions": plain(func(ctx context.Context, in args) (any, error) {
			q := url.Values{"limit": {"10"}}
			for _, k := range []string{"before", "limit"} {
				if v, ok := in[k]; ok {
					q.Set(k, fmt.Sprint(v))
				}
			}
			return s.get(ctx, mix(in)+"/revisions?"+q.Encode())
		}),
		"restore_mix": plain(func(ctx context.Context, in args) (any, error) {
			var m struct {
				Revision int `json:"revision"`
			}
			if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio"+mix(in)+"/restore", in.pick("revision", "to"), http.StatusOK, &m); err != nil {
				return nil, err
			}
			return map[string]any{"revision": m.Revision}, nil
		}),
		// API 1.149: renders are media jobs; absent revision is the current one; render_mix's out waits and saves
		"render_mix": plain(func(ctx context.Context, in args) (any, error) {
			out, err := in.localPath("out")
			if err != nil {
				return nil, err
			}
			raw, err := s.renderMix(ctx, in, in.pick("mode", "lufs"))
			// API 1.154: mix and takes wait for take_id / take_ids (Send to Magic: edit_board adds them next)
			if mode := in.str("mode"); err != nil || out == "" && mode != "takes" && mode != "mix" {
				return map[string]any{"job": raw}, err
			}
			return s.waitMix(ctx, raw, out)
		}),
		"send_mix_to_timeline": plain(func(ctx context.Context, in args) (any, error) {
			body := in.pick("name")
			body["mode"] = "send"
			raw, err := s.renderMix(ctx, in, body)
			return map[string]any{"job": raw}, err
		}),
		// API 1.155 (plan 66): no card over MCP; count is the body's takes; wait polls the mix until it is placed; API
		// 1.156: track (new_part, Lego); 1.162: plan (YuE2 Cover)
		"regenerate_part": plain(func(ctx context.Context, in args) (any, error) {
			body := in.pick("revision", "clips", "mode", "from", "to", "text", "keep", "via", "variant", "track", "plan")
			if n, ok := in["count"]; ok {
				body["takes"] = n
			}
			var m struct {
				Revision int `json:"revision"`
			}
			if rev, ok := body["revision"]; ok {
				body["base_revision"] = rev
			} else if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio"+mix(in), nil, http.StatusOK, &m); err != nil {
				return nil, err
			} else {
				body["base_revision"] = m.Revision
			}
			delete(body, "revision")
			var g struct {
				ID string `json:"id"`
			}
			raw, err := s.send(ctx, http.MethodPost, mix(in)+"/regenerate", body, http.StatusAccepted)
			if err != nil || json.Unmarshal(raw, &g) != nil || in["wait"] != true {
				return map[string]any{"regen": raw}, err
			}
			return s.waitRegen(ctx, mix(in), g.ID, raw)
		}),
		"mix_frame": plain(func(ctx context.Context, in args) (any, error) {
			at, _ := in["at"].(float64)
			return s.get(ctx, mix(in)+"/frame?at="+strconv.FormatFloat(at, 'f', -1, 64))
		}),
		"rename_mix": plain(func(ctx context.Context, in args) (any, error) { // alpha.13 row 7
			var m struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			}
			if err := s.c.callCtx(ctx, http.MethodPatch, "/v1/studio"+mix(in), in.pick("name"), http.StatusOK, &m); err != nil {
				return nil, err
			}
			return map[string]any{"mix_id": m.ID, "name": m.Name}, nil
		}),
		"delete_mix": plain(func(ctx context.Context, in args) (any, error) {
			if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+mix(in), nil, http.StatusNoContent, nil); err != nil {
				return nil, err
			}
			return map[string]string{"deleted": in.str("mix_id")}, nil
		}),
	}
}

// renderMix posts a render of the mix (body's mode), at the given revision or the current one; the job.
func (s *mcpServer) renderMix(ctx context.Context, in args, body map[string]any) (json.RawMessage, error) {
	path := "/mixer/mixes/" + in.esc("mix_id")
	if rev, ok := in["revision"]; ok {
		body["revision"] = rev
	} else {
		var m struct {
			Revision int `json:"revision"`
		}
		if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio"+path, nil, http.StatusOK, &m); err != nil {
			return nil, err
		}
		body["revision"] = m.Revision
	}
	return s.send(ctx, http.MethodPost, path+"/render", body, http.StatusAccepted)
}

// waitMix polls a render until it ends (at most waitMax) and saves its file to out: a mix or master's take, the
// stems' ZIP. Still running: the job as it is.
func (s *mcpServer) waitMix(ctx context.Context, raw json.RawMessage, out string) (any, error) {
	tool := ctx
	ctx, cancel := context.WithTimeout(ctx, waitMax)
	defer cancel()
	for {
		var j struct {
			mediaJob
			URL *string `json:"url"`
		}
		if err := json.Unmarshal(raw, &j); err != nil {
			return nil, err
		}
		switch {
		case j.Status == "succeeded" && out == "": // takes (API 1.154): its take_ids, nothing to save
			return map[string]any{"job": raw}, nil
		case j.Status == "succeeded" && j.URL != nil:
			link, err := s.c.fileLink(*j.URL)
			if err == nil {
				err = fetch(tool, s.c.hc(), link, out)
			}
			return map[string]any{"job": raw, "saved": out}, err
		case j.Status == "succeeded" && j.TakeID != nil:
			saved, err := s.c.saveExport(tool, mediaJob{TakeID: j.TakeID}, out, io.Discard)
			return map[string]any{"job": raw, "saved": saved}, err
		case j.Status == "succeeded", j.Status == "failed", j.Status == "cancelled":
			return map[string]any{"job": raw}, nil
		}
		select {
		case <-ctx.Done():
			return map[string]any{"job": raw}, nil
		case <-time.After(pollEvery):
		}
		var err error
		if raw, err = s.get(tool, "/media-jobs/"+url.PathEscape(j.ID)); err != nil {
			return nil, err
		}
	}
}

// waitRegen polls the mix until regenerate id leaves its regens (placed: the mix's revision) or fails (its error),
// at most waitMax; then the regen as last seen.
func (s *mcpServer) waitRegen(ctx context.Context, path, id string, last json.RawMessage) (any, error) {
	ctx, cancel := context.WithTimeout(ctx, waitMax)
	defer cancel()
	for {
		select {
		case <-ctx.Done():
			return map[string]any{"regen": last}, nil
		case <-time.After(pollEvery):
		}
		var m struct {
			Revision int               `json:"revision"`
			Regens   []json.RawMessage `json:"regens"`
		}
		if err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio"+path, nil, http.StatusOK, &m); err != nil {
			return nil, err
		}
		found := false
		for _, r := range m.Regens {
			var g struct {
				ID    string  `json:"id"`
				State string  `json:"state"`
				Error *string `json:"error"`
			}
			if json.Unmarshal(r, &g) == nil && g.ID == id {
				found, last = true, r
				if g.State == "failed" && g.Error != nil {
					return nil, fmt.Errorf("regenerate failed: %s", *g.Error)
				}
			}
		}
		if !found {
			return map[string]any{"regen": last, "revision": m.Revision}, nil
		}
	}
}
