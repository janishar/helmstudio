package main

import (
	"context"
	"fmt"
	"net/http"
)

// helm mcp's manage_hosts (API 1.173, plan 83): add a machine (its one-time join command), rename, remove. No card over
// MCP: it applies at once (destructiveHint: the client asks).
func (s *mcpServer) hostsHandlers() map[string]toolFunc {
	return map[string]toolFunc{
		"manage_hosts": plain(func(ctx context.Context, in args) (any, error) {
			path := "/admin/hosts"
			switch in.str("action") {
			case "add":
				return s.send(ctx, http.MethodPost, path, in.pick("name", "label", "machine", "link", "ssh"), http.StatusCreated)
			case "rename":
				return s.send(ctx, http.MethodPatch, path+"/"+in.esc("name"), map[string]any{"label": in["label"]}, http.StatusOK)
			case "remove":
				if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+path+"/"+in.esc("name"), nil, http.StatusNoContent, nil); err != nil {
					return nil, err
				}
				return map[string]string{"removed": in.str("name")}, nil
			}
			return nil, fmt.Errorf("action: add, rename or remove")
		}),
	}
}
