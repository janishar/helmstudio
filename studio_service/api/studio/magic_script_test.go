package studio

import (
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
)

// API 1.127 (plan 51 phase 4): a scene never runs: named, the 422 in words; a lane's and stale picks leave it out.
func TestScenesNeverRun(t *testing.T) {
	scene := block("scene", 48, `{"heading":"EXT. BUS STOP – NIGHT"}`)
	scene.ID, scene.Lane = "sc1", "script"
	frame := block("frame", 48, `{}`)
	frame.ID, frame.Lane = "f1", "story"
	d := magic.Doc{Target: board, Lanes: []*magic.Lane{{ID: "script", Role: "script"}, {ID: "story", Role: "storyboard"}},
		Blocks: []*magic.Block{scene, frame}}
	if _, err := pickBlocks(d, dto.MagicPick{Blocks: []string{"sc1"}}, nil); err == nil || err.Error() != magic.NoSceneRun {
		t.Fatalf("named: %v", err)
	}
	lane := "script"
	if got, err := pickBlocks(d, dto.MagicPick{Lane: &lane}, nil); err != nil || len(got) != 0 {
		t.Fatalf("lane: %v %v", got, err)
	}
	if got, err := pickBlocks(d, dto.MagicPick{Stale: new(true)}, nil); err != nil || len(got) != 1 || got[0].ID != "f1" {
		t.Fatalf("stale: %v %v", got, err)
	}
}
