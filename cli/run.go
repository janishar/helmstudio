package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

type workflow struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Env   string `json:"env"`
	Nodes map[string]struct {
		Kind   string         `json:"kind"`
		Params map[string]any `json:"params"`
	} `json:"nodes"`
	NodeSchemas map[string]struct {
		Params []struct {
			Name    string         `json:"name"`
			Type    string         `json:"type"`
			Item    map[string]any `json:"item"`
			Default any            `json:"default"`
			Fps     string         `json:"fps"`
		} `json:"params"`
	} `json:"node_schemas"`
	// upload stores a file as a take and returns its id: set by helm run for @file image values.
	upload func(file string) (string, error)
}

type runOutput struct {
	Index  int    `json:"index"`
	Key    string `json:"key"`
	Kind   string `json:"kind"`
	URL    string `json:"url"`
	TakeID string `json:"take_id"`
}

type run struct {
	ID       string      `json:"id"`
	Status   string      `json:"status"`
	Error    *string     `json:"error"`
	Host     *string     `json:"host"`
	Position int         `json:"position"`
	Outputs  []runOutput `json:"outputs"`
	Code     *struct {
		Step string `json:"step"`
	} `json:"code"` // API 1.137: a code shot's step
}

// waiting reports a code shot waiting at its stills for Render or Fix.
func (r run) waiting() bool { return r.Code != nil && r.Code.Step == "wait" }

// pollEvery is how often helm run asks for the queue position while the run waits.
var pollEvery = time.Second

type event struct {
	Seq   int             `json:"seq"`
	Type  string          `json:"type"`
	RunID string          `json:"run_id"`
	Data  json.RawMessage `json:"data"`
}

type params []string

func (p *params) String() string     { return strings.Join(*p, " ") }
func (p *params) Set(v string) error { *p = append(*p, v); return nil }

// inputs turns node.param=value pairs into RunRequest.inputs, typed by the workflow's node schemas. A key the
// workflow does not have is sent as text: the server answers 422 naming it.
func (w workflow) inputs(ps []string) (map[string]any, error) {
	out := map[string]any{}
	for _, p := range ps {
		key, val, ok := strings.Cut(p, "=")
		if _, _, ok2 := strings.Cut(key, "."); !ok || !ok2 {
			return nil, fmt.Errorf("-p %q: want node.param=value", p)
		}
		v, err := w.value(key, val)
		if err != nil {
			return nil, fmt.Errorf("-p %w", err)
		}
		out[key] = v
	}
	return out, nil
}

// value types one node.param value by the workflow's node schemas (text when the param is unknown).
func (w workflow) value(key, val string) (any, error) {
	node, name, _ := strings.Cut(key, ".")
	typ, item := "", map[string]any(nil)
	for _, ps := range w.NodeSchemas[w.Nodes[node].Kind].Params {
		if ps.Name == name {
			typ, item = ps.Type, ps.Item
		}
	}
	if name == "bypass" { // <node>.bypass switches a bypassable node (README, Resolving a run of a graph)
		typ = "bool"
	}
	var v any = val
	var err error
	switch typ {
	case "int", "frames": // frames: a count on the family's frame grid (the server checks the grid), or auto
		if typ == "frames" && val == "auto" {
			return val, nil
		}
		v, err = strconv.ParseInt(val, 10, 64)
	case "float":
		v, err = strconv.ParseFloat(val, 64)
	case "bool":
		v, err = strconv.ParseBool(val)
	case "seed": // a whole number, or random (sent as null); -1 is random too
		if val == "random" || val == "null" {
			v = nil
		} else {
			v, err = strconv.ParseInt(val, 10, 64)
		}
	case "image", "rows":
		return w.images(key, typ, item, val)
	case "media": // a video or audio take: <take id>[:in:out] (seconds of the take; in/out only on a trim param)
		return media(key, val)
	case "span": // start:end, seconds of the workflow's video source
		return span(key, val)
	case "voice": // a voice id (helm voices lists them): the VoiceRef {"voice_id": <id>}
		return map[string]any{"voice_id": val}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("%s: not a valid %s", key, typ)
	}
	return v, nil
}

