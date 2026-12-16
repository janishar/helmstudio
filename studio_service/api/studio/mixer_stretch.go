package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/timeline"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// The Mixer's stretch versions (contracts/README.md "Mixer: stretch, sidechain and record", API 1.174; plan 85 §2): a
// clip's stretch is played from a version of its whole take the runner renders as a media job of kind stretch. A
// version is an audio take with takes.stretch {of, ratio, semitones, formants}, hidden from the gallery, deleted with
// its source. A write that leaves a clip with a stretch starts its job unless one of its key is ready or running.

// noStretcher is the refusal, and a stretch's failure, when no live runner can stretch.
const noStretcher = "No runner can stretch: start the Mac's runner."

// stretchKey is a version's key: its source take and its stretch.
type stretchKey struct {
	take string
	mixer.Stretch
}

// same is whether k and o name one version (ratio to 0.001, semitones to 0.01).
func (k stretchKey) same(take string, o mixer.Stretch) bool {
	return k.take == take && math.Abs(k.Ratio-o.Ratio) < 0.0005 && math.Abs(k.Semitones-o.Semitones) < 0.005 &&
		k.Formants == o.Formants
}

// stretchWant is a key a mix's clips want and the first clip that wants it ("Bass 1").
type stretchWant struct {
	key  stretchKey
	clip string
}

// stretchWants are d's distinct keys in clip order (track by track) of the tracks (indices; nil: every one).
func stretchWants(d mixer.Doc, tracks []int) []stretchWant {
	var out []stretchWant
	for i, t := range d.Tracks {
		if tracks != nil && !slices.Contains(tracks, i) {
			continue
		}
		for k, c := range t.Clips {
			if c.Stretch == nil {
				continue
			}
			key := stretchKey{c.TakeID, *c.Stretch}
			if !slices.ContainsFunc(out, func(w stretchWant) bool { return w.key.same(key.take, key.Stretch) }) {
				out = append(out, stretchWant{key, mixer.ClipName(t, k)})
			}
		}
	}
	return out
}

// stretchVersion is a live stretch version take.
type stretchVersion struct {
	ID      string
	Stretch json.RawMessage
	Bytes   int64
}

func (v stretchVersion) of() gallerydto.StretchOf {
	var st gallerydto.StretchOf
	_ = json.Unmarshal(v.Stretch, &st)
	return st
}

// stretchSet is the stretch versions and jobs of some source takes.
type stretchSet struct {
	versions []stretchVersion
	jobs     []mediaRow // newest first
}

// readStretches reads the ready versions and the jobs of the sources.
func readStretches(ctx context.Context, tx pgx.Tx, sources []string) (stretchSet, error) {
	var set stretchSet
	if len(sources) == 0 {
		return set, nil
	}
	var err error
	if set.versions, err = collect[stretchVersion](ctx, tx, `SELECT id::text, stretch, bytes FROM takes
		WHERE stretch->>'of' = ANY($1) AND deleted_at IS NULL AND ready ORDER BY created_at, id`, sources); err != nil {
		return set, err
	}
	set.jobs, err = collect[mediaRow](ctx, tx, `SELECT `+mediaCols+` FROM media_jobs WHERE kind = 'stretch'
		AND source_take_id = ANY($1::uuid[]) ORDER BY created_at DESC, id`, sources)
	return set, err
}

func wantSources(wants []stretchWant) []string {
	var out []string
	for _, w := range wants {
		if !slices.Contains(out, w.key.take) {
			out = append(out, w.key.take)
		}
	}
	return out
}

// version is k's ready version, else nil.
func (set stretchSet) version(k stretchKey) *stretchVersion {
	for i, v := range set.versions {
		if st := v.of(); k.same(st.Of, mixer.Stretch(st.StretchKey)) {
			return &set.versions[i]
		}
	}
	return nil
}

// job is k's newest job, else nil.
func (set stretchSet) job(k stretchKey) *mediaRow {
	for i, j := range set.jobs {
		var st mixer.Stretch
		if json.Unmarshal(j.Stretch, &st) == nil && j.SourceTakeID != nil && k.same(*j.SourceTakeID, st) {
			return &set.jobs[i]
		}
	}
	return nil
}

