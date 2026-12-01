package studio

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Magic's assets (API 1.83, plan 39 phase E; contracts/README.md "Magic: assets and the storyboard"): Make views
// runs an image model once per view of an asset (its first sheet take as the reference, when it has one); magic_runs
// keeps each run against the asset with the view's name, and the projector adds its take to the asset's sheet.

// maxSheet is the takes an asset's sheet keeps (MagicAsset.sheet).
const maxSheet = 50

// viewWords is how a view of each kind of asset is asked for: one figure (or object) in one pose a picture, never a
// turnaround sheet ("character sheet", "in every view" made the models draw a grid of poses in each view; the
// reference then copied that grid into the others).
var viewWords = map[string]string{
	"character": "%s. %s. A single full-body figure, one pose only, centred, full colour, plain white background, no scenery. Not a character sheet, no other figures",
	"prop":      "%s. %s. The single object alone, centred, plain white background, no scenery. No other objects",
	"place":     "%s. %s. An establishing view of the place, no people",
}

// angleWords says the usual views plainly; any other name ("3/4 view", "smiling") is passed as it is.
var angleWords = map[string]string{
	"front":         "Front view, facing the camera",
	"side":          "Side view, in profile",
	"back":          "Back view, seen from behind",
	"full figure":   "Full-body view, standing, head to feet",
	"wide":          "Wide view",
	"reverse angle": "Reverse-angle view",
}

// Sheets (API 1.127, plan 51 phase 1; contracts/README.md "Magic: sheets and the Look book"): one picture of an asset
// with every angle the film needs, made by Make views with no views, first on the asset's sheet, a reference only.

// sheetNames are the sheet's view name of each kind.
var sheetNames = map[string]string{"character": "Turnaround", "prop": "Prop sheet", "place": "Place sheet"}

// isSheet is whether view names a sheet ("Sheet", "Turnaround", "Prop sheet", "Place sheet", any case).
func isSheet(view string) bool {
	switch strings.ToLower(strings.TrimSpace(view)) {
	case "sheet", "turnaround", "prop sheet", "place sheet":
		return true
	}
	return false
}

// sheetViews are the views a Make views call makes of a kind: none is its sheet; a sheet's other names its kind's
// name; each once.
func sheetViews(kind string, views []string) []string {
	if len(views) == 0 {
		return []string{sheetNames[kind]}
	}
	out := []string{}
	for _, v := range views {
		if isSheet(v) {
			v = sheetNames[kind]
		}
		if !slices.Contains(out, v) {
			out = append(out, v)
		}
	}
	return out
}

// sheetWords are the three sheets' prompts (plan 51 Sheets): who (name and note), the style words (the Look's, phase
// 2; empty for now) and, for a prop and a place, the key detail.
var sheetWords = map[string]string{
	"character": "%s. %sA character turnaround sheet in one square image, two rows. Top row: the same character four times, full body, head to feet, in its natural standing pose (a person in a relaxed A-pose; an animal standing on all fours as it naturally stands), same scale, feet on one floor line, evenly spaced: front view, left profile, right profile, back view. Bottom row: three equal panels of head-and-shoulders close-ups of the same character: facing the camera; head turned three-quarters toward the left edge of the picture; head turned three-quarters toward the right edge of the picture (the two turned heads face opposite ways). Plain light grey or white studio background, soft even light, no scenery, no props, no text or labels. The same face, hair, outfit and colours in every view.",
	"prop":      "%s. %sA prop design sheet in one square image, two rows. Top row: the same object four times at one scale on one base line, evenly spaced: front view, side view, back view, top view. Bottom row: a large close-up of its key detail%s, and beside it the object next to a plain grey human silhouette for scale. Plain light grey or white background, soft even light, no scenery, no hands, no text or labels. The same shape, materials and colours in every view.",
	"place":     "%s. %sA location sheet in one image, four equal panels in a two by two grid. Top left: a wide establishing view of the place. Top right: the reverse angle: the camera turned around 180 degrees, looking back toward where the first view's camera stood, so the far wall of the first view is not seen. Bottom left: a closer view of its key area%s. Bottom right: a simple top-down layout plan of the place, drawn as a clean line floor plan. The same place, light, weather and time of day in every panel, no people, no text or labels.",
}

