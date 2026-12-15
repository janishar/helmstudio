package tests

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/gen"
	"github.com/pressly/goose/v3"
)

// The in-app assistant in studio (plan 18, 22.3 and 22.11; contracts/README.md "Assistant", API 1.44).

const tabA, tabB = "tab-aaaaaaaa", "tab-bbbbbbbb"

// screen is a screen summary of route with actions.
func screen(route string, actions ...string) map[string]any {
	return map[string]any{"route": route, "ids": map[string]any{}, "roles": []string{"user"}, "as_of": time.Now().UTC().Format(time.RFC3339),
		"hidden": false, "actions": append([]string{"navigate", "await"}, actions...), "fields": map[string]any{}}
}

// assistantOn turns the assistant on with the server provider ollama.
func (e *env) assistantOn() {
	e.t.Helper()
	e.call(admin, "PUT", "/v1/studio/admin/providers/ollama", providerServer, 201)
	e.call(admin, "PUT", "/v1/studio/admin/assistant", map[string]any{"enabled": true, "provider": "ollama"}, 200)
}

// turns drains the outbox and returns the assistant commands, decoded.
func (e *env) turns() []gen.Message[message.AssistantTurn] {
	e.t.Helper()
	_, sent := e.relay()
	var out []gen.Message[message.AssistantTurn]
	for _, env := range sent {
		if strings.HasPrefix(env.Type, "cmd.assistant.") {
			var data message.AssistantTurn
			_ = json.Unmarshal(env.Data, &data)
			out = append(out, gen.Message[message.AssistantTurn]{Type: env.Type, JobID: env.JobID, OwnerID: env.OwnerID, Data: data})
		}
	}
	return out
}

// step applies one evt.assistant.step as the projector would.
func (e *env) step(owner string, step message.AssistantStep) {
	e.t.Helper()
	if step.Caps == nil {
		step.Caps = json.RawMessage(`{"model_calls": 1, "tool_calls": 0, "memory_writes": 0}`)
	}
	if err := studio.NewProjector(e.pool).ApplyAssistantStep(context.Background(), owner, step); err != nil {
		e.t.Fatal(err)
	}
}

func TestAssistantSettings(t *testing.T) {
	e := setup(t)
	path := "/v1/studio/admin/assistant"
	e.call(userA, "GET", path, nil, 403)
	e.call(userA, "PUT", path, map[string]any{"enabled": false}, 403)
	got := e.call(admin, "GET", path, nil, 200)
	if lim, _ := json.Marshal(got["limits"]); got["enabled"] != false || got["provider"] != nil || got["updated_at"] != nil ||
		string(lim) != `{"auto_gpu_minutes_per_hour":120,"auto_takes_per_hour":40,"look_at_per_hour":200,"messages_per_minute":30,"model_calls_per_day":2000,"tokens_per_day":20000000}` {
		t.Fatal("the defaults are Generous (owner 2026-11-24)", got)
	}
	// off: the list is served with status off, New chat is 409
	if list := e.call(userA, "GET", "/v1/studio/assistant/threads", nil, 200); list["status"].(map[string]any)["enabled"] != false {
		t.Fatal(list)
	}
	e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 409)
	for _, bad := range []map[string]any{{"enabled": true}, {"enabled": true, "provider": "nope"},
		{"enabled": false, "model": "x"}, {"enabled": true, "provider": "ollama", "model": "gpt-9"},
		{"enabled": false, "limits": map[string]any{"model_calls_per_day": 0, "tokens_per_day": 1000, "look_at_per_hour": 1,
			"messages_per_minute": 1}}, {"enabled": false, "web_search": true}, {"enabled": false, "unknown": 1}} {
		e.call(admin, "PUT", path, bad, 422)
	}
	e.call(admin, "PUT", "/v1/studio/admin/providers/ollama", providerServer, 201)
	// a search provider is like a remote one: the deployment's switch, https, a key, api brave and models [web]
	search := map[string]any{"kind": "search", "api": "brave", "base_url": "https://api.search.brave.com/res/v1",
		"models": []string{"web"}, "key_secret": "provider-brave"}
	e.call(admin, "PUT", "/v1/studio/admin/providers/brave", search, 409)
	e.service.SetRemote(true)
	e.call(admin, "PUT", "/v1/studio/admin/providers/brave", map[string]any{"kind": "search", "base_url": "https://x.test/v1",
		"models": []string{"web"}, "key_secret": "k"}, 422) // no api brave
	e.call(admin, "PUT", "/v1/studio/admin/providers/brave", search, 201)
	sources, _ := json.Marshal(e.call(userA, "GET", "/v1/studio/model-sources", nil, 200))
	if strings.Contains(string(sources), "brave") {
		t.Fatalf("a search provider is never a model source: %s", sources)
	}
	e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "brave"}, 422)
	e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "web_search": true, "search_provider": "ollama"}, 422)
	set := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "model": "llama3.2:3b",
		"web_search": true, "search_provider": "brave", "limits": map[string]any{"model_calls_per_day": 50,
			"tokens_per_day": 100000, "look_at_per_hour": 0, "messages_per_minute": 2}}, 200)
	if set["enabled"] != true || set["model"] != "llama3.2:3b" || set["remote_enabled"] != true || set["updated_at"] == nil {
		t.Fatal(set)
	}
	// limits absent: unchanged
	set = e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "web_search": true, "search_provider": "brave"}, 200)
	if set["limits"].(map[string]any)["messages_per_minute"] != float64(2) {
		t.Fatal(set)
	}
	status := e.call(userA, "GET", "/v1/studio/assistant/threads", nil, 200)["status"].(map[string]any)
	if status["enabled"] != true || status["web_search"] != "brave" || status["thinks"] != false ||
		status["provider"].(map[string]any)["remote"] != false || status["provider"].(map[string]any)["title"] != "ollama" ||
		status["provider"].(map[string]any)["name"] != "ollama" || // 1.133: the chip's Cache matches the 30-day rate with it
		status["provider"].(map[string]any)["thinking"] != nil || status["provider"].(map[string]any)["window"] != float64(200000) {
		t.Fatal(status)
	}
	// web search goes with the switch
	e.service.SetRemote(false)
	if status := e.call(userA, "GET", "/v1/studio/assistant/threads", nil, 200)["status"].(map[string]any); status["web_search"] != nil {
		t.Fatal(status)
	}
}

