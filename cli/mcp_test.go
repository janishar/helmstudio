package main

import (
	"bytes"
	"cmp"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestCatalogCopyIsCurrent(t *testing.T) {
	want, err := os.ReadFile("../contracts/tools/catalog.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(toolCatalogJSON, want) {
		t.Fatal("make gen: gen/catalog.json differs from contracts/tools/catalog.json")
	}
}

// mcpSession logs in to the fake API and connects an MCP client to helm mcp's server in memory. progress gets every
// progress message the server sends.
func mcpSession(t *testing.T, outcome string) (*fakeAPI, *mcp.ClientSession, *[]string) {
	f, _ := setup(t, outcome)
	f.extra = map[string]http.HandlerFunc{}
	c, err := loggedIn()
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := newMCPServer(c).Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	progress := &[]string{}
	cl := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, &mcp.ClientOptions{
		ProgressNotificationHandler: func(_ context.Context, r *mcp.ProgressNotificationClientRequest) {
			mu.Lock()
			*progress = append(*progress, r.Params.Message)
			mu.Unlock()
		},
	})
	cs, err := cl.Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cs.Close() })
	return f, cs, progress
}

func call(t *testing.T, cs *mcp.ClientSession, name string, in map[string]any) (*mcp.CallToolResult, map[string]any) {
	t.Helper()
	p := &mcp.CallToolParams{Name: name, Arguments: in}
	p.SetProgressToken("p1")
	res, err := cs.CallTool(context.Background(), p)
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	var out map[string]any
	if !res.IsError {
		b, _ := json.Marshal(res.StructuredContent)
		_ = json.Unmarshal(b, &out)
	}
	return res, out
}

func text(res *mcp.CallToolResult) string {
	var s []string
	for _, c := range res.Content {
		if tc, ok := c.(*mcp.TextContent); ok {
			s = append(s, tc.Text)
		}
	}
	return strings.Join(s, "\n")
}

func TestMCPToolsAreTheCatalogs(t *testing.T) {
	_, cs, _ := mcpSession(t, "")
	res, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	cat := mcpCatalog()
	got := map[string]*mcp.Tool{}
	for _, tl := range res.Tools {
		got[tl.Name] = tl
	}
	for name, ct := range cat {
		tl, ok := got[name]
		if ok != slices.Contains(ct.Surfaces, "mcp") {
			t.Errorf("%s: registered %v, surfaces %v", name, ok, ct.Surfaces)
			continue
		}
		if !ok {
			continue
		}
		var want, have any
		_ = json.Unmarshal(ct.Input, &want)
		b, _ := json.Marshal(tl.InputSchema)
		_ = json.Unmarshal(b, &have)
		if fmt.Sprint(want) != fmt.Sprint(have) {
			t.Errorf("%s: input schema %v, catalog %v", name, have, want)
		}
		if desc := cmp.Or(ct.MCPDesc, ct.Description); tl.Description != desc || strings.Contains(desc, "card") && !strings.Contains(desc, "No card over MCP") {
			t.Errorf("%s: description %q", name, tl.Description)
		}
		a := tl.Annotations
		destructive := a.DestructiveHint != nil && *a.DestructiveHint
		if a.ReadOnlyHint != ct.ReadOnly || (!ct.ReadOnly && a.DestructiveHint == nil) || destructive != ct.Destructive {
			t.Errorf("%s: annotations %+v, catalog read_only %v destructive %v", name, a, ct.ReadOnly, ct.Destructive)
		}
	}
	for _, name := range []string{"delete_take", "delete_run", "delete_session", "edit_timeline", "restore_timeline", "edit_board", "restore_board", "stop_batch", "delete_timeline", "edit_library_item", "save_workflow", "edit_lora", "clear_caches", "manage_hosts"} {
		if a := got[name].Annotations; a.ReadOnlyHint || !*a.DestructiveHint {
			t.Errorf("%s: not destructive: %+v", name, a)
		}
	}
	for _, name := range []string{"try_timeline_edit", "timeline_frame", "timeline_revisions", "show_timeline"} { // API 1.49: never asks
		if a := got[name].Annotations; !a.ReadOnlyHint {
			t.Errorf("%s: not read-only: %+v", name, a)
		}
	}
}

func TestMCPRunWaitAndTake(t *testing.T) {
	f, cs, progress := mcpSession(t, "succeeded")
	f.positions = []int{1} // the first GET of r1 is still queued, so wait_run follows the stream
	_, out := call(t, cs, "run_workflow", map[string]any{"workflow_id": "echo", "inputs": map[string]any{"prompt.text": "a fox", "echo.steps": 2}})
	if out["id"] != "r1" || f.workflowID != "echo" || fmt.Sprint(f.inputs) != "map[echo.steps:2 prompt.text:a fox]" {
		t.Fatalf("run %v inputs %v", out, f.inputs)
	}
	dir := t.TempDir()
	res, out := call(t, cs, "wait_run", map[string]any{"run_id": "r1", "out_dir": dir})
	run, _ := out["run"].(map[string]any)
	if res.IsError || out["still_running"] != false || run["status"] != "succeeded" {
		t.Fatalf("wait_run %v %s", out, text(res))
	}
	if b, err := os.ReadFile(filepath.Join(dir, "r1_0.png")); err != nil || !bytes.Equal(b, png) || fmt.Sprint(out["saved"]) != fmt.Sprintf("[%s]", filepath.Join(dir, "r1_0.png")) {
		t.Fatalf("saved %v: %v", out["saved"], err)
	}
	if want := []string{"running on fake", "echo 1/2", "succeeded (seed 7)"}; !slices.ContainsFunc(*progress, func(s string) bool { return s == want[1] }) ||
		!slices.Contains(*progress, want[0]) || !slices.Contains(*progress, want[2]) {
		t.Fatalf("progress %q", *progress)
	}

	take := `{"id":"t9","kind":"image","thumb_url":"/files/u/o1/runs/r1/0.png?exp=1&sig=ok"}`
	f.extra["GET /v1/studio/takes/t9"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, take) }
	f.extra["GET /v1/studio/takes/t9/uses"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"uses":[]}`) }
	f.extra["GET /v1/studio/takes/t9/decisions"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"decisions":[]}`) }
	res, out = call(t, cs, "get_take", map[string]any{"take_id": "t9"})
	if res.IsError || len(res.Content) != 2 {
		t.Fatalf("get_take %s", text(res))
	}
	if img, ok := res.Content[1].(*mcp.ImageContent); !ok || img.MIMEType != "image/png" || !bytes.Equal(img.Data, png) {
		t.Fatalf("get_take image %#v", res.Content[1])
	}
	if tk, _ := out["take"].(map[string]any); tk["id"] != "t9" {
		t.Fatalf("get_take %v", out)
	}
	// API 1.104: a video with facts shows its frame grid, not its thumbnail; the facts are in the take
	video := `{"id":"t8","kind":"video","thumb_url":"/files/none.webp","facts":{"seconds":2,"abrupt":true,"grid_url":"/files/u/o1/runs/r1/0.png?exp=1&sig=ok","at":[0.1]}}`
	f.extra["GET /v1/studio/takes/t8"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, video) }
	f.extra["GET /v1/studio/takes/t8/uses"] = f.extra["GET /v1/studio/takes/t9/uses"]
	f.extra["GET /v1/studio/takes/t8/decisions"] = f.extra["GET /v1/studio/takes/t9/decisions"]
	res, out = call(t, cs, "get_take", map[string]any{"take_id": "t8"})
	if img, ok := res.Content[1].(*mcp.ImageContent); res.IsError || !ok || !bytes.Equal(img.Data, png) ||
		out["take"].(map[string]any)["facts"].(map[string]any)["abrupt"] != true {
		t.Fatalf("get_take grid %s", text(res))
	}

	r, err := cs.ReadResource(context.Background(), &mcp.ReadResourceParams{URI: "helm://take/t9"})
	if err != nil || len(r.Contents) != 2 || r.Contents[0].Text != take || r.Contents[1].MIMEType != "image/png" {
		t.Fatalf("resource %v %v", r, err)
	}
	if _, err := cs.ReadResource(context.Background(), &mcp.ReadResourceParams{URI: "helm://workflow/echo"}); err != nil {
		t.Fatal(err)
	}
}

// API 1.79: search_takes takes a sound class as its kind (the catalog's enum) and sends it as is.
func TestMCPSearchTakesByClass(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var got string
	f.extra["GET /v1/studio/takes"] = func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.Query().Get("kind")
		fmt.Fprint(w, `{"takes":[],"next_cursor":null}`)
	}
	if res, _ := call(t, cs, "search_takes", map[string]any{"kind": "music"}); res.IsError || got != "music" {
		t.Fatalf("search_takes %s, kind %q", text(res), got)
	}
	if res, _ := call(t, cs, "search_takes", map[string]any{"kind": "song"}); !res.IsError {
		t.Fatal("a kind outside the catalog's enum was sent")
	}
	// API 1.126: list_places sends kind and q; search_takes sends place
	var places url.Values
	f.extra["GET /v1/studio/takes/places"] = func(w http.ResponseWriter, r *http.Request) {
		places = r.URL.Query()
		fmt.Fprint(w, `{"places":[]}`)
	}
	if res, _ := call(t, cs, "list_places", map[string]any{"kind": "magic", "q": "toy"}); res.IsError ||
		places.Get("kind") != "magic" || places.Get("q") != "toy" {
		t.Fatalf("list_places %s, %v", text(res), places)
	}
	place := "aaaaaaaa-0000-4000-8000-000000000000"
	f.extra["GET /v1/studio/takes"] = func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.Query().Get("place")
		fmt.Fprint(w, `{"takes":[],"next_cursor":null}`)
	}
	if res, _ := call(t, cs, "search_takes", map[string]any{"place": place}); res.IsError || got != place {
		t.Fatalf("search_takes %s, place %q", text(res), got)
	}
	// API 1.172: group session is sent as is; the answer's groups come back
	f.extra["GET /v1/studio/takes"] = func(w http.ResponseWriter, r *http.Request) {
		got = r.URL.Query().Get("group")
		fmt.Fprint(w, `{"takes":[],"next_cursor":null,"groups":[{"session_id":null,"title":"","place":null,"count":2}]}`)
	}
	if res, _ := call(t, cs, "search_takes", map[string]any{"group": "session"}); res.IsError || got != "session" ||
		!strings.Contains(text(res), `"groups"`) {
		t.Fatalf("search_takes %s, group %q", text(res), got)
	}
	line := take{ID: "t1", Kind: "audio", Source: "create", Sound: "music", CreatedAt: "now", Title: "a song"}.line()
	if !strings.Contains(line, " music create ") {
		t.Fatal(line)
	}
}