// assetWho is an asset's name with its note ("Mara (a girl of 10, yellow raincoat)").
func assetWho(a *magic.Asset) string {
	if note := strings.TrimSpace(deref(a.Note)); note != "" {
		return a.Name + " (" + note + ")"
	}
	return a.Name
}

// sheetLayout is what a sheet of each kind shows, in a reference picture's role line (sheetWords' layout; owner
// 2026-12-01: "describe the image, it is a turnaround image"; Qwen-Image-2.1's prompt rewriter: one role line per
// input picture).
var sheetLayout = map[string]string{
	"character": "the turnaround sheet of {name}: one character shown in several views (top row four full-body views: front, left profile, right profile, back; bottom row three head close-ups: front, turned left, turned right)",
	"prop":      "the prop sheet of {name}: one object shown in several views (top row four views: front, side, back, top; bottom row a close-up of its detail and the object beside a grey human silhouette for scale)",
	"place":     "the location sheet of {name}: one place in four panels (wide, reverse angle, key area, top-down plan)",
}

// sheetCut is one cell of a sheet: its crop, its role words and the panel words that pick it (nil: the default).
type sheetCut struct {
	X, Y, W, H float64
	Words      string
	Pick       *regexp.Regexp
}

// cellWords matches any of the word lists' phrases, case-insensitive, whole words.
func cellWords(alts string) *regexp.Regexp { return regexp.MustCompile(`(?i)\b(?:` + alts + `)\b`) }

// The angle pick's word lists that more than one table uses (sheetCells, pictureWords).
var (
	backWords    = cellWords(`from behind|back view|rear view|back to (?:the )?camera|walks away|walking away|walk away`)
	sideWords    = cellWords(`in profile|profile (?:view|shot)|side view|side-on|from the side`)
	topWords     = cellWords(`top view|top-down|overhead shot|overhead view|bird's-eye|birds-eye`)
	reverseWords = cellWords(`reverse angle|reverse shot|reverse view`)
)

// sheetCells are the cells of each kind's sheet a frame's picture run sends, as a crop (Image inputs) and its role
// words (owner 2026-12-01: a panel came back as the sheets pasted together), the first the default: the panel's own
// words pick another (owner 2026-12-01: "yes build the angle pick from panel words"). A character: front, back (top
// row, fourth of four), left profile (second), the head close-up facing the camera (bottom row, first of three); a
// prop: front, side, back, top, the close-up of its detail (bottom row, left half); a place: wide, reverse angle (top
// right of its 2 × 2; never the plan).
var sheetCells = map[string][]sheetCut{
	"character": {
		{0, 0, 0.25, 0.5, "the front view of {name}", nil},
		{0.75, 0, 0.25, 0.5, "the back view of {name}", backWords},
		{0.25, 0, 0.25, 0.5, "the side view of {name}", sideWords},
		{0, 0.5, 1.0 / 3, 0.5, "a head close-up of {name}", cellWords(`close-up|close up|closeup|head shot|headshot`)},
	},
	"prop": {
		{0, 0, 0.25, 0.5, "the front view of {name}", nil},
		{0.25, 0, 0.25, 0.5, "the side view of {name}", sideWords},
		{0.5, 0, 0.25, 0.5, "the back view of {name}", cellWords(`from behind|back view|rear view`)},
		{0.75, 0, 0.25, 0.5, "the top view of {name}", topWords},
		{0, 0.5, 0.5, 0.5, "a close-up of the detail of {name}", cellWords(`close-up|close up|closeup|detail shot`)},
	},
	"place": {
		{0, 0, 0.5, 0.5, "the wide view of {name}", nil},
		{0.5, 0, 0.5, 0.5, "the reverse angle of {name}", reverseWords},
	},
}

// closeShot is a camera whose shot size is close ("Close, push in", "Extreme close"): a close-up (the director's
// shot sizes); the camera only, so an action's "close the door" stays.
var closeShot = regexp.MustCompile(`(?i)^\s*(?:extreme\s+)?close\b`)

// pickCell is the cell of cells that words pick: the one cell whose words match; the default (the first) when none
// or several do.
func pickCell(cells []sheetCut, words string) sheetCut {
	pick, n := cells[0], 0
	for _, c := range cells[1:] {
		if c.Pick.MatchString(words) {
			pick, n = c, n+1
		}
	}
	if n != 1 {
		return cells[0]
	}
	return pick
}

