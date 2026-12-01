package studio

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"strings"
	"testing"

	"github.com/helmstudio/helmgo/storage"

	"github.com/helmstudio/studio_service/api/magic"
)

// API 1.128 (plan 57): every layout is a spec the rules take as it is, and its prompt says the grid in rows of simple
// fractions, the count, then each panel by its place.
func TestSheetLayouts(t *testing.T) {
	for kind, layouts := range magic.SheetLayouts {
		for _, l := range layouts {
			s := layoutSpec(l)
			before := fmt.Sprint(s.Boxes)
			if why := magic.NormSpec(s, kind); why != "" || fmt.Sprint(s.Boxes) != before {
				t.Errorf("%s: %q, moved %v", l, why, s.Boxes)
			}
			p := sheetPrompt(nil, &magic.Asset{Kind: kind, Name: "X"}, s, "", "square")
			for _, w := range []string{"split by thin white lines.", fmt.Sprintf("Exactly %s panels, no more. No borders, no labels or letters.", numberWord(len(s.Boxes)))} {
				if !strings.Contains(p, w) {
					t.Errorf("%s: no %q in %s", l, w, p)
				}
			}
			if strings.ContainsAny(p, "%") || strings.Contains(p, "px") || strings.Contains(p, "0.") {
				t.Errorf("%s: numbers in %s", l, p)
			}
		}
	}
	if layoutSpec("nope") != nil {
		t.Fatal("unknown layout")
	}
}

// The grid wording rule, word for word: even rows, uneven widths (the spike's two thirds and one third), uneven heights.
func TestGridWords(t *testing.T) {
	cases := map[string]string{
		"tall": "The sheet is seven panels in two rows, split by thin white lines. The top row has exactly four panels, each " +
			"one quarter of the width. The bottom row has exactly three panels, each one third of the width. The two rows are " +
			"the same height. Exactly seven panels, no more. No borders, no labels or letters. Top row, first panel from the " +
			"left: full body, head to feet, front view, facing the camera.",
		"tiny": "The sheet is four panels in two rows, split by thin white lines. The top row has exactly two panels: a wide " +
			"panel on the left taking two thirds of the width and a narrow panel on the right taking one third of the width. " +
			"The bottom row has exactly two panels, each half of the width. The top row takes two thirds of the height, the " +
			"bottom row one third. Exactly four panels, no more. No borders, no labels or letters. Top row, left panel: full " +
			"body, large in the panel, front three-quarter view.",
		"flying": "The top row is one panel, the full width.",
		"place":  "Bottom row, right panel: seen straight down from above: a clean top-down floor plan of the place in simple lines, no walls or roof sides visible.",
	}
	for l, want := range cases {
		if got := gridWords(layoutSpec(l), ""); !strings.Contains(got, want) {
			t.Errorf("%s:\n got %s\nwant %s", l, got, want)
		}
	}
	one := &magic.SheetSpec{Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.5, H: 1}, {Name: "B", X: 0.5, W: 0.5, H: 1}}}
	if got := gridWords(one, ""); !strings.HasPrefix(got, "The sheet is two panels in one row, split by thin white lines. The row has exactly two panels, each half of the width.") ||
		!strings.Contains(got, "Left panel: a.") {
		t.Fatal(got)
	}
	single := &magic.SheetSpec{Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 1, H: 1}}}
	if got := gridWords(single, ""); !strings.HasPrefix(got, "The sheet is one panel in one row") || !strings.Contains(got, "Exactly one panel, no more.") {
		t.Fatal(got)
	}
	if p := sheetPrompt(nil, &magic.Asset{Kind: "prop", Name: "Cup"}, layoutSpec("prop"), "the handle", "square"); !strings.Contains(p, "its key detail (the handle).") {
		t.Fatal(p)
	}
	held := layoutSpec("prop")
	held.Boxes[5].Pose = "held in a plain hand"
	if p := sheetPrompt(nil, &magic.Asset{Kind: "prop", Name: "Cup"}, held, "", "square"); strings.Contains(p, "No hands.") {
		t.Fatal(p)
	}
}

