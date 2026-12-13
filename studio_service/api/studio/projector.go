package studio

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/gen"
	"github.com/helmstudio/studio_service/messaging"
	"github.com/helmstudio/studio_service/registry"
)

// Projector applies evt.run.<host>.<session_id>.<kind> to the runs and run_outputs tables and appends each applied event to
// the session's log, as System.
type Projector struct {
	pool *pgxpool.Pool
	// Workflows names a take's workflow and model (made_with); nil leaves them as the run's ids (and names no session).
	Workflows *registry.Registry
	// RemoteOn is the deployment's remote switch: a remote session namer is skipped while it is off (API 1.43).
	RemoteOn bool
	// Store holds the objects media jobs write: a last frame's copy, unused thumbnails deleted (API 1.48)
	Store storage.Store
	// Chain runs in the transaction that made a run terminal (API 1.124: a draft's upscale, Service.ChainUpscale); nil:
	// none
	Chain func(ctx context.Context, tx pgx.Tx, run model.Run) error
	// CodeSound makes a packed code shot's chained sound runs (plan 59 phase 6: Service.CodeSound); nil: none made
	CodeSound func(ctx context.Context, tx pgx.Tx, run model.Run, c *codeState) error
}

// NewProjector returns the projector writing through pool.
func NewProjector(pool *pgxpool.Pool) *Projector {
	return &Projector{pool: pool}
}

// MountNatsJetStream registers one handler per evt.run.* kind.
func (p *Projector) MountNatsJetStream(group *micro.NatsJetStreamGroup) {
	group.AddHandler("evt.run.*.*.status", handler(p, "status", p.applyStatusNamed))
	group.AddHandler("evt.run.*.*.progress", handler(p, "progress", applyProgress))
	group.AddHandler("evt.run.*.*.output", handler(p, "output", p.applyOutput))
}

// based is an event's data: every one has a seq.
type based interface{ Common() message.Base }

// applyFunc projects one event onto its run (locked, open or not) and returns what run_events stores for it; nil
// stores nothing (an event the run's state no longer takes).
type applyFunc[D based] func(ctx context.Context, tx pgx.Tx, run model.Run, event *gen.Message[D]) (any, error)

// handler decodes the envelope (an undecodable one is dropped), projects it and acks; a database failure naks it.
func handler[D based](p *Projector, typ string, apply applyFunc[D]) micro.NatsJetStreamHandlerFunc {
	return func(ctx context.Context, msg *micro.NatsJetStreamMessage) {
		event, err := micro.JsonToMsg[gen.Message[D]](msg.Data())
		if err != nil {
			micro.TermNatsJetStreamMessage(msg, err)
			return
		}
		host, session := routeOf(msg.Subject())
		if err := project(ctx, p.pool, typ, host, session, event, apply); err != nil {
			micro.NakNatsJetStreamMessage(ctx, msg, err)
			return
		}
		micro.AckNatsJetStreamMessage(msg)
	}
}

// routeOf is the <host> and <session_id> of evt.run.<host>.<session_id>.<kind> ("" for another shape). The host's
// NATS user may publish only evt.run.<its host>.>, so the subject names the publisher (contracts/README.md).
func routeOf(subject string) (string, string) {
	parts := strings.Split(subject, ".")
	if len(parts) != 5 {
		return "", ""
	}
	return parts[2], parts[3]
}

