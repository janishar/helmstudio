package migrations

import (
	"context"
	"database/sql"

	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/pressly/goose/v3"
)

// Mix buses (API 1.158, plan 68 "Migration"; owner, 2026-12-09: "Once, all mixes"): every stored mix document, current
// and every revision, upgraded once to the bus shape by mixer.Upgrade (the code create_mix's old-shape doc goes
// through): FX 1 "Reverb" with the old room, each reverb send and lane on it, each 3-band EQ as 8 bands, every value
// kept; a render of it is the same graph as before. A Go migration so the shape has one writer. As System (forced
// row-level security; set_config is local to this transaction). Down keeps the new shape (no way back).
func init() { goose.AddMigrationContext(upMixBuses, downMixBuses) }

func upMixBuses(ctx context.Context, tx *sql.Tx) error {
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.role', 'system', true)`); err != nil {
		return err
	}
	for _, q := range []struct{ read, write string }{
		{`SELECT id::text, 0, doc FROM mixes`, `UPDATE mixes SET doc = $3 WHERE id = $1::uuid AND $2::int = 0`},
		{`SELECT mix_id::text, revision, doc FROM mix_revisions`,
			`UPDATE mix_revisions SET doc = $3 WHERE mix_id = $1::uuid AND revision = $2`},
	} {
		type row struct {
			id  string
			rev int
			doc []byte
		}
		// ponytail: every row read into memory at once (at most 100 mixes a user, 100 revisions a mix); page by id
		// if a store ever grows past that
		rows, err := tx.QueryContext(ctx, q.read)
		if err != nil {
			return err
		}
		var all []row
		for rows.Next() {
			var r row
			if err := rows.Scan(&r.id, &r.rev, &r.doc); err != nil {
				rows.Close()
				return err
			}
			all = append(all, r)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, r := range all {
			doc, changed, err := mixer.Upgrade(r.doc)
			if err != nil || !changed {
				continue // never: every stored document was checked; one that does not parse stays as it is
			}
			if _, err := tx.ExecContext(ctx, q.write, r.id, r.rev, doc); err != nil {
				return err
			}
		}
	}
	return nil
}

func downMixBuses(context.Context, *sql.Tx) error { return nil }