// A spec is snapped to the fractions and put in reading order; boxes that don't tile, two mains, bad tags or a layout
// of another kind are refused.
func TestNormSpec(t *testing.T) {
	s := &magic.SheetSpec{Layout: "wide", Boxes: []magic.SheetBox{
		{Name: "B", W: 0.34, H: 0.5, X: 0.66, Y: 0.5}, {Name: "A", W: 0.66, H: 0.5, X: 0, Y: 0.5},
		{Name: "Top", W: 1, H: 0.49, X: 0.1, Y: 0}}}
	if why := magic.NormSpec(s, "character"); why != "" {
		t.Fatal(why)
	}
	if s.Boxes[0].Name != "Top" || s.Boxes[0].X != 0 || s.Boxes[0].H != 0.5 || s.Boxes[1].Name != "A" ||
		s.Boxes[1].W != 2.0/3 || s.Boxes[2].X != 2.0/3 || s.Boxes[2].Y != 0.5 || s.Boxes[2].Tags == nil {
		t.Fatal(s.Boxes)
	}
	bad := map[string]*magic.SheetSpec{
		"layout must be one of prop for a prop":          {Layout: "tall", Boxes: []magic.SheetBox{{Name: "A", W: 1, H: 1}}},
		"boxes[0]: w and h are a quarter":                {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.4, H: 1}}},
		"row 1: its boxes fill the width":                {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.5, H: 1}}},
		"the rows fill the height":                       {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 1, H: 0.5}}},
		"row 1: its boxes are one height":                {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.5, H: 1}, {Name: "B", X: 0.5, W: 0.5, H: 0.5}}},
		"one box at most is tagged main":                 {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.5, H: 1, Tags: []string{"main"}}, {Name: "B", X: 0.5, W: 0.5, H: 1, Tags: []string{"main"}}}},
		"boxes[1]: names are 1-40 characters, each once": {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.5, H: 1}, {Name: "a", X: 0.5, W: 0.5, H: 1}}},
		"boxes[0]: tags are lower-case words":            {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 1, H: 1, Tags: []string{"Front"}}}},
		"a sheet has 1-12 boxes":                         {Layout: "prop"},
		"only a character, prop or place has a sheet":    {Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 1, H: 1}}},
	}
	for want, s := range bad {
		kind := "prop"
		if strings.HasPrefix(want, "only") {
			kind = "freeform"
		}
		if why := magic.NormSpec(s, kind); !strings.HasPrefix(why, want) {
			t.Errorf("want %q, got %q", want, why)
		}
	}
}

