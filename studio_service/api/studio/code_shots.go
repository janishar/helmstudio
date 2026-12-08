package studio

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"maps"
	"math"
	"math/rand/v2"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/messaging"
	"github.com/helmstudio/studio_service/registry"
)

// Code shots: the writer (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer"). POST /code/shots
// makes a run of code-shot (the fake echo-code where none is published) and holds it while pipelines' writer works
// (runs.code, step write, preview, fix, wait): its inputs copied under u/<owner>/code/<run>/in/, cmd.code.write in
// the outbox. The projector (durable studio-code) applies the writer's steps; its done fills the render node's bundle
// and sets step render, which the dispatcher then places as any run on a code env.

const (
	codeCalls, codeRounds = 40, 3
	codeDefaultS          = 10.0
	codeStillsS           = 20.0 // Stills first is on by default past this, and for 3D
	codeStoppedMsg        = "%s:stop"
)

// codeState is runs.code.
type codeState struct {
	Step        string              `json:"step"`
	Round       int                 `json:"round"`
	Segment     *int                `json:"segment,omitempty"`
	Segments    *int                `json:"segments,omitempty"`
	Stills      []message.CodeStill `json:"stills,omitempty"`
	Style       dto.CodeStyleRef    `json:"style"`
	Dim         string              `json:"dim"`
	TokensIn    int                 `json:"tokens_in"`
	TokensOut   int                 `json:"tokens_out"`
	Budget      int                 `json:"budget"`
	Writer      *dto.CodeWriter     `json:"writer"`
	Note        *string             `json:"note,omitempty"`
	Seq         int64               `json:"seq"` // the last step applied (pipelines' millisecond clock)
	BundleKey   *string             `json:"bundle_key,omitempty"`
	StillsFirst bool                `json:"stills_first"`
	Title       string              `json:"title,omitempty"`    // the style's title when it was made (Take.code.title)
	Prompt      string              `json:"prompt,omitempty"`   // what was asked (an Edit's writer reads it again)
	EditOf      *string             `json:"edit_of,omitempty"`  // plan 59 phase 4: the take an Edit started from
	FixedBy     *string             `json:"fixed_by,omitempty"` // a failed write's Fix: the shot it made
	// plan 59 phase 6: the Sound chip (music | music_effects; absent: off), what its sound is made from (nil: none),
	// its chained runs, the takes it used and the parts it could not make
	Sound      string          `json:"sound,omitempty"`
	SoundPlan  *codeSoundPlan  `json:"sound_plan,omitempty"`
	SoundRuns  []codeSoundRun  `json:"sound_runs,omitempty"`
	SoundTakes *codeSoundTakes `json:"sound_takes,omitempty"`
	SoundNote  string          `json:"sound_note,omitempty"`
}

// held reports a code shot still being written (studio never releases it).
func (c *codeState) held() bool { return c != nil && c.Step != "render" }

func readCode(raw []byte) *codeState {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	c := new(codeState)
	if json.Unmarshal(raw, c) != nil {
		return nil
	}
	return c
}

// codeBudget is a shot's token budget: 300k up to 60 s, rising in a straight line to 1M at 20 min.
func codeBudget(seconds float64) int {
	if seconds <= 60 {
		return 300_000
	}
	return int(math.Round(300_000 + (min(seconds, 1200)-60)/1140*700_000))
}

// codeSegments is how many parts a shot is written in (at most 60 s each).
func codeSegments(seconds float64) int { return max(1, int(math.Ceil(seconds/60))) }

// codeWorkers are the render workers a host plans for 2D and 3D (runner_service packs/code, phase 0).
var codeWorkers = map[string]int{"2d": 8, "3d": 6}

// codePeak is the render's planned peak in GB (the pack's formula).
func codePeak(dim string, workers int, mp float64) float64 {
	a, b := 0.3, 0.14
	if dim == "3d" {
		a, b = 0.4, 0.15
	}
	return 0.5 + float64(workers)*(a+b*mp)
}

// codeRenderS is the render's planned seconds (phase 0): frames ÷ min(W × 1000 ÷ (25 + 5·mp + draw_ms), 300 ÷ √mp) + 1.
func codeRenderS(frames, workers int, mp, drawMS float64) int {
	return int(math.Ceil(float64(frames)/min(float64(workers)*1000/(25+5*mp+drawMS), 300/math.Sqrt(mp)) + 1))
}

// ------------------------------------------------------------------ styles

// onStyle is a style of a code-styles pack that is on.
type onStyle struct {
	Pack  pluginRow
	Style codeStyle
}

func (o onStyle) ref() dto.CodeStyleRef {
	return dto.CodeStyleRef{Pack: o.Pack.Name, Name: o.Style.Name, Version: o.Pack.Manifest.Version}
}

func (o onStyle) refText() string {
	r := o.ref()
	return r.Pack + "/" + r.Name + "@" + r.Version
}

// onCodeStyles are the styles of the packs that are on in the picker's order (alpha.11 row 18): the built-in pack
// first, then the added ones by name (byte order, as the web's), each pack's styles in its own order.
func onCodeStyles(ctx context.Context, tx pgx.Tx) ([]onStyle, error) {
	rows, err := readPlugins(ctx, tx, `WHERE enabled AND blocked = '' AND manifest->>'kind' = 'code-styles'`)
	slices.SortFunc(rows, func(a, b pluginRow) int {
		return cmp.Or(cmpBool(a.Origin != "built_in", b.Origin != "built_in"), strings.Compare(a.Name, b.Name))
	})
	var out []onStyle
	for _, r := range rows {
		for _, st := range r.Manifest.Styles {
			out = append(out, onStyle{r, st})
		}
	}
	return out, err
}

// pickStyle is the style ref names: `<name>`, `<pack>/<name>` or `<pack>/<name>@<version>`, among the on ones.
func pickStyle(styles []onStyle, ref string) (onStyle, error) {
	pack, name, found := strings.Cut(ref, "/")
	if !found {
		pack, name = "", ref
	}
	name, version, _ := strings.Cut(name, "@")
	var hits []onStyle
	for _, o := range styles {
		if o.Style.Name == name && (pack == "" || o.Pack.Name == pack) && (version == "" || o.Pack.Manifest.Version == version) {
			hits = append(hits, o)
		}
	}
	switch len(hits) {
	case 0:
		return onStyle{}, network.NewUnprocessableError("Style is off: Plugins", nil)
	case 1:
		return hits[0], nil
	}
	return onStyle{}, network.NewUnprocessableError("style: "+name+" is in several packs; name its pack", nil)
}

// styleParams are a style's options as registry params.
func styleParams(st codeStyle) []registry.Param {
	out := make([]registry.Param, 0, len(st.Options))
	for _, o := range st.Options {
		var p registry.Param
		raw, _ := json.Marshal(o)
		if json.Unmarshal(raw, &p) == nil {
			out = append(out, p)
		}
	}
	return out
}

