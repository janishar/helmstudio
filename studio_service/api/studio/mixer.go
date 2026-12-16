package studio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
)

// Mixes (contracts/README.md "Mixer", API 1.148; plan 64 phase 2): a document edited by named ops (api/mixer) under
// the row lock, all or nothing, tried first with dry_run, stored as revisions (the last 100) with the undo and redo
// pointers, as a Magic board is (magic.go).

// MaxMixes is how many mixes one user may have.
const MaxMixes = 100

type mixRow struct {
	ID, OwnerID, Name    string
	Doc                  json.RawMessage
	Revision             int
	CreatedAt, UpdatedAt time.Time
}

const mixCols = `id::text, owner_id::text, name, doc, revision, created_at, updated_at`

func (r mixRow) doc() mixer.Doc {
	d, err := mixer.Parse(r.Doc)
	if err != nil { // never: every stored document was checked
		return mixer.Empty()
	}
	return d
}

// readMix reads one live mix (lock: FOR UPDATE); unknown, malformed, deleted or another user's is 404.
func readMix(ctx context.Context, tx pgx.Tx, id string, lock bool) (mixRow, error) {
	if !utility.IsUUID(id) {
		return mixRow{}, errNotFound
	}
	q := `SELECT ` + mixCols + ` FROM mixes WHERE id = $1 AND deleted_at IS NULL`
	if lock {
		q += ` FOR UPDATE`
	}
	return one[mixRow](ctx, tx, q, id)
}

func staleMix(row mixRow) error {
	return network.NewConflictError(fmt.Sprintf("mix changed since you opened it (now revision %d)", row.Revision), nil)
}

// mixTakes are the owner's ready takes of ids as the mixer reads them (one gone is left out), and each one's kind.
func (s *Service) mixTakes(ctx context.Context, tx pgx.Tx, ownerID string, ids []string) (map[string]dto.MixTake, map[string]string, error) {
	out, kinds := map[string]dto.MixTake{}, map[string]string{}
	_, rows, err := loadTakes(ctx, tx, ownerID, ids)
	for id, t := range rows {
		td := gallery.TakeDTO(s.signer, t)
		mt := dto.MixTake{ID: id, Title: td.Title, URL: td.URL}
		if td.Sound != "" {
			mt.Sound = &td.Sound
		}
		if td.Audio != nil {
			mt.DurationS, mt.Sections = td.Audio.DurationS, td.Audio.Sections
			mt.Stem, mt.StemOf = td.Audio.Stem, td.Audio.StemOf // API 1.150
		}
		out[id], kinds[id] = mt, t.Kind
	}
	return out, kinds, err
}

// takeName is a take's title, else its sound class, else "That take".
func takeName(t dto.MixTake) string {
	switch {
	case strings.TrimSpace(t.Title) != "":
		return t.Title
	case t.Sound != nil:
		return strings.ToUpper((*t.Sound)[:1]) + (*t.Sound)[1:]
	}
	return "That take"
}

// untitledMix is a new mix's name until it names itself (autoMixName) or the user names it.
const untitledMix = "Untitled mix"

// autoMixName is the name a mix takes from its first take: the take's title, or for a stem its song's
// ("<song> · mix"); "" when doc has no take or the take no title.
func (s *Service) autoMixName(ctx context.Context, tx pgx.Tx, ownerID string, doc mixer.Doc) (string, error) {
	ids := mixer.TakeIDs(doc)
	if len(ids) == 0 {
		return "", nil
	}
	takes, _, err := s.mixTakes(ctx, tx, ownerID, ids[:1])
	t, ok := takes[ids[0]]
	if err != nil || !ok {
		return "", err
	}
	suffix := ""
	if t.StemOf != nil {
		songs, _, err := s.mixTakes(ctx, tx, ownerID, []string{*t.StemOf})
		if err != nil {
			return "", err
		}
		if song, ok := songs[*t.StemOf]; ok {
			t, suffix = song, " · mix"
		}
	}
	name := strings.TrimSpace(t.Title)
	if name == "" {
		return "", nil
	}
	if r, max := []rune(name), 80-len([]rune(suffix)); len(r) > max {
		name = strings.TrimSpace(string(r[:max]))
	}
	return name + suffix, nil
}