func TestMCPErrorsAreTheDetail(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	f.extra["GET /v1/studio/takes/aaaaaaaa-0000-4000-8000-000000000000"] = func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, `{"detail":"take not found"}`, 404)
	}
	res, _ := call(t, cs, "get_take", map[string]any{"take_id": "aaaaaaaa-0000-4000-8000-000000000000"})
	if !res.IsError || !strings.Contains(text(res), "take not found") {
		t.Fatalf("got %v %q", res.IsError, text(res))
	}
	res, _ = call(t, cs, "get_take", map[string]any{"nope": 1}) // checked against the catalog schema first
	if !res.IsError || !strings.Contains(text(res), `"nope"`) {
		t.Fatalf("schema: %v %q", res.IsError, text(res))
	}
	f.extra["GET /v1/studio/takes/gone"] = func(w http.ResponseWriter, _ *http.Request) { http.Error(w, `{"detail":"not found"}`, 404) }
	if _, err := cs.ReadResource(context.Background(), &mcp.ReadResourceParams{URI: "helm://take/gone"}); err == nil {
		t.Fatal("a missing take's resource read succeeded")
	}
}

func TestMCPQueueCap(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var mu sync.Mutex
	n, status := 0, map[string]string{}
	f.extra["POST /v1/studio/sessions/s1/runs"] = func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		n++
		id := fmt.Sprintf("q%d", n)
		status[id] = "queued"
		w.WriteHeader(202)
		fmt.Fprintf(w, `{"id":%q,"status":"queued","outputs":[]}`, id)
	}
	for i := 1; i <= maxQueued+1; i++ {
		id := fmt.Sprintf("q%d", i)
		f.extra["GET /v1/studio/runs/"+id] = func(w http.ResponseWriter, _ *http.Request) {
			mu.Lock()
			defer mu.Unlock()
			fmt.Fprintf(w, `{"id":%q,"status":%q,"outputs":[]}`, id, status[id])
		}
	}
	for range maxQueued {
		if res, _ := call(t, cs, "run_workflow", map[string]any{"workflow_id": "echo"}); res.IsError {
			t.Fatal(text(res))
		}
	}
	res, _ := call(t, cs, "run_workflow", map[string]any{"workflow_id": "echo"})
	if !res.IsError || !strings.Contains(text(res), "at most 4") || n != maxQueued {
		t.Fatalf("5th run: %v %q (%d sent)", res.IsError, text(res), n)
	}
	mu.Lock()
	status["q2"] = "succeeded"
	mu.Unlock()
	if res, _ := call(t, cs, "run_workflow", map[string]any{"workflow_id": "echo"}); res.IsError {
		t.Fatalf("after one ended: %s", text(res))
	}
}

func TestMCPWrites(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	var got []string
	record := func(answer string, status int) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			got = append(got, fmt.Sprintf("%s %s %v", r.Method, r.URL.Path, b))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	for _, p := range []string{"DELETE /v1/studio/takes/", "DELETE /v1/studio/runs/", "DELETE /v1/studio/sessions/"} {
		f.extra[p+id] = record("", 204)
	}
	f.extra["GET /v1/studio/batches/"+id+"/review"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"items":[{"row":2,"gate":"keep","candidates":[]}]}`)
	}
	f.extra["PATCH /v1/studio/takes/"+id] = record(`{"id":"`+id+`","starred":true}`, 200)
	f.extra["POST /v1/studio/batches/"+id+"/rows/2/pick"] = record(`{"row":2,"status":"running"}`, 202)
	f.extra["POST /v1/studio/batches/"+id+"/chat"] = record(`{"id":"m1"}`, 202)
	f.extra["POST /v1/studio/timelines"] = record(`{"id":"tl1"}`, 201)
	f.extra["POST /v1/studio/timelines/"+id+"/clips"] = record(`{"id":"tl2"}`, 200)
	f.extra["POST /v1/studio/runs/"+id+"/cancel"] = record(`{"id":"r","status":"cancelled"}`, 202)
	f.extra["POST /v1/studio/timelines/"+id+"/export/plan"] = record(`{"revision":3}`, 200)
	f.extra["POST /v1/studio/timelines/"+id+"/export"] = record(`{"id":"j1","status":"queued"}`, 202)
	f.extra["POST /v1/studio/admin/storage/clear-caches"] = record(`{"hosts":["mac"]}`, 202)
	calls := []struct {
		tool string
		in   map[string]any
	}{
		{"delete_take", map[string]any{"take_id": id}},
		{"edit_take", map[string]any{"take_id": id, "starred": true}},
		{"delete_run", map[string]any{"run_id": id}},
		{"delete_session", map[string]any{"session_id": id}},
		{"pick", map[string]any{"batch_id": id, "row": 2, "take_ids": []string{id}, "note": "sharper"}},
		{"batch_chat", map[string]any{"batch_id": id, "text": "two more rows"}},
		{"add_to_timeline", map[string]any{"take_ids": []string{id}, "name": "cut"}},
		{"add_to_timeline", map[string]any{"timeline_id": id, "take_ids": []string{id}, "track": "A2"}},
		{"cancel_run", map[string]any{"run_id": id}},
		{"export_timeline", map[string]any{"timeline_id": id}},
		{"clear_caches", map[string]any{"host": "mac"}},
	}
	for _, c := range calls {
		if res, _ := call(t, cs, c.tool, c.in); res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
	}
	want := []string{
		"DELETE /v1/studio/takes/" + id + " map[]",
		"PATCH /v1/studio/takes/" + id + " map[starred:true]",
		"DELETE /v1/studio/runs/" + id + " map[]",
		"DELETE /v1/studio/sessions/" + id + " map[]",
		"POST /v1/studio/batches/" + id + "/rows/2/pick map[gate:keep note:sharper take_ids:[" + id + "]]",
		"POST /v1/studio/batches/" + id + "/chat map[text:two more rows]",
		"POST /v1/studio/timelines map[name:cut take_ids:[" + id + "]]",
		"POST /v1/studio/timelines/" + id + "/clips map[take_ids:[" + id + "] track:A2]",
		"POST /v1/studio/runs/" + id + "/cancel map[]",
		"POST /v1/studio/timelines/" + id + "/export/plan map[]",
		"POST /v1/studio/timelines/" + id + "/export map[revision:3]",
		"POST /v1/studio/admin/storage/clear-caches map[host:mac]",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	// alpha.12 row 5 (alpha.13 row 19: edit_take): the take's star as the server answers it
	if res, out := call(t, cs, "edit_take", map[string]any{"take_id": id, "starred": false}); res.IsError || out["take_id"] != id || out["starred"] != true {
		t.Fatalf("edit_take %v %s", out, text(res)) // the server's answer, not the ask
	}
	// API 1.168: delete_take with unused_fills is Delete unused on the original (its answer as the server's)
	f.extra["DELETE /v1/studio/takes/"+id+"/fills"] = func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("unused") != "true" {
			w.WriteHeader(422)
			return
		}
		fmt.Fprint(w, `{"deleted":3,"bytes":1200}`)
	}
	if res, out := call(t, cs, "delete_take", map[string]any{"take_id": id, "unused_fills": true}); res.IsError || out["deleted"] != float64(3) {
		t.Fatalf("delete_take unused_fills %v %s", out, text(res))
	}
	// API 1.174: unused_stretches is Delete unused on a Mixer source
	f.extra["DELETE /v1/studio/takes/"+id+"/stretches"] = func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("unused") != "true" {
			w.WriteHeader(422)
			return
		}
		fmt.Fprint(w, `{"deleted":2,"bytes":800}`)
	}
	if res, out := call(t, cs, "delete_take", map[string]any{"take_id": id, "unused_stretches": true}); res.IsError || out["deleted"] != float64(2) {
		t.Fatalf("delete_take unused_stretches %v %s", out, text(res))
	}
	res, _ := call(t, cs, "pick", map[string]any{"batch_id": id, "row": 5, "reject": true})
	if !res.IsError || !strings.Contains(text(res), "row 5 is not waiting") {
		t.Fatalf("pick row 5: %q", text(res))
	}
}

// Tool calls run concurrently: parallel run_workflow calls still start at most maxQueued runs.
func TestMCPQueueCapUnderParallelCalls(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var mu sync.Mutex
	n := 0
	f.extra["POST /v1/studio/sessions/s1/runs"] = func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(50 * time.Millisecond) // every call checks the cap before any run is counted, without the lock
		mu.Lock()
		n++
		id := fmt.Sprintf("q%d", n)
		mu.Unlock()
		w.WriteHeader(202)
		fmt.Fprintf(w, `{"id":%q,"status":"queued","outputs":[]}`, id)
	}
	for i := 1; i <= maxQueued+2; i++ {
		id := fmt.Sprintf("q%d", i)
		f.extra["GET /v1/studio/runs/"+id] = func(w http.ResponseWriter, _ *http.Request) {
			fmt.Fprintf(w, `{"id":%q,"status":"queued","outputs":[]}`, id)
		}
	}
	var wg sync.WaitGroup
	for range maxQueued + 2 {
		wg.Go(func() {
			_, _ = cs.CallTool(context.Background(), &mcp.CallToolParams{Name: "run_workflow", Arguments: map[string]any{"workflow_id": "echo"}})
		})
	}
	wg.Wait()
	if n != maxQueued {
		t.Fatalf("%d runs started, at most %d", n, maxQueued)
	}
}

func TestMCPLocalPaths(t *testing.T) {
	home, _ := os.UserHomeDir()
	for in, want := range map[string]string{"": "", "~": home, "~/Desktop/a.mp4": filepath.Join(home, "Desktop/a.mp4"), "/tmp/x/../y": "/tmp/y"} {
		if got, err := (args{"p": in}).localPath("p"); err != nil || got != want {
			t.Errorf("%q: %q %v, want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"out", "./out", "~bob/x"} {
		if _, err := (args{"p": in}).localPath("p"); err == nil {
			t.Errorf("%q: a relative path was taken", in)
		}
	}
	_, cs, _ := mcpSession(t, "")
	res, _ := call(t, cs, "wait_run", map[string]any{"run_id": "aaaaaaaa-0000-4000-8000-000000000001", "out_dir": "takes"})
	if !res.IsError || !strings.Contains(text(res), "absolute") {
		t.Fatalf("wait_run relative out_dir: %q", text(res))
	}
}

func TestMCPPickNeverSendsRejectFalse(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	f.extra["GET /v1/studio/batches/"+id+"/review"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"items":[{"row":2,"gate":"keep","candidates":[]}]}`)
	}
	var body map[string]any
	f.extra["POST /v1/studio/batches/"+id+"/rows/2/pick"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(202)
		fmt.Fprint(w, `{"row":2}`)
	}
	if res, _ := call(t, cs, "pick", map[string]any{"batch_id": id, "row": 2, "take_ids": []string{id}, "reject": false}); res.IsError {
		t.Fatal(text(res))
	}
	if _, ok := body["reject"]; ok {
		t.Fatalf("sent %v: the API's reject is const true", body)
	}
}

