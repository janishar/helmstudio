package dto

import (
	"encoding/json"
	"slices"
)

// Upscale (API 1.124, contracts/README.md "Upscale"): a video take made bigger with SeedVR2.

// UpscaleModels are UpscaleModel's values (API 1.170, plan 82: Fast, Sharp and Natural after SeedVR2's 3B and 7B).
var UpscaleModels = []string{"3b", "7b", "anime", "general", "natural"}

// UpscaleSize is 720p, 1080p, 2x or {width, height}.
type UpscaleSize struct {
	Named         string
	Width, Height int
}

func (z *UpscaleSize) UnmarshalJSON(raw []byte) error {
	if err := json.Unmarshal(raw, &z.Named); err == nil {
		return nil
	}
	var wh struct {
		Width  *int `json:"width"`
		Height *int `json:"height"`
	}
	if err := json.Unmarshal(raw, &wh); err != nil || wh.Width == nil || wh.Height == nil {
		return errSize
	}
	z.Width, z.Height = *wh.Width, *wh.Height
	return nil
}

func (z UpscaleSize) MarshalJSON() ([]byte, error) {
	if z.Named != "" {
		return json.Marshal(z.Named)
	}
	return json.Marshal(map[string]int{"width": z.Width, "height": z.Height})
}

type sizeError struct{}

func (sizeError) Error() string { return "size must be canvas, 720p, 1080p, 2x or {width, height}" }

var errSize = sizeError{}

// UpscaleRequest is POST /takes/{id}/upscale.
type UpscaleRequest struct {
	Size     *UpscaleSize     `json:"size"`
	Model    *string          `json:"model"`
	Tiles    *string          `json:"tiles"`
	Plan     bool             `json:"plan"`
	Timeline *UpscaleTimeline `json:"timeline"` // API 1.124 (phase 3): canvas the sequence's
}

// UpscaleTimeline is a Timeline clip's upscale: its sequence (API 1.124, phase 3).
type UpscaleTimeline struct {
	TimelineID string `json:"timeline_id"`
}

// Validate checks the shape (sizes against the take are the plan's).
func (b *UpscaleRequest) Validate() string {
	switch {
	case b.Size == nil:
		return "size is required"
	case b.Size.Named != "" && !slices.Contains([]string{"canvas", "720p", "1080p", "2x"}, b.Size.Named):
		return "size must be canvas, 720p, 1080p, 2x or {width, height}"
	case b.Size.Named == "" && (b.Size.Width < 16 || b.Size.Width > 4096 || b.Size.Height < 16 ||
		b.Size.Height > 4096 || b.Size.Width%8 != 0 || b.Size.Height%8 != 0):
		return "width and height must be 16-4096, multiples of 8" // API 1.170: 3b and 7b refused past 2048 by the plan
	case b.Model != nil && !slices.Contains(UpscaleModels, *b.Model):
		return "model must be 3b, 7b, anime, general or natural"
	case b.Tiles != nil && !slices.Contains([]string{"auto", "on", "off"}, *b.Tiles):
		return "tiles must be auto, on or off"
	}
	return ""
}

// MagicUpscale is POST …/magic/boards/{id}/blocks/{block}/upscale (API 1.124): UpscaleRequest with the board's
// revision; size absent is canvas.
type MagicUpscale struct {
	Revision int          `json:"revision"`
	Size     *UpscaleSize `json:"size"`
	Model    *string      `json:"model"`
	Tiles    *string      `json:"tiles"`
	Plan     bool         `json:"plan"`
}

// Validate checks the revision and the request.
func (b *MagicUpscale) Validate() string {
	if b.Revision < 1 {
		return "revision must be a whole number >= 1"
	}
	return b.Request().Validate()
}

// Request is the take route's body (size canvas when absent).
func (b *MagicUpscale) Request() *UpscaleRequest {
	size := b.Size
	if size == nil {
		size = &UpscaleSize{Named: "canvas"}
	}
	return &UpscaleRequest{Size: size, Model: b.Model, Tiles: b.Tiles, Plan: b.Plan}
}

// UpscaleCost is one model's estimate at the plan's size.
type UpscaleCost struct {
	Model   string  `json:"model"`
	Seconds float64 `json:"seconds"`
	PeakGB  float64 `json:"peak_gb"`
	Tiles   string  `json:"tiles"`
	Present bool    `json:"present"`
}

// UpscaleNamed is one named size for the take.
type UpscaleNamed struct {
	Size   string  `json:"size"`
	Width  int     `json:"width"`
	Height int     `json:"height"`
	Reason *string `json:"reason"`
}

// UpscaleAfter is the open run an upscale would wait for.
type UpscaleAfter struct {
	RunID string `json:"run_id"`
	Title string `json:"title"`
}

// UpscalePlan is the route's answer with plan: true.
type UpscalePlan struct {
	Width    int            `json:"width"`
	Height   int            `json:"height"`
	Model    string         `json:"model"`
	Tiles    string         `json:"tiles"`
	Seconds  float64        `json:"seconds"`
	PeakGB   float64        `json:"peak_gb"`
	BudgetGB *float64       `json:"budget_gb"`
	Host     *string        `json:"host"`
	Fits     bool           `json:"fits"`
	Ask      bool           `json:"ask"`
	Reason   *string        `json:"reason"`
	After    *UpscaleAfter  `json:"after"`
	Frames   int            `json:"frames"`
	Chunks   int            `json:"chunks"`
	Sizes    []UpscaleNamed `json:"sizes"`
	Models   []UpscaleCost  `json:"models"`
}
