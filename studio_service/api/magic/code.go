package magic

import (
	"fmt"
	"regexp"
	"slices"
	"unicode/utf8"
)

// Code shots in Magic (API 1.138, plan 60; contracts/README.md "Magic: code shots"): a video block whose model is a
// code workflow is a Code shot; its request.code holds the style and what the style takes.

// CodeModels are the code workflows' ids: the real one and the test stack's fake (studio runs whichever is published).
var CodeModels = []string{"code-shot", "echo-code"}

var (
	codeStyleRef = regexp.MustCompile(`^[a-z][a-z0-9-]{0,22}/[a-z][a-z0-9-]{0,30}$`)
	codeField    = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
)

// IsCode is whether block b is a Code shot.
func IsCode(b *Block) bool {
	m, _ := b.Request["model"].(string)
	return b.Kind == "video" && slices.Contains(CodeModels, m)
}

// Code is a Code shot's request.code ({} when absent or not an object).
func Code(b *Block) map[string]any {
	c, _ := b.Request["code"].(map[string]any)
	if c == nil {
		return map[string]any{}
	}
	return c
}

// checkCode is "" or why block b's request.code or count breaks the rules (MagicCode's shape; the style's own
// options, texts and inputs are checked at the run).
func checkCode(where string, b *Block) string {
	raw, has := b.Request["code"]
	if !IsCode(b) {
		if has {
			return where + ": request.code is a Code shot's"
		}
		return ""
	}
	if n, _ := b.Request["count"].(float64); n > 1 {
		return where + ": Code shots make one take"
	}
	if !has {
		return ""
	}
	c, ok := raw.(map[string]any)
	if !ok {
		return where + ": request.code is an object"
	}
	for k, v := range c {
		switch k {
		case "style":
			if s, ok := v.(string); !ok || !codeStyleRef.MatchString(s) {
				return where + ": request.code.style is <pack>/<name>"
			}
		case "stills_first":
			if _, ok := v.(bool); !ok {
				return where + ": request.code.stills_first is true or false"
			}
		case "options":
			m, ok := v.(map[string]any)
			if !ok || len(m) > 12 {
				return where + ": request.code.options: at most 12 option names to values"
			}
			for _, x := range m {
				switch x.(type) {
				case string, float64, bool:
				default:
					return where + ": request.code.options: at most 12 option names to values"
				}
			}
		case "texts":
			m, ok := v.(map[string]any)
			if !ok || len(m) > 6 {
				return where + ": request.code.texts: at most 6 texts"
			}
			for name, x := range m {
				if !codeField.MatchString(name) {
					return fmt.Sprintf("%s: request.code.texts: %s is not a text name", where, name)
				}
				if why := codeText(x); why != "" {
					return fmt.Sprintf("%s: request.code.texts.%s %s", where, name, why)
				}
			}
		case "inputs":
			m, ok := v.(map[string]any)
			if !ok || len(m) > 6 {
				return where + ": request.code.inputs: at most 6 picks"
			}
			for name, x := range m {
				pick, _ := x.(map[string]any)
				_, asset := pick["asset"].(string)
				_, block := pick["block"].(string)
				if !codeField.MatchString(name) || asset == block {
					return where + ": request.code.inputs." + name + " is a pick: {asset} or {block, part}"
				}
			}
		default:
			return where + ": request.code: unknown field " + k
		}
	}
	return ""
}

// codeText is "" or why a text value is not one line (up to 2000 characters) or lines (up to 200 of 200).
func codeText(v any) string {
	switch x := v.(type) {
	case string:
		if utf8.RuneCountInString(x) <= 2000 {
			return ""
		}
	case []any:
		if len(x) <= 200 && !slices.ContainsFunc(x, func(l any) bool {
			s, ok := l.(string)
			return !ok || utf8.RuneCountInString(s) > 200
		}) {
			return ""
		}
	}
	return "must be text up to 2000 characters or up to 200 lines"
}