// project applies the event once per (job_id, attempt, seq) when its run belongs to the envelope's owner and the
// subject's session, the subject's host is the one the run's current attempt was released to and the event is of
// that attempt, then appends it to the session's log. Anything else is logged and skipped (acked). A terminal status
// frees the run's host for the dispatcher's next pass.
func project[D based](ctx context.Context, pool *pgxpool.Pool, typ, host, sessionID string, event *gen.Message[D], apply applyFunc[D]) error {
	seq := event.Data.Common().Seq
	if event.JobID == nil || !utility.IsUUID(*event.JobID) || seq < 1 {
		log.Printf("projector: dropping %s without a job_id or seq", event.Type)
		return nil
	}
	return common.System(ctx, pool, func(tx pgx.Tx) error {
		run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 FOR UPDATE`, *event.JobID)
		if errors.Is(err, errNotFound) || (err == nil && (run.OwnerID != event.OwnerID || run.SessionID != sessionID)) {
			log.Printf("projector: %s for unknown run %s (owner %s, session %s)", event.Type, *event.JobID, event.OwnerID, sessionID)
			return nil
		} else if err != nil {
			return err
		}
		if run.Host == nil || *run.Host != host { // another host (a lost attempt's, or forging): never its runs
			log.Printf("projector: dropping %s of run %s from host %q (released to %s)", event.Type, run.ID, host, deref(run.Host))
			return nil
		}
		attempt := event.Data.Common().Try()
		if attempt != run.Attempt { // a lost attempt's runner still talking: the run has moved on
			log.Printf("projector: dropping %s of run %s attempt %d (now %d)", event.Type, run.ID, attempt, run.Attempt)
			return nil
		}
		if first, err := messaging.FirstSeen(ctx, tx, run.ID, attempt, seq); err != nil || !first {
			return err
		}
		stored, err := apply(ctx, tx, run, event)
		if err != nil || stored == nil {
			return err
		}
		return appendEvent(ctx, tx, run, typ, eventTime(event.OccurredAt), stored)
	})
}

// applyStatus moves the run on when canMove allows it: running sets started_at, a terminal status the error and
// finished_at. The host stays the one written at release (data.host is informational). Anything else (a repeat,
// anything after the end) is ignored.
func applyStatus(ctx context.Context, tx pgx.Tx, run model.Run, event *gen.Message[message.Status]) (any, error) {
	data := event.Data
	if !canMove(run.Status, data.Status) {
		return nil, nil
	}
	if data.Status != "failed" {
		data.Error = nil
	} else if data.Error == nil || *data.Error == "" {
		reason := "the run failed"
		data.Error = &reason
	}
	host := run.Host
	if data.Status != "succeeded" || len(data.Resolved) == 0 {
		data.Resolved = nil
	}
	var answer message.Answer // a text workflow's answer, kept when it has a try (succeeded, or failed on the schema)
	if (data.Status != "succeeded" && data.Status != "failed") || json.Unmarshal(data.Answer, &answer) != nil || len(answer.Tries) == 0 {
		data.Answer = nil
	}
	_, err := tx.Exec(ctx, `UPDATE runs SET status = $2, error = $3, host = $4, updated_at = clock_timestamp(),
		started_at = CASE WHEN $2 = 'running' THEN clock_timestamp() ELSE started_at END,
		finished_at = CASE WHEN $2 = 'running' THEN NULL ELSE clock_timestamp() END,
		resolved = coalesce($5::jsonb, resolved), answer = coalesce($6::jsonb, answer)
		WHERE id = $1`, run.ID, data.Status, data.Error, host, data.Resolved, data.Answer)
	if err != nil {
		return nil, err
	}
	run.Status, run.Error = data.Status, data.Error
	if data.Answer != nil {
		run.Answer = data.Answer
	}
	if terminal[data.Status] {
		err = runEnded(ctx, tx, run)
	} else {
		err = runMoved(ctx, tx, run)
	}
	stored := statusData(data.Status, data.Error, host, run.Attempt)
	if data.Resolved != nil {
		stored["resolved"] = data.Resolved
	}
	return stored, err
}

// applyProgress stores the run's last step; a run already ended takes none.
func applyProgress(ctx context.Context, tx pgx.Tx, run model.Run, event *gen.Message[message.Progress]) (any, error) {
	if terminal[run.Status] {
		return nil, nil
	}
	data := event.Data
	progress := map[string]any{"node": data.Node, "step": data.Step, "of": data.Of}
	if data.Phase != nil {
		progress["phase"] = *data.Phase
	}
	if data.EtaS != nil {
		progress["eta_s"] = *data.EtaS
	}
	if data.PhaseID != nil {
		progress["phase_id"] = *data.PhaseID
	}
	if data.Chunk != nil { // API 1.136: a code shot's chunks; a chunk key outside the owner's prefix drops the list
		progress["chunk"] = data.Chunk
		if !slices.ContainsFunc(data.ChunksDone, func(c message.ChunkDone) bool { return !common.Owns(run.OwnerID, c.Key) }) {
			progress["chunks_done"] = data.ChunksDone
		}
	}
	_, err := tx.Exec(ctx, `UPDATE runs SET progress = $2, updated_at = clock_timestamp() WHERE id = $1`, run.ID, progress)
	return progress, err
}

// applyOutput records an output stored under the current attempt's prefix (OutputPrefix); a key outside it, a video without its metadata or
// with a poster outside it, an audio output that is not a .wav with its facts (API 1.30), or a run already ended, is
// dropped. Every output is a take, stored in the same transaction
// (gallery.Record). The stored event keeps the keys: they are signed when read.
func (p *Projector) applyOutput(ctx context.Context, tx pgx.Tx, run model.Run, event *gen.Message[message.Output]) (any, error) {
	data := event.Data
	prefix := OutputPrefix(run)
	if terminal[run.Status] || !common.Owns(run.OwnerID, data.Key) || !strings.HasPrefix(data.Key, prefix) ||
		(data.Kind != "image" && data.Kind != "video" && data.Kind != "audio") || data.Index < 0 || badVideo(data, prefix) ||
		badAudio(data) || badSvg(data, prefix) {
		log.Printf("projector: dropping output %d of run %s (%s)", data.Index, run.ID, data.Key)
		return nil, nil
	}
	made, err := withPipeline(ctx, tx, run, madeWith(p.Workflows, run, data.Seed, outputParams(data)))
	if err != nil {
		return nil, err
	}
	code := readCode(run.Code)
	if code != nil && code.Prompt != "" && made.Prompt == nil { // plan 62 G12: a code shot's prompt is what was asked
		made.Prompt = &code.Prompt
	}
	// API 1.60: render time, the run's start to this file, both on the database's clock (started_at is its
	// clock_timestamp()); none without a start
	if err := tx.QueryRow(ctx, `SELECT greatest(round(extract(epoch FROM clock_timestamp() - started_at)::numeric, 1), 0)::float8
		FROM runs WHERE id = $1 AND started_at IS NOT NULL`, run.ID).Scan(&made.RenderS); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	lineage := runParents(run.Nodes, run.Mentions, p.Workflows.Schemas())
	if sm := data.SourceMap; sm != nil && (data.Kind != "video" || !slices.Contains(lineage, sm.TakeID)) {
		data.SourceMap = nil // only a video, and only from one of the run's own media takes
	}
	if th := data.Thumb; th != nil && (data.Kind == "audio" || th.Key != prefix+strconv.Itoa(data.Index)+".thumb.webp" ||
		th.Width < 1 || th.Height < 1 || th.Bytes < 1) {
		data.Thumb = nil // API 1.48: only <prefix><index>.thumb.webp of an image or a video (README, Thumbnails)
	}
	if badScore(data, prefix) { // API 1.162: a score that breaks the rule is dropped, the song kept
		data.Score = nil
	}
	if badState(data, prefix) { // API 1.170: a Retake state that breaks the rule is dropped, the song kept
		data.State = nil
	}
	version, err := isVersion(ctx, tx, p.Workflows, run, lineage)
	if err != nil {
		return nil, err
	}
	editOf := ""
	if code != nil && code.EditOf != nil { // plan 59 phase 4: an Edit's take is a version of the take
		editOf = *code.EditOf
		lineage = append([]string{editOf}, slices.DeleteFunc(lineage, func(id string) bool { return id == editOf })...)
		version = true
	}
	var sound string // API 1.79: an audio take's class is its workflow's (contracts/README.md, Music and sound)
	if data.Kind == "audio" {
		var graph map[string]registry.Node
		_ = json.Unmarshal(run.Nodes, &graph)
		sound = registry.WorkflowSound(graph, p.Workflows.Schemas())
	}
	if fileStem(run.WorkflowID, data.Audio, lineage) { // API 1.150: a split's stem is music (README, Stems)
		sound = "music"
	}
	takeID, err := gallery.Record(ctx, tx, gallery.Output{OwnerID: run.OwnerID, SessionID: run.SessionID, RunID: run.ID,
		Index: data.Index, Key: data.Key, Kind: data.Kind, Width: data.Width, Height: data.Height, Bytes: data.Bytes,
		Etag: data.Etag, MadeWith: made, BatchID: run.BatchID, Parents: lineage, Video: data.Video, SourceMap: data.SourceMap,
		Audio: data.Audio, Thumb: data.Thumb, Sound: sound, Version: version, Svg: data.Svg, Score: data.Score, State: data.State})
	if err == nil {
		err = magicTitle(ctx, tx, run, takeID) // API 1.126: "<board> · <block>", "<asset> · <view>"
	}
	if err == nil && editOf != "" { // titled as the take it edited
		_, err = tx.Exec(ctx, `UPDATE takes SET title = p.title FROM takes p WHERE takes.id = $1 AND p.id = $2 AND p.title <> ''`,
			takeID, editOf)
	}
	if err == nil && data.Index == 0 {
		err = fillShot(ctx, tx, run, takeID) // API 1.17: the run's first take fills its slot
		if err == nil {
			err = magicFill(ctx, tx, p.Store, run, takeID, data.Key) // API 1.81: a board run's take joins its block
		}
		if err == nil {
			err = morphFill(ctx, tx, run, takeID) // API 1.82: a morph's take joins its transition
		}
		if err == nil {
			err = p.nameTimelinesOf(ctx, tx, run) // API 1.76: an untitled sequence takes its first prompt's name
		}
	}
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO run_outputs (run_id, owner_id, idx, key, kind, width, height, bytes, seed, take_id, video,
		audio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (run_id, idx) DO NOTHING`,
		run.ID, run.OwnerID, data.Index, data.Key, data.Kind, data.Width, data.Height, data.Bytes, data.Seed, takeID, data.Video,
		data.Audio)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `UPDATE runs SET updated_at = clock_timestamp() WHERE id = $1`, run.ID); err != nil {
		return nil, err
	}
	stored := map[string]any{"index": data.Index, "key": data.Key, "kind": data.Kind, "width": data.Width, "height": data.Height,
		"take_id": takeID}
	if data.Seed != nil {
		stored["seed"] = *data.Seed
	}
	if data.Video != nil {
		stored["video"] = data.Video
	}
	if data.Audio != nil {
		stored["audio"] = data.Audio
	}
	return stored, nil
}

