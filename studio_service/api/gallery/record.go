package gallery

import (
	"cmp"
	"context"
	"fmt"
	"path"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
)

// Output is a run output the projector stores as a take.
type Output struct {
	OwnerID, SessionID, RunID string
	Index                     int
	Key, Kind                 string
	Width, Height             *int
	Bytes                     int64
	Etag                      *string // md5 hex of the object, when the runner sent it (evt.run.output etag)
	MadeWith                  dto.MadeWith
	CreatedAt                 *time.Time     // when the output was made; nil: now
	BatchID                   *string        // a batch run's: the take's source is pipeline
	Parents                   []string       // the takes of the run's Image values, each once, in input order
	Video                     *dto.Video     // kind video: its metadata and poster
	SourceMap                 *dto.SourceMap // API 1.19: a video made from a media take (one of Parents)
	Audio                     *dto.AudioInfo // API 1.30: an audio output's length and sample rate
	Thumb                     *dto.Poster    // API 1.48: an image's or a video's thumbnail
	Sound                     string         // API 1.79, kind audio: its workflow's class ("" is voice)
	Svg                       *dto.SvgFile   // API 1.153: an SVG image's .svg (Key is its PNG poster)
	Score                     *dto.ScoreFile // API 1.162: a YuE2 song's .abc
	State                     *dto.SideFile  // API 1.170: an ACE Music song's Retake state (.state.zip)
	// API 1.126: a version of its first parent (Upscale, Revoice, Make views, an offered edit): it joins that parent's
	// stack when of the same kind; otherwise its run's first take of its kind's (the takes_stack_new trigger)
	Version bool
}

// contentTypes maps a run output key's extension to its content type.
var contentTypes = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
	".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".wav": "audio/wav", ".mp3": "audio/mpeg"}

// Record stores the take of a run output (source pipeline for a batch run's, else create) in the projector's transaction (as System) and returns its id; the same
// (run, index) again returns the take already stored.
func Record(ctx context.Context, tx pgx.Tx, output Output) (string, error) {
	contentType := contentTypes[strings.ToLower(path.Ext(output.Key))]
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	var sound *string // API 1.79: an audio take's class, voice when its workflow has none
	if output.Kind == "audio" {
		class := cmp.Or(output.Sound, "voice")
		sound = &class
	}
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, width, height, bytes,
		session_id, run_id, output_idx, made_with, ready, created_at, batch_id, etag, video, source_map, audio, thumb, sound,
		svg, score, state) VALUES ($1, $2, $3, CASE WHEN $15::uuid IS NULL THEN 'create' ELSE 'pipeline' END, $4, $5, $6, $7, $8, $9, $10,
		$11, $12, $13, true, coalesce($14, clock_timestamp()), $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)
		ON CONFLICT (run_id, output_idx) DO UPDATE SET run_id = EXCLUDED.run_id RETURNING id::text`,
		utility.NewID(), output.OwnerID, output.Kind, Title(output.MadeWith), output.Key, contentType, output.Width,
		output.Height, output.Bytes, output.SessionID, output.RunID, output.Index, output.MadeWith, output.CreatedAt,
		output.BatchID, output.Etag, output.Video, output.SourceMap, output.Audio, output.Thumb, sound, output.Svg, output.Score, output.State).Scan(&id)
	if err != nil || len(output.Parents) == 0 {
		return id, err
	}
	if slices.Contains(RevoiceWorkflows, output.MadeWith.WorkflowID) { // API 1.122: "<original> · revoiced"
		if _, err := tx.Exec(ctx, `UPDATE takes SET title = left(p.title, 189) || ' · revoiced' FROM takes p
			WHERE takes.id = $1 AND p.id = $2 AND p.title <> ''`, id, output.Parents[0]); err != nil {
			return id, err
		}
	}
	if slices.Contains(UpscaleWorkflows, output.MadeWith.WorkflowID) && output.Width != nil && output.Height != nil {
		// API 1.124: "<original> · 1280×736"
		if _, err := tx.Exec(ctx, `UPDATE takes SET title = left(p.title, 180) || ' · ' || $3 FROM takes p
			WHERE takes.id = $1 AND p.id = $2 AND p.title <> ''`, id, output.Parents[0],
			fmt.Sprintf("%d×%d", *output.Width, *output.Height)); err != nil {
			return id, err
		}
	}
	if a := output.Audio; a != nil && a.Stem != nil { // API 1.150: "<original> · Vocals" (README, Stems)
		if _, err := tx.Exec(ctx, `UPDATE takes SET title = CASE WHEN p.title <> '' THEN left(p.title, 180) || ' · ' ELSE '' END
			|| $3 FROM takes p WHERE takes.id = $1 AND p.id = $2`, id, output.Parents[0],
			strings.ToUpper((*a.Stem)[:1])+(*a.Stem)[1:]); err != nil {
			return id, err
		}
	}
	if _, err = tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx)
		SELECT $1, parent, $2, idx - 1 FROM unnest($3::uuid[]) WITH ORDINALITY AS u(parent, idx)
		ON CONFLICT DO NOTHING`, id, output.OwnerID, output.Parents); err != nil || !output.Version {
		return id, err
	}
	_, err = tx.Exec(ctx, `UPDATE takes c SET stack_id = p.stack_id FROM takes p
		WHERE c.id = $1 AND p.id = $2 AND p.owner_id = c.owner_id AND p.kind = c.kind`, id, output.Parents[0])
	return id, err
}