// state is k as it goes: ready (its version), running (its job's steps done), else failed (why).
func (set stretchSet) state(k stretchKey) dto.MixStretchState {
	out := dto.MixStretchState{TakeID: k.take, Ratio: k.Ratio, Semitones: k.Semitones, Formants: k.Formants, State: "failed"}
	if v := set.version(k); v != nil {
		out.State, out.Progress, out.VersionID = "ready", 1, &v.ID
		return out
	}
	j := set.job(k)
	if j == nil {
		why := noStretcher // a write starts one: none means no runner could
		out.Error = &why
		return out
	}
	out.JobID = &j.ID
	why := ""
	switch j.Status {
	case "queued", "running":
		out.State = "running"
		var p struct{ Frames, Total int }
		if json.Unmarshal(j.Progress, &p) == nil && p.Total > 0 {
			out.Progress = math.Round(float64(p.Frames)/float64(p.Total)*1000) / 1000
		}
		return out
	case "cancelled":
		why = "Stopped"
	case "succeeded":
		why = "Stretch deleted"
	default:
		var f struct {
			Detail string `json:"detail"`
		}
		_ = json.Unmarshal(j.Failure, &f)
		why = cmp.Or(f.Detail, "Stretch failed")
	}
	out.Error = &why
	return out
}

// mixStretches are the states of d's stretches (always a list) and each stretched clip's ready version by clip id.
func mixStretches(ctx context.Context, tx pgx.Tx, d mixer.Doc) ([]dto.MixStretchState, map[string]string, error) {
	wants := stretchWants(d, nil)
	out, versions := []dto.MixStretchState{}, map[string]string{}
	set, err := readStretches(ctx, tx, wantSources(wants))
	if err != nil {
		return out, versions, err
	}
	for _, w := range wants {
		out = append(out, set.state(w.key))
	}
	for _, t := range d.Tracks {
		for _, c := range t.Clips {
			if c.Stretch != nil {
				if v := set.version(stretchKey{c.TakeID, *c.Stretch}); v != nil {
					versions[c.ID] = v.ID
				}
			}
		}
	}
	return out, versions, nil
}

// stretchEnv is the env that would run a stretch now.
func (s *Service) stretchEnv() (registry.Host, bool) {
	return mediaEnvOf(s.registry, nil, func(m registry.Media) bool { return m.Stretch })
}

// startStretch queues k's job (cmd.media.job stretch, through the outbox); 409 noStretcher without a runner, 422 when
// its source is gone.
func (s *Service) startStretch(ctx context.Context, tx pgx.Tx, ownerID string, k stretchKey) (mediaRow, error) {
	env, live := s.stretchEnv()
	if !live {
		return mediaRow{}, network.NewConflictError(noStretcher, nil)
	}
	_, rows, err := loadTakes(ctx, tx, ownerID, []string{k.take})
	if err != nil {
		return mediaRow{}, err
	}
	src, ok := rows[k.take]
	if !ok || src.Kind != "audio" {
		return mediaRow{}, network.NewUnprocessableError("That take is gone.", nil)
	}
	key := gallerydto.StretchKey(k.Stretch)
	raw, _ := json.Marshal(key)
	parents, _ := json.Marshal([]string{k.take})
	jobID := utility.NewID()
	return insertMediaJob(ctx, tx, mediaRow{ID: jobID, OwnerID: ownerID, Kind: "stretch", Host: env.Host, Env: env.Env,
		SourceTakeID: &k.take, Stretch: raw, Parents: parents},
		mediaCommand{Kind: "stretch", Inputs: []timeline.MediaInput{{Key: src.Key, Kind: "audio"}},
			OutputPrefix: common.OwnerPrefix(ownerID) + "stretches/" + jobID + "/", Stretch: &key})
}