// images types an image or rows value: a comma list of take ids and @files (uploaded first). A rows item gets its
// one Image field set; an image param takes exactly one.
func (w workflow) images(key, typ string, item map[string]any, val string) (any, error) {
	field := ""
	for f, t := range item {
		if t == "Image" {
			if field != "" {
				return nil, fmt.Errorf("%s: its items hold several images", key)
			}
			field = f
		}
	}
	if typ == "rows" && field == "" {
		return mediaRows(key, item, val)
	}
	refs := []any{}
	for _, s := range strings.Split(val, ",") {
		if s = strings.TrimSpace(s); s == "" {
			continue
		}
		if file, ok := strings.CutPrefix(s, "@"); ok {
			if w.upload == nil {
				return nil, fmt.Errorf("%s: @%s: only helm run uploads files; give take ids", key, file)
			}
			id, err := w.upload(file)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", key, err)
			}
			s = id
		}
		ref := map[string]any{"take_id": s}
		if typ == "rows" {
			refs = append(refs, map[string]any{field: ref})
		} else {
			refs = append(refs, ref)
		}
	}
	if typ == "rows" {
		return refs, nil
	}
	if len(refs) != 1 {
		return nil, fmt.Errorf("%s: want one image", key)
	}
	return refs[0], nil
}

func runCmd(args []string, stdout, stderr io.Writer, stop <-chan os.Signal) error {
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	fs.SetOutput(stderr)
	sessionID := fs.String("session", "new", "session id, or new")
	out := fs.String("out", ".", "directory for the outputs")
	fs.StringVar(out, "o", ".", "directory for the outputs (as --out)")
	var ps params
	fs.Var(&ps, "p", "node.param=value (repeatable; a seed takes a number or random; node.bypass=true|false switches a node)")
	var loras params
	fs.Var(&loras, "lora", "<lora_id>:<strength> (repeatable): the rows of the workflow's LoRA stack, in order")
	var looks params
	fs.Var(&looks, "look", "look id (repeatable): a look to run with (helm looks lists them)")
	host := fs.String("host", "", "run it on this host only (helm hosts lists them); a run set to a host never moves to another")
	image := fs.String("image", "", "first frame: a take id or an image file (uploaded first)")
	var keyframes params
	fs.Var(&keyframes, "keyframe", "<frame>:<take id or file> (repeatable): an image pinned at that frame")
	duration := fs.String("duration", "", "the clip's length in frames, or auto (the model picks it)")
	var medias params
	fs.Var(&medias, "media", "<node.param>=<take id>[:in:out] (repeatable): a video or audio take as that input")
	spanFlag := fs.String("span", "", "start:end: the range (seconds of the source video) of the workflow's one span param")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() == 0 {
		fs.Usage()
		return flag.ErrHelp
	}
	wfID := fs.Arg(0)
	if err := fs.Parse(fs.Args()[1:]); err != nil { // flags may follow the workflow id
		return err
	}
	c, err := loggedIn()
	if err != nil {
		return err
	}
	var wf workflow
	if err := c.call(http.MethodGet, "/v1/studio/workflows/"+url.PathEscape(wfID), nil, http.StatusOK, &wf); err != nil {
		return fmt.Errorf("workflow %s: %w", wfID, err)
	}
	wf.upload = func(file string) (string, error) {
		t, err := c.upload(context.Background(), file, 0, "")
		if err == nil {
			fmt.Fprintf(stdout, "uploaded %s as take %s\n", file, t.ID)
		}
		return t.ID, err
	}
	inputs, err := wf.inputs(ps)
	if err != nil {
		return err
	}
	rows, err := wf.loraRows(loras)
	if err != nil {
		return err
	}
	for k, v := range rows { // -p cannot set a rows param of LoRAs (no images in its items): no clash
		inputs[k] = v
	}
	if err := wf.videoInputs(inputs, *image, keyframes, *duration); err != nil {
		return err
	}
	if err := wf.mediaInputs(inputs, medias, *spanFlag); err != nil {
		return err
	}

	sid, since := *sessionID, 0
	if sid == "new" {
		var s struct {
			ID string `json:"id"`
		}
		if err := c.call(http.MethodPost, "/v1/studio/sessions", map[string]string{"title": wf.Title}, http.StatusCreated, &s); err != nil {
			return err
		}
		sid = s.ID
	} else if since, err = c.lastSeq(sid); err != nil {
		return err
	}
	fmt.Fprintf(stdout, "session %s\n", sid)

	var r run
	body := map[string]any{"workflow_id": wfID, "inputs": inputs}
	if len(looks) > 0 {
		body["looks"] = looks
	}
	if *host != "" {
		body["host"] = *host
	}
	if err := c.call(http.MethodPost, "/v1/studio/sessions/"+url.PathEscape(sid)+"/runs", body, http.StatusAccepted, &r); err != nil {
		return err
	}
	fmt.Fprintf(stdout, "run %s\n", r.ID)
	if r.Status == "failed" {
		return fmt.Errorf("run failed: %s", deref(r.Error))
	}
	if err := c.waitQueued(r, stdout, stop); err != nil {
		return err
	}

	status, err := c.follow(sid, r.ID, since, stdout, stop)
	if err != nil {
		return err
	}
	if status != "succeeded" {
		return fmt.Errorf("run %s", status)
	}
	if err := c.call(http.MethodGet, "/v1/studio/runs/"+r.ID, nil, http.StatusOK, &r); err != nil {
		return err
	}
	return c.download(context.Background(), r, *out, "", stdout)
}

