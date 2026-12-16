// Package gallery: the caller's takes (/v1/studio/takes, /sessions/{id}/takes), uploads (/v1/studio/uploads), the
// take the projector stores for each run output (Record) and the sweep that removes deleted and abandoned objects.
package gallery

import (
	"cmp"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/gallery/model"
	"github.com/helmstudio/studio_service/api/lora"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// errNotFound answers an unknown, malformed, deleted or another user's id alike.
var errNotFound = network.NewNotFoundError("not found", nil)

// UploadLink is how long an upload's PUT link lasts; UploadTTL how long a pending upload may wait for its complete.
const (
	UploadLink = 15 * time.Minute
	UploadTTL  = time.Hour
)

// visible is the condition of a take the caller can see: not deleted and, for an upload, completed.
const visible = `t.deleted_at IS NULL AND t.ready`

// Find returns a template or one of the caller's workflows with the schemas of its kinds and its stored version (nil
// for a template); an error that is a 404 when there is none (studio's FindWorkflow).
type Find func(ctx context.Context, caller common.Caller, id string) (registry.Workflow, *int, error)

// Service owns the takes table. signer makes the links (GET for takes, PUT for uploads), store is read to check an
// upload, registry tells whether the watches have loaded, find has the workflows reuse and "Use in…" read.
type Service struct {
	db       *pgxpool.Pool
	signer   *common.Signer
	store    storage.Store
	registry *registry.Registry
	find     Find
	offers   Offerable
	measure  Measure
	deleted  Deleted
	// mediaTools is the media-tools container's address (API 1.160: an Apple Lossless upload's conversion)
	mediaTools string
}

// SetMediaTools sets the media-tools address an Apple Lossless m4a is converted at (API 1.160).
func (s *Service) SetMediaTools(url string) { s.mediaTools = url }

// Offerable lists the workflows "Use in…" may offer, in offer order (studio's Offerable; API 1.19).
type Offerable func(ctx context.Context, caller common.Caller) ([]registry.Workflow, error)

// SetOffers sets where GET /takes/{id}/uses reads its workflows.
func (s *Service) SetOffers(offers Offerable) { s.offers = offers }

// Measure measures the owner's takes of ids without facts on demand and answers a plain note when they are not made
// ("" when none: studio's MeasureFacts; API 1.108).
type Measure func(ctx context.Context, owner string, ids []string) string

// SetMeasure sets how GET /takes/{id} measures a take's facts on demand for the Assistant and helm mcp.
func (s *Service) SetMeasure(measure Measure) { s.measure = measure }

// Deleted runs in a take delete's transaction, after the take is soft-deleted (studio's: a Slow-mo fill version's
// clips and blocks go back to their original, API 1.168).
type Deleted func(ctx context.Context, tx pgx.Tx, ownerID, takeID string) error

// SetDeleted sets what a take delete also does.
func (s *Service) SetDeleted(deleted Deleted) { s.deleted = deleted }

// NewService returns the service.
func NewService(db *pgxpool.Pool, signer *common.Signer, store storage.Store, registry *registry.Registry, find Find) *Service {
	return &Service{db: db, signer: signer, store: store, registry: registry, find: find}
}

// tx runs fn scoped to the caller as a plain user: an admin sees only their own takes here too.
func (s *Service) tx(ctx context.Context, caller common.Caller, fn func(tx pgx.Tx) error) error {
	return common.WithUser(ctx, s.db, caller.ID, fn)
}

// takes runs query and scans every row.
func takes(ctx context.Context, tx pgx.Tx, query string, args ...any) ([]model.Take, error) {
	rows, _ := tx.Query(ctx, query, args...)
	return pgx.CollectRows(rows, pgx.RowToStructByPos[model.Take])
}

// take runs query and scans its row; no row is errNotFound.
func take(ctx context.Context, tx pgx.Tx, query string, args ...any) (model.Take, error) {
	rows, _ := tx.Query(ctx, query, args...)
	row, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[model.Take])
	if errors.Is(err, pgx.ErrNoRows) {
		err = errNotFound
	}
	return row, err
}

// ------------------------------------------------------------------ list

// Filter is GET /takes's query, parsed.
type Filter struct {
	Kind, Source, SessionID, BatchID string
	Starred                          *bool
	Format                           string   // API 1.153: svg = only SVG takes, png = image takes that are not; "" all
	Words                            []string // q split on whitespace
	Order                            string   // API 1.44: newest (default), oldest, starred, name
	Stack                            bool     // API 1.126: one item per stack, its cover
	StackID                          string   // API 1.126: only this stack's members
	Place                            string   // API 1.126: only this place's takes (a session, a board or a batch)
	Group                            string   // API 1.139: name = one item per name stack, its cover; (1.172) session = by session; "" groups nothing
	NameKey                          string   // API 1.139: only the takes whose title stacks on this name's key (a name stack's members)
	After                            *cursor
	Limit                            int
}

// cursor is the last take of a page: the next page starts after it. Order is the page's order (a newest cursor keeps
// the format of before 1.44); Starred and Name are the sort keys of starred and name. Stack (API 1.126): a page of
// stacks, whose ID is the last stack_id and CreatedAt, Starred and Name that stack's sort keys. Group (API 1.139): a
// page of name stacks, whose Name and Kind are the last one's (its key and kind; no ID) and CreatedAt and Starred
// its sort keys. Group session (API 1.172): a page of takes by session, its last take's keys plus its session's
// (Session, "" for none, and GroupAt, the session's rank: its newest matching take by AsOf, the first page's time).
type cursor struct {
	CreatedAt time.Time  `json:"at"`
	ID        string     `json:"id,omitempty"`
	Order     string     `json:"order"`
	Starred   bool       `json:"starred,omitempty"`
	Name      string     `json:"name,omitempty"`
	Stack     bool       `json:"stack,omitempty"`
	Group     string     `json:"group,omitempty"`
	Kind      string     `json:"kind,omitempty"`
	Length    float64    `json:"len,omitempty"`     // order longest (API 1.144): the last row's lengthSQL
	Session   string     `json:"session,omitempty"` // group session (API 1.172)
	GroupAt   *time.Time `json:"gat,omitempty"`     // group session (API 1.172): its session's rank
	AsOf      *time.Time `json:"asof,omitempty"`    // group session (API 1.172): the first page's time, for the ranks
}

// lengthSQL is a take's length in seconds for order longest (API 1.144; plan 62 P3): its video's or audio's
// duration_s, 0 for an image. Over takes aliased t.
const lengthSQL = `coalesce((t.video->>'duration_s')::float8, (t.audio->>'duration_s')::float8, 0)`

