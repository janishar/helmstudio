package studio

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/registry"
)

// API 1.121: a guide lists its files' names; one is read whole; an unknown family or file is 404 in words; a file
// over the limits is dropped and the guide kept.
func TestModelGuideFiles(t *testing.T) {
	r := &registry.Registry{}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	_ = r.SetHost("mac.torch", []byte(`{"host": "mac", "env": "torch", "state": "idle", "run_id": null, "updated_at": "`+now+`"}`))
	_ = r.SetRegistry("mac.torch.guides", []byte(`{"published_at": "`+now+`", "guides": [{"family": "minimax-h3",
		"title": "MiniMax H3", "card": "c", "guide": "## Card", "recipes": [],
		"files": {"ref-en.txt": "# Ref", "base-en.txt": "# Base", "x.pdf": "no", "big.md": "`+strings.Repeat("y", 65537)+`"}}]}`))
	s := &Service{registry: r}
	g, err := s.GetModelGuide("minimax-h3")
	if err != nil || !slices.Equal(g.Files, []string{"base-en.txt", "ref-en.txt"}) {
		t.Fatalf("files %v, %v", g.Files, err)
	}
	f, err := s.GetModelGuideFile("minimax-h3", "ref-en.txt")
	if err != nil || f.Text != "# Ref" || f.Title != "MiniMax H3" || f.File != "ref-en.txt" {
		t.Fatalf("file %+v, %v", f, err)
	}
	for _, c := range [][3]string{{"nope", "a.md", "no guide for nope"}, {"minimax-h3", "x.pdf", "no file x.pdf in the minimax-h3 guide"}} {
		if _, err := s.GetModelGuideFile(c[0], c[1]); err == nil || !strings.Contains(err.Error(), c[2]) {
			t.Fatalf("%v: %v", c, err)
		}
	}
}
