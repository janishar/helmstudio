// Package dto: the HTTP bodies of the gallery and uploads (contracts/openapi.yaml: Take, TakePage, TakePatch,
// TakeReuse, UploadCreate, Upload). Hand-written; requests carry Validate (the 422 detail, "" when valid).
package dto

import (
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// MadeWith is the snapshot of what made a run output, taken when its take was stored.
type MadeWith struct {
	WorkflowID    string `json:"workflow_id"`
	WorkflowTitle string `json:"workflow_title"`
	// a user workflow: the version that made it
	WorkflowVersion *int           `json:"workflow_version,omitempty"`
	Inputs          map[string]any `json:"inputs"`
	Prompt          *string        `json:"prompt"`
	Seed            *int64         `json:"seed"`
	Model           *Model         `json:"model"`
	// the elements its prompt mentioned, first mention first; typed: each param the expansion changed, as set
	Elements []MadeWithElement `json:"elements,omitempty"`
	Typed    map[string]any    `json:"typed,omitempty"`
	// every LoRA of every lora-stack node that ran, node id order then row order, as resolved when the run was made
	Loras []MadeWithLora `json:"loras,omitempty"`
	// the looks it was made with, in request order (repeats once), as they were when the run was made
	Looks []MadeWithLook `json:"looks,omitempty"`
	// API 1.30: the voices its voice params named, node id then param order, each once, as they were when the run was made
	Voices []MadeWithVoice `json:"voices,omitempty"`
	// a take made by a step of a pipeline batch
	Pipeline *MadeWithPipeline `json:"pipeline,omitempty"`
	// API 1.18: the host that ran it (the run's host at the attempt that stored it); absent before 1.18
	Host *string `json:"host,omitempty"`
	// API 1.60: the render time in seconds, from the run's start to this output's file (0.1 s steps); absent without
	RenderS *float64 `json:"render_s,omitempty"`
	// API 1.127 (plan 54): every input take in the order sent, with its tag, crop and sheet cell
	Sent []MadeWithSent `json:"sent,omitempty"`
}

// MadeWithSent is one input take as it was sent (API 1.127, plan 54): where it went, how the prompt names it, the
// part it read and a Magic sheet cell's name.
type MadeWithSent struct {
	Path   string         `json:"path"`
	TakeID string         `json:"take_id"`
	Tag    string         `json:"tag"`
	Crop   map[string]any `json:"crop,omitempty"`
	Cell   string         `json:"cell,omitempty"`
}

// MadeWithElement is an element a take's prompt mentioned, as it was expanded.
type MadeWithElement struct {
	ID      string `json:"id"`
	Handle  string `json:"handle"`
	Name    string `json:"name"`
	Version int    `json:"version"`
}

// MadeWithLook is a look a take was made with, as it was applied.
type MadeWithLook struct {
	ID      string `json:"id"`
	Source  string `json:"source"` // mine | starter
	Name    string `json:"name"`
	Version int    `json:"version"`
}

// MadeWithVoice is a voice a take was made with (API 1.30); source preset | cloned | designed.
type MadeWithVoice struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Version int    `json:"version"`
	Source  string `json:"source"`
}

// LookStatus is how a look of made_with.looks compares now: current, changed, deleted (own) or missing (starter).
type LookStatus struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

// MadeWithLora is a LoRA a take was made with.
type MadeWithLora struct {
	Node     string  `json:"node"`
	ID       string  `json:"id"`
	Source   string  `json:"source"` // shared | mine
	Name     string  `json:"name"`
	Strength float64 `json:"strength"`
	Mode     string  `json:"mode"`
	SHA256   string  `json:"sha256"`
}

// LoraStatus is whether a LoRA of made_with.loras can be used now: current, missing (shared, on no live host) or
// deleted (own).
type LoraStatus struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

// ElementStatus is how an element of made_with.elements compares now: current, changed or deleted.
type ElementStatus struct {
	ID            string  `json:"id"`
	Handle        string  `json:"handle"`
	Status        string  `json:"status"`
	CurrentHandle *string `json:"current_handle"`
}