// lengthOf is lengthSQL in Go, for a page's cursor.
func lengthOf(t model.Take) float64 {
	for _, raw := range []json.RawMessage{t.Video, t.Audio} {
		var d struct {
			DurationS *float64 `json:"duration_s"`
		}
		if len(raw) > 0 && json.Unmarshal(raw, &d) == nil && d.DurationS != nil {
			return *d.DurationS
		}
	}
	return 0
}

// encode makes the opaque next_cursor.
func (c cursor) encode() string {
	if c.Order == "newest" && !c.Stack && c.Group == "" {
		return base64.RawURLEncoding.EncodeToString([]byte(c.CreatedAt.UTC().Format(time.RFC3339Nano) + "|" + c.ID))
	}
	data, _ := json.Marshal(c)
	return base64.RawURLEncoding.EncodeToString(data)
}

// decodeCursor reads a next_cursor; false when it is malformed.
func decodeCursor(text string) (*cursor, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err == nil && strings.HasPrefix(string(raw), "{") {
		var c cursor
		ok := json.Unmarshal(raw, &c) == nil && (slices.Contains(takeOrders[1:], c.Order) ||
			(c.Stack || c.Group != "") && c.Order == "newest")
		switch c.Group {
		case "":
			ok = ok && utility.IsUUID(c.ID)
		case "name":
			ok = ok && !c.Stack && c.ID == "" && slices.Contains([]string{"image", "video", "audio"}, c.Kind)
		case "session":
			ok = ok && !c.Stack && utility.IsUUID(c.ID) && c.GroupAt != nil && c.AsOf != nil && (c.Session == "" || utility.IsUUID(c.Session))
		default:
			ok = false
		}
		return &c, ok
	}
	stamp, id, found := strings.Cut(string(raw), "|")
	at, timeErr := time.Parse(time.RFC3339Nano, stamp)
	if err != nil || !found || timeErr != nil || !utility.IsUUID(id) {
		return nil, false
	}
	return &cursor{CreatedAt: at, ID: id, Order: "newest"}, true
}

// takeOrders are GET /takes's `order` values (API 1.44; longest from 1.144), the default first.
var takeOrders = []string{"newest", "oldest", "starred", "name", "longest"}

// takeKinds are GET /takes's `kind` values: a take kind, or (API 1.79) a sound class (audio takes of that class).
var takeKinds = []string{"", "image", "video", "audio", "music", "sound", "voice"}

// takeSources are GET /takes's `source` values: TakeSource's (import from 1.16, export and frame from 1.17, tool from
// 1.70, bake from 1.82, mix from 1.149) and magic, a filter only (API 1.126; contracts/README.md, Places).
var takeSources = []string{"create", "upload", "pipeline", "import", "export", "frame", "tool", "bake", "mix", "magic"}

// boardSession is whether takes aliased t ran in a Magic board's session (API 1.126).
const boardSession = `EXISTS (SELECT 1 FROM magic_boards m WHERE m.session_id = t.session_id)`

// ParseFilter reads kind, source, starred, session_id, batch_id, place, q, order, stack, stack_id, group, name_key,
// cursor and limit; the second result is the 422 detail. sessionParam false ignores session_id, batch_id, place,
// order, stack, stack_id, group and name_key (GET /sessions/{id}/takes sets the session from the path).
func ParseFilter(query url.Values, sessionParam bool) (Filter, string) {
	filter := Filter{Limit: 60, Kind: query.Get("kind"), Source: query.Get("source")}
	if !slices.Contains(takeKinds, filter.Kind) {
		return filter, "kind must be image, video, audio, music, sound or voice"
	}
	if filter.Source != "" && !slices.Contains(takeSources, filter.Source) {
		return filter, "source must be " + strings.Join(takeSources[:len(takeSources)-1], ", ") + " or " + takeSources[len(takeSources)-1]
	}
	if text := query.Get("starred"); text != "" {
		if text != "true" && text != "false" {
			return filter, "starred must be true or false"
		}
		starred := text == "true"
		filter.Starred = &starred
	}
	if filter.Format = query.Get("format"); filter.Format != "" && filter.Format != "png" && filter.Format != "svg" {
		return filter, "format must be png or svg" // API 1.153
	}
	if sessionParam && query.Has("session_id") {
		if filter.SessionID = query.Get("session_id"); !utility.IsUUID(filter.SessionID) {
			return filter, "session_id must be a uuid"
		}
	}
	if sessionParam && query.Has("batch_id") {
		if filter.BatchID = query.Get("batch_id"); !utility.IsUUID(filter.BatchID) {
			return filter, "batch_id must be a uuid"
		}
	}
	if sessionParam && query.Has("place") { // API 1.126
		if filter.Place = query.Get("place"); !utility.IsUUID(filter.Place) {
			return filter, "place must be a uuid"
		}
	}
	q := query.Get("q")
	if utf8.RuneCountInString(q) > 200 {
		return filter, "q must be at most 200 characters"
	}
	filter.Words = strings.Fields(q)
	if text := query.Get("limit"); text != "" {
		limit, err := strconv.Atoi(text)
		if err != nil || limit < 1 || limit > 200 {
			return filter, "limit must be a whole number from 1 to 200"
		}
		filter.Limit = limit
	}
	filter.Order = "newest"
	if sessionParam && query.Has("order") {
		if filter.Order = query.Get("order"); !slices.Contains(takeOrders, filter.Order) {
			return filter, "order must be newest, oldest, starred or name"
		}
	}
	if text := query.Get("stack"); sessionParam && text != "" { // API 1.126
		if text != "true" && text != "false" {
			return filter, "stack must be true or false"
		}
		filter.Stack = text == "true"
	}
	if sessionParam && query.Has("stack_id") {
		if filter.StackID = query.Get("stack_id"); !utility.IsUUID(filter.StackID) {
			return filter, "stack_id must be a uuid"
		}
	}
	if text := query.Get("group"); sessionParam && text != "" { // API 1.139
		if text != "none" && text != "name" && text != "session" { // session: API 1.172
			return filter, "group must be none, name or session"
		}
		if text != "none" {
			filter.Group = text
		}
		if filter.Group != "" && filter.Stack {
			return filter, "group and stack are separate groupings; send one of them"
		}
	}
	if text := query.Get("name_key"); sessionParam && text != "" { // API 1.139: a name stack's members
		if utf8.RuneCountInString(text) > 200 {
			return filter, "name_key must be at most 200 characters"
		}
		filter.NameKey = text
	}
	if text := query.Get("cursor"); text != "" {
		var ok bool
		if filter.After, ok = decodeCursor(text); !ok {
			return filter, "cursor is not a next_cursor"
		} else if filter.After.Order != filter.Order || filter.After.Stack != filter.Stack || filter.After.Group != filter.Group {
			return filter, "cursor belongs to another order"
		}
	}
	return filter, ""
}

