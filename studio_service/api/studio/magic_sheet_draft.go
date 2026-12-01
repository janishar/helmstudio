package studio

import (
	"cmp"
	"context"
	"fmt"
	"regexp"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/common"
)

// Drafting a sheet from its context (API 1.128, plan 57: "make every sheet dynamic as per the context"): the layout
// from the asset's note (a horse is Wide, a fairy Flying), then a box per pose, state or angle the scenes it is in
// need, each tagged with its scene; no scenes: the layout's default. Word lists, no model: the Assistant drafts with
// its own model (the Magic director skill) and hands make_views a spec.

// noteLayouts pick a character's layout from its name and note, first match: a person first ("a girl holding her cat"
// is tall).
var noteLayouts = []struct {
	layout string
	re     *regexp.Regexp
}{
	{"tall", cellWords(`girls?|boys?|m[ae]n|wom[ae]n|child(?:ren)?|kids?|persons?|people|robots?|elf|elves|ladies|lady|guys?|teen(?:ager)?s?|toddlers?|bab(?:y|ies)|grand(?:ma|pa|mother|father)|mother|father|mum|mom|dad|sister|brother|princess|prince|king|queen|knight|wizard|witch|soldiers?|detective|farmer|teacher|doctor|nurse`)},
	{"flying", cellWords(`wings?|winged|fair(?:y|ies)|angels?|birds?|butterfl(?:y|ies)|bats?|pegasus|owls?|eagles?|crows?`)},
	{"serpent", cellWords(`snakes?|serpents?|eels?|worms?|naga|wyrms?`)},
	{"tiny", cellWords(`tiny|mice|mouse|insects?|beetles?|ants?|bugs?|spiders?|frogs?|snails?|hamsters?`)},
	{"wide", cellWords(`horses?|pon(?:y|ies)|dogs?|pupp(?:y|ies)|cats?|kittens?|wol(?:f|ves)|fox(?:es)?|lambs?|sheep|cows?|bulls?|deer|lions?|tigers?|bears?|pigs?|goats?|donkeys?|camels?|elephants?|centaurs?|unicorns?|dragons?|four-legged|quadrupeds?`)},
}

// draftBox is a box the scenes may ask for: the words that ask, its name, tags and pose.
type draftBox struct {
	re               *regexp.Regexp
	name, tags, pose string
}

var draftBoxes = map[string][]draftBox{
	"character": {
		{cellWords(`run|runs|running|ran|races?|racing|sprints?|sprinting|dash(?:es|ing)|chas(?:es|ing)`), "Running", "running", "running, mid-stride, side on, arms pumping"},
		{cellWords(`climb\w*|scal(?:es|ing)`), "Climbing", "climbing", "climbing, seen from the side, hands and feet gripping"},
		{cellWords(`jump\w*|leaps?|leaping|leapt`), "Jumping", "jumping", "mid-jump, both feet off the ground"},
		{cellWords(`sits?|sitting|sat|seated`), "Sitting", "sitting", "sitting, seen from the front"},
		{cellWords(`lies|lying|asleep|sleeps?|sleeping`), "Lying down", "lying", "lying down, seen from the side"},
		{cellWords(`cr(?:y|ies|ying|ied)|tears|sobs?|sobbing|weeps?|weeping`), "Crying", "crying close-up", "head-and-shoulders close-up, crying, tears on the cheeks"},
		{cellWords(`laugh\w*|grins?|grinning`), "Laughing", "laughing close-up", "head-and-shoulders close-up, laughing"},
		{cellWords(`shouts?|shouting|yells?|yelling|screams?|screaming`), "Shouting", "shouting close-up", "head-and-shoulders close-up, shouting"},
		{cellWords(`fl(?:y|ies|ying|ew)|soars?|soaring|glides?|gliding`), "Flying", "flying", "in flight, the whole body inside the panel"},
		{cellWords(`swim\w*|swam|dives?|diving`), "Swimming", "swimming", "swimming, seen from the side, no ground line"},
		{cellWords(`fights?|fighting|punch\w*|kicks?|kicking`), "Fighting", "fighting", "in a fighting stance, mid-swing"},
	},
	"prop": {
		{cellWords(`opens?|opened|opening|open|unlock\w*`), "Open", "open", "the object open, front view"},
		{cellWords(`holds?|holding|held|grips?|gripping|clutch\w*|carr(?:y|ies|ying|ied)|picks? up|in (?:her|his|their|a) hand`), "In a hand", "held", "held in a plain hand, at hand scale"},
		{cellWords(`break\w*|broke|broken|crack\w*|smash\w*|shatter\w*`), "Broken", "broken", "the object broken, front view"},
		{cellWords(`lit|glow\w*|lights? up|burn\w*|shines?|shining`), "Lit", "lit", "the object lit and glowing, in a dim room"},
	},
	"place": {
		{cellWords(`inside|interior`), "Inside", "inside", "the camera inside the place, looking out through its open front"},
	},
}

// sceneTimes are the times of day a scene's heading names ("EXT. BUS STOP - NIGHT").
var sceneTimes = cellWords(`night|day|morning|dawn|dusk|evening|afternoon|sunset|sunrise`)

// dropFirst are the boxes of each layout's last row that make room for drafted boxes, in order.
var dropFirst = map[string][]string{
	"tall": {"Face, left", "Face, right"}, "wide": {"Back"}, "flying": {"Back"}, "serpent": {"Detail"},
	"tiny": {"Side"}, "prop": {"Close-up"}, "place": {"Key area"},
}