// checkMixTakes refuses take ids doc names that before did not unless they are the owner's ready audio takes, and a
// clip that runs past its take's end (10 ms of slack for rounding).
func (s *Service) checkMixTakes(ctx context.Context, tx pgx.Tx, ownerID string, before, doc mixer.Doc) error {
	ids := mixer.TakeIDs(doc)
	takes, kinds, err := s.mixTakes(ctx, tx, ownerID, ids)
	if err != nil {
		return err
	}
	had := mixer.TakeIDs(before)
	for _, id := range ids {
		t, ok := takes[id]
		switch {
		case slices.Contains(had, id):
		case !ok:
			return network.NewUnprocessableError("take "+id+" not found", nil)
		case kinds[id] != "audio":
			return network.NewUnprocessableError(takeName(t)+" is not audio.", nil)
		}
	}
	for _, tr := range doc.Tracks {
		for k, c := range tr.Clips {
			t, ok := takes[c.TakeID]
			if !ok || t.DurationS <= 0 {
				continue
			}
			_, out := mixer.Xfades(tr, k)
			switch {
			case c.Out > t.DurationS+0.01:
				return network.NewUnprocessableError(c.ID+" runs past its take's end.", nil)
			case c.Out+out/2/c.Ratio() > t.DurationS+0.01: // API 1.155: it plays half its crossfade past its out (1.174: in mix seconds)
				return network.NewUnprocessableError(c.ID+"'s crossfade runs past its take's end.", nil)
			}
		}
	}
	return checkVersions(ctx, tx, before, doc)
}

// checkVersions refuses a clip whose take changed (the clip op's take_id, API 1.155) to a take that is not one of
// its take's versions.
func checkVersions(ctx context.Context, tx pgx.Tx, before, doc mixer.Doc) error {
	swaps := map[[2]string]bool{}
	var olds []string
	for _, tr := range doc.Tracks {
		for _, c := range tr.Clips {
			if was, _ := before.Clip(c.ID); was != nil && was.TakeID != c.TakeID {
				swaps[[2]string{was.TakeID, c.TakeID}] = true
				olds = append(olds, was.TakeID)
			}
		}
	}
	if len(swaps) == 0 {
		return nil
	}
	versions, err := mixVersions(ctx, tx, olds)
	if err != nil {
		return err
	}
	for pair := range swaps {
		if slices.Contains(versions[pair[0]], pair[1]) {
			continue
		}
		// plan 69: a YuE2 New take is a version of another length: filed in the stack, the old take a parent
		var filed bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM take_parents p JOIN takes n ON n.id = p.take_id
			JOIN takes o ON o.id = p.parent_id WHERE p.take_id = $1 AND p.parent_id = $2 AND n.stack_id = o.stack_id
			AND coalesce(n.audio->>'stem', '') = coalesce(o.audio->>'stem', ''))`, pair[1], pair[0]).Scan(&filed); err != nil {
			return err
		}
		if !filed {
			return network.NewUnprocessableError("Not a version of this clip", nil)
		}
	}
	return nil
}

// mixVersions are each take of ids' versions (API 1.155), oldest first, for a take with more than itself: its
// stack's ready audio takes of the same stem part (both none, or equal) and a length within 10 ms.
func mixVersions(ctx context.Context, tx pgx.Tx, ids []string) (map[string][]string, error) {
	type row struct {
		ID       string
		Versions []string
	}
	rows, err := collect[row](ctx, tx, `SELECT t.id::text, array_agg(v.id::text ORDER BY v.created_at, v.id)
		FROM takes t JOIN takes v ON v.stack_id = t.stack_id AND v.owner_id = t.owner_id AND v.kind = 'audio' AND v.ready
			AND v.deleted_at IS NULL AND coalesce(v.audio->>'stem', '') = coalesce(t.audio->>'stem', '')
			AND abs(coalesce((v.audio->>'duration_s')::float8, 0) - coalesce((t.audio->>'duration_s')::float8, 0)) <= 0.01
		WHERE t.id = ANY($1::uuid[]) AND t.kind = 'audio' GROUP BY t.id HAVING count(*) > 1`, ids)
	out := map[string][]string{}
	for _, r := range rows {
		out[r.ID] = r.Versions
	}
	return out, err
}

// mixPointers are a revision's undo_to and redo_to.
func mixPointers(ctx context.Context, tx pgx.Tx, id string, revision int) (*int, *int, error) {
	var undo, redo *int
	err := tx.QueryRow(ctx, `SELECT undo_to, redo_to FROM mix_revisions WHERE mix_id = $1 AND revision = $2`,
		id, revision).Scan(&undo, &redo)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	return undo, redo, err
}

// mixKept reports whether revision p of mix id is kept.
func mixKept(ctx context.Context, tx pgx.Tx, id string, p *int) (bool, error) {
	if p == nil {
		return false, nil
	}
	var found bool
	err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM mix_revisions WHERE mix_id = $1 AND revision = $2)`,
		id, *p).Scan(&found)
	return found, err
}

