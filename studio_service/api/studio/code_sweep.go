package studio

import (
	"context"
	"errors"
	"log"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/common"
)

// The code-folder sweep (contracts/README.md, Code shots: the writer, HTTP): a folder is left alone until its newest
// file is CodeSweepAge old (a run being made copies its in/ before its row commits).
const (
	CodeSweepAge   = time.Hour
	codeSweepEvery = 10 * time.Minute
	codeSweepBatch = 100 // folders changed per pass
)

// SweepCode tidies the code folders u/<owner>/code/<run>/ as System and returns how many it changed (at most
// codeSweepBatch). A run deleted, gone (its session deleted) or never made: the whole folder, or all but bundle.zip,
// manifest.json and in/ while a take of it is live (or deleted under gallery.Grace ago: Download code, Edit). A live
// run: a succeeded one's chunks/ (the take holds the clip), and all but its stills/ once no take of it is left; a
// failed or cancelled one's chunks/ chunkTTL after it ended (a retry before then resumes). A store error is logged
// and the folder left for the next pass. ponytail: lists every owner's code/ each pass; a folders table if it slows.
func (s *Service) SweepCode(ctx context.Context, now time.Time, chunkTTL time.Duration) (int, error) {
	var owners []string
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, `SELECT owner_id::text FROM sessions UNION SELECT owner_id::text FROM runs
			UNION SELECT owner_id::text FROM takes`)
		var err error
		owners, err = pgx.CollectRows(rows, pgx.RowTo[string])
		return err
	})
	if err != nil {
		return 0, err
	}
	changed := 0
	var failed error
	for _, owner := range owners {
		if changed >= codeSweepBatch {
			break
		}
		n, err := s.sweepOwnerCode(ctx, owner, now, chunkTTL, codeSweepBatch-changed)
		changed += n
		if err != nil {
			log.Printf("code sweep: %s: %v", owner, err)
			failed = errors.Join(failed, err)
		}
	}
	return changed, failed
}

func (s *Service) sweepOwnerCode(ctx context.Context, owner string, now time.Time, chunkTTL time.Duration, budget int) (int, error) {
	prefix := "u/" + owner + "/code/"
	folders := map[string][]storage.Info{}
	for info, err := range s.store.List(ctx, prefix) {
		if err != nil {
			return 0, err
		}
		if run, _, ok := strings.Cut(strings.TrimPrefix(info.Key, prefix), "/"); ok && utility.IsUUID(run) {
			folders[run] = append(folders[run], info)
		}
	}
	if len(folders) == 0 {
		return 0, nil
	}
	type state struct {
		ID     string
		Status *string
		Gone   bool
		Ended  *time.Time
		Take   bool
	}
	var states []state
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, `SELECT f.id::text, r.status, r.id IS NULL OR r.deleted_at IS NOT NULL, r.finished_at,
			EXISTS (SELECT 1 FROM takes t WHERE t.run_id = f.id AND t.owner_id = $2
				AND (t.deleted_at IS NULL OR t.deleted_at > $3::timestamptz - make_interval(secs => $4)))
			FROM unnest($1::uuid[]) f(id) LEFT JOIN runs r ON r.id = f.id AND r.owner_id = $2`,
			slices.Sorted(maps.Keys(folders)), owner, now, gallery.Grace.Seconds())
		var err error
		states, err = pgx.CollectRows(rows, pgx.RowToStructByPos[state])
		return err
	})
	if err != nil {
		return 0, err
	}
	changed := 0
	var failed error
	for _, st := range states {
		if changed >= budget {
			break
		}
		infos := folders[st.ID]
		if now.Sub(slices.MaxFunc(infos, func(a, b storage.Info) int { return a.LastModified.Compare(b.LastModified) }).LastModified) < CodeSweepAge {
			continue
		}
		run := prefix + st.ID + "/"
		bundle := func(key string) bool {
			return key == run+"bundle.zip" || key == run+"manifest.json" || strings.HasPrefix(key, run+"in/")
		}
		chunks := func(key string) bool { return strings.HasPrefix(key, run+"chunks/") }
		var drop func(key string) bool
		switch {
		case st.Gone && st.Take:
			drop = func(key string) bool { return !bundle(key) }
		case st.Gone:
			drop = func(string) bool { return true }
		case *st.Status == "succeeded" && !st.Take:
			drop = func(key string) bool { return !strings.HasPrefix(key, run+"stills/") }
		case *st.Status == "succeeded",
			(*st.Status == "failed" || *st.Status == "cancelled") && st.Ended != nil && now.Sub(*st.Ended) > chunkTTL:
			drop = chunks
		default:
			continue
		}
		var keys []string
		for _, info := range infos {
			if drop(info.Key) {
				keys = append(keys, info.Key)
			}
		}
		if len(keys) == 0 {
			continue
		}
		if err := s.deleteKeys(ctx, keys); err != nil {
			log.Printf("code %s: sweep: %v", st.ID, err)
			failed = errors.Join(failed, err)
			continue
		}
		changed++
	}
	return changed, failed
}

// deleteKeys deletes keys 500 at a time.
func (s *Service) deleteKeys(ctx context.Context, keys []string) error {
	for i := 0; i < len(keys); i += 500 {
		if err := s.store.Delete(ctx, keys[i:min(i+500, len(keys))]...); err != nil {
			return err
		}
	}
	return nil
}

// RunCodeSweep runs SweepCode every 10 minutes until ctx ends; chunkTTL is CODE_CHUNKS_DAYS.
func (s *Service) RunCodeSweep(ctx context.Context, chunkTTL time.Duration) {
	tick := time.NewTicker(codeSweepEvery)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if n, err := s.SweepCode(ctx, time.Now(), chunkTTL); err != nil && ctx.Err() == nil {
				log.Printf("code sweep: %d changed; %v (left for the next pass)", n, err)
			}
		}
	}
}
