package gallery

import (
	"cmp"
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/common"
)

// nameCases are titles and their shared names (contracts/README.md, Name stacks), run through the database's rule.
var nameCases = map[string]string{
	"shot_01": "shot_01", "Toy shop": "Toy shop", "Grand final": "Grand final", "Photo copy": "Photo copy", // no marker
	"shot_01_v2": "shot_01", "shot_01 v3": "shot_01", "shot_01-final": "shot_01", "shot_01_final": "shot_01",
	"shot_01 - final": "shot_01", "shot (1)": "shot", "shot(12)": "shot", "shot_copy": "shot", "shot - copy": "shot",
	"shot (copy)": "shot", "shot_01 copy 2": "shot_01", "shot_01 - Copy (2)": "shot_01", "shot copy2": "shot",
	"shot take 2": "shot", "shot_take_12": "shot", "shot take2": "shot",
	"shot_01_v2_final": "shot_01", "shot (1) - copy": "shot", "shot (2) take 3 v4": "shot", // stacked up
	"Shot_V2": "Shot", "shot-FINAL": "shot", "shot_Copy": "shot", "shot TAKE 2": "shot", "shot__v2 ": "shot", // case, separators
	"shot_01_v2.png": "shot_01", "shot_01.PNG": "shot_01", "take.mp4": "take", "a.b": "a.b", "beat v2.wav": "beat", // extensions
	"shot_10": "shot_10", "shot 2": "shot 2", "shot_001": "shot_001", "IMG_0001": "IMG_0001", // a bare digit run is a name
	"shotv2": "shotv2", "finalcopy": "finalcopy", "re-final cut": "re-final cut", "shot final": "shot final", "shot copy": "shot copy",
	"_v2": "_v2", "(1)": "(1)", "v2": "v2", ".png": ".png", // nothing but markers stays whole
	"Café v2": "Café",
}

