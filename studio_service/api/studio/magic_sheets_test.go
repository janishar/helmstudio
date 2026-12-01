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

// API 1.127 (plan 51 phase 1): no views is the kind's sheet, its other names the kind's name; a sheet is 2K with its
// own words; it goes first; a remade sheet keeps the last sheet as its reference; a sheet is never a frame.
func TestMagicSheets(t *testing.T) {
	if got := sheetViews("prop", nil); !slices.Equal(got, []string{"Prop sheet"}) {
		t.Fatal(got)
	}
	if got := sheetViews("character", []string{"sheet", "TURNAROUND", "Front"}); !slices.Equal(got, []string{"Turnaround", "Front"}) {
		t.Fatal(got)
	}
	note := "a brass lantern"
	sd := magic.Doc{Target: magic.Target{Width: 854, Height: 480, FPS: 24}}
	detail := "the brass clasp"
	for kind, want := range map[string][2]float64{"character": {2048, 2048}, "prop": {2048, 2048}, "place": {2048, 1151}} {
		a := &magic.Asset{ID: "a1", Handle: "x", Name: "Lantern", Note: &note, Kind: kind}
		b := viewBlocks(sd, a, &dto.MagicViewsCreate{Detail: &detail}, sheetViews(kind, nil), "", nil)[0]
		if b.Request["width"] != want[0] || b.Request["height"] != want[1] {
			t.Error(kind, b.Request["width"], b.Request["height"])
		}
		p := b.Request["prompt"].(string)
		if !strings.HasPrefix(p, "Lantern (a brass lantern). A ") || strings.Contains(p, "%") ||
			strings.Contains(p, "(the brass clasp)") == (kind == "character") {
			t.Error(kind, p)
		}
	}
	if w, h := sheetSize("place", magic.Target{Width: 1920, Height: 1080}); w != 2048 || h != 1152 {
		t.Fatal(w, h)
	}
	if p := sheetPrompt(nil, &magic.Asset{Kind: "prop", Name: "Cup"}, layoutSpec(kindLayout["prop"]), "", "square"); !strings.Contains(p, "Bottom row, left panel: a large close-up of its key detail.") ||
		!strings.Contains(p, "The bottom row has exactly two panels, each half of the width.") || !strings.HasSuffix(p, "No hands.") {
		t.Fatal(p)
	}
	// first: a sheet goes in front, a named view after
	d := magic.Doc{Assets: []*magic.Asset{{ID: "a1", Kind: "character", Name: "Mara", Sheet: []string{"t1"},
		Views: map[string]string{"t1": "Front"}}}}
	if !addView(d, "a1", "t2", "Turnaround", true) || !addView(d, "a1", "t3", "smiling", false) {
		t.Fatal("add")
	}
	a := d.Assets[0]
	if !slices.Equal(a.Sheet, []string{"t2", "t1", "t3"}) || a.Views["t2"] != "Turnaround" {
		t.Fatal(a.Sheet, a.Views)
	}
	// a remade sheet: the latest sheet (in front); a named view: the first take
	if sheetRef(a, "Turnaround") != "t2" || sheetRef(a, "Front") != "t2" || sheetRef(&magic.Asset{}, "Turnaround") != "" {
		t.Fatal("refs")
	}
	if !addView(d, "a1", "t4", "Turnaround", true) || sheetRef(a, "Turnaround") != "t4" {
		t.Fatal("a second sheet: the newest is the reference", a.Sheet)
	}
	a.Sheet = []string{"t1", "t2"}
	if sheetRef(a, "Turnaround") != "t2" || sheetRef(a, "smiling") != "t1" {
		t.Fatal("refs after reorder")
	}
	// a frame: the first take that is not a sheet; only sheets: 422
	a.Sheet = []string{"t2", "t1"}
	if got, err := framePicture(a, "first"); got != "t1" || err != nil {
		t.Fatal(got, err)
	}
	a.Sheet = []string{"t2"}
	_, err := framePicture(a, "last")
	var refused *network.APIError
	if err == nil || !errors.As(err, &refused) || refused.Code != 422 ||
		refused.Message != "Mara has only a sheet: add a Front view for a last frame" {
		t.Fatal(err)
	}
	if got, err := framePicture(&magic.Asset{}, "first"); got != "" || err != nil {
		t.Fatal(got, err)
	}
}

// A character sheet asks for the asset's natural resting pose, not a human A-pose for every kind of body (owner
// 2026-12-01: "whay animals draws in human poses?", a lamb drawn standing on two legs).
func TestSheetPromptPose(t *testing.T) {
	p := sheetPrompt(nil, &magic.Asset{Kind: "character", Name: "Pip"}, layoutSpec(kindLayout["character"]), "", "square")
	if !strings.Contains(p, "natural resting pose for its body") || !strings.Contains(p, "a four-legged animal on all fours") ||
		!strings.Contains(p, "wings, tails, fins and horns uncropped") || strings.Contains(p, "neutral relaxed A-pose") {
		t.Fatal(p)
	}
}
