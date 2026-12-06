package studio

import (
	"archive/zip"
	"cmp"
	"context"
	"fmt"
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

// API 1.137: the built-in code-styles pack reads well; a pack with a link, a stray file, a style folder the manifest
// does not name or a style missing its thumb is broken; a folder pack of yours reads well (plan 59 phase 5).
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
	if f := got["code-styles"]; f.Blocked != "" || f.M.Kind != "code-styles" || len(f.M.Styles) != 16 || f.M.Styles[0].Name != "cutline" || f.M.Styles[15].Name != "free" {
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
	if f := got["mine"]; f.Blocked != "" || f.Origin != "yours" || len(f.M.Styles) != 16 {
		t.Fatalf("a folder pack of yours: %+v", f)
	}
}

// zipDir zips dir's files as entries under top (no folder entries), plus extra entries as given (name → body; a name
// ending "@" is a link).
func zipDir(t *testing.T, dir, file, top string, extra map[string]string) {
	t.Helper()
	out, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(out)
	_ = filepath.WalkDir(dir, func(p string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		w, _ := zw.Create(top + filepath.ToSlash(rel))
		data, _ := os.ReadFile(p)
		_, err = w.Write(data)
		return err
	})
	for name, body := range extra {
		h := &zip.FileHeader{Name: strings.TrimSuffix(name, "@")}
		if strings.HasSuffix(name, "@") {
			h.SetMode(os.ModeSymlink | 0o777)
		}
		w, _ := zw.CreateHeader(h)
		_, _ = w.Write([]byte(body))
	}
	if err := cmp.Or(zw.Close(), out.Close()); err != nil {
		t.Fatal(err)
	}
}

// Plan 59 phase 5: a .zip pack of yours unpacks with its folders; one with a `..` path, an absolute path or a link,
// or over the entry limit, is broken and never unpacked; yours with the built-in's own version is not used.
func TestCodeStylesZipPacks(t *testing.T) {
	builtIn, user, src := t.TempDir(), t.TempDir(), t.TempDir()
	real := filepath.Join("..", "..", "..", "plugins", "code-styles")
	copyDir(t, real, filepath.Join(builtIn, "code-styles"))
	pack := func(name, version string) string {
		dir := filepath.Join(src, name)
		copyDir(t, real, dir)
		raw, _ := os.ReadFile(filepath.Join(dir, "plugin.json"))
		text := strings.Replace(string(raw), `"name": "code-styles"`, `"name": "`+name+`"`, 1)
		text = strings.Replace(text, `"version": "1.1.0"`, `"version": "`+version+`"`, 1)
		_ = os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(text), 0o644)
		return dir
	}
	zipDir(t, pack("zipped", "2.0.0"), filepath.Join(user, "zipped.zip"), "zipped/", nil)
	zipDir(t, pack("flat", "2.0.0"), filepath.Join(user, "flat.zip"), "", nil)
	zipDir(t, pack("dotdot", "2.0.0"), filepath.Join(user, "dotdot.zip"), "", map[string]string{"styles/../../x.js": "x"})
	zipDir(t, pack("rooted", "2.0.0"), filepath.Join(user, "rooted.zip"), "", map[string]string{"/etc/x.js": "x"})
	zipDir(t, pack("linked", "2.0.0"), filepath.Join(user, "linked.zip"), "", map[string]string{"styles/cutline/x.js@": "/etc/passwd"})
	many := map[string]string{}
	for i := range 400 {
		many[fmt.Sprintf("styles/cutline/assets/a%d.json", i)] = "{}"
	}
	zipDir(t, pack("crowded", "2.0.0"), filepath.Join(user, "crowded.zip"), "", many)
	copyDir(t, pack("code-styles", "1.1.0"), filepath.Join(user, "code-styles")) // the built-in's name and version
	settle(t, user)

	s := &Service{}
	s.SetPluginDirs([]string{builtIn})
	s.SetUserPluginDir(user)
	got, _ := s.readManifests(context.Background())
	for _, name := range []string{"zipped", "flat"} {
		f := got[name]
		if f.Blocked != "" || len(f.M.Styles) != 16 {
			t.Fatalf("%s: %+v %v", name, f.Problem, f.Blocked)
		}
		if _, err := os.Stat(filepath.Join(f.Dir, "styles", "brushtale", "fonts", "YujiBoku-Regular.ttf")); err != nil {
			t.Fatalf("%s: its folders unpacked: %v", name, err)
		}
	}
	for name, why := range map[string]string{"dotdot": "points outside", "rooted": "points outside", "linked": "points outside",
		"crowded": "more than 400 files"} {
		f := got[name]
		if f.Blocked != "broken" || !strings.Contains(*f.Problem, why) || f.M.Kind != "code-styles" {
			t.Fatalf("%s: %v %v %s", name, f.Blocked, f.Problem, f.M.Kind)
		}
		if left, _ := filepath.Glob(filepath.Join(os.TempDir(), "helm-plugins", name+"-*", "*")); len(left) > 0 {
			t.Fatalf("%s: unpacked into %v", name, left)
		}
	}
	if f := got["code-styles"]; f.Origin != "built_in" || f.Problem == nil || !strings.Contains(*f.Problem, "built-in's version 1.1.0") {
		t.Fatalf("the built-in keeps its own version: %+v", f)
	}
}
