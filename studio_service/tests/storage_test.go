// Storage (API 1.167, contracts/README.md "Storage"): GET /storage's takes under row-level security (a user's own, an
// admin's every user's), the admin's database and hosts, and the measure and clear asks.
package tests

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/message"
)

func TestStorage(t *testing.T) {
	e := setup(t)
	take := func(owner, kind string, bytes int, extra string, deleted bool) {
		id := utility.NewID()
		e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, deleted_at)
			VALUES ($1, $2, $3, 'upload', 't', 'u/x', 'application/octet-stream', $4, true,
			CASE WHEN $5 THEN clock_timestamp() END)`, id, owner, kind, bytes, deleted)
		if extra != "" {
			e.exec(`UPDATE takes SET `+extra+` WHERE id = $1`, id)
		}
	}
	take(userA, "video", 1000, `video = '{"poster": {"key": "p", "bytes": 50}}', thumb = '{"key": "t", "bytes": 5}'`, false)
	take(userA, "image", 100, `svg = '{"key": "s", "bytes": 7}'`, false)
	take(userA, "audio", 300, `score = '{"key": "a", "bytes": 3}'`, false)
	take(userA, "image", 40, "", true)
	take(userB, "image", 9000, "", false)
	e.exec(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready)
		VALUES ($1, $2, 'image', 'upload', 't', 'k', 'image/png', 77, false)`, utility.NewID(), userA) // not ready

	kinds := func(out map[string]any) map[string][2]float64 {
		got := map[string][2]float64{}
		for _, k := range out["takes"].(map[string]any)["kinds"].([]any) {
			k := k.(map[string]any)
			got[k["kind"].(string)] = [2]float64{k["count"].(float64), k["bytes"].(float64)}
		}
		return got
	}
	a := e.call(userA, "GET", "/v1/studio/storage", nil, 200)
	takes := a["takes"].(map[string]any)
	if got := kinds(a); got["video"] != [2]float64{1, 1000} || got["image"] != [2]float64{1, 100} ||
		got["audio"] != [2]float64{1, 300} || got["thumbnails"] != [2]float64{3, 65} {
		t.Fatalf("A's kinds: %v", got)
	}
	if takes["count"] != 3.0 || takes["bytes"] != 1465.0 || a["hosts"] != nil || a["database_bytes"] != nil {
		t.Fatalf("A: %v", a)
	}
	if d := takes["deleted"].(map[string]any); d["count"] != 1.0 || d["bytes"] != 40.0 {
		t.Fatalf("A's deleted: %v", d)
	}
	b := e.call(userB, "GET", "/v1/studio/storage", nil, 200)["takes"].(map[string]any)
	if b["bytes"] != 9000.0 || b["deleted"] != nil {
		t.Fatalf("B: %v", b)
	}

	// admin: every user's, the database, the hosts with a report
	e.modelHost("torch", time.Now(), nil, map[string]any{"storage": map[string]any{"measuring": false,
		"measured_at": "2026-12-13T10:00:00Z", "disks": []any{map[string]any{"name": "This Mac", "root": "/", "connected": true}},
		"caches": map[string]any{"bytes": 30, "loras": 20, "downloads": 10}}})
	all := e.call(admin, "GET", "/v1/studio/storage", nil, 200)
	if all["takes"].(map[string]any)["bytes"] != 10465.0 || all["database_bytes"].(float64) <= 0 {
		t.Fatalf("admin: %v", all)
	}
	hosts := all["hosts"].([]any)
	if len(hosts) != 1 {
		t.Fatalf("hosts: %v", hosts)
	}
	h := hosts[0].(map[string]any)
	if h["host"] != "mac" || h["online"] != true || h["bytes"] != 30+10465+all["database_bytes"].(float64) {
		t.Fatalf("mac: %v", h)
	}
	// GET /hosts never carries the report
	raw, _ := json.Marshal(e.call(admin, "GET", "/v1/studio/hosts", nil, 200))
	if strings.Contains(string(raw), `"storage"`) {
		t.Fatalf("hosts leaks storage: %s", raw)
	}

	// the asks: admin only, 404 unknown host, 422 bad body, 503 offline, 202 with the hosts asked
	measure, clear := "/v1/studio/admin/storage/measure", "/v1/studio/admin/storage/clear-caches"
	e.call(userA, "POST", measure, nil, 403)
	e.call(userA, "POST", clear, map[string]any{"host": "mac"}, 403)
	e.call(admin, "POST", measure, map[string]any{"host": "nowhere"}, 404)
	e.call(admin, "POST", clear, map[string]any{}, 422)
	e.call(admin, "POST", measure, map[string]any{"host": "mac", "x": 1}, 422)
	e.call(admin, "POST", measure, nil, 503) // no runner reachable
	var asked []message.StorageRequest
	e.service.SetStorageAsk(func(_ context.Context, host string, req message.StorageRequest) (message.StorageReply, error) {
		if host != "mac" {
			return message.StorageReply{}, errors.New("no answer")
		}
		asked = append(asked, req)
		return message.StorageReply{Accepted: true}, nil
	})
	if out := e.call(admin, "POST", measure, nil, 202); len(out["hosts"].([]any)) != 1 {
		t.Fatalf("measure all: %v", out)
	}
	e.call(admin, "POST", measure, map[string]any{"host": "fake"}, 503)
	e.call(admin, "POST", clear, map[string]any{"host": "mac"}, 202)
	if len(asked) != 2 || asked[0].Action != "measure" || asked[1].Action != "clear" {
		t.Fatalf("asked: %v", asked)
	}
}
