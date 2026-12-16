package studio

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Magic's standard request and runs (API 1.81, plan 39 phase D; contracts/README.md "Magic: the standard request",
// "Magic: runs"): a block's request is turned by the workflow's `standard` block into a normal run in the board's own
// session; magic_runs keeps run → block with the hash of the block's inputs, so the projector adds each take to its
// block and the status (draft, running, done, out of date, failed) is derived.

// magicKindFields are each kind's shared fields in form order (size = width and height).
var magicKindFields = map[string][]string{
	"image": {"prompt", "refs", "size", "seed"},
	"video": {"prompt", "refs", "first", "last", "length", "size", "seed"}, // API 1.116: refs on a model that takes them
	"voice": {"line", "voice", "seed"},
	"frame": {"prompt", "refs", "size", "seed"}, // API 1.83: a board frame is a still of an image model
	// API 1.85 (plan 39 phase H): music's style is its prompt; a sound may be made from a shot's video
	"music": {"prompt", "lyrics", "length", "key", "bpm", "seed"},
	"sound": {"from", "prompt", "length", "seed"},
}

// magicServes is the standard kind that serves a block kind: a board frame is a still (API 1.83).
func magicServes(kind string) string {
	if kind == "frame" {
		return "image"
	}
	return kind
}

// magicKindOrder is the kinds as GET /magic/kinds lists them (Add's order).
var magicKindOrder = []string{"video", "image", "voice", "music", "sound", "frame"}

const maxBlockRuns = 20 // the runs of one block a board answers

var magicFieldWords = map[string]string{"prompt": "a prompt", "line": "a line", "refs": "references",
	"first": "a first frame", "last": "a last frame", "length": "a length", "size": "a size", "seed": "a seed",
	"voice": "a voice", "lyrics": "lyrics", "key": "a key", "bpm": "a BPM", "from": "a shot's video"}

// modelFields are the shared fields of kind a standard block fills, in form order.
func modelFields(kind string, st *registry.Standard) []string {
	out := []string{}
	for _, f := range magicKindFields[kind] {
		_, ok := st.Fields[f]
		if f == "size" {
			_, w := st.Fields["width"]
			_, h := st.Fields["height"]
			ok = w && h
		}
		if ok {
			out = append(out, f)
		}
	}
	return out
}

// standardModels are the workflows that serve kind as models: the default first (API 1.85), then the fastest declared
// (then by id); the first is the kind's default. A model's video workflow (`from`, API 1.85) is not one of them: it
// is the model's `video` (videoOf).
func standardModels(ws []registry.Workflow, kind string) []registry.Workflow {
	var out []registry.Workflow
	for _, w := range ws {
		if w.Standard != nil && w.Standard.Kind == magicServes(kind) && !isVideoOf(ws, w) {
			out = append(out, w)
		}
	}
	slices.SortStableFunc(out, func(a, b registry.Workflow) int {
		sa, sb := math.Inf(1), math.Inf(1)
		if a.Standard.Seconds != nil {
			sa = *a.Standard.Seconds
		}
		if b.Standard.Seconds != nil {
			sb = *b.Standard.Seconds
		}
		return cmp.Or(cmp.Compare(boolInt(!a.Standard.Default), boolInt(!b.Standard.Default)), cmp.Compare(sa, sb),
			strings.Compare(a.ID, b.ID))
	})
	return out
}

// takesVideo is whether w's standard block fills `from` (a shot's video).
func takesVideo(w registry.Workflow) bool { _, ok := w.Standard.Fields["from"]; return ok }

// isVideoOf is whether w is another workflow's video one: it takes a video and a workflow of its kind and model
// name takes none (MMAudio Sound from a video beside MMAudio Sound).
func isVideoOf(ws []registry.Workflow, w registry.Workflow) bool {
	return takesVideo(w) && slices.ContainsFunc(ws, func(x registry.Workflow) bool {
		return x.Standard != nil && x.ID != w.ID && x.Standard.Kind == w.Standard.Kind && x.Standard.Model == w.Standard.Model &&
			!takesVideo(x)
	})
}

// videoOf is model m's video workflow (m itself when it takes a video), nil without.
func videoOf(ws []registry.Workflow, m registry.Workflow) *registry.Workflow {
	if takesVideo(m) {
		return &m
	}
	for _, w := range ws {
		if w.Standard != nil && w.ID != m.ID && w.Standard.Kind == m.Standard.Kind && w.Standard.Model == m.Standard.Model &&
			takesVideo(w) {
			return &w
		}
	}
	return nil
}

// advancedParams are a model's Advanced fields: every unwired param a form can set that its standard block does not
// fill, node id order then param order, with the workflow's own value as the default.
func advancedParams(w registry.Workflow) []dto.MagicParam {
	filled := map[string]bool{}
	for _, p := range w.Standard.Fields {
		filled[p] = true
	}
	for p := range w.Standard.Set {
		filled[p] = true
	}
	out := []dto.MagicParam{}
	for _, id := range slices.Sorted(maps.Keys(w.Nodes)) {
		node := w.Nodes[id]
		for _, p := range w.NodeSchemas[node.Kind].Params {
			path := id + "." + p.Name
			_, wired := node.In[p.Name]
			if wired || filled[path] || slices.Contains([]string{"rows", "image", "media", "voice", "span"}, p.Type) {
				continue
			}
			if v, ok := w.Standard.Defaults[path]; ok { // API 1.127: Magic's own default (H3 References: Turbo 4)
				p.Default = v
			} else if v, ok := node.Params[p.Name]; ok {
				p.Default = v
			}
			out = append(out, dto.MagicParam{Path: path, Param: p})
		}
	}
	return out
}

// modelFamily is the family of w's <family>/model node, "" without one (its variants are GET /models's).
func modelFamily(w registry.Workflow) string {
	family, _ := strings.CutSuffix(w.Nodes[modelNode(w)].Kind, "/model")
	return family
}

// runVariant is the model variant a run of w for request req loads (API 1.94): its Advanced `<model node>.variant`
// when it is one of the param's values, else the workflow's own; "" without a model node.
func runVariant(w registry.Workflow, req map[string]any) string {
	node := modelNode(w)
	if node == "" {
		return ""
	}
	if adv, ok := req["advanced"].(map[string]any); ok {
		if v, ok := adv[node+".variant"].(string); ok {
			if p, found := findParam(w, node+".variant"); found && slices.Contains(p.Enum, v) {
				return v
			}
		}
	}
	v, _ := w.Nodes[node].Params["variant"].(string)
	return v
}

// variantTitle is the title of the variant a run loaded ("Turbo"), from whichever runner publishes its model; its id
// when none does, nil when the run has no model node.
func (s *Service) variantTitle(kind, variant *string) *string {
	if kind == nil || variant == nil || *variant == "" {
		return nil
	}
	family, _ := strings.CutSuffix(*kind, "/model")
	for _, p := range s.registry.Published() {
		for _, m := range p.Models {
			if m.Family != family {
				continue
			}
			if i := slices.IndexFunc(m.Variants, func(v registry.Variant) bool { return v.ID == *variant }); i >= 0 && m.Variants[i].Title != "" {
				return &m.Variants[i].Title
			}
		}
	}
	return variant
}

// magicKinds is GET /magic/kinds from the registry's workflows.
func magicKinds(ws []registry.Workflow) dto.MagicKinds {
	out := dto.MagicKinds{Kinds: []dto.MagicKindInfo{}}
	for _, kind := range magicKindOrder {
		info := dto.MagicKindInfo{Kind: kind, Fields: magicKindFields[kind], Models: []dto.MagicModel{}}
		for _, w := range standardModels(ws, kind) {
			fields := modelFields(kind, w.Standard)
			var video *dto.MagicVideo
			if v := videoOf(ws, w); v != nil && v.ID != w.ID { // one model, two workflows: its fields are both's
				video = &dto.MagicVideo{WorkflowID: v.ID, Title: v.Title, Advanced: advancedParams(*v)}
				for _, f := range modelFields(kind, v.Standard) {
					if !slices.Contains(fields, f) {
						fields = append(fields, f)
					}
				}
				fields = slices.DeleteFunc(slices.Clone(magicKindFields[kind]), func(f string) bool { return !slices.Contains(fields, f) })
			}
			if kind == "music" && slices.Contains(fields, "prompt") { // key and BPM go into the style when the model has no setting
				fields = slices.DeleteFunc(slices.Clone(magicKindFields[kind]), func(f string) bool {
					return !slices.Contains(fields, f) && f != "key" && f != "bpm"
				})
			}
			greyed := map[string]string{}
			refs := modelRefs(w)
			for _, f := range magicKindFields[kind] {
				switch {
				case slices.Contains(fields, f):
				case refs != nil && slices.Contains(refs.NotWith, f): // API 1.116: H3 References has no first or last
					greyed[f] = w.Standard.Model + " can't go with a first or last frame"
				case f == "refs" && kind == "video":
					greyed[f] = w.Standard.Model + " can't take references" + refsPick(ws, w)
				default:
					greyed[f] = w.Standard.Model + " can't take " + magicFieldWords[f]
				}
			}
			info.Models = append(info.Models, dto.MagicModel{WorkflowID: w.ID, Name: w.Standard.Model, Title: w.Title, Env: w.Env, Family: modelFamily(w),
				Fields: fields, Greyed: greyed, Seconds: w.Standard.Seconds, Advanced: advancedParams(w), Video: video, Refs: refs,
				Frames: magicFrames(w)})
		}
		if kind == "video" { // API 1.138: Code, always listed
			info.Models = append(info.Models, codeModel(ws))
		}
		out.Kinds = append(out.Kinds, info)
	}
	return out
}

// refsPick is ": pick <model>" naming a video model of w's family that takes references, "" without one.
func refsPick(ws []registry.Workflow, w registry.Workflow) string {
	for _, x := range standardModels(ws, w.Standard.Kind) {
		if _, ok := x.Standard.Fields["refs"]; ok && x.ID != w.ID && modelFamily(x) == modelFamily(w) {
			return ": pick " + x.Standard.Model
		}
	}
	return ""
}

// refsTotal reads a rule "len(a) + len(b) + … > N" (all of a model's references together) as N.
var refsTotal = regexp.MustCompile(`^len\(\w+\)(?: \+ len\(\w+\))+ > (\d+)$`)

// modelRefs are a model's reference limits and tags (API 1.116, MagicModel.refs) from its rows params' own schema:
// refs (pictures), ref_videos and ref_audios (their max, rules, mention, not_with, max_s); nil when it fills no refs.
func modelRefs(w registry.Workflow) *dto.MagicRefs {
	rowsOf := func(field string) (registry.Param, bool) {
		path, ok := w.Standard.Fields[field]
		if !ok {
			return registry.Param{}, false
		}
		return findParam(w, path)
	}
	pics, ok := rowsOf("refs")
	if !ok {
		return nil
	}
	vids, vok := rowsOf("ref_videos")
	auds, aok := rowsOf("ref_audios")
	count := func(p registry.Param, ok bool) int {
		switch {
		case !ok:
			return 0
		case p.Max == nil:
			return 50 // MagicRequest.refs' own bound
		}
		return int(*p.Max)
	}
	out := &dto.MagicRefs{Images: count(pics, true), Videos: count(vids, vok), Audios: count(auds, aok),
		Mentions: dto.MagicMentions{Image: pics.Mention}, NotWith: []string{}}
	out.Total = max(1, out.Images+out.Videos+out.Audios)
	for _, p := range []registry.Param{pics, vids, auds} {
		for _, r := range p.Rules {
			if m := refsTotal.FindStringSubmatch(r.When); m != nil {
				n, _ := strconv.Atoi(m[1])
				out.Total = max(1, min(out.Total, n))
			}
		}
		for _, f := range p.NotWith {
			if (f == "first" || f == "last") && !slices.Contains(out.NotWith, f) {
				out.NotWith = append(out.NotWith, f)
			}
		}
	}
	for _, x := range []struct {
		p    registry.Param
		ok   bool
		kind string
	}{{vids, vok, "video"}, {auds, aok, "audio"}} {
		if !x.ok {
			continue
		}
		s := x.p.MaxTotalS // all of a kind together, else what one reads
		if f := mediaItem(x.p, x.kind); s == 0 && f != nil {
			s = f.MaxS
		}
		if s > 0 && (out.MaxS == nil || s < *out.MaxS) {
			out.MaxS = &s
		}
	}
	if vok {
		out.Mentions.Video = vids.Mention
	}
	if aok {
		out.Mentions.Audio = auds.Mention
		// API 1.117: a short audio reference is read padded with silence to min_s; the web counts it so too
		if f := mediaItem(auds, "audio"); f != nil && f.Pad && f.MinS > 0 {
			out.AudioPadS = &f.MinS
		}
		_, picName, _ := strings.Cut(w.Standard.Fields["refs"], ".")
		for _, r := range auds.Rules {
			out.AudioNeedsPicture = out.AudioNeedsPicture || strings.Contains(r.When, "len("+picName+") == 0")
		}
	}
	return out
}

// mediaItem is a rows param's item field that is a media param accepting kind, with its name; nil without one.
func mediaItem(p registry.Param, kind string) *registry.Param {
	for _, name := range slices.Sorted(maps.Keys(p.Item)) {
		var item registry.Param
		if json.Unmarshal(p.Item[name], &item) == nil && item.Type == "media" && !item.Optional &&
			slices.Contains(item.Accepts, kind) {
			item.Name = name
			return &item
		}
	}
	return nil
}

// MagicKinds answers GET /magic/kinds.
func (s *Service) MagicKinds(ctx context.Context, caller common.Caller) (dto.MagicKinds, error) {
	if !s.registry.Ready() {
		return dto.MagicKinds{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var off offSet
	var layouts []dto.MagicSheetLayout
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) { // API 1.129: the caller's saved sheet layouts
		if off, err = s.offModels(ctx, tx); err != nil { // API 1.161: off models left out
			return err
		}
		layouts, err = listSheetLayouts(ctx, tx, caller.ID)
		return err
	})
	out := magicKinds(off.visible(s.registry.Workflows()))
	out.SheetLayouts = layouts
	return out, err
}

// ------------------------------------------------------------------ the resolver

// reqString, reqNumber and reqRef read a MagicRequest's fields (it is kept as JSON).
func reqString(req map[string]any, k string) string { v, _ := req[k].(string); return v }

func reqNumber(req map[string]any, k string) (float64, bool) {
	v, ok := req[k].(float64)
	return v, ok
}

