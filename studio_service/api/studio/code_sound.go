package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Code shots: sound from our models (plan 59 phase 6; contracts/README.md "Code shots: the writer", Sound). When the
// page is packed a shot with sound is held at step `sound` while its chained runs work (the Draft, then upscale
// pattern: normal runs of its session, made as its owner): the music from the style's line, and with music_effects
// an effect per cue type. When the last ends their takes fill the render node's music and effects and the run is
// released; a part that failed is left out (Run.code.note), the shot still renders.

const (
	codeEffectS  = 2.0   // an effect's length
	codeMusicMax = 600.0 // the longest music made; a longer shot loops it (the render)
	codeMusicMin = 30.0  // the shortest music asked: ACE-Step's steady lengths start at 30 s; shorter ones end early
)

// musicSeconds is the music asked for a shot: a quarter longer than it (at least codeMusicMin), so the model's own
// ending falls after the cut and the render fades it out at the shot's end (live test 2026-12-07: 15 s asked for a
// 15 s shot was silent from 9 s). ponytail: a fixed margin; ask the model for no ending if its outros still show.
func musicSeconds(shot float64) float64 {
	return min(codeMusicMax, max(codeMusicMin, math.Ceil(shot*1.25)))
}

// soundLine is the prompt's own sound, the text after its last "Sound:" to the line's end ("": none): the music only,
// never the Effects line (effectsSpan), even on the same line before or after it.
func soundLine(prompt string) string {
	if i, j := effectsSpan(prompt); i >= 0 {
		prompt = prompt[:i] + "\n" + prompt[j:]
	}
	i := max(strings.LastIndex(prompt, "Sound:"), strings.LastIndex(prompt, "sound:"), strings.LastIndex(prompt, "SOUND:"))
	if i < 0 {
		return ""
	}
	line, _, _ := strings.Cut(prompt[i+len("sound:"):], "\n")
	return strings.Trim(line, " \t.")
}

// codeEffectsMax is the most effects a shot makes, the style's and the prompt's together.
const codeEffectsMax = 6

// effectType is a cue type (the style manifest's and cmd.code.write's).
var effectType = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)

// effectsSpan is the prompt's last Effects line, from its "Effects:" to the line's end or to a later "Sound:" on it
// (i -1: none). The "effects:" of "Sound effects:" is not one.
func effectsSpan(prompt string) (i, j int) {
	for end := len(prompt); ; end = i {
		head := prompt[:end]
		i = max(strings.LastIndex(head, "Effects:"), strings.LastIndex(head, "effects:"), strings.LastIndex(head, "EFFECTS:"))
		if i < 0 {
			return -1, -1
		}
		if !strings.HasSuffix(strings.ToLower(prompt[:i]), "sound ") {
			break
		}
	}
	j = len(prompt)
	if k := strings.IndexByte(prompt[i:], '\n'); k >= 0 {
		j = i + k
	}
	for _, m := range []string{"Sound:", "SOUND:"} { // a lowercase "sound:" may be an effect's own words
		if k := strings.Index(prompt[i:j], m); k >= 0 {
			j = i + k
		}
	}
	return i, j
}

// promptEffects is the prompt's own Effects line (plan 63, alpha.12 row 2, effectsSpan): items "type: prompt"
// separated by commas, in order; a part with no colon belongs to the item before it ("gull: a cry, far away"). A type
// is lowercased, spaces to _, other characters outside [a-z0-9_-] dropped; an item whose type still fails effectType or
// has no prompt is skipped. A prompt is cut at 200 characters (the manifest's limit).
func promptEffects(prompt string) [][2]string {
	i, j := effectsSpan(prompt)
	if i < 0 {
		return nil
	}
	var items []string
	for part := range strings.SplitSeq(prompt[i+len("effects:"):j], ",") {
		if n := len(items); n > 0 && !strings.Contains(part, ":") {
			items[n-1] += "," + part
		} else {
			items = append(items, part)
		}
	}
	var out [][2]string
	for _, item := range items {
		typ, what, ok := strings.Cut(item, ":")
		typ = strings.Map(func(r rune) rune {
			switch {
			case r == ' ' || r == '\t':
				return '_'
			case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '_', r == '-':
				return r
			}
			return -1
		}, strings.ToLower(strings.TrimSpace(typ)))
		what = strings.Trim(what, " \t.")
		if what = string([]rune(what)[:min(200, len([]rune(what)))]); !ok || what == "" || !effectType.MatchString(typ) {
			continue
		}
		out = append(out, [2]string{typ, what})
	}
	return out
}