// outputParams is an output's resolved.params, nil without.
func outputParams(data message.Output) map[string]int64 {
	if data.Resolved == nil {
		return nil
	}
	return data.Resolved.Params
}

// resolvedParams is runs.resolved's params (null or absent: nil).
func resolvedParams(raw []byte) map[string]int64 {
	var resolved message.Resolved
	_ = json.Unmarshal(raw, &resolved)
	return resolved.Params
}

// badVideo reports whether an output's video part breaks evt.run.output: a video needs its MP4 key, size and metadata
// with a poster under the run's prefix; an image has no video part.
func badVideo(data message.Output, prefix string) bool {
	video := data.Video
	if data.Kind != "video" {
		return video != nil
	}
	if video != nil && video.Last != nil && (!strings.HasPrefix(video.Last.Key, prefix) || // API 1.17: the last frame
		!strings.HasSuffix(video.Last.Key, ".last.png") || strings.Contains(video.Last.Key, "..") || strings.Contains(video.Last.Key, "//")) {
		return true
	}
	return video == nil || !strings.HasSuffix(data.Key, ".mp4") || data.Width == nil || data.Height == nil ||
		video.Frames < 1 || video.FPS <= 0 || video.DurationS <= 0 || !strings.HasPrefix(video.Poster.Key, prefix) ||
		!strings.HasSuffix(video.Poster.Key, ".poster.png") || strings.Contains(video.Poster.Key, "..") ||
		strings.Contains(video.Poster.Key, "//")
}

