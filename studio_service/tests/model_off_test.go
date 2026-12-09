// Integration test of Models: off (API 1.161, plan 70): the caller's switch (PUT 404 for a model no host publishes,
// DELETE always 204), row-level security, the hidden lists, the 409 in runnable and batch Again, the model guide's 409
// and the unload sent on off.
package tests

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

func TestModelOff(t *testing.T) {
	e := setup(t)
	var mu sync.Mutex
	var asked []string
	d := studio.NewDispatcher(e.pool, e.registry, nil, nil)
	d.Unload = func(_ context.Context, subject string, body []byte) ([]byte, error) {
		mu.Lock()
		defer mu.Unlock()
		asked = append(asked, subject+" "+string(body))
		return []byte(`{"unloaded_gb": 1, "freed": [], "resident": []}`), nil
	}
	e.service.SetDispatcher(d)
	// echo's transformer resident on the fake host, with another model's entry (never named)
	value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "fake", "env": "fake", "state": "idle", "run_id": nil,
		"updated_at": time.Now().UTC(), "published_by": "test", "resident": []map[string]any{
			{"component": "transformer", "model": "echo", "variant": "tiny", "precision": "bf16", "gb": 1, "pinned": true},
			{"component": "vae", "model": "other", "variant": "base", "precision": "bf16", "gb": 1, "pinned": false}}})
	if err := e.registry.SetHost("fake.fake", value); err != nil {
		t.Fatal(err)
	}
	batch := e.submit(userA, lines("a fox"))["id"].(string)
	e.exec(`UPDATE batches SET status = 'done' WHERE id = $1`, batch)

	e.call(userA, "PUT", "/v1/studio/models/nope/off", nil, 404)
	e.call(userA, "DELETE", "/v1/studio/models/nope/off", nil, 204) // unpublished: still 204
	e.call(userA, "PUT", "/v1/studio/models/echo/off", nil, 204)
	d.Settle()
	mu.Lock()
	if len(asked) != 1 || asked[0] != `runner.unload.fake.fake {"for_env":"fake","components":[{"component":"transformer","model":"echo","variant":"tiny","precision":"bf16"}],"by":"admin"}` {
		t.Fatal(asked)
	}
	mu.Unlock()
	e.call(userA, "PUT", "/v1/studio/models/echo/off", nil, 204) // idempotent: already off, no second unload
	d.Settle()
	mu.Lock()
	if len(asked) != 1 {
		t.Fatal(asked)
	}
	mu.Unlock()

	offOf := func(user string) any {
		for _, m := range e.call(user, "GET", "/v1/studio/models", nil, 200)["models"].([]any) {
			if m.(map[string]any)["id"] == "echo" {
				return m.(map[string]any)["off"]
			}
		}
		return nil
	}
	if offOf(userA) != true || offOf(userB) != false {
		t.Fatal("off per user")
	}
	// row-level security: B sees no row of A's
	var seen int
	if err := common.WithUser(context.Background(), e.pool, userB, func(tx pgx.Tx) error {
		return tx.QueryRow(context.Background(), `SELECT count(*) FROM model_off`).Scan(&seen)
	}); err != nil || seen != 0 {
		t.Fatal(seen, err)
	}

	ids := func(user, query string) []string {
		var out []string
		for _, w := range e.call(user, "GET", "/v1/studio/workflows"+query, nil, 200)["workflows"].([]any) {
			w := w.(map[string]any)
			out = append(out, w["id"].(string)+map[bool]string{true: "(off)"}[w["off"] == true])
		}
		return out
	}
	if got := ids(userA, ""); slices.ContainsFunc(got, func(id string) bool { return strings.HasPrefix(id, "echo") }) {
		t.Fatal(got)
	}
	if got := ids(userA, "?off=include"); !slices.Contains(got, "echo(off)") {
		t.Fatal(got)
	}
	if got := ids(userB, ""); !slices.Contains(got, "echo") {
		t.Fatal(got)
	}
	e.call(userA, "GET", "/v1/studio/workflows?off=yes", nil, 422)
	if got := e.call(userA, "GET", "/v1/studio/workflows/echo", nil, 200); got["off"] != true {
		t.Fatal(got["off"])
	}
	for _, k := range e.call(userA, "GET", "/v1/studio/magic/kinds", nil, 200)["kinds"].([]any) {
		models, _ := k.(map[string]any)["models"].([]any)
		if slices.ContainsFunc(models, func(m any) bool { return m.(map[string]any)["family"] == "echo" }) {
			t.Fatal("magic kinds keep an off model", k)
		}
	}

	// refused: a run (runnable), a batch, batch Again, the model guide
	session := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	run := map[string]any{"workflow_id": "echo", "inputs": map[string]any{"prompt.text": "a fox"}}
	if got := e.call(userA, "POST", "/v1/studio/sessions/"+session+"/runs", run, 409); got["detail"] != "Echo (fake) is off" {
		t.Fatal(got)
	}
	e.call(userA, "POST", "/v1/studio/batches", lines("a fox"), 409)
	if got := e.call(userA, "POST", "/v1/studio/batches/"+batch+"/again", map[string]any{"decisions": "again"}, 409); got["detail"] != "Echo (fake) is off" {
		t.Fatal(got)
	}
	e.call(userA, "GET", "/v1/studio/model-guides/echo", nil, 409)
	sessionB := e.call(userB, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	e.call(userB, "POST", "/v1/studio/sessions/"+sessionB+"/runs", run, 202) // another user: on

	e.call(userA, "DELETE", "/v1/studio/models/echo/off", nil, 204)
	if offOf(userA) != false {
		t.Fatal("still off")
	}
	e.call(userA, "POST", "/v1/studio/sessions/"+session+"/runs", run, 202)

	// the Assistant's edit_model (no card): off, then on, the model with off
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	for i, set := range []map[string]any{{"off": true}, {"off": nil}} {
		raw, _ := json.Marshal(map[string]any{"model": "echo", "set": set})
		reply := e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: thread + ":1:" + string(rune('1'+i)), Tool: "edit_model", Args: raw})
		if m, _ := reply.Result.(map[string]any); reply.Code != "" || reply.Preview != nil || m["id"] != "echo" || m["off"] != (set["off"] == true) {
			t.Fatal(reply)
		}
		if offOf(userA) != (set["off"] == true) {
			t.Fatal("edit_model did not switch")
		}
	}
}
