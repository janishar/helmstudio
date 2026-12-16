package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// helm mcp (plan 16): the catalog's mcp tools over stdio, each calling the API through the CLI's client as the
// signed-in user. Inputs are take ids, never bytes or URLs; long work returns ids, and wait_run is bounded.

//go:embed gen/catalog.json
var toolCatalogJSON []byte // make gen: a copy of contracts/tools/catalog.json

type catalogTool struct {
	Description string          `json:"description"`
	MCPDesc     string          `json:"mcp_description"` // plan 16 §20.8: in place of description (no card over MCP)
	Surfaces    []string        `json:"surfaces"`
	ReadOnly    bool            `json:"read_only"`
	Destructive bool            `json:"destructive"`
	Input       json.RawMessage `json:"input"`
}

// mcpCatalog is the catalog's tools, each input with the file's $defs refs inlined (alpha.12: the board ops are
// one $def), so a client gets a self-contained schema.
func mcpCatalog() map[string]catalogTool {
	var doc struct {
		Defs  map[string]any         `json:"$defs"`
		Tools map[string]catalogTool `json:"tools"`
	}
	if err := json.Unmarshal(toolCatalogJSON, &doc); err != nil {
		panic("gen/catalog.json: " + err.Error())
	}
	for name, t := range doc.Tools {
		var in any
		if err := json.Unmarshal(t.Input, &in); err != nil {
			panic("gen/catalog.json " + name + ": " + err.Error())
		}
		t.Input, _ = json.Marshal(inlineDefs(in, doc.Defs))
		doc.Tools[name] = t
	}
	return doc.Tools
}

// inlineDefs replaces each {"$ref": "#/$defs/<name>"} in a JSON tree with that def.
func inlineDefs(node any, defs map[string]any) any {
	switch n := node.(type) {
	case map[string]any:
		if r, ok := n["$ref"].(string); ok && len(n) == 1 && strings.HasPrefix(r, "#/$defs/") {
			return inlineDefs(defs[strings.TrimPrefix(r, "#/$defs/")], defs)
		}
		out := make(map[string]any, len(n))
		for k, v := range n {
			out[k] = inlineDefs(v, defs)
		}
		return out
	case []any:
		out := make([]any, len(n))
		for i, v := range n {
			out[i] = inlineDefs(v, defs)
		}
		return out
	}
	return node
}

// maxQueued caps the runs one helm mcp process has waiting or running, so an agent loop cannot fill the GPU queue.
const maxQueued = 4

// waitMax bounds wait_run and export_timeline's wait.
var waitMax = 10 * time.Minute

type mcpServer struct {
	c       *client
	mu      sync.Mutex
	runs    map[string]bool // runs this process started that may still be queued or running
	startMu sync.Mutex      // one run_workflow at a time: calls run concurrently, and the cap is check-then-start
}

type toolFunc func(ctx context.Context, req *mcp.CallToolRequest, in args) (any, []mcp.Content, error)

// args is one call's input, already checked against the tool's catalog schema.
type args map[string]any

func (a args) str(k string) string { s, _ := a[k].(string); return s }
func (a args) esc(k string) string { return url.PathEscape(a.str(k)) }

// localPath is a path the agent names: ~ is the home folder, and it must be absolute, since helm mcp's working
// folder is the MCP client's (Claude Desktop starts it in /), not the agent's. Unset is "".
func (a args) localPath(k string) (string, error) {
	p := a.str(k)
	if p == "" {
		return "", nil
	}
	if rest, ok := strings.CutPrefix(p, "~"); ok && (rest == "" || rest[0] == '/') {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		p = home + rest
	}
	if !filepath.IsAbs(p) {
		return "", fmt.Errorf("%s: give an absolute path (or ~/...), not %q", k, a.str(k))
	}
	return filepath.Clean(p), nil
}

// pick copies the given keys that are set.
func (a args) pick(keys ...string) map[string]any {
	out := map[string]any{}
	for _, k := range keys {
		if v, ok := a[k]; ok {
			out[k] = v
		}
	}
	return out
}

func mcpCmd(args []string, stdin io.Reader, stdout io.Writer) error {
	if len(args) != 0 {
		return errors.New("usage: helm mcp   (an MCP server over stdio; add it to your MCP client)")
	}
	srv := newMCPServer(mcpClient())
	return srv.Run(context.Background(), &mcp.IOTransport{Reader: io.NopCloser(stdin), Writer: nopWriteCloser{stdout}})
}

// mcpClient is the logged-in client, or one whose every call answers why there is none: helm mcp always starts, so
// Claude Code lists its tools and each says in one line what to do.
func mcpClient() *client {
	cfg, err := loadLogin()
	if err == nil {
		var c *client
		if c, err = newClient(cfg); err == nil {
			return c
		}
	}
	return &client{down: err, http: &http.Client{}}
}

type nopWriteCloser struct{ io.Writer }

func (nopWriteCloser) Close() error { return nil }

