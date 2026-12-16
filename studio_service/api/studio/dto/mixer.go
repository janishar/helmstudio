package dto

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/helmstudio/helmgo/utility"

	gallery "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/mixer"
)

// Mixes (contracts/openapi.yaml Mix*, API 1.148; plan 64 phase 2). Undo and redo take MagicRevision, restore
// MagicRestore: the same bodies.

// Mix is one mix at its current revision.
type Mix struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Revision  int                `json:"revision"`
	Doc       mixer.Doc          `json:"doc"`
	DurationS float64            `json:"duration_s"`
	Takes     map[string]MixTake `json:"takes"`
	// API 1.155 (plan 66): a clip take's versions (oldest first; only with more than itself) and the regenerates
	// running or failed
	Versions map[string][]string `json:"versions,omitempty"`
	Regens   []MixRegen          `json:"regens"`
	// API 1.174: one per distinct stretch its clips want, in clip order (always sent)
	Stretches []MixStretchState `json:"stretches"`
	CanUndo   bool              `json:"can_undo"`
	CanRedo   bool              `json:"can_redo"`
	CreatedAt time.Time         `json:"created_at"`
	UpdatedAt time.Time         `json:"updated_at"`
}

// MixRegenerate is POST /mixer/mixes/{id}/regenerate (API 1.155, plan 66).
type MixRegenerate struct {
	BaseRevision int      `json:"base_revision"`
	Clips        []string `json:"clips"`
	Mode         string   `json:"mode"`
	From         *float64 `json:"from"`
	To           *float64 `json:"to"`
	Text         *string  `json:"text"`
	Keep         *float64 `json:"keep"`
	Via          *string  `json:"via"`
	Variant      *string  `json:"variant"`
	Takes        *int     `json:"takes"`
	Track        *string  `json:"track"` // API 1.156: new_part's part (Lego)
	Plan         *string  `json:"plan"`  // API 1.162: YuE2 Cover's plan (melody, full)
}

// RegenModes, RegenVias, RegenVariants and LegoTracks are MixRegenerate's values.
var (
	RegenModes    = []string{"repaint", "cover", "new_take", "new_part"}
	RegenVias     = []string{"song", "stem", "lego"}
	RegenVariants = []string{"turbo-2b", "xl-turbo", "xl-sft", "base-2b", "xl-base", "yue2"} // yue2: API 1.162
	LegoTracks    = []string{"vocals", "backing_vocals", "drums", "bass", "guitar", "keyboard", "percussion", "strings",
		"synth", "fx", "brass", "woodwinds"}
)

// Validate checks the shape (the rules that need the mix are the service's).
func (b *MixRegenerate) Validate() string {
	switch {
	case b.BaseRevision < 1:
		return "base_revision is required"
	case len(b.Clips) == 0 || len(b.Clips) > mixer.MaxTracks:
		return "clips must have 1 to 16 items"
	case !slices.Contains(RegenModes, b.Mode):
		return "mode is repaint, cover, new_take or new_part"
	case b.Mode == "new_part" && b.Track == nil:
		return "Name the part"
	case b.Track != nil && b.Mode != "new_part":
		return "track is for new_part"
	case b.Track != nil && !slices.Contains(LegoTracks, *b.Track):
		return "track is one of ACE-Step's twelve parts"
	case (b.From == nil) != (b.To == nil):
		return "from and to go together"
	case b.Keep != nil && (*b.Keep < 0 || *b.Keep > 1):
		return "keep is 0 to 1"
	case b.Keep != nil && b.Mode != "cover":
		return "keep is for a cover"
	case b.Via != nil && !slices.Contains(RegenVias, *b.Via):
		return "via is song, stem or lego"
	case b.Variant != nil && !slices.Contains(RegenVariants, *b.Variant):
		return "variant is turbo-2b, xl-turbo, xl-sft, base-2b, xl-base or yue2"
	case b.Variant != nil && strings.HasSuffix(*b.Variant, "base") && b.Mode != "new_part" && (b.Via == nil || *b.Via != "lego"):
		return "variant is turbo-2b, xl-turbo or xl-sft"
	case b.Takes != nil && *b.Takes != 1 && *b.Takes != 2:
		return "takes is 1 or 2"
	case b.Text != nil && len([]rune(*b.Text)) > 2000:
		return "text is at most 2000 characters"
	case b.Plan != nil && *b.Plan != "melody" && *b.Plan != "full":
		return "plan is melody or full"
	}
	for i, c := range b.Clips {
		if slices.Contains(b.Clips[:i], c) {
			return "clips are clip ids, each once"
		}
	}
	return ""
}