// The angle pick by tags: old sheets (no spec) cut today's cells (TestSheetCellPick); a drafted box is picked by its
// own word, a plain side view still by Left, a tie is the main box; the face box goes with a character's pick; a
// layout_off sheet sends the whole picture with its boxes named.
func TestSpecPick(t *testing.T) {
	scene := "Scene 2"
	spec := layoutSpec("tall")
	spec.Boxes = append(spec.Boxes[:4], magic.SheetBox{Name: "Running", Tags: []string{"running"}, Pose: "running", Scene: &scene, W: 0.25, H: 0.5},
		magic.SheetBox{Name: "Running, side", Tags: []string{"running", "side"}, W: 0.25, H: 0.5},
		magic.SheetBox{Name: "Face", Tags: []string{"close-up"}, W: 0.25, H: 0.5}, magic.SheetBox{Name: "Climbing", Tags: []string{"climbing"}, W: 0.25, H: 0.5})
	for i := 4; i < 8; i++ {
		spec.Boxes[i].X, spec.Boxes[i].Y = float64(i-4)*0.25, 0.5
	}
	if why := magic.NormSpec(spec, "character"); why != "" {
		t.Fatal(why)
	}
	mara := &magic.Asset{ID: "a1", Kind: "character", Name: "Mara", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"},
		Specs: map[string]*magic.SheetSpec{"m1": spec}}
	d := magic.Doc{Assets: []*magic.Asset{mara}}
	cases := []struct{ action, names string }{
		{"Mara runs for the bus", "Front Running"},
		{"Mara runs past, side view", "Front Running, side"},
		{"Mara waits, side view", "Front Left"},
		{"Mara climbs the fence", "Front Climbing"},
		{"Mara, close-up", "Face"},
		{"Mara waits", "Front"},
		{"Mara climbs, Mara runs", "Front"}, // a tie
	}
	for _, c := range cases {
		b := panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: c.action}, "film")
		var names []string
		for _, x := range sheetCuts(d, b, mara, "m1") {
			names = append(names, x.Name)
		}
		if got := strings.Join(names, " "); got != c.names {
			t.Errorf("%q: got %q want %q", c.action, got, c.names)
		}
	}
	// a pick word inside another asset's name is that name, not a view (it panicked: "running" in "@running-shoes")
	shoes := &magic.Asset{ID: "a9", Kind: "prop", Handle: "running-shoes", Name: "Shoes"}
	d2 := magic.Doc{Assets: []*magic.Asset{mara, shoes}}
	b := panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: "Mara holds @running-shoes high"}, "film")
	if cuts := sheetCuts(d2, b, mara, "m1"); len(cuts) != 1 || cuts[0].Name != "Front" {
		t.Fatal(cuts)
	}
	b = panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: "Mara runs"}, "film")
	if crop, words, name := sheetCell(d, b, mara, "m1", 1); fmt.Sprint(crop) != "map[h:0.5 w:0.25 x:0 y:0.5]" || words != "Mara, running" || name != "Running" {
		t.Fatal(crop, words, name)
	}
	// the found box is the crop
	spec.Found = make([]magic.SheetRect, len(spec.Boxes))
	for i, x := range spec.Boxes {
		spec.Found[i] = magic.SheetRect{X: x.X + 0.01, Y: x.Y + 0.01, W: x.W - 0.02, H: x.H - 0.02}
	}
	if crop, _, _ := sheetCell(d, b, mara, "m1", 1); fmt.Sprint(crop) != "map[h:0.48 w:0.23 x:0.01 y:0.51]" {
		t.Fatal(crop)
	}
	// the main box alone, as before 1.128 (one ref); the face box goes with any other pick
	snake := &magic.Asset{ID: "a2", Kind: "character", Name: "Sss", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Turnaround"},
		Specs: map[string]*magic.SheetSpec{"s1": layoutSpec("serpent")}}
	d.Assets = append(d.Assets, snake)
	b = panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: "Sss waits"}, "film")
	if cuts := sheetCuts(d, b, snake, "s1"); len(cuts) != 1 || cuts[0].Name != "Full length" {
		t.Fatal(cuts)
	}
	b = panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: "Sss, detail"}, "film")
	if cuts := sheetCuts(d, b, snake, "s1"); len(cuts) != 2 || cuts[0].Name != "Head" || cuts[1].Name != "Detail" {
		t.Fatal(cuts)
	}
	// layout off: no cut, the whole sheet described by its boxes
	spec.LayoutOff = true
	if crop, _, _ := sheetCell(d, b, mara, "m1", 0); crop != nil {
		t.Fatal(crop)
	}
	if l := roleLine(packWords(t, "<image{n}>"), d, b, mara, "m1", "<image1>", "", "", 0); !strings.Contains(l, "eight panels (top row Front / Left / Right / Back; bottom row Running / Running, side / Face / Climbing)") {
		t.Fatal(l)
	}
}

