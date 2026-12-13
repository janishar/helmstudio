package studio

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/registry"
)

// choiceHosts is a live mac with SeedVR2 (native), Real-ESRGAN (torch) and, when natural, PiperSR (native) published,
// no fake: the registry fixtures as the runners publish them.
func choiceHosts(t *testing.T, natural bool) *registry.Registry {
	t.Helper()
	read := func(file string) map[string]any {
		raw, err := os.ReadFile(filepath.Join("..", "..", "..", "contracts", "fixtures", "registry", file))
		if err != nil {
			t.Fatal(err)
		}
		var v map[string]any
		_ = json.Unmarshal(raw, &v)
		return v
	}
	reg, now := &registry.Registry{}, time.Now()
	for _, kind := range []string{"nodes", "workflows", "models"} {
		native := read("seedvr2." + kind + ".valid.json")
		if natural { // one native runner publishes both packs
			more := read("pipersr." + kind + ".valid.json")
			for _, list := range []string{kind, "licences"} {
				for _, item := range anyList(more[list]) {
					if m, _ := item.(map[string]any); m["kind"] != "output" {
						native[list] = append(anyList(native[list]), item)
					}
				}
			}
		}
		raw, _ := json.Marshal(native)
		if err := reg.SetRegistry("mac.native."+kind, raw); err != nil {
			t.Fatal(kind, err)
		}
		raw, _ = json.Marshal(read("realesrgan." + kind + ".valid.json"))
		if err := reg.SetRegistry("mac.torch."+kind, raw); err != nil {
			t.Fatal(kind, err)
		}
	}
	_ = reg.SetHost("mac.native", hostValue("mac", "native", now, `, "memory": {"budget_gb": 48, "used_gb": 0}`))
	_ = reg.SetHost("mac.torch", hostValue("mac", "torch", now, `, "memory": {"budget_gb": 48, "used_gb": 0}`))
	return reg
}

func anyList(v any) []any { l, _ := v.([]any); return l }

// choiceDoc is a 1280×720 sequence of an LTX shot (960×544, 5 s), an H3 shot (960×544, 25 s) and an upload at
// 1920×1080, with their take rows.
func choiceDoc() (timeline.Doc, map[string]gallerymodel.Take) {
	take := func(id, workflow string, w, h int, seconds float64) gallerymodel.Take {
		made, _ := json.Marshal(map[string]any{"workflow_id": workflow})
		video, _ := json.Marshal(map[string]any{"duration_s": seconds, "fps": 24, "frames": int(seconds * 24)})
		return gallerymodel.Take{ID: id, Kind: "video", Width: &w, Height: &h, MadeWith: made, Video: video}
	}
	rows := map[string]gallerymodel.Take{"t1": take("t1", "ltx-text-to-video", 960, 544, 5),
		"t2": take("t2", "minimax-h3-t2va", 960, 544, 25), "t3": take("t3", "", 1920, 1080, 5)}
	doc := timeline.Doc{Target: timeline.Target{Width: 1280, Height: 720, FPS: 24}, Tracks: []timeline.Track{{Kind: "video"}}}
	for i, id := range []string{"t1", "t2", "t3"} {
		doc.Tracks[0].Clips = append(doc.Tracks[0].Clips, timeline.Clip{ID: fmt.Sprintf("c%d", i+1), TakeID: &id, Number: i + 1})
	}
	return doc, rows
}

func reasons(choices []dto.UpscaleChoice) map[string]string {
	out := map[string]string{}
	for _, c := range choices {
		out[c.Model] = "-"
		if c.Reason != nil {
			out[c.Model] = *c.Reason
		}
	}
	return out
}