// newMCPServer registers every catalog tool marked mcp and the two resources.
func newMCPServer(c *client) *mcp.Server {
	c.app = "mcp" // its timeline edits are labelled via mcp
	s := &mcpServer{c: c, runs: map[string]bool{}}
	srv := mcp.NewServer(&mcp.Implementation{Name: "helmstudio", Version: "1"}, &mcp.ServerOptions{
		Instructions: "helmstudio: find a workflow (list_workflows, get_workflow), run_workflow, wait_run, then get_take to see a take. Inputs are take ids; upload turns a local image or sound into one. To edit a sequence: show_timeline (clip ids, revision), try_timeline_edit, then edit_timeline with the same ops and base_revision; timeline_frame to look at a time; restore_timeline goes back; a canvas op changes a sequence's size, fps or fit, set {clip, fit} or {clip, speed: \"fill\"} a clip's own fit or slow-or-fast to fill; Slow-mo: set {clip, speed: \"fill\", hold, frames: \"rife\"} (gimm: best, slower) slows a V1 video clip with model-made frames (a fill version rendered from the original; show_timeline's fills: state, progress, current; frames \"repeat\" goes back), and a shot's block set {speed: \"fill\", frames} with a longer trim; delete_take {take_id: <original>, unused_fills: true} deletes the versions no clip plays; set {clip, off: true} turns a clip off (kept in place, black and silence; null turns it on); detach {clip} puts a V1 clip's own sound on an audio track as a linked clip (to fade or move it). Magic boards: list_boards or create_board, show_board (block ids, revision), try_board_edit then edit_board; plan_board shows the cost before run_blocks (no card here: plan first); board_frame looks at a time; send_to_timeline makes a sequence; a block op's set {off: true} (or a lane op's) turns it off, skipped in Play, Send and runs; set {mute, gain_db} on a shot is its own sound; detach {id} puts a shot's sound on a Sound block tied to it; a frame's request.panels are its beats (action, line, camera; ids keep takes), run_blocks panels draws or redraws them, a shot from a frame is built from them (show_board's reads); the script lane (the first) holds scenes (request heading, text and refs: its cast, props and places), never run: break one down with asset_add (notes say who or what), its refs, then frames under it (a new frame starts with its scene's refs). Work like a film, each stage before the next and looked at before moving on: script, breakdown, the look_book op (the board's Look), make_views with no views (each asset's sheet, in boxes: a spec drafted from its note and its scenes, one box per pose, state or angle they need, or a layout; get_take to look at it; a freeform asset has no sheet or voice: make_views prompts draw its pictures), frames and panels (run_blocks panels, board_frame to look), the Animatic (the user plays it), then shots from frames; a block's or scene's own Look (request.look_book a Look) only for a style change the story asks for. A Code shot is a video block on the Code model (request.code.style a style from the code styles): run_blocks writes then renders it (with stills_first it waits at its stills for code_shot_go); edit_code_shot with board_id and block changes or re-renders it (a re-render is 0 tokens). Songs: run_workflow ace-music (the default song model: description, song.lyrics), ace-music-cover (use a song), ace-music-retake (use an ACE Music take; retake.keep_s or retake.keep_bars kept, a new seed). Scores: get_score reads a YuE2 or ACE Music take's ABC (sections, tempo), render_score renders an edited one (wait_run): YuE2's a version of the take, ACE Music's a new take (seed). Mixes: split_stems cuts a song into stem takes (wait_run; htdemucs 4, bs-roformer-sw 6), list_mixes or create_mix (takes: a track per audio take, a stem's named by its part), show_mix (track, clip and section ids, revision; times in seconds), try_mix_edit then edit_mix with the same ops and base_revision (levels, pan, mute, solo, clips (a clip's set stretch {ratio, semitones, formants}: its length and pitch, rendered as a stretch version: show_mix stretches; delete_take unused_stretches), the effects eq (8 bands), compressor (key: a track or group ducks it, a sidechain), delay and limiter, sends to FX buses (pre or post), route to a group, buses: bus_add an FX bus (reverb, delay, chorus) or a group, bus, bus_delete; automation lanes volume, pan, delay, send:<bus> and an FX bus's fx:<param>, the master's eq, lufs, limiter and reference, sections; a recording made elsewhere: upload, then clip_add); mix_revisions and restore_mix go back; mix_frame looks at a time (levels, loudness); render_mix renders it (mix, master or stems; out saves the file), send_mix_to_timeline makes a sequence of its stems; regenerate_part makes a 3-90 s range or a whole clip again (repaint, cover, new_take; a stem via song, stem or lego; wait: true waits) as a version of its take placed with crossfades (show_mix versions; edit_mix clip set take_id picks one), or with mode new_part and track (strings, brass…) Lego makes a new part to fit the song in the range, on a new track. Create: run_workflow takes use (a take into its input), again (a take's settings), preset and count as Generate does; frame_take makes a video's first or last frame an image take (chain keyframes); mux_take saves a sound with a video; add_to_library makes an @element from 1-4 pictures, a look or a cloned voice, edit_library_item changes one (an element's voice_id); design_voice without board_id makes a library voice.",
	})
	handlers := s.handlers()
	for name, t := range mcpCatalog() {
		if !slices.Contains(t.Surfaces, "mcp") {
			continue
		}
		h, ok := handlers[name]
		if !ok {
			panic("helm mcp: no handler for catalog tool " + name)
		}
		ann := &mcp.ToolAnnotations{ReadOnlyHint: t.ReadOnly}
		if !t.ReadOnly {
			destructive := t.Destructive
			ann.DestructiveHint = &destructive // the spec's default is true: every other write says false
		}
		desc := t.Description
		if t.MCPDesc != "" {
			desc = t.MCPDesc
		}
		mcp.AddTool(srv, &mcp.Tool{Name: name, Description: desc, InputSchema: t.Input, Annotations: ann},
			func(ctx context.Context, req *mcp.CallToolRequest, in map[string]any) (*mcp.CallToolResult, any, error) {
				out, content, err := h(ctx, req, in)
				if err != nil {
					return nil, nil, err // an API error is its {"detail"} text, as a tool error
				}
				if content == nil {
					return nil, out, nil
				}
				b, err := json.Marshal(out)
				if err != nil {
					return nil, nil, err
				}
				return &mcp.CallToolResult{Content: append([]mcp.Content{&mcp.TextContent{Text: string(b)}}, content...)}, out, nil
			})
	}
	srv.AddResourceTemplate(&mcp.ResourceTemplate{Name: "take", URITemplate: "helm://take/{id}", Description: "a take: its metadata and thumbnail"}, s.readResource)
	srv.AddResourceTemplate(&mcp.ResourceTemplate{Name: "workflow", URITemplate: "helm://workflow/{id}", Description: "a workflow and its params", MIMEType: "application/json"}, s.readResource)
	return srv
}

// get answers one GET as raw JSON.
func (s *mcpServer) get(ctx context.Context, path string) (json.RawMessage, error) {
	var out json.RawMessage
	err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio"+path, nil, http.StatusOK, &out)
	return out, err
}

func (s *mcpServer) send(ctx context.Context, method, path string, body any, want int) (json.RawMessage, error) {
	var out json.RawMessage
	err := s.c.callCtx(ctx, method, "/v1/studio"+path, body, want, &out)
	return out, err
}

