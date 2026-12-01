package studio

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"github.com/helmstudio/studio_service/api/magic"
)

// Sheet specs (API 1.128, plan 57; contracts/README.md "Magic: sheets"): a sheet's prompt, its description to a model,
// its cuts and the angle pick all read its spec's boxes. A sheet with no spec (every sheet made before 1.128) reads as
// its kind's default, the grid it was drawn in, so old panels cut the same boxes.

// box is a default spec's box: name, tags, pose words, then its row and width (a row's boxes in order).
type box struct {
	name, tags, pose string
	row              int
	w                float64
}

// defaultBoxes are each layout's boxes and its rows' heights. Tall, Prop and Place are the grids sheets had before
// 1.128 (a character's four full-body views over three head close-ups; a prop's four views over its detail and
// scale; a place's 2 × 2).
var defaultBoxes = map[string]struct {
	heights []float64
	boxes   []box
}{
	"tall": {[]float64{0.5, 0.5}, []box{
		{"Front", "front main face", "full body, head to feet, front view, facing the camera", 0, 0.25},
		{"Left", "side", "full body, head to feet, left profile", 0, 0.25},
		{"Right", "side", "full body, head to feet, right profile", 0, 0.25},
		{"Back", "back", "full body, head to feet, back view, seen from behind", 0, 0.25},
		{"Face", "close-up", "head-and-shoulders close-up, facing the camera", 1, 1.0 / 3},
		{"Face, left", "close-up", "head-and-shoulders close-up, head turned three-quarters toward the left edge of the picture", 1, 1.0 / 3},
		{"Face, right", "close-up", "head-and-shoulders close-up, head turned three-quarters toward the right edge of the picture (facing the opposite way to the one before)", 1, 1.0 / 3},
	}},
	"wide": {[]float64{0.5, 0.5}, []box{
		{"Front", "front main face", "full body, front view, facing the camera", 0, 0.5},
		{"Side", "side", "full body, side view, in profile, the whole length from head to tail", 0, 0.5},
		{"Back", "back", "full body, back view, seen from behind", 1, 0.5},
		{"Head", "close-up", "head close-up, facing the camera", 1, 0.5},
	}},
	"flying": {[]float64{2.0 / 3, 1.0 / 3}, []box{
		{"Wings spread", "flying", "full body in flight, wings fully spread, the whole wingspan inside the panel", 0, 1},
		{"Front", "front main face", "full body, front view, wings folded, facing the camera", 1, 1.0 / 3},
		{"Back", "back", "full body, back view, wings folded, seen from behind", 1, 1.0 / 3},
		{"Face", "close-up", "head close-up, facing the camera", 1, 1.0 / 3},
	}},
	"serpent": {[]float64{0.5, 0.5}, []box{
		{"Full length", "main side", "the whole body loosely coiled, head to tail tip, seen from the side", 0, 1},
		{"Head", "close-up face front", "head close-up, facing the camera", 1, 0.5},
		{"Detail", "detail", "a close-up of its scales and markings", 1, 0.5},
	}},
	"tiny": {[]float64{2.0 / 3, 1.0 / 3}, []box{
		{"Body", "front main face", "full body, large in the panel, front three-quarter view", 0, 2.0 / 3},
		{"Scale", "", "full body beside an ordinary coffee mug for scale", 0, 1.0 / 3},
		{"Side", "side", "full body, side view, in profile", 1, 0.5},
		{"Face", "close-up", "head close-up, facing the camera", 1, 0.5},
	}},
	"prop": {[]float64{0.5, 0.5}, []box{
		{"Front", "front main", "front view", 0, 0.25},
		{"Side", "side", "side view", 0, 0.25},
		{"Back", "back", "back view", 0, 0.25},
		{"Top", "top", "top view, seen from above", 0, 0.25},
		{"Close-up", "close-up", "a large close-up of its key detail{detail}", 1, 0.5},
		{"Scale", "", "the object next to a plain grey human silhouette for scale", 1, 0.5},
	}},
	"place": {[]float64{0.5, 0.5}, []box{
		{"Wide", "wide main", "a wide establishing view of the place", 0, 0.5},
		{"Reverse", "reverse", "the reverse angle: the camera turned around 180 degrees, looking back toward where the first view's camera stood, so the far wall of the first view is not seen", 0, 0.5},
		{"Key area", "", "a closer view of its key area{detail}", 1, 0.5},
		{"Plan", "", "seen straight down from above: a clean top-down floor plan of the place in simple lines, no walls or roof sides visible", 1, 0.5},
	}},
}

// kindLayout is each kind's default layout.
var kindLayout = map[string]string{"character": "tall", "prop": "prop", "place": "place"}

