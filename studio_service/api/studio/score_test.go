package studio

import (
	"encoding/json"
	"testing"
)

// parseScore: section markers (% verse, %% [chorus], P:Bridge) with their first line, the first Q: line's BPM.
func TestParseScore(t *testing.T) {
	abc := "X:1\nQ:1/4=92\n% intro\nV: Vocal\n%% [chorus]\nP:Bridge\n% \nQ:1/4=60\n%%MIDI program 1\n"
	got, _ := json.Marshal(parseScore(abc, "full"))
	want := `{"abc":"` + "X:1\\nQ:1/4=92\\n% intro\\nV: Vocal\\n%% [chorus]\\nP:Bridge\\n% \\nQ:1/4=60\\n%%MIDI program 1\\n" +
		`","plan":"full","sections":[{"name":"Intro","line":3},{"name":"Chorus","line":5},{"name":"Bridge","line":6}],"tempo":92}`
	if string(got) != want {
		t.Fatal(string(got))
	}
	if s := parseScore("X:1\nQ:90\n", "melody"); s.Tempo == nil || *s.Tempo != 90 || len(s.Sections) != 0 {
		t.Fatal(s)
	}
	if s := parseScore("Q:1/4=1000\n", "full"); s.Tempo != nil {
		t.Fatal(*s.Tempo)
	}
	// plan 69 review: the same lines as web's tests/components/score-editor.test.tsx (lib/score.ts copies the regexp)
	sample := "%abc-2.1\n% made with seed 5, v2\n% verse\n%% [chorus]\n% [Bridge]\nP:pre chorus\n%%MIDI program 1\n%\n% 1 bar"
	if got, _ := json.Marshal(parseScore(sample, "full").Sections); string(got) !=
		`[{"name":"Verse","line":3},{"name":"Chorus","line":4},{"name":"Bridge","line":5},{"name":"Pre chorus","line":6}]` {
		t.Fatal(string(got))
	}
}

func TestScoreRefusal(t *testing.T) {
	for abc, want := range map[string]string{"": "Score empty", " \n": "Score empty", string(make([]byte, 65537)): "Score over 64 KB", "X:1": ""} {
		err := scoreRefusal(yue2Score, map[string]any{"score.abc": abc})
		if (err == nil) != (want == "") || err != nil && err.Error() != want {
			t.Errorf("%q: %v", abc[:min(len(abc), 5)], err)
		}
	}
	if scoreRefusal("yue2", nil) != nil {
		t.Fatal("another workflow")
	}
}
