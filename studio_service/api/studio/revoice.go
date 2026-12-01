package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Revoice (API 1.122, contracts/README.md "Revoice"; plan 47): a take's scan finds its speakers (a text run of the
// scan workflow, kept on takes.speakers per separator, as take facts are kept), then the revoice run gives each one
// another voice, studio expanding the speakers' picks into the workflow's spans rows.

// The workflows, in order of preference: the native pack's, then the fakes.
var (
	scanWorkflows  = []string{"revoice-scan", "echo-revoice-scan"}
	videoWorkflows = []string{"revoice", "echo-revoice"}
	audioWorkflows = []string{"revoice-audio", "echo-revoice-audio"}
)

const (
	revoiceMaxS     = 600.0
	revoiceMaxSpans = 512
	targetMaxS      = 30.0
	targetMinS      = 1.0
	defaultSep      = "htdemucs"
)

// scanEntry is one separator's scan on takes.speakers: its run, the hint, and the answer once read.
type scanEntry struct {
	RunID       string          `json:"run_id"`
	MaxSpeakers int             `json:"max_speakers"`
	Scan        json.RawMessage `json:"scan,omitempty"`
}

// scanAnswer is the scan's answer (the runner's JSON).
type scanAnswer struct {
	DurationS float64 `json:"duration_s"`
	Speakers  []struct {
		ID      string         `json:"id"`
		Spans   []dto.TimeSpan `json:"spans"`
		Seconds float64        `json:"seconds"`
	} `json:"speakers"`
	Others       []dto.TimeSpan `json:"others"`
	Overlaps     []dto.TimeSpan `json:"overlaps"`
	BackgroundDB float64        `json:"background_db"`
	DialogueDB   float64        `json:"dialogue_db"`
	Stems        struct {
		Dialogue   string `json:"dialogue"`
		Background string `json:"background"`
	} `json:"stems"`
}

// revoiceTake is what the routes read of the take.
type revoiceTake struct {
	Kind      string
	SessionID *string
	HasAudio  bool
	Seconds   float64
	Speakers  map[string]scanEntry
}

func readRevoiceTake(ctx context.Context, tx pgx.Tx, ownerID, takeID string, lock bool) (revoiceTake, error) {
	var t revoiceTake
	var raw []byte
	q := `SELECT kind, session_id::text, coalesce((video->>'has_audio')::bool, true),
		coalesce((video->>'duration_s')::float8, (audio->>'duration_s')::float8, 0), speakers
		FROM takes WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND ready`
	if lock {
		q += ` FOR UPDATE`
	}
	err := tx.QueryRow(ctx, q, takeID, ownerID).Scan(&t.Kind, &t.SessionID, &t.HasAudio, &t.Seconds, &raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, errNotFound
	} else if err != nil {
		return t, err
	}
	t.Speakers = map[string]scanEntry{}
	if raw != nil {
		_ = json.Unmarshal(raw, &t.Speakers)
	}
	return t, nil
}

// revoiceCheck refuses a take Revoice cannot change (422).
func revoiceCheck(takeID string, t revoiceTake) error {
	switch {
	case t.Kind != "video" && t.Kind != "audio":
		return network.NewUnprocessableError("take "+takeID+" is "+t.Kind+"; Revoice changes the voices of video and audio takes", nil)
	case !t.HasAudio:
		return network.NewUnprocessableError("No sound in this take", nil)
	case t.Seconds > revoiceMaxS:
		return network.NewUnprocessableError("take "+takeID+" is longer than 600 s", nil)
	}
	return nil
}

// revoiceWorkflow is the first of ids that can run now, with the node of its kind suffix; none: why, in plain words
// after `what` ("Can't find speakers", "Can't revoice").
func (s *Service) revoiceWorkflow(ids []string, suffixes []string, what string) (registry.Workflow, string, string) {
	templates, now := s.registry.Workflows(), time.Now()
	first, reasons := "", map[string]string{}
	for _, id := range ids {
		i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id })
		if i < 0 {
			continue
		}
		workflow := templates[i]
		node := revoiceNode(workflow, suffixes)
		if node == "" {
			continue
		}
		graph := map[string]registry.Node{}
		for nid, n := range workflow.Nodes {
			n.Params = merged(workflow.NodeSchemas[n.Kind], n.Params)
			graph[nid] = n
		}
		nodes, _ := json.Marshal(graph)
		_, _, reason := eligible(s.registry, s.registry.Hosts(), model.Run{WorkflowID: workflow.ID, Env: workflow.Env, Nodes: nodes}, now)
		if reason == "" {
			return workflow, node, ""
		}
		if first == "" {
			first = id
		}
		reasons[id] = reason
	}
	reason := reasons[first]
	switch {
	case first == "" || (strings.HasPrefix(reason, "no live host for env") && !strings.Contains(reason, " has ")):
		return registry.Workflow{}, "", what + ": no runner that can revoice is on; start the Mac's runner and ask again."
	case strings.Contains(reason, " has model "):
		return registry.Workflow{}, "", what + ": Revoice is not on this Mac; download it in Models and ask again."
	}
	return registry.Workflow{}, "", what + " now: " + reason + "."
}

