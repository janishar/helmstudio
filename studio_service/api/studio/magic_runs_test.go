package studio

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/registry"
)

// Plan 39 phase D (API 1.81): the standard request → a run's inputs per pack (each resolves under the run rules),
// the greyed fields, the status derivation, the estimate's units and the ask card's words.

var board = magic.Target{Width: 1280, Height: 720, FPS: 24, SampleRate: 48000}

func block(kind string, length int, request string) *magic.Block {
	var req map[string]any
	if err := json.Unmarshal([]byte(request), &req); err != nil {
		panic(err)
	}
	req["kind"] = kind
	return &magic.Block{ID: "b1", Lane: "l1", Length: length, Kind: kind, Name: "Shot 1", Request: req}
}

// Each pack's standard block fills its params so that the run resolves; what it cannot fill is left out.
func TestStandardInputsPerPack(t *testing.T) {
	take, frame := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	pics := magicPics{First: take, Last: frame, Refs: []string{take}}
	voice := "55555555-5555-4555-8555-555555555555"
	cases := []struct {
		prefix, source, id, kind, request string
		pics                              magicPics
		voice                             string
		want                              string
	}{
		{"qwen-image.", "mac.torch", "qwen-image", "image", `{"prompt":"a title card","width":1920,"height":1080}`, pics, "",
			`canvas.height=1088 canvas.mode=fixed canvas.width=1920 encode.refs=[map[image:map[take_id:` + take +
				`]]] prompt.text=a title card seed.seed=42`},
		// a still with no size of its own: the board's shape at 1K (1280 × 720 → 1024 × 576), not its video size
		{"minimax-h3-image.", "mac.torch", "minimax-h3-image", "image", `{"prompt":"wet glass"}`, magicPics{}, "",
			`canvas.height=576 canvas.mode=fixed canvas.width=1024 encode.refs=[] prompt.text=wet glass seed.seed=42`},
		// LTX: 8 s at 24 fps is 193 frames on its 8k + 1 grid; the frames are keyframe rows at 0 s and the last frame
		{"ltx.", "mac.mlx", "ltx-image-to-video", "video", `{"prompt":"rain"}`, pics, "",
			`canvas.height=704 canvas.width=1280 duration.frames=193 keyframes.bypass=false keyframes.images=[map[image:map[take_id:` +
				take + `] seconds:0] map[image:map[take_id:` + frame + `] seconds:8]] prompt.text=rain seed.seed=42`},
		// no frame: LTX's keyframes node is bypassed (text to video)
		// Advanced keeps only the model's own (generate.steps is MiniMax H3's, kept from a switch: dropped)
		{"ltx.", "mac.mlx", "ltx-image-to-video", "video", `{"prompt":"rain","advanced":{"sample1.steps":8,"generate.steps":6}}`, magicPics{}, "",
			`canvas.height=704 canvas.width=1280 duration.frames=193 keyframes.bypass=true prompt.text=rain sample1.steps=8 seed.seed=42`},
		// API 1.94: the variant goes as Advanced model.variant; one this model lacks (Qwen's turbo on LTX) is dropped
		{"qwen-image.", "mac.torch", "qwen-image", "image", `{"prompt":"fox","advanced":{"model.variant":"turbo"}}`, magicPics{}, "",
			`canvas.height=576 canvas.mode=fixed canvas.width=1024 encode.refs=[] model.variant=turbo prompt.text=fox seed.seed=42`},
		{"ltx.", "mac.mlx", "ltx-image-to-video", "video", `{"prompt":"rain","advanced":{"model.variant":"turbo"}}`, magicPics{}, "",
			`canvas.height=704 canvas.width=1280 duration.frames=193 keyframes.bypass=true prompt.text=rain seed.seed=42`},
		{"minimax-h3.", "mac.native", "minimax-h3-image-to-video", "video", `{"prompt":"bus"}`, magicPics{First: take}, "",
			`canvas.height=736 canvas.width=1280 duration.frames=192 first.image=map[take_id:` + take + `] prompt.text=bus seed.seed=42`},
		{"qwen3-tts.", "mac.torch", "qwen3-tts-voice-over", "voice", `{"line":"Tonight I let it go."}`, magicPics{}, voice,
			`prompt.text=Tonight I let it go. seed.seed=42 speak.voice=map[voice_id:` + voice + `]`},
		{"zonos3.", "mac.native", "zonos3-voice-over", "voice", `{"line":"Hi."}`, magicPics{}, voice,
			`prompt.text=Hi. seed.seed=42 speak.voice=map[voice_id:` + voice + `]`},
		// API 1.85, music and sound: 8 s on each length param's grid and bounds (MiniMax's and ACE-Step's least is
		// 10 s); empty lyrics are an instrumental; a key only when the param has it; MiniMax has no key or BPM setting: they go into its style (2026-12-01)
		{"minimax-music3.", "mac.torch", "minimax-music3", "music", `{"prompt":"quiet piano","key":"D minor","bpm":72}`, magicPics{}, "",
			`lm.instrumental=true lm.lyrics= lm.seconds=10 prompt.text=quiet piano BPM: 72. Key: D minor. seed.seed=42`},
		{"ace-step.", "mac.torch", "ace-step-music", "music", `{"prompt":"piano","lyrics":"[verse] la","key":"D minor","bpm":72.4}`, magicPics{}, "",
			`prompt.text=piano seed.seed=42 song.bpm=72 song.instrumental=false song.key=D minor song.lyrics=[verse] la song.seconds=10`},
		{"ace-step.", "mac.torch", "ace-step-music", "music", `{"prompt":"piano","key":"H major"}`, magicPics{}, "",
			`prompt.text=piano seed.seed=42 song.instrumental=true song.lyrics= song.seconds=10`},
		{"stable-audio-3.", "mac.torch", "sa3-sound", "sound", `{"prompt":"rain on a shelter"}`, magicPics{}, "",
			`prompt.text=rain on a shelter seed.seed=42 sound.seconds=8`},
		{"mmaudio.", "mac.torch", "mmaudio-sound", "sound", `{"prompt":"rain"}`, magicPics{}, "",
			`prompt.text=rain seed.seed=42 sound.seconds=8`},
		// echo video has no frames or seed: none is set
		{"", "fake.fake", "echo-video", "video", `{"prompt":"fox"}`, pics, "",
			`canvas.height=576 canvas.width=1024 duration.frames=121 prompt.text=fox`},
	}
	for _, c := range cases {
		w := canonical(t, c.prefix, c.source, c.id)
		if w.Standard == nil || w.Standard.Kind != c.kind {
			t.Fatalf("%s: standard %+v", c.id, w.Standard)
		}
		inputs := standardInputs(w, magic.Doc{Target: board}, block(c.kind, 192, c.request), c.pics, c.voice, 42)
		if got := flat(inputs); got != c.want {
			t.Errorf("%s:\n got %s\nwant %s", c.id, got, c.want)
		}
		if _, detail := resolve(w, inputs); detail != "" {
			t.Errorf("%s: %s", c.id, detail)
		}
	}
}

// A model's required picks are why a block cannot run: MiniMax H3's first frame, a voice model's voice.
func TestWhyNotNeeds(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "minimax-h3.", "mac.native", "minimax-h3-image-to-video"),
		canonical(t, "qwen3-tts.", "mac.torch", "qwen3-tts-voice-over")}
	d := magic.Doc{Target: board}
	shot, line := block("video", 96, `{"prompt":"bus"}`), block("voice", 48, `{"line":"hi"}`)
	line.ID = "b2"
	d.Blocks = []*magic.Block{shot, line}
	if got := whyNot(ws, d, shot); got != "MiniMax H3 needs a first frame" {
		t.Fatal(got)
	}
	if got := whyNot(ws, d, line); got != "Qwen3-TTS needs a voice" {
		t.Fatal(got)
	}
	shot.Request["first"] = map[string]any{"block": "b2"}
	line.Request["voice_id"] = "55555555-5555-4555-8555-555555555555"
	if got := whyNot(ws, d, shot) + whyNot(ws, d, line); got != "" {
		t.Fatal(got)
	}
	shot.Request["first"] = map[string]any{"block": "gone"} // a pick of a block no longer on the board
	if got := whyNot(ws, d, shot); got != "MiniMax H3 needs a first frame" {
		t.Fatal(got)
	}
}

