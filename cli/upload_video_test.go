package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	pngenc "image/png"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// API 1.152 (alpha.13 row 3): helm mcp upload sends an H.264 mp4 with ffprobe's facts and ffmpeg's frame 0 as the
// poster, PUT to its own link; another codec is refused before anything is sent.
func TestMCPUploadVideo(t *testing.T) {
	f, cs, _ := mcpSession(t, "")
	var bodies []map[string]any
	f.extra["POST /v1/studio/uploads"] = func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		bodies = append(bodies, b)
		p := b["video"].(map[string]any)["poster"].(map[string]any)
		w.WriteHeader(201)
		fmt.Fprintf(w, `{"take_id":"t1","upload_url":"/files/u/o1/uploads/t1.png?exp=1&bytes=%v&ct=video%%2Fmp4&sig=ok",
			"poster_upload_url":"/files/u/o1/uploads/t1.png?exp=1&bytes=%v&ct=%s&sig=ok","content_type":"video/mp4","bytes":1,
			"expires_at":"2026-01-01T00:00:00Z"}`, b["bytes"], p["bytes"], url.QueryEscape(p["content_type"].(string)))
	}
	dir := t.TempDir()
	clip := filepath.Join(dir, "street.mp4")
	if err := os.WriteFile(clip, []byte("\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2"), 0o600); err != nil {
		t.Fatal(err)
	}
	var poster bytes.Buffer
	if err := pngenc.Encode(&poster, image.NewGray(image.Rect(0, 0, 8, 6))); err != nil {
		t.Fatal(err)
	}
	defer func(p func(string) (videoInfo, error), x func(string, string) error) { probeVideo, extractFrame = p, x }(probeVideo, extractFrame)
	codec := "h264"
	probeVideo = func(string) (videoInfo, error) {
		return videoInfo{Width: 8, Height: 6, DurationS: 2, FPS: 24, Frames: 48, HasAudio: true, Codec: codec}, nil
	}
	extractFrame = func(_, out string) error { return os.WriteFile(out, poster.Bytes(), 0o600) }
	if res, _ := call(t, cs, "upload", map[string]any{"path": clip}); res.IsError {
		t.Fatal(text(res))
	}
	want := fmt.Sprintf("[map[bytes:24 content_type:video/mp4 filename:street.mp4 height:6 video:map[duration_s:2 fps:24 frames:48 has_audio:true poster:map[bytes:%d content_type:image/png height:6 width:8]] width:8]]", poster.Len())
	if fmt.Sprint(bodies) != want {
		t.Fatalf("bodies %v\nwant %v", bodies, want)
	}
	if len(f.puts) != 2 || !bytes.Equal(f.puts[0], poster.Bytes()) { // the poster first (its link expires sooner), to its own link
		t.Fatalf("poster not PUT first: %q", f.puts)
	}
	codec = "hevc"
	res, _ := call(t, cs, "upload", map[string]any{"path": clip})
	if !res.IsError || !strings.Contains(text(res), "is hevc: convert it to MP4 (H.264)") || len(bodies) != 1 {
		t.Fatalf("hevc: %s", text(res))
	}
}

// A portrait phone mp4 (rotation -90 or rotate 90) is its display size, as ffmpeg's upright poster.
func TestParseProbeRotation(t *testing.T) {
	for _, extra := range []string{`"side_data_list":[{"rotation":-90}]`, `"tags":{"rotate":"90"}`, `"tags":{"rotate":"180"}`} {
		b := `{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080,"avg_frame_rate":"30/1","nb_frames":"60","duration":"2",` + extra + `}],"format":{}}`
		v, err := parseProbe([]byte(b))
		if err != nil {
			t.Fatal(err)
		}
		want := [2]int{1080, 1920}
		if strings.Contains(extra, "180") {
			want = [2]int{1920, 1080}
		}
		if [2]int{v.Width, v.Height} != want {
			t.Fatalf("%s: %dx%d", extra, v.Width, v.Height)
		}
	}
}