// MadeWithPipeline is which pipeline, step node and visit made a take.
type MadeWithPipeline struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Version int    `json:"version"`
	Node    string `json:"node"`
	Attempt int    `json:"attempt"` // the step's visit in the row, from 1
	Row     int    `json:"row"`
}

// Model is the workflow's <family>/model node as it ran.
type Model struct {
	ID        *string `json:"id"`
	Variant   *string `json:"variant"`
	Precision *string `json:"precision"`
}

// Take is one item of the caller's gallery: signed links only, never the key.
type Take struct {
	ID          string      `json:"id"`
	Kind        string      `json:"kind"`
	Source      string      `json:"source"`
	Title       string      `json:"title"`
	URL         string      `json:"url"`
	ThumbURL    string      `json:"thumb_url"`
	ContentType string      `json:"content_type"`
	Width       *int        `json:"width"`
	Height      *int        `json:"height"`
	Bytes       int64       `json:"bytes"`
	CreatedAt   time.Time   `json:"created_at"`
	Starred     bool        `json:"starred"`
	SessionID   *string     `json:"session_id"`
	RunID       *string     `json:"run_id"`
	MadeWith    *MadeWith   `json:"made_with"`
	Parents     []string    `json:"parents"`
	Children    *[]TakeRef  `json:"children,omitempty"` // only GET /takes/{id}
	BatchID     *string     `json:"batch_id,omitempty"`
	StackID     string      `json:"stack_id"`             // API 1.126 (contracts/README.md, Stacks)
	Stack       *TakeStack  `json:"stack,omitempty"`      // API 1.126: only on the items of GET /takes?stack=true (1.139: or group=name)
	Place       *TakePlace  `json:"place,omitempty"`      // API 1.126 (contracts/README.md, Places)
	Code        *TakeCode   `json:"code,omitempty"`       // API 1.137: a code shot's style, writer and tokens
	FillOf      *string     `json:"fill_of,omitempty"`    // API 1.168: a Slow-mo fill version's original
	Fill        *FillKey    `json:"fill,omitempty"`       // API 1.168: its span, model, frames and fps
	StretchOf   *string     `json:"stretch_of,omitempty"` // API 1.174: a Mixer stretch version's source take
	Stretch     *StretchKey `json:"stretch,omitempty"`    // API 1.174: the ratio, semitones and formants it was made with
	Format      string      `json:"format,omitempty"`     // API 1.153, kind image: svg for an SVG take; absent = png
	Svg         *TakeSvg    `json:"svg,omitempty"`        // API 1.153, format svg only: its .svg, signed
	Score       *TakeScore  `json:"score,omitempty"`      // API 1.162, a YuE2 take with a score: its .abc, signed
	Video       *VideoInfo  `json:"video,omitempty"`      // kind video only
	// only GET /takes/{id}: the judge decisions that weighed it, newest first (API 1.14)
	Decisions *[]TakeDecision `json:"decisions,omitempty"`
	// only GET /takes/{id}, a video or audio take: its facts (API 1.104, openapi TakeFacts); null until made
	Facts *map[string]any `json:"facts,omitempty"`
	// API 1.108: only to the Assistant and helm mcp: why there are no facts yet (being measured, no runner), plain words
	FactsNote string `json:"facts_note,omitempty"`
	// source import: the old settings, read-only (API 1.16)
	Legacy json.RawMessage `json:"legacy,omitempty"`
	// source frame: the video take and frame it is; source export: the sequence and revision (API 1.17)
	FrameOf json.RawMessage `json:"frame_of,omitempty"`
	Export  json.RawMessage `json:"export,omitempty"`
	// API 1.19: an audio take's length; a video made from a media take: how it lines up with that take
	Audio     *AudioInfo `json:"audio,omitempty"`
	Sound     string     `json:"sound,omitempty"` // API 1.79, kind audio only: music, sound or voice
	SourceMap *SourceMap `json:"source_map,omitempty"`
	// API 1.70, source tool: the plugin tool that made it {plugin, tool, input}
	Tool json.RawMessage `json:"tool,omitempty"`
}

