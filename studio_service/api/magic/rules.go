package magic

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/helmstudio/studio_service/api/timeline"
)

// The board rules (contracts/README.md "Magic: the board rules"): what a whole document given to studio must hold,
// what an edit changed, the warnings after it and the agent view.

// Limits of one board (MagicDoc).
const (
	MaxLanes  = 64
	MaxBlocks = 2000
	MaxAssets = 200
)

var (
	idPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{1,40}$`)
	uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	// Kinds are a block's kinds; Roles a lane's.
	Kinds = []string{"frame", "image", "video", "voice", "music", "sound", "scene"} // API 1.127: scene
	// AudioKinds are the kinds that may carry a level (gain_db, API 1.101)
	AudioKinds = []string{"voice", "music", "sound"}
	Roles      = []string{"storyboard", "shots", "voice", "music", "sound", "free", "script"} // API 1.127: script
	// requestFields are a MagicRequest's
	requestFields = []string{"kind", "model", "prompt", "line", "turns", "voice", "from", "refs", "advanced", "first",
		"last", "width", "height", "seed", "count", "voice_id", // API 1.81: first … voice_id
		"shot_model",           // API 1.83: the model of the shot made from a storyboard frame
		"lyrics", "key", "bpm", // API 1.85: a music block's
		"host", "loop", // API 1.89: Run on, a sound's Loop
		"look_book",                     // API 1.127: false leaves the Look out, a Look is the block's own
		"panels", "look", "panels_look", // API 1.127: a frame's panels and look, a shot's panel set
		"heading", "text", // API 1.127: a scene's
		"code"} // API 1.138: a Code shot's
)

// CheckTarget is "" or why t is not a board's target.
func CheckTarget(t Target) string {
	switch {
	case t.Width < 16 || t.Width > 8192 || t.Height < 16 || t.Height > 8192:
		return "target: width and height must be 16 to 8192"
	case t.FPS < 1 || t.FPS > 120:
		return "target: fps must be 1 to 120"
	case t.SampleRate < 8000 || t.SampleRate > 192000:
		return "target: sample_rate must be 8000 to 192000"
	case t.Fit != nil && !slices.Contains(Fits, *t.Fit):
		return "target: fit must be one of " + strings.Join(Fits, ", ")
	case t.Draft != nil && checkDraft(t.Draft, false) != "": // API 1.124
		return "target: " + checkDraft(t.Draft, false)
	}
	return ""
}

// Check is "" or the first rule d breaks: ids unique (lanes, blocks and transitions share one namespace) and well
// formed, every block on a lane at a time from 0 with a length and not over the block before it, links and
// transitions naming what is there (a transition between two blocks that meet), take ids as UUIDs, the limits.
func Check(d Doc) string {
	if why := CheckTarget(d.Target); why != "" {
		return why
	}
	switch {
	case len(d.Lanes) > MaxLanes:
		return fmt.Sprintf("a board has at most %d lanes", MaxLanes)
	case len(d.Blocks) > MaxBlocks:
		return fmt.Sprintf("a board has at most %d blocks", MaxBlocks)
	case len(d.Assets) > MaxAssets:
		return fmt.Sprintf("a board has at most %d assets", MaxAssets)
	}
	seen := map[string]bool{}
	id := func(where, v string) string {
		switch {
		case !idPattern.MatchString(v):
			return where + ": id must be 1-40 letters, digits, _ or -"
		case seen[v]:
			return where + ": id " + v + " is used twice"
		}
		seen[v] = true
		return ""
	}
	takes := func(where string, ids []string) string {
		for _, t := range ids {
			if !uuidPattern.MatchString(t) {
				return where + ": take ids are UUIDs"
			}
		}
		return ""
	}
	for i, l := range d.Lanes {
		where := fmt.Sprintf("lanes[%d]", i)
		if why := id(where, l.ID); why != "" {
			return why
		}
		if strings.TrimSpace(l.Name) == "" || len([]rune(l.Name)) > 80 {
			return where + ": name must be 1-80 characters"
		}
		if !slices.Contains(Roles, l.Role) {
			return where + ": role must be one of " + strings.Join(Roles, ", ")
		}
		if l.Kind != nil && !slices.Contains(Kinds, *l.Kind) {
			return where + ": kind must be one of " + strings.Join(Kinds, ", ")
		}
	}
	lastEnd := map[string]int{}
	order := map[string]int{}
	for i, l := range d.Lanes {
		order[l.ID] = i
	}
	sorted := d.Clone()
	SortBlocks(&sorted)
	for i, b := range d.Blocks {
		where := fmt.Sprintf("blocks[%d]", i)
		if why := id(where, b.ID); why != "" {
			return why
		}
		switch _, ok := order[b.Lane]; {
		case !ok:
			return where + ": lane " + b.Lane + " is not on the board"
		case b.At < 0 || b.Length < 1:
			return where + ": a block starts at 0 or later and is at least a frame long"
		case !slices.Contains(Kinds, b.Kind):
			return where + ": kind must be one of " + strings.Join(Kinds, ", ")
		}
		if why := takes(where, b.Takes); why != "" {
			return why
		}
		if b.Pinned != nil && !slices.Contains(b.Takes, *b.Pinned) {
			return where + ": pinned is one of its takes"
		}
		if b.Mute && b.Kind != "video" { // API 1.115
			return where + ": mute is for video blocks"
		}
		if b.GainDB != nil {
			switch {
			case !slices.Contains(AudioKinds, b.Kind) && b.Kind != "video": // API 1.115: a video's own sound too
				return where + ": gain_db is for video, voice, music and sound blocks"
			case *b.GainDB < -60 || *b.GainDB > 12:
				return where + ": gain_db is -60 to 12"
			}
		}
		for k, v := range map[string]*float64{"fade_in": b.FadeIn, "fade_out": b.FadeOut} { // API 1.106
			switch {
			case v == nil:
			case !slices.Contains(AudioKinds, b.Kind):
				return where + ": " + k + " is for voice, music and sound blocks"
			case *v < 0 || *v > 10:
				return where + ": " + k + " is 0 to 10 seconds"
			}
		}
		switch { // API 1.113
		case b.Fit != nil && !slices.Contains(PictureKinds, b.Kind):
			return where + ": fit is for picture blocks"
		case b.Fit != nil && !slices.Contains(Fits, *b.Fit):
			return where + ": fit must be one of " + strings.Join(Fits, ", ")
		case b.Speed != nil && !slices.Contains(SpeedKinds, b.Kind):
			return where + ": speed is for video and sound blocks"
		case b.Speed != nil && *b.Speed != "fill":
			return where + ": speed must be fill"
		case b.Draft != nil && b.Kind != "video": // API 1.124
			return where + ": draft is for video blocks"
		case b.Frames != "" && b.Kind != "video": // API 1.168
			return where + ": frames is for video blocks"
		case b.Frames != "" && !slices.Contains(FramesValues, b.Frames):
			return where + ": frames must be one of repeat, rife, gimm"
		case b.Draft != nil && checkDraft(b.Draft, true) != "":
			return where + ": " + checkDraft(b.Draft, true)
		}
		if k, _ := b.Request["kind"].(string); !slices.Contains(Kinds, k) {
			return where + ": request.kind must be one of " + strings.Join(Kinds, ", ")
		}
		for k := range b.Request {
			if !slices.Contains(requestFields, k) {
				return where + ": request: unknown field " + k
			}
		}
		if why := checkOwnLook(b); why != "" { // API 1.127: false, absent or its own Look
			return where + ": " + why
		}
		if why := checkRefs(b.Request); why != "" { // API 1.120: a voice pick is an asset's, a line pick a block's
			return where + ": " + why
		}
		if why := checkPanels(where, b); why != "" { // API 1.127
			return why
		}
		if why := checkCode(where, b); why != "" { // API 1.138
			return why
		}
	}
	if why := checkScript(&d); why != "" { // API 1.127
		return why
	}
	for _, b := range sorted.Blocks {
		if e, ok := lastEnd[b.Lane]; ok && b.At < e {
			return "blocks: " + b.ID + " overlaps the block before it on its lane"
		}
		lastEnd[b.Lane] = b.end()
	}
	for i, l := range d.Links {
		if d.block(l.Block) == nil || len(l.To) == 0 || slices.ContainsFunc(l.To, func(t string) bool { return d.block(t) == nil || t == l.Block }) {
			return fmt.Sprintf("links[%d]: it ties a block to blocks on the board", i)
		}
	}
	for i, t := range d.Transitions {
		where := fmt.Sprintf("transitions[%d]", i)
		if why := id(where, t.ID); why != "" {
			return why
		}
		if !slices.Contains(TransitionKinds, t.Kind) || t.Kind == "cut" {
			return where + ": kind must be dissolve, fade, wipe, morph or crossfade (a cut is no transition)"
		}
		if t.Kind == "crossfade" && !crossfades(&d, t.Between) { // API 1.106
			return where + ": a crossfade joins two music or sound blocks"
		}
		if why := checkMorph(where, t); why != "" {
			return why
		}
		n := 0
		for _, set := range []bool{t.Between != nil, t.Start != nil, t.End != nil} {
			if set {
				n++
			}
		}
		if n != 1 || t.Length < 0 {
			return where + ": exactly one of between, start, end; a length from 0"
		}
		if t.Between != nil {
			a, b := d.block(t.Between[0]), d.block(t.Between[1])
			if a == nil || b == nil || a.Lane != b.Lane || a.end() != b.At {
				return where + ": its blocks meet on a lane"
			}
		} else if l := cmpOr(t.Start, t.End); d.lane(l) == nil {
			return where + ": lane " + l + " is not on the board"
		}
	}
	if k := d.Ducking; k != nil && (k.DB == nil || *k.DB < -24 || *k.DB > -3) { // API 1.106
		return "ducking: db is -24 to -3"
	}
	if d.LookBook != nil { // API 1.127
		if why := checkLook(d.LookBook); why != "" {
			return "look_book: " + why
		}
	}
	assets := map[string]bool{}
	for i, a := range d.Assets {
		where := fmt.Sprintf("assets[%d]", i)
		if !idPattern.MatchString(a.ID) || assets[a.ID] {
			return where + ": asset ids are unique, 1-40 letters, digits, _ or -"
		}
		assets[a.ID] = true
		if !slices.Contains(AssetKinds, a.Kind) {
			return where + ": kind must be character, prop, place or freeform"
		}
		if voiceless(a) {
			return where + ": " + noVoice
		}
		if why := takes(where, a.Sheet); why != "" {
			return why
		}
		// MagicAsset's bounds: asset_add and asset only refuse an empty name
		switch {
		case strings.TrimSpace(a.Name) == "" || len([]rune(a.Name)) > 80:
			return where + ": name must be 1-80 characters"
		case len(a.Sheet) > 50:
			return where + ": a sheet keeps at most 50 takes"
		case a.Note != nil && len([]rune(*a.Note)) > 4000:
			return where + ": note is at most 4000 characters"
		case a.VoiceID != nil && len(*a.VoiceID) > 80, a.ImportedFrom != nil && len(*a.ImportedFrom) > 80:
			return where + ": voice_id and imported_from are at most 80 characters"
		}
		for t, name := range a.Views {
			if !slices.Contains(a.Sheet, t) || strings.TrimSpace(name) == "" || len([]rune(name)) > 40 {
				return where + ": views name sheet takes, 1-40 characters each"
			}
		}
		// API 1.128: the next sheet's spec and each sheet take's
		if why := checkSpec(where+".spec", a.Spec, a.Kind); why != "" {
			return why
		}
		for t, s := range a.Specs {
			if !slices.Contains(a.Sheet, t) {
				return where + ": specs are of sheet takes"
			}
			if why := checkSpec(where+".specs", s, a.Kind); why != "" {
				return why
			}
		}
	}
	return ""
}

func cmpOr(a, b *string) string {
	if a != nil {
		return *a
	}
	if b != nil {
		return *b
	}
	return ""
}

// checkMorph is "" or why t's morph fields break the rules (API 1.82): only a morph has them, its request is a
// video's with known fields, its takes are UUIDs and its pin one of them.
func checkMorph(where string, t *Transition) string {
	if t.Kind != "morph" {
		if t.Request != nil || len(t.Takes) > 0 || t.Pinned != nil {
			return where + ": only a morph has a request and takes"
		}
		return ""
	}
	for _, id := range t.Takes {
		if !uuidPattern.MatchString(id) {
			return where + ": take ids are UUIDs"
		}
	}
	if t.Pinned != nil && !slices.Contains(t.Takes, *t.Pinned) {
		return where + ": pinned is one of its takes"
	}
	if t.Request != nil {
		if t.Request["kind"] != "video" {
			return where + ": a morph's request is a video's"
		}
		for k := range t.Request {
			if !slices.Contains(requestFields, k) {
				return where + ": request: unknown field " + k
			}
		}
	}
	return ""
}

// TakeIDs is every take id d names (blocks' takes and pins, assets' sheets, from 1.82 morphs' takes), each once.
func TakeIDs(d Doc) []string {
	var out []string
	add := func(ids ...string) {
		for _, t := range ids {
			if !slices.Contains(out, t) {
				out = append(out, t)
			}
		}
	}
	for _, b := range d.Blocks {
		add(b.Takes...)
		if b.Pinned != nil {
			add(*b.Pinned)
		}
		add(PanelTakes(b)...) // API 1.127
	}
	for _, a := range d.Assets {
		add(a.Sheet...)
	}
	add(d.LookPictures()...) // API 1.127: the mood pictures, the board's and the blocks' own
	for _, t := range d.Transitions {
		add(t.Takes...)
		if t.Pinned != nil {
			add(*t.Pinned)
		}
	}
	return out
}

// ------------------------------------------------------------------ what an edit changed

// IDDiff is what changed in one list, by id, in document order.
type IDDiff struct {
	Added   []string `json:"added"`
	Removed []string `json:"removed"`
	Changed []string `json:"changed"`
}

// Diff is MagicDiff.
type Diff struct {
	Blocks      IDDiff `json:"blocks"`
	Lanes       IDDiff `json:"lanes"`
	Transitions IDDiff `json:"transitions"`
	Assets      IDDiff `json:"assets"`
	Links       IDDiff `json:"links"`
}

func diffBy[T any](a, b []T, key func(T) string) IDDiff {
	out := IDDiff{Added: []string{}, Removed: []string{}, Changed: []string{}}
	was := map[string]string{}
	for _, x := range a {
		data, _ := json.Marshal(x)
		was[key(x)] = string(data)
	}
	is := map[string]bool{}
	for _, x := range b {
		k := key(x)
		is[k] = true
		data, _ := json.Marshal(x)
		switch old, ok := was[k]; {
		case !ok:
			out.Added = append(out.Added, k)
		case old != string(data):
			out.Changed = append(out.Changed, k)
		}
	}
	for _, x := range a {
		if !is[key(x)] {
			out.Removed = append(out.Removed, key(x))
		}
	}
	return out
}

// DiffDocs is what changed from a to b.
func DiffDocs(a, b Doc) Diff {
	return Diff{
		Blocks:      diffBy(a.Blocks, b.Blocks, func(x *Block) string { return x.ID }),
		Lanes:       diffBy(a.Lanes, b.Lanes, func(x *Lane) string { return x.ID }),
		Transitions: diffBy(a.Transitions, b.Transitions, func(x *Transition) string { return x.ID }),
		Assets:      diffBy(a.Assets, b.Assets, func(x *Asset) string { return x.ID }),
		Links:       diffBy(a.Links, b.Links, func(x *Link) string { return x.Block }),
	}
}

// secs is frames as the board says them: "3 s", "1.5 s".
func secs(frames, fps int) string {
	return fmt.Sprintf("%s s", strings.TrimSuffix(strings.TrimRight(fmt.Sprintf("%.1f", float64(frames)/float64(fps)), "0"), "."))
}

// Warnings are what the board shows after an edit: a block tied to one shot that runs past it ("Line 1 runs 3 s
// past Shot 1", lib/magic.ts overruns).
func Warnings(d Doc) []string {
	out := []string{}
	for _, l := range d.Links {
		b, last := d.block(l.Block), d.block(l.To[len(l.To)-1])
		if b != nil && last != nil && len(l.To) == 1 && b.end() > last.end() {
			shot, _, _ := strings.Cut(last.Name, " · ")
			out = append(out, fmt.Sprintf("%s runs %s past %s", b.Name, secs(b.end()-last.end(), d.Target.FPS), shot))
		}
	}
	return out
}

// ------------------------------------------------------------------ the agent view

// AgentBlock is MagicAgentBlock.
// MadeAt is the canvas a block's shown take was made for, when that is not the board's (API 1.112).
type MadeAt struct {
	Width  int `json:"width"`
	Height int `json:"height"`
	FPS    int `json:"fps"`
}

type AgentBlock struct {
	ID     string  `json:"id"`
	Lane   string  `json:"lane"`
	Kind   string  `json:"kind"`
	Name   string  `json:"name"`
	At     int     `json:"at"`
	Length int     `json:"length"`
	AtS    float64 `json:"at_s"`
	EndS   float64 `json:"end_s"`
	Status string  `json:"status"`
	TakeID *string `json:"take_id"`
	Takes  int     `json:"takes"`
	// API 1.93: every take, newest first; whether take_id is the pinned one; a failed block's why; a dialogue's turns
	TakeIDs   []string     `json:"take_ids"`
	Pinned    bool         `json:"pinned"`
	Error     string       `json:"error,omitempty"`
	Turns     []TurnStatus `json:"turns,omitempty"`
	Prompt    string       `json:"prompt,omitempty"`
	Line      string       `json:"line,omitempty"`
	Note      string       `json:"note,omitempty"`
	TiedTo    []string     `json:"tied_to"`
	Effects   []string     `json:"effects"`
	FromFrame *string      `json:"from_frame,omitempty"`
	GainDB    float64      `json:"gain_db,omitempty"` // API 1.101: an audio block's level
	FadeIn    float64      `json:"fade_in,omitempty"` // API 1.106: an audio block's fades
	FadeOut   float64      `json:"fade_out,omitempty"`
	// Request is its standard request as stored (API 1.88): a block op's request replaces it whole, so an agent sends
	// it back with its changes
	Request map[string]any `json:"request"`
	MadeAt  *MadeAt        `json:"made_at,omitempty"` // API 1.112
	// API 1.113: its own fit and speed, and with speed and a shown take the rate it needs (take ÷ block seconds)
	Fit    *string `json:"fit,omitempty"`
	Speed  *string `json:"speed,omitempty"`
	Rate   float64 `json:"rate,omitempty"`
	Frames string  `json:"frames,omitempty"` // API 1.168: Slow-mo
	// API 1.115: a video's take has sound (the caller fills it: it needs the take), its own sound off, turned off
	// (itself or its lane)
	HasAudio *bool `json:"has_audio,omitempty"`
	Mute     bool  `json:"mute,omitempty"`
	Off      bool  `json:"off,omitempty"`
	// API 1.127: a frame's panels; a shot made from a frame, what its model reads (the caller fills it: it needs the
	// models)
	Panels []AgentPanel `json:"panels,omitempty"`
	Reads  *Reads       `json:"reads,omitempty"`
	// API 1.138: a Code shot's style, newest run and whether Run re-renders (the caller fills it: it needs the runs)
	Code *AgentCode `json:"code,omitempty"`
}

// AgentCode is a Code shot's part of the agent view (API 1.138).
type AgentCode struct {
	Style    *string `json:"style"`
	RunID    *string `json:"run_id"`
	Rerender *bool   `json:"rerender,omitempty"`
}

// PanelStatus is one storyboard panel's status in its frame's look (API 1.127, MagicStatus.panels).
type PanelStatus struct {
	ID       string  `json:"id"`
	Status   string  `json:"status"`
	Progress *int    `json:"progress,omitempty"`
	Error    string  `json:"error,omitempty"`
	Take     *string `json:"take,omitempty"`
}

// AgentPanel is one panel of a frame in the agent view (API 1.127): its number, times, words, takes per look and
// status in the frame's look (the caller fills it: it needs the runs).
type AgentPanel struct {
	ID     string            `json:"id"`
	N      int               `json:"n"`
	Length int               `json:"length"`
	AtS    float64           `json:"at_s"`
	EndS   float64           `json:"end_s"`
	Action string            `json:"action,omitempty"`
	Line   string            `json:"line,omitempty"`
	Camera string            `json:"camera,omitempty"`
	Takes  map[string]string `json:"takes"`
	Status string            `json:"status"`
}

// Reads is what a shot made from a frame (and, plan 54, a picture or shot with no take yet) sends its model (API
// 1.127): the prompt and each picture's tag and what it is.
type Reads struct {
	Prompt string     `json:"prompt"`
	Refs   []ReadsRef `json:"refs"`
	Why    string     `json:"why,omitempty"`
}

// ReadsRef is one picture a shot sends: its tag ("<Picture 3>") and what it is ("Panel 2 · Film").
type ReadsRef struct {
	Tag  string `json:"tag"`
	What string `json:"what"`
	// API 1.127 (plan 54): the take it sends; "" while it has none
	TakeID string `json:"take_id,omitempty"`
}

// TurnStatus is one dialogue turn's status (API 1.89, MagicStatus.turns).
type TurnStatus struct {
	Status   string  `json:"status"`
	Progress *int    `json:"progress,omitempty"`
	Error    string  `json:"error,omitempty"`
	Take     *string `json:"take,omitempty"`
}

// AgentLane is one lane of the agent view.
type AgentLane struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Role   string `json:"role"`
	Hidden bool   `json:"hidden"`
	Off    bool   `json:"off,omitempty"` // API 1.115
	Blocks int    `json:"blocks"`
}

// AgentTransition is a transition with where its join is.
type AgentTransition struct {
	Transition
	AtS float64 `json:"at_s"`
	// Mode is a join of two sound blocks' (API 1.106): blend or dip (the caller fills it: it needs the takes' lengths)
	Mode string `json:"mode,omitempty"`
}

// AgentAsset is an asset with the blocks it is used in.
type AgentAsset struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Handle string `json:"handle"`
	Name   string `json:"name"`
	// API 1.93: its sheet with the views' names, its voice and note
	Sheet   []AgentSheet `json:"sheet"`
	VoiceID string       `json:"voice_id,omitempty"`
	Note    string       `json:"note,omitempty"`
	UsedIn  []string     `json:"used_in"`
	// API 1.128: the boxes of its next sheet (absent: its kind's default)
	Spec *SheetSpec `json:"spec,omitempty"`
}

// AgentSheet is one take of an asset's sheet with its view's name.
type AgentSheet struct {
	TakeID string `json:"take_id"`
	View   string `json:"view,omitempty"`
}

// Agent is MagicAgentView's board part.
type Agent struct {
	Target      Target            `json:"target"`
	Frames      int               `json:"frames"`
	DurationS   float64           `json:"duration_s"`
	Lanes       []AgentLane       `json:"lanes"`
	Blocks      []AgentBlock      `json:"blocks"`
	Transitions []AgentTransition `json:"transitions"`
	Assets      []AgentAsset      `json:"assets"`
	Notes       []string          `json:"notes"`
	Ducking     timeline.Ducking  `json:"ducking"`             // API 1.106: as it plays (absent in the doc: on, -12)
	LookBook    *LookBook         `json:"look_book,omitempty"` // API 1.127
}

// AgentView is what an agent reads of d: every block flat with its times in seconds and frames and its status
// (draft with no take, else done; running and out of date come with runs).
func AgentView(d Doc) Agent {
	fps := float64(d.Target.FPS)
	s := func(f int) float64 { return math.Round(float64(f)/fps*1000) / 1000 }
	out := Agent{Target: d.Target, Frames: d.Duration(), DurationS: s(d.Duration()), Lanes: []AgentLane{},
		Blocks: []AgentBlock{}, Transitions: []AgentTransition{}, Assets: []AgentAsset{}, Notes: d.Notes, Ducking: d.Ducks(),
		LookBook: d.LookBook}
	for _, l := range d.Lanes {
		n := 0
		for _, b := range d.Blocks {
			if b.Lane == l.ID {
				n++
			}
		}
		out.Lanes = append(out.Lanes, AgentLane{ID: l.ID, Name: l.Name, Role: l.Role, Hidden: l.Hidden != nil && *l.Hidden, Off: l.Off,
			Blocks: n})
	}
	for _, b := range d.Blocks {
		ab := AgentBlock{ID: b.ID, Lane: b.Lane, Kind: b.Kind, Name: b.Name, At: b.At, Length: b.Length, AtS: s(b.At),
			EndS: s(b.end()), Status: "draft", Takes: len(b.Takes), TiedTo: []string{}, Effects: []string{},
			FromFrame: b.FromFrame, Request: b.Request, TakeIDs: slices.Clone(b.Takes), Pinned: b.Pinned != nil}
		slices.Reverse(ab.TakeIDs)
		if ab.TakeIDs == nil {
			ab.TakeIDs = []string{}
		}
		switch {
		case b.Kind == "frame" && FrameTake(b) != "": // API 1.127: its first panel's
			ab.TakeID = new(FrameTake(b))
		case b.Pinned != nil:
			ab.TakeID = b.Pinned
		case len(b.Takes) > 0:
			ab.TakeID = &b.Takes[len(b.Takes)-1]
		}
		if ab.TakeID != nil {
			ab.Status = "done"
		}
		ab.Prompt, _ = b.Request["prompt"].(string)
		ab.Line, _ = b.Request["line"].(string)
		at := b.At
		for i, p := range Panels(b) { // API 1.127
			takes := map[string]string{}
			for k, v := range p.Takes {
				takes[k] = v
			}
			ab.Panels = append(ab.Panels, AgentPanel{ID: p.ID, N: i + 1, Length: p.Length, AtS: s(at), EndS: s(at + p.Length),
				Action: p.Action, Line: p.Line, Camera: p.Camera, Takes: takes, Status: "draft"})
			if p.Takes[LookOf(b)] != "" {
				ab.Panels[i].Status = "done"
			}
			at += p.Length
		}
		if b.Note != nil {
			ab.Note = *b.Note
		}
		if b.GainDB != nil {
			ab.GainDB = *b.GainDB
		}
		if b.FadeIn != nil {
			ab.FadeIn = *b.FadeIn
		}
		if b.FadeOut != nil {
			ab.FadeOut = *b.FadeOut
		}
		ab.Mute, ab.Off = b.Mute, d.IsOff(b) // API 1.115
		ab.Fit, ab.Speed = b.Fit, b.Speed    // API 1.113 (the caller fills Rate: it needs the take's seconds)
		ab.Frames = b.Frames                 // API 1.168
		for _, l := range d.Links {
			if l.Block == b.ID {
				ab.TiedTo = l.To
			}
		}
		for _, e := range b.Effects {
			if e.Off == nil || !*e.Off {
				ab.Effects = append(ab.Effects, e.Name)
			}
		}
		out.Blocks = append(out.Blocks, ab)
	}
	for _, t := range d.Transitions {
		at := 0
		switch {
		case t.Between != nil:
			if b := d.block(t.Between[1]); b != nil {
				at = b.At
			}
		default:
			lane := cmpOr(t.Start, t.End)
			first, last := math.MaxInt, 0
			for _, b := range d.Blocks {
				if b.Lane == lane {
					first, last = min(first, b.At), max(last, b.end())
				}
			}
			if t.Start != nil && first != math.MaxInt {
				at = first
			} else if t.End != nil {
				at = last
			}
		}
		out.Transitions = append(out.Transitions, AgentTransition{Transition: *t, AtS: s(at)})
	}
	for _, a := range d.Assets {
		sheet := []AgentSheet{}
		for _, t := range a.Sheet {
			sheet = append(sheet, AgentSheet{TakeID: t, View: a.Views[t]})
		}
		aa := AgentAsset{ID: a.ID, Kind: a.Kind, Handle: a.Handle, Name: a.Name, Sheet: sheet, UsedIn: UsedIn(d, a.ID),
			Spec: a.Spec}
		if a.VoiceID != nil {
			aa.VoiceID = *a.VoiceID
		}
		if a.Note != nil {
			aa.Note = *a.Note
		}
		out.Assets = append(out.Assets, aa)
	}
	return out
}

// UsedIn are the blocks asset is used in, as lib/magic.ts usedIn counts them (API 1.93): its @ picks (refs, the first
// and last frame), a voice that is it, a dialogue turn it speaks.
func UsedIn(d Doc, asset string) []string {
	picks := func(r any) bool { m, _ := r.(map[string]any); return m != nil && m["asset"] == asset }
	used := []string{}
	for _, b := range d.Blocks {
		refs, _ := b.Request["refs"].([]any)
		turns, _ := b.Request["turns"].([]any)
		if b.Request["voice"] == asset || picks(b.Request["first"]) || picks(b.Request["last"]) ||
			slices.ContainsFunc(refs, picks) ||
			slices.ContainsFunc(turns, func(t any) bool { m, _ := t.(map[string]any); return m != nil && m["speaker"] == asset }) {
			used = append(used, b.ID)
		}
	}
	return used
}

// ------------------------------------------------------------------ an edit in words (API 1.87)

// kindNouns name blocks by kind when an action counts them ("3 shots").
var kindNouns = map[string]string{"frame": "frame", "image": "image", "video": "shot", "voice": "line", "music": "cue",
	"sound": "sound", "scene": "scene"}

// andList is "A", "A and B", "A, B and C".
func andList(xs []string) string {
	if len(xs) < 2 {
		return strings.Join(xs, "")
	}
	return strings.Join(xs[:len(xs)-1], ", ") + " and " + xs[len(xs)-1]
}

// blockWords names blocks: up to two by their short names; more, by kind: a kind with several is counted, one alone
// is named ("3 shots and Frame 4", the board's frame 8).
func blockWords(bs []*Block) string {
	short := func(b *Block) string { name, _, _ := strings.Cut(b.Name, " · "); return name }
	var kinds []string
	of := map[string][]*Block{}
	for _, b := range bs {
		if of[b.Kind] == nil {
			kinds = append(kinds, b.Kind)
		}
		of[b.Kind] = append(of[b.Kind], b)
	}
	parts := []string{}
	for _, k := range kinds {
		switch n := len(of[k]); {
		case len(bs) <= 2 || n == 1:
			for _, b := range of[k] {
				parts = append(parts, short(b))
			}
		default:
			parts = append(parts, fmt.Sprintf("%d %ss", n, kindNouns[k]))
		}
	}
	return andList(parts)
}

// AtFPS is d with its frames rescaled to fps as the canvas op does (API 1.112), so a diff against a board at fps shows
// only what else changed; d when the fps is the same or a block would be too short.
func AtFPS(d Doc, fps int) Doc {
	if d.Target.FPS == fps {
		return d
	}
	if r := Apply(d, Op{Name: "canvas", Raw: json.RawMessage(fmt.Sprintf(`{"op":"canvas","fps":%d}`, fps))}); r.Error == "" {
		return r.Doc
	}
	return d
}

// Describe is an edit from a to b in the board's words (contracts/README.md "Magic: the Assistant"): "Added Shot 2
// and Shot 3; moved Line 2; removed Shot 5; changed Shot 1", then lanes, assets, transitions and ties; "No change".
func Describe(a, b Doc) string {
	canvas := CanvasSummary(a.Target, b.Target) // API 1.112: first, and a's frames at b's fps so a rescale is no change
	a = AtFPS(a, b.Target.FPS)
	diff := DiffDocs(a, b)
	pick := func(d Doc, ids []string, keep func(was, is *Block) bool) []*Block {
		var out []*Block
		for _, id := range ids {
			x := d.block(id)
			if x != nil && (keep == nil || keep(a.block(id), x)) {
				out = append(out, x)
			}
		}
		return out
	}
	moved := func(was, is *Block) bool { return was.At != is.At || was.Lane != is.Lane }
	var parts []string
	say := func(verb, what string) {
		if what != "" {
			parts = append(parts, verb+" "+what)
		}
	}
	say("added", blockWords(pick(b, diff.Blocks.Added, nil)))
	say("moved", blockWords(pick(b, diff.Blocks.Changed, moved)))
	say("removed", blockWords(pick(a, diff.Blocks.Removed, nil)))
	say("changed", blockWords(pick(b, diff.Blocks.Changed, func(was, is *Block) bool { return !moved(was, is) })))
	count := func(n int, one, many string) string {
		switch n {
		case 0:
			return ""
		case 1:
			return one
		}
		return fmt.Sprintf("%d %s", n, many)
	}
	names := func(d Doc, ids []string, name func(Doc, string) string) string {
		out := make([]string, 0, len(ids))
		for _, id := range ids {
			out = append(out, name(d, id))
		}
		if len(out) > 3 {
			return ""
		}
		return andList(out)
	}
	lane := func(d Doc, id string) string {
		if l := d.lane(id); l != nil {
			return "lane " + l.Name
		}
		return "a lane"
	}
	asset := func(d Doc, id string) string {
		if x := d.asset(id); x != nil {
			return "@" + x.Handle
		}
		return "an asset"
	}
	for _, x := range []struct {
		verb string
		d    Doc
		ids  []string
	}{{"added", b, diff.Lanes.Added}, {"removed", a, diff.Lanes.Removed}, {"changed", b, diff.Lanes.Changed}} {
		say(x.verb, cmp.Or(names(x.d, x.ids, lane), count(len(x.ids), "a lane", "lanes")))
	}
	for _, x := range []struct {
		verb string
		d    Doc
		ids  []string
	}{{"added", b, diff.Assets.Added}, {"removed", a, diff.Assets.Removed}, {"changed", b, diff.Assets.Changed}} {
		say(x.verb, cmp.Or(names(x.d, x.ids, asset), count(len(x.ids), "an asset", "assets")))
	}
	transition := func(d Doc, id string) string {
		for _, t := range d.Transitions {
			if t.ID == id {
				return "a " + t.Kind
			}
		}
		return "a transition"
	}
	say("added", cmp.Or(names(b, diff.Transitions.Added, transition), count(len(diff.Transitions.Added), "a transition", "transitions")))
	say("removed", cmp.Or(names(a, diff.Transitions.Removed, transition), count(len(diff.Transitions.Removed), "a transition", "transitions")))
	say("changed", count(len(diff.Transitions.Changed), "a transition", "transitions"))
	say("tied", count(len(diff.Links.Added)+len(diff.Links.Changed), "a block", "blocks"))
	say("untied", count(len(diff.Links.Removed), "a block", "blocks"))
	if la, lb := a.LookBook, b.LookBook; la == nil && lb != nil { // API 1.127
		say("added", "the Look")
	} else if la != nil && lb == nil {
		say("removed", "the Look")
	} else if la != nil && !reflect.DeepEqual(la, lb) {
		say("changed", "the Look")
	}
	if canvas != "" {
		parts = append([]string{canvas}, parts...)
	}
	if len(parts) == 0 {
		return "No change"
	}
	out := strings.Join(parts, "; ")
	return strings.ToUpper(out[:1]) + out[1:]
}

// ------------------------------------------------------------------ sound joins (API 1.106)

// SoundJoin is t's two blocks when it joins two voice, music or sound blocks that meet: every kind there plays and
// sends as a crossfade of its length (contracts/README.md, Audio fades, crossfades and ducking); else nil, nil.
func SoundJoin(d Doc, t *Transition) (*Block, *Block) {
	if t == nil || t.Between == nil {
		return nil, nil
	}
	a, b := d.block(t.Between[0]), d.block(t.Between[1])
	if a == nil || b == nil || a.Lane != b.Lane || a.end() != b.At || !slices.Contains(AudioKinds, a.Kind) ||
		!slices.Contains(AudioKinds, b.Kind) {
		return nil, nil
	}
	return a, b
}

// Tail is the frames music or sound block b runs past its end for the crossfade-kind join after it ("Make cues
// longer"; another kind of sound join plays as a crossfade but adds no tail), 0 without one; a voice block never gets one.
func Tail(d Doc, b *Block) int {
	if b == nil || (b.Kind != "music" && b.Kind != "sound") {
		return 0
	}
	for _, t := range d.Transitions {
		if a, _ := SoundJoin(d, t); a != nil && a.ID == b.ID && t.Kind == "crossfade" {
			return t.Length
		}
	}
	return 0
}

// Blends is whether outgoing block a of a sound join of length frames, showing a take of dur seconds, blends: the take
// is at least the block + the join long, one frame's slack.
func Blends(d Doc, a *Block, length int, dur float64) bool {
	return dur*float64(d.Target.FPS)+1+1e-6 >= float64(a.Length+length)
}

// JoinModes are each sound join's mode by its id, blend or dip, from its outgoing block's shown take (dur: a take's
// seconds, false when unknown: a dip).
func JoinModes(d Doc, dur func(take string) (float64, bool)) map[string]string {
	out := map[string]string{}
	for _, t := range d.Transitions {
		if a, _ := SoundJoin(d, t); a != nil {
			out[t.ID] = "dip"
			if s, ok := dur(shown(a.Takes, a.Pinned)); ok && Blends(d, a, t.Length, s) {
				out[t.ID] = "blend"
			}
		}
	}
	return out
}

// FillRate is a fill block's rate on board d (API 1.113): its shown take's seconds ÷ its own, 0 without speed or a
// take of known length.
func FillRate(d Doc, b *Block, dur func(take string) (float64, bool)) float64 {
	sec, ok := dur(shown(b.Takes, b.Pinned))
	if !b.Fill() || !ok || b.Length < 1 {
		return 0
	}
	return sec / (float64(b.Length) / float64(d.Target.FPS))
}

// FillWarnings are the board's warnings of fill blocks outside 0.25-4× (API 1.113): `Shot 2 needs 4.4× to fill; it
// plays at 4× and stops.`
func FillWarnings(d Doc, dur func(take string) (float64, bool)) []string {
	out := []string{}
	for _, b := range d.Blocks {
		if r := FillRate(d, b, dur); r > 0 && (r < timeline.SpeedMin || r > timeline.SpeedMax) {
			out = append(out, fillText(b, r))
		}
	}
	return out
}

// fillText is a fill block's warning at rate r outside 0.25-4×.
func fillText(b *Block, r float64) string {
	return fmt.Sprintf("%s needs %s× to fill; it plays at %g× and stops.", short(b), strconv.FormatFloat(r, 'g', 2, 64),
		bound(r))
}

// bound is a fill rate held to 0.25-4× (API 1.113).
func bound(r float64) float64 { return min(max(r, timeline.SpeedMin), timeline.SpeedMax) }

// DipWarnings are the board's warnings of crossfade-kind joins (music or sound) that dip because the outgoing block's
// take is too short: `<block> was made before the crossfade: it dips instead.` (another kind of join, which gets no
// tail, and a voice block dip without one; as the web's FixList).
func DipWarnings(d Doc, dur func(take string) (float64, bool)) []string {
	out := []string{}
	modes := JoinModes(d, dur)
	for _, t := range d.Transitions {
		if a, _ := SoundJoin(d, t); a != nil && t.Kind == "crossfade" && modes[t.ID] == "dip" && shown(a.Takes, a.Pinned) != "" {
			out = append(out, short(a)+" was made before the crossfade: it dips instead.")
		}
	}
	return out
}

// checkRefs is "" or why a request's refs break the 1.120 picks' rules: part voice only with an asset, part turn
// with a block and a whole turn of 0 or more, turn only with part turn; from 1.127 part panel with a block and a
// panel id (refs, first and last), panel only with part panel.
func checkRefs(req map[string]any) string {
	refs, _ := req["refs"].([]any)
	type pick struct {
		where string
		r     any
	}
	var all []pick
	for j, r := range refs {
		all = append(all, pick{fmt.Sprintf("request.refs[%d]", j), r})
	}
	for _, end := range []string{"first", "last"} {
		if r, ok := req[end]; ok {
			all = append(all, pick{"request." + end, r})
		}
	}
	for _, p := range all {
		m, _ := p.r.(map[string]any)
		_, asset := m["asset"]
		turn, hasTurn := m["turn"]
		n, isNum := turn.(float64)
		panel, hasPanel := m["panel"].(string)
		where := p.where
		switch {
		case m["part"] == "voice" && !asset:
			return where + ": part voice is an asset's voice"
		case m["part"] == "turn" && (asset || !isNum || n < 0 || n != float64(int(n))):
			return where + ": part turn needs a block and turn, a line number from 0"
		case hasTurn && m["part"] != "turn":
			return where + ": turn goes with part turn"
		case m["part"] == "panel" && (asset || !panelID.MatchString(panel)):
			return where + ": part panel needs a block and a panel id"
		case hasPanel && m["part"] != "panel":
			return where + ": panel goes with part panel"
		}
	}
	return ""
}