func revoiceNode(w registry.Workflow, suffixes []string) string {
	for _, id := range slices.Sorted(maps.Keys(w.Nodes)) {
		for _, suffix := range suffixes {
			if strings.HasSuffix(w.Nodes[id].Kind, suffix) {
				return id
			}
		}
	}
	return ""
}

// hasParam: the node's schema has the param (the fakes leave out separator and converter).
func hasParam(w registry.Workflow, node, name string) bool {
	return slices.ContainsFunc(w.NodeSchemas[w.Nodes[node].Kind].Params, func(p registry.Param) bool { return p.Name == name })
}

// revoiceSession is the take's session, else the caller's newest.
func revoiceSession(ctx context.Context, tx pgx.Tx, ownerID string, sessionID *string) (string, error) {
	if sessionID != nil {
		return *sessionID, nil
	}
	var id string
	err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE owner_id = $1 ORDER BY updated_at DESC LIMIT 1`, ownerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", network.NewConflictError("open Create once first: Revoice needs a session", nil)
	}
	return id, err
}

// FindSpeakers is POST /takes/{id}/speakers: the scan run (none sent when the same scan is ready or running).
func (s *Service) FindSpeakers(ctx context.Context, caller common.Caller, takeID string, body *dto.SpeakerScanRequest, on ...string) (dto.SpeakerScan, error) {
	if !utility.IsUUID(takeID) {
		return dto.SpeakerScan{}, errNotFound
	}
	if !s.registry.Ready() {
		return dto.SpeakerScan{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	sep, hint := cmp.Or(deref(body.Separator), defaultSep), 0
	if body.MaxSpeakers != nil {
		hint = *body.MaxSpeakers
	}
	var out dto.SpeakerScan
	var created *dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := readRevoiceTake(ctx, tx, caller.ID, takeID, true)
		if err != nil {
			return err
		}
		if err := revoiceCheck(takeID, t); err != nil {
			return err
		}
		if e, ok := t.Speakers[sep]; ok && e.MaxSpeakers == hint {
			if out, err = s.scanOf(ctx, tx, caller, takeID, sep, t); err != nil || out.State == "ready" || out.State == "scanning" {
				return err
			}
		}
		workflow, node, why := s.revoiceWorkflow(scanWorkflows, []string{"/scan", "/revoice_scan"}, "Can't find speakers")
		if why != "" {
			return network.NewConflictError(why, nil)
		}
		session, err := revoiceSession(ctx, tx, caller.ID, t.SessionID)
		if err != nil {
			return err
		}
		inputs := map[string]any{node + ".source": map[string]any{"take_id": takeID}, node + ".max_speakers": hint}
		if hasParam(workflow, node, "separator") {
			inputs[node+".separator"] = sep
		}
		run, err := s.createRun(ctx, tx, caller, session, &dto.RunRequest{WorkflowID: workflow.ID, Inputs: jsonInputs(inputs), Ask: true})
		if err != nil {
			return err
		}
		created = &run
		entry, _ := json.Marshal(scanEntry{RunID: run.ID, MaxSpeakers: hint})
		if _, err := tx.Exec(ctx, `UPDATE takes SET speakers = jsonb_set(coalesce(speakers, '{}'), ARRAY[$2::text], $3::jsonb)
			WHERE id = $1`, takeID, sep, entry); err != nil {
			return err
		}
		t.Speakers[sep] = scanEntry{RunID: run.ID, MaxSpeakers: hint}
		out, err = s.scanOf(ctx, tx, caller, takeID, sep, t)
		return err
	})
	if err == nil && len(on) == 2 && on[0] != "" {
		err = s.tx(ctx, caller, func(tx pgx.Tx) error { return guessSpeakers(ctx, tx, on[0], on[1], &out) })
	}
	if err == nil && created != nil {
		err = s.placeQueued(ctx, created)
	}
	return out, err
}

// MagicRevoice is POST …/magic/boards/{id}/blocks/{block}/revoice (API 1.123): Revoice of the shot's shown take as a
// board run (its block's runs, revoice_of the take), in the board's session.
func (s *Service) MagicRevoice(ctx context.Context, caller common.Caller, id, block string, body *dto.MagicRevoice) (dto.MagicRunStarted, error) {
	if !s.registry.Ready() {
		return dto.MagicRunStarted{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.MagicRunStarted{Started: []dto.MagicStarted{}, Skipped: []dto.MagicSkipped{}}
	var run dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readBoard(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if err := boardAt(ctx, tx, row, body.Revision); err != nil {
			return err
		}
		d := row.doc()
		b := findBlock(d, block)
		if b == nil {
			return errNotFound
		}
		name := strings.Split(b.Name, " · ")[0]
		take := b.Shown()
		switch {
		case b.Kind != "video":
			return network.NewUnprocessableError(name+" is not a shot", nil)
		case take == "":
			return network.NewUnprocessableError(name+" has no take yet", nil)
		case d.IsOff(b):
			return network.NewUnprocessableError(name+" is turned off", nil)
		case b.Mute:
			return network.NewUnprocessableError("Put sound back first", nil)
		}
		runs, err := boardRuns(ctx, tx, row.ID, d)
		if err != nil {
			return err
		}
		if blockStatuses(d, runs)[b.ID].Status == "running" {
			return network.NewConflictError(name+" is already running", nil)
		}
		session, err := boardSession(ctx, tx, &row)
		if err != nil {
			return err
		}
		if run, err = s.revoiceIn(ctx, tx, caller, take, &body.RevoiceRequest, &session); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, seed, via, width,
			height, fps, revoice_of) VALUES ($1, $2, $3, $4, $5, -1, $6, $7, $8, $9, $10)`, run.ID, row.OwnerID, row.ID, b.ID,
			inputsHash(d, b), common.ViaOf(caller.Via), d.Target.Width, d.Target.Height, d.Target.FPS, take); err != nil {
			return err
		}
		out.Started = append(out.Started, dto.MagicStarted{Block: b.ID, RunID: run.ID})
		out.Board, err = s.boardDTO(ctx, tx, row)
		return err
	})
	if err == nil {
		err = s.placeQueued(ctx, &run)
	}
	return out, err
}

