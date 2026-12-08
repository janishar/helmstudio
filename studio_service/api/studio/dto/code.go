package dto

import (
	"cmp"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

// Code shots (API 1.137, plan 59 phase 2; contracts/README.md "Code shots: the writer").

// CodeWriter is a writer model: a provider name and its model.
type CodeWriter struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
}

// CodeStyleRef is a style: its pack, its name in the pack and the pack's version.
type CodeStyleRef struct {
	Pack    string `json:"pack"`
	Name    string `json:"name"`
	Version string `json:"version"`
}

// CodeShot is POST /code/shots.
type CodeShot struct {
	Style       string            `json:"style"`
	Prompt      string            `json:"prompt"`
	Options     map[string]any    `json:"options"`
	Texts       map[string]any    `json:"texts"`
	Inputs      map[string]string `json:"inputs"`
	Width       *int              `json:"width"`
	Height      *int              `json:"height"`
	FPS         *int              `json:"fps"`
	LengthS     *float64          `json:"length_s"`
	StillsFirst *bool             `json:"stills_first"`
	Sound       *string           `json:"sound"` // plan 59 phase 6: off (absent), music, music_effects
	Writer      *CodeWriter       `json:"writer"`
	Seed        *int64            `json:"seed"`
	SessionID   *string           `json:"session_id"`
	Plan        bool              `json:"plan"`
}

var (
	codeStyleRe = regexp.MustCompile(`^([a-z][a-z0-9-]{0,22}/)?[a-z][a-z0-9-]{0,30}(@[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?)?$`)
	codeFieldRe = regexp.MustCompile(`^[a-z][a-z0-9_]{0,31}$`)
	// CodeFPS are a code shot's frame rates.
	CodeFPS = []int{24, 25, 30, 60}
	// CodeSounds are the Sound chip's values (plan 59 phase 6).
	CodeSounds = []string{"off", "music", "music_effects"}
)

// Validate checks the shape (the style's own options, texts and inputs are the service's).
func (b *CodeShot) Validate() string {
	switch {
	case !codeStyleRe.MatchString(b.Style):
		return "style: a style's name, pack/name or pack/name@version"
	case strings.TrimSpace(b.Prompt) == "" || utf8.RuneCountInString(b.Prompt) > 8000:
		return "prompt: 1 to 8000 characters"
	case len(b.Options) > 12 || len(b.Texts) > 6 || len(b.Inputs) > 6:
		return "at most 12 options, 6 texts and 6 inputs"
	case b.FPS != nil && !slices.Contains(CodeFPS, *b.FPS):
		return "fps: must be one of 24, 25, 30, 60"
	case b.LengthS != nil && (*b.LengthS < 2 || *b.LengthS > 1200):
		return "length_s: 2 to 1200"
	case b.Seed != nil && (*b.Seed < 0 || *b.Seed > 4294967295):
		return "seed: 0 to 4294967295"
	case b.Sound != nil && !slices.Contains(CodeSounds, *b.Sound):
		return "sound: off, music or music_effects"
	case b.Writer != nil && (b.Writer.Provider == "" || b.Writer.Model == "" || len(b.Writer.Provider) > 80 || len(b.Writer.Model) > 200):
		return "writer: a provider and its model"
	}
	w, h := 1920, 1080
	if b.Width != nil {
		w = *b.Width
	}
	if b.Height != nil {
		h = *b.Height
	}
	if why := CodeSize(w, h); why != "" {
		return why
	}
	for name, v := range b.Texts {
		if !codeFieldRe.MatchString(name) {
			return "texts: " + name + " is not a field name"
		}
		switch x := v.(type) {
		case string:
			if utf8.RuneCountInString(x) > 2000 {
				return "texts: " + name + " over 2000 characters"
			}
		case []any:
			if len(x) > 200 {
				return "texts: " + name + " over 200 lines"
			}
			for _, line := range x {
				if s, ok := line.(string); !ok || utf8.RuneCountInString(s) > 200 {
					return "texts: " + name + " lines are text up to 200 characters"
				}
			}
		default:
			return "texts: " + name + " must be text or lines"
		}
	}
	for name := range b.Inputs {
		if !codeFieldRe.MatchString(name) {
			return "inputs: " + name + " is not an input name"
		}
	}
	return ""
}