// API 1.116: MiniMax H3 References beside MiniMax H3: its limits from the pack's rows, each greying the other's
// fields; pictures, a video and a sound go to their own rows, an @asset among them reads "Mara <Picture 1>"; a
// reference to a block with no take is why it cannot run.
func TestMagicH3References(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "minimax-h3.", "mac.native", "minimax-h3-image-to-video"),
		canonical(t, "minimax-h3.", "mac.native", "minimax-h3-references")}
	video := magicKinds(ws).Kinds[0]
	if len(video.Models) != 3 || video.Models[0].Name != "MiniMax H3" || video.Models[1].Name != "MiniMax H3 References" ||
		!video.Models[2].Code { // API 1.138: Code, always listed last
		t.Fatal(video.Models)
	}
	plain, refs := video.Models[0], video.Models[1]
	if plain.Refs != nil || plain.Greyed["refs"] != "MiniMax H3 can't take references: pick MiniMax H3 References" {
		t.Fatal(plain.Greyed)
	}
	if refs.Greyed["first"] != "MiniMax H3 References can't go with a first or last frame" || refs.Greyed["last"] == "" ||
		fmt.Sprint(refs.Fields) != "[prompt refs length size seed]" {
		t.Fatal(refs.Fields, refs.Greyed)
	}
	r := refs.Refs
	if r == nil || r.Images != 9 || r.Videos != 3 || r.Audios != 3 || r.Total != 12 || r.MaxS == nil || *r.MaxS != 15 ||
		r.Mentions != (dto.MagicMentions{Image: "<Picture {n}>", Video: "<Video {n}>", Audio: "<Audio {n}>"}) ||
		!r.AudioNeedsPicture || fmt.Sprint(r.NotWith) != "[first last]" || r.AudioPadS == nil || *r.AudioPadS != 2 {
		t.Fatalf("%+v", r)
	}

	pic, vid, aud := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"
	d := magic.Doc{Target: board, Assets: []*magic.Asset{{ID: "a1", Handle: "mara", Name: "Mara", Sheet: []string{pic}}}}
	shot := block("video", 120, `{"prompt":"@mara turns as in <Video 1>","model":"minimax-h3-references"}`)
	pics := magicPics{Refs: []string{pic}, RefAssets: []string{"a1"}, Videos: []string{vid}, Audios: []string{aud}}
	inputs := standardInputs(ws[1], d, shot, pics, "", 42)
	want := `canvas.height=736 canvas.width=1280 duration.frames=124 generate.audios=[map[audio:map[take_id:` + aud +
		`]]] generate.lora=turbo4 generate.refs=[map[image:map[take_id:` + pic + `]]] generate.steps=4 ` +
		`generate.videos=[map[sound:keep video:map[take_id:` + vid + `]]] prompt.text=Mara <Picture 1> turns as in <Video 1> seed.seed=42`
	if got := flat(inputs); got != want {
		t.Fatalf("\n got %s\nwant %s", got, want)
	}
	if _, detail := resolve(ws[1], inputs); detail != "" {
		t.Fatal(detail)
	}

	other := block("video", 120, `{"prompt":"x"}`)
	other.ID, other.Name = "b2", "Shot 3 · looks back"
	shot.Request["refs"] = []any{map[string]any{"block": "b2", "part": "take"}}
	d.Blocks = []*magic.Block{shot, other}
	if got := whyNot(ws, d, shot); got != "Shot 3 has no take to use yet" {
		t.Fatal(got)
	}
	other.Takes = []string{vid}
	if got := whyNot(ws, d, shot); got != "" {
		t.Fatal(got)
	}
}

// API 1.127 (owner 2026-12-01: "make tubo4 as deafult in magic"): an H3 References block runs Turbo 4 at 4 steps,
// shown as Advanced's defaults; an Advanced Turbo gets its 8 steps, Advanced steps alone keep Turbo 4, an Advanced
// no LoRA gets 20; Create's workflow keeps Turbo at 8.
func TestMagicH3ReferencesTurbo4(t *testing.T) {
	w := canonical(t, "minimax-h3.", "mac.native", "minimax-h3-references")
	defaults := map[string]any{}
	for _, p := range advancedParams(w) {
		defaults[p.Path] = p.Param.(registry.Param).Default
	}
	if defaults["generate.lora"] != "turbo4" || defaults["generate.steps"] != 4.0 {
		t.Fatal(defaults)
	}
	if w.Nodes["generate"].Params["lora"] != "turbo" || w.Nodes["generate"].Params["steps"] != 8.0 {
		t.Fatal(w.Nodes["generate"].Params)
	}
	pic := "11111111-1111-4111-8111-111111111111"
	for adv, want := range map[string]string{
		``:                                      "turbo4 4",
		`,"advanced":{"generate.lora":"turbo"}`: "turbo 8",
		`,"advanced":{"generate.steps":6}`:      "turbo4 6",
		`,"advanced":{"generate.lora":"none"}`:  "none 20",
		`,"advanced":{"generate.lora":"turbo","generate.steps":5}`: "turbo 5",
	} {
		shot := block("video", 120, `{"prompt":"x","model":"minimax-h3-references"`+adv+`}`)
		inputs := standardInputs(w, magic.Doc{Target: board}, shot, magicPics{Refs: []string{pic}}, "", 1)
		nodes, detail := resolve(w, inputs)
		if detail != "" {
			t.Fatal(adv, detail)
		}
		if got := fmt.Sprint(nodes["generate"].Params["lora"], " ", nodes["generate"].Params["steps"]); got != want {
			t.Fatalf("%s: got %s, want %s", adv, got, want)
		}
	}
	// a run's inputs (the Assistant's or helm mcp's run_workflow) naming only the LoRA get its steps
	refs := []any{map[string]any{"image": map[string]any{"take_id": pic}}}
	for in, want := range map[string]string{"turbo4": "4", "none": "20"} {
		nodes, detail := resolve(w, map[string]any{"generate.lora": in, "generate.refs": refs})
		if got := fmt.Sprint(nodes["generate"].Params["steps"]); detail != "" || got != want {
			t.Fatal(in, got, detail)
		}
	}
	if nodes, _ := resolve(w, map[string]any{"generate.lora": "turbo4", "generate.steps": 6.0, "generate.refs": refs}); fmt.Sprint(nodes["generate"].Params["steps"]) != "6" {
		t.Fatal(nodes["generate"].Params)
	}
	// no reference: the pack's own refusal, kept
	shot := block("video", 120, `{"prompt":"x","model":"minimax-h3-references"}`)
	nodes, _ := resolve(w, standardInputs(w, magic.Doc{Target: board}, shot, magicPics{}, "", 1))
	if errs := ruleErrors(nodes, w.NodeSchemas); len(errs) == 0 || errs[0] != "generate: Turbo 4 needs references" {
		t.Fatal(errs)
	}
}

func flat(m map[string]any) string {
	var parts []string
	for _, k := range slices.Sorted(maps.Keys(m)) {
		parts = append(parts, fmt.Sprintf("%s=%v", k, m[k]))
	}
	return strings.Join(parts, " ")
}