// likeEscaper makes a word match itself in ILIKE (\ is ILIKE's default escape).
var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// List returns a page of the caller's visible takes matching filter, newest first. q: every word must occur,
// case-insensitively, in the title, the prompt, an element handle (a leading @ ignored), the workflow title or id, or
// the model id (which names its family). ponytail: ILIKE scans the caller's takes; a pg_trgm index if galleries grow
// to tens of thousands.
func (s *Service) List(ctx context.Context, caller common.Caller, filter Filter) (dto.TakePage, error) {
	// API 1.168: a Slow-mo fill version is the clip's, never the grid's
	// API 1.174: a Mixer stretch version is its clips', never the grid's
	conds, args := []string{visible, `coalesce(t.made_with->>'workflow_id', '') NOT IN ('fill', 'echo-fill')`, `t.stretch IS NULL`}, []any{}
	where := func(cond string, values ...any) {
		for _, value := range values {
			args = append(args, value)
			cond = strings.Replace(cond, "$?", "$"+strconv.Itoa(len(args)), 1)
		}
		conds = append(conds, cond)
	}
	switch filter.Kind {
	case "":
	case "music", "sound", "voice": // API 1.79: audio takes of that class
		where(`t.kind = 'audio' AND coalesce(t.sound, 'voice') = $?`, filter.Kind) // null: an audio take written without one
	default:
		where(`t.kind = $?`, filter.Kind)
	}
	switch filter.Source { // API 1.126: magic is a board's run takes and baked clips; create leaves the board's out
	case "":
	case "magic":
		where(`(t.source = 'bake' OR (t.source = 'create' AND ` + boardSession + `))`)
	case "create":
		where(`t.source = 'create' AND NOT ` + boardSession)
	default:
		where(`t.source = $?`, filter.Source)
	}
	if filter.Place != "" { // API 1.126: Take.place.id (model.PlaceCol)
		where(`(t.source = 'pipeline' AND t.batch_id = $? OR t.source = 'create' AND
			(t.session_id = (SELECT m.session_id FROM magic_boards m WHERE m.id = $? AND m.deleted_at IS NULL)
			OR t.session_id = $? AND NOT EXISTS (SELECT 1 FROM magic_boards m WHERE m.session_id = $?)))`,
			filter.Place, filter.Place, filter.Place, filter.Place)
	}
	if filter.Starred != nil {
		where(`t.starred = $?`, *filter.Starred)
	}
	switch filter.Format { // API 1.153 (contracts/README.md, Image to SVG)
	case "svg":
		where(`t.svg IS NOT NULL`)
	case "png":
		where(`t.kind = 'image' AND t.svg IS NULL`)
	}
	if filter.SessionID != "" {
		where(`t.session_id = $?`, filter.SessionID)
	}
	if filter.BatchID != "" {
		where(`t.batch_id = $?`, filter.BatchID)
	}
	if filter.StackID != "" {
		where(`t.stack_id = $?`, filter.StackID)
	}
	if filter.NameKey != "" { // API 1.139: one name stack's members, exactly (contracts/README.md, Name stacks)
		where(takeKey+` = `+nameKeyArgSQL, filter.NameKey)
	}
	for _, word := range filter.Words {
		pattern := "%" + likeEscaper.Replace(word) + "%"
		handle := "%" + likeEscaper.Replace(strings.TrimPrefix(word, "@")) + "%"
		where(`(t.title ILIKE $? OR t.made_with->>'prompt' ILIKE $? OR t.made_with->>'workflow_title' ILIKE $?
			OR t.made_with->>'workflow_id' ILIKE $? OR t.made_with->'model'->>'id' ILIKE $?
			OR EXISTS (SELECT 1 FROM jsonb_array_elements(t.made_with->'elements') e WHERE e->>'handle' ILIKE $?))`,
			pattern, pattern, pattern, pattern, pattern, handle)
	}
	if filter.Stack {
		return s.stacks(ctx, caller, filter, conds, args)
	}
	if filter.Group == "name" {
		return s.names(ctx, caller, filter, conds, args)
	}
	if filter.Group == "session" {
		return s.sessions(ctx, caller, filter, conds, args)
	}
	if filter.After != nil {
		cond, values := takeAfter(filter.Order, filter.After)
		where(cond, values...)
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + ` FROM takes t WHERE ` + strings.Join(conds, " AND ") +
		` ORDER BY ` + takeOrder(filter.Order) + ` LIMIT $` + strconv.Itoa(len(args))

	out := dto.TakePage{Takes: []dto.Take{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, err := takes(ctx, tx, query, args...)
		if len(rows) > filter.Limit {
			rows = rows[:filter.Limit]
			last := rows[len(rows)-1]
			next := cursor{CreatedAt: last.CreatedAt, ID: last.ID, Order: cmp.Or(filter.Order, "newest"), Starred: last.Starred,
				Name: last.Title, Length: lengthOf(last)}.encode()
			out.NextCursor = &next
		}
		for _, row := range rows {
			out.Takes = append(out.Takes, s.takeDTO(row))
		}
		return err
	})
	return out, err
}

// takeAfter is the condition, with its $? values, for the takes aliased t after the cursor's take in order.
func takeAfter(order string, after *cursor) (string, []any) {
	switch order {
	case "oldest":
		return `(t.created_at, t.id) > ($?, $?::uuid)`, []any{after.CreatedAt, after.ID}
	case "starred":
		return `(t.starred::int, t.created_at, t.id) < ($?::int, $?, $?::uuid)`,
			[]any{map[bool]int{true: 1}[after.Starred], after.CreatedAt, after.ID}
	case "name":
		return `(lower(t.title) > lower($?) OR (lower(t.title) = lower($?) AND (t.created_at, t.id) < ($?, $?::uuid)))`,
			[]any{after.Name, after.Name, after.CreatedAt, after.ID}
	case "longest":
		return `(` + lengthSQL + `, t.created_at, t.id) < ($?::float8, $?, $?::uuid)`, []any{after.Length, after.CreatedAt, after.ID}
	default:
		return `(t.created_at, t.id) < ($?, $?::uuid)`, []any{after.CreatedAt, after.ID}
	}
}

// takeOrder is the ORDER BY of takes aliased t in order.
func takeOrder(order string) string {
	newest := `t.created_at DESC, t.id DESC`
	switch order {
	case "oldest":
		return `t.created_at, t.id`
	case "starred":
		return `t.starred DESC, ` + newest
	case "name":
		return `lower(t.title), ` + newest
	case "longest":
		return lengthSQL + ` DESC, ` + newest
	}
	return newest
}

// stacks is List with stack=true (API 1.126; contracts/README.md, Stacks): the takes matching conds grouped by
// stack_id, each group its cover (the latest made cover, else the newest starred, else the newest) with its count, the
// groups by their newest member (oldest: their oldest; starred: one with a starred member first; name: the cover's
// title), then stack_id. ponytail: the window runs over every matching take per page; fine for galleries of
// thousands, a stacks table kept by trigger if they grow far past that.
func (s *Service) stacks(ctx context.Context, caller common.Caller, filter Filter, conds []string, args []any) (dto.TakePage, error) {
	var page []string
	add := func(cond string, values ...any) {
		for _, value := range values {
			args = append(args, value)
			cond = strings.Replace(cond, "$?", "$"+strconv.Itoa(len(args)), 1)
		}
		page = append(page, cond)
	}
	at, order := `g.newest`, `g.newest DESC, g.stack_id DESC`
	if after := filter.After; after != nil {
		switch filter.Order {
		case "oldest":
			add(`(g.oldest, g.stack_id) > ($?, $?::uuid)`, after.CreatedAt, after.ID)
		case "starred":
			add(`(g.starred::int, g.newest, g.stack_id) < ($?::int, $?, $?::uuid)`, map[bool]int{true: 1}[after.Starred],
				after.CreatedAt, after.ID)
		case "name":
			add(`(lower(t.title) > lower($?) OR (lower(t.title) = lower($?) AND (g.newest, g.stack_id) < ($?, $?::uuid)))`,
				after.Name, after.Name, after.CreatedAt, after.ID)
		case "longest":
			add(`(`+lengthSQL+`, g.newest, g.stack_id) < ($?::float8, $?, $?::uuid)`, after.Length, after.CreatedAt, after.ID)
		default:
			add(`(g.newest, g.stack_id) < ($?, $?::uuid)`, after.CreatedAt, after.ID)
		}
	}
	switch filter.Order {
	case "oldest":
		at, order = `g.oldest`, `g.oldest, g.stack_id`
	case "starred":
		order = `g.starred DESC, ` + order
	case "name":
		order = `lower(t.title), ` + order
	case "longest":
		order = lengthSQL + ` DESC, ` + order
	}
	paged := ""
	if len(page) > 0 {
		paged = ` WHERE ` + strings.Join(page, " AND ")
	}
	args = append(args, filter.Limit+1)
	query := `SELECT ` + model.TakeCols + `, g.n::int, ` + at + `, g.starred FROM (
		SELECT DISTINCT ON (t.stack_id) t.id AS cover, t.stack_id, count(*) OVER w AS n, max(t.created_at) OVER w AS newest,
			min(t.created_at) OVER w AS oldest, bool_or(t.starred) OVER w AS starred
		FROM takes t WHERE ` + strings.Join(conds, " AND ") + `
		WINDOW w AS (PARTITION BY t.stack_id)
		ORDER BY t.stack_id, t.cover_at DESC NULLS LAST, t.starred DESC, t.created_at DESC, t.id DESC
	) g JOIN takes t ON t.id = g.cover` + paged + ` ORDER BY ` + order + ` LIMIT $` + strconv.Itoa(len(args))

	type cover struct {
		model.Take
		Count   int
		At      time.Time
		Starred bool
	}
	out := dto.TakePage{Takes: []dto.Take{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, query, args...)
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[cover])
		if len(list) > filter.Limit {
			list = list[:filter.Limit]
			last := list[len(list)-1]
			next := cursor{CreatedAt: last.At, ID: last.StackID, Order: cmp.Or(filter.Order, "newest"), Starred: last.Starred, Name: last.Title,
				Length: lengthOf(last.Take), Stack: true}.encode()
			out.NextCursor = &next
		}
		for _, row := range list {
			take := s.takeDTO(row.Take)
			take.Stack = &dto.TakeStack{Count: row.Count}
			out.Takes = append(out.Takes, take)
		}
		return err
	})
	return out, err
}