// batch_status reads the chat only for a batch with a director: the chat is 404 for a plain workflow batch.
func TestMCPBatchStatusChatOnlyWithDirector(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	director := "null"
	f.extra["GET /v1/studio/batches/"+id] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, `{"id":%q,"status":"done","director":%s}`, id, director)
	}
	f.extra["GET /v1/studio/batches/"+id+"/rows"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"rows":[]}`) }
	f.extra["GET /v1/studio/batches/"+id+"/review"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"items":[]}`) }
	res, out := call(t, cs, "batch_status", map[string]any{"batch_id": id})
	if res.IsError || out["batch"] == nil || out["chat"] != nil {
		t.Fatalf("no director: %v %q %v", res.IsError, text(res), out)
	}
	director = `{"state":"idle"}`
	f.extra["GET /v1/studio/batches/"+id+"/chat"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"messages":[]}`) }
	if res, out = call(t, cs, "batch_status", map[string]any{"batch_id": id}); res.IsError || out["chat"] == nil {
		t.Fatalf("with a director: %v %q %v", res.IsError, text(res), out)
	}
}

// API 1.49 (plan 24): the timeline edit tools call the API with X-Helm-Client mcp; timeline_frame answers the image.
func TestMCPTimelineEdits(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	base := "/v1/studio/timelines/" + id
	var got []string
	record := func(answer string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			got = append(got, fmt.Sprintf("%s %s?%s %v %s", r.Method, r.URL.Path, r.URL.RawQuery, b, r.Header.Get("X-Helm-Client")))
			if strings.HasSuffix(r.URL.Path, "/edits") && b["ops"].([]any)[0].(map[string]any)["clip"] == "zz" {
				w.WriteHeader(422)
				fmt.Fprint(w, `{"detail":"ops[0]: unknown clip zz","op_index":0,"code":"unknown_clip","problems":[]}`)
				return
			}
			fmt.Fprint(w, answer)
		}
	}
	f.extra["GET "+base] = record(`{"id":"` + id + `","clips":[]}`)
	f.extra["GET "+base+"/exports"] = record(`{"jobs":[]}`)
	f.extra["POST "+base+"/edits"] = record(`{"revision":5,"diff":{"added":["k9"]}}`)
	f.extra["GET "+base+"/revisions"] = record(`{"revisions":[]}`)
	f.extra["GET "+base+"/revisions/3"] = record(`{"revision":3}`)
	f.extra["POST "+base+"/restore"] = record(`{"revision":6}`)
	f.extra["POST "+base+"/frame"] = record(`{"empty":false,"shown":"first","url":"/files/u/o1/runs/r1/0.png?exp=1&sig=ok"}`) // the fake API's png
	ops := []any{map[string]any{"op": "split", "track": "V1", "at": 1}}
	calls := []struct {
		tool string
		in   map[string]any
	}{
		{"show_timeline", map[string]any{"timeline_id": id}},
		{"try_timeline_edit", map[string]any{"timeline_id": id, "base_revision": 4, "ops": ops}},
		{"edit_timeline", map[string]any{"timeline_id": id, "base_revision": 4, "ops": ops}},
		{"timeline_revisions", map[string]any{"timeline_id": id, "before": 5}},
		{"timeline_revisions", map[string]any{"timeline_id": id, "revision": 3}},
		{"restore_timeline", map[string]any{"timeline_id": id, "revision": 5, "to": 3}},
	}
	for _, c := range calls {
		if res, _ := call(t, cs, c.tool, c.in); res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
	}
	res, out := call(t, cs, "timeline_frame", map[string]any{"timeline_id": id, "at": 0.5})
	images := 0
	for _, c := range res.Content {
		if img, ok := c.(*mcp.ImageContent); ok && img.MIMEType == "image/png" && bytes.Equal(img.Data, png) {
			images++
		}
	}
	if res.IsError || images != 1 || out["shown"] != "first" {
		t.Fatalf("frame: %v %s", out, text(res))
	}
	want := []string{
		"GET " + base + "?view=agent map[] mcp",
		"GET " + base + "/exports? map[] mcp",
		"POST " + base + "/edits? map[base_revision:4 dry_run:true ops:[map[at:1 op:split track:V1]]] mcp",
		"POST " + base + "/edits? map[base_revision:4 dry_run:false ops:[map[at:1 op:split track:V1]]] mcp",
		"GET " + base + "/revisions?before=5&limit=10 map[] mcp",
		"GET " + base + "/revisions/3? map[] mcp",
		"POST " + base + "/restore? map[revision:5 to:3] mcp",
		"POST " + base + "/frame? map[at:0.5] mcp",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	// an op that cannot apply: the API's detail as a tool error
	res, _ = call(t, cs, "try_timeline_edit", map[string]any{"timeline_id": id, "base_revision": 4,
		"ops": []any{map[string]any{"op": "remove", "clip": "zz"}}})
	if !res.IsError || !strings.Contains(text(res), "422: ops[0]: unknown clip zz") {
		t.Fatalf("422: %s", text(res))
	}
	// the catalog refuses fill before any call (not one of the ops)
	res, _ = call(t, cs, "edit_timeline", map[string]any{"timeline_id": id, "base_revision": 4,
		"ops": []any{map[string]any{"op": "fill", "clip": "a", "take_id": id}}})
	if !res.IsError || len(got) != 9 {
		t.Fatalf("fill: %v %s", res.IsError, text(res))
	}
}

// A hung API fails a plain call after apiTimeout, and the MCP client's cancel stops the request at once.
func TestMCPHungAPI(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	gone := make(chan struct{}, 4) // one per request the server saw end
	f.extra["GET /v1/studio/timelines"] = func(_ http.ResponseWriter, r *http.Request) {
		select { // never answers
		case <-r.Context().Done():
		case <-time.After(10 * time.Second):
		}
		gone <- struct{}{}
	}
	defer func(d time.Duration) { apiTimeout = d }(apiTimeout)
	apiTimeout = 200 * time.Millisecond
	start := time.Now()
	res, _ := call(t, cs, "list_timelines", map[string]any{})
	if !res.IsError || time.Since(start) > 5*time.Second {
		t.Fatalf("hung call: error %v after %v", res.IsError, time.Since(start))
	}
	<-gone

	apiTimeout = time.Minute
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	start = time.Now()
	if _, err := cs.CallTool(ctx, &mcp.CallToolParams{Name: "list_timelines", Arguments: map[string]any{}}); err == nil {
		t.Fatal("a cancelled call succeeded")
	}
	select {
	case <-gone:
	case <-time.After(5 * time.Second):
		t.Fatal("the client's cancel did not stop the API request")
	}
	if time.Since(start) > 5*time.Second {
		t.Fatalf("cancel took %v", time.Since(start))
	}
}

// export_timeline's wait running out during a slow job read answers "still running", not the cut read's error.
func TestMCPExportWaitEndsMidRead(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	f.extra["POST /v1/studio/timelines/"+id+"/export/plan"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"revision":3}`)
	}
	f.extra["POST /v1/studio/timelines/"+id+"/export"] = func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"j1","status":"running"}`)
	}
	f.extra["GET /v1/studio/media-jobs/j1"] = func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(300 * time.Millisecond) // answers after the wait ran out
		fmt.Fprint(w, `{"id":"j1","status":"running"}`)
	}
	defer func(w, p time.Duration) { waitMax, pollEvery = w, p }(waitMax, pollEvery)
	waitMax, pollEvery = 150*time.Millisecond, 10*time.Millisecond
	res, out := call(t, cs, "export_timeline", map[string]any{"timeline_id": id, "out": t.TempDir() + "/cut.mp4"})
	if res.IsError || out["job"] == nil || out["saved"] != nil {
		t.Fatalf("export: %s", text(res))
	}
}

// The Magic tools (plan 16 §20.8): the board routes each makes, as mcp; no card, so edit_board applies at once and
// run_blocks plans first, answering the plan with the runs; board_frame reads the agent view.
func TestMCPMagicBoards(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "bbbbbbbb-0000-4000-8000-000000000001"
	base := "/v1/studio/magic/boards/" + id
	var got []string
	record := func(status int, answer string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			_ = json.NewDecoder(r.Body).Decode(&b)
			got = append(got, fmt.Sprintf("%s %s?%s %v %s", r.Method, r.URL.Path, r.URL.RawQuery, b, r.Header.Get("X-Helm-Client")))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	view := `{"id":"` + id + `","revision":4,"target":{"fps":24},"lanes":[{"id":"shots","hidden":false},{"id":"x","hidden":true}],
		"blocks":[{"id":"s1","lane":"shots","name":"Shot 1","kind":"video","at":0,"length":24,"take_id":null,"status":"draft"},
		{"id":"s2","lane":"shots","name":"Shot 2","kind":"video","at":24,"length":24,"take_id":"t2","status":"done"},
		{"id":"h1","lane":"x","name":"Hid","kind":"video","at":0,"length":48,"take_id":null,"status":"draft"}]}`
	f.extra["GET /v1/studio/magic/boards"] = record(200, `{"boards":[]}`)
	f.extra["POST /v1/studio/magic/boards"] = record(201, `{"id":"`+id+`","name":"Fox","revision":1,"doc":{}}`)
	f.extra["GET /v1/studio/magic/kinds"] = record(200, `{"kinds":[{"kind":"video"},{"kind":"image"}],"sheet_layouts":[{"id":"l1","name":"Winged horse"}]}`)
	f.extra["POST "+base+"/assets/a1/views"] = record(202, `{"board":{"revision":7},"started":[{"view":"Front","run_id":"r8"}]}`)
	f.extra["GET "+base] = record(200, view)
	f.extra["POST "+base+"/plan"] = record(200, `{"seconds":12,"ask":true}`)
	f.extra["POST "+base+"/edits"] = record(200, `{"revision":5,"dry_run":false,"board":{"doc":{}},"diff":{"blocks":{"added":["s3"]}},"warnings":[]}`)
	f.extra["GET "+base+"/revisions"] = record(200, `{"revisions":[{"revision":5,"ops_summary":"add_block"}]}`)
	f.extra["POST "+base+"/restore"] = record(200, `{"revision":6}`)
	f.extra["POST "+base+"/run"] = record(202, `{"board":{"revision":6},"started":[{"block":"s1","run_id":"r9"}],"skipped":[]}`)
	f.extra["POST "+base+"/assets/a1/voice/design"] = record(202, `{"revision":6,"voice_id":"v1","started":[{"run_id":"r7"}],"seconds":3}`)
	f.extra["POST "+base+"/assets/a1/voice"] = record(200, `{"voice_id":"v1","revision":7,"summary":"asset"}`)
	f.extra["POST "+base+"/send"] = record(202, `{"plan":{"bakes":1},"send":{"status":"baking"}}`)
	ops := []any{map[string]any{"op": "delete", "ids": []any{"s1"}, "mode": "insert"}}
	outs := map[string]map[string]any{}
	for _, c := range []struct {
		tool string
		in   map[string]any
	}{
		{"list_boards", map[string]any{"q": "fox rain"}},
		{"create_board", map[string]any{"name": "Fox"}},
		{"magic_kinds", map[string]any{"kind": "image"}},
		{"show_board", map[string]any{"board_id": id}},
		{"try_board_edit", map[string]any{"board_id": id, "base_revision": 4, "ops": ops}},
		{"edit_board", map[string]any{"board_id": id, "base_revision": 4, "ops": ops}},
		{"restore_board", map[string]any{"board_id": id, "revision": 5, "to": 4}},
		{"plan_board", map[string]any{"board_id": id}},
		{"run_blocks", map[string]any{"board_id": id, "revision": 6, "lane": "shots"}},
		{"make_views", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "detail": "the clasp", "first": false, "reference": false}},
		// plan 52: a freeform asset's pictures from their own prompts; edit_board takes kind freeform
		{"make_views", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "views": []any{"Main", "Back"},
			"prompts": []any{"a paper dragon, wings spread", "its back"}}},
		{"try_board_edit", map[string]any{"board_id": id, "base_revision": 4, "ops": []any{map[string]any{"op": "asset_add",
			"asset": map[string]any{"id": "drg", "kind": "freeform", "handle": "dragon", "name": "Dragon"}}}}},
		// API 1.128 (plan 57): a sheet in boxes, from a spec or a layout
		{"make_views", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "layout": "wide"}},
		{"make_views", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "spec": map[string]any{"layout": "flying",
			"boxes": []any{map[string]any{"name": "Wings spread", "tags": []any{"main"}, "pose": "wings spread wide",
				"x": 0, "y": 0, "w": 1, "h": 1}}}}},
		// API 1.129: a saved layout by name
		{"make_views", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "saved_layout": "Winged horse"}},
		{"board_frame", map[string]any{"board_id": id, "at": 1.5}},
		{"send_to_timeline", map[string]any{"board_id": id, "revision": 6}},
		{"design_voice", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "design": "low, warm", "line": "Hello there."}},
		{"save_voice", map[string]any{"board_id": id, "revision": 6, "asset": "a1", "take_id": "tt", "consent": true}},
	} {
		res, out := call(t, cs, c.tool, c.in)
		if res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
		outs[c.tool] = out
	}
	want := []string{
		"GET /v1/studio/magic/boards?q=fox+rain map[] mcp",
		"POST /v1/studio/magic/boards? map[name:Fox] mcp",
		"GET /v1/studio/magic/kinds? map[] mcp",
		"GET " + base + "?view=agent map[] mcp",
		"POST " + base + "/plan? map[stale:true] mcp",
		"POST " + base + "/edits? map[base_revision:4 dry_run:true ops:[map[ids:[s1] mode:insert op:delete]]] mcp",
		"POST " + base + "/edits? map[base_revision:4 dry_run:false ops:[map[ids:[s1] mode:insert op:delete]]] mcp",
		"GET " + base + "/revisions?limit=1 map[] mcp",
		"POST " + base + "/restore? map[revision:5 to:4] mcp",
		"POST " + base + "/plan? map[stale:true] mcp",
		"POST " + base + "/plan? map[lane:shots] mcp",
		"POST " + base + "/run? map[lane:shots revision:6] mcp",
		"POST " + base + "/assets/a1/views? map[detail:the clasp first:false reference:false revision:6] mcp",
		"POST " + base + "/assets/a1/views? map[prompts:[a paper dragon, wings spread its back] revision:6 views:[Main Back]] mcp",
		"POST " + base + "/edits? map[base_revision:4 dry_run:true ops:[map[asset:map[handle:dragon id:drg kind:freeform name:Dragon] op:asset_add]]] mcp",
		"POST " + base + "/assets/a1/views? map[layout:wide revision:6] mcp",
		"POST " + base + "/assets/a1/views? map[revision:6 spec:map[boxes:[map[h:1 name:Wings spread pose:wings spread wide tags:[main] w:1 x:0 y:0]] layout:flying]] mcp",
		"POST " + base + "/assets/a1/views? map[revision:6 saved_layout:Winged horse] mcp",
		"GET " + base + "?view=agent map[] mcp",
		"POST " + base + "/send? map[revision:6] mcp",
		"POST " + base + "/assets/a1/voice/design? map[design:low, warm line:Hello there. revision:6] mcp",
		"POST " + base + "/assets/a1/voice? map[consent:true revision:6 take_id:tt] mcp",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if o := outs["create_board"]; o["board_id"] != id || o["revision"] != float64(1) {
		t.Errorf("create: %v", o)
	}
	if l := outs["magic_kinds"]["sheet_layouts"].([]any); len(l) != 1 {
		t.Errorf("sheet layouts: %v", l)
	}
	if k := outs["magic_kinds"]["kinds"].([]any); len(k) != 1 || k[0].(map[string]any)["kind"] != "image" {
		t.Errorf("kinds: %v", k)
	}
	if o := outs["make_views"]; o["revision"] != float64(7) || len(o["started"].([]any)) != 1 || o["seconds"] != nil {
		t.Errorf("views: %v", o)
	}
	if o := outs["try_board_edit"]; o["board"] != nil || o["summary"] != nil || o["revision"] != float64(5) {
		t.Errorf("try: %v", o)
	}
	if o := outs["edit_board"]; o["summary"] != "add_block" {
		t.Errorf("edit: %v", o)
	}
	// another edit landed first: its summary is not this edit's
	f.extra["GET "+base+"/revisions"] = record(200, `{"revisions":[{"revision":9,"ops_summary":"other"}]}`)
	if _, o := call(t, cs, "edit_board", map[string]any{"board_id": id, "base_revision": 4, "ops": ops}); o["summary"] != nil {
		t.Errorf("edit, newer revision: %v", o)
	}
	// API 1.101: a block op's gain_db (an audio block's level) passes the tool's schema and goes as given
	level := []any{map[string]any{"op": "block", "id": "m1", "set": map[string]any{"gain_db": -6}}}
	if res, _ := call(t, cs, "edit_board", map[string]any{"board_id": id, "base_revision": 4, "ops": level}); res.IsError {
		t.Fatalf("edit, gain_db: %s", text(res))
	}
	if !slices.ContainsFunc(got, func(g string) bool { return strings.Contains(g, "set:map[gain_db:-6]") }) {
		t.Errorf("edit, gain_db not sent: %v", got)
	}
	// API 1.127: the look_book op (the board's Look, whole; null clears) passes the tool's schema and goes as given
	look := []any{map[string]any{"op": "look_book", "set": map[string]any{"words": "35 mm, soft grain",
		"palette": []any{map[string]any{"hex": "#c8642e", "name": "rust"}}, "pictures": []any{}}},
		map[string]any{"op": "look_book", "set": nil}}
	if res, _ := call(t, cs, "edit_board", map[string]any{"board_id": id, "base_revision": 4, "ops": look}); res.IsError {
		t.Fatalf("edit, look_book: %s", text(res))
	}
	if !slices.ContainsFunc(got, func(g string) bool { return strings.Contains(g, "op:look_book set:map[palette:[map[hex:#c8642e") }) {
		t.Errorf("edit, look_book not sent: %v", got)
	}
	// API 1.114: blocks and lane read just those blocks whole, with no plan; one not on the board is an error
	got = nil
	_, o := call(t, cs, "show_board", map[string]any{"board_id": id, "blocks": []any{"s2"}, "lane": "x"})
	if b := o["board"].(map[string]any); o["plan"] != nil || b["revision"] != float64(4) || fmt.Sprint(len(b["blocks"].([]any))) != "2" ||
		len(got) != 1 {
		t.Errorf("show_board blocks: %v %v", o, got)
	}
	if res, _ := call(t, cs, "show_board", map[string]any{"board_id": id, "blocks": []any{"zz"}}); !res.IsError ||
		!strings.Contains(text(res), "no block zz") {
		t.Errorf("show_board unknown: %s", text(res))
	}
	// review of alpha.9: an empty blocks list is refused, as studio's show_board refuses it
	if res, _ := call(t, cs, "show_board", map[string]any{"board_id": id, "blocks": []any{}}); !res.IsError ||
		!strings.Contains(text(res), "minItems") && !strings.Contains(text(res), "blocks must name a block") {
		t.Errorf("show_board empty: %s", text(res))
	}
	if o := outs["run_blocks"]; o["revision"] != float64(6) || o["plan"].(map[string]any)["ask"] != true || len(o["started"].([]any)) != 1 || o["seconds"] != float64(12) {
		t.Errorf("run: %v", o)
	}
	shown := outs["board_frame"]["shown"].([]any)
	if s := shown[0].(map[string]any); len(shown) != 1 || s["block"] != "s2" || s["offset_s"] != 0.5 || s["take_id"] != "t2" || outs["board_frame"]["frame"] != float64(36) {
		t.Errorf("frame: %v", outs["board_frame"])
	}
	if o := outs["send_to_timeline"]; o["send"].(map[string]any)["status"] != "baking" {
		t.Errorf("send: %v", o)
	}
}

// cancel_runs (alpha.6; owner, 2026-11-27: "yes build it"): the board read once, each matching run still going asked
// to stop by its own cancel; a run that ended meanwhile (409) is left out; all takes Make views' runs too.
func TestMCPCancelRuns(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "bbbbbbbb-0000-4000-8000-000000000002"
	base := "/v1/studio/magic/boards/" + id
	var asked []string
	f.extra["GET "+base] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"doc":{"blocks":[{"id":"s1","lane":"shots"},{"id":"s2","lane":"shots"},{"id":"f1","lane":"story"}]},
			"runs":[{"block":"s1","run_id":"r1","status":"running"},{"block":"s2","run_id":"r2","status":"queued"},
			{"block":"f1","run_id":"r3","status":"running"},{"block":"s1","run_id":"r4","status":"succeeded"}],
			"asset_runs":[{"asset":"a1","run_id":"r5","status":"queued"}]}`)
	}
	for run, answer := range map[string]string{"r1": "running", "r2": "cancelled", "r3": "", "r5": "cancelled"} {
		f.extra["POST /v1/studio/runs/"+run+"/cancel"] = func(w http.ResponseWriter, r *http.Request) {
			asked = append(asked, run)
			if answer == "" {
				w.WriteHeader(http.StatusConflict)
				fmt.Fprint(w, `{"detail":"This run has already ended."}`)
				return
			}
			w.WriteHeader(http.StatusAccepted)
			fmt.Fprintf(w, `{"id":%q,"status":%q}`, run, answer)
		}
	}
	stopped := func(in map[string]any) string {
		t.Helper()
		res, out := call(t, cs, "cancel_runs", in)
		if res.IsError {
			t.Fatalf("%v: %s", in, text(res))
		}
		var s []string
		for _, x := range out["stopped"].([]any) {
			x := x.(map[string]any)
			s = append(s, fmt.Sprintf("%s:%s:%s", x["block"], x["run_id"], x["status"]))
		}
		return strings.Join(s, " ")
	}
	if got := stopped(map[string]any{"board_id": id, "lane": "shots"}); got != "s1:r1:running s2:r2:cancelled" {
		t.Errorf("lane: %s", got)
	}
	if got := stopped(map[string]any{"board_id": id, "blocks": []any{"f1"}}); got != "" {
		t.Errorf("ended meanwhile: %q", got)
	}
	if got := stopped(map[string]any{"board_id": id, "run_ids": []any{"r2"}}); got != "s2:r2:cancelled" {
		t.Errorf("run_ids: %s", got)
	}
	if got := stopped(map[string]any{"board_id": id, "all": true}); got != "s1:r1:running s2:r2:cancelled a1:r5:cancelled" {
		t.Errorf("all: %s", got)
	}
	if strings.Join(asked, " ") != "r1 r2 r3 r2 r1 r2 r3 r5" {
		t.Errorf("asked: %v", asked)
	}
	for _, in := range []map[string]any{{"board_id": id}, {"board_id": id, "lane": "shots", "all": true}} {
		if res, _ := call(t, cs, "cancel_runs", in); !res.IsError {
			t.Errorf("%v: want an error", in)
		}
	}
}

