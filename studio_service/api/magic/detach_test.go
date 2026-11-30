package magic

import (
	"encoding/json"
	"slices"
	"testing"

	"github.com/helmstudio/studio_service/api/timeline"
)

// API 1.115: Send puts a shot's mute and level on its V1 clip, sends an off shot as an empty slot of its length (its
// joins left out), leaves an off voice out, and a detached sound (a sound block on Shot 1's video take) plays that
// take's sound linked to Shot 1's clip; the sequence passes the Timeline's rules.
func TestSendOffAndSound(t *testing.T) {
	d := sendBoard()
	for _, b := range d.Blocks {
		b.Request = map[string]any{"kind": b.Kind}
	}
	ops := []string{`{"op":"block","id":"s1","set":{"gain_db":-6}}`, `{"op":"detach","id":"s1","new_id":"snd"}`,
		`{"op":"block","id":"s3","set":{"mute":true}}`, `{"op":"block","id":"s2","set":{"off":true}}`,
		`{"op":"block","id":"v1","set":{"off":true}}`}
	for _, raw := range ops {
		var head struct{ Op string }
		_ = json.Unmarshal([]byte(raw), &head)
		r := Apply(d, Op{Name: head.Op, Raw: json.RawMessage(raw)})
		if r.Error != "" || Check(r.Doc) != "" {
			t.Fatalf("%s: %q %q", raw, r.Error, Check(r.Doc))
		}
		d = r.Doc
	}
	out := BuildSend(d, sendTakes(), nil, nil, true)
	v1 := out.Doc.Tracks[0].Clips
	s1, s3 := v1[slices.IndexFunc(v1, func(c timeline.Clip) bool { return c.TakeID != nil && *c.TakeID == tA })], timeline.Clip{}
	for _, c := range v1[1:] {
		if c.TakeID != nil && *c.TakeID == tA {
			s3 = c
		}
	}
	if s1.Mute == nil || !*s1.Mute || s1.GainDB != nil || s3.Mute == nil || !*s3.Mute {
		t.Fatalf("shot sound: s1 %+v s3 %+v", s1, s3)
	}
	for _, c := range v1 {
		if c.TakeID != nil && *c.TakeID == tB {
			t.Fatalf("an off shot sent its take: %+v", c)
		}
	}
	var sounds []timeline.Clip
	for _, tr := range out.Doc.Tracks[1:] {
		sounds = append(sounds, tr.Clips...)
	}
	if len(sounds) != 1 || *sounds[0].TakeID != tA || sounds[0].Link == nil || *sounds[0].Link != s1.ID ||
		sounds[0].GainDB == nil || *sounds[0].GainDB != -6 {
		t.Fatalf("sounds: %+v", sounds)
	}
	takes := sendTakes()
	if _, probs := timeline.Normalize(out.Doc, takes, nil); probs != nil {
		t.Fatalf("not a sequence: %v", probs)
	}
}