func reqRefs(req map[string]any) []map[string]any {
	var out []map[string]any
	list, _ := req["refs"].([]any)
	for _, r := range list {
		if m, ok := r.(map[string]any); ok {
			out = append(out, m)
		}
	}
	return out
}

// magicModel is the workflow a block's request runs: its `model` when that serves the kind, else the kind's first; a
// request with `from` (a sound from a shot's video, API 1.85) runs the model's video workflow, and with no `model` the
// kind's first model that takes a video.
func magicModel(ws []registry.Workflow, kind string, req map[string]any) (registry.Workflow, string) {
	models := standardModels(ws, kind)
	if req["morph"] == true { // API 1.82: a morph's model takes a first and a last frame
		models = morphModels(models)
	}
	from := reqString(req, "from") != ""
	pick := func(w registry.Workflow) (registry.Workflow, string) {
		if !from {
			return w, ""
		}
		if v := videoOf(ws, w); v != nil {
			return *v, ""
		}
		return w, w.Standard.Model + " can't take " + magicFieldWords["from"]
	}
	if want := reqString(req, "model"); want != "" {
		for _, w := range models {
			if v := videoOf(ws, w); w.ID == want || (v != nil && v.ID == want) { // a model by its video workflow's id too
				return pick(w)
			}
		}
		return registry.Workflow{}, "its model " + want + " is on no host"
	}
	if len(models) == 0 {
		return registry.Workflow{}, "no model for " + kind + " is on any host"
	}
	// no model asked: a real one before the fake host's (Echo), as Make views does; Echo only when nothing else is there
	if real := slices.DeleteFunc(slices.Clone(models), func(w registry.Workflow) bool { return w.Env == "fake" }); len(real) > 0 {
		models = real
	}
	if from {
		for _, w := range models {
			if videoOf(ws, w) != nil {
				return pick(w)
			}
		}
	}
	return pick(models[0])
}

// whyNot is why block b of d cannot run ("" when it can): its kind, a dialogue, no model, a pick its model needs.
func whyNot(ws []registry.Workflow, d magic.Doc, b *magic.Block) string {
	if isCodeShot(b) { // API 1.138
		return codeWhyNot(ws, d, b)
	}
	if t := findMorph(d, b.ID); t != nil { // API 1.106: a morph between sound blocks plays as a crossfade
		if a, _ := magic.SoundJoin(d, t); a != nil {
			return "A morph is for shots."
		}
	}
	if isDialogue(b) { // API 1.89: each turn runs as a line
		turns := dialogueTurns(b)
		if len(turns) == 0 {
			return "A dialogue needs a line"
		}
		for i, t := range turns {
			line := "Line " + strconv.Itoa(i+1)
			text, _ := t["text"].(string)
			speaker, _ := t["speaker"].(string)
			a := findAsset(d, speaker)
			switch {
			case strings.TrimSpace(text) == "":
				return line + " has no words"
			case a == nil:
				return line + " has no speaker"
			case a.VoiceID == nil:
				return line + "'s @" + a.Handle + " has no voice"
			}
		}
		if w, why := magicModel(ws, b.Kind, b.Request); why != "" {
			return why
		} else if _, ok := w.Standard.Fields["line"]; !ok {
			return w.Standard.Model + " can't take " + magicFieldWords["line"]
		}
		return whyNot(ws, d, turnBlock(b, 0))
	}
	w, why := magicModel(ws, b.Kind, b.Request)
	if why != "" {
		return why
	}
	fp := frameShot(w, d, b) // API 1.127: a shot made from a frame sends its panels unless it picks its own
	if fp != nil && !ownPicks(b) && fp.why != "" {
		return fp.why
	}
	// a first frame on an image node that may not stay empty (MiniMax H3's), and a voice, are required
	if path, ok := w.Standard.Fields["first"]; ok && (fp == nil || ownPicks(b)) {
		nodeID, _, _ := strings.Cut(path, ".")
		if n := w.Nodes[nodeID]; n.Kind == "image" && !n.Optional {
			if first, _, _ := pickRefs(d, b); !picksSomething(d, first) {
				return w.Standard.Model + " needs a first frame"
			}
		}
	}
	// API 1.116: a video model's reference to a block with no take yet
	if _, ok := w.Standard.Fields["refs"]; ok && b.Kind == "video" {
		for _, r := range reqRefs(b.Request) {
			id, _ := r["block"].(string)
			if x := findBlock(d, id); x != nil && shownTake(x) == "" {
				return strings.Split(x.Name, " · ")[0] + " has no take to use yet"
			}
		}
	}
	if _, ok := w.Standard.Fields["voice"]; ok && blockVoice(d, b) == "" {
		return w.Standard.Model + " needs a voice"
	}
	if from := reqString(b.Request, "from"); from != "" { // API 1.85: the shot whose video the sound is made from
		shot := findBlock(d, from)
		switch {
		case shot == nil || shot.Kind != "video":
			return "its shot is not on the board"
		case shownTake(shot) == "":
			return strings.Split(shot.Name, " · ")[0] + " has no take yet"
		}
	}
	return ""
}

// picksSomething is whether pick r names a block or an asset with a sheet that is on the board.
func picksSomething(d magic.Doc, r map[string]any) bool {
	if r == nil {
		return false
	}
	if id, ok := r["asset"].(string); ok {
		a := findAsset(d, id)
		return a != nil && len(a.Sheet) > 0
	}
	id, _ := r["block"].(string)
	return findBlock(d, id) != nil
}

// blockVoice is the voice block b speaks in: its voice asset's, else its voice_id ("" none).
func blockVoice(d magic.Doc, b *magic.Block) string {
	if a := findAsset(d, reqString(b.Request, "voice")); a != nil && a.VoiceID != nil {
		return *a.VoiceID
	}
	return reqString(b.Request, "voice_id")
}

// isDialogue is whether block b is a dialogue: a voice block with turns (API 1.89).
func isDialogue(b *magic.Block) bool {
	_, ok := b.Request["turns"].([]any)
	return ok && b.Kind == "voice"
}

// dialogueTurns are a dialogue's turns ({speaker, text}), nil for any other block.
func dialogueTurns(b *magic.Block) []map[string]any {
	if !isDialogue(b) {
		return nil
	}
	var out []map[string]any
	for _, t := range b.Request["turns"].([]any) {
		m, _ := t.(map[string]any)
		out = append(out, m) // a malformed turn keeps its place (the document check refuses one anyway)
	}
	return out
}

// turnBlock is turn i of dialogue b as the line block its run is made from: the turn's text its line, its speaker
// its voice, the rest of b's request (one run, no saved voice).
func turnBlock(b *magic.Block, i int) *magic.Block {
	req := maps.Clone(b.Request)
	delete(req, "turns")
	delete(req, "count")
	delete(req, "voice_id")
	if t := dialogueTurns(b)[i]; t != nil {
		req["line"], req["voice"] = t["text"], t["speaker"]
	}
	tb := *b
	tb.Request = req
	return &tb
}

// turnHashes are dialogue b's turns' inputs hashed now, each as its line block.
func turnHashes(d magic.Doc, b *magic.Block) []string {
	turns := dialogueTurns(b)
	out := make([]string, len(turns))
	for i := range turns {
		out[i] = inputsHash(d, turnBlock(b, i))
	}
	return out
}

// runTurn is the dialogue turn run r is for now (API 1.90): the turn it ran for while its inputs match that turn's,
// else the turn they match now (a line moved, or one before it removed), else the turn it ran for; -1 for no turn.
func runTurn(hashes []string, r magicRunRow) int {
	if r.Turn == nil {
		return -1
	}
	if i := *r.Turn; i < len(hashes) && hashes[i] == r.InputsHash {
		return i
	}
	if j := slices.Index(hashes, r.InputsHash); j >= 0 {
		return j
	}
	return *r.Turn
}

// hostOf is block b's Run on host (API 1.89), nil for Auto.
func hostOf(b *magic.Block) *string {
	if h := reqString(b.Request, "host"); h != "" {
		return &h
	}
	return nil
}

// magicPics are a block's pictures as take ids: its first and last frame and its refs ("" none); RefAssets is the
// asset each ref's picture is of ("" a block's), so the prompt can name its row.
type magicPics struct {
	First, Last string
	Refs        []string
	RefAssets   []string
	// API 1.116: other blocks' video and audio takes, on a model that fills ref_videos / ref_audios
	Videos, Audios []string
	// API 1.120: the part each audio take is read from (an asset's voice clip), nil for the whole take
	AudioCuts []*dto.VoiceClip
	// API 1.127, a shot made from a frame: the prompt built from its panels ("" its own) and, on a keyframes model
	// (LTX), the Film panels pinned at their starts
	Prompt string
	Keys   []keyframe
}

// sentences joins parts as sentences: each trimmed, empty ones left out, a capital first and one full stop each.
func sentences(parts ...string) string {
	var out []string
	for _, p := range parts {
		p = strings.TrimRight(strings.TrimSpace(p), ". ")
		if p != "" {
			out = append(out, strings.ToUpper(p[:1])+p[1:]+".")
		}
	}
	return strings.Join(out, " ")
}

// magicPrompt is the prompt block b's run sends: its own; a frame's panel's (framePrompt) with who and where it
// names. The board's @handles become their names, with the row of the asset's picture when the model takes
// references (w's `mention`, <image{n}>), so Create's resolver never reads them as elements; the Look's key line in
// the model's wording (w, API 1.127).
func magicPrompt(d magic.Doc, b *magic.Block, w refWords, refAssets []string) string {
	text := reqString(b.Request, "prompt")
	if b.Kind == "frame" {
		text = framePrompt(d, b, w, refAssets)
	}
	for _, a := range d.Assets {
		name := a.Name
		if i := slices.Index(refAssets, a.ID); i >= 0 && w.mention != "" {
			name += " " + w.tag(i+1)
		}
		text = magic.ReplaceMention(text, a.Handle, name)
	}
	// API 1.127: the Look's words and colours once at the end; its key's line when it went as a reference
	if words, palette, _ := lookParts(d, b); words || palette {
		text = strings.TrimSpace(endSentence(text) + " " + lookLine(d.LookFor(b), words, palette))
	}
	if i := slices.Index(refAssets, lookMark); i >= 0 && w.mention != "" && w.t["look"] != "" {
		k := "" // MiniMax H3 (ref-en): the Look is a style-only subject, last
		if w.subjects() {
			n := 1
			for _, m := range subjectTag.FindAllStringSubmatch(text, -1) {
				x, _ := strconv.Atoi(m[1])
				n = max(n, x+1)
			}
			k = fmt.Sprintf("<Subject %d>", n)
		}
		text = strings.TrimSpace(endSentence(text) + " " + w.fill("look", "{tag}", w.tag(i+1), "{subject}", k))
	}
	return text
}

// The Look book (API 1.127, plan 51 phase 2; contracts/README.md "Magic: sheets and the Look book"): the board's
// style words, colours and key picture, put on each run by its kind.

// subjectTag is a ref-en <Subject N> in a prompt.
var subjectTag = regexp.MustCompile(`<Subject (\d+)>`)

// lookMark is the Look's key among a run's references (magicPics.RefAssets).
const lookMark = "\x00look"

// lookParts are the parts of block b's Look (d.LookFor: its own, its scene's or the board's) that its run takes: its
// words and colours on a frame's Film panel, an image or a shot; its key picture too, except on a shot with a first or
// last frame of its own (its frames carry the look; a shot made from a frame sends it only on a References model,
// lookRef). None without a Look, with request.look_book false, on a sketch frame, a voice, music or sound.
func lookParts(d magic.Doc, b *magic.Block) (words, palette, key bool) {
	l := d.LookFor(b)
	if l == nil {
		return false, false, false
	}
	switch b.Kind {
	case "frame":
		if magic.LookOf(b) == "sketch" {
			return false, false, false
		}
		key = true
	case "image":
		key = true
	case "video":
		first, last, _ := pickRefs(d, b)
		key = first == nil && last == nil
	default:
		return false, false, false
	}
	return strings.TrimSpace(l.Words) != "", len(l.Palette) > 0, key && l.KeyOf() != ""
}

// lookLine is the Look's sentence: "Look: 35 mm film, soft grain. Palette: rust, deep navy."
func lookLine(l *magic.LookBook, words, palette bool) string {
	var parts []string
	if words {
		parts = append(parts, "Look: "+strings.TrimSpace(l.Words))
	}
	if palette {
		parts = append(parts, "Palette: "+colourNames(l))
	}
	return sentences(parts...)
}

// colourNames are a Look's colours by name: "rust, deep navy, bone".
func colourNames(l *magic.LookBook) string {
	names := make([]string, 0, len(l.Palette))
	for _, c := range l.Palette {
		names = append(names, strings.TrimSpace(c.Name))
	}
	return strings.Join(names, ", ")
}

// endSentence is text ending in a full stop (or its own ! or ?); "" stays "".
func endSentence(text string) string {
	text = strings.TrimSpace(text)
	if text != "" && !strings.ContainsAny(text[len(text)-1:], ".!?") {
		text += "."
	}
	return text
}

// lookRef adds the Look's key to pics as the last reference when block b's run takes it and model w has a picture
// slot free (the Look never pushes a run over its model's limit; it drops out first) and the key is still your image.
func (s *Service) lookRef(ctx context.Context, tx pgx.Tx, ownerID string, d magic.Doc, b *magic.Block, w registry.Workflow, pics *magicPics) error {
	if _, _, key := lookParts(d, b); !key {
		return nil
	}
	lim := modelRefs(w)
	if lim == nil || len(pics.Refs) >= lim.Images || len(pics.Refs)+len(pics.Videos)+len(pics.Audios) >= lim.Total {
		return nil
	}
	t := d.LookFor(b).KeyOf()
	_, rows, err := loadTakes(ctx, tx, ownerID, []string{t})
	if row, ok := rows[t]; err != nil || !ok || row.Kind != "image" {
		return err
	}
	pics.Refs, pics.RefAssets = append(pics.Refs, t), append(pics.RefAssets, lookMark)
	return nil
}

// stillSize is a still's size in shape w:h at 1K (its long side 1024); fitSize then caps it and puts it on the grid.
func stillSize(w, h float64) (float64, float64) {
	k := 1024 / max(w, h)
	return math.Round(w * k), math.Round(h * k)
}