// Places lists where the caller's visible takes were made (GET /takes/places, API 1.126; contracts/README.md, Places):
// model.PlaceCol's places of kind (blank: any) whose title has every word, each with its count, newest take first, at
// most 50.
func (s *Service) Places(ctx context.Context, caller common.Caller, kind string, words []string) (dto.TakePlaceList, error) {
	args, title := []any{kind}, ""
	for _, word := range words {
		args = append(args, "%"+likeEscaper.Replace(word)+"%")
		title += ` AND p.title ILIKE $` + strconv.Itoa(len(args))
	}
	out := dto.TakePlaceList{Places: []dto.TakePlaceCount{}}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, `WITH g AS (
			SELECT CASE WHEN t.source = 'pipeline' THEN t.batch_id ELSE t.session_id END AS id, t.source = 'pipeline' AS batch,
				count(*) AS n, max(t.created_at) AS at
			FROM takes t WHERE `+visible+` AND (t.source = 'pipeline' AND t.batch_id IS NOT NULL
				OR t.source = 'create' AND t.session_id IS NOT NULL)
			GROUP BY 1, 2)
		SELECT p.kind, p.id::text, p.title, g.n::int FROM g CROSS JOIN LATERAL (
			SELECT 'batch' AS kind, b.id, left(b.title, 200) AS title FROM batches b WHERE g.batch AND b.id = g.id
			UNION ALL
			SELECT CASE WHEN m.id IS NULL THEN 'create' ELSE 'magic' END, coalesce(m.id, s.id), left(coalesce(m.name, s.title), 200)
			FROM sessions s LEFT JOIN magic_boards m ON m.session_id = s.id
			WHERE NOT g.batch AND s.id = g.id AND m.deleted_at IS NULL) p
		WHERE ($1 = '' OR p.kind = $1)`+title+` ORDER BY g.at DESC, p.id DESC LIMIT 50`, args...)
		list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (dto.TakePlaceCount, error) {
			var p dto.TakePlaceCount
			return p, row.Scan(&p.Kind, &p.ID, &p.Title, &p.Count)
		})
		out.Places = append(out.Places, list...)
		return err
	})
	return out, err
}