// GetSpeakers is GET /takes/{id}/speakers.
func (s *Service) GetSpeakers(ctx context.Context, caller common.Caller, takeID, separator string, on ...string) (dto.SpeakerScan, error) {
	if !utility.IsUUID(takeID) {
		return dto.SpeakerScan{}, errNotFound
	}
	sep := cmp.Or(separator, defaultSep)
	if sep != defaultSep {
		return dto.SpeakerScan{}, network.NewUnprocessableError("separator must be htdemucs", nil)
	}
	var out dto.SpeakerScan
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := readRevoiceTake(ctx, tx, caller.ID, takeID, false)
		if err == nil {
			out, err = s.scanOf(ctx, tx, caller, takeID, sep, t)
		}
		if err == nil && len(on) == 2 && on[0] != "" {
			err = guessSpeakers(ctx, tx, on[0], on[1], &out)
		}
		return err
	})
	return out, err
}

// guessSpeakers (API 1.123) puts on each speaker of scan the speaker of the dialogues tied to block on board id
// (in board order, each asset once, by its first line): the n-th one is S<n>'s guess, its label the asset's name.
// ponytail: by order of first speech, not by the lines' times; a scan speaker no line names keeps "Speaker n".
func guessSpeakers(ctx context.Context, tx pgx.Tx, boardID, block string, scan *dto.SpeakerScan) error {
	if !utility.IsUUID(boardID) {
		return errNotFound
	}
	row, err := readBoard(ctx, tx, boardID, false)
	if err != nil {
		return err
	}
	d := row.doc()
	if findBlock(d, block) == nil {
		return errNotFound
	}
	var lines []*magic.Block
	for _, l := range d.Links {
		if slices.Contains(l.To, block) {
			if b := findBlock(d, l.Block); b != nil && isDialogue(b) {
				lines = append(lines, b)
			}
		}
	}
	slices.SortStableFunc(lines, func(a, b *magic.Block) int { return cmp.Compare(a.At, b.At) })
	var order []string
	for _, b := range lines {
		for _, t := range dialogueTurns(b) {
			if who, _ := t["speaker"].(string); who != "" && !slices.Contains(order, who) {
				order = append(order, who)
			}
		}
	}
	for i := range scan.Speakers {
		if i >= len(order) {
			break
		}
		a := findAsset(d, order[i])
		if a == nil {
			continue
		}
		scan.Speakers[i].Label = string([]rune(a.Name)[:min(len([]rune(a.Name)), 80)])
		scan.Speakers[i].Guess = &dto.SpeakerGuess{Asset: a.ID, Name: scan.Speakers[i].Label, VoiceID: a.VoiceID}
	}
	return nil
}