// API 1.72 (plan 32): set_up, can_set_up, first_launch (an admin's, once, never set up) and its mark, per user.
func TestAssistantFirstLaunch(t *testing.T) {
	e := setup(t)
	threads := "/v1/studio/assistant/threads"
	status := func(user string) map[string]any {
		return e.call(user, "GET", threads, nil, 200)["status"].(map[string]any)
	}
	if st := status(userA); st["set_up"] != false || st["can_set_up"] != false || st["first_launch"] != false ||
		len(st["tools"].([]any)) != 0 {
		t.Fatal("anyone else: not set up, no Set up, never a first launch", st)
	}
	if st := status(admin); st["can_set_up"] != true || st["first_launch"] != true {
		t.Fatal("an admin, never set up: the drawer opens by itself", st)
	}
	e.call(admin, "POST", "/v1/studio/assistant/first-launch", nil, 204)
	e.call(admin, "POST", "/v1/studio/assistant/first-launch", nil, 204) // again: unchanged
	e.call(userA, "POST", "/v1/studio/assistant/first-launch", nil, 204)
	if status(admin)["first_launch"] != false || status(admin2)["first_launch"] != true {
		t.Fatal("the mark is the caller's own: another admin still gets theirs")
	}
	// saved once (even off): never a first launch again; set up while its provider is usable, on or off
	e.call(admin, "PUT", "/v1/studio/admin/providers/ollama", providerServer, 201)
	e.call(admin, "PUT", "/v1/studio/admin/assistant", map[string]any{"enabled": false, "provider": "ollama"}, 200)
	if st := status(admin2); st["first_launch"] != false || st["set_up"] != true || st["enabled"] != false {
		t.Fatal(st)
	}
	e.call(admin, "PUT", "/v1/studio/admin/assistant", map[string]any{"enabled": true, "provider": "ollama"}, 200)
	if st := status(userA); st["enabled"] != true || st["set_up"] != true ||
		st["provider"].(map[string]any)["model"] != "qwen2.5:7b" {
		t.Fatal(st)
	}
	// the provider turned off: not set up any more
	off := map[string]any{"enabled": false}
	for k, v := range providerServer {
		off[k] = v
	}
	e.call(admin, "PUT", "/v1/studio/admin/providers/ollama", off, 200)
	if st := status(userA); st["set_up"] != false || st["enabled"] != false {
		t.Fatal(st)
	}
}