// sheetCuts are the cells of take, asset a's picture, a frame's run sends (b a frame of board d, take a sheet), one row
// each; nil otherwise. The cell is picked (pickCell) from the panel's camera, which is every asset's shot size, and
// the view words of the frame's prompt and the panel's action that are about a (ownWords); a character's back or side
// view goes after its front (owner 2026-12-01: "Want both"), so the face stays.
func sheetCuts(d magic.Doc, b *magic.Block, a *magic.Asset, take string) []sheetCut {
	cells, ok := sheetCells[a.Kind]
	if !ok || b.Kind != "frame" || !isSheet(a.Views[take]) {
		return nil
	}
	c := pickCell(cells, pickWords(d, b, a, cells))
	if a.Kind == "character" && c.Words != cells[0].Words && !strings.Contains(c.Words, "close-up") { // a back or side view
		return []sheetCut{cells[0], c}
	}
	return []sheetCut{c}
}

// pickWords are the words that pick asset a's cell (or picture) in block b's run: the panel's camera, which is every
// asset's shot size (one starting "Close" adds "close-up"), and the view phrases of the block's prompt and the panel's
// action that are about a (ownWords, cells' words).
func pickWords(d magic.Doc, b *magic.Block, a *magic.Asset, cells []sheetCut) string {
	pan, _ := b.Request["panel"].(map[string]any)
	camera := reqString(pan, "camera")
	words := camera + " " + ownWords(d, b, a, cells, reqString(b.Request, "prompt")+". "+reqString(pan, "action"))
	if closeShot.MatchString(camera) {
		words += " close-up"
	}
	return words
}

// Freeform assets (API 1.127, plan 52; contracts/README.md "Magic: freeform assets"): no sheet, each picture from its
// own prompt; a run sends one whole picture (owner 2026-12-01: "only one"), the one named for the view the panel's
// words pick, else the first.

// pictureWords are the angle pick's words by a freeform picture's view name (pictureKey).
var pictureWords = map[string]*regexp.Regexp{
	"back": backWords, "rear": backWords, "side": sideWords, "profile": sideWords, "top": topWords, "overhead": topWords,
	"reverse": reverseWords, "close-up": closeWords, "close up": closeWords, "closeup": closeWords, "detail": closeWords,
	"head": closeWords,
}

// closeWords pick a freeform asset's close-up: a character's and a prop's close-up words together.
var closeWords = cellWords(`close-up|close up|closeup|head shot|headshot|detail shot`)

// pictureKey is a view name's key in pictureWords: lower case, without a last " view", " angle" or " shot".
func pictureKey(view string) string {
	k := strings.ToLower(strings.TrimSpace(view))
	for _, end := range []string{" view", " angle", " shot"} {
		k = strings.TrimSuffix(k, end)
	}
	return k
}

// assetTake is the picture asset a sends in block b's run, whole: a freeform asset's the one its words pick among its
// first picture and those named for a view (pictureWords; the first of a name only), else its first; any other
// asset's its first sheet take (a frame cuts a sheet to its cell, sheetCell); "" with none.
func assetTake(d magic.Doc, b *magic.Block, a *magic.Asset) string {
	if len(a.Sheet) == 0 {
		return ""
	}
	if a.Kind != "freeform" {
		return a.Sheet[0]
	}
	cells := []sheetCut{{Words: a.Sheet[0]}} // Words: the take
	// one picture per word list: "Back" and "Rear view" are the same pick, the first counts
	seen := map[*regexp.Regexp]bool{pictureWords[pictureKey(a.Views[a.Sheet[0]])]: true}
	for _, t := range a.Sheet[1:] {
		if re := pictureWords[pictureKey(a.Views[t])]; re != nil && !seen[re] {
			seen[re] = true
			cells = append(cells, sheetCut{Words: t, Pick: re})
		}
	}
	if len(cells) == 1 {
		return a.Sheet[0]
	}
	return pickCell(cells, pickWords(d, b, a, cells)).Words
}

// freeformPrompt is what freeform picture i of a Make views call shows: its prompt, else the asset's note ("" none).
func freeformPrompt(a *magic.Asset, v *dto.MagicViewsCreate, i int) string {
	if i < len(v.Prompts) {
		if p := strings.TrimSpace(v.Prompts[i]); p != "" {
			return p
		}
	}
	return strings.TrimSpace(deref(a.Note))
}