func TestMCPRevoice(t *testing.T) { // API 1.122: find_speakers waits for the scan; revoice sends the targets
	f, cs, _ := mcpSession(t, "succeeded")
	scanPoll = time.Millisecond
	gets := 0
	f.extra["POST /v1/studio/takes/t7/speakers"] = func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"state":"scanning","take_id":"t7","separator":"htdemucs","max_speakers":0,"run_id":"r1","speakers":[],"others":[],"overlaps":[]}`)
	}
	f.extra["GET /v1/studio/takes/t7/speakers"] = func(w http.ResponseWriter, _ *http.Request) {
		gets++
		fmt.Fprint(w, `{"state":"ready","take_id":"t7","separator":"htdemucs","max_speakers":0,"run_id":"r1","others":[],"overlaps":[],
			"speakers":[{"id":"S1","label":"Speaker 1","spans":[{"start":0,"end":2}],"seconds":2}]}`)
	}
	res, out := call(t, cs, "find_speakers", map[string]any{"take_id": "t7"})
	if res.IsError || out["state"] != "ready" || gets != 1 {
		t.Fatalf("find_speakers %v %s", out, text(res))
	}
	var body map[string]any
	f.extra["POST /v1/studio/takes/t7/revoice"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r2","session_id":"s1","workflow_id":"echo-revoice","status":"queued"}`)
	}
	res, out = call(t, cs, "revoice", map[string]any{"take_id": "t7", "consent": true, "speakers": []any{
		map[string]any{"id": "S1", "take": map[string]any{"take_id": "3f1e2d3c-4b5a-4678-9abc-def012345678", "in": 1}},
		map[string]any{"id": "S2", "keep": true}}})
	if res.IsError || fmt.Sprint(out["started"]) != "[map[run_id:r2]]" ||
		fmt.Sprint(body) != "map[consent:true speakers:[map[id:S1 target:map[in:1 take_id:3f1e2d3c-4b5a-4678-9abc-def012345678]] map[id:S2 target:map[keep:true]]]]" {
		t.Fatalf("revoice %v %s (sent %v)", out, text(res), body)
	}
}

