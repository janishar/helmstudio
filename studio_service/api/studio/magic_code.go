package studio

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Code shots in Magic (API 1.138, alpha.11 row 19, plan 60; contracts/README.md "Magic: code shots"): a video block
// whose model is a code workflow is a Code shot. Its run is a held code shot (code_shots.go) in the board's session,
// indexed to the block in magic_runs with a two-part hash ("<write>:<render>"), so Run re-renders it for 0 tokens when
// only its options, texts or length changed (or the canvas), and writes it again otherwise.

// codeSlots are the writer slots (code_service's CODE_SLOTS, default 8): plan_board's writers_busy counts past them.
var codeSlots = func() int {
	if n, err := strconv.Atoi(os.Getenv("CODE_SLOTS")); err == nil && n > 0 {
		return n
	}
	return 8
}()

const (
	codeBriefMax = 8000 // CodeShot.prompt's cap
	codeRerender = "rerender"
)

// codeWorkflowOf is the code workflow among ws (code-shot, else the fake echo-code; codeWorkflow), nil without one.
func codeWorkflowOf(ws []registry.Workflow) *registry.Workflow {
	for _, id := range magic.CodeModels {
		for _, w := range ws {
			if w.ID == id && slices.ContainsFunc(slices.Collect(maps.Values(w.Nodes)), func(n registry.Node) bool { return registry.IsCodeKind(n.Kind) }) {
				return &w
			}
		}
	}
	return nil
}

// codeModel is Code in GET /magic/kinds (API 1.138): the code workflow (code-shot where none is published), its
// fields prompt, length, size and seed.
func codeModel(ws []registry.Workflow) dto.MagicModel {
	m := dto.MagicModel{WorkflowID: magic.CodeModels[0], Name: "Code", Title: "Code shot", Family: "code", Code: true,
		Fields: []string{"prompt", "length", "size", "seed"}, Advanced: []dto.MagicParam{}, Greyed: map[string]string{
			"refs": "Code can't take references", "first": "Code can't take a first frame", "last": "Code can't take a last frame"}}
	if w := codeWorkflowOf(ws); w != nil {
		m.WorkflowID, m.Title, m.Env = w.ID, w.Title, w.Env
	}
	return m
}

// isCodeShot is whether block b is a Code shot (a video block on a code workflow).
func isCodeShot(b *magic.Block) bool { return b != nil && magic.IsCode(b) }

// codeCanvas is a Code shot's size, fps and seconds from its block (the block's own size, else the board's, made
// even), why it can't run at them ("" when it can).
type codeCanvas struct {
	w, h, fps int
	seconds   float64
	why       string
}

func codeCanvasOf(d magic.Doc, b *magic.Block) codeCanvas {
	c := codeCanvas{w: d.Target.Width, h: d.Target.Height, fps: 24}
	if v, ok := reqNumber(b.Request, "width"); ok {
		c.w = int(v)
	}
	if v, ok := reqNumber(b.Request, "height"); ok {
		c.h = int(v)
	}
	c.w, c.h = c.w&^1, c.h&^1
	for _, f := range dto.CodeFPS { // the nearest, ties up
		if math.Abs(float64(f-d.Target.FPS)) <= math.Abs(float64(c.fps-d.Target.FPS)) {
			c.fps = f
		}
	}
	c.seconds = float64(b.Length+magic.Tail(d, b)) / float64(max(d.Target.FPS, 1))
	switch {
	case dto.CodeSize(c.w, c.h) != "":
		c.why = "Size: 320 to 3840, at most 3840 × 2160"
	case c.seconds < 2:
		c.why = "Under 2 s"
	case c.seconds > 1200:
		c.why = "Over 20 min"
	}
	return c
}

// codeFrame is the frame Code shot b's beats come from: its from_frame, else the frame over its start (nil none).
func codeFrame(d magic.Doc, b *magic.Block) *magic.Block {
	if b.FromFrame != nil {
		if f := findBlock(d, *b.FromFrame); f != nil && f.Kind == "frame" {
			return f
		}
	}
	for _, f := range d.Blocks {
		if f.Kind == "frame" && f.At <= b.At && b.At < f.At+f.Length {
			return f
		}
	}
	return nil
}

