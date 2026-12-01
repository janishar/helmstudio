package studio

import (
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
)

// API 1.127 (plan 51 phase 2): which runs take which parts of the Look, the words at the end of the prompt, the key's
// line, a sheet's Style words (a place's colours too), the switch off, and the inputs hash only when the Look is used.
func TestMagicLookBook(t *testing.T) {
	key := "22222222-2222-4222-8222-222222222222"
	look := &magic.LookBook{Words: "35 mm film, soft grain", Palette: []magic.Colour{{Hex: "#c8642e", Name: "rust"},
		{Hex: "#1d2a3a", Name: "deep navy"}}, Pictures: []string{"11111111-1111-4111-8111-111111111111", key}, Key: &key}
	frame := &magic.Block{ID: "f1", Kind: "frame", Request: map[string]any{"kind": "frame", "prompt": "a bus stop"}}
	sketch := &magic.Block{ID: "f2", Kind: "frame", Request: map[string]any{"kind": "frame", "look": "sketch"}}
	shot := &magic.Block{ID: "s1", Kind: "video", Request: map[string]any{"kind": "video", "prompt": "Mara waits"}}
	framed := &magic.Block{ID: "s2", Kind: "video", Request: map[string]any{"kind": "video",
		"first": map[string]any{"block": "f1", "part": "take"}}}
	voice := &magic.Block{ID: "v1", Kind: "voice", Request: map[string]any{"kind": "voice"}}
	off := &magic.Block{ID: "i1", Kind: "image", Request: map[string]any{"kind": "image", "look_book": false}}
	d := magic.Doc{Target: magic.DefaultTarget, Blocks: []*magic.Block{frame, sketch, shot, framed, voice, off}}
	before := map[string]string{}
	for _, b := range d.Blocks {
		before[b.ID] = inputsHash(d, b)
	}
	d.LookBook = look
	for _, c := range []struct {
		b    *magic.Block
		want [3]bool
	}{{frame, [3]bool{true, true, true}}, {sketch, [3]bool{}}, {shot, [3]bool{true, true, true}},
		{framed, [3]bool{true, true, false}}, {voice, [3]bool{}}, {off, [3]bool{}}} {
		w, p, k := lookParts(d, c.b)
		if [3]bool{w, p, k} != c.want {
			t.Errorf("%s: %v %v %v", c.b.ID, w, p, k)
		}
		// a block the Look reaches turns out of date; one it does not keeps its hash
		if changed := inputsHash(d, c.b) != before[c.b.ID]; changed != (c.want != [3]bool{}) {
			t.Errorf("%s: hash changed %v", c.b.ID, changed)
		}
	}
	if got := magicPrompt(d, shot, packWords(t, "h3"), []string{"", lookMark}); got !=
		"Mara waits. Look: 35 mm film, soft grain. Palette: rust, deep navy. <Subject 1> is the colour, light and "+
			"texture of <Picture 2>, used for those only." { // MiniMax H3 (ref-en): a style-only subject
		t.Fatal(got)
	}
	if got := magicPrompt(d, shot, packWords(t, "<image{n}>"), []string{"", lookMark}); !strings.HasSuffix(got,
		"<image2> is a look reference for colour, light and texture only, not for people or places.") {
		t.Fatal(got)
	}
	if got := magicPrompt(d, sketch, refWords{}, nil); strings.Contains(got, "Look") {
		t.Fatal(got)
	}
	// sheets: the words only (a place: and its colours), never twice
	sd := magic.Doc{Target: magic.DefaultTarget, LookBook: look}
	for kind, colours := range map[string]bool{"character": false, "prop": false, "place": true} {
		a := &magic.Asset{ID: "a1", Handle: "x", Name: "X", Kind: kind}
		b := viewBlocks(sd, a, &dto.MagicViewsCreate{}, sheetViews(kind, nil), "", nil)[0]
		p := magicPrompt(sd, b, refWords{}, nil)
		if !strings.HasPrefix(p, "X. Style: 35 mm film, soft grain. ") || strings.Contains(p, "Palette: rust") != colours ||
			strings.Count(p, "35 mm") != 1 {
			t.Error(kind, p)
		}
		v := viewBlocks(sd, a, &dto.MagicViewsCreate{}, []string{"Front"}, "", nil)[0]
		if p := magicPrompt(sd, v, refWords{}, nil); !strings.HasSuffix(p, "Style: 35 mm film, soft grain.") || strings.Contains(p, "Palette") {
			t.Error(kind, "view", p)
		}
	}
	if p := sheetPrompt(nil, &magic.Asset{Kind: "character", Name: "Mara"}, layoutSpec(kindLayout["character"]), "", "square"); !strings.HasPrefix(p, "Mara. A character") {
		t.Fatal(p)
	}
}