func TestAssistantChat(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	e.call(userA, "POST", threads, map[string]any{"client_id": "short"}, 422)
	chat := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)
	id := chat["id"].(string)
	if chat["title"] != "New chat" || chat["state"] != "idle" || chat["client_id"] != tabA || chat["pending"] != nil {
		t.Fatal(chat)
	}
	msgs := threads + "/" + id + "/messages"
	// another user's chat is 404 everywhere, before any 422
	e.call(userB, "GET", threads+"/"+id, nil, 404)
	e.call(userB, "POST", msgs, map[string]any{"kind": "continue"}, 404)
	e.call(userB, "GET", threads+"/"+id+"/events", nil, 404)
	e.call(userB, "DELETE", threads+"/"+id, nil, 404)
	e.call(userA, "GET", threads+"/not-a-uuid", nil, 404)
	for _, bad := range []map[string]any{{"kind": "message", "client_id": tabA, "text": "  ", "screen": screen("/")},
		{"kind": "message", "client_id": tabA, "text": "hi"},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": map[string]any{"route": "/", "x": 1}},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": screen("/"), "card_id": id + ":1:0"},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": screen("/", "bad-name")},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": func() map[string]any {
			s := screen("/")
			s["fields"] = map[string]any{"big": strings.Repeat("x", 16001)}
			return s
		}()},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": func() map[string]any { // API 1.118: an error needs text
			s := screen("/")
			s["errors"] = []any{map[string]any{"where": "Create", "field": "", "text": "x"}}
			return s
		}()},
		{"kind": "message", "client_id": tabA, "text": "hi", "screen": func() map[string]any {
			s := screen("/")
			s["more"] = []any{map[string]any{"part": "a.b", "what": "3 items", "chars": 10}}
			return s
		}()},
		{"kind": "shout", "client_id": tabA}} {
		e.call(userA, "POST", msgs, bad, 422)
	}

	shown := screen("/gallery", "search")
	shown["errors"] = []any{map[string]any{"where": "Gallery", "text": "Could not rename it"}} // API 1.118
	shown["more"] = []any{map[string]any{"part": "takes", "what": "40 items", "chars": 9000}}
	shown["items"] = map[string]any{"on": "selection", "title": "Shot 2", "items": []any{map[string]any{"id": "block.open", "label": "Open"}}}
	accepted := e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA,
		"text": "  Make a portrait of @mara  ", "screen": shown}, 202)
	entry := accepted["entry"].(map[string]any)
	if entry["kind"] != "user" || entry["text"] != "Make a portrait of @mara" || entry["turn"] != float64(1) ||
		accepted["thread"].(map[string]any)["state"] != "working" || accepted["thread"].(map[string]any)["title"] != "Make a portrait of @mara" {
		t.Fatal(accepted)
	}
	// one input = one command: owner from the row, roles from the token, the offered tools, the screen's actions
	sent := e.turns()
	if len(sent) != 1 || sent[0].Type != "cmd.assistant.turn" || *sent[0].JobID != id || sent[0].OwnerID != userA {
		t.Fatal(sent)
	}
	turn := sent[0].Data
	if turn.Turn != 1 || turn.ClientID != tabA || !slices.Equal(turn.Roles, []string{"user"}) ||
		!slices.Equal(turn.Actions, []string{"navigate", "await", "search"}) || turn.Input["kind"] != "message" ||
		turn.Settings.Source["provider"] != "ollama" || turn.Settings.Source["host"] != "mac" || turn.Settings.Search != nil {
		t.Fatalf("%+v", turn)
	}
	// admin tools never reach a user; web_search only while it is on
	for _, never := range []string{"model_jobs", "web_search"} {
		if slices.Contains(turn.Tools, never) {
			t.Fatalf("offered %s: %v", never, turn.Tools)
		}
	}
	if !slices.Contains(turn.Tools, "listen") { // API 1.108: offered while a listen workflow (the fake's) can run
		t.Fatalf("listen not offered: %v", turn.Tools)
	}
	// a message from another tab while it works is 409 (from its own tab it steers: TestAssistantSteer)
	if c := e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabB, "text": "again", "screen": screen("/")},
		409); c["detail"] != "this chat is working in another tab" {
		t.Fatal(c)
	}

	// the step parks on two actions and a card: entries, then waiting with pending
	call := func(n int) string { return fmt.Sprintf("%s:1:%d", id, n) }
	action := func(n int) json.RawMessage {
		return json.RawMessage(fmt.Sprintf(`{"id": %q, "name": "search", "args": {"q": "fox"}}`, call(n)))
	}
	card := json.RawMessage(fmt.Sprintf(`{"id": %q, "kind": "web_search", "title": "Search the web?", "rows": [],
		"tags": ["sends to Brave"], "state": "waiting"}`, call(2)))
	line := json.RawMessage(fmt.Sprintf(`{"id": %q, "status": "done", "text": "Remembered: likes blue", "undo": true}`, call(3)))
	parked := message.AssistantStep{ThreadID: id, Turn: 1, Seq: 1, Text: "Searching the gallery.", Lines: []json.RawMessage{line},
		Actions: []json.RawMessage{action(0), action(1)}, Cards: []json.RawMessage{card}}
	e.step(userB, parked) // another owner's step: dropped
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["state"] != "working" {
		t.Fatal(got)
	}
	// API 1.97: a progress step (the next step's seq, nothing pending) stores its running line, the state stays
	running := json.RawMessage(fmt.Sprintf(`{"id": %q, "status": "running", "text": "Remembering…", "undo": false}`, call(3)))
	progress := message.AssistantStep{ThreadID: id, Turn: 1, Seq: 1, Lines: []json.RawMessage{running}}
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["usage"] != nil { // API 1.127: none before a call
		t.Fatal(got)
	}
	progress.Usage = json.RawMessage(`{"prompt_tokens": 1000, "hit_tokens": 900}`)
	e.step(userA, progress)
	progress.Usage = nil
	got := e.call(userA, "GET", threads+"/"+id, nil, 200)
	if got["state"] != "working" || len(got["entries"].([]any)) != 2 ||
		fmt.Sprint(got["usage"]) != "map[hit_tokens:900 prompt_tokens:1000]" {
		t.Fatal(got)
	}
	// the progress step's usage reached the drawer as a thread event
	evs := e.call(userA, "GET", threads+"/"+id+"/events", nil, 200)["events"].([]any)
	if last := evs[len(evs)-1].(map[string]any); last["type"] != "thread" ||
		last["thread"].(map[string]any)["usage"] == nil {
		t.Fatal(evs)
	}
	e.step(userA, parked)
	e.step(userA, parked)   // a republish: nothing twice
	e.step(userA, progress) // a late progress step: dropped, its line stays done
	got = e.call(userA, "GET", threads+"/"+id, nil, 200)
	for _, x := range got["entries"].([]any) {
		if l, ok := x.(map[string]any)["line"].(map[string]any); ok && l["status"] != "done" {
			t.Fatal(got)
		}
	}
	pending := got["pending"].(map[string]any)
	if got["state"] != "waiting" || pending["turn"] != float64(1) || len(pending["actions"].([]any)) != 2 ||
		pending["cards"].([]any)[0] != call(2) || len(got["entries"].([]any)) != 4 {
		t.Fatal(got)
	}
	// two tabs: only the tab that runs the chat posts results; Continue here moves it
	results := map[string]any{"kind": "results", "client_id": tabB, "turn": 1, "results": []map[string]any{
		{"id": call(0), "status": "done", "line": map[string]any{"text": "Searched: fox", "undo": false}, "result": map[string]any{"n": 3}}}}
	if conflict := e.call(userA, "POST", msgs, results, 409); conflict["detail"] != "this chat is working in another tab" {
		t.Fatal(conflict)
	}
	moved := e.call(userA, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabB}, 202)
	if moved["thread"].(map[string]any)["client_id"] != tabB || moved["entry"] != nil || len(e.turns()) != 0 {
		t.Fatal(moved)
	}
	// the move is newer than the snapshot before it: a tab replaying the events keeps the newest
	if before, after := got["updated_at"].(string), moved["thread"].(map[string]any)["updated_at"].(string); !timeAfter(after, before) {
		t.Fatal(before, after)
	}
	// only what it waits on
	wrong := map[string]any{"kind": "answer", "client_id": tabB, "card_id": call(9), "answer": "yes"}
	if conflict := e.call(userA, "POST", msgs, wrong, 409); conflict["detail"] != "nothing waits on "+call(9) {
		t.Fatal(conflict)
	}
	e.call(userA, "POST", msgs, results, 202)
	sent = e.turns()
	if len(sent) != 1 || sent[0].Data.Turn != 2 || sent[0].Data.Input["kind"] != "results" ||
		!slices.Equal(sent[0].Data.Actions, []string{"navigate", "await", "search"}) {
		t.Fatal(sent)
	}
	// the resumed turn parks on the card alone; Not now answers it
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 2, Seq: 2, Cards: []json.RawMessage{card}})
	e.call(userA, "POST", msgs, map[string]any{"kind": "answer", "client_id": tabB, "card_id": call(2), "answer": "not_now"}, 202)
	sent = e.turns()
	if len(sent) != 1 || sent[0].Data.Turn != 3 || sent[0].Data.Input["answer"] != "not_now" {
		t.Fatal(sent)
	}
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 3, Seq: 3, Text: "OK, no search.", Done: true})

	// a closed tab: a message from another tab resumes the parked turn with each action did_not_run, its cards
	// cancelled (from the tab running the actions it would steer)
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "now?", "screen": screen("/")}, 202)
	_ = e.turns()
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 4, Seq: 4, Actions: []json.RawMessage{json.RawMessage(
		fmt.Sprintf(`{"id": "%s:4:0", "name": "navigate", "args": {}}`, id))}, Cards: []json.RawMessage{json.RawMessage(
		strings.ReplaceAll(string(card), call(2), id+":4:1"))}})
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabB, "text": "hello?", "screen": screen("/")}, 202)
	sent = e.turns()
	resumed, _ := json.Marshal(sent[0].Data.Input["results"])
	if len(sent) != 1 || !strings.Contains(string(resumed), `"status":"did_not_run"`) || !strings.Contains(string(resumed), id+":4:0") ||
		!strings.Contains(string(resumed), "the tab was closed") {
		t.Fatalf("%s", resumed)
	}
	detail := e.call(userA, "GET", threads+"/"+id, nil, 200)
	var cancelled bool
	for _, raw := range detail["entries"].([]any) {
		entry := raw.(map[string]any)
		if c, ok := entry["card"].(map[string]any); ok && c["id"] == id+":4:1" {
			cancelled = c["state"] == "cancelled"
		}
	}
	if !cancelled {
		t.Fatal(detail["entries"])
	}
	// an older turn's end leaves the new turn working; an error ends a turn as a notice
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 4, Seq: 5, Done: true})
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["state"] != "working" {
		t.Fatal(got["state"])
	}
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 5, Seq: 6, Done: true,
		Error: json.RawMessage(`{"code": "cap_day", "text": "You used today's 200 model calls."}`)})
	last := e.call(userA, "GET", threads+"/"+id, nil, 200)
	entries := last["entries"].([]any)
	notice := entries[len(entries)-1].(map[string]any)
	if last["state"] != "idle" || notice["kind"] != "notice" || notice["error"].(map[string]any)["code"] != "cap_day" {
		t.Fatal(notice)
	}

	// events: JSON after since, entry and thread events in seq order
	page := e.call(userA, "GET", threads+"/"+id+"/events?since=0", nil, 200)
	events := page["events"].([]any)
	if len(events) < 10 || events[0].(map[string]any)["seq"] != float64(1) || page["last_seq"] != events[len(events)-1].(map[string]any)["seq"] {
		t.Fatal(page)
	}
	tail := e.call(userA, "GET", fmt.Sprintf("%s/%s/events?since=%v", threads, id, page["last_seq"]), nil, 200)
	if len(tail["events"].([]any)) != 0 || tail["last_seq"] != page["last_seq"] {
		t.Fatal(tail)
	}
	e.call(userA, "GET", threads+"/"+id+"/events?since=-1", nil, 422)

	// messages a minute: 429 at the admin's cap (3 sent this minute)
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 6, Seq: 7, Done: true})
	e.exec(`UPDATE assistant_settings SET limits = jsonb_set(limits, '{messages_per_minute}', '3')`)
	if many := e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "more", "screen": screen("/")},
		429); many["detail"] != "at most 3 messages a minute" {
		t.Fatal(many)
	}

	// New chat asks for the previous chat's summary; delete writes cmd.assistant.delete
	second := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)
	sent = e.turns()
	if len(sent) != 1 || *sent[0].JobID != id || sent[0].Data.Input["kind"] != "summarize" || len(sent[0].Data.Tools) != 0 {
		t.Fatal(sent)
	}
	// the summary landing does not move the old chat above the new one in Chats (board frame 7)
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 7, Seq: 8, Done: true})
	if list := e.call(userA, "GET", threads, nil, 200)["threads"].([]any); len(list) != 2 ||
		list[0].(map[string]any)["id"] != second["id"] {
		t.Fatal(list)
	}
	if list := e.call(userB, "GET", threads, nil, 200)["threads"].([]any); len(list) != 0 {
		t.Fatal("another user's chats listed", list)
	}
	e.call(userA, "DELETE", threads+"/"+id, nil, 204)
	sent = e.turns()
	if len(sent) != 1 || sent[0].Type != "cmd.assistant.delete" || *sent[0].JobID != id {
		t.Fatal(sent)
	}
	e.call(userA, "GET", threads+"/"+id, nil, 404)
}