// TakeStack is the stack a cover stands for in GET /takes?stack=true (API 1.126): its matching members; with
// group=name (API 1.139) also the shared name.
type TakeStack struct {
	Count int    `json:"count"`
	Name  string `json:"name,omitempty"`
}

// TakePlace is where a take was made (API 1.126): a Create project, a Magic board or a batch.
type TakePlace struct {
	Kind  string `json:"kind"`
	ID    string `json:"id"`
	Title string `json:"title"`
}

// TakePlaceCount is a place with the caller's visible takes made there (GET /takes/places, API 1.126).
type TakePlaceCount struct {
	TakePlace
	Count int `json:"count"`
}

// TakePlaceList is GET /takes/places's reply, newest take first, at most 50.
type TakePlaceList struct {
	Places []TakePlaceCount `json:"places"`
}

// AudioInfo is an audio take's length as the client declared it at upload, or (API 1.30) a run's WAV's length and
// sample rate from evt.run.output (takes.audio, run_outputs.audio).
type AudioInfo struct {
	DurationS  float64 `json:"duration_s"`
	SampleRate *int    `json:"sample_rate,omitempty"`
	// API 1.32, a dialogue's take only: one cue per line, in order, in the take's own seconds
	Cues []AudioCue `json:"cues,omitempty"`
	// API 1.79 (contracts/README.md, Music and sound): 2 for a stereo WAV (absent: mono), a song's sections in order
	Channels *int           `json:"channels,omitempty"`
	Sections []AudioSection `json:"sections,omitempty"`
	// API 1.150 (contracts/README.md, Stems), a split's take only: its part, and the take it was split from (studio's)
	Stem   *string `json:"stem,omitempty"`
	StemOf *string `json:"stem_of,omitempty"`
}

// AudioSection is one part of a song in its take (API 1.79, defs section): its lyrics tag and [start_s, end_s).
type AudioSection struct {
	Label  string  `json:"label"`
	StartS float64 `json:"start_s"`
	EndS   float64 `json:"end_s"`
}

// SoundClasses are SoundClass's values (API 1.79): what an audio take or workflow is.
var SoundClasses = []string{"music", "sound", "voice"}

// AudioCue is one dialogue line's place in its take (API 1.32, defs cue).
type AudioCue struct {
	Line    int     `json:"line"`
	StartS  float64 `json:"start_s"`
	EndS    float64 `json:"end_s"`
	VoiceID string  `json:"voice_id"`
	Text    string  `json:"text"`
}

// SourceMap is evt.run.output's source_map, stored as takes.source_map: output time = source time + OffsetS; the
// generated part is [NewInS, NewOutS).
type SourceMap struct {
	TakeID  string  `json:"take_id"`
	OffsetS float64 `json:"offset_s"`
	NewInS  float64 `json:"new_in_s"`
	NewOutS float64 `json:"new_out_s"`
}

// TakeOffer is one "Use in…" entry (API 1.19): a workflow this take fits, with the inputs that put it there.
type TakeOffer struct {
	WorkflowID string         `json:"workflow_id"`
	Title      string         `json:"title"`
	Action     string         `json:"action,omitempty"`
	Family     string         `json:"family"`
	Media      string         `json:"media"`
	Param      string         `json:"param"`
	Inputs     map[string]any `json:"inputs"`
}

// TakeUses is GET /takes/{id}/uses.
type TakeUses struct {
	Uses []TakeOffer `json:"uses"`
}

// TakeDecision is one judge decision about a take: kept (by the judge or the user's pick), passed or failed.
type TakeDecision struct {
	DecisionID  string  `json:"decision_id"`
	BatchID     string  `json:"batch_id"`
	Row         int     `json:"row"`
	Node        string  `json:"node"`
	Outcome     string  `json:"outcome"` // picked | passed | failed
	FirstFailed *string `json:"first_failed"`
}

