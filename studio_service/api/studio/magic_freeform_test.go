package studio

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
)

// Freeform assets (API 1.127, plan 52): Make views draws each picture from its own prompt (else the note), 2K in the
// board's shape, the Look's words as a named view's; no sheet, no prompts on another kind.
func TestFreeformViews(t *testing.T) {
	refusal := func(err error) string {
		var r *network.APIError
		if !errors.As(err, &r) || r.Code != 422 {
			t.Fatalf("not a 422: %v", err)
		}
		return r.Message
	}
	dragon := &magic.Asset{ID: "a1", Kind: "freeform", Handle: "dragon", Name: "Dragon"}
	if _, _, err := assetViews(dragon, &dto.MagicViewsCreate{}); refusal(err) != "Main needs a prompt" {
		t.Fatal(err)
	}
	if _, _, err := assetViews(dragon, &dto.MagicViewsCreate{Views: []string{"Main", "Back"}, Prompts: []string{"a dragon"}}); refusal(err) != "Back needs a prompt" {
		t.Fatal(err)
	}
	if _, _, err := assetViews(dragon, &dto.MagicViewsCreate{Views: []string{"Sheet"}, Prompts: []string{"x"}}); refusal(err) != "A freeform asset has no sheet." {
		t.Fatal(err)
	}
	if _, _, err := assetViews(dragon, &dto.MagicViewsCreate{Prompts: []string{"a", "b"}}); refusal(err) != "prompts are at most one per view" {
		t.Fatal(err)
	}
	if _, _, err := assetViews(&magic.Asset{Kind: "prop"}, &dto.MagicViewsCreate{Prompts: []string{"x"}}); refusal(err) != "prompts are for a freeform asset" {
		t.Fatal(err)
	}
	note := "a small green dragon"
	dragon.Note = &note
	v := &dto.MagicViewsCreate{Views: []string{"Main", "Back"}, Prompts: []string{"A dragon sitting, copper wings"}}
	views, _, err := assetViews(dragon, v)
	if err != nil || !slices.Equal(views, []string{"Main", "Back"}) {
		t.Fatal(views, err)
	}
	if views, _, _ := assetViews(dragon, &dto.MagicViewsCreate{}); !slices.Equal(views, []string{"Main"}) {
		t.Fatal(views)
	}
	d := magic.Doc{Target: magic.Target{Width: 1920, Height: 1080, FPS: 24}, LookBook: &magic.LookBook{Words: "35mm film grain"}}
	bs := viewBlocks(d, dragon, v, views, "", nil)
	if bs[0].Request["prompt"] != "A dragon sitting, copper wings. Style: 35mm film grain." ||
		bs[1].Request["prompt"] != "a small green dragon. Style: 35mm film grain." {
		t.Fatal(bs[0].Request["prompt"], bs[1].Request["prompt"])
	}
	if bs[0].Request["width"] != 2048.0 || bs[0].Request["height"] != 1152.0 || bs[0].Request["look_book"] != false {
		t.Fatal(bs[0].Request)
	}
	w := 512
	if b := viewBlocks(d, dragon, &dto.MagicViewsCreate{Width: &w, Prompts: []string{"x"}}, []string{"Main"}, "", nil)[0]; b.Request["width"] != 512.0 {
		t.Fatal(b.Request)
	}
	// the request's prompts: at most 6, each 1-4000 characters
	for _, p := range [][]string{{""}, {" "}, make([]string, 7)} {
		if why := (&dto.MagicViewsCreate{Revision: 1, Prompts: p}).Validate(); why != "prompts are at most 6, each 1-4000 characters" {
			t.Fatal(p, why)
		}
	}
}