// codeBrief is what Code shot b's writer reads: its prompt, then the scene over its start, its frame's beats, the
// scene's cast, props and places, and the Look's words and palette, as plain sections, capped at 8000 characters
// (the prompt kept whole, the rest cut).
func codeBrief(d magic.Doc, b *magic.Block) string {
	prompt := strings.TrimSpace(reqString(b.Request, "prompt"))
	fps := float64(max(d.Target.FPS, 1))
	var parts []string
	scene := d.SceneAt(b.At)
	if scene != nil {
		lines := []string{"Scene: " + cmp.Or(strings.TrimSpace(reqString(scene.Request, "heading")), strings.Split(scene.Name, " · ")[0])}
		if text := strings.TrimSpace(reqString(scene.Request, "text")); text != "" {
			lines = append(lines, text)
		}
		parts = append(parts, strings.Join(lines, "\n"))
	}
	if f := codeFrame(d, b); f != nil {
		lines, at := []string{"Beats:"}, 0
		for _, p := range magic.Panels(f) {
			beat := []string{endSentence(p.Action)}
			if p.Line != "" {
				beat = append(beat, "Line: "+endSentence(p.Line))
			}
			if p.Camera != "" {
				beat = append(beat, "Camera: "+endSentence(p.Camera))
			}
			lines = append(lines, fmt.Sprintf("%.1f–%.1f s: %s", float64(at)/fps, float64(at+p.Length)/fps,
				strings.TrimSpace(strings.Join(beat, " "))))
			at += p.Length
		}
		if len(lines) > 1 {
			parts = append(parts, strings.Join(lines, "\n"))
		}
	}
	if scene != nil {
		lines := []string{"Cast, props and places:"}
		for _, r := range reqRefs(scene.Request) {
			if a := findAsset(d, reqString(r, "asset")); a != nil {
				line := "- " + a.Name + " (" + a.Kind + ")"
				if n := strings.TrimSpace(deref(a.Note)); n != "" {
					line += ": " + n
				}
				lines = append(lines, line)
			}
		}
		if len(lines) > 1 {
			parts = append(parts, strings.Join(lines, "\n"))
		}
	}
	if words, palette, _ := lookParts(d, b); words || palette { // no key picture: styles draw their own look
		l, look := d.LookFor(b), []string{}
		if words {
			look = append(look, "Look: "+endSentence(l.Words))
		}
		if palette {
			cs := make([]string, 0, len(l.Palette))
			for _, c := range l.Palette {
				cs = append(cs, strings.TrimSpace(strings.TrimSpace(c.Name)+" "+c.Hex))
			}
			look = append(look, "Palette: "+strings.Join(cs, ", ")+".")
		}
		parts = append(parts, strings.Join(look, "\n"))
	}
	rest := strings.Join(parts, "\n\n")
	if prompt != "" && rest != "" {
		prompt += "\n\n"
	}
	if room := codeBriefMax - utf8.RuneCountInString(prompt); utf8.RuneCountInString(rest) > room {
		rest = string([]rune(rest)[:max(room, 0)])
	}
	return strings.TrimSpace(prompt + rest)
}

// codePick is what an input pick sends, for the hash: an asset's picture, a block's shown take (a panel's Film take).
func codePick(d magic.Doc, b *magic.Block, r map[string]any) any {
	if a := findAsset(d, reqString(r, "asset")); a != nil {
		return []any{"asset", assetTake(d, b, a)}
	}
	if x := findBlock(d, reqString(r, "block")); x != nil {
		if r["part"] == "panel" {
			return []any{panelPick(x, reqString(r, "panel")), "panel"}
		}
		return []any{shownTake(x), r["part"]}
	}
	return nil
}

