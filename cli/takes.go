package main

import (
	"cmp"
	"context"
	"encoding/binary"
	"flag"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

type take struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Source    string `json:"source"`
	Title     string `json:"title"`
	Width     *int   `json:"width"`
	Height    *int   `json:"height"`
	CreatedAt string `json:"created_at"`
	Starred   bool   `json:"starred"`
	Video     *struct {
		DurationS float64 `json:"duration_s"`
	} `json:"video"` // a video take only
	Audio *struct {
		DurationS float64 `json:"duration_s"`
	} `json:"audio"` // an audio take only
	Sound string `json:"sound"` // API 1.79, an audio take's class: music, sound or voice
}

func (t take) line() string {
	size, star, length := "-", " ", "-"
	if t.Width != nil && t.Height != nil {
		size = fmt.Sprintf("%dx%d", *t.Width, *t.Height)
	}
	if t.Starred {
		star = "*"
	}
	if t.Video != nil {
		length = fmt.Sprintf("%.1fs", t.Video.DurationS)
	} else if t.Audio != nil {
		length = fmt.Sprintf("%.1fs", t.Audio.DurationS)
	}
	kind := t.Kind
	if t.Sound != "" { // API 1.79: an audio take shows its class (music, sound, voice)
		kind = t.Sound
	}
	return fmt.Sprintf("%s %s %-5s %-6s %-9s %-6s %s %s", t.ID, star, kind, t.Source, size, length, t.CreatedAt, t.Title)
}

// takes lists one page of the caller's gallery, newest first.
func takesCmd(args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("takes", flag.ContinueOnError)
	fs.SetOutput(stderr)
	q := url.Values{}
	for flagName, param := range map[string]string{"kind": "kind", "source": "source", "session": "session_id", "q": "q", "cursor": "cursor"} {
		usage := "filter: " + param
		if param == "kind" {
			usage = "filter: image, video, audio, or (API 1.79) music, sound or voice"
		}
		fs.Func(flagName, usage, func(v string) error { q.Set(param, v); return nil })
	}
	starred := fs.Bool("starred", false, "only starred takes")
	limit := fs.Int("limit", 60, "takes per page (1-200)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *starred {
		q.Set("starred", "true")
	}
	q.Set("limit", strconv.Itoa(*limit))
	c, err := loggedIn()
	if err != nil {
		return err
	}
	var page struct {
		Takes      []take  `json:"takes"`
		NextCursor *string `json:"next_cursor"`
	}
	if err := c.call(http.MethodGet, "/v1/studio/takes?"+q.Encode(), nil, http.StatusOK, &page); err != nil {
		return err
	}
	for _, t := range page.Takes {
		fmt.Fprintln(stdout, t.line())
	}
	if page.NextCursor != nil {
		fmt.Fprintf(stdout, "more: --cursor %s\n", *page.NextCursor)
	}
	return nil
}