func TestMCPUpscale(t *testing.T) { // API 1.124: plan: true answers the plan; otherwise the run
	f, cs, _ := mcpSession(t, "succeeded")
	var body map[string]any
	f.extra["POST /v1/studio/takes/t7/upscale"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["plan"] == true {
			fmt.Fprint(w, `{"width":1280,"height":736,"model":"3b","tiles":"off","seconds":282}`)
			return
		}
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r2","session_id":"s1","workflow_id":"echo-upscale","status":"queued"}`)
	}
	res, out := call(t, cs, "upscale", map[string]any{"take_id": "t7", "size": "2x", "plan": true})
	if res.IsError || out["width"] != 1280.0 {
		t.Fatalf("plan %v %s", out, text(res))
	}
	res, out = call(t, cs, "upscale", map[string]any{"take_id": "t7", "size": map[string]any{"width": 1280, "height": 736}, "model": "7b"})
	if res.IsError || fmt.Sprint(out["started"]) != "[map[run_id:r2]]" || fmt.Sprint(body) != "map[model:7b size:map[height:736 width:1280]]" {
		t.Fatalf("upscale %v %s (sent %v)", out, text(res), body)
	}
}

func TestMCPUpscaleOnBoard(t *testing.T) { // API 1.124: board posts the shot's upscale (the board run)
	f, cs, _ := mcpSession(t, "succeeded")
	var body map[string]any
	f.extra["POST /v1/studio/magic/boards/b1/blocks/s1/upscale"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"board":{},"started":[{"block":"s1","run_id":"r3"}],"skipped":[]}`)
	}
	res, out := call(t, cs, "upscale", map[string]any{"take_id": "t7", "size": "canvas",
		"board": map[string]any{"board_id": "b1", "revision": 4, "block": "s1"}})
	if res.IsError || fmt.Sprint(out["started"]) != "[map[block:s1 run_id:r3]]" || fmt.Sprint(body) != "map[revision:4 size:canvas]" {
		t.Fatalf("upscale %v %s (sent %v)", out, text(res), body)
	}
}

func TestMCPUpscaleOnTimelineAndExportUpscale(t *testing.T) { // API 1.124 (phase 3): timeline; export's upscale
	f, cs, _ := mcpSession(t, "succeeded")
	var body, plan, export map[string]any
	f.extra["POST /v1/studio/takes/t7/upscale"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r2","session_id":"s1","workflow_id":"echo-upscale","status":"queued"}`)
	}
	f.extra["POST /v1/studio/timelines/tl1/export/plan"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&plan)
		fmt.Fprint(w, `{"revision":3,"below_canvas":[]}`)
	}
	f.extra["POST /v1/studio/timelines/tl1/export"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&export)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"j1","status":"queued"}`)
	}
	res, _ := call(t, cs, "upscale", map[string]any{"take_id": "t7", "size": "canvas", "timeline": map[string]any{"timeline_id": "tl1"}})
	if res.IsError || fmt.Sprint(body) != "map[size:canvas timeline:map[timeline_id:tl1]]" {
		t.Fatalf("upscale %s (sent %v)", text(res), body)
	}
	res, _ = call(t, cs, "export_timeline", map[string]any{"timeline_id": "tl1", "upscale": map[string]any{"model": "3b"}})
	if res.IsError || fmt.Sprint(plan) != "map[upscale:map[model:3b]]" || fmt.Sprint(export) != "map[revision:3 upscale:map[model:3b]]" {
		t.Fatalf("export %s (sent %v %v)", text(res), plan, export)
	}
}

func TestMCPListenWaitsForTheAnswerAndTranscript(t *testing.T) { // API 1.107; 1.109: the smaller model's note
	f, cs, _ := mcpSession(t, "succeeded")
	var body map[string]any
	f.extra["POST /v1/studio/takes/t7/listen"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r9","session_id":"s1","workflow_id":"omni-listen-3b","status":"queued","host":null,"position":1,
			"note":"Answered by the smaller listen model (Qwen2.5-Omni-3B): Qwen3-Omni is not on this Mac."}`)
	}
	f.extra["GET /v1/studio/runs/r9"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"r9","session_id":"s1","workflow_id":"echo-listen","status":"succeeded","outputs":[],
			"answer":{"text":"ECHO-LISTEN: abrupt?","tokens_in":0,"tokens_out":0,"seconds":0},
			"resolved":{"texts":{"listen.transcript":"ECHO-TRANSCRIPT"}}}`)
	}
	res, out := call(t, cs, "listen", map[string]any{"take_id": "t7", "question": "abrupt?", "transcript": true})
	if res.IsError || out["run_id"] != "r9" || out["status"] != "succeeded" || out["answer"] != "ECHO-LISTEN: abrupt?" ||
		out["transcript"] != "ECHO-TRANSCRIPT" || fmt.Sprint(body) != "map[question:abrupt? transcript:true]" ||
		out["note"] != "Answered by the smaller listen model (Qwen2.5-Omni-3B): Qwen3-Omni is not on this Mac." {
		t.Fatalf("listen %v %s (sent %v)", out, text(res), body)
	}
}

// API 1.127: run_blocks and plan_board pass frames' panels and the look; board_frame on a frame names the panel there.
func TestMCPPanels(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "bbbbbbbb-0000-4000-8000-000000000002"
	base := "/v1/studio/magic/boards/" + id
	var bodies []string
	f.extra["POST "+base+"/plan"] = func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(b))
		fmt.Fprint(w, `{"seconds":20,"ask":false}`)
	}
	f.extra["POST "+base+"/run"] = func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(b))
		w.WriteHeader(202)
		fmt.Fprint(w, `{"board":{"revision":3},"started":[{"block":"f1","run_id":"r1"}],"skipped":[]}`)
	}
	f.extra["GET "+base] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"target":{"fps":24},"lanes":[{"id":"story","hidden":false}],"blocks":[{"id":"f1","lane":"story",
			"name":"Frame 1","kind":"frame","at":0,"length":48,"take_id":"t1","status":"done","request":{"kind":"frame"},
			"panels":[{"id":"p1","n":1,"length":24,"at_s":0,"end_s":1,"action":"waits","takes":{"film":"t1"}},
			{"id":"p2","n":2,"length":24,"at_s":1,"end_s":2,"action":"looks up","line":"Mara: Not again.","takes":{}}]}]}`)
	}
	pick := []any{map[string]any{"block": "f1", "panel": "p2"}}
	if res, _ := call(t, cs, "run_blocks", map[string]any{"board_id": id, "revision": 2, "panels": pick, "look": "sketch"}); res.IsError {
		t.Fatalf("run: %s", text(res))
	}
	if len(bodies) != 2 || !strings.Contains(bodies[1], `"panels":[{"block":"f1","panel":"p2"}]`) || !strings.Contains(bodies[1], `"look":"sketch"`) ||
		strings.Contains(bodies[0], "stale") {
		t.Fatal(bodies)
	}
	res, out := call(t, cs, "board_frame", map[string]any{"board_id": id, "at": 1.5})
	p := out["shown"].([]any)[0].(map[string]any)["panel"]
	if res.IsError || fmt.Sprint(p) != "map[action:looks up id:p2 line:Mara: Not again. look:film n:2 seconds_in:0.5 take:<nil>]" {
		t.Fatalf("%v %s", p, text(res))
	}
}

