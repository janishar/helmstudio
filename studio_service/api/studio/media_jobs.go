package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	gallerymodel "github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/gen"
	"github.com/helmstudio/studio_service/messaging"
	"github.com/helmstudio/studio_service/registry"
)

// Media jobs (contracts/README.md "Timeline: export", "Media jobs", API 1.17): a sequence's export and a video take's
// frame, each a row of media_jobs sent at once as cmd.media.job to an env whose hosts key has `media`. They hold no
// model and take no GPU admission: the dispatcher never sees them. The projector applies evt.media.* and stores the
// take; a job whose env went silent is ended by RunMediaJobs. From API 1.48 a thumbs job makes takes' thumbnails
// (contracts/README.md, Thumbnails): RunThumbs queues them, the projector stores them; it has no endpoint.

// noHost is the refusal when no live env can run a media job.
const noHost = "no live host can export (ffmpeg)"

// MaxOpenMediaJobs is how many unfinished media jobs (exports and frames) one user may have: every user's jobs share
// each env's one media worker. Thumbs jobs (API 1.48) do not count.
const MaxOpenMediaJobs = 4

// ThumbsPerJob is the most takes one thumbs job holds; ThumbTries how often a take is tried (README, Thumbnails).
const (
	ThumbsPerJob = 20
	ThumbTries   = 3
)

type mediaRow struct {
	ID, OwnerID, Kind, Status, Host, Env string
	TimelineID, TimelineName             *string
	Revision                             *int
	Parents                              json.RawMessage
	SourceTakeID, At, Mode, Reason       *string
	Frames                               *int
	Progress                             json.RawMessage
	TakeID                               *string
	Failure                              json.RawMessage
	CreatedAt, HeardAt                   time.Time
	StartedAt, FinishedAt                *time.Time
	TakeIDs                              []string        // thumbs: its takes, in input order
	VideoTakeID                          *string         // mux (API 1.79): the video take; SourceTakeID is the audio
	SendID                               *string         // bake (API 1.82): the Magic send it bakes for
	Upscale                              json.RawMessage // export (API 1.124): Upscale them first (exportUpscale)
	Format                               *string         // audio (API 1.131): mp3 or wav
	Settings                             json.RawMessage // export (API 1.140): its settings as resolved
	MixID                                *string         // mix (API 1.149): the mix it renders
	Save                                 *string         // export (API 1.171): gallery or download; null = gallery
	Stretch                              json.RawMessage // stretch (API 1.174): its key {ratio, semitones, formants}
}

const mediaCols = `id::text, owner_id::text, kind, status, host, env, timeline_id::text, timeline_name, revision, parents,
	source_take_id::text, at, mode, reason, frames, progress, take_id::text, failure, created_at, heard_at, started_at,
	finished_at, take_ids::text[], video_take_id::text, send_id::text, upscale, format, settings, mix_id::text, save, stretch`

func (r mediaRow) dto() dto.MediaJob {
	settings := r.Settings
	if r.Kind != "export" { // a mix's settings are its request's, kept to know the same render again (mixer_render.go)
		settings = nil
	} else if settings == nil {
		settings = json.RawMessage("null")
	}
	return dto.MediaJob{Settings: settings, ID: r.ID, Kind: r.Kind, Status: r.Status, Host: r.Host, Env: r.Env, TimelineID: r.TimelineID,
		Revision: r.Revision, SourceTakeID: r.SourceTakeID, Mode: r.Mode, Reason: r.Reason, Progress: nullable(r.Progress),
		TakeID: r.TakeID, Failure: nullable(r.Failure), CreatedAt: r.CreatedAt, StartedAt: r.StartedAt, FinishedAt: r.FinishedAt,
		VideoTakeID: r.VideoTakeID, SendID: r.SendID, Upscale: nullable(r.Upscale), Format: r.Format, MixID: r.MixID,
		Save: r.save()}
}

// save is an export's Save to (API 1.171): gallery unless download; nil for other kinds.
func (r mediaRow) save() *string {
	if r.Kind != "export" {
		return nil
	}
	if r.Save != nil && *r.Save == "download" {
		return r.Save
	}
	gallery := "gallery"
	return &gallery
}

// mediaCommand is cmd.media.job's data.
type mediaCommand struct {
	Kind         string                 `json:"kind"`
	Inputs       []timeline.MediaInput  `json:"inputs"`
	OutputPrefix string                 `json:"output_prefix"`
	Export       *mediaExport           `json:"export,omitempty"`
	Frame        *mediaFrame            `json:"frame,omitempty"`
	Bake         *timeline.BakeJob      `json:"bake,omitempty"`    // API 1.82
	Audio        *mediaAudio            `json:"audio,omitempty"`   // API 1.131
	Mix          *mediaMix              `json:"mix,omitempty"`     // API 1.149
	Stretch      *gallerydto.StretchKey `json:"stretch,omitempty"` // API 1.174
	host, env    string
}

type mediaExport struct {
	TimelineID   string                `json:"timeline_id"`
	Revision     int                   `json:"revision"`
	Mode         string                `json:"mode"`
	Target       timeline.ExportTarget `json:"target"`
	Frames       int                   `json:"frames"`
	Samples      int                   `json:"samples"`
	VideoBitrate int                   `json:"video_bitrate"`
	VideoCodec   string                `json:"video_codec,omitempty"` // API 1.140; absent = h264
	Container    string                `json:"container,omitempty"`   // API 1.142; absent = mov for prores, else mp4
	Args         []string              `json:"args"`
	Concat       []int                 `json:"concat,omitempty"`
	Expect       []timeline.Expect     `json:"expect,omitempty"`
	ConformArgs  []string              `json:"conform_args,omitempty"`
}

// mediaAudio is an audio job's file (API 1.131).
type mediaAudio struct {
	Format string `json:"format"`
}

type mediaFrame struct {
	At    string `json:"at"`
	Index int    `json:"index"`
}

func (mediaCommand) Type() string      { return "cmd.media.job" }
func (c mediaCommand) Subject() string { return "cmd.media." + c.host + "." + c.env }

// mediaEnv is the env that would run a media job now: the named host's media envs, else every live one;
// VideoToolbox first, then NVENC (API 1.18), then host, env by name; never a server env.
func (s *Service) mediaEnv(host *string) (registry.Host, bool) {
	return mediaEnvOf(s.registry, host, nil)
}

// mediaEnvOf is mediaEnv over reg; thumbs: only an env whose runner runs thumbs jobs (API 1.48).
func mediaEnvOf(reg *registry.Registry, host *string, can func(registry.Media) bool) (registry.Host, bool) {
	h, _, ok := codecEnvOf(reg, host, can, "h264")
	return h, ok
}

// codecEncoders are each export codec's encoders (API 1.140; registry media.encoders).
var codecEncoders = map[string][]string{"h264": {"h264_videotoolbox", "h264_nvenc", "libx264"},
	"hevc": {"hevc_videotoolbox", "hevc_nvenc", "libx265"}, "prores": {"prores_ks"}}

// codecWords name a codec in a refusal (API 1.140); H.264 keeps the old texts.
var codecWords = map[string]string{"hevc": "HEVC", "prores": "ProRes"}

// encoderOf is m's first encoder of codec, "" for none.
func encoderOf(m registry.Media, codec string) string {
	i := slices.IndexFunc(m.Encoders, func(e string) bool { return slices.Contains(codecEncoders[codec], e) })
	if i < 0 {
		return ""
	}
	return m.Encoders[i]
}