// fitSize is w × h scaled down to fit the int params' maxes, each side then on its step and in its bounds.
func fitSize(w, h float64, pw, ph registry.Param) (float64, float64) {
	scale := 1.0
	if pw.Max != nil {
		scale = min(scale, *pw.Max/w)
	}
	if ph.Max != nil {
		scale = min(scale, *ph.Max/h)
	}
	return onGrid(w*scale, pw), onGrid(h*scale, ph)
}

// onGrid is v on p's grid (min + k × step, else whole numbers) within its bounds.
func onGrid(v float64, p registry.Param) float64 {
	lo, step := 0.0, 1.0
	if p.Min != nil {
		lo = *p.Min
	}
	if p.Step != nil && *p.Step > 0 {
		step = *p.Step
	}
	v = lo + math.Round((v-lo)/step)*step
	if p.Max != nil && v > *p.Max {
		v = lo + math.Floor((*p.Max-lo)/step)*step
	}
	return math.Max(v, lo)
}

// refCell is the crop and name ("Mara · Back") of pics' i-th ref in block b's run: a frame's run sends a sheet's
// cells, the asset's view-th row (sheetCell); nil and "" otherwise.
func refCell(d magic.Doc, b *magic.Block, pics magicPics, i int) (map[string]any, string) {
	if i >= len(pics.RefAssets) {
		return nil, ""
	}
	a := findAsset(d, pics.RefAssets[i])
	if a == nil {
		return nil, ""
	}
	view := len(slices.DeleteFunc(slices.Clone(pics.RefAssets[:i]), func(x string) bool { return x != a.ID }))
	crop, _, name := sheetCell(d, b, a, pics.Refs[i], view)
	if crop == nil {
		return nil, ""
	}
	return crop, a.Name + " · " + name // API 1.128: the box's name
}

// refCells are the cell names of the refs a frame's run sends (refCell), by image path (made_with.sent's cell; API
// 1.127, plan 54); nil without any.
func refCells(w registry.Workflow, d magic.Doc, b *magic.Block, pics magicPics) map[string]string {
	path, ok := w.Standard.Fields["refs"]
	p, found := findParam(w, path)
	if !ok || !found {
		return nil
	}
	var out map[string]string
	for i := range pics.Refs {
		if _, name := refCell(d, b, pics, i); name != "" {
			if out == nil {
				out = map[string]string{}
			}
			out[fmt.Sprintf("%s[%d].%s", path, i+1, rowField(p, "Image"))] = name
		}
	}
	return out
}

// itemField is the name of a rows param's item field of type typ (an Image port: "Image"), or of the item param with
// position seconds (typ "seconds").
func rowField(p registry.Param, typ string) string {
	for _, name := range slices.Sorted(maps.Keys(p.Item)) {
		raw := p.Item[name]
		var port string
		if json.Unmarshal(raw, &port) == nil && port == typ {
			return name
		}
		var item registry.Param
		if typ == "seconds" && json.Unmarshal(raw, &item) == nil && item.Position == "seconds" {
			return name
		}
	}
	return ""
}

// standardInputs is a run's inputs for block b's request on workflow w (its standard block): each shared field the
// model fills on its param, `set` and `advanced` under them; voiceID is the voice it speaks in ("" none).
// lengthGrid is model w's length param when it is in frames, and its fps (the fps param's value, else the board's).
func lengthGrid(w registry.Workflow, boardFPS int) (p registry.Param, fps float64, ok bool) {
	fps = float64(max(boardFPS, 1))
	path, ok := w.Standard.Fields["length"]
	p, found := findParam(w, path)
	if !ok || !found || p.Type != "frames" {
		return p, fps, false
	}
	nodeID, _, _ := strings.Cut(path, ".")
	node := w.Nodes[nodeID]
	if v, ok := number(merged(w.NodeSchemas[node.Kind], node.Params)[p.FPS]); ok && v > 0 {
		fps = v
	}
	return p, fps, true
}

// clipFrames is block b's clip on model w: its length in the workflow's frames, on the frames param's grid (capped at
// its max), and that fps; 0 frames when w's length is not a frames param. API 1.106: a music or sound block with a
// crossfade after it runs that much longer (its tail).
func clipFrames(w registry.Workflow, d magic.Doc, b *magic.Block) (frames, fps float64) {
	p, fps, ok := lengthGrid(w, d.Target.FPS)
	if !ok {
		return 0, fps
	}
	return onGrid(math.Round(float64(b.Length+magic.Tail(d, b))/float64(max(d.Target.FPS, 1))*fps), p), fps
}

// magicFrames is model w's frames grid for clients (API 1.167.1, MagicModel.frames), nil when its length is not in
// frames. fps is the workflow's own (a model without an fps param: 24, the board default).
func magicFrames(w registry.Workflow) *dto.MagicFrames {
	p, fps, ok := lengthGrid(w, 24)
	if !ok {
		return nil
	}
	f := &dto.MagicFrames{FPS: fps, Min: 0, Step: 1, Max: p.Max}
	if p.Min != nil {
		f.Min = *p.Min
	}
	if p.Step != nil && *p.Step > 0 {
		f.Step = *p.Step
	}
	return f
}

func standardInputs(w registry.Workflow, d magic.Doc, b *magic.Block, pics magicPics, voiceID string, seed int64) map[string]any {
	st, req, target := w.Standard, b.Request, d.Target
	inputs, own := map[string]any{}, map[string]any{}
	if adv, ok := req["advanced"].(map[string]any); ok { // only this model's own: a key kept from another is dropped
		for _, p := range advancedParams(w) {
			v, ok := adv[p.Path]
			// API 1.94: an enum value this model lacks (a "turbo" kept from Qwen Image on LTX) is its own default, as
			// runVariant and the estimate read it, never a refused run
			if param, _ := findParam(w, p.Path); ok && param.Type == "enum" && !slices.Contains(param.Enum, fmt.Sprint(v)) {
				continue
			}
			if ok {
				own[p.Path] = v
			}
		}
	}
	// API 1.127: Magic's own defaults where the Advanced names nothing, then what its own values set (an Advanced
	// Turbo gets 8 steps, not the default Turbo 4's 4), then the Advanced
	for path, v := range st.Defaults {
		if _, named := own[path]; !named {
			inputs[path] = v
		}
	}
	maps.Copy(inputs, optionSets(w, own))
	maps.Copy(inputs, own)
	maps.Copy(inputs, st.Set)
	param := func(field string) (string, registry.Param, bool) {
		path, ok := st.Fields[field]
		if !ok {
			return "", registry.Param{}, false
		}
		p, found := findParam(w, path)
		return path, p, found
	}
	if path, _, ok := param("prompt"); ok {
		var words refWords
		if _, refs, ok := param("refs"); ok {
			words = magicWords(refs, false)
		}
		inputs[path] = shotPrompt(d, b, words, pics)
	}
	if path, _, ok := param("line"); ok {
		inputs[path] = reqString(req, "line")
	}
	// API 1.85: music's lyrics (empty: an instrumental), key (only one of the param's values) and BPM
	if path, _, ok := param("lyrics"); ok {
		inputs[path] = reqString(req, "lyrics")
	}
	if path, _, ok := param("instrumental"); ok {
		inputs[path] = strings.TrimSpace(reqString(req, "lyrics")) == ""
	}
	if path, p, ok := param("key"); ok && slices.Contains(p.Enum, reqString(req, "key")) {
		inputs[path] = reqString(req, "key")
	}
	if path, p, ok := param("bpm"); ok {
		if v, ok := reqNumber(req, "bpm"); ok && v > 0 {
			inputs[path] = onGrid(v, p)
		}
	}
	// a music model without key or BPM settings (MiniMax Music 3) gets them in its style, as its maker writes them
	// ("BPM: 96. Key: C major."; huggingface.co/MiniMaxAI/MiniMax-Music3; they were dropped before, 2026-12-01)
	if path, _, ok := param("prompt"); ok && b.Kind == "music" {
		var extra []string
		if _, _, has := param("bpm"); !has {
			if v, ok := reqNumber(req, "bpm"); ok && v > 0 {
				extra = append(extra, fmt.Sprintf("BPM: %g.", math.Round(v)))
			}
		}
		if _, _, has := param("key"); !has && reqString(req, "key") != "" {
			extra = append(extra, "Key: "+reqString(req, "key")+".")
		}
		if text, _ := inputs[path].(string); len(extra) > 0 {
			inputs[path] = strings.TrimSpace(text + " " + strings.Join(extra, " "))
		}
	}
	if path, _, ok := param("from"); ok {
		if shot := findBlock(d, reqString(req, "from")); shot != nil && shownTake(shot) != "" {
			inputs[path] = map[string]any{"take_id": shownTake(shot)}
		}
	}
	if path, _, ok := param("seed"); ok {
		inputs[path] = float64(seed)
	}
	if pw, w1, ok := param("width"); ok {
		if ph, h1, ok := param("height"); ok {
			wd, hd := float64(target.Width), float64(target.Height)
			if magicServes(b.Kind) == "image" { // a frame or a still: the board's shape at 1K, not its video size
				wd, hd = stillSize(wd, hd)
			}
			if v, ok := reqNumber(req, "width"); ok {
				wd = v
			}
			if v, ok := reqNumber(req, "height"); ok {
				hd = v
			}
			inputs[pw], inputs[ph] = fitSize(wd, hd, w1, h1)
		}
	}
	frames, fps := clipFrames(w, d, b)
	if path, p, ok := param("length"); ok && p.Type != "frames" { // API 1.85: a float param is the block's seconds
		inputs[path] = onGrid(float64(b.Length+magic.Tail(d, b))/float64(target.FPS), p)
	} else if ok {
		inputs[path] = frames
	}
	if path, p, ok := param("refs"); ok {
		image, rows := rowField(p, "Image"), []any{}
		for i, t := range pics.Refs {
			// an image model keeps its first max; a video model's run refuses past it with the pack's words (1.116)
			if p.Max != nil && float64(len(rows)) >= *p.Max && magicServes(b.Kind) == "image" {
				break
			}
			ref := map[string]any{"take_id": t}
			if crop, _ := refCell(d, b, pics, i); crop != nil {
				ref["crop"] = crop
			}
			rows = append(rows, map[string]any{image: ref})
		}
		inputs[path] = rows
	}
	// API 1.116: video and audio takes as their rows, each read from its start (the media param's max_s: 15 s); a
	// video keeps its sound
	for _, x := range []struct {
		field, kind string
		takes       []string
	}{{"ref_videos", "video", pics.Videos}, {"ref_audios", "audio", pics.Audios}} {
		path, p, ok := param(x.field)
		if !ok {
			continue
		}
		item, rows := mediaItem(p, x.kind), []any{}
		for i, t := range x.takes {
			if item == nil {
				break
			}
			media := map[string]any{"take_id": t}
			if x.kind == "audio" && i < len(pics.AudioCuts) && pics.AudioCuts[i] != nil { // API 1.120: a voice's clip
				media["in"], media["out"] = pics.AudioCuts[i].In, pics.AudioCuts[i].Out
			}
			row := map[string]any{item.Name: media}
			if _, ok := p.Item["sound"]; ok && x.kind == "video" {
				row["sound"] = "keep"
			}
			rows = append(rows, row)
		}
		inputs[path] = rows
	}
	rowsOf := map[string][]any{}
	ends := []struct{ field, take string }{{"first", pics.First}, {"last", pics.Last}}
	if path, p, ok := param("first"); ok && len(pics.Keys) > 0 && p.Type != "image" { // API 1.127: panels as keyframes
		rows, at := []any{}, rowField(p, "seconds")
		end := math.Floor((frames-1)/fps*10) / 10 // the clip's last frame, on the 0.1 s grid
		used := map[float64]bool{}
		for _, k := range pics.Keys {
			row := map[string]any{rowField(p, "Image"): map[string]any{"take_id": k.Take}}
			if at != "" {
				s := min(math.Floor(k.S*10)/10, max(end, 0))
				if f := math.RoundToEven(s * fps); used[f] { // short panels or a short shot: one key per frame, the first kept
					continue
				} else {
					used[f] = true
				}
				row[at] = s
			}
			rows = append(rows, row)
		}
		rowsOf[path], ends = rows, nil
	}
	for _, end := range ends {
		path, p, ok := param(end.field)
		switch {
		case !ok:
			continue
		case p.Type == "image":
			if end.take != "" {
				inputs[path] = map[string]any{"take_id": end.take}
			}
			continue
		}
		if _, seen := rowsOf[path]; !seen {
			rowsOf[path] = []any{}
		}
		if end.take == "" {
			continue
		}
		row := map[string]any{rowField(p, "Image"): map[string]any{"take_id": end.take}}
		if at := rowField(p, "seconds"); at != "" {
			s := 0.0
			if end.field == "last" && frames > 0 {
				s = math.Floor((frames-1)/fps*10) / 10 // the clip's last frame, on the 0.1 s grid
			}
			row[at] = s
		}
		rowsOf[path] = append(rowsOf[path], row)
	}
	for path, rows := range rowsOf {
		nodeID, _, _ := strings.Cut(path, ".")
		if len(rows) == 0 { // no frame: the node goes (text to video), when it can
			if w.NodeSchemas[w.Nodes[nodeID].Kind].Passthrough() != nil {
				inputs[nodeID+".bypass"] = true
			}
			continue
		}
		inputs[path] = rows
		if w.NodeSchemas[w.Nodes[nodeID].Kind].Passthrough() != nil {
			inputs[nodeID+".bypass"] = false
		}
	}
	if path, _, ok := param("voice"); ok && voiceID != "" {
		inputs[path] = map[string]any{"voice_id": voiceID}
	}
	return inputs
}

// shownTake is the take block b shows: a frame's first panel's in its look; its pinned one, else its latest ("" none).
func shownTake(b *magic.Block) string {
	if b.Kind == "frame" {
		return magic.FrameTake(b)
	}
	if b.Pinned != nil {
		return *b.Pinned
	}
	if len(b.Takes) > 0 {
		return b.Takes[len(b.Takes)-1]
	}
	return ""
}

// panelPick is panel id's Film take on frame x ("" none).
func panelPick(x *magic.Block, id string) string {
	for _, p := range magic.Panels(x) {
		if p.ID == id {
			return p.Takes["film"]
		}
	}
	return ""
}

func findBlock(d magic.Doc, id string) *magic.Block {
	for _, b := range d.Blocks {
		if b.ID == id {
			return b
		}
	}
	return nil
}

func findAsset(d magic.Doc, id string) *magic.Asset {
	for _, a := range d.Assets {
		if a.ID == id {
			return a
		}
	}
	return nil
}