// lockStretches makes reading and starting the owner's stretches one step (two writes at once start one job).
func lockStretches(ctx context.Context, tx pgx.Tx, ownerID string) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('stretch:' || $1::text))`, ownerID)
	return err
}

// startStretches starts the job of each key d's clips want that has no ready version or running job (none when no
// runner can stretch: its state says so).
func (s *Service) startStretches(ctx context.Context, tx pgx.Tx, ownerID string, d mixer.Doc) error {
	wants := stretchWants(d, nil)
	if len(wants) == 0 {
		return nil
	}
	if err := lockStretches(ctx, tx, ownerID); err != nil {
		return err
	}
	set, err := readStretches(ctx, tx, wantSources(wants))
	if err != nil {
		return err
	}
	for _, w := range wants {
		if st := set.state(w.key).State; st == "ready" || st == "running" {
			continue
		}
		var refused *network.APIError // no runner, the source gone: its state says so
		if _, err := s.startStretch(ctx, tx, ownerID, w.key); err != nil && !errors.As(err, &refused) {
			return err
		}
	}
	return nil
}

// stretchWarnings are a dry run's (try_mix_edit) words for each key d wants that is not ready: "Bass 1 renders a
// stretch".
func stretchWarnings(ctx context.Context, tx pgx.Tx, d mixer.Doc) ([]string, error) {
	wants := stretchWants(d, nil)
	set, err := readStretches(ctx, tx, wantSources(wants))
	var out []string
	for _, w := range wants {
		if set.version(w.key) == nil {
			out = append(out, w.clip+" renders a stretch")
		}
	}
	return out, err
}

// stretchRefusal is the render's 409 for the tracks it reads (indices): the first stretched clip whose version is not
// ready ("Still stretching Bass 1.", "Stretch failed on Bass 1: Retry or reset it."), else nil; and the versions by clip.
func stretchRefusal(ctx context.Context, tx pgx.Tx, d mixer.Doc, tracks []int) (map[string]string, error) {
	set, err := readStretches(ctx, tx, wantSources(stretchWants(d, tracks)))
	if err != nil {
		return nil, err
	}
	versions := map[string]string{}
	for _, i := range tracks {
		for k, c := range d.Tracks[i].Clips {
			if c.Stretch == nil {
				continue
			}
			key := stretchKey{c.TakeID, *c.Stretch}
			if v := set.version(key); v != nil {
				versions[c.ID] = v.ID
				continue
			}
			name := mixer.ClipName(d.Tracks[i], k)
			if set.state(key).State == "running" {
				return nil, network.NewConflictError("Still stretching "+name+".", nil)
			}
			return nil, network.NewConflictError("Stretch failed on "+name+": Retry or reset it.", nil)
		}
	}
	return versions, nil
}

// StretchMix answers POST /mixer/mixes/{id}/stretch: the clip's stretch as it goes, its job started again when it
// failed or stopped (202).
func (s *Service) StretchMix(ctx context.Context, caller common.Caller, id string, body *dto.MixStretchStart) (dto.MixStretchState, error) {
	var out dto.MixStretchState
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, false)
		if err != nil {
			return err
		}
		doc := row.doc()
		c, _ := doc.Clip(body.Clip)
		if c == nil {
			return errNotFound
		}
		if c.Stretch == nil {
			return network.NewUnprocessableError("Not stretched", nil)
		}
		k := stretchKey{c.TakeID, *c.Stretch}
		if err := lockStretches(ctx, tx, row.OwnerID); err != nil {
			return err
		}
		set, err := readStretches(ctx, tx, []string{k.take})
		if err != nil {
			return err
		}
		if out = set.state(k); out.State == "ready" || out.State == "running" {
			return nil
		}
		job, err := s.startStretch(ctx, tx, row.OwnerID, k)
		if err != nil {
			return err
		}
		set.jobs = append([]mediaRow{job}, set.jobs...)
		out = set.state(k)
		return nil
	})
	return out, err
}

// DeleteUnusedStretches is DELETE /takes/{id}/stretches?unused=true: every stretch version of the source whose key no
// clip of the caller's mixes has is soft-deleted; the source stays.
func (s *Service) DeleteUnusedStretches(ctx context.Context, caller common.Caller, takeID string) (dto.FillsDeleted, error) {
	out := dto.FillsDeleted{}
	if !utility.IsUUID(takeID) {
		return out, errNotFound
	}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var found bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM takes WHERE id = $1 AND deleted_at IS NULL)`,
			takeID).Scan(&found); err != nil || !found {
			return cmpErr(err, errNotFound)
		}
		docs, err := collect[json.RawMessage](ctx, tx, `SELECT doc FROM mixes WHERE deleted_at IS NULL AND strpos(doc::text, $1) > 0`, takeID)
		if err != nil {
			return err
		}
		var used []stretchWant
		for _, raw := range docs {
			if d, err := mixer.Parse(raw); err == nil {
				used = append(used, stretchWants(d, nil)...)
			}
		}
		set, err := readStretches(ctx, tx, []string{takeID})
		if err != nil {
			return err
		}
		for _, v := range set.versions {
			st := v.of()
			if slices.ContainsFunc(used, func(w stretchWant) bool { return w.key.same(st.Of, mixer.Stretch(st.StretchKey)) }) {
				continue
			}
			if _, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1`, v.ID); err != nil {
				return err
			}
			out.Deleted, out.Bytes = out.Deleted+1, out.Bytes+v.Bytes
		}
		return nil
	})
	return out, err
}

// deleteStretchesOf soft-deletes every stretch version of the source takeID (its take delete).
func deleteStretchesOf(ctx context.Context, tx pgx.Tx, takeID string) error {
	_, err := tx.Exec(ctx, `UPDATE takes SET deleted_at = clock_timestamp() WHERE stretch->>'of' = $1 AND deleted_at IS NULL`, takeID)
	return err
}

// storeStretchTake stores a stretch job's version (the projector's): the FLAC under its prefix, its length; titled
// "<source> · 120 % · +2 st", in its source's session, its sound class and channels. A result outside the prefix, or a
// source gone since, is the second result.
func storeStretchTake(ctx context.Context, tx pgx.Tx, job mediaRow, id string, r *mediaResult) (string, string, error) {
	if r.Key != common.OwnerPrefix(job.OwnerID)+"stretches/"+job.ID+"/stretch.flac" || r.Bytes < 1 || r.Seconds <= 0 {
		return "", "the result is outside the job's prefix", nil
	}
	var key gallerydto.StretchKey
	if job.SourceTakeID == nil || json.Unmarshal(job.Stretch, &key) != nil {
		return "", "the job has no source", nil
	}
	type source struct {
		Title     string
		SessionID *string
		Sound     *string
		Channels  *int
	}
	src, err := one[source](ctx, tx, `SELECT title, session_id::text, sound, (audio->>'channels')::int FROM takes
		WHERE id = $1 AND deleted_at IS NULL`, *job.SourceTakeID)
	if errors.Is(err, errNotFound) {
		return "", "the source take is gone", nil
	} else if err != nil {
		return "", "", err
	}
	st := mixer.Stretch(key)
	rate := mixer.SampleRate
	audio := gallerydto.AudioInfo{DurationS: r.Seconds, SampleRate: &rate, Channels: stretchChannels(src.Channels)}
	stretch := gallerydto.StretchOf{Of: *job.SourceTakeID, StretchKey: key}
	title := fmt.Sprintf("%s · %s", cmp.Or(src.Title, "Take"), mixer.StretchText(&st))
	if _, err := tx.Exec(ctx, `INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, etag, ready,
		audio, sound, session_id, stretch) VALUES ($1, $2, 'audio', 'mix', $3, $4, 'audio/flac', $5, $6, true, $7, $8, $9, $10)`,
		id, job.OwnerID, title, r.Key, r.Bytes, r.Etag, audio, src.Sound, src.SessionID, stretch); err != nil {
		return "", "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)
		ON CONFLICT DO NOTHING`, id, *job.SourceTakeID, job.OwnerID)
	return id, "", err
}

// stretchChannels are a version's channels: its source's, at most 2 (the runner mixes more down to stereo).
func stretchChannels(src *int) *int {
	if src == nil || *src <= 2 {
		return src
	}
	return new(2)
}