// mediaEnvs are the live envs that run media jobs (never a server env), host then env.
func mediaEnvs(reg *registry.Registry) []registry.Host {
	now := time.Now()
	var envs []registry.Host
	for _, h := range reg.Hosts() {
		if h.Media != nil && len(h.Media.Encoders) > 0 && h.Live(now) && h.Env != "server" {
			envs = append(envs, h)
		}
	}
	slices.SortFunc(envs, func(a, b registry.Host) int { return strings.Compare(a.Host+"."+a.Env, b.Host+"."+b.Env) })
	return envs
}

// codecEnvOf is mediaEnvOf among the envs that have an encoder of codec (API 1.140), and that encoder: VideoToolbox,
// then NVENC, then software.
func codecEnvOf(reg *registry.Registry, host *string, can func(registry.Media) bool, codec string) (registry.Host, string, bool) {
	var envs []registry.Host
	for _, h := range mediaEnvs(reg) {
		if (host == nil || h.Host == *host) && (can == nil || can(*h.Media)) && encoderOf(*h.Media, codec) != "" {
			envs = append(envs, h)
		}
	}
	rank := func(h registry.Host) int {
		switch e := encoderOf(*h.Media, codec); {
		case strings.HasSuffix(e, "_videotoolbox"):
			return 0
		case strings.HasSuffix(e, "_nvenc"):
			return 1
		}
		return 2
	}
	slices.SortStableFunc(envs, func(a, b registry.Host) int { return cmp.Compare(rank(a), rank(b)) })
	if len(envs) == 0 {
		return registry.Host{}, "", false
	}
	return envs[0], encoderOf(*envs[0].Media, codec), true
}

// insertMediaJob stores a queued job and sends its command; past MaxOpenMediaJobs open ones of the owner it is 409
// (counted under a per-user lock, so concurrent requests cannot pass it together).
func insertMediaJob(ctx context.Context, tx pgx.Tx, j mediaRow, command mediaCommand) (mediaRow, error) {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('media:' || $1::text))`, j.OwnerID); err != nil {
		return mediaRow{}, err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM media_jobs WHERE owner_id = $1 AND status IN ('queued', 'running')
		AND kind NOT IN ('thumbs', 'facts', 'bake', 'stretch')`, j.OwnerID).Scan(&open); err != nil {
		return mediaRow{}, err
	} else if open >= MaxOpenMediaJobs && !slices.Contains([]string{"thumbs", "facts", "bake", "stretch"}, j.Kind) { // a send's bakes are its own; a mix's stretches (API 1.174) too
		return mediaRow{}, network.NewConflictError(fmt.Sprintf("You have %d unfinished exports or frames; wait for one to finish.",
			MaxOpenMediaJobs), nil)
	}
	row, err := one[mediaRow](ctx, tx, `INSERT INTO media_jobs (id, owner_id, kind, host, env, timeline_id, timeline_name,
		revision, parents, source_take_id, at, mode, reason, frames, take_ids, video_take_id, send_id, upscale, format, settings, mix_id, save,
		stretch) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
		RETURNING `+mediaCols,
		j.ID, j.OwnerID, j.Kind, j.Host, j.Env, j.TimelineID, j.TimelineName, j.Revision, j.Parents, j.SourceTakeID, j.At, j.Mode,
		j.Reason, j.Frames, j.TakeIDs, j.VideoTakeID, j.SendID, j.Upscale, j.Format, j.Settings, j.MixID, j.Save, j.Stretch)
	if err != nil || command.Kind == "" { // API 1.124: an export waiting for its upscales is sent when they end
		return row, err
	}
	command.host, command.env = j.Host, j.Env
	return row, enqueueMedia(ctx, tx, j.ID, j.OwnerID, command)
}

// enqueueMedia sends a job's command (through the outbox).
func enqueueMedia(ctx context.Context, tx pgx.Tx, jobID, ownerID string, command mediaCommand) error {
	return messaging.Enqueue(ctx, tx, messaging.Command{JobID: jobID, OwnerID: ownerID, MsgID: jobID + ":1", Data: command})
}

// ------------------------------------------------------------------ export plan

// planned is a plan with what Export needs from it.
type planned struct {
	out   dto.ExportPlan
	rules timeline.Plan
	doc   timeline.Doc
	takes map[string]timeline.Take
	rows  map[string]gallerymodel.Take
	env   *registry.Host
	// upscaleWhy is why the asked Upscale choice is greyed (API 1.171), nil when it can run
	upscaleWhy *string
}

// plan is the export plan of doc (a stored revision of row): normalized against the takes now, with the env that
// would run it.
func (s *Service) plan(ctx context.Context, tx pgx.Tx, row timelineRow, revision int, doc timeline.Doc, body *dto.TimelineExportCreate) (planned, error) {
	host := body.Host
	rules, rows, err := loadTakes(ctx, tx, row.OwnerID, docTakeIDs(doc))
	if err != nil {
		return planned{}, err
	}
	if n, probs := timeline.Normalize(doc, rules, &doc); probs == nil {
		doc = *n
	}
	var st *timeline.Resolved // API 1.140: the export's settings
	codec := "h264"
	if body.Settings != nil {
		r, err := timeline.ResolveExport(body.Settings, doc)
		if err != nil {
			return planned{}, network.NewUnprocessableError(err.Error(), nil)
		}
		st, codec = &r, r.Video
	}
	if host != nil && codec != "h264" {
		if _, _, ok := codecEnvOf(s.registry, host, nil, codec); !ok {
			return planned{}, network.NewUnprocessableError("host "+*host+" cannot export "+codecWords[codec], nil)
		}
	}
	p := timeline.ExportPlan(doc, rules, st)
	o := timeline.ExportOutput{Width: doc.Target.Width, Height: doc.Target.Height, FPS: doc.Target.FPS, Frames: doc.Frames,
		SampleRate: doc.Target.SampleRate, Container: "mp4", VideoCodec: "h264", AudioBitrate: 192000}
	if st != nil {
		o = st.Output
	}
	out := dto.ExportPlan{Revision: revision, StreamCopy: p.StreamCopy, Reasons: []dto.ExportReason{}, Blocked: []dto.ExportReason{},
		Frames: o.Frames, DurationS: timeline.NewGrid(timeline.Target{FPS: o.FPS}).S(o.Frames), EstimatedBytes: p.EstimatedBytes,
		Output: dto.ExportOutput{Width: o.Width, Height: o.Height, FPS: o.FPS, SampleRate: o.SampleRate, Container: o.Container,
			VideoCodec: o.VideoCodec, AudioCodec: "aac", AudioBitrate: o.AudioBitrate, VideoBitrate: p.VideoBitrate},
		Sounds: p.Sounds, Settings: st, Hosts: []dto.ExportHost{}}
	if out.Sounds == nil {
		out.Sounds = []timeline.PlanSound{}
	}
	for _, h := range mediaEnvs(s.registry) {
		out.Hosts = append(out.Hosts, dto.ExportHost{Host: h.Host, Env: h.Env, Encoders: h.Media.Encoders})
	}
	for _, r := range p.Reasons {
		if r.Code == "settings" {
			out.Reasons = append(out.Reasons, settingsReason(r.Setting, st, doc.Target))
			continue
		}
		out.Reasons = append(out.Reasons, exportReason(r, doc, rules))
	}
	for _, r := range p.Blocked {
		out.Blocked = append(out.Blocked, exportReason(r, doc, rules))
	}
	asked := ""
	if body.Upscale != nil {
		asked = body.Upscale.Model
	}
	if p.Fills, err = exportFills(ctx, tx, row.OwnerID, doc, rules, rows); err != nil { // API 1.168: Slow-mo
		return planned{}, err
	}
	result := planned{rules: p, doc: doc, takes: rules, rows: rows}
	// API 1.124; from 1.171 below the output size, with the Upscale rows
	out.BelowCanvas, out.Upscales, result.upscaleWhy = s.belowOutput(doc, rows, o.Width, o.Height, asked)
	if env, encoder, ok := codecEnvOf(s.registry, host, nil, codec); ok {
		hardware := !slices.Contains([]string{"libx264", "libx265", "prores_ks"}, encoder) // VideoToolbox or (API 1.18) NVENC
		out.Host, out.Env, out.Hardware, out.Encoder, result.env = &env.Host, &env.Env, &hardware, &encoder, &env
	} else if codec != "h264" {
		out.Blocked = append(out.Blocked, dto.ExportReason{Code: "no_host", Message: "no live host can export " + codecWords[codec]})
	} else {
		out.Blocked = append(out.Blocked, dto.ExportReason{Code: "no_host", Message: noHost})
	}
	result.out = out
	return result, nil
}