// mixDTO is the mix as answered at doc (a dry run's: what it would be), with its takes and whether undo and redo go.
func (s *Service) mixDTO(ctx context.Context, tx pgx.Tx, row mixRow, doc mixer.Doc) (dto.Mix, error) {
	out := dto.Mix{ID: row.ID, Name: row.Name, Revision: row.Revision, Doc: doc, DurationS: doc.Duration(),
		CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt}
	undo, redo, err := mixPointers(ctx, tx, row.ID, row.Revision)
	if err == nil {
		out.CanUndo, err = mixKept(ctx, tx, row.ID, undo)
	}
	if err == nil {
		out.CanRedo, err = mixKept(ctx, tx, row.ID, redo)
	}
	ids := mixer.TakeIDs(doc)
	if err == nil {
		out.Versions, err = mixVersions(ctx, tx, ids) // API 1.155: each version is one of the takes too
	}
	for _, vs := range out.Versions {
		for _, v := range vs {
			if !slices.Contains(ids, v) {
				ids = append(ids, v)
			}
		}
	}
	if len(out.Versions) == 0 {
		out.Versions = nil
	}
	var versions map[string]string
	if err == nil { // API 1.174: its stretches, each ready version one of the takes
		out.Stretches, versions, err = mixStretches(ctx, tx, doc)
	}
	for _, v := range versions {
		if !slices.Contains(ids, v) {
			ids = append(ids, v)
		}
	}
	if err == nil {
		out.Takes, _, err = s.mixTakes(ctx, tx, row.OwnerID, ids)
	}
	if err == nil {
		out.Regens, err = mixRegens(ctx, tx, row.ID)
	}
	return out, err
}

// storeMix writes doc as the next revision with its pointers and prunes revisions past the last 100.
func storeMix(ctx context.Context, tx pgx.Tx, row *mixRow, doc mixer.Doc, w write, undo, redo *int) error {
	data, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	next := row.Revision + 1
	updated, err := one[mixRow](ctx, tx, `UPDATE mixes SET doc = $2, revision = $3, updated_at = clock_timestamp()
		WHERE id = $1 RETURNING `+mixCols, row.ID, data, next)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO mix_revisions (mix_id, owner_id, revision, doc, by, via, ops_summary, undo_to,
		redo_to) VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), $7, $8, $9)`, row.ID, row.OwnerID, next, data, w.by, w.via, w.ops,
		undo, redo); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM mix_revisions WHERE mix_id = $1 AND revision <= $2`, row.ID, next-keptRevisions)
	*row = updated
	return err
}

// ListMixes is a page of the caller's mixes, newest updated first; q matches the name.
func (s *Service) ListMixes(ctx context.Context, caller common.Caller, page Page) (dto.MixList, error) {
	out := dto.MixList{Mixes: []dto.MixSummary{}}
	args := sqlArgs{}
	match := matchSQL(page.Words, &args, `name`)
	tail, err := keysetSQL(page, &args, `updated_at`, `id`)
	if err != nil {
		return out, err
	}
	err = s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, err := collect[mixRow](ctx, tx, `SELECT `+mixCols+` FROM mixes WHERE deleted_at IS NULL`+match+tail, args...)
		rows, out.NextCursor = pageOf(rows, page.Limit, func(r mixRow) (time.Time, string) { return r.UpdatedAt, r.ID })
		for _, row := range rows {
			d := row.doc()
			out.Mixes = append(out.Mixes, dto.MixSummary{ID: row.ID, Name: row.Name, Revision: row.Revision,
				Tracks: len(d.Tracks), Clips: d.Clips(), DurationS: d.Duration(), UpdatedAt: row.UpdatedAt})
		}
		return err
	})
	return out, err
}

