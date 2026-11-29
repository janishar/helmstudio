// Integration tests of your own subscription for your own jobs (contracts/README.md "Sessions: named by your own
// subscription", API 1.119): the caller's switches with their Only-you Assistant provider, their sessions named
// through it, their pipeline steps on Auto run on it, and never another account's prompt through it.
package tests

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/gen"
)

// finishAs is finish for a run of owner's.
func (e *env) finishAs(group *micro.NatsJetStreamGroup, owner, sessionID, runID string) []gen.Envelope {
	e.t.Helper()
	e.sent()
	e.emitTo(group, owner, sessionID, runID, "status", 1, map[string]any{"status": "running", "host": "fake"})
	e.emitTo(group, owner, sessionID, runID, "status", 2, map[string]any{"status": "succeeded"})
	_, sent := e.sent()
	return sent
}

func TestPersonalSessionNamesAndPipelineSteps(t *testing.T) {
	e := setup(t)
	e.service.SetRemote(true)
	group := e.namer()
	if err := common.System(context.Background(), e.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(context.Background(), `INSERT INTO providers (name, kind, title, base_url, models, default_model,
			host, memory_gb, owner_id) VALUES ('mine', 'server', 'Your Claude subscription', 'http://127.0.0.1:1/v1',
			'{m,n}', 'm', 'mac', 0.5, $1)`, admin)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	e.call(admin, "PUT", "/v1/studio/admin/providers/ollama", providerServer, 201)
	e.call(admin, "PUT", "/v1/studio/admin/session-names", map[string]any{"mode": "remote", "provider": "ollama"}, 200)
	settings := "/v1/studio/admin/assistant"

	// off by default; true needs your own provider (422); a PUT with it sets them, absent keeps them
	if got := e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "ollama"}, 200); got["name_sessions"] != false ||
		got["run_pipelines"] != false {
		t.Fatal(got)
	}
	if got := e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "ollama", "name_sessions": true}, 422); got["detail"] != "name_sessions needs your own provider as the Assistant's model" {
		t.Fatal(got)
	}
	e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "ollama", "run_pipelines": true}, 422)
	e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "mine", "model": "n", "name_sessions": true,
		"run_pipelines": true}, 200)
	if got := e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "mine", "model": "n"}, 200); got["personal"] != true ||
		got["name_sessions"] != true || got["run_pipelines"] != true {
		t.Fatal(got)
	}
	if got := e.call(admin2, "GET", settings, nil, 200); got["personal"] != false || got["name_sessions"] != false || got["provider"] != "ollama" {
		t.Fatal("another admin keeps the shared one", got)
	}

	// naming: the owner's own subscription; everyone else the shared setting
	naming := func(user string) map[string]any {
		return e.call(user, "GET", "/v1/studio/sessions", nil, 200)["naming"].(map[string]any)
	}
	if got := naming(admin); got["personal"] != true || got["mode"] != "remote" || got["named_by"] != "your Claude subscription" ||
		got["remote"] != true {
		t.Fatal(got)
	}
	if got := naming(userA); got["personal"] != false || got["named_by"] != "ollama" {
		t.Fatal(got)
	}
	ask := func(user string) message.Name {
		t.Helper()
		sessionID := e.call(user, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
		run := e.call(user, "POST", "/v1/studio/sessions/"+sessionID+"/runs", map[string]any{"workflow_id": "echo",
			"inputs": map[string]any{"prompt.text": "a red fox"}}, 202)["id"].(string)
		asked := e.typed(e.finishAs(group, user, sessionID, run), "cmd.pipeline.name")
		if len(asked) != 1 || asked[0].OwnerID != user {
			t.Fatal(asked)
		}
		var cmd message.Name
		_ = json.Unmarshal(asked[0].Data, &cmd)
		return cmd
	}
	if cmd := ask(admin); cmd.Mode != "remote" || cmd.NamedBy != "your Claude subscription" || cmd.Provider == nil ||
		cmd.Provider.Name != "mine" || cmd.Provider.Model != "n" {
		t.Fatalf("%+v", cmd)
	}
	// never one user's prompt through another user's provider
	if cmd := ask(userA); cmd.Provider == nil || cmd.Provider.Name != "ollama" || cmd.NamedBy != "ollama" {
		t.Fatalf("%+v", cmd)
	}

	// pipeline steps on Auto: the owner's own; everyone else the Default model (local here)
	rewrite := func(user string) any {
		return e.call(user, "POST", "/v1/studio/pipelines/validate", judgeFree("auto"), 200)["models"].(map[string]any)["rewrite"]
	}
	if got := rewrite(admin); got != "server:mine/n" {
		t.Fatal(got)
	}
	if got := rewrite(userA); got != nil {
		t.Fatal("another account never runs on it", got)
	}
	if got := e.call(admin, "GET", "/v1/studio/model-sources", nil, 200)["auto"].(map[string]any); got["provider"] != "mine" {
		t.Fatal(got)
	}

	// switched off: the shared ones again; a shared pick clears the own choice and both switches
	e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "mine", "name_sessions": false, "run_pipelines": false}, 200)
	if cmd := ask(admin); cmd.Provider == nil || cmd.Provider.Name != "ollama" {
		t.Fatalf("%+v", cmd)
	}
	if got := rewrite(admin); got != nil {
		t.Fatal(got)
	}
	e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "mine", "name_sessions": true}, 200)
	if got := e.call(admin, "PUT", settings, map[string]any{"enabled": true, "provider": "ollama"}, 200); got["name_sessions"] != false ||
		got["personal"] != false {
		t.Fatal(got)
	}
	if got := naming(admin); got["personal"] != false {
		t.Fatal(got)
	}
}