// codeSoundWorkflows make a shot's sound: the real models, else the fake host's.
var codeSoundWorkflows = []string{"ace-step-music", "echo-music", "sa3-sound", "echo-sound"}

// codeSoundPlan is what a shot's sound is made from, kept in runs.code when it is held (the style may be off by then).
type codeSoundPlan struct {
	Music     string            `json:"music,omitempty"`   // the music model's style line ("": none made)
	BPM       int               `json:"bpm,omitempty"`     // from the style's bpm_option
	Effects   map[string]string `json:"effects,omitempty"` // cue type → prompt (music_effects only)
	Seconds   float64           `json:"seconds"`
	Seed      int64             `json:"seed"`
	MusicTake *string           `json:"music_take,omitempty"` // the style's music input: it is the music, none made
}

// cueEffects is cmd.code.write's effects: the cue types the page places (nil: none).
func (p *codeSoundPlan) cueEffects() map[string]string {
	if p == nil || len(p.Effects) == 0 {
		return nil
	}
	return p.Effects
}

// musicFor is what made a music take: an Edit reuses it only for the same.
func (p *codeSoundPlan) musicFor() string {
	return fmt.Sprintf("%s|%d|%.2f|%d", p.Music, p.BPM, musicSeconds(p.Seconds), p.Seed)
}

// codeSoundRun is a chained run: the music (Cue "") or the effect of a cue type.
type codeSoundRun struct {
	RunID string `json:"run_id"`
	Cue   string `json:"cue,omitempty"`
}

// codeSoundTakes are the takes a shot's sound used, with what made them (an Edit reuses them).
type codeSoundTakes struct {
	Music    *string                `json:"music,omitempty"`
	MusicFor string                 `json:"music_for,omitempty"`
	Effects  map[string]codeSoundFx `json:"effects,omitempty"`
}

type codeSoundFx struct {
	Take   string `json:"take"`
	Prompt string `json:"prompt"`
}

// soundKinds is CodeStyle.sound: what a style's Sound chip can make.
func soundKinds(st codeStyle) []string {
	if st.Sound == nil {
		return nil
	}
	if len(st.Sound.Effects) > 0 {
		return []string{"music", "effects"}
	}
	return []string{"music"}
}

// planSound is a shot's sound plan: nil with sound off and no music input; 422 when the style can't make it. line is
// the prompt's own sound (soundLine): the music's prompt in place of the style's line. fx is the prompt's Effects line
// (promptEffects): with music_effects, after the style's effects (a type the style has takes fx's prompt), at most
// codeEffectsMax in all; a style without effects makes music_effects when fx names some.
func planSound(st *codeStyle, title, mode, line string, fx [][2]string, opts map[string]any, seconds float64, musicTake *string) (*codeSoundPlan, error) {
	if mode == "" || mode == "off" {
		if musicTake == nil {
			return nil, nil
		}
		return &codeSoundPlan{Seconds: seconds, MusicTake: musicTake}, nil
	}
	if st == nil || st.Sound == nil {
		return nil, network.NewUnprocessableError("Sound: "+title+" has no music", nil)
	}
	if mode == "music_effects" && len(st.Sound.Effects) == 0 && len(fx) == 0 {
		return nil, network.NewUnprocessableError("Sound: "+title+" has no effects", nil)
	}
	out := &codeSoundPlan{Music: cmp.Or(line, st.Sound.Music), Seconds: seconds, MusicTake: musicTake}
	if musicTake != nil {
		out.Music = "" // your music is the music
	}
	if mode == "music_effects" {
		out.Effects = maps.Clone(st.Sound.Effects)
		if out.Effects == nil {
			out.Effects = map[string]string{}
		}
		for _, e := range fx {
			if _, has := out.Effects[e[0]]; has || len(out.Effects) < codeEffectsMax {
				out.Effects[e[0]] = e[1]
			}
		}
	}
	if name := st.Sound.BPMOption; name != "" {
		v, given := opts[name]
		if !given {
			for _, o := range st.Options {
				if o["name"] == name {
					v = o["default"]
				}
			}
		}
		if n, ok := number(v); ok {
			out.BPM = int(math.Round(n))
		}
	}
	return out, nil
}