// VideoInfo is a video take's or run output's metadata with its signed poster (contracts VideoInfo).
type VideoInfo struct {
	DurationS float64 `json:"duration_s"`
	FPS       float64 `json:"fps"`
	Frames    int     `json:"frames"`
	HasAudio  bool    `json:"has_audio"`
	PosterURL string  `json:"poster_url"`
}

// Video is a video's metadata as evt.run.output carries it and takes.video / run_outputs.video store it.
type Video struct {
	DurationS float64 `json:"duration_s"`
	FPS       float64 `json:"fps"`
	Frames    int     `json:"frames"`
	HasAudio  bool    `json:"has_audio"`
	Poster    Poster  `json:"poster"`
	// API 1.17: the last frame (absent from older runners: a media job makes it) and the stream facts (export plan)
	Last   *Poster         `json:"last,omitempty"`
	Stream json.RawMessage `json:"stream,omitempty"`
}

// Poster is a video's frame 0 as PNG: the take's thumbnail.
// SvgFile is an SVG take's .svg as evt.run.output sends it and takes.svg keeps it (API 1.153).
type SvgFile struct {
	Key   string `json:"key"`
	Bytes int64  `json:"bytes"`
}

// ScoreFile is a YuE2 take's .abc as evt.run.output sends it and takes.score keeps it (API 1.162); from 1.170 an ACE
// Music take's, with its MIDI and MusicXML exports.
type ScoreFile struct {
	Key      string    `json:"key"`
	Bytes    int64     `json:"bytes"`
	Plan     string    `json:"plan"`
	Midi     *SideFile `json:"midi,omitempty"`
	MusicXML *SideFile `json:"musicxml,omitempty"`
}

// SideFile is a side file of a take as evt.run.output names it (API 1.170): a score export, an ACE Music take's Retake
// state (takes.state, never served).
type SideFile struct {
	Key   string `json:"key"`
	Bytes int64  `json:"bytes"`
}

// TakeScore is Take.score (API 1.162, contracts/README.md YuE2 songs): the ABC file, signed, and its plan; from 1.170
// its exports (ACE Music songs).
type TakeScore struct {
	URL      string        `json:"url"`
	Bytes    int64         `json:"bytes"`
	Plan     string        `json:"plan"`
	Midi     *TakeSideFile `json:"midi,omitempty"`
	MusicXML *TakeSideFile `json:"musicxml,omitempty"`
}

// TakeSideFile is a score export, signed (API 1.170, openapi TakeScoreFile).
type TakeSideFile struct {
	URL   string `json:"url"`
	Bytes int64  `json:"bytes"`
}

// TakeSvg is Take.svg (API 1.153): the SVG file, signed.
type TakeSvg struct {
	URL   string `json:"url"`
	Bytes int64  `json:"bytes"`
}