// sheetPicture is a w × h light grey sheet whose rows (heights) and each row's columns (widths), as fractions, are
// split by white gutters of g pixels; each panel has a darker figure in its middle. gutters false: no lines.
func sheetPicture(w, h, g int, heights []float64, widths [][]float64, gutters bool) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	bg, white, ink := color.RGBA{232, 232, 228, 255}, color.RGBA{255, 255, 255, 255}, color.RGBA{60, 50, 70, 255}
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, bg)
		}
	}
	y0 := 0.0
	for r, rh := range heights {
		x0 := 0.0
		for _, cw := range widths[r] {
			px, py, pw, ph := int(x0*float64(w)), int(y0*float64(h)), int(cw*float64(w)), int(rh*float64(h))
			for y := py + ph/4; y < py+ph*3/4; y++ { // a figure
				for x := px + pw*2/5; x < px+pw*3/5; x++ {
					img.Set(x, y, ink)
				}
			}
			if gutters && x0 > 0 {
				for y := py; y < py+ph; y++ {
					for x := px - g/2; x < px+g-g/2; x++ {
						img.Set(x, y, white)
					}
				}
			}
			x0 += cw
		}
		if gutters && y0 > 0 {
			for y := int(y0*float64(h)) - g/2; y < int(y0*float64(h))+g-g/2; y++ {
				for x := 0; x < w; x++ {
					img.Set(x, y, white)
				}
			}
		}
		y0 += rh
	}
	return img
}

// darken is img with its light grey background at night (70): white gutters and figures stay.
func darken(img image.Image) image.Image {
	out := img.(*image.RGBA)
	for i := 0; i < len(out.Pix); i += 4 {
		if out.Pix[i] == 232 {
			out.Pix[i], out.Pix[i+1], out.Pix[i+2] = 70, 70, 70
		}
	}
	return out
}