// settingsReason is a `settings` reason with its message (API 1.140): the output's size, codec, rate against the
// sequence's, Quality or In–out.
func settingsReason(setting string, st *timeline.Resolved, tg timeline.Target) dto.ExportReason {
	out, o := dto.ExportReason{Code: "settings", Setting: setting}, st.Output
	switch setting {
	case "size":
		out.Message = fmt.Sprintf("%d × %d", o.Width, o.Height)
	case "video":
		out.Message = map[string]string{"hevc": "HEVC", "prores": "ProRes 422 HQ"}[o.VideoCodec]
	case "fps":
		out.Message = fmt.Sprintf("%v fps, sequence %v", o.FPS, tg.FPS)
	case "quality":
		out.Message = "Quality " + strings.ToUpper((*st.Quality)[:1]) + (*st.Quality)[1:]
	case "range":
		out.Message = "In–out"
	}
	return out
}

// exportReason is a reason with its message (Shot n is the clip's own shot number, as the lanes show it; API 1.29).
func exportReason(r timeline.Reason, doc timeline.Doc, takes map[string]timeline.Take) dto.ExportReason {
	out := dto.ExportReason{Code: r.Code}
	shot, n, firstN := "", 0, 0
	var stream *timeline.Stream
	num := func(i int, c timeline.Clip) int { // a document stored before 1.29 has no numbers: its position
		if c.Number > 0 {
			return c.Number
		}
		return i + 1
	}
	for i, c := range doc.Tracks[0].Clips {
		if i == 0 {
			firstN = num(i, c)
		}
		if c.ID == r.Clip {
			n, stream = num(i, c), takes[c.Take()].Stream
		}
	}
	if r.Clip != "" {
		clip := r.Clip
		out.Clip = &clip
		shot = fmt.Sprintf("Shot %d", n)
		if n == 0 { // an audio-track clip (offline only) has no shot number
			shot = "clip " + r.Clip
		}
	}
	t := doc.Target
	switch r.Code {
	case "offline":
		out.Message = shot + " is offline" // the 409 detail openapi.yaml names (studioExportTimeline; API 1.58)
	case "empty":
		out.Message = "the sequence has no clip on V1"
	case "too_large":
		out.Message = "the export is too large: at most 2 hours, an estimated 32 GB file and 32 GB of clips to read"
	case "no_host":
		out.Message = noHost
	case "gap":
		out.Message = shot + " is an empty slot"
	case "image":
		out.Message = shot + " is an image"
	case "transition":
		out.Message = shot + " dissolves in from the shot before"
	case "not_probed":
		out.Message = shot + " has no stream facts"
	case "trimmed":
		out.Message = shot + " is trimmed"
	case "size":
		out.Message = fmt.Sprintf("%s is %d × %d; the sequence is %d × %d", shot, stream.Width, stream.Height, t.Width, t.Height)
	case "frame_rate":
		out.Message = fmt.Sprintf("%s runs at %s fps; the sequence at %v", shot, stream.FrameRate, t.FPS)
	case "container", "codec", "pixel_format", "aspect", "field_order":
		out.Message = fmt.Sprintf("%s is not H.264 yuv420p with square, progressive pixels in MP4 or MOV (%s)", shot, r.Code)
	default: // profile, level, time_base, colour, parameter_sets: against the first clip
		out.Message = fmt.Sprintf("%s differs from Shot %d in its %s", shot, firstN, strings.ReplaceAll(r.Code, "_", " "))
	}
	return out
}

// planRevision is the document of revision (nil: the current one); one not kept is 404.
func planRevision(ctx context.Context, tx pgx.Tx, row timelineRow, revision *int) (int, timeline.Doc, error) {
	if revision == nil || *revision == row.Revision {
		return row.Revision, row.doc(), nil
	}
	var raw []byte
	err := tx.QueryRow(ctx, `SELECT doc FROM timeline_revisions WHERE timeline_id = $1 AND revision = $2`, row.ID, *revision).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, timeline.Doc{}, errNotFound
	}
	var doc timeline.Doc
	_ = json.Unmarshal(raw, &doc)
	return *revision, doc, err
}

// PlanExport is the export plan of a revision of the sequence (nothing is created).
func (s *Service) PlanExport(ctx context.Context, caller common.Caller, id string, body *dto.TimelineExportCreate) (dto.ExportPlan, error) {
	if body == nil {
		body = &dto.TimelineExportCreate{}
	}
	var out dto.ExportPlan
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readTimeline(ctx, tx, id, false)
		if err != nil {
			return err
		}
		revision, doc, err := planRevision(ctx, tx, row, body.Revision)
		if err != nil {
			return err
		}
		p, err := s.plan(ctx, tx, row, revision, doc, body)
		out = p.out
		return err
	})
	return out, err
}

