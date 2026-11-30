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
	sketch := &magic.Block{ID: "f2", Kind: "frame", Request: map[string]any{"kind": "frame", "style": "sketch"}}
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
	if got := magicPrompt(d, shot, "<Picture {n}>", []string{"", lookMark}); got !=
		"Mara waits. Look: 35 mm film, soft grain. Palette: rust, deep navy. <Picture 2> is a look reference for "+
			"colour, light and texture only, not for people or places." {
		t.Fatal(got)
	}
	if got := magicPrompt(d, sketch, "", nil); strings.Contains(got, "Look") {
		t.Fatal(got)
	}
	// sheets: the words only (a place: and its colours), never twice
	sd := magic.Doc{Target: magic.DefaultTarget, LookBook: look}
	for kind, colours := range map[string]bool{"character": false, "prop": false, "place": true} {
		a := &magic.Asset{ID: "a1", Handle: "x", Name: "X", Kind: kind}
		b := viewBlocks(sd, a, &dto.MagicViewsCreate{}, sheetViews(kind, nil), "")[0]
		p := magicPrompt(sd, b, "", nil)
		if !strings.HasPrefix(p, "X. Style: 35 mm film, soft grain. ") || strings.Contains(p, "Palette: rust") != colours ||
			strings.Count(p, "35 mm") != 1 {
			t.Error(kind, p)
		}
		v := viewBlocks(sd, a, &dto.MagicViewsCreate{}, []string{"Front"}, "")[0]
		if p := magicPrompt(sd, v, "", nil); !strings.HasSuffix(p, "Style: 35 mm film, soft grain.") || strings.Contains(p, "Palette") {
			t.Error(kind, "view", p)
		}
	}
	if p := sheetPrompt(nil, &magic.Asset{Kind: "character", Name: "Mara"}, ""); !strings.HasPrefix(p, "Mara. A character") {
		t.Fatal(p)
	}
}