// SessionTakes is List of one session: 404 for an unknown session.
func (s *Service) SessionTakes(ctx context.Context, caller common.Caller, sessionID string, filter Filter) (dto.TakePage, error) {
	if !utility.IsUUID(sessionID) {
		return dto.TakePage{}, errNotFound
	}
	var found bool
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sessions WHERE id = $1)`, sessionID).Scan(&found)
	})
	if err != nil {
		return dto.TakePage{}, err
	}
	if !found {
		return dto.TakePage{}, errNotFound
	}
	filter.SessionID = sessionID
	return s.List(ctx, caller, filter)
}

// ------------------------------------------------------------------ one take

// Get returns one visible take with its children: the visible takes made from it, newest first, at most 50.
func (s *Service) Get(ctx context.Context, caller common.Caller, id string) (dto.Take, error) {
	if !utility.IsUUID(id) {
		return dto.Take{}, errNotFound
	}
	var out dto.Take
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		row, err := take(ctx, tx, `SELECT `+model.TakeCols+` FROM takes t WHERE t.id = $1 AND `+visible, id)
		if err != nil {
			return err
		}
		out = s.takeDTO(row)
		type child struct{ ID, Kind, Title, Key string }
		rows, _ := tx.Query(ctx, `SELECT t.id::text, t.kind, t.title, `+model.ThumbKey+` FROM take_parents p JOIN takes t ON t.id = p.take_id
			WHERE p.parent_id = $1 AND `+visible+` ORDER BY t.created_at DESC, t.id DESC LIMIT 50`, id)
		children, err := pgx.CollectRows(rows, pgx.RowToStructByPos[child])
		refs := make([]dto.TakeRef, len(children))
		for i, c := range children {
			refs[i] = dto.TakeRef{ID: c.ID, Kind: c.Kind, Title: c.Title, ThumbURL: s.signer.Sign(c.Key)}
		}
		out.Children = &refs
		if err != nil {
			return err
		}
		decisions, err := takeDecisions(ctx, tx, id)
		out.Decisions = &decisions
		if err != nil || (out.Kind != "video" && out.Kind != "audio") {
			return err
		}
		var raw json.RawMessage // API 1.104: Take facts
		if err := tx.QueryRow(ctx, `SELECT facts FROM takes WHERE id = $1`, id).Scan(&raw); err != nil {
			return err
		}
		facts := FactsOut(raw, s.signer.Sign)
		out.Facts = &facts
		return nil
	})
	// API 1.108: the Assistant and helm mcp wait for facts measured on demand
	if err == nil && out.Facts != nil && *out.Facts == nil && s.measure != nil && (caller.Via == "assistant" || caller.Via == "mcp") {
		note := s.measure(ctx, caller.ID, []string{id})
		err = s.tx(ctx, caller, func(tx pgx.Tx) error {
			var raw json.RawMessage
			err := tx.QueryRow(ctx, `SELECT facts FROM takes WHERE id = $1`, id).Scan(&raw)
			facts := FactsOut(raw, s.signer.Sign)
			if out.Facts = &facts; facts == nil {
				out.FactsNote = note
			}
			return err
		})
	}
	return out, err
}

// takeDecisions are the judge decisions that weighed a take, newest first, at most 16: picked when it was kept (the
// user's pick at a Suggest judge once made, else the judge's), passed when every must held, else failed with its first
// false must.
func takeDecisions(ctx context.Context, tx pgx.Tx, id string) ([]dto.TakeDecision, error) {
	type row struct {
		ID, BatchID string
		Row         int
		Data        json.RawMessage
		UserPick    json.RawMessage
	}
	rows, _ := tx.Query(ctx, `SELECT id, batch_id::text, n, data, user_pick FROM decisions WHERE take_ids @> ARRAY[$1::uuid]
		ORDER BY created_at DESC, id LIMIT 16`, id)
	found, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	out := []dto.TakeDecision{}
	for _, d := range found {
		var data struct {
			Node  string `json:"node"`
			Judge struct {
				Criteria struct {
					Must []string `json:"must"`
				} `json:"criteria"`
				Takes []struct {
					TakeID string `json:"take_id"`
					Checks []bool `json:"checks"`
					Passes bool   `json:"passes"`
				} `json:"takes"`
				Picked []string `json:"picked"`
			} `json:"judge"`
		}
		_ = json.Unmarshal(d.Data, &data)
		kept := data.Judge.Picked
		if len(d.UserPick) > 0 && string(d.UserPick) != "null" {
			kept = nil
			_ = json.Unmarshal(d.UserPick, &kept)
		}
		shown := dto.TakeDecision{DecisionID: d.ID, BatchID: d.BatchID, Row: d.Row, Node: data.Node, Outcome: "failed"}
		for _, t := range data.Judge.Takes {
			if t.TakeID != id {
				continue
			}
			switch {
			case slices.Contains(kept, id):
				shown.Outcome = "picked"
			case t.Passes:
				shown.Outcome = "passed"
			}
			for i, must := range data.Judge.Criteria.Must {
				if !t.Passes && i < len(t.Checks) && !t.Checks[i] {
					shown.FirstFailed = &must
					break
				}
			}
		}
		out = append(out, shown)
	}
	return out, err
}

// get reads one visible take.
func (s *Service) get(ctx context.Context, caller common.Caller, id string) (model.Take, error) {
	if !utility.IsUUID(id) {
		return model.Take{}, errNotFound
	}
	var row model.Take
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		row, err = take(ctx, tx, `SELECT `+model.TakeCols+` FROM takes t WHERE t.id = $1 AND `+visible, id)
		return err
	})
	return row, err
}

// Update renames, stars or (API 1.126) makes cover a visible take.
func (s *Service) Update(ctx context.Context, caller common.Caller, id string, body *dto.TakePatch) (dto.Take, error) {
	if !utility.IsUUID(id) {
		return dto.Take{}, errNotFound
	}
	var title *string
	if body.Title != nil {
		trimmed := strings.TrimSpace(*body.Title)
		title = &trimmed
	}
	var row model.Take
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		row, err = take(ctx, tx, `UPDATE takes t SET title = coalesce($2, t.title), starred = coalesce($3, t.starred),
			cover_at = CASE WHEN $4 THEN clock_timestamp() ELSE t.cover_at END
			WHERE t.id = $1 AND `+visible+` RETURNING `+model.TakeCols, id, title, body.Starred, body.Cover != nil)
		return err
	})
	return s.takeDTO(row), err
}

// Delete soft-deletes a visible take: it leaves every answer at once (its run output row goes too) and the sweep
// removes the object after Grace.
func (s *Service) Delete(ctx context.Context, caller common.Caller, id string) error {
	if !utility.IsUUID(id) {
		return errNotFound
	}
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE takes t SET deleted_at = clock_timestamp() WHERE t.id = $1 AND `+visible, id)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return errNotFound
		}
		if _, err = tx.Exec(ctx, `DELETE FROM run_outputs WHERE take_id = $1`, id); err != nil || s.deleted == nil {
			return err
		}
		return s.deleted(ctx, tx, caller.ID, id)
	})
}

