package magic

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Storyboard panels (API 1.127, plan 50 as plan 51's phase 3; contracts/README.md "Magic: storyboard panels"): a
// frame's beats across its length, each with its own picture per look (film, sketch).

// Panel is one beat of a frame (MagicPanel): its length in board frames, what we see, what is said and the camera
// (empty: the same shot goes on; filled: a cut); its picked take per look.
type Panel struct {
	ID     string            `json:"id,omitempty"`
	Length int               `json:"length"`
	Action string            `json:"action,omitempty"`
	Line   string            `json:"line,omitempty"`
	Camera string            `json:"camera,omitempty"`
	Takes  map[string]string `json:"takes,omitempty"`
}

// Looks are a frame's panel sets; film is the default.
var Looks = []string{"film", "sketch"}

const (
	MaxPanels     = 9 // MiniMax H3's picture limit
	defaultPanels = 6 // a new frame's most
)

var panelID = regexp.MustCompile(`^p[0-9]{1,3}$`)

// Panels are frame b's panels as its request keeps them (nil for any other block, or none).
func Panels(b *Block) []Panel {
	raw, ok := b.Request["panels"]
	if !ok || b.Kind != "frame" {
		return nil
	}
	data, _ := json.Marshal(raw)
	var out []Panel
	if json.Unmarshal(data, &out) != nil {
		return nil
	}
	return out
}

// SetPanels writes ps into b's request in its JSON shape (as a stored document reads back).
func SetPanels(b *Block, ps []Panel) {
	data, _ := json.Marshal(ps)
	var v []any
	_ = json.Unmarshal(data, &v)
	b.Request["panels"] = v
}

// LookOf is frame b's shown look (its request's `look`, absent: film).
func LookOf(b *Block) string {
	if l, _ := b.Request["look"].(string); l == "sketch" {
		return l
	}
	return "film"
}

// PanelsLook is shot b's panel set (`panels_look`, absent: film).
func PanelsLook(b *Block) string {
	if l, _ := b.Request["panels_look"].(string); l == "sketch" {
		return l
	}
	return "film"
}

// DefaultPanels is how many panels a new frame of length frames at fps gets: one per about 1.5 s, 1 to 6, never more
// than its frames.
func DefaultPanels(length, fps int) int {
	n := int(math.Ceil(float64(length)/float64(max(fps, 1))/1.5 - 1e-9))
	return max(1, min(n, defaultPanels, length))
}

// fitPanels gives ps lengths that fill length frames: each at least 1, scaled when they don't add up, the remainder
// on the last; panels past length frames are dropped (a frame of 2 frames keeps 2).
func fitPanels(ps []Panel, length int) []Panel {
	if len(ps) > length {
		ps = ps[:length]
	}
	sum := 0
	for i := range ps {
		ps[i].Length = max(ps[i].Length, 1)
		sum += ps[i].Length
	}
	if sum == length || len(ps) == 0 {
		return ps
	}
	used := 0
	for i := range ps[:len(ps)-1] {
		ps[i].Length = max(1, int(math.Floor(float64(ps[i].Length)*float64(length)/float64(sum))))
		used += ps[i].Length
	}
	for used > length-1 { // the 1-frame floors went over: take from the longest
		k := 0
		for i := range ps[:len(ps)-1] {
			if ps[i].Length > ps[k].Length {
				k = i
			}
		}
		ps[k].Length--
		used--
	}
	ps[len(ps)-1].Length = length - used
	return ps
}

// NormPanels gives every frame of d its panels (DefaultPanels evenly when it has none), an id each (the first unused
// p<n>) and lengths that fill it (fitPanels): after every edit, as the web's normPanels.
func NormPanels(d *Doc) {
	for _, b := range d.Blocks {
		if b.Kind != "frame" {
			continue
		}
		ps := Panels(b)
		if _, ok := b.Request["panels"]; ok && ps == nil {
			continue // malformed: the board rules say why
		}
		if len(ps) == 0 {
			n := DefaultPanels(b.Length, d.Target.FPS)
			ps = make([]Panel, n)
			for i := range ps {
				ps[i].Length = b.Length / n
			}
			ps[n-1].Length = b.Length - (n-1)*(b.Length/n) // the remainder on the last
		}
		taken := []string{}
		for _, p := range ps {
			taken = append(taken, p.ID)
		}
		for i := range ps {
			for k := 1; ps[i].ID == ""; k++ {
				if id := "p" + strconv.Itoa(k); !slices.Contains(taken, id) {
					ps[i].ID = id
					taken = append(taken, id)
				}
			}
		}
		SetPanels(b, fitPanels(ps, b.Length))
	}
}

// checkPanels is "" or why block b's panel fields break the rules (where names it).
func checkPanels(where string, b *Block) string {
	look, hasLook := b.Request["look"]
	pl, hasPL := b.Request["panels_look"]
	_, hasLine := b.Request["line"]
	switch {
	case hasLook && b.Kind != "frame":
		return where + ": request.look is a frame's"
	case hasLook && !slices.Contains(Looks, fmt.Sprint(look)):
		return where + ": request.look is film or sketch"
	case hasPL && b.Kind != "video":
		return where + ": request.panels_look is a shot's"
	case hasPL && !slices.Contains(Looks, fmt.Sprint(pl)):
		return where + ": request.panels_look is film or sketch"
	case hasLine && b.Kind == "frame":
		return where + ": a frame's lines are its panels'"
	}
	raw, ok := b.Request["panels"]
	if !ok {
		return ""
	}
	if b.Kind != "frame" {
		return where + ": request.panels are a frame's"
	}
	list, _ := raw.([]any)
	if len(list) < 1 || len(list) > MaxPanels {
		return fmt.Sprintf("%s: a frame has 1 to %d panels", where, MaxPanels)
	}
	sum, ids := 0, []string{}
	for i, r := range list {
		at := fmt.Sprintf("%s: request.panels[%d]", where, i)
		data, _ := json.Marshal(r)
		var p Panel
		if strict(data, &p) != nil {
			return at + ": a panel is {id, length, action, line, camera, takes}"
		}
		switch {
		case !panelID.MatchString(p.ID) || slices.Contains(ids, p.ID):
			return at + ": ids are p<n>, each once"
		case p.Length < 1:
			return at + ": a panel is at least a frame long"
		case len([]rune(p.Action)) > 500, len([]rune(p.Line)) > 500:
			return at + ": action and line are at most 500 characters"
		case len([]rune(p.Camera)) > 120:
			return at + ": camera is at most 120 characters"
		}
		for look, t := range p.Takes {
			if !slices.Contains(Looks, look) || !uuidPattern.MatchString(t) {
				return at + ": takes are {film, sketch} take ids"
			}
		}
		ids = append(ids, p.ID)
		sum += p.Length
	}
	if sum != b.Length {
		return where + ": its panels fill the frame"
	}
	return ""
}

// PanelTakes are every take frame b's panels pick, for TakeIDs.
func PanelTakes(b *Block) []string {
	var out []string
	for _, p := range Panels(b) {
		for _, l := range Looks {
			if t := p.Takes[l]; t != "" {
				out = append(out, t)
			}
		}
	}
	return out
}

// PanelAt is the panel of frame b at offset frames into it, its index and its start (-1 none).
func PanelAt(b *Block, offset int) (Panel, int, int) {
	at := 0
	for i, p := range Panels(b) {
		if offset < at+p.Length {
			return p, i, at
		}
		at += p.Length
	}
	return Panel{}, -1, 0
}

// PanelLabel is a panel's name in words: "Frame 1's panel 3".
func PanelLabel(b *Block, i int) string {
	short, _, _ := strings.Cut(b.Name, " · ")
	return fmt.Sprintf("%s's panel %d", short, i+1)
}

// FrameTake is the picture frame b shows: its first panel's take in its look, else its pinned or latest take.
func FrameTake(b *Block) string {
	if ps := Panels(b); len(ps) > 0 && ps[0].Takes[LookOf(b)] != "" {
		return ps[0].Takes[LookOf(b)]
	}
	return shown(b.Takes, b.Pinned)
}

// KeepPanelTakes puts back on doc (an edit made at revision base) each panel take that changed between base and cur
// (a run's, which the edit never saw) where the edit left base's value (API 1.103, 1.127): a stale editor's copy of a
// frame's panels never undoes a run's take; a take the edit itself changed stays the edit's.
func KeepPanelTakes(base, cur, doc Doc) {
	take := func(d *Doc, block, panel, look string) string {
		if b := d.block(block); b != nil {
			for _, p := range Panels(b) {
				if p.ID == panel {
					return p.Takes[look]
				}
			}
		}
		return ""
	}
	for _, b := range doc.Blocks {
		ps, changed := Panels(b), false
		for i := range ps {
			for _, l := range Looks {
				was, now := take(&base, b.ID, ps[i].ID, l), take(&cur, b.ID, ps[i].ID, l)
				if now != "" && now != was && ps[i].Takes[l] == was {
					if ps[i].Takes == nil {
						ps[i].Takes = map[string]string{}
					}
					ps[i].Takes[l], changed = now, true
				}
			}
		}
		if changed {
			SetPanels(b, ps)
		}
	}
}
