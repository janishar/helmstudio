package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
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
		// API 1.149 (contracts/README.md, Stems): the split run; wait_run gives its takes, the stems in order
		"split_stems": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/takes/"+in.esc("take_id")+"/stems", in.pick("model"), http.StatusAccepted)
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
		"delete_mix": plain(func(ctx context.Context, in args) (any, error) {
			if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+mix(in), nil, http.StatusNoContent, nil); err != nil {
				return nil, err
			}
			return map[string]string{"deleted": in.str("mix_id")}, nil
		}),
	}
}
