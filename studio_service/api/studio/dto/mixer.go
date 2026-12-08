package dto

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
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
	CanUndo   bool               `json:"can_undo"`
	CanRedo   bool               `json:"can_redo"`
	CreatedAt time.Time          `json:"created_at"`
	UpdatedAt time.Time          `json:"updated_at"`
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

// Validate checks the mode, and lufs (master only) and name (send only).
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
	case b.Name != nil && b.Mode != "send":
		return "name is for a send"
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
