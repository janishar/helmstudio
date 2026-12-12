package mixer

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// TestUpgradeRendersTheSame: a mix stored before API 1.158 (testdata/old_mix.json: every effect, a reverb send with a
// lane, two moved 3-band EQs, the plate room) upgrades to one FX bus and 8-band EQs, and every render mode builds the
// very graphs the old code built for it (testdata/old_mix_render.json, written by the code before plan 68): the same
// bytes out of ffmpeg.
func TestUpgradeRendersTheSame(t *testing.T) {
	old, _ := os.ReadFile("testdata/old_mix.json")
	d, err := Parse(old)
	if err != nil {
		t.Fatal(err)
	}
	if why := Check(d); why != "" {
		t.Fatal(why)
	}
	b := d.Buses
	if len(b) != 1 || b[0].ID != "b1" || b[0].Kind != "fx" || b[0].Name != "Reverb" || *b[0].Effect.Room != "plate" ||
		*b[0].Effect.Size != 100 || *b[0].Effect.Mix != 100 {
		t.Fatalf("%+v", b[0])
	}
	v, dr := d.Tracks[0], d.Tracks[1]
	if s := v.Sends["b1"]; s == nil || !s.On || s.SendDB != -18 || s.Pre || len(v.Automation["send:b1"]) != 2 || v.Automation["reverb"] != nil {
		t.Fatalf("%+v %+v", v.Sends, v.Automation)
	}
	want := []Band{{"low_shelf", 80, -4.5, ShelfQ, true, 0}, {"bell", 2500, 2.5, 1, true, 0}, {"high_shelf", 12000, -1, ShelfQ, true, 0}}
	if e := dr.EQ; !e.On || len(e.Bands) != 8 || !reflect.DeepEqual(e.Bands[:3], want) || !reflect.DeepEqual(e.Bands[3:], NewBands()[3:]) {
		t.Fatalf("%+v", dr.EQ)
	}
	var renders map[string][]Output
	data, _ := os.ReadFile("testdata/old_mix_render.json")
	_ = json.Unmarshal(data, &renders)
	for _, mode := range RenderModes {
		r, err := BuildRender(d, RenderOptions{Mode: mode, Inputs: inputs})
		if err != nil {
			t.Fatal(err)
		}
		old := mode
		if mode == "takes" { // API 1.154's takes, merged after the fixture: send's graphs
			old = "send"
		}
		if !reflect.DeepEqual(r.Outputs, renders[old]) {
			for i := range r.Outputs {
				t.Errorf("%s %d:\n got %s\nwant %s", mode, i, graphOf(r.Outputs[i]), graphOf(renders[old][i]))
			}
		}
	}
	// an upgraded doc stays as it is; a stored one round-trips
	again, _ := json.Marshal(d)
	if _, changed, _ := Upgrade(again); changed {
		t.Fatal("upgraded twice")
	}
	if back, _ := Parse(again); !same(back, d) {
		t.Fatal("round trip")
	}
	// the b1 a track already uses is skipped
	clash, _, _ := Upgrade([]byte(`{"reverb_kind":"room","sections":[{"id":"b1","name":"Intro","at":0}],"tracks":[],"master":{"gain_db":0,"lufs":null}}`))
	if d, err := Parse(clash); err != nil || d.Buses[0].ID != "b2" || *d.Buses[0].Effect.Room != "room" {
		t.Fatal(err, string(clash))
	}
}