// Reuse returns the settings that made a take (409 for an upload) and how its workflow compares now: current, changed
// (a user workflow edited since: inputs no longer settable are dropped) or deleted (inputs as recorded).
func (s *Service) Reuse(ctx context.Context, caller common.Caller, id string) (dto.TakeReuse, error) {
	row, err := s.get(ctx, caller, id)
	if err != nil {
		return dto.TakeReuse{}, err
	}
	var madeWith *dto.MadeWith
	_ = json.Unmarshal(row.MadeWith, &madeWith)
	if madeWith == nil {
		return dto.TakeReuse{}, network.NewConflictError("an upload has no settings to reuse", nil)
	}
	if madeWith.Inputs == nil {
		madeWith.Inputs = map[string]any{}
	}
	if !s.registry.Ready() {
		return dto.TakeReuse{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	maps.Copy(madeWith.Inputs, madeWith.Typed) // the prompt as typed, the rows without the element images
	out := dto.TakeReuse{WorkflowID: madeWith.WorkflowID, Inputs: madeWith.Inputs, WorkflowStatus: "current"}
	if out.ElementsStatus, err = s.elementsStatus(ctx, caller, madeWith.Elements); err != nil {
		return dto.TakeReuse{}, err
	}
	if out.LorasStatus, err = s.lorasStatus(ctx, caller, madeWith.Loras); err != nil {
		return dto.TakeReuse{}, err
	}
	if out.LooksStatus, err = s.looksStatus(ctx, caller, madeWith.Looks); err != nil {
		return dto.TakeReuse{}, err
	}
	for _, l := range madeWith.Looks {
		out.Looks = append(out.Looks, l.ID)
	}
	workflow, version, err := s.find(ctx, caller, madeWith.WorkflowID)
	var notFound *network.APIError
	switch {
	case errors.As(err, &notFound) && notFound.Code == http.StatusNotFound:
		out.WorkflowStatus = "deleted"
	case err != nil:
		return dto.TakeReuse{}, err
	case version != nil && (madeWith.WorkflowVersion == nil || *version != *madeWith.WorkflowVersion):
		out.WorkflowStatus = "changed"
		for key := range out.Inputs {
			if !settable(workflow, key) {
				delete(out.Inputs, key)
			}
		}
	}
	return out, nil
}

// elementsStatus compares each element a take mentioned with the caller's library now: current (same version), changed
// or deleted.
func (s *Service) elementsStatus(ctx context.Context, caller common.Caller, used []dto.MadeWithElement) ([]dto.ElementStatus, error) {
	if len(used) == 0 {
		return nil, nil
	}
	ids := make([]string, len(used))
	for i, e := range used {
		ids[i] = e.ID
	}
	type now struct {
		ID      string
		Handle  *string
		Version int
	}
	var rows []now
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		found, _ := tx.Query(ctx, `SELECT id::text, handle, version FROM library_items WHERE id = ANY($1::uuid[])`, ids)
		var err error
		rows, err = pgx.CollectRows(found, pgx.RowToStructByPos[now])
		return err
	})
	out := make([]dto.ElementStatus, len(used))
	for i, e := range used {
		out[i] = dto.ElementStatus{ID: e.ID, Handle: e.Handle, Status: "deleted"}
		if at := slices.IndexFunc(rows, func(r now) bool { return r.ID == e.ID }); at >= 0 {
			out[i].Status, out[i].CurrentHandle = "changed", rows[at].Handle
			if rows[at].Version == e.Version {
				out[i].Status = "current"
			}
		}
	}
	return out, err
}

// looksStatus compares each look a take was made with against what the caller can use now: current (same version),
// changed (another version), deleted (own, deleted since) or missing (starter, no live host publishes it).
func (s *Service) looksStatus(ctx context.Context, caller common.Caller, used []dto.MadeWithLook) ([]dto.LookStatus, error) {
	if len(used) == 0 {
		return nil, nil
	}
	var own []string
	for _, l := range used {
		if utility.IsUUID(l.ID) {
			own = append(own, l.ID)
		}
	}
	versions := map[string]int{}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		if len(own) == 0 {
			return nil
		}
		rows, _ := tx.Query(ctx, `SELECT id::text, version FROM library_items WHERE kind = 'look' AND id = ANY($1::uuid[])`, own)
		var id string
		var version int
		_, err := pgx.ForEachRow(rows, []any{&id, &version}, func() error { versions[id] = version; return nil })
		return err
	})
	starters := s.registry.Looks(time.Now())
	out := make([]dto.LookStatus, len(used))
	for i, l := range used {
		version, ok := versions[l.ID]
		gone := "deleted"
		if !utility.IsUUID(l.ID) {
			starter, live := starters[l.ID]
			version, ok, gone = starter.Version, live, "missing"
		}
		out[i] = dto.LookStatus{ID: l.ID, Status: gone}
		if ok {
			out[i].Status = map[bool]string{true: "current", false: "changed"}[version == l.Version]
		}
	}
	return out, err
}

// lorasStatus says, per LoRA a take was made with, whether the caller can use it now: current, missing (shared, no
// live host lists it) or deleted (own).
func (s *Service) lorasStatus(ctx context.Context, caller common.Caller, used []dto.MadeWithLora) ([]dto.LoraStatus, error) {
	if len(used) == 0 {
		return nil, nil
	}
	ids := make([]string, len(used))
	for i, u := range used {
		ids[i] = u.ID
	}
	var usable map[string]lora.Info
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		usable, err = lora.Usable(ctx, tx, s.registry, caller.ID, "", ids)
		return err
	})
	out := make([]dto.LoraStatus, len(used))
	for i, u := range used {
		out[i] = dto.LoraStatus{ID: u.ID, Status: "current"}
		if _, ok := usable[u.ID]; !ok {
			out[i].Status = map[bool]string{true: "missing", false: "deleted"}[u.Source == "shared"]
		}
	}
	return out, err
}

