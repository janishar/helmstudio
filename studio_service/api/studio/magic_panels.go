package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/helmstudio/helmgo/network"
	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Storyboard panels (API 1.127, plan 50 as plan 51's phase 3; contracts/README.md "Magic: storyboard panels"): a
// frame draws one image run per panel and look; a shot made from a frame is built from its panels by its model's
// mode (References, First and last frame, Keyframes).

// sketchWords is the sentence a Sketch panel's prompt opens with.
const sketchWords = "A storyboard sketch: loose pencil lines, black and white"

// panelBlock is panel p of frame b in look as the image block its run is made from: the frame's request without its
// panels, its look and the panel's camera and action (magicPrompt reads them); its length a constant, so a retime
// keeps the panel's picture current.
func panelBlock(b *magic.Block, p magic.Panel, look string) *magic.Block {
	req := maps.Clone(b.Request)
	delete(req, "panels")
	delete(req, "shot_model")
	delete(req, "count")
	req["look"] = look
	req["panel"] = map[string]any{"action": p.Action, "camera": p.Camera}
	pb := *b
	pb.Request, pb.Length = req, 1
	return &pb
}

// panelHash is panel p's inputs in look, hashed now.
func panelHash(d magic.Doc, b *magic.Block, p magic.Panel, look string) string {
	return inputsHash(d, panelBlock(b, p, look))
}

// panelCast are the picks a frame's panel run sends (owner 2026-12-01: a panel naming no one drew two of everyone): the
// assets the frame's words or the panel's action name (by @handle or name), its block picks, and the frame's places
// (the named ones, else all); a frame run with no panel sends every pick.
func panelCast(d magic.Doc, b *magic.Block) []map[string]any {
	refs := reqRefs(b.Request)
	pan, ok := b.Request["panel"].(map[string]any)
	if !ok {
		return refs
	}
	words := reqString(b.Request, "prompt") + " " + reqString(pan, "action")
	named := func(a *magic.Asset) bool {
		return magic.ReplaceMention(words, a.Handle, "") != words ||
			regexp.MustCompile(`(?i)\b`+regexp.QuoteMeta(a.Name)+`\b`).MatchString(words)
	}
	namedPlace := slices.ContainsFunc(refs, func(r map[string]any) bool {
		a := findAsset(d, reqString(r, "asset"))
		return a != nil && a.Kind == "place" && named(a)
	})
	return slices.DeleteFunc(slices.Clone(refs), func(r map[string]any) bool {
		a := findAsset(d, reqString(r, "asset"))
		switch {
		case a == nil:
			return false
		case a.Kind == "place":
			return namedPlace && !named(a)
		}
		return !named(a)
	})
}

// framePrompt is a frame's or panel's prompt before the board's names: the sketch sentence for Sketch (none for
// Film), the frame's words as the scene, the panel's camera and action, `With @handle` for a pick with no picture that
// the words don't name; then each picture it sends, a role line and a line that points at it, in the model's own
// wording w (API 1.127, the pack's; Qwen-Image-2.1's prompt rewriter: point, don't re-describe; once, in positive
// words; MiniMax ref-en: each picture defines a <Subject k> the scene then names, before the scene).
func framePrompt(d magic.Doc, b *magic.Block, w refWords, refAssets []string) string {
	text := reqString(b.Request, "prompt")
	pan, _ := b.Request["panel"].(map[string]any)
	action := reqString(pan, "action")
	words := text + " " + action
	subjects := w.subjects()
	var with, roles, cast, tags []string
	for _, r := range panelCast(d, b) {
		a := findAsset(d, reqString(r, "asset"))
		if a == nil {
			continue
		}
		var own []string // its rows' tags: one, or a character's front and back or side (extraViews)
		for i, x := range refAssets {
			if x == a.ID {
				own = append(own, w.tag(i+1))
			}
		}
		if len(own) == 0 || w.mention == "" || w.t["role"] == "" || len(a.Sheet) == 0 {
			if magic.ReplaceMention(words, a.Handle, "") == words {
				with = append(with, "@"+a.Handle)
			}
			continue
		}
		tag := andList(own)
		tags = append(tags, own...)
		k := ""
		if subjects { // the picture defines a <Subject k>, which the scene then names
			k = "<Subject " + strconv.Itoa(len(roles)+1) + ">"
			words = magic.ReplaceMention(words, a.Handle, k)
			text = magic.ReplaceMention(text, a.Handle, k)
			action = magic.ReplaceMention(action, a.Handle, k)
		}
		if subjects { // one <Subject k> from all its pictures
			view := 0 // one row: the front (or its one pick); both: every row's words
			if len(own) > 1 {
				view = -1
			}
			roles = append(roles, roleLine(w, d, b, a, a.Sheet[0], tag, k, "", view))
		} else {
			for v, t := range own {
				roles = append(roles, roleLine(w, d, b, a, a.Sheet[0], t, k, "", v))
			}
		}
		key := "once"
		if a.Kind == "place" {
			key = "place"
		}
		cast = append(cast, w.fill(key, "{name}", a.Name, "{tag}", tag, "{subject}", k))
	}
	if len(roles) > 0 { // the pictures are material, not the canvas (owner 2026-12-01: "yes add it")
		cast = append([]string{w.fill("material", "{tags}", andList(tags), "{be}", map[bool]string{true: "is", false: "are"}[len(tags) == 1])}, cast...)
		// a sheet's grid is copied as a grid (owner 2026-12-01: panel 1 came back as the place sheet's 4 panels)
		cast = append(cast, w.fill("single"))
	}
	feat := ""
	if len(with) > 0 {
		feat = "With " + strings.Join(with, ", ")
	}
	style := ""
	if reqString(b.Request, "look") == "sketch" {
		style = sketchWords
	}
	scene := sentences(style, text, reqString(pan, "camera"), action, feat)
	parts := append([]string{scene}, roles...)
	if subjects { // the elements first, then the scene that uses them
		parts = append(roles, scene)
	}
	return strings.Join(slices.DeleteFunc(append(parts, cast...), func(s string) bool { return s == "" }), " ")
}

// panelStatuses are frame b's panels' statuses in look from its runs mine: each panel's take is the one it picks; it
// is out of date when the run that made it ran on other inputs. The frame's: running when a panel is, failed when
// one failed with no take, draft when none has a take, out of date when one is or has no take yet, else done.
func panelStatuses(d magic.Doc, b *magic.Block, mine []magicRunRow, look string) dto.MagicStatus {
	out := dto.MagicStatus{Status: "done", Panels: []dto.MagicPanelStatus{}}
	takes, drafts := 0, 0
	for i, p := range magic.Panels(b) {
		var runs []magicRunRow
		for _, r := range mine {
			if r.Panel != nil && *r.Panel == p.ID && deref(r.Label) == look {
				runs = append(runs, r)
			}
		}
		hash := panelHash(d, b, p, look)
		st := runStatus(runs, p.Takes[look], func(h string) bool { return h == hash })
		ps := dto.MagicPanelStatus{ID: p.ID, Status: st.Status, Progress: st.Progress, Error: st.Error}
		if t := p.Takes[look]; t != "" {
			ps.Take = &t
			takes++
		}
		out.Panels = append(out.Panels, ps)
		switch {
		case out.Status == "running":
		case st.Status == "running":
			out.Status, out.Progress, out.Error = "running", st.Progress, ""
		case out.Status == "failed":
		case st.Status == "failed" && ps.Take == nil:
			out.Status, out.Error = "failed", "Panel "+strconv.Itoa(i+1)+": "+st.Error
		case st.Status == "draft":
			drafts++
		case st.Status == "out_of_date":
			out.Status = "out_of_date"
		}
	}
	switch {
	case out.Status == "running" || out.Status == "failed":
	case takes == 0:
		out.Status = "draft"
	case drafts > 0:
		out.Status = "out_of_date"
	}
	return out
}

// panelsToDraw are frame b's panels a Draw in look makes: only (named) when given, else those not done or running,
// else (all done) every one not running.
func panelsToDraw(st dto.MagicStatus, b *magic.Block, only []string) []magic.Panel {
	ps := magic.Panels(b)
	var todo, idle []magic.Panel
	for i, p := range ps {
		s := ""
		if i < len(st.Panels) {
			s = st.Panels[i].Status
		}
		switch {
		case only != nil:
			if slices.Contains(only, p.ID) {
				todo = append(todo, p)
			}
		case s != "running":
			idle = append(idle, p)
			if s != "done" {
				todo = append(todo, p)
			}
		}
	}
	if only == nil && len(todo) == 0 {
		return idle
	}
	return todo
}

// drawPick is what one frame's Draw makes: which panels (nil: the rule) and in which look ("" the frame's).
type drawPick struct {
	only []string
	look string
}

// runPanels draws frame b's panels (pick) in its look: one image run each, as panelBlock, its picks the frame's,
// indexed with the panel and the look (magic_runs.panel, label).
func (s *Service) runPanels(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, session string, d magic.Doc, b *magic.Block, pick drawPick) ([]dto.Run, error) {
	runs, err := boardRuns(ctx, tx, row.ID, d)
	if err != nil {
		return nil, err
	}
	look := cmp.Or(pick.look, magic.LookOf(b))
	var mine []magicRunRow
	for _, r := range runs {
		if r.Block == b.ID {
			mine = append(mine, r)
		}
	}
	st := panelStatuses(d, b, mine, look)
	seed, seeded := reqNumber(b.Request, "seed")
	runSeed := int64(-1)
	if seeded && seed >= 0 {
		runSeed = int64(seed)
	}
	via := common.ViaOf(caller.Via)
	var out []dto.Run
	for _, p := range panelsToDraw(st, b, pick.only) {
		if i := slices.IndexFunc(st.Panels, func(x dto.MagicPanelStatus) bool { return x.ID == p.ID }); i >= 0 &&
			st.Panels[i].Status == "running" {
			return nil, network.NewConflictError(magic.PanelLabel(b, i)+" is already being drawn", nil)
		}
		pb := panelBlock(b, p, look)
		ws, err := s.blockWorkflows(ctx, tx, pb.Request) // API 1.161: no model: not an off one
		if err != nil {
			return nil, err
		}
		w, _ := magicModel(ws, pb.Kind, pb.Request)
		var pics magicPics
		if err := s.magicRefs(ctx, tx, row.OwnerID, row.ID, d, pb, w, &pics, true); err != nil {
			return nil, err
		}
		run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: w.ID,
			Inputs: standardInputs(w, d, pb, pics, "", runSeed), Host: hostOf(b)})
		if err != nil {
			return nil, err
		}
		if cells := refCells(w, d, pb, pics); cells != nil { // plan 54: the cells' names, for made_with.sent
			raw, _ := json.Marshal(cells)
			if _, err := tx.Exec(ctx, `UPDATE runs SET mentions = coalesce(mentions, '{}'::jsonb) || jsonb_build_object('cells', $2::jsonb)
				WHERE id = $1`, run.ID, raw); err != nil {
				return nil, err
			}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, label,
			panel, width, height, fps) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`, run.ID, row.OwnerID, row.ID,
			b.ID, inputsHash(d, pb), runSeed, via, look, p.ID, d.Target.Width, d.Target.Height, d.Target.FPS); err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, nil
}

// ------------------------------------------------------------------ a shot made from a frame

// shotMode is how model w takes a frame's panels: references (a model with refs and no frames: MiniMax H3
// References), keyframes (frames as timed rows: LTX) or first_last (MiniMax H3); "" for a model that takes none.
func shotMode(w registry.Workflow) string {
	_, refs := w.Standard.Fields["refs"]
	path, first := w.Standard.Fields["first"]
	switch {
	case refs && !first:
		return "references"
	case !first:
		return ""
	}
	if p, ok := findParam(w, path); ok && p.Type != "image" && rowField(p, "seconds") != "" {
		return "keyframes"
	}
	return "first_last"
}

// ownPicks is whether shot b picks its own pictures (a picture or video ref, a first or a last frame): then they win.
// A voice pick (an asset's voice, a dialogue line) is a sound: it goes with the panels.
func ownPicks(b *magic.Block) bool {
	_, first := b.Request["first"]
	_, last := b.Request["last"]
	return first || last || slices.ContainsFunc(reqRefs(b.Request), func(r map[string]any) bool { return !soundPick(r) })
}

// soundPick is whether pick r is a voice: an asset's voice clip or a dialogue line (API 1.120).
func soundPick(r map[string]any) bool { return r["part"] == "voice" || r["part"] == "turn" }

// keyframe is a picture pinned at a second of the shot (LTX's keyframes).
type keyframe struct {
	Take string
	S    float64
}

// framePlan is shot b built from its frame on model w: its pictures (unless it picks its own), its prompt (unless it
// has its own), what each picture is, and why it can't run ("" it can).
type framePlan struct {
	frame  *magic.Block
	mode   string
	pics   magicPics
	prompt string
	reads  []magic.ReadsRef
	why    string
}

var lookName = map[string]string{"film": "Film", "sketch": "Sketch"}

// timeStamp is s seconds as ref-en writes a time: "00:02.500".
func timeStamp(s float64) string {
	ms := int(math.Round(s * 1000))
	return fmt.Sprintf("%02d:%02d.%03d", ms/60000, ms/1000%60, ms%1000)
}

// secondsWords is s seconds as words: "2 s", "1.5 s".
func secondsWords(s float64) string {
	return strings.TrimSuffix(strings.TrimRight(strconv.FormatFloat(s, 'f', 1, 64), "0"), ".") + " s"
}

// numbers are panel numbers in words: "Panel 2", "Panels 2 and 3".
func numbers(ns []int) string {
	words := make([]string, len(ns))
	for i, n := range ns {
		words[i] = strconv.Itoa(n)
	}
	if len(ns) == 1 {
		return "Panel " + words[0] + " has"
	}
	return "Panels " + strings.Join(words[:len(words)-1], ", ") + " and " + words[len(words)-1] + " have"
}

var speakerLine = regexp.MustCompile(`^\s*([^:]{1,40}):\s*(.+)$`)

// frameShot is shot b's plan on model w when it is made from a frame still on the board (nil otherwise).
func frameShot(w registry.Workflow, d magic.Doc, b *magic.Block) *framePlan {
	if b.Kind != "video" || b.FromFrame == nil {
		return nil
	}
	f := findBlock(d, *b.FromFrame)
	if f == nil || f.Kind != "frame" {
		return nil
	}
	fp := &framePlan{frame: f, mode: shotMode(w)}
	look, ps := magic.PanelsLook(b), magic.Panels(f)
	if fp.mode == "" {
		return nil
	}
	if look == "sketch" && fp.mode != "references" {
		fp.why = "Sketch panels need References: pick Film or MiniMax H3 References"
		return fp
	}
	fps := float64(max(d.Target.FPS, 1))
	starts := make([]float64, len(ps))
	at := 0
	for i, p := range ps {
		starts[i] = float64(at) / fps
		at += p.Length
	}
	// the panels whose pictures this mode sends, each one's take in the look
	send := []int{}
	switch fp.mode {
	case "references", "keyframes":
		for i := range ps {
			send = append(send, i)
		}
	case "first_last":
		send = append(send, 0)
		if len(ps) > 1 {
			send = append(send, len(ps)-1)
		}
	}
	var missing []int
	for _, i := range send {
		if ps[i].Takes[look] == "" {
			missing = append(missing, i+1)
		}
	}
	if len(missing) > 0 {
		fp.why = numbers(missing) + " no " + lookName[look] + " take: draw " + map[bool]string{true: "it", false: "them"}[len(missing) == 1] + " first."
	}
	ww := refWording(w, true)
	tag := func(n int) string { return cmp.Or(ww.tag(n), "Picture "+strconv.Itoa(n)) }
	scene := reqString(f.Request, "prompt")
	var lines []string
	switch fp.mode {
	case "references":
		subject := map[string]int{} // an asset's <Subject n>
		for _, r := range reqRefs(f.Request) {
			a := findAsset(d, reqString(r, "asset"))
			if a == nil || len(a.Sheet) == 0 || r["part"] != nil {
				continue
			}
			take := assetTake(d, f, a) // a freeform asset's picture the frame's words pick
			fp.pics.Refs, fp.pics.RefAssets = append(fp.pics.Refs, take), append(fp.pics.RefAssets, "")
			n := len(fp.pics.Refs)
			subject[a.ID] = len(subject) + 1
			fp.reads = append(fp.reads, magic.ReadsRef{Tag: tag(n), What: a.Name, TakeID: take})
			// owner 2026-12-01: each picture described, a sheet cell by cell (roleLine, the model's wording)
			// ref-en: a picture that only defines a subject is cited inside its definition
			lines = append(lines, roleLine(ww, d, b, a, take, tag(n), fmt.Sprintf("<Subject %d>", subject[a.ID]),
				strings.TrimRight(strings.TrimSpace(deref(a.Note)), ". "), 0))
		}
		shot := 0
		for i, p := range ps {
			if i == 0 || strings.TrimSpace(p.Camera) != "" {
				shot++
			}
			fp.pics.Refs, fp.pics.RefAssets = append(fp.pics.Refs, p.Takes[look]), append(fp.pics.RefAssets, "")
			n := len(fp.pics.Refs)
			fp.reads = append(fp.reads, magic.ReadsRef{Tag: tag(n), What: fmt.Sprintf("Panel %d · %s", i+1, lookName[look]), TakeID: p.Takes[look]})
			// owner 2026-12-01: "describe the image to minimax in prompt like the panel info"
			end := starts[i] + float64(p.Length)/fps
			lines = append(lines, ww.fill("panel", "{tag}", tag(n), "{shot}", strconv.Itoa(shot), "{from}", timeStamp(starts[i]),
				"{to}", timeStamp(end), "{what}", sentences(p.Action, cameraWords(p.Camera))))
		}
		if lim := modelRefs(w); lim != nil && len(fp.pics.Refs) > lim.Images && fp.why == "" {
			fp.why = fmt.Sprintf("%d pictures: at most %d. Take a panel or an asset off.", len(fp.pics.Refs), lim.Images)
		}
		lines = append(lines, "[reference generation] "+endSentence(oneLine(scene)))
		speakers := map[string]int{}
		shot = 0
		for i, p := range ps {
			var head string
			switch {
			case i == 0:
				shot++
				head = "[Shot 1]"
			case strings.TrimSpace(p.Camera) != "":
				shot++
				head = fmt.Sprintf("[Shot %d] At %s,", shot, timeStamp(starts[i]))
			default:
				head = "At " + timeStamp(starts[i]) + ","
			}
			what := sentences(p.Camera, p.Action, said(d, p.Line, subject, speakers))
			if i > 0 {
				what = lowerFirst(what)
			}
			lines = append(lines, strings.TrimSpace(head+" "+what))
		}
	case "first_last":
		fp.pics.First = ps[0].Takes["film"]
		if len(ps) > 1 {
			fp.pics.Last = ps[len(ps)-1].Takes["film"]
		}
		lines = append(lines, sentences(scene, ps[0].Camera, ps[0].Action, quoted(ps[0].Line)))
		for i := 1; i < len(ps); i++ {
			lines = append(lines, timedWords(starts[i], ps[i]))
		}
	case "keyframes":
		// a clip shorter than its frame (capped by the model, stretched by Time Fill): the panels' times scaled to it,
		// so every panel lands in order and none is dropped
		if frames, cfps := clipFrames(w, d, b); frames > 0 && float64(at)/fps > frames/cfps {
			for i := range starts {
				starts[i] *= frames / cfps / (float64(at) / fps)
			}
		}
		for i, p := range ps {
			fp.pics.Keys = append(fp.pics.Keys, keyframe{Take: p.Takes["film"], S: starts[i]})
			fp.reads = append(fp.reads, magic.ReadsRef{Tag: "At " + secondsWords(starts[i]), What: fmt.Sprintf("Panel %d · Film", i+1), TakeID: p.Takes["film"]})
		}
		lines = append(lines, sentences(scene, ps[0].Camera, ps[0].Action, quoted(ps[0].Line)))
		for i := 1; i < len(ps); i++ {
			lines = append(lines, timedWords(starts[i], ps[i]))
		}
	}
	if fp.mode == "first_last" {
		fp.reads = append(fp.reads, magic.ReadsRef{Tag: "First", What: "Panel 1 · Film", TakeID: fp.pics.First})
		if len(ps) > 1 {
			fp.reads = append(fp.reads, magic.ReadsRef{Tag: "Last", What: fmt.Sprintf("Panel %d · Film", len(ps)), TakeID: fp.pics.Last})
		}
	}
	if strings.TrimSpace(reqString(b.Request, "prompt")) == "" {
		fp.prompt = strings.Join(slices.DeleteFunc(lines, func(l string) bool { return strings.TrimSpace(l) == "" }), "\n")
		fp.pics.Prompt = fp.prompt
	}
	return fp
}

// cameraWords is a panel's camera as words: "Camera: close, low, static"; "" for none.
func cameraWords(c string) string {
	if c = strings.TrimSpace(c); c != "" {
		return "Camera: " + lowerFirst(c)
	}
	return ""
}

// oneLine is text on one line.
func oneLine(text string) string { return strings.Join(strings.Fields(text), " ") }

// quoted is a panel's line as plain words: `Mara says "Every night."`.
func quoted(line string) string {
	line = strings.TrimSpace(line)
	if line == "" {
		return ""
	}
	who, words := "Someone", line
	if m := speakerLine.FindStringSubmatch(line); m != nil {
		who, words = strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
	}
	return who + ` says "` + strings.TrimRight(words, ".!? ") + `"` // the sentence's own full stop follows
}

// timedWords is a later panel as timed words: "At 2 s, close: the bus lights fill the glass."
func timedWords(at float64, p magic.Panel) string {
	what := sentences(p.Action, quoted(p.Line))
	if c := strings.TrimSpace(p.Camera); c != "" {
		what = strings.TrimRight(c, ". ") + ": " + what
	}
	return "At " + secondsWords(at) + ", " + lowerFirst(what)
}

// lowerFirst is text with a lower-case first letter (after "At 2 s,"); a tag ("<Subject 1>") stays.
func lowerFirst(text string) string {
	if text == "" || text[0] < 'A' || text[0] > 'Z' {
		return text
	}
	return strings.ToLower(text[:1]) + text[1:]
}

// said is a panel's line in ref-en: `<Subject 1> (S1) says, <d>[English] words</d>` when its "Name:" is an asset the
// frame picks, else `Name says, …`; speakers count S1, S2 in order.
func said(d magic.Doc, line string, subject, speakers map[string]int) string {
	line = strings.TrimSpace(line)
	if line == "" {
		return ""
	}
	who, words := "Someone", line
	if m := speakerLine.FindStringSubmatch(line); m != nil {
		who, words = strings.TrimSpace(m[1]), strings.TrimSpace(m[2])
		for _, a := range d.Assets {
			if n, ok := subject[a.ID]; ok && (strings.EqualFold(a.Name, who) || strings.EqualFold("@"+a.Handle, who) ||
				strings.EqualFold(a.Handle, who)) {
				if _, ok := speakers[a.ID]; !ok {
					speakers[a.ID] = len(speakers) + 1
				}
				who = fmt.Sprintf("<Subject %d> (S%d)", n, speakers[a.ID])
				break
			}
		}
	}
	return who + " says, <d>[English] " + words + "</d>"
}

// frameInputs are what a shot made from frame f follows (its inputs hash): the frame's words and picks with the
// assets' first views, and each panel's length, words and take in the shot's look.
func frameInputs(d magic.Doc, f *magic.Block, look string) map[string]any {
	var assets []any
	for _, r := range reqRefs(f.Request) {
		if a := findAsset(d, reqString(r, "asset")); a != nil && len(a.Sheet) > 0 {
			assets = append(assets, []any{a.ID, assetTake(d, f, a), a.Note})
		}
	}
	var panels []any
	for _, p := range magic.Panels(f) {
		panels = append(panels, []any{p.Length, p.Action, p.Line, p.Camera, p.Takes[look]})
	}
	return map[string]any{"prompt": f.Request["prompt"], "assets": assets, "panels": panels}
}

// shotReads is what shot b's model reads (API 1.127, the agent view's `reads`), nil when it is not made from a frame.
func shotReads(ws []registry.Workflow, d magic.Doc, b *magic.Block) *magic.Reads {
	w, why := magicModel(ws, b.Kind, b.Request)
	if why != "" {
		return nil
	}
	fp := frameShot(w, d, b)
	if fp == nil {
		return nil
	}
	pics := fp.pics
	if ownPicks(b) {
		pics = magicPics{}
	}
	refs := slices.Clone(fp.reads)
	if refs == nil || ownPicks(b) {
		refs = []magic.ReadsRef{}
	}
	if _, _, key := lookParts(d, b); key && fp.mode == "references" && !ownPicks(b) {
		if lim := modelRefs(w); lim != nil && len(pics.Refs) < lim.Images && len(pics.Refs) < lim.Total {
			pics.Refs, pics.RefAssets = append(pics.Refs, d.LookFor(b).KeyOf()), append(pics.RefAssets, lookMark)
			n := strconv.Itoa(len(pics.Refs))
			refs = append(refs, magic.ReadsRef{Tag: strings.ReplaceAll(cmp.Or(lim.Mentions.Image, "Picture {n}"), "{n}", n), What: "Look", TakeID: d.LookFor(b).KeyOf()})
		}
	}
	pics.Prompt = fp.prompt
	return &magic.Reads{Prompt: shotPrompt(d, b, refWording(w, true), pics), Refs: refs, Why: fp.why}
}

// blockReads is what image or video block b would send now (plan 54, the agent view's `reads` for a block with no
// take): the prompt and each input take tagged as made_with.sent tags it (sentOf over the run's inputs), named by its
// sheet cell, else its asset; nil when its run can't be worked out yet.
func (s *Service) blockReads(ctx context.Context, tx pgx.Tx, ownerID, boardID string, d magic.Doc, b *magic.Block) *magic.Reads {
	w, why := magicModel(s.registry.Workflows(), b.Kind, b.Request)
	if why != "" {
		return nil
	}
	var pics magicPics
	if s.magicRefs(ctx, tx, ownerID, boardID, d, b, w, &pics, false) != nil {
		return nil
	}
	in := standardInputs(w, d, b, pics, "", -1)
	nodes, _ := resolve(w, in)
	if len(nodes) == 0 {
		return nil
	}
	names := map[string]string{}
	for i, t := range pics.Refs {
		if i < len(pics.RefAssets) {
			if a := findAsset(d, pics.RefAssets[i]); a != nil {
				names[t] = a.Name
			}
		}
	}
	out := &magic.Reads{Refs: []magic.ReadsRef{}}
	if path, ok := w.Standard.Fields["prompt"]; ok {
		out.Prompt, _ = in[path].(string)
	}
	for _, x := range sentOf(nodes, w.NodeSchemas, w.Standard.Fields, refCells(w, d, b, pics)) {
		out.Refs = append(out.Refs, magic.ReadsRef{Tag: x.Tag, What: cmp.Or(x.Cell, names[x.TakeID]), TakeID: x.TakeID})
	}
	return out
}

// refWording is model w's reference tag and wording (its refs param's, magicWords; video: a shot's model), none
// without refs.
func refWording(w registry.Workflow, video bool) refWords {
	if path, ok := w.Standard.Fields["refs"]; ok {
		if p, ok := findParam(w, path); ok {
			return magicWords(p, video)
		}
	}
	return refWords{}
}

// magicWording is the wording Magic falls back to for a refs param with a mention but no wording of its own (a runner
// from before API 1.127, a plugin pack): alpha.10's lines, as Qwen Image ("image"), MiniMax H3 Image ("subject") and
// H3 References ("subject video") now publish them (TestMagicWordingFallback keeps them equal).
var magicWording = map[string]map[string]string{
	"image": {"style": "image", "role": "{tag} is {layout}.", "role_view": "{tag} shows {name}.", "role_cell": "{tag} is {layout}.",
		"once":     "Exactly one {name} from {tag} appears, drawn once, in the single view that suits the camera.",
		"place":    "Show one view of {name} from {tag}.",
		"material": "A new picture: {tags} {be} reference material only (their look and layout), not the canvas.",
		"single":   "The result is one single full-frame picture of this moment, a new shot, laid out as one image.",
		"look":     "{tag} is a look reference for colour, light and texture only, not for people or places."},
	"subject": {"style": "subject", "role": "{subject} is {name}, taken from {tag}, {layout}.",
		"role_view": "{subject} is {name}, taken from {tag}.", "role_cell": "{subject} is {name}, taken from {tag}.",
		"once": "{subject} appears exactly once, in a single pose.", "place": "Show one view of {subject}.",
		"material": "A new picture; the subjects come from their pictures, which are not the canvas.",
		"single":   "The result is one single full-frame picture of this moment, a new shot, laid out as one image.",
		"look":     "{subject} is the colour, light and texture of {tag}, used for those only."},
	"subject video": {"style": "subject", "role": "{subject} is {name}, taken from {tag}, {layout}. {name}: {note}",
		"role_view": "{subject} is {name}, taken from {tag}, {note}",
		"panel":     "{tag} is the storyboard panel for [Shot {shot}], {from} to {to}, defining its viewpoint, subject placement and shot order. {what}",
		"look":      "{subject} is the colour, light and texture of {tag}, used for those only."},
}

// magicWords is refs param p's tag and wording for Magic: its own, else (a mention without wording) magicWording's by
// its tag (<Picture {n}>: MiniMax's subjects) and video.
func magicWords(p registry.Param, video bool) refWords {
	w := wordsOf(p)
	if p.Mention == "" || len(w.t) > 0 {
		return w
	}
	k := "image"
	if strings.HasPrefix(p.Mention, "<Picture") {
		k = map[bool]string{false: "subject", true: "subject video"}[video]
	}
	w.t = magicWording[k]
	return w
}

// shotPrompt is the prompt shot b sends with pics: the one built from its frame (pics.Prompt) with the board's names
// in plain words, else its own (magicPrompt); the Look's words and key line after either.
func shotPrompt(d magic.Doc, b *magic.Block, w refWords, pics magicPics) string {
	if pics.Prompt == "" {
		return magicPrompt(d, b, w, pics.RefAssets)
	}
	bb := *b
	bb.Request = maps.Clone(b.Request)
	bb.Request["prompt"] = pics.Prompt
	return magicPrompt(d, &bb, w, pics.RefAssets)
}
