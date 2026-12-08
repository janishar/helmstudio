package gallery

import (
	"cmp"
	"context"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/common"
)

// Name stacks (API 1.139; contracts/README.md, Name stacks): takes of one kind whose titles match once a known media
// file extension and then their trailing version, take or copy markers are removed, spaces and case ignored. The rule
// is read when GET /takes?group=name or name_key is asked for, never stored, and lives here only, as SQL.

// ext is a trailing image, video or audio file extension, removed before the markers.
const ext = `\.(?:png|jpe?g|webp|gif|bmp|tiff?|heic|heif|avif|mp4|mov|m4v|webm|mkv|avi|wav|mp3|flac|ogg|oga|opus|m4a|aac|aiff?)\s*$`

// markers matches a title's trailing markers, as many as stack up (case ignored): `_v2` and ` v3`, `take 2`,
// `copy 2`; `final` and `copy` only after a `_` or `-` (`_final`, ` - copy`: "Grand final" and "Photo copy" are
// names); `(1)` and `(copy)`. A bare digit run is a name (owner, 2026-12-06): IMG_0001 and IMG_0002 stay apart.
const markers = `(?:[\s_-]+(?:v[0-9]+|take[\s_-]*[0-9]+|copy[\s_-]*[0-9]+)|\s*[_-][\s_-]*(?:final|copy)|\s*\((?:[0-9]+|copy)\))+\s*$`

// edit is what the app joins after a name with " · " (a board's "Board · Block", an edit's " · trimmed 0:30.00–1:30.00",
// " · revoiced"), removed first from the first " · ": takes of one board or source stack by name (owner, 2026-12-06:
// "same label why not in same tag", "the keeper and the seal why not is same stack in tag mode").
const edit = `\s+·\s+.*$`

// nameOf is SQL for the shared name of the text x: x up to its first " · ", without extension and markers; x whole when
// nothing is left.
func nameOf(x string) string {
	bare := `regexp_replace(regexp_replace(` + x + `, '` + edit + `', '', 'i'), '` + ext + `', '', 'i')`
	return `coalesce(nullif(regexp_replace(` + bare + `, '` + markers + `', '', 'i'), ''), ` + x + `)`
}

// keyOf is SQL for what the text x stacks on: nameOf(x) without whitespace, lowercased.
func keyOf(x string) string { return `lower(regexp_replace(` + nameOf(x) + `, '\s+', '', 'g'))` }

// takeKey is the key of takes aliased t; a blank title is its own key (a key never holds a space). nameKeyArgSQL is
// the key of a name_key parameter: the rule normalises both sides, so any member's stack.name opens its group.
var (
	takeKey       = `coalesce(nullif(` + keyOf("t.title") + `, ''), ' ' || t.id)`
	nameKeyArgSQL = `(SELECT ` + keyOf("a.v") + ` FROM (SELECT $?::text) a(v))`
)

// names is List with group=name (API 1.139; contracts/README.md, Name stacks): the takes matching conds grouped by
// kind and takeKey, each group its cover (the newest starred, else the newest) with its count and shared name (the
// cover's nameOf), the groups by their newest member (oldest: their oldest; starred: one with a starred member first;
// name: the key), then the key and kind. ponytail: the window computes every matching take's key per page, as stacks
// does; an expression index if galleries grow far past thousands.
func (s *Service) names(ctx context.Context, caller common.Caller, filter Filter, conds []string, args []any) (dto.TakePage, error) {
	var page []string
	add := func(cond string, values ...any) {
		for _, value := range values {
			args = append(args, value)
			cond = strings.Replace(cond, "$?", "$"+strconv.Itoa(len(args)), 1)
		}
		page = append(page, cond)
	}
	at, order := `g.newest`, `g.newest DESC, g.key DESC, g.kind DESC`
	if after := filter.After; after != nil {
		switch filter.Order {
		case "oldest":
			add(`(g.oldest, g.key, g.kind) > ($?, $?, $?)`, after.CreatedAt, after.Name, after.Kind)
		case "starred":
			add(`(g.starred::int, g.newest, g.key, g.kind) < ($?::int, $?, $?, $?)`, map[bool]int{true: 1}[after.Starred],
				after.CreatedAt, after.Name, after.Kind)
		case "name":
			add(`(g.key, g.kind) > ($?, $?)`, after.Name, after.Kind)
		case "longest":
			add(`(`+lengthSQL+`, g.newest, g.key, g.kind) < ($?::float8, $?, $?, $?)`, after.Length, after.CreatedAt, after.Name,
				after.Kind)
		default:
			add(`(g.newest, g.key, g.kind) < ($?, $?, $?)`, after.CreatedAt, after.Name, after.Kind)
		}
	}
	switch filter.Order {
	case "oldest":
		at, order = `g.oldest`, `g.oldest, g.key, g.kind`
	case "starred":
		order = `g.starred DESC, ` + order
	case "name":
		order = `g.key, g.kind`
	case "longest":
		order = lengthSQL + ` DESC, ` + order
	}
	paged := ""
	if len(page) > 0 {
		paged = ` WHERE ` + strings.Join(page, " AND ")
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + `, g.n::int, ` + at + `, g.starred, g.key, g.kind, ` + nameOf("t.title") + ` FROM (
		SELECT DISTINCT ON (k.key, t.kind) t.id AS cover, k.key, t.kind, count(*) OVER w AS n,
			max(t.created_at) OVER w AS newest, min(t.created_at) OVER w AS oldest, bool_or(t.starred) OVER w AS starred
		FROM takes t CROSS JOIN LATERAL (SELECT ` + takeKey + ` AS key) k WHERE ` + strings.Join(conds, " AND ") + `
		WINDOW w AS (PARTITION BY k.key, t.kind)
		ORDER BY k.key, t.kind, t.starred DESC, t.created_at DESC, t.id DESC
	) g JOIN takes t ON t.id = g.cover` + paged + ` ORDER BY ` + order + ` LIMIT $` + strconv.Itoa(len(args))

	type cover struct {
		model.Take
		Count               int
		At                  time.Time
		Starred             bool
		GroupKey, GroupKind string
		Name                string
	}
	out := dto.TakePage{Takes: []dto.Take{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, query, args...)
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[cover])
		if len(list) > filter.Limit {
			list = list[:filter.Limit]
			last := list[len(list)-1]
			next := cursor{CreatedAt: last.At, Order: cmp.Or(filter.Order, "newest"), Starred: last.Starred, Name: last.GroupKey,
				Kind: last.GroupKind, Group: "name", Length: lengthOf(last.Take)}.encode()
			out.NextCursor = &next
		}
		for _, row := range list {
			take := s.takeDTO(row.Take)
			take.Stack = &dto.TakeStack{Count: row.Count, Name: row.Name}
			out.Takes = append(out.Takes, take)
		}
		return err
	})
	return out, err
}