// API 1.127 (plan 51 "Own Look"): a block's own Look replaces the board's on its runs; a scene's reaches the blocks
// under it that have none; false still turns it off; an own Look's change turns only its blocks out of date.
func TestMagicOwnLook(t *testing.T) {
	board := &magic.LookBook{Words: "35 mm film", Palette: []magic.Colour{}, Pictures: []string{}}
	dream := map[string]any{"words": "soft focus, pastel haze", "palette": []any{}, "pictures": []any{}}
	night := map[string]any{"words": "blue night, sodium lamps", "palette": []any{}, "pictures": []any{}}
	scene := &magic.Block{ID: "sc1", Kind: "scene", At: 0, Length: 96, Request: map[string]any{"kind": "scene", "look_book": night}}
	own := &magic.Block{ID: "f1", Kind: "frame", At: 0, Request: map[string]any{"kind": "frame", "prompt": "a dream", "look_book": dream}}
	under := &magic.Block{ID: "s1", Kind: "video", At: 24, Request: map[string]any{"kind": "video", "prompt": "Mara waits"}}
	off := &magic.Block{ID: "s2", Kind: "video", At: 24, Request: map[string]any{"kind": "video", "prompt": "x", "look_book": false}}
	after := &magic.Block{ID: "s3", Kind: "video", At: 120, Request: map[string]any{"kind": "video", "prompt": "Home"}}
	d := magic.Doc{Target: magic.DefaultTarget, LookBook: board, Blocks: []*magic.Block{scene, own, under, off, after}}
	for b, want := range map[*magic.Block]string{own: "A dream. Look: soft focus, pastel haze.",
		under: "Mara waits. Look: blue night, sodium lamps.", off: "x", after: "Home. Look: 35 mm film."} {
		if got := magicPrompt(d, b, refWords{}, nil); got != want {
			t.Errorf("%s: %q", b.ID, got)
		}
	}
	hashes := map[string]string{}
	for _, b := range d.Blocks[1:] {
		hashes[b.ID] = inputsHash(d, b)
	}
	dream["words"] = "a dream in pink"
	for _, b := range d.Blocks[1:] {
		if changed := inputsHash(d, b) != hashes[b.ID]; changed != (b == own) {
			t.Errorf("%s: hash changed %v", b.ID, changed)
		}
	}
	for _, c := range []struct {
		v    any
		want string
	}{{"yes", "request.look_book is true, false or a Look"},
		{map[string]any{"words": "x", "palette": []any{}, "pictures": []any{}, "mood": 1}, "look_book: words, palette, pictures and key only"},
		{map[string]any{"words": "x", "palette": []any{}, "pictures": []any{}, "key": "33333333-3333-4333-8333-333333333333"}, "look_book: Pick the key from its pictures."}} {
		req := map[string]any{"kind": "frame", "look_book": c.v}
		if got := magic.Check(magic.Doc{Target: magic.DefaultTarget, Lanes: []*magic.Lane{{ID: "story", Name: "S", Role: "storyboard"}},
			Blocks: []*magic.Block{{ID: "f1", Kind: "frame", Lane: "story", Length: 24, Name: "F", Request: req}}}); got != "blocks[0]: "+c.want {
			t.Errorf("%v: %q", c.v, got)
		}
	}
	sc := magic.Doc{Target: magic.DefaultTarget, Lanes: []*magic.Lane{{ID: "script", Name: "Script", Role: "script"}},
		Blocks: []*magic.Block{{ID: "sc1", Kind: "scene", Lane: "script", Length: 24, Name: "Scene 1",
			Request: map[string]any{"kind": "scene", "look_book": false}}}}
	if got := magic.Check(sc); got != "blocks[0]: a scene's look_book is a Look" {
		t.Error(got)
	}
	sc.Blocks[0].Request["look_book"] = night
	if got := magic.Check(sc); got != "" {
		t.Error(got)
	}
}