// TestMCPScenes: the instructions name the script lane's scenes and their breakdown (API 1.127, plan 51 phase 4), and
// run_blocks on a scene answers studio's refusal.
func TestMCPScenes(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	if in := cs.InitializeResult().Instructions; !strings.Contains(in, "get_score reads a YuE2 or ACE Music take's ABC") || !strings.Contains(in, "ace-music-retake") {
		t.Error("instructions: no get_score / render_score")
	}
	if in := cs.InitializeResult().Instructions; !strings.Contains(in, "the script lane (the first) holds scenes") ||
		!strings.Contains(in, "a new frame starts with its scene's refs") {
		t.Fatal(in)
	}
	const id = "bbbbbbbb-0000-4000-8000-000000000003"
	base := "/v1/studio/magic/boards/" + id
	f.extra["POST "+base+"/plan"] = func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(422)
		fmt.Fprint(w, `{"detail":"A scene doesn't run: break it down into frames."}`)
	}
	res, _ := call(t, cs, "run_blocks", map[string]any{"board_id": id, "revision": 2, "blocks": []any{"sc1"}})
	if !res.IsError || !strings.Contains(text(res), "A scene doesn't run") {
		t.Fatal(text(res))
	}
}

// TestMCPStages: a film through every stage over helm mcp (plan 51 phase 5, owner 2026-12-01: "Yes, build it"): the
// script, breakdown and Look in one edit (a scene with its own Look passes the tool's schema), each sheet made and
// looked at, the panels drawn and looked at, then the shots; each call reaches studio as given.
func TestMCPStages(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	if in := cs.InitializeResult().Instructions; !strings.Contains(in, "Work like a film, each stage before the next") ||
		!strings.Contains(in, "a block's or scene's own Look") || !strings.Contains(in, "one box per pose, state or angle they need") ||
		!strings.Contains(in, "A Code shot is a video block") {
		t.Fatal(in)
	}
	const id = "bbbbbbbb-0000-4000-8000-000000000004"
	base := "/v1/studio/magic/boards/" + id
	var got []string
	record := func(status int, answer string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			b, _ := io.ReadAll(r.Body)
			got = append(got, r.Method+" "+strings.TrimPrefix(r.URL.Path, base)+" "+string(b))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	f.extra["POST /v1/studio/magic/boards"] = record(201, `{"id":"`+id+`","name":"Last bus","revision":1,"doc":{}}`)
	f.extra["POST "+base+"/edits"] = record(200, `{"revision":2,"dry_run":false,"diff":{},"warnings":[]}`)
	f.extra["GET "+base+"/revisions"] = record(200, `{"revisions":[{"revision":2,"ops_summary":"Added Scene 1"}]}`)
	f.extra["POST "+base+"/assets/mara/views"] = record(202, `{"board":{"revision":3},"started":[{"view":"Turnaround","run_id":"r1"}]}`)
	f.extra["POST "+base+"/plan"] = record(200, `{"seconds":20,"ask":false}`)
	f.extra["POST "+base+"/run"] = record(202, `{"board":{"revision":4},"started":[{"block":"f1","run_id":"r2"}],"skipped":[]}`)
	f.extra["GET "+base] = record(200, `{"target":{"fps":24},"lanes":[{"id":"story","hidden":false}],"blocks":[{"id":"f1",
		"lane":"story","name":"Frame 1","kind":"frame","at":0,"length":48,"take_id":"t9","status":"done","request":{"kind":"frame"},
		"panels":[{"id":"p1","n":1,"length":48,"at_s":0,"end_s":2,"action":"waits","takes":{"film":"t9"}}]}]}`)
	f.extra["GET /v1/studio/takes/t9"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"t9","kind":"image","thumb_url":"/files/u/o1/runs/r1/0.png?exp=1&sig=ok"}`)
	}
	f.extra["GET /v1/studio/takes/t9/uses"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"uses":[]}`) }
	f.extra["GET /v1/studio/takes/t9/decisions"] = func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, `{"decisions":[]}`) }
	night := map[string]any{"words": "blue night", "palette": []any{}, "pictures": []any{}}
	plan := []any{
		map[string]any{"op": "lane_add", "lane": map[string]any{"id": "script", "name": "Script", "role": "script"}},
		map[string]any{"op": "add", "mode": "overwrite", "block": map[string]any{"id": "sc1", "lane": "script", "at": 0,
			"length": 48, "kind": "scene", "name": "Scene 1", "takes": []any{}, "effects": []any{},
			"request": map[string]any{"kind": "scene", "heading": "EXT. BUS STOP – NIGHT", "look_book": night}}},
		map[string]any{"op": "asset_add", "asset": map[string]any{"id": "mara", "kind": "character", "handle": "mara",
			"name": "Mara", "note": "30s, yellow raincoat"}},
		map[string]any{"op": "look_book", "set": map[string]any{"words": "35 mm film", "palette": []any{}, "pictures": []any{}}},
	}
	for _, c := range []struct {
		tool string
		in   map[string]any
	}{
		{"create_board", map[string]any{"name": "Last bus"}},
		{"edit_board", map[string]any{"board_id": id, "base_revision": 1, "ops": plan}},
		{"make_views", map[string]any{"board_id": id, "revision": 2, "asset": "mara"}},
		{"get_take", map[string]any{"take_id": "t9"}}, // looks at the sheet
		{"run_blocks", map[string]any{"board_id": id, "revision": 3, "panels": []any{map[string]any{"block": "f1"}}}},
		{"board_frame", map[string]any{"board_id": id, "at": 1}}, // looks at the panel
		{"run_blocks", map[string]any{"board_id": id, "revision": 4, "blocks": []any{"s1"}}},
	} {
		if res, _ := call(t, cs, c.tool, c.in); res.IsError {
			t.Fatalf("%s: %s", c.tool, text(res))
		}
	}
	want := []string{
		"POST /v1/studio/magic/boards ",
		"POST /edits ",
		"GET /revisions ",
		"POST /assets/mara/views ",
		"POST /plan ",
		"POST /run ",
		"GET  ",
		"POST /plan ",
		"POST /run ",
	}
	if len(got) != len(want) {
		t.Fatalf("calls:\n%s", strings.Join(got, "\n"))
	}
	for i, w := range want {
		if !strings.HasPrefix(got[i], w) {
			t.Fatalf("call %d: %s, want %s", i, got[i], w)
		}
	}
	if !strings.Contains(got[1], `"look_book":{"palette":[],"pictures":[],"words":"blue night"}`) ||
		!strings.Contains(got[1], `"op":"look_book"`) || strings.Contains(got[3], `"views"`) ||
		!strings.Contains(got[5], `"panels":[{"block":"f1"}]`) || !strings.Contains(got[8], `"blocks":["s1"]`) {
		t.Fatalf("calls:\n%s", strings.Join(got, "\n"))
	}
}

