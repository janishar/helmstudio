package tests

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// Assistant background runs (API 1.169, plan 80; contracts/README.md, Assistant: background runs): an await answered
// still_running watches the run; its end is the chat's result card, a run_done turn in Auto (once idle) or on Continue,
// and the next message carries it otherwise. A stopped wait never continues by itself.
func TestAssistantBackgroundRuns(t *testing.T) {
	e := setup(t)
	e.assistantOn()
	threads := "/v1/studio/assistant/threads"
	id := e.call(userA, "POST", threads, map[string]any{"client_id": tabA}, 201)["id"].(string)
	msgs := threads + "/" + id + "/messages"
	seq := 0
	thread := func() map[string]any { return e.call(userA, "GET", threads+"/"+id, nil, 200) }
	card := func(runID string) map[string]any {
		for _, raw := range thread()["entries"].([]any) {
			if entry := raw.(map[string]any); entry["kind"] == "run" && entry["run"].(map[string]any)["run_id"] == runID {
				return entry["run"].(map[string]any)
			}
		}
		return nil
	}
	stoppedResult := false // the tab's result says Stop (its stop POST lost the race)
	// a message, a park on an await of the run, its result still_running (moved to the background), the turn ends
	moved := func(turn int, title string, stop bool) (string, string) {
		runID, sessionID := e.newRun(userA)
		e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "make " + title, "screen": screen("/", "generate")}, 202)
		turn++
		seq++
		call := fmt.Sprintf("%s:%d:0", id, turn)
		args := map[string]any{"what": "run", "id": runID}
		if title != "" {
			args["title"] = title
		}
		raw, _ := json.Marshal(map[string]any{"id": call, "name": "await", "args": args})
		e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Actions: []json.RawMessage{raw}})
		if stop { // Stop, then the tab's results (P1: the await answers still_running at once)
			e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA}, 202)
		}
		e.call(userA, "POST", msgs, map[string]any{"kind": "results", "client_id": tabA, "turn": turn, "results": []any{
			map[string]any{"id": call, "status": "still_running", "line": map[string]any{"text": "Running", "undo": false},
				"result": map[string]any{"run_id": runID, "background": true, "stopped": stoppedResult}}}}, 202)
		seq++
		e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn + 1, Seq: seq, Text: "Running.", Done: true})
		return runID, sessionID
	}
	finish := func(runID, sessionID string) {
		e.takeOf(userA, sessionID, runID)
		e.emit(userA, sessionID, runID, "status", 3, map[string]any{"status": "succeeded"})
	}

	// 1. Auto off: the line, the count, then the card with Continue; no turn by itself
	one, s1 := moved(0, "Shot 2", false)
	e.turns()
	got := thread()
	if got["running"] != float64(1) || got["state"] != "idle" {
		t.Fatal("one running", got)
	}
	if c := card(one); c["state"] != "running" || c["title"] != "Shot 2" || c["continue"] != false {
		t.Fatal(c)
	}
	for _, raw := range got["entries"].([]any) { // the wait handed to the background did its part
		if e := raw.(map[string]any); e["kind"] == "line" && e["line"].(map[string]any)["status"] != "done" {
			t.Fatal("background line", e)
		}
	}
	finish(one, s1)
	if got := thread(); got["running"] != float64(0) {
		t.Fatal("none running", got)
	}
	c := card(one)
	if c["state"] != "done" || c["continue"] != true || len(c["take_ids"].([]any)) != 1 || c["took_s"] == nil {
		t.Fatal(c)
	}
	if sent := e.turns(); len(sent) != 0 {
		t.Fatal("no turn while Auto is off", sent)
	}
	// Continue: 422 bad id, another user's chat 404, stop with a run 422; then a run_done turn; again: nothing to continue
	e.call(userA, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabA, "run_id": "x"}, 422)
	e.call(userA, "POST", msgs, map[string]any{"kind": "stop", "client_id": tabA, "run_id": one}, 422)
	e.call(userB, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabA, "run_id": one}, 404)
	if got := e.call(userA, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabB, "run_id": one}, 202)["thread"].(map[string]any); got["state"] != "working" || got["client_id"] != tabB {
		t.Fatal("Continue starts the turn in its tab", got)
	}
	sent := e.turns()
	if len(sent) != 1 || sent[0].Data.Input["kind"] != "run_done" {
		t.Fatal(sent)
	}
	runs := sent[0].Data.Input["runs"].([]any)
	if r := runs[0].(map[string]any); len(runs) != 1 || r["run_id"] != one || r["status"] != "succeeded" || r["title"] != "Shot 2" || len(r["take_ids"].([]any)) != 1 {
		t.Fatal(runs)
	}
	if c := card(one); c["continue"] != false {
		t.Fatal("read: no Continue", c)
	}
	e.call(userA, "POST", msgs, map[string]any{"kind": "continue", "client_id": tabA, "run_id": one}, 409)
	seq++
	turn := sent[0].Data.Turn
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Text: "Shot 2 is done.", Done: true})

	// 2. Auto on, idle: its end starts a run_done turn at once; the title falls back to the workflow's
	e.call(userA, "PATCH", threads+"/"+id, map[string]any{"auto": true}, 200)
	two, s2 := moved(turn, "", false)
	e.turns()
	if c := card(two); c["title"] != "Echo" {
		t.Fatal("the workflow's title", c)
	}
	finish(two, s2)
	sent = e.turns()
	if len(sent) != 1 || sent[0].Data.Input["kind"] != "run_done" || !sent[0].Data.Settings.Auto || thread()["state"] != "working" {
		t.Fatal("Auto goes on", sent)
	}
	turn = sent[0].Data.Turn

	// 3. Auto on, busy: it ends while the turn works; the turn's end starts it
	seq++
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Done: true})
	three, s3 := moved(turn, "Shot 3", false)
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "next", "screen": screen("/")}, 202)
	e.turns()
	turn += 3
	finish(three, s3)
	if sent := e.turns(); len(sent) != 0 || card(three)["continue"] != true {
		t.Fatal("waits for the turn", sent)
	}
	seq++
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Done: true})
	if sent := e.turns(); len(sent) != 1 || sent[0].Data.Input["kind"] != "run_done" {
		t.Fatal("started at the turn's end", sent)
	}
	turn++
	seq++
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Done: true})

	// 4. a stopped wait: never by itself; the next message carries it
	four, s4 := moved(turn, "Shot 4", true)
	if n := e.count(`SELECT count(*) FROM assistant_runs WHERE run_id = $1 AND stopped`, four); n != 1 {
		t.Fatal("stopped", n)
	}
	e.turns()
	finish(four, s4)
	if sent := e.turns(); len(sent) != 0 || card(four)["continue"] != true {
		t.Fatal("stopped: Continue only", sent)
	}
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "and now?", "screen": screen("/")}, 202)
	sent = e.turns()
	if len(sent) != 1 || sent[0].Data.Input["runs"] == nil || card(four)["continue"] != false {
		t.Fatal("the message carries it", sent)
	}
	turn = sent[0].Data.Turn
	seq++
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Done: true})

	// 5. Auto on, Stop known only from the result: still a stopped wait, no turn by itself
	e.call(userA, "PATCH", threads+"/"+id, map[string]any{"auto": true}, 200)
	stoppedResult = true
	five, s5 := moved(turn, "Shot 5", false)
	if n := e.count(`SELECT count(*) FROM assistant_runs WHERE run_id = $1 AND stopped`, five); n != 1 {
		t.Fatal("stopped by its result", n)
	}
	e.turns()
	finish(five, s5)
	if sent := e.turns(); len(sent) != 0 || card(five)["continue"] != true {
		t.Fatal("stopped by its result: Continue only", sent)
	}

	// 6. Auto off, a steer becomes the next turn: it carries the runs that ended meanwhile
	e.call(userA, "PATCH", threads+"/"+id, map[string]any{"auto": false}, 200)
	stoppedResult = false
	six, s6 := moved(turn+2, "Shot 6", false)
	e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "next", "screen": screen("/")}, 202)
	sent = e.turns()
	turn = sent[len(sent)-1].Data.Turn // after the moved wait's own turn
	if got := e.call(userA, "POST", msgs, map[string]any{"kind": "message", "client_id": tabA, "text": "and this", "screen": screen("/")}, 202); got["steer"] != true {
		t.Fatal("a steer", got)
	}
	e.steers()
	finish(six, s6)
	seq++
	e.step(userA, message.AssistantStep{ThreadID: id, Turn: turn, Seq: seq, Done: true})
	sent = e.turns()
	if len(sent) != 1 || sent[0].Data.Input["runs"] == nil || card(six)["continue"] != false {
		t.Fatal("the steer's turn carries it", sent)
	}
	// the chat's watches go with it
	e.call(userA, "DELETE", threads+"/"+id, nil, 204)
	if n := e.count(`SELECT count(*) FROM assistant_runs`); n != 0 {
		t.Fatal(n)
	}
}