// pickRefs are a block's own picture picks: first, last and refs (a shot made from a frame with none gets its
// panels', frameShot).
func pickRefs(d magic.Doc, b *magic.Block) (first, last map[string]any, refs []map[string]any) {
	first, _ = b.Request["first"].(map[string]any)
	last, _ = b.Request["last"].(map[string]any)
	return first, last, reqRefs(b.Request)
}

// inputsHash is what block b's take depends on, hashed: its request, its length, the takes its picks show (an asset:
// its sheet and voice) and the frame it is made from. A take whose run's hash differs is out of date.
func inputsHash(d magic.Doc, b *magic.Block) string { return hashInputs(d, b, false) }

// sameInputs is whether a run's kept hash still matches block b: today's (an asset counts by its first view, the one a
// pick sends) or the one kept before 2026-11-28 (its whole sheet), so takes made then don't all turn out of date.
func sameInputs(d magic.Doc, b *magic.Block, kept string) bool {
	return kept == hashInputs(d, b, false) || kept == hashInputs(d, b, true)
}

// hashInputs: an asset counts by its first view and voice (a new view after the first changes nothing a pick sends;
// owner, 2026-11-28: "Yes, change it"); wholeSheet is the hash kept before then.
func hashInputs(d magic.Doc, b *magic.Block, wholeSheet bool) string {
	if isCodeShot(b) { // API 1.138: "<write>:<render>"
		return codeHash(d, b)
	}
	pick := func(r map[string]any) any {
		if r == nil {
			return nil
		}
		if id, ok := r["asset"].(string); ok {
			if a := findAsset(d, id); a != nil {
				if wholeSheet {
					return []any{a.Sheet, a.VoiceID}
				}
				first := []string{}
				if t := assetTake(d, b, a); t != "" { // a freeform asset's: the picture b's words pick
					first = []string{t}
				}
				return []any{first, a.VoiceID}
			}
			return nil
		}
		id, _ := r["block"].(string)
		if x := findBlock(d, id); x != nil {
			if r["part"] == "panel" { // API 1.127: a panel's Film take
				return []any{panelPick(x, reqString(r, "panel")), r["part"], r["panel"]}
			}
			return []any{shownTake(x), r["part"]}
		}
		return nil
	}
	first, last, refs := pickRefs(d, b)
	var picked []any
	for _, r := range refs {
		picked = append(picked, pick(r))
	}
	var voice any
	if id, ok := b.Request["voice"].(string); ok {
		voice = pick(map[string]any{"asset": id})
	}
	// API 1.89: Run on and Loop are not inputs (left out only when set, so a hash kept from before still matches)
	req := b.Request
	if _, h := req["host"]; h || req["loop"] != nil {
		req = maps.Clone(req)
		delete(req, "host")
		delete(req, "loop")
	}
	// a shot made from a frame follows the frame's request too (its words make the shot's prompt)
	// (appended only then, so a hash kept from before 1.83 still matches)
	parts := []any{req, b.Length, pick(first), pick(last), picked, voice}
	if b.FromFrame != nil { // API 1.127: its frame's words, assets and panels in its look
		if x := findBlock(d, *b.FromFrame); x != nil {
			parts = append(parts, frameInputs(d, x, magic.PanelsLook(b)))
		}
	}
	// API 1.85: a sound made from a shot's video follows the shot's take (appended only then, as above)
	if from := reqString(b.Request, "from"); from != "" {
		parts = append(parts, pick(map[string]any{"block": from}))
	}
	// API 1.127: the parts of the Look its run takes (appended only then, so a board with no Look keeps its hashes)
	if words, palette, key := lookParts(d, b); words || palette || key {
		look, l := map[string]any{}, d.LookFor(b) // its own, its scene's or the board's: an own Look's change reaches only its blocks
		if words {
			look["words"] = l.Words
		}
		if palette {
			look["palette"] = l.Palette
		}
		if key {
			look["key"] = l.KeyOf()
		}
		parts = append(parts, map[string]any{"look": look})
	}
	data, _ := json.Marshal(parts)
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:16])
}

// magicPicture is the picture take of a pick: an asset's first sheet take; a block's shown take, or (a video) its
// first or last frame take, made at once as POST /takes/{id}/frame does; "" for a pick of nothing.
// frame names a first or last frame pick ("first", "last"): an asset's sheet is never one (API 1.127, framePicture);
// "" for a reference.
func (s *Service) magicPicture(ctx context.Context, tx pgx.Tx, ownerID string, d magic.Doc, b *magic.Block, r map[string]any, end, frame string) (string, error) {
	if r == nil {
		return "", nil
	}
	if id, ok := r["asset"].(string); ok {
		a := findAsset(d, id)
		switch {
		case a == nil || len(a.Sheet) == 0:
			return "", nil
		case a.Kind == "freeform": // no sheet: the picture b's words pick, a frame too (API 1.127, plan 52)
			return assetTake(d, b, a), nil
		case frame != "":
			return framePicture(a, frame)
		}
		return a.Sheet[0], nil
	}
	id, _ := r["block"].(string)
	x := findBlock(d, id)
	if x == nil {
		return "", nil
	}
	name := strings.Split(x.Name, " · ")[0]
	if r["part"] == "panel" { // API 1.127: a frame's panel, its Film take
		ps := magic.Panels(x)
		i := slices.IndexFunc(ps, func(p magic.Panel) bool { return p.ID == reqString(r, "panel") })
		switch {
		case i < 0:
			return "", network.NewUnprocessableError(name+" has no such panel", nil)
		case ps[i].Takes["film"] == "":
			return "", network.NewUnprocessableError(magic.PanelLabel(x, i)+" has no Film take yet", nil)
		}
		return ps[i].Takes["film"], nil
	}
	take := shownTake(x)
	if take == "" {
		return "", network.NewUnprocessableError(name+" has no take yet", nil)
	}
	_, rows, err := loadTakes(ctx, tx, ownerID, []string{take})
	if err != nil {
		return "", err
	}
	row, ok := rows[take]
	switch {
	case !ok:
		return "", network.NewUnprocessableError(name+"'s take is gone", nil)
	case row.Kind == "image":
		return take, nil
	case row.Kind != "video":
		return "", network.NewUnprocessableError(name+" has no picture", nil)
	}
	part, _ := r["part"].(string)
	if part != "first" && part != "last" {
		part = end
	}
	// in a transaction of its own, so a frame job it starts outlives this request's (a 409 or a skip rolls it back)
	frameID := ""
	err = s.tx(ctx, common.Caller{ID: ownerID}, func(tx pgx.Tx) error {
		frame, _, err := s.frameOf(ctx, tx, ownerID, row, part)
		if frame != nil {
			frameID = frame.ID
		}
		return err
	})
	if err != nil {
		return "", err
	}
	if frameID == "" {
		return "", network.NewConflictError(name+"'s "+part+" frame is being made; try again in a moment", nil)
	}
	return frameID, nil
}

// magicRefs puts block b's refs for model w into pics, in order (none when w fills no refs): on a model that fills
// ref_videos or ref_audios (API 1.116) a block's take of that kind goes there as it is; every other pick is a picture
// (magicPicture). frames false (the plan) leaves out a pick whose picture is a frame still to make.
func (s *Service) magicRefs(ctx context.Context, tx pgx.Tx, ownerID, boardID string, d magic.Doc, b *magic.Block, w registry.Workflow, pics *magicPics, frames bool) error {
	if fp := frameShot(w, d, b); fp != nil { // API 1.127: a shot made from a frame: its panels, unless it picks its own
		pics.Prompt = fp.prompt
		if !ownPicks(b) {
			pics.First, pics.Last, pics.Keys = fp.pics.First, fp.pics.Last, fp.pics.Keys
			pics.Refs, pics.RefAssets = fp.pics.Refs, fp.pics.RefAssets
			if fp.mode != "references" {
				return nil
			}
			sounds := *b // its voice picks (sounds) go with the panels, after them
			sounds.Request = maps.Clone(b.Request)
			var keep []any
			for _, r := range reqRefs(b.Request) {
				if soundPick(r) {
					keep = append(keep, r)
				}
			}
			sounds.Request["refs"] = keep
			b = &sounds
		}
	}
	if _, ok := w.Standard.Fields["refs"]; !ok {
		return nil
	}
	_, videos := w.Standard.Fields["ref_videos"]
	_, audios := w.Standard.Fields["ref_audios"]
	var runs []magicRunRow // read once, for a dialogue line's take
	read := false
	turnTake := func(x *magic.Block, n int) (string, error) {
		if !read {
			var err error
			if runs, err = boardRuns(ctx, tx, boardID, d); err != nil {
				return "", err
			}
			read = true
		}
		var mine []magicRunRow
		for _, r := range runs {
			if r.Block == x.ID {
				mine = append(mine, r)
			}
		}
		if ts := dialogueStatus(d, x, mine).Turns; n < len(ts) && ts[n].Take != nil {
			return *ts[n].Take, nil
		}
		return "", nil
	}
	for _, r := range panelCast(d, b) { // a panel's: who its words name (a frame run with no panel: every pick)
		asset, _ := r["asset"].(string)
		if part := r["part"]; part == "voice" || part == "turn" { // API 1.120: a sound only, on a model that takes them
			if !audios {
				continue
			}
			take, cut, err := s.voiceRef(ctx, tx, ownerID, d, r, turnTake)
			if err != nil {
				return err
			}
			if take != "" {
				pics.Audios, pics.AudioCuts = append(pics.Audios, take), append(pics.AudioCuts, cut)
			}
			continue
		}
		if x := findBlock(d, reqString(r, "block")); x != nil && (videos || audios || !frames) {
			name, take := strings.Split(x.Name, " · ")[0], shownTake(x)
			if take == "" {
				return network.NewUnprocessableError(name+" has no take to use yet", nil)
			}
			_, rows, err := loadTakes(ctx, tx, ownerID, []string{take})
			if err != nil {
				return err
			}
			row, ok := rows[take]
			whole := r["part"] == "take"
			switch {
			case !ok:
				return network.NewUnprocessableError(name+"'s take is gone", nil)
			case whole && row.Kind == "video" && videos:
				pics.Videos = append(pics.Videos, take)
				continue
			case whole && row.Kind == "audio" && audios:
				pics.Audios, pics.AudioCuts = append(pics.Audios, take), append(pics.AudioCuts, nil)
				continue
			case !frames:
				if row.Kind == "image" {
					pics.Refs, pics.RefAssets = append(pics.Refs, take), append(pics.RefAssets, "")
				}
				continue
			}
		}
		t, err := s.magicPicture(ctx, tx, ownerID, d, b, r, "last", "")
		if err != nil {
			return err
		}
		if t != "" {
			pics.Refs, pics.RefAssets = append(pics.Refs, t), append(pics.RefAssets, asset)
		}
	}
	fitRefs(b, w, pics)
	if err := s.lookRef(ctx, tx, ownerID, d, b, w, pics); err != nil { // API 1.127: the Look's key, last
		return err
	}
	// keep after lookRef: extra views take only the slots left, so the Look keeps its slot
	extraViews(d, b, w, pics)
	return nil
}

// fitRefs cuts an image model's pictures to its first max, the rows standardInputs sends, so the prompt (magicPrompt,
// from pics.RefAssets) names no picture that is not sent.
func fitRefs(b *magic.Block, w registry.Workflow, pics *magicPics) {
	if lim := modelRefs(w); lim != nil && magicServes(b.Kind) == "image" && len(pics.Refs) > lim.Images {
		pics.Refs, pics.RefAssets = pics.Refs[:lim.Images], pics.RefAssets[:min(len(pics.RefAssets), lim.Images)]
	}
}

// voiceRef is an audio pick's take (API 1.120): an asset's voice clip ({asset, part: voice}) and its part, or line n
// of a dialogue ({block, part: turn, turn: n}, 0-based) and its take; "" for a pick of nothing on the board, a 422 in
// words the caller can act on when there is no sound to send.
func (s *Service) voiceRef(ctx context.Context, tx pgx.Tx, ownerID string, d magic.Doc, r map[string]any,
	turnTake func(*magic.Block, int) (string, error)) (string, *dto.VoiceClip, error) {
	refuse := func(why string) (string, *dto.VoiceClip, error) {
		return "", nil, network.NewUnprocessableError(why, nil)
	}
	if id, ok := r["asset"].(string); ok {
		a := findAsset(d, id)
		if a == nil {
			return "", nil, nil
		}
		lines := "pick one of " + a.Name + "'s lines"
		if a.VoiceID == nil {
			return refuse(a.Name + " has no voice: design one first, or " + lines)
		}
		voices, err := readVoices(ctx, tx, s.registry, ownerID, []string{*a.VoiceID})
		if err != nil {
			return "", nil, err
		}
		v, ok := voices[strings.ToLower(*a.VoiceID)]
		if !ok {
			v, ok = voices[*a.VoiceID]
		}
		switch {
		case !ok:
			return refuse(a.Name + " has no voice: design one first, or " + lines)
		case v.Voice.Clip == nil:
			return refuse(a.Name + "'s voice has no clip: " + lines + " instead, or save a take as " + a.Name + "'s voice")
		}
		if _, rows, err := loadTakes(ctx, tx, ownerID, []string{v.Voice.Clip.TakeID}); err != nil {
			return "", nil, err
		} else if _, ok := rows[v.Voice.Clip.TakeID]; !ok {
			return refuse(a.Name + "'s voice clip is gone: " + lines + " instead")
		}
		return v.Voice.Clip.TakeID, v.Voice.Clip, nil
	}
	x := findBlock(d, reqString(r, "block"))
	if x == nil {
		return "", nil, nil
	}
	name := strings.Split(x.Name, " · ")[0]
	n, _ := reqNumber(r, "turn")
	line := "line " + strconv.Itoa(int(n)+1)
	switch {
	case !isDialogue(x):
		return refuse(name + " is not a dialogue: pick its take")
	case n < 0 || int(n) >= len(dialogueTurns(x)):
		return refuse(name + " has no " + line)
	}
	take, err := turnTake(x, int(n))
	if err != nil {
		return "", nil, err
	}
	if take == "" {
		return refuse(name + "'s " + line + " has no take to use yet: run it first, or take it off")
	}
	if _, rows, err := loadTakes(ctx, tx, ownerID, []string{take}); err != nil {
		return "", nil, err
	} else if _, ok := rows[take]; !ok {
		return refuse(name + "'s " + line + " take is gone")
	}
	return take, nil, nil
}

// ------------------------------------------------------------------ runs, takes and status