// GET /magic/kinds: the fake host's models, fastest first, each field it cannot fill greyed with why; Music, Sound
// off; a board frame is served by the image models (API 1.83).
func TestMagicKindsGreying(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "", "fake.fake", "echo-video"), canonical(t, "", "fake.fake", "echo-image-to-video"),
		canonical(t, "", "fake.fake", "echo"), canonical(t, "ltx.", "mac.mlx", "ltx-image-to-video")}
	kinds := magicKinds(ws)
	got := map[string]string{}
	for _, k := range kinds.Kinds {
		var models []string
		for _, m := range k.Models {
			models = append(models, fmt.Sprintf("%s%v%v", m.Name, m.Fields, m.Greyed))
		}
		got[k.Kind] = strings.Join(models, "; ") + "|" + k.Off
	}
	want := map[string]string{
		"video": "Echo keyframes[prompt first last length size]map[refs:Echo keyframes can't take references seed:Echo keyframes can't take a seed]; " +
			"Echo video[prompt length size]map[first:Echo video can't take a first frame last:Echo video can't take a last frame refs:Echo video can't take references seed:Echo video can't take a seed]; " +
			"LTX 2.5[prompt first last length size seed]map[refs:LTX 2.5 can't take references]; " +
			"Code[prompt length size seed]map[first:Code can't take a first frame last:Code can't take a last frame refs:Code can't take references]|",
		"image": "Echo[prompt refs]map[seed:Echo can't take a seed size:Echo can't take a size]|",
		"voice": "|", "music": "|", "sound": "|",
		"frame": "Echo[prompt refs]map[seed:Echo can't take a seed size:Echo can't take a size]|",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s:\n got %s\nwant %s", k, got[k], v)
		}
	}
	// no model asked: a real one before Echo (owner's test run, 2026-12-02: frames fell to Echo, whose host was down);
	// Echo when it is the only one
	if w, why := magicModel(ws, "video", map[string]any{"kind": "video"}); w.ID != "ltx-image-to-video" || why != "" {
		t.Fatal(w.ID, why)
	}
	if w, _ := magicModel(ws[:3], "video", map[string]any{"kind": "video"}); w.Env != "fake" {
		t.Fatal(w.ID)
	}
	// a model's Advanced: the params its fields do not fill, the workflow's own value as the default
	for _, m := range kinds.Kinds[0].Models {
		if m.WorkflowID == "ltx-image-to-video" {
			var paths []string
			for _, p := range m.Advanced {
				paths = append(paths, p.Path)
			}
			if s := strings.Join(paths, " "); !strings.Contains(s, "sample1.steps") || strings.Contains(s, "prompt.text") ||
				strings.Contains(s, "duration.frames") || strings.Contains(s, "keyframes.images") {
				t.Fatal(s)
			}
			if m.Family != "ltx" {
				t.Fatal(m.Family)
			}
		} else if m.Family != "" && !m.Code { // echo has no model node
			t.Fatal(m)
		}
	}
	// API 1.94: a request's variant is its Advanced model.variant when it is one of the param's values, else the
	// workflow's own; echo has none
	ltx := ws[3]
	own, _ := ltx.Nodes["model"].Params["variant"].(string)
	adv := func(v any) map[string]any { return map[string]any{"advanced": map[string]any{"model.variant": v}} }
	if own == "" || runVariant(ltx, nil) != own || runVariant(ltx, adv("dev")) != "dev" ||
		runVariant(ltx, adv("nope")) != own || runVariant(ltx, adv(3)) != own || runVariant(ws[0], adv("dev")) != "" {
		t.Fatal(own, runVariant(ltx, adv("dev")))
	}
}

// The status: running while a run is open, failed with no take after a failed run, done while the shown take's run
// was made from the inputs as they are, out of date once they change; a block's own inputs include what it picks.
func TestBlockStatuses(t *testing.T) {
	t1 := "33333333-3333-4333-8333-333333333333"
	d := magic.Doc{Target: board, Lanes: []*magic.Lane{{ID: "l1", Name: "Shots", Role: "shots"}}}
	a := block("video", 96, `{"prompt":"a"}`)
	b := block("video", 96, `{"prompt":"b","first":{"block":"b1","part":"last"}}`)
	b.ID, b.At = "b2", 96
	d.Blocks = []*magic.Block{a, b}
	runs := []magicRunRow{{Block: "b1", Status: "failed", Error: ptr("out of memory")},
		{Block: "b2", Status: "running", Progress: json.RawMessage(`{"step":3,"of":4}`)}}
	st := blockStatuses(d, runs)
	if st["b1"].Status != "failed" || st["b1"].Error != "out of memory" || st["b2"].Status != "running" || *st["b2"].Progress != 75 {
		t.Fatal(st)
	}
	a.Takes = []string{t1}
	runs = []magicRunRow{{Block: "b1", Status: "succeeded", Takes: []string{t1}, InputsHash: inputsHash(d, a)},
		{Block: "b2", Status: "succeeded", Takes: []string{t1}, InputsHash: inputsHash(d, b)}}
	b.Takes = []string{t1}
	if st := blockStatuses(d, runs); st["b1"].Status != "done" || st["b2"].Status != "done" {
		t.Fatal(st)
	}
	// Shot 1's take changes (a new one pinned): Shot 2, made from its last frame, is out of date; so is a changed prompt
	t2 := "44444444-4444-4444-8444-444444444444"
	a.Takes = append(a.Takes, t2)
	if st := blockStatuses(d, runs); st["b2"].Status != "out_of_date" || st["b1"].Status != "done" {
		t.Fatal(st) // b1 shows t2, made by no board run: done
	}
	a.Takes = a.Takes[:1]
	a.Request["prompt"] = "a, later"
	if st := blockStatuses(d, runs); st["b1"].Status != "out_of_date" || st["b2"].Status != "done" {
		t.Fatal(st)
	}
	if st := blockStatuses(d, nil); st["b1"].Status != "done" { // a take from no board run (placed): done
		t.Fatal(st)
	}
	b.Takes = nil
	if st := blockStatuses(d, nil); st["b2"].Status != "draft" {
		t.Fatal(st)
	}
}

func ptr[T any](v T) *T { return &v }

// The estimate's units and median, and the ask card's line.
func TestEstimateParts(t *testing.T) {
	if u := magicUnits("video", 1280, 720, 8); u != 8 {
		t.Fatal(u)
	}
	if u := magicUnits("image", 1000, 1000, 0); u != 1 {
		t.Fatal(u)
	}
	if m := median([]float64{5, 1, 3, 100}); m != 4 {
		t.Fatal(m)
	}
	d := magic.Doc{Target: board}
	if u := blockUnits(d, block("video", 96, `{"width":640,"height":360}`)); u != 1 {
		t.Fatal(u) // 4 s at a quarter of 720p
	}
	six, forty := 360.0, 40.0
	for _, c := range []struct {
		kinds []string
		s     *float64
		want  string
	}{{[]string{"video", "video", "video"}, &six, "3 shots, about 6 min"}, {[]string{"voice"}, &forty, "1 line, about 40 s"},
		{[]string{"video", "image"}, nil, "2 blocks, time unknown"}} {
		if got := askText(c.kinds, c.s); got != c.want {
			t.Errorf("got %q want %q", got, c.want)
		}
	}
	// a size scaled into the params' bounds keeps its aspect, then sits on their steps
	max, step := 1024.0, 64.0
	p := registry.Param{Min: &step, Max: &max, Step: &step}
	if w, h := fitSize(1920, 1080, p, p); w != 1024 || h != 576 {
		t.Fatal(w, h)
	} // stills at 1K whatever the board's size: a 480p frame is 1024 × 576; views 3:4, 1:1, a place the board's shape
	if w, h := stillSize(854, 480); w != 1024 || h != 576 {
		t.Fatal(w, h)
	}
	sd := magic.Doc{Target: magic.Target{Width: 854, Height: 480, FPS: 24}}
	for kind, want := range map[string][2]float64{"character": {768, 1024}, "prop": {1024, 1024}, "place": {1024, 576}} {
		b := viewBlocks(sd, &magic.Asset{ID: "a1", Handle: "x", Kind: kind}, &dto.MagicViewsCreate{}, []string{"Front"}, "", nil)[0]
		if b.Request["width"] != want[0] || b.Request["height"] != want[1] {
			t.Error(kind, b.Request)
		}
	}
	// API 1.98: the batch's own size and advanced win
	w, h := 640, 960
	adv := map[string]any{"model.variant": "base"}
	b := viewBlocks(sd, &magic.Asset{ID: "a1", Handle: "x", Kind: "prop"}, &dto.MagicViewsCreate{
		Width: &w, Height: &h, Advanced: adv}, []string{"Front"}, "", nil)[0]
	if b.Request["width"] != 640.0 || b.Request["height"] != 960.0 || b.Request["advanced"].(map[string]any)["model.variant"] != "base" {
		t.Error(b.Request)
	}
	ws := []registry.Workflow{{ID: "echo", Env: "fake", Standard: &registry.Standard{Kind: "image", Model: "Echo"}},
		{ID: "qwen", Env: "qwen-image", Standard: &registry.Standard{Kind: "image", Model: "Qwen"}}}
	if viewModel(ws, "") != "qwen" || viewModel(ws, "echo") != "echo" || viewModel(ws[:1], "") != "" {
		t.Fatal("views' model")
	}
}