// CodeEdit is POST /takes/{take_id}/code-edit (plan 59 phase 4): fields absent are the take's.
type CodeEdit struct {
	Change      *string        `json:"change"`
	Options     map[string]any `json:"options"`
	Texts       map[string]any `json:"texts"`
	Width       *int           `json:"width"`
	Height      *int           `json:"height"`
	FPS         *int           `json:"fps"`
	LengthS     *float64       `json:"length_s"`
	StillsFirst *bool          `json:"stills_first"`
	Sound       *string        `json:"sound"` // plan 59 phase 6: absent, the take's
	Plan        bool           `json:"plan"`
	// Block: a board's Code shot (API 1.138): its options and texts replace the take's, not go over them, so one it
	// no longer has is the style's default (never in a request)
	Block bool `json:"-"`
}

// Validate checks the shape as CodeShot's (the size is checked once the take's is known).
func (b *CodeEdit) Validate() string {
	if b.Change != nil && (strings.TrimSpace(*b.Change) == "" || utf8.RuneCountInString(*b.Change) > 2000) {
		return "change: 1 to 2000 characters"
	}
	if b.Width != nil && b.Height != nil {
		if why := CodeSize(*b.Width, *b.Height); why != "" {
			return why
		}
	}
	shot := CodeShot{Style: "x", Prompt: "x", Options: b.Options, Texts: b.Texts, Width: cmp.Or(b.Width, ptr(1920)),
		Height: cmp.Or(b.Height, ptr(1080)), FPS: b.FPS, LengthS: b.LengthS, Sound: b.Sound}
	if b.Width != nil && b.Height == nil || b.Width == nil && b.Height != nil {
		return "width and height: both or neither"
	}
	return shot.Validate()
}

func ptr[T any](v T) *T { return &v }

// CodeMaxPixels is a code shot's most pixels (3840 × 2160).
const CodeMaxPixels = 3840 * 2160

// CodeSize is why w × h is not a code shot size, "" when it is (API 1.138, contracts/code/manifest.schema.json): any
// even size, 320 to 3840 a side, at most 3840 × 2160 pixels.
func CodeSize(w, h int) string {
	switch {
	case w < 320 || h < 320 || w > 3840 || h > 3840 || w%2 != 0 || h%2 != 0:
		return fmt.Sprintf("Size: %d × %d: even sides, 320 to 3840", w, h)
	case w*h > CodeMaxPixels:
		return fmt.Sprintf("Size: %d × %d is over 3840 × 2160 pixels", w, h)
	}
	return ""
}

// CodeGo is POST /runs/{run_id}/code.
type CodeGo struct {
	Action string  `json:"action"`
	Note   *string `json:"note"`
}

// Validate checks the shape.
func (b *CodeGo) Validate() string {
	switch {
	case b.Action != "render" && b.Action != "fix" && b.Action != "retry":
		return "action: render, fix or retry"
	case b.Action == "fix" && (b.Note == nil || strings.TrimSpace(*b.Note) == ""):
		return "note: the change, one line"
	case b.Note != nil && utf8.RuneCountInString(*b.Note) > 2000:
		return "note: at most 2000 characters"
	}
	return ""
}

// CodeStill is one still of a code shot's latest round.
type CodeStill struct {
	T   float64 `json:"t"`
	URL string  `json:"url"`
}

// CodeChunks are a render's chunks stored / planned.
type CodeChunks struct {
	Done int `json:"done"`
	Of   int `json:"of"`
}

