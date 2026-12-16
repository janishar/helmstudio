package studio

import "testing"

// TestStretchChannels: a version keeps its source's channels, at most 2 (the runner mixes more down to stereo).
func TestStretchChannels(t *testing.T) {
	for in, want := range map[int]int{1: 1, 2: 2, 6: 2} {
		if got := stretchChannels(&in); got == nil || *got != want {
			t.Fatalf("%d channels: %v", in, got)
		}
	}
	if stretchChannels(nil) != nil {
		t.Fatal("unknown stays unknown")
	}
}