// codeHash is Code shot b's inputs hash, "<write>:<render>": write = its style (pack and name), seed, brief and
// inputs' takes; render = its options, texts, length and tail (size and fps are not inputs, as for every shot).
func codeHash(d magic.Doc, b *magic.Block) string {
	c := magic.Code(b)
	inputs := map[string]any{}
	if m, ok := c["inputs"].(map[string]any); ok {
		for name, r := range m {
			pick, _ := r.(map[string]any)
			inputs[name] = codePick(d, b, pick)
		}
	}
	sum := func(parts ...any) string {
		data, _ := json.Marshal(parts)
		h := sha256.Sum256(data)
		return hex.EncodeToString(h[:8])
	}
	return sum(c["style"], b.Request["seed"], codeBrief(d, b), inputs) + ":" +
		sum(c["options"], c["texts"], b.Length, magic.Tail(d, b))
}

// codeWhyNot is why Code shot b can't run ("" when it can) before its style is read: no render runner, no style, no
// brief, its size or length, an input pick with no take yet.
func codeWhyNot(ws []registry.Workflow, d magic.Doc, b *magic.Block) string {
	if codeWorkflowOf(ws) == nil {
		return "No render runner"
	}
	c := magic.Code(b)
	if reqString(c, "style") == "" {
		return "Pick a style"
	}
	if codeBrief(d, b) == "" {
		return "Code needs a prompt"
	}
	if why := codeCanvasOf(d, b).why; why != "" {
		return why
	}
	inputs, _ := c["inputs"].(map[string]any)
	for _, name := range sortedKeys(inputs) {
		pick, _ := inputs[name].(map[string]any)
		if x := findBlock(d, reqString(pick, "block")); x != nil && shownTake(x) == "" {
			return strings.Split(x.Name, " · ")[0] + " has no take to use yet"
		} else if x == nil && findAsset(d, reqString(pick, "asset")) == nil {
			return name + ": its pick is not on the board"
		}
	}
	return ""
}

func sortedKeys[V any](m map[string]V) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	slices.Sort(out)
	return out
}

// codeShotBody is Code shot b as a CodeShot in session sid: its style, brief, options, texts, size, fps, length,
// Stills first (absent: off) and seed; its inputs resolved to their takes (resolve false: the plan's, picks only).
func (s *Service) codeShotBody(ctx context.Context, tx pgx.Tx, ownerID string, d magic.Doc, b *magic.Block, sid string, resolve bool) (dto.CodeShot, error) {
	c, cv := magic.Code(b), codeCanvasOf(d, b)
	body := dto.CodeShot{Style: reqString(c, "style"), Prompt: codeBrief(d, b), Width: &cv.w, Height: &cv.h, FPS: &cv.fps,
		LengthS: &cv.seconds, StillsFirst: new(c["stills_first"] == true), SessionID: &sid, Inputs: map[string]string{}}
	body.Options, _ = c["options"].(map[string]any)
	body.Texts, _ = c["texts"].(map[string]any)
	if seed, ok := reqNumber(b.Request, "seed"); ok && seed >= 0 && seed <= math.MaxUint32 {
		body.Seed = new(int64(seed))
	}
	if why := body.Validate(); why != "" {
		return body, network.NewUnprocessableError(why, nil)
	}
	inputs, _ := c["inputs"].(map[string]any)
	if len(inputs) == 0 {
		return body, nil
	}
	styles, err := onCodeStyles(ctx, tx)
	if err != nil {
		return body, err
	}
	st, err := pickStyle(styles, body.Style)
	if err != nil {
		return body, err
	}
	for _, name := range sortedKeys(inputs) {
		pick, _ := inputs[name].(map[string]any)
		i := slices.IndexFunc(st.Style.Inputs, func(in map[string]any) bool { return in["name"] == name })
		if i < 0 {
			return body, network.NewUnprocessableError("inputs: "+name+" is not an input of "+st.Style.Title, nil)
		}
		if !resolve {
			body.Inputs[name] = "planned"
			continue
		}
		take := ""
		if accepts, _ := st.Style.Inputs[i]["accepts"].(string); accepts == "image" {
			take, err = s.magicPicture(ctx, tx, ownerID, d, b, pick, "first", "")
		} else if x := findBlock(d, reqString(pick, "block")); x != nil {
			take = shownTake(x)
		}
		if err != nil {
			return body, err
		}
		if take == "" {
			return body, network.NewUnprocessableError("inputs: "+name+" picks nothing to use", nil)
		}
		body.Inputs[name] = take
	}
	return body, nil
}

