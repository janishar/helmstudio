package studio

import (
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/registry"
)

// Code shots in Magic (API 1.138, plan 60): the brief, the canvas, the two-part hash and the rules.

func codeDoc() (magic.Doc, *magic.Block) {
	scene := block("scene", 96, `{"heading":"EXT. PIER – DAWN","text":"Ana walks.","refs":[{"asset":"a1"}]}`)
	scene.ID, scene.Lane = "sc1", "script"
	frame := block("frame", 48, `{"panels":[{"id":"p1","length":24,"action":"Fade in","camera":"Static"},{"id":"p2","length":24,"action":"Hold","line":"Hi"}]}`)
	frame.ID, frame.Lane = "f1", "story"
	c := block("video", 48, `{"model":"echo-code","prompt":"A title","code":{"style":"code-styles/cutline","options":{"palette":"Lagoon"},"texts":{"title":"T"}}}`)
	c.ID, c.Lane = "c1", "shots"
	d := magic.Doc{Target: board, Lanes: []*magic.Lane{{ID: "script", Name: "Script", Role: "script"},
		{ID: "story", Name: "Story", Role: "storyboard"}, {ID: "shots", Name: "Shots", Role: "shots"}}, Blocks: []*magic.Block{scene, frame, c},
		Assets:   []*magic.Asset{{ID: "a1", Kind: "character", Handle: "ana", Name: "Ana", Note: new("the keeper")}},
		LookBook: &magic.LookBook{Words: "soft grain", Palette: []magic.Colour{{Hex: "#b7410e", Name: "rust"}}}}
	return d, c
}

func TestCodeBrief(t *testing.T) {
	d, c := codeDoc()
	got := codeBrief(d, c)
	want := "A title\n\nScene: EXT. PIER – DAWN\nAna walks.\n\nBeats:\n0.0–1.0 s: Fade in. Camera: Static.\n" +
		"1.0–2.0 s: Hold. Line: Hi.\n\nCast, props and places:\n- Ana (character): the keeper\n\nLook: soft grain.\nPalette: rust #b7410e."
	if got != want {
		t.Fatalf("%q", got)
	}
	// the cap keeps the prompt whole and cuts the rest
	c.Request["prompt"] = strings.Repeat("p", 7990)
	got = codeBrief(d, c)
	if n := len([]rune(got)); n > codeBriefMax || !strings.HasPrefix(got, strings.Repeat("p", 7990)) {
		t.Fatal(n)
	}
	// no Look with look_book false
	c.Request["prompt"], c.Request["look_book"] = "A title", false
	if strings.Contains(codeBrief(d, c), "Look:") {
		t.Fatal("look sent")
	}
}

func TestCodeCanvas(t *testing.T) {
	d, c := codeDoc()
	if cv := codeCanvasOf(d, c); cv.w != 1280 || cv.h != 720 || cv.fps != 24 || cv.seconds != 2 || cv.why != "" {
		t.Fatalf("%+v", cv)
	}
	// the block's own size over the board's, made even; fps to the nearest (ties up)
	c.Request["width"], c.Request["height"] = 1921.0, 805.0
	d.Target.FPS = 45 // 30 and 60 as near: 60
	c.Length = 90
	if cv := codeCanvasOf(d, c); cv.w != 1920 || cv.h != 804 || cv.fps != 60 || cv.seconds != 2 || cv.why != "" {
		t.Fatalf("%+v", cv)
	}
	c.Length = 89
	if cv := codeCanvasOf(d, c); cv.why != "Under 2 s" {
		t.Fatalf("%+v", cv)
	}
	c.Length, c.Request["width"], c.Request["height"] = 90, 4096.0, 2160.0
	if cv := codeCanvasOf(d, c); cv.why != "Size: 320 to 3840, at most 3840 × 2160" {
		t.Fatalf("%+v", cv)
	}
}

func TestCodeHash(t *testing.T) {
	d, c := codeDoc()
	h := codeHash(d, c)
	write, render, ok := strings.Cut(h, ":")
	if !ok || inputsHash(d, c) != h || !sameInputs(d, c, h) {
		t.Fatal(h)
	}
	// options, texts or length: the render part only
	c.Request["code"].(map[string]any)["options"] = map[string]any{"palette": "Plum"}
	w2, r2, _ := strings.Cut(codeHash(d, c), ":")
	if w2 != write || r2 == render || sameInputs(d, c, h) {
		t.Fatal("options")
	}
	// the prompt, the scene's words or the style: the write part
	c.Request["prompt"] = "Another"
	if w3, _, _ := strings.Cut(codeHash(d, c), ":"); w3 == write {
		t.Fatal("prompt")
	}
	c.Request["prompt"] = "A title"
	d.Blocks[0].Request["text"] = "Ana runs."
	if w3, _, _ := strings.Cut(codeHash(d, c), ":"); w3 == write {
		t.Fatal("scene")
	}
	// the canvas is not an input
	d.Blocks[0].Request["text"] = "Ana walks."
	d.Target.Width = 1920
	if w4, _, _ := strings.Cut(codeHash(d, c), ":"); w4 != write {
		t.Fatal("canvas")
	}
	// another fps refits uneven panels: the beats' seconds move a step, the write part doesn't (shares, not seconds)
	f := d.Blocks[1]
	f.Length, f.Request["panels"] = 48, []any{map[string]any{"id": "p1", "length": 35.0, "action": "Fade in", "camera": "Static"},
		map[string]any{"id": "p2", "length": 13.0, "action": "Hold", "line": "Hi"}}
	before, _, _ := strings.Cut(codeHash(d, c), ":")
	timed := codeBrief(d, c)
	d.Target.FPS, f.Length, f.Request["panels"] = 30, 60, []any{map[string]any{"id": "p1", "length": 43.0, "action": "Fade in", "camera": "Static"},
		map[string]any{"id": "p2", "length": 17.0, "action": "Hold", "line": "Hi"}}
	if after, _, _ := strings.Cut(codeHash(d, c), ":"); after != before || codeBrief(d, c) == timed { // 1.5 s → 1.4 s
		t.Fatal("fps refit wrote again")
	}
	// a missing seed is -1, missing options or texts are {}
	c.Request["code"] = map[string]any{"style": "code-styles/cutline"}
	h = codeHash(d, c)
	c.Request["seed"], c.Request["code"] = -1.0, map[string]any{"style": "code-styles/cutline", "options": map[string]any{}, "texts": map[string]any{}}
	if codeHash(d, c) != h {
		t.Fatal("absent and -1 or {} hash apart")
	}
}

