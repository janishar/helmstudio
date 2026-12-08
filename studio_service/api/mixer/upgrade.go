package mixer

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
)

// Upgrade turns a document of the shape before API 1.156 (plan 68; no `buses`) into today's, every value kept: FX 1
// "Reverb" (the first free b<n>, its room the old reverb_kind, Size and Mix 100 %), each track's reverb send its send
// to it (post) and its reverb lane send:<it>; each 3-band EQ its first 3 bands (low shelf at Q 0.707, the bell at Q
// 1, high shelf at Q 0.707: the old filters exactly), bands 4-8 the new EQ's, off. A document with `buses` is as it
// is (changed false). Migration 00092 runs it over every stored mix and revision; create_mix's doc too.
func Upgrade(data []byte) ([]byte, bool, error) {
	var top map[string]json.RawMessage
	if err := json.Unmarshal(data, &top); err != nil {
		return nil, false, err
	}
	if top == nil {
		return data, false, nil
	}
	if _, ok := top["buses"]; ok {
		return data, false, nil
	}
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber() // every number exactly as stored
	var doc map[string]any
	if err := dec.Decode(&doc); err != nil {
		return nil, false, err
	}
	room := "hall" // the old default
	if k, ok := doc["reverb_kind"].(string); ok {
		room = k
	}
	delete(doc, "reverb_kind")
	tracks, _ := doc["tracks"].([]any)
	var used []string
	for _, x := range tracks {
		t, _ := x.(map[string]any)
		used = append(used, str(t["id"]))
		clips, _ := t["clips"].([]any)
		for _, c := range clips {
			cm, _ := c.(map[string]any)
			used = append(used, str(cm["id"]))
		}
	}
	sections, _ := doc["sections"].([]any)
	for _, s := range sections {
		sm, _ := s.(map[string]any)
		used = append(used, str(sm["id"]))
	}
	fresh := func(prefix string) string {
		for n := 1; ; n++ {
			if id := fmt.Sprintf("%s%d", prefix, n); !slices.Contains(used, id) {
				used = append(used, id)
				return id
			}
		}
	}
	// "master" is the master strip's id from API 1.156: a track, clip or section that had it gets a fresh one
	rename := func(m map[string]any, prefix string) {
		if m != nil && str(m["id"]) == MasterID {
			m["id"] = fresh(prefix)
		}
	}
	for _, x := range tracks {
		t, _ := x.(map[string]any)
		rename(t, "t")
		clips, _ := t["clips"].([]any)
		for _, c := range clips {
			cm, _ := c.(map[string]any)
			rename(cm, "c")
		}
	}
	for _, s := range sections {
		sm, _ := s.(map[string]any)
		rename(sm, "s")
	}
	id := fresh("b")
	doc["buses"] = []any{map[string]any{"id": id, "kind": "fx", "name": "Reverb", "gain_db": 0, "mute": false,
		"effect": map[string]any{"type": "reverb", "room": room, "size": 100, "mix": 100}}}
	for _, x := range tracks {
		t, ok := x.(map[string]any)
		if !ok {
			continue
		}
		if r, ok := t["reverb"].(map[string]any); ok {
			t["sends"] = map[string]any{id: map[string]any{"on": r["on"], "send_db": r["send_db"], "pre": false}}
		}
		delete(t, "reverb")
		if a, ok := t["automation"].(map[string]any); ok {
			if lane, ok := a["reverb"]; ok {
				a["send:"+id] = lane
				delete(a, "reverb")
			}
		}
		if e, ok := t["eq"].(map[string]any); ok {
			t["eq"] = upgradeEQ(e)
		}
	}
	out, err := json.Marshal(doc)
	return out, true, err
}

// upgradeEQ is a 3-band EQ as 8 bands.
func upgradeEQ(e map[string]any) map[string]any {
	if _, ok := e["bands"]; ok {
		return e
	}
	band := func(kind string, hz, db any, q float64) map[string]any {
		return map[string]any{"type": kind, "hz": hz, "db": db, "q": q, "on": true}
	}
	bands := []any{band("low_shelf", e["low_hz"], e["low_db"], ShelfQ), band("bell", e["mid_hz"], e["mid_db"], 1),
		band("high_shelf", e["high_hz"], e["high_db"], ShelfQ)}
	for _, b := range NewBands()[3:] {
		bands = append(bands, b)
	}
	return map[string]any{"on": e["on"], "bands": bands}
}

func str(v any) string {
	s, _ := v.(string)
	return s
}