// codeRunOf is the run that made take and its code state, nil when it is no code shot with code.
func codeRunOf(ctx context.Context, tx pgx.Tx, take string) (*model.Run, *codeState, error) {
	run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = (SELECT run_id FROM takes
		WHERE id = $1 AND deleted_at IS NULL)`, take)
	if errors.Is(err, errNotFound) {
		return nil, nil, nil
	} else if err != nil {
		return nil, nil, err
	}
	c := readCode(run.Code)
	if c == nil || c.BundleKey == nil {
		return nil, nil, nil
	}
	return &run, c, nil
}

// codeStatus adds rerender to Code shot b's status st from its runs mine (API 1.138): out of date by its render part
// alone, or made at another canvas, with its shown take from a code run that kept its code.
func codeStatus(st *dto.MagicStatus, d magic.Doc, b *magic.Block, mine []magicRunRow) {
	if st.Status != "out_of_date" && (st.Status != "done" || st.MadeAt == nil) {
		return
	}
	take := shownTake(b)
	write, _, _ := strings.Cut(codeHash(d, b), ":")
	for _, r := range mine {
		if !slices.Contains(r.Takes, take) {
			continue
		}
		if c := readCode(r.Code); c != nil && c.BundleKey != nil && strings.HasPrefix(r.InputsHash, write+":") {
			st.Rerender = new(true)
		}
		return
	}
}

// codeRow indexes run runID to Code shot b of board row (its two-part hash, the board's canvas: made_at follows it).
func codeRow(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, d magic.Doc, b *magic.Block, runID string) error {
	seed := int64(-1)
	if v, ok := reqNumber(b.Request, "seed"); ok && v >= 0 {
		seed = int64(v)
	}
	_, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, width,
		height, fps) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, runID, row.OwnerID, row.ID, b.ID, codeHash(d, b),
		seed, common.ViaOf(caller.Via), d.Target.Width, d.Target.Height, d.Target.FPS)
	return err
}

// copyCodeRow indexes a code run made from run src (Fix on a failed write, a take's code-edit) to src's block, so its
// take joins it; nothing when src is no board's.
func copyCodeRow(ctx context.Context, tx pgx.Tx, src, made string) error {
	_, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, width,
		height, fps, tail) SELECT $2, owner_id, board_id, block, inputs_hash, seed, via, width, height, fps, tail
		FROM magic_runs WHERE run_id = $1 AND asset IS NULL`, src, made)
	return err
}

// runCode is Run on Code shot b: a rerender block re-renders its shown take (0 tokens), any other is written again;
// the run is held in the board's session and indexed to the block.
func (s *Service) runCode(ctx context.Context, tx pgx.Tx, caller common.Caller, row *boardRow, session string, d magic.Doc, b *magic.Block) ([]dto.Run, error) {
	if why := codeWhyNot(s.registry.Workflows(), d, b); why != "" {
		return nil, network.NewUnprocessableError(why, nil)
	}
	runs, err := boardRuns(ctx, tx, row.ID, d)
	if err != nil {
		return nil, err
	}
	var run *dto.Run
	var copied []message.CodeInput
	if blockStatuses(d, runs)[b.ID].Rerender != nil {
		run, copied, err = s.rerenderCode(ctx, tx, caller, session, d, b, nil)
	} else {
		var body dto.CodeShot
		if body, err = s.codeShotBody(ctx, tx, row.OwnerID, d, b, session, true); err == nil {
			_, run, copied, err = s.makeCodeShot(ctx, tx, caller, &body)
		}
	}
	if err == nil && run != nil {
		err = codeRow(ctx, tx, caller, row, d, b, run.ID)
	}
	if err != nil || run == nil {
		s.dropCodeInputs(ctx, copied) // ponytail: copies of a run whose outer transaction fails later stay
		return nil, err
	}
	return []dto.Run{*run}, nil
}