// steers sends the assistant commands since the last relay: the turns and the steers, decoded.
func (e *env) steers() ([]message.AssistantTurn, []message.AssistantSteer) {
	e.t.Helper()
	_, sent := e.relay()
	var turns []message.AssistantTurn
	var steers []message.AssistantSteer
	for _, env := range sent {
		switch env.Type {
		case "cmd.assistant.turn":
			var d message.AssistantTurn
			_ = json.Unmarshal(env.Data, &d)
			turns = append(turns, d)
		case "cmd.assistant.steer":
			var d message.AssistantSteer
			_ = json.Unmarshal(env.Data, &d)
			steers = append(steers, d)
		}
	}
	return turns, steers
}

// Steer while it answers (API 1.59; board Assistant frame 8): a message from the running tab while a turn works joins
// it; the turn's read marks it; unread at the end, the steers start the next turn as one message; Stop.
func TestAssistantSteer(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	id := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	msgs := threads + "/" + id + "/messages"
	say := func(tab, text string, code int) map[string]any {
		return e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tab, "text": text, "screen": screen("/", "search")}, code)
	}
	entryOf := func(key string) map[string]any {
		for _, raw := range e.call(userA, "GET", threads+"/"+id, nil, 200)["entries"].([]any) {
			if entry := raw.(map[string]any); entry["id"] == key {
				return entry
			}
		}
		return nil
	}
	// idle: Stop does nothing
	if got := e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA}, 202); got["steer"] != nil {
		t.Fatal(got)
	}
	say(tabA, "Make a rainy London still", 202)
	if turns, steers := e.steers(); len(turns) != 1 || len(steers) != 0 {
		t.Fatal(turns, steers)
	}
	// working: a message from its tab is a steer, shown at once (waiting), no new turn; another tab's is 409
	first := say(tabA, "Use Turbo instead", 202)
	if entry := first["entry"].(map[string]any); first["steer"] != true || entry["steer"] != "waiting" || entry["turn"] != float64(1) ||
		first["thread"].(map[string]any)["state"] != "working" {
		t.Fatal(first)
	}
	say(tabB, "mine now", 409)
	turns, steers := e.steers()
	if len(turns) != 0 || len(steers) != 1 || steers[0].Text != "Use Turbo instead" || steers[0].Turn != 1 || steers[0].Stop {
		t.Fatal(turns, steers)
	}
	// parked on the tab's actions: still a steer; the turn reads the first one at its next step
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 1, Seq: 1, Actions: []json.RawMessage{json.RawMessage(
		fmt.Sprintf(`{"id": "%s:1:0", "name": "search", "args": {}}`, id))}})
	second, third := say(tabA, "And make it 16:9", 202), say(tabA, "Add a red bus", 202)
	if second["steer"] != true || third["steer"] != true {
		t.Fatal(second, third)
	}
	read := message.AssistantSteered{ThreadID: id, Turn: 1, SteerIDs: []string{steers[0].SteerID}}
	if err := studio.NewProjector(e.pool).ApplyAssistantSteered(context.Background(), userB, read); err != nil {
		t.Fatal(err)
	}
	if entryOf(first["entry"].(map[string]any)["id"].(string))["steer"] != "waiting" {
		t.Fatal("another owner's read was applied")
	}
	if err := studio.NewProjector(e.pool).ApplyAssistantSteered(context.Background(), userA, read); err != nil {
		t.Fatal(err)
	}
	if got := entryOf(first["entry"].(map[string]any)["id"].(string)); got["steer"] != "read" {
		t.Fatal(got)
	}
	// the turn ends first: the two unread become one new turn, in order, with the last one's screen
	_, _ = e.steers()
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 1, Seq: 2, Text: "Done.", Done: true})
	turns, _ = e.steers()
	if len(turns) != 1 || turns[0].Turn != 2 || turns[0].Input["kind"] != "message" || turns[0].Input["text"] != "And make it 16:9\n\nAdd a red bus" ||
		turns[0].Input["screen"] == nil || turns[0].ClientID != tabA || !slices.Equal(turns[0].Actions, []string{"navigate", "await", "search"}) {
		t.Fatalf("%+v", turns)
	}
	detail := e.call(userA, "GET", threads+"/"+id, nil, 200)
	entries := detail["entries"].([]any)
	tail := []string{}
	for _, raw := range entries[len(entries)-3:] {
		entry := raw.(map[string]any)
		tail = append(tail, fmt.Sprint(entry["kind"], ":", entry["steer"]))
	}
	if detail["state"] != "working" || !slices.Equal(tail, []string{"assistant:<nil>", "user:next", "user:next"}) {
		t.Fatal(detail["state"], tail)
	}
	// steers count against the messages a minute (4 sent)
	e.exec(`UPDATE assistant_settings SET limits = jsonb_set(limits, '{messages_per_minute}', '4')`)
	if many := say(tabA, "one more", 429); many["detail"] != "at most 4 messages a minute" {
		t.Fatal(many)
	}
	e.exec(`UPDATE assistant_settings SET limits = jsonb_set(limits, '{messages_per_minute}', '30')`)
	// Stop: only from the running tab; it reaches the turn as a steer with stop, each Stop with its own id (pipelines'
	// inbox keeps ids for good)
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabB}, 409)
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA, "text": "x"}, 422)
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA}, 202)
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA}, 202)
	if n := e.count(`SELECT count(DISTINCT msg_id) FROM outbox WHERE type = 'cmd.assistant.steer' AND msg_id LIKE $1`, id+":stop:%"); n != 2 {
		t.Fatal("stop ids", n)
	}
	if turns, steers := e.steers(); len(turns) != 0 || len(steers) != 2 || !steers[0].Stop || steers[0].Turn != 2 {
		t.Fatal(turns, steers)
	}
	// a steer the stopped turn never read is taken as read at its end: no next turn
	late := say(tabA, "too late", 202)["entry"].(map[string]any)["id"].(string)
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 2, Seq: 3, Done: true})
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["state"] != "idle" {
		t.Fatal(got["state"])
	}
	if turns, _ := e.steers(); len(turns) != 0 {
		t.Fatal(turns)
	}
	if got := entryOf(late); got["steer"] != "read" {
		t.Fatal(got)
	}
	// parked on a server card alone: nothing runs, so Stop does nothing; a message then is a new turn that takes the
	// steers still waiting first, in order
	say(tabA, "Search the web for foxes", 202)
	steer := say(tabA, "only red ones", 202)["entry"].(map[string]any)["id"].(string)
	card := json.RawMessage(fmt.Sprintf(`{"id": "%s:3:0", "kind": "web_search", "title": "Search the web?", "rows": [],
		"tags": ["sends to Brave"], "state": "waiting"}`, id))
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 3, Seq: 4, Cards: []json.RawMessage{card}})
	_, _ = e.steers()
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA}, 202)
	if turns, steers := e.steers(); len(turns) != 0 || len(steers) != 0 {
		t.Fatal(turns, steers)
	}
	if got := say(tabA, "skip the web", 202); got["steer"] != nil {
		t.Fatal(got)
	}
	turns, _ = e.steers()
	if len(turns) != 1 || turns[0].Turn != 4 || turns[0].Input["text"] != "only red ones\n\nskip the web" {
		t.Fatalf("%+v", turns)
	}
	if got := entryOf(steer); got["steer"] != "next" {
		t.Fatal(got)
	}
}