// The edge finder: thin white gutters on a light grey sheet, uneven (two thirds and one third, both ways) and even;
// a sheet drawn in other columns, or with a panel more, is layout off; a sheet with no lines but clear gaps cuts there.
func TestFindPanels(t *testing.T) {
	tiny := layoutSpec("tiny") // rows 2/3 + 1/3; the top row 2/3 | 1/3, the bottom 1/2 | 1/2
	img := sheetPicture(2048, 2048, 8, []float64{2.0 / 3, 1.0 / 3}, [][]float64{{2.0 / 3, 1.0 / 3}, {0.5, 0.5}}, true)
	found, ok := findPanels(img, tiny)
	if !ok || len(found) != 4 {
		t.Fatal(ok, found)
	}
	near := func(a, b float64) bool { return math.Abs(a-b) < 0.005 }
	if !near(found[0].W, 2.0/3) || !near(found[1].X, 2.0/3) || !near(found[2].Y, 2.0/3) || !near(found[3].X, 0.5) ||
		!near(found[2].H, 1.0/3) {
		t.Fatal(found)
	}
	// the model drew halves (or 40 / 60) where two thirds and one third were asked: the right count, cut as drawn
	for _, x := range []float64{0.5, 0.4} {
		found, ok := findPanels(sheetPicture(2048, 2048, 8, []float64{2.0 / 3, 1.0 / 3}, [][]float64{{x, 1 - x}, {0.5, 0.5}}, true), tiny)
		if !ok || !near(found[1].X, x) || !near(found[0].W, x) {
			t.Fatal(x, ok, found)
		}
	}
	// a panel more in the bottom row: off
	if _, ok := findPanels(sheetPicture(2048, 2048, 8, []float64{2.0 / 3, 1.0 / 3}, [][]float64{{2.0 / 3, 1.0 / 3}, {1.0 / 3, 1.0 / 3, 1.0 / 3}}, true), tiny); ok {
		t.Fatal("three panels read as two")
	}
	// today's grid, a gutter a few pixels off where it was asked
	tall := layoutSpec("tall")
	img = sheetPicture(2048, 2048, 6, []float64{0.52, 0.48}, [][]float64{{0.25, 0.25, 0.25, 0.25}, {1.0 / 3, 1.0 / 3, 1.0 / 3}}, true)
	if found, ok := findPanels(img, tall); !ok || !near(found[4].Y, 0.52) || !near(found[5].X, 1.0/3) {
		t.Fatal(ok, found)
	}
	// no lines drawn, but nothing crosses where the rows and panels meet: cut there
	img = sheetPicture(1600, 900, 0, []float64{0.5, 0.5}, [][]float64{{0.5, 0.5}, {0.5, 0.5}}, false)
	if found, ok := findPanels(img, layoutSpec("place")); !ok || !near(found[3].X, 0.5) || !near(found[3].Y, 0.5) {
		t.Fatal(ok, found)
	}
	// a dark sheet (a night scene) with 1 and 2 px gutters off the even pixel grid, read at half size: found
	for _, gw := range []int{1, 2} {
		img := darken(sheetPicture(2050, 2050, gw, []float64{0.5, 0.5}, [][]float64{{0.5, 0.5}, {0.5, 0.5}}, true))
		if found, ok := findPanels(img, layoutSpec("place")); !ok || !near(found[3].X, 0.5) || !near(found[3].Y, 0.5) {
			t.Fatal(gw, ok, found)
		}
	}
	// a floor plan (black walls on white paper, nearly the row's height) beside a real gutter: not a gutter more
	img = sheetPicture(1024, 1024, 6, []float64{0.5, 0.5}, [][]float64{{0.5, 0.5}, {0.5, 0.5}}, true)
	plan := img.(*image.RGBA)
	for y := 515; y < 1024; y++ {
		for x := 515; x < 1024; x++ {
			c := color.RGBA{255, 255, 255, 255}
			if y > 530 && y < 1015 && x > 560 && x < 990 && (x < 564 || x > 986 || y < 534 || y > 1011) {
				c = color.RGBA{20, 20, 20, 255}
			}
			plan.Set(x, y, c)
		}
	}
	if found, ok := findPanels(plan, layoutSpec("place")); !ok || !near(found[3].X, 0.5) {
		t.Fatal(ok, found)
	}
	// no lines, three figures where four quarters were asked: a panel left empty, off
	if _, ok := findPanels(sheetPicture(2048, 1024, 0, []float64{1}, [][]float64{{1.0 / 3, 1.0 / 3, 1.0 / 3}}, false),
		&magic.SheetSpec{Layout: "prop", Boxes: []magic.SheetBox{{Name: "A", W: 0.25, H: 1}, {Name: "B", X: 0.25, W: 0.25, H: 1},
			{Name: "C", X: 0.5, W: 0.25, H: 1}, {Name: "D", X: 0.75, W: 0.25, H: 1}}}); ok {
		t.Fatal("three figures cut as four")
	}
	// a figure across the middle, no lines: off
	img = sheetPicture(1024, 1024, 0, []float64{1}, [][]float64{{1}}, false)
	if _, ok := findPanels(img, layoutSpec("place")); ok {
		t.Fatal("cut through a figure")
	}
}

// sheetFound reads the picture from the store: a match stores the found boxes, a mismatch layout_off, an unreadable
// picture the spec as it is.
func TestSheetFound(t *testing.T) {
	store := storage.NewMemory()
	put := func(key string, img image.Image) {
		var buf bytes.Buffer
		if err := png.Encode(&buf, img); err != nil {
			t.Fatal(err)
		}
		if err := store.Put(context.Background(), key, &buf, int64(buf.Len()), "image/png"); err != nil {
			t.Fatal(err)
		}
	}
	put("u/o/good.png", sheetPicture(1024, 1024, 6, []float64{0.5, 0.5}, [][]float64{{0.5, 0.5}, {0.5, 0.5}}, true))
	put("u/o/off.png", sheetPicture(1024, 1024, 6, []float64{0.5, 0.5}, [][]float64{{1.0 / 3, 1.0 / 3, 1.0 / 3}, {0.5, 0.5}}, true))
	s := layoutSpec("wide")
	sheetFound(context.Background(), store, "u/o/good.png", s)
	if s.LayoutOff || len(s.Found) != 4 {
		t.Fatal(s)
	}
	sheetFound(context.Background(), store, "u/o/off.png", s)
	if !s.LayoutOff || s.Found != nil {
		t.Fatal(s)
	}
	sheetFound(context.Background(), store, "u/o/missing.png", s)
	if s.LayoutOff || s.Found != nil {
		t.Fatal(s)
	}
	// with its spec on the asset: a sheet take only
	d := magic.Doc{Assets: []*magic.Asset{{ID: "a1", Kind: "character", Sheet: []string{"t1"}}}}
	addSpec(d, "a1", "t1", s)
	addSpec(d, "a1", "t9", s)
	if len(d.Assets[0].Specs) != 1 || d.Assets[0].Specs["t1"] != s {
		t.Fatal(d.Assets[0].Specs)
	}
	// a spec of another kind's layout (the kind changed while it was drawn): not kept
	d.Assets[0].Kind, d.Assets[0].Specs = "prop", nil
	addSpec(d, "a1", "t1", s)
	if d.Assets[0].Specs != nil {
		t.Fatal(d.Assets[0].Specs)
	}
}

