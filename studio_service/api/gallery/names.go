package gallery

import (
	"cmp"
	"context"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/common"
)

// Name stacks (API 1.138; contracts/README.md, Name stacks): takes of one kind whose titles match once their trailing
// version or take marker is removed, spaces and case ignored. The rule is read when GET /takes?group=name is asked
// for, never stored, so it exists twice: here (NameOf, NameKey) and as SQL (nameKeySQL) that the database groups by.
// Both run the same pattern text, written to mean the same in Go's RE2 and Postgres's ARE: ASCII classes only (no \s,
// \d or (?i), whose sets differ), one match anchored at the end, whose span both engines find alike (the leftmost
// start; the end is the text's end).

// space is the whitespace the rule knows: ASCII only, the same set in both engines.
const space = `[ \t\n\v\f\r]`

// markers matches a title's trailing markers, as many as stack up: `_v2`, ` v3`, `-final`, ` final`, `_001` (three
// digits or more; a shorter digit run is a name, so shot_01 and shot_10 stay apart), `(1)`, `copy`, `take 2`. Each
// but `(1)` follows a space, `_` or `-`.
const markers = `(?:[ \t\n\v\f\r_-]+(?:[vV][0-9]+|[fF][iI][nN][aA][lL]|[0-9]{3,}|[cC][oO][pP][yY]|[tT][aA][kK][eE][ \t\n\v\f\r_-]*[0-9]+)` +
	`|` + space + `*\([0-9]+\))+` + space + `*$`

var (
	markersRe = regexp.MustCompile(markers)
	spaceRe   = regexp.MustCompile(space + `+`)
)

// nameSQL and nameKeySQL are NameOf and NameKey of the title of takes aliased t, in SQL. nameKeyArgSQL is NameKey of
// a name_key parameter: the rule normalises both sides, so a stack.name (any member's form) opens its group.
const (
	nameSQL       = `coalesce(nullif(regexp_replace(t.title, '` + markers + `', ''), ''), t.title)`
	nameKeySQL    = `lower(regexp_replace(` + nameSQL + `, '` + space + `+', '', 'g'))`
	nameKeyArg    = `coalesce(nullif(regexp_replace($?, '` + markers + `', ''), ''), $?)`
	nameKeyArgSQL = `lower(regexp_replace(` + nameKeyArg + `, '` + space + `+', '', 'g'))`
)

// NameOf is a title with its trailing markers removed (shot_01_v2_final → shot_01): a name stack's shared name. A
// title that is nothing but markers stays whole.
func NameOf(title string) string {
	if name := markersRe.ReplaceAllString(title, ""); name != "" {
		return name
	}
	return title
}

// NameKey is what takes of one kind stack on: NameOf without its spaces, lowercased.
func NameKey(title string) string {
	return strings.ToLower(spaceRe.ReplaceAllString(NameOf(title), ""))
}

// names is List with group=name (API 1.138; contracts/README.md, Name stacks): the takes matching conds grouped by
// kind and NameKey, each group its cover (the newest starred, else the newest) with its count and shared name (the
// cover's NameOf), the groups by their newest member (oldest: their oldest; starred: one with a starred member first;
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
	}
	paged := ""
	if len(page) > 0 {
		paged = ` WHERE ` + strings.Join(page, " AND ")
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + `, g.n::int, ` + at + `, g.starred, g.key, g.kind FROM (
		SELECT DISTINCT ON (k.key, t.kind) t.id AS cover, k.key, t.kind, count(*) OVER w AS n,
			max(t.created_at) OVER w AS newest, min(t.created_at) OVER w AS oldest, bool_or(t.starred) OVER w AS starred
		FROM takes t CROSS JOIN LATERAL (SELECT ` + nameKeySQL + ` AS key) k WHERE ` + strings.Join(conds, " AND ") + `
		WINDOW w AS (PARTITION BY k.key, t.kind)
		ORDER BY k.key, t.kind, t.starred DESC, t.created_at DESC, t.id DESC
	) g JOIN takes t ON t.id = g.cover` + paged + ` ORDER BY ` + order + ` LIMIT $` + strconv.Itoa(len(args))

	type cover struct {
		model.Take
		Count               int
		At                  time.Time
		Starred             bool
		GroupKey, GroupKind string
	}
	out := dto.TakePage{Takes: []dto.Take{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, query, args...)
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[cover])
		if len(list) > filter.Limit {
			list = list[:filter.Limit]
			last := list[len(list)-1]
			next := cursor{CreatedAt: last.At, Order: cmp.Or(filter.Order, "newest"), Starred: last.Starred, Name: last.GroupKey,
				Kind: last.GroupKind, Group: "name"}.encode()
			out.NextCursor = &next
		}
		for _, row := range list {
			take := s.takeDTO(row.Take)
			take.Stack = &dto.TakeStack{Count: row.Count, Name: NameOf(row.Title)}
			out.Takes = append(out.Takes, take)
		}
		return err
	})
	return out, err
}