// musicInput is the take a style's `music` audio input names (nil without one).
func musicInput(st codeStyle, takes map[string]string) *string {
	for _, in := range st.Inputs {
		if in["name"] == "music" && in["accepts"] == "audio" && takes["music"] != "" {
			id := takes["music"]
			return &id
		}
	}
	return nil
}

// soundSeconds is RunPlan.code.sound_s: the music's planned seconds (about the standard block's GPU seconds per unit
// of length) and 15 s an effect. ponytail: a fixed guess per run, not the queue; refine from past runs if it misleads.
func (s *Service) soundSeconds(p *codeSoundPlan) int {
	if p == nil {
		return 0
	}
	sec := 0.0
	if p.Music != "" {
		per := 0.6
		if w, ok := s.soundWorkflow("ace-step-music", "echo-music"); ok && w.Standard != nil && w.Standard.Seconds != nil {
			per = *w.Standard.Seconds
		}
		sec += 20 + per*musicSeconds(p.Seconds)
	}
	return int(math.Ceil(sec + 15*float64(len(p.Effects))))
}

// soundWorkflow is the first of ids published (the real model, else the fake host's).
func (s *Service) soundWorkflow(ids ...string) (registry.Workflow, bool) {
	ws := s.registry.Workflows()
	for _, id := range ids {
		if i := slices.IndexFunc(ws, func(w registry.Workflow) bool { return w.ID == id }); i >= 0 && ws[i].Standard != nil {
			return ws[i], true
		}
	}
	return registry.Workflow{}, false
}

// soundInputs are a music or sound workflow's run inputs by its standard block: the prompt, the length on its grid,
// an instrumental, the BPM and the seed.
func soundInputs(w registry.Workflow, prompt string, seconds float64, bpm int, seed int64) map[string]any {
	st := w.Standard
	inputs := map[string]any{}
	maps.Copy(inputs, st.Defaults)
	maps.Copy(inputs, st.Set)
	if path, ok := st.Fields["prompt"]; ok {
		inputs[path] = prompt
	}
	if path, ok := st.Fields["length"]; ok {
		p, _ := findParam(w, path)
		inputs[path] = onGrid(math.Ceil(seconds), p)
	}
	if path, ok := st.Fields["instrumental"]; ok {
		inputs[path] = true
	}
	if path, ok := st.Fields["bpm"]; ok && bpm > 0 {
		p, _ := findParam(w, path)
		inputs[path] = onGrid(float64(bpm), p)
	}
	if path, ok := st.Fields["seed"]; ok {
		inputs[path] = float64(seed)
	}
	return inputs
}

// CodeSound makes a packed shot's chained sound runs (the projector's hook, in the transaction that applies
// evt.code.done), as the run's owner in a savepoint: the parts its kept takes (an Edit's) don't already cover. A part
// that can't be made is a note, never the projector's failure.
func (s *Service) CodeSound(ctx context.Context, tx pgx.Tx, run model.Run, c *codeState) error {
	sp, err := tx.Begin(ctx)
	if err != nil {
		return err
	}
	if _, err := sp.Exec(ctx, `SELECT set_config('app.user_id', $1, true), set_config('app.role', 'user', true)`, run.OwnerID); err != nil {
		return err
	}
	if err := s.makeSound(ctx, sp, common.Caller{ID: run.OwnerID}, run, c); err != nil {
		_ = sp.Rollback(ctx)
		return err
	}
	if err := sp.Commit(ctx); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `SELECT set_config('app.user_id', '', true), set_config('app.role', 'system', true)`)
	return err
}