// gets is several GETs into one object, by key.
func (s *mcpServer) gets(ctx context.Context, paths ...string) (map[string]json.RawMessage, error) {
	out := map[string]json.RawMessage{}
	for i := 0; i < len(paths); i += 2 {
		b, err := s.get(ctx, paths[i+1])
		if err != nil {
			return nil, err
		}
		out[paths[i]] = b
	}
	return out, nil
}

// plain is a tool that answers JSON only.
func plain(f func(context.Context, args) (any, error)) toolFunc {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
		out, err := f(ctx, in)
		return out, nil, err
	}
}

func (s *mcpServer) handlers() map[string]toolFunc {
	del := func(path, key string) toolFunc {
		return plain(func(ctx context.Context, in args) (any, error) {
			if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio"+path+in.esc(key), nil, http.StatusNoContent, nil); err != nil {
				return nil, err
			}
			return map[string]string{"deleted": in.str(key)}, nil
		})
	}
	h := map[string]toolFunc{
		"list_workflows": plain(func(ctx context.Context, _ args) (any, error) { return s.get(ctx, "/workflows") }),
		"get_workflow":   plain(s.getWorkflow),
		"plan_run": plain(func(ctx context.Context, in args) (any, error) {
			body := in.pick("workflow_id", "inputs", "host")
			if body["inputs"] == nil {
				body["inputs"] = map[string]any{}
			}
			return s.send(ctx, http.MethodPost, "/runs/plan", body, http.StatusOK)
		}),
		"search_takes": plain(func(ctx context.Context, in args) (any, error) {
			q := url.Values{"limit": {"10"}}
			for k, v := range in {
				q.Set(k, fmt.Sprint(v))
			}
			return s.get(ctx, "/takes?"+q.Encode())
		}),
		"list_places": plain(func(ctx context.Context, in args) (any, error) { // API 1.126 (contracts/README.md, Places)
			q := url.Values{}
			for k, v := range in {
				q.Set(k, fmt.Sprint(v))
			}
			return s.get(ctx, "/takes/places?"+q.Encode())
		}),
		"get_take": s.getTake,
		"listen":   s.listen,
		// API 1.122 (contracts/README.md, Revoice)
		"find_speakers": plain(s.findSpeakers),
		"revoice":       plain(s.revoice),
		"upscale":       plain(s.upscale), // API 1.124 (contracts/README.md, Upscale)
		// API 1.137 (contracts/README.md, Code shots: the writer)
		"code_styles": plain(func(ctx context.Context, _ args) (any, error) { return s.get(ctx, "/code/styles") }),
		"code_style_guide": plain(func(ctx context.Context, in args) (any, error) { // alpha.11 row 18
			return s.get(ctx, "/code/styles/"+in.esc("pack")+"/"+in.esc("name")+"/guide")
		}),
		"make_code_shot": plain(s.makeCodeShot),
		"edit_code_shot": plain(func(ctx context.Context, in args) (any, error) { // plan 59 phase 4
			if in.str("board_id") != "" || in.str("block") != "" { // API 1.138: Change… on a board's Code shot
				switch {
				case in.str("board_id") == "" || in.str("block") == "" || in["change"] == nil:
					return nil, errors.New("on a board, board_id, block and change")
				case len(in.pick("options", "texts", "width", "height", "fps", "length_s", "stills_first", "sound")) > 0:
					return nil, errors.New("on a board the block's options, texts, size, fps and length are used: edit_board them")
				}
				body := in.pick("change", "plan")
				if t := in.str("take_id"); t != "" {
					body["take"] = t
				}
				return s.codeShot(ctx, "/magic/boards/"+in.esc("board_id")+"/blocks/"+in.esc("block")+"/code-edit", body)
			}
			body := in.pick("change", "options", "texts", "width", "height", "fps", "length_s", "stills_first", "sound", "plan")
			return s.codeShot(ctx, "/takes/"+in.esc("take_id")+"/code-edit", body)
		}),
		"code_shot_go": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/runs/"+in.esc("run_id")+"/code", in.pick("action", "note"), http.StatusAccepted)
		}),
		"list_library": plain(func(ctx context.Context, in args) (any, error) {
			switch k := in.str("kind"); {
			case in.str("pipeline_id") != "":
				return s.gets(ctx, "memory", "/memory?pipeline_id="+in.esc("pipeline_id"))
			case k == "lora":
				return s.gets(ctx, "loras", "/loras")
			case k != "":
				return s.gets(ctx, "items", "/library?kind="+url.QueryEscape(k))
			}
			return s.gets(ctx, "items", "/library", "loras", "/loras")
		}),
		"batch_status": plain(func(ctx context.Context, in args) (any, error) {
			id, limit := in.esc("batch_id"), 10
			if l, ok := in["limit"].(float64); ok {
				limit = int(l)
			}
			switch row, hasRow := in["row"].(float64); {
			case id == "":
				return s.gets(ctx, "batches", fmt.Sprintf("/batches?limit=%d", limit))
			case hasRow:
				return s.gets(ctx, "execution", fmt.Sprintf("/batches/%s/rows/%d/execution", id, int(row)),
					"decisions", fmt.Sprintf("/batches/%s/rows/%d/decisions", id, int(row)))
			}
			out, err := s.gets(ctx, "batch", "/batches/"+id, "rows", fmt.Sprintf("/batches/%s/rows?limit=%d", id, limit),
				"review", "/batches/"+id+"/review")
			if err != nil {
				return nil, err
			}
			// the chat is 404 for a batch without a director (a plain workflow batch, a pipeline with none)
			var b struct{ Director json.RawMessage }
			if json.Unmarshal(out["batch"], &b) == nil && len(b.Director) > 0 && string(b.Director) != "null" {
				if out["chat"], err = s.get(ctx, "/batches/"+id+"/chat"); err != nil {
					return nil, err
				}
			}
			return out, nil
		}),
		"list_timelines": plain(func(ctx context.Context, _ args) (any, error) { return s.get(ctx, "/timelines") }),
		"show_timeline": plain(func(ctx context.Context, in args) (any, error) { // API 1.49: the agent view
			return s.gets(ctx, "timeline", "/timelines/"+in.esc("timeline_id")+"?view=agent", "exports", "/timelines/"+in.esc("timeline_id")+"/exports")
		}),
		"timeline_revisions": plain(func(ctx context.Context, in args) (any, error) {
			base := "/timelines/" + in.esc("timeline_id") + "/revisions"
			if r, ok := in["revision"].(float64); ok {
				return s.gets(ctx, "revision", fmt.Sprintf("%s/%d", base, int(r)))
			}
			q := url.Values{"limit": {"10"}}
			for _, k := range []string{"before", "limit"} {
				if v, ok := in[k].(float64); ok {
					q.Set(k, fmt.Sprint(int(v)))
				}
			}
			return s.gets(ctx, "revisions", base+"?"+q.Encode())
		}),
		"try_timeline_edit": plain(func(ctx context.Context, in args) (any, error) { return s.editTimeline(ctx, in, true) }),
		"edit_timeline":     plain(func(ctx context.Context, in args) (any, error) { return s.editTimeline(ctx, in, false) }),
		"restore_timeline": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/timelines/"+in.esc("timeline_id")+"/restore", in.pick("revision", "to"), http.StatusOK)
		}),
		"timeline_frame": s.timelineFrame,
		"run_workflow":   plain(s.runWorkflow),
		"wait_run":       s.waitRun,
		"cancel_run": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/runs/"+in.esc("run_id")+"/cancel", nil, http.StatusAccepted)
		}),
		"upload": plain(func(ctx context.Context, in args) (any, error) {
			p, err := in.localPath("path")
			if err != nil {
				return nil, err
			}
			d, _ := in["duration_s"].(float64)
			return s.c.upload(ctx, p, d, in.str("sound"))
		}),
		"start_batch": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/batches", map[string]any(in), http.StatusAccepted)
		}),
		"review_batch": plain(func(ctx context.Context, in args) (any, error) {
			return s.get(ctx, "/batches/"+in.esc("batch_id")+"/review")
		}),
		"pick": plain(s.pick),
		"batch_chat": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/batches/"+in.esc("batch_id")+"/chat", in.pick("text"), http.StatusAccepted)
		}),
		"batch_control": plain(func(ctx context.Context, in args) (any, error) { // alpha.12 row 36: the Batches menus
			base := "/batches/" + in.esc("batch_id")
			switch in.str("action") {
			case "again":
				body := in.pick("decisions", "title")
				if body["decisions"] == nil {
					body["decisions"] = "same"
				}
				return s.send(ctx, http.MethodPost, base+"/again", body, http.StatusCreated)
			case "retry":
				row, ok := in["row"].(float64)
				if !ok {
					return nil, errors.New("retry: which row")
				}
				var body any
				if _, ok := in["from_step"]; ok {
					body = in.pick("from_step")
				}
				return s.send(ctx, http.MethodPost, fmt.Sprintf("%s/rows/%d/retry", base, int(row)), body, http.StatusAccepted)
			}
			return s.send(ctx, http.MethodPost, base+"/"+in.str("action"), nil, http.StatusAccepted) // pause, resume
		}),
		"stop_batch": plain(func(ctx context.Context, in args) (any, error) {
			return s.send(ctx, http.MethodPost, "/batches/"+in.esc("batch_id")+"/stop", nil, http.StatusAccepted)
		}),
		"manage_timeline": plain(func(ctx context.Context, in args) (any, error) { // alpha.12 row 36: the Sequences menu
			if in.str("action") == "duplicate" {
				body := in.pick("name")
				body["from_timeline_id"] = in.str("timeline_id")
				return s.send(ctx, http.MethodPost, "/timelines", body, http.StatusCreated)
			}
			if in.str("name") == "" {
				return nil, errors.New("rename: the new name")
			}
			return s.send(ctx, http.MethodPatch, "/timelines/"+in.esc("timeline_id"), in.pick("name"), http.StatusOK)
		}),
		"delete_timeline": del("/timelines/", "timeline_id"),
		"add_to_timeline": plain(func(ctx context.Context, in args) (any, error) {
			if in.str("timeline_id") == "" {
				if in.str("track") != "" && in.str("track") != "V1" {
					return nil, errors.New("a new sequence starts on V1: add sound to it after")
				}
				return s.send(ctx, http.MethodPost, "/timelines", in.pick("take_ids", "name"), http.StatusCreated)
			}
			return s.send(ctx, http.MethodPost, "/timelines/"+in.esc("timeline_id")+"/clips", in.pick("take_ids", "track"), http.StatusOK)
		}),
		"export_timeline": s.exportTimeline,
		"delete_take": plain(func(ctx context.Context, in args) (any, error) {
			for flag, path := range map[string]string{"unused_fills": "/fills", "unused_stretches": "/stretches"} {
				// API 1.168: an original's Slow-mo versions no clip or block plays; 1.174: a source's Mixer stretch versions
				if b, _ := in[flag].(bool); b {
					var out map[string]any
					err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio/takes/"+in.esc("take_id")+path+"?unused=true", nil,
						http.StatusOK, &out)
					return out, err
				}
			}
			if err := s.c.callCtx(ctx, http.MethodDelete, "/v1/studio/takes/"+in.esc("take_id"), nil, http.StatusNoContent, nil); err != nil {
				return nil, err
			}
			return map[string]string{"deleted": in.str("take_id")}, nil
		}),
		"delete_run":     del("/runs/", "run_id"),
		"delete_session": del("/sessions/", "session_id"),
	}
	maps.Copy(h, s.magicHandlers())
	maps.Copy(h, s.mixerHandlers()) // API 1.148
	maps.Copy(h, s.hostsHandlers()) // API 1.173
	maps.Copy(h, s.createHandlers())
	return h
}

