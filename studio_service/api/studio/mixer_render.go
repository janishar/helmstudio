package studio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
)

// The Mixer's render (contracts/README.md "Mixer: render", API 1.149; plan 64 phase 5): a mix revision rendered by
// the graphs api/mixer builds, as a media job of kind mix; its mix or master is an audio take, its stems a ZIP, its
// send stem takes and a new sequence. And the mix at a time (mix_frame).

// mediaMix is cmd.media.job's mix (API 1.149).
type mediaMix struct {
	MixID    string `json:"mix_id"`
	Revision int    `json:"revision"`
	Mode     string `json:"mode"`
	mixer.Render
}

// stemResult is one of a send's WAVs (evt.media.status result.stems).
type stemResult struct {
	Index   int     `json:"index"`
	Key     string  `json:"key"`
	Bytes   int64   `json:"bytes"`
	Etag    *string `json:"etag"`
	Seconds float64 `json:"seconds"`
}

// mixPrefix is a mix job's output_prefix.
func mixPrefix(job mediaRow) string {
	return common.OwnerPrefix(job.OwnerID) + "mixes/" + job.ID + "/"
}

// mediaDTO is a job as answered: a mix's stems with their ZIP signed once made; a send's or takes' stem takes; from
// API 1.171 a downloaded export's file.
func (s *Service) mediaDTO(r mediaRow) dto.MediaJob {
	out := r.dto()
	if r.Kind == "mix" && r.Status == "succeeded" && (deref(r.Mode) == "send" || deref(r.Mode) == "takes") {
		out.TakeIDs = r.TakeIDs
	}
	if r.Kind == "mix" && deref(r.Mode) == "stems" && r.Status == "succeeded" && s.signer != nil {
		url := s.signer.Sign(mixPrefix(r) + "stems.zip")
		out.URL = &url
	}
	// API 1.171 Save to download: the export's file while its deleted take keeps it (gallery.Grace)
	if r.Kind == "export" && deref(r.Save) == "download" && r.Status == "succeeded" && r.FinishedAt != nil && s.signer != nil {
		if until := r.FinishedAt.Add(gallery.Grace); time.Now().Before(until) {
			file, _, _ := exportFile(r)
			url := s.signer.SignUntil(exportPrefix(r)+file, until)
			out.URL = &url
		}
	}
	return out
}

// stemName is the n-th stem's file name (without .wav): "<n> <track>", each of / \ : * ? " < > | and control
// characters as "-".
func stemName(n int, track string) string {
	name := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || strings.ContainsRune(`/\:*?"<>|`, r) {
			return '-'
		}
		return r
	}, strings.TrimSpace(track))
	return strconv.Itoa(n) + " " + name
}

