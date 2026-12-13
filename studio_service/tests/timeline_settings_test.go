// Export settings (API 1.140, plan 61; owner, 2026-12-07: "Approved, build it"): presets and chips resolved on the
// plan (settings reasons, output, hosts and their encoders), refusals by codec, a ProRes export stored as a .mov take
// titled by its name, and the Assistant's export_timeline (no card; out is helm mcp's; from 1.171 upscale is its choice).
package tests

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/micro"

	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

func TestTimelineExportSettings(t *testing.T) {
	e := setup(t)
	group := &micro.NatsJetStreamGroup{}
	studio.NewProjector(e.pool).MountMedia(group)
	encoders := func(list ...string) {
		value, _ := json.Marshal(map[string]any{"schema_version": 1, "host": "fake", "env": "fake", "state": "idle", "run_id": nil,
			"updated_at": time.Now().UTC(), "published_by": "test", "media": map[string]any{"ffmpeg": "7.1", "encoders": list}})
		if err := e.registry.SetHost("fake.fake", value); err != nil {
			t.Fatal(err)
		}
	}
	a, b := e.clipTake(userA, 2, true, nil), e.clipTake(userA, 1, true, nil)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{a, b}, "name": "Fox"}, 201)
	base := "/v1/studio/timelines/" + tl["id"].(string)
	encoders("libx264")

	plan := e.call(userA, "POST", base+"/export/plan", map[string]any{"settings": map[string]any{"preset": "prores_master"}}, 200)
	blocked, reasons := plan["blocked"].([]any), plan["reasons"].([]any)
	if len(blocked) != 1 || blocked[0].(map[string]any)["message"] != "no live host can export ProRes" || plan["encoder"] != nil ||
		fmt.Sprint(reasons[0]) != "map[clip:<nil> code:settings message:ProRes 422 HQ setting:video]" ||
		plan["output"].(map[string]any)["container"] != "mov" || plan["settings"].(map[string]any)["quality"] != nil ||
		fmt.Sprint(plan["hosts"]) != "[map[encoders:[libx264] env:fake host:fake]]" {
		t.Fatal(plan)
	}
	for body, want := range map[string]string{
		`{"host": "fake", "settings": {"video": "hevc"}}`:         "host fake cannot export HEVC",
		`{"settings": {"preset": "reel"}}`:                        "Reel 9:16 needs a 9:16 sequence",
		`{"settings": {"range": {"in": 2, "out": 9}}}`:            "the range must be inside the sequence, at least one frame",
		`{"settings": {"video": "av1"}}`:                          "settings.video must be h264, hevc or prores",
		`{"settings": {"preset": "match", "audio": {"kbps": 1}}}`: "settings.audio.kbps must be 128, 192, 256 or 384",
	} {
		var raw map[string]any
		_ = json.Unmarshal([]byte(body), &raw)
		if out := e.call(userA, "POST", base+"/export/plan", raw, 422); out["detail"] != want {
			t.Fatal(body, out)
		}
	}
	// Match sequence keeps the copy; a size, a rate and Quality High are settings reasons, in that order
	plan = e.call(userA, "POST", base+"/export/plan", map[string]any{"settings": map[string]any{}}, 200)
	if plan["stream_copy"] != true || plan["encoder"] != "libx264" || plan["output"].(map[string]any)["audio_bitrate"] != float64(192000) {
		t.Fatal(plan)
	}
	plan = e.call(userA, "POST", base+"/export/plan", map[string]any{"settings": map[string]any{"size": "1080p", "fps": 30,
		"quality": "high"}}, 200)
	var words []string
	for _, r := range plan["reasons"].([]any)[:3] {
		words = append(words, r.(map[string]any)["message"].(string))
	}
	if plan["stream_copy"] != false || strings.Join(words, " · ") != "1920 × 960 · 30 fps, sequence 24 · Quality High" ||
		plan["frames"] != float64(90) || plan["output"].(map[string]any)["video_bitrate"] != float64(12000000) {
		t.Fatal(plan)
	}

	encoders("libx264", "prores_ks")
	job := e.call(userA, "POST", base+"/export", map[string]any{"revision": 1, "settings": map[string]any{"preset": "prores_master",
		"name": " Master "}}, 202)
	jobID := job["id"].(string)
	if s := job["settings"].(map[string]any); s["video"] != "prores" || s["name"] != "Master" || job["mode"] != "conform" {
		t.Fatal(job)
	}
	_, sent := e.relay()
	var command struct {
		Export map[string]any `json:"export"`
	}
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	args := fmt.Sprint(command.Export["args"])
	if command.Export["video_codec"] != "prores" || !strings.Contains(args, "-pix_fmt yuv422p10le") || !strings.Contains(args, "-f mov") ||
		!strings.Contains(args, "-b:a 384k") {
		t.Fatal(command.Export)
	}
	prefix := "u/" + userA + "/exports/" + jobID + "/"
	frame := func(name string) map[string]any {
		return map[string]any{"key": prefix + name, "width": 256, "height": 128, "bytes": 9}
	}
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "running", "encoder": "prores_ks"})
	e.media(group, userA, jobID, "status", 2, map[string]any{"status": "succeeded", "encoder": "prores_ks", "result": map[string]any{
		"key": prefix + "export.mov", "width": 256, "height": 128, "bytes": 9000000, "mode": "conform",
		"video": map[string]any{"duration_s": 3, "fps": 24, "frames": 72, "has_audio": true,
			"poster": frame("export.poster.png"), "last": frame("export.last.png")}}})
	got := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	if got["status"] != "succeeded" || got["take_id"] == nil {
		t.Fatal(got)
	}
	take := e.call(userA, "GET", "/v1/studio/takes/"+got["take_id"].(string), nil, 200)
	if take["title"] != "Master" || take["content_type"] != "video/quicktime" {
		t.Fatal(take)
	}

	// the Assistant's export_timeline: plan_only, the helm mcp args refused, then an export without settings
	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	n := 0
	ask := func(args map[string]any) message.ToolsReply {
		n++
		raw, _ := json.Marshal(args)
		return e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread,
			CallID: fmt.Sprintf("%s:1:%d", thread, n), Tool: "export_timeline", Args: raw})
	}
	id := tl["id"].(string)
	if r := ask(map[string]any{"timeline_id": id, "out": "/tmp/x.mp4"}); r.Code != "invalid" || r.Error != "args: out is helm mcp only" {
		t.Fatal(r)
	}
	// API 1.171: upscale is the Upscale card's choice (its plan's rows); a model outside the choices is invalid
	if r := ask(map[string]any{"timeline_id": id, "upscale": map[string]any{"model": "best"}}); r.Code != "invalid" ||
		!strings.Contains(r.Error, "upscale.model must be auto, anime, general, natural, 3b or 7b") {
		t.Fatal(r)
	}
	r := ask(map[string]any{"timeline_id": id, "plan_only": true, "upscale": map[string]any{"model": "auto"}})
	if raw, _ := json.Marshal(r.Result); r.Code != "" || !strings.Contains(string(raw), `"upscales":[{"model":"auto"`) {
		t.Fatal(r)
	}
	r = ask(map[string]any{"timeline_id": id, "plan_only": true, "settings": map[string]any{"preset": "youtube_1080p"}})
	raw, _ := json.Marshal(r.Result)
	if r.Code != "" || r.Preview != nil || !strings.Contains(string(raw), `"preset":"youtube_1080p"`) || strings.Contains(string(raw), `"job"`) {
		t.Fatal(r)
	}
	r = ask(map[string]any{"timeline_id": id})
	raw, _ = json.Marshal(r.Result)
	var out struct {
		Job map[string]any `json:"job"`
	}
	_ = json.Unmarshal(raw, &out)
	if r.Code != "" || out.Job["status"] != "queued" || out.Job["mode"] != "copy" || !strings.Contains(string(raw), `"settings":null`) {
		t.Fatal(r)
	}
}