// editTimeline sends the ops to /edits (dry run: try_timeline_edit). An op that cannot apply is the API's 422
// detail (`ops[3]: split_edge`), as a tool error.
func (s *mcpServer) editTimeline(ctx context.Context, in args, dry bool) (any, error) {
	body := in.pick("base_revision", "ops")
	body["dry_run"] = dry
	return s.send(ctx, http.MethodPost, "/timelines/"+in.esc("timeline_id")+"/edits", body, http.StatusOK)
}

// timelineFrame is what V1 shows at a time, with its stored image as image content.
func (s *mcpServer) timelineFrame(ctx context.Context, _ *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
	raw, err := s.send(ctx, http.MethodPost, "/timelines/"+in.esc("timeline_id")+"/frame", in.pick("at"), http.StatusOK)
	if err != nil {
		return nil, nil, err
	}
	var f struct {
		URL string `json:"url"`
	}
	_ = json.Unmarshal(raw, &f)
	if img, mime := s.image(ctx, f.URL, 16<<20); img != nil {
		return raw, []mcp.Content{&mcp.ImageContent{Data: img, MIMEType: mime}}, nil
	}
	return raw, nil, nil
}

// getWorkflow is the workflow and the node schemas of the kinds it uses (as the assistant's get_workflow).
func (s *mcpServer) getWorkflow(ctx context.Context, in args) (any, error) {
	wf, err := s.get(ctx, "/workflows/"+in.esc("workflow_id"))
	if err != nil {
		return nil, err
	}
	var w struct {
		Env   string `json:"env"`
		Nodes map[string]struct {
			Kind string `json:"kind"`
		} `json:"nodes"`
	}
	var palette struct {
		Groups []struct {
			Nodes []map[string]any `json:"nodes"`
		} `json:"groups"`
	}
	nodes := []map[string]any{}
	if json.Unmarshal(wf, &w) == nil {
		raw, err := s.get(ctx, "/nodes?env="+url.QueryEscape(w.Env))
		if err != nil {
			return nil, err
		}
		_ = json.Unmarshal(raw, &palette)
		for _, g := range palette.Groups {
			for _, n := range g.Nodes {
				kind, _ := n["kind"].(string)
				for _, wn := range w.Nodes {
					if wn.Kind == kind {
						delete(n, "envs")
						nodes = append(nodes, n)
						break
					}
				}
			}
		}
	}
	return map[string]any{"workflow": wf, "nodes": nodes}, nil
}