// Export's Upscale (API 1.171, plan 82): below the OUTPUT size (1920×1080 on a 720p sequence), each clip to it with
// its aspect kept; Auto per shot (LTX → Fast, else Natural on a Mac, else Sharp); the rows' greyed reasons (Best's
// 20 s and 2048, Natural's Mac only, no runner); the asked choice's own reason.
func TestBelowOutputChoices(t *testing.T) {
	s := &Service{registry: choiceHosts(t, true)}
	doc, rows := choiceDoc()
	below, choices, why := s.belowOutput(doc, rows, 1920, 1080, "")
	if len(below) != 2 || below[0].Clip != "c1" || below[1].Clip != "c2" || below[0].ToWidth != 1904 || below[0].ToHeight != 1080 ||
		below[0].Model != "anime" || below[1].Model != "natural" || why != nil {
		t.Fatalf("%+v %v", below, why)
	}
	// anime 5 + 120 × 0.522 / 9.5; natural 5 + 600 / 14
	if below[0].Seconds != 12 || below[1].Seconds != 48 || choices[0].Seconds != 60 {
		t.Fatalf("%+v %+v", below, choices)
	}
	if got := reasons(choices); got["auto"] != "-" || got["anime"] != "-" || got["general"] != "-" || got["natural"] != "-" ||
		got["3b"] != "Shot 2 over 20 s" || !slices.EqualFunc(choices, exportChoices, func(c dto.UpscaleChoice, m string) bool { return c.Model == m }) {
		t.Fatal(got)
	}
	// asked: every clip at it; a greyed one says why
	if below, _, why := s.belowOutput(doc, rows, 1920, 1080, "general"); below[1].Model != "general" || why != nil {
		t.Fatal(below, why)
	}
	if _, _, why := s.belowOutput(doc, rows, 1920, 1080, "3b"); why == nil || *why != "Shot 2 over 20 s" {
		t.Fatal(why)
	}
	if err := choiceRefused("Shot 2 over 20 s"); err == nil || err.Error() != "Shot 2 over 20 s" {
		t.Fatal(err)
	}
	// 4K: Best over 2048 a side (the 5 s shot first); the 1080p upload is below too
	below, choices, _ = s.belowOutput(doc, rows, 3840, 2160, "")
	if len(below) != 3 || reasons(choices)["3b"] != "Over 2048 a side" || below[2].Model != "natural" {
		t.Fatal(below, reasons(choices))
	}
	// nothing below the output: every row 0 s, none greyed
	if below, choices, _ := s.belowOutput(doc, rows, 960, 544, "auto"); len(below) != 0 || choices[0].Seconds != 0 || reasons(choices)["3b"] != "-" {
		t.Fatal(below, choices)
	}

	// no Mac runner for Natural: greyed Mac only, Auto's H3 shot Sharp; refused 409 Natural is Mac only
	s = &Service{registry: choiceHosts(t, false)}
	below, choices, _ = s.belowOutput(doc, rows, 1920, 1080, "")
	if got := reasons(choices); got["natural"] != "Mac only" || got["auto"] != "-" || below[1].Model != "general" {
		t.Fatal(got, below)
	}
	if _, _, why := s.belowOutput(doc, rows, 1920, 1080, "natural"); why == nil || choiceRefused(*why).Error() != "Natural is Mac only" {
		t.Fatal(why)
	}

	// only Fast can run for the H3 shot (Sharp's weights absent, Natural Mac only, Best over 20 s): Auto picks Fast
	// for it rather than a greyed row
	raw, _ := os.ReadFile(filepath.Join("..", "..", "..", "contracts", "fixtures", "registry", "realesrgan.models.valid.json"))
	var models map[string]any
	_ = json.Unmarshal(raw, &models)
	for _, v := range anyList(anyList(models["models"])[0].(map[string]any)["variants"]) {
		if v := v.(map[string]any); v["id"] == "general" {
			v["presence"] = "missing"
		}
	}
	raw, _ = json.Marshal(models)
	if err := s.registry.SetRegistry("mac.torch.models", raw); err != nil {
		t.Fatal(err)
	}
	below, choices, why = s.belowOutput(doc, rows, 1920, 1080, "auto")
	if got := reasons(choices); got["general"] == "-" || got["auto"] != "-" || below[1].Model != "anime" || why != nil {
		t.Fatal(got, below, why)
	}

	// no runner at all: every row greyed, auto too
	s = &Service{registry: &registry.Registry{}}
	if got := reasons(func() []dto.UpscaleChoice { _, c, _ := s.belowOutput(doc, rows, 1920, 1080, ""); return c }()); got["auto"] != "No runner" ||
		got["natural"] != "Mac only" || got["anime"] != "No runner" {
		t.Fatal(got)
	}
}

// Each model's pick: Real-ESRGAN for anime and general, PiperSR for natural (Mac only), SeedVR2 for 3b; the run's
// inputs carry the variant and no tiles where the node has none; Fast's plan is its own estimate, untiled, up to 4096.
func TestUpscalePickPerModel(t *testing.T) {
	s := &Service{registry: choiceHosts(t, true)}
	for model, want := range map[string]string{"anime": "realesrgan-upscale", "general": "realesrgan-upscale",
		"natural": "pipersr-upscale", "3b": "upscale"} {
		w, node, host, why := s.upscalePick(model)
		if w.ID != want || node != "upscale" || host != "mac" || why != "" {
			t.Fatalf("%s: %q %q %q %q", model, w.ID, node, host, why)
		}
		inputs := upscaleInputs(w, node, "t", dto.UpscalePlan{Width: 1920, Height: 1088, Model: model, Tiles: "off"})
		if _, tiles := inputs["upscale.tiles"]; inputs["model.variant"] != model || tiles != (model == "3b") {
			t.Fatal(model, inputs)
		}
	}
	if _, _, _, why := (&Service{registry: choiceHosts(t, false)}).upscalePick("natural"); why != "Natural is Mac only" {
		t.Fatal(why)
	}
	t30 := upscaleTake{Kind: "video", Width: 960, Height: 544, Frames: 720, Seconds: 30}
	if upscaleCheck(t30, "anime") != "" || upscaleCheck(t30, "3b") != "Over 20 s" {
		t.Fatal("20 s is SeedVR2's")
	}
	if r := sizeReason(3840, 2176, t30, "general"); r != nil {
		t.Fatal(*r)
	}
	if r := sizeReason(3840, 2176, t30, "7b"); r == nil || *r != "Over 2048 a side" {
		t.Fatal(r)
	}
	if r := sizeReason(4104, 2176, t30, "natural"); r == nil || *r != "Over 4096 a side" {
		t.Fatal(r)
	}
	// natural: 5 + frames / 14 up to 1280×720, × in_MP / 0.92 above; general at 12 fps per half MP
	if n, big, g := upscaleSeconds("natural", 960, 544, 1920, 1088, 140), upscaleSeconds("natural", 1920, 1080, 3840, 2160, 140),
		upscaleSeconds("general", 960, 544, 1920, 1088, 120); n != 15 || big != 28 || g != 15 {
		t.Fatal(n, big, g)
	}
}

// Auto's family: a code shot's code, the registry's family, else the workflow id's first word.
func TestTakeFamily(t *testing.T) {
	s := &Service{registry: &registry.Registry{}}
	if f := s.takeFamily(gallerymodel.Take{Code: []byte(`{"style": "x"}`)}); f != "code" {
		t.Fatal(f)
	}
	if f := s.takeFamily(gallerymodel.Take{MadeWith: []byte(`{"workflow_id": "ltx-extend"}`)}); f != "ltx" {
		t.Fatal(f)
	}
	if f := s.takeFamily(gallerymodel.Take{}); f != "" {
		t.Fatal(f)
	}
}
