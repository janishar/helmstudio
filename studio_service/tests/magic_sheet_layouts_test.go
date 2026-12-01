// Saved sheet layouts (API 1.129, plan 57 follow-up; contracts/README.md "Magic: sheets", Saved layouts): Save as layout
// keeps a spec under a name per kind (snapped, scenes dropped), Name taken in any case, rename, delete, the owner's
// only (another user's id is 404, their list empty), listed on magic kinds, and Make views draws a sheet in one by
// name or id, of the asset's kind only.
package tests

import (
	"fmt"
	"strings"
	"testing"
)

func TestMagicSheetLayouts(t *testing.T) {
	e := setup(t)
	const list = "/v1/studio/magic/sheet-layouts"
	box := func(name string, x, y, w, h float64, scene string) map[string]any {
		b := map[string]any{"name": name, "tags": []any{}, "pose": "", "x": x, "y": y, "w": w, "h": h}
		if scene != "" {
			b["scene"] = scene
		}
		return b
	}
	wings := map[string]any{"layout": "wide", "layout_off": true, "boxes": []any{
		box("Wings spread", 0, 0, 1, 0.66, "Scene 2"), box("Side", 0, 0.66, 0.5, 0.34, ""), box("Head", 0.5, 0.66, 0.5, 0.34, "")}}

	l := e.call(userA, "POST", list, map[string]any{"name": " Winged horse ", "spec": wings}, 201)
	spec := l["spec"].(map[string]any)
	boxes := spec["boxes"].([]any)
	if l["name"] != "Winged horse" || l["kind"] != "character" || spec["layout_off"] != nil ||
		boxes[0].(map[string]any)["scene"] != nil || boxes[0].(map[string]any)["h"].(float64) != 2.0/3 ||
		boxes[1].(map[string]any)["y"].(float64) != 2.0/3 {
		t.Fatal(l)
	}
	id := l["id"].(string)
	if r := e.call(userA, "POST", list, map[string]any{"name": "WINGED HORSE", "spec": wings}, 409); r["detail"] != "Name taken" {
		t.Fatal(r)
	}
	// the same name for another kind is free; a bad spec is the edit's refusal
	prop := e.call(userA, "POST", list, map[string]any{"name": "Winged horse", "spec": map[string]any{"layout": "prop",
		"boxes": []any{box("Whole", 0, 0, 1, 1, "")}}}, 201)
	if r := e.call(userA, "POST", list, map[string]any{"name": "Bad", "spec": map[string]any{"layout": "tall",
		"boxes": []any{box("A", 0, 0, 0.5, 1, "")}}}, 422); !strings.HasPrefix(r["detail"].(string), "spec: ") {
		t.Fatal(r)
	}
	e.call(userA, "POST", list, map[string]any{"name": "  ", "spec": wings}, 422)

	// rename: Name taken against the others, its own name in another case is fine
	other := e.call(userA, "POST", list, map[string]any{"name": "Pegasus", "spec": wings}, 201)
	if r := e.call(userA, "PATCH", list+"/"+other["id"].(string), map[string]any{"name": "winged Horse"}, 409); r["detail"] != "Name taken" {
		t.Fatal(r)
	}
	if r := e.call(userA, "PATCH", list+"/"+id, map[string]any{"name": "Winged Horse"}, 200); r["name"] != "Winged Horse" {
		t.Fatal(r)
	}

	// the owner's only
	if r := e.call(userB, "GET", list, nil, 200); len(r["layouts"].([]any)) != 0 {
		t.Fatal(r)
	}
	e.call(userB, "PATCH", list+"/"+id, map[string]any{"name": "Mine"}, 404)
	e.call(userB, "DELETE", list+"/"+id, nil, 404)
	e.call(userA, "DELETE", list+"/not-a-uuid", nil, 404)
	if r := e.call(userA, "GET", list, nil, 200); fmt.Sprint(layoutNames(r["layouts"])) != "[Pegasus Winged Horse Winged horse]" {
		t.Fatal(r)
	}
	if r := e.call(userA, "GET", "/v1/studio/magic/kinds", nil, 200); len(r["sheet_layouts"].([]any)) != 3 {
		t.Fatal(r["sheet_layouts"])
	}
	e.call(userA, "DELETE", list+"/"+other["id"].(string), nil, 204)

	// Make views draws the sheet in one, by name (any case) or id, of the asset's kind
	doc := map[string]any{
		"target": map[string]any{"width": 1280, "height": 720, "fps": 24, "sample_rate": 48000},
		"lanes":  []any{}, "blocks": []any{}, "links": []any{}, "transitions": []any{}, "notes": []string{},
		"assets": []any{map[string]any{"id": "a1", "kind": "character", "handle": "nim", "name": "Nim", "sheet": []string{}},
			map[string]any{"id": "a2", "kind": "character", "handle": "kit", "name": "Kit", "sheet": []string{}}},
	}
	b := e.call(userA, "POST", "/v1/studio/magic/boards", map[string]any{"name": "Story", "doc": doc}, 201)
	base := "/v1/studio/magic/boards/" + b["id"].(string)
	views := base + "/assets/a1/views"
	if r := e.call(userA, "POST", views, map[string]any{"revision": 1, "saved_layout": prop["id"]}, 422); r["detail"] != "no saved layout "+prop["id"].(string)+" for a character" {
		t.Fatal(r)
	}
	if r := e.call(userA, "POST", views, map[string]any{"revision": 1, "saved_layout": "winged horse", "layout": "wide"}, 422); r["detail"] != "saved_layout takes no spec or layout" {
		t.Fatal(r)
	}
	for asset, pick := range map[string]string{"a1": "winged horse", "a2": id} {
		r := e.call(userA, "POST", base+"/assets/"+asset+"/views", map[string]any{"revision": 1, "saved_layout": pick, "width": 512, "height": 512}, 202)
		run := e.call(userA, "GET", "/v1/studio/runs/"+r["started"].([]any)[0].(map[string]any)["run_id"].(string), nil, 200)
		if p := run["inputs"].(map[string]any)["prompt.text"].(string); !strings.Contains(p, "The sheet is three panels in two rows") {
			t.Fatal(p)
		}
	}
}

func layoutNames(list any) []string {
	var out []string
	for _, x := range list.([]any) {
		out = append(out, x.(map[string]any)["name"].(string))
	}
	return out
}