// badSvg reports whether an output's SVG part breaks evt.run.output (API 1.153, contracts/README.md Image to SVG): an
// SVG is an image whose key is <prefix><index>.png (its poster) with format svg and its <prefix><index>.svg; anything
// else has neither.
func badSvg(data message.Output, prefix string) bool {
	if data.Format == nil && data.Svg == nil {
		return false
	}
	base := prefix + strconv.Itoa(data.Index)
	return data.Format == nil || *data.Format != "svg" || data.Svg == nil || data.Kind != "image" ||
		data.Key != base+".png" || data.Svg.Key != base+".svg" || data.Svg.Bytes < 1 || data.Width == nil || data.Height == nil
}

// badScore reports whether an output's score breaks evt.run.output (API 1.162, contracts/README.md YuE2 songs): an
// audio output's <prefix><index>.abc, plan full or melody.
func badScore(data message.Output, prefix string) bool {
	s := data.Score
	if s == nil {
		return false
	}
	base := prefix + strconv.Itoa(data.Index)
	return data.Kind != "audio" || s.Key != base+".abc" || s.Bytes < 1 || (s.Plan != "full" && s.Plan != "melody") ||
		badSide(s.Midi, base+".mid") || badSide(s.MusicXML, base+".musicxml") // API 1.170: its exports
}