// waitQueued prints the run's queue position while it waits for a host. An interrupt cancels it (a run not yet
// sent ends cancelled at once); the event stream then shows how it ended.
func (c *client) waitQueued(r run, stdout io.Writer, stop <-chan os.Signal) error {
	last := 0
	for r.Status == "queued" {
		if r.Position > 0 && r.Position != last {
			fmt.Fprintf(stdout, "queued, position %d\n", r.Position)
			last = r.Position
		}
		select {
		case <-stop:
			fmt.Fprintln(stdout, "cancelling")
			if err := c.call(http.MethodPost, "/v1/studio/runs/"+url.PathEscape(r.ID)+"/cancel", nil, http.StatusAccepted, nil); err != nil {
				fmt.Fprintln(stdout, "cancel:", err) // 409: it already ended, and the stream shows how
			}
			return nil
		case <-time.After(pollEvery):
		}
		if err := c.call(http.MethodGet, "/v1/studio/runs/"+url.PathEscape(r.ID), nil, http.StatusOK, &r); err != nil {
			return err
		}
	}
	return nil
}

// lastSeq is the session's newest event seq, so following starts after it.
func (c *client) lastSeq(sid string) (int, error) {
	since := 0
	for {
		var page struct {
			Events  []json.RawMessage `json:"events"`
			LastSeq int               `json:"last_seq"`
		}
		path := fmt.Sprintf("/v1/studio/sessions/%s/events?since=%d", url.PathEscape(sid), since)
		if err := c.call(http.MethodGet, path, nil, http.StatusOK, &page); err != nil {
			return 0, err
		}
		if len(page.Events) == 0 {
			return since, nil
		}
		since = page.LastSeq
	}
}

