package studio

import (
	"strings"
	"testing"

	"github.com/helmstudio/studio_service/api/studio/message"
)

// One turn's files stay within maxFileText in all: the newest win (a turn of joined steers can't pass NATS's 1 MB).
func TestTurnFilesNewestWithinLimit(t *testing.T) {
	if turnFiles(nil) != nil {
		t.Fatal("none")
	}
	var files []message.AssistantFile
	for i := range 20 {
		files = append(files, message.AssistantFile{Name: string(rune('a' + i)), Text: strings.Repeat("x", 25000)})
	}
	got := turnFiles(files)
	if len(got) != 2 || got[0].Name != "s" || got[1].Name != "t" {
		t.Fatalf("%d %v", len(got), got[0].Name)
	}
	for i := range files {
		files[i].Text = "x"
	}
	if got := turnFiles(files); len(got) != 16 || got[0].Name != "e" {
		t.Fatalf("%d", len(got))
	}
}