// assetViews are the views a Make views call v makes of asset a (sheetViews; a freeform asset's, by name, "Main"
// when none); 422 for prompts on another kind, a freeform sheet or a freeform picture with no prompt.
func assetViews(a *magic.Asset, v *dto.MagicViewsCreate) ([]string, error) {
	if a.Kind != "freeform" {
		if len(v.Prompts) > 0 {
			return nil, network.NewUnprocessableError("prompts are for a freeform asset", nil)
		}
		return sheetViews(a.Kind, v.Views), nil
	}
	views := v.Views
	if len(views) == 0 {
		views = []string{"Main"}
	}
	if len(v.Prompts) > len(views) {
		return nil, network.NewUnprocessableError("prompts are at most one per view", nil)
	}
	for i, view := range views {
		switch {
		case isSheet(view):
			return nil, network.NewUnprocessableError("A freeform asset has no sheet.", nil)
		case freeformPrompt(a, v, i) == "":
			return nil, network.NewUnprocessableError(view+" needs a prompt", nil)
		}
	}
	return views, nil
}

// sheetCell is the crop and words of asset a's view-th row of take in a frame's run (sheetCuts; past the last, the
// last: the picked cell; below 0, every row's words joined, for one line naming all its tags, with the first's crop);
// nil otherwise. The crop and the role line agree.
func sheetCell(d magic.Doc, b *magic.Block, a *magic.Asset, take string, view int) (map[string]any, string) {
	cuts := sheetCuts(d, b, a, take)
	if cuts == nil {
		return nil, ""
	}
	n, words := min(max(view, 0), len(cuts)-1), []string{}
	c := cuts[n]
	for i, x := range cuts {
		if view < 0 || i == n {
			words = append(words, strings.ReplaceAll(x.Words, "{name}", a.Name))
		}
	}
	return map[string]any{"x": c.X, "y": c.Y, "w": c.W, "h": c.H}, andList(words)
}

// extraViews puts each character's second row (sheetCuts: its back or side after its front) into pics right after
// its first, while model w has picture slots free: an extra view drops first, never a front, another asset or the
// Look's key (owner 2026-12-01: "Want both").
func extraViews(d magic.Doc, b *magic.Block, w registry.Workflow, pics *magicPics) {
	lim := modelRefs(w)
	if lim == nil {
		return
	}
	room := min(lim.Images-len(pics.Refs), lim.Total-len(pics.Refs)-len(pics.Videos)-len(pics.Audios))
	for i := 0; i < len(pics.Refs) && i < len(pics.RefAssets) && room > 0; i++ {
		a := findAsset(d, pics.RefAssets[i])
		if a == nil || slices.Index(pics.RefAssets, a.ID) != i || len(sheetCuts(d, b, a, pics.Refs[i])) < 2 {
			continue
		}
		pics.Refs, pics.RefAssets = slices.Insert(pics.Refs, i+1, pics.Refs[i]), slices.Insert(pics.RefAssets, i+1, a.ID)
		room--
		i++
	}
}