// fromTakes is a mix of a track per take, its clip the whole take at 0:00, named by the take; a stem's (API 1.150)
// named by its part (Vocals) with its stem set.
func fromTakes(ids []string, takes map[string]dto.MixTake, kinds map[string]string) (mixer.Doc, error) {
	d := mixer.Empty()
	for i, id := range ids {
		t, ok := takes[id]
		switch {
		case !ok:
			return d, network.NewUnprocessableError("take "+id+" not found", nil)
		case kinds[id] != "audio":
			return d, network.NewUnprocessableError(takeName(t)+" is not audio.", nil)
		case t.DurationS <= 0:
			return d, network.NewUnprocessableError(takeName(t)+" has no length yet.", nil)
		}
		name := takeName(t)
		if name == "That take" {
			name = fmt.Sprintf("Track %d", i+1)
		}
		if r := []rune(name); len(r) > 80 {
			name = string(r[:80])
		}
		if t.Stem != nil {
			name = strings.ToUpper((*t.Stem)[:1]) + (*t.Stem)[1:]
		}
		out := math.Floor(min(t.DurationS, mixer.MaxSeconds)*1000) / 1000
		d.Tracks = append(d.Tracks, &mixer.Track{ID: fmt.Sprintf("t%d", i+1), Name: name, Stem: t.Stem,
			Clips: []*mixer.Clip{{ID: fmt.Sprintf("c%d", i+1), TakeID: id, Out: out}}})
	}
	return d, nil
}