// codeOptions checks values against the style's options (types, bounds, enums, then its rules over the merged
// values): the values given, or `Options: <name> <reason>`.
func codeOptions(st codeStyle, values map[string]any) (map[string]any, string) {
	params := styleParams(st)
	merged, out := map[string]any{}, map[string]any{}
	for _, p := range params {
		merged[p.Name] = p.Default
	}
	for _, name := range slices.Sorted(maps.Keys(values)) {
		i := slices.IndexFunc(params, func(p registry.Param) bool { return p.Name == name })
		if i < 0 {
			return nil, "Options: " + name + " is not an option of " + st.Title
		}
		v, why := check(params[i], values[name])
		if why != "" {
			return nil, "Options: " + name + " " + why
		}
		merged[name], out[name] = v, v
	}
	get := func(ref string) (any, error) {
		v, ok := merged[ref]
		if !ok {
			return nil, errNoRef
		}
		if n, isInt := v.(int64); isInt {
			return float64(n), nil
		}
		return v, nil
	}
	for _, p := range params {
		for _, rule := range p.Rules {
			if text := ruleText(rule, get); text != "" {
				return nil, "Options: " + p.Name + " " + text
			}
		}
	}
	return out, ""
}

// codeTexts checks the texts against the style's fields.
func codeTexts(st codeStyle, texts map[string]any) string {
	for _, name := range slices.Sorted(maps.Keys(texts)) {
		i := slices.IndexFunc(st.Texts, func(t map[string]any) bool { return t["name"] == name })
		if i < 0 {
			return "texts: " + name + " is not a text of " + st.Title
		}
		field := st.Texts[i]
		most, _ := field["max"].(float64)
		rows, hasRows := field["rows"].(float64)
		switch v := texts[name].(type) {
		case string:
			if most > 0 && float64(len([]rune(v))) > most {
				return fmt.Sprintf("texts: %s over %d characters", name, int(most))
			}
		case []any:
			if !hasRows {
				return "texts: " + name + " is one line of text"
			} else if float64(len(v)) > rows {
				return fmt.Sprintf("texts: %s over %d lines", name, int(rows))
			}
			for _, line := range v {
				if s, _ := line.(string); most > 0 && float64(len([]rune(s))) > most {
					return fmt.Sprintf("texts: %s lines over %d characters", name, int(most))
				}
			}
		}
	}
	return ""
}

func cmpBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case a:
		return 1
	}
	return -1
}

// recentMax is how many styles the picker's Recent holds (alpha.11 row 18).
const recentMax = 3

// CodeStyles is GET /code/styles: the styles of the packs that are on in the picker's order, each thumb (and loop) in
// the store (stored once by its content: plugins/code-styles/<pack>/<name>-<hash>.webp, served by files_service); the
// packs in that order and the caller's recent styles (alpha.11 row 18).
func (s *Service) CodeStyles(ctx context.Context, caller common.Caller) (dto.CodeStyleList, error) {
	var styles []onStyle
	var used []string // <pack>/<name> of the caller's code takes, newest first
	if err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		if styles, err = onCodeStyles(ctx, tx); err != nil {
			return err
		}
		// no new storage: a code take's style is its run's (Take.code.style); a few more than kept, for styles now off
		used, err = collect[string](ctx, tx, `SELECT (r.code->'style'->>'pack') || '/' || (r.code->'style'->>'name')
			FROM takes t JOIN runs r ON r.id = t.run_id
			WHERE t.owner_id = $1 AND t.deleted_at IS NULL AND r.code->'style' IS NOT NULL
			GROUP BY 1 ORDER BY max(t.created_at) DESC LIMIT 32`, caller.ID)
		return err
	}); err != nil {
		return dto.CodeStyleList{}, err
	}
	out := dto.CodeStyleList{Styles: []dto.CodeStyle{}, Packs: []dto.CodeStylePack{}, Recent: []string{}}
	for _, o := range styles {
		st := o.Style
		item := dto.CodeStyle{Pack: o.Pack.Name, Name: st.Name, Version: o.Pack.Manifest.Version, Title: st.Title,
			Dim: st.Dim, For: st.For, Options: st.Options, Inputs: []dto.CodeStyleInput{}, Texts: []dto.CodeStyleText{},
			StillsFirst: st.StillsFirst, Sound: soundKinds(st)}
		if item.Options == nil {
			item.Options = []map[string]any{}
		}
		for _, in := range st.Inputs {
			name, _ := in["name"].(string)
			label, _ := in["label"].(string)
			accepts, _ := in["accepts"].(string)
			optional, _ := in["optional"].(bool)
			item.Inputs = append(item.Inputs, dto.CodeStyleInput{Name: name, Label: label, Accepts: accepts, Optional: optional})
		}
		for _, t := range st.Texts {
			name, _ := t["name"].(string)
			label, _ := t["label"].(string)
			most, _ := t["max"].(float64)
			credits, _ := t["credits"].(bool)
			text := dto.CodeStyleText{Name: name, Label: label, Max: int(most), Credits: credits}
			if rows, ok := t["rows"].(float64); ok {
				n := int(rows)
				text.Rows = &n
			}
			item.Texts = append(item.Texts, text)
		}
		key, err := s.styleThumb(ctx, o)
		if err != nil { // gone since the scan: the style is left out until the next one
			log.Printf("style %s/%s's thumb: %v", o.Pack.Name, st.Name, err)
			continue
		}
		item.ThumbURL = s.signer.Sign(key)
		// ponytail: each list reads and hashes every thumb and loop (≤ 64 styles); cache by the pack's scan if it shows
		switch key, err := s.stylePicture(ctx, o, "loop.webp"); {
		case err == nil:
			url := s.signer.Sign(key)
			item.LoopURL = &url
		case !errors.Is(err, fs.ErrNotExist): // optional: a broken one leaves the still thumb
			log.Printf("style %s/%s's loop: %v", o.Pack.Name, st.Name, err)
		}
		// a pack is listed once a style of it is kept: never an empty section
		if n := len(out.Packs); n == 0 || out.Packs[n-1].Name != o.Pack.Name {
			out.Packs = append(out.Packs, dto.CodeStylePack{Name: o.Pack.Name, Title: o.Pack.Manifest.Title,
				Version: o.Pack.Manifest.Version, Origin: o.Pack.Origin})
		}
		out.Styles = append(out.Styles, item)
	}
	for _, id := range used {
		if len(out.Recent) < recentMax && slices.ContainsFunc(out.Styles, func(x dto.CodeStyle) bool { return x.Pack+"/"+x.Name == id }) {
			out.Recent = append(out.Recent, id)
		}
	}
	return out, nil
}