// API 1.127: a panel's prompt is the sketch sentence (Sketch only), the frame's words, the panel's camera and action,
// then each picture it sends with its role line (a sheet by its layout) and a line pointing at it, once (owner 2026-12-01: a panel
// naming no one drew two of everyone); a pick with no picture that the words don't name is "With"; the board's
// @handles become their names, with their picture's row.
func TestMagicPrompt(t *testing.T) {
	note := "a girl of 10, yellow raincoat"
	d := magic.Doc{Target: board, Assets: []*magic.Asset{
		{ID: "a1", Kind: "character", Handle: "mara", Name: "Mara", Note: &note, Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}},
		{ID: "a2", Kind: "place", Handle: "bus-stop", Name: "Bus stop", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Place sheet"}},
		{ID: "a3", Kind: "prop", Handle: "fox", Name: "Fox", Sheet: []string{"f1"}, Views: map[string]string{"f1": "Front"}}}}
	frame := block("frame", 96, `{"prompt":"Night, rain.","refs":[{"asset":"a1"},{"asset":"a2"},{"asset":"a3"}]}`)
	p := magic.Panel{ID: "p1", Length: 96, Action: "@mara checks the road", Camera: "Wide, low, push in"}
	empty := magic.Panel{ID: "p2", Length: 96, Action: "Rain on the glass"}
	mara := "<image1> is the front view of Mara." // a frame's run sends a sheet's one cell (sheetCell)
	once := func(name, tag string) string {
		return " Exactly one " + name + " from " + tag + " appears, drawn once, in the single view that suits the camera."
	}
	cases := []struct {
		b       *magic.Block
		mention string
		refs    []string
		want    string
	}{
		{panelBlock(frame, p, "film"), "<image{n}>", []string{"a1", "a2"},
			"Night, rain. Wide, low, push in. Mara <image1> checks the road. " + mara + " <image2> is the wide view of Bus stop. A new picture: <image1> and <image2> are reference material only (their look and layout), not the canvas." + once("Mara", "<image1>") +
				" Show one view of Bus stop from <image2>. The result is one single full-frame picture of this moment, a new shot, laid out as one image."},
		{panelBlock(frame, p, "sketch"), "", []string{"a1"},
			"A storyboard sketch: loose pencil lines, black and white. Night, rain. Wide, low, push in. Mara checks the road. " +
				"With Bus stop."}, // a pick with no picture is still named; the fox is not in this panel
		{panelBlock(frame, magic.Panel{ID: "p3", Length: 96, Action: "The fox and Mara wait"}, "film"), "<image{n}>", []string{"a1", "a3"},
			"Night, rain. The fox and Mara wait. With Bus stop. " + mara + " <image2> shows Fox. A new picture: <image1> and <image2> are reference material only (their look and layout), not the canvas." + once("Mara", "<image1>") + once("Fox", "<image2>") + " The result is one single full-frame picture of this moment, a new shot, laid out as one image."},
		{panelBlock(frame, empty, "film"), "", nil, "Night, rain. Rain on the glass. With Bus stop."},
		// MiniMax H3 Image (ref-en): each picture a <Subject N> taken from it, the scene naming it, once in a single pose
		{panelBlock(frame, p, "film"), "<Picture {n}>", []string{"a1", "a2"},
			"<Subject 1> is Mara, taken from <Picture 1>. <Subject 2> is Bus stop, taken from <Picture 2>. Night, rain. Wide, low, " +
				"push in. <Subject 1> checks the road. A new picture; the subjects come from their pictures, which are not the canvas. <Subject 1> appears exactly once, in a single pose. Show one view of <Subject 2>. The result is one single full-frame picture of this moment, a new shot, laid out as one image."},
		{block("video", 96, `{"prompt":"@mara runs, @fox follows"}`), "", nil, "Mara runs, Fox follows"},
	}
	for i, c := range cases {
		if got := magicPrompt(d, c.b, packWords(t, c.mention), c.refs); got != c.want {
			t.Errorf("%d:\n got %s\nwant %s", i, got, c.want)
		}
	}
	// the pictures a panel sends: who it names and the place; a frame run with no panel, every pick
	ids := func(refs []map[string]any) (out []string) {
		for _, r := range refs {
			out = append(out, reqString(r, "asset"))
		}
		return out
	}
	if got := ids(panelCast(d, panelBlock(frame, empty, "film"))); !slices.Equal(got, []string{"a2"}) {
		t.Error("no one named:", got)
	}
	if got := ids(panelCast(d, panelBlock(frame, p, "film"))); !slices.Equal(got, []string{"a1", "a2"}) {
		t.Error("mara:", got)
	}
	if got := ids(panelCast(d, frame)); !slices.Equal(got, []string{"a1", "a2", "a3"}) {
		t.Error("no panel:", got)
	}
}