type Poster struct {
	Key    string `json:"key"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Bytes  int64  `json:"bytes"`
}

// Info is the stored video (JSON, null or empty for an image) with its poster signed by sign; nil for an image.
func Info(stored []byte, sign func(key string) string) *VideoInfo {
	var video *Video
	if json.Unmarshal(stored, &video) != nil || video == nil {
		return nil
	}
	return &VideoInfo{DurationS: video.DurationS, FPS: video.FPS, Frames: video.Frames, HasAudio: video.HasAudio,
		PosterURL: sign(video.Poster.Key)}
}

// TakeRef is a take in a take's children ("Used in").
type TakeRef struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	ThumbURL string `json:"thumb_url"`
}

// TakeUse is POST /takes/{id}/use: the workflow, and which of its image inputs (absent: the only one).
type TakeUse struct {
	WorkflowID string  `json:"workflow_id"`
	Param      *string `json:"param"`
	unknown    string
}

// UnmarshalJSON decodes the fields and remembers an unknown one (additionalProperties: false).
func (b *TakeUse) UnmarshalJSON(data []byte) error {
	type plain TakeUse
	if err := json.Unmarshal(data, (*plain)(b)); err != nil {
		return err
	}
	b.unknown = unknownField(data, "workflow_id", "param")
	return nil
}

// paramKey is a "<node id>.<param>" input key.
var paramKey = regexp.MustCompile(`^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$`)

// Validate wants a workflow_id and a param of the form <node>.<param>.
func (b *TakeUse) Validate() string {
	switch {
	case b.unknown != "":
		return b.unknown + ": not a field of TakeUse"
	case b.WorkflowID == "":
		return "workflow_id is required"
	case b.Param != nil && !paramKey.MatchString(*b.Param):
		return "param must be <node>.<param>"
	}
	return ""
}

// TakePage is a page of takes, newest first.
type TakePage struct {
	Takes      []Take       `json:"takes"`
	NextCursor *string      `json:"next_cursor"`
	Groups     *[]TakeGroup `json:"groups,omitempty"` // API 1.172: on every group=session page (maybe []), else absent
}

// TakeGroup is a session in a page of GET /takes?group=session (API 1.172; contracts/README.md, Session groups): nil
// SessionID is the takes with no session.
type TakeGroup struct {
	SessionID *string    `json:"session_id"`
	Title     string     `json:"title"`
	Place     *TakePlace `json:"place"`
	Count     int        `json:"count"`
}

// TakeReuse is the settings that made a take, as a RunRequest.
type TakeReuse struct {
	WorkflowID string         `json:"workflow_id"`
	Inputs     map[string]any `json:"inputs"`
	// reuse only: current | changed | deleted, how the workflow now compares with the one that made the take
	WorkflowStatus string `json:"workflow_status,omitempty"`
	// reuse only: one per made_with.elements entry
	ElementsStatus []ElementStatus `json:"elements_status,omitempty"`
	// reuse only: one per made_with.loras entry
	LorasStatus []LoraStatus `json:"loras_status,omitempty"`
	// reuse only: the ids of made_with.looks (send them back as RunRequest.looks), and how each compares now
	Looks       []string     `json:"looks,omitempty"`
	LooksStatus []LookStatus `json:"looks_status,omitempty"`
}

// TakePatch renames or stars a take: at least one field, no others.
type TakePatch struct {
	Title   *string `json:"title"`
	Starred *bool   `json:"starred"`
	Cover   *bool   `json:"cover"` // API 1.126: true makes it its stack's cover
	unknown string  // the first field the schema does not allow
}

// UnmarshalJSON decodes the fields and remembers an unknown one (additionalProperties: false).
func (b *TakePatch) UnmarshalJSON(data []byte) error {
	type plain TakePatch
	if err := json.Unmarshal(data, (*plain)(b)); err != nil {
		return err
	}
	b.unknown = unknownField(data, "title", "starred", "cover")
	return nil
}

// Validate wants title, starred or cover (only true, API 1.126), and a title of 1-200 characters after trimming.
func (b *TakePatch) Validate() string {
	switch {
	case b.unknown != "":
		return b.unknown + ": not a field of TakePatch"
	case b.Title == nil && b.Starred == nil && b.Cover == nil:
		return "title, starred or cover is required"
	case b.Cover != nil && !*b.Cover:
		return "cover can only be true"
	case b.Title != nil && (strings.TrimSpace(*b.Title) == "" || utf8.RuneCountInString(strings.TrimSpace(*b.Title)) > 200):
		return "title must be 1-200 characters"
	}
	return ""
}

// MaxUploadBytes is the largest image upload (50 MB); MaxAudioBytes the largest audio upload (300 MB, API 1.159: a
// 600 s 48 kHz stereo float WAV is about 230 MB).
const MaxUploadBytes, MaxAudioBytes = 52428800, 314572800

// UploadTypes maps each content type an upload may have to its key's extension.
var UploadTypes = map[string]string{"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "audio/wav": "wav",
	"audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/flac": "flac"}

// UploadLimits is GET /uploads/limits (API 1.38): what the web optimises an upload to.
type UploadLimits struct {
	ImageMaxSide int `json:"image_max_side"`
}

// MaxAudioS is the longest audio upload (API 1.19).
const MaxAudioS = 600

// UploadCreate is POST /uploads.
type UploadCreate struct {
	Filename    string   `json:"filename"`
	ContentType string   `json:"content_type"`
	Bytes       int64    `json:"bytes"`
	DurationS   *float64 `json:"duration_s"` // audio only (required): its length as the browser decoded it
	Sound       string   `json:"sound"`      // API 1.79, audio only: its class (absent: voice)
	// API 1.152, a video only (required then): its upright size, facts and poster
	Width   int          `json:"width"`
	Height  int          `json:"height"`
	Video   *ImportVideo `json:"video"`
	unknown string
}

// VideoType is the one video type an upload may have (API 1.152); its key's extension is mp4.
const VideoType = "video/mp4"

// IsVideo reports whether the upload is a video take.
func (b *UploadCreate) IsVideo() bool { return b.ContentType == VideoType }

// Audio reports whether the upload is an audio take.
func (b *UploadCreate) Audio() bool { return strings.HasPrefix(b.ContentType, "audio/") }

// UnmarshalJSON decodes the fields and remembers an unknown one (additionalProperties: false).
func (b *UploadCreate) UnmarshalJSON(data []byte) error {
	type plain UploadCreate
	if err := json.Unmarshal(data, (*plain)(b)); err != nil {
		return err
	}
	b.unknown = unknownField(data, "filename", "content_type", "bytes", "duration_s", "sound", "width", "height", "video")
	return nil
}

// Validate checks the name, the type and the size.
func (b *UploadCreate) Validate() string {
	switch {
	case b.unknown != "":
		return b.unknown + ": not a field of UploadCreate"
	case b.Filename == "" || utf8.RuneCountInString(b.Filename) > 255:
		return "filename must be 1-255 characters"
	case UploadTypes[b.ContentType] == "" && !b.IsVideo():
		return "only png, jpeg and webp images, wav, mp3, m4a and flac audio or mp4 video can be uploaded"
	case b.Bytes < 1:
		return "bytes must be at least 1"
	case b.IsVideo():
		return b.validVideo()
	case b.Width != 0 || b.Height != 0 || b.Video != nil:
		return "width, height and video are for a video only"
	case b.Audio() && b.Bytes > MaxAudioBytes:
		return "audio is larger than 300 MB"
	case !b.Audio() && b.Bytes > MaxUploadBytes:
		return "file is larger than 50 MB"
	case !b.Audio() && b.DurationS != nil:
		return "duration_s is for audio only"
	case b.Audio() && (b.DurationS == nil || *b.DurationS <= 0):
		return "duration_s is required for audio"
	case b.Audio() && *b.DurationS > MaxAudioS:
		return "audio is longer than 600 s"
	case b.Sound != "" && !b.Audio():
		return "only audio has a sound class"
	case b.Sound != "" && !slices.Contains(SoundClasses, b.Sound):
		return "sound must be music, sound or voice"
	}
	return ""
}

// validVideo checks a video upload (API 1.152): at most 2 GB and 600 s, its size, facts and poster declared.
func (b *UploadCreate) validVideo() string {
	v := b.Video
	switch {
	case b.Bytes > MaxVideoBytes:
		return "file is larger than 2 GB"
	case b.DurationS != nil || b.Sound != "":
		return "duration_s and sound are for audio only"
	case v == nil || b.Width < 1 || b.Height < 1 || b.Width > 16384 || b.Height > 16384:
		return "a video needs width, height and video"
	case v.DurationS <= 0 || v.FPS <= 0 || v.FPS > 240 || v.Frames < 1:
		return "video: duration_s, fps and frames must be positive"
	case v.DurationS > MaxAudioS:
		return "video is longer than 600 s"
	case v.Poster == nil || UploadTypes[v.Poster.ContentType] == "" || !strings.HasPrefix(v.Poster.ContentType, "image/"):
		return "video.poster must be png, jpeg or webp"
	case v.Poster.Bytes < 1 || v.Poster.Bytes > MaxUploadBytes || v.Poster.Width < 1 || v.Poster.Height < 1 ||
		v.Poster.Width > 16384 || v.Poster.Height > 16384:
		return "video.poster needs bytes (at most 50 MB), width and height"
	}
	return ""
}

// Title is the file's base name without its extension (at most 200 characters), or "Upload".
func (b *UploadCreate) Title() string {
	name := b.Filename[strings.LastIndexAny(b.Filename, `/\`)+1:]
	if dot := strings.LastIndexByte(name, '.'); dot > 0 {
		name = name[:dot]
	}
	name = strings.TrimSpace(name)
	if utf8.RuneCountInString(name) > 200 {
		name = string([]rune(name)[:200])
	}
	if name == "" {
		return "Upload"
	}
	return name
}

// Upload is the answer to POST /uploads: where to PUT the bytes.
type Upload struct {
	TakeID      string    `json:"take_id"`
	UploadURL   string    `json:"upload_url"`
	ContentType string    `json:"content_type"`
	Bytes       int64     `json:"bytes"`
	ExpiresAt   time.Time `json:"expires_at"`
	// API 1.152, a video only: the poster's PUT link
	PosterUploadURL string `json:"poster_upload_url,omitempty"`
}

// unknownField returns the first key of the JSON object data that is not allowed, or "".
func unknownField(data []byte, allowed ...string) string {
	var fields map[string]json.RawMessage
	_ = json.Unmarshal(data, &fields)
	for name := range fields {
		if !slices.Contains(allowed, name) {
			return name
		}
	}
	return ""
}

// TakeCode is a code shot take's Made with (API 1.137): its style, 2D or 3D, writer (nil: a re-render), tokens and run.
type TakeCode struct {
	Style struct {
		Pack    string `json:"pack"`
		Name    string `json:"name"`
		Version string `json:"version"`
	} `json:"style"`
	Title  *string `json:"title,omitempty"` // the style's title when it was made (plan 59 phase 4)
	Dim    string  `json:"dim"`
	Writer *struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
	} `json:"writer"`
	Tokens int     `json:"tokens"`
	RunID  string  `json:"run_id"`
	Sound  *string `json:"sound,omitempty"` // plan 59 phase 6: music or music_effects (absent: off)
}

// StretchKey is a Mixer stretch version's key (MixStretch, API 1.174).
type StretchKey struct {
	Ratio     float64 `json:"ratio"`
	Semitones float64 `json:"semitones"`
	Formants  bool    `json:"formants"`
}

// StretchOf is a takes row's stretch column: the source and the key (API 1.174).
type StretchOf struct {
	Of string `json:"of"`
	StretchKey
}

// FillKey is a Slow-mo fill version's key (API 1.168, openapi FillKey): the span in..out of its original rendered to
// exactly Frames frames at FPS by Model.
type FillKey struct {
	Model  string  `json:"model"`
	In     float64 `json:"in"`
	Out    float64 `json:"out"`
	Frames int     `json:"frames"`
	FPS    float64 `json:"fps"`
}

// Same is whether k and o name one version: the model and frames exactly, in, out and fps within 20 ms (under a
// frame at 48 fps: a trim snapped to another grid is still the same span).
func (k FillKey) Same(o FillKey) bool {
	near := func(a, b float64) bool { return a-b < 0.02 && b-a < 0.02 }
	return k.Model == o.Model && k.Frames == o.Frames && near(k.In, o.In) && near(k.Out, o.Out) && near(k.FPS, o.FPS)
}

// Rate is what it plays ÷ its length.
func (k FillKey) Rate() float64 { return (k.Out - k.In) / (float64(k.Frames) / k.FPS) }