// settable reports whether a run of workflow may set the input key: "<node>.<param>" of an unwired param, or
// "<node>.bypass" of a node that can be bypassed.
func settable(workflow registry.Workflow, key string) bool {
	nodeID, name, _ := strings.Cut(key, ".")
	node, ok := workflow.Nodes[nodeID]
	schema := workflow.NodeSchemas[node.Kind]
	if !ok {
		return false
	}
	if name == "bypass" {
		return schema.Passthrough() != nil
	}
	_, wired := node.In[name]
	return !wired && slices.ContainsFunc(schema.Params, func(p registry.Param) bool { return p.Name == name })
}

// Uses lists "Use in…" (API 1.19, take_uses): every workflow the take fits, with its inputs pre-filled.
func (s *Service) Uses(ctx context.Context, caller common.Caller, id string) (dto.TakeUses, error) {
	row, err := s.get(ctx, caller, id)
	if err != nil {
		return dto.TakeUses{}, err
	}
	if !s.registry.Ready() {
		return dto.TakeUses{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	out := dto.TakeUses{Uses: []dto.TakeOffer{}}
	if row.Kind == "image" && (row.Width == nil || row.Height == nil) {
		return out, nil // an image without a size goes into no workflow (Use: has no size)
	}
	workflows, err := s.offers(ctx, caller)
	if err == nil {
		out.Uses = Offers(FactsOf(row), workflows, nil)
	}
	return out, err
}

// Use answers "Use in…": the inputs that put the take into the workflow's image input (body.Param, else its only
// one): {take_id} for an image param, [{<field>: {take_id}}] for a rows param whose item has one Image field. From
// API 1.19 a video or audio take goes into a media param that accepts it, as Offers fills it.
func (s *Service) Use(ctx context.Context, caller common.Caller, id string, body *dto.TakeUse) (dto.TakeReuse, error) {
	row, err := s.get(ctx, caller, id)
	if err != nil {
		return dto.TakeReuse{}, err
	}
	if row.Kind != "image" {
		return s.useMedia(ctx, caller, row, body)
	}
	if row.Width == nil || row.Height == nil { // release needs them (studio vetTakes)
		return dto.TakeReuse{}, network.NewUnprocessableError("take "+id+" has no size", nil)
	}
	if !s.registry.Ready() {
		return dto.TakeReuse{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	workflow, _, err := s.find(ctx, caller, body.WorkflowID)
	var notFound *network.APIError
	if errors.As(err, &notFound) && notFound.Code == http.StatusNotFound {
		return dto.TakeReuse{}, network.NewUnprocessableError("unknown workflow "+body.WorkflowID, nil)
	} else if err != nil {
		return dto.TakeReuse{}, err
	}
	if registry.IsText(workflow.Nodes) {
		return dto.TakeReuse{}, network.NewUnprocessableError("workflow "+workflow.ID+" answers text; only a judge, write or decide node runs it", nil)
	}
	key, param, detail := imageInput(workflow, body.Param)
	if detail != "" {
		return dto.TakeReuse{}, network.NewUnprocessableError(detail, nil)
	}
	field, _ := param.ImageInput()
	var value any = map[string]any{"take_id": row.ID}
	if param.Type == "rows" {
		value = []any{map[string]any{field: value}}
	}
	return dto.TakeReuse{WorkflowID: workflow.ID, Inputs: map[string]any{key: value}}, nil
}

// useMedia is Use for a video or audio take: the workflow's media param that accepts it (body.Param, else its only
// one), the take fitting it (media_fit), with the inputs an offer has.
func (s *Service) useMedia(ctx context.Context, caller common.Caller, row model.Take, body *dto.TakeUse) (dto.TakeReuse, error) {
	if !s.registry.Ready() {
		return dto.TakeReuse{}, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	workflow, _, err := s.find(ctx, caller, body.WorkflowID)
	var notFound *network.APIError
	if errors.As(err, &notFound) && notFound.Code == http.StatusNotFound {
		return dto.TakeReuse{}, network.NewUnprocessableError("unknown workflow "+body.WorkflowID, nil)
	} else if err != nil {
		return dto.TakeReuse{}, err
	}
	take := FactsOf(row)
	class := registry.WorkflowSound(workflow.Nodes, workflow.NodeSchemas)
	var keys []string
	params := map[string]registry.Param{}
	unclassed := map[string]bool{} // API 1.79: media params it would fit but for its class (offers by class)
	for _, nodeID := range slices.Sorted(maps.Keys(workflow.Nodes)) {
		for _, p := range workflow.NodeSchemas[workflow.Nodes[nodeID].Kind].Params {
			if Counts(workflow, nodeID, p) && p.Type == "media" && (slices.Contains(p.Accepts, take.Kind) ||
				(take.Kind == "video" && slices.Contains(p.Accepts, "audio"))) {
				if !ByClass(class, take, p) {
					unclassed[nodeID+"."+p.Name] = true
					continue
				}
				keys = append(keys, nodeID+"."+p.Name)
				params[nodeID+"."+p.Name] = p
			}
			// API 1.32: rows of one media field, picked by the take's own kind (a video's sound only when named)
			if _, field, rows := registry.MediaRowsField(p); rows && Counts(workflow, nodeID, p) {
				if slices.Contains(field.Accepts, take.Kind) {
					keys = append(keys, nodeID+"."+p.Name)
				}
				if slices.Contains(field.Accepts, take.Kind) || (take.Kind == "video" && slices.Contains(field.Accepts, "audio")) {
					params[nodeID+"."+p.Name] = p
				}
			}
		}
	}
	unprocessable := func(detail string) (dto.TakeReuse, error) {
		return dto.TakeReuse{}, network.NewUnprocessableError(detail, nil)
	}
	switch _, ok := params[deref(body.Param)]; {
	case !ok && len(unclassed) > 0 && (body.Param == nil && len(keys) == 0 || unclassed[deref(body.Param)]):
		return unprocessable(fmt.Sprintf("take %s is %s; workflow %s takes %s only", take.ID,
			cmp.Or(take.Sound, "a video"), workflow.ID, class))
	case body.Param != nil && !ok:
		return unprocessable(*body.Param + ": not a " + take.Kind + " input of workflow " + workflow.ID)
	case body.Param != nil:
		keys = []string{*body.Param}
	case len(keys) == 0:
		return unprocessable("workflow " + workflow.ID + " takes no " + take.Kind + " input")
	case len(keys) > 1:
		return unprocessable("workflow " + workflow.ID + " has several " + take.Kind + " inputs; name one in param")
	}
	spec := params[keys[0]]
	if _, field, rows := registry.MediaRowsField(spec); rows {
		spec = field
	}
	if detail := MediaFit(spec, take); detail != "" {
		return unprocessable(detail)
	}
	inputs, ok := mediaInputs(take, workflow, params[keys[0]], keys[0], nil)
	if !ok {
		return unprocessable(fmt.Sprintf("take %s has %d frames; extending it would pass %d", take.ID, take.Frames, LtxMaxFrames))
	}
	// API 1.162 (plan 69): a cover starts with the source's own words, when it sang any (1.170: ACE Music Cover's too)
	if key := map[string]string{"yue2-cover": "compose.lyrics", "ace-music-cover": "song.lyrics"}[workflow.ID]; key != "" {
		if words := SungLyrics(row.MadeWith); words != "" {
			inputs[key] = words
		}
	}
	return dto.TakeReuse{WorkflowID: workflow.ID, Inputs: inputs}, nil
}

// SungLyrics is the lyrics a song run sang (made_with's `<node>.lyrics`, not with Instrumental on), "" otherwise.
func SungLyrics(made json.RawMessage) string {
	var mw struct {
		Inputs map[string]any `json:"inputs"`
	}
	_ = json.Unmarshal(made, &mw)
	words := ""
	for k, v := range mw.Inputs {
		switch text, _ := v.(string); {
		case strings.HasSuffix(k, ".instrumental") && v == true:
			return ""
		case strings.HasSuffix(k, ".lyrics") && strings.TrimSpace(text) != "":
			words = text
		}
	}
	return words
}

// imageInput picks the workflow's image input: want ("<node>.<param>") when given, else its only one. The third
// result is the 422 detail.
func imageInput(workflow registry.Workflow, want *string) (string, registry.Param, string) {
	var keys []string
	params := map[string]registry.Param{}
	for _, nodeID := range slices.Sorted(maps.Keys(workflow.Nodes)) {
		for _, param := range workflow.NodeSchemas[workflow.Nodes[nodeID].Kind].Params {
			if _, ok := param.ImageInput(); ok && Counts(workflow, nodeID, param) {
				keys = append(keys, nodeID+"."+param.Name)
				params[nodeID+"."+param.Name] = param
			}
		}
	}
	switch {
	case want != nil:
		if _, ok := params[*want]; !ok {
			return "", registry.Param{}, *want + ": not an image input of workflow " + workflow.ID
		}
		return *want, params[*want], ""
	case len(keys) == 0:
		return "", registry.Param{}, "workflow " + workflow.ID + " takes no image input"
	case len(keys) > 1:
		return "", registry.Param{}, "workflow " + workflow.ID + " has several image inputs; name one in param"
	}
	return keys[0], params[keys[0]], ""
}

// takeDTO maps a row, signing its keys.
func (s *Service) takeDTO(row model.Take) dto.Take { return TakeDTO(s.signer, row) }

// TakeDTO maps a row, signing its keys: its thumbnail (API 1.48), else an image is its own thumbnail (API 1.2), a
// video's is its poster.
func TakeDTO(signer *common.Signer, row model.Take) dto.Take {
	if row.ID == "" {
		return dto.Take{}
	}
	link := signer.Sign(row.Key)
	video := dto.Info(row.Video, signer.Sign)
	thumb := link
	var made dto.Poster
	if json.Unmarshal(row.Thumb, &made) == nil && made.Key != "" {
		thumb = signer.Sign(made.Key)
	} else if video != nil {
		thumb = video.PosterURL
	}
	out := dto.Take{ID: row.ID, Kind: row.Kind, Source: row.Source, Title: row.Title, URL: link, ThumbURL: thumb, Video: video,
		ContentType: row.ContentType, Width: row.Width, Height: row.Height, Bytes: row.Bytes, CreatedAt: row.CreatedAt,
		Starred: row.Starred, SessionID: row.SessionID, RunID: row.RunID, Parents: row.Parents, BatchID: row.BatchID,
		StackID: row.StackID}
	for _, raw := range []struct {
		to   *json.RawMessage
		from json.RawMessage
	}{{&out.Legacy, row.Legacy},
		{&out.FrameOf, row.FrameOf}, {&out.Export, row.Export}, {&out.Tool, row.Tool}} {
		if len(raw.from) > 0 && string(raw.from) != "null" {
			*raw.to = raw.from
		}
	}
	_ = json.Unmarshal(row.MadeWith, &out.MadeWith)
	_ = json.Unmarshal(row.Audio, &out.Audio) // null leaves them nil
	if row.Kind == "audio" {                  // API 1.79: always sent on an audio take
		out.Sound = "voice"
		if row.Sound != nil {
			out.Sound = *row.Sound
		}
	}
	_ = json.Unmarshal(row.SourceMap, &out.SourceMap)
	_ = json.Unmarshal(row.Place, &out.Place) // API 1.126: null leaves it nil
	_ = json.Unmarshal(row.Code, &out.Code)   // API 1.137: null leaves it nil
	var svg dto.SvgFile                       // API 1.153: an SVG take (contracts/README.md, Image to SVG)
	if json.Unmarshal(row.Svg, &svg) == nil && svg.Key != "" {
		out.Format, out.Svg = "svg", &dto.TakeSvg{URL: signer.Sign(svg.Key), Bytes: svg.Bytes}
	}
	var score dto.ScoreFile // API 1.162: a YuE2 take's score (contracts/README.md, YuE2 songs)
	if json.Unmarshal(row.Score, &score) == nil && score.Key != "" {
		out.Score = &dto.TakeScore{URL: signer.Sign(score.Key), Bytes: score.Bytes, Plan: score.Plan}
		sign := func(f *dto.SideFile) *dto.TakeSideFile { // API 1.170: an ACE Music score's exports
			if f == nil {
				return nil
			}
			return &dto.TakeSideFile{URL: signer.Sign(f.Key), Bytes: f.Bytes}
		}
		out.Score.Midi, out.Score.MusicXML = sign(score.Midi), sign(score.MusicXML)
	}
	if m := out.MadeWith; m != nil { // API 1.168: a Slow-mo fill version
		if of, key, ok := FillOf(m.WorkflowID, m.Inputs); ok {
			out.FillOf, out.Fill = &of, &key
		}
	}
	var st dto.StretchOf // API 1.174: a Mixer stretch version
	if json.Unmarshal(row.Stretch, &st) == nil && st.Of != "" {
		out.StretchOf, out.Stretch = &st.Of, &st.StretchKey
	}
	if out.Parents == nil {
		out.Parents = []string{}
	}
	return out
}