// Attached files (API 1.146; board Assistant frame 12g): text files and PDFs as text, at most 4 and 60000 characters in
// all; the entry shows names and sizes, the turn and a steer carry the text, a steer sent as the next message keeps
// its files.
func TestAssistantFiles(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	id := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	msgs := threads + "/" + id + "/messages"
	say := func(files any, code int) map[string]any {
		return e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "Read these",
			"screen": screen("/", "search"), "files": files}, code)
	}
	file := func(name, text string) map[string]any { return map[string]any{"name": name, "text": text} }
	for detail, files := range map[string]any{
		"files: 1 to 4":                          []any{file("a", "x"), file("b", "x"), file("c", "x"), file("d", "x"), file("e", "x")},
		"files: at most 60000 characters in all": []any{file("a", strings.Repeat("é", 30000)), file("b", strings.Repeat("x", 30001))},
		"files: b.txt has no text":               []any{file("b.txt", "")},
		"files: each name 1-200 characters":      []any{file(strings.Repeat("n", 201), "x")},
		"files: no NUL characters":               []any{file("a", "x\u0000y")},
		"files: pages 1 to 10000":                []any{map[string]any{"name": "a.pdf", "text": "x", "pages": 0}},
	} {
		if got := say(files, 422); got["detail"] != detail {
			t.Fatal(detail, got)
		}
	}
	if got := say([]any{}, 422); got["detail"] != "files: 1 to 4" {
		t.Fatal(got)
	}
	if got := e.call(userA, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabA, "files": []any{file("a", "x")}}, 422); got["detail"] != "unknown field files" {
		t.Fatal(got)
	}
	// stored: the entry shows each name and size in characters (a PDF its pages), the turn gets the text
	pdf := map[string]any{"name": "brief.pdf", "text": "Page one", "pages": 3}
	got := say([]any{file("script.fountain", strings.Repeat("é", 30000)), pdf}, 202)
	want := []any{map[string]any{"name": "script.fountain", "chars": float64(30000)}, map[string]any{"name": "brief.pdf", "chars": float64(8), "pages": float64(3)}}
	if !reflect.DeepEqual(got["entry"].(map[string]any)["files"], want) {
		t.Fatal(got["entry"])
	}
	entries := e.call(userA, "GET", threads+"/"+id, nil, 200)["entries"].([]any)
	if !reflect.DeepEqual(entries[len(entries)-1].(map[string]any)["files"], want) {
		t.Fatal(entries)
	}
	turns, _ := e.steers()
	sent := []any{map[string]any{"name": "script.fountain", "text": strings.Repeat("é", 30000)}, map[string]any{"name": "brief.pdf", "text": "Page one"}}
	if len(turns) != 1 || !reflect.DeepEqual(turns[0].Input["files"], sent) {
		t.Fatalf("%+v", turns)
	}
	// a steer carries its files; unread at the turn's end, they go with the next turn
	steer := say([]any{file("notes.md", "# Notes")}, 202)
	if steer["steer"] != true || steer["entry"].(map[string]any)["files"] == nil {
		t.Fatal(steer)
	}
	turns, steers := e.steers()
	if len(turns) != 0 || len(steers) != 1 || !slices.Equal(steers[0].Files, []message.AssistantFile{{Name: "notes.md", Text: "# Notes"}}) {
		t.Fatal(turns, steers)
	}
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 1, Seq: 1, Text: "Done.", Done: true})
	turns, _ = e.steers()
	if len(turns) != 1 || !reflect.DeepEqual(turns[0].Input["files"], []any{map[string]any{"name": "notes.md", "text": "# Notes"}}) {
		t.Fatalf("%+v", turns)
	}
	// a message without files sends none
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: 2, Seq: 2, Text: "Done.", Done: true})
	_, _ = e.steers()
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "Thanks", "screen": screen("/", "search")}, 202)
	if turns, _ = e.steers(); len(turns) != 1 || turns[0].Input["files"] != nil {
		t.Fatalf("%+v", turns)
	}
}