// follow streams the session's events after `since`, prints the run's, and returns its terminal status. The first
// interrupt cancels the run and keeps following until it ends; the second stops following.
func (c *client) follow(sid, runID string, since int, stdout io.Writer, stop <-chan os.Signal) (string, error) {
	last, failures, cancelling := since, 0, false
	for {
		ctx, quit := context.WithCancel(context.Background())
		interrupted, done := make(chan struct{}), make(chan struct{})
		go func() { // only this goroutine touches stop; it ends the stream on an interrupt
			select {
			case <-stop:
				close(interrupted)
				quit()
			case <-done:
			}
		}()
		status, seq, err := c.stream(ctx, sid, runID, last, stdout)
		close(done)
		quit()
		if status != "" {
			return status, nil
		}
		if seq > last {
			last, failures = seq, 0
		}
		select {
		case <-interrupted:
			if cancelling {
				return "", errors.New("interrupted; the run may still be going")
			}
			cancelling = true
			fmt.Fprintln(stdout, "cancelling (Ctrl-C again to stop waiting)")
			if err := c.call(http.MethodPost, "/v1/studio/runs/"+url.PathEscape(runID)+"/cancel", nil, http.StatusAccepted, nil); err != nil {
				fmt.Fprintln(stdout, "cancel:", err) // 409: it already ended, and the stream shows how
			}
			continue
		default:
		}
		var apiErr *apiError
		if failures++; failures > 5 || errors.As(err, &apiErr) {
			return "", fmt.Errorf("event stream: %w", err)
		}
		time.Sleep(time.Second) // the stream dropped: resume from the last seq seen
	}
}

// stream reads one SSE connection. It returns the run's terminal status when seen, else the last seq read and why
// the stream ended.
func (c *client) stream(ctx context.Context, sid, runID string, since int, stdout io.Writer) (string, int, error) {
	hdr := http.Header{"Accept": {"text/event-stream"}, "Last-Event-Id": {strconv.Itoa(since)}}
	resp, err := c.do(ctx, http.MethodGet, "/v1/studio/sessions/"+url.PathEscape(sid)+"/events", nil, hdr)
	if err != nil {
		return "", since, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", since, readError(resp)
	}
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(make([]byte, 64<<10), 4<<20)
	last := since
	for sc.Scan() {
		data, ok := strings.CutPrefix(sc.Text(), "data:")
		if !ok {
			continue // id:, event:, comments and blank lines: the data line carries everything
		}
		var e event
		if err := json.Unmarshal([]byte(strings.TrimSpace(data)), &e); err != nil {
			return "", last, fmt.Errorf("bad event: %w", err)
		}
		last = max(last, e.Seq)
		if e.RunID != runID {
			continue
		}
		if status := printEvent(e, stdout); status != "" {
			return status, last, nil
		}
	}
	if err := sc.Err(); err != nil {
		return "", last, err
	}
	return "", last, io.ErrUnexpectedEOF
}

// printEvent prints one event of the run and returns its status when it is terminal.
func printEvent(e event, stdout io.Writer) string {
	switch e.Type {
	case "status":
		var d struct {
			Status   string  `json:"status"`
			Attempt  int     `json:"attempt"`
			Error    *string `json:"error"`
			Host     *string `json:"host"`
			Resolved struct {
				Seed   *int64           `json:"seed"`
				Params map[string]int64 `json:"params"`
			} `json:"resolved"`
		}
		_ = json.Unmarshal(e.Data, &d)
		switch {
		case d.Status == "queued" && d.Attempt > 1:
			fmt.Fprintf(stdout, "queued again (attempt %d): the runner stopped responding\n", d.Attempt)
		case d.Status == "running":
			fmt.Fprintf(stdout, "running on %s\n", deref(d.Host))
		case d.Status == "failed":
			fmt.Fprintf(stdout, "failed: %s\n", deref(d.Error))
		default:
			var chose []string
			if d.Resolved.Seed != nil {
				chose = append(chose, fmt.Sprintf("seed %d", *d.Resolved.Seed))
			}
			for _, k := range slices.Sorted(maps.Keys(d.Resolved.Params)) {
				chose = append(chose, fmt.Sprintf("%s %d", k, d.Resolved.Params[k]))
			}
			if len(chose) > 0 {
				fmt.Fprintf(stdout, "%s (%s)\n", d.Status, strings.Join(chose, ", "))
			} else {
				fmt.Fprintln(stdout, d.Status)
			}
		}
		if d.Status == "succeeded" || d.Status == "failed" || d.Status == "cancelled" {
			return d.Status
		}
	case "progress":
		var d struct {
			Node  string   `json:"node"`
			Step  int      `json:"step"`
			Of    int      `json:"of"`
			Phase string   `json:"phase"`
			EtaS  *float64 `json:"eta_s"`
		}
		_ = json.Unmarshal(e.Data, &d)
		line := fmt.Sprintf("%s %d/%d", d.Node, d.Step, d.Of)
		if d.Phase != "" {
			line += " " + d.Phase
		}
		if d.EtaS != nil {
			line += fmt.Sprintf(" (~%.0fs left)", *d.EtaS)
		}
		fmt.Fprintln(stdout, line)
		if strings.HasSuffix(d.Phase, " · waiting") { // API 1.137: a code shot waits at its stills (code_shot_go)
			return "waiting"
		}
	case "output":
		var d runOutput
		_ = json.Unmarshal(e.Data, &d)
		fmt.Fprintf(stdout, "output %d %s\n", d.Index, d.Kind)
	}
	return ""
}

