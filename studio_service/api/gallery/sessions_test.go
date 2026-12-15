package gallery

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
)

// group=session: parsed, never with stack; its cursors carry their session.
func TestParseGroupSession(t *testing.T) {
	at := time.Date(2026, 12, 15, 10, 0, 0, 123456000, time.UTC)
	c := cursor{CreatedAt: at, ID: userB, Order: "newest", Group: "session", Session: userA, GroupAt: &at, AsOf: &at}.encode()
	if filter, detail := ParseFilter(url.Values{"group": {"session"}, "cursor": {c}}, true); detail != "" ||
		filter.Group != "session" || filter.After.Session != userA || !filter.After.GroupAt.Equal(at) {
		t.Fatal(filter, detail)
	}
	none := cursor{CreatedAt: at, ID: userB, Order: "oldest", Group: "session", GroupAt: &at, AsOf: &at}.encode()
	if _, detail := ParseFilter(url.Values{"group": {"session"}, "order": {"oldest"}, "cursor": {none}}, true); detail != "" {
		t.Fatal(detail)
	}
	if _, detail := ParseFilter(url.Values{"group": {"session"}, "stack": {"true"}}, true); detail == "" {
		t.Fatal("group=session with stack")
	}
	if _, detail := ParseFilter(url.Values{"group": {"sessions"}}, true); detail != "group must be none, name or session" {
		t.Fatal(detail)
	}
	for _, bad := range []string{
		cursor{CreatedAt: at, ID: userB, Order: "newest", Group: "session"}.encode(),                                        // no GroupAt
		cursor{CreatedAt: at, ID: userB, Order: "newest", Group: "session", GroupAt: &at}.encode(),                          // no AsOf
		cursor{CreatedAt: at, Order: "newest", Group: "session", GroupAt: &at, AsOf: &at}.encode(),                          // no take
		cursor{CreatedAt: at, ID: userB, Order: "newest", Group: "session", Session: "x", GroupAt: &at, AsOf: &at}.encode(), // bad session
		cursor{CreatedAt: at, ID: userB, Order: "newest"}.encode(),                                                          // another group's
	} {
		if _, detail := ParseFilter(url.Values{"group": {"session"}, "cursor": {bad}}, true); detail == "" {
			t.Errorf("%s accepted", bad)
		}
	}
}

// group=session (contracts/README.md, Session groups): sessions newest first by their newest matching take, no
// session last, the order inside; groups with title, place and count; filters first; every order pages without gaps
// across sessions; another user's takes and sessions never show.
func TestSessionGroups(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	base := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	narration, boardSession, board, other := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	f.system(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'Making-of narration'), ($3, $2, 'hidden'),
		($4, $5, 'B''s session')`, narration, userA, boardSession, other, userB)
	f.system(`INSERT INTO magic_boards (id, owner_id, name, doc, session_id) VALUES ($1, $2, 'I Learned to Fly', '{}', $3)`,
		board, userA, boardSession)
	insert := func(owner string, session any, title string, minute int, starred bool) string {
		id := utility.NewID()
		f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, created_at, starred, session_id)
			VALUES ($1, $2, 'image', 'import', $3, $4, 'image/png', 1, true, $5, $6, $7)`,
			id, owner, title, "u/"+owner+"/"+id, base.Add(time.Duration(minute)*time.Minute), starred, session)
		return id
	}
	n1 := insert(userA, narration, "c", 0, false)
	n2 := insert(userA, narration, "a", 10, false)
	n3 := insert(userA, narration, "b", 2, true)
	b1 := insert(userA, boardSession, "e", 5, false)
	b2 := insert(userA, boardSession, "d", 6, false)
	u1 := insert(userA, nil, "f", 20, false)
	u2 := insert(userA, nil, "g", 1, true)
	bTake := insert(userB, other, "b's", 30, false)

	list := func(filter Filter) dto.TakePage {
		filter.Group = "session"
		if filter.Limit == 0 {
			filter.Limit = 60
		}
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	join := func(list []string) string { return strings.Join(list, ",") }
	page := list(Filter{})
	if got := join(ids(page)); got != join([]string{n2, n3, n1, b2, b1, u1, u2}) {
		t.Fatal("newest", got)
	}
	want := []dto.TakeGroup{
		{SessionID: &narration, Title: "Making-of narration", Place: &dto.TakePlace{Kind: "create", ID: narration, Title: "Making-of narration"}, Count: 3},
		{SessionID: &boardSession, Title: "I Learned to Fly", Place: &dto.TakePlace{Kind: "magic", ID: board, Title: "I Learned to Fly"}, Count: 2},
		{Count: 2},
	}
	if fmt.Sprintf("%+v", groupsOf((*page.Groups))) != fmt.Sprintf("%+v", groupsOf(want)) {
		t.Fatalf("groups %+v, want %+v", groupsOf((*page.Groups)), groupsOf(want))
	}
	// sessions stay newest first; the order sorts inside
	for order, want := range map[string][]string{"oldest": {n1, n3, n2, b1, b2, u2, u1}, "starred": {n3, n2, n1, b2, b1, u2, u1},
		"name": {n2, n3, n1, b2, b1, u1, u2}, "longest": {n2, n3, n1, b2, b1, u1, u2}} {
		if got := join(ids(list(Filter{Order: order}))); got != join(want) {
			t.Errorf("%s: %s, want %s", order, got, join(want))
		}
	}
	// filters apply first: a session with no match has no group; counts are the matches
	starred := true
	if page := list(Filter{Starred: &starred}); join(ids(page)) != join([]string{n3, u2}) || len((*page.Groups)) != 2 ||
		(*page.Groups)[0].Count != 1 || (*page.Groups)[1].SessionID != nil {
		t.Fatal("starred", ids(page), groupsOf((*page.Groups)))
	}
	// every order pages without gaps across sessions and into no session; each page's groups carry full counts
	for _, order := range takeOrders {
		for _, limit := range []int{1, 2, 3} {
			var paged []string
			filter := Filter{Limit: limit, Order: order}
			for {
				page := list(filter)
				paged = append(paged, ids(page)...)
				for _, g := range *page.Groups {
					if g.SessionID != nil && *g.SessionID == narration && g.Count != 3 {
						t.Fatalf("%s/%d: a page's count %d", order, limit, g.Count)
					}
				}
				if page.NextCursor == nil {
					break
				}
				var detail string
				query := url.Values{"group": {"session"}, "order": {order}, "limit": {fmt.Sprint(limit)}, "cursor": {*page.NextCursor}}
				if filter, detail = ParseFilter(query, true); detail != "" {
					t.Fatal(detail)
				}
			}
			if want := ids(list(Filter{Order: order})); join(paged) != join(want) || len(paged) != 7 {
				t.Fatalf("%s/%d: pages %v, list %v", order, limit, paged, want)
			}
		}
	}
	// owner scoping: B sees only B's; a take of A's in B's session shows without B's title or place
	if page, _ := f.service.List(ctx, callerB, Filter{Limit: 60, Group: "session"}); join(ids(page)) != bTake ||
		len((*page.Groups)) != 1 || (*page.Groups)[0].Title != "B's session" {
		t.Fatal("B", ids(page), groupsOf((*page.Groups)))
	}
	stray := insert(userA, other, "stray", 40, false)
	if page := list(Filter{}); page.Takes[0].ID != stray || (*page.Groups)[0].Title != "" || (*page.Groups)[0].Place != nil ||
		strings.Contains(join(ids(page)), bTake) {
		t.Fatal("another user's session", ids(page), groupsOf((*page.Groups)))
	}
	// a deleted session's takes join no session
	f.system(`DELETE FROM sessions WHERE id = $1`, narration)
	if page := list(Filter{}); len((*page.Groups)) != 3 || (*page.Groups)[2].SessionID != nil || (*page.Groups)[2].Count != 5 {
		t.Fatal("deleted session", groupsOf((*page.Groups)))
	}
}