// RevoiceWorkflows make a revoiced take (API 1.122, contracts/README.md Revoice): titled after the take it changed.
var RevoiceWorkflows = []string{"revoice", "revoice-audio", "echo-revoice", "echo-revoice-audio"}

// SplitWorkflows make stems (API 1.150, contracts/README.md Stems), in order of preference per model: each output a
// stem titled after the take it was split from.
var SplitWorkflows = []string{"split", "split-6", "echo-split", "echo-split-6"}

// UpscaleWorkflows make an upscaled take (API 1.124, contracts/README.md Upscale): titled
// after the take it upscaled with its new size.
var UpscaleWorkflows = []string{"upscale", "realesrgan-upscale", "pipersr-upscale", "echo-upscale"} // API 1.171: Real-ESRGAN, PiperSR

// FillWorkflows make Slow-mo fill versions (API 1.168, contracts/README.md Slow-mo), in order of preference: the vfi
// pack's, else the fake's.
var FillWorkflows = []string{"fill", "echo-fill"}

// fillModels are the vfi variants by model (the fake carries the model as its stage's `model` param).
var fillModels = map[string]string{"rife-4-25": "rife", "gimm-r": "gimm"}

// FillVariants are the vfi variant of each model.
var FillVariants = map[string]string{"rife": "rife-4-25", "gimm": "gimm-r"}

// FillOf is a fill run's original and key from its workflow and inputs (a take's made_with, a run's inputs); ok false
// for any other run.
func FillOf(workflowID string, inputs map[string]any) (string, dto.FillKey, bool) {
	src, _ := inputs["fill.source"].(map[string]any)
	if !slices.Contains(FillWorkflows, workflowID) || src == nil {
		return "", dto.FillKey{}, false
	}
	num := func(v any) float64 { f, _ := v.(float64); return f }
	model, _ := inputs["fill.model"].(string)
	if v, ok := inputs["model.variant"].(string); ok {
		model = fillModels[v]
	}
	id, _ := src["take_id"].(string)
	return id, dto.FillKey{Model: cmp.Or(model, "rife"), In: num(src["in"]), Out: num(src["out"]),
		Frames: int(num(inputs["fill.frames"])), FPS: num(inputs["fill.fps"])}, id != ""
}

// Title is a run output's first title: the prompt's first line (at most 80 characters), else the workflow's title. A
// longer line is cut at a word with "…" (alpha.2 item 21); when that would keep under 40 characters (a long word),
// it is cut mid-word at 79.
func Title(madeWith dto.MadeWith) string {
	line := ""
	if madeWith.Prompt != nil {
		line, _, _ = strings.Cut(strings.TrimSpace(*madeWith.Prompt), "\n")
		line = strings.TrimSpace(line)
	}
	if utf8.RuneCountInString(line) > 80 {
		cut := string([]rune(line)[:80]) // the 80th rune, when a space, means the word before it is whole
		// at a word, unless that word starts too early (a long word would leave almost nothing): then mid-word
		if i := strings.LastIndexByte(cut, ' '); i > 0 && utf8.RuneCountInString(cut[:i]) >= 40 {
			cut = cut[:i]
		} else {
			cut = string([]rune(cut)[:79])
		}
		line = strings.TrimRight(strings.TrimSpace(cut), ",;:.-–—") + "…"
	}
	if line == "" {
		return madeWith.WorkflowTitle
	}
	return line
}