// scanPoll is how often find_speakers asks again while the scan runs; scanWait at most how long.
var scanPoll, scanWait = time.Second, 10 * time.Minute

// findSpeakers (API 1.122) posts the take's scan and waits for it (a kept scan answers at once).
func (s *mcpServer) findSpeakers(ctx context.Context, in args) (any, error) {
	path, q := "/takes/"+in.esc("take_id")+"/speakers", ""
	if b, ok := in["board"].(map[string]any); ok { // API 1.123: the guesses from the shot's tied dialogue
		q = fmt.Sprintf("board_id=%s&block=%s", url.QueryEscape(fmt.Sprint(b["board_id"])), url.QueryEscape(fmt.Sprint(b["block"])))
	}
	raw, err := s.send(ctx, http.MethodPost, path+"?"+q, in.pick("separator", "max_speakers"), http.StatusAccepted)
	until := time.Now().Add(scanWait)
	for err == nil {
		var scan struct {
			State     string `json:"state"`
			Separator string `json:"separator"`
		}
		if err := json.Unmarshal(raw, &scan); err != nil {
			return nil, err
		}
		if scan.State != "scanning" || time.Now().After(until) {
			return raw, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(scanPoll):
		}
		raw, err = s.get(ctx, path+"?separator="+url.QueryEscape(scan.Separator)+"&"+q)
	}
	return nil, err
}

// revoice (API 1.122) posts the take's revoice run: each speaker's voice_id, take or keep as the route's target;
// consent is the clone tick (the MCP client's own ask). It answers at once (wait_run for the take).
func (s *mcpServer) revoice(ctx context.Context, in args) (any, error) {
	body := in.pick("others", "background_db", "separator", "converter", "consent")
	speakers := []map[string]any{}
	list, _ := in["speakers"].([]any)
	for _, x := range list {
		sp, _ := x.(map[string]any)
		target := map[string]any{"keep": true}
		switch {
		case sp["voice_id"] != nil:
			target = map[string]any{"voice_id": sp["voice_id"]}
		case sp["take"] != nil:
			target = sp["take"].(map[string]any)
		}
		row := map[string]any{"id": sp["id"], "target": target}
		if sp["spans"] != nil {
			row["spans"] = sp["spans"]
		}
		speakers = append(speakers, row)
	}
	body["speakers"] = speakers
	if b, ok := in["board"].(map[string]any); ok { // API 1.123: a Magic shot's take, its run the block's
		body["revision"] = b["revision"]
		raw, err := s.send(ctx, http.MethodPost, "/magic/boards/"+url.PathEscape(fmt.Sprint(b["board_id"]))+"/blocks/"+
			url.PathEscape(fmt.Sprint(b["block"]))+"/revoice", body, http.StatusAccepted)
		if err != nil {
			return nil, err
		}
		var started struct {
			Started []struct {
				RunID string `json:"run_id"`
			} `json:"started"`
		}
		if err := json.Unmarshal(raw, &started); err != nil || len(started.Started) == 0 {
			return nil, fmt.Errorf("revoice: no run started")
		}
		return map[string]any{"started": []map[string]any{{"run_id": started.Started[0].RunID}}, "seconds": nil}, nil
	}
	raw, err := s.send(ctx, http.MethodPost, "/takes/"+in.esc("take_id")+"/revoice", body, http.StatusAccepted)
	if err != nil {
		return nil, err
	}
	var run struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(raw, &run); err != nil {
		return nil, err
	}
	return map[string]any{"started": []map[string]any{{"run_id": run.ID}}, "seconds": nil}, nil
}

