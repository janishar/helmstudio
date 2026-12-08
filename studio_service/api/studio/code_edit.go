package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"path"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
)

// Code shots: Edit (plan 59 phase 4; contracts/README.md "Code shots: the writer", Edit). POST /takes/{id}/code-edit
// makes a new held code shot from the take's bundle: with a change the writer edits the page, without one the
// workspace only writes the new helm.json and packs it again (no writer, 0 tokens). A failed write that kept its page
// (Token budget spent) is fixed the same way (POST /runs/{id}/code {action: fix}).

// codeRenderWriteS is a re-render's planned seconds before its render (the workspace opens the bundle and packs it).
const codeRenderWriteS = 15

// codeManifest is the part of a bundle's manifest.json an Edit reads (contracts/code/manifest.schema.json).
type codeManifest struct {
	Width     int              `json:"width"`
	Height    int              `json:"height"`
	FPS       int              `json:"fps"`
	DurationS float64          `json:"duration_s"`
	Dim       string           `json:"dim"`
	Seed      int64            `json:"seed"`
	Style     dto.CodeStyleRef `json:"style"`
	Inputs    []struct {
		TakeID string `json:"take_id"`
		Path   string `json:"path"`
		Kind   string `json:"kind"`
		Key    string `json:"key"`
	} `json:"inputs"`
	Options       map[string]any   `json:"options"`
	OptionsSchema []map[string]any `json:"options_schema"`
	Texts         map[string]any   `json:"texts"`
	DrawMS        *float64         `json:"draw_ms"`
}

// readManifest is the manifest beside a bundle (<folder>/manifest.json).
func (s *Service) readManifest(ctx context.Context, bundleKey string) (codeManifest, error) {
	var m codeManifest
	body, err := s.store.Get(ctx, path.Dir(bundleKey)+"/manifest.json")
	if errors.Is(err, storage.ErrNotFound) {
		return m, network.NewUnprocessableError("Code is gone: make it again", nil)
	} else if err != nil {
		return m, err
	}
	defer body.Close()
	return m, json.NewDecoder(io.LimitReader(body, 1<<20)).Decode(&m)
}

// codeFrom is what an Edit starts from: the run that wrote the bundle and the take it made (nil: a failed write).
type codeFrom struct {
	run     model.Run
	state   *codeState
	take    *string
	session *string
}