// ownWords are the view phrases of text (cells' words) about asset a (owner 2026-12-01: "Nia watches Tom walk away"
// gave Nia her back view, and a wrong view loses the face, so when unsure the front stays). In each sentence (. ! ? ;)
// a phrase is the nearest board asset's named (by @handle or name) before it in its comma part, unless a watching word
// or and/then/but sits between ("Nia watches him walk away", "Nia waves at Tom and walks away": nobody's); else the
// one asset that part names; a part naming none: the sentence's one asset, else its first comma part's when that part
// is only a name ("Tom, watched by Nia, walks away"), else (a sentence naming none) the frame's one place. Anything
// else is nobody's. "from behind" counts only at a part's end ("Nia peeks out from behind the bus" is a direction).
func ownWords(d magic.Doc, b *magic.Block, a *magic.Asset, cells []sheetCut, text string) string {
	type mention struct {
		at, end int
		id      string
	}
	places := []string{}
	for _, r := range reqRefs(b.Request) {
		if x := findAsset(d, reqString(r, "asset")); x != nil && x.Kind == "place" && !slices.Contains(places, x.ID) {
			places = append(places, x.ID)
		}
	}
	// one is the asset of ms when they name only one, "" otherwise
	one := func(ms []mention) string {
		if len(ms) == 0 || slices.ContainsFunc(ms, func(m mention) bool { return m.id != ms[0].id }) {
			return ""
		}
		return ms[0].id
	}
	var own []string
	for _, s := range regexp.MustCompile(`[.!?;]`).Split(text, -1) {
		var all []mention
		for _, x := range d.Assets {
			alts := []string{}
			if x.Handle != "" {
				alts = append(alts, `@`+regexp.QuoteMeta(x.Handle)+`(?:[^\w-]|$)`)
			}
			if x.Name != "" {
				alts = append(alts, `\b`+regexp.QuoteMeta(x.Name)+`\b`)
			}
			if len(alts) == 0 {
				continue
			}
			for _, m := range regexp.MustCompile(`(?i)`+strings.Join(alts, "|")).FindAllStringIndex(s, -1) {
				all = append(all, mention{m[0], m[1], x.ID})
			}
		}
		// the longer first where two start together; a mention inside another's ("Tom" in "@tom-dad") is dropped
		slices.SortFunc(all, func(p, q mention) int {
			if p.at != q.at {
				return p.at - q.at
			}
			return q.end - p.end
		})
		var ms []mention
		for _, m := range all {
			if len(ms) == 0 || m.at >= ms[len(ms)-1].end {
				ms = append(ms, m)
			}
		}
		first := s
		if i := strings.Index(s, ","); i >= 0 {
			first = s[:i]
		}
		for _, c := range cells[1:] {
			for _, m := range c.Pick.FindAllStringIndex(s, -1) {
				if rest := strings.TrimSpace(s[m[1]:]); strings.EqualFold(s[m[0]:m[1]], "from behind") && rest != "" && rest[0] != ',' {
					continue
				}
				from := strings.LastIndex(s[:m[0]], ",") + 1
				to := len(s)
				if i := strings.Index(s[m[1]:], ","); i >= 0 {
					to = m[1] + i
				}
				part := slices.DeleteFunc(slices.Clone(ms), func(x mention) bool { return x.at < from || x.at >= to })
				before := slices.DeleteFunc(slices.Clone(part), func(x mention) bool { return x.at >= m[0] })
				who := ""
				switch {
				case len(before) > 0:
					if n := before[len(before)-1]; !notOwner.MatchString(s[n.end:m[0]]) {
						who = n.id
					}
				case len(part) > 0:
					who = one(part)
				case len(ms) > 0:
					if who = one(ms); who == "" && ms[0].at < len(first) && strings.TrimSpace(first) == strings.TrimSpace(s[ms[0].at:min(ms[0].end, len(first))]) {
						who = ms[0].id
					}
				case len(places) == 1:
					who = places[0]
				}
				if who == a.ID {
					own = append(own, s[m[0]:m[1]])
				}
			}
		}
	}
	return strings.Join(own, " ")
}

// notOwner are the words between a name and a view phrase that make the phrase another's: watching ("Nia watches him
// walk away") or a new clause ("Nia hands Tom the key and walks away").
var notOwner = regexp.MustCompile(`(?i)\b(?:watch\w*|sees?|seeing|saw|looks?\s+at|looking\s+at|stares?\s+at|staring\s+at|follow\w*|glances?\s+at|glancing\s+at|and|then|but)\b`)

// roleLine is the role line of tag, the reference picture take of asset a in block b's run, in the model's wording w
// (API 1.127): a sheet a frame of board d sends as cells by the cell's words (role_cell, sheetCell: the asset's view-th row), another sheet by its
// layout (role; a view named Sheet reads as its kind's), any other view as the asset (role_view); subject is its
// <Subject k> ("" none), note the asset's note where the model's line has one. "<image2> is the front view of Nia.".
func roleLine(w refWords, d magic.Doc, b *magic.Block, a *magic.Asset, take, tag, subject, note string, view int) string {
	key, layout := "role_view", ""
	if crop, cell := sheetCell(d, b, a, take, view); crop != nil {
		key, layout = "role_cell", cell
	} else if l, ok := sheetLayout[a.Kind]; ok && isSheet(a.Views[take]) {
		key, layout = "role", strings.ReplaceAll(l, "{name}", a.Name)
	}
	return w.fill(key, "{tag}", tag, "{name}", a.Name, "{subject}", subject, "{layout}", layout, "{note}", note)
}