func TestCodeRulesAndSkips(t *testing.T) {
	d, c := codeDoc()
	check := func(req string) string {
		x := block("video", 48, req)
		x.ID, x.Lane, x.At = "x1", "shots", 48
		dd := d.Clone()
		dd.Blocks = append(dd.Blocks, x)
		return magic.Check(dd)
	}
	for req, want := range map[string]string{
		`{"model":"echo-code","count":2}`:                                                                   "blocks[3]: Code shots make one take",
		`{"model":"echo-video","code":{"style":"a/b"}}`:                                                     "blocks[3]: request.code is a Code shot's",
		`{"model":"echo-code","code":{"style":"cutline@1.0.0"}}`:                                            "blocks[3]: request.code.style is <pack>/<name>",
		`{"model":"echo-code","code":{"inputs":{"logo":{}}}}`:                                               "blocks[3]: request.code.inputs.logo is a pick: {asset} or {block, part}",
		`{"model":"echo-code","code":{"sound":"music"}}`:                                                    "blocks[3]: request.code: unknown field sound",
		`{"model":"echo-code","code":{"texts":{"title":[1]}}}`:                                              "blocks[3]: request.code.texts.title must be text up to 2000 characters or up to 200 lines",
		`{"model":"echo-code","code":{"style":"a/b","stills_first":true,"inputs":{"logo":{"asset":"a1"}}}}`: "",
	} {
		if got := check(req); got != want {
			t.Errorf("%s: %q, want %q", req, got, want)
		}
	}
	// Draft, then upscale never applies; why not: no style, no runner
	d.Target.Draft = &magic.Draft{Height: 480, Model: "3b"}
	if draftFor(nil, d, c) != nil {
		t.Fatal("draft")
	}
	if why := whyNot(nil, d, c); why != "No render runner" {
		t.Fatal(why)
	}
	ws := []registry.Workflow{{ID: "echo-code", Title: "Code shot (fake)", Nodes: map[string]registry.Node{"render": {Kind: "echo/code"}}}}
	if why := whyNot(ws, d, c); why != "" {
		t.Fatal(why)
	}
	delete(c.Request["code"].(map[string]any), "style")
	if why := whyNot(ws, d, c); why != "Pick a style" {
		t.Fatal(why)
	}
	if m := codeModel(ws); !m.Code || m.WorkflowID != "echo-code" || m.Greyed["refs"] == "" {
		t.Fatalf("%+v", m)
	}
	if m := codeModel(nil); m.WorkflowID != "code-shot" {
		t.Fatalf("%+v", m)
	}
}

// codeStatus: rerender when only the render part changed, or the canvas.
func TestCodeRerenderStatus(t *testing.T) {
	d, c := codeDoc()
	c.Takes = []string{"t1"}
	bundle := []byte(`{"step":"render","bundle_key":"u/x/code/r/bundle.zip"}`)
	runs := []magicRunRow{{Block: "c1", RunID: "r1", InputsHash: codeHash(d, c), Status: "succeeded", Takes: []string{"t1"},
		Width: new(1280), Height: new(720), FPS: new(24), Code: bundle}}
	if st := blockStatuses(d, runs)["c1"]; st.Status != "done" || st.Rerender != nil {
		t.Fatalf("%+v", st)
	}
	c.Request["code"].(map[string]any)["texts"] = map[string]any{"title": "U"}
	if st := blockStatuses(d, runs)["c1"]; st.Status != "out_of_date" || st.Rerender == nil {
		t.Fatalf("%+v", st)
	}
	c.Request["prompt"] = "Else"
	if st := blockStatuses(d, runs)["c1"]; st.Status != "out_of_date" || st.Rerender != nil {
		t.Fatalf("%+v", st)
	}
	c.Request["prompt"], c.Request["code"].(map[string]any)["texts"] = "A title", map[string]any{"title": "T"}
	d.Target.Width = 1920
	if st := blockStatuses(d, runs)["c1"]; st.Status != "done" || st.MadeAt == nil || st.Rerender == nil {
		t.Fatalf("%+v", st)
	}
	_ = dto.MagicStatus{}
}