// rerenderCode is a code-edit of Code shot b's shown take at its options, texts, size, fps and length: change nil
// re-renders from its code (0 tokens), a change is Change… (plan: its RunPlan only).
func (s *Service) rerenderCode(ctx context.Context, tx pgx.Tx, caller common.Caller, session string, d magic.Doc, b *magic.Block, edit *dto.MagicCodeEdit) (*dto.Run, []message.CodeInput, error) {
	take := shownTake(b)
	if edit != nil && edit.Take != nil {
		take = *edit.Take
	}
	src, c, err := codeRunOf(ctx, tx, take)
	if err != nil {
		return nil, nil, err
	} else if src == nil {
		return nil, nil, network.NewUnprocessableError("Not a code shot", nil)
	}
	code, cv := magic.Code(b), codeCanvasOf(d, b)
	body := dto.CodeEdit{Width: &cv.w, Height: &cv.h, FPS: &cv.fps, LengthS: &cv.seconds}
	body.Options, _ = code["options"].(map[string]any)
	body.Texts, _ = code["texts"].(map[string]any)
	if edit != nil && edit.Change != "" {
		body.Change, body.StillsFirst = &edit.Change, new(code["stills_first"] == true)
	}
	if edit != nil {
		body.Plan = edit.Plan
	}
	if why := body.Validate(); why != "" {
		return nil, nil, network.NewUnprocessableError(why, nil)
	}
	plan, run, copied, err := s.codeEdit(ctx, tx, caller, codeFrom{run: *src, state: c, take: &take, session: &session}, &body)
	if plan != nil {
		return nil, nil, &codePlanned{plan}
	}
	return run, copied, err
}

// codePlanned carries a code-edit's plan out of rerenderCode (plan: true).
type codePlanned struct{ plan *dto.RunPlan }

func (*codePlanned) Error() string { return "planned" }

// MagicCodeEdit is POST …/magic/boards/{id}/blocks/{block}/code-edit (API 1.138): Change… on a Code shot's take as a
// board run (its take joins the block), or its plan.
func (s *Service) MagicCodeEdit(ctx context.Context, caller common.Caller, id, block string, body *dto.MagicCodeEdit) (*dto.RunPlan, dto.MagicRunStarted, error) {
	out := dto.MagicRunStarted{Started: []dto.MagicStarted{}, Skipped: []dto.MagicSkipped{}}
	if !s.registry.Ready() {
		return nil, out, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var plan *dto.RunPlan
	var run *dto.Run
	var copied []message.CodeInput
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		d := row.doc()
		b := findBlock(d, block)
		if b == nil {
			return errNotFound
		}
		name := strings.Split(b.Name, " · ")[0]
		switch {
		case !isCodeShot(b):
			return network.NewUnprocessableError("Not a code shot", nil)
		case shownTake(b) == "":
			return network.NewUnprocessableError(name+" has no take yet", nil)
		case d.IsOff(b):
			return network.NewUnprocessableError(name+" is turned off", nil)
		case body.Take != nil && !slices.Contains(b.Takes, *body.Take):
			return network.NewUnprocessableError("take: not one of "+name+"'s takes", nil)
		}
		runs, err := boardRuns(ctx, tx, row.ID, d)
		if err != nil {
			return err
		}
		if !body.Plan && blockStatuses(d, runs)[b.ID].Status == "running" {
			return network.NewConflictError(name+" is already running", nil)
		}
		session, err := boardSession(ctx, tx, &row)
		if err != nil {
			return err
		}
		run, copied, err = s.rerenderCode(ctx, tx, caller, session, d, b, body)
		if p := (*codePlanned)(nil); errors.As(err, &p) {
			plan = p.plan
			return nil
		} else if err != nil {
			return err
		}
		if err := codeRow(ctx, tx, caller, &row, d, b, run.ID); err != nil {
			return err
		}
		out.Started = append(out.Started, dto.MagicStarted{Block: b.ID, RunID: run.ID})
		out.Board, err = s.boardDTO(ctx, tx, row)
		return err
	})
	if err != nil {
		s.dropCodeInputs(ctx, copied)
		return nil, out, err
	}
	if plan != nil {
		return plan, out, nil
	}
	return nil, out, s.placeQueued(ctx, run)
}