// MixRegen is one regenerate as it goes (API 1.155).
type MixRegen struct {
	ID        string    `json:"id"`
	State     string    `json:"state"` // running | failed
	Step      string    `json:"step"`  // repaint | split | place
	Progress  float64   `json:"progress"`
	Mode      string    `json:"mode"`
	Via       string    `json:"via"`
	Clips     []string  `json:"clips"`
	Track     *string   `json:"track,omitempty"` // API 1.156: the part Lego makes
	From      *float64  `json:"from"`
	To        *float64  `json:"to"`
	RunIDs    []string  `json:"run_ids"`
	EstimateS float64   `json:"estimate_s"`
	Error     *string   `json:"error,omitempty"`
	CreatedAt time.Time `json:"created_at"`
	Model     string    `json:"-"` // the model it runs (the Assistant's card): an ACE-Step variant or yue2
}

// MixStretchState is one stretch version a clip of the mix wants, as it goes (API 1.174).
type MixStretchState struct {
	TakeID    string  `json:"take_id"`
	Ratio     float64 `json:"ratio"`
	Semitones float64 `json:"semitones"`
	Formants  bool    `json:"formants"`
	State     string  `json:"state"` // running | ready | failed
	Progress  float64 `json:"progress"`
	VersionID *string `json:"version_id,omitempty"`
	JobID     *string `json:"job_id,omitempty"`
	Error     *string `json:"error,omitempty"`
}

// MixStretchStart is POST /mixer/mixes/{id}/stretch (API 1.174).
type MixStretchStart struct {
	Clip string `json:"clip"`
}

// Validate requires the clip.
func (b *MixStretchStart) Validate() string {
	if b.Clip == "" {
		return "clip is required"
	}
	return ""
}

// MixTake is a take the document names, as the mixer reads it.
type MixTake struct {
	ID        string                 `json:"id"`
	Title     string                 `json:"title"`
	URL       string                 `json:"url"`
	Sound     *string                `json:"sound,omitempty"`
	DurationS float64                `json:"duration_s"`
	Sections  []gallery.AudioSection `json:"sections,omitempty"`
	Stem      *string                `json:"stem,omitempty"`    // API 1.150: a stem's part
	StemOf    *string                `json:"stem_of,omitempty"` // and its source take (the page groups by it)
}

// StemSplit is POST /takes/{id}/stems (API 1.150, contracts/README.md Stems): htdemucs (absent) or bs-roformer-sw.
type StemSplit struct {
	Model *string `json:"model"`
}

// Score is GET /takes/{id}/score (API 1.162, contracts/README.md YuE2 songs): a take's ABC as the editor reads it.
type Score struct {
	ABC      string         `json:"abc"`
	Plan     string         `json:"plan"`
	Sections []ScoreSection `json:"sections"`
	Tempo    *int           `json:"tempo"`
}

// ScoreSection is a section marker of a score and its first line (from 1).
type ScoreSection struct {
	Name string `json:"name"`
	Line int    `json:"line"`
}

// ScoreRender is POST /takes/{id}/score: an edited score to render (blank and oversize are the service's 422s).
type ScoreRender struct {
	ABC  string  `json:"abc"`
	Plan *string `json:"plan"`
	Seed *int64  `json:"seed"` // API 1.170: an ACE Music take's render seed (-1 a new one; absent: the take's own)
}

// Validate: plan full or melody; seed -1 to 2^32-1.
func (b *ScoreRender) Validate() string {
	if b.Plan != nil && *b.Plan != "full" && *b.Plan != "melody" {
		return "plan: full or melody"
	}
	if b.Seed != nil && (*b.Seed < -1 || *b.Seed > 4294967295) {
		return "seed: -1 to 4294967295"
	}
	return ""
}

// MixSummary is a mix in the list.
type MixSummary struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Revision  int       `json:"revision"`
	Tracks    int       `json:"tracks"`
	Clips     int       `json:"clips"`
	DurationS float64   `json:"duration_s"`
	UpdatedAt time.Time `json:"updated_at"`
}

// MixList is GET /mixer/mixes.
type MixList struct {
	Mixes      []MixSummary `json:"mixes"`
	NextCursor *string      `json:"next_cursor"`
}