type magicRunRow struct {
	Block, RunID, InputsHash string
	Seed                     *int64
	Via, Label               *string
	CreatedAt                time.Time
	WorkflowID, Status       string
	Progress                 json.RawMessage
	Error                    *string
	Takes                    []string
	TakeKinds                []string // each take's kind, in Takes' order
	RenderS                  *float64
	Turn                     *int            // API 1.89: a dialogue's turn
	ModelKind, Variant       *string         // API 1.94: its <family>/model node's kind and the variant it loaded
	Tail                     *float64        // API 1.106: seconds it ran past its block for a crossfade
	TakeSeconds              []float64       // API 1.106: each take's seconds, in Takes' order (0 unknown)
	Width, Height, FPS       *int            // API 1.112: the canvas it was made for (nil: an asset's run)
	RevoiceOf                *string         // API 1.123: a revoice run's source take
	UpscaleOf                *string         // API 1.124: an upscale run's source take
	Draft                    bool            // API 1.124: a Draft, then upscale pair's draft run
	Upscale                  *upscaleKey     // API 1.124: an upscale run's key, or the upscale a draft run queues
	Panel                    *string         // API 1.127: a frame's panel
	Code                     json.RawMessage // API 1.138: a Code shot's run's runs.code
	TakeW, TakeH             []int           // each take's own size, in Takes' order (0 unknown)
}

// takeFits is whether a take of kind takeKind joins a block of kind (API 1.85): a voice, music or sound block takes
// only audio, so MMAudio's video with the sound stays out of its sound block; the others take every take a run makes.
func takeFits(kind, takeKind string) bool {
	return takeKind == "audio" || !slices.Contains([]string{"voice", "music", "sound"}, kind)
}

// fitTakes are the takes of run r that fit block b (all of them with no block).
func fitTakes(b *magic.Block, r magicRunRow) []string {
	if b == nil || len(r.TakeKinds) != len(r.Takes) {
		return r.Takes
	}
	out := []string{}
	for i, t := range r.Takes {
		if takeFits(b.Kind, r.TakeKinds[i]) {
			out = append(out, t)
		}
	}
	return out
}

// boardRuns are the board's runs, the last 20 of each block (of each dialogue turn), oldest first; deleted runs and takes are left out.
func boardRuns(ctx context.Context, tx pgx.Tx, boardID string, d magic.Doc) ([]magicRunRow, error) {
	rows, err := collect[magicRunRow](ctx, tx, `SELECT m.block, m.run_id::text, m.inputs_hash, m.seed, m.via, m.label, m.created_at,
		r.workflow_id, r.status, r.progress, r.error,
		coalesce((SELECT array_agg(o.take_id::text ORDER BY o.idx) FROM run_outputs o JOIN takes t ON t.id = o.take_id
			AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}'),
		coalesce((SELECT array_agg(t.kind::text ORDER BY o.idx) FROM run_outputs o JOIN takes t ON t.id = o.take_id
			AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}'),
		(SELECT (t.made_with->>'render_s')::float8 FROM run_outputs o JOIN takes t ON t.id = o.take_id
			WHERE o.run_id = m.run_id ORDER BY o.idx LIMIT 1), m.turn,
		(SELECT n.value->>'kind' FROM jsonb_each(r.nodes) n WHERE n.value->>'kind' LIKE '%/model' ORDER BY n.key LIMIT 1),
		(SELECT n.value->'params'->>'variant' FROM jsonb_each(r.nodes) n WHERE n.value->>'kind' LIKE '%/model'
			ORDER BY n.key LIMIT 1), m.tail::float8,
		coalesce((SELECT array_agg(coalesce((coalesce(t.video, t.audio)->>'duration_s')::float8, 0) ORDER BY o.idx)
			FROM run_outputs o JOIN takes t ON t.id = o.take_id AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}'),
		m.width, m.height, m.fps, m.revoice_of::text, m.upscale_of::text, m.draft, m.upscale, m.panel, r.code,
		coalesce((SELECT array_agg(coalesce(t.width, 0) ORDER BY o.idx) FROM run_outputs o JOIN takes t ON t.id = o.take_id
			AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}'),
		coalesce((SELECT array_agg(coalesce(t.height, 0) ORDER BY o.idx) FROM run_outputs o JOIN takes t ON t.id = o.take_id
			AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}')
		FROM (SELECT *, row_number() OVER (PARTITION BY block, turn, panel, label ORDER BY created_at DESC) AS n FROM magic_runs
			WHERE board_id = $1 AND asset IS NULL) m
		JOIN runs r ON r.id = m.run_id AND r.deleted_at IS NULL
		WHERE m.n <= $2 ORDER BY m.created_at, m.run_id`, boardID, maxBlockRuns)
	if err == nil {
		atCanvas(d, rows)
	}
	return rows, err
}

// atCanvas reads each run made for another fps at the board's now (API 1.112: the canvas is not an input): its kept
// hash counts its block's length in frames at its own fps, so a hash that matches the block's length converted to
// that fps (R, within one frame) is taken as today's.
func atCanvas(d magic.Doc, runs []magicRunRow) {
	for i, r := range runs {
		b := runBlockOf(d, r.Block)
		if r.FPS == nil || *r.FPS == d.Target.FPS || b == nil || r.Panel != nil { // a panel's inputs have no length
			continue
		}
		n := magic.Rescale(b.Length, d.Target.FPS, *r.FPS)
		for l := n - 1; l <= n+1; l++ {
			tb := *b
			tb.Length = l
			if r.Turn != nil && isDialogue(b) {
				for t := range dialogueTurns(b) {
					if now := turnBlock(b, t); slices.Contains([]string{hashInputs(d, turnBlock(&tb, t), false),
						hashInputs(d, turnBlock(&tb, t), true)}, r.InputsHash) {
						runs[i].InputsHash = inputsHash(d, now)
					}
				}
			} else if sameInputs(d, &tb, r.InputsHash) {
				runs[i].InputsHash = inputsHash(d, b)
			}
		}
	}
}

// madeAt is the canvas block b's shown take was made for when that is not the board's (API 1.112), else nil.
func madeAt(d magic.Doc, b *magic.Block, runs []magicRunRow) *dto.MagicMadeAt {
	take := shownTake(b)
	if take == "" {
		return nil
	}
	for i := len(runs) - 1; i >= 0; i-- {
		r := runs[i]
		if r.Block != b.ID || !slices.Contains(r.Takes, take) {
			continue
		}
		if r.Width == nil || r.Height == nil || r.FPS == nil {
			return nil
		}
		t := d.Target
		if *r.Width == t.Width && *r.Height == t.Height && *r.FPS == t.FPS {
			return nil
		}
		// run under another canvas but its take already at the board's size (its request set the size): no badge
		if i := slices.Index(r.Takes, take); *r.FPS == t.FPS && i < len(r.TakeW) && i < len(r.TakeH) &&
			r.TakeW[i] == t.Width && r.TakeH[i] == t.Height {
			return nil
		}
		return &dto.MagicMadeAt{Width: *r.Width, Height: *r.Height, FPS: *r.FPS}
	}
	return nil
}

// runPercent is a run's progress as a percentage (its last step of), nil without.
func runPercent(raw json.RawMessage) *int {
	var p struct{ Step, Of float64 }
	if json.Unmarshal(raw, &p) != nil || p.Of <= 0 {
		return nil
	}
	v := int(math.Round(min(max(p.Step/p.Of, 0), 1) * 100))
	return &v
}

var openRun = map[string]bool{"queued": true, "running": true}

// blockStatuses derives every block's status from the document and its runs (contracts/README.md, Magic: runs); a
// dialogue's from its turns' (API 1.89).
func blockStatuses(d magic.Doc, runs []magicRunRow) map[string]dto.MagicStatus {
	out := map[string]dto.MagicStatus{}
	for _, b := range withMorphs(d) { // API 1.82: morphs too
		var mine []magicRunRow
		for _, r := range runs {
			if r.Block == b.ID {
				mine = append(mine, r)
			}
		}
		if isDialogue(b) {
			out[b.ID] = dialogueStatus(d, b, mine)
		} else if b.Kind == "frame" { // API 1.127: its panels' in its look
			out[b.ID] = panelStatuses(d, b, mine, magic.LookOf(b))
		} else {
			out[b.ID] = runStatus(mine, shownTake(b), func(h string) bool { return sameInputs(d, b, h) })
			if out[b.ID].Status == "done" && shortTail(d, b, mine) {
				out[b.ID] = dto.MagicStatus{Status: "out_of_date"}
			}
			if !slices.Contains(magic.AudioKinds, b.Kind) { // API 1.112: a picture's take made for another canvas
				st := out[b.ID]
				st.MadeAt = madeAt(d, b, mine)
				upscaleStatus(&st, b, mine) // API 1.124
				if isCodeShot(b) {          // API 1.138
					codeStatus(&st, d, b, mine)
				}
				out[b.ID] = st
			}
		}
	}
	return out
}

// upscaleStatus adds Draft, then upscale to block b's status st from its runs mine (API 1.124): the running pair's
// step, a failed or refused upscale's error on the draft it leaves, and out of date when the shown upscale's draft is
// no longer the block's newest.
func upscaleStatus(st *dto.MagicStatus, b *magic.Block, mine []magicRunRow) {
	draftOf := func(take string) int { // the draft run that made take (-1 none)
		return slices.IndexFunc(mine, func(r magicRunRow) bool { return r.Draft && slices.Contains(r.Takes, take) })
	}
	onBlock := func(r magicRunRow) bool {
		return slices.ContainsFunc(r.Takes, func(t string) bool { return slices.Contains(b.Takes, t) })
	}
	n := len(mine)
	switch {
	case n == 0:
		return
	case st.Status == "running":
		for i := n - 1; i >= 0; i-- {
			r := mine[i]
			if !openRun[r.Status] {
				continue
			}
			if r.Draft {
				st.Step = new("draft")
			} else if r.UpscaleOf != nil && draftOf(*r.UpscaleOf) >= 0 {
				st.Step = new("upscale")
			}
			if st.Step != nil {
				st.Steps = new(2)
			}
			return
		}
	case mine[n-1].Status == "failed" && mine[n-1].UpscaleOf != nil:
		st.Error = "Upscale: " + cmp.Or(deref(mine[n-1].Error), "failed")
	case mine[n-1].Draft && mine[n-1].Upscale != nil && mine[n-1].Upscale.Error != "":
		st.Error = "Upscale: " + mine[n-1].Upscale.Error
	}
	if st.Status != "done" {
		return
	}
	for _, r := range mine {
		if r.UpscaleOf == nil || !slices.Contains(r.Takes, shownTake(b)) {
			continue
		}
		if q := draftOf(*r.UpscaleOf); q >= 0 && slices.ContainsFunc(mine[q+1:], func(o magicRunRow) bool {
			return o.Draft && o.Status == "succeeded" && onBlock(o)
		}) {
			st.Status = "out_of_date"
		}
	}
}

// shortTail is whether block b's shown take came from a run made with a tail that is now too short for the
// crossfade after it (API 1.106: its length grew past its tail); a take made with no tail stays done and dips.
func shortTail(d magic.Doc, b *magic.Block, mine []magicRunRow) bool {
	take, tail := shownTake(b), magic.Tail(d, b)
	for _, r := range mine {
		if i := slices.Index(r.Takes, take); i >= 0 && r.Tail != nil && *r.Tail > 0 && tail > 0 && i < len(r.TakeSeconds) {
			return !magic.Blends(d, b, tail, r.TakeSeconds[i])
		}
	}
	return false
}

// runStatus is the status of a block (or a dialogue's turn) with runs mine that shows take, its inputs hashed now.
func runStatus(mine []magicRunRow, take string, same func(string) bool) dto.MagicStatus {
	open := -1
	for i, r := range mine {
		if openRun[r.Status] {
			open = i // the newest open run's progress
		}
	}
	if open >= 0 {
		return dto.MagicStatus{Status: "running", Progress: runPercent(mine[open].Progress)}
	}
	if take == "" {
		if n := len(mine); n > 0 && mine[n-1].Status == "failed" {
			return dto.MagicStatus{Status: "failed", Error: cmp.Or(deref(mine[n-1].Error), "failed")}
		}
		return dto.MagicStatus{Status: "draft"}
	}
	for _, r := range mine {
		if slices.Contains(r.Takes, take) && !same(r.InputsHash) {
			return dto.MagicStatus{Status: "out_of_date"}
		}
	}
	return dto.MagicStatus{Status: "done"}
}

// dialogueStatus is dialogue b's status from each turn's (a turn plays its newest run's take still on the block):
// running when a turn is, failed when one failed with no take, draft when none has a take, out of date when one is
// out of date or has no take yet, else done.
func dialogueStatus(d magic.Doc, b *magic.Block, mine []magicRunRow) dto.MagicStatus {
	out := dto.MagicStatus{Status: "done", Turns: []dto.MagicTurnStatus{}}
	hashes := turnHashes(d, b)
	takes, drafts := 0, 0
	for i := range hashes {
		var runs []magicRunRow
		take, now := "", "" // its newest take, its newest made from its inputs now (API 1.90)
		for _, r := range mine {
			if runTurn(hashes, r) != i {
				continue
			}
			runs = append(runs, r)
			for _, t := range r.Takes {
				if slices.Contains(b.Takes, t) {
					take = t
					if r.InputsHash == hashes[i] {
						now = t
					}
				}
			}
		}
		take = cmp.Or(now, take)
		st := runStatus(runs, take, func(h string) bool { return h == hashes[i] || h == hashInputs(d, turnBlock(b, i), true) })
		ts := dto.MagicTurnStatus{Status: st.Status, Progress: st.Progress, Error: st.Error}
		if take != "" {
			ts.Take = &take
			takes++
		}
		out.Turns = append(out.Turns, ts)
		switch {
		case out.Status == "running":
		case st.Status == "running":
			out.Status, out.Progress, out.Error = "running", st.Progress, ""
		case out.Status == "failed":
		case st.Status == "failed" && take == "":
			out.Status, out.Error = "failed", "Line "+strconv.Itoa(i+1)+": "+st.Error
		case st.Status == "draft":
			drafts++
		case st.Status == "out_of_date":
			out.Status = "out_of_date"
		}
	}
	switch {
	case out.Status == "running" || out.Status == "failed":
	case takes == 0:
		out.Status = "draft"
	case drafts > 0:
		out.Status = "out_of_date"
	}
	return out
}