// planCode is Code shot b's entry in a board's plan (API 1.138): its cost (a re-render's 0 tokens), seconds write +
// render, source style; a refusal is its reason.
func (s *Service) planCode(ctx context.Context, tx pgx.Tx, caller common.Caller, ownerID string, d magic.Doc, b *magic.Block, rerender bool, pb *dto.MagicPlanBlock) error {
	var plan *dto.RunPlan
	var err error
	if rerender {
		var sid string
		_, _, err = s.rerenderCode(ctx, tx, caller, sid, d, b, &dto.MagicCodeEdit{Plan: true})
		if p := (*codePlanned)(nil); errors.As(err, &p) { // a re-render's: no writer, 0 tokens (codeEdit)
			plan, err = p.plan, nil
		}
	} else {
		var body dto.CodeShot
		if body, err = s.codeShotBody(ctx, tx, ownerID, d, b, "", false); err == nil {
			body.Plan = true
			plan, _, _, err = s.makeCodeShot(ctx, tx, caller, &body)
		}
	}
	var refused *network.APIError
	if errors.As(err, &refused) && refused.Code < 500 {
		pb.Reason = &refused.Message
		return nil
	} else if err != nil {
		return err
	}
	pb.Host, pb.PeakGB, pb.Code, pb.Source = plan.Host, plan.PeakGB, plan.Code, "style"
	if plan.Code.Fits != nil {
		pb.Reason = plan.Code.Fits
		return nil
	}
	pb.Seconds = new(float64(plan.Code.WriteS + plan.Code.RenderS + plan.Code.SoundS))
	return nil
}

// writersFree are the writer slots the owner's code shots being written or waiting leave free.
func writersFree(ctx context.Context, tx pgx.Tx, ownerID string) (int, error) {
	var n int
	err := tx.QueryRow(ctx, `SELECT count(*) FROM runs WHERE owner_id = $1 AND status = 'queued' AND deleted_at IS NULL
		AND code IS NOT NULL AND code->>'step' NOT IN ('render', 'sound')`, ownerID).Scan(&n)
	return max(codeSlots-n, 0), err
}

// stopGoneCode cancels the open code runs of board boardID's blocks that are in before but gone from after or turned
// off there (after nil: the board is deleted: every one), as Stop does (cmd.code.stop for a held one).
func (s *Service) stopGoneCode(ctx context.Context, tx pgx.Tx, boardID string, before magic.Doc, after *magic.Doc) error {
	var gone []string
	for _, b := range before.Blocks {
		if !isCodeShot(b) {
			continue
		}
		if after == nil {
			gone = append(gone, b.ID)
		} else if x := findBlock(*after, b.ID); x == nil || !isCodeShot(x) || after.IsOff(x) {
			gone = append(gone, b.ID)
		}
	}
	if len(gone) == 0 {
		return nil
	}
	runs, err := collect[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id IN (SELECT run_id FROM magic_runs
		WHERE board_id = $1 AND block = ANY($2) AND asset IS NULL) AND code IS NOT NULL AND status IN ('queued', 'running')
		AND deleted_at IS NULL ORDER BY created_at FOR UPDATE`, boardID, gone)
	if err != nil {
		return err
	}
	for _, run := range runs {
		if _, err := s.cancelRun(ctx, tx, run); err != nil {
			return err
		}
	}
	return nil
}
