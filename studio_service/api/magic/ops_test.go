package magic

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type replayFixture struct {
	Documents map[string]json.RawMessage `json:"documents"`
	Cases     []struct {
		Description string          `json:"description"`
		Document    string          `json:"document"`
		Ops         []Op            `json:"ops"`
		Expect      json.RawMessage `json:"expect"`
	} `json:"cases"`
}

// replay is each case's ops applied in order, all or nothing: the document after the last, or {error, op_index}.
func replay(t *testing.T) (replayFixture, []any) {
	path := filepath.Join("..", "..", "..", "contracts", "fixtures", "magic", "edits.json")
	if p := os.Getenv("MAGIC_FIXTURE"); p != "" { // a draft of the fixture
		path = p
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var fx replayFixture
	if err := json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	var out []any
	for _, c := range fx.Cases {
		doc, err := Parse(fx.Documents[c.Document])
		if err != nil {
			t.Fatalf("%s: %v", c.Description, err)
		}
		var got any = nil
		for i, op := range c.Ops {
			r := Apply(doc, op)
			if r.Error != "" {
				got = map[string]any{"error": r.Error, "op_index": i}
				break
			}
			doc = r.Doc
		}
		if got == nil {
			if why := Check(doc); why != "" {
				t.Errorf("%s: the result breaks a rule: %s", c.Description, why)
			}
			got = doc
		}
		out = append(out, got)
	}
	return fx, out
}

// TestMagicReplay checks every edits.json case against its expect and, with MAGIC_REPLAY_OUT set, writes the results
// for contracts/check.py's replay.
func TestMagicReplay(t *testing.T) {
	fx, out := replay(t)
	for i, c := range fx.Cases {
		got, _ := json.Marshal(out[i])
		if len(c.Expect) > 0 && !sameJSON(got, c.Expect) {
			t.Errorf("%s:\n got %s\nwant %s", c.Description, got, c.Expect)
		}
	}
	if path := os.Getenv("MAGIC_REPLAY_OUT"); path != "" {
		data, _ := json.Marshal(out)
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// TestMagicFadesReplay checks fixtures/magic/edits.fades.json (API 1.106: a sound block's fades, the crossfade kind,
// ducking), kept apart from edits.json until every implementation reads them.
func TestMagicFadesReplay(t *testing.T) {
	t.Setenv("MAGIC_FIXTURE", filepath.Join("..", "..", "..", "contracts", "fixtures", "magic", "edits.fades.json"))
	fx, out := replay(t)
	for i, c := range fx.Cases {
		if got, _ := json.Marshal(out[i]); !sameJSON(got, c.Expect) {
			t.Errorf("%s:\n got %s\nwant %s", c.Description, got, c.Expect)
		}
	}
}

// TestMagicCanvasReplay checks fixtures/magic/edits.canvas.json (API 1.112: the canvas op).
func TestMagicCanvasReplay(t *testing.T) {
	t.Setenv("MAGIC_FIXTURE", filepath.Join("..", "..", "..", "contracts", "fixtures", "magic", "edits.canvas.json"))
	fx, out := replay(t)
	for i, c := range fx.Cases {
		if got, _ := json.Marshal(out[i]); !sameJSON(got, c.Expect) {
			t.Errorf("%s:\n got %s\nwant %s", c.Description, got, c.Expect)
		}
	}
	was := DefaultTarget
	now := Target{Width: 1080, Height: 1920, FPS: 30, SampleRate: 48000}
	if s := CanvasSummary(was, now); s != "Canvas 1280 × 720 · 24 fps → 1080 × 1920 · 30 fps, crop" {
		t.Errorf("summary %q", s)
	}
	was.Fit = new("crop")
	if s := CanvasSummary(DefaultTarget, Target{Width: 1280, Height: 720, FPS: 24, SampleRate: 48000, Fit: new("fit_width")}); s != "Canvas fit: fit width" || CanvasSummary(DefaultTarget, was) != "" {
		t.Errorf("fit summary %q", s)
	}
}

func sameJSON(a, b []byte) bool {
	var x, y any
	_ = json.Unmarshal(a, &x)
	_ = json.Unmarshal(b, &y)
	p, _ := json.Marshal(x)
	q, _ := json.Marshal(y)
	return string(p) == string(q)
}

// TestAssetBounds: asset and asset_add only refuse an empty name, so Check holds MagicAsset's bounds.
func TestAssetBounds(t *testing.T) {
	d := Empty(DefaultTarget)
	r := Apply(d, Op{Name: "asset_add", Raw: json.RawMessage(`{"op":"asset_add","asset":{"id":"a1","kind":"prop","handle":"cup","name":"Cup"}}`)})
	if r.Error != "" || Check(r.Doc) != "" {
		t.Fatalf("add: %q %q", r.Error, Check(r.Doc))
	}
	long := strings.Repeat("x", 81)
	r = Apply(r.Doc, Op{Name: "asset", Raw: json.RawMessage(`{"op":"asset","id":"a1","set":{"name":"` + long + `"}}`)})
	if r.Error != "" || !strings.Contains(Check(r.Doc), "name must be 1-80") {
		t.Fatalf("long name: %q %q", r.Error, Check(r.Doc))
	}
}

// TestMagicClipFitReplay checks fixtures/magic/edits.clipfit.json (API 1.113: a block's own fit and speed, contain on
// the canvas op); a document the board rules refuse is their 422's detail.
func TestMagicClipFitReplay(t *testing.T) { checkedReplay(t, "edits.clipfit.json") }

// TestMagicOffReplay checks fixtures/magic/edits.off.json (API 1.115: a video's mute and level, Turn off on blocks and
// lanes, Detach sound and Put sound back) as edits.clipfit.json is checked.
func TestMagicOffReplay(t *testing.T) { checkedReplay(t, "edits.off.json") }

// checkedReplay replays a fixture's cases op after op, then the board rules (a refusal is their 422's detail).
func checkedReplay(t *testing.T, name string) {
	path := filepath.Join("..", "..", "..", "contracts", "fixtures", "magic", name)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var fx replayFixture
	if err := json.Unmarshal(data, &fx); err != nil {
		t.Fatal(err)
	}
	for _, c := range fx.Cases {
		doc, err := Parse(fx.Documents[c.Document])
		if err != nil {
			t.Fatalf("%s: %v", c.Description, err)
		}
		var got any
		for _, op := range c.Ops {
			if r := Apply(doc, op); r.Error != "" {
				got = map[string]any{"error": r.Error}
				break
			} else {
				doc = r.Doc
			}
		}
		if why := Check(doc); got == nil && why != "" {
			got = map[string]any{"error": why}
		} else if got == nil {
			got = doc
		}
		if raw, _ := json.Marshal(got); !sameJSON(raw, c.Expect) {
			t.Errorf("%s:\n got %s\nwant %s", c.Description, raw, c.Expect)
		}
	}
}

// TestMagicLookReplay checks fixtures/magic/edits.look.json (API 1.127: the Look book op and a block's Look switch)
// as edits.clipfit.json is checked.
func TestMagicLookReplay(t *testing.T) { checkedReplay(t, "edits.look.json") }

// TestLookDescribe: History names the Look (API 1.127), and its pictures are the board's takes.
func TestLookDescribe(t *testing.T) {
	a := Empty(DefaultTarget)
	b := a.Clone()
	b.LookBook = &LookBook{Words: "soft grain", Palette: []Colour{}, Pictures: []string{"11111111-1111-4111-8111-111111111111"}}
	c := b.Clone()
	c.LookBook.Words = "hard light"
	if Describe(a, b) != "Added the Look" || Describe(b, c) != "Changed the Look" || Describe(c, a) != "Removed the Look" ||
		Describe(b, b.Clone()) != "No change" {
		t.Fatal(Describe(a, b), Describe(b, c), Describe(c, a))
	}
	if ids := TakeIDs(b); len(ids) != 1 || ids[0] != b.LookBook.Pictures[0] {
		t.Fatal(ids)
	}
}

// TestMagicSheetsReplay checks fixtures/magic/edits.sheets.json (API 1.128: an asset's next sheet spec, snapped and
// checked, and a sheet take's spec kept while the take is on its sheet) as edits.clipfit.json is checked.
func TestMagicSheetsReplay(t *testing.T) { checkedReplay(t, "edits.sheets.json") }

// TestMagicPanelsReplay checks fixtures/magic/edits.panels.json (API 1.127: a frame's panels after every op, a frame's
// look, a shot's panel set, a panel pick and their refusals) as edits.clipfit.json is checked.
func TestMagicPanelsReplay(t *testing.T) { checkedReplay(t, "edits.panels.json") }

// TestMagicScriptReplay checks fixtures/magic/edits.script.json (API 1.127: the Script lane, scene blocks, a frame under
// a scene starting with its refs, and their refusals) as edits.clipfit.json is checked.
func TestMagicScriptReplay(t *testing.T) { checkedReplay(t, "edits.script.json") }

// TestRequestKindFilled: a block added without request.kind takes the block's kind (the Assistant leaves it out).
func TestRequestKindFilled(t *testing.T) {
	d := Empty(Target{Width: 848, Height: 480, FPS: 24, SampleRate: 48000})
	d.Lanes = []*Lane{{ID: "story", Name: "Storyboard", Role: "storyboard"}}
	r := Apply(d, Op{Name: "add", Raw: json.RawMessage(`{"op":"add","block":{"id":"f1","lane":"story","at":0,"length":48,"kind":"frame","request":{"prompt":"x"}},"mode":"overwrite"}`)})
	if r.Error != "" || Check(r.Doc) != "" {
		t.Fatalf("%q %q", r.Error, Check(r.Doc))
	}
	if k := r.Doc.Blocks[0].Request["kind"]; k != "frame" {
		t.Fatalf("kind %v", k)
	}
}

// KeepPanelTakes: a run's take since base stays under a stale edit; a take the edit changed itself stays the edit's.
func TestKeepPanelTakes(t *testing.T) {
	frame := func(p1, p2 string) Doc {
		b := &Block{ID: "f1", Kind: "frame", Request: map[string]any{}}
		SetPanels(b, []Panel{{ID: "p1", Length: 24, Takes: map[string]string{"film": p1}}, {ID: "p2", Length: 24, Takes: map[string]string{"film": p2}}})
		return Doc{Blocks: []*Block{b}}
	}
	doc := frame("old1", "mine")
	KeepPanelTakes(frame("old1", "old2"), frame("run1", "run2"), doc)
	if ps := Panels(doc.Blocks[0]); ps[0].Takes["film"] != "run1" || ps[1].Takes["film"] != "mine" {
		t.Fatal(ps)
	}
}
