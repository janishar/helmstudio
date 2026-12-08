package studio

import (
	"testing"

	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/studio/dto"
)

// API 1.150 (contracts/README.md, Stems): a stem is kept only on a split workflow's output with a source take; studio
// sets stem_of, never the runner.
func TestFileStem(t *testing.T) {
	str := func(s string) *string { return &s }
	src, other := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	cases := []struct {
		workflow string
		stem     *string
		lineage  []string
		kept     bool
	}{
		{"split", str("vocals"), []string{src}, true},
		{"echo-split-6", str("piano"), []string{src}, true},
		{"echo-music", str("vocals"), []string{src}, false}, // not a split
		{"split", str("kazoo"), []string{src}, false},       // not a part
		{"split", str("drums"), nil, false},                 // no source take
		{"split", nil, []string{src}, false},
	}
	for _, c := range cases {
		a := &gallerydto.AudioInfo{DurationS: 1, Stem: c.stem, StemOf: &other}
		got := fileStem(c.workflow, a, c.lineage)
		switch {
		case got != c.kept:
			t.Fatalf("%s %v: kept %v", c.workflow, c.stem, got)
		case c.kept && (a.StemOf == nil || *a.StemOf != src || *a.Stem != *c.stem):
			t.Fatalf("%s: stem_of %v", c.workflow, a.StemOf)
		case !c.kept && (a.Stem != nil || a.StemOf != nil):
			t.Fatalf("%s %v: not dropped", c.workflow, c.stem)
		}
	}
	if fileStem("split", nil, []string{src}) {
		t.Fatal("no audio")
	}
}

// create_mix with stem takes: a track per stem named by its part, its stem set.
func TestFromTakesNamesStems(t *testing.T) {
	stem, src := "drums", "11111111-1111-4111-8111-111111111111"
	takes := map[string]dto.MixTake{
		"a": {ID: "a", Title: "Hill theme · Drums", DurationS: 3.2, Stem: &stem, StemOf: &src},
		"b": {ID: "b", Title: "Rain", DurationS: 2},
	}
	d, err := fromTakes([]string{"a", "b"}, takes, map[string]string{"a": "audio", "b": "audio"})
	if err != nil {
		t.Fatal(err)
	}
	if tr := d.Tracks[0]; tr.Name != "Drums" || tr.Stem == nil || *tr.Stem != "drums" {
		t.Fatalf("stem track: %+v", tr)
	}
	if tr := d.Tracks[1]; tr.Name != "Rain" || tr.Stem != nil {
		t.Fatalf("plain track: %+v", tr)
	}
}