// API 1.85 (plan 39 phase H): Music and Sound. ACE Music is the default (API 1.170, plan 81 decision 2: MiniMax Music 3
// before), the rest fastest first; MMAudio's two workflows are one model
// whose `video` runs a request with `from`; a sound from a shot needs its take; a block keeps only takes of its kind.
func TestMagicMusicAndSound(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "ace-music.", "mac.mlx", "ace-music"), canonical(t, "ace-step.", "mac.torch", "ace-step-music"),
		canonical(t, "minimax-music3.", "mac.torch", "minimax-music3"), canonical(t, "stable-audio-3.", "mac.torch", "sa3-sound"),
		canonical(t, "mmaudio.", "mac.torch", "mmaudio-video"), canonical(t, "mmaudio.", "mac.torch", "mmaudio-sound")}
	got := map[string]string{}
	for _, k := range magicKinds(ws).Kinds {
		var models []string
		for _, m := range k.Models {
			s := fmt.Sprintf("%s%v%v", m.WorkflowID, m.Fields, m.Greyed)
			if m.Video != nil {
				s += " video " + m.Video.WorkflowID
			}
			models = append(models, s)
		}
		got[k.Kind] = strings.Join(models, "; ")
	}
	want := map[string]string{
		"music": "ace-music[prompt lyrics length key bpm seed]map[]; ace-step-music[prompt lyrics length key bpm seed]map[]; " +
			"minimax-music3[prompt lyrics length key bpm seed]map[]",
		"sound": "sa3-sound[prompt length seed]map[from:Stable Audio 3 Small-SFX can't take a shot's video]; " +
			"mmaudio-sound[from prompt length seed]map[] video mmaudio-video",
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s:\n got %s\nwant %s", k, got[k], v)
		}
	}
	take := "66666666-6666-4666-8666-666666666666"
	shot := block("video", 144, `{"prompt":"a bus"}`)
	shot.ID, shot.Name = "s2", "Shot 2 · bus"
	sound := block("sound", 96, `{"from":"s2"}`)
	d := magic.Doc{Target: board, Blocks: []*magic.Block{shot, sound}}
	if w, why := magicModel(ws, "sound", sound.Request); w.ID != "mmaudio-video" || why != "" {
		t.Fatal(w.ID, why) // no model: the first that takes a video
	}
	if got := whyNot(ws, d, sound); got != "Shot 2 has no take yet" {
		t.Fatal(got)
	}
	shot.Takes = []string{take}
	sound.Request["model"] = "mmaudio-sound"
	if got := whyNot(ws, d, sound); got != "" {
		t.Fatal(got)
	}
	w, _ := magicModel(ws, "sound", sound.Request)
	inputs := standardInputs(w, d, sound, magicPics{}, "", 7)
	if got := flat(inputs); w.ID != "mmaudio-video" || got != "foley.seconds=4 foley.source=map[take_id:"+take+"] prompt.text= seed.seed=7" {
		t.Fatal(w.ID, got)
	}
	if _, detail := resolve(w, inputs); detail != "" {
		t.Fatal(detail)
	}
	// a model named by its video workflow's id, made from a prompt again: the model's prompt workflow runs
	if w, why := magicModel(ws, "sound", map[string]any{"kind": "sound", "model": "mmaudio-video"}); w.ID != "mmaudio-sound" || why != "" {
		t.Fatal(w.ID, why)
	}
	sound.Request["model"] = "sa3-sound"
	if got := whyNot(ws, d, sound); got != "Stable Audio 3 Small-SFX can't take a shot's video" {
		t.Fatal(got)
	}
	sound.Request["from"] = "gone"
	delete(sound.Request, "model")
	if got := whyNot(ws, d, sound); got != "its shot is not on the board" {
		t.Fatal(got)
	}
	// the shot's take is an input: a new take puts the sound out of date
	sound.Request["from"] = "s2"
	before := inputsHash(d, sound)
	shot.Takes = append(shot.Takes, "77777777-7777-4777-8777-777777777777")
	if inputsHash(d, sound) == before {
		t.Fatal("the shot's take is not an input")
	}
	r := magicRunRow{Takes: []string{"a", "v"}, TakeKinds: []string{"audio", "video"}}
	if got := fitTakes(sound, r); fmt.Sprint(got) != "[a]" {
		t.Fatal(got)
	}
	if got := fitTakes(shot, r); fmt.Sprint(got) != "[a v]" {
		t.Fatal(got)
	}
	if got := askText([]string{"music", "music"}, ptr(30.0)); got != "2 cues, about 30 s" {
		t.Fatal(got)
	}
}

// API 1.89: a dialogue runs a line per turn: why it can't, each turn's status (one line changed puts only its turn
// out of date), the block's from its turns', and Run on and Loop are not inputs.
func TestDialogueTurns(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "qwen3-tts.", "mac.torch", "qwen3-tts-voice-over")}
	voice := "55555555-5555-4555-8555-555555555555"
	d := magic.Doc{Target: board, Assets: []*magic.Asset{{ID: "a1", Kind: "character", Handle: "mara", Name: "Mara"},
		{ID: "a2", Kind: "character", Handle: "eli", Name: "Eli", VoiceID: &voice}}}
	b := block("voice", 96, `{"turns":[]}`)
	d.Blocks = []*magic.Block{b}
	for _, c := range []struct{ turns, want string }{
		{`[]`, "A dialogue needs a line"},
		{`[{"speaker":"a2","text":" "}]`, "Line 1 has no words"},
		{`[{"speaker":"a2","text":"Hi."},{"speaker":"gone","text":"Yo."}]`, "Line 2 has no speaker"},
		{`[{"speaker":"a2","text":"Hi."},{"speaker":"a1","text":"Yo."}]`, "Line 2's @mara has no voice"},
	} {
		var turns []any
		_ = json.Unmarshal([]byte(c.turns), &turns)
		b.Request["turns"] = turns
		if got := whyNot(ws, d, b); got != c.want {
			t.Fatalf("%s: %q", c.turns, got)
		}
	}
	d.Assets[0].VoiceID = &voice
	if got := whyNot(ws, d, b); got != "" {
		t.Fatal(got)
	}
	// the turn's run is the line block: its text, its speaker's voice, one run
	tb := turnBlock(b, 1)
	if tb.Request["line"] != "Yo." || tb.Request["voice"] != "a1" || tb.Request["turns"] != nil || b.Request["line"] != nil {
		t.Fatal(tb.Request)
	}
	if got := flat(standardInputs(ws[0], d, tb, magicPics{}, blockVoice(d, tb), 7)); !strings.Contains(got, "prompt.text=Yo.") ||
		!strings.Contains(got, voice) {
		t.Fatal(got)
	}
	t1, t2 := "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"
	zero, one := 0, 1
	runs := []magicRunRow{{Block: "b1", Turn: &zero, Status: "succeeded", Takes: []string{t1}, InputsHash: inputsHash(d, turnBlock(b, 0))},
		{Block: "b1", Turn: &one, Status: "running", Progress: json.RawMessage(`{"step":1,"of":2}`)}}
	b.Takes = []string{t1}
	st := blockStatuses(d, runs)["b1"]
	if st.Status != "running" || *st.Progress != 50 || len(st.Turns) != 2 || st.Turns[0].Status != "done" ||
		*st.Turns[0].Take != t1 || st.Turns[1].Status != "running" {
		t.Fatal(st)
	}
	runs[1] = magicRunRow{Block: "b1", Turn: &one, Status: "succeeded", Takes: []string{t2}, InputsHash: inputsHash(d, turnBlock(b, 1))}
	b.Takes = []string{t1, t2}
	if st := blockStatuses(d, runs)["b1"]; st.Status != "done" || *st.Turns[1].Take != t2 {
		t.Fatal(st)
	}
	b.Request["turns"].([]any)[1].(map[string]any)["text"] = "Yo, later."
	if st := blockStatuses(d, runs)["b1"]; st.Status != "out_of_date" || st.Turns[0].Status != "done" || st.Turns[1].Status != "out_of_date" {
		t.Fatal(st)
	}
	b.Request["turns"] = append(b.Request["turns"].([]any), map[string]any{"speaker": "a2", "text": "Bye."})
	if st := blockStatuses(d, runs)["b1"]; st.Status != "out_of_date" || st.Turns[2].Status != "draft" {
		t.Fatal(st) // a new line with no take yet: out of date
	}
	// API 1.90: a run's turn follows its line: moved up, then the line before it removed, it keeps its take current,
	// even past a newer run of the turn it was put in for a line now gone
	b.Request["turns"] = []any{map[string]any{"speaker": "a2", "text": "Hi."}, map[string]any{"speaker": "a1", "text": "Yo."}}
	h0, h1 := inputsHash(d, turnBlock(b, 0)), inputsHash(d, turnBlock(b, 1))
	t3 := "66666666-6666-4666-8666-666666666666"
	runs = []magicRunRow{{Block: "b1", Turn: &zero, Status: "succeeded", Takes: []string{t1}, InputsHash: h0},
		{Block: "b1", Turn: &one, Status: "succeeded", Takes: []string{t2}, InputsHash: h1}}
	b.Takes = []string{t1, t2}
	b.Request["turns"] = []any{b.Request["turns"].([]any)[1], b.Request["turns"].([]any)[0]} // Move up
	if st := blockStatuses(d, runs)["b1"]; st.Status != "done" || *st.Turns[0].Take != t2 || *st.Turns[1].Take != t1 {
		t.Fatal(st)
	}
	if runTurn(turnHashes(d, b), runs[0]) != 1 || runTurn(turnHashes(d, b), runs[1]) != 0 {
		t.Fatal("a moved line's runs follow it")
	}
	b.Request["turns"] = []any{map[string]any{"speaker": "a2", "text": "Hi."}, map[string]any{"speaker": "a1", "text": "Yo."}}
	runs = append(runs, magicRunRow{Block: "b1", Turn: &zero, Status: "succeeded", Takes: []string{t3}, InputsHash: h0})
	b.Takes = append(b.Takes, t3)
	b.Request["turns"] = b.Request["turns"].([]any)[1:] // Remove line 1: "Yo." is line 1 now
	if st := blockStatuses(d, runs)["b1"]; st.Status != "done" || len(st.Turns) != 1 || *st.Turns[0].Take != t2 {
		t.Fatal(st)
	}
	b.Request["turns"].([]any)[0].(map[string]any)["text"] = "Yo, later." // changed: its old take, out of date
	if st := blockStatuses(d, runs)["b1"]; st.Status != "out_of_date" || *st.Turns[0].Take != t3 {
		t.Fatal(st) // no run matches now: the newest run of the turn it ran for
	}
	// Run on and Loop change no take
	shot := block("sound", 96, `{"prompt":"rain"}`)
	h := inputsHash(d, shot)
	shot.Request["host"], shot.Request["loop"] = "gcp", true
	if inputsHash(d, shot) != h || *hostOf(shot) != "gcp" {
		t.Fatal("host and loop are inputs")
	}
}