// mentions is a regexp of asset a's name and @handle (nil with neither).
func mentions(a *magic.Asset) *regexp.Regexp {
	var alts []string
	if a.Handle != "" {
		alts = append(alts, `@`+regexp.QuoteMeta(a.Handle)+`\b`)
	}
	if a.Name != "" {
		alts = append(alts, `\b`+regexp.QuoteMeta(a.Name)+`\b`)
	}
	if len(alts) == 0 {
		return nil
	}
	return regexp.MustCompile(`(?i)` + strings.Join(alts, "|"))
}

// sceneWords are the words of scene sc about asset a ("" when a is not in it): a character's or prop's sentences
// naming it and the one after each (she, it); a place's whole scene. A scene is a's when its refs pick a or its text
// names it.
func sceneWords(sc *magic.Block, a *magic.Asset, named *regexp.Regexp) string {
	text := reqString(sc.Request, "text")
	refs, _ := sc.Request["refs"].([]any)
	in := slices.ContainsFunc(refs, func(r any) bool { m, _ := r.(map[string]any); return m != nil && m["asset"] == a.ID })
	if named != nil && named.MatchString(text) {
		in = true
	}
	if !in {
		return ""
	}
	if a.Kind == "place" {
		return text
	}
	sentences := regexp.MustCompile(`[^.!?]+[.!?]*`).FindAllString(text, -1)
	var out []string
	for i, s := range sentences {
		if named != nil && named.MatchString(s) {
			out = append(out, s)
			if i+1 < len(sentences) {
				out = append(out, sentences[i+1])
			}
		}
	}
	if len(out) == 0 { // picked in the breakdown, never named: the whole scene
		return text
	}
	return strings.Join(out, " ")
}

// draftSpec is asset a's sheet drafted from board d (nil for a freeform asset).
func draftSpec(d magic.Doc, a *magic.Asset) *magic.SheetSpec {
	layout, ok := kindLayout[a.Kind]
	if !ok {
		return nil
	}
	if a.Kind == "character" {
		who := a.Name + " " + deref(a.Note)
		for _, l := range noteLayouts {
			if l.re.MatchString(who) {
				layout = l.layout
				break
			}
		}
	}
	base := layoutSpec(layout)
	named := mentions(a)
	var extras []magic.SheetBox
	have := func(name string) bool {
		return slices.ContainsFunc(append(slices.Clone(base.Boxes), extras...), func(b magic.SheetBox) bool {
			return strings.EqualFold(b.Name, name) || slices.Contains(b.Tags, strings.ToLower(name))
		})
	}
	// the scenes in time, numbered as the board shows them (web lib/magic-script.ts sceneNumber)
	scenes := slices.DeleteFunc(slices.Clone(d.Blocks), func(b *magic.Block) bool { return b.Kind != "scene" })
	slices.SortStableFunc(scenes, func(x, y *magic.Block) int { return cmp.Compare(x.At, y.At) })
	firstTime := ""
	for n, sc := range scenes {
		n++
		words := sceneWords(sc, a, named)
		if words == "" {
			continue
		}
		scene := fmt.Sprintf("Scene %d", n)
		for _, x := range draftBoxes[a.Kind] {
			if x.re.MatchString(words) && !have(x.name) && !have(strings.Fields(x.tags)[0]) {
				extras = append(extras, magic.SheetBox{Name: x.name, Tags: strings.Fields(x.tags), Pose: x.pose, Scene: &scene})
			}
		}
		if a.Kind == "place" { // a time of day the first scene doesn't have: its own wide view
			if t := strings.ToLower(sceneTimes.FindString(reqString(sc.Request, "heading"))); t != "" {
				if firstTime == "" {
					firstTime = t
				} else if name := "Wide, " + t; t != firstTime && !have(name) {
					extras = append(extras, magic.SheetBox{Name: name, Tags: []string{t}, Scene: &scene,
						Pose: "a wide establishing view of the place, at " + t})
				}
			}
		}
	}
	if len(extras) == 0 {
		return base
	}
	rows := base.SheetRows()
	last := rows[len(rows)-1]
	kept := []magic.SheetBox{}
	for _, i := range last {
		kept = append(kept, base.Boxes[i])
	}
	for _, drop := range dropFirst[layout] {
		if len(kept)+len(extras) <= 4 {
			break
		}
		kept = slices.DeleteFunc(kept, func(b magic.SheetBox) bool { return b.Name == drop })
	}
	extras = extras[:min(len(extras), 4-len(kept))]
	row := append(extras, kept...)
	out := &magic.SheetSpec{Layout: layout, Boxes: slices.Clone(base.Boxes[:last[0]])}
	y, h := base.Boxes[last[0]].Y, base.Boxes[last[0]].H
	for i, b := range row {
		b.X, b.Y, b.W, b.H = float64(i)/float64(len(row)), y, 1/float64(len(row)), h
		out.Boxes = append(out.Boxes, b)
	}
	if why := magic.NormSpec(out, a.Kind); why != "" { // never: every row fills its width in quarters to halves
		return base
	}
	return out
}

// DraftMagicSheet answers GET …/assets/{asset_id}/sheet-draft (API 1.128): asset_id's sheet drafted from the board
// (draftSpec); nothing is stored. 404 for an asset not on the board, 422 for a freeform asset.
func (s *Service) DraftMagicSheet(ctx context.Context, caller common.Caller, id, assetID string) (magic.SheetSpec, error) {
	var out magic.SheetSpec
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, false)
		if err != nil {
			return err
		}
		d := row.doc()
		a := findAsset(d, assetID)
		if a == nil {
			return network.NewNotFoundError("unknown asset "+assetID, nil)
		}
		spec := draftSpec(d, a)
		if spec == nil {
			return network.NewUnprocessableError("A freeform asset has no sheet.", nil)
		}
		out = *spec
		return nil
	})
	return out, err
}