// scanOf is the take's scan for sep: read from its run once it succeeded, then kept on the take.
func (s *Service) scanOf(ctx context.Context, tx pgx.Tx, caller common.Caller, takeID, sep string, t revoiceTake) (dto.SpeakerScan, error) {
	out := dto.SpeakerScan{State: "none", TakeID: takeID, Separator: sep, Speakers: []dto.ScanSpeaker{},
		Others: []dto.TimeSpan{}, Overlaps: []dto.TimeSpan{}}
	e, ok := t.Speakers[sep]
	if !ok {
		return out, nil
	}
	out.MaxSpeakers, out.RunID = e.MaxSpeakers, &e.RunID
	raw := e.Scan
	if raw == nil {
		var status string
		var failure *string
		var answer []byte
		err := tx.QueryRow(ctx, `SELECT status, error, answer FROM runs WHERE id = $1 AND owner_id = $2`, e.RunID,
			caller.ID).Scan(&status, &failure, &answer)
		switch {
		case errors.Is(err, pgx.ErrNoRows): // the run was deleted before its answer was read
			out.RunID = nil
			return out, nil
		case err != nil:
			return out, err
		case status == "queued" || status == "running":
			out.State = "scanning"
			return out, nil
		case status != "succeeded":
			out.State, out.Error = "failed", scanError(failure, status)
			return out, nil
		}
		var rec struct {
			Tries []struct {
				Text string `json:"text"`
			} `json:"tries"`
		}
		if json.Unmarshal(answer, &rec) != nil || len(rec.Tries) == 0 {
			out.State, out.Error = "failed", "The scan gave no answer; find the speakers again."
			return out, nil
		}
		raw = json.RawMessage(rec.Tries[len(rec.Tries)-1].Text)
		if _, err := tx.Exec(ctx, `UPDATE takes SET speakers = jsonb_set(speakers, ARRAY[$2::text, 'scan'], $3::jsonb)
			WHERE id = $1 AND speakers ? $2`, takeID, sep, []byte(raw)); err != nil {
			return out, err
		}
	}
	var a scanAnswer
	if err := json.Unmarshal(raw, &a); err != nil {
		out.State, out.Error = "failed", "The scan's answer cannot be read; find the speakers again."
		return out, nil
	}
	out.State, out.DurationS, out.BackgroundDB, out.DialogueDB = "ready", &a.DurationS, &a.BackgroundDB, &a.DialogueDB
	for i, sp := range a.Speakers {
		out.Speakers = append(out.Speakers, dto.ScanSpeaker{ID: sp.ID, Label: fmt.Sprintf("Speaker %d", i+1),
			Spans: sp.Spans, Seconds: sp.Seconds})
	}
	if a.Others != nil {
		out.Others = a.Others
	}
	if a.Overlaps != nil {
		out.Overlaps = a.Overlaps
	}
	prefix := "u/" + caller.ID + "/"
	if strings.HasPrefix(a.Stems.Dialogue, prefix) && strings.HasPrefix(a.Stems.Background, prefix) {
		out.Stems = &dto.ScanStems{DialogueURL: s.signer.Sign(a.Stems.Dialogue), BackgroundURL: s.signer.Sign(a.Stems.Background)}
	}
	return out, nil
}

// scanError is a failed scan's reason without the node id (`scan: No speech found in this take`).
func scanError(failure *string, status string) string {
	if failure == nil || *failure == "" {
		if status == "cancelled" {
			return "The scan was stopped; find the speakers again."
		}
		return "The scan failed; find the speakers again."
	}
	why := *failure
	if i := strings.Index(why, ": "); i > 0 && !strings.Contains(why[:i], " ") {
		why = why[i+2:]
	}
	return string([]rune(why)[:min(len([]rune(why)), 500)])
}