// An asset counts by its first view (the one a pick sends): a new view after it changes nothing; a new first view does;
// a hash kept before (the whole sheet) still matches (owner, 2026-11-28: "Yes, change it").
func TestAssetFirstViewIsTheInput(t *testing.T) {
	d := magic.Doc{Target: board, Assets: []*magic.Asset{{ID: "a1", Kind: "character", Handle: "ink", Name: "Ink",
		Sheet: []string{"11111111-1111-4111-8111-111111111111"}}}}
	b := &magic.Block{ID: "f1", Kind: "frame", Length: 96,
		Request: map[string]any{"kind": "frame", "prompt": "Ink pounces", "refs": []any{map[string]any{"asset": "a1"}}}}
	d.Blocks = []*magic.Block{b}
	kept := inputsHash(d, b)
	d.Assets[0].Sheet = append(d.Assets[0].Sheet, "22222222-2222-4222-8222-222222222222")
	if !sameInputs(d, b, kept) {
		t.Fatal("a second view put the frame out of date")
	}
	// a take made before, over the whole two-view sheet, is still current while that sheet stands
	if legacy := hashInputs(d, b, true); legacy == inputsHash(d, b) || !sameInputs(d, b, legacy) {
		t.Fatal("a hash kept before no longer matches")
	}
	d.Assets[0].Sheet = []string{"33333333-3333-4333-8333-333333333333"}
	if sameInputs(d, b, kept) {
		t.Fatal("a new first view did not put the frame out of date")
	}
}

// The canvas is not an input (API 1.112): a shot made at 24 fps stays done after the board goes to 30 fps (its length
// counted in its run's frames, within one), shows made_at, and is out of date once its length really changes.
func TestCanvasIsNotAnInput(t *testing.T) {
	t1 := "11111111-1111-4111-8111-111111111111"
	d := magic.Doc{Target: magic.Target{Width: 848, Height: 480, FPS: 24, SampleRate: 48000}}
	b := &magic.Block{ID: "s1", Lane: "shots", Kind: "video", Name: "Shot 1", Length: 101, Takes: []string{t1},
		Request: map[string]any{"kind": "video", "prompt": "the pier"}}
	d.Blocks = []*magic.Block{b}
	w, h, fps := 848, 480, 24
	run := magicRunRow{Block: "s1", Status: "succeeded", Takes: []string{t1}, InputsHash: inputsHash(d, b), Width: &w, Height: &h, FPS: &fps}
	if r := magic.Apply(d, magic.Op{Name: "canvas", Raw: []byte(`{"op":"canvas","width":1080,"height":1920,"fps":30}`)}); r.Error != "" {
		t.Fatal(r.Error)
	} else {
		d = r.Doc
	}
	b = d.Blocks[0]
	runs := []magicRunRow{run}
	atCanvas(d, runs)
	st := blockStatuses(d, runs)["s1"]
	if st.Status != "done" || st.MadeAt == nil || *st.MadeAt != (dto.MagicMadeAt{Width: 848, Height: 480, FPS: 24}) {
		t.Fatalf("after the canvas op: %+v", st)
	}
	b.Length += 10
	runs = []magicRunRow{run}
	atCanvas(d, runs)
	if st := blockStatuses(d, runs)["s1"]; st.Status != "out_of_date" {
		t.Fatalf("a longer shot: %+v", st)
	}
	w2, h2, f2 := 1080, 1920, 30
	if madeAt(d, b, []magicRunRow{{Block: "s1", Takes: []string{t1}, Width: &w2, Height: &h2, FPS: &f2}}) != nil {
		t.Fatal("made at the board's canvas")
	}
	// owner 2026-12-14 "why it says 720p": run under a 1280 x 720 canvas, its take made at the board's 1080 x 1920
	w3, h3 := 1280, 720
	if m := madeAt(d, b, []magicRunRow{{Block: "s1", Takes: []string{t1}, Width: &w3, Height: &h3, FPS: &f2,
		TakeW: []int{1080}, TakeH: []int{1920}}}); m != nil {
		t.Fatalf("the take is the board's size: %+v", m)
	}
	if m := madeAt(d, b, []magicRunRow{{Block: "s1", Takes: []string{t1}, Width: &w3, Height: &h3, FPS: &f2,
		TakeW: []int{1280}, TakeH: []int{720}}}); m == nil || m.Width != 1280 {
		t.Fatalf("made at another canvas: %+v", m)
	}
}

// A frame's run sends a sheet as its one cell (owner 2026-12-01: a panel came back as the sheets pasted together): a
// character's front view, a place's wide view; a named view and the Look go whole; a shot sends the whole sheet.
func TestSheetCells(t *testing.T) {
	d := magic.Doc{Target: board, Assets: []*magic.Asset{
		{ID: "a1", Kind: "character", Name: "Mara", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}},
		{ID: "a2", Kind: "place", Name: "Bus stop", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Place sheet"}},
		{ID: "a3", Kind: "prop", Name: "Fox", Sheet: []string{"f1"}, Views: map[string]string{"f1": "Front"}}}}
	pics := magicPics{Refs: []string{"m1", "s1", "f1", "k1"}, RefAssets: []string{"a1", "a2", "a3", lookMark}}
	frame := panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96}, "film")
	rows := standardInputs(qwen(t), d, frame, pics, "", 1)["encode.refs"].([]any)
	crop := func(i int) any { return rows[i].(map[string]any)["image"].(map[string]any)["crop"] }
	if fmt.Sprint(crop(0)) != "map[h:0.5 w:0.25 x:0 y:0]" || fmt.Sprint(crop(1)) != "map[h:0.5 w:0.5 x:0 y:0]" ||
		crop(2) != nil || crop(3) != nil {
		t.Fatal(rows)
	}
	rows = standardInputs(qwen(t), d, block("image", 96, `{"prompt":"Night"}`), pics, "", 1)["encode.refs"].([]any)
	if crop(0) != nil || crop(1) != nil {
		t.Fatal("an image block sends the whole sheet:", rows)
	}
}