// upload sends an image or a sound to the gallery.
func uploadCmd(args []string, stdout io.Writer) error {
	fs := flag.NewFlagSet("upload", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	sound := fs.String("sound", "", "audio: music, sound or voice (default voice)")
	duration := fs.Float64("duration", 0, "audio: its length in seconds, when helm cannot read it")
	if err := fs.Parse(args); err != nil || fs.NArg() != 1 {
		return fmt.Errorf("usage: helm upload [--sound music|sound|voice] [--duration s] <file> (an image, a sound or an H.264 mp4)")
	}
	c, err := loggedIn()
	if err != nil {
		return err
	}
	t, err := c.upload(context.Background(), fs.Arg(0), *duration, *sound)
	if err != nil {
		return err
	}
	fmt.Fprintln(stdout, t.line())
	return nil
}

// audioTypes are the sounds studio takes (API 1.19, m4a 1.38), by extension: sniffing cannot tell an mp3 without
// a tag or an m4a from a video.
var audioTypes = map[string]string{".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".flac": "audio/flac"}

// upload stores a png, jpeg or webp image, a wav, mp3, m4a or flac sound, or (API 1.152) an H.264 mp4 video, as a take:
// start the upload, PUT the bytes to the signed link (a video's poster to its own), complete it. A sound needs its
// length: durationS if given, else the WAV or FLAC header, else ffprobe. sound is its class (absent: voice). A video's facts
// are ffprobe's, its poster frame 0 by ffmpeg.
func (c *client) upload(ctx context.Context, file string, durationS float64, sound string) (take, error) {
	var t take
	f, err := os.Open(file)
	if err != nil {
		return t, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return t, err
	}
	var poster fileRef // a video's
	head := make([]byte, 512)
	n, _ := io.ReadFull(f, head)
	ct := http.DetectContentType(head[:n])
	body := map[string]any{"filename": filepath.Base(file), "bytes": st.Size()}
	a, ok := audioTypes[strings.ToLower(filepath.Ext(file))]
	if !ok && ct == "audio/wave" { // a WAV with no or another extension
		a, ok = "audio/wav", true
	}
	if ok {
		ct = a
		if durationS <= 0 {
			if durationS, err = audioLength(f, st.Size(), file); err != nil {
				return t, err
			}
		}
		body["duration_s"] = durationS
		if sound != "" {
			body["sound"] = sound
		}
	} else if sound != "" {
		return t, fmt.Errorf("%s: only audio has a sound class", file)
	} else if ct == "video/mp4" || strings.EqualFold(filepath.Ext(file), ".mp4") {
		ct = "video/mp4"
		tmp, err := os.MkdirTemp("", "helm-upload-")
		if err != nil {
			return t, err
		}
		defer os.RemoveAll(tmp)
		if poster, err = videoBody(file, tmp, body); err != nil {
			return t, err
		}
	} else if ct != "image/png" && ct != "image/jpeg" && ct != "image/webp" {
		return t, fmt.Errorf("%s is %s: only png, jpeg and webp images, wav, mp3, m4a and flac sounds and mp4 videos can be uploaded", file, ct)
	}
	body["content_type"] = ct
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return t, err
	}
	var up struct {
		TakeID          string `json:"take_id"`
		UploadURL       string `json:"upload_url"`
		PosterUploadURL string `json:"poster_upload_url"`
	}
	if err := c.callCtx(ctx, http.MethodPost, "/v1/studio/uploads", body, http.StatusCreated, &up); err != nil {
		return t, err
	}
	// The poster goes first: it is small, and its link expires 15 minutes after the upload is created.
	if poster.path != "" {
		if err := c.putFile(ctx, up.PosterUploadURL, poster); err != nil {
			return t, err
		}
	}
	if err := c.put(ctx, up.UploadURL, f, st.Size(), ct); err != nil {
		return t, err
	}
	err = c.callCtx(ctx, http.MethodPost, "/v1/studio/uploads/"+url.PathEscape(up.TakeID)+"/complete", nil, http.StatusOK, &t)
	return t, err
}

// videoBody adds a video upload's width, height and video (ffprobe's facts, ffmpeg's frame 0 in tmp as the poster)
// to body; only H.264 at most 600 s goes (the browser plays it, studio takes no longer).
func videoBody(file, tmp string, body map[string]any) (fileRef, error) {
	v, err := probeVideo(file)
	if err != nil {
		return fileRef{}, fmt.Errorf("%s: cannot read the video (%v)", file, err)
	}
	if v.Codec != "h264" {
		return fileRef{}, fmt.Errorf("%s is %s: convert it to MP4 (H.264)", file, cmp.Or(v.Codec, "not H.264"))
	}
	if v.DurationS > 600 {
		return fileRef{}, fmt.Errorf("%s: video is longer than 600 s", file)
	}
	poster, err := posterFor("", tmp, oldItem{ID: "upload"}, file)
	if err != nil {
		return fileRef{}, fmt.Errorf("%s: %v", file, err)
	}
	body["width"], body["height"] = v.Width, v.Height
	body["video"] = map[string]any{"duration_s": v.DurationS, "fps": v.FPS, "frames": v.Frames, "has_audio": v.HasAudio,
		"poster": map[string]any{"content_type": poster.ct, "bytes": poster.size, "width": poster.width, "height": poster.height}}
	return poster, nil
}

// audioLength is a sound's length in seconds: a PCM WAV's from its header, anything else by ffprobe. It must be
// above 0 and at most 10 minutes (studio's limit).
func audioLength(f io.ReadSeeker, total int64, file string) (float64, error) {
	d, ok := wavLength(f, total)
	if !ok {
		d, ok = flacLength(f)
	}
	if !ok {
		var err error
		if d, err = probeLength(file); err != nil {
			return 0, fmt.Errorf("%s: cannot read its length (%v): give its duration", file, err)
		}
	}
	if d <= 0 || math.IsNaN(d) {
		return 0, fmt.Errorf("%s: cannot read its length: give its duration", file)
	}
	if d > 600 {
		return 0, fmt.Errorf("%s is longer than 10 minutes", file)
	}
	return d, nil
}

// flacLength reads a FLAC's STREAMINFO: total samples over the sample rate (0 samples: ffprobe).
func flacLength(f io.ReadSeeker) (float64, bool) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, false
	}
	var h [26]byte // "fLaC", block header, 34-byte STREAMINFO (rate and samples are in its first 18)
	if _, err := io.ReadFull(f, h[:]); err != nil || string(h[:4]) != "fLaC" || h[4]&0x7f != 0 {
		return 0, false
	}
	rate := uint64(h[18])<<12 | uint64(h[19])<<4 | uint64(h[20])>>4
	n := uint64(h[21]&0x0f)<<32 | uint64(binary.BigEndian.Uint32(h[22:]))
	if rate == 0 || n == 0 {
		return 0, false
	}
	return float64(n) / float64(rate), true
}