// CreateMix stores a new mix (revision 1): empty, a track per take, or body.Doc checked.
func (s *Service) CreateMix(ctx context.Context, caller common.Caller, body *dto.MixCreate) (dto.Mix, error) {
	var out dto.Mix
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		// the cap holds for two creates at once (as the boards')
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('mixes:' || $1::text))`, caller.ID); err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM mixes WHERE deleted_at IS NULL`).Scan(&n); err != nil {
			return err
		}
		if n >= MaxMixes {
			return network.NewConflictError(fmt.Sprintf("You have %d mixes; delete some first.", MaxMixes), nil)
		}
		doc := mixer.Empty()
		switch {
		case body.Takes != nil:
			takes, kinds, err := s.mixTakes(ctx, tx, caller.ID, body.Takes)
			if err == nil {
				doc, err = fromTakes(body.Takes, takes, kinds)
			}
			if err != nil {
				return err
			}
		case body.Doc != nil:
			doc = body.Doc.Clone()
			if why := mixer.Check(doc); why != "" {
				return network.NewUnprocessableError("doc: "+why, nil)
			}
			if err := s.checkMixTakes(ctx, tx, caller.ID, mixer.Doc{}, doc); err != nil {
				return err
			}
		}
		name := untitledMix
		if body.Name != nil {
			name = strings.TrimSpace(*body.Name)
		} else if auto, err := s.autoMixName(ctx, tx, caller.ID, doc); err != nil {
			return err
		} else if auto != "" {
			name = auto
		}
		data, _ := json.Marshal(doc)
		row, err := one[mixRow](ctx, tx, `INSERT INTO mixes (id, owner_id, name, doc) VALUES ($1, $2, $3, $4) RETURNING `+mixCols,
			utility.NewID(), caller.ID, name, data)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO mix_revisions (mix_id, owner_id, revision, doc, by, via, ops_summary)
			VALUES ($1, $2, 1, $3, 'user', $4, 'create')`, row.ID, caller.ID, data, common.ViaOf(caller.Via)); err != nil {
			return err
		}
		if err := s.startStretches(ctx, tx, caller.ID, doc); err != nil { // API 1.174
			return err
		}
		out, err = s.mixDTO(ctx, tx, row, doc)
		return err
	})
	return out, err
}

// GetMix is one mix at its current revision.
func (s *Service) GetMix(ctx context.Context, caller common.Caller, id string) (dto.Mix, error) {
	var out dto.Mix
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, false)
		if err == nil {
			out, err = s.mixDTO(ctx, tx, row, row.doc())
		}
		return err
	})
	return out, err
}

// editMix runs fn on the locked mix and answers it as it is then.
func (s *Service) editMix(ctx context.Context, caller common.Caller, id string, fn func(tx pgx.Tx, row *mixRow) error) (dto.Mix, error) {
	var out dto.Mix
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, true)
		if err == nil {
			err = fn(tx, &row)
		}
		if err == nil {
			out, err = s.mixDTO(ctx, tx, row, row.doc())
		}
		return err
	})
	return out, err
}

// PatchMix renames the mix (no revision).
func (s *Service) PatchMix(ctx context.Context, caller common.Caller, id string, body *dto.MixPatch) (dto.Mix, error) {
	return s.editMix(ctx, caller, id, func(tx pgx.Tx, row *mixRow) error {
		updated, err := one[mixRow](ctx, tx, `UPDATE mixes SET name = $2, updated_at = clock_timestamp() WHERE id = $1
			RETURNING `+mixCols, row.ID, strings.TrimSpace(*body.Name))
		*row = updated
		return err
	})
}

// DeleteMix soft-deletes the mix with its revisions; its takes stay.
func (s *Service) DeleteMix(ctx context.Context, caller common.Caller, id string) error {
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		if _, err := readMix(ctx, tx, id, true); err != nil {
			return err
		}
		for _, q := range []string{`UPDATE mixes SET deleted_at = clock_timestamp() WHERE id = $1`,
			`DELETE FROM mix_revisions WHERE mix_id = $1`} {
			if _, err := tx.Exec(ctx, q, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// EditMix applies body.Ops in order to the mix at body.BaseRevision and stores the result as one user revision, or
// (dry run) answers it without storing.
func (s *Service) EditMix(ctx context.Context, caller common.Caller, id string, body *dto.MixEdits) (dto.MixEditResult, error) {
	var out dto.MixEditResult
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := readMix(ctx, tx, id, true)
		if err != nil {
			return err
		}
		if body.BaseRevision != row.Revision {
			return staleMix(row)
		}
		before := row.doc()
		doc, err := s.applyMix(ctx, tx, row, before, body.Ops)
		if err != nil {
			return err
		}
		summary := mixer.Describe(before, doc)
		out = dto.MixEditResult{Revision: row.Revision, DryRun: body.DryRun, Diff: mixer.DiffDocs(before, doc),
			Summary: summary, Warnings: []string{}}
		if body.DryRun {
			// API 1.174: a stretch not ready yet renders first (nothing starts)
			if out.Warnings, err = stretchWarnings(ctx, tx, doc); err != nil {
				return err
			}
			if out.Warnings == nil {
				out.Warnings = []string{}
			}
			out.Mix, err = s.mixDTO(ctx, tx, row, doc) // what it would be: nothing is written
			return err
		}
		ops := summary // an Assistant's edit keeps its summary (History's line), as a board's
		if common.ViaOf(caller.Via) != "assistant" {
			var names []string
			for _, op := range body.Ops {
				if !slices.Contains(names, op.Name) {
					names = append(names, op.Name)
				}
			}
			ops = strings.Join(names, ", ")
		}
		undo := row.Revision
		if err := storeMix(ctx, tx, &row, doc, userWrite(caller, ops), &undo, nil); err != nil {
			return err
		}
		if err := s.startStretches(ctx, tx, row.OwnerID, doc); err != nil { // API 1.174
			return err
		}
		if row.Name == untitledMix { // still untitled: it names itself from its first take, once
			auto, err := s.autoMixName(ctx, tx, row.OwnerID, doc)
			if err != nil {
				return err
			}
			if auto != "" {
				if row, err = one[mixRow](ctx, tx, `UPDATE mixes SET name = $2 WHERE id = $1 RETURNING `+mixCols,
					row.ID, auto); err != nil {
					return err
				}
			}
		}
		out.Revision = row.Revision
		out.Mix, err = s.mixDTO(ctx, tx, row, doc)
		return err
	})
	return out, err
}

// applyMix applies ops in order to before (all or nothing) and checks the takes the result names.
func (s *Service) applyMix(ctx context.Context, tx pgx.Tx, row mixRow, before mixer.Doc, ops []mixer.Op) (mixer.Doc, error) {
	doc := before
	voices := map[string]bool{}
	voice := func(id string) bool { // API 1.174: a new stretch on a voice take keeps its formants
		if v, ok := voices[id]; ok {
			return v
		}
		takes, _, _ := s.mixTakes(ctx, tx, row.OwnerID, []string{id})
		t, ok := takes[id]
		voices[id] = ok && t.Sound != nil && *t.Sound == "voice"
		return voices[id]
	}
	for i, op := range ops {
		r := mixer.ApplyWith(doc, op, voice)
		if r.Error != "" {
			return doc, &MagicEditError{Detail: r.Error, OpIndex: i}
		}
		doc = r.Doc
	}
	return doc, s.checkMixTakes(ctx, tx, row.OwnerID, before, doc)
}

// ListMixRevisions is the kept revisions below before (nil: all), newest first, at most limit.
func (s *Service) ListMixRevisions(ctx context.Context, caller common.Caller, id string, before *int, limit int) (dto.MixRevisionList, error) {
	out := dto.MixRevisionList{Revisions: []dto.MixRevisionItem{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		if _, err := readMix(ctx, tx, id, false); err != nil {
			return err
		}
		rows, err := collect[dto.MixRevisionItem](ctx, tx, `SELECT revision, by, via, saved_at, ops_summary,
			coalesce(jsonb_array_length(doc->'tracks'), 0) FROM mix_revisions
			WHERE mix_id = $1 AND ($2::int IS NULL OR revision < $2) ORDER BY revision DESC LIMIT $3`, id, before, limit)
		out.Revisions = append(out.Revisions, rows...)
		return err
	})
	return out, err
}

// UndoMix writes the revision undo goes back to as the next one.
func (s *Service) UndoMix(ctx context.Context, caller common.Caller, id string, body *dto.MagicRevision) (dto.Mix, error) {
	return s.restoreMix(ctx, caller, id, body.Revision, true, nil)
}

// RedoMix writes the revision redo goes forward to as the next one.
func (s *Service) RedoMix(ctx context.Context, caller common.Caller, id string, body *dto.MagicRevision) (dto.Mix, error) {
	return s.restoreMix(ctx, caller, id, body.Revision, false, nil)
}

// RestoreMix writes kept revision body.To forward as the next one.
func (s *Service) RestoreMix(ctx context.Context, caller common.Caller, id string, body *dto.MagicRestore) (dto.Mix, error) {
	return s.restoreMix(ctx, caller, id, body.Revision, false, &body.To)
}

// restoreMix writes a kept revision forward: undo's (undo true), redo's, or the given one (target), as a board's.
func (s *Service) restoreMix(ctx context.Context, caller common.Caller, id string, revision int, undo bool, target *int) (dto.Mix, error) {
	return s.editMix(ctx, caller, id, func(tx pgx.Tx, row *mixRow) error {
		if revision != row.Revision {
			return staleMix(*row)
		}
		curUndo, curRedo, err := mixPointers(ctx, tx, row.ID, row.Revision)
		if err != nil {
			return err
		}
		to, nothing := curRedo, "nothing to redo"
		switch {
		case target != nil:
			to = target
		case undo:
			to, nothing = curUndo, "nothing to undo"
		}
		if ok, err := mixKept(ctx, tx, row.ID, to); err != nil || !ok {
			switch {
			case err != nil:
			case target != nil:
				err = network.NewUnprocessableError(fmt.Sprintf("revision %d is not kept", *target), nil)
			default:
				err = network.NewConflictError(nothing, nil)
			}
			return err
		}
		var raw []byte
		if err := tx.QueryRow(ctx, `SELECT doc FROM mix_revisions WHERE mix_id = $1 AND revision = $2`, row.ID,
			*to).Scan(&raw); err != nil {
			return err
		}
		doc, err := mixer.Parse(raw)
		if err != nil {
			return err
		}
		toUndo, toRedo, err := mixPointers(ctx, tx, row.ID, *to)
		if err != nil {
			return err
		}
		current := row.Revision
		switch {
		case target != nil:
			err = storeMix(ctx, tx, row, doc, userWrite(caller, "restore"), &current, nil)
		case undo:
			err = storeMix(ctx, tx, row, doc, userWrite(caller, "undo"), toUndo, &current)
		default:
			err = storeMix(ctx, tx, row, doc, userWrite(caller, "redo"), &current, toRedo)
		}
		if err != nil {
			return err
		}
		return s.startStretches(ctx, tx, row.OwnerID, doc) // API 1.174
	})
}