// TakeCodeEdit is POST /takes/{id}/code-edit: with plan the RunPlan (with code), else the held run.
func (s *Service) TakeCodeEdit(ctx context.Context, caller common.Caller, takeID string, body *dto.CodeEdit) (*dto.RunPlan, *dto.Run, error) {
	if !utility.IsUUID(takeID) {
		return nil, nil, errNotFound
	}
	if !s.registry.Ready() {
		return nil, nil, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var plan *dto.RunPlan
	var run *dto.Run
	var copied []message.CodeInput
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var runID, session *string
		err := tx.QueryRow(ctx, `SELECT run_id::text, session_id::text FROM takes WHERE id = $1 AND deleted_at IS NULL`,
			takeID).Scan(&runID, &session)
		if errors.Is(err, pgx.ErrNoRows) {
			return errNotFound
		} else if err != nil {
			return err
		}
		if runID == nil {
			return network.NewUnprocessableError("Not a code shot", nil)
		}
		src, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1`, *runID)
		if errors.Is(err, errNotFound) {
			return network.NewUnprocessableError("Not a code shot", nil)
		} else if err != nil {
			return err
		}
		c := readCode(src.Code)
		if c == nil || c.BundleKey == nil {
			return network.NewUnprocessableError("Not a code shot", nil)
		}
		// API 1.138: a take on a board's Code shot is edited as Change… there (its checks; the block's settings)
		row, b, err := codeBlockOf(ctx, tx, src.ID, true)
		if err != nil {
			return err
		}
		if b != nil && slices.Contains(b.Takes, takeID) {
			if body.Options != nil || body.Texts != nil || body.Width != nil || body.Height != nil || body.FPS != nil ||
				body.LengthS != nil || body.Sound != nil || body.StillsFirst != nil {
				return network.NewUnprocessableError("On a board: edit the block's options, texts, size, fps and length", nil)
			}
			plan, run, copied, err = s.codeEditOnBlock(ctx, tx, caller, row, b,
				&dto.MagicCodeEdit{Take: &takeID, Change: deref(body.Change), Plan: body.Plan})
			return err
		}
		plan, run, copied, err = s.codeEdit(ctx, tx, caller, codeFrom{run: src, state: c, take: &takeID, session: session}, body)
		return err
	})
	if err != nil {
		s.dropCodeInputs(ctx, copied)
		return nil, nil, err
	}
	if run != nil {
		return nil, run, s.placeQueued(ctx, run)
	}
	return plan, nil, nil
}

// codeEdit plans an Edit from src, or makes its held run (the inputs it copied returned for the caller to drop
// should its transaction not commit).
func (s *Service) codeEdit(ctx context.Context, tx pgx.Tx, caller common.Caller, src codeFrom, body *dto.CodeEdit) (*dto.RunPlan, *dto.Run, []message.CodeInput, error) {
	m, err := s.readManifest(ctx, *src.state.BundleKey)
	if err != nil {
		return nil, nil, nil, err
	}
	p, err := s.planCodeEdit(ctx, tx, src, m, body)
	if err != nil {
		return nil, nil, nil, err
	}
	req := &dto.RunRequest{WorkflowID: p.workflow.ID, Inputs: p.inputs, CodeShot: true}
	_, probe, _, err := s.probeRun(ctx, tx, caller, req)
	if err != nil {
		return nil, nil, nil, err
	}
	fits, host := s.codeFitsNow(probe, p.style.Style.Dim)
	if body.Plan {
		plan := s.codePlan(p, probe, fits, host)
		if p.write.Writer == nil { // a re-render: no writer, no tokens
			plan.Code.WriteS, plan.Code.Tokens, plan.Code.Budget = codeRenderWriteS, 0, 0
		}
		return plan, nil, nil, nil
	}
	if err := codeBlocked(fits); err != nil {
		return nil, nil, nil, err
	}
	sid, err := codeSession(ctx, tx, caller.ID, src.session)
	if errors.Is(err, errNotFound) { // its session was deleted: the newest
		sid, err = codeSession(ctx, tx, caller.ID, nil)
	}
	if err != nil {
		return nil, nil, nil, err
	}
	state := codeState{Step: "write", Style: p.style.ref(), Dim: p.style.Style.Dim, StillsFirst: p.stillsFirst,
		Title: src.state.Title, Prompt: src.state.Prompt, EditOf: src.take}
	if p.write.Writer != nil {
		w := dto.CodeWriter(*p.write.Writer)
		state.Writer, state.Budget = &w, p.write.Budget.Tokens
	}
	if p.write.Writer == nil {
		state.Style = m.Style // a re-render keeps the bundle's style and version
	}
	if p.sound != nil { // plan 59 phase 6: the take's sound takes are used again where they still fit
		p.sound.Seed = m.Seed
		state.SoundPlan, state.SoundTakes = p.sound, src.state.SoundTakes
	}
	if snd := cmp.Or(deref(body.Sound), src.state.Sound); snd != "off" {
		state.Sound = snd
	}
	run, copied, err := s.holdCode(ctx, tx, caller, sid, req, p.write, state, func(runID string) ([]message.CodeInput, error) {
		return s.copyEditInputs(ctx, src.run, m, runID)
	})
	return nil, run, copied, err
}

// planCodeEdit is an Edit as asked: the take's size, fps, length, options and texts unless given; with a change the
// style must be on (the writer reads its guide), a re-render reads it from the bundle's manifest when it is not.
func (s *Service) planCodeEdit(ctx context.Context, tx pgx.Tx, src codeFrom, m codeManifest, body *dto.CodeEdit) (codeShotPlan, error) {
	var out codeShotPlan
	styles, err := onCodeStyles(ctx, tx)
	if err != nil {
		return out, err
	}
	ref := m.Style.Pack + "/" + m.Style.Name
	on, onErr := pickStyle(styles, ref)
	if body.Change != nil {
		if onErr != nil {
			return out, network.NewUnprocessableError("Style is off: Plugins", nil)
		}
		out.style = on
	} else {
		// the bundle's own style: its options schema as packed, so a re-render checks values the way it was made
		out.style = onStyle{Pack: pluginRow{Name: m.Style.Pack, Manifest: manifest{Version: m.Style.Version}},
			Style: codeStyle{Name: m.Style.Name, Title: cmp.Or(src.state.Title, m.Style.Name), Dim: m.Dim,
				Options: m.OptionsSchema, DrawMS: m.DrawMS}}
		if onErr == nil {
			out.style.Style.Texts, out.style.Style.Tokens = on.Style.Texts, on.Style.Tokens
		}
	}
	st := out.style.Style
	values := maps.Clone(m.Options)
	if body.Block {
		values = nil
	}
	if values == nil {
		values = map[string]any{}
	}
	maps.Copy(values, body.Options)
	// options the style no longer has are dropped from a change edit (the writer's style is the one on now)
	if body.Change != nil {
		for name := range values {
			if _, given := body.Options[name]; !given && !hasOption(st, name) {
				delete(values, name)
			}
		}
	}
	opts, why := codeOptions(st, values)
	texts := maps.Clone(m.Texts)
	if body.Block {
		texts = nil
	}
	if texts == nil {
		texts = map[string]any{}
	}
	maps.Copy(texts, body.Texts)
	if why == "" && st.Texts != nil {
		why = codeTexts(st, texts)
	}
	w, h := cmp.Or(deref(body.Width), m.Width), cmp.Or(deref(body.Height), m.Height)
	fps := cmp.Or(deref(body.FPS), m.FPS)
	seconds := m.DurationS
	if body.LengthS != nil {
		seconds = *body.LengthS
	}
	if why == "" {
		shot := dto.CodeShot{Style: "x", Prompt: "x", Width: &w, Height: &h, FPS: &fps, LengthS: &seconds}
		why = shot.Validate()
	}
	if why != "" {
		return out, network.NewUnprocessableError(why, nil)
	}
	if out.workflow, out.node, err = s.codeWorkflow(); err != nil {
		return out, err
	}
	out.frames = max(2*fps, int(math.Round(seconds*float64(fps))))
	out.seconds = float64(out.frames) / float64(fps)
	// plan 59 phase 6: the take's sound unless asked; the style's line, else (its pack off) the one it was made with
	sound := st
	if sound.Sound == nil && onErr == nil {
		sound.Sound = on.Style.Sound
	}
	was, fromWas := src.state.SoundPlan, false
	if sound.Sound == nil && was != nil && was.Music != "" {
		sound.Sound, fromWas = &codeStyleSound{Music: was.Music, Effects: was.Effects}, true
	}
	mode := cmp.Or(deref(body.Sound), src.state.Sound)
	if body.Sound == nil && sound.Sound == nil { // the take's sound, not asked: what the style can still make
		mode = "off"
	}
	fx := editEffects(deref(body.Change), src.state.Prompt, was, sound.Sound)
	if body.Sound == nil && mode == "music_effects" && sound.Sound != nil && len(sound.Sound.Effects) == 0 && len(fx) == 0 {
		mode = "music"
	}
	styleSound := sound.Sound
	if fromWas { // the pack is off: no style line to tell from the take's
		styleSound = nil
	}
	if out.sound, err = planSound(&sound, st.Title, mode, editSoundLine(deref(body.Change), src.state.Prompt, was, styleSound), fx, opts, out.seconds, manifestMusic(m)); err != nil {
		return out, err
	}
	if out.sound != nil && fromWas {
		out.sound.BPM = was.BPM // its BPM option is not known with the pack off
	}
	if body.Change != nil {
		out.stillsFirst = stillsFirst(st, out.seconds, body.StillsFirst)
	}
	n := out.node
	var plain map[string]any
	raw, _ := json.Marshal(opts)
	_ = json.Unmarshal(raw, &plain)
	styleRef := out.style.refText()
	if body.Change == nil {
		styleRef = m.Style.Pack + "/" + m.Style.Name + "@" + m.Style.Version
	}
	out.inputs = map[string]any{n + ".style": styleRef, n + ".options": plain, n + ".width": float64(w),
		n + ".height": float64(h), n + ".fps": float64(fps), n + ".frames": float64(out.frames)}
	out.write = message.CodeWrite{Style: message.CodeStyle(m.Style), Prompt: src.state.Prompt, Options: opts, Texts: texts,
		Inputs: []message.CodeInput{}, Width: w, Height: h, FPS: fps, DurationS: out.seconds, Dim: st.Dim, Seed: m.Seed,
		StillsFirst: out.stillsFirst, Cues: out.sound != nil && len(out.sound.Effects) > 0, Effects: out.sound.cueEffects(),
		Budget: message.CodeBudget{Tokens: 1000, Calls: 1, Rounds: 0},
		Edit:   &message.CodeEditFrom{BundleKey: *src.state.BundleKey, Change: body.Change}}
	if body.Change != nil {
		settings, writer, err := s.codeWriter(ctx, tx, nil)
		if err != nil {
			return out, err
		}
		cw := message.CodeWriterModel(writer)
		out.write.Style = message.CodeStyle(out.style.ref())
		out.write.Writer, out.write.Settings = &cw, &settings
		out.write.Budget = message.CodeBudget{Tokens: codeBudget(out.seconds), Calls: codeCalls, Rounds: codeRounds}
	}
	return out, nil
}

// editSoundLine is an Edit's music line: the change's Sound line, else the take's own music line when it was not the
// style's (an earlier change's: an Edit keeps its source's prompt), else the prompt's. style nil: no style line.
func editSoundLine(change, prompt string, was *codeSoundPlan, style *codeStyleSound) string {
	line := soundLine(change)
	if line == "" && was != nil && (style == nil || was.Music != style.Music) {
		line = was.Music
	}
	return cmp.Or(line, soundLine(prompt))
}

// editEffects is an Edit's Effects line: the change's, else the effects the take made that are not the style's (an
// earlier change's or its prompt's), else the prompt's.
func editEffects(change, prompt string, was *codeSoundPlan, style *codeStyleSound) [][2]string {
	if fx := promptEffects(change); fx != nil {
		return fx
	}
	if was != nil && style != nil {
		var own [][2]string
		for _, typ := range slices.Sorted(maps.Keys(was.Effects)) {
			if style.Effects[typ] != was.Effects[typ] {
				own = append(own, [2]string{typ, was.Effects[typ]})
			}
		}
		if own != nil {
			return own
		}
	}
	return promptEffects(prompt)
}

// manifestMusic is the take a bundle's `music` audio input came from (nil: none).
func manifestMusic(m codeManifest) *string {
	for _, in := range m.Inputs {
		if name, _, _ := strings.Cut(path.Base(in.Path), "."); name == "music" && in.Kind == "audio" && in.TakeID != "" {
			id := in.TakeID
			return &id
		}
	}
	return nil
}

func hasOption(st codeStyle, name string) bool {
	for _, o := range st.Options {
		if o["name"] == name {
			return true
		}
	}
	return false
}

// copyEditInputs copies the earlier run's inputs (its in/ copies; a video's manifest key) to the new run's in/, by
// key: an input take deleted since does not matter.
func (s *Service) copyEditInputs(ctx context.Context, from model.Run, m codeManifest, runID string) ([]message.CodeInput, error) {
	out := []message.CodeInput{}
	old := fmt.Sprintf("u/%s/code/%s/in/", from.OwnerID, from.ID)
	for _, in := range m.Inputs {
		base := path.Base(in.Path) // inputs/logo.png; a video's inputs/clip
		name, _, _ := strings.Cut(base, ".")
		key := old + base
		if in.Kind == "video" {
			if !strings.HasPrefix(in.Key, fmt.Sprintf("u/%s/code/", from.OwnerID)) || path.Clean(in.Key) != in.Key {
				return nil, network.NewUnprocessableError("inputs: "+name+" is not yours", nil)
			}
			key, base = in.Key, name+strings.ToLower(path.Ext(in.Key))
		}
		dst := fmt.Sprintf("u/%s/code/%s/in/%s", from.OwnerID, runID, base)
		if err := s.store.Copy(ctx, key, dst); errors.Is(err, storage.ErrNotFound) {
			s.dropCodeInputs(ctx, out)
			return nil, network.NewUnprocessableError("inputs: "+name+" is gone: make it again", nil)
		} else if err != nil {
			s.dropCodeInputs(ctx, out)
			return nil, err
		}
		out = append(out, message.CodeInput{Name: name, TakeID: in.TakeID, Key: dst, Kind: in.Kind})
	}
	return out, nil
}

// fixFailed is Fix on a shot that failed while it was written and kept its page: a new shot from that page with the
// note as its change. A second Fix answers the shot the first made while it is there.
func (s *Service) fixFailed(ctx context.Context, tx pgx.Tx, caller common.Caller, run model.Run, c *codeState, note string) (*dto.Run, []message.CodeInput, error) {
	if c.FixedBy != nil {
		if again, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 AND deleted_at IS NULL`,
			*c.FixedBy); err == nil {
			out := s.runDTO(again, nil)
			return &out, nil, nil
		} else if !errors.Is(err, errNotFound) {
			return nil, nil, err
		}
	}
	row, b, err := codeBlockOf(ctx, tx, run.ID, false) // API 1.138: a board's shot: its block must be free (run locked first: no board lock)
	if err != nil {
		return nil, nil, err
	}
	if b != nil {
		if err := codeBlockFree(ctx, tx, row, row.doc(), b, false); err != nil {
			return nil, nil, err
		}
	}
	session := run.SessionID
	// a failed Edit's page: the new shot joins the stack of the take that Edit came from
	_, made, copied, err := s.codeEdit(ctx, tx, caller, codeFrom{run: run, state: c, take: c.EditOf, session: &session}, &dto.CodeEdit{Change: &note})
	if err != nil || made == nil {
		return made, copied, err
	}
	c.FixedBy = &made.ID
	if _, err := tx.Exec(ctx, `UPDATE runs SET code = $2 WHERE id = $1`, run.ID, c); err != nil {
		return nil, copied, err
	}
	if b != nil { // API 1.138: it joins the block, with the failed run's hash (it renders that run's page as made)
		if err := copyCodeRow(ctx, tx, run.ID, made.ID); err != nil {
			return nil, copied, err
		}
	}
	return made, copied, nil
}