// boardExtras fills a board's session, runs, takes and statuses.
func (s *Service) boardExtras(ctx context.Context, tx pgx.Tx, row boardRow, out *dto.MagicBoard) error {
	out.SessionID = row.SessionID
	d := out.Doc
	runs, err := boardRuns(ctx, tx, row.ID, d)
	if err != nil {
		return err
	}
	out.Runs, out.Takes = []dto.MagicBlockRun{}, map[string]dto.MagicTake{}
	byTake := map[string]string{}
	hashes := map[string][]string{} // a dialogue's turn hashes, once a block
	for _, r := range runs {
		by := "user"
		if deref(r.Via) == "assistant" {
			by = "assistant"
		}
		current := false
		b := runBlockOf(d, r.Block)
		switch {
		case b != nil && isDialogue(b) && r.Turn != nil: // API 1.89; 1.90: the turn it is for now
			if _, ok := hashes[b.ID]; !ok {
				hashes[b.ID] = turnHashes(d, b)
			}
			turn := runTurn(hashes[b.ID], r)
			current = turn < len(hashes[b.ID]) && r.InputsHash == hashes[b.ID][turn]
			r.Turn = &turn
		case b != nil && r.Panel != nil: // API 1.127: against its panel in its look
			if ps := magic.Panels(b); slices.ContainsFunc(ps, func(p magic.Panel) bool { return p.ID == *r.Panel }) {
				p := ps[slices.IndexFunc(ps, func(p magic.Panel) bool { return p.ID == *r.Panel })]
				current = r.InputsHash == panelHash(d, b, p, deref(r.Label))
			}
		case b != nil && r.Turn == nil:
			current = sameInputs(d, b, r.InputsHash)
		}
		r.Takes = fitTakes(b, r) // API 1.85: a sound block's run lists its audio take
		out.Runs = append(out.Runs, dto.MagicBlockRun{Block: r.Block, RunID: r.RunID, WorkflowID: r.WorkflowID,
			Status: r.Status, Progress: runPercent(r.Progress), Error: r.Error, Takes: r.Takes, Seed: r.Seed,
			Current: current, By: by, CreatedAt: r.CreatedAt, RenderS: r.RenderS, Style: r.Label, Turn: r.Turn, Panel: r.Panel,
			Variant: s.variantTitle(r.ModelKind, r.Variant), Tail: r.Tail, RevoiceOf: r.RevoiceOf, UpscaleOf: r.UpscaleOf,
			Draft: map[bool]*bool{true: new(true)}[r.Draft], Code: s.codeDTO(model.Run{Code: r.Code, Status: r.Status, Progress: r.Progress})})
		for _, t := range r.Takes {
			byTake[t] = r.RunID
		}
	}
	out.Status = blockStatuses(d, runs)
	if out.AssetRuns, err = assetRuns(ctx, tx, row.ID); err != nil {
		return err
	}
	rules, rows, err := loadTakes(ctx, tx, row.OwnerID, magic.TakeIDs(d))
	if err != nil {
		return err
	}
	// API 1.168: each slowed video block's Slow-mo versions, the ready ones among the takes
	secs := func(id string) (float64, bool) { t, ok := rules[id]; return t.DurationS, ok && t.DurationS > 0 }
	fills, more, err := fillsAnswer(ctx, tx, row.OwnerID, boardWants(d, secs), func(t gallerymodel.Take) gallerymodel.Take { return t })
	if err != nil {
		return err
	}
	out.Fills = fills
	maps.Copy(rows, more)
	for id, t := range rows {
		td := gallery.TakeDTO(s.signer, t)
		mt := dto.MagicTake{ID: id, Kind: t.Kind, URL: td.URL, ThumbURL: &td.ThumbURL, FillOf: td.FillOf, Fill: td.Fill}
		if t.Kind != "audio" { // API 1.112: its own size and fps
			mt.Width, mt.Height = td.Width, td.Height
		}
		if td.Video != nil {
			mt.PosterURL, mt.HasAudio = &td.Video.PosterURL, td.Video.HasAudio // API 1.115: has_audio
			if td.Video.FPS > 0 {
				mt.FPS = &td.Video.FPS
			}
		}
		if td.MadeWith != nil {
			mt.Seed = td.MadeWith.Seed
		}
		if td.Sound != "" { // API 1.85: a music take's cover, a sound or voice take's orb
			mt.Sound = &td.Sound
		}
		switch { // API 1.89: its seconds, a song's sections
		case td.Video != nil:
			mt.DurationS = &td.Video.DurationS
		case td.Audio != nil:
			mt.DurationS, mt.Sections = &td.Audio.DurationS, td.Audio.Sections
		}
		if run, ok := byTake[id]; ok {
			mt.RunID = &run
		}
		out.Takes[id] = mt
	}
	return nil
}

// boardSession is the board's own session; one deleted since is made again. It is hidden from Create's list.
func boardSession(ctx context.Context, tx pgx.Tx, row *boardRow) (string, error) {
	if row.SessionID != nil {
		var found bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1)`, *row.SessionID).Scan(&found); err != nil || found {
			return *row.SessionID, err
		}
	}
	id := utility.NewID()
	if _, err := tx.Exec(ctx, `INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, $3)`, id, row.OwnerID,
		"Magic · "+row.Name); err != nil {
		return "", err
	}
	if _, err := tx.Exec(ctx, `UPDATE magic_boards SET session_id = $2 WHERE id = $1`, row.ID, id); err != nil {
		return "", err
	}
	row.SessionID = &id
	return id, nil
}

// pickBlocks are the blocks a pick names, in run order (board frames first, then lane by lane in time); named
// blocks that do not exist and an unknown lane are 422s.
func pickBlocks(d magic.Doc, pick dto.MagicPick, status map[string]dto.MagicStatus) ([]*magic.Block, error) {
	var out []*magic.Block
	if pick.Panels != nil { // API 1.127: frames, or panels of them
		for _, pp := range pick.Panels {
			b := findBlock(d, pp.Block)
			switch {
			case b == nil:
				return nil, network.NewUnprocessableError("unknown block "+pp.Block, nil)
			case b.Kind != "frame":
				return nil, network.NewUnprocessableError(b.Name+" is not a frame: pick it in blocks", nil)
			case pp.Panel != nil && !slices.ContainsFunc(magic.Panels(b), func(p magic.Panel) bool { return p.ID == *pp.Panel }):
				return nil, network.NewUnprocessableError(b.Name+" has no panel "+*pp.Panel, nil)
			case d.IsOff(b):
				return nil, network.NewConflictError(b.Name+" is turned off: turn it on to run", nil)
			}
			if !slices.Contains(out, b) {
				out = append(out, b)
			}
		}
		return out, nil
	}
	switch {
	case pick.Blocks != nil:
		for _, id := range pick.Blocks {
			b := runBlockOf(d, id) // API 1.82: or a morph
			if b == nil {
				return nil, network.NewUnprocessableError("unknown block "+id, nil)
			}
			if b.Kind == "scene" { // API 1.127
				return nil, network.NewUnprocessableError(magic.NoSceneRun, nil)
			}
			if d.IsOff(b) { // API 1.115
				return nil, network.NewConflictError(b.Name+" is turned off: turn it on to run", nil)
			}
			out = append(out, b)
		}
	case pick.Lane != nil:
		if !slices.ContainsFunc(d.Lanes, func(l *magic.Lane) bool { return l.ID == *pick.Lane }) {
			return nil, network.NewUnprocessableError("unknown lane "+*pick.Lane, nil)
		}
		for _, b := range withMorphs(d) {
			if b.Lane == *pick.Lane && !d.IsOff(b) && b.Kind != "scene" { // API 1.115: off blocks run nothing; 1.127 scenes
				out = append(out, b)
			}
		}
	default:
		for _, b := range withMorphs(d) {
			if st := status[b.ID].Status; st != "done" && st != "running" && !d.IsOff(b) && b.Kind != "scene" {
				out = append(out, b)
			}
		}
	}
	lane := map[string]int{}
	for i, l := range d.Lanes {
		lane[l.ID] = i
	}
	slices.SortStableFunc(out, func(a, b *magic.Block) int {
		return cmp.Or(cmp.Compare(boolInt(a.Kind != "frame"), boolInt(b.Kind != "frame")), cmp.Compare(lane[a.Lane], lane[b.Lane]),
			cmp.Compare(a.At, b.At))
	})
	return out, nil
}

// panelDraws are each frame's Draw a pick asks: its named panels (nil: the rule, also when the frame is named whole
// once) and the look ("" each frame's own).
func panelDraws(pick dto.MagicPick) map[string]drawPick {
	out := map[string]drawPick{}
	whole := map[string]bool{}
	for _, pp := range pick.Panels {
		dp := out[pp.Block]
		if pp.Panel == nil {
			whole[pp.Block] = true
		} else {
			dp.only = append(dp.only, *pp.Panel)
		}
		out[pp.Block] = dp
	}
	for id := range whole {
		out[id] = drawPick{}
	}
	return out
}

// RunMagicBoard answers POST …/run: each picked block's request as `count` runs in the board's session.
func (s *Service) RunMagicBoard(ctx context.Context, caller common.Caller, id string, body *dto.MagicRunCreate) (dto.MagicRunStarted, error) {
	if !s.registry.Ready() {
		return dto.MagicRunStarted{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicRunStarted{Started: []dto.MagicStarted{}, Skipped: []dto.MagicSkipped{}}
	var placed []dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if err := boardAt(ctx, tx, row, body.Revision); err != nil {
			return err
		}
		d := row.doc()
		runs, err := boardRuns(ctx, tx, row.ID, d)
		if err != nil {
			return err
		}
		status := blockStatuses(d, runs)
		blocks, err := pickBlocks(d, body.MagicPick, status)
		if err != nil {
			return err
		}
		draws := panelDraws(body.MagicPick)
		named := body.Blocks != nil || body.Panels != nil
		all := s.registry.Workflows()
		off, err := s.offModels(ctx, tx)
		if err != nil {
			return err
		}
		for _, b := range blocks {
			name := strings.Split(b.Name, " · ")[0]
			// API 1.161: a block on an off model is skipped with why (a named one is the 409); one with no model
			// defaults to a model that is not off
			why := off.blockOff(all, b)
			if why != "" && named {
				return network.NewConflictError(name+": "+why, nil)
			}
			if why == "" {
				why = whyNot(off.pickable(all, b.Request), d, b)
			}
			if why == "" && status[b.ID].Status == "running" && b.Kind != "frame" { // a frame: per panel (runPanels)
				if named {
					return network.NewConflictError(name+" is already running", nil)
				}
				why = "already running"
			}
			if why != "" {
				if named {
					return network.NewUnprocessableError(name+": "+why, nil)
				}
				out.Skipped = append(out.Skipped, dto.MagicSkipped{Block: b.ID, Reason: why})
				continue
			}
			session, err := boardSession(ctx, tx, &row)
			if err != nil {
				return err
			}
			// each block in a savepoint: a lane's or stale's block refused on the way (a pick with no take yet, the
			// run's own 4xx) is skipped with why; a named one is the error, with its name
			sp, err := tx.Begin(ctx)
			if err != nil {
				return err
			}
			draw := draws[b.ID]
			if body.Look != nil {
				draw.look = *body.Look
			}
			made, err := s.runBlock(ctx, sp, caller, &row, session, d, b, draw)
			var refused *network.APIError
			if errors.As(err, &refused) && refused.Code < 500 {
				if err := sp.Rollback(ctx); err != nil {
					return err
				}
				switch {
				case !named:
					out.Skipped = append(out.Skipped, dto.MagicSkipped{Block: b.ID, Reason: refused.Message})
					continue
				case refused.Code == 409:
					return network.NewConflictError(name+": "+refused.Message, nil)
				}
				return network.NewUnprocessableError(name+": "+refused.Message, nil)
			} else if err != nil {
				return err
			}
			if err := sp.Commit(ctx); err != nil {
				return err
			}
			for _, r := range made {
				out.Started = append(out.Started, dto.MagicStarted{Block: b.ID, RunID: r.ID})
			}
			placed = append(placed, made...)
		}
		out.Board, err = s.boardDTO(ctx, tx, row)
		return err
	})
	if err != nil {
		return dto.MagicRunStarted{}, err
	}
	for i := range placed {
		if err := s.placeQueued(ctx, &placed[i]); err != nil {
			return out, err
		}
	}
	return out, nil
}

// runBlock makes block b's runs (its count, seeds from its seed) in the board's session and indexes them; a
// dialogue's are one run per turn (API 1.89).
func (s *Service) runBlock(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, session string, d magic.Doc, b *magic.Block, draw drawPick) ([]dto.Run, error) {
	if isDialogue(b) {
		return s.runTurns(ctx, tx, caller, row, session, d, b)
	}
	if b.Kind == "frame" { // API 1.127: one run per panel
		return s.runPanels(ctx, tx, caller, row, session, d, b, draw)
	}
	if isCodeShot(b) { // API 1.138
		return s.runCode(ctx, tx, caller, row, session, d, b)
	}
	// API 1.124: Draft, then upscale: a current draft is upscaled again when the canvas or the model changed, else
	// the request runs at the draft size and its take is upscaled when it succeeds (ChainUpscale)
	ws, err := s.blockWorkflows(ctx, tx, b.Request) // API 1.161: no model: not an off one
	if err != nil {
		return nil, err
	}
	target, draft := d, draftFor(ws, d, b)
	if draft != nil {
		if runs, done, err := s.upscaleDraft(ctx, tx, caller, row, d, b, draft); done || err != nil {
			return runs, err
		}
		target = draftDoc(d, draft)
	}
	w, _ := magicModel(ws, b.Kind, b.Request)
	first, last, _ := pickRefs(d, b)
	var pics magicPics
	// only the picks its model takes: a request keeps first, last and refs across a model switch (API 1.116)
	if _, ok := w.Standard.Fields["first"]; ok {
		if pics.First, err = s.magicPicture(ctx, tx, row.OwnerID, d, b, first, "last", "first"); err != nil {
			return nil, err
		}
	}
	if _, ok := w.Standard.Fields["last"]; ok {
		if pics.Last, err = s.magicPicture(ctx, tx, row.OwnerID, d, b, last, "first", "last"); err != nil {
			return nil, err
		}
	}
	if err := s.magicRefs(ctx, tx, row.OwnerID, row.ID, d, b, w, &pics, true); err != nil {
		return nil, err
	}
	voiceID := blockVoice(d, b)
	seed, seeded := reqNumber(b.Request, "seed")
	count, ok := reqNumber(b.Request, "count")
	if !ok {
		count = 1
	}
	hash, via := inputsHash(d, b), common.ViaOf(caller.Via)
	var label *string
	var tail *float64 // API 1.106: the seconds it runs past its block for a crossfade
	if n := magic.Tail(d, b); n > 0 {
		tail = new(float64(n) / float64(d.Target.FPS))
	}
	var then []byte // API 1.124: the upscale a draft queues
	if draft != nil {
		then, _ = json.Marshal(upscaleKey{Width: magic.Snap8(d.Target.Width), Height: magic.Snap8(d.Target.Height),
			Model: draft.Model, Tiles: "auto"})
	}
	var out []dto.Run
	for i := range int(min(max(count, 1), 4)) {
		runSeed := int64(-1)
		if seeded && seed >= 0 {
			runSeed = int64(seed) + int64(i)
		}
		inputs := standardInputs(w, target, b, pics, voiceID, runSeed)
		madeW, madeH := d.Target.Width, d.Target.Height // the canvas it is made for; a draft's own size
		if draft != nil {
			madeW, madeH = sentSize(w, inputs, target)
		}
		run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: w.ID, Inputs: inputs, Host: hostOf(b)})
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, label, tail,
			width, height, fps, draft, upscale) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`, run.ID,
			row.OwnerID, row.ID, b.ID, hash, runSeed, via, label, tail, madeW, madeH, d.Target.FPS, draft != nil, then); err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, nil
}