// badState reports whether an output's Retake state breaks evt.run.output (API 1.170, contracts/README.md ACE Music
// songs): an audio output's <prefix><index>.state.zip.
func badState(data message.Output, prefix string) bool {
	return data.State != nil && (data.Kind != "audio" || badSide(data.State, prefix+strconv.Itoa(data.Index)+".state.zip"))
}

// badSide reports whether a named side file is not the one key it may be (nil is fine).
func badSide(f *gallerydto.SideFile, key string) bool {
	return f != nil && (f.Key != key || f.Bytes < 1)
}

// badAudio reports whether an output's audio part breaks evt.run.output (API 1.30): an audio output is a .wav with
// its facts and no size; anything else has no audio part.
func badAudio(data message.Output) bool {
	a := data.Audio
	if data.Kind != "audio" {
		return a != nil
	}
	if a == nil || !strings.HasSuffix(data.Key, ".wav") || data.Width != nil || data.Height != nil || a.DurationS <= 0 ||
		a.DurationS > 600 || a.SampleRate == nil || *a.SampleRate < 8000 || *a.SampleRate > 96000 || len(a.Cues) > 40 {
		return true
	}
	end := 0.0 // API 1.32: cues from line 1 in order, each inside the take and after the one before
	for i, c := range a.Cues {
		if c.Line != i+1 || c.StartS < end || c.EndS <= c.StartS || c.EndS > a.DurationS+1e-6 || c.VoiceID == "" ||
			utf8.RuneCountInString(c.Text) > 600 {
			return true
		}
		end = c.EndS
	}
	if a.Channels != nil && *a.Channels != 1 && *a.Channels != 2 || len(a.Sections) > 40 { // API 1.79
		return true
	}
	end = 0 // API 1.79: a song's sections in order, each inside the take, never overlapping
	for _, s := range a.Sections {
		if s.Label == "" || utf8.RuneCountInString(s.Label) > 40 || s.StartS < end-1e-6 || s.EndS <= s.StartS ||
			s.EndS > a.DurationS+1e-6 {
			return true
		}
		end = s.EndS
	}
	return false
}

// eventTime is when a stored event happened; the zero time (a malformed envelope) is now.
func eventTime(t time.Time) time.Time {
	if t.IsZero() {
		return time.Now()
	}
	return t
}
