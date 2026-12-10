package magic

import (
	"fmt"
	"math"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Sheet specs (API 1.128, plan 57; contracts/README.md "Magic: sheets"): a sheet is a spec of boxes on one picture,
// in rows that tile it: each box's width a simple fraction of its row (a quarter, a third, a half, two thirds, three
// quarters, the full width), each row's height the same steps, so the prompt can say the grid in words.

// SheetBox is one box of a spec (MagicSheetBox): x, y, w, h are fractions of the picture.
type SheetBox struct {
	Name  string   `json:"name"`
	Tags  []string `json:"tags"`
	Pose  string   `json:"pose"`
	Scene *string  `json:"scene,omitempty"`
	X     float64  `json:"x"`
	Y     float64  `json:"y"`
	W     float64  `json:"w"`
	H     float64  `json:"h"`
}

// SheetRect is a found box (MagicSheetRect): where a box was really drawn.
type SheetRect struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

// SheetSpec is a sheet's spec (MagicSheetSpec): the layout it started from and its boxes; on a sheet take also the
// boxes found on the picture (by box, in order) or layout_off when they did not match, and the detail it was drawn
// with (API 1.163).
type SheetSpec struct {
	Layout    string      `json:"layout"`
	Boxes     []SheetBox  `json:"boxes"`
	Found     []SheetRect `json:"found,omitempty"`
	LayoutOff bool        `json:"layout_off,omitempty"`
	Detail    string      `json:"detail,omitempty"`
}

// SheetLayouts are the layouts a spec starts from, by kind (characters pick one; a prop's and a place's is their own).
var SheetLayouts = map[string][]string{
	"character": {"tall", "wide", "flying", "serpent", "tiny"},
	"prop":      {"prop"},
	"place":     {"place"},
}

// Fractions are the widths and heights a box may take, smallest first.
var Fractions = []float64{0.25, 1.0 / 3, 0.5, 2.0 / 3, 0.75, 1}

// tagPattern is a box tag: lower-case words.
var tagPattern = regexp.MustCompile(`^[a-z][a-z0-9 -]{0,23}$`)

// snap is f's nearest fraction when it is within 0.02 of one; ok false otherwise.
func snap(f float64) (float64, bool) {
	for _, x := range Fractions {
		if math.Abs(f-x) <= 0.02 {
			return x, true
		}
	}
	return f, false
}

// SheetRows are a spec's boxes by row, top to bottom, each left to right (indexes into s.Boxes).
func (s *SheetSpec) SheetRows() [][]int {
	var rows [][]int
	for i, b := range s.Boxes {
		if n := len(rows); n > 0 && math.Abs(s.Boxes[rows[n-1][0]].Y-b.Y) < 0.01 {
			rows[n-1] = append(rows[n-1], i)
		} else {
			rows = append(rows, []int{i})
		}
	}
	return rows
}

// NormSpec is s snapped and checked (nil: none): widths and heights snapped to Fractions, boxes in reading order (by
// y, then x), x and y set from the rows, so each row fills the width and the rows the height; "" or why not.
func NormSpec(s *SheetSpec, kind string) string {
	if s == nil {
		return ""
	}
	if !slices.Contains(SheetLayouts[kind], s.Layout) {
		if layouts := SheetLayouts[kind]; len(layouts) > 0 {
			return fmt.Sprintf("layout must be one of %s for a %s", strings.Join(layouts, ", "), kind)
		}
		return "only a character, prop or place has a sheet"
	}
	if len(s.Boxes) < 1 || len(s.Boxes) > 12 {
		return "a sheet has 1-12 boxes"
	}
	names, mains, faces := map[string]bool{}, 0, 0
	for i := range s.Boxes {
		b := &s.Boxes[i]
		where := fmt.Sprintf("boxes[%d]", i)
		b.Name = strings.TrimSpace(b.Name)
		var okW, okH bool
		b.W, okW = snap(b.W)
		b.H, okH = snap(b.H)
		switch {
		case b.Name == "" || len([]rune(b.Name)) > 40 || names[strings.ToLower(b.Name)]:
			return where + ": names are 1-40 characters, each once"
		case len([]rune(b.Pose)) > 300:
			return where + ": pose is at most 300 characters"
		case b.Scene != nil && (strings.TrimSpace(*b.Scene) == "" || len([]rune(*b.Scene)) > 40):
			return where + ": scene is 1-40 characters"
		case len(b.Tags) > 8:
			return where + ": at most 8 tags"
		case !okW || !okH:
			return where + ": w and h are a quarter, a third, a half, two thirds, three quarters or the whole"
		case b.X < -0.01 || b.Y < -0.01 || b.X > 1 || b.Y > 1:
			return where + ": x and y are 0-1"
		}
		names[strings.ToLower(b.Name)] = true
		if b.Tags == nil {
			b.Tags = []string{}
		}
		for j, t := range b.Tags {
			if !tagPattern.MatchString(t) || slices.Contains(b.Tags[:j], t) {
				return where + ": tags are lower-case words of 1-24 characters, each once"
			}
		}
		if slices.Contains(b.Tags, "main") {
			mains++
		}
		if slices.Contains(b.Tags, "face") {
			faces++
		}
	}
	if mains > 1 || faces > 1 {
		return "one box at most is tagged main, one face"
	}
	sort.SliceStable(s.Boxes, func(i, j int) bool {
		a, b := s.Boxes[i], s.Boxes[j]
		if math.Abs(a.Y-b.Y) >= 0.01 {
			return a.Y < b.Y
		}
		return a.X < b.X
	})
	y := 0.0
	for r, row := range s.SheetRows() {
		h, x := s.Boxes[row[0]].H, 0.0
		for _, i := range row {
			b := &s.Boxes[i]
			if b.H != h {
				return fmt.Sprintf("row %d: its boxes are one height", r+1)
			}
			b.X, b.Y = x, y
			x += b.W
		}
		if math.Abs(x-1) > 0.001 {
			return fmt.Sprintf("row %d: its boxes fill the width", r+1)
		}
		y += h
	}
	if math.Abs(y-1) > 0.001 {
		return "the rows fill the height"
	}
	if len(s.Found) > 0 && len(s.Found) != len(s.Boxes) {
		return "found is one box per box"
	}
	return ""
}

// checkSpec is "" or why a stored spec breaks its bounds (NormSpec on a copy; found boxes within the picture).
func checkSpec(where string, s *SheetSpec, kind string) string {
	if s == nil {
		return ""
	}
	c := *s
	c.Boxes = slices.Clone(s.Boxes)
	if why := NormSpec(&c, kind); why != "" {
		return where + ": " + why
	}
	for _, f := range s.Found {
		if f.X < 0 || f.Y < 0 || f.W <= 0 || f.H <= 0 || f.X+f.W > 1.001 || f.Y+f.H > 1.001 {
			return where + ": found boxes lie within the picture"
		}
	}
	return ""
}