// CodeStyleGuide is GET /code/styles/{pack}/{name}/guide (alpha.11 row 18): a style's GUIDE.md, of a pack that is on;
// for an admin also of one that is off.
func (s *Service) CodeStyleGuide(ctx context.Context, caller common.Caller, pack, name string) (dto.CodeStyleGuide, error) {
	gone := network.NewNotFoundError("No style "+pack+"/"+name, nil)
	var rows []pluginRow
	if err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		rows, err = readPlugins(ctx, tx, `WHERE name = $1 AND blocked = '' AND manifest->>'kind' = 'code-styles'`, pack)
		return err
	}); err != nil {
		return dto.CodeStyleGuide{}, err
	}
	if len(rows) != 1 || !rows[0].Enabled && !caller.IsAdmin() {
		return dto.CodeStyleGuide{}, gone
	}
	i := slices.IndexFunc(rows[0].Manifest.Styles, func(st codeStyle) bool { return st.Name == name })
	if i < 0 {
		return dto.CodeStyleGuide{}, gone
	}
	st := rows[0].Manifest.Styles[i]
	data, err := readLimited(filepath.Join(rows[0].Dir, "styles", st.Name, "GUIDE.md"), guideMax)
	if err != nil || len(data) > guideMax {
		log.Printf("style %s/%s's guide: %v", pack, name, err)
		return dto.CodeStyleGuide{}, gone
	}
	return dto.CodeStyleGuide{Pack: pack, Name: st.Name, Title: st.Title, Text: string(data)}, nil
}

const (
	thumbMax = 2 << 20 // a style's thumb.webp or loop.webp
	guideMax = 64 << 10
)

// styleThumb is the style's thumb's key in the store, put there the first time: read never through a link.
func (s *Service) styleThumb(ctx context.Context, o onStyle) (string, error) {
	return s.stylePicture(ctx, o, "thumb.webp")
}

// stylePicture is the key in the store of a style's thumb.webp or loop.webp (alpha.11 row 18), put there the first
// time: read never through a link; a loop's key ends -loop-<hash>.webp.
func (s *Service) stylePicture(ctx context.Context, o onStyle, file string) (string, error) {
	data, err := readLimited(filepath.Join(o.Pack.Dir, "styles", o.Style.Name, file), thumbMax)
	if err == nil && len(data) > thumbMax {
		err = errors.New(file + " is over 2 MB")
	}
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(data)
	kind := map[string]string{"thumb.webp": "", "loop.webp": "loop-"}[file]
	key := fmt.Sprintf("plugins/code-styles/%s/%s-%s%s.webp", o.Pack.Name, o.Style.Name, kind, hex.EncodeToString(sum[:8]))
	if _, err := s.store.Stat(ctx, key); errors.Is(err, storage.ErrNotFound) {
		err = s.store.Put(ctx, key, bytes.NewReader(data), int64(len(data)), "image/webp")
		return key, err
	} else if err != nil {
		return "", err
	}
	return key, nil
}

// ------------------------------------------------------------------ the writer

// codeWriter is the writer's settings as pipelines takes them (the Assistant's, its source the writer): the
// Assistant's model, or the run's pick (an enabled provider of kind server, or remote while remote is on).
func (s *Service) codeWriter(ctx context.Context, tx pgx.Tx, pick *dto.CodeWriter) (message.AssistantSettings, dto.CodeWriter, error) {
	status, snap, err := s.assistantConfig(ctx, tx)
	if err != nil {
		return snap, dto.CodeWriter{}, err
	}
	if pick == nil {
		if !status.Enabled {
			return snap, dto.CodeWriter{}, network.NewUnprocessableError("No writer: set up the Assistant", nil)
		}
		snap.Search, snap.Auto = nil, false
		for name := range snap.Providers {
			if name != status.Provider.Name {
				delete(snap.Providers, name)
			}
		}
		return snap, dto.CodeWriter{Provider: status.Provider.Name, Model: status.Provider.Model}, nil
	}
	set, err := readAssistantSettings(ctx, tx)
	if err != nil {
		return snap, dto.CodeWriter{}, err
	}
	rows, err := readProviders(ctx, tx, true)
	if err != nil {
		return snap, dto.CodeWriter{}, err
	}
	i := slices.IndexFunc(rows, func(p providerRow) bool { return p.Name == pick.Provider })
	switch {
	case i < 0 || !slices.Contains(rows[i].Models, pick.Model) || (rows[i].Kind != "server" && rows[i].Kind != "remote"):
		return snap, dto.CodeWriter{}, network.NewUnprocessableError("writer: no enabled provider "+pick.Provider+" with model "+pick.Model, nil)
	case rows[i].Kind == "remote" && !s.remoteOn:
		return snap, dto.CodeWriter{}, network.NewUnprocessableError("Writer is remote: remote is off", nil)
	}
	p := rows[i]
	out := message.AssistantSettings{Providers: map[string]map[string]any{p.Name: p.snapshot()}, Limits: toJSON(set.Limits),
		Source: map[string]any{"kind": p.Kind, "provider": p.Name, "model": pick.Model}, Sees: modelSees(p.Preset, pick.Model),
		WindowTokens: s.window(ctx, set, p, pick.Model)}
	if p.Kind == "server" {
		out.Source["host"] = deref(p.Host)
	}
	return out, *pick, nil
}

// codeWorkflow is the code shot workflow: code-shot, else the fake echo-code where no code-shot is published (the
// test stack), with its render node's id.
func (s *Service) codeWorkflow() (registry.Workflow, string, error) {
	templates := s.registry.Workflows()
	for _, id := range []string{"code-shot", "echo-code"} {
		if i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id }); i >= 0 {
			for node, n := range templates[i].Nodes {
				if registry.IsCodeKind(n.Kind) {
					return templates[i], node, nil
				}
			}
		}
	}
	return registry.Workflow{}, "", network.NewConflictError("No render runner: start helmstudio on the Mac", nil)
}

// codeShotPlan is the shot as asked: its style, the run's inputs and the write message (without the run's id, its
// copied inputs and seed).
type codeShotPlan struct {
	style       onStyle
	workflow    registry.Workflow
	node        string
	inputs      map[string]any
	write       message.CodeWrite
	frames      int
	seconds     float64
	stillsFirst bool
	sound       *codeSoundPlan // plan 59 phase 6 (nil: none)
}