func TestAssistantOffered(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "contracts", "fixtures", "tools", "offered.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Cases []struct {
			Description string   `json:"description"`
			Screen      string   `json:"screen"`
			Roles       []string `json:"roles"`
			WebSearch   bool     `json:"web_search"`
			LookAt      bool     `json:"look_at"`
			Skills      bool     `json:"skills"`
			Guides      bool     `json:"guides"`  // API 1.71
			Listen      *bool    `json:"listen"`  // API 1.108; absent = a listen workflow can run
			Actions     []string `json:"actions"` // alpha.12: the turn's screen; absent = every screen
			Expect      []string `json:"expect"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	ran := 0
	for _, c := range fixture.Cases {
		if c.Screen != "" {
			continue // screen_actions: web_service's
		}
		ran++
		if got := studio.OfferedTools(c.Roles, c.WebSearch, c.LookAt, c.Listen == nil || *c.Listen, c.Skills, c.Guides, c.Actions); !slices.Equal(got, c.Expect) {
			t.Errorf("%s: %v, want %v", c.Description, got, c.Expect)
		}
	}
	if ran == 0 {
		t.Fatal("no offer cases")
	}
}

func TestAssistantTools(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	e.qwen()
	threads := "/v1/studio/assistant/threads"
	id := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	adminChat := e.call(admin, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	for _, chat := range []struct{ user, id string }{{userA, id}, {admin, adminChat}} {
		e.call(chat.user, "POST", threads+"/"+chat.id+"/messages", map[string]any{"kind": "message", "client_id": tabA,
			"text": "hi", "screen": screen("/")}, 202)
	}
	sent := e.turns()
	if len(sent) != 2 || !slices.Contains(sent[1].Data.Tools, "model_jobs") || slices.Contains(sent[0].Data.Tools, "model_jobs") ||
		!slices.Contains(sent[0].Data.Tools, "look_at") {
		t.Fatal(sent[0].Data.Tools, sent[1].Data.Tools)
	}
	take := e.image(userA)
	other := e.image(userB)
	sessionID := e.call(userA, "POST", "/v1/studio/sessions", nil, 201)["id"].(string)
	ask := func(owner, thread, call, tool string, args any) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: owner, ThreadID: thread,
			CallID: thread + ":1:" + call, Tool: tool, Args: raw})
	}
	result := func(reply message.ToolsReply) map[string]any {
		t.Helper()
		if reply.Code != "" {
			t.Fatal(reply)
		}
		raw, _ := json.Marshal(reply.Result)
		var out map[string]any
		_ = json.Unmarshal(raw, &out)
		return out
	}
	// the API's own shapes, as the thread's owner
	found := result(ask(userA, id, "0", "search_takes", map[string]any{"order": "name", "limit": 5}))
	takes := found["takes"].([]any)
	if len(takes) != 1 || takes[0].(map[string]any)["id"] != take {
		t.Fatal(found)
	}
	if reply := ask(userA, id, "0", "search_takes", map[string]any{}); reply.Tool != "search_takes" {
		t.Fatal(reply) // asked again: the first reply
	}
	// API 1.126: stack_id lists a take's stack (a lone take's is its own id)
	if got := result(ask(userA, id, "90", "search_takes", map[string]any{"stack_id": take})); len(got["takes"].([]any)) != 1 {
		t.Fatal(got)
	}
	if reply := ask(userA, id, "91", "search_takes", map[string]any{"stack_id": "x"}); reply.Code != "invalid" {
		t.Fatal(reply)
	}
	// API 1.139: group=name lists name stacks (a lone take stacks alone, with its name)
	named := result(ask(userA, id, "12", "search_takes", map[string]any{"group": "name"}))["takes"].([]any)
	if len(named) != 1 {
		t.Fatal(named)
	}
	// name_key opens a name stack: its members (here the lone take); another name lists nothing
	cover := named[0].(map[string]any)
	name := cover["stack"].(map[string]any)["name"]
	got := result(ask(userA, id, "14", "search_takes", map[string]any{"name_key": name, "kind": cover["kind"]}))["takes"].([]any)
	if name == "" || len(got) != 1 || got[0].(map[string]any)["id"] != take {
		t.Fatal(name, got)
	}
	if got := result(ask(userA, id, "15", "search_takes", map[string]any{"name_key": "nothing like it"})); len(got["takes"].([]any)) != 0 {
		t.Fatal(got)
	}
	// API 1.172: group=session lists the takes by session, with the page's groups
	bySession := result(ask(userA, id, "16", "search_takes", map[string]any{"group": "session"}))
	if groups, _ := bySession["groups"].([]any); len(bySession["takes"].([]any)) != 1 || len(groups) != 1 ||
		groups[0].(map[string]any)["count"] != float64(1) {
		t.Fatal(bySession)
	}
	if reply := ask(userA, id, "13", "search_takes", map[string]any{"group": "x"}); reply.Code == "" {
		t.Fatal(reply) // the API refuses it (422), surfaced as a refused tool call
	}
	// API 1.126: list_places and search_takes' place (an upload has no place)
	if got := result(ask(userA, id, "92", "list_places", map[string]any{"q": "nothing like it"})); got["places"] == nil {
		t.Fatal(got)
	}
	if reply := ask(userA, id, "93", "list_places", map[string]any{"kind": "upload"}); reply.Code != "invalid" {
		t.Fatal(reply)
	}
	if got := result(ask(userA, id, "94", "search_takes", map[string]any{"place": sessionID})); len(got["takes"].([]any)) != 0 {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "1", "get_take", map[string]any{"take_id": take})); got["take"] == nil || got["uses"] == nil {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "2", "sessions", map[string]any{"session_id": sessionID})); got["runs"] == nil || got["takes"] == nil {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "3", "hosts", map[string]any{})); got["hosts"] == nil || got["queue"] == nil {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "4", "get_workflow", map[string]any{"workflow_id": "echo"})); got["workflow"] == nil ||
		len(got["nodes"].([]any)) == 0 {
		t.Fatal(got)
	}
	// another user's take, thread or forged owner is not_found; admin tools are forbidden to a user
	for _, reply := range []message.ToolsReply{
		ask(userA, id, "5", "get_take", map[string]any{"take_id": other}),
		ask(userB, id, "6", "list_timelines", map[string]any{}),
	} {
		if reply.Code != "not_found" {
			t.Fatal(reply)
		}
	}
	if reply := ask(userA, id, "7", "model_jobs", map[string]any{}); reply.Code != "forbidden" {
		t.Fatal(reply)
	}
	if got := result(ask(admin, adminChat, "0", "model_jobs", map[string]any{})); got["jobs"] == nil {
		t.Fatal(got)
	}
	for _, args := range []map[string]any{{"limit": 21}, {"session_id": "x"}, {"take_id": take}} {
		if reply := ask(userA, id, "8", "sessions", args); reply.Code != "invalid" {
			t.Fatal(args, reply)
		}
	}
	if reply := ask(userA, id, "9", "web_search", map[string]any{"query": "x"}); reply.Code != "invalid" {
		t.Fatal(reply) // served by pipelines
	}
	// look_at after the Yes: an interactive ask run of the takes, kept with its call
	look := result(ask(userA, id, "10", "look_at", map[string]any{"take_ids": []string{take}, "question": "Is it sharp?"}))
	if look["workflow_id"] != "qwen-image-ask" || look["session_id"] != sessionID || look["run_id"] == nil {
		t.Fatal(look)
	}
	if again := result(ask(userA, id, "10", "look_at", map[string]any{"take_ids": []string{take}, "question": "Is it sharp?"})); again["run_id"] != look["run_id"] {
		t.Fatal(again)
	}
	if reply := ask(userA, id, "11", "look_at", map[string]any{"take_ids": []string{other}, "question": "?"}); reply.Code != "not_found" {
		t.Fatal(reply)
	}
	// API 1.49 (after look_at: a sequence makes its own session): show_timeline is the agent view; timeline_revisions the history or one revision
	tlID := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{take}}, 201)["id"].(string)
	if got := result(ask(userA, id, "21", "show_timeline", map[string]any{"timeline_id": tlID})); got["timeline"].(map[string]any)["clips"] == nil ||
		got["timeline"].(map[string]any)["takes"] != nil {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "22", "timeline_revisions", map[string]any{"timeline_id": tlID})); len(got["revisions"].(map[string]any)["revisions"].([]any)) != 1 {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "23", "timeline_revisions", map[string]any{"timeline_id": tlID, "revision": 1})); got["revision"].(map[string]any)["document"] == nil {
		t.Fatal(got)
	}
	if reply := ask(userA, id, "24", "timeline_revisions", map[string]any{"timeline_id": tlID, "revision": 1, "before": 2}); reply.Code != "invalid" {
		t.Fatal(reply)
	}
	// alpha.12 row 5 (alpha.13 row 19: edit_take): the star set (no card) and answered; another user's take, bad args refuse
	if got := result(ask(userA, id, "40", "edit_take", map[string]any{"take_id": take, "starred": true})); got["take_id"] != take ||
		got["starred"] != true {
		t.Fatal(got)
	}
	if got := e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 200); got["starred"] != true {
		t.Fatal(got)
	}
	if got := result(ask(userA, id, "41", "edit_take", map[string]any{"take_id": take, "starred": false})); got["starred"] != false {
		t.Fatal(got)
	}
	if reply := ask(userA, id, "42", "edit_take", map[string]any{"take_id": other, "starred": true}); reply.Code != "not_found" {
		t.Fatal(reply)
	}
	for n, args := range []map[string]any{{"take_id": take}, {"starred": true}, {"take_id": "x", "starred": true}} {
		if reply := ask(userA, id, fmt.Sprint(43+n), "edit_take", args); reply.Code != "invalid" {
			t.Fatal(args, reply)
		}
	}
	// API 1.134 (alpha.11 row 9): delete_take — the card's preview names the take, the Yes deletes it; another
	// user's take and bad args refuse as everywhere
	askDel := func(call string, args any, confirmed bool) message.ToolsReply {
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: id,
			CallID: id + ":1:" + call, Tool: "delete_take", Args: raw, Confirmed: confirmed})
	}
	prev := askDel("30", map[string]any{"take_id": take}, false)
	pv, _ := prev.Preview.(map[string]any)
	if prev.Code != "" || pv == nil || pv["title"] != "ref" || pv["kind"] != "image" || pv["place"] != nil {
		t.Fatal(prev) // an upload has no place
	}
	if again := askDel("30", map[string]any{"take_id": take}, false); again.Preview == nil {
		t.Fatal(again) // asked again: the first reply
	}
	if got := result(askDel("30", map[string]any{"take_id": take}, true)); got["deleted"] != take {
		t.Fatal(got)
	}
	e.call(userA, "GET", "/v1/studio/takes/"+take, nil, 404)
	// 1.135: the Yes replayed (a redelivery) answers what the first did, never a second DELETE's not found
	if got := result(askDel("30", map[string]any{"take_id": take}, true)); got["deleted"] != take {
		t.Fatal(got)
	}
	// 1.135: an untitled take's card is its kind (and place), never its id
	untitled := e.clipTake(userA, 2, true, nil)
	e.exec(`UPDATE takes SET title = '' WHERE id = $1`, untitled)
	if pv, _ := askDel("33", map[string]any{"take_id": untitled}, false).Preview.(map[string]any); pv == nil || pv["title"] != nil || pv["kind"] != "video" {
		t.Fatal(pv)
	}
	if reply := askDel("31", map[string]any{"take_id": other}, false); reply.Code != "not_found" {
		t.Fatal(reply)
	}
	if reply := askDel("32", map[string]any{}, false); reply.Code != "invalid" {
		t.Fatal(reply)
	}
}

// TestAssistantModelWindow (API 1.127): until the admin sets one, a model's window is its own up to 200000 (alpha.12):
// Claude 1000000 (the subscription bridge is a server too), a server's as it reports it (asked once, then kept), else 262144.
func TestAssistantModelWindow(t *testing.T) {
	e := setup(t)
	asked := 0
	e.service.SetProviderTest(func(_ context.Context, req message.ProviderTestRequest) (message.ProviderTestReply, error) {
		asked++
		if req.WindowOf == nil || req.Model != nil {
			t.Fatal(req)
		}
		return message.ProviderTestReply{Models: []string{*req.WindowOf}, Context: map[string]int{"qwen2.5:7b": 40960}}, nil
	})
	window := func() any {
		st := e.call(userA, "GET", "/v1/studio/assistant/threads", nil, 200)["status"].(map[string]any)
		return st["provider"].(map[string]any)["window"]
	}
	e.assistantOn()
	if w := window(); w != float64(40960) || window() != float64(40960) || asked != 1 {
		t.Fatal("a server's reported window, asked once", w, asked)
	}
	path := "/v1/studio/admin/assistant"
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "model": "llama3.2:3b"}, 200); got["window_tokens"] != float64(200000) {
		t.Fatal("none reported: 262144, held to 200000", got)
	}
	bridge := map[string]any{"kind": "server", "base_url": "http://192.168.1.20:8420/v1", "models": []string{"claude-sonnet"}, "host": "mac", "memory_gb": 1}
	e.call(admin, "PUT", "/v1/studio/admin/providers/claude-code-bridge", bridge, 201)
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "claude-code-bridge"}, 200); got["window_tokens"] != float64(200000) || window() != float64(200000) {
		t.Fatal("claude: 1M, held to 200000", got)
	}
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "claude-code-bridge", "window_tokens": 1000000}, 200); got["window_tokens"] != float64(1000000) || window() != float64(1000000) {
		t.Fatal("the admin's wins", got)
	}
}

// TestAssistantWindowAndCache: each model keeps its own chat window, the turn carries it, and the admin reads the
// prompt cache hit rate per model from pipelines (API 1.66, alpha.2 item 30).
func TestAssistantWindowAndCache(t *testing.T) {
	e := setup(t)
	path := "/v1/studio/admin/assistant"
	if got := e.call(admin, "GET", path, nil, 200); got["window_tokens"] != float64(60000) {
		t.Fatal(got)
	}
	e.assistantOn()
	e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "window_tokens": 7999}, 422)
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "window_tokens": 128000}, 200); got["window_tokens"] != float64(128000) {
		t.Fatal(got)
	}
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "model": "llama3.2:3b"}, 200); got["window_tokens"] != float64(200000) {
		t.Fatal("another model keeps its own window", got)
	}
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama"}, 200); got["window_tokens"] != float64(128000) {
		t.Fatal("absent: unchanged", got)
	}
	// the default model is the same model as named: one window, kept by name
	if got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "model": "qwen2.5:7b"}, 200); got["window_tokens"] != float64(128000) {
		t.Fatal("the default model named keeps its window", got)
	}
	chat := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)
	e.call(userA, "POST", "/v1/studio/assistant/threads/"+chat["id"].(string)+"/messages", map[string]any{"kind": "message",
		"client_id": tabA, "text": "hi", "screen": screen("/")}, 202)
	if turns := e.turns(); len(turns) != 1 || turns[0].Data.Settings.WindowTokens != 128000 {
		t.Fatal(turns)
	}

	e.call(userA, "GET", path+"/cache", nil, 403)
	e.call(admin, "GET", path+"/cache", nil, 503) // pipelines not reachable
	e.service.SetAssistantCache(func(_ context.Context, req message.AssistantCacheRequest) (message.AssistantCacheReply, error) {
		if req.Days != 30 {
			t.Fatal(req)
		}
		return message.AssistantCacheReply{Models: []message.AssistantCacheModel{
			{Provider: "deepseek", Model: "deepseek-chat", Calls: 4, PromptTokens: 1000, HitTokens: 800},
			{Provider: "ollama", Model: "qwen2.5:7b", Calls: 1}}}, nil
	})
	got := e.call(admin, "GET", path+"/cache", nil, 200)
	models := got["models"].([]any)
	if got["days"] != float64(30) || len(models) != 2 || models[0].(map[string]any)["hit_rate"] != 0.8 ||
		models[0].(map[string]any)["calls"] != float64(4) || models[1].(map[string]any)["hit_rate"] != nil {
		t.Fatal(got)
	}
	e.service.SetAssistantCache(func(context.Context, message.AssistantCacheRequest) (message.AssistantCacheReply, error) {
		return message.AssistantCacheReply{Error: "could not read the spend rows", Code: "internal"}, nil
	})
	e.call(admin, "GET", path+"/cache", nil, 503)
}

func TestAssistantMemory(t *testing.T) {
	e := setup(t)
	path := "/v1/studio/assistant/memory"
	e.call(userA, "GET", path, nil, 503) // pipelines not reachable
	e.assistantOn()
	chat := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)
	var asked []message.AssistantMemoryRequest
	item := message.AssistantMemoryItem{ID: "3b2c6f1e-8a4d-4c1b-9e7f-2a5d8c0b1e47", Kind: "preference", Text: "likes blue hour",
		ThreadID: new(string), CreatedAt: "2026-11-22T10:00:00Z", UpdatedAt: "2026-11-22T10:00:00Z"}
	*item.ThreadID = chat["id"].(string)
	e.service.SetAssistantMemory(func(_ context.Context, req message.AssistantMemoryRequest) (message.AssistantMemoryReply, error) {
		asked = append(asked, req)
		if req.OwnerID != userA || req.ItemID != "" && req.ItemID != item.ID {
			return message.AssistantMemoryReply{Error: "memory item not found", Code: "not_found"}, nil
		}
		switch req.Op {
		case "list":
			return message.AssistantMemoryReply{Items: []message.AssistantMemoryItem{item}, Counts: map[string]int{"preference": 1}}, nil
		case "edit":
			edited := item
			edited.Text = req.Text
			return message.AssistantMemoryReply{Item: &edited}, nil
		}
		return message.AssistantMemoryReply{Deleted: new(int)}, nil
	})
	list := e.call(userA, "GET", path+"?kind=preference", nil, 200)
	got := list["items"].([]any)[0].(map[string]any)
	if got["thread"].(map[string]any)["title"] != "New chat" || list["counts"].(map[string]any)["summary"] != float64(0) {
		t.Fatal(list)
	}
	e.call(userA, "GET", path+"?kind=likes", nil, 422)
	if edited := e.call(userA, "PATCH", path+"/"+item.ID, map[string]any{"text": "  likes dusk  "}, 200); edited["text"] != "likes dusk" {
		t.Fatal(edited)
	}
	e.call(userA, "PATCH", path+"/"+item.ID, map[string]any{"text": "  "}, 422)
	// another user's item is 404: studio asks only in the caller's namespace
	e.call(userB, "PATCH", path+"/"+item.ID, map[string]any{"text": "mine now"}, 404)
	e.call(userB, "DELETE", path+"/"+item.ID, nil, 404)
	e.call(userA, "DELETE", path+"/not-a-uuid", nil, 404)
	e.call(userA, "DELETE", path+"/"+item.ID, nil, 204)
	e.call(userA, "DELETE", path, nil, 204)
	if last := asked[len(asked)-1]; last.Op != "clear" || last.OwnerID != userA {
		t.Fatal(asked)
	}
	// a deleted chat's items name no chat
	e.call(userA, "DELETE", "/v1/studio/assistant/threads/"+chat["id"].(string), nil, 204)
	if got := e.call(userA, "GET", path, nil, 200)["items"].([]any)[0].(map[string]any); got["thread"] != nil {
		t.Fatal(got)
	}
}

func TestGalleryOrder(t *testing.T) {
	e := setup(t)
	ids := []string{e.image(userA), e.image(userA), e.image(userA)}
	e.exec(`UPDATE takes SET title = 'b' WHERE id = $1`, ids[0])
	e.exec(`UPDATE takes SET title = 'A', starred = true WHERE id = $1`, ids[1])
	e.exec(`UPDATE takes SET title = 'c', created_at = created_at - interval '1 hour' WHERE id = $1`, ids[2])
	order := func(query string) []string {
		var out []string
		for path := "/v1/studio/takes?limit=1&" + query; ; {
			page := e.call(userA, "GET", path, nil, 200)
			for _, take := range page["takes"].([]any) {
				out = append(out, take.(map[string]any)["title"].(string))
			}
			next, ok := page["next_cursor"].(string)
			if !ok {
				return out
			}
			path = "/v1/studio/takes?limit=1&cursor=" + next + "&" + query
		}
	}
	for query, want := range map[string]string{"order=name": "A,b,c", "order=starred": "A,", "order=oldest": "c,"} {
		if got := strings.Join(order(query), ","); !strings.HasPrefix(got, want) || len(order(query)) != 3 {
			t.Errorf("%s: %s, want %s…", query, got, want)
		}
	}
	page := e.call(userA, "GET", "/v1/studio/takes?limit=1&order=name", nil, 200)
	e.call(userA, "GET", "/v1/studio/takes?order=oldest&cursor="+page["next_cursor"].(string), nil, 422)
	e.call(userA, "GET", "/v1/studio/takes?order=best", nil, 422)
}

// Migration 00035 (owner, 2026-11-24, "Generous"): a saved row still holding the old defaults exactly moves to the
// new ones; a customised one is left alone.
func TestAssistantLimitsMigration(t *testing.T) {
	e := setup(t)
	sqldb, err := sql.Open("pgx", os.Getenv("TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	defer sqldb.Close()
	const old = `{"model_calls_per_day": 200, "tokens_per_day": 2000000, "look_at_per_hour": 20, "messages_per_minute": 6}`
	const custom = `{"model_calls_per_day": 200, "tokens_per_day": 2000000, "look_at_per_hour": 20, "messages_per_minute": 7}`
	for _, c := range []struct{ saved, want string }{
		{old, `{"model_calls_per_day": 2000, "tokens_per_day": 20000000, "look_at_per_hour": 200, "messages_per_minute": 30}`},
		{custom, custom},
	} {
		if err = goose.DownTo(sqldb, ".", 34); err != nil {
			t.Fatal(err)
		}
		e.exec(`INSERT INTO assistant_settings (enabled, web_search, limits) VALUES (false, false, $1)
			ON CONFLICT (id) DO UPDATE SET limits = excluded.limits`, c.saved)
		if err = goose.Up(sqldb, "."); err != nil {
			t.Fatal(err)
		}
		if e.count(`SELECT count(*) FROM assistant_settings WHERE limits = $1::jsonb`, c.want) != 1 {
			t.Fatal("after the migration the row holds", c.want)
		}
	}
}

// TestAssistantAuto: the chat's Auto switch (API 1.68) and the admin's Auto caps travel with every input.
func TestAssistantAuto(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	id := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["auto"] != false {
		t.Fatal("Auto starts off", got)
	}
	e.call(userB, "PATCH", threads+"/"+id, map[string]any{"auto": true}, 404)
	e.call(userA, "PATCH", threads+"/not-a-uuid", map[string]any{"auto": true}, 404)
	for _, bad := range []map[string]any{{}, {"auto": "yes"}, {"title": "  "}, {"auto": true, "name": "x"}} {
		e.call(userA, "PATCH", threads+"/"+id, bad, 422)
	}
	// plan 62 P9: Rename, trimmed, and kept past the first message
	if got := e.call(userA, "PATCH", threads+"/"+id, map[string]any{"title": " Night shots "}, 200); got["title"] != "Night shots" || got["auto"] != false {
		t.Fatal("renamed, Auto as it was", got)
	}
	if got := e.call(userA, "PATCH", threads+"/"+id, map[string]any{"auto": true}, 200); got["auto"] != true {
		t.Fatal(got)
	}
	e.turns()
	e.call(userA, "POST", threads+"/"+id+"/messages", map[string]any{"kind": "message", "client_id": tabA, "text": "go",
		"screen": screen("/", "generate")}, 202)
	sent := e.turns()
	if len(sent) != 1 || !sent[0].Data.Settings.Auto {
		t.Fatal("the switch travels with the turn", sent)
	}
	if got := e.call(userA, "GET", threads+"/"+id, nil, 200); got["title"] != "Night shots" {
		t.Fatal("a renamed chat keeps its title past its first message", got)
	}
	var lim map[string]any
	_ = json.Unmarshal(sent[0].Data.Settings.Limits, &lim)
	if lim["auto_takes_per_hour"] != float64(40) || lim["auto_gpu_minutes_per_hour"] != float64(120) {
		t.Fatal("the default caps travel too", lim)
	}
	// the admin's caps: out of range is 422; a PUT without them keeps them
	path := "/v1/studio/admin/assistant"
	base := map[string]any{"model_calls_per_day": 10, "tokens_per_day": 1000, "look_at_per_hour": 1, "messages_per_minute": 9}
	with := func(k string, v int) map[string]any {
		m := map[string]any{k: v}
		for bk, bv := range base {
			m[bk] = bv
		}
		return map[string]any{"enabled": true, "provider": "ollama", "limits": m}
	}
	e.call(admin, "PUT", path, with("auto_takes_per_hour", 1001), 422)
	e.call(admin, "PUT", path, with("auto_gpu_minutes_per_hour", -1), 422)
	e.call(admin, "PUT", path, with("auto_takes_per_hour", 2), 200)
	got := e.call(admin, "PUT", path, map[string]any{"enabled": true, "provider": "ollama", "limits": base}, 200)
	if l := got["limits"].(map[string]any); l["auto_takes_per_hour"] != float64(2) || l["auto_gpu_minutes_per_hour"] != float64(120) {
		t.Fatal(l)
	}
	if got := e.call(userA, "PATCH", threads+"/"+id, map[string]any{"auto": false}, 200); got["auto"] != false {
		t.Fatal(got)
	}
}

// timeAfter is whether RFC 3339 time a is after b.
func timeAfter(a, b string) bool {
	ta, _ := time.Parse(time.RFC3339Nano, a)
	tb, _ := time.Parse(time.RFC3339Nano, b)
	return ta.After(tb)
}
