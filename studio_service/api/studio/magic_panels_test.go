package studio

import (
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/registry"
)

// API 1.127 (plan 50 as plan 51 phase 3): a shot made from a frame is built from its panels by its model's mode:
// References (assets, then every panel of its look, a timed ref-en prompt), First and last frame (panel 1 and the
// last, the middle as timed words) and Keyframes (LTX: every Film panel at its start); what stops it, in words.
func TestShotFromPanels(t *testing.T) {
	h3 := canonical(t, "minimax-h3.", "mac.native", "minimax-h3-image-to-video")
	refs := canonical(t, "minimax-h3.", "mac.native", "minimax-h3-references")
	ltx := canonical(t, "ltx.", "mac.mlx", "ltx-image-to-video")
	for w, want := range map[*registry.Workflow]string{&h3: "first_last", &refs: "references", &ltx: "keyframes"} {
		if got := shotMode(*w); got != want {
			t.Errorf("%s: %s", w.ID, got)
		}
	}
	sheet, t1, t2, t3 := "aaaaaaaa-1111-4111-8111-111111111111", "11111111-1111-4111-8111-111111111111",
		"22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"
	note := "dark hair, a red coat"
	d := magic.Doc{Target: board, Assets: []*magic.Asset{{ID: "a1", Kind: "character", Handle: "mara", Name: "Mara",
		Sheet: []string{sheet}, Views: map[string]string{sheet: "Turnaround"}, Note: &note}}}
	frame := block("frame", 108, `{"prompt":"Night bus stop in the rain, @mara alone","refs":[{"asset":"a1"}]}`)
	frame.ID, frame.Name = "f1", "Frame 1 · waits"
	magic.SetPanels(frame, []magic.Panel{
		{ID: "p1", Length: 36, Action: "Mara waits under the shelter", Camera: "Wide, low, push in", Takes: map[string]string{"film": t1}},
		{ID: "p2", Length: 36, Action: "Rain runs down the glass", Takes: map[string]string{"film": t2}},
		{ID: "p3", Length: 36, Action: "She checks the road", Line: "Mara: Every night, the same bus.", Camera: "Medium",
			Takes: map[string]string{"film": t3}}})
	shot := block("video", 108, `{"model":"minimax-h3-references"}`)
	shot.FromFrame = &frame.ID
	d.Blocks = []*magic.Block{frame, shot}

	fp := frameShot(refs, d, shot)
	if fp.why != "" || strings.Join(fp.pics.Refs, " ") != strings.Join([]string{sheet, t1, t2, t3}, " ") {
		t.Fatalf("%q %v", fp.why, fp.pics.Refs)
	}
	// owner 2026-12-01: each picture described: the sheet cell by cell, each panel with its time, action and camera
	want := "<Subject 1> is Mara from <Picture 1>. <Picture 1> is the turnaround sheet of Mara: one character shown in " +
		"several views (top row four full-body views: front, left profile, right profile, back; bottom row three head " +
		"close-ups: front, turned left, turned right). Mara: dark hair, a red coat.\n" +
		"<Picture 2> is the storyboard panel for [Shot 1], 00:00.000 to 00:01.500, defining its viewpoint, subject placement " +
		"and shot order. Mara waits under the shelter. Camera: wide, low, push in.\n" +
		"<Picture 3> is the storyboard panel for [Shot 1], 00:01.500 to 00:03.000, defining its viewpoint, subject placement " +
		"and shot order. Rain runs down the glass.\n" +
		"<Picture 4> is the storyboard panel for [Shot 2], 00:03.000 to 00:04.500, defining its viewpoint, subject placement " +
		"and shot order. She checks the road. Camera: medium.\n" +
		"[reference generation] Night bus stop in the rain, @mara alone.\n" +
		"[Shot 1] Wide, low, push in. Mara waits under the shelter.\n" +
		"At 00:01.500, rain runs down the glass.\n" +
		"[Shot 2] At 00:03.000, medium. She checks the road. <Subject 1> (S1) says, <d>[English] Every night, the same bus.</d>."
	if fp.prompt != want {
		t.Fatalf("\n got %s\nwant %s", fp.prompt, want)
	}
	inputs := standardInputs(refs, d, shot, fp.pics, "", 42)
	if p := inputs["prompt.text"].(string); !strings.Contains(p, "@mara alone") && !strings.Contains(p, "Mara alone") ||
		strings.Contains(p, "@mara") {
		t.Fatalf("%q", p) // the board names
	}
	if rows := inputs["generate.refs"].([]any); len(rows) != 4 {
		t.Fatal(rows)
	}
	// a voice pick goes with the panels (a sound); a picture pick of its own wins over them
	shot.Request["refs"] = []any{map[string]any{"asset": "a1", "part": "voice"}}
	if ownPicks(shot) {
		t.Fatal("a voice is not a picture pick")
	}
	shot.Request["refs"] = []any{map[string]any{"asset": "a1"}}
	if !ownPicks(shot) {
		t.Fatal("a picture pick is its own")
	}
	delete(shot.Request, "refs")
	// over 9 pictures: the pack's words before the run
	ps := magic.Panels(frame)
	for len(ps) < 9 {
		ps = append(ps, magic.Panel{ID: "p" + string(rune('0'+len(ps)+1)), Length: 1, Takes: map[string]string{"film": t1}})
	}
	big := *frame
	big.Request = map[string]any{"kind": "frame", "prompt": "x", "refs": frame.Request["refs"]}
	magic.SetPanels(&big, ps)
	bd := magic.Doc{Target: board, Assets: d.Assets, Blocks: []*magic.Block{&big, shot}}
	if got := whyNot([]registry.Workflow{refs}, bd, shot); got != "10 pictures: at most 9. Take a panel or an asset off." {
		t.Fatal(got)
	}

	// First and last frame: panel 1 and the last, the middle as timed words; Sketch refused
	shot.Request["model"] = "minimax-h3-image-to-video"
	fp = frameShot(h3, d, shot)
	if fp.pics.First != t1 || fp.pics.Last != t3 || len(fp.pics.Refs) != 0 ||
		fp.prompt != "Night bus stop in the rain, @mara alone. Wide, low, push in. Mara waits under the shelter.\n"+
			"At 1.5 s, rain runs down the glass.\nAt 3 s, medium: She checks the road. Mara says \"Every night, the same bus\"." {
		t.Fatalf("%+v\n%s", fp.pics, fp.prompt)
	}
	if got := whyNot([]registry.Workflow{h3}, d, shot); got != "" {
		t.Fatal(got)
	}
	shot.Request["panels_look"] = "sketch"
	if got := whyNot([]registry.Workflow{h3}, d, shot); got != "Sketch panels need References: pick Film or MiniMax H3 References" {
		t.Fatal(got)
	}
	delete(shot.Request, "panels_look")

	// Keyframes (LTX): each Film panel pinned at its start
	shot.Request["model"] = "ltx-image-to-video"
	fp = frameShot(ltx, d, shot)
	inputs = standardInputs(ltx, d, shot, fp.pics, "", 42)
	if got := flat(map[string]any{"k": inputs["keyframes.images"]}); got != "k=[map[image:map[take_id:"+t1+"] seconds:0] "+
		"map[image:map[take_id:"+t2+"] seconds:1.5] map[image:map[take_id:"+t3+"] seconds:3]]" {
		t.Fatal(got)
	}
	if _, detail := resolve(ltx, inputs); detail != "" {
		t.Fatal(detail)
	}
	// keys on one frame (1-frame panels, a shot shorter than its frame): the first kept, the run not refused
	crowded := fp.pics
	crowded.Keys = []keyframe{{Take: t1, S: 0}, {Take: t2, S: 0.04}, {Take: t3, S: 90}, {Take: t2, S: 99}}
	inputs = standardInputs(ltx, d, shot, crowded, "", 42)
	if rows := inputs["keyframes.images"].([]any); len(rows) != 2 || rows[0].(map[string]any)["image"].(map[string]any)["take_id"] != t1 {
		t.Fatal(rows)
	}
	if _, detail := resolve(ltx, inputs); detail != "" {
		t.Fatal(detail)
	}

	// a panel with no take in the look stops it, by number
	ps = magic.Panels(frame)
	ps[1].Takes, ps[2].Takes = nil, nil
	magic.SetPanels(frame, ps)
	if got := whyNot([]registry.Workflow{ltx}, d, shot); got != "Panels 2 and 3 have no Film take: draw them first." {
		t.Fatal(got)
	}

	// the shot's inputs follow the panels' words and takes in its look, not their other look
	ps[1].Takes = map[string]string{"film": t2}
	magic.SetPanels(frame, ps)
	h := inputsHash(d, shot)
	ps[1].Takes["sketch"] = t3
	magic.SetPanels(frame, ps)
	if inputsHash(d, shot) != h {
		t.Fatal("a Sketch take changed a Film shot")
	}
	ps[1].Action = "Rain on the glass"
	magic.SetPanels(frame, ps)
	if inputsHash(d, shot) == h {
		t.Fatal("a panel's words left the shot current")
	}
}