// planCodeShot checks a CodeShot against the style that is on and the writer: the run's inputs and its write
// message (inputs and ids filled by the caller).
func (s *Service) planCodeShot(ctx context.Context, tx pgx.Tx, ownerID string, body *dto.CodeShot) (codeShotPlan, error) {
	var out codeShotPlan
	styles, err := onCodeStyles(ctx, tx)
	if err != nil {
		return out, err
	}
	if out.style, err = pickStyle(styles, body.Style); err != nil {
		return out, err
	}
	st := out.style.Style
	opts, why := codeOptions(st, body.Options)
	if why == "" {
		why = codeTexts(st, body.Texts)
	}
	for _, in := range st.Inputs {
		if name, _ := in["name"].(string); why == "" && in["optional"] != true && body.Inputs[name] == "" {
			why = "inputs: " + name + " is required"
		}
	}
	if why != "" {
		return out, network.NewUnprocessableError(why, nil)
	}
	if out.workflow, out.node, err = s.codeWorkflow(); err != nil {
		return out, err
	}
	w, h, fps := cmp.Or(deref(body.Width), 1920), cmp.Or(deref(body.Height), 1080), cmp.Or(deref(body.FPS), 24)
	if body.LengthS == nil { // alpha.11 row 20: a video input's length (Free's Under), set on body for the caller's card
		sec, err := videoInputSeconds(ctx, tx, ownerID, st, body.Inputs)
		if err != nil {
			return out, err
		}
		body.LengthS = sec
	}
	seconds := codeDefaultS
	if body.LengthS != nil {
		seconds = *body.LengthS
	}
	out.frames = max(2*fps, int(math.Round(seconds*float64(fps))))
	out.seconds = float64(out.frames) / float64(fps)
	out.stillsFirst = stillsFirst(st, out.seconds, body.StillsFirst)
	n := out.node
	var plain map[string]any // the inputs as JSON gives them (ints as numbers)
	raw, _ := json.Marshal(opts)
	_ = json.Unmarshal(raw, &plain)
	out.inputs = map[string]any{n + ".style": out.style.refText(), n + ".options": plain, n + ".width": float64(w),
		n + ".height": float64(h), n + ".fps": float64(fps), n + ".frames": float64(out.frames)}
	if out.sound, err = planSound(&out.style.Style, st.Title, deref(body.Sound), soundLine(body.Prompt), promptEffects(body.Prompt), opts, out.seconds, musicInput(st, body.Inputs)); err != nil {
		return out, err
	}
	settings, writer, err := s.codeWriter(ctx, tx, body.Writer)
	if err != nil {
		return out, err
	}
	texts := body.Texts
	if texts == nil {
		texts = map[string]any{}
	}
	ref := out.style.ref()
	cw := message.CodeWriterModel(writer)
	out.write = message.CodeWrite{Style: message.CodeStyle(ref), Prompt: body.Prompt, Options: opts, Texts: texts,
		Inputs: []message.CodeInput{}, Width: w, Height: h, FPS: fps, DurationS: out.seconds, Dim: st.Dim,
		StillsFirst: out.stillsFirst, Writer: &cw, Cues: out.sound != nil && len(out.sound.Effects) > 0, Effects: out.sound.cueEffects(),
		Budget: message.CodeBudget{Tokens: codeBudget(out.seconds), Calls: codeCalls, Rounds: codeRounds}, Settings: &settings}
	return out, nil
}

// videoInputSeconds is the length of the first of the style's video inputs given a video take of the owner's (2 to
// 1200 s), nil when there is none; a take that is not one is refused later, when the inputs are copied.
func videoInputSeconds(ctx context.Context, tx pgx.Tx, ownerID string, st codeStyle, takes map[string]string) (*float64, error) {
	for _, in := range st.Inputs {
		name, _ := in["name"].(string)
		if in["accepts"] != "video" || !utility.IsUUID(takes[name]) {
			continue
		}
		var sec *float64
		err := tx.QueryRow(ctx, `SELECT (video->>'duration_s')::float8 FROM takes WHERE id = $1 AND owner_id = $2
			AND kind = 'video' AND deleted_at IS NULL AND ready`, takes[name], ownerID).Scan(&sec)
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && sec == nil) {
			continue
		} else if err != nil {
			return nil, err
		}
		v := min(max(*sec, 2), 1200)
		return &v, nil
	}
	return nil, nil
}

// stillsFirst is whether the writer shows stills before the render: asked, else the style's own rule (3D, or its
// stills_first) or a shot over codeStillsS.
func stillsFirst(st codeStyle, seconds float64, asked *bool) bool {
	if asked != nil {
		return *asked
	}
	if st.StillsFirst != nil {
		return *st.StillsFirst || seconds > codeStillsS
	}
	return st.Dim == "3d" || seconds > codeStillsS
}

// codeCost is RunPlan.code for a planned shot on host (its budget in hundredths, -1: none reported) and soundS its
// sound's seconds.
func codeCost(p codeShotPlan, budget int, fits *string, soundS int) *dto.RunPlanCode {
	st := p.style.Style
	mp := float64(p.write.Width*p.write.Height) / 1e6
	workers := codeWorkers[st.Dim]
	for workers > 1 && budget >= 0 && codePeak(st.Dim, workers, mp) > float64(budget)/100 {
		workers--
	}
	draw := 0.0
	if st.DrawMS != nil {
		draw = *st.DrawMS
	}
	in, outT := st.Tokens["in"], st.Tokens["out"]
	if in+outT == 0 {
		in, outT = 80_000, 20_000
	}
	scale := max(1, p.seconds/60)
	tokens := int(float64(in+outT)*scale) + 6*1500
	segments := codeSegments(p.seconds)
	return &dto.RunPlanCode{WriteS: 90 + 60*(segments-1), RenderS: codeRenderS(p.frames, workers, mp, draw), SoundS: soundS,
		Tokens: min(tokens, p.write.Budget.Tokens), Budget: p.write.Budget.Tokens, Workers: workers,
		PeakGB: math.Round(codePeak(st.Dim, workers, mp)*100) / 100, Fits: fits}
}

// CodeShot is POST /code/shots: with plan the RunPlan (with code), else the held run.
func (s *Service) CodeShot(ctx context.Context, caller common.Caller, body *dto.CodeShot) (*dto.RunPlan, *dto.Run, error) {
	if !s.registry.Ready() {
		return nil, nil, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	if body.SessionID != nil && !utility.IsUUID(*body.SessionID) {
		return nil, nil, errNotFound
	}
	var plan *dto.RunPlan
	var run *dto.Run
	var copied []message.CodeInput // the inputs copied for the run: deleted when its transaction does not commit
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		plan, run, copied, err = s.makeCodeShot(ctx, tx, caller, body)
		return err
	})
	if err != nil {
		s.dropCodeInputs(ctx, copied) // copied, but the run they were copied for was never made
		return nil, nil, err
	}
	if run != nil {
		return nil, run, s.placeQueued(ctx, run)
	}
	return plan, nil, nil
}