// upscale (API 1.124) posts the take's upscale: with plan: true its UpscalePlan, else the run at once (wait_run for
// its take); with board, the shot's upscale as its board run (its shown take; started empty when one was reused).
func (s *mcpServer) upscale(ctx context.Context, in args) (any, error) {
	path, body := "/takes/"+in.esc("take_id")+"/upscale", in.pick("size", "model", "tiles", "plan", "timeline")
	plan, _ := in["plan"].(bool)
	if board, ok := in["board"].(map[string]any); ok {
		if _, both := in["timeline"]; both {
			return nil, fmt.Errorf("upscale: board or timeline, not both")
		}
		on := args(board)
		path = "/magic/boards/" + on.esc("board_id") + "/blocks/" + on.esc("block") + "/upscale"
		body["revision"] = board["revision"]
		if plan {
			return s.send(ctx, http.MethodPost, path, body, http.StatusOK)
		}
		raw, err := s.send(ctx, http.MethodPost, path, body, http.StatusAccepted)
		if err != nil {
			return nil, err
		}
		var out struct {
			Started []map[string]any `json:"started"`
		}
		if err := json.Unmarshal(raw, &out); err != nil {
			return nil, err
		}
		return map[string]any{"started": out.Started, "seconds": nil}, nil
	}
	if plan {
		return s.send(ctx, http.MethodPost, path, body, http.StatusOK)
	}
	raw, err := s.send(ctx, http.MethodPost, path, body, http.StatusAccepted)
	if err != nil {
		return nil, err
	}
	var run struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(raw, &run); err != nil {
		return nil, err
	}
	return map[string]any{"started": []map[string]any{{"run_id": run.ID}}, "seconds": nil}, nil
}

// listen (API 1.107) posts the take's listen run, waits for it as wait_run does, and adds its answer and transcript
// (from 1.109 the reply's note when the smaller model answered).
func (s *mcpServer) listen(ctx context.Context, req *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
	raw, err := s.send(ctx, http.MethodPost, "/takes/"+in.esc("take_id")+"/listen", in.pick("question", "transcript"), http.StatusAccepted)
	if err != nil {
		return nil, nil, err
	}
	var r struct {
		ID         string  `json:"id"`
		SessionID  string  `json:"session_id"`
		WorkflowID string  `json:"workflow_id"`
		Host       *string `json:"host"`
		Position   *int    `json:"position"`
		Note       string  `json:"note"`
	}
	if err := json.Unmarshal(raw, &r); err != nil {
		return nil, nil, err
	}
	out := map[string]any{"run_id": r.ID, "session_id": r.SessionID, "workflow_id": r.WorkflowID, "host": r.Host,
		"position": r.Position, "answer": nil, "transcript": nil}
	if r.Note != "" {
		out["note"] = r.Note // API 1.109: the smaller listen model answered, and why
	}
	waited, _, err := s.waitRun(ctx, req, args{"run_id": r.ID})
	if err != nil {
		return nil, nil, err
	}
	var done struct {
		Status string `json:"status"`
		Answer *struct {
			Text string `json:"text"`
		} `json:"answer"`
		Resolved *struct {
			Texts map[string]string `json:"texts"`
		} `json:"resolved"`
	}
	if json.Unmarshal(waited.(map[string]any)["run"].(json.RawMessage), &done) == nil {
		out["status"] = done.Status
		if done.Answer != nil && done.Status == "succeeded" {
			out["answer"] = done.Answer.Text
		}
		if done.Resolved != nil {
			for k, v := range done.Resolved.Texts {
				if strings.HasSuffix(k, ".transcript") {
					out["transcript"] = v
				}
			}
		}
	}
	return out, nil, nil
}

// getTake is the take, its uses and decisions, and its small thumbnail as image content (not an audio take's).
func (s *mcpServer) getTake(ctx context.Context, _ *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
	out, err := s.gets(ctx, "take", "/takes/"+in.esc("take_id"), "uses", "/takes/"+in.esc("take_id")+"/uses",
		"decisions", "/takes/"+in.esc("take_id")+"/decisions")
	if err != nil {
		return nil, nil, err
	}
	img, mime := s.thumb(ctx, out["take"])
	if img == nil {
		return out, nil, nil
	}
	return out, []mcp.Content{&mcp.ImageContent{Data: img, MIMEType: mime}}, nil
}

// thumb fetches a take's thumb_url (plan 22: a WebP, short side 512 px), or (API 1.104) a video's frame grid when it
// has one (Take facts: its frames with their times); nil for audio or on any failure.
func (s *mcpServer) thumb(ctx context.Context, take json.RawMessage) ([]byte, string) {
	var t struct {
		Kind     string `json:"kind"`
		ThumbURL string `json:"thumb_url"`
		Facts    *struct {
			GridURL *string `json:"grid_url"`
		} `json:"facts"`
	}
	if json.Unmarshal(take, &t) != nil || t.Kind == "audio" {
		return nil, ""
	}
	if t.Facts != nil && t.Facts.GridURL != nil {
		if img, mime := s.image(ctx, *t.Facts.GridURL, 4<<20); img != nil {
			return img, mime
		}
	}
	return s.image(ctx, t.ThumbURL, 4<<20)
}

// image fetches a signed image link (relative to the API) of at most limit bytes; nil when empty or on any failure.
func (s *mcpServer) image(ctx context.Context, link string, limit int64) ([]byte, string) {
	if link == "" {
		return nil, ""
	}
	abs, err := s.c.fileLink(link)
	if err != nil {
		return nil, ""
	}
	ctx, cancel := context.WithTimeout(ctx, apiTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, abs, nil)
	if err != nil {
		return nil, ""
	}
	resp, err := s.c.hc().Do(req)
	if err != nil {
		return nil, ""
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit))
	mime := resp.Header.Get("Content-Type")
	if err != nil || resp.StatusCode != http.StatusOK || !strings.HasPrefix(mime, "image/") {
		return nil, ""
	}
	return b, mime
}