// sheetStyle is the Look's words a sheet or named view of asset a takes (API 1.127): "Style: <words>." and, a place,
// "Palette: <colours>." (a person's or a thing's sheet takes no colours: they would tint its plain background); ""
// without a Look.
func sheetStyle(l *magic.LookBook, a *magic.Asset) string {
	if l == nil {
		return ""
	}
	var parts []string
	if w := strings.TrimSpace(l.Words); w != "" {
		parts = append(parts, "Style: "+w)
	}
	if a.Kind == "place" && len(l.Palette) > 0 {
		parts = append(parts, "Palette: "+colourNames(l))
	}
	return sentences(parts...)
}

// sheetPrompt is the prompt of asset a's sheet with the Look l's words (nil: none); detail is a prop's or place's
// key part (" (the brass clasp)").
func sheetPrompt(l *magic.LookBook, a *magic.Asset, detail string) string {
	style := sheetStyle(l, a)
	if style != "" {
		style += " "
	}
	if a.Kind == "character" {
		return fmt.Sprintf(sheetWords[a.Kind], assetWho(a), style)
	}
	if detail = strings.TrimSpace(detail); detail != "" {
		detail = " (" + detail + ")"
	}
	return fmt.Sprintf(sheetWords[a.Kind], assetWho(a), style, detail)
}

// sheetSize is a sheet's size at 2K (owner, 2026-12-01: "2k"): a character or prop 2048 square, a place (and a
// freeform picture: plan 52, "board shape") the board's shape at 2048 long side.
func sheetSize(kind string, t magic.Target) (float64, float64) {
	w, h := 1.0, 1.0
	if kind == "place" || kind == "freeform" {
		w, h = float64(t.Width), float64(t.Height)
	}
	k := 2048 / max(w, h)
	return math.Round(w * k), math.Round(h * k)
}

// sheetRef is the reference of a run of view on asset a: a sheet remade keeps its latest sheet's face (a new sheet goes
// in front, addView); anything else (or a first sheet) the asset's first sheet take; "" with an empty sheet.
func sheetRef(a *magic.Asset, view string) string {
	if isSheet(view) {
		for _, t := range a.Sheet {
			if isSheet(a.Views[t]) {
				return t
			}
		}
	}
	if len(a.Sheet) > 0 {
		return a.Sheet[0]
	}
	return ""
}

// framePicture is the take an asset picked as a first or last frame sends: its first sheet take that is not a sheet
// (a sheet is a reference only); 422 when it has only sheets, "" with none.
func framePicture(a *magic.Asset, end string) (string, error) {
	for _, t := range a.Sheet {
		if !isSheet(a.Views[t]) {
			return t, nil
		}
	}
	if len(a.Sheet) > 0 {
		return "", network.NewUnprocessableError(cmp.Or(a.Name, "@"+a.Handle)+" has only a sheet: add a Front view for a "+end+" frame", nil)
	}
	return "", nil
}

// viewPrompt is the prompt of one view of asset a ("Front", "Side"), or its sheet, with the Look l's words.
func viewPrompt(l *magic.LookBook, a *magic.Asset, view, detail string) string {
	if isSheet(view) {
		return sheetPrompt(l, a, detail)
	}
	angle, ok := angleWords[strings.ToLower(strings.TrimSpace(view))]
	if !ok {
		angle = view
	}
	out := fmt.Sprintf(viewWords[a.Kind], assetWho(a), angle)
	if style := sheetStyle(l, &magic.Asset{Kind: "character"}); style != "" { // a named view: the words only
		out = endSentence(out) + " " + style
	}
	return out
}

// addView puts take on asset id's sheet named view (first: at the front); false when the asset is gone, has it or its
// sheet is full.
func addView(d magic.Doc, id, take, view string, first bool) bool {
	a := findAsset(d, id)
	if a == nil || slices.Contains(a.Sheet, take) || len(a.Sheet) >= maxSheet {
		return false
	}
	if first {
		a.Sheet = append([]string{take}, a.Sheet...)
	} else if i := sameName(a, view); i >= 0 { // a freeform picture made again: the new one goes first of its name
		a.Sheet = slices.Insert(a.Sheet, i, take)
	} else {
		a.Sheet = append(a.Sheet, take)
	}
	if view != "" {
		if a.Views == nil {
			a.Views = map[string]string{}
		}
		a.Views[take] = view
	}
	return true
}

// sameName is the index of freeform asset a's first picture named view (any case), -1 with none or another kind.
func sameName(a *magic.Asset, view string) int {
	if a.Kind != "freeform" || view == "" {
		return -1
	}
	return slices.IndexFunc(a.Sheet, func(t string) bool { return strings.EqualFold(a.Views[t], view) })
}