// Save to (API 1.171, plan 82 section 9): download keeps no take (made already deleted), the job hands back the
// file's url, take_id null, save on the job; the Assistant refuses download.
func TestTimelineExportDownload(t *testing.T) {
	e := setup(t)
	group := &micro.NatsJetStreamGroup{}
	studio.NewProjector(e.pool).MountMedia(group)
	e.mediaHost(0)
	a := e.clipTake(userA, 2, true, nil)
	tl := e.call(userA, "POST", "/v1/studio/timelines", map[string]any{"take_ids": []string{a}, "name": "Fox"}, 201)
	base := "/v1/studio/timelines/" + tl["id"].(string)
	if out := e.call(userA, "POST", base+"/export", map[string]any{"revision": 1, "save": "disk"}, 422); out["detail"] != "save must be gallery or download" {
		t.Fatal(out)
	}
	job := e.call(userA, "POST", base+"/export", map[string]any{"revision": 1, "save": "download"}, 202)
	jobID := job["id"].(string)
	if job["save"] != "download" || job["url"] != nil {
		t.Fatal(job)
	}
	e.relay()
	prefix := "u/" + userA + "/exports/" + jobID + "/"
	frame := func(name string) map[string]any {
		return map[string]any{"key": prefix + name, "width": 256, "height": 128, "bytes": 9}
	}
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "succeeded", "encoder": "libx264", "result": map[string]any{
		"key": prefix + "export.mp4", "width": 256, "height": 128, "bytes": 9000000, "mode": "copy",
		"video": map[string]any{"duration_s": 2, "fps": 24, "frames": 48, "has_audio": true,
			"poster": frame("export.poster.png"), "last": frame("export.last.png")}}})
	got := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	url, _ := got["url"].(string)
	if got["status"] != "succeeded" || got["take_id"] != nil || got["save"] != "download" ||
		!strings.Contains(url, "/files/"+prefix+"export.mp4?") {
		t.Fatal(got)
	}
	var deleted int
	if err := common.System(t.Context(), e.pool, func(tx pgx.Tx) error {
		return tx.QueryRow(t.Context(), `SELECT count(*) FROM takes WHERE key = $1 AND deleted_at IS NOT NULL`,
			prefix+"export.mp4").Scan(&deleted)
	}); err != nil || deleted != 1 {
		t.Fatal(deleted, err)
	}
	list := e.call(userA, "GET", base+"/exports", nil, 200)["jobs"].([]any)
	if l := list[0].(map[string]any); l["url"] != url || l["save"] != "download" {
		t.Fatal(list)
	}
	// past the hour the sweep took the file: no url
	if err := common.System(t.Context(), e.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(t.Context(), `UPDATE media_jobs SET finished_at = now() - interval '2 hours' WHERE id = $1`, jobID)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if got := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200); got["url"] != nil {
		t.Fatal(got)
	}

	e.assistantOn()
	thread := e.call(userA, "POST", "/v1/studio/assistant/threads", map[string]any{"client_id": tabA}, 201)["id"].(string)
	raw, _ := json.Marshal(map[string]any{"timeline_id": tl["id"], "save": "download"})
	r := e.service.Tool(context.Background(), &message.ToolsRequest{OwnerID: userA, ThreadID: thread, CallID: thread + ":1:1",
		Tool: "export_timeline", Args: raw})
	if r.Code != "invalid" || r.Error != "args: save download is helm mcp only" {
		t.Fatal(r)
	}
}
