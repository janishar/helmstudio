package studio

import (
	"testing"

	"github.com/helmstudio/studio_service/api/magic"
)

// TestBoardPromptScene: a board that starts from its script (scene blocks only) is named from the first scene's text.
func TestBoardPromptScene(t *testing.T) {
	d := magic.Doc{Blocks: []*magic.Block{{ID: "sc1", Kind: "scene", Request: map[string]any{
		"kind": "scene", "heading": "INT. TOY SHOP - NIGHT", "text": "Rain drums on the windows."}}}}
	if got := boardPrompt(d); got != "Rain drums on the windows." {
		t.Fatalf("got %q", got)
	}
}