// jsonInputs is inputs as a caller's JSON body decodes (numbers float64, rows []any), as the run checks read them.
func jsonInputs(inputs map[string]any) map[string]any {
	raw, _ := json.Marshal(inputs)
	out := map[string]any{}
	_ = json.Unmarshal(raw, &out)
	return out
}

// revoiceRow is one spans row of the revoice workflow.
type revoiceRow struct {
	Speaker string         `json:"speaker"`
	Start   float64        `json:"start"`
	End     float64        `json:"end"`
	Target  map[string]any `json:"target"`
}

// Revoice is POST /takes/{id}/revoice: the picks expanded into spans rows and one run of the revoice workflow.
func (s *Service) Revoice(ctx context.Context, caller common.Caller, takeID string, body *dto.RevoiceRequest) (dto.Run, error) {
	if !utility.IsUUID(takeID) {
		return dto.Run{}, errNotFound
	}
	if !s.registry.Ready() {
		return dto.Run{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	var out dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		out, err = s.revoiceIn(ctx, tx, caller, takeID, body, nil)
		return err
	})
	if err == nil {
		err = s.placeQueued(ctx, &out)
	}
	return out, err
}

// revoiceIn is Revoice in the caller's transaction, its run in session (nil: the take's, else the caller's newest).
func (s *Service) revoiceIn(ctx context.Context, tx pgx.Tx, caller common.Caller, takeID string, body *dto.RevoiceRequest, session *string) (dto.Run, error) {
	sep := cmp.Or(deref(body.Separator), defaultSep)
	var out dto.Run
	err := func() error {
		t, err := readRevoiceTake(ctx, tx, caller.ID, takeID, false)
		if err != nil {
			return err
		}
		if err := revoiceCheck(takeID, t); err != nil {
			return err
		}
		scan, err := s.scanOf(ctx, tx, caller, takeID, sep, t)
		if err != nil {
			return err
		} else if scan.State != "ready" {
			return network.NewConflictError("find the speakers first", nil)
		}
		rows, err := s.revoiceRows(ctx, tx, caller, scan, t.Seconds, body)
		if err != nil {
			return err
		}
		bg := 0.0
		if body.BackgroundDB != nil {
			bg = *body.BackgroundDB
		}
		if len(rows) == 0 && bg == 0 {
			return network.NewUnprocessableError("Nothing to change", nil)
		}
		ids := videoWorkflows
		if t.Kind == "audio" {
			ids = audioWorkflows
		}
		workflow, node, why := s.revoiceWorkflow(ids, []string{"/revoice"}, "Can't revoice")
		if why != "" {
			return network.NewConflictError(why, nil)
		}
		if session == nil {
			sid, err := revoiceSession(ctx, tx, caller.ID, t.SessionID)
			if err != nil {
				return err
			}
			session = &sid
		}
		inputs := map[string]any{node + ".source": map[string]any{"take_id": takeID}, node + ".spans": rows,
			node + ".background_db": bg}
		if hasParam(workflow, node, "separator") {
			inputs[node+".separator"] = sep
		}
		if hasParam(workflow, node, "converter") {
			inputs[node+".converter"] = cmp.Or(deref(body.Converter), "seedvc")
		}
		out, err = s.createRun(ctx, tx, caller, *session, &dto.RunRequest{WorkflowID: workflow.ID, Inputs: jsonInputs(inputs)})
		return err
	}()
	return out, err
}