// makeCodeShot is CodeShot in tx: with plan the RunPlan, else the held run in body.SessionID (else the caller's
// newest session) and the inputs it copied (the caller drops them should tx not commit).
func (s *Service) makeCodeShot(ctx context.Context, tx pgx.Tx, caller common.Caller, body *dto.CodeShot) (*dto.RunPlan, *dto.Run, []message.CodeInput, error) {
	p, err := s.planCodeShot(ctx, tx, caller.ID, body)
	if err != nil {
		return nil, nil, nil, err
	}
	req := &dto.RunRequest{WorkflowID: p.workflow.ID, Inputs: p.inputs, CodeShot: true}
	_, probe, _, err := s.probeRun(ctx, tx, caller, req)
	if err != nil {
		return nil, nil, nil, err
	}
	fits, hosts := s.codeFitsNow(probe, p.style.Style.Dim)
	if body.Plan {
		return s.codePlan(p, probe, fits, hosts), nil, nil, nil
	}
	if err := codeBlocked(fits); err != nil {
		return nil, nil, nil, err
	}
	sid, err := codeSession(ctx, tx, caller.ID, body.SessionID)
	if err != nil {
		return nil, nil, nil, err
	}
	p.write.Seed = int64(rand.Uint32())
	if body.Seed != nil {
		p.write.Seed = *body.Seed
	}
	writer := dto.CodeWriter(*p.write.Writer)
	state := codeState{Step: "write", Style: p.style.ref(), Dim: p.style.Style.Dim, Budget: p.write.Budget.Tokens,
		Writer: &writer, StillsFirst: p.stillsFirst, Title: p.style.Style.Title, Prompt: body.Prompt}
	if p.sound != nil {
		p.sound.Seed = p.write.Seed
		state.SoundPlan = p.sound
	}
	if snd := deref(body.Sound); snd != "off" {
		state.Sound = snd
	}
	run, copied, err := s.holdCode(ctx, tx, caller, sid, req, p.write, state, func(runID string) ([]message.CodeInput, error) {
		return s.copyCodeInputs(ctx, tx, caller.ID, runID, p.style.Style, body.Inputs)
	})
	return nil, run, copied, err
}

// codeFitsNow is why a code shot can't render now (nil when it can) and the hosts it could render on.
func (s *Service) codeFitsNow(probe model.Run, dim string) (*string, []string) {
	slots, _, reason := eligible(s.registry, s.registry.Hosts(), probe, time.Now())
	return codeFits(reason, dim), slices.Sorted(maps.Keys(slots))
}

// codePlan is a planned shot's RunPlan: its host (the first that fits), peak and cost.
func (s *Service) codePlan(p codeShotPlan, probe model.Run, fits *string, hosts []string) *dto.RunPlan {
	plan := &dto.RunPlan{Reason: fits}
	budget := -1
	if fits == nil && len(hosts) > 0 {
		host := hosts[0]
		plan.Host = &host
		budget, _ = budgets(s.registry.Hosts(), host)
		if pk := planOf(s.registry, host, probe); pk.peak >= 0 {
			gb := float64(pk.peak) / 100
			plan.PeakGB = &gb
		}
	}
	plan.Code = codeCost(p, budget, fits, s.soundSeconds(p.sound))
	return plan
}

// codeBlocked is a shot that can't render now as its error: no render runner is 409, any other reason 422.
func codeBlocked(fits *string) error {
	switch {
	case fits == nil:
		return nil
	case strings.HasPrefix(*fits, "No render runner"):
		return network.NewConflictError(*fits, nil)
	}
	return network.NewUnprocessableError(*fits, nil)
}

// holdCode makes the shot's run in session sid and holds it: its inputs copied (copyIn), Run.code set to state and
// cmd.code.write in the outbox. The inputs copied come back so a caller whose transaction fails can drop them.
func (s *Service) holdCode(ctx context.Context, tx pgx.Tx, caller common.Caller, sid string, req *dto.RunRequest,
	write message.CodeWrite, state codeState, copyIn func(runID string) ([]message.CodeInput, error)) (*dto.Run, []message.CodeInput, error) {
	out, err := s.createRun(ctx, tx, caller, sid, req)
	if err != nil || out.Status != "queued" {
		return &out, nil, err
	}
	if write.Inputs, err = copyIn(out.ID); err != nil {
		return nil, nil, err
	}
	write.RunID = out.ID
	row, err := one[model.Run](ctx, tx, `UPDATE runs SET code = $2 WHERE id = $1 RETURNING `+model.RunCols, out.ID, state)
	if err != nil {
		return nil, write.Inputs, err
	}
	if err := messaging.Enqueue(ctx, tx, messaging.Command{JobID: out.ID, OwnerID: caller.ID,
		MsgID: out.ID + ":write:1", Data: write}); err != nil {
		return nil, write.Inputs, err
	}
	run := s.runDTO(row, nil)
	return &run, write.Inputs, nil
}

// codeFits is why a code shot can't render now in words (contracts: RunPlanCode.fits), nil when it can.
func codeFits(reason, dim string) *string {
	switch {
	case reason == "":
		return nil
	case strings.HasPrefix(reason, "no live host for env"):
		reason = "No render runner: start helmstudio on the Mac"
	case strings.Contains(reason, "GPU") && dim == "3d":
		reason = "3D needs a GPU host"
	}
	return &reason
}