// groupsOf shows groups by value, for comparing.
func groupsOf(groups []dto.TakeGroup) []string {
	out := []string{}
	for _, g := range groups {
		place := "<nil>"
		if g.Place != nil {
			place = fmt.Sprintf("%+v", *g.Place)
		}
		out = append(out, fmt.Sprintf("%s|%s|%s|%d", groupKey(g), g.Title, place, g.Count))
	}
	return out
}

// Takes made while paging (review, alpha.18 row 1): one in the cursor's session and one in an older session not yet
// loaded; every take there before the first page is listed once, none skipped, and no session jumps the cursor.
func TestSessionGroupsWhilePaging(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	now := time.Now().UTC()
	a, b, c := utility.NewID(), utility.NewID(), utility.NewID()
	f.system(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $4, 'a'), ($2, $4, 'b'), ($3, $4, 'c')`, a, b, c, userA)
	insert := func(session string, at time.Time) string {
		id := utility.NewID()
		f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, created_at, session_id)
			VALUES ($1, $2, 'image', 'import', 'x', $3, 'image/png', 1, true, $4, $5)`, id, userA, "u/"+userA+"/"+id, at, session)
		return id
	}
	var before []string
	for i, session := range []string{a, a, a, b, b, c, c} { // a newest, then b, then c
		before = append(before, insert(session, now.Add(-time.Duration(i+1)*time.Hour)))
	}
	for _, order := range takeOrders {
		filter := Filter{Limit: 2, Order: order, Group: "session"}
		seen := map[string]int{}
		for page := 0; ; page++ {
			got, err := f.service.List(ctx, callerA, filter)
			if err != nil {
				t.Fatal(err)
			}
			for _, take := range got.Takes {
				seen[take.ID]++
			}
			if page == 0 { // the cursor sits in a; a and c each get a new take
				insert(a, time.Now().UTC().Add(time.Minute))
				insert(c, time.Now().UTC().Add(time.Minute))
			}
			if got.NextCursor == nil {
				break
			}
			var detail string
			query := url.Values{"group": {"session"}, "order": {order}, "limit": {"2"}, "cursor": {*got.NextCursor}}
			if filter, detail = ParseFilter(query, true); detail != "" {
				t.Fatal(detail)
			}
		}
		for _, id := range before {
			if seen[id] != 1 {
				t.Fatalf("%s: take %s listed %d times", order, id, seen[id])
			}
		}
	}
}