// Drafted from the context: the layout from the note, a box per pose its scenes ask for (each with its scene), in
// the last row; no scenes: the layout's default.
func TestDraftSpec(t *testing.T) {
	note := "a girl of 10, yellow raincoat"
	mara := &magic.Asset{ID: "a1", Kind: "character", Handle: "mara", Name: "Mara", Note: &note}
	scene := func(heading, text string, refs ...string) *magic.Block {
		r := []any{}
		for _, id := range refs {
			r = append(r, map[string]any{"asset": id})
		}
		return &magic.Block{Kind: "scene", Request: map[string]any{"kind": "scene", "heading": heading, "text": text, "refs": r}}
	}
	d := magic.Doc{Assets: []*magic.Asset{mara}}
	if s := draftSpec(d, mara); fmt.Sprint(s) != fmt.Sprint(layoutSpec("tall")) {
		t.Fatal("no scenes: the default", s)
	}
	d.Blocks = []*magic.Block{
		scene("EXT. BUS STOP - NIGHT", "Mara waits under the shelter.", "a1"),
		scene("EXT. STREET - NIGHT", "The bus pulls away. @mara sees it. She runs after it.", "a1"),
		scene("EXT. FENCE - NIGHT", "Tom sits on the wall. Mara climbs the fence."),
		scene("EXT. ROAD - DAY", "Tom runs."),
	}
	s := draftSpec(d, mara)
	var got []string
	for _, b := range s.Boxes[4:] {
		got = append(got, fmt.Sprintf("%s %v %s", b.Name, b.W, deref(b.Scene)))
	}
	if s.Layout != "tall" || len(s.Boxes) != 8 || strings.Join(got, "; ") != "Running 0.25 Scene 2; Climbing 0.25 Scene 3; Face 0.25 ; Face, right 0.25 " {
		t.Fatal(s.Layout, got)
	}
	horse := &magic.Asset{ID: "a2", Kind: "character", Name: "Bramble", Note: new("a grey horse")}
	if s := draftSpec(d, horse); s.Layout != "wide" || len(s.Boxes) != 4 {
		t.Fatal(s)
	}
	// a person first, whatever else the note names
	for _, n := range []string{"a girl of 10, holding her cat", "a boy with a cricket bat"} {
		if s := draftSpec(magic.Doc{}, &magic.Asset{Kind: "character", Name: "X", Note: new(n)}); s.Layout != "tall" {
			t.Error(n, s.Layout)
		}
	}
	// scenes are numbered in time, as the board shows them
	d.Blocks[0].At, d.Blocks[1].At, d.Blocks[2].At, d.Blocks[3].At = 500, 100, 300, 400
	s = draftSpec(d, mara)
	if deref(s.Boxes[4].Scene) != "Scene 1" || deref(s.Boxes[5].Scene) != "Scene 2" {
		t.Fatal(s.Boxes[4:])
	}
	for _, b := range d.Blocks {
		b.At = 0
	}
	stop := &magic.Asset{ID: "a3", Kind: "place", Name: "Stop"}
	d.Blocks = append(d.Blocks, scene("EXT. BUS STOP - NIGHT", "Rain.", "a3"), scene("EXT. BUS STOP - MORNING", "Sun.", "a3"))
	if s := draftSpec(d, stop); len(s.Boxes) != 5 || s.Boxes[2].Name != "Wide, morning" || deref(s.Boxes[2].Scene) != "Scene 6" || s.Boxes[4].Name != "Plan" {
		t.Fatal(s.Boxes)
	}
	if draftSpec(d, &magic.Asset{Kind: "freeform"}) != nil {
		t.Fatal("freeform")
	}
}