// revoiceRows expands the picks: every span of a speaker with a target (its own spans when given), and every other
// sound given to such a speaker, with that speaker's target clip; in time order, checked.
func (s *Service) revoiceRows(ctx context.Context, tx pgx.Tx, caller common.Caller, scan dto.SpeakerScan, seconds float64, body *dto.RevoiceRequest) ([]revoiceRow, error) {
	refuse := func(why string) ([]revoiceRow, error) { return nil, network.NewUnprocessableError(why, nil) }
	known := map[string]dto.ScanSpeaker{}
	for _, sp := range scan.Speakers {
		known[sp.ID] = sp
	}
	targets := map[string]map[string]any{}
	rows := []revoiceRow{} // never null: an empty list when only the background changes
	seen := map[string]bool{}
	for _, sp := range body.Speakers {
		scanned, ok := known[sp.ID]
		switch {
		case !ok:
			return refuse("unknown speaker " + sp.ID)
		case seen[sp.ID]:
			return refuse(sp.ID + " is given twice")
		}
		seen[sp.ID] = true
		if sp.Target.Keep != nil {
			continue
		}
		target, err := s.revoiceTarget(ctx, tx, caller, sp.Target, body.Consent)
		if err != nil {
			return nil, err
		}
		targets[sp.ID] = target
		spans := sp.Spans
		if len(spans) == 0 {
			spans = scanned.Spans
		}
		for _, span := range spans {
			rows = append(rows, revoiceRow{Speaker: sp.ID, Start: span.Start, End: span.End, Target: target})
		}
	}
	for _, o := range body.Others {
		if _, ok := known[o.To]; !ok {
			return refuse("unknown speaker " + o.To)
		}
		if target, ok := targets[o.To]; ok { // given to a speaker who keeps: nothing to convert
			rows = append(rows, revoiceRow{Speaker: o.To, Start: o.Start, End: o.End, Target: target})
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Start < rows[j].Start })
	if len(rows) > revoiceMaxSpans {
		return refuse(fmt.Sprintf("at most %d spans", revoiceMaxSpans))
	}
	for i := range rows {
		// the diarizer's last span can run past the picture (owner, 2026-11-30: a 5.232 s end on a 5.167 s take,
		// refused): an end past the take is held to it; a span that starts past it is still refused
		rows[i].End = min(rows[i].End, seconds)
		r := rows[i]
		if r.Start < 0 || r.End <= r.Start {
			return refuse("a span must be inside the take")
		}
		if i > 0 && r.Start < rows[i-1].End {
			return refuse("the spans of " + rows[i-1].Speaker + " and " + r.Speaker + " overlap")
		}
	}
	return rows, nil
}

// revoiceTarget is a target as the workflow's media value {take_id, in, out}: a voice's clip, or a take's part with
// the clone tick.
func (s *Service) revoiceTarget(ctx context.Context, tx pgx.Tx, caller common.Caller, t dto.RevoiceTarget, consent bool) (map[string]any, error) {
	refuse := func(why string) (map[string]any, error) { return nil, network.NewUnprocessableError(why, nil) }
	if t.VoiceID != nil {
		voices, err := readVoices(ctx, tx, s.registry, caller.ID, []string{*t.VoiceID})
		if err != nil {
			return nil, err
		}
		v, ok := voices[strings.ToLower(*t.VoiceID)]
		if !ok {
			v, ok = voices[*t.VoiceID]
		}
		switch {
		case !ok:
			return refuse("voice " + *t.VoiceID + " not found")
		case v.Voice.Clip == nil:
			return refuse(v.Name + "'s voice has no clip: pick one of " + v.Name + "'s lines, or save a take as " + v.Name + "'s voice")
		}
		c := v.Voice.Clip
		return map[string]any{"take_id": c.TakeID, "in": c.In, "out": math.Min(c.Out, c.In+targetMaxS)}, nil
	}
	id := *t.TakeID
	if !utility.IsUUID(id) {
		return refuse("take " + id + " not found")
	}
	var kind string
	var hasAudio bool
	var seconds float64
	err := tx.QueryRow(ctx, `SELECT kind, coalesce((video->>'has_audio')::bool, true),
		coalesce((video->>'duration_s')::float8, (audio->>'duration_s')::float8, 0)
		FROM takes WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND ready`, id, caller.ID).Scan(&kind, &hasAudio, &seconds)
	switch {
	case errors.Is(err, pgx.ErrNoRows) || (err == nil && (kind == "image" || !hasAudio)):
		return refuse("take " + id + " not found")
	case err != nil:
		return nil, err
	case !consent:
		return refuse("a voice from a take needs your OK that you have the right to use it")
	}
	in := 0.0
	if t.In != nil {
		in = *t.In
	}
	end := math.Min(in+targetMaxS, seconds)
	if t.Out != nil {
		end = *t.Out
	}
	if in < 0 || end > seconds+0.001 || end-in < targetMinS || end-in > targetMaxS+0.001 {
		return refuse(fmt.Sprintf("the voice's part of take %s must be 1-30 s inside it", id))
	}
	return map[string]any{"take_id": id, "in": in, "out": end}, nil
}