// codeSession is the session asked for (404 when not the caller's), else the caller's newest listed one (not a
// board's), else a new one.
func codeSession(ctx context.Context, tx pgx.Tx, ownerID string, asked *string) (string, error) {
	if asked != nil {
		var id string
		err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE id = $1`, *asked).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return "", errNotFound
		}
		return id, err
	}
	var id string
	// API 1.138: a board's hidden session (its Code shots' runs) is never the newest one Create lists
	err := tx.QueryRow(ctx, `SELECT id::text FROM sessions s WHERE owner_id = $1 AND NOT EXISTS (SELECT 1 FROM magic_boards b
		WHERE b.session_id = s.id) ORDER BY updated_at DESC LIMIT 1`, ownerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		id = utility.NewID()
		_, err = tx.Exec(ctx, `INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'Code shots')`, id, ownerID)
	}
	return id, err
}

// copyCodeInputs copies each input take (the caller's, ready, of the kind the style's input accepts) to
// u/<owner>/code/<run>/in/<name><ext> (an SVG take: its .svg).
func (s *Service) copyCodeInputs(ctx context.Context, tx pgx.Tx, ownerID, runID string, st codeStyle, takes map[string]string) ([]message.CodeInput, error) {
	out := []message.CodeInput{}
	for _, name := range slices.Sorted(maps.Keys(takes)) {
		i := slices.IndexFunc(st.Inputs, func(in map[string]any) bool { return in["name"] == name })
		if i < 0 {
			return nil, network.NewUnprocessableError("inputs: "+name+" is not an input of "+st.Title, nil)
		}
		accepts, _ := st.Inputs[i]["accepts"].(string)
		id := takes[name]
		if !utility.IsUUID(id) {
			return nil, network.NewUnprocessableError("inputs: "+name+": no such take", nil)
		}
		// plan 65 phase 5: an SVG take's .svg, not its poster (the page inlines it; helm.json's path ends .svg)
		var kind, key string
		err := tx.QueryRow(ctx, `SELECT kind, COALESCE(svg->>'key', key) FROM takes WHERE id = $1 AND owner_id = $2
			AND deleted_at IS NULL AND ready`, id, ownerID).Scan(&kind, &key)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, network.NewUnprocessableError("inputs: "+name+": no such take", nil)
		} else if err != nil {
			return nil, err
		}
		if kind != accepts {
			return nil, network.NewUnprocessableError("inputs: "+name+" takes "+map[string]string{"image": "an image",
				"audio": "an audio take", "video": "a video"}[accepts], nil)
		}
		dst := fmt.Sprintf("u/%s/code/%s/in/%s%s", ownerID, runID, name, strings.ToLower(path.Ext(key)))
		if err := s.store.Copy(ctx, key, dst); err != nil {
			s.dropCodeInputs(ctx, out)
			return nil, err
		}
		out = append(out, message.CodeInput{Name: name, TakeID: id, Key: dst, Kind: kind})
	}
	return out, nil
}

// dropCodeInputs deletes the copies of a run that was never made (errors logged: the objects stay).
func (s *Service) dropCodeInputs(ctx context.Context, inputs []message.CodeInput) {
	keys := make([]string, 0, len(inputs))
	for _, in := range inputs {
		keys = append(keys, in.Key)
	}
	if len(keys) == 0 {
		return
	}
	if err := s.store.Delete(ctx, keys...); err != nil {
		log.Printf("code inputs: %v", err)
	}
}

// codeDTO is Run.code: the stills signed, a render's chunks from its progress.
func (s *Service) codeDTO(run model.Run) *dto.RunCode {
	c := readCode(run.Code)
	if c == nil {
		return nil
	}
	out := &dto.RunCode{Step: c.Step, Round: c.Round, Segment: c.Segment, Segments: c.Segments, Style: c.Style,
		TokensIn: c.TokensIn, TokensOut: c.TokensOut, Budget: c.Budget, Writer: c.Writer, Note: c.Note, Sound: c.Sound}
	for _, r := range c.SoundRuns {
		out.SoundRuns = append(out.SoundRuns, r.RunID)
	}
	out.Kept = run.Status == "failed" && c.Step != "render" && c.BundleKey != nil
	for _, st := range c.Stills {
		out.Stills = append(out.Stills, dto.CodeStill{T: st.T, URL: s.signer.Sign(st.Key)})
	}
	var p struct {
		Chunk      *message.Chunk      `json:"chunk"`
		ChunksDone []message.ChunkDone `json:"chunks_done"`
	}
	if c.Step == "render" && json.Unmarshal(run.Progress, &p) == nil && p.Chunk != nil {
		out.Chunks = &dto.CodeChunks{Done: len(p.ChunksDone), Of: p.Chunk.Of}
	}
	return out
}

// ------------------------------------------------------------------ Render, Fix, Retry

// CodeGo is POST /runs/{id}/code: Render or Fix a shot waiting at its stills, or Retry a failed render.
func (s *Service) CodeGo(ctx context.Context, caller common.Caller, runID string, body *dto.CodeGo) (dto.Run, error) {
	if !utility.IsUUID(runID) {
		return dto.Run{}, errNotFound
	}
	var out dto.Run
	var made *dto.Run              // a failed write's Fix: the new shot
	var copied []message.CodeInput // its inputs, dropped when the transaction does not commit
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, runID)
		if err != nil {
			return err
		}
		c := readCode(run.Code)
		if c == nil {
			return errNotFound
		}
		if body.Action == "retry" {
			if run, err = s.retryCode(ctx, tx, caller, run, c); err != nil {
				return err
			}
			out = s.runDTO(run, nil)
			return nil
		}
		if body.Action == "fix" && run.Status == "failed" && c.Step != "render" && c.BundleKey != nil {
			if made, copied, err = s.fixFailed(ctx, tx, caller, run, c, strings.TrimSpace(*body.Note)); err == nil {
				out = *made
			}
			return err
		}
		switch {
		case run.Status != "queued" || c.Step != "wait":
			return network.NewConflictError("Not waiting", nil)
		case body.Action == "fix" && c.Round >= codeRounds:
			return network.NewConflictError("Render only", nil)
		}
		msg := message.CodeGo{RunID: run.ID, Action: body.Action, Round: c.Round, Note: body.Note}
		if err := messaging.Enqueue(ctx, tx, messaging.Command{JobID: run.ID, OwnerID: run.OwnerID,
			MsgID: fmt.Sprintf("%s:go:%d:%d", run.ID, c.Round, c.Seq), Data: msg}); err != nil {
			return err
		}
		note := "Packing"
		c.Step = "preview"
		if c.Round > 0 {
			c.Step = "fix"
		}
		if body.Action == "fix" {
			c.Step, note = "fix", "Fixing: "+*body.Note
		}
		c.Note = &note
		if run, err = one[model.Run](ctx, tx, `UPDATE runs SET code = $2 WHERE id = $1 RETURNING `+model.RunCols, run.ID, c); err != nil {
			return err
		}
		out = s.runDTO(run, nil)
		return nil
	})
	if err != nil {
		s.dropCodeInputs(ctx, copied)
		return out, err
	}
	if made != nil { // placed first: the answer carries its host and position
		err := s.placeQueued(ctx, made)
		return *made, err
	}
	return out, nil
}

// retryCode puts a code shot that failed while it rendered back in line as its next attempt: the render keeps every
// chunk its index lists and draws the rest (Code shots: Resume).
func (s *Service) retryCode(ctx context.Context, tx pgx.Tx, caller common.Caller, run model.Run, c *codeState) (model.Run, error) {
	if run.Status != "failed" || c.Step != "render" || c.BundleKey == nil {
		return run, network.NewConflictError("Not a failed render", nil)
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM runs WHERE owner_id = $1 AND lane = 'interactive'
		AND status IN ('queued', 'running')`, caller.ID).Scan(&open); err != nil {
		return run, err
	} else if open >= MaxOpenRuns {
		return run, network.NewConflictError(fmt.Sprintf("You have %d runs queued or running; wait for some to finish.", MaxOpenRuns), nil)
	}
	run, err := one[model.Run](ctx, tx, `UPDATE runs SET status = 'queued', error = NULL, finished_at = NULL, started_at = NULL,
		host = NULL, released_at = NULL, cancel_requested_at = NULL, lost_host = NULL, attempt = attempt + 1,
		updated_at = clock_timestamp() WHERE id = $1 RETURNING `+model.RunCols, run.ID)
	if err != nil {
		return run, err
	}
	return run, appendEvent(ctx, tx, run, "status", time.Now(), statusData("queued", nil, nil, run.Attempt))
}