// wavLength reads a RIFF WAVE's chunks: the data chunk's bytes over fmt's byte rate. A data size past the file's
// end (truncated, or a placeholder written to a pipe) is not trusted: ffprobe reads it.
func wavLength(f io.ReadSeeker, total int64) (float64, bool) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return 0, false
	}
	var riff [12]byte
	if _, err := io.ReadFull(f, riff[:]); err != nil || string(riff[:4]) != "RIFF" || string(riff[8:]) != "WAVE" {
		return 0, false
	}
	var byteRate uint32
	for {
		var h [8]byte
		if _, err := io.ReadFull(f, h[:]); err != nil {
			return 0, false
		}
		size := int64(binary.LittleEndian.Uint32(h[4:]))
		switch string(h[:4]) {
		case "fmt ":
			var fm [16]byte
			if size < 16 {
				return 0, false
			}
			if _, err := io.ReadFull(f, fm[:]); err != nil {
				return 0, false
			}
			byteRate = binary.LittleEndian.Uint32(fm[8:])
			size -= 16
		case "data":
			if byteRate == 0 || size == 0 || size == 0xFFFFFFFF { // no fmt yet, or a streamed or RF64 file: ffprobe
				return 0, false
			}
			if pos, err := f.Seek(0, io.SeekCurrent); err != nil || size > total-pos {
				return 0, false
			}
			return float64(size) / float64(byteRate), true
		}
		if _, err := f.Seek(size+size%2, io.SeekCurrent); err != nil {
			return 0, false
		}
	}
}

// probeLength reads a file's length with ffprobe (a variable so tests need no ffmpeg).
var probeLength = func(path string) (float64, error) {
	b, err := exec.Command("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", "file:"+path).Output()
	if err != nil {
		return 0, fmt.Errorf("ffprobe: %v", err)
	}
	return strconv.ParseFloat(strings.TrimSpace(string(b)), 64)
}

// put sends a file's bytes to a signed files_service link (the signature is the auth: no key, no token).
func (c *client) put(ctx context.Context, uploadURL string, body io.Reader, size int64, ct string) error {
	link, err := c.fileLink(uploadURL)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, link, body)
	if err != nil {
		return err
	}
	req.ContentLength = size
	req.Header.Set("Content-Type", ct)
	resp, err := c.hc().Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		return fmt.Errorf("upload: %w", readError(resp))
	}
	return nil
}