// ExportTimeline plans the current revision, builds the ffmpeg arguments and sends the job.
func (s *Service) ExportTimeline(ctx context.Context, caller common.Caller, id string, body *dto.TimelineExportCreate) (dto.MediaJob, error) {
	if body.Revision == nil {
		return dto.MediaJob{}, network.NewUnprocessableError("revision is required", nil)
	}
	var out mediaRow
	var runs []dto.Run
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readTimeline(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if *body.Revision != row.Revision {
			return staleRevision(row)
		}
		if body.Host != nil {
			if _, ok := s.mediaEnv(body.Host); !ok {
				return network.NewUnprocessableError("host "+*body.Host+" cannot export", nil)
			}
		}
		p, err := s.plan(ctx, tx, row, row.Revision, row.doc(), body)
		if err != nil {
			return err
		}
		if len(p.out.Blocked) > 0 {
			return network.NewConflictError(p.out.Blocked[0].Message, nil)
		}
		var open bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM media_jobs WHERE timeline_id = $1
			AND status IN ('queued', 'running'))`, row.ID).Scan(&open); err != nil {
			return err
		} else if open {
			return network.NewConflictError("an export of this sequence is already running", nil)
		}
		if body.Upscale != nil && len(p.out.BelowCanvas) > 0 { // API 1.124: Upscale them first
			out, runs, err = s.exportUpscales(ctx, tx, caller, row, p, body)
			return err
		}
		j, command, err := exportJob(p, row, utility.NewID())
		if err != nil {
			return err
		}
		j.Save = body.Save
		out, err = insertMediaJob(ctx, tx, j, command)
		return err
	})
	if err != nil {
		return s.mediaDTO(out), err
	}
	for i := range runs {
		if err := s.placeQueued(ctx, &runs[i]); err != nil {
			return s.mediaDTO(out), err
		}
	}
	return s.mediaDTO(out), nil
}

// exportJob is the export of plan p (row's revision it planned) as job jobID: its row and its command.
func exportJob(p planned, row timelineRow, jobID string) (mediaRow, mediaCommand, error) {
	keys, parents := map[string]string{}, []string{}
	for _, t := range p.doc.Tracks {
		for _, c := range t.Clips {
			if take, ok := p.rows[c.Take()]; ok {
				keys[take.ID] = take.Key
				if !slices.Contains(parents, take.ID) {
					parents = append(parents, take.ID)
				}
			}
		}
	}
	for _, f := range p.rules.Fills { // API 1.168: each slowed clip's fill version, read 1:1
		if take, ok := p.rows[f]; ok {
			keys[f] = take.Key
		}
	}
	job, err := timeline.BuildExport(p.doc, p.takes, keys, p.rules)
	if err != nil {
		return mediaRow{}, mediaCommand{}, network.NewConflictError(err.Error(), nil)
	}
	parentsJSON, _ := json.Marshal(parents)
	return mediaRow{ID: jobID, OwnerID: row.OwnerID, Kind: "export", Host: p.env.Host, Env: p.env.Env, TimelineID: &row.ID,
			TimelineName: &row.Name, Revision: &row.Revision, Parents: parentsJSON, Mode: &job.Mode, Frames: &job.Frames,
			Settings: settingsJSON(p.rules.Settings)},
		mediaCommand{Kind: "export", Inputs: job.Inputs, OutputPrefix: common.OwnerPrefix(row.OwnerID) + "exports/" + jobID + "/",
			Export: &mediaExport{TimelineID: row.ID, Revision: row.Revision, Mode: job.Mode, Target: job.Target,
				Frames: job.Frames, Samples: job.Samples, VideoBitrate: job.VideoBitrate, VideoCodec: job.VideoCodec, Container: job.Container, Args: job.Args,
				Concat: job.Concat, Expect: job.Expect, ConformArgs: job.ConformArgs}}, nil
}

// settingsJSON is an export's settings as stored (media_jobs.settings, API 1.140); nil without them.
func settingsJSON(st *timeline.Resolved) json.RawMessage {
	if st == nil {
		return nil
	}
	raw, _ := json.Marshal(st)
	return raw
}

// exportSettings reads stored settings back as a request's (nil without them): re-resolving them gives the same.
func exportSettings(raw json.RawMessage) *timeline.ExportSettings {
	var st *timeline.ExportSettings
	if len(raw) == 0 || json.Unmarshal(raw, &st) != nil {
		return nil
	}
	return st
}

// ListExports is the sequence's exports, newest first.
func (s *Service) ListExports(ctx context.Context, caller common.Caller, id string) (dto.MediaJobList, error) {
	out := dto.MediaJobList{Jobs: []dto.MediaJob{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		if _, err := readTimeline(ctx, tx, id, false); err != nil {
			return err
		}
		rows, err := collect[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE timeline_id = $1 AND kind = 'export'
			ORDER BY created_at DESC, id LIMIT 20`, id)
		for _, r := range rows {
			out.Jobs = append(out.Jobs, s.mediaDTO(r))
		}
		return err
	})
	return out, err
}

// GetMediaJob is one of the caller's media jobs.
func (s *Service) GetMediaJob(ctx context.Context, caller common.Caller, id string) (dto.MediaJob, error) {
	if !utility.IsUUID(id) {
		return dto.MediaJob{}, errNotFound
	}
	var out mediaRow
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		out, err = one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE id = $1 AND kind NOT IN ('thumbs', 'facts')`, id)
		return err
	})
	return s.mediaDTO(out), err
}

// CancelMediaJob asks the runner to stop the job (KV cancels); one whose env went silent is ended here with its
// command purged, so a runner that comes back never runs it.
func (s *Service) CancelMediaJob(ctx context.Context, caller common.Caller, id string) (dto.MediaJob, error) {
	if !utility.IsUUID(id) {
		return dto.MediaJob{}, errNotFound
	}
	var out mediaRow
	ask := false
	// API 1.171: its upscale runs are locked after it, a run ending locks it after itself (retried once on a deadlock)
	err := retryDeadlock(func() error {
		return s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
			if out, err = one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE id = $1 AND kind NOT IN ('thumbs', 'facts')
			FOR UPDATE`, id); err != nil {
				return err
			}
			if jobEnded[out.Status] {
				return network.NewConflictError("job already ended", nil)
			}
			if waitingUpscale(out) { // API 1.124: never sent; from 1.171 its runs not yet done are cancelled with it
				if err := endMedia(ctx, tx, &out, "cancelled", nil); err != nil {
					return err
				}
				return s.cancelUpscales(ctx, tx, out)
			}
			if s.mediaKeyLive(out, time.Now()) {
				ask = true
				return nil
			}
			if err := purgeMedia(ctx, s.purge, out); err != nil {
				return network.NewServiceUnavailableError("could not reach the runner's queue; try again", err)
			}
			return endMedia(ctx, tx, &out, "cancelled", nil)
		})
	})
	if err == nil && ask {
		if err := s.cancel(ctx, id); err != nil {
			return dto.MediaJob{}, network.NewServiceUnavailableError("could not reach the runner; try again", err)
		}
	}
	return out.dto(), err
}

// mediaKeyLive reports whether the job's env's hosts key is there and fresh.
func (s *Service) mediaKeyLive(job mediaRow, now time.Time) bool {
	return mediaKeyLive(s.registry, job, now)
}

func mediaKeyLive(reg *registry.Registry, job mediaRow, now time.Time) bool {
	for _, h := range reg.Hosts() {
		if h.Host == job.Host && h.Env == job.Env {
			return now.Sub(h.UpdatedAt) <= StaleJobKey
		}
	}
	return false
}

// endMedia moves an open job to a terminal status; a thumbs job that did not succeed adds a try to each of its takes
// (README, Thumbnails: an input that crashes the runner is tried at most ThumbTries times).
func endMedia(ctx context.Context, tx pgx.Tx, job *mediaRow, status string, failure any) error {
	f, _ := json.Marshal(failure)
	row, err := one[mediaRow](ctx, tx, `UPDATE media_jobs SET status = $2, failure = $3::jsonb, finished_at = clock_timestamp()
		WHERE id = $1 RETURNING `+mediaCols, job.ID, status, string(f))
	*job = row
	if err == nil && row.Kind == "bake" && status != "succeeded" { // API 1.82: its send fails with it
		err = bakeFailed(ctx, tx, row)
	}
	if err == nil && row.Kind == "thumbs" && status != "succeeded" {
		_, err = tx.Exec(ctx, `UPDATE takes SET thumb_tries = thumb_tries + 1 WHERE id = ANY($1::uuid[]) AND thumb IS NULL`,
			row.TakeIDs)
	}
	if err == nil && row.Kind == "facts" && status != "succeeded" { // API 1.104, as thumbs
		_, err = tx.Exec(ctx, `UPDATE takes SET facts_tries = facts_tries + 1 WHERE id = ANY($1::uuid[]) AND facts IS NULL`,
			row.TakeIDs)
	}
	return err
}