// assetRuns are the board's Make views runs, the last 20 of each asset, oldest first.
func assetRuns(ctx context.Context, tx pgx.Tx, boardID string) ([]dto.MagicAssetRun, error) {
	rows, err := collect[magicRunRow](ctx, tx, `SELECT m.asset, m.run_id::text, m.inputs_hash, m.seed, m.via, m.label,
		m.created_at, r.workflow_id, r.status, r.progress, r.error,
		coalesce((SELECT array_agg(o.take_id::text ORDER BY o.idx) FROM run_outputs o JOIN takes t ON t.id = o.take_id
			AND t.deleted_at IS NULL WHERE o.run_id = m.run_id), '{}'), '{}'::text[], NULL::float8, NULL::int, NULL::text, NULL::text, NULL::float8, '{}'::float8[], NULL::int, NULL::int, NULL::int, NULL::text, NULL::text, false, NULL::jsonb, NULL::text
		FROM (SELECT *, row_number() OVER (PARTITION BY asset ORDER BY created_at DESC) AS n FROM magic_runs
			WHERE board_id = $1 AND asset IS NOT NULL) m
		JOIN runs r ON r.id = m.run_id AND r.deleted_at IS NULL
		WHERE m.n <= $2 ORDER BY m.created_at, m.run_id`, boardID, maxBlockRuns)
	out := []dto.MagicAssetRun{}
	for _, r := range rows {
		out = append(out, dto.MagicAssetRun{Asset: r.Block, View: deref(r.Label), RunID: r.RunID, Status: r.Status,
			Progress: runPercent(r.Progress), Error: r.Error, Takes: r.Takes, CreatedAt: r.CreatedAt})
	}
	return out, err
}

// viewBlocks are Make views' runs of asset a as image blocks (one per view of views, model "" the kind's first), as
// they run and as they are planned; v's size and advanced (API 1.98) go on every one, as a block's own. A freeform
// asset's views are its pictures, each drawn from its own prompt (freeformPrompt), never a sheet.
func viewBlocks(d magic.Doc, a *magic.Asset, v *dto.MagicViewsCreate, views []string, model string) []*magic.Block {
	var out []*magic.Block
	for i, view := range views {
		prompt := viewPrompt(d.LookBook, a, view, deref(v.Detail))
		if a.Kind == "freeform" { // its own words as they are, the Look's as a named view's
			prompt = freeformPrompt(a, v, i)
			if style := sheetStyle(d.LookBook, &magic.Asset{Kind: "character"}); style != "" {
				prompt = endSentence(prompt) + " " + style
			}
		}
		b := &magic.Block{ID: a.ID, Kind: "image", Length: 1, Name: "@" + a.Handle,
			// its own prompt carries the Look's words (sheetStyle), so the run's own Look is off
			Request: map[string]any{"kind": "image", "prompt": prompt, "look_book": false}}
		if model != "" {
			b.Request["model"] = model
		}
		// a sheet and a freeform picture at 2K; a named view at 1K whatever the board's size: a character 3:4, a prop
		// square, a place the board's shape
		switch {
		case isSheet(view) || a.Kind == "freeform":
			b.Request["width"], b.Request["height"] = sheetSize(a.Kind, d.Target)
		case a.Kind == "character":
			b.Request["width"], b.Request["height"] = stillSize(3, 4)
		case a.Kind == "prop":
			b.Request["width"], b.Request["height"] = stillSize(1, 1)
		default:
			b.Request["width"], b.Request["height"] = stillSize(float64(d.Target.Width), float64(d.Target.Height))
		}
		if v.Width != nil {
			b.Request["width"] = float64(*v.Width)
		}
		if v.Height != nil {
			b.Request["height"] = float64(*v.Height)
		}
		if len(v.Advanced) > 0 { // standardInputs keeps only the model's own keys and values
			b.Request["advanced"] = v.Advanced
		}
		out = append(out, b)
	}
	return out
}

// viewModel is the model Make views runs: the caller's pick, else the image kind's first real one (Echo, env fake,
// only when nothing else is on a host).
func viewModel(ws []registry.Workflow, pick string) string {
	if pick != "" {
		return pick
	}
	for _, w := range standardModels(ws, "image") {
		if w.Env != "fake" {
			return w.ID
		}
	}
	return ""
}