// Real sheets (the spike's Qwen Image 2.1 turnaround, prop and place sheets, 800 px): each cuts on its drawn edges; the
// turnaround's rows meet a little below half, where it was really drawn.
func TestFindPanelsReal(t *testing.T) {
	for file, layout := range map[string]string{"mara-turnaround": "tall", "ticket-sheet": "prop", "stop-sheet": "place"} {
		f, err := os.Open("testdata/sheets/" + file + ".jpg")
		if err != nil {
			t.Fatal(err)
		}
		img, _, err := image.Decode(f)
		f.Close()
		if err != nil {
			t.Fatal(err)
		}
		found, ok := findPanels(img, layoutSpec(layout))
		if !ok {
			t.Errorf("%s: off", file)
			continue
		}
		last := found[len(found)-1] // a prop's and a place's last box starts near the middle both ways
		if !ok || (layout == "tall" && math.Abs(found[4].Y-0.525) > 0.01) ||
			(layout != "tall" && (math.Abs(last.X-0.5) > 0.03 || math.Abs(last.Y-0.5) > 0.03)) {
			t.Errorf("%s: %v %v", file, ok, found)
		}
		// against another kind's grid: off
		if _, ok := findPanels(img, layoutSpec(map[string]string{"tall": "place", "prop": "tall", "place": "tall"}[layout])); ok {
			t.Errorf("%s: cut in another grid", file)
		}
	}
}

// A sheet remade in another grid sends its last sheet cropped to the main box (an edit model copies a reference's
// grid); in the same grid, whole.
func TestRefMain(t *testing.T) {
	w := qwen(t)
	mara := &magic.Asset{ID: "a1", Kind: "character", Name: "Mara", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}}
	in := func(spec *magic.SheetSpec) any {
		inputs := standardInputs(w, magic.Doc{Assets: []*magic.Asset{mara}}, &magic.Block{Kind: "image"},
			magicPics{Refs: []string{"m1"}, RefAssets: []string{""}}, "", -1)
		refMain(w, inputs, mara, "m1", spec)
		return inputs[w.Standard.Fields["refs"]]
	}
	if got := fmt.Sprint(in(layoutSpec("tall"))); strings.Contains(got, "crop") {
		t.Fatal(got)
	}
	if got := fmt.Sprint(in(layoutSpec("wide"))); !strings.Contains(got, "crop:map[h:0.5 w:0.25 x:0 y:0]") {
		t.Fatal(got)
	}
}

// The layouts' defaults are contracts/fixtures/magic/sheet-layouts.json, which the web's copy is checked against too.
func TestSheetLayoutsFixture(t *testing.T) {
	raw, err := os.ReadFile("../../../contracts/fixtures/magic/sheet-layouts.json")
	if err != nil {
		t.Fatal(err)
	}
	var fx struct{ Layouts map[string]*magic.SheetSpec }
	if err := json.Unmarshal(raw, &fx); err != nil {
		t.Fatal(err)
	}
	if len(fx.Layouts) != len(defaultBoxes) {
		t.Fatal(len(fx.Layouts))
	}
	for l, want := range fx.Layouts {
		if got, _ := json.Marshal(layoutSpec(l)); string(got) != string(must(json.Marshal(want))) {
			t.Errorf("%s:\n got %s\nwant %s", l, got, must(json.Marshal(want)))
		}
	}
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}
