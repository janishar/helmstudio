package dto

// Revoice (API 1.122, contracts/README.md "Revoice"): a take's scan (its speakers) and the revoice request.

// SpeakerScanRequest is POST /takes/{id}/speakers.
type SpeakerScanRequest struct {
	Separator   *string `json:"separator"`
	MaxSpeakers *int    `json:"max_speakers"`
}

// Validate checks the separator and the hint.
func (b *SpeakerScanRequest) Validate() string {
	if b.Separator != nil && *b.Separator != "htdemucs" {
		return "separator must be htdemucs"
	}
	if b.MaxSpeakers != nil && (*b.MaxSpeakers < 0 || *b.MaxSpeakers > 8) {
		return "max_speakers must be 0-8"
	}
	return ""
}

// TimeSpan is seconds on a take.
type TimeSpan struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

// ScanSpeaker is one speaker of a scan.
type ScanSpeaker struct {
	ID      string        `json:"id"`
	Label   string        `json:"label"`
	Spans   []TimeSpan    `json:"spans"`
	Seconds float64       `json:"seconds"`
	Guess   *SpeakerGuess `json:"guess,omitempty"` // API 1.123
}

// SpeakerGuess is a tied dialogue's speaker matched to a scan's (API 1.123).
type SpeakerGuess struct {
	Asset   string  `json:"asset"`
	Name    string  `json:"name"`
	VoiceID *string `json:"voice_id"`
}

// MagicRevoice is POST …/magic/boards/{id}/blocks/{block}/revoice (API 1.123).
type MagicRevoice struct {
	Revision int `json:"revision"`
	RevoiceRequest
}

// Validate checks the revision and the request.
func (b *MagicRevoice) Validate() string {
	if b.Revision < 1 {
		return "revision must be a whole number >= 1"
	}
	return b.RevoiceRequest.Validate()
}

// ScanStems are a ready scan's two stems, signed.
type ScanStems struct {
	DialogueURL   string `json:"dialogue_url"`
	BackgroundURL string `json:"background_url"`
}

// SpeakerScan is GET /takes/{id}/speakers (and the POST's 202).
type SpeakerScan struct {
	State        string        `json:"state"`
	TakeID       string        `json:"take_id"`
	Separator    string        `json:"separator"`
	MaxSpeakers  int           `json:"max_speakers"`
	RunID        *string       `json:"run_id"`
	DurationS    *float64      `json:"duration_s,omitempty"`
	Speakers     []ScanSpeaker `json:"speakers"`
	Others       []TimeSpan    `json:"others"`
	Overlaps     []TimeSpan    `json:"overlaps"`
	BackgroundDB *float64      `json:"background_db,omitempty"`
	DialogueDB   *float64      `json:"dialogue_db,omitempty"`
	Stems        *ScanStems    `json:"stems,omitempty"`
	Error        string        `json:"error,omitempty"`
}

// RevoiceTarget is a speaker's new voice: exactly one of a voice, a take's part, or keep.
type RevoiceTarget struct {
	VoiceID *string  `json:"voice_id,omitempty"`
	TakeID  *string  `json:"take_id,omitempty"`
	In      *float64 `json:"in,omitempty"`
	Out     *float64 `json:"out,omitempty"`
	Keep    *bool    `json:"keep,omitempty"`
}

// RevoiceSpeaker is one speaker's pick.
type RevoiceSpeaker struct {
	ID     string        `json:"id"`
	Target RevoiceTarget `json:"target"`
	Spans  []TimeSpan    `json:"spans,omitempty"`
}

// RevoiceOther is another sound given to a speaker.
type RevoiceOther struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	To    string  `json:"to"`
}

// RevoiceRequest is POST /takes/{id}/revoice.
type RevoiceRequest struct {
	Speakers     []RevoiceSpeaker `json:"speakers"`
	Others       []RevoiceOther   `json:"others,omitempty"`
	BackgroundDB *float64         `json:"background_db,omitempty"`
	Separator    *string          `json:"separator,omitempty"`
	Converter    *string          `json:"converter,omitempty"`
	Consent      bool             `json:"consent,omitempty"`
}

// Validate checks the request's shape (the scan's own checks are the service's).
func (b *RevoiceRequest) Validate() string {
	switch {
	case len(b.Speakers) < 1 || len(b.Speakers) > 8:
		return "speakers must be 1-8"
	case len(b.Others) > 64:
		return "at most 64 spans"
	case b.BackgroundDB != nil && (*b.BackgroundDB < -24 || *b.BackgroundDB > 6):
		return "background_db must be -24 to 6"
	case b.Separator != nil && *b.Separator != "htdemucs":
		return "separator must be htdemucs"
	case b.Converter != nil && *b.Converter != "seedvc":
		return "converter must be seedvc"
	}
	for _, sp := range b.Speakers {
		n := 0
		for _, set := range []bool{sp.Target.VoiceID != nil, sp.Target.TakeID != nil, sp.Target.Keep != nil} {
			if set {
				n++
			}
		}
		switch {
		case n != 1:
			return "speaker " + sp.ID + ": target must be one of voice_id, take_id or keep"
		case sp.Target.Keep != nil && !*sp.Target.Keep:
			return "speaker " + sp.ID + ": keep must be true"
		case len(sp.Spans) > 64:
			return "at most 64 spans"
		}
	}
	return ""
}