func TestMCPCodeShots(t *testing.T) { // API 1.137 (contracts/README.md, Code shots: the writer)
	f, cs, _ := mcpSession(t, "succeeded")
	var body map[string]any
	f.extra["GET /v1/studio/code/styles"] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"styles":[{"pack":"code-styles","name":"cutline","version":"1.0.0","title":"Cutline","dim":"2d"}]}`)
	}
	f.extra["POST /v1/studio/code/shots"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["plan"] == true {
			fmt.Fprint(w, `{"host":"mac","peak_gb":5.3,"reason":null,"code":{"write_s":90,"render_s":12,"tokens":109000,"budget":300000,"workers":8,"peak_gb":5.3,"fits":null}}`)
			return
		}
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r9","session_id":"s1","workflow_id":"code-shot","status":"queued","code":{"step":"write"}}`)
	}
	f.extra["POST /v1/studio/runs/r9/code"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r9","session_id":"s1","status":"queued","code":{"step":"fix"}}`)
	}
	f.extra["GET /v1/studio/runs/r9"] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"id":"r9","session_id":"s1","status":"queued","code":{"step":"wait","stills":[{"t":1,"url":"/files/x"}]}}`)
	}
	res, out := call(t, cs, "code_styles", map[string]any{})
	if res.IsError || fmt.Sprint(out["styles"]) == "[]" {
		t.Fatalf("styles %v %s", out, text(res))
	}
	f.extra["GET /v1/studio/code/styles/code-styles/cutline/guide"] = func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"pack":"code-styles","name":"cutline","title":"Cutline","text":"# Cutline"}`)
	}
	res, out = call(t, cs, "code_style_guide", map[string]any{"pack": "code-styles", "name": "cutline"})
	if res.IsError || out["text"] != "# Cutline" {
		t.Fatalf("guide %v %s", out, text(res))
	}
	res, out = call(t, cs, "make_code_shot", map[string]any{"style": "cutline", "prompt": "titles", "plan": true})
	if res.IsError || out["code"].(map[string]any)["budget"] != 300000.0 {
		t.Fatalf("plan %v %s", out, text(res))
	}
	res, out = call(t, cs, "make_code_shot", map[string]any{"style": "cutline", "prompt": "titles", "length_s": 4,
		"texts": map[string]any{"title": "Hi"}, "stills_first": true, "sound": "music_effects"})
	if res.IsError || out["id"] != "r9" || fmt.Sprint(body) != "map[length_s:4 prompt:titles sound:music_effects stills_first:true style:cutline texts:map[title:Hi]]" {
		t.Fatalf("make %v %s (sent %v)", out, text(res), body)
	}
	// wait_run returns at the stills: the shot waits for code_shot_go
	res, out = call(t, cs, "wait_run", map[string]any{"run_id": "r9", "timeout_s": 5})
	if res.IsError || out["waiting"] != true || out["still_running"] != true {
		t.Fatalf("wait %v %s", out, text(res))
	}
	res, out = call(t, cs, "code_shot_go", map[string]any{"run_id": "r9", "action": "fix", "note": "bigger title"})
	if res.IsError || out["code"].(map[string]any)["step"] != "fix" || fmt.Sprint(body) != "map[action:fix note:bigger title]" {
		t.Fatalf("go %v %s (sent %v)", out, text(res), body)
	}
	// plan 59 phase 4: edit_code_shot posts the take's code-edit (the take id in the path, not the body)
	f.extra["POST /v1/studio/takes/t1/code-edit"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"r10","session_id":"s1","workflow_id":"code-shot","status":"queued","code":{"step":"write","writer":null}}`)
	}
	res, out = call(t, cs, "edit_code_shot", map[string]any{"take_id": "t1", "fps": 60, "sound": "off"})
	if res.IsError || out["id"] != "r10" || fmt.Sprint(body) != "map[fps:60 sound:off]" {
		t.Fatalf("edit %v %s (sent %v)", out, text(res), body)
	}
	// API 1.138: Change… on a board's Code shot posts the board route (the take as take)
	f.extra["POST /v1/studio/magic/boards/bd1/blocks/b2/code-edit"] = func(w http.ResponseWriter, r *http.Request) {
		body = nil
		_ = json.NewDecoder(r.Body).Decode(&body)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"board":{},"started":[{"block":"b2","run_id":"r11"}],"skipped":[]}`)
	}
	res, out = call(t, cs, "edit_code_shot", map[string]any{"board_id": "bd1", "block": "b2", "take_id": "t1", "change": "bigger"})
	if res.IsError || fmt.Sprint(body) != "map[change:bigger take:t1]" || fmt.Sprint(out["started"]) != "[map[block:b2 run_id:r11]]" {
		t.Fatalf("board edit %v %s (sent %v)", out, text(res), body)
	}
	// no block, or a take's settings on a board: refused here, nothing posted
	body = nil
	for _, in := range []map[string]any{{"board_id": "bd1", "change": "x"}, {"board_id": "bd1", "block": "b2", "change": "x", "fps": 30}} {
		if res, _ = call(t, cs, "edit_code_shot", in); !res.IsError || body != nil {
			t.Fatalf("not refused %v: %s (sent %v)", in, text(res), body)
		}
	}
}

// API 1.140: export_timeline passes settings to the plan and the export, and out without an extension gets the
// file's (.mov for ProRes).
func TestMCPExportSettingsAndMovOut(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var plan, export map[string]any
	f.extra["POST /v1/studio/timelines/tl1/export/plan"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&plan)
		fmt.Fprint(w, `{"revision":3}`)
	}
	f.extra["POST /v1/studio/timelines/tl1/export"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&export)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"j1","status":"succeeded","take_id":"tx"}`)
	}
	f.extra["GET /v1/studio/takes/tx"] = func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"id":"tx","url":"/files/u/o1/media/j1/export.mov?exp=1&sig=ok"}`)
	}
	settings := map[string]any{"preset": "prores_master", "range": map[string]any{"in": 0, "out": 48}}
	out := t.TempDir() + "/cut"
	res, got := call(t, cs, "export_timeline", map[string]any{"timeline_id": "tl1", "settings": settings, "out": out})
	want := "map[preset:prores_master range:map[in:0 out:48]]"
	if res.IsError || fmt.Sprint(plan["settings"]) != want || fmt.Sprint(export["settings"]) != want || export["revision"] != 3.0 {
		t.Fatalf("export %s (sent %v %v)", text(res), plan, export)
	}
	if b, err := os.ReadFile(out + ".mov"); err != nil || string(b) != "mov" || got["saved"] != out+".mov" {
		t.Fatalf("saved %v %q %v", got["saved"], b, err)
	}
}

// API 1.171 Save to: save download needs out, goes on the export only (not the plan) and saves the job's url (no take).
func TestMCPExportDownload(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var plan, export map[string]any
	f.extra["POST /v1/studio/timelines/tl1/export/plan"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&plan)
		fmt.Fprint(w, `{"revision":3}`)
	}
	f.extra["POST /v1/studio/timelines/tl1/export"] = func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&export)
		w.WriteHeader(http.StatusAccepted)
		fmt.Fprint(w, `{"id":"j1","status":"succeeded","take_id":null,"save":"download","url":"/files/u/o1/media/j1/export.mov?exp=1&sig=ok"}`)
	}
	if res, _ := call(t, cs, "export_timeline", map[string]any{"timeline_id": "tl1", "save": "download"}); !res.IsError ||
		!strings.Contains(text(res), "download needs out") || plan != nil {
		t.Fatalf("download without out: %s", text(res))
	}
	out := t.TempDir() + "/cut"
	res, got := call(t, cs, "export_timeline", map[string]any{"timeline_id": "tl1", "save": "download", "out": out})
	if _, ok := plan["save"]; res.IsError || ok || export["save"] != "download" {
		t.Fatalf("export %s (sent %v %v)", text(res), plan, export)
	}
	if b, err := os.ReadFile(out + ".mov"); err != nil || string(b) != "mov" || got["saved"] != out+".mov" {
		t.Fatalf("saved %v %q %v", got["saved"], b, err)
	}
}

