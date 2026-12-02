// Audio downloads (API 1.131, contracts/README.md "Audio downloads"): the stored file when it is the format, else
// the audio job (idempotent per take and format, replaced after a failure) and its converted file.
package tests

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/helmstudio/helmgo/micro"

	"github.com/helmstudio/studio_service/api/studio"
)

func TestTakeFile(t *testing.T) {
	e := setup(t)
	group := &micro.NatsJetStreamGroup{}
	p := studio.NewProjector(e.pool)
	p.Store = e.store
	p.MountMedia(group)
	audio, video := e.audioTake(userA, 3), e.clipTake(userA, 2, true, nil)
	e.exec(`UPDATE takes SET title = 'Night: song/1' WHERE id = $1`, audio)
	file := func(user, take, format string, want int) map[string]any {
		return e.call(user, "POST", "/v1/studio/takes/"+take+"/file", map[string]any{"format": format}, want)
	}

	// as stored: the take's own file, no job, no host needed
	if out := file(userA, audio, "wav", 200); out["name"] != "Night- song-1.wav" || !strings.Contains(out["url"].(string), audio) {
		t.Fatal(out)
	}
	file(userA, audio, "flac", 422)
	if out := file(userA, video, "mp3", 422); out["detail"] != "take "+video+" is not audio" {
		t.Fatal(out)
	}
	file(userB, audio, "mp3", 404)
	file(userA, "nope", "mp3", 404)
	file(userA, audio, "mp3", 409) // no media env
	e.mediaHost(0)

	out := file(userA, audio, "mp3", 202)
	job := out["job"].(map[string]any)
	if out["name"] != "Night- song-1.mp3" || job["kind"] != "audio" || job["format"] != "mp3" || job["source_take_id"] != audio {
		t.Fatal(out)
	}
	if same := file(userA, audio, "mp3", 202)["job"].(map[string]any); same["id"] != job["id"] {
		t.Fatal("not idempotent", job, same)
	}
	jobID := job["id"].(string)
	prefix := "u/" + userA + "/audio/" + jobID + "/"
	_, sent := e.relay()
	var command struct {
		Kind         string              `json:"kind"`
		Inputs       []map[string]string `json:"inputs"`
		OutputPrefix string              `json:"output_prefix"`
		Audio        map[string]string   `json:"audio"`
	}
	_ = json.Unmarshal(sent[len(sent)-1].Data, &command)
	if command.Kind != "audio" || len(command.Inputs) != 1 || command.Inputs[0]["kind"] != "audio" ||
		command.OutputPrefix != prefix || command.Audio["format"] != "mp3" {
		t.Fatal(command)
	}

	// a failed job is replaced by a new one
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "failed",
		"failure": map[string]any{"class": "ffmpeg", "detail": "this ffmpeg cannot write MP3"}})
	again := file(userA, audio, "mp3", 202)["job"].(map[string]any)
	if again["id"] == jobID {
		t.Fatal("a failed job was answered again", again)
	}
	jobID, prefix = again["id"].(string), "u/"+userA+"/audio/"+again["id"].(string)+"/"

	// a result outside the job's key fails it; then the right one succeeds and is answered as a url
	e.media(group, userA, jobID, "status", 1, map[string]any{"status": "running"})
	e.media(group, userA, jobID, "status", 2, map[string]any{"status": "succeeded", "result": map[string]any{
		"key": prefix + "audio.mp3", "bytes": 4800, "etag": "8b9caefd0c1e4a7b9d2f3e4a5b6c7d8e"}})
	done := e.call(userA, "GET", "/v1/studio/media-jobs/"+jobID, nil, 200)
	if done["status"] != "succeeded" || done["take_id"] != nil {
		t.Fatal(done)
	}
	if out := file(userA, audio, "mp3", 200); !strings.Contains(out["url"].(string), prefix+"audio.mp3") || out["job"] != nil {
		t.Fatal(out)
	}
	// WAV of an MP3 upload is converted
	e.exec(`UPDATE takes SET content_type = 'audio/mpeg' WHERE id = $1`, audio)
	file(userA, audio, "mp3", 200)
	if out := file(userA, audio, "wav", 202); out["job"].(map[string]any)["format"] != "wav" {
		t.Fatal(out)
	}
}