// layoutSpec is layout's spec, fresh (nil for none).
func layoutSpec(layout string) *magic.SheetSpec {
	d, ok := defaultBoxes[layout]
	if !ok {
		return nil
	}
	s := &magic.SheetSpec{Layout: layout, Boxes: []magic.SheetBox{}}
	y, x, row := 0.0, 0.0, 0
	for _, b := range d.boxes {
		if b.row != row {
			y, x, row = y+d.heights[row], 0, b.row
		}
		s.Boxes = append(s.Boxes, magic.SheetBox{Name: b.name, Tags: strings.Fields(b.tags), Pose: b.pose, X: x, Y: y,
			W: b.w, H: d.heights[b.row]})
		x += b.w
	}
	return s
}

// sheetSpec is the spec of take, asset a's sheet: its own (stored when drawn), else its kind's default (a sheet made
// before 1.128); nil when take is no sheet of a character, prop or place.
func sheetSpec(a *magic.Asset, take string) *magic.SheetSpec {
	if a.Kind == "freeform" || !isSheet(a.Views[take]) {
		return nil
	}
	if s := a.Specs[take]; s != nil {
		return s
	}
	return layoutSpec(kindLayout[a.Kind])
}

// ------------------------------------------------------------------ the grid in words (plan 57, the grid wording rule)

// fracWords say a fraction of a row's width; heightWords of the sheet's height.
var fracWords = []string{"one quarter", "one third", "half", "two thirds", "three quarters", "the full width"}

func fracWord(f float64) string {
	for i, x := range magic.Fractions {
		if math.Abs(f-x) < 0.01 {
			return fracWords[i]
		}
	}
	return fmt.Sprintf("%.2f", f) // never: specs are snapped
}

var numberWords = []string{"no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"}

func numberWord(n int) string {
	if n < len(numberWords) {
		return numberWords[n]
	}
	return fmt.Sprint(n)
}

// rowNames name a sheet's rows, top to bottom; panelPlaces a row's panels, left to right.
func rowNames(n int) []string {
	return [][]string{nil, {"single"}, {"top", "bottom"}, {"top", "middle", "bottom"},
		{"top", "second", "third", "bottom"}}[min(n, 4)]
}

func panelPlaces(n int) []string {
	return [][]string{nil, {"full-width"}, {"left", "right"}, {"left", "middle", "right"},
		{"first", "second", "third", "fourth"}}[min(n, 4)]
}

// placeOf is where a panel is ("on the left", "second from the left") in a row of n.
func placeOf(i, n int) string {
	p := panelPlaces(n)[i]
	switch {
	case n == 4:
		return p + " from the left"
	case p == "middle":
		return "in the middle"
	}
	return "on the " + p
}

// gridWords are spec s's grid as the model is asked for it, then each panel by its place with its pose words:
// rows, each row's panels as simple fractions, the rows' heights, the count; never pixels, percentages or a guide
// picture (the spike, plan 57). detail is a prop's or place's key part (" (the brass clasp)").
func gridWords(s *magic.SheetSpec, detail string) string {
	rows := s.SheetRows()
	names := rowNames(len(rows))
	n := len(s.Boxes)
	var out []string
	if len(rows) == 1 {
		out = append(out, fmt.Sprintf("The sheet is %s %s in one row, split by thin white lines.", numberWord(n), panels(n)))
	} else {
		out = append(out, fmt.Sprintf("The sheet is %s panels in %s rows, split by thin white lines.", numberWord(n), numberWord(len(rows))))
	}
	for r, row := range rows {
		label := "The " + names[r] + " row"
		if len(rows) == 1 {
			label = "The row"
		}
		k := len(row)
		equal := !slices.ContainsFunc(row, func(i int) bool { return s.Boxes[i].W != s.Boxes[row[0]].W })
		switch {
		case k == 1:
			out = append(out, label+" is one panel, the full width.")
		case equal:
			out = append(out, fmt.Sprintf("%s has exactly %s panels, each %s of the width.", label, numberWord(k), fracWord(s.Boxes[row[0]].W)))
		default:
			var parts []string
			for j, i := range row {
				size := "a panel"
				if w := s.Boxes[i].W; w > 1/float64(k)+0.01 {
					size = "a wide panel"
				} else if w < 1/float64(k)-0.01 {
					size = "a narrow panel"
				}
				parts = append(parts, fmt.Sprintf("%s %s taking %s of the width", size, placeOf(j, k), fracWord(s.Boxes[i].W)))
			}
			out = append(out, fmt.Sprintf("%s has exactly %s panels: %s.", label, numberWord(k), andList(parts)))
		}
	}
	if len(rows) > 1 {
		h0 := s.Boxes[rows[0][0]].H
		if !slices.ContainsFunc(rows, func(row []int) bool { return s.Boxes[row[0]].H != h0 }) {
			out = append(out, fmt.Sprintf("The %s rows are the same height.", numberWord(len(rows))))
		} else {
			var parts []string
			for r, row := range rows {
				h := strings.Replace(fracWord(s.Boxes[row[0]].H), "the full width", "the full height", 1)
				if r == 0 {
					parts = append(parts, fmt.Sprintf("the %s row takes %s of the height", names[r], h))
				} else {
					parts = append(parts, fmt.Sprintf("the %s row %s", names[r], h))
				}
			}
			out = append(out, upperFirst(strings.Join(parts, ", "))+".")
		}
	}
	out = append(out, fmt.Sprintf("Exactly %s %s, no more. No borders, no labels or letters.", numberWord(n), panels(n)))
	for r, row := range rows {
		for j, i := range row {
			b := s.Boxes[i]
			where := upperFirst(names[r]) + " row, " + panelPlaces(len(row))[j] + " panel"
			switch {
			case len(rows) == 1 && len(row) == 1:
				where = "The panel"
			case len(rows) == 1:
				where = upperFirst(panelPlaces(len(row))[j]) + " panel"
			case len(row) == 1:
				where = upperFirst(names[r]) + " row, the full-width panel"
			case len(row) == 4:
				where += " from the left"
			}
			pose := strings.TrimSpace(strings.ReplaceAll(b.Pose, "{detail}", detail))
			if pose == "" {
				pose = strings.ToLower(b.Name)
			}
			out = append(out, where+": "+endSentence(pose))
		}
	}
	return strings.Join(out, " ")
}