// The cell is picked from the panel's own words (owner 2026-12-01: "yes build the angle pick from panel words"): the
// crop and the role line pick the same cell; a tie or nothing found is the default.
func TestSheetCellPick(t *testing.T) {
	nia := &magic.Asset{ID: "a1", Kind: "character", Name: "Nia", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}}
	lamp := &magic.Asset{ID: "a2", Kind: "prop", Name: "Lamp", Sheet: []string{"l1"}, Views: map[string]string{"l1": "Prop sheet"}}
	street := &magic.Asset{ID: "a3", Kind: "place", Name: "Rainy street", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Place sheet"}}
	tom := &magic.Asset{ID: "a4", Kind: "character", Handle: "tom", Name: "Tom", Sheet: []string{"t1"}, Views: map[string]string{"t1": "Turnaround"}}
	bolt := &magic.Asset{ID: "a5", Kind: "character", Name: "Bolt", Sheet: []string{"b1"}, Views: map[string]string{"b1": "Turnaround"}}
	cafe := &magic.Asset{ID: "a6", Kind: "place", Name: "Cafe", Sheet: []string{"c1"}, Views: map[string]string{"c1": "Place sheet"}}
	dad := &magic.Asset{ID: "a7", Kind: "character", Handle: "tom-dad", Name: "Dad", Sheet: []string{"d1"}, Views: map[string]string{"d1": "Turnaround"}}
	d := magic.Doc{Assets: []*magic.Asset{nia, lamp, street, tom, bolt, cafe, dad}}
	const front, back, side = "map[h:0.5 w:0.25 x:0 y:0]", "map[h:0.5 w:0.25 x:0.75 y:0]", "map[h:0.5 w:0.25 x:0.25 y:0]"
	cases := []struct {
		a              *magic.Asset
		prompt, camera string
		action         string
		crop, words    string
	}{
		{nia, "Night", "", "Nia checks the road", "map[h:0.5 w:0.25 x:0 y:0]", "the front view of Nia"},
		{nia, "Night", "Wide, from behind", "Nia waits", "map[h:0.5 w:0.25 x:0.75 y:0]", "the back view of Nia"},
		{nia, "Night", "", "Nia WALKS AWAY down the road", "map[h:0.5 w:0.25 x:0.75 y:0]", "the back view of Nia"},
		{nia, "Nia in profile", "", "", "map[h:0.5 w:0.25 x:0.25 y:0]", "the side view of Nia"},
		{nia, "Night", "Close-up", "rain on her face", "map[h:0.5 w:0.3333333333333333 x:0 y:0.5]", "a head close-up of Nia"},
		{nia, "Night", "Close-up from behind", "", "map[h:0.5 w:0.25 x:0 y:0]", "the front view of Nia"},     // a tie
		{nia, "Night", "", "Nia faces the backstreet", "map[h:0.5 w:0.25 x:0 y:0]", "the front view of Nia"}, // whole words only
		{lamp, "Night", "Overhead shot", "", "map[h:0.5 w:0.25 x:0.75 y:0]", "the top view of Lamp"},
		{lamp, "Night", "Close-up", "", "map[h:0.5 w:0.5 x:0 y:0.5]", "a close-up of the detail of Lamp"},
		{nia, "Night", "Close, push in", "Nia sips tea", "map[h:0.5 w:0.3333333333333333 x:0 y:0.5]", "a head close-up of Nia"},
		{nia, "Night", "Extreme close", "", "map[h:0.5 w:0.3333333333333333 x:0 y:0.5]", "a head close-up of Nia"},
		{nia, "Night", "Wide", "Nia turns to face the bus, about to close the door", "map[h:0.5 w:0.25 x:0 y:0]", "the front view of Nia"},
		{lamp, "Night street, neon, rich detail", "", "light falls from above, a plane passes overhead", "map[h:0.5 w:0.25 x:0 y:0]", "the front view of Lamp"},
		{lamp, "Night", "Close, static", "", "map[h:0.5 w:0.5 x:0 y:0.5]", "a close-up of the detail of Lamp"},
		{lamp, "Night", "", "Lamp walks away, a detail shot", "map[h:0.5 w:0.5 x:0 y:0.5]", "a close-up of the detail of Lamp"}, // a prop's back is not "walks away"
		{nia, "Night", "", "Nia waits, a detail shot", front, "the front view of Nia"},                                          // a character's close-up is not "detail shot"
		{street, "Night", "Reverse angle", "", "map[h:0.5 w:0.5 x:0.5 y:0]", "the reverse angle of Rainy street"},
		{street, "Night", "Close-up from behind", "", "map[h:0.5 w:0.5 x:0 y:0]", "the wide view of Rainy street"},
		// owner 2026-12-01: view words are only the asset's they are about; unsure, the front stays
		{nia, "Night", "", "Nia watches Tom walk away", front, "the front view of Nia"},
		{tom, "Night", "", "Nia watches Tom walk away", back, "the back view of Tom"},
		{tom, "Night", "", "Nia watches @tom walk away", back, "the back view of Tom"},
		{nia, "Night", "", "Tom walks away. Nia watches.", front, "the front view of Nia"},
		{tom, "Night", "", "Tom walks away. Nia watches.", back, "the back view of Tom"},
		{nia, "Night", "", "From behind, Nia waits at the door", back, "the back view of Nia"},
		{nia, "Night", "", "Nia, in profile, looks at Bolt", side, "the side view of Nia"},
		{bolt, "Night", "", "Nia, in profile, looks at Bolt", front, "the front view of Bolt"},
		{nia, "Night", "", "Tom smiles, from behind Nia watches", front, "the front view of Nia"}, // "from behind" mid-part: a direction
		{nia, "Night", "", "Nia waits, seen from behind", back, "the back view of Nia"},
		// review 2026-12-01: the nearest name is not always the one walking away
		{nia, "Night", "", "Nia watches him walk away", front, "the front view of Nia"},
		{nia, "Night", "", "Nia watches the stranger walk away", front, "the front view of Nia"},
		{tom, "Night", "", "Nia waves at Tom and walks away", front, "the front view of Tom"},
		{tom, "Night", "", "Nia hands Tom the key and walks away", front, "the front view of Tom"},
		{tom, "Night", "", "Nia waves and Tom walks away", back, "the back view of Tom"},
		{nia, "Night", "", "Nia turns her back to the camera", back, "the back view of Nia"},
		{nia, "Night", "", "Tom, watched by Nia, walks away", front, "the front view of Nia"},
		{tom, "Night", "", "Tom, watched by Nia, walks away", back, "the back view of Tom"},
		{nia, "Night", "", "Nia peeks out from behind the bus", front, "the front view of Nia"},
		{nia, "Night", "", "Nia steps out from behind Tom", front, "the front view of Nia"},
		{tom, "Night", "", "@tom-dad walks away", front, "the front view of Tom"},
		{dad, "Night", "", "@tom-dad walks away", back, "the back view of Dad"},
		{tom, "Night", "", "Nia checks Tom's profile on her phone", front, "the front view of Tom"},
		{tom, "Night", "", "From behind, Nia and Tom wait", front, "the front view of Tom"}, // two: nobody's
		{nia, "From behind", "", "Nia waits", front, "the front view of Nia"},               // another sentence
		{tom, "Night", "Wide, from behind", "Nia waits", back, "the back view of Tom"},      // the camera: everyone's
		{street, "Reverse angle", "", "", "map[h:0.5 w:0.5 x:0.5 y:0]", "the reverse angle of Rainy street"},
		{street, "Night", "", "Nia, reverse angle", "map[h:0.5 w:0.5 x:0 y:0]", "the wide view of Rainy street"},
	}
	w := packWords(t, "<image{n}>")
	for i, c := range cases {
		b := panelBlock(block("frame", 96, `{"prompt":"`+c.prompt+`","refs":[{"asset":"a3"}]}`), magic.Panel{ID: "p1", Length: 96, Camera: c.camera, Action: c.action}, "film")
		take := c.a.Sheet[0]
		crop, words, _ := sheetCell(d, b, c.a, take, 1)
		line := roleLine(w, d, b, c.a, take, "<image1>", "", "", 1)
		if fmt.Sprint(crop) != c.crop || words != c.words || line != "<image1> is "+c.words+"." {
			t.Errorf("%d: %v %q %q", i, crop, words, line)
		}
	}
	// two places: a reverse angle naming neither is neither's
	b := block("frame", 96, `{"prompt":"Reverse angle","refs":[{"asset":"a3"},{"asset":"a6"}]}`)
	if _, words, _ := sheetCell(d, b, street, "s1", 1); words != "the wide view of Rainy street" {
		t.Errorf("two places: %q", words)
	}
}

