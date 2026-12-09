package studio

import (
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/registry"
)

// Models: off (API 1.161): an off model's workflows leave the visible list (by family or a node kind's family); a
// Magic block with no model skips an off default, one naming an off model is `<Title> is off`.
func TestModelOff(t *testing.T) {
	ws := []registry.Workflow{canonical(t, "", "fake.fake", "echo-video"), canonical(t, "", "fake.fake", "echo-image-to-video"),
		canonical(t, "", "fake.fake", "echo"), canonical(t, "ltx.", "mac.mlx", "ltx-image-to-video")}
	ltx := ws[3]
	off := offSet{ltx.Family: "LTX-2.5"}
	if got := off.visible(ws); len(got) != 3 || len(offSet{}.visible(ws)) != 4 {
		t.Fatal(len(got))
	}
	if off.of("other", map[string]registry.Node{"n": {Kind: ltx.Family + "/x"}}) != "LTX-2.5" || off.of("echo", ws[2].Nodes) != "" {
		t.Fatal("of")
	}
	req := map[string]any{"kind": "video"}
	if w, _ := magicModel(ws, "video", req); w.ID != ltx.ID { // on: the real model first
		t.Fatal(w.ID)
	}
	if w, why := magicModel(off.pickable(ws, req), "video", req); w.Env != "fake" || why != "" { // off: skipped
		t.Fatal(w.ID, why)
	}
	named := map[string]any{"kind": "video", "model": ltx.ID}
	if w, _ := magicModel(off.pickable(ws, named), "video", named); w.ID != ltx.ID { // named: kept (runnable refuses)
		t.Fatal(w.ID)
	}
	b := &magic.Block{ID: "b1", Kind: "video", Request: named}
	if got := off.blockOff(ws, b); got != "LTX-2.5 is off" {
		t.Fatal(got)
	}
	if got := off.blockOff(ws, &magic.Block{ID: "b2", Kind: "video", Request: req}) + (offSet{}).blockOff(ws, b); got != "" {
		t.Fatal(got)
	}
}