func panels(n int) string {
	if n == 1 {
		return "panel"
	}
	return "panels"
}

func upperFirst(s string) string {
	if s == "" {
		return s
	}
	r := []rune(s)
	return strings.ToUpper(string(r[0])) + string(r[1:])
}

// sheetIntro and sheetEnd open and close each kind's sheet prompt (the body wording, plan 57: the natural resting
// pose for its body).
var sheetIntro = map[string]string{
	"character": "A character sheet in one %s image, the same character in every panel.",
	"prop":      "A prop design sheet in one %s image, the same object in every panel.",
	"place":     "A location sheet in one %s image, the same place in every panel.",
}

var sheetEnd = map[string]string{
	"character": "Every full-body panel shows the natural resting pose for its body unless the panel says otherwise (a person in a relaxed A-pose; a four-legged animal on all fours; a bird on its feet with wings folded; a swimmer or floater with no ground line; a snake coiled), with wings, tails, fins and horns uncropped, the same scale in the full-body panels. Plain light grey or white studio background, soft even light, no scenery, no props. The same face, hair, outfit and colours in every panel.",
	"prop":      "Plain light grey or white background, soft even light, no scenery. The same shape, materials and colours in every panel.",
	"place":     "The same place, light, weather and time of day in every panel unless the panel says otherwise, no people.",
}

// shapeWord is a picture's shape in words.
func shapeWord(w, h float64) string {
	switch {
	case w > h*1.05:
		return "wide"
	case h > w*1.05:
		return "tall"
	}
	return "square"
}

// ------------------------------------------------------------------ cuts and the angle pick

// tagWords are the words that pick a box by its tag; a tag not here picks by itself (with -s, -ed, -ing endings).
// main and face never pick: main is the default, face the face kept.
var tagWords = map[string]*regexp.Regexp{
	"front":    cellWords(`front view|from the front|facing the camera|faces the camera`),
	"side":     sideWords,
	"back":     backWords,
	"top":      topWords,
	"close-up": closeWords,
	"reverse":  reverseWords,
	"wide":     cellWords(`wide shot|wide view|establishing shot`),
	"main":     nil,
	"face":     nil,
}

// kindTagWords are a tag's words on one kind's sheet where they differ from tagWords: the words each kind's cell picked
// by before 1.128, so old sheets pick the same box (a prop's back is not "walks away").
var kindTagWords = map[string]map[string]*regexp.Regexp{
	"character": {"close-up": cellWords(`close-up|close up|closeup|head shot|headshot`)},
	"prop":      {"back": cellWords(`from behind|back view|rear view`), "close-up": cellWords(`close-up|close up|closeup|detail shot`)},
}