// runWorkflow starts a run (in a new session unless one is given), at most maxQueued of this process's at once;
// alpha.13 row 17: use, again, preset and count (resolveRun), count runs answered as {runs}.
func (s *mcpServer) runWorkflow(ctx context.Context, in args) (any, error) {
	wid, inputs, looks, err := s.resolveRun(ctx, in)
	if err != nil {
		return nil, err
	}
	s.startMu.Lock()
	defer s.startMu.Unlock()
	if err := s.roomForRun(ctx, len(inputs)); err != nil {
		return nil, err
	}
	sid := in.str("session_id")
	if sid == "" {
		var sess struct {
			ID string `json:"id"`
		}
		if err := s.c.callCtx(ctx, http.MethodPost, "/v1/studio/sessions", map[string]string{"title": wid}, http.StatusCreated, &sess); err != nil {
			return nil, err
		}
		sid = sess.ID
	}
	out := []json.RawMessage{}
	for _, one := range inputs {
		body := in.pick("host")
		body["workflow_id"], body["inputs"] = wid, one
		if looks != nil {
			body["looks"] = looks
		}
		raw, err := s.send(ctx, http.MethodPost, "/sessions/"+url.PathEscape(sid)+"/runs", body, http.StatusAccepted)
		if err != nil {
			if len(out) == 0 {
				return nil, err
			}
			return map[string]any{"runs": out, "error": err.Error()}, nil // the runs made stay queued
		}
		var r run
		if json.Unmarshal(raw, &r) == nil && !ended(r.Status) {
			s.mu.Lock()
			s.runs[r.ID] = true
			s.mu.Unlock()
		}
		out = append(out, raw)
	}
	if len(out) == 1 {
		return out[0], nil
	}
	return map[string]any{"runs": out}, nil
}

func ended(status string) bool {
	return status == "succeeded" || status == "failed" || status == "cancelled"
}

// roomForRun drops the tracked runs that ended, then refuses when need more would pass maxQueued waiting or running.
func (s *mcpServer) roomForRun(ctx context.Context, need int) error {
	s.mu.Lock()
	ids := make([]string, 0, len(s.runs))
	for id := range s.runs {
		ids = append(ids, id)
	}
	s.mu.Unlock()
	if len(ids)+need <= maxQueued {
		return nil
	}
	live := 0
	for _, id := range ids {
		var r run
		err := s.c.callCtx(ctx, http.MethodGet, "/v1/studio/runs/"+url.PathEscape(id), nil, http.StatusOK, &r)
		var apiErr *apiError
		if (err == nil && ended(r.Status)) || (errors.As(err, &apiErr) && apiErr.status == http.StatusNotFound) {
			s.mu.Lock()
			delete(s.runs, id)
			s.mu.Unlock()
			continue
		}
		live++
	}
	if live+need > maxQueued {
		return fmt.Errorf("%d runs from this MCP session are still queued or running (at most %d): wait_run or cancel_run one first", live, maxQueued)
	}
	return nil
}

// progress turns the lines printEvent writes into MCP progress notifications (when the client asked for them).
type progress struct {
	ctx   context.Context
	req   *mcp.CallToolRequest
	n     float64
	total float64
	buf   bytes.Buffer
}

func (p *progress) Write(b []byte) (int, error) {
	p.buf.Write(b)
	for {
		line, err := p.buf.ReadString('\n')
		if err != nil {
			p.buf.WriteString(line) // not a whole line yet
			return len(b), nil
		}
		p.say(strings.TrimSpace(line))
	}
}

func (p *progress) say(msg string) {
	tok := p.req.Params.GetProgressToken()
	if tok == nil || p.req.Session == nil {
		return
	}
	p.n++
	_ = p.req.Session.NotifyProgress(p.ctx, &mcp.ProgressNotificationParams{ProgressToken: tok, Message: msg, Progress: p.n, Total: p.total})
}

// waitRun follows the run on its session's event stream (sending progress) until it ends or the time is up.
func (s *mcpServer) waitRun(ctx context.Context, req *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
	dir, err := in.localPath("out_dir")
	if err != nil {
		return nil, nil, err
	}
	limit := waitMax
	if t, ok := in["timeout_s"].(float64); ok {
		limit = min(limit, time.Duration(t*float64(time.Second)))
	}
	tool := ctx // the download after the wait: the tool call's, not cut by the wait's limit
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	id := in.str("run_id")
	var r struct {
		run
		SessionID string `json:"session_id"`
	}
	getRun := func() (json.RawMessage, error) {
		raw, err := s.get(tool, "/runs/"+url.PathEscape(id)) // also after the wait ran out
		if err == nil {
			err = json.Unmarshal(raw, &r)
		}
		return raw, err
	}
	raw, err := getRun()
	if err != nil {
		return nil, nil, err
	}
	p := &progress{ctx: ctx, req: req}
	since := 0 // the session's replay from the start: the run's own events, however far it got
	for !ended(r.Status) && !r.waiting() {
		status, seq, err := s.c.stream(ctx, r.SessionID, id, since, p)
		since = max(since, seq)
		var apiErr *apiError
		if status == "" && ctx.Err() == nil && errors.As(err, &apiErr) {
			return nil, nil, err
		}
		if status == "" && ctx.Err() == nil {
			select { // the stream dropped: resume after the last seq seen
			case <-ctx.Done():
			case <-time.After(time.Second):
			}
		}
		if raw, err = getRun(); err != nil {
			return nil, nil, err
		}
		if ctx.Err() != nil {
			break
		}
	}
	out := map[string]any{"run": raw, "still_running": !ended(r.Status)}
	if r.waiting() { // API 1.137: a code shot at its stills: look (run.code.stills), then code_shot_go
		out["waiting"] = true
	}
	if dir != "" && r.Status == "succeeded" {
		var log bytes.Buffer
		if err := s.c.download(tool, r.run, dir, in.str("format"), &log); err != nil {
			return nil, nil, err
		}
		saved := []string{}
		for _, l := range strings.Split(strings.TrimSpace(log.String()), "\n") {
			if l != "" && !strings.HasPrefix(l, "take ") {
				saved = append(saved, l)
			}
		}
		out["saved"] = saved
	}
	if ended(r.Status) {
		s.mu.Lock()
		delete(s.runs, id)
		s.mu.Unlock()
	}
	return out, nil, nil
}

// pick answers the gate the row waits at (read from the review when not given).
func (s *mcpServer) pick(ctx context.Context, in args) (any, error) {
	row, _ := in["row"].(float64)
	reject, _ := in["reject"].(bool)
	if reject == (in["take_ids"] != nil) {
		return nil, errors.New("give take_ids to keep, or reject: true")
	}
	items, err := s.c.review(ctx, in.str("batch_id"))
	if err != nil {
		return nil, err
	}
	gate := ""
	for _, it := range items {
		if it.Row == int(row) {
			gate = it.Gate
		}
	}
	if gate == "" {
		return nil, fmt.Errorf("row %d is not waiting for a pick (review_batch lists the rows that are)", int(row))
	}
	body := in.pick("take_ids", "note")
	body["gate"] = gate
	if reject {
		body["reject"] = true // the API's reject is const true: never send false next to take_ids
	}
	return s.send(ctx, http.MethodPost, fmt.Sprintf("/batches/%s/rows/%d/pick", in.esc("batch_id"), int(row)), body, http.StatusAccepted)
}