// rule runs titles through the database's nameOf and keyOf.
func rule(t *testing.T, f *fixture, titles []string) (names, keys map[string]string) {
	names, keys = map[string]string{}, map[string]string{}
	err := common.System(context.Background(), f.pool, func(tx pgx.Tx) error {
		rows, _ := tx.Query(context.Background(), `SELECT a.v, `+nameOf("a.v")+`, `+keyOf("a.v")+` FROM unnest($1::text[]) a(v)`, titles)
		var title, name, key string
		_, err := pgx.ForEachRow(rows, []any{&title, &name, &key}, func() error {
			names[title], keys[title] = name, key
			return nil
		})
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return names, keys
}

// The rule: every marker, stacked markers, case and spaces, extensions, digit runs that are names, what never stacks.
func TestNameRule(t *testing.T) {
	f := setup(t)
	stack := [][2]string{{"shot_01", "shot_01_v2"}, {"shot_01", "Shot_01-FINAL"}, {"shot 01", "Shot01 v2"}, {"shot", "shot (1)"},
		{"shot", "Shot_Copy"}, {"shot", "shot take 2"}, {"shot_01", "shot_01_v2_final"}, {"Toy Shop", "toyshop v2"},
		{"shot_01-final", "SHOT_01 v7"}, {"shot_01", "shot_01 copy 2"}, {"shot_01", "shot_01 - Copy (2)"}, {"shot_01", "shot_01.png"},
		{"Genre: jazz, slow and…", "Genre: jazz, slow and… · trimmed 1:30.00–2:30.00"}, {"Song", "Song · revoiced"},
		{"Song_v2", "Song · trimmed 0:00.00–1:00.00"},
		{"The Keeper and the Seal · Storm", "The Keeper and the Seal · Shot 3"}, {"Board", "Board · Block"}}
	apart := [][2]string{{"shot_01", "shot_10"}, {"shot_01", "shot_02"}, {"shot_01", "shot_1"}, {"shot", "shot_99"},
		{"shot", "shotv2"}, {"shot", "shot 2"}, {"shot_01", "shot 01"}, // only spaces are ignored, not _ or -
		{"IMG_0001", "IMG_0002"}, {"shot_010", "shot_020"}, {"Grand", "Grand final"}, {"Photo", "Photo copy"},
		{"The Keeper", "The Keeper and the Seal · Dawn"}}
	titles := []string{" Toy  Shop_V2 "}
	for title := range nameCases {
		titles = append(titles, title)
	}
	for _, pair := range append(stack, apart...) {
		titles = append(titles, pair[0], pair[1])
	}
	names, keys := rule(t, f, titles)
	for title, want := range nameCases {
		if names[title] != want {
			t.Errorf("name of %q = %q, want %q", title, names[title], want)
		}
	}
	for _, pair := range stack {
		if keys[pair[0]] != keys[pair[1]] {
			t.Errorf("%q and %q do not stack: %q, %q", pair[0], pair[1], keys[pair[0]], keys[pair[1]])
		}
	}
	for _, pair := range apart {
		if keys[pair[0]] == keys[pair[1]] {
			t.Errorf("%q and %q stack on %q", pair[0], pair[1], keys[pair[0]])
		}
	}
	if got := keys[" Toy  Shop_V2 "]; got != "toyshop" {
		t.Errorf("key = %q", got)
	}
}

// group: none or name, never with stack; a page of name stacks has its own cursors.
func TestParseGroup(t *testing.T) {
	at := time.Date(2026, 12, 6, 10, 0, 0, 123456000, time.UTC)
	named := cursor{CreatedAt: at, Order: "newest", Name: "shot_01", Kind: "image", Group: "name"}.encode()
	if filter, detail := ParseFilter(url.Values{"group": {"name"}, "cursor": {named}}, true); detail != "" ||
		filter.Group != "name" || filter.After.Kind != "image" || filter.After.Name != "shot_01" || !filter.After.CreatedAt.Equal(at) {
		t.Fatal(filter, detail)
	}
	if filter, detail := ParseFilter(url.Values{"group": {"none"}, "stack": {"true"}}, true); detail != "" || filter.Group != "" || !filter.Stack {
		t.Fatal(filter, detail)
	}
	if filter, _ := ParseFilter(url.Values{"group": {"name"}}, false); filter.Group != "" {
		t.Fatal("group read where it is not a filter", filter)
	}
	if _, detail := ParseFilter(url.Values{"group": {"name"}, "stack": {"true"}}, true); detail != "group and stack are separate groupings; send one of them" {
		t.Fatal(detail)
	}
	plain := cursor{CreatedAt: at, ID: userB, Order: "newest"}.encode()
	for _, bad := range []url.Values{{"group": {"names"}}, {"group": {""}, "cursor": {named}}, {"cursor": {named}},
		{"group": {"name"}, "cursor": {plain}}, {"group": {"name"}, "order": {"oldest"}, "cursor": {named}},
		{"group": {"name"}, "cursor": {cursor{CreatedAt: at, Order: "newest", Group: "name"}.encode()}},
		{"group": {"name"}, "cursor": {cursor{CreatedAt: at, Order: "newest", Kind: "image", Group: "other"}.encode()}},
		{"stack": {"true"}, "cursor": {cursor{CreatedAt: at, Order: "newest", Kind: "image", Group: "name", Stack: true}.encode()}}} {
		if _, detail := ParseFilter(bad, true); detail == "" {
			t.Errorf("%v accepted", bad)
		}
	}
}

// group=name (contracts/README.md, Name stacks): one cover per kind and name key with its count and shared name;
// filters apply to members first; every order pages without gaps; another user's takes never join.
func TestNameStacks(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	base := time.Date(2026, 12, 6, 9, 0, 0, 0, time.UTC)
	insert := func(owner, kind, title string, minute int, starred bool) string {
		id := utility.NewID()
		f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, created_at, starred)
			VALUES ($1, $2, $3, 'import', $4, $5, 'image/png', 1, true, $6, $7)`,
			id, owner, kind, title, "u/"+owner+"/"+id, base.Add(time.Duration(minute)*time.Minute), starred)
		return id
	}
	first := insert(userA, "image", "shot_01", 0, false)
	v2 := insert(userA, "image", "Shot_01_v2", 1, false)
	final := insert(userA, "image", "shot_01_final.png", 2, true)
	v3 := insert(userA, "image", "shot_01_v3", 3, false)
	ten := insert(userA, "image", "shot_10", 4, false)
	video := insert(userA, "video", "shot_01", 5, false)
	insert(userA, "image", "toy shop (1)", 6, false)
	toy := insert(userA, "image", "Toy Shop - copy", 7, false)
	insert(userB, "image", "shot_01_v9", 8, true)

	list := func(filter Filter) dto.TakePage {
		filter.Group = "name"
		filter.Limit = cmp.Or(filter.Limit, 60)
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	page := list(Filter{})
	if got := strings.Join(ids(page), ","); got != strings.Join([]string{toy, video, ten, final}, ",") {
		t.Fatal("name stacks", got)
	}
	for i, want := range []dto.TakeStack{{Count: 2, Name: "Toy Shop"}, {Count: 1, Name: "shot_01"}, {Count: 1, Name: "shot_10"},
		{Count: 4, Name: "shot_01"}} {
		if page.Takes[i].Stack == nil || *page.Takes[i].Stack != want {
			t.Errorf("%d: %+v, want %+v", i, page.Takes[i].Stack, want)
		}
	}
	starred := true
	if page := list(Filter{Starred: &starred}); len(page.Takes) != 1 || page.Takes[0].ID != final || page.Takes[0].Stack.Count != 1 {
		t.Fatal("starred", ids(page))
	}
	if page := list(Filter{Words: []string{"v2"}}); len(page.Takes) != 1 || page.Takes[0].ID != v2 || page.Takes[0].Stack.Count != 1 {
		t.Fatal("q", ids(page))
	}
	// name_key (contracts/README.md, Name stacks): one name stack's members, exactly — no near matches, any member's
	// form of the name opens the group (the rule normalises both sides)
	if _, detail := ParseFilter(url.Values{"name_key": {strings.Repeat("x", 201)}}, true); detail != "name_key must be at most 200 characters" {
		t.Fatal(detail)
	}
	page, err := f.service.List(ctx, callerA, Filter{Limit: 60, NameKey: "Shot_01-FINAL"})
	if err != nil {
		t.Fatal(err)
	}
	// members of every kind stacking on the key, newest first; the kind filter narrows to one kind's
	if got := ids(page); strings.Join(got, ",") != strings.Join([]string{video, v3, final, v2, first}, ",") {
		t.Fatal("name_key", got)
	}
	kind := "image"
	page, err = f.service.List(ctx, callerA, Filter{Limit: 60, Kind: kind, NameKey: "Shot_01-FINAL"})
	if err != nil {
		t.Fatal(err)
	}
	if got := ids(page); strings.Join(got, ",") != strings.Join([]string{v3, final, v2, first}, ",") {
		t.Fatal("name_key kind", got)
	}
	for order, want := range map[string][]string{"oldest": {final, ten, video, toy}, "starred": {final, toy, video, ten},
		"name": {final, video, ten, toy}} {
		if got := ids(list(Filter{Order: order})); strings.Join(got, ",") != strings.Join(want, ",") {
			t.Errorf("%s: %v, want %v", order, got, want)
		}
	}
	for _, order := range takeOrders {
		var paged []string
		filter := Filter{Limit: 1, Order: order}
		for {
			page := list(filter)
			paged = append(paged, ids(page)...)
			if page.NextCursor == nil {
				break
			}
			var detail string
			query := url.Values{"group": {"name"}, "order": {order}, "limit": {"1"}, "cursor": {*page.NextCursor}}
			if filter, detail = ParseFilter(query, true); detail != "" {
				t.Fatal(detail)
			}
		}
		if want := ids(list(Filter{Order: order})); strings.Join(paged, ",") != strings.Join(want, ",") || len(paged) != 4 {
			t.Fatalf("%s: pages %v, list %v", order, paged, want)
		}
	}
	// the stack_id grouping is untouched by it
	if page, _ := f.service.List(ctx, callerA, Filter{Limit: 60, Stack: true}); len(page.Takes) != 8 || page.Takes[0].Stack.Name != "" {
		t.Fatal("stack=true", ids(page))
	}
	// a blank title is its own key: two untitled takes never stack
	blank1, blank2 := insert(userA, "image", "", 20, false), insert(userA, "image", " ", 21, false)
	if page := list(Filter{Limit: 2}); len(page.Takes) != 2 || page.Takes[0].ID != blank2 || page.Takes[1].ID != blank1 ||
		page.Takes[0].Stack.Count != 1 || page.Takes[1].Stack.Count != 1 {
		t.Fatal("blank titles", ids(page))
	}
}