func (s *Service) makeSound(ctx context.Context, tx pgx.Tx, caller common.Caller, run model.Run, c *codeState) error {
	p := c.SoundPlan
	have := c.SoundTakes
	if have == nil {
		have = &codeSoundTakes{}
	}
	// kept takes still there (an Edit's): the rest is made
	var ids []string
	if have.Music != nil {
		ids = append(ids, *have.Music)
	}
	for _, fx := range have.Effects {
		ids = append(ids, fx.Take)
	}
	there, err := collect[string](ctx, tx, `SELECT id::text FROM takes WHERE id = ANY($1::uuid[]) AND owner_id = $2
		AND deleted_at IS NULL AND ready`, uuids(ids), run.OwnerID)
	if err != nil {
		return err
	}
	kept := &codeSoundTakes{Effects: map[string]codeSoundFx{}}
	if have.Music != nil && slices.Contains(there, *have.Music) && have.MusicFor == p.musicFor() && p.Music != "" {
		kept.Music, kept.MusicFor = have.Music, have.MusicFor
	}
	for cue, fx := range have.Effects {
		if slices.Contains(there, fx.Take) && p.Effects[cue] == fx.Prompt {
			kept.Effects[cue] = fx
		}
	}
	c.SoundTakes, c.SoundRuns, c.SoundNote = kept, nil, ""
	var misses []string
	made := func(cue, wf, prompt string, seconds float64, bpm int, seed int64, ids ...string) error {
		what := "No music"
		if cue != "" {
			what = "No " + cue + " effect"
		}
		w, ok := s.soundWorkflow(ids...)
		if !ok {
			misses = append(misses, what+": "+wf+" is on no host")
			return nil
		}
		part, err := tx.Begin(ctx)
		if err != nil {
			return err
		}
		out, err := s.createRun(ctx, part, caller, run.SessionID, &dto.RunRequest{WorkflowID: w.ID,
			Inputs: soundInputs(w, prompt, seconds, bpm, seed)})
		var refused *network.APIError
		if errors.As(err, &refused) && refused.Code < 500 {
			misses = append(misses, what+": "+refused.Message)
			return part.Rollback(ctx)
		} else if err != nil {
			return err
		}
		c.SoundRuns = append(c.SoundRuns, codeSoundRun{RunID: out.ID, Cue: cue})
		return part.Commit(ctx)
	}
	if p.Music != "" && kept.Music == nil {
		if err := made("", "ACE-Step", p.Music, musicSeconds(p.Seconds), p.BPM, p.Seed, "ace-step-music", "echo-music"); err != nil {
			return err
		}
	}
	for i, cue := range slices.Sorted(maps.Keys(p.Effects)) {
		if _, ok := kept.Effects[cue]; ok {
			continue
		}
		if err := made(cue, "Stable Audio 3", p.Effects[cue], codeEffectS, 0, p.Seed+int64(i)+1, "sa3-sound", "echo-sound"); err != nil {
			return err
		}
	}
	c.SoundNote = strings.Join(misses, "; ")
	if len(c.SoundRuns) > 0 {
		log.Printf("code %s: %d sound runs", run.ID, len(c.SoundRuns))
	}
	return nil
}