// sentSize is the width and height inputs give w's standard fields (target's canvas when they are absent).
func sentSize(w registry.Workflow, inputs map[string]any, target magic.Doc) (int, int) {
	wd, okW := number(inputs[w.Standard.Fields["width"]])
	ht, okH := number(inputs[w.Standard.Fields["height"]])
	if !okW || !okH {
		return target.Target.Width, target.Target.Height
	}
	return int(wd), int(ht)
}

// runTurns runs dialogue b's turns that are not done or running (every one that is not running when all are done),
// each as its line block (turnBlock), one run each, indexed with its turn.
func (s *Service) runTurns(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, session string, d magic.Doc, b *magic.Block) ([]dto.Run, error) {
	runs, err := boardRuns(ctx, tx, row.ID, d)
	if err != nil {
		return nil, err
	}
	turns := blockStatuses(d, runs)[b.ID].Turns
	var todo, idle []int
	for i, t := range turns {
		if t.Status != "running" {
			idle = append(idle, i)
			if t.Status != "done" {
				todo = append(todo, i)
			}
		}
	}
	if len(todo) == 0 {
		todo = idle
	}
	seed, seeded := reqNumber(b.Request, "seed")
	runSeed := int64(-1)
	if seeded && seed >= 0 {
		runSeed = int64(seed)
	}
	via := common.ViaOf(caller.Via)
	var out []dto.Run
	for _, i := range todo {
		tb := turnBlock(b, i)
		ws, err := s.blockWorkflows(ctx, tx, tb.Request) // API 1.161: no model: not an off one
		if err != nil {
			return nil, err
		}
		w, _ := magicModel(ws, tb.Kind, tb.Request)
		run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: w.ID,
			Inputs: standardInputs(w, d, tb, magicPics{}, blockVoice(d, tb), runSeed), Host: hostOf(b)})
		if err != nil {
			return nil, err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, turn,
			width, height, fps) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, run.ID, row.OwnerID, row.ID, b.ID,
			inputsHash(d, tb), runSeed, via, i, d.Target.Width, d.Target.Height, d.Target.FPS); err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, nil
}

// magicFill adds a board run's take to its block as a studio revision (the projector, after storing the take); a
// block or board gone since leaves the take in the gallery. A sheet drawn in a spec (API 1.128) is cut: its panels
// found on the picture at key (sheetFound) go with the spec on the asset's specs and back on the run's row.
func magicFill(ctx context.Context, tx pgx.Tx, store storage.Store, run model.Run, takeID, key string) error {
	var boardID, block string
	var asset, label, panel *string
	var first bool
	var spec *magic.SheetSpec
	err := tx.QueryRow(ctx, `SELECT board_id::text, block, asset, label, first, panel, spec FROM magic_runs WHERE run_id = $1
		AND owner_id = $2`, run.ID, run.OwnerID).Scan(&boardID, &block, &asset, &label, &first, &panel, &spec)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	row, err := one[boardRow](ctx, tx, `SELECT `+boardCols+` FROM magic_boards WHERE id = $1 AND owner_id = $2
		AND deleted_at IS NULL FOR UPDATE`, boardID, run.OwnerID)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	doc := row.doc()
	if asset != nil { // a view Make views made joins the asset's sheet, named (a sheet first, API 1.127)
		if !addView(doc, *asset, takeID, deref(label), first) {
			return nil
		}
		if spec != nil {
			sheetFound(ctx, store, key, spec)
			if _, err := tx.Exec(ctx, `UPDATE magic_runs SET spec = $2 WHERE run_id = $1`, run.ID, spec); err != nil {
				return err
			}
			addSpec(doc, *asset, takeID, spec)
			// API 1.163: a first sheet's boxes become the asset's next sheet's when it has none, so a redraw over any
			// path keeps them; boxes set since (an edit while drawing, a newer sheet landed first) stay
			if a := findAsset(doc, *asset); first && a != nil && a.Spec == nil && a.Specs[takeID] == spec {
				a.Spec = &magic.SheetSpec{Layout: spec.Layout, Boxes: slices.Clone(spec.Boxes)}
			}
		}
	} else if b := findBlock(doc, block); b == nil || slices.Contains(b.Takes, takeID) || len(b.Takes) >= 200 {
		return nil
	} else if fits, err := takeFitsBlock(ctx, tx, b, takeID); err != nil || !fits {
		return err // API 1.85: MMAudio's video with the sound stays in the Gallery
	} else {
		b.Takes = append(b.Takes, takeID)
		if panel != nil { // API 1.127: a panel shows its newest take in the look it was drawn in
			setPanelTake(b, *panel, deref(label), takeID, true)
		}
	}
	if why := magic.Check(doc); why != "" {
		return fmt.Errorf("magic fill of %s: %s", block, why)
	}
	undo, redo, err := boardPointers(ctx, tx, row.ID, row.Revision)
	if err != nil {
		return err
	}
	return storeBoard(ctx, tx, &row, doc, write{by: "studio", ops: "take"}, undo, redo)
}

// magicTitle names a board run's take when it is stored (API 1.126; contracts/README.md, Places): "<board> · <block>"
// ("Toy shop · Shot 3"), a Make views take "<asset> · <view>"; a board's Revoice and Upscale keep the titles
// gallery.Record gives them, and a run of a deleted board or a gone block keeps its prompt's.
func magicTitle(ctx context.Context, tx pgx.Tx, run model.Run, takeID string) error {
	if slices.Contains(gallery.RevoiceWorkflows, run.WorkflowID) || slices.Contains(gallery.UpscaleWorkflows, run.WorkflowID) {
		return nil
	}
	var boardID, block string
	var asset, label *string
	err := tx.QueryRow(ctx, `SELECT board_id::text, block, asset, label FROM magic_runs WHERE run_id = $1 AND owner_id = $2`,
		run.ID, run.OwnerID).Scan(&boardID, &block, &asset, &label)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	row, err := one[boardRow](ctx, tx, `SELECT `+boardCols+` FROM magic_boards WHERE id = $1 AND owner_id = $2
		AND deleted_at IS NULL`, boardID, run.OwnerID)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	parts := []string{}
	if doc := row.doc(); asset != nil {
		if a := findAsset(doc, *asset); a != nil {
			parts = []string{cmp.Or(a.Name, a.Handle), deref(label)}
		}
	} else if b := findBlock(doc, block); b != nil {
		parts = []string{row.Name, cmp.Or(b.Name, b.ID)}
	}
	title := []rune(strings.Join(slices.DeleteFunc(parts, func(p string) bool { return strings.TrimSpace(p) == "" }), " · "))
	if len(title) == 0 {
		return nil
	}
	_, err = tx.Exec(ctx, `UPDATE takes SET title = $2 WHERE id = $1`, takeID, string(title[:min(len(title), 200)]))
	return err
}

// setPanelTake puts take on frame b's panel id as its take in look (over one it has only when replace).
func setPanelTake(b *magic.Block, id, look, take string, replace bool) {
	if !slices.Contains(magic.Looks, look) {
		return
	}
	ps := magic.Panels(b)
	for i := range ps {
		if ps[i].ID == id && (replace || ps[i].Takes[look] == "") {
			if ps[i].Takes == nil {
				ps[i].Takes = map[string]string{}
			}
			ps[i].Takes[look] = take
			magic.SetPanels(b, ps)
		}
	}
}

// takeFitsBlock is whether take id fits block b (takeFits).
func takeFitsBlock(ctx context.Context, tx pgx.Tx, b *magic.Block, id string) (bool, error) {
	var kind string
	if err := tx.QueryRow(ctx, `SELECT kind::text FROM takes WHERE id = $1`, id).Scan(&kind); err != nil {
		return false, err
	}
	return takeFits(b.Kind, kind), nil
}

// withRunTakes is doc with every take a board run made put back on its block (still on the board, oldest first): an
// undo, redo or restore never takes a take back (plan 39 §45.12).
func withRunTakes(ctx context.Context, tx pgx.Tx, boardID string, doc magic.Doc) (magic.Doc, error) {
	type made struct {
		Block, TakeID string
		Asset, Label  *string
		Kind          string
		First         bool
		Panel         *string
		Spec          *magic.SheetSpec
	}
	rows, err := collect[made](ctx, tx, `SELECT m.block, o.take_id::text, m.asset, m.label, t.kind::text, m.first, m.panel, m.spec FROM magic_runs m
		JOIN run_outputs o ON o.run_id = m.run_id JOIN takes t ON t.id = o.take_id AND t.deleted_at IS NULL
		WHERE m.board_id = $1 ORDER BY m.created_at, o.idx`, boardID)
	if err != nil || len(rows) == 0 {
		return doc, err
	}
	doc = doc.Clone()
	for _, r := range rows {
		if r.Asset != nil {
			if addView(doc, *r.Asset, r.TakeID, deref(r.Label), r.First) && r.Spec != nil {
				addSpec(doc, *r.Asset, r.TakeID, r.Spec) // API 1.128: with its spec and found boxes
			}
		} else if b := findBlock(doc, r.Block); b != nil && !slices.Contains(b.Takes, r.TakeID) && len(b.Takes) < 200 &&
			takeFits(b.Kind, r.Kind) {
			b.Takes = append(b.Takes, r.TakeID)
			if r.Panel != nil { // API 1.127: a panel with no take in that look gets it back
				setPanelTake(b, *r.Panel, deref(r.Label), r.TakeID, false)
			}
		}
	}
	return doc, nil
}

// ------------------------------------------------------------------ the estimate (plan 39 §45.10)

// magicUnits are a take's or a block's units of GPU work: an image's megapixels, a video's seconds × its pixels /
// (1280 × 720), a voice's (any audio's) seconds.
func magicUnits(kind string, w, h, seconds float64) float64 {
	switch kind {
	case "image", "frame":
		return w * h / 1e6
	case "video":
		return seconds * w * h / (1280 * 720)
	}
	return seconds
}

// median is the middle of xs (the mean of the two middle ones); xs is not empty.
func median(xs []float64) float64 {
	xs = slices.Sorted(slices.Values(xs))
	n := len(xs)
	if n%2 == 1 {
		return xs[n/2]
	}
	return (xs[n/2-1] + xs[n/2]) / 2
}

// recentRate is the caller's GPU seconds per unit of workflow on host with its model at variant (API 1.94; "" for a
// workflow without a model node): the median over their last 5 takes of it there with a render time, made with the
// inputs `same` holds (API 1.127); nil with none.
func recentRate(ctx context.Context, tx pgx.Tx, ownerID, workflowID, host, variant, kind string, same map[string]any) (*float64, error) {
	held, err := json.Marshal(same)
	if err != nil {
		return nil, err
	}
	type take struct{ RenderS, W, H, Seconds float64 }
	rows, err := collect[take](ctx, tx, `SELECT (made_with->>'render_s')::float8, coalesce(width, 0)::float8,
		coalesce(height, 0)::float8, coalesce((video->>'duration_s')::float8, (audio->>'duration_s')::float8, 0)
		FROM takes WHERE owner_id = $1 AND made_with->>'workflow_id' = $2 AND made_with->>'host' = $3
		AND coalesce(made_with->'model'->>'variant', '') = $4 AND coalesce(made_with->'inputs', '{}'::jsonb) @> $5::jsonb
		AND made_with ? 'render_s' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5`, ownerID, workflowID, host, variant,
		held)
	if err != nil {
		return nil, err
	}
	var rates []float64
	for _, t := range rows {
		if u := magicUnits(kind, t.W, t.H, t.Seconds); u > 0 {
			rates = append(rates, t.RenderS/u)
		}
	}
	if len(rates) == 0 {
		return nil, nil
	}
	m := median(rates)
	return &m, nil
}

// blockUnits are block b's units on the board (its size, its length).
func blockUnits(d magic.Doc, b *magic.Block) float64 {
	w, h := float64(d.Target.Width), float64(d.Target.Height)
	if v, ok := reqNumber(b.Request, "width"); ok {
		w = v
	}
	if v, ok := reqNumber(b.Request, "height"); ok {
		h = v
	}
	return magicUnits(b.Kind, w, h, float64(b.Length+magic.Tail(d, b))/float64(d.Target.FPS)) // API 1.106: and its tail
}

// askAbove is the caller's ask_above_gpu_minutes (10 without a row; owner, 2026-11-28).
func askAbove(ctx context.Context, tx pgx.Tx) (float64, error) {
	v := 10.0
	err := tx.QueryRow(ctx, `SELECT ask_above_gpu_minutes FROM magic_settings`).Scan(&v)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return v, err
}

var magicNoun = map[string][2]string{"video": {"shot", "shots"}, "image": {"still", "stills"}, "voice": {"line", "lines"},
	"frame": {"frame", "frames"}, "music": {"cue", "cues"}, "sound": {"sound", "sounds"}, "view": {"view", "views"}}