// exportTimeline plans, then exports the current revision; with out it waits (bounded) and saves the file.
func (s *mcpServer) exportTimeline(ctx context.Context, req *mcp.CallToolRequest, in args) (any, []mcp.Content, error) {
	out, err := in.localPath("out")
	if err != nil {
		return nil, nil, err
	}
	if in["save"] == "download" && out == "" { // API 1.171: the file only, so it must land somewhere
		return nil, nil, errors.New("download needs out")
	}
	base := "/timelines/" + in.esc("timeline_id")
	body := in.pick("host", "upscale", "settings") // API 1.124: Upscale them first; 1.140: the Export dialog's settings
	plan, err := s.send(ctx, http.MethodPost, base+"/export/plan", body, http.StatusOK)
	if err != nil {
		return nil, nil, err
	}
	if in["plan_only"] == true {
		return map[string]any{"plan": plan}, nil, nil
	}
	var pl struct {
		Revision int `json:"revision"`
	}
	_ = json.Unmarshal(plan, &pl)
	body["revision"] = pl.Revision
	if save, ok := in["save"]; ok { // API 1.171: export only (the plan has no save)
		body["save"] = save
	}
	raw, err := s.send(ctx, http.MethodPost, base+"/export", body, http.StatusAccepted)
	if err != nil {
		return nil, nil, err
	}
	if out == "" {
		return map[string]any{"plan": plan, "job": raw}, nil, nil
	}
	tool := ctx // the job reads and the download: the tool call's, not cut by the wait's limit
	ctx, cancel := context.WithTimeout(ctx, waitMax)
	defer cancel()
	p := &progress{ctx: ctx, req: req}
	var j mediaJob
	for {
		if err := json.Unmarshal(raw, &j); err != nil {
			return nil, nil, err
		}
		if j.Progress != nil {
			p.total = float64(j.Progress.Total)
			p.n = float64(j.Progress.Frames) - 1
			p.say(fmt.Sprintf("%s %d/%d frames", j.Status, j.Progress.Frames, j.Progress.Total))
		}
		switch j.Status {
		case "succeeded":
			saved, err := s.c.saveExport(tool, j, out, io.Discard)
			if err != nil {
				return nil, nil, err
			}
			return map[string]any{"plan": plan, "job": raw, "saved": saved}, nil, nil
		case "failed", "cancelled":
			return map[string]any{"plan": plan, "job": raw}, nil, nil
		}
		select {
		case <-ctx.Done():
			return map[string]any{"plan": plan, "job": raw}, nil, nil // still running: show_timeline lists it
		case <-time.After(pollEvery):
		}
		if raw, err = s.get(tool, "/media-jobs/"+url.PathEscape(j.ID)); err != nil { // also after the wait ran out
			return nil, nil, err
		}
	}
}

// readResource answers helm://take/{id} (metadata and thumbnail) and helm://workflow/{id}.
func (s *mcpServer) readResource(ctx context.Context, req *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
	uri := req.Params.URI
	path := ""
	if id, ok := strings.CutPrefix(uri, "helm://take/"); ok {
		path = "/takes/" + url.PathEscape(id)
	} else if id, ok := strings.CutPrefix(uri, "helm://workflow/"); ok {
		path = "/workflows/" + url.PathEscape(id)
	}
	if path == "" {
		return nil, mcp.ResourceNotFoundError(uri)
	}
	raw, err := s.get(ctx, path)
	var apiErr *apiError
	if errors.As(err, &apiErr) && apiErr.status == http.StatusNotFound {
		return nil, mcp.ResourceNotFoundError(uri)
	}
	if err != nil {
		return nil, err
	}
	res := &mcp.ReadResourceResult{Contents: []*mcp.ResourceContents{{URI: uri, MIMEType: "application/json", Text: string(raw)}}}
	if strings.HasPrefix(path, "/takes/") {
		if img, mime := s.thumb(ctx, raw); img != nil {
			res.Contents = append(res.Contents, &mcp.ResourceContents{URI: uri, MIMEType: mime, Blob: img})
		}
	}
	return res, nil
}

// makeCodeShot (API 1.137) posts a code shot: with plan: true its RunPlan, else the held run (tracked as
// run_workflow's runs; wait_run follows it and returns at its stills when it waits there).
func (s *mcpServer) makeCodeShot(ctx context.Context, in args) (any, error) {
	body := in.pick("style", "prompt", "options", "texts", "inputs", "width", "height", "fps", "length_s", "stills_first", "sound", "plan")
	return s.codeShot(ctx, "/code/shots", body)
}

// codeShot posts a code shot (make or edit) to path: with plan the RunPlan, else the held run, watched as the
// session's own (wait_run).
func (s *mcpServer) codeShot(ctx context.Context, path string, body map[string]any) (any, error) {
	if plan, _ := body["plan"].(bool); plan {
		return s.send(ctx, http.MethodPost, path, body, http.StatusOK)
	}
	s.startMu.Lock()
	defer s.startMu.Unlock()
	if err := s.roomForRun(ctx, 1); err != nil {
		return nil, err
	}
	raw, err := s.send(ctx, http.MethodPost, path, body, http.StatusAccepted)
	if err != nil {
		return nil, err
	}
	var r struct {
		run
		Started []struct { // API 1.138: a board's code-edit answers MagicRunStarted
			RunID string `json:"run_id"`
		} `json:"started"`
	}
	if json.Unmarshal(raw, &r) == nil {
		s.mu.Lock()
		if r.ID != "" && !ended(r.Status) {
			s.runs[r.ID] = true
		}
		for _, st := range r.Started {
			s.runs[st.RunID] = true
		}
		s.mu.Unlock()
	}
	return raw, nil
}
