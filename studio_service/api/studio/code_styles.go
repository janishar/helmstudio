package studio

import (
	"io/fs"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Plugin kind code-styles (API 1.137, plan 59; contracts/README.md "Code shots: the writer"): a pack of code shot
// styles, static files only, built in (plugins/) or yours (~/.helm/plugins: a folder or a .zip, phase 5). The built-in
// pack is on from its first scan and an admin may turn it off; yours stays off until an admin turns it on.

// codeStyle is plugins/manifest.schema.json $defs/codeStyle (options, inputs and texts kept as written).
type codeStyle struct {
	Name        string           `json:"name"`
	Title       string           `json:"title"`
	Dim         string           `json:"dim"`
	For         string           `json:"for"`
	Options     []map[string]any `json:"options"`
	Inputs      []map[string]any `json:"inputs"`
	Texts       []map[string]any `json:"texts"`
	Tokens      map[string]int   `json:"tokens"`
	DrawMS      *float64         `json:"draw_ms,omitempty"`
	StillsFirst *bool            `json:"stills_first,omitempty"`
	Sound       *codeStyleSound  `json:"sound,omitempty"` // plan 59 phase 6
}

// codeStyleSound is a style's sound line (plan 59 phase 6): the music model's style, the int option that is its BPM,
// and an effect's prompt per cue type of the page's window.EV.
type codeStyleSound struct {
	Music     string            `json:"music"`
	BPMOption string            `json:"bpm_option,omitempty"`
	Effects   map[string]string `json:"effects"`
}

var cueTypeRe = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)

// soundProblem is why a style's sound can't be used, or "".
func soundProblem(st codeStyle) string {
	sd := st.Sound
	if sd == nil {
		return ""
	}
	if sd.Music == "" || len([]rune(sd.Music)) > 400 || len(sd.Effects) > 6 {
		return "style " + st.Name + ": sound needs music (up to 400 characters) and at most 6 effects"
	}
	for cue, prompt := range sd.Effects {
		if !cueTypeRe.MatchString(cue) || prompt == "" || len([]rune(prompt)) > 200 {
			return "style " + st.Name + ": effect " + cue + " needs a cue name and a prompt up to 200 characters"
		}
	}
	if sd.BPMOption != "" && !slices.ContainsFunc(st.Options, func(o map[string]any) bool {
		return o["name"] == sd.BPMOption && o["type"] == "int"
	}) {
		return "style " + st.Name + ": bpm_option " + sd.BPMOption + " is not an int option"
	}
	return ""
}

const (
	codePackFiles = 400
	codePackBytes = 60 << 20
	codeZipMax    = 25 << 20 // a .zip of yours
)

var (
	styleNameRe    = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
	codePackFileRe = regexp.MustCompile(`^(plugin\.json|README\.md|LICENSE(\.txt|\.md)?|styles/[a-z][a-z0-9-]{0,30}/(` +
		`GUIDE\.md|index\.html|thumb\.webp|loop\.webp|[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.(js|mjs|css|json)` +
		`|fonts/[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.(woff2|ttf|otf|txt)` +
		`|assets/[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\.(png|jpg|webp|svg|json)))$`)
)

// codeStylesProblem is why a code-styles manifest can't be used, or "" (the schema's rules a scan can trip on).
func codeStylesProblem(m *manifest) string {
	text := func(v string, max int) bool { return v != "" && len([]rune(v)) <= max }
	switch {
	case m.Format == nil || *m.Format != 1 || !text(m.Licence, 60) || len(m.Styles) < 1 || len(m.Styles) > 24:
		return "a code-styles pack needs format 1, licence and 1-24 styles"
	case m.URL != "" || m.Health != "" || m.Start != nil || m.Provider != nil || m.Tools != nil || m.Run != nil ||
		m.When != "" || m.Recipes != nil:
		return "a code-styles pack is static files: no url, health, start, run, provider, tools, when or recipes"
	}
	seen := map[string]bool{}
	for _, st := range m.Styles {
		if !styleNameRe.MatchString(st.Name) || seen[st.Name] || !text(st.Title, 40) || !text(st.For, 120) ||
			(st.Dim != "2d" && st.Dim != "3d") || len(st.Options) > 12 || len(st.Inputs) > 6 || len(st.Texts) > 6 {
			return "each style needs a name of its own, title, for, dim 2d or 3d, at most 12 options, 6 inputs, 6 texts"
		}
		seen[st.Name] = true
		if why := soundProblem(st); why != "" {
			return why
		}
	}
	return ""
}

// codePackFolderProblem is why a code-styles pack's folder can't be used, or "": static files with plain names, no
// links, at most 400 files and 60 MB, each style with GUIDE.md, index.html and thumb.webp, no style folder the
// manifest does not name.
func codePackFolderProblem(dir string, m *manifest) string {
	var files []string
	var total int64
	why := ""
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, path)
		rel = filepath.ToSlash(rel)
		switch {
		case d.Type()&fs.ModeSymlink != 0:
			why = rel + " is a link"
		case d.IsDir():
			return nil
		case !d.Type().IsRegular() || !codePackFileRe.MatchString(rel):
			why = rel + " is not a style pack file"
		default:
			info, err := d.Info()
			if err != nil {
				return err
			}
			files, total = append(files, rel), total+info.Size()
		}
		if why != "" {
			return fs.SkipAll
		}
		return nil
	})
	switch {
	case err != nil:
		return "its folder can't be read"
	case why != "":
		return why
	case len(files) > codePackFiles || total > codePackBytes:
		return "over 400 files or 60 MB"
	}
	names := map[string]bool{}
	for _, st := range m.Styles {
		names[st.Name] = true
		for _, need := range []string{"GUIDE.md", "index.html", "thumb.webp"} {
			if !slices.Contains(files, "styles/"+st.Name+"/"+need) {
				return "style " + st.Name + " has no " + need
			}
		}
	}
	for _, f := range files {
		if parts := strings.SplitN(f, "/", 3); parts[0] == "styles" && !names[parts[1]] {
			return "styles/" + parts[1] + " is not a style of plugin.json"
		}
	}
	return ""
}