// A freeform asset sends one whole picture (owner 2026-12-01: "only one"): the one named for the view the panel's
// words pick (the angle pick's words and whose they are), else its first; never cropped, its role_view line; it is
// cast when named; the picture sent is the input.
func TestFreeformPick(t *testing.T) {
	dragon := &magic.Asset{ID: "a1", Kind: "freeform", Handle: "dragon", Name: "Dragon",
		Sheet: []string{"main", "back", "close", "rev", "back2", "odd"},
		Views: map[string]string{"main": "Main", "back": "Back view", "close": "Close-up", "rev": "REVERSE angle", "back2": "back", "odd": "Wings spread"}}
	nia := &magic.Asset{ID: "a2", Kind: "character", Handle: "nia", Name: "Nia", Sheet: []string{"n1"}, Views: map[string]string{"n1": "Turnaround"}}
	d := magic.Doc{Assets: []*magic.Asset{dragon, nia}}
	frame := func(prompt, camera, action string) *magic.Block {
		return panelBlock(block("frame", 96, `{"prompt":"`+prompt+`","refs":[{"asset":"a1"},{"asset":"a2"}]}`),
			magic.Panel{ID: "p1", Length: 96, Camera: camera, Action: action}, "film")
	}
	cases := []struct{ prompt, camera, action, take string }{
		{"Night", "", "The dragon sleeps", "main"},
		{"Night", "", "Dragon walks away", "back"},  // "Back view" and "back": the first of a name
		{"Night", "", "@dragon walks away", "back"}, // by handle
		{"Night", "Close, push in", "Dragon roars", "close"},
		{"Night", "Reverse angle", "", "rev"}, // the camera: everyone's
		{"Night", "", "Nia watches Dragon walk away", "back"},
		{"Night", "", "Dragon watches Nia walk away", "main"},     // Nia's words
		{"Night", "Close-up from behind", "Dragon waits", "main"}, // a tie
		{"Night", "", "Dragon, wings spread", "main"},             // a name not in the table: never picked
	}
	for i, c := range cases {
		if got := assetTake(d, frame(c.prompt, c.camera, c.action), dragon); got != c.take {
			t.Errorf("%d: %s", i, got)
		}
	}
	// a block with no panel: its own words; a sheet asset: its first take; none: ""
	if got := assetTake(d, block("video", 96, `{"prompt":"Dragon walks away"}`), dragon); got != "back" {
		t.Error(got)
	}
	if assetTake(d, frame("Night", "", "Nia walks away"), nia) != "n1" || assetTake(d, frame("", "", ""), &magic.Asset{Kind: "freeform"}) != "" {
		t.Error("sheet asset or empty")
	}
	// whole, never cropped; its role_view line
	b := frame("Night", "", "Dragon walks away")
	if crop, _, _ := sheetCell(d, b, dragon, "back", 0); crop != nil {
		t.Fatal(crop)
	}
	w := packWords(t, "<image{n}>")
	if l := roleLine(w, d, b, dragon, "back", "<image1>", "", "", 0); l != w.fill("role_view", "{tag}", "<image1>", "{name}", "Dragon", "{subject}", "", "{layout}", "", "{note}", "") || l == "" {
		t.Fatal(l)
	}
	rows := standardInputs(qwen(t), d, b, magicPics{Refs: []string{"back"}, RefAssets: []string{"a1"}}, "", 1)["encode.refs"].([]any)
	if img := rows[0].(map[string]any)["image"].(map[string]any); img["take_id"] != "back" || img["crop"] != nil {
		t.Fatal(img)
	}
	// cast only when named, like a prop
	if cast := panelCast(d, frame("Night", "", "Nia waits")); len(cast) != 1 || cast[0]["asset"] != "a2" {
		t.Fatal(cast)
	}
	if cast := panelCast(d, frame("Night", "", "Dragon lands")); len(cast) != 1 || cast[0]["asset"] != "a1" {
		t.Fatal(cast)
	}
	// two names of one word list: the first counts ("Back" then "Rear view"; a first picture "Close-up")
	ship := &magic.Asset{ID: "a3", Kind: "freeform", Handle: "ship", Name: "Ship", Sheet: []string{"cu", "b1", "r1", "d1"},
		Views: map[string]string{"cu": "Close-up", "b1": "Back", "r1": "Rear view", "d1": "Detail"}}
	ds := magic.Doc{Assets: []*magic.Asset{ship}}
	shipFrame := func(camera, action string) *magic.Block {
		return panelBlock(block("frame", 96, `{"prompt":"Night","refs":[{"asset":"a3"}]}`),
			magic.Panel{ID: "p1", Length: 96, Camera: camera, Action: action}, "film")
	}
	if got := assetTake(ds, shipFrame("", "Ship, rear view"), ship); got != "b1" {
		t.Error("rear view:", got)
	}
	if got := assetTake(ds, shipFrame("Close", "Ship waits"), ship); got != "cu" {
		t.Error("close:", got)
	}
	// the picture it sends is the input: a new Back picture changes a "walks away" panel only
	away, still := frame("Night", "", "Dragon walks away"), frame("Night", "", "Dragon sleeps")
	h1, h2 := inputsHash(d, away), inputsHash(d, still)
	dragon.Sheet[1] = "back3"
	dragon.Views["back3"] = "Back"
	if inputsHash(d, away) == h1 || inputsHash(d, still) != h2 {
		t.Fatal("the picked picture is not the input")
	}
}

// No voice on a freeform asset (plan 52: "no voice"): asset_add, a voice set, a kind change with a voice.
func TestFreeformNoVoice(t *testing.T) {
	d := magic.Doc{Target: board, Assets: []*magic.Asset{{ID: "a1", Kind: "character", Handle: "nia", Name: "Nia", VoiceID: new("v1")}}}
	for name, raw := range map[string]string{
		"asset_add": `{"op":"asset_add","asset":{"kind":"freeform","handle":"dragon","name":"Dragon","voice_id":"v1"}}`,
		"asset":     `{"op":"asset","id":"a1","set":{"kind":"freeform"}}`,
	} {
		if r := magic.Apply(d, magic.Op{Name: name, Raw: []byte(raw)}); r.Error != "A freeform asset has no voice." {
			t.Error(raw, r.Error)
		}
	}
	raw := `{"op":"asset","id":"a1","set":{"kind":"freeform","voice_id":null}}`
	r := magic.Apply(d, magic.Op{Name: "asset", Raw: []byte(raw)})
	if r.Error != "" || r.Doc.Assets[0].Kind != "freeform" {
		t.Fatal(r.Error)
	}
	raw = `{"op":"asset","id":"a1","set":{"voice_id":"v2"}}`
	if r := magic.Apply(r.Doc, magic.Op{Name: "asset", Raw: []byte(raw)}); r.Error != "A freeform asset has no voice." {
		t.Fatal(r.Error)
	}
	d.Assets[0].Kind = "freeform" // a whole doc (PUT, a new board)
	if why := magic.Check(d); why != "assets[0]: A freeform asset has no voice." {
		t.Fatal(why)
	}
}

// Make again on a freeform picture: the new take goes right before the old one of its name, so it is the one sent.
func TestFreeformRemake(t *testing.T) {
	d := magic.Doc{Assets: []*magic.Asset{{ID: "a1", Kind: "freeform", Sheet: []string{"m1", "b1"},
		Views: map[string]string{"m1": "Main", "b1": "Back"}}}}
	if !addView(d, "a1", "b2", "back", false) || !addView(d, "a1", "m2", "Main", false) || !addView(d, "a1", "s1", "Side", false) {
		t.Fatal("not added")
	}
	if got := strings.Join(d.Assets[0].Sheet, ","); got != "m2,m1,b2,b1,s1" {
		t.Fatal(got)
	}
}
