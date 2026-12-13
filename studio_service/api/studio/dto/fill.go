package dto

import (
	"slices"

	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
)

// Slow-mo (API 1.168, contracts/README.md "Slow-mo"; plan 79).

// FillRequest is POST /takes/{id}/fill.
type FillRequest struct {
	Model      *string `json:"model"`
	In         float64 `json:"in"`
	Out        float64 `json:"out"`
	Frames     int     `json:"frames"`
	FPS        float64 `json:"fps"`
	Plan       bool    `json:"plan"`
	TimelineID *string `json:"timeline_id"`
	BoardID    *string `json:"board_id"`
}

// Validate checks the shape (the span against the take is the route's).
func (b *FillRequest) Validate() string {
	switch {
	case b.Model != nil && !slices.Contains([]string{"rife", "gimm"}, *b.Model):
		return "model must be rife or gimm"
	case b.Model == nil && !b.Plan:
		return "model is required"
	case b.In < 0 || b.Out <= b.In:
		return "in must be before out"
	case b.Frames < 2 || b.Frames > 9600:
		return "frames must be 2-9600"
	case b.FPS <= 0 || b.FPS > 120:
		return "fps must be over 0 and at most 120"
	case b.TimelineID != nil && b.BoardID != nil:
		return "timeline_id or board_id, not both"
	}
	return ""
}

// FillCost is one model's estimate.
type FillCost struct {
	Model   string  `json:"model"`
	Seconds float64 `json:"seconds"`
	PeakGB  float64 `json:"peak_gb"`
	Present bool    `json:"present"`
	Reason  *string `json:"reason"`
}

// FillPlan is the fill route's plan: true answer.
type FillPlan struct {
	Frames int        `json:"frames"`
	Models []FillCost `json:"models"`
}

// FillsDeleted is Delete unused's answer.
type FillsDeleted struct {
	Deleted int   `json:"deleted"`
	Bytes   int64 `json:"bytes"`
}

// SlowmoFill is one fill version of a clip's or block's take, or the run making one for it.
type SlowmoFill struct {
	TakeID   *string  `json:"take_id"`
	RunID    *string  `json:"run_id"`
	Model    string   `json:"model"`
	Rate     float64  `json:"rate"`
	In       float64  `json:"in"`
	Out      float64  `json:"out"`
	Frames   int      `json:"frames"`
	FPS      float64  `json:"fps"`
	State    string   `json:"state"`
	Progress *float64 `json:"progress"`
	Error    *string  `json:"error"`
	Current  bool     `json:"current"`
	Used     bool     `json:"used"`
	Uses     int      `json:"uses"` // clips and blocks of the caller playing it, in any sequence or board
	Bytes    int64    `json:"bytes"`
}

// Key is its key.
func (f SlowmoFill) Key() gallerydto.FillKey {
	return gallerydto.FillKey{Model: f.Model, In: f.In, Out: f.Out, Frames: f.Frames, FPS: f.FPS}
}
