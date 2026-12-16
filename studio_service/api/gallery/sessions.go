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
// no session (key "") last — then by the list's order inside. A session's rank is its newest take made by the first
// page's time (asof, kept in the cursor; a session with only newer takes ranks by its newest), so a take made while
// paging never moves a session across the cursor. The page carries its sessions' groups. ponytail: the window runs
// over every matching take per page, as names does; a groups table if galleries grow far past thousands.
func (s *Service) sessions(ctx context.Context, caller common.Caller, filter Filter, conds []string, args []any) (dto.TakePage, error) {
	var asof any // nil: the first page, now()
	if filter.After != nil {
		asof = *filter.After.AsOf
	}
	args = append(args, asof)
	at := "$" + strconv.Itoa(len(args)) + "::timestamptz"
	paged := ""
	if after := filter.After; after != nil {
		cond, values := takeAfter(filter.Order, after)
		// the cursor's own session: its takes after its take; another: no session after a session, else in the same
		// class (key = '') a lower rank, or the same rank and a lower key
		cond = `(g.key = $?::text AND ` + cond + ` OR g.key <> $?::text AND (g.key = '' AND $?::text <> ''
			OR (g.key = '') = ($?::text = '') AND (g.rank < $? OR g.rank = $? AND g.key < $?::text)))`
		key := after.Session
		values = append([]any{key}, append(values, key, key, key, *after.GroupAt, *after.GroupAt, key)...)
		for _, value := range values {
			args = append(args, value)
			cond = strings.Replace(cond, "$?", "$"+strconv.Itoa(len(args)), 1)
		}
		paged = ` WHERE ` + cond
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + `, g.key, g.rank, g.n::int, g.asof FROM (
		SELECT t.id, coalesce(t.session_id::text, '') AS key, count(*) OVER w AS n, a.asof,
			coalesce(max(t.created_at) FILTER (WHERE t.created_at <= a.asof) OVER w, max(t.created_at) OVER w) AS rank
		FROM takes t CROSS JOIN (SELECT coalesce(` + at + `, now()) AS asof) a WHERE ` + strings.Join(conds, " AND ") + `
		WINDOW w AS (PARTITION BY t.session_id)
	) g JOIN takes t ON t.id = g.id` + paged + ` ORDER BY g.key = '', g.rank DESC, g.key DESC, ` + takeOrder(filter.Order) +
		` LIMIT $` + strconv.Itoa(len(args))

	type row struct {
		model.Take
		Key   string
		Rank  time.Time
		Count int
		AsOf  time.Time
	}
	out := dto.TakePage{Takes: []dto.Take{}, Groups: &[]dto.TakeGroup{}}
	groups := out.Groups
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
				Name: last.Title, Length: lengthOf(last.Take), Group: "session", Session: last.Key, GroupAt: &last.Rank, AsOf: &last.AsOf}.encode()
			out.NextCursor = &next
		}
		var ids []string
		for _, r := range list {
			out.Takes = append(out.Takes, s.takeDTO(r.Take))
			if n := len(*groups); n == 0 || groupKey((*groups)[n-1]) != r.Key {
				group := dto.TakeGroup{Count: r.Count}
				if r.Key != "" {
					group.SessionID = &r.Key
					ids = append(ids, r.Key)
				}
				*groups = append(*groups, group)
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
		for i, group := range *groups {
			if group.SessionID != nil {
				(*groups)[i].Title, (*groups)[i].Place = named[*group.SessionID].Title, named[*group.SessionID].Place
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