// stopCode is the cancel of a held code shot: cmd.code.stop after the run ended (finish clears its outbox first).
func stopCode(ctx context.Context, tx pgx.Tx, run model.Run) error {
	if c := readCode(run.Code); !c.held() || c.Step == "sound" { // at sound the writer has ended
		return nil
	}
	return messaging.Enqueue(ctx, tx, messaging.Command{JobID: run.ID, OwnerID: run.OwnerID,
		MsgID: fmt.Sprintf(codeStoppedMsg, run.ID), Data: message.CodeStop{RunID: run.ID}})
}

// sweepCode deletes a deleted code shot's folder: its inputs, stills and chunks; its bundle, manifest and video inputs
// (in/: the manifest keeps them as keys, a re-render or Edit cuts their frames) stay while a take of the run is in the
// gallery (Download code, Edit). Errors are logged: the code sweep (SweepCode) deletes them later.
func (s *Service) sweepCode(ctx context.Context, run model.Run, keepBundle bool) {
	prefix := fmt.Sprintf("u/%s/code/%s/", run.OwnerID, run.ID)
	var keys []string
	for info, err := range s.store.List(ctx, prefix) {
		if err != nil {
			log.Printf("code %s: sweep: %v", run.ID, err)
			return
		}
		if keepBundle && (info.Key == prefix+"bundle.zip" || info.Key == prefix+"manifest.json" ||
			strings.HasPrefix(info.Key, prefix+"in/")) {
			continue
		}
		keys = append(keys, info.Key)
	}
	if err := s.deleteKeys(ctx, keys); err != nil {
		log.Printf("code %s: sweep: %v (the code sweep tries again)", run.ID, err)
	}
}

// TakeCode is GET /takes/{id}/code: the take's bundle manifest and the zip signed for 10 minutes.
func (s *Service) TakeCode(ctx context.Context, caller common.Caller, takeID string) (dto.TakeCodeBundle, error) {
	if !utility.IsUUID(takeID) {
		return dto.TakeCodeBundle{}, errNotFound
	}
	var raw []byte
	var runID *string
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		err := tx.QueryRow(ctx, `SELECT t.run_id::text, r.code FROM takes t LEFT JOIN runs r ON r.id = t.run_id
			WHERE t.id = $1 AND t.deleted_at IS NULL`, takeID).Scan(&runID, &raw)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		}
		return err
	})
	if err != nil {
		return dto.TakeCodeBundle{}, err
	}
	c := readCode(raw)
	if c == nil || c.BundleKey == nil {
		return dto.TakeCodeBundle{}, network.NewUnprocessableError("Not a code shot", nil)
	}
	body, err := s.store.Get(ctx, path.Dir(*c.BundleKey)+"/manifest.json")
	if err != nil {
		return dto.TakeCodeBundle{}, err
	}
	defer body.Close()
	var manifest map[string]any
	if err := json.NewDecoder(io.LimitReader(body, 1<<20)).Decode(&manifest); err != nil {
		return dto.TakeCodeBundle{}, err
	}
	return dto.TakeCodeBundle{Manifest: manifest, URL: s.signer.SignUntil(*c.BundleKey, time.Now().Add(10*time.Minute))}, nil
}

// ------------------------------------------------------------------ the projector (durable studio-code)

// inRunFolder reports key under the run's own folder u/<owner>/code/<run>/, as written (no . or .. parts, no //).
func inRunFolder(key string, run model.Run) bool {
	return strings.HasPrefix(key, fmt.Sprintf("u/%s/code/%s/", run.OwnerID, run.ID)) && path.Clean(key) == key
}