// tagPick is the words that pick a box tagged t on a kind's sheet (nil: none).
func tagPick(t, kind string) *regexp.Regexp {
	if re, ok := kindTagWords[kind][t]; ok {
		return re
	}
	if re, ok := tagWords[t]; ok {
		return re
	}
	alts := []string{regexp.QuoteMeta(t) + `(?:s|es|ed)?`}
	if stem, ok := strings.CutSuffix(t, "ing"); ok && len(stem) > 1 {
		if n := len(stem); n > 2 && stem[n-1] == stem[n-2] {
			stem = stem[:n-1] // running: run
		}
		alts = append(alts, regexp.QuoteMeta(stem)+`(?:s|es|ed)?`)
		if y, ok := strings.CutSuffix(stem, "y"); ok { // flying: flies
			alts = append(alts, regexp.QuoteMeta(y)+`(?:ies|ied)`)
		}
	}
	return cellWords(strings.Join(alts, "|"))
}

// layoutKind is the kind a layout is for.
func layoutKind(layout string) string {
	for kind, layouts := range magic.SheetLayouts {
		if slices.Contains(layouts, layout) {
			return kind
		}
	}
	return ""
}

// boxWords are the role words of the default boxes, as sheets cut before 1.128 said them; any other box is "<asset>,
// <its name>".
var boxWords = map[string]string{
	"Front": "the front view of {name}", "Back": "the back view of {name}", "Left": "the side view of {name}",
	"Side": "the side view of {name}", "Right": "the right profile of {name}", "Face": "a head close-up of {name}",
	"Head": "a head close-up of {name}", "Top": "the top view of {name}", "Close-up": "a close-up of the detail of {name}",
	"Wide": "the wide view of {name}", "Reverse": "the reverse angle of {name}",
}

// boxCut is spec s's box i as a cut: the found box when the sheet has one, its role words and its picks.
func boxCut(s *magic.SheetSpec, i int) sheetCut {
	b := s.Boxes[i]
	c := sheetCut{X: b.X, Y: b.Y, W: b.W, H: b.H, Name: b.Name, Tags: b.Tags}
	if i < len(s.Found) {
		f := s.Found[i]
		c.X, c.Y, c.W, c.H = f.X, f.Y, f.W, f.H
	}
	c.Words = boxWords[b.Name]
	if c.Words == "" {
		c.Words = "{name}, " + strings.ToLower(b.Name)
	}
	var alts []string
	for _, t := range b.Tags {
		if re := tagPick(t, layoutKind(s.Layout)); re != nil {
			c.Picks = append(c.Picks, re)
			alts = append(alts, re.String())
		}
	}
	if len(alts) > 0 {
		c.Pick = regexp.MustCompile(strings.Join(alts, "|"))
	}
	return c
}

// specCuts are spec s's cuts for the angle pick: the main box first (tagged main, else the first), then each box with
// picking tags whose tags no box before it has; the face box (tagged face, else the main one) last of all, apart.
func specCuts(s *magic.SheetSpec) ([]sheetCut, sheetCut) {
	main := max(slices.IndexFunc(s.Boxes, func(b magic.SheetBox) bool { return slices.Contains(b.Tags, "main") }), 0)
	face := slices.IndexFunc(s.Boxes, func(b magic.SheetBox) bool { return slices.Contains(b.Tags, "face") })
	if face < 0 {
		face = main
	}
	cuts := []sheetCut{boxCut(s, main)}
	var seen []string
	for i := range s.Boxes {
		c := boxCut(s, i)
		key := strings.Join(slices.Sorted(slices.Values(c.Tags)), " ")
		if i == main || c.Pick == nil || slices.Contains(seen, key) {
			continue
		}
		seen = append(seen, key)
		cuts = append(cuts, c)
	}
	return cuts, boxCut(s, face)
}

// sheetDescribed is spec s of asset a's sheet described to a model (the role line of a sheet sent whole): its kind,
// the panel count and each row's box names.
func sheetDescribed(s *magic.SheetSpec, a *magic.Asset) string {
	what := map[string]string{"character": "the turnaround sheet of %s: one character", "prop": "the prop sheet of %s: one object",
		"place": "the location sheet of %s: one place"}[a.Kind]
	rows := s.SheetRows()
	names := rowNames(len(rows))
	var parts []string
	for r, row := range rows {
		var boxes []string
		for _, i := range row {
			boxes = append(boxes, s.Boxes[i].Name)
		}
		label := names[r] + " row "
		if len(rows) == 1 {
			label = ""
		}
		parts = append(parts, label+strings.Join(boxes, " / "))
	}
	return fmt.Sprintf(what, a.Name) + fmt.Sprintf(" shown in %s panels (%s)", numberWord(len(s.Boxes)), strings.Join(parts, "; "))
}