// thumbsPrefix is a thumbs job's output_prefix.
func thumbsPrefix(job mediaRow) string {
	return common.OwnerPrefix(job.OwnerID) + "thumbs/" + job.ID + "/"
}

// unusedThumbs are the keys a thumbs job could have written (<prefix><i>.webp per take) that no take points at.
func unusedThumbs(ctx context.Context, tx pgx.Tx, job mediaRow) ([]string, error) {
	keys := make([]string, len(job.TakeIDs))
	for i := range job.TakeIDs {
		keys[i] = thumbsPrefix(job) + strconv.Itoa(i) + ".webp"
	}
	used, err := collect[string](ctx, tx, `SELECT thumb->>'key' FROM takes WHERE thumb->>'key' = ANY($1)`, keys)
	return slices.DeleteFunc(keys, func(k string) bool { return slices.Contains(used, k) }), err
}

// deleteKeys removes objects nothing points at any more; a failure only leaks them (logged).
func deleteKeys(ctx context.Context, store storage.Store, keys []string) {
	if store == nil || len(keys) == 0 {
		return
	}
	if err := store.Delete(ctx, keys...); err != nil {
		log.Printf("media jobs: delete %d unused thumbnails: %v", len(keys), err)
	}
}

// purgeMedia drops the commands queued for job's env (cmd.media.<host>.<env>), for a job whose env's key is stale: no
// job is sent to an env that stale, and every open one on it is ended too. nil purge: not reachable (tests).
func purgeMedia(ctx context.Context, purge func(ctx context.Context, subject string) error, job mediaRow) error {
	if purge == nil {
		return nil
	}
	return purge(ctx, "cmd.media."+job.Host+"."+job.Env)
}