// MixCreate is POST /mixer/mixes.
type MixCreate struct {
	Name  *string    `json:"name"`
	Takes []string   `json:"takes"`
	Doc   *mixer.Doc `json:"doc"`
}

// Validate checks the name, the takes (1-16 UUIDs, each once) and that doc and takes are not both given.
func (b *MixCreate) Validate() string {
	switch {
	case b.Doc != nil && b.Takes != nil:
		return "doc and takes are not allowed together"
	case b.Takes != nil && (len(b.Takes) == 0 || len(b.Takes) > mixer.MaxTracks):
		return "takes must have 1 to 16 items"
	}
	for i, t := range b.Takes {
		if !utility.IsUUID(t) || slices.Contains(b.Takes[:i], t) {
			return "takes are take ids, each once"
		}
	}
	return boardName(b.Name)
}

// MixPatch is PATCH /mixer/mixes/{id}.
type MixPatch struct {
	Name *string `json:"name"`
}

// Validate requires the name.
func (b *MixPatch) Validate() string {
	if b.Name == nil {
		return "name is required"
	}
	return boardName(b.Name)
}

// MixRender is POST /mixer/mixes/{id}/render (API 1.149).
type MixRender struct {
	Revision int      `json:"revision"`
	Mode     string   `json:"mode"`
	LUFS     *float64 `json:"lufs"`
	Name     *string  `json:"name"`
	// NoTarget is lufs given as null (alpha.13 row 7): a master with no loudness step, as mixed.
	NoTarget bool `json:"-"`
}

// UnmarshalJSON decodes the body strictly, telling lufs null (NoTarget) from lufs absent.
func (b *MixRender) UnmarshalJSON(data []byte) error {
	type plain MixRender
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	if err := dec.Decode((*plain)(b)); err != nil {
		return err
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(data, &keys); err != nil {
		return err
	}
	raw, ok := keys["lufs"]
	b.NoTarget = ok && string(bytes.TrimSpace(raw)) == "null"
	return nil
}

// Validate checks the mode, and lufs (master only) and name (not stems; API 1.163: a mix's or master's take title).
func (b *MixRender) Validate() string {
	switch {
	case b.Revision < 1:
		return "revision is required"
	case !slices.Contains(mixer.RenderModes, b.Mode):
		return "mode is mix, master, stems, send or takes"
	case (b.LUFS != nil || b.NoTarget) && b.Mode != "master":
		return "lufs is for a master"
	case b.LUFS != nil && !slices.Contains(mixer.LUFS, *b.LUFS):
		return "lufs is -14, -16 or -9"
	case b.Name != nil && b.Mode == "stems":
		return "name is not for stems"
	}
	return boardName(b.Name)
}

// MixEdits is POST /mixer/mixes/{id}/edits.
type MixEdits struct {
	BaseRevision int        `json:"base_revision"`
	Ops          []mixer.Op `json:"ops"`
	DryRun       bool       `json:"dry_run"`
}

// Validate checks the shape of every op (MixOp); whether it applies is the ops'.
func (b *MixEdits) Validate() string {
	switch {
	case b.BaseRevision < 1:
		return "base_revision is required"
	case len(b.Ops) == 0:
		return "ops must have 1 to 200 items"
	case len(b.Ops) > MaxMagicOps:
		return fmt.Sprintf("too_many_ops: at most %d ops per call", MaxMagicOps)
	}
	for i, op := range b.Ops {
		if why := mixer.Shape(op); why != "" {
			return fmt.Sprintf("ops[%d]: %s", i, why)
		}
	}
	return ""
}

// MixEditResult is /edits' answer.
type MixEditResult struct {
	Revision int        `json:"revision"`
	DryRun   bool       `json:"dry_run"`
	Mix      Mix        `json:"mix"`
	Diff     mixer.Diff `json:"diff"`
	Summary  string     `json:"summary"`
	Warnings []string   `json:"warnings"`
}

// MixRevisionItem is one kept revision.
type MixRevisionItem struct {
	Revision   int       `json:"revision"`
	By         string    `json:"by"`
	Via        *string   `json:"via"`
	SavedAt    time.Time `json:"saved_at"`
	OpsSummary string    `json:"ops_summary"`
	Tracks     int       `json:"tracks"`
}

// MixRevisionList is GET …/revisions.
type MixRevisionList struct {
	Revisions []MixRevisionItem `json:"revisions"`
}