// alpha.12: the board ops are one $def in the catalog; both board edit tools get them inlined, self-contained.
func TestBoardOpsInlined(t *testing.T) {
	cat := mcpCatalog()
	try, edit := string(cat["try_board_edit"].Input), string(cat["edit_board"].Input)
	if strings.Contains(try, "$ref") || !strings.Contains(try, `"lane_add"`) || try != edit {
		t.Fatalf("board ops not inlined the same in both tools:\n%.300s\n%.300s", try, edit)
	}
}

// alpha.12 row 36: upload takes a sound, its length read from a WAV header, else ffprobe, else the duration_s given.
func TestMCPUploadAudio(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var bodies []map[string]any
	f.extra["POST /v1/studio/uploads"] = func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		bodies = append(bodies, b)
		w.WriteHeader(201)
		fmt.Fprintf(w, `{"take_id":"t1","upload_url":"/files/u/o1/uploads/t1.png?exp=1&bytes=%v&ct=%s&sig=ok","content_type":"x","bytes":1,"expires_at":"2026-01-01T00:00:00Z"}`,
			b["bytes"], url.QueryEscape(b["content_type"].(string)))
	}
	dir := t.TempDir()
	// 1.5 s of 16-bit stereo 48 kHz (byte rate 192000), a LIST chunk before data
	wav := []byte("RIFF\x00\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x02\x00\x80\xbb\x00\x00\x00\xee\x02\x00\x04\x00\x10\x00LIST\x03\x00\x00\x00abc\x00data\x00\x65\x04\x00")
	wav = append(wav, make([]byte, 288000)...)
	files := map[string][]byte{"song.wav": wav, "song.mp3": []byte("ID3 not really"), "song.m4a": []byte("....ftypM4A "),
		// 44100 Hz, 2 ch, 16 bit, 88200 samples = 2 s
		"song.flac": append([]byte("fLaC\x00\x00\x00\x22"), append(make([]byte, 10), 0x0A, 0xC4, 0x42, 0xF0, 0x00, 0x01, 0x58, 0x88)...)}
	for n, b := range files {
		if err := os.WriteFile(filepath.Join(dir, n), b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	defer func(p func(string) (float64, error)) { probeLength = p }(probeLength)
	probeLength = func(p string) (float64, error) {
		if strings.HasSuffix(p, ".m4a") {
			return 0, errors.New("ffprobe: not found")
		}
		return 61.25, nil
	}
	if res, _ := call(t, cs, "upload", map[string]any{"path": filepath.Join(dir, "song.wav"), "sound": "music"}); res.IsError {
		t.Fatal(text(res))
	}
	if res, _ := call(t, cs, "upload", map[string]any{"path": filepath.Join(dir, "song.mp3")}); res.IsError {
		t.Fatal(text(res))
	}
	if res, _ := call(t, cs, "upload", map[string]any{"path": filepath.Join(dir, "song.flac")}); res.IsError {
		t.Fatal(text(res))
	}
	res, _ := call(t, cs, "upload", map[string]any{"path": filepath.Join(dir, "song.m4a")})
	if !res.IsError || !strings.Contains(text(res), "give its duration") {
		t.Fatalf("m4a without ffprobe: %s", text(res))
	}
	if res, _ := call(t, cs, "upload", map[string]any{"path": filepath.Join(dir, "song.m4a"), "duration_s": 12.5}); res.IsError {
		t.Fatal(text(res))
	}
	want := []string{
		fmt.Sprintf("map[bytes:%d content_type:audio/wav duration_s:1.5 filename:song.wav sound:music]", len(wav)),
		"map[bytes:14 content_type:audio/mpeg duration_s:61.25 filename:song.mp3]",
		"map[bytes:26 content_type:audio/flac duration_s:2 filename:song.flac]",
		"map[bytes:12 content_type:audio/mp4 duration_s:12.5 filename:song.m4a]",
	}
	if fmt.Sprint(bodies) != "["+strings.Join(want, " ")+"]" {
		t.Fatalf("bodies %v\nwant %v", bodies, want)
	}
}

// alpha.12 row 36 review: a WAV's data size past the file's end goes to ffprobe; a length of 0 or over 10 minutes
// is helm's own error; an extensionless WAV is a sound; a sound class on an image is refused.
func TestAudioLengthChecks(t *testing.T) {
	hdr := func(data uint32) []byte { // 16-bit mono 48 kHz: byte rate 96000, 1 s of data follows
		b := []byte("RIFF\x00\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80\xbb\x00\x00\x00\x77\x01\x00\x02\x00\x10\x00data")
		b = binary.LittleEndian.AppendUint32(b, data)
		return append(b, make([]byte, 96000)...)
	}
	defer func(p func(string) (float64, error)) { probeLength = p }(probeLength)
	probed := 0.0
	probeLength = func(string) (float64, error) { return probed, nil }
	for _, c := range []struct {
		data   uint32
		probed float64
		want   string
	}{{96000, 9, "1"}, {960000, 1.25, "1.25"}, {0x7ffff000, 2, "2"}, {960000, 0, "give its duration"}, {960000, 601, "longer than 10 minutes"}} {
		probed = c.probed
		b := hdr(c.data)
		d, err := audioLength(bytes.NewReader(b), int64(len(b)), "x.wav")
		if got := fmt.Sprint(d); err != nil {
			got = err.Error()
			if !strings.Contains(got, c.want) {
				t.Fatalf("data %d: %s, want %s", c.data, got, c.want)
			}
		} else if got != c.want {
			t.Fatalf("data %d: %s, want %s", c.data, got, c.want)
		}
	}
	f, _, _ := mcpSession(t, "")
	var ct string
	f.extra["POST /v1/studio/uploads"] = func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		ct = b["content_type"].(string)
		w.WriteHeader(422)
		fmt.Fprint(w, `{"detail":"stop"}`)
	}
	dir := t.TempDir()
	wav, png := filepath.Join(dir, "song"), filepath.Join(dir, "pic.png")
	_ = os.WriteFile(wav, hdr(96000), 0o600)
	_ = os.WriteFile(png, []byte("\x89PNG\r\n\x1a\n"), 0o600)
	c, err := loggedIn()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.upload(context.Background(), wav, 0, ""); ct != "audio/wav" {
		t.Fatalf("extensionless wav: %q %v", ct, err)
	}
	if _, err := c.upload(context.Background(), png, 0, "music"); err == nil || !strings.Contains(err.Error(), "only audio has a sound class") {
		t.Fatalf("sound on an image: %v", err)
	}
}

// alpha.12 row 36: the Batches and Sequences menus over MCP.
func TestMCPBatchControlAndManageTimeline(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	const id = "aaaaaaaa-0000-4000-8000-000000000001"
	var got []string
	record := func(answer string, status int) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			b, _ := io.ReadAll(r.Body)
			got = append(got, strings.TrimSpace(fmt.Sprintf("%s %s %s", r.Method, r.URL.Path, b)))
			w.WriteHeader(status)
			fmt.Fprint(w, answer)
		}
	}
	for _, a := range []string{"pause", "resume", "stop"} {
		f.extra["POST /v1/studio/batches/"+id+"/"+a] = record(`{"id":"b"}`, 202)
	}
	f.extra["POST /v1/studio/batches/"+id+"/again"] = record(`{"id":"b2"}`, 201)
	f.extra["POST /v1/studio/batches/"+id+"/rows/3/retry"] = record(`{"row":3}`, 202)
	f.extra["PATCH /v1/studio/timelines/"+id] = record(`{"id":"tl"}`, 200)
	f.extra["POST /v1/studio/timelines"] = record(`{"id":"tl2"}`, 201)
	f.extra["DELETE /v1/studio/timelines/"+id] = record("", 204)
	for _, c := range []struct {
		tool string
		in   map[string]any
	}{
		{"batch_control", map[string]any{"batch_id": id, "action": "pause"}},
		{"batch_control", map[string]any{"batch_id": id, "action": "resume"}},
		{"batch_control", map[string]any{"batch_id": id, "action": "again"}},
		{"batch_control", map[string]any{"batch_id": id, "action": "again", "decisions": "again", "title": "B"}},
		{"batch_control", map[string]any{"batch_id": id, "action": "retry", "row": 3}},
		{"batch_control", map[string]any{"batch_id": id, "action": "retry", "row": 3, "from_step": 2}},
		{"stop_batch", map[string]any{"batch_id": id}},
		{"manage_timeline", map[string]any{"timeline_id": id, "action": "rename", "name": "Cut 2"}},
		{"manage_timeline", map[string]any{"timeline_id": id, "action": "duplicate"}},
		{"delete_timeline", map[string]any{"timeline_id": id}},
	} {
		if res, _ := call(t, cs, c.tool, c.in); res.IsError {
			t.Fatalf("%s %v: %s", c.tool, c.in, text(res))
		}
	}
	b := "POST /v1/studio/batches/" + id
	want := []string{b + "/pause", b + "/resume", b + `/again {"decisions":"same"}`, b + `/again {"decisions":"again","title":"B"}`,
		b + "/rows/3/retry", b + `/rows/3/retry {"from_step":2}`, b + "/stop",
		"PATCH /v1/studio/timelines/" + id + ` {"name":"Cut 2"}`, `POST /v1/studio/timelines {"from_timeline_id":"` + id + `"}`,
		"DELETE /v1/studio/timelines/" + id}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("calls:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	for msg, in := range map[string]map[string]any{
		"which row":    {"batch_id": id, "action": "retry"},
		"the new name": {"timeline_id": id, "action": "rename"},
	} {
		tool := "batch_control"
		if in["timeline_id"] != nil {
			tool = "manage_timeline"
		}
		if res, _ := call(t, cs, tool, in); !res.IsError || !strings.Contains(text(res), msg) {
			t.Errorf("%s %v: %s", tool, in, text(res))
		}
	}
}
