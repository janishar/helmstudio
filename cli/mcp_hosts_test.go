package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// ponytail: ssh is given: the catalog's `default: 22` on ssh.port makes the SDK add an empty ssh (no target) when absent, so every call fails validation without one; fix in the contract.
// manage_hosts over helm mcp (API 1.173): add answers the command, rename the label, remove {removed}.
func TestMCPManageHosts(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	ssh := map[string]any{"target": "me@10.0.0.2"}
	var got []string
	record := func(status int, answer string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			got = append(got, fmt.Sprintf("%s %s %v", r.Method, r.URL.Path, b))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	f.extra["POST /v1/studio/admin/hosts"] = record(201, `{"host":{"host":"gpu2"},"command":"git clone x && .tools/join-host hj_x","stack_command":null,"expires_at":"2026-12-15T10:00:00Z"}`)
	f.extra["PATCH /v1/studio/admin/hosts/gpu2"] = record(200, `{"host":"gpu2","label":"Desk"}`)
	f.extra["DELETE /v1/studio/admin/hosts/gpu2"] = record(204, ``)
	outs := map[string]map[string]any{}
	for _, in := range []map[string]any{
		{"action": "add", "name": "gpu2", "machine": "nvidia", "link": "tunnel", "ssh": ssh},
		{"action": "rename", "name": "gpu2", "label": "Desk", "ssh": ssh},
		{"action": "remove", "name": "gpu2", "ssh": ssh},
	} {
		res, out := call(t, cs, "manage_hosts", in)
		if res.IsError {
			t.Fatalf("%v: %s", in["action"], text(res))
		}
		outs[in["action"].(string)] = out
	}
	want := "POST /v1/studio/admin/hosts map[link:tunnel machine:nvidia name:gpu2 ssh:map[port:22 target:me@10.0.0.2]]\nPATCH /v1/studio/admin/hosts/gpu2 map[label:Desk]\nDELETE /v1/studio/admin/hosts/gpu2 map[]"
	if strings.Join(got, "\n") != want {
		t.Fatalf("calls:\n%s", strings.Join(got, "\n"))
	}
	if !strings.HasPrefix(outs["add"]["command"].(string), "git clone") || outs["rename"]["label"] != "Desk" || outs["remove"]["removed"] != "gpu2" {
		t.Errorf("outs: %v", outs)
	}
}