// download saves each output through its signed link (no credentials) as <dir>/<run_id>_<file name>; with format
// (mp3 or wav, API 1.131) an audio output as <dir>/<run_id>_<its name> in that format.
func (c *client) download(ctx context.Context, r run, dir, format string, stdout io.Writer) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	base, err := url.Parse(c.baseURL() + "/")
	if err != nil {
		return err
	}
	for _, o := range r.Outputs {
		src, name := o.URL, path.Base(o.Key)
		if format != "" && o.Kind == "audio" && o.TakeID != "" {
			if name, src, err = c.audioFile(ctx, o.TakeID, format); err != nil {
				return fmt.Errorf("output %d: %w", o.Index, err)
			}
		}
		link, err := base.Parse(src) // a relative link resolves against the API base
		if err != nil {
			return err
		}
		dest := filepath.Join(dir, r.ID+"_"+filepath.Base(name))
		if err := fetch(ctx, c.hc(), link.String(), dest); err != nil {
			return fmt.Errorf("output %d: %w", o.Index, err)
		}
		if o.TakeID != "" {
			fmt.Fprintf(stdout, "take %s\n", o.TakeID)
		}
		fmt.Fprintln(stdout, dest)
	}
	return nil
}

// audioFile is an audio take's file name and signed link in format (POST /takes/{id}/file, API 1.131), waiting while
// a media job converts it.
func (c *client) audioFile(ctx context.Context, takeID, format string) (string, string, error) {
	for {
		var f struct {
			Name string    `json:"name"`
			URL  string    `json:"url"`
			Job  *mediaJob `json:"job"`
		}
		if err := c.callCtx(ctx, http.MethodPost, "/v1/studio/takes/"+url.PathEscape(takeID)+"/file",
			map[string]string{"format": format}, anyOK, &f); err != nil {
			return "", "", err
		}
		if f.URL != "" || f.Job == nil {
			return f.Name, f.URL, nil
		}
		for j := *f.Job; j.Status == "queued" || j.Status == "running"; {
			select {
			case <-ctx.Done():
				return "", "", ctx.Err()
			case <-time.After(pollEvery):
			}
			if err := c.callCtx(ctx, http.MethodGet, "/v1/studio/media-jobs/"+url.PathEscape(j.ID), nil, http.StatusOK, &j); err != nil {
				return "", "", err
			}
			if j.Status == "failed" || j.Status == "cancelled" {
				why := j.Status
				if j.Failure != nil {
					why = j.Failure.Detail
				}
				return "", "", fmt.Errorf("%s: %s", format, why)
			}
		}
	}
}

func fetch(ctx context.Context, hc *http.Client, link, dest string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return err
	}
	resp, err := hc.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return readError(resp)
	}
	f, err := os.Create(dest)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, resp.Body); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}

// deref is *p, or the zero value when p is nil.
func deref[T any](p *T) T {
	if p == nil {
		var zero T
		return zero
	}
	return *p
}
