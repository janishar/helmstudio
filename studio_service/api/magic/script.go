package magic

import (
	"fmt"
	"slices"
)

// The script (API 1.127, plan 51 phase 4; contracts/README.md "Magic: script"): a Script lane, the first and only one,
// of scene blocks (heading, text, refs: the scene's breakdown). Scenes never run and never go to the Timeline.

// sceneFields are a scene's request fields; heading and text are a scene's only.
var sceneFields = []string{"kind", "heading", "text", "refs", "look_book"} // look_book: its own Look

// NoSceneRun is the refusal of a run or plan naming a scene.
const NoSceneRun = "A scene doesn't run: break it down into frames."

// checkScript is "" or the first script rule d breaks: one script lane, the first; scenes only there and only scenes
// there; a scene's request, refs and takes.
func checkScript(d *Doc) string {
	for i, l := range d.Lanes {
		if l.Role == "script" && i > 0 {
			return fmt.Sprintf("lanes[%d]: a board has one script lane, the first", i)
		}
	}
	for i, b := range d.Blocks {
		where := fmt.Sprintf("blocks[%d]", i)
		onScript := d.lane(b.Lane) != nil && d.lane(b.Lane).Role == "script"
		_, heading := b.Request["heading"]
		_, text := b.Request["text"]
		if b.Kind != "scene" {
			switch {
			case onScript:
				return where + ": the script lane holds scenes"
			case heading || text:
				return where + ": request.heading and request.text are a scene's"
			}
			continue
		}
		h, hok := b.Request["heading"].(string)
		t, tok := b.Request["text"].(string)
		switch {
		case !onScript:
			return where + ": a scene goes on the script lane"
		case len(b.Takes) > 0 || b.Pinned != nil:
			return where + ": a scene has no takes"
		case (heading && !hok) || (text && !tok) || len([]rune(h)) > 120 || len([]rune(t)) > 8000:
			return where + ": heading is at most 120 characters, text 8000"
		}
		for k := range b.Request {
			if !slices.Contains(sceneFields, k) {
				return where + ": a scene holds heading, text, refs and look_book"
			}
		}
		refs, _ := b.Request["refs"].([]any)
		for _, r := range refs {
			if m, _ := r.(map[string]any); len(m) != 1 || m["asset"] == nil {
				return where + ": a scene's refs are assets"
			}
		}
	}
	return ""
}

// SceneAt is the scene on d's script lane over frame at (nil none).
func (d *Doc) SceneAt(at int) *Block {
	for _, b := range d.Blocks {
		if b.Kind == "scene" && b.At <= at && at < b.end() {
			return b
		}
	}
	return nil
}

// sceneRefs gives a new frame with no refs the refs of the scene its start is under.
func sceneRefs(d *Doc, b *Block) {
	if refs, _ := b.Request["refs"].([]any); b.Kind != "frame" || b.Request == nil || len(refs) > 0 {
		return
	}
	if s := d.SceneAt(b.At); s != nil {
		if refs, _ := s.Request["refs"].([]any); len(refs) > 0 {
			b.Request["refs"] = clone(refs)
		}
	}
}