// askText is the ask card's line: "3 shots, about 6 min".
func askText(kinds []string, seconds *float64) string {
	noun := [2]string{"block", "blocks"}
	if len(kinds) > 0 && !slices.ContainsFunc(kinds, func(k string) bool { return k != kinds[0] }) {
		if n, ok := magicNoun[kinds[0]]; ok {
			noun = n
		}
	}
	what := fmt.Sprintf("%d %s", len(kinds), noun[min(len(kinds), 2)/2])
	switch {
	case seconds == nil:
		return what + ", time unknown"
	case *seconds < 60:
		return fmt.Sprintf("%s, about %d s", what, int(math.Ceil(*seconds)))
	}
	return fmt.Sprintf("%s, about %d min", what, int(math.Round(*seconds/60)))
}

// PlanMagicBoard answers POST …/plan: per block its estimate, host and peak, the totals, the run order and the ask rule.
func (s *Service) PlanMagicBoard(ctx context.Context, caller common.Caller, id string, body *dto.MagicPick) (dto.MagicPlan, error) {
	if !s.registry.Ready() {
		return dto.MagicPlan{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicPlan{Blocks: []dto.MagicPlanBlock{}, Lanes: []dto.MagicPlanLane{}, Order: []string{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, false)
		if err != nil {
			return err
		}
		d := row.doc()
		runs, err := boardRuns(ctx, tx, row.ID, d)
		if err != nil {
			return err
		}
		blocks, err := pickBlocks(d, *body, blockStatuses(d, runs))
		if err != nil {
			return err
		}
		return s.planBlocks(ctx, tx, caller, row.OwnerID, row.ID, d, blocks, &out, body)
	})
	return out, err
}

// planBlocks fills out with blocks' estimates on document d (owner's rates), the totals, the run order and the ask
// rule.
func (s *Service) planBlocks(ctx context.Context, tx pgx.Tx, caller common.Caller, ownerID, boardID string, d magic.Doc, blocks []*magic.Block, out *dto.MagicPlan, pick *dto.MagicPick) error {
	var err error
	if out.LimitMinutes, err = askAbove(ctx, tx); err != nil {
		return err
	}
	var frameStatus map[string]dto.MagicStatus // API 1.127: a frame's Draw makes a run per panel to draw
	draws := map[string]drawPick{}
	if pick != nil {
		draws = panelDraws(*pick)
	}
	panelsOf := func(b *magic.Block) (*magic.Block, int, error) {
		if frameStatus == nil {
			runs, err := boardRuns(ctx, tx, boardID, d)
			if err != nil {
				return nil, 0, err
			}
			frameStatus = map[string]dto.MagicStatus{}
			for _, x := range d.Blocks {
				if x.Kind == "frame" {
					var mine []magicRunRow
					for _, r := range runs {
						if r.Block == x.ID {
							mine = append(mine, r)
						}
					}
					look := magic.LookOf(x)
					if pick != nil && pick.Look != nil {
						look = *pick.Look
					}
					frameStatus[x.ID] = panelStatuses(d, x, mine, look)
				}
			}
		}
		draw := draws[b.ID]
		look := magic.LookOf(b)
		if pick != nil && pick.Look != nil {
			look = *pick.Look
		}
		ps := panelsToDraw(frameStatus[b.ID], b, draw.only)
		if len(ps) == 0 {
			return panelBlock(b, magic.Panel{}, look), 0, nil
		}
		return panelBlock(b, ps[0], look), len(ps), nil
	}
	all := s.registry.Workflows()
	off, err := s.offModels(ctx, tx)
	if err != nil {
		return err
	}
	total, runs, known, unknownRun := 0.0, 0.0, true, false // runs: the total without board frames (they never ask)
	anyRun := false                                         // a run that is not a board frame: a limit of 0 always asks for it
	lanes := map[string]*dto.MagicPlanLane{}
	var kinds []string
	var codeStates map[string]dto.MagicStatus // API 1.138: a Code shot re-renders or writes
	writes := 0                               // Code shots to write
	for _, b := range blocks {
		pb := dto.MagicPlanBlock{Block: b.ID, Source: "unknown"}
		out.Order = append(out.Order, b.ID)
		lane := lanes[b.Lane]
		if lane == nil {
			lane = &dto.MagicPlanLane{Lane: b.Lane, Seconds: new(float64)}
			lanes[b.Lane] = lane
		}
		lane.Blocks++
		ws := off.pickable(all, b.Request) // API 1.161: no model: not an off one
		why := off.blockOff(all, b)
		if why == "" {
			why = whyNot(ws, d, b)
		}
		if why != "" {
			pb.Reason = &why
			out.Blocks = append(out.Blocks, pb)
			continue
		}
		if isCodeShot(b) { // API 1.138: its cost; render seconds ask, tokens never do
			if codeStates == nil {
				brs, err := boardRuns(ctx, tx, boardID, d)
				if err != nil {
					return err
				}
				codeStates = blockStatuses(d, brs)
			}
			rerender := codeStates[b.ID].Rerender != nil
			if err := s.planCode(ctx, tx, caller, ownerID, d, b, rerender, &pb); err != nil {
				return err
			}
			if pb.Code != nil && pb.Reason == nil {
				kinds = append(kinds, b.Kind)
				anyRun = true
				total += *pb.Seconds
				runs += float64(pb.Code.RenderS + pb.Code.SoundS)
				if lane.Seconds != nil {
					*lane.Seconds += *pb.Seconds
				}
				lane.Tokens += pb.Code.Tokens
				out.Tokens += pb.Code.Tokens
				if !rerender && codeStates[b.ID].Status != "running" { // one writing or waiting is in writersFree
					writes++
				}
			}
			out.Blocks = append(out.Blocks, pb)
			continue
		}
		w, _ := magicModel(ws, b.Kind, b.Request)
		pd, draft := d, draftFor(ws, d, b) // API 1.124: Draft, then upscale plans the draft at its size, then its upscale
		if draft != nil {
			pd = draftDoc(d, draft)
		}
		// the host and peak as POST /runs/plan answers them, for the request without its pictures (a dialogue: its
		// first turn's), on its Run on host when it has one
		pb0, panels := b, 1
		if isDialogue(b) {
			pb0 = turnBlock(b, 0)
		}
		if b.Kind == "frame" {
			if pb0, panels, err = panelsOf(b); err != nil {
				return err
			}
		}
		// API 1.116: a video model's references are planned with the takes they send (its add-on, Turbo Ref, and the
		// peak follow them; a frame still to make is left out), and the run's own refusal is the block's reason
		var pics magicPics
		if b.Kind == "video" {
			var refused *network.APIError
			if err := s.magicRefs(ctx, tx, ownerID, boardID, d, b, w, &pics, false); errors.As(err, &refused) && refused.Code == 422 {
				pb.Reason = &refused.Message // API 1.120: a voice with no clip, a line with no take: the run's own words
				out.Blocks = append(out.Blocks, pb)
				continue
			} else if err != nil {
				pics = magicPics{}
			}
		}
		in := standardInputs(w, pd, pb0, pics, blockVoice(d, pb0), -1)
		_, probe, _, perr := s.probeRun(ctx, tx, caller, &dto.RunRequest{WorkflowID: w.ID, Inputs: in, Host: hostOf(b)})
		var refused *network.APIError
		if len(pics.Refs)+len(pics.Videos)+len(pics.Audios) > 0 && errors.As(perr, &refused) && refused.Code == 422 {
			pb.Reason = &refused.Message
			out.Blocks = append(out.Blocks, pb)
			continue
		}
		kinds = append(kinds, b.Kind)
		anyRun = anyRun || b.Kind != "frame"
		if perr == nil {
			if slots, _, reason := eligible(s.registry, s.registry.Hosts(), probe, time.Now()); reason == "" {
				host := slices.Sorted(maps.Keys(slots))[0]
				pb.Host = &host
				if p := planOf(s.registry, host, probe); p.peak >= 0 {
					gb := float64(p.peak) / 100
					pb.PeakGB = &gb
				}
			}
		}
		count, ok := reqNumber(b.Request, "count")
		if !ok {
			count = 1
		}
		units := blockUnits(pd, b) * min(max(count, 1), 4)
		if b.Kind == "frame" {
			units = blockUnits(pd, b) * float64(panels) // one still per panel
		}
		// API 1.94: the estimate follows the variant: your runs of it there, else the pack's rate, which is its own
		// variant's (another variant with no runs of yours is unknown)
		variant := runVariant(w, b.Request)
		var rate *float64
		if pb.Host != nil {
			// API 1.127: your runs at the block's values of Magic's own defaults (Turbo 4 is not timed by Turbo's)
			same := map[string]any{}
			for path := range w.Standard.Defaults {
				same[path] = in[path]
			}
			if rate, err = recentRate(ctx, tx, ownerID, w.ID, *pb.Host, variant, b.Kind, same); err != nil {
				return err
			}
		}
		switch {
		case rate != nil:
			pb.Source = "yours"
		case w.Standard.Seconds != nil && variant == runVariant(w, nil):
			rate, pb.Source = w.Standard.Seconds, "pack"
		}
		if rate != nil {
			sec := math.Round(*rate*units*10) / 10
			if draft != nil {
				cw, ch := magic.Snap8(d.Target.Width), magic.Snap8(d.Target.Height)
				_, up := upscaleCost(draft.Model, float64(cw*ch)/1e6 > untiledMaxMP, cw, ch, b.Length)
				sec += up * min(max(count, 1), 4)
			}
			pb.Seconds = &sec
			total += sec
			if b.Kind != "frame" {
				runs += sec
			}
			if lane.Seconds != nil {
				*lane.Seconds += sec
			}
		} else {
			known, lane.Seconds = false, nil
			if b.Kind != "frame" {
				unknownRun = true
			}
		}
		if draft != nil {
			pb.Steps = new(2)
		}
		out.Blocks = append(out.Blocks, pb)
	}
	for _, l := range d.Lanes {
		if lane := lanes[l.ID]; lane != nil {
			out.Lanes = append(out.Lanes, *lane)
		}
	}
	if known {
		out.Seconds = &total
	}
	if writes > 0 { // API 1.138: past the free writer slots they wait for one
		free, err := writersFree(ctx, tx, ownerID)
		if err != nil {
			return err
		}
		out.WritersBusy = max(writes-free, 0)
	}
	out.Ask = unknownRun || runs > out.LimitMinutes*60 || (anyRun && out.LimitMinutes == 0)
	out.AskText = askText(kinds, out.Seconds)
	return nil
}

// bigWarnings are an edit's memory warnings (API 1.112): when the canvas's size changed from before to d, each host
// on which a block that is not done, planned at the new size, peaks above the host's memory: `Big for <host>: shots
// may run out of memory.` Never a refusal; none while the registry is starting.
func (s *Service) bigWarnings(ctx context.Context, tx pgx.Tx, caller common.Caller, boardID string, before, d magic.Doc) []string {
	if !s.registry.Ready() || before.Target.Width == d.Target.Width && before.Target.Height == d.Target.Height {
		return nil
	}
	runs, err := boardRuns(ctx, tx, boardID, d)
	if err != nil {
		return nil
	}
	ws, hosts, out := s.registry.Workflows(), s.registry.Hosts(), []string{}
	status := blockStatuses(d, runs)
	for _, b := range d.Blocks {
		if status[b.ID].Status == "done" || slices.Contains(magic.AudioKinds, b.Kind) || isCodeShot(b) || whyNot(ws, d, b) != "" {
			continue
		}
		w, _ := magicModel(ws, b.Kind, b.Request)
		probe := func(doc magic.Doc) (model.Run, bool) {
			_, p, _, err := s.probeRun(ctx, tx, caller, &dto.RunRequest{WorkflowID: w.ID,
				Inputs: standardInputs(w, doc, b, magicPics{}, blockVoice(doc, b), -1), Host: hostOf(b)})
			return p, err == nil
		}
		was, ok1 := probe(before)
		now, ok2 := probe(d)
		if !ok1 || !ok2 {
			continue
		}
		slots, _, reason := eligible(s.registry, hosts, was, time.Now()) // the host it would run on at the old size
		if reason != "" {
			continue
		}
		host := slices.Sorted(maps.Keys(slots))[0]
		budget, _ := budgets(hosts, host)
		text := "Big for " + host + ": shots may run out of memory."
		if p := planOf(s.registry, host, now); p.peak >= 0 && budget >= 0 && p.peak > budget && !slices.Contains(out, text) {
			out = append(out, text)
		}
	}
	return out
}

// PlanMagicDoc plans blocks ids of document d (an edit not stored yet, API 1.87: the Assistant's proposal) on board
// id with the caller's rates; ids that are not blocks of d, or are turned off (an edit that turns one off runs nothing
// there: alpha.9 row 21), are left out.
func (s *Service) PlanMagicDoc(ctx context.Context, caller common.Caller, id string, d magic.Doc, ids []string) (dto.MagicPlan, error) {
	if !s.registry.Ready() {
		return dto.MagicPlan{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicPlan{Blocks: []dto.MagicPlanBlock{}, Lanes: []dto.MagicPlanLane{}, Order: []string{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, false)
		if err != nil {
			return err
		}
		var blocks []*magic.Block
		for _, b := range ids {
			if x := runBlockOf(d, b); x != nil && !d.IsOff(x) && x.Kind != "scene" { // API 1.127: scenes never run
				blocks = append(blocks, x)
			}
		}
		if blocks, err = pickBlocks(d, dto.MagicPick{Blocks: idsOf(blocks)}, nil); err != nil || len(blocks) == 0 {
			return err
		}
		return s.planBlocks(ctx, tx, caller, row.OwnerID, row.ID, d, blocks, &out, nil)
	})
	return out, err
}

// idsOf is blocks' ids.
func idsOf(blocks []*magic.Block) []string {
	out := make([]string, len(blocks))
	for i, b := range blocks {
		out[i] = b.ID
	}
	return out
}

// ------------------------------------------------------------------ settings

// GetMagicSettings is the caller's Magic settings.
func (s *Service) GetMagicSettings(ctx context.Context, caller common.Caller) (dto.MagicSettings, error) {
	var out dto.MagicSettings
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		v, err := askAbove(ctx, tx)
		out.AskAboveGPUMinutes = &v
		return err
	})
	return out, err
}

// PutMagicSettings stores the caller's Magic settings.
func (s *Service) PutMagicSettings(ctx context.Context, caller common.Caller, body *dto.MagicSettings) (dto.MagicSettings, error) {
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO magic_settings (owner_id, ask_above_gpu_minutes) VALUES ($1, $2)
			ON CONFLICT (owner_id) DO UPDATE SET ask_above_gpu_minutes = $2`, caller.ID, *body.AskAboveGPUMinutes)
		return err
	})
	return *body, err
}