// RenderMix answers POST /mixer/mixes/{id}/render: the current revision's render as a mix job (202).
func (s *Service) RenderMix(ctx context.Context, caller common.Caller, id string, body *dto.MixRender) (dto.MediaJob, error) {
	var out mediaRow
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, false)
		if err != nil {
			return err
		}
		if body.Revision != row.Revision {
			return staleMix(row)
		}
		doc := row.doc()
		// the takes it reads: the rendered tracks' clips, then a master's reference; each once, in that order
		// API 1.174: and the key sources it builds; a stretched clip reads its ready stretch version (else 409)
		reads := doc.Reads(body.Mode)
		versions, err := stretchRefusal(ctx, tx, doc, reads)
		if err != nil {
			return err
		}
		var takes []string
		for _, i := range reads {
			for _, c := range doc.Tracks[i].Clips {
				take := c.TakeID
				if c.Stretch != nil {
					take = versions[c.ID]
				}
				if !slices.Contains(takes, take) {
					takes = append(takes, take)
				}
			}
		}
		if ref := doc.Master.Reference; body.Mode == "master" && ref != nil && ref.Match && !slices.Contains(takes, ref.TakeID) {
			takes = append(takes, ref.TakeID)
		}
		_, rows, err := loadTakes(ctx, tx, caller.ID, takes)
		if err != nil {
			return err
		}
		index := map[string]int{}
		inputs := make([]timeline.MediaInput, 0, len(takes))
		for i, t := range takes {
			index[t] = i
			if rows[t].Kind != "audio" {
				if ref := doc.Master.Reference; ref != nil && ref.TakeID == t && i == len(takes)-1 && body.Mode == "master" {
					return network.NewUnprocessableError("The reference take is gone.", nil)
				}
				return network.NewUnprocessableError("A take this mix plays is gone or not ready.", nil)
			}
			inputs = append(inputs, timeline.MediaInput{Key: rows[t].Key, Kind: "audio"})
		}
		render, err := mixer.BuildRender(doc, mixer.RenderOptions{Mode: body.Mode, LUFS: body.LUFS, NoTarget: body.NoTarget, Inputs: index,
			Versions: versions})
		if err != nil {
			return network.NewUnprocessableError(err.Error(), nil)
		}
		if body.Mode == "send" && len(render.Outputs) > timeline.MaxAudioTracks {
			return network.NewUnprocessableError(fmt.Sprintf("A sequence has at most %d audio tracks; this mix sends %d.",
				timeline.MaxAudioTracks, len(render.Outputs)), nil)
		}
		if body.Mode == "stems" || body.Mode == "send" || body.Mode == "takes" {
			for n, st := range doc.Stems() { // API 1.158: an ungrouped track's or a top-level group's
				render.Outputs[n].Name = stemName(n+1, st.Name)
			}
		}
		env, live := s.mediaEnv(nil)
		if !live {
			return network.NewConflictError(noHost, nil)
		}
		title := row.Name + " · " + map[string]string{"mix": "Mix", "master": "Master", "stems": "Stems"}[body.Mode]
		if body.Mode == "send" || body.Mode == "takes" {
			title = row.Name
		}
		if body.Name != nil { // API 1.163: a mix's or master's take is titled as the file the caller saves (alpha.15 row 8)
			title = strings.TrimSpace(*body.Name)
		}
		// alpha.15 row 8: the same request while its render is open answers that job (a second click starts none); any
		// other request renders on its own. The owner's media lock (insertMediaJob's) makes the check and the insert one step
		settings, _ := json.Marshal(map[string]any{"lufs": body.LUFS, "no_target": body.NoTarget})
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('media:' || $1::text))`, caller.ID); err != nil {
			return err
		}
		same, err := collect[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE owner_id = $1 AND kind = 'mix'
			AND mix_id = $2 AND revision = $3 AND mode = $4 AND timeline_name = $5 AND settings = $6::jsonb
			AND status IN ('queued', 'running') LIMIT 1`, caller.ID, row.ID, row.Revision, body.Mode, title, string(settings))
		if err != nil {
			return err
		} else if len(same) > 0 {
			out = same[0]
			return nil
		}
		parents, _ := json.Marshal(takes)
		runMode := body.Mode // takes (API 1.154) renders as a send: the runner's modes are mix, master, stems, send
		if runMode == "takes" {
			runMode = "send"
		}
		jobID := utility.NewID()
		out, err = insertMediaJob(ctx, tx, mediaRow{ID: jobID, OwnerID: caller.ID, Kind: "mix", Host: env.Host, Env: env.Env,
			MixID: &row.ID, Revision: &row.Revision, Mode: &body.Mode, TimelineName: &title, Parents: parents, Settings: json.RawMessage(settings)},
			mediaCommand{Kind: "mix", Inputs: inputs, OutputPrefix: common.OwnerPrefix(caller.ID) + "mixes/" + jobID + "/",
				Mix: &mediaMix{MixID: row.ID, Revision: row.Revision, Mode: runMode, Render: render}})
		return err
	})
	return s.mediaDTO(out), err
}

// MixFrame answers GET /mixer/mixes/{id}/frame: the mix at at seconds, its takes' measured loudness (Take facts).
func (s *Service) MixFrame(ctx context.Context, caller common.Caller, id string, at float64) (mixer.Frame, error) {
	var out mixer.Frame
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, false)
		if err != nil {
			return err
		}
		doc := row.doc()
		type loud struct {
			ID   string
			LUFS float64
		}
		list, err := collect[loud](ctx, tx, `SELECT id::text, (facts->'facts'->>'lufs')::float8 FROM takes WHERE id = ANY($1::uuid[])
			AND owner_id = $2 AND deleted_at IS NULL AND facts->'facts'->>'lufs' IS NOT NULL`, mixer.TakeIDs(doc), caller.ID)
		lufs := map[string]float64{}
		for _, l := range list {
			lufs[l.ID] = l.LUFS
		}
		out = mixer.FrameAt(doc, at, lufs)
		return err
	})
	return out, err
}

// mixAt is a mix's document at a revision (the projector's: a render's revision is kept for its last 100).
func mixAt(ctx context.Context, tx pgx.Tx, job mediaRow) (mixer.Doc, error) {
	var raw json.RawMessage
	if err := tx.QueryRow(ctx, `SELECT doc FROM mix_revisions WHERE mix_id = $1 AND revision = $2`, deref(job.MixID),
		*job.Revision).Scan(&raw); err != nil {
		return mixer.Doc{}, err
	}
	return mixer.Parse(raw)
}