// soundDone moves a shot held at step sound on once every chained run has ended: their first takes with a content
// hash (a release needs one; outputs carry it) and the music input fill the render node's music and effects, a part that failed is a note, the step is render and the run is
// released; before that it reports `Sound <done>/<of>`. run is locked in tx.
func soundDone(ctx context.Context, tx pgx.Tx, run model.Run, c *codeState, nodes map[string]map[string]any) error {
	type ended struct {
		ID     string
		Status string
		Error  *string
		Take   *string
	}
	ids := make([]string, len(c.SoundRuns))
	for i, r := range c.SoundRuns {
		ids[i] = r.RunID
	}
	rows, err := collect[ended](ctx, tx, `SELECT r.id::text, r.status, r.error, (SELECT o.take_id::text FROM run_outputs o
		JOIN takes t ON t.id = o.take_id AND t.ready AND t.deleted_at IS NULL AND t.etag IS NOT NULL
		WHERE o.run_id = r.id ORDER BY o.idx LIMIT 1)
		FROM runs r WHERE r.id = ANY($1::uuid[]) AND r.owner_id = $2`, uuids(ids), run.OwnerID)
	if err != nil {
		return err
	}
	byID := map[string]ended{}
	done := 0
	for _, r := range rows {
		byID[r.ID] = r
		if terminal[r.Status] {
			done++
		}
	}
	node := codeNode(run)
	if done < len(ids) {
		graph, _ := json.Marshal(nodes)
		progress := map[string]any{"node": node, "step": max(1, done), "of": len(ids),
			"phase": fmt.Sprintf("Sound %d/%d", done, len(ids)), "phase_id": "sound"}
		if _, err := tx.Exec(ctx, `UPDATE runs SET nodes = $2, code = $3, progress = $4, updated_at = clock_timestamp()
			WHERE id = $1`, run.ID, graph, c, progress); err != nil {
			return err
		}
		return appendEvent(ctx, tx, run, "progress", time.Now(), progress)
	}
	takes := c.SoundTakes
	if takes == nil {
		takes = &codeSoundTakes{}
	}
	if takes.Effects == nil {
		takes.Effects = map[string]codeSoundFx{}
	}
	misses := []string{}
	if c.SoundNote != "" {
		misses = append(misses, c.SoundNote)
	}
	p := c.SoundPlan
	for _, sr := range c.SoundRuns {
		r := byID[sr.RunID]
		what := "No music"
		if sr.Cue != "" {
			what = "No " + sr.Cue + " effect"
		}
		switch {
		case r.Status == "succeeded" && r.Take != nil && sr.Cue == "":
			takes.Music, takes.MusicFor = r.Take, p.musicFor()
		case r.Status == "succeeded" && r.Take != nil:
			takes.Effects[sr.Cue] = codeSoundFx{Take: *r.Take, Prompt: p.Effects[sr.Cue]}
		case r.Status == "succeeded":
			misses = append(misses, what+": no take")
		case r.Status == "failed" && r.Error != nil:
			misses = append(misses, what+": "+*r.Error)
		default:
			misses = append(misses, what+": "+cmp.Or(r.Status, "gone"))
		}
	}
	params, _ := nodes[node]["params"].(map[string]any)
	if params == nil {
		params = map[string]any{}
	}
	music := []any{}
	if p.MusicTake != nil {
		music = append(music, map[string]any{"audio": map[string]any{"take_id": *p.MusicTake}})
	} else if takes.Music != nil {
		music = append(music, map[string]any{"audio": map[string]any{"take_id": *takes.Music}})
	}
	effects := []any{}
	for _, cue := range slices.Sorted(maps.Keys(takes.Effects)) {
		if _, asked := p.Effects[cue]; asked {
			effects = append(effects, map[string]any{"audio": map[string]any{"take_id": takes.Effects[cue].Take}, "type": cue})
		}
	}
	params["music"], params["effects"] = music, effects
	nodes[node]["params"] = params
	c.SoundTakes, c.Step = takes, "render"
	c.Note = nil
	if len(misses) > 0 {
		note := strings.Join(misses, "; ")
		c.Note = &note
	}
	graph, _ := json.Marshal(nodes)
	progress := map[string]any{"node": node, "step": max(1, c.Round), "of": codeRounds, "phase": "Rendering", "phase_id": "render"}
	if _, err := tx.Exec(ctx, `UPDATE runs SET nodes = $2, code = $3, progress = $4, updated_at = clock_timestamp() WHERE id = $1`,
		run.ID, graph, c, progress); err != nil {
		return err
	}
	return appendEvent(ctx, tx, run, "progress", time.Now(), progress)
}

// codeSoundEnded is runEnded's: a chained sound run that ended moves its shot on (soundDone).
func codeSoundEnded(ctx context.Context, tx pgx.Tx, run model.Run) error {
	if !slices.Contains(codeSoundWorkflows, run.WorkflowID) {
		return nil
	}
	key, _ := json.Marshal([]map[string]string{{"run_id": run.ID}})
	parent, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE owner_id = $1 AND status = 'queued'
		AND code IS NOT NULL AND code->>'step' = 'sound' AND code->'sound_runs' @> $2::jsonb FOR UPDATE`, run.OwnerID, key)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	c := readCode(parent.Code)
	var nodes map[string]map[string]any
	if c == nil || json.Unmarshal(parent.Nodes, &nodes) != nil {
		return nil
	}
	return soundDone(ctx, tx, parent, c, nodes)
}

// stopSound cancels a shot's chained sound runs still open (its Stop).
func (s *Service) stopSound(ctx context.Context, tx pgx.Tx, run model.Run) error {
	c := readCode(run.Code)
	if c == nil || len(c.SoundRuns) == 0 {
		return nil
	}
	for _, sr := range c.SoundRuns {
		child, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 AND owner_id = $2
			AND status IN ('queued', 'running') FOR UPDATE`, sr.RunID, run.OwnerID)
		if errors.Is(err, errNotFound) {
			continue
		} else if err != nil {
			return err
		}
		if _, err := s.cancelRun(ctx, tx, child); err != nil {
			return err
		}
	}
	return nil
}
