package dto

import (
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/helmstudio/helmgo/utility"

	gallery "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/magic"
)

// Magic boards (contracts/openapi.yaml MagicBoard*, MagicEdits, MagicEditResult, MagicRevision*, MagicSnapshot*,
// MagicAgentView; API 1.80, plan 39 phase C).

// MagicBoard is one board at its current revision.
type MagicBoard struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Revision  int       `json:"revision"`
	Doc       magic.Doc `json:"doc"`
	CanUndo   bool      `json:"can_undo"`
	CanRedo   bool      `json:"can_redo"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	// API 1.81: the board's session, its blocks' runs, the document's takes and every block's status
	SessionID *string                `json:"session_id"`
	Runs      []MagicBlockRun        `json:"runs"`
	Takes     map[string]MagicTake   `json:"takes"`
	Status    map[string]MagicStatus `json:"status"`
	// API 1.83: the runs that make assets' views
	AssetRuns []MagicAssetRun `json:"asset_runs"`
	// API 1.91: who wrote the name, as a sequence's
	TitleSource string  `json:"title_source"`
	NamedBy     *string `json:"named_by"`
	// API 1.168: each slowed video block's fill versions and own run, by block id
	Fills map[string][]SlowmoFill `json:"fills,omitempty"`
}

// MagicAssetRun is one run of Make views: an asset's view being made (API 1.83).
type MagicAssetRun struct {
	Asset     string    `json:"asset"`
	View      string    `json:"view"`
	RunID     string    `json:"run_id"`
	Status    string    `json:"status"`
	Progress  *int      `json:"progress,omitempty"`
	Error     *string   `json:"error"`
	Takes     []string  `json:"takes"`
	CreatedAt time.Time `json:"created_at"`
}

// MagicViewsCreate is POST …/assets/{asset_id}/views: the views to make on the board's revision.
type MagicViewsCreate struct {
	Revision int      `json:"revision"`
	Views    []string `json:"views"`
	Model    string   `json:"model,omitempty"`
	// API 1.98: every view's size and the model's own params, as a block request's
	Width    *int           `json:"width,omitempty"`
	Height   *int           `json:"height,omitempty"`
	Advanced map[string]any `json:"advanced,omitempty"`
	// API 1.125: false runs the views from their prompts only, without the first sheet picture
	Reference *bool `json:"reference,omitempty"`
	// API 1.127 (plan 51 sheets): no views makes the kind's sheet; detail is a prop's or place's key part on it;
	// first false appends a sheet instead of putting it first
	Detail *string `json:"detail,omitempty"`
	First  *bool   `json:"first,omitempty"`
	// API 1.127 (plan 52): a freeform asset's pictures' prompts, by their index in views
	Prompts []string `json:"prompts,omitempty"`
	// API 1.128 (plan 57): the sheet's boxes, or the layout to start from (absent: the asset's spec, else its kind's)
	Spec   *magic.SheetSpec `json:"spec,omitempty"`
	Layout *string          `json:"layout,omitempty"`
	// API 1.129: a saved layout's id or name, of the asset's kind
	SavedLayout *string `json:"saved_layout,omitempty"`
}

// Validate requires the revision and at most 6 named views, each once (none: the asset's sheet).
func (b *MagicViewsCreate) Validate() string {
	if b.Revision < 1 {
		return "revision is required"
	}
	if len(b.Views) > 6 {
		return "views must be at most 6 names"
	}
	if b.Detail != nil && len([]rune(*b.Detail)) > 120 {
		return "detail is at most 120 characters"
	}
	if b.SavedLayout != nil && layoutName(b.SavedLayout) != "" {
		return "saved_layout must be 1-40 characters"
	}
	if len(b.Prompts) > 6 || slices.ContainsFunc(b.Prompts, func(p string) bool { return strings.TrimSpace(p) == "" || len([]rune(p)) > 4000 }) {
		return "prompts are at most 6, each 1-4000 characters"
	}
	for i, v := range b.Views {
		if strings.TrimSpace(v) == "" || len([]rune(v)) > 40 || slices.Contains(b.Views[:i], v) {
			return "views are names of 1-40 characters, each once"
		}
	}
	for _, n := range []*int{b.Width, b.Height} {
		if n != nil && (*n < 16 || *n > 8192) {
			return "width and height must be 16 to 8192"
		}
	}
	return ""
}

// MagicViewStarted is a view's run; MagicViewsStarted is …/views' 202.
type MagicViewStarted struct {
	View  string `json:"view"`
	RunID string `json:"run_id"`
}
type MagicViewsStarted struct {
	Board   MagicBoard         `json:"board"`
	Started []MagicViewStarted `json:"started"`
}

// MagicStatus is a block's derived status (API 1.81).
type MagicStatus struct {
	Status   string `json:"status"` // draft | running | done | out_of_date | failed
	Progress *int   `json:"progress,omitempty"`
	Error    string `json:"error,omitempty"`
	// API 1.89, a dialogue only: each turn's own status and the take it plays
	Turns []MagicTurnStatus `json:"turns,omitempty"`
	// API 1.127, a frame only: each panel's own status in the frame's look and the take it shows
	Panels []MagicPanelStatus `json:"panels,omitempty"`
	// MadeAt is the canvas its shown take was made for when that is not the board's (API 1.112); not a status
	MadeAt *MagicMadeAt `json:"made_at,omitempty"`
	// Step is the running run of a Draft, then upscale pair: draft or upscale, Steps 2 (API 1.124)
	Step  *string `json:"step,omitempty"`
	Steps *int    `json:"steps,omitempty"`
	// Rerender: a Code shot whose Run re-renders its take from its code, 0 tokens (API 1.138)
	Rerender *bool `json:"rerender,omitempty"`
}

// MagicMadeAt is a canvas a take was made for (API 1.112).
type MagicMadeAt = magic.MadeAt

// MagicTurnStatus is one dialogue turn's status (API 1.89; the agent view's too, API 1.93).
type MagicTurnStatus = magic.TurnStatus

// MagicPanelStatus is one storyboard panel's status (API 1.127).
type MagicPanelStatus = magic.PanelStatus

// MagicTake is a take the document names, as the board shows it.
type MagicTake struct {
	ID        string  `json:"id"`
	Kind      string  `json:"kind"`
	URL       string  `json:"url,omitempty"`
	ThumbURL  *string `json:"thumb_url"`
	PosterURL *string `json:"poster_url"`
	Seed      *int64  `json:"seed"`
	RunID     *string `json:"run_id"`
	Sound     *string `json:"sound,omitempty"` // API 1.85: an audio take's class
	// API 1.89: its seconds (a video or audio take) and a song's sections
	DurationS *float64               `json:"duration_s"`
	Sections  []gallery.AudioSection `json:"sections,omitempty"`
	// API 1.112: its own size (null for audio) and a video's fps (null otherwise)
	Width  *int     `json:"width"`
	Height *int     `json:"height"`
	FPS    *float64 `json:"fps"`
	// API 1.115: a video has sound (the shot's sound strip; Play plays it)
	HasAudio bool `json:"has_audio,omitempty"`
	// API 1.168: a Slow-mo fill version's original and key
	FillOf *string          `json:"fill_of,omitempty"`
	Fill   *gallery.FillKey `json:"fill,omitempty"`
}

// MagicBlockRun is one run of a block (its run history).
type MagicBlockRun struct {
	Block      string    `json:"block"`
	RunID      string    `json:"run_id"`
	WorkflowID string    `json:"workflow_id"`
	Status     string    `json:"status"`
	Progress   *int      `json:"progress,omitempty"`
	Error      *string   `json:"error"`
	Takes      []string  `json:"takes"`
	Seed       *int64    `json:"seed"`
	Current    bool      `json:"current"`
	By         string    `json:"by"` // user | assistant
	CreatedAt  time.Time `json:"created_at"`
	RenderS    *float64  `json:"render_s"`
	// API 1.83: a board frame's style when it ran; from 1.127 a panel run's look (film, sketch)
	Style *string `json:"style,omitempty"`
	// API 1.127: a frame's run of this panel (its id)
	Panel *string `json:"panel,omitempty"`
	// API 1.89: a dialogue's run of this turn
	Turn *int `json:"turn,omitempty"`
	// API 1.94: the model variant it ran on, its title ("Turbo")
	Variant *string `json:"variant,omitempty"`
	// Tail is the seconds a music or sound block's run went past its block for a crossfade (API 1.106)
	Tail *float64 `json:"tail,omitempty"`
	// RevoiceOf is a revoice run's source take (API 1.123)
	RevoiceOf *string `json:"revoice_of,omitempty"`
	// UpscaleOf is an upscale run's source take; Draft marks a Draft, then upscale pair's draft run (API 1.124)
	UpscaleOf *string `json:"upscale_of,omitempty"`
	Draft     *bool   `json:"draft,omitempty"`
	// Code is a Code shot's run's Run.code (API 1.138)
	Code *RunCode `json:"code,omitempty"`
}

// MagicParam is one Advanced field of a model.
type MagicParam struct {
	Path  string `json:"path"`
	Param any    `json:"param"`
}

// MagicModel is a workflow that serves a kind.
type MagicModel struct {
	WorkflowID string            `json:"workflow_id"`
	Name       string            `json:"name"`
	Title      string            `json:"title"`
	Env        string            `json:"env,omitempty"`    // API 1.89: Run on greys a host without it
	Family     string            `json:"family,omitempty"` // API 1.94: its model node's family (GET /models), absent without one
	Fields     []string          `json:"fields"`
	Greyed     map[string]string `json:"greyed"`
	Seconds    *float64          `json:"seconds"`
	Advanced   []MagicParam      `json:"advanced"`
	Video      *MagicVideo       `json:"video,omitempty"`  // API 1.85: its workflow for a sound from a shot's video
	Refs       *MagicRefs        `json:"refs,omitempty"`   // API 1.116: its reference limits and tags
	Code       bool              `json:"code,omitempty"`   // API 1.138: the code workflow (Code shots)
	Frames     *MagicFrames      `json:"frames,omitempty"` // API 1.167.1: its length param's frames grid
}

// MagicFrames is a model's length param in frames (API 1.167.1): fps, then the grid (min, step) and its cap.
type MagicFrames struct {
	FPS  float64  `json:"fps"`
	Min  float64  `json:"min"`
	Step float64  `json:"step"`
	Max  *float64 `json:"max"`
}

// MagicRefs are a model's reference limits and prompt tags (API 1.116), from its rows params' schema.
type MagicRefs struct {
	Images            int           `json:"images"`
	Videos            int           `json:"videos"`
	Audios            int           `json:"audios"`
	Total             int           `json:"total"`
	MaxS              *float64      `json:"max_s"`
	Mentions          MagicMentions `json:"mentions"`
	AudioNeedsPicture bool          `json:"audio_needs_picture"`
	AudioPadS         *float64      `json:"audio_pad_s,omitempty"` // an audio reference shorter is read padded to it (API 1.118)
	NotWith           []string      `json:"not_with"`
}

// MagicMentions are the tags a prompt names each kind of reference by, `{n}` its number.
type MagicMentions struct {
	Image string `json:"image,omitempty"`
	Video string `json:"video,omitempty"`
	Audio string `json:"audio,omitempty"`
}

// MagicVideo is a model's workflow for a sound made from a shot's video (MMAudio Sound from a video).
type MagicVideo struct {
	WorkflowID string       `json:"workflow_id"`
	Title      string       `json:"title"`
	Advanced   []MagicParam `json:"advanced"`
}

// MagicKindInfo is one kind: its shared fields and models.
type MagicKindInfo struct {
	Kind   string       `json:"kind"`
	Fields []string     `json:"fields"`
	Models []MagicModel `json:"models"`
	Off    string       `json:"off,omitempty"`
}

// MagicKinds is GET /magic/kinds.
type MagicKinds struct {
	Kinds []MagicKindInfo `json:"kinds"`
	// API 1.129: the caller's saved sheet layouts
	SheetLayouts []MagicSheetLayout `json:"sheet_layouts,omitempty"`
}

// MagicSettings is GET/PUT /magic/settings.
type MagicSettings struct {
	AskAboveGPUMinutes *float64 `json:"ask_above_gpu_minutes"`
}

// Validate requires 0..600 minutes.
func (b *MagicSettings) Validate() string {
	if b.AskAboveGPUMinutes == nil || *b.AskAboveGPUMinutes < 0 || *b.AskAboveGPUMinutes > 600 {
		return "ask_above_gpu_minutes must be 0 to 600"
	}
	return ""
}

// MagicPick names blocks: some, a lane's, or every one not done.
type MagicPick struct {
	Blocks []string `json:"blocks"`
	Lane   *string  `json:"lane"`
	Stale  *bool    `json:"stale"`
	// API 1.127: frames' panels (panel absent: the frame's panels with no current take in the look), and the look
	// frames draw in (absent: each frame's own)
	Panels []MagicPanelPick `json:"panels"`
	Look   *string          `json:"look"`
}

// MagicPanelPick is one frame, or one panel of it, to draw (API 1.127).
type MagicPanelPick struct {
	Block string  `json:"block"`
	Panel *string `json:"panel,omitempty"`
}

// Validate wants exactly one way to pick.
func (b *MagicPick) Validate() string {
	n := 0
	if b.Look != nil && *b.Look != "film" && *b.Look != "sketch" {
		return "look is film or sketch"
	}
	for _, set := range []bool{b.Blocks != nil, b.Lane != nil, b.Stale != nil, b.Panels != nil} {
		if set {
			n++
		}
	}
	switch {
	case n != 1:
		return "give exactly one of blocks, lane, stale, panels"
	case b.Panels != nil && (len(b.Panels) < 1 || len(b.Panels) > 200):
		return "panels: 1 to 200 picks"
	case b.Blocks != nil && (len(b.Blocks) < 1 || len(b.Blocks) > 200):
		return "blocks: 1 to 200 ids"
	case b.Stale != nil && !*b.Stale:
		return "stale must be true"
	}
	return ""
}

// MagicRunCreate is POST …/run.
type MagicRunCreate struct {
	Revision int `json:"revision"`
	MagicPick
}

// Validate requires the revision and the pick.
func (b *MagicRunCreate) Validate() string {
	if b.Revision < 1 {
		return "revision is required"
	}
	return b.MagicPick.Validate()
}

// MagicStarted is a run started for a block; MagicSkipped one that could not.
type MagicStarted struct {
	Block string `json:"block"`
	RunID string `json:"run_id"`
}
type MagicSkipped struct {
	Block  string `json:"block"`
	Reason string `json:"reason"`
}

// MagicRunStarted is …/run's 202.
type MagicRunStarted struct {
	Board   MagicBoard     `json:"board"`
	Started []MagicStarted `json:"started"`
	Skipped []MagicSkipped `json:"skipped"`
}

// MagicPlanBlock is one block's estimate.
type MagicPlanBlock struct {
	Block   string       `json:"block"`
	Seconds *float64     `json:"seconds"`
	Source  string       `json:"source"` // yours | pack | unknown
	Host    *string      `json:"host"`
	PeakGB  *float64     `json:"peak_gb"`
	Reason  *string      `json:"reason"`
	Steps   *int         `json:"steps,omitempty"` // API 1.124: Draft, then upscale: the draft and its upscale
	Code    *RunPlanCode `json:"code,omitempty"`  // API 1.138: a Code shot's cost
}

// MagicPlanLane is a lane's total.
type MagicPlanLane struct {
	Lane    string   `json:"lane"`
	Seconds *float64 `json:"seconds"`
	Blocks  int      `json:"blocks"`
	Tokens  int      `json:"tokens,omitempty"` // API 1.138: its Code shots'
}

// MagicPlan is …/plan.
type MagicPlan struct {
	Blocks       []MagicPlanBlock `json:"blocks"`
	Lanes        []MagicPlanLane  `json:"lanes"`
	Seconds      *float64         `json:"seconds"`
	Order        []string         `json:"order"`
	Ask          bool             `json:"ask"`
	AskText      string           `json:"ask_text"`
	LimitMinutes float64          `json:"limit_minutes"`
	Tokens       int              `json:"tokens,omitempty"`       // API 1.138: the Code shots' together
	WritersBusy  int              `json:"writers_busy,omitempty"` // API 1.138: Code shots waiting for a writer
}

// MagicBoardSummary is a board in the list.
type MagicBoardSummary struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Revision  int       `json:"revision"`
	Lanes     int       `json:"lanes"`
	Blocks    int       `json:"blocks"`
	Frames    int       `json:"frames"`
	FPS       int       `json:"fps"`
	UpdatedAt time.Time `json:"updated_at"`
}

// MagicBoardList is GET /magic/boards.
type MagicBoardList struct {
	Boards     []MagicBoardSummary `json:"boards"`
	NextCursor *string             `json:"next_cursor"` // API 1.92
}

// boardName is "" or why name is not a board's or snapshot's name.
func boardName(name *string) string {
	if name != nil && (strings.TrimSpace(*name) == "" || utf8.RuneCountInString(*name) > 80) {
		return "name must be 1-80 characters"
	}
	return ""
}

// MagicBoardCreate is POST /magic/boards.
type MagicBoardCreate struct {
	Name   *string       `json:"name"`
	Target *magic.Target `json:"target"`
	Doc    *magic.Doc    `json:"doc"`
}

// Validate checks the name, and that doc and target are not both given.
func (b *MagicBoardCreate) Validate() string {
	switch {
	case b.Doc != nil && b.Target != nil:
		return "doc and target are not allowed together"
	case b.Target != nil:
		return magic.CheckTarget(*b.Target)
	}
	return boardName(b.Name)
}

// MagicBoardPatch is PATCH /magic/boards/{id}.
type MagicBoardPatch struct {
	Name *string `json:"name"`
}

// Validate requires the name.
func (b *MagicBoardPatch) Validate() string {
	if b.Name == nil {
		return "name is required"
	}
	return boardName(b.Name)
}

// MaxMagicOps is how many ops one /edits call may carry.
const MaxMagicOps = 200

// MagicEdits is POST /magic/boards/{id}/edits.
type MagicEdits struct {
	BaseRevision int        `json:"base_revision"`
	Ops          []magic.Op `json:"ops"`
	DryRun       bool       `json:"dry_run"`
}

// Validate checks the shape of every op (MagicOp); whether it applies is the ops'.
func (b *MagicEdits) Validate() string {
	switch {
	case b.BaseRevision < 1:
		return "base_revision is required"
	case len(b.Ops) == 0:
		return "ops must have 1 to 200 items"
	case len(b.Ops) > MaxMagicOps:
		return fmt.Sprintf("too_many_ops: at most %d ops per call", MaxMagicOps)
	}
	for i, op := range b.Ops {
		if why := magic.Shape(op); why != "" {
			return fmt.Sprintf("ops[%d]: %s", i, why)
		}
	}
	return ""
}

// MagicEditResult is /edits' answer.
type MagicEditResult struct {
	Revision int        `json:"revision"`
	DryRun   bool       `json:"dry_run"`
	Board    MagicBoard `json:"board"`
	Diff     magic.Diff `json:"diff"`
	Warnings []string   `json:"warnings"`
}

// MagicRevision is undo's and redo's body.
type MagicRevision struct {
	Revision int `json:"revision"`
}

// Validate requires the revision.
func (b *MagicRevision) Validate() string {
	if b.Revision < 1 {
		return "revision is required"
	}
	return ""
}

// MagicRestore is POST …/restore.
type MagicRestore struct {
	Revision int `json:"revision"`
	To       int `json:"to"`
}

// Validate requires both revisions.
func (b *MagicRestore) Validate() string {
	if b.Revision < 1 || b.To < 1 {
		return "revision and to are required"
	}
	return ""
}

// MagicRevisionItem is one kept revision.
type MagicRevisionItem struct {
	Revision   int       `json:"revision"`
	By         string    `json:"by"`
	Via        *string   `json:"via"`
	SavedAt    time.Time `json:"saved_at"`
	OpsSummary string    `json:"ops_summary"`
	Blocks     int       `json:"blocks"`
}

// MagicRevisionList is GET …/revisions.
type MagicRevisionList struct {
	Revisions []MagicRevisionItem `json:"revisions"`
}

// MagicSnapshot is one named snapshot.
type MagicSnapshot struct {
	ID       string    `json:"id"`
	Name     string    `json:"name"`
	Revision int       `json:"revision"`
	MadeAt   time.Time `json:"made_at"`
	Blocks   int       `json:"blocks"`
}

// MagicSnapshotList is GET …/snapshots.
type MagicSnapshotList struct {
	Snapshots []MagicSnapshot `json:"snapshots"`
}

// MagicSnapshotCreate is POST …/snapshots.
type MagicSnapshotCreate struct {
	Name     *string `json:"name"`
	Revision *int    `json:"revision"`
}

// Validate checks the name and revision.
func (b *MagicSnapshotCreate) Validate() string {
	if b.Revision != nil && *b.Revision < 1 {
		return "revision must be 1 or more"
	}
	return boardName(b.Name)
}

// MagicSnapshotPatch is PATCH …/snapshots/{id}.
type MagicSnapshotPatch struct {
	Name *string `json:"name"`
}

// Validate requires the name.
func (b *MagicSnapshotPatch) Validate() string {
	if b.Name == nil {
		return "name is required"
	}
	return boardName(b.Name)
}

// MagicSheetLayout is a saved sheet layout (API 1.129); MagicSheetLayoutList is GET /magic/sheet-layouts.
type MagicSheetLayout struct {
	ID     string          `json:"id"`
	Name   string          `json:"name"`
	Kind   string          `json:"kind"`
	Spec   magic.SheetSpec `json:"spec"`
	MadeAt time.Time       `json:"made_at"`
}
type MagicSheetLayoutList struct {
	Layouts []MagicSheetLayout `json:"layouts"`
}

// layoutName is "" or why a saved layout's name is refused.
func layoutName(name *string) string {
	if name == nil || strings.TrimSpace(*name) == "" || utf8.RuneCountInString(*name) > 40 {
		return "name must be 1-40 characters"
	}
	return ""
}

// MagicSheetLayoutCreate is Save as layout (POST /magic/sheet-layouts).
type MagicSheetLayoutCreate struct {
	Name *string          `json:"name"`
	Spec *magic.SheetSpec `json:"spec"`
}

// Validate requires the name and the spec (studio checks the spec).
func (b *MagicSheetLayoutCreate) Validate() string {
	if b.Spec == nil {
		return "spec is required"
	}
	return layoutName(b.Name)
}

// MagicSheetLayoutPatch renames a saved layout.
type MagicSheetLayoutPatch struct {
	Name *string `json:"name"`
}

// Validate requires the name.
func (b *MagicSheetLayoutPatch) Validate() string { return layoutName(b.Name) }

// MagicAgentView is GET …/{id}?view=agent.
type MagicAgentView struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Revision int    `json:"revision"`
	magic.Agent
	Fills map[string][]SlowmoFill `json:"fills,omitempty"` // API 1.168: Slow-mo
}

// MagicVoiceDesign is POST …/assets/{asset_id}/voice/design (API 1.102): design_voice's input as a route's.
type MagicVoiceDesign struct {
	Revision int     `json:"revision"`
	Design   string  `json:"design"`
	Line     string  `json:"line"`
	Language *string `json:"language,omitempty"`
	VoiceID  *string `json:"voice_id,omitempty"`
}

// MagicVoiceSave is POST …/assets/{asset_id}/voice (API 1.102): save_voice's input with the voice-rights OK.
type MagicVoiceSave struct {
	Revision int    `json:"revision"`
	TakeID   string `json:"take_id"`
	Consent  bool   `json:"consent"`
}

// VoiceDesignRun is POST /voices/design (alpha.13 row 11): design_voice's input without a board.
type VoiceDesignRun struct {
	Name      string  `json:"name"`
	Design    string  `json:"design"`
	Line      string  `json:"line"`
	Language  *string `json:"language,omitempty"`
	VoiceID   *string `json:"voice_id,omitempty"`
	SessionID *string `json:"session_id,omitempty"`
}

// VoiceSave is POST /voices/save (alpha.13 row 11): save_voice's input without a board, with the voice-rights OK.
type VoiceSave struct {
	TakeID  string `json:"take_id"`
	Consent bool   `json:"consent"`
}

// Validate requires a name and a uuid session (design and line are design_voice's own checks).
func (b *VoiceDesignRun) Validate() string {
	switch {
	case strings.TrimSpace(b.Name) == "" || len([]rune(strings.TrimSpace(b.Name))) > 80:
		return "name must be 1-80 characters"
	case b.SessionID != nil && !utility.IsUUID(*b.SessionID):
		return "session_id must be a uuid"
	}
	return ""
}

// Validate requires the take.
func (b *VoiceSave) Validate() string {
	if b.TakeID == "" {
		return "take_id: required"
	}
	return ""
}

// Validate requires the revision (design and line are design_voice's own checks).
func (b *MagicVoiceDesign) Validate() string {
	if b.Revision < 1 {
		return "revision: required"
	}
	return ""
}

// Validate requires the revision and the take.
func (b *MagicVoiceSave) Validate() string {
	switch {
	case b.Revision < 1:
		return "revision: required"
	case b.TakeID == "":
		return "take_id: required"
	}
	return ""
}

// MagicCodeEdit is POST …/magic/boards/{id}/blocks/{block}/code-edit (API 1.138): Change… on a Code shot's take.
type MagicCodeEdit struct {
	Take   *string `json:"take"`
	Change string  `json:"change"`
	Plan   bool    `json:"plan"`
}

// Validate checks the change.
func (b *MagicCodeEdit) Validate() string {
	switch {
	case strings.TrimSpace(b.Change) == "" || utf8.RuneCountInString(b.Change) > 2000:
		return "change: 1 to 2000 characters"
	case b.Take != nil && !utility.IsUUID(*b.Take):
		return "take: a take id"
	}
	return ""
}
