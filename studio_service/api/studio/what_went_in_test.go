package studio

import (
	"fmt"
	"maps"
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/registry"
)

// sentNodes are w's nodes with inputs ("<node>.<param>" → value) set, as a stored run's graph.
func sentNodes(w registry.Workflow, inputs map[string]any) map[string]registry.Node {
	nodes := map[string]registry.Node{}
	for id, n := range w.Nodes {
		n.Params = maps.Clone(n.Params)
		nodes[id] = n
	}
	for key, v := range inputs {
		id, param, _ := strings.Cut(key, ".")
		if n, ok := nodes[id]; ok {
			n.Params[param] = v
		}
	}
	return nodes
}

// sentLine is made_with.sent as "tag path cell crop" lines.
func sentLine(w registry.Workflow, inputs map[string]any, cells map[string]string) string {
	var std map[string]string
	if w.Standard != nil {
		std = w.Standard.Fields
	}
	var out []string
	for _, s := range sentOf(sentNodes(w, inputs), w.NodeSchemas, std, cells) {
		line := s.Tag + " " + s.Path + " " + s.TakeID
		if s.Cell != "" {
			line += " " + s.Cell
		}
		if s.Crop != nil {
			line += fmt.Sprint(" ", s.Crop)
		}
		out = append(out, line)
	}
	return strings.Join(out, "\n")
}

// Plan 54 (What went in): a frame's run names the sheet cells it sends, and made_with.sent lists every input take
// in the order sent with the pack's tag, its crop and that name.
func TestWhatWentIn(t *testing.T) {
	d := magic.Doc{Target: board, Assets: []*magic.Asset{
		{ID: "a1", Kind: "character", Name: "Mara", Sheet: []string{"m1"}, Views: map[string]string{"m1": "Turnaround"}},
		{ID: "a2", Kind: "place", Name: "Bus stop", Sheet: []string{"s1"}, Views: map[string]string{"s1": "Place sheet"}}}}
	pics := magicPics{Refs: []string{"m1", "m1", "s1", "k1"}, RefAssets: []string{"a1", "a1", "a2", lookMark}}
	frame := panelBlock(block("frame", 96, `{"prompt":"Night"}`), magic.Panel{ID: "p1", Length: 96, Action: "Mara walks away"}, "film")
	w := qwen(t)
	cells := refCells(w, d, frame, pics)
	if fmt.Sprint(cells) != "map[encode.refs[1].image:Mara · front view encode.refs[2].image:Mara · back view encode.refs[3].image:Bus stop · wide view]" {
		t.Fatal(cells)
	}
	got := sentLine(w, standardInputs(w, d, frame, pics, "", 1), cells)
	want := strings.Join([]string{
		"<image1> encode.refs[1].image m1 Mara · front view map[h:0.5 w:0.25 x:0 y:0]",
		"<image2> encode.refs[2].image m1 Mara · back view map[h:0.5 w:0.25 x:0.75 y:0]",
		"<image3> encode.refs[3].image s1 Bus stop · wide view map[h:0.5 w:0.5 x:0 y:0]",
		"<image4> encode.refs[4].image k1",
	}, "\n")
	if got != want {
		t.Fatalf("got\n%s\nwant\n%s", got, want)
	}
	if refCells(w, d, block("image", 96, `{"prompt":"Night"}`), pics) != nil {
		t.Fatal("an image block sends whole sheets: no cells")
	}

	// a first and last frame
	fl := canonical(t, "minimax-h3.", "mac.native", "minimax-h3-image-to-video")
	got = sentLine(fl, map[string]any{"first.image": map[string]any{"take_id": "f1"}, "last.image": map[string]any{"take_id": "l1"}}, nil)
	if got != "First first.image f1\nLast last.image l1" {
		t.Fatal(got)
	}
	// references: pictures, videos and sounds by their own mentions
	refs := h3(t, "minimax-h3-references")
	got = sentLine(refs, standardInputs(refs, d, block("video", 96, `{"prompt":"Night"}`),
		magicPics{Refs: []string{"m1"}, Videos: []string{"v1"}, Audios: []string{"u1"}}, "", 1), nil)
	if got != "<Picture 1> generate.refs[1].image m1\n<Video 1> generate.videos[1].video v1\n<Audio 1> generate.audios[1].audio u1" {
		t.Fatal(got)
	}
}