// codeRun locks a code shot's run for an event of owner (nil: not one, another owner's, or ended).
func codeRun(ctx context.Context, tx pgx.Tx, ownerID, runID string) (*model.Run, *codeState, error) {
	run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 AND owner_id = $2 FOR UPDATE`,
		runID, ownerID)
	if errors.Is(err, errNotFound) {
		return nil, nil, nil
	} else if err != nil {
		return nil, nil, err
	}
	return &run, readCode(run.Code), nil
}

// codeNode is the run's code render node's id.
func codeNode(run model.Run) string {
	var nodes map[string]struct {
		Kind string `json:"kind"`
	}
	_ = json.Unmarshal(run.Nodes, &nodes)
	for id, n := range nodes {
		if registry.IsCodeKind(n.Kind) {
			return id
		}
	}
	return "render"
}

// codeLabels are the phase chips' words.
var codeLabels = map[string]string{"write": "Writing", "preview": "Preview", "fix": "Fixing", "sound": "Sound"}

// ApplyCodeStep applies the writer's step to a held run: Run.code and its progress event (phase_id, step/of = round
// of 3). A step older than the last applied, or of a run no longer held, is dropped.
func (p *Projector) ApplyCodeStep(ctx context.Context, ownerID string, d message.CodeStep) error {
	return common.System(ctx, p.pool, func(tx pgx.Tx) error {
		run, c, err := codeRun(ctx, tx, ownerID, d.RunID)
		if err != nil || run == nil || run.Status != "queued" || !c.held() || d.Seq <= c.Seq {
			return err
		}
		c.Seq, c.Round, c.Segment, c.Segments, c.TokensIn, c.TokensOut, c.Note = d.Seq, d.Round, d.Segment, d.Segments,
			d.TokensIn, d.TokensOut, d.Note
		c.Step = d.Phase
		if d.Waiting {
			c.Step = "wait"
		}
		stills := fmt.Sprintf("u/%s/code/%s/stills/", run.OwnerID, run.ID)
		if d.Stills != nil && !slices.ContainsFunc(d.Stills, func(st message.CodeStill) bool { return !strings.HasPrefix(st.Key, stills) }) {
			c.Stills = d.Stills
		}
		label := codeLabels[d.Phase]
		switch {
		case d.Phase == "fix":
			label = fmt.Sprintf("Fixing %d/%d", d.Round, codeRounds)
		case d.Segment != nil && d.Segments != nil:
			label = fmt.Sprintf("Writing part %d/%d", *d.Segment, *d.Segments)
		}
		if d.Waiting {
			label += " · waiting"
		}
		// step/of: the round of 3, at least 1 (RunProgress.step's minimum)
		progress := map[string]any{"node": codeNode(*run), "step": max(1, d.Round), "of": codeRounds, "phase": label, "phase_id": d.Phase}
		if _, err := tx.Exec(ctx, `UPDATE runs SET code = $2, progress = $3, updated_at = clock_timestamp() WHERE id = $1`,
			run.ID, c, progress); err != nil {
			return err
		}
		return appendEvent(ctx, tx, *run, "progress", time.Now(), progress)
	})
}

// ApplyCodeDone releases a held run with its bundle: the key must be under the run's own folder (else the run fails
// `Bundle not yours`); it fills the render node's bundle (studio its only writer) and sets step render.
func (p *Projector) ApplyCodeDone(ctx context.Context, ownerID string, d message.CodeDone) error {
	return common.System(ctx, p.pool, func(tx pgx.Tx) error {
		run, c, err := codeRun(ctx, tx, ownerID, d.RunID)
		if err != nil || run == nil || run.Status != "queued" || !c.held() || d.Seq <= c.Seq {
			return err
		}
		if !inRunFolder(d.BundleKey, *run) || !strings.HasSuffix(d.BundleKey, ".zip") {
			why := "Bundle not yours"
			_, err := finish(ctx, tx, *run, "failed", &why)
			return err
		}
		var nodes map[string]map[string]any
		if err := json.Unmarshal(run.Nodes, &nodes); err != nil {
			return err
		}
		node := codeNode(*run)
		params, _ := nodes[node]["params"].(map[string]any)
		if params == nil {
			params = map[string]any{}
		}
		params["bundle"] = d.BundleKey
		nodes[node]["params"] = params
		c.Step, c.Seq, c.TokensIn, c.TokensOut, c.BundleKey, c.Note = "render", d.Seq, d.TokensIn, d.TokensOut, &d.BundleKey, nil
		if c.SoundPlan != nil { // plan 59 phase 6: held at step sound while its chained runs work
			c.Step = "sound"
			if p.CodeSound != nil {
				if err := p.CodeSound(ctx, tx, *run, c); err != nil {
					return err
				}
			}
			return soundDone(ctx, tx, *run, c, nodes)
		}
		graph, _ := json.Marshal(nodes)
		progress := map[string]any{"node": node, "step": max(1, c.Round), "of": codeRounds, "phase": "Rendering", "phase_id": "render"}
		if _, err := tx.Exec(ctx, `UPDATE runs SET nodes = $2, code = $3, progress = $4, updated_at = clock_timestamp() WHERE id = $1`,
			run.ID, graph, c, progress); err != nil {
			return err
		}
		return appendEvent(ctx, tx, *run, "progress", time.Now(), progress)
	})
}

// ApplyCodeFailed fails a held run with the writer's detail.
func (p *Projector) ApplyCodeFailed(ctx context.Context, ownerID string, d message.CodeFailed) error {
	return common.System(ctx, p.pool, func(tx pgx.Tx) error {
		run, c, err := codeRun(ctx, tx, ownerID, d.RunID)
		if err != nil || run == nil || run.Status != "queued" || !c.held() || d.Seq <= c.Seq {
			return err
		}
		c.Seq, c.TokensIn, c.TokensOut = d.Seq, d.TokensIn, d.TokensOut
		if d.BundleKey != nil && inRunFolder(*d.BundleKey, *run) {
			c.BundleKey = d.BundleKey
		}
		raw, _ := json.Marshal(c)
		run.Code = raw
		if _, err := tx.Exec(ctx, `UPDATE runs SET code = $2 WHERE id = $1`, run.ID, raw); err != nil {
			return err
		}
		detail := d.Detail
		_, err = finish(ctx, tx, *run, "failed", &detail) // its stop finds the writer ended: dropped there
		return err
	})
}

// madeByCodeShots reports a workflow whose code render only POST /code/shots makes (the real code/render; the fake
// echo/code still renders at once: phase 1's tests).
func madeByCodeShots(w registry.Workflow) bool {
	return slices.ContainsFunc(slices.Collect(maps.Values(w.Nodes)), func(n registry.Node) bool { return n.Kind == "code/render" })
}

// ------------------------------------------------------------------ the Assistant's tools

// codeStylesTool is code_styles: the styles that are on.
func (s *Service) codeStylesTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var a struct{}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	out, err := s.CodeStyles(ctx, caller)
	if err != nil {
		return apiRefused(err, "code_styles")
	}
	return message.ToolsReply{Result: out}
}

// codeStyleGuideTool is code_style_guide: a style's GUIDE.md, as GET /code/styles/{pack}/{name}/guide answers it.
func (s *Service) codeStyleGuideTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var a struct {
		Pack string `json:"pack"`
		Name string `json:"name"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	out, err := s.CodeStyleGuide(ctx, caller, a.Pack, a.Name)
	if err != nil {
		return apiRefused(err, "code_style_guide")
	}
	return message.ToolsReply{Result: out}
}

// makeCodeShotTool is make_code_shot: plan: true answers the plan (no card); otherwise the magic_run card's preview
// first when Ask is on or the shot's minutes pass the ask rule's limit, then the held run.
func (s *Service) makeCodeShotTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var body dto.CodeShot
	if err := strictArgs(req.Args, &body); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	if body.Writer != nil || body.Seed != nil || body.SessionID != nil {
		return toolErr("invalid", "args: writer, seed and session_id are not the tool's")
	}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	asked := body.Plan
	body.Plan = true
	plan, _, err := s.CodeShot(ctx, caller, &body)
	if err != nil {
		return apiRefused(err, "make_code_shot")
	}
	if asked {
		return message.ToolsReply{Result: plan}
	}
	var limit float64
	if err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		limit, err = askAbove(ctx, tx)
		return err
	}); err != nil {
		return apiRefused(err, "make_code_shot")
	}
	seconds := float64(plan.Code.WriteS + plan.Code.RenderS)
	if plan.Reason == nil && !req.Confirmed && (req.Ask || seconds/60 > limit) {
		text := fmt.Sprintf("%s, %s at %d fps · %dk tokens", body.Style, codeLength(body), cmp.Or(deref(body.FPS), 24),
			plan.Code.Tokens/1000) // the card: Code shot <text>?
		return message.ToolsReply{Preview: map[string]any{
			"plan":   map[string]any{"limit_minutes": limit, "seconds": seconds, "ask": true, "ask_text": text},
			"frames": []any{}, "rest": map[string]any{"blocks": []string{}, "names": []string{"Code"},
				"seconds": seconds, "host": plan.Host, "ask_text": text}}}
	}
	body.Plan = false
	_, run, err := s.CodeShot(ctx, caller, &body)
	if err != nil {
		return apiRefused(err, "make_code_shot")
	}
	return message.ToolsReply{Result: run}
}

// codeLength is a shot's length in words: "10 s", "2 min".
func codeLength(b dto.CodeShot) string {
	sec := codeDefaultS
	if b.LengthS != nil {
		sec = *b.LengthS
	}
	if sec >= 120 {
		return fmt.Sprintf("%.0f min", sec/60)
	}
	return fmt.Sprintf("%.0f s", sec)
}

// codeShotGoTool is code_shot_go: Render, Fix or Retry (no card: the shot was approved when it was made).
func (s *Service) codeShotGoTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var a struct {
		RunID  string  `json:"run_id"`
		Action string  `json:"action"`
		Note   *string `json:"note"`
	}
	if err := strictArgs(raw, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	body := &dto.CodeGo{Action: a.Action, Note: a.Note}
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	run, err := s.CodeGo(ctx, caller, a.RunID, body)
	if err != nil {
		return apiRefused(err, "code_shot_go")
	}
	return message.ToolsReply{Result: run}
}