// storeMixTake stores a mix job's result (API 1.149): a mix or master's audio take (sound music, the mix's sections);
// a stems ZIP makes nothing; a send's stems are audio takes on a new sequence, one track each. A result outside the job's
// prefix is the second result, as is a sequence the Timeline's rules or its cap refuse (the stems stay).
func storeMixTake(ctx context.Context, tx pgx.Tx, job mediaRow, id string, r *mediaResult) (string, string, error) {
	prefix, mode := mixPrefix(job), deref(job.Mode)
	outside := "the result is outside the job's prefix"
	doc, err := mixAt(ctx, tx, job)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "the mix's revision is gone", nil
	} else if err != nil {
		return "", "", err
	}
	audio := func(seconds float64) gallerydto.AudioInfo {
		rate, ch := mixer.SampleRate, 2
		return gallerydto.AudioInfo{DurationS: seconds, SampleRate: &rate, Channels: &ch}
	}
	insert := func(take, title, key string, bytes int64, etag *string, info gallerydto.AudioInfo) error {
		if _, err := tx.Exec(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, etag, ready,
			audio, sound) VALUES ($1, $2, 'audio', 'mix', $3, $4, 'audio/wav', $5, $6, true, $7, 'music')`,
			take, job.OwnerID, title, key, bytes, etag, info); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx)
			SELECT $1, parent::uuid, $2, idx - 1 FROM jsonb_array_elements_text(coalesce($3::jsonb, '[]')) WITH ORDINALITY AS u(parent, idx)
			ON CONFLICT DO NOTHING`, take, job.OwnerID, string(job.Parents))
		return err
	}
	switch mode {
	case "mix", "master":
		if r.Key != prefix+"mix.wav" || r.Bytes < 1 || r.Seconds <= 0 {
			return "", outside, nil
		}
		info := audio(r.Seconds)
		for k, sec := range doc.Sections {
			end := doc.Duration()
			if k+1 < len(doc.Sections) {
				end = doc.Sections[k+1].At
			}
			if sec.At < end {
				info.Sections = append(info.Sections, gallerydto.AudioSection{Label: sec.Name, StartS: sec.At, EndS: end})
			}
		}
		return id, "", insert(id, deref(job.TimelineName), r.Key, r.Bytes, r.Etag, info)
	case "stems":
		if r.Key != prefix+"stems.zip" || r.Bytes < 1 {
			return "", outside, nil
		}
		return "", "", nil
	}
	stems := doc.Stems()
	if len(r.Stems) != len(stems) {
		return "", outside, nil
	}
	seconds := 0.0
	var ids []string
	for i, st := range r.Stems {
		if st.Index != i || st.Key != prefix+strconv.Itoa(i)+".wav" || st.Bytes < 1 || st.Seconds <= 0 {
			return "", outside, nil
		}
		seconds = max(seconds, st.Seconds)
	}
	name := deref(job.TimelineName)
	target := timeline.Target{Width: 1280, Height: 720, FPS: 24, SampleRate: 48000}
	hold := seconds
	tl := timeline.Doc{Target: target, Tracks: []timeline.Track{{Kind: "video",
		Clips: []timeline.Clip{{ID: "v1", Hold: &hold, Alternatives: []string{}}}}}}
	for i, st := range r.Stems {
		take, track := utility.NewID(), stems[i].Name
		if err := insert(take, name+" · "+track, st.Key, st.Bytes, st.Etag, audio(st.Seconds)); err != nil {
			return "", "", err
		}
		ids = append(ids, take)
		if mode == "takes" { // API 1.154: the takes only
			continue
		}
		in, out, at := 0.0, st.Seconds, 0.0
		tl.Tracks = append(tl.Tracks, timeline.Track{Kind: "audio", Name: track, Clips: []timeline.Clip{{ID: "a" + strconv.Itoa(i+1),
			TakeID: &take, In: &in, Out: &out, At: &at, Alternatives: []string{}}}})
	}
	if _, err := tx.Exec(ctx, `UPDATE media_jobs SET take_ids = $2::uuid[] WHERE id = $1`, job.ID, ids); err != nil {
		return "", "", err
	}
	if mode == "takes" {
		return "", "", nil
	}
	rules, _, err := loadTakes(ctx, tx, job.OwnerID, ids)
	if err != nil {
		return "", "", err
	}
	n, probs := timeline.Normalize(tl, rules, nil)
	if probs != nil {
		return "", fmt.Sprintf("the sequence breaks the Timeline's rules (%s)", probs[0].Code), nil
	}
	if err := timelinesFull(ctx, tx, job.OwnerID); err != nil {
		var api *network.APIError
		if errors.As(err, &api) {
			return "", api.Message, nil
		}
		return "", "", err
	}
	row, err := insertTimelineRow(ctx, tx, job.OwnerID, "web", name, "user", *n, (*dto.TimelineDefaults)(nil).Filled())
	if err != nil {
		return "", "", err
	}
	_, err = tx.Exec(ctx, `UPDATE media_jobs SET timeline_id = $2 WHERE id = $1`, job.ID, row.ID)
	return "", "", err
}
