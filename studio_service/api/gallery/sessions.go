package gallery

import (
	"cmp"
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/common"
)

// sessions is List with group=session (API 1.172; contracts/README.md, Session groups): every take matching conds,
// ordered by its session — sessions by their newest matching take, newest first, then the session id; the takes with
// no session (key "") last — then by the list's order inside. The page carries its sessions' groups. ponytail: the
// window runs over every matching take per page, as names does; an index on (session_id, created_at) already serves
// the plain list, a groups table if galleries grow far past thousands.
func (s *Service) sessions(ctx context.Context, caller common.Caller, filter Filter, conds []string, args []any) (dto.TakePage, error) {
	paged := ""
	if after := filter.After; after != nil {
		cond, values := takeAfter(filter.Order, after)
		// a session's rows sort as (key = '', newest DESC, key DESC): after the cursor's session comes no session; in
		// its own class an older session, or the same session's takes after its take
		at := []any{after.Session, after.Session, *after.GroupAt, *after.GroupAt, after.Session, after.Session}
		cond = `(g.key = '' AND $?::text <> '' OR (g.key = '') = ($?::text = '') AND (g.newest < $? OR g.newest = $? AND
			(g.key < $?::text OR g.key = $?::text AND ` + cond + `)))`
		for _, value := range append(at, values...) {
			args = append(args, value)
			cond = strings.Replace(cond, "$?", "$"+strconv.Itoa(len(args)), 1)
		}
		paged = ` WHERE ` + cond
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + `, g.key, g.newest, g.n::int FROM (
		SELECT t.id, coalesce(t.session_id::text, '') AS key, max(t.created_at) OVER w AS newest, count(*) OVER w AS n
		FROM takes t WHERE ` + strings.Join(conds, " AND ") + `
		WINDOW w AS (PARTITION BY t.session_id)
	) g JOIN takes t ON t.id = g.id` + paged + ` ORDER BY g.key = '', g.newest DESC, g.key DESC, ` + takeOrder(filter.Order) +
		` LIMIT $` + strconv.Itoa(len(args))

	type row struct {
		model.Take
		Key    string
		Newest time.Time
		Count  int
	}
	out := dto.TakePage{Takes: []dto.Take{}, Groups: []dto.TakeGroup{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, query, args...)
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
		if err != nil {
			return err
		}
		if len(list) > filter.Limit {
			list = list[:filter.Limit]
			last := list[len(list)-1]
			next := cursor{CreatedAt: last.CreatedAt, ID: last.ID, Order: cmp.Or(filter.Order, "newest"), Starred: last.Starred,
				Name: last.Title, Length: lengthOf(last.Take), Group: "session", Session: last.Key, GroupAt: &last.Newest}.encode()
			out.NextCursor = &next
		}
		var ids []string
		for _, r := range list {
			out.Takes = append(out.Takes, s.takeDTO(r.Take))
			if n := len(out.Groups); n == 0 || groupKey(out.Groups[n-1]) != r.Key {
				group := dto.TakeGroup{Count: r.Count}
				if r.Key != "" {
					group.SessionID = &r.Key
					ids = append(ids, r.Key)
				}
				out.Groups = append(out.Groups, group)
			}
		}
		if len(ids) == 0 {
			return nil
		}
		// each session's title and place, as model.PlaceCol has a Create take's (a deleted board's session: no place)
		found, _ := tx.Query(ctx, `SELECT DISTINCT ON (s.id) s.id::text, left(CASE WHEN m.id IS NOT NULL AND m.deleted_at IS NULL
				THEN m.name ELSE s.title END, 200),
			CASE WHEN m.id IS NULL THEN jsonb_build_object('kind', 'create', 'id', s.id, 'title', left(s.title, 200))
				WHEN m.deleted_at IS NULL THEN jsonb_build_object('kind', 'magic', 'id', m.id, 'title', left(m.name, 200)) END
			FROM sessions s LEFT JOIN magic_boards m ON m.session_id = s.id WHERE s.id = ANY($1::uuid[])
			ORDER BY s.id, m.deleted_at NULLS FIRST`, ids)
		named := map[string]dto.TakeGroup{}
		var id, title string
		var place []byte
		if _, err := pgx.ForEachRow(found, []any{&id, &title, &place}, func() error {
			group := dto.TakeGroup{Title: title}
			if place != nil {
				group.Place = &dto.TakePlace{}
				if err := json.Unmarshal(place, group.Place); err != nil {
					return err
				}
			}
			named[id] = group
			return nil
		}); err != nil {
			return err
		}
		for i, group := range out.Groups {
			if group.SessionID != nil {
				out.Groups[i].Title, out.Groups[i].Place = named[*group.SessionID].Title, named[*group.SessionID].Place
			}
		}
		return nil
	})
	return out, err
}

// groupKey is a group's session id, "" for no session.
func groupKey(g dto.TakeGroup) string {
	if g.SessionID == nil {
		return ""
	}
	return *g.SessionID
}