// use prints the helm run command that puts a take into a workflow's image input ("Use in…").
func useCmd(args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("use", flag.ContinueOnError)
	fs.SetOutput(stderr)
	param := fs.String("param", "", "which image input (node.param), when the workflow has several")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 2 {
		return fmt.Errorf("usage: helm use [--param node.param] <take_id> <workflow_id>")
	}
	c, err := loggedIn()
	if err != nil {
		return err
	}
	body := map[string]string{"workflow_id": fs.Arg(1)}
	if *param != "" {
		body["param"] = *param
	}
	var reuse struct {
		WorkflowID string         `json:"workflow_id"`
		Inputs     map[string]any `json:"inputs"`
	}
	if err := c.call(http.MethodPost, "/v1/studio/takes/"+url.PathEscape(fs.Arg(0))+"/use", body, http.StatusOK, &reuse); err != nil {
		return err
	}
	fmt.Fprintln(stdout, runLine(reuse.WorkflowID, reuse.Inputs))
	return nil
}

// takeCmd: helm take uses <take_id> lists the workflows the take can go into ("Use in…"), each as its label and the
// helm run command with the take and the pre-filled inputs.
func takeCmd(args []string, stdout io.Writer) error {
	if len(args) != 2 || args[0] != "uses" {
		return fmt.Errorf("usage: helm take uses <take_id>")
	}
	c, err := loggedIn()
	if err != nil {
		return err
	}
	var ans struct {
		Uses []struct {
			WorkflowID string         `json:"workflow_id"`
			Title      string         `json:"title"`
			Action     string         `json:"action"`
			Inputs     map[string]any `json:"inputs"`
		} `json:"uses"`
	}
	if err := c.call(http.MethodGet, "/v1/studio/takes/"+url.PathEscape(args[1])+"/uses", nil, http.StatusOK, &ans); err != nil {
		return err
	}
	if len(ans.Uses) == 0 {
		fmt.Fprintln(stdout, "no workflow takes it")
	}
	for _, u := range ans.Uses {
		label := u.Title
		if u.Action != "" {
			label = u.Action + " · " + u.Title
		}
		fmt.Fprintf(stdout, "%s\n  %s\n", label, runLine(u.WorkflowID, u.Inputs))
	}
	return nil
}

// runLine is the helm run command for a workflow and RunInputs, each as -p: an image or rows value as its take ids,
// a media value as <take>[:in:out], a span as start:end.
func runLine(workflowID string, inputs map[string]any) string {
	line := "helm run " + workflowID
	for _, key := range slices.Sorted(maps.Keys(inputs)) {
		switch v := inputs[key].(type) {
		case map[string]any:
			switch id, ok := v["take_id"].(string); {
			case ok && v["in"] != nil: // a trimmed media value
				line += fmt.Sprintf(" -p %s=%s:%s:%s", key, id, num(v["in"]), num(v["out"]))
			case v["start"] != nil: // a span
				line += fmt.Sprintf(" -p %s=%s:%s", key, num(v["start"]), num(v["end"]))
			default: // an image or media value
				line += fmt.Sprintf(" -p %s=%s", key, strings.Join(takeIDs(v), ","))
			}
		case []any:
			line += fmt.Sprintf(" -p %s=%s", key, strings.Join(takeIDs(v), ","))
		default:
			line += fmt.Sprintf(" -p %s=%s", key, num(v))
		}
	}
	return line
}

// num prints a JSON scalar as helm run reads it back (a number without exponent or trailing zeros).
func num(v any) string {
	if f, ok := v.(float64); ok {
		return strconv.FormatFloat(f, 'f', -1, 64)
	}
	return fmt.Sprint(v)
}

// takeIDs lists the take ids of an image value ({take_id}) or a rows value (items holding one).
func takeIDs(v any) []string {
	switch v := v.(type) {
	case map[string]any:
		if id, ok := v["take_id"].(string); ok {
			return []string{id}
		}
		var ids []string
		for _, f := range v {
			ids = append(ids, takeIDs(f)...)
		}
		return ids
	case []any:
		var ids []string
		for _, item := range v {
			ids = append(ids, takeIDs(item)...)
		}
		return ids
	}
	return nil
}
