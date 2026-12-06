package studio

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// copyDir copies the files of src into dst (no links in a pack).
func copyDir(t *testing.T, src, dst string) {
	t.Helper()
	err := filepath.WalkDir(src, func(p string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		if d.IsDir() {
			return os.MkdirAll(filepath.Join(dst, rel), 0o755)
		}
		data, err := os.ReadFile(p)
		if err == nil {
			err = os.WriteFile(filepath.Join(dst, rel), data, 0o644)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

// API 1.137: the built-in code-styles pack (Cutline) reads well; a pack with a link, a stray file, a style folder the
// manifest does not name or a style missing its thumb is broken; a pack of yours waits for plan 59 phase 5.
func TestCodeStylesPacks(t *testing.T) {
	builtIn, user := t.TempDir(), t.TempDir()
	real := filepath.Join("..", "..", "..", "plugins", "code-styles")
	copyDir(t, real, filepath.Join(builtIn, "code-styles"))
	bad := func(name string, change func(dir string)) {
		dir := filepath.Join(builtIn, name)
		copyDir(t, real, dir)
		raw, _ := os.ReadFile(filepath.Join(dir, "plugin.json"))
		_ = os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(strings.Replace(string(raw), `"code-styles"`, `"`+name+`"`, 1)), 0o644)
		change(dir)
	}
	bad("linked", func(dir string) { _ = os.Symlink("/etc/passwd", filepath.Join(dir, "styles", "cutline", "x.js")) })
	bad("stray", func(dir string) {
		_ = os.WriteFile(filepath.Join(dir, "styles", "cutline", "run.sh"), []byte("x"), 0o755)
	})
	bad("extra", func(dir string) {
		copyDir(t, filepath.Join(dir, "styles", "cutline"), filepath.Join(dir, "styles", "other"))
	})
	bad("no-thumb", func(dir string) { _ = os.Remove(filepath.Join(dir, "styles", "cutline", "thumb.webp")) })
	copyDir(t, real, filepath.Join(user, "mine"))
	raw, _ := os.ReadFile(filepath.Join(user, "mine", "plugin.json"))
	_ = os.WriteFile(filepath.Join(user, "mine", "plugin.json"), []byte(strings.Replace(string(raw), `"code-styles"`, `"mine"`, 1)), 0o644)
	settle(t, user)

	s := &Service{}
	s.SetPluginDirs([]string{builtIn})
	s.SetUserPluginDir(user)
	got, _ := s.readManifests(context.Background())
	if f := got["code-styles"]; f.Blocked != "" || f.M.Kind != "code-styles" || len(f.M.Styles) != 1 || f.M.Styles[0].Name != "cutline" {
		t.Fatalf("the built-in pack: %+v", f)
	}
	for _, name := range []string{"linked", "stray", "extra", "no-thumb"} {
		if _, seen := got[name]; seen {
			t.Fatalf("%s: a broken built-in is skipped", name)
		}
	}
	for name, why := range map[string]string{"linked": "is a link", "stray": "not a style pack file",
		"extra": "styles/other is not a style", "no-thumb": "has no thumb.webp"} {
		f, _ := s.readPlugin(context.Background(), filepath.Join(builtIn, name), "built_in")
		if f.Blocked != "broken" || !strings.Contains(*f.Problem, why) {
			t.Fatalf("%s: %+v", name, f.Problem)
		}
	}
	if f := got["mine"]; f.Blocked != "broken" || !strings.Contains(*f.Problem, "come in a later version") {
		t.Fatalf("yours waits for phase 5: %+v", f)
	}
}
