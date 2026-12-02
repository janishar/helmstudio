package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// API 1.131: wait_run's format saves an audio output as MP3 or WAV through POST /takes/{id}/file, waiting for its
// job; other outputs as stored; a failed job is the error.
func TestDownloadAudioFormat(t *testing.T) {
	defer func(p time.Duration) { pollEvery = p }(pollEvery)
	pollEvery = time.Millisecond
	posts, gets, fail := 0, 0, false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method + " " + r.URL.Path {
		case "POST /v1/studio/takes/ta/file":
			var b map[string]string
			_ = json.NewDecoder(r.Body).Decode(&b)
			posts++
			if posts == 1 {
				w.WriteHeader(http.StatusAccepted)
				fmt.Fprintf(w, `{"format":%q,"name":"Night song.%s","job":{"id":"j1","status":"queued"}}`, b["format"], b["format"])
				return
			}
			fmt.Fprintf(w, `{"format":%q,"name":"Night song.%s","url":"/files/a.%s"}`, b["format"], b["format"], b["format"])
		case "GET /v1/studio/media-jobs/j1":
			gets++
			if fail {
				fmt.Fprint(w, `{"id":"j1","status":"failed","failure":{"class":"ffmpeg","detail":"this ffmpeg cannot write MP3"}}`)
			} else if gets < 2 {
				fmt.Fprint(w, `{"id":"j1","status":"running"}`)
			} else {
				fmt.Fprint(w, `{"id":"j1","status":"succeeded"}`)
			}
		case "GET /files/a.mp3", "GET /files/img.png":
			io.WriteString(w, r.URL.Path)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	c := &client{cfg: config{URL: srv.URL}, http: srv.Client()}
	r := run{ID: "r1", Outputs: []runOutput{{Index: 0, Kind: "audio", Key: "u/o/runs/r1/0.wav", URL: "/files/a.wav", TakeID: "ta"},
		{Index: 1, Kind: "image", Key: "u/o/runs/r1/1.png", URL: "/files/img.png", TakeID: "ti"}}}
	dir := t.TempDir()
	var log strings.Builder
	if err := c.download(context.Background(), r, dir, "mp3", &log); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "r1_Night song.mp3")); err != nil || string(b) != "/files/a.mp3" || posts != 2 || gets != 2 {
		t.Fatalf("%q %v posts %d gets %d", b, err, posts, gets)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "r1_1.png")); err != nil || string(b) != "/files/img.png" {
		t.Fatalf("%q %v", b, err)
	}
	posts, gets, fail = 0, 0, true
	if err := c.download(context.Background(), r, dir, "mp3", io.Discard); err == nil || !strings.Contains(err.Error(), "cannot write MP3") {
		t.Fatal(err)
	}
}