// PlanMagicViews is the plan of Make views (API 1.93, the Assistant's make_views under the ask rule): each view an
// image run of model on board id's asset, with the caller's rates. An unknown asset plans nothing (the route says why).
func (s *Service) PlanMagicViews(ctx context.Context, caller common.Caller, id, assetID string, v *dto.MagicViewsCreate) (dto.MagicPlan, error) {
	if !s.registry.Ready() {
		return dto.MagicPlan{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicPlan{Blocks: []dto.MagicPlanBlock{}, Lanes: []dto.MagicPlanLane{}, Order: []string{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, false)
		if err != nil {
			return err
		}
		d := row.doc()
		a := findAsset(d, assetID)
		if a == nil {
			return nil
		}
		views, err := assetViews(a, v)
		if err != nil {
			return err
		}
		return s.planBlocks(ctx, tx, caller, row.OwnerID, row.ID, d, viewBlocks(d, a, v, views,
			viewModel(s.registry.Workflows(), v.Model)), &out, nil)
	})
	return out, err
}

// MakeMagicViews answers POST …/assets/{asset_id}/views: one run of the image model (the request's, else the kind's
// first real one) per view, in the board's session.
func (s *Service) MakeMagicViews(ctx context.Context, caller common.Caller, id, assetID string, body *dto.MagicViewsCreate) (dto.MagicViewsStarted, error) {
	if !s.registry.Ready() {
		return dto.MagicViewsStarted{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicViewsStarted{Started: []dto.MagicViewStarted{}}
	var placed []dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if err := boardAt(ctx, tx, row, body.Revision); err != nil {
			return err
		}
		d := row.doc()
		a := findAsset(d, assetID)
		if a == nil {
			return network.NewUnprocessableError("unknown asset "+assetID, nil)
		}
		views, err := assetViews(a, body)
		if err != nil {
			return err
		}
		if len(a.Sheet)+len(views) > maxSheet {
			return network.NewUnprocessableError("@"+a.Handle+"'s sheet keeps at most 50 views", nil)
		}
		var busy string // a view still being made is not made twice (a double click, Make the missing twice)
		err = tx.QueryRow(ctx, `SELECT coalesce(min(m.label), '') FROM magic_runs m JOIN runs r ON r.id = m.run_id
			AND r.deleted_at IS NULL WHERE m.board_id = $1 AND m.asset = $2 AND m.label = ANY($3)
			AND r.status IN ('queued', 'running')`, row.ID, a.ID, views).Scan(&busy)
		if err != nil {
			return err
		}
		if busy != "" {
			return network.NewConflictError(busy+" is already being made", nil)
		}
		w, why := magicModel(s.registry.Workflows(), "image", map[string]any{"model": viewModel(s.registry.Workflows(), body.Model)})
		if why != "" {
			return network.NewUnprocessableError(why, nil)
		}
		session, err := boardSession(ctx, tx, &row)
		if err != nil {
			return err
		}
		via := common.ViaOf(caller.Via)
		first := body.First == nil || *body.First
		for i, b := range viewBlocks(d, a, body, views, "") {
			view := views[i]
			var pics magicPics // the asset's first view (a remade sheet: its last sheet) keeps the others like it
			if ref := sheetRef(a, view); ref != "" && (body.Reference == nil || *body.Reference) {
				pics.Refs, pics.RefAssets = []string{ref}, []string{""}
			}
			run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: w.ID,
				Inputs: standardInputs(w, d, b, pics, "", -1)})
			if err != nil {
				var refused *network.APIError
				if errors.As(err, &refused) && refused.Code < 500 {
					return network.NewUnprocessableError(view+": "+refused.Message, nil)
				}
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via,
				asset, label, first) VALUES ($1, $2, $3, '', '', -1, $4, $5, $6, $7)`, run.ID, row.OwnerID, row.ID, via, a.ID,
				view, first && isSheet(view)); err != nil {
				return err
			}
			out.Started = append(out.Started, dto.MagicViewStarted{View: view, RunID: run.ID})
			placed = append(placed, run)
		}
		out.Board, err = s.boardDTO(ctx, tx, row)
		return err
	})
	if err != nil {
		return dto.MagicViewsStarted{}, err
	}
	for i := range placed {
		if err := s.placeQueued(ctx, &placed[i]); err != nil {
			return out, err
		}
	}
	return out, nil
}