// A character's back or side view goes with its front, two rows of the same sheet (owner 2026-12-01: "Want both"):
// two crops, two role lines, one once line, the tags those of the rows sent; the extra view drops first.
func TestSheetExtraView(t *testing.T) {
	nia := &magic.Asset{ID: "a1", Kind: "character", Handle: "nia", Name: "Nia", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}}
	street := &magic.Asset{ID: "a2", Kind: "place", Name: "Rainy street", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Place sheet"}}
	d := magic.Doc{Assets: []*magic.Asset{nia, street}}
	const front, back, side, close = "map[h:0.5 w:0.25 x:0 y:0]", "map[h:0.5 w:0.25 x:0.75 y:0]", "map[h:0.5 w:0.25 x:0.25 y:0]", "map[h:0.5 w:0.3333333333333333 x:0 y:0.5]"
	frame := func(camera, action string) *magic.Block {
		return panelBlock(block("frame", 96, `{"prompt":"Night","refs":[{"asset":"a2"},{"asset":"a1"}]}`), magic.Panel{ID: "p1", Length: 96, Camera: camera, Action: action}, "film")
	}
	run := func(w registry.Workflow, b *magic.Block, pics magicPics) (magicPics, []string) {
		extraViews(d, b, w, &pics)
		var crops []string
		for _, r := range standardInputs(w, d, b, pics, "", 1)["encode.refs"].([]any) {
			crops = append(crops, fmt.Sprint(r.(map[string]any)["image"].(map[string]any)["crop"]))
		}
		return pics, crops
	}
	base := magicPics{Refs: []string{"s1", "m1", "k1"}, RefAssets: []string{"a2", "a1", lookMark}}
	cases := []struct {
		camera, action string
		crops          []string
		roles          string
	}{
		{"", "Nia walks away", []string{"map[h:0.5 w:0.5 x:0 y:0]", front, back, "<nil>"},
			"<image2> is the front view of Nia. <image3> is the back view of Nia."},
		{"", "Nia in profile", []string{"map[h:0.5 w:0.5 x:0 y:0]", front, side, "<nil>"},
			"<image2> is the front view of Nia. <image3> is the side view of Nia."},
		{"Close-up", "Nia waits", []string{"map[h:0.5 w:0.5 x:0 y:0]", close, "<nil>"}, "<image2> is a head close-up of Nia."},
		{"", "Nia waits", []string{"map[h:0.5 w:0.5 x:0 y:0]", front, "<nil>"}, "<image2> is the front view of Nia."},
	}
	for i, c := range cases {
		b := frame(c.camera, c.action)
		pics, crops := run(qwen(t), b, base)
		if fmt.Sprint(crops) != fmt.Sprint(c.crops) || pics.RefAssets[len(pics.RefAssets)-1] != lookMark {
			t.Errorf("%d: %v %v", i, crops, pics.RefAssets)
		}
		p := magicPrompt(d, b, packWords(t, "<image{n}>"), pics.RefAssets)
		tags, all := "<image2>", "<image1> and <image2>"
		if len(crops) == 4 {
			tags, all = "<image2> and <image3>", "<image1>, <image2> and <image3>"
		}
		if !strings.Contains(p, c.roles) || !strings.Contains(p, "Exactly one Nia from "+tags+" appears") ||
			!strings.Contains(p, all+" are reference material") {
			t.Errorf("%d: %s", i, p)
		}
	}
	// over the max (qwen: 10): the extra view drops, the fronts and the Look stay
	full := magicPics{RefAssets: []string{"a2", "a1"}, Refs: []string{"s1", "m1"}}
	for len(full.Refs) < 9 {
		full.Refs, full.RefAssets = append(full.Refs, "x"), append(full.RefAssets, "")
	}
	full.Refs, full.RefAssets = append(full.Refs, "k1"), append(full.RefAssets, lookMark)
	b := frame("", "Nia walks away")
	if pics, crops := run(qwen(t), b, full); len(crops) != 10 || crops[1] != front || slices.Index(pics.RefAssets, lookMark) != 9 {
		t.Errorf("over max: %v %v", crops, pics.RefAssets)
	} else if p := magicPrompt(d, b, packWords(t, "<image{n}>"), pics.RefAssets); !strings.Contains(p, "<image2> is the front view of Nia.") || strings.Contains(p, "back view") {
		t.Errorf("over max prompt: %s", p)
	}
	// one slot free, two backs: Nia, first, gets her extra view; Tom keeps only his front
	tom := &magic.Asset{ID: "a3", Kind: "character", Handle: "tom", Name: "Tom", Sheet: []string{"m3"}, Views: map[string]string{"m3": "Turnaround"}}
	d2 := magic.Doc{Assets: []*magic.Asset{nia, street, tom}}
	b2 := panelBlock(block("frame", 96, `{"prompt":"Night","refs":[{"asset":"a1"},{"asset":"a3"}]}`), magic.Panel{ID: "p1", Length: 96, Action: "Nia walks away. Tom walks away"}, "film")
	one := magicPics{RefAssets: []string{"a1", "a3"}, Refs: []string{"m1", "m3"}}
	for len(one.Refs) < 8 {
		one.Refs, one.RefAssets = append(one.Refs, "x"), append(one.RefAssets, "")
	}
	one.Refs, one.RefAssets = append(one.Refs, "k1"), append(one.RefAssets, lookMark)
	extraViews(d2, b2, qwen(t), &one)
	if len(one.Refs) != 10 || fmt.Sprint(one.RefAssets[:3]) != "[a1 a1 a3]" || one.RefAssets[9] != lookMark {
		t.Errorf("one slot: %v", one.RefAssets)
	} else if p := magicPrompt(d2, b2, packWords(t, "<image{n}>"), one.RefAssets); !strings.Contains(p, "<image2> is the back view of Nia.") ||
		!strings.Contains(p, "<image3> is the front view of Tom.") || strings.Contains(p, "back view of Tom") {
		t.Errorf("one slot prompt: %s", p)
	}
	// past an image model's max (qwen: 10): the first 10 go, and the prompt names only those
	over := magicPics{}
	for len(over.Refs) < 11 {
		over.Refs, over.RefAssets = append(over.Refs, "x"), append(over.RefAssets, "")
	}
	if fitRefs(b, qwen(t), &over); len(over.Refs) != 10 || len(over.RefAssets) != 10 {
		t.Errorf("fit: %d %d", len(over.Refs), len(over.RefAssets))
	}
	// one line naming both tags: both cells' words in {layout}
	if l := roleLine(packWords(t, "<image{n}>"), d, b, nia, "m1", "<image2> and <image3>", "", "", -1); l != "<image2> and <image3> is the front view of Nia and the back view of Nia." {
		t.Errorf("joined: %s", l)
	}
	// MiniMax H3 Image: both pictures define the one <Subject k>
	pics := base
	extraViews(d, b, canonical(t, "minimax-h3-image.", "mac.torch", "minimax-h3-image"), &pics)
	p := magicPrompt(d, b, packWords(t, "<Picture {n}>"), pics.RefAssets)
	if !strings.Contains(p, "<Subject 2> is Nia, taken from <Picture 2> and <Picture 3>.") || strings.Count(p, "is Nia, taken") != 1 ||
		!strings.Contains(p, "<Subject 2> appears exactly once") || !strings.Contains(p, "<Subject 3> is the colour, light and texture of <Picture 4>") {
		t.Errorf("minimax: %s", p)
	}
}