// RunCode is Run.code: where a code shot is.
type RunCode struct {
	Step      string       `json:"step"`
	Round     int          `json:"round"`
	Segment   *int         `json:"segment,omitempty"`
	Segments  *int         `json:"segments,omitempty"`
	Stills    []CodeStill  `json:"stills,omitempty"`
	Style     CodeStyleRef `json:"style"`
	TokensIn  int          `json:"tokens_in"`
	TokensOut int          `json:"tokens_out"`
	Budget    int          `json:"budget"`
	Writer    *CodeWriter  `json:"writer"`
	Note      *string      `json:"note,omitempty"`
	Chunks    *CodeChunks  `json:"chunks,omitempty"`
	Kept      bool         `json:"kept,omitempty"` // plan 59 phase 4: a failed write kept its page (Fix)
	// plan 59 phase 6: the Sound chip (absent: off) and its chained runs
	Sound     string   `json:"sound,omitempty"`
	SoundRuns []string `json:"sound_runs,omitempty"`
}

// RunPlanCode is RunPlan.code: a code shot's cost.
type RunPlanCode struct {
	WriteS  int     `json:"write_s"`
	RenderS int     `json:"render_s"`
	Tokens  int     `json:"tokens"`
	Budget  int     `json:"budget"`
	Workers int     `json:"workers"`
	PeakGB  float64 `json:"peak_gb"`
	Fits    *string `json:"fits"`
	SoundS  int     `json:"sound_s,omitempty"` // plan 59 phase 6: the music and effects runs
}

// CodeStyleInput is a style's input.
type CodeStyleInput struct {
	Name     string `json:"name"`
	Label    string `json:"label"`
	Accepts  string `json:"accepts"`
	Optional bool   `json:"optional"`
}

// CodeStyleText is a style's text field.
type CodeStyleText struct {
	Name    string `json:"name"`
	Label   string `json:"label"`
	Max     int    `json:"max"`
	Rows    *int   `json:"rows,omitempty"`
	Credits bool   `json:"credits,omitempty"` // API 1.151: rows of "Role: Name"
}

// CodeStyle is one style of a code-styles pack that is on.
type CodeStyle struct {
	Pack     string           `json:"pack"`
	Name     string           `json:"name"`
	Version  string           `json:"version"`
	Title    string           `json:"title"`
	Dim      string           `json:"dim"`
	For      string           `json:"for"`
	ThumbURL string           `json:"thumb_url"`
	Options  []map[string]any `json:"options"`
	Inputs   []CodeStyleInput `json:"inputs"`
	Texts    []CodeStyleText  `json:"texts"`
	// StillsFirst is the style's own default (absent: on for 3D and shots over 20 s; plan 59 phase 5)
	StillsFirst *bool `json:"stills_first,omitempty"`
	// Sound is what its Sound chip can make: music, effects (plan 59 phase 6)
	Sound []string `json:"sound,omitempty"`
	// LoopURL is its pack's loop.webp, the picker's 3 s loop (alpha.11 row 18); absent without one
	LoopURL *string `json:"loop_url,omitempty"`
}

// CodeStylePack is a pack of the list, its section in the picker (alpha.11 row 18).
type CodeStylePack struct {
	Name    string `json:"name"`
	Title   string `json:"title"`
	Version string `json:"version"`
	Origin  string `json:"origin"` // built_in | yours
}

// CodeStyleGuide is GET /code/styles/{pack}/{name}/guide (alpha.11 row 18).
type CodeStyleGuide struct {
	Pack  string `json:"pack"`
	Name  string `json:"name"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

// CodeStyleList is GET /code/styles.
type CodeStyleList struct {
	Styles []CodeStyle     `json:"styles"`
	Packs  []CodeStylePack `json:"packs"`  // alpha.11 row 18: the styles' packs in the list's order
	Recent []string        `json:"recent"` // alpha.11 row 18: <pack>/<name> of the caller's last code takes, newest first
}

// TakeCodeBundle is GET /takes/{take_id}/code.
type TakeCodeBundle struct {
	Manifest map[string]any `json:"manifest"`
	URL      string         `json:"url"`
}