// editCodeShotTool is edit_code_shot: plan: true answers the plan (no card); otherwise the magic_run card's preview
// first when Ask is on or the shot's minutes pass the ask rule's limit, then the held run.
func (s *Service) editCodeShotTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var a struct {
		TakeID  string `json:"take_id"`
		BoardID string `json:"board_id"` // API 1.138: Change… on a board's Code shot
		Block   string `json:"block"`
		dto.CodeEdit
	}
	if err := strictArgs(req.Args, &a); err != nil {
		return toolErr("invalid", "args: %v", err)
	}
	body := a.CodeEdit
	if detail := body.Validate(); detail != "" {
		return toolErr("invalid", "args: %s", detail)
	}
	onBoard := a.BoardID != "" || a.Block != ""
	switch {
	case onBoard && (a.BoardID == "" || a.Block == "" || body.Change == nil):
		return toolErr("invalid", "args: on a board, board_id, block and change")
	case onBoard && (body.Options != nil || body.Texts != nil || body.Width != nil || body.Height != nil ||
		body.FPS != nil || body.LengthS != nil || body.Sound != nil || body.StillsFirst != nil):
		return toolErr("invalid", "args: on a board the block's options, texts, size, fps and length are used: edit_board them")
	case !onBoard && a.TakeID == "":
		return toolErr("invalid", "args: take_id, or board_id and block")
	}
	edit := func(plan bool) (*dto.RunPlan, any, error) {
		body.Plan = plan
		if onBoard {
			me := &dto.MagicCodeEdit{Change: *body.Change, Plan: plan}
			if a.TakeID != "" {
				me.Take = &a.TakeID
			}
			if detail := me.Validate(); detail != "" {
				return nil, nil, network.NewUnprocessableError(detail, nil)
			}
			p, started, err := s.MagicCodeEdit(ctx, caller, a.BoardID, a.Block, me)
			return p, started, err
		}
		p, run, err := s.TakeCodeEdit(ctx, caller, a.TakeID, &body)
		return p, run, err
	}
	asked := body.Plan
	plan, _, err := edit(true)
	if err != nil {
		return apiRefused(err, "edit_code_shot")
	}
	if asked {
		return message.ToolsReply{Result: plan}
	}
	var limit float64
	if err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		limit, err = askAbove(ctx, tx)
		return err
	}); err != nil {
		return apiRefused(err, "edit_code_shot")
	}
	seconds := float64(plan.Code.WriteS + plan.Code.RenderS)
	if plan.Reason == nil && !req.Confirmed && (req.Ask || seconds/60 > limit) {
		what := "Re-render"
		if body.Change != nil {
			what = "Edit: " + *body.Change
		}
		text := fmt.Sprintf("%s · %dk tokens", what, plan.Code.Tokens/1000) // the card: Code shot <text>?
		return message.ToolsReply{Preview: map[string]any{
			"plan":   map[string]any{"limit_minutes": limit, "seconds": seconds, "ask": true, "ask_text": text},
			"frames": []any{}, "rest": map[string]any{"blocks": []string{}, "names": []string{"Code"},
				"seconds": seconds, "host": plan.Host, "ask_text": text}}}
	}
	_, made, err := edit(false)
	if err != nil {
		return apiRefused(err, "edit_code_shot")
	}
	return message.ToolsReply{Result: made}
}
