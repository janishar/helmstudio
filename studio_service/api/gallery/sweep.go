package gallery

import (
	"context"
	"log"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/helmstudio/helmgo/storage"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/common"
)

// Grace is how long a deleted take keeps its object (a link already handed out keeps working meanwhile).
const Grace = time.Hour

// sweepBatch is the most takes one Sweep removes.
const sweepBatch = 500

// Sweeper removes the objects, then the rows, of takes deleted for more than Grace and of uploads left pending for
// more than UploadTTL.
type Sweeper struct {
	pool  *pgxpool.Pool
	store storage.Store
}

// NewSweeper returns a Sweeper.
func NewSweeper(pool *pgxpool.Pool, store storage.Store) *Sweeper {
	return &Sweeper{pool: pool, store: store}
}

// Sweep removes one batch as System and returns how many takes it removed. It only ever deletes a key under its own
// take's owner prefix u/<owner_id>/ (anything else is logged and left, row included) and never a key another live
// take still points at, nor (API 1.31) a take one of its owner's voices keeps as its clip (deleting the voice frees it
// for a later sweep; contracts/README.md, Voices: cloned voices). A video's poster goes with its MP4 (a pending
// import's from its import_wait), its thumbnail (API 1.48) and frame grid (1.104) with it, the LLM thumbnails a judge
// or an ask run made of it (u/<owner_id>/llm/thumbs/, a copy of the take) unless one shows the same of a live take,
// its Revoice stems unless another live take's scan names them, and its MP3 and WAV copies (API 1.131). The objects go
// first: a failure keeps the rows for the next sweep. A frame take made before API 1.48 may share its key with its
// video's last frame: neither is swept while the other is live (ponytail: scans video->'last'; an index if sweeps slow).
func (s *Sweeper) Sweep(ctx context.Context) (int, error) {
	removed := 0
	err := common.System(ctx, s.pool, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, `SELECT t.id::text, t.owner_id::text, t.key, t.video->'poster'->>'key', t.video->'last'->>'key',
			t.thumb->>'key', t.facts->>'key', t.import_wait->'video'->'poster'->>'content_type', t.svg->>'key', t.score->>'key',
			t.score->'midi'->>'key', t.score->'musicxml'->>'key', t.state->>'key' FROM takes t
			WHERE (t.deleted_at < clock_timestamp() - make_interval(secs => $1)
				OR (NOT t.ready AND t.created_at < clock_timestamp() - make_interval(secs =>
					CASE WHEN t.source = 'import' THEN $4::float8 ELSE $2::float8 END)))
			AND NOT EXISTS (SELECT 1 FROM takes o WHERE o.key = t.key AND o.id <> t.id AND o.deleted_at IS NULL)
			AND NOT EXISTS (SELECT 1 FROM takes o WHERE o.id <> t.id AND o.deleted_at IS NULL
				AND (o.video->'last'->>'key' = t.key OR o.key = t.video->'last'->>'key'))
			AND NOT EXISTS (SELECT 1 FROM library_items l WHERE l.owner_id = t.owner_id AND l.kind = 'voice'
				AND l.voice->'clip'->>'take_id' = t.id::text)
			ORDER BY t.created_at LIMIT $3 FOR UPDATE SKIP LOCKED`, Grace.Seconds(), UploadTTL.Seconds(), sweepBatch,
			ImportLink.Seconds())
		found, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct {
			ID, Owner, Key      string
			Poster, Last, Thumb *string
			Grid                *string // API 1.104: a video's frame grid (Take facts)
			WaitPoster          *string // a pending video import's poster type (import_wait)
			Svg                 *string // API 1.153: an SVG take's .svg
			Score               *string // API 1.162: a YuE2 take's .abc
			Midi, MusicXML      *string // API 1.170: an ACE Music score's exports
			State               *string // API 1.170: an ACE Music take's Retake state
		}])
		if err != nil {
			return err
		}
		var ids, keys []string
		for _, row := range found {
			bad := func(key string) bool { return !common.Owns(row.Owner, key) || strings.HasSuffix(key, "/") }
			if bad(row.Key) || (row.Poster != nil && bad(*row.Poster)) || (row.Last != nil && bad(*row.Last)) ||
				(row.Thumb != nil && bad(*row.Thumb)) || (row.Grid != nil && bad(*row.Grid)) || (row.Svg != nil && bad(*row.Svg)) ||
				(row.Score != nil && bad(*row.Score)) || slices.ContainsFunc([]*string{row.Midi, row.MusicXML, row.State},
				func(k *string) bool { return k != nil && bad(*k) }) {
				log.Printf("take sweep: take %s key outside u/%s/, left alone", row.ID, row.Owner)
				continue
			}
			ids, keys = append(ids, row.ID), append(keys, row.Key)
			if row.Poster != nil {
				keys = append(keys, *row.Poster)
			}
			if row.Last != nil { // API 1.17: the stored last frame (a frame take is a copy of it, never this object)
				keys = append(keys, *row.Last)
			}
			if row.Thumb != nil { // API 1.48: its thumbnail, never shared with another take
				keys = append(keys, *row.Thumb)
			}
			if row.Grid != nil { // API 1.104: its frame grid, never shared either
				keys = append(keys, *row.Grid)
			}
			if row.Svg != nil { // API 1.153: its .svg, never shared either
				keys = append(keys, *row.Svg)
			}
			if row.Score != nil { // API 1.162: its .abc, never shared either
				keys = append(keys, *row.Score)
			}
			for _, k := range []*string{row.Midi, row.MusicXML, row.State} { // API 1.170: ACE Music's side files
				if k != nil {
					keys = append(keys, *k)
				}
			}
			if row.Poster == nil && row.WaitPoster != nil && dto.UploadTypes[*row.WaitPoster] != "" &&
				strings.HasSuffix(row.Key, ".mp4") { // an import that never completed
				keys = append(keys, posterKey(row.Key, &dto.ImportImage{ContentType: *row.WaitPoster}))
			}
		}
		if len(ids) == 0 {
			return nil
		}
		for _, linked := range []func(context.Context, pgx.Tx, []string) ([]string, error){sweptThumbs, sweptStems, sweptAudio} {
			more, err := linked(ctx, tx, ids)
			if err != nil {
				return err
			}
			keys = append(keys, more...)
		}
		if err := s.store.Delete(ctx, keys...); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM takes WHERE id = ANY($1::uuid[])`, ids)
		removed = int(tag.RowsAffected())
		return err
	})
	return removed, err
}

// sweptThumbs are the LLM thumbnail keys the decisions (decisions.data seen[]) and the ask runs (runs.answer seen[])
// saw of the takes ids, under their owner's u/<owner_id>/llm/thumbs/, that neither shows of a take not deleted.
// ponytail: scans the owner's decisions and answered runs for the shared check; a thumbs table keyed by take if slow.
func sweptThumbs(ctx context.Context, tx pgx.Tx, ids []string) ([]string, error) {
	rows, _ := tx.Query(ctx, `WITH seen AS (
			SELECT d.owner_id, s->>'take_id' AS take_id, s->>'key' AS key FROM decisions d, jsonb_array_elements(d.data->'seen') s
			WHERE d.owner_id IN (SELECT owner_id FROM takes WHERE id = ANY($1::uuid[]))
			UNION ALL
			SELECT r.owner_id, s->>'take_id', s->>'key' FROM runs r, jsonb_array_elements(r.answer->'seen') s
			WHERE r.owner_id IN (SELECT owner_id FROM takes WHERE id = ANY($1::uuid[])) AND jsonb_typeof(r.answer->'seen') = 'array')
		SELECT DISTINCT s.key FROM seen s WHERE s.take_id = ANY($1::uuid[]::text[])
		AND starts_with(s.key, 'u/' || s.owner_id::text || '/llm/thumbs/')
		AND NOT EXISTS (SELECT 1 FROM seen o JOIN takes t ON t.id::text = o.take_id AND t.deleted_at IS NULL
			WHERE o.owner_id = s.owner_id AND o.key = s.key)`, ids)
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// sweptStems are the Revoice stems the scans of the takes ids name (takes.speakers.<separator>.scan.stems), under
// their owner's u/<owner_id>/revoice/, that no other live take's scan names (one file and etag: one stem pair).
func sweptStems(ctx context.Context, tx pgx.Tx, ids []string) ([]string, error) {
	rows, _ := tx.Query(ctx, `WITH named AS (
			SELECT t.id, t.owner_id, t.deleted_at, st.value AS key FROM takes t, jsonb_each(t.speakers) sp,
				jsonb_each_text(CASE WHEN jsonb_typeof(sp.value->'scan'->'stems') = 'object' THEN sp.value->'scan'->'stems' END) st
			WHERE t.owner_id IN (SELECT owner_id FROM takes WHERE id = ANY($1::uuid[])) AND jsonb_typeof(t.speakers) = 'object'
			AND jsonb_typeof(sp.value) = 'object')
		SELECT DISTINCT n.key FROM named n WHERE n.id = ANY($1::uuid[])
		AND starts_with(n.key, 'u/' || n.owner_id::text || '/revoice/')
		AND NOT EXISTS (SELECT 1 FROM named o WHERE o.key = n.key AND o.id <> ALL($1::uuid[]) AND o.deleted_at IS NULL)`, ids)
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// sweptAudio are the MP3 and WAV copies of the takes ids (API 1.131: audio media jobs of source_take_id), each
// u/<owner_id>/audio/<job_id>/audio.<format>.
func sweptAudio(ctx context.Context, tx pgx.Tx, ids []string) ([]string, error) {
	rows, _ := tx.Query(ctx, `SELECT 'u/' || owner_id::text || '/audio/' || id::text || '/audio.' || format FROM media_jobs
		WHERE kind = 'audio' AND source_take_id = ANY($1::uuid[]) AND format IN ('mp3', 'wav')`, ids)
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Run sweeps every minute until ctx ends.
func (s *Sweeper) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
		if _, err := s.Sweep(ctx); err != nil && ctx.Err() == nil {
			log.Printf("take sweep: %v", err)
		}
	}
}