// SweepMediaJobs ends the open jobs studio can no longer hear: a job whose env's key is gone or older than
// StaleJobKey fails host_lost (API 1.18), its command purged and its id written to KV cancels; a job unheard for JobSilence fails (internal) and its runner is asked to stop
// it (KV cancels), so a hung ffmpeg never holds the env's media worker. An ended thumbs job's unused keys are deleted
// from store after the commit (nil: kept).
func SweepMediaJobs(ctx context.Context, pool *pgxpool.Pool, reg *registry.Registry, purge func(ctx context.Context, subject string) error,
	cancel Cancel, store storage.Store, now time.Time) error {
	if !reg.Ready() {
		return nil
	}
	var silent, unused []string
	err := common.System(ctx, pool, func(tx pgx.Tx) error {
		open, err := collect[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE status IN ('queued', 'running')
			AND NOT coalesce((upscale->>'waiting')::boolean, false) FOR UPDATE SKIP LOCKED`) // 1.124: one waiting is not sent
		if err != nil {
			return err
		}
		for _, job := range open {
			switch {
			case !mediaKeyLive(reg, job, now) && now.Sub(job.HeardAt) > StaleJobKey: // a clean restart is no loss
				if err := purgeMedia(ctx, purge, job); err != nil {
					log.Printf("media jobs: purge cmd.media.%s.%s: %v", job.Host, job.Env, err) // tried again next tick
					continue
				}
				silent = append(silent, job.ID) // a runner that comes back never runs it
				err = endMedia(ctx, tx, &job, "failed", map[string]string{"class": "host_lost", "detail": "host " + job.Host + " stopped responding"})
			case now.Sub(job.HeardAt) > JobSilence:
				silent = append(silent, job.ID)
				err = endMedia(ctx, tx, &job, "failed", map[string]string{"class": "internal", "detail": "the runner stopped reporting this job"})
			}
			if err == nil && job.Kind == "thumbs" && jobEnded[job.Status] {
				var keys []string
				keys, err = unusedThumbs(ctx, tx, job)
				unused = append(unused, keys...)
			}
			if err == nil && job.Kind == "facts" && jobEnded[job.Status] {
				var keys []string
				keys, err = unusedFacts(ctx, tx, job)
				unused = append(unused, keys...)
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil {
		deleteKeys(ctx, store, unused)
	}
	for _, id := range silent {
		if cancel == nil {
			break
		}
		if err := cancel(ctx, id); err != nil {
			log.Printf("media jobs: cancel %s: %v", id, err) // ended here; the runner's events are ignored
		}
	}
	return err
}

// RunMediaJobs sweeps media jobs every Tick until ctx ends.
func RunMediaJobs(ctx context.Context, pool *pgxpool.Pool, reg *registry.Registry, purge func(ctx context.Context, subject string) error,
	cancel Cancel, store storage.Store) {
	tick := time.NewTicker(Tick)
	defer tick.Stop()
	for {
		if err := SweepMediaJobs(ctx, pool, reg, purge, cancel, store, time.Now()); err != nil && ctx.Err() == nil {
			log.Printf("media jobs: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// ------------------------------------------------------------------ frames

// TakeFrame answers POST /takes/{id}/frame: the frame take (made at once by a copy), or the job that makes it.
func (s *Service) TakeFrame(ctx context.Context, caller common.Caller, id string, body *dto.TakeFrameRequest) (dto.TakeFrame, error) {
	if !utility.IsUUID(id) {
		return dto.TakeFrame{}, errNotFound
	}
	var out dto.TakeFrame
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, rows, err := loadTakes(ctx, tx, caller.ID, []string{id})
		if err != nil {
			return err
		}
		video, ok := rows[id]
		if !ok {
			return errNotFound
		}
		take, job, err := s.frameOf(ctx, tx, caller.ID, video, body.At)
		if err != nil {
			return err
		}
		if take != nil {
			t := gallery.TakeDTO(s.signer, *take)
			out.Take = &t
		} else {
			j := job.dto()
			out.Job = &j
		}
		return nil
	})
	return out, err
}

// frameOf is video's frame take at at: one made before, else a copy of its poster (first) or stored last frame; with
// no stored last frame, the open frame job (or a new one).
func (s *Service) frameOf(ctx context.Context, tx pgx.Tx, ownerID string, video gallerymodel.Take, at string) (*gallerymodel.Take, *mediaRow, error) {
	if video.Kind != "video" {
		return nil, nil, network.NewUnprocessableError("take "+video.ID+" is not a video", nil)
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('frame:' || $1 || ':' || $2))`, video.ID, at); err != nil {
		return nil, nil, err
	}
	made, err := one[gallerymodel.Take](ctx, tx, `SELECT `+gallerymodel.TakeCols+` FROM takes t WHERE t.owner_id = $1
		AND t.frame_of->>'take_id' = $2 AND t.frame_of->>'at' = $3 AND t.deleted_at IS NULL`, ownerID, video.ID, at)
	if err == nil {
		return &made, nil, nil
	} else if !errors.Is(err, errNotFound) {
		return nil, nil, err
	}
	var v gallerydto.Video
	_ = json.Unmarshal(video.Video, &v)
	var src *gallerydto.Poster
	switch {
	case at == "last":
		src = v.Last
	case video.Source == "create" || video.Source == "pipeline": // a run's poster is its frame 0; an export's is a
		// tenth in, an upload's or import's is the client's
		src = &v.Poster
	}
	if src != nil && !common.Owns(ownerID, src.Key) {
		src = nil // never copy another user's object
	}
	if src != nil && src.Key != "" {
		frameID := utility.NewID()
		key := common.OwnerPrefix(ownerID) + "frames/" + frameID + ".png"
		err := s.store.Copy(ctx, src.Key, key)
		if err == nil {
			var thumb *gallerydto.Poster
			var made gallerydto.Poster // API 1.48: a run's poster is frame 0, so its thumbnail is the frame's
			if src == &v.Poster && json.Unmarshal(video.Thumb, &made) == nil && common.Owns(ownerID, made.Key) {
				tkey := common.OwnerPrefix(ownerID) + "frames/" + frameID + ".thumb.webp"
				if s.store.Copy(ctx, made.Key, tkey) == nil {
					made.Key, thumb = tkey, &made
				} // else the thumbs job makes it
			}
			take, err := insertFrameTake(ctx, tx, ownerID, frameID, video, at, key, *src, thumb)
			return &take, nil, err
		} else if !errors.Is(err, storage.ErrNotFound) {
			return nil, nil, network.NewServiceUnavailableError("could not copy the frame; try again", err)
		}
	}
	job, err := one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE kind = 'frame' AND source_take_id = $1
		AND at = $2 AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1`, video.ID, at)
	if err == nil {
		return nil, &job, nil
	} else if !errors.Is(err, errNotFound) {
		return nil, nil, err
	}
	env, ok := s.mediaEnv(nil)
	if !ok {
		return nil, nil, network.NewConflictError(noHost, nil)
	}
	index := 0
	if at == "last" {
		index = max(v.Frames-1, 0)
	}
	jobID := utility.NewID()
	job, err = insertMediaJob(ctx, tx, mediaRow{ID: jobID, OwnerID: ownerID, Kind: "frame", Host: env.Host, Env: env.Env,
		SourceTakeID: &video.ID, At: &at},
		mediaCommand{Kind: "frame", Inputs: []timeline.MediaInput{{Key: video.Key, Kind: "video"}},
			OutputPrefix: common.OwnerPrefix(ownerID) + "frames/" + jobID + "/", Frame: &mediaFrame{At: at, Index: index}})
	return nil, &job, err
}

// insertFrameTake stores the image take of video's frame at at, with its thumbnail when made (API 1.48).
func insertFrameTake(ctx context.Context, tx pgx.Tx, ownerID, id string, video gallerymodel.Take, at, key string, frame gallerydto.Poster,
	thumb *gallerydto.Poster) (gallerymodel.Take, error) {
	title := video.Title + " · " + at + " frame"
	frameOf, _ := json.Marshal(timeline.FrameOf{TakeID: video.ID, At: at})
	if _, err := tx.Exec(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes,
		ready, frame_of, thumb) VALUES ($1, $2, 'image', 'frame', $3, $4, 'image/png', $5, $6, $7, true, $8, $9)`,
		id, ownerID, title, key, frame.Width, frame.Height, frame.Bytes, frameOf, thumb); err != nil {
		return gallerymodel.Take{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)`,
		id, video.ID, ownerID); err != nil {
		return gallerymodel.Take{}, err
	}
	return one[gallerymodel.Take](ctx, tx, `SELECT `+gallerymodel.TakeCols+` FROM takes t WHERE t.id = $1`, id)
}

// ------------------------------------------------------------------ mux (API 1.79)

// TakeMux answers POST /takes/{id}/mux (Save with the video): the job that makes a video take of video_take_id's
// picture with this audio take as its sound. Idempotent per pair: an open job, or one whose take is kept, is answered.
func (s *Service) TakeMux(ctx context.Context, caller common.Caller, id string, body *dto.TakeMuxRequest) (dto.TakeMux, error) {
	if !utility.IsUUID(id) {
		return dto.TakeMux{}, errNotFound
	}
	var out dto.TakeMux
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, rows, err := loadTakes(ctx, tx, caller.ID, []string{id, body.VideoTakeID})
		if err != nil {
			return err
		}
		audio, ok := rows[id]
		video, okv := rows[body.VideoTakeID]
		switch {
		case !ok || !okv:
			return errNotFound
		case audio.Kind != "audio":
			return network.NewUnprocessableError("take "+id+" is not audio", nil)
		case video.Kind != "video":
			return network.NewUnprocessableError("take "+video.ID+" is not a video", nil)
		}
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('mux:' || $1 || ':' || $2))`, id, video.ID); err != nil {
			return err
		}
		job, err := one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs j WHERE kind = 'mux' AND source_take_id = $1
			AND video_take_id = $2 AND (status IN ('queued', 'running') OR (status = 'succeeded' AND EXISTS (SELECT 1 FROM takes t
			WHERE t.id = j.take_id AND t.deleted_at IS NULL))) ORDER BY created_at DESC LIMIT 1`, id, video.ID)
		if errors.Is(err, errNotFound) {
			env, live := s.mediaEnv(nil)
			if !live {
				return network.NewConflictError(noHost, nil)
			}
			jobID := utility.NewID()
			job, err = insertMediaJob(ctx, tx, mediaRow{ID: jobID, OwnerID: caller.ID, Kind: "mux", Host: env.Host, Env: env.Env,
				SourceTakeID: &audio.ID, VideoTakeID: &video.ID},
				mediaCommand{Kind: "mux", Inputs: []timeline.MediaInput{{Key: video.Key, Kind: "video"}, {Key: audio.Key, Kind: "audio"}},
					OutputPrefix: common.OwnerPrefix(caller.ID) + "muxes/" + jobID + "/"})
		}
		out.Job = job.dto()
		return err
	})
	return out, err
}

// insertMuxTake stores a mux's video take: source create, the video's title, session and made_with, parents [video,
// audio]; its thumbnail comes from the thumbs job.
func insertMuxTake(ctx context.Context, tx pgx.Tx, job mediaRow, id string, r *mediaResult) error {
	if _, err := tx.Exec(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes,
		etag, video, ready, session_id, made_with) SELECT $1, $2, 'video', 'create', v.title, $4, 'video/mp4', $5, $6, $7, $8, $9,
		true, v.session_id, v.made_with FROM takes v WHERE v.id = $3`, id, job.OwnerID, *job.VideoTakeID, r.Key, r.Width, r.Height,
		r.Bytes, r.Etag, r.Video); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $4, 0), ($1, $3, $4, 1)`,
		id, *job.VideoTakeID, *job.SourceTakeID, job.OwnerID)
	return err
}

// ------------------------------------------------------------------ the projector of evt.media.*

type mediaStatus struct {
	message.ModelBase
	Status  string          `json:"status"`
	Encoder *string         `json:"encoder"`
	Failure json.RawMessage `json:"failure"`
	Result  *mediaResult    `json:"result"`
}

type mediaResult struct {
	Key    string            `json:"key"`
	Width  int               `json:"width"`
	Height int               `json:"height"`
	Bytes  int64             `json:"bytes"`
	Etag   *string           `json:"etag"`
	Mode   *string           `json:"mode"`
	Reason *string           `json:"reason"`
	Video  *gallerydto.Video `json:"video"`
	// API 1.48: an export's or a frame's thumbnail; a thumbs job's results by input index
	Thumb  *gallerydto.Poster `json:"thumb"`
	Thumbs []thumbResult      `json:"thumbs"`
	Facts  []factsResult      `json:"facts"` // API 1.104: a facts job's results by input index
	// API 1.149: a mix or master's length; a send's stems by output index
	Seconds float64      `json:"seconds"`
	Stems   []stemResult `json:"stems"`
}

type thumbResult struct {
	gallerydto.Poster
	Index int     `json:"index"`
	Skip  bool    `json:"skip"`
	Error *string `json:"error"`
}

type mediaProgress struct {
	message.ModelBase
	Frames int `json:"frames"`
	Total  int `json:"total"`
}

// MountMedia registers the handlers of evt.media.<host>.status and .progress (durable studio-media).
func (p *Projector) MountMedia(group *micro.NatsJetStreamGroup) {
	group.AddHandler("evt.media.*.status", mediaHandler(p.pool, p.applyMediaStatus))
	group.AddHandler("evt.media.*.progress", mediaHandler(p.pool, applyMediaProgress))
}

// mediaHandler decodes, projects once per (job_id, delivery, seq) onto an open job of the subject's host and the
// envelope's owner, and acks; a database failure naks.
func mediaHandler[D interface{ Base() message.ModelBase }](pool *pgxpool.Pool,
	apply func(ctx context.Context, tx pgx.Tx, job mediaRow, data D) error) micro.NatsJetStreamHandlerFunc {
	return func(ctx context.Context, msg *micro.NatsJetStreamMessage) {
		event, err := micro.JsonToMsg[gen.Message[D]](msg.Data())
		if err != nil {
			micro.TermNatsJetStreamMessage(msg, err)
			return
		}
		parts := strings.Split(msg.Subject(), ".")
		host := ""
		if len(parts) == 4 {
			host = parts[2]
		}
		if err := projectMedia(ctx, pool, host, event, apply); err != nil {
			micro.NakNatsJetStreamMessage(ctx, msg, err)
			return
		}
		micro.AckNatsJetStreamMessage(msg)
	}
}

func projectMedia[D interface{ Base() message.ModelBase }](ctx context.Context, pool *pgxpool.Pool, host string, event *gen.Message[D],
	apply func(ctx context.Context, tx pgx.Tx, job mediaRow, data D) error) error {
	base := event.Data.Base()
	if event.JobID == nil || !utility.IsUUID(*event.JobID) || base.Seq < 1 || base.Delivery < 1 {
		log.Printf("media projector: dropping %s without a job_id, seq or delivery", event.Type)
		return nil
	}
	return common.System(ctx, pool, func(tx pgx.Tx) error {
		job, err := one[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE id = $1 FOR UPDATE`, *event.JobID)
		if errors.Is(err, errNotFound) || (err == nil && (job.Host != host || job.OwnerID != event.OwnerID)) {
			log.Printf("media projector: %s for unknown job %s (host %s)", event.Type, *event.JobID, host)
			return nil
		} else if err != nil || jobEnded[job.Status] {
			return err
		}
		if first, err := messaging.FirstSeen(ctx, tx, job.ID, base.Delivery, base.Seq); err != nil || !first {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE media_jobs SET heard_at = clock_timestamp() WHERE id = $1`, job.ID); err != nil {
			return err
		}
		return apply(ctx, tx, job, event.Data)
	})
}

// applyMediaProgress keeps an export's latest frame count, (API 1.163) a mix's seconds rendered and (API 1.174) a
// stretch's steps done.
func applyMediaProgress(ctx context.Context, tx pgx.Tx, job mediaRow, data mediaProgress) error {
	if !slices.Contains([]string{"export", "mix", "stretch"}, job.Kind) || data.Total < 1 {
		return nil
	}
	_, err := tx.Exec(ctx, `UPDATE media_jobs SET progress = $2 WHERE id = $1`, job.ID,
		map[string]int{"frames": min(max(data.Frames, 0), data.Total), "total": data.Total})
	return err
}

// applyMediaStatus: running starts the job; succeeded stores its take (a thumbs job: its thumbnails) in the same
// transaction; failed, cancelled end it (a thumbs job's unused keys deleted).
func (p *Projector) applyMediaStatus(ctx context.Context, tx pgx.Tx, job mediaRow, data mediaStatus) error {
	if job.Kind == "thumbs" && data.Status != "running" {
		return p.endThumbs(ctx, tx, job, data)
	}
	if job.Kind == "facts" && data.Status != "running" {
		return p.endFacts(ctx, tx, job, data)
	}
	switch data.Status {
	case "running":
		_, err := tx.Exec(ctx, `UPDATE media_jobs SET status = 'running', started_at = coalesce(started_at, clock_timestamp())
			WHERE id = $1`, job.ID)
		return err
	case "failed":
		var failure struct {
			Class  string `json:"class"`
			Detail string `json:"detail"`
		}
		if json.Unmarshal(data.Failure, &failure) != nil || failure.Class == "" || failure.Detail == "" {
			failure.Class, failure.Detail = "internal", "the runner reported no reason"
		}
		return endMedia(ctx, tx, &job, "failed", failure)
	case "cancelled":
		return endMedia(ctx, tx, &job, "cancelled", nil)
	case "succeeded":
		var takeID *string
		made, bad, err := storeMediaTake(ctx, tx, p.Store, job, data.Result)
		if made != "" {
			takeID = &made
		}
		if err != nil {
			return err
		}
		if bad != "" {
			log.Printf("media projector: job %s: %s", job.ID, bad)
			return endMedia(ctx, tx, &job, "failed", map[string]string{"class": "internal", "detail": bad})
		}
		mode, reason := job.Mode, job.Reason
		if r := data.Result; job.Kind == "export" && r.Mode != nil {
			mode, reason = r.Mode, r.Reason
		}
		// a finished export has written every frame, even one too short to report progress
		_, err = tx.Exec(ctx, `UPDATE media_jobs SET status = 'succeeded', take_id = $2, mode = $3, reason = $4,
			progress = CASE WHEN kind = 'export' THEN jsonb_build_object('frames', frames, 'total', frames) ELSE progress END,
			finished_at = clock_timestamp(), started_at = coalesce(started_at, clock_timestamp()) WHERE id = $1`,
			job.ID, takeID, mode, reason)
		if err == nil && job.Kind == "bake" { // API 1.82: the send's sequence once its last bake is in
			err = bakeDone(ctx, tx, job)
		}
		return err
	}
	log.Printf("media projector: job %s: unknown status %q", job.ID, data.Status)
	return nil
}

// storeMediaTake makes a succeeded job's take: an export's video take (source export) or a frame's image take; a
// result outside the job's prefix is the second result. A frame at last is the video's last frame from now on, and
// the frame take gets its own copy (frames/<take>.png), so the take sweep of either never deletes the other's file.
func storeMediaTake(ctx context.Context, tx pgx.Tx, store storage.Store, job mediaRow, r *mediaResult) (string, string, error) {
	inside := func(key, prefix, suffix string) bool {
		return common.Owns(job.OwnerID, key) && strings.HasPrefix(key, prefix) && strings.HasSuffix(key, suffix)
	}
	if r == nil {
		return "", "the runner sent no result", nil
	}
	if job.Kind == "audio" { // API 1.131: the file only, at its fixed key (audioKey)
		if r.Key != audioKey(job) || r.Bytes < 1 {
			return "", "the result is outside the job's prefix", nil
		}
		return "", "", nil
	}
	id := utility.NewID()
	if job.Kind == "frame" {
		prefix := common.OwnerPrefix(job.OwnerID) + "frames/" + job.ID + "/"
		if !inside(r.Key, prefix, "frame.png") {
			return "", "the result is outside the job's prefix", nil
		}
		video, err := one[gallerymodel.Take](ctx, tx, `SELECT `+gallerymodel.TakeCols+` FROM takes t WHERE t.id = $1`, *job.SourceTakeID)
		if err != nil {
			return "", "", err
		}
		frame := gallerydto.Poster{Key: r.Key, Width: r.Width, Height: r.Height, Bytes: r.Bytes}
		thumb := r.Thumb
		if thumb != nil && (thumb.Key != prefix+"frame.thumb.webp" || thumb.Width < 1 || thumb.Height < 1) {
			thumb = nil
		}
		key := r.Key
		if *job.At == "last" {
			key = common.OwnerPrefix(job.OwnerID) + "frames/" + id + ".png"
			if err := store.Copy(ctx, r.Key, key); errors.Is(err, storage.ErrNotFound) {
				return "", "the frame is missing", nil
			} else if err != nil {
				return "", "", err
			}
		}
		if _, err := insertFrameTake(ctx, tx, job.OwnerID, id, video, *job.At, key, frame, thumb); err != nil {
			return "", "", err
		}
		if *job.At == "last" { // that video's last frame from now on
			_, err = tx.Exec(ctx, `UPDATE takes SET video = jsonb_set(video, '{last}', $2) WHERE id = $1 AND video IS NOT NULL`,
				video.ID, frame)
		}
		return id, "", err
	}
	if job.Kind == "mux" {
		prefix := common.OwnerPrefix(job.OwnerID) + "muxes/" + job.ID + "/"
		v := r.Video
		if !inside(r.Key, prefix, "mux.mp4") || v == nil || !inside(v.Poster.Key, prefix, "mux.poster.png") ||
			v.Last == nil || !inside(v.Last.Key, prefix, "mux.last.png") {
			return "", "the result is outside the job's prefix", nil
		}
		return id, "", insertMuxTake(ctx, tx, job, id, r)
	}
	if job.Kind == "bake" {
		return storeBakeTake(ctx, tx, job, id, r)
	}
	if job.Kind == "mix" { // API 1.149
		return storeMixTake(ctx, tx, job, id, r)
	}
	if job.Kind == "stretch" { // API 1.174
		return storeStretchTake(ctx, tx, job, id, r)
	}
	prefix := exportPrefix(job)
	v := r.Video
	file, mime, title := exportFile(job)
	if !inside(r.Key, prefix, file) || v == nil || !inside(v.Poster.Key, prefix, ".poster.png") ||
		v.Last == nil || !inside(v.Last.Key, prefix, ".last.png") {
		return "", "the result is outside the job's prefix", nil
	}
	thumb := r.Thumb
	if thumb != nil && (thumb.Key != prefix+"export.thumb.webp" || thumb.Width < 1 || thumb.Height < 1) {
		thumb = nil
	}
	mode := deref(job.Mode)
	if r.Mode != nil {
		mode = *r.Mode
	}
	export, _ := json.Marshal(map[string]any{"timeline_id": job.TimelineID, "timeline_name": job.TimelineName,
		"revision": job.Revision, "job_id": job.ID, "mode": mode})
	// API 1.171 Save to download: the take is made already deleted, so the take sweep removes its files after Grace;
	// the job hands back the file's url meanwhile and no take id
	download := deref(job.Save) == "download"
	if _, err := tx.Exec(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes,
		etag, video, ready, export, thumb, deleted_at) VALUES ($1, $2, 'video', 'export', $3, $4, $12, $5, $6, $7, $8, $9, true, $10,
		$11, CASE WHEN $13 THEN clock_timestamp() END)`, id, job.OwnerID, title, r.Key, r.Width, r.Height, r.Bytes, r.Etag, v,
		export, thumb, mime, download); err != nil {
		return "", "", err
	}
	_, err := tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx)
		SELECT $1, parent::uuid, $2, idx - 1 FROM jsonb_array_elements_text(coalesce($3::jsonb, '[]')) WITH ORDINALITY AS u(parent, idx)
		ON CONFLICT DO NOTHING`, id, job.OwnerID, string(job.Parents))
	if download { // alpha.18 row 3: its upscales go too
		if err == nil {
			err = clearUpscales(ctx, tx, job)
		}
		return "", "", err
	}
	return id, "", err
}

// exportPrefix is an export job's output_prefix.
func exportPrefix(job mediaRow) string {
	return common.OwnerPrefix(job.OwnerID) + "exports/" + job.ID + "/"
}

// exportFile is an export's file name (under exportPrefix), its type and its take's title: API 1.140 ProRes writes
// export.mov (1.142: a mov container); the title is the settings' name, else the sequence's.
func exportFile(job mediaRow) (file, mime, title string) {
	file, mime, title = "export.mp4", "video/mp4", deref(job.TimelineName)
	var st struct {
		Video     string  `json:"video"`
		Container string  `json:"container"`
		Name      *string `json:"name"`
	}
	if len(job.Settings) > 0 && json.Unmarshal(job.Settings, &st) == nil {
		if st.Container == "mov" || st.Container == "" && st.Video == "prores" {
			file, mime = "export.mov", "video/quicktime"
		}
		if st.Name != nil {
			title = *st.Name
		}
	}
	return file, mime, title
}

// resolveFrames replaces every frameRef {frame_of, at} in inputs (a re-render step's frame source, API 1.17) with the
// frame take {take_id}; the second result is why one cannot be made now.
func (s *Service) resolveFrames(ctx context.Context, tx pgx.Tx, ownerID string, inputs map[string]any) (string, error) {
	var walk func(v any) (any, string, error)
	walk = func(v any) (any, string, error) {
		switch x := v.(type) {
		case map[string]any:
			if of, ok := x["frame_of"].(string); ok && len(x) == 2 {
				at, _ := x["at"].(string)
				if !utility.IsUUID(of) || (at != "first" && at != "last") {
					return v, "frame_of must be a take id and at first or last", nil
				}
				_, rows, err := loadTakes(ctx, tx, ownerID, []string{of})
				if err != nil || rows[of].ID == "" {
					return v, "take " + of + " not found", err
				}
				take, _, err := s.frameOf(ctx, tx, ownerID, rows[of], at)
				var api *network.APIError
				if errors.As(err, &api) && api.Code < 500 {
					return v, api.Message, nil
				} else if err != nil || take == nil {
					return v, "the " + at + " frame of take " + of + " is being made; try again", err
				}
				return map[string]any{"take_id": take.ID}, "", nil
			}
			for k, item := range x {
				out, detail, err := walk(item)
				if err != nil || detail != "" {
					return v, detail, err
				}
				x[k] = out
			}
		case []any:
			for i, item := range x {
				out, detail, err := walk(item)
				if err != nil || detail != "" {
					return v, detail, err
				}
				x[i] = out
			}
		}
		return v, "", nil
	}
	_, detail, err := walk(map[string]any(inputs))
	return detail, err
}