// A panel's inputs: its words, the frame's and the look; not its length (a retime keeps its picture).
func TestPanelHash(t *testing.T) {
	d := magic.Doc{Target: board}
	frame := block("frame", 96, `{"prompt":"rain"}`)
	p := magic.Panel{ID: "p1", Length: 48, Action: "she waits"}
	h := panelHash(d, frame, p, "film")
	p.Length = 24
	if panelHash(d, frame, p, "film") != h {
		t.Fatal("a retime changed a panel")
	}
	if panelHash(d, frame, p, "sketch") == h {
		t.Fatal("the look is an input")
	}
	p.Camera = "Close"
	if panelHash(d, frame, p, "film") == h {
		t.Fatal("the camera is an input")
	}
}

// A frame's status is its panels' in its look: a panel with no take is draft, the frame out of date while some have
// one; Draw picks the panels with no take, then (all done) every one; Redraw names one.
func TestPanelStatuses(t *testing.T) {
	d := magic.Doc{Target: board}
	frame := block("frame", 96, `{"prompt":"rain"}`)
	t1 := "11111111-1111-4111-8111-111111111111"
	magic.SetPanels(frame, []magic.Panel{{ID: "p1", Length: 48, Takes: map[string]string{"film": t1}}, {ID: "p2", Length: 48}})
	ps := magic.Panels(frame)
	runs := []magicRunRow{{Block: frame.ID, Panel: new("p1"), Label: new("film"), Status: "succeeded", Takes: []string{t1},
		InputsHash: panelHash(d, frame, ps[0], "film")}}
	st := panelStatuses(d, frame, runs, "film")
	if st.Status != "out_of_date" || st.Panels[0].Status != "done" || st.Panels[1].Status != "draft" || *st.Panels[0].Take != t1 {
		t.Fatalf("%+v", st)
	}
	if got := panelsToDraw(st, frame, nil); len(got) != 1 || got[0].ID != "p2" {
		t.Fatal(got)
	}
	if got := panelsToDraw(st, frame, []string{"p1"}); len(got) != 1 || got[0].ID != "p1" {
		t.Fatal(got)
	}
	if st := panelStatuses(d, frame, runs, "sketch"); st.Status != "draft" {
		t.Fatal(st)
	}
	ps[0].Action = "changed"
	magic.SetPanels(frame, ps)
	if st := panelStatuses(d, frame, runs, "film"); st.Panels[0].Status != "out_of_date" {
		t.Fatal(st)
	}
}
