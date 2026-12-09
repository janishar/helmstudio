package gallery

import (
	"bytes"
	"cmp"
	"context"
	"crypto/md5"
	"database/sql"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/migrations"
	"github.com/helmstudio/studio_service/registry"
)

const (
	userA = "7d1e5c2a-9b3f-4e8d-a1c6-2f4b8e9d0a13"
	userB = "11111111-2222-4333-8444-555555555555"
)

var (
	callerA = common.Caller{ID: userA}
	callerB = common.Caller{ID: userB}
)

// ------------------------------------------------------------------ without a database

// pngHeader is a PNG signature and IHDR of a w × h image: enough for image.DecodeConfig.
func pngHeader(w, h uint32) []byte {
	ihdr := binary.BigEndian.AppendUint32(binary.BigEndian.AppendUint32([]byte("IHDR"), w), h)
	ihdr = append(ihdr, 8, 6, 0, 0, 0)
	out := binary.BigEndian.AppendUint32([]byte("\x89PNG\r\n\x1a\n"), 13)
	out = append(out, ihdr...)
	return binary.BigEndian.AppendUint32(out, crc32.ChecksumIEEE(ihdr))
}

// webpHeader is a lossless 1 × 1 WebP (VP8L) header.
var webpHeader = []byte("RIFF\x12\x00\x00\x00WEBPVP8L\x05\x00\x00\x00\x2f\x00\x00\x00\x00\x00")

// encoded is a real 3 × 2 image as format.
func encoded(t *testing.T, format string) []byte {
	img := image.NewRGBA(image.Rect(0, 0, 3, 2))
	img.Set(1, 1, color.White)
	var out bytes.Buffer
	var err error
	if format == "png" {
		err = png.Encode(&out, img)
	} else {
		err = jpeg.Encode(&out, img, nil)
	}
	if err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// oriented is encoded(t, "jpeg") with an APP1 Exif segment whose IFD0 holds Orientation.
func oriented(t *testing.T, order binary.AppendByteOrder, orientation uint16) []byte {
	tiff := []byte("MM\x00\x2a")
	if order == binary.AppendByteOrder(binary.LittleEndian) {
		tiff = []byte("II\x2a\x00")
	}
	tiff = order.AppendUint32(tiff, 8)
	tiff = order.AppendUint16(tiff, 1)
	tiff = order.AppendUint16(tiff, 0x0112)
	tiff = order.AppendUint16(tiff, 3) // SHORT
	tiff = order.AppendUint32(tiff, 1)
	tiff = order.AppendUint16(tiff, orientation)
	tiff = append(tiff, 0, 0, 0, 0, 0, 0) // value padding, then no next IFD
	app1 := append([]byte("Exif\x00\x00"), tiff...)
	segment := binary.BigEndian.AppendUint16([]byte{0xFF, 0xE1}, uint16(len(app1)+2))
	jpg := encoded(t, "jpeg")
	return append(append(append([]byte{}, jpg[:2]...), append(segment, app1...)...), jpg[2:]...)
}

// checkImage takes only a real image of the declared type, at most MaxSide a side.
func TestCheckImage(t *testing.T) {
	for _, test := range []struct {
		name, contentType string
		head              []byte
		w, h              int
		detail            string
	}{
		{"png", "image/png", encoded(t, "png"), 3, 2, ""},
		{"jpeg", "image/jpeg", encoded(t, "jpeg"), 3, 2, ""},
		{"webp", "image/webp", webpHeader, 1, 1, ""},
		{"html as png", "image/png", []byte("<html><script>alert(1)</script></html>"), 0, 0, "not a valid png image"},
		{"png as jpeg", "image/jpeg", encoded(t, "png"), 0, 0, "not a valid jpeg image"},
		{"empty", "image/webp", nil, 0, 0, "not a valid webp image"},
		{"16384 wide", "image/png", pngHeader(16384, 1), 16384, 1, ""},
		{"too wide", "image/png", pngHeader(16385, 1), 0, 0, "image is larger than 16384 px"},
		{"too tall", "image/png", pngHeader(1, 20000), 0, 0, "image is larger than 16384 px"},
		{"50 MP", "image/png", pngHeader(10000, 5000), 10000, 5000, ""},
		{"over 50 MP", "image/png", pngHeader(13000, 13000), 0, 0, "image is larger than 50 MP"},
		{"jpeg turned a quarter", "image/jpeg", oriented(t, binary.BigEndian, 6), 2, 3, ""},
		{"jpeg turned a quarter (II)", "image/jpeg", oriented(t, binary.LittleEndian, 8), 2, 3, ""},
		{"jpeg upside down", "image/jpeg", oriented(t, binary.LittleEndian, 3), 3, 2, ""},
	} {
		w, h, detail := checkImage(test.head, test.contentType)
		if w != test.w || h != test.h || detail != test.detail {
			t.Errorf("%s: %d × %d %q", test.name, w, h, detail)
		}
	}
}

// ParseFilter reads every query value; a malformed one is a 422 detail; cursors round-trip.
func TestParseFilter(t *testing.T) {
	filter, detail := ParseFilter(url.Values{"kind": {"image"}, "source": {"upload"}, "starred": {"false"},
		"session_id": {userA}, "batch_id": {userB}, "q": {"  red   fox "}, "limit": {"2"}}, true)
	if detail != "" || filter.Kind != "image" || filter.Source != "upload" || filter.Starred == nil || *filter.Starred ||
		filter.SessionID != userA || filter.BatchID != userB || strings.Join(filter.Words, ",") != "red,fox" || filter.Limit != 2 {
		t.Fatal(filter, detail)
	}
	for _, class := range []string{"music", "sound", "voice"} { // API 1.79: a sound class is a kind filter
		if filter, detail := ParseFilter(url.Values{"kind": {class}}, true); detail != "" || filter.Kind != class {
			t.Fatal(filter, detail)
		}
	}
	if filter, _ := ParseFilter(url.Values{"session_id": {"x"}, "batch_id": {"x"}}, false); filter.SessionID != "" ||
		filter.BatchID != "" || filter.Limit != 60 {
		t.Fatal("session_id read where it is not a filter", filter)
	}
	if filter, detail := ParseFilter(url.Values{"format": {"svg"}}, true); detail != "" || filter.Format != "svg" { // API 1.153
		t.Fatal(filter, detail)
	}
	for _, bad := range []url.Values{{"format": {"gif"}}, {"kind": {"gif"}}, {"source": {"timeline"}}, {"starred": {"1"}}, {"session_id": {"x"}}, {"batch_id": {"x"}},
		{"q": {strings.Repeat("a", 201)}}, {"limit": {"0"}}, {"limit": {"201"}}, {"limit": {"x"}}, {"cursor": {"nope"}},
		{"cursor": {cursor{CreatedAt: time.Now(), ID: "x", Order: "newest"}.encode()}}, {"order": {"random"}},
		{"order": {"name"}, "cursor": {cursor{CreatedAt: time.Now(), ID: userB, Order: "newest"}.encode()}}} {
		if _, detail := ParseFilter(bad, true); detail == "" {
			t.Errorf("%v accepted", bad)
		}
	}
	at := time.Date(2026, 11, 14, 10, 0, 0, 123456000, time.UTC)
	back, ok := decodeCursor(cursor{CreatedAt: at, ID: userB, Order: "newest"}.encode())
	if !ok || !back.CreatedAt.Equal(at) || back.ID != userB || back.Order != "newest" {
		t.Fatal(back, ok)
	}
	// API 1.44: a cursor of another order keeps its sort keys
	named := cursor{CreatedAt: at, ID: userB, Order: "name", Name: "Fox | 2"}.encode()
	if back, ok := decodeCursor(named); !ok || back.Name != "Fox | 2" || back.Order != "name" {
		t.Fatal(back, ok)
	}
	if filter, detail := ParseFilter(url.Values{"order": {"name"}, "cursor": {named}}, true); detail != "" || filter.Order != "name" {
		t.Fatal(filter, detail)
	}
	// API 1.126: stack and stack_id; a page of stacks has its own cursors
	stacked := cursor{CreatedAt: at, ID: userB, Order: "newest", Stack: true}.encode()
	if filter, detail := ParseFilter(url.Values{"stack": {"true"}, "stack_id": {userA}, "cursor": {stacked}}, true); detail != "" ||
		!filter.Stack || filter.StackID != userA || !filter.After.Stack {
		t.Fatal(filter, detail)
	}
	// API 1.126: place, and source magic (a filter only)
	if filter, detail := ParseFilter(url.Values{"place": {userA}, "source": {"magic"}}, true); detail != "" ||
		filter.Place != userA || filter.Source != "magic" {
		t.Fatal(filter, detail)
	}
	if filter, _ := ParseFilter(url.Values{"place": {"x"}}, false); filter.Place != "" {
		t.Fatal("place read where it is not a filter", filter)
	}
	for _, bad := range []url.Values{{"place": {"x"}}, {"stack": {"1"}}, {"stack_id": {"x"}}, {"cursor": {stacked}},
		{"stack": {"true"}, "cursor": {cursor{CreatedAt: at, ID: userB, Order: "newest"}.encode()}}} {
		if _, detail := ParseFilter(bad, true); detail == "" {
			t.Errorf("%v accepted", bad)
		}
	}
}

// Request bodies: unknown fields and bad values are 422 details; an upload's title is its base name.
func TestBodies(t *testing.T) {
	title, starred := " Fox ", true
	for body, want := range map[*dto.TakePatch]string{
		{Title: &title}: "", {Starred: &starred}: "", {}: "title, starred or cover is required",
		{Title: new(string)}: "title must be 1-200 characters", {Cover: new(bool)}: "cover can only be true",
	} {
		if got := body.Validate(); got != want {
			t.Errorf("%+v: %q", body, got)
		}
	}
	var patch dto.TakePatch
	if err := patch.UnmarshalJSON([]byte(`{"starred": true, "key": "u/x"}`)); err != nil || patch.Validate() != "key: not a field of TakePatch" {
		t.Fatal(patch.Validate())
	}
	seconds := []float64{3, 600.5}
	clip := dto.ImportVideo{DurationS: 2, FPS: 24, Frames: 48, Poster: &dto.ImportImage{ContentType: "image/webp", Bytes: 9, Width: 4, Height: 2}}
	for _, test := range []struct {
		body dto.UploadCreate
		want string
	}{
		{dto.UploadCreate{Filename: "C:\\pics\\fox reference 1.JPG", ContentType: "image/jpeg", Bytes: 1}, ""},
		{dto.UploadCreate{Filename: "a.svg", ContentType: "image/svg+xml", Bytes: 1}, "only png, jpeg and webp images, wav, mp3, m4a and flac audio or mp4 video can be uploaded"},
		{dto.UploadCreate{Filename: "a.wav", ContentType: "audio/wav", Bytes: 1, DurationS: &seconds[0]}, ""},
		{dto.UploadCreate{Filename: "a.mp3", ContentType: "audio/mpeg", Bytes: 1}, "duration_s is required for audio"},
		{dto.UploadCreate{Filename: "a.mp3", ContentType: "audio/mpeg", Bytes: 1, DurationS: &seconds[1]}, "audio is longer than 600 s"},
		{dto.UploadCreate{Filename: "a.png", ContentType: "image/png", Bytes: 1, DurationS: &seconds[0]}, "duration_s is for audio only"},
		{dto.UploadCreate{Filename: "a.png", ContentType: "image/png", Bytes: dto.MaxUploadBytes + 1}, "file is larger than 50 MB"},
		// API 1.159: audio up to 300 MB
		{dto.UploadCreate{Filename: "a.wav", ContentType: "audio/wav", Bytes: dto.MaxAudioBytes, DurationS: &seconds[0]}, ""},
		{dto.UploadCreate{Filename: "a.wav", ContentType: "audio/wav", Bytes: dto.MaxAudioBytes + 1, DurationS: &seconds[0]}, "audio is larger than 300 MB"},
		{dto.UploadCreate{Filename: "a.png", ContentType: "image/png"}, "bytes must be at least 1"},
		{dto.UploadCreate{ContentType: "image/png", Bytes: 1}, "filename must be 1-255 characters"},
		// API 1.79: an audio upload's class
		{dto.UploadCreate{Filename: "a.wav", ContentType: "audio/wav", Bytes: 1, DurationS: &seconds[0], Sound: "music"}, ""},
		{dto.UploadCreate{Filename: "a.wav", ContentType: "audio/wav", Bytes: 1, DurationS: &seconds[0], Sound: "song"}, "sound must be music, sound or voice"},
		{dto.UploadCreate{Filename: "a.png", ContentType: "image/png", Bytes: 1, Sound: "music"}, "only audio has a sound class"},
		// API 1.152: a video upload
		{dto.UploadCreate{Filename: "a.mp4", ContentType: "video/mp4", Bytes: dto.MaxVideoBytes, Width: 4, Height: 2, Video: &clip}, ""},
		{dto.UploadCreate{Filename: "a.mp4", ContentType: "video/mp4", Bytes: dto.MaxVideoBytes + 1, Width: 4, Height: 2, Video: &clip}, "file is larger than 2 GB"},
		{dto.UploadCreate{Filename: "a.mp4", ContentType: "video/mp4", Bytes: 1, Video: &clip}, "a video needs width, height and video"},
		{dto.UploadCreate{Filename: "a.mp4", ContentType: "video/mp4", Bytes: 1, Width: 4, Height: 2, Video: &dto.ImportVideo{DurationS: 1, FPS: 24, Frames: 24}}, "video.poster must be png, jpeg or webp"},
		{dto.UploadCreate{Filename: "a.mp4", ContentType: "video/mp4", Bytes: 1, Width: 4, Height: 2, Video: &clip, DurationS: &seconds[0]}, "duration_s and sound are for audio only"},
		{dto.UploadCreate{Filename: "a.png", ContentType: "image/png", Bytes: 1, Width: 4, Height: 2}, "width, height and video are for a video only"},
	} {
		if got := test.body.Validate(); got != test.want {
			t.Errorf("%+v: %q", test.body, got)
		}
	}
	if got := (&dto.UploadCreate{Filename: "C:\\pics\\fox reference 1.JPG"}).Title(); got != "fox reference 1" {
		t.Fatal(got)
	}
	if got := (&dto.UploadCreate{Filename: ".png"}).Title(); got != ".png" {
		t.Fatal(got)
	}
	prompt := "  A fox at dusk\nsecond line"
	if got := Title(dto.MadeWith{Prompt: &prompt, WorkflowTitle: "Echo"}); got != "A fox at dusk" {
		t.Fatal(got)
	}
	if got := Title(dto.MadeWith{WorkflowTitle: "Echo"}); got != "Echo" {
		t.Fatal(got)
	}
	long := strings.Repeat("é", 100)
	if got := Title(dto.MadeWith{Prompt: &long}); got != strings.Repeat("é", 79)+"…" {
		t.Fatal(got)
	}
	// cut at a word with "…", at most 80 characters (alpha.2 item 21)
	words := "Elias at the window, morning light through lace curtains, the warm hand-drawn look of an old film"
	got := Title(dto.MadeWith{Prompt: &words})
	if got != "Elias at the window, morning light through lace curtains, the warm hand-drawn…" ||
		utf8.RuneCountInString(got) > 80 {
		t.Fatal(got)
	}
	// a short word then one long word: cutting at the space would keep only "token…", so it cuts mid-word at 79
	tokenWord := "98d507921f3f " + strings.Repeat("w", 100)
	if got := Title(dto.MadeWith{Prompt: &tokenWord}); got != tokenWord[:79]+"…" {
		t.Fatal(got)
	}
	exact := strings.Repeat("a", 80)
	if got := Title(dto.MadeWith{Prompt: &exact}); got != exact {
		t.Fatal(got)
	}
}

// ------------------------------------------------------------------ with a database

// fixture is a migrated scratch schema (gallery_test, so it never meets the tests package's public schema), the
// service on a memory store, and one session with one run of user A.
type fixture struct {
	t                *testing.T
	pool             *pgxpool.Pool
	store            *storage.Memory
	service          *Service
	sessionID, runID string
}

// setup skips without TEST_DATABASE_URL.
func setup(t *testing.T) *fixture {
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	sqldb, err := sql.Open("pgx", base)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := sqldb.Exec(`DROP SCHEMA IF EXISTS gallery_test CASCADE; CREATE SCHEMA gallery_test`); err != nil {
		t.Fatal(err)
	}
	sqldb.Close()
	separator := "?"
	if strings.Contains(base, "?") {
		separator = "&"
	}
	url := base + separator + "search_path=gallery_test"
	if sqldb, err = sql.Open("pgx", url); err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(migrations.FS)
	goose.SetLogger(goose.NopLogger())
	_ = goose.SetDialect("postgres")
	if err := goose.Up(sqldb, "."); err != nil {
		t.Fatal(err)
	}
	sqldb.Close()
	pool, err := pgxpool.New(context.Background(), url)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	f := &fixture{t: t, pool: pool, store: storage.NewMemory(), sessionID: utility.NewID(), runID: utility.NewID()}
	reg := &registry.Registry{}
	find := func(_ context.Context, _ common.Caller, id string) (registry.Workflow, *int, error) {
		workflow, ok := reg.Workflow(id)
		if !ok {
			return workflow, nil, errNotFound
		}
		return workflow, nil, nil
	}
	f.service = NewService(pool, common.NewSigner("test-secret-0123456789", "http://kong", time.Hour), f.store, reg, find)
	f.system(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'S')`, f.sessionID, userA)
	f.system(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'running')`,
		f.runID, userA, f.sessionID)
	return f
}

// system runs one statement as System.
func (f *fixture) system(query string, args ...any) {
	f.t.Helper()
	if err := common.System(context.Background(), f.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(context.Background(), query, args...)
		return err
	}); err != nil {
		f.t.Fatal(err)
	}
}

// record stores output index of the fixture's run with prompt, as the projector does, and returns the take id.
func (f *fixture) record(index int, prompt string) string {
	f.t.Helper()
	var id string
	err := common.System(context.Background(), f.pool, func(tx pgx.Tx) (err error) {
		id, err = Record(context.Background(), tx, Output{OwnerID: userA, SessionID: f.sessionID, RunID: f.runID, Index: index,
			Key: "u/" + userA + "/runs/" + f.runID + "/" + string(rune('0'+index)) + ".png", Kind: "image", Bytes: 10,
			MadeWith: dto.MadeWith{WorkflowID: "echo", WorkflowTitle: "Echo", Inputs: map[string]any{"prompt.text": prompt}, Prompt: &prompt}})
		return err
	})
	if err != nil {
		f.t.Fatal(err)
	}
	return id
}

// status is the HTTP status of err (200 for nil).
func status(err error) int {
	var apiError *network.APIError
	if err == nil {
		return 200
	}
	if errors.As(err, &apiError) {
		return apiError.Code
	}
	return 500
}

// ids lists a page's take ids.
func ids(page dto.TakePage) []string {
	out := []string{}
	for _, take := range page.Takes {
		out = append(out, take.ID)
	}
	return out
}

// A run output is stored once per (run, index); its take carries signed links (never the key), and another user's
// id is a 404 on every route.
func TestTakesAndIsolation(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	first := f.record(0, "a red fox\nat dusk")
	if again := f.record(0, "a red fox"); again != first {
		t.Fatalf("the same output made a second take: %s, %s", first, again)
	}
	take, err := f.service.Get(ctx, callerA, first)
	if err != nil || take.Title != "a red fox" || take.Source != "create" || take.ContentType != "image/png" ||
		take.MadeWith == nil || *take.MadeWith.Prompt != "a red fox\nat dusk" || take.RunID == nil || *take.RunID != f.runID ||
		len(take.Parents) != 0 || !strings.HasPrefix(take.URL, "http://kong/files/u/"+userA+"/runs/") || take.ThumbURL != take.URL {
		t.Fatal(take, err)
	}
	reuse, err := f.service.Reuse(ctx, callerA, first)
	if err != nil || reuse.WorkflowID != "echo" || reuse.Inputs["prompt.text"] != "a red fox\nat dusk" {
		t.Fatal(reuse, err)
	}

	// user B sees nothing of A's, whatever the route
	starred := true
	for name, err := range map[string]error{
		"get": func() error { _, err := f.service.Get(ctx, callerB, first); return err }(),
		"update": func() error {
			_, err := f.service.Update(ctx, callerB, first, &dto.TakePatch{Starred: &starred})
			return err
		}(),
		"reuse":    func() error { _, err := f.service.Reuse(ctx, callerB, first); return err }(),
		"complete": func() error { _, err := f.service.CompleteUpload(ctx, callerB, first); return err }(),
		"session": func() error {
			_, err := f.service.SessionTakes(ctx, callerB, f.sessionID, Filter{Limit: 60})
			return err
		}(),
		"delete":    f.service.Delete(ctx, callerB, first),
		"malformed": func() error { _, err := f.service.Get(ctx, callerA, "nope"); return err }(),
	} {
		if status(err) != 404 {
			t.Errorf("%s as another user: %v", name, err)
		}
	}
	if page, err := f.service.List(ctx, callerB, Filter{Limit: 60}); err != nil || len(page.Takes) != 0 {
		t.Fatal("another user's list", page, err)
	}
	if page, err := f.service.List(ctx, callerB, Filter{Limit: 60, SessionID: f.sessionID}); err != nil || len(page.Takes) != 0 {
		t.Fatal("another user's session filter", page, err)
	}
	if _, err := f.service.Get(ctx, callerA, first); err != nil {
		t.Fatal("B's attempts changed A's take", err)
	}

	// deleting the session keeps the take, without its session and run
	f.system(`DELETE FROM sessions WHERE id = $1`, f.sessionID)
	if take, err := f.service.Get(ctx, callerA, first); err != nil || take.SessionID != nil || take.RunID != nil {
		t.Fatal(take, err)
	}

	// a soft delete hides it at once; again is 404
	if err := f.service.Delete(ctx, callerA, first); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.Get(ctx, callerA, first); status(err) != 404 || status(f.service.Delete(ctx, callerA, first)) != 404 {
		t.Fatal("a deleted take is still there", err)
	}
}

// Filters combine, q needs every word in the title or the prompt, pages follow next_cursor without gaps or repeats.
func TestListFiltersAndPages(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	fox := f.record(0, "a red fox")
	f.record(1, "a blue whale")
	f.record(2, "100% red_fox")
	starred, renamed := true, "Night owl"
	if _, err := f.service.Update(ctx, callerA, fox, &dto.TakePatch{Title: &renamed, Starred: &starred}); err != nil {
		t.Fatal(err)
	}
	// the fox: an element and a model (API 1.27 search), and a batch
	batch := utility.NewID()
	if err := common.System(ctx, f.pool, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `UPDATE takes SET batch_id = $2, made_with = made_with ||
			'{"elements": [{"id": "e1", "handle": "rufus", "name": "Rufus", "version": 1}], "model": {"id": "qwen-image-2.1"}}'
			WHERE id = $1`, fox, batch)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	search := func(filter Filter) int {
		filter.Limit = 60
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		return len(page.Takes)
	}
	yes, no := true, false
	for name, test := range map[string]struct {
		filter Filter
		want   int
	}{
		"all":                {Filter{}, 3},
		"prompt word":        {Filter{Words: []string{"RED"}}, 2},
		"title and prompt":   {Filter{Words: []string{"owl", "fox"}}, 1},
		"every word":         {Filter{Words: []string{"red", "whale"}}, 0},
		"% is literal":       {Filter{Words: []string{"100%"}}, 1},
		"_ is literal":       {Filter{Words: []string{"d_f"}}, 1},
		"starred":            {Filter{Starred: &yes}, 1},
		"unstarred":          {Filter{Starred: &no}, 2},
		"kind":               {Filter{Kind: "video"}, 0},
		"source":             {Filter{Source: "upload"}, 0},
		"session":            {Filter{SessionID: f.sessionID}, 3},
		"unknown session":    {Filter{SessionID: utility.NewID()}, 0},
		"source and starred": {Filter{Source: "create", Starred: &yes}, 1},
		"element handle":     {Filter{Words: []string{"RUF"}}, 1},
		"@ handle":           {Filter{Words: []string{"@rufus", "owl"}}, 1},
		"model id":           {Filter{Words: []string{"qwen", "2.1"}}, 1},
		"workflow":           {Filter{Words: []string{"echo"}}, 3},
		"batch":              {Filter{BatchID: batch}, 1},
		"unknown batch":      {Filter{BatchID: utility.NewID()}, 0},
	} {
		if got := search(test.filter); got != test.want {
			t.Errorf("%s: %d takes, want %d", name, got, test.want)
		}
	}

	all, _ := f.service.List(ctx, callerA, Filter{Limit: 60})
	var paged []string
	filter := Filter{Limit: 2}
	for {
		page, err := f.service.SessionTakes(ctx, callerA, f.sessionID, filter)
		if err != nil {
			t.Fatal(err)
		}
		paged = append(paged, ids(page)...)
		if page.NextCursor == nil {
			break
		}
		filter.After, _ = decodeCursor(*page.NextCursor)
	}
	if strings.Join(paged, ",") != strings.Join(ids(all), ",") || len(paged) != 3 {
		t.Fatalf("pages %v, list %v", paged, ids(all))
	}
	// API 1.144 order longest: a video's or audio's duration_s, longest first, an image last; pages without gaps
	whale := ids(all)[1]
	f.system(`UPDATE takes SET kind = 'video', video = '{"duration_s": 4.04}' WHERE id = $1`, fox)
	f.system(`UPDATE takes SET kind = 'audio', audio = '{"duration_s": 9.5}' WHERE id = $1`, whale)
	var long []string
	filter = Filter{Limit: 1, Order: "longest"}
	for {
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		long = append(long, ids(page)...)
		if page.NextCursor == nil {
			break
		}
		filter.After, _ = decodeCursor(*page.NextCursor)
	}
	if len(long) != 3 || long[0] != whale || long[1] != fox {
		t.Fatalf("longest %v", long)
	}
	if _, err := f.service.SessionTakes(ctx, callerA, utility.NewID(), Filter{Limit: 2}); status(err) != 404 {
		t.Fatal("unknown session", err)
	}
}

// An upload is invisible until complete, which checks the object; a failed check discards it; uploads have no
// settings to reuse.
func TestUploads(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	start := func(contentType string, size int) dto.Upload {
		upload, err := f.service.CreateUpload(ctx, callerA, &dto.UploadCreate{Filename: "fox.png", ContentType: contentType, Bytes: int64(size)})
		if err != nil {
			t.Fatal(err)
		}
		return upload
	}
	key := func(upload dto.Upload) string {
		parsed, _ := url.Parse(upload.UploadURL)
		return strings.TrimPrefix(parsed.Path, "/files/")
	}
	image := encoded(t, "png")
	upload := start("image/png", len(image))
	if key(upload) != "u/"+userA+"/uploads/"+upload.TakeID+".png" || !strings.Contains(upload.UploadURL, "ct=image%2Fpng") ||
		time.Until(upload.ExpiresAt) > UploadLink || time.Until(upload.ExpiresAt) < UploadLink-time.Minute {
		t.Fatal(upload)
	}
	if _, err := f.service.Get(ctx, callerA, upload.TakeID); status(err) != 404 {
		t.Fatal("a pending upload is visible", err)
	}
	if _, err := f.service.CompleteUpload(ctx, callerA, upload.TakeID); status(err) != 409 {
		t.Fatal("complete before the PUT", err)
	}
	_ = f.store.Put(ctx, key(upload), bytes.NewReader(image), int64(len(image)), "image/png")
	if _, err := f.service.CompleteUpload(ctx, callerB, upload.TakeID); status(err) != 404 {
		t.Fatal("another user's complete", err)
	}
	take, err := f.service.CompleteUpload(ctx, callerA, upload.TakeID)
	if err != nil || take.Source != "upload" || *take.Width != 3 || *take.Height != 2 || take.Title != "fox" ||
		take.MadeWith != nil || take.SessionID != nil {
		t.Fatal(take, err)
	}
	var etag string // the content hash, set at complete
	if err := common.System(ctx, f.pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT etag FROM takes WHERE id = $1`, take.ID).Scan(&etag)
	}); err != nil || etag != fmt.Sprintf("%x", md5.Sum(image)) {
		t.Fatal("etag", etag, err)
	}
	if again, err := f.service.CompleteUpload(ctx, callerA, upload.TakeID); err != nil || again.ID != take.ID {
		t.Fatal("a repeated complete", again, err)
	}
	if _, err := f.service.Reuse(ctx, callerA, take.ID); status(err) != 409 {
		t.Fatal("reuse of an upload", err)
	}

	// HTML declared as a png, and a size that differs: 422, then 404
	for _, body := range []string{"<html><script>alert(1)</script></html>", "short"} {
		size := len(body)
		if body == "short" {
			size++
		}
		bad := start("image/png", size)
		_ = f.store.Put(ctx, key(bad), strings.NewReader(body), int64(len(body)), "image/png")
		if _, err := f.service.CompleteUpload(ctx, callerA, bad.TakeID); status(err) != 422 {
			t.Fatal(body, err)
		}
		if _, err := f.service.CompleteUpload(ctx, callerA, bad.TakeID); status(err) != 404 {
			t.Fatal("a discarded upload", body, err)
		}
	}
	if page, _ := f.service.List(ctx, callerA, Filter{Limit: 60, Source: "upload"}); len(page.Takes) != 1 {
		t.Fatal(page)
	}
}

// testM4A: an m4a's boxes with one sound track of codec (alac or mp4a), moov after mdat.
func testM4A(codec string) []byte {
	trak := box("trak", box("mdia", box("hdlr", be(0, 0), []byte("soun"), be(0, 0, 0), []byte{0}),
		box("minf", box("stbl", box("stsd", be(0, 1), box(codec, make([]byte, 28)))))))
	return bytes.Join([][]byte{box("ftyp", []byte("M4A "), be(0), []byte("M4A isom")), box("mdat", make([]byte, 64)),
		box("moov", box("mvhd", be(0, 0, 0, 1000, 2000), make([]byte, 80)), trak)}, nil)
}

// testFLAC: a FLAC's header (fLaC and STREAMINFO: 44.1 kHz stereo 16-bit, samples long), then size zero bytes.
func testFLAC(samples uint64, size int) []byte {
	info := make([]byte, 34)
	rate := uint32(44100)
	info[10], info[11] = byte(rate>>12), byte(rate>>4)
	info[12] = byte(rate&0x0f)<<4 | 1<<1 // stereo; 16 bits: (15 >> 4) in the last bit is 0
	info[13] = 0xf<<4 | byte(samples>>32)
	binary.BigEndian.PutUint32(info[14:18], uint32(samples))
	return append(append([]byte("fLaC\x80\x00\x00\x22"), info...), make([]byte, size)...)
}

// API 1.160: a FLAC uploads as it is; an Apple Lossless m4a becomes the FLAC media-tools answers (the m4a deleted), an
// AAC m4a stays, a failed conversion is 422 "Couldn't convert Apple Lossless" and discards the upload.
func TestLosslessUploads(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	flac := testFLAC(3*44100, 60) // 3 s, where 2 s were declared
	answer := 200
	tools := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		in, _ := io.ReadAll(r.Body)
		if r.URL.Path != "/convert/flac" || answer != 200 || !bytes.Equal(in, testM4A("alac")) {
			http.Error(w, `{"detail":"no"}`, answer)
			return
		}
		_, _ = w.Write(flac)
	}))
	defer tools.Close()
	f.service.SetMediaTools(tools.URL)
	put := func(contentType string, data []byte) (dto.Upload, string) {
		seconds := 2.0
		up, err := f.service.CreateUpload(ctx, callerA, &dto.UploadCreate{Filename: "song.x", ContentType: contentType,
			Bytes: int64(len(data)), DurationS: &seconds})
		if err != nil {
			t.Fatal(err)
		}
		parsed, _ := url.Parse(up.UploadURL)
		key := strings.TrimPrefix(parsed.Path, "/files/")
		_ = f.store.Put(ctx, key, bytes.NewReader(data), int64(len(data)), contentType)
		return up, key
	}
	keyOf := func(id string) (key string) {
		_ = common.System(ctx, f.pool, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT key FROM takes WHERE id = $1`, id).Scan(&key)
		})
		return key
	}
	up, key := put("audio/flac", flac)
	if take, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); err != nil || take.ContentType != "audio/flac" ||
		!strings.HasSuffix(key, ".flac") {
		t.Fatal("a flac", take, err)
	}
	up, _ = put("audio/flac", []byte("RIFF....WAVE"))
	if _, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); status(err) != 422 || err.Error() != "not a valid flac file" {
		t.Fatal("a wav as flac", err)
	}
	up, key = put("audio/mp4", testM4A("alac"))
	take, err := f.service.CompleteUpload(ctx, callerA, up.TakeID)
	if err != nil || take.ContentType != "audio/flac" || take.Bytes != int64(len(flac)) || keyOf(take.ID) != strings.TrimSuffix(key, ".m4a")+".flac" ||
		take.Audio == nil || take.Audio.DurationS != 3 {
		t.Fatal("alac", take, err)
	}
	if _, err := f.store.Stat(ctx, key); !errors.Is(err, storage.ErrNotFound) {
		t.Fatal("the m4a is kept", err)
	}
	if again, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); err != nil || again.ContentType != "audio/flac" {
		t.Fatal("again", again, err)
	}
	up, key = put("audio/mp4", testM4A("mp4a"))
	if take, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); err != nil || take.ContentType != "audio/mp4" || keyOf(take.ID) != key {
		t.Fatal("aac", take, err)
	}
	answer = 500 // on the way: 503, the upload kept, then a retry converts it
	up, _ = put("audio/mp4", testM4A("alac"))
	if _, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); status(err) != 503 || err.Error() != "Couldn't convert Apple Lossless; try again" {
		t.Fatal("a conversion failed on the way", err)
	}
	answer = 200
	if take, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); err != nil || take.ContentType != "audio/flac" {
		t.Fatal("the retry", take, err)
	}
	answer = 422 // media-tools cannot decode it: 422, discarded
	up, _ = put("audio/mp4", testM4A("alac"))
	if _, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); status(err) != 422 || err.Error() != "Couldn't convert Apple Lossless" {
		t.Fatal("a failed conversion", err)
	}
	if _, err := f.service.CompleteUpload(ctx, callerA, up.TakeID); status(err) != 404 {
		t.Fatal("discarded", err)
	}
}

// The sweep removes the objects and rows of takes deleted past Grace and of uploads pending past UploadTTL, never
// a live take, a fresh delete, a key outside the owner's prefix or a key a live take still uses.
func TestSweep(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	put := func(key string) { _ = f.store.Put(ctx, key, strings.NewReader("x"), 1, "image/png") }
	exists := func(key string) bool { _, err := f.store.Stat(ctx, key); return err == nil }
	live, fresh, old := f.record(0, "live"), f.record(1, "fresh"), f.record(2, "old")
	keyOf := func(id string) (key string) {
		_ = common.System(ctx, f.pool, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT key FROM takes WHERE id = $1`, id).Scan(&key)
		})
		return key
	}
	for _, id := range []string{live, fresh, old} {
		put(keyOf(id))
	}
	_ = f.service.Delete(ctx, callerA, fresh)
	_ = f.service.Delete(ctx, callerA, old)
	f.system(`UPDATE takes SET deleted_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, old)

	// a deleted take whose key is another user's, and one sharing the live take's key
	foreign, shared := utility.NewID(), utility.NewID()
	f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready, deleted_at)
		VALUES ($1, $2, 'image', 'upload', 'x', $3, 'image/png', 1, true, clock_timestamp() - interval '2 hours'),
		       ($4, $2, 'image', 'upload', 'x', $5, 'image/png', 1, true, clock_timestamp() - interval '2 hours')`,
		foreign, userA, "u/"+userB+"/uploads/victim.png", shared, keyOf(live))
	put("u/" + userB + "/uploads/victim.png")

	// an abandoned upload and a recent one
	abandoned, err := f.service.CreateUpload(ctx, callerA, &dto.UploadCreate{Filename: "a.png", ContentType: "image/png", Bytes: 1})
	if err != nil {
		t.Fatal(err)
	}
	recent, _ := f.service.CreateUpload(ctx, callerA, &dto.UploadCreate{Filename: "b.png", ContentType: "image/png", Bytes: 1})
	f.system(`UPDATE takes SET created_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, abandoned.TakeID)
	put(keyOf(abandoned.TakeID))

	// a judge's thumbnails: one of the old take only, one a live take's decision shows too
	thumb := func(c string) string { return "u/" + userA + "/llm/thumbs/" + strings.Repeat(c, 64) + ".jpg" }
	seen := func(take, key string) string {
		return `{"take_id": "` + take + `", "frame": null, "key": "` + key + `", "sha256": "", "width": 64, "height": 64}`
	}
	batch := utility.NewID()
	f.system(`INSERT INTO batches (id, owner_id, title, workflow_id, workflow_title, snapshot, inputs)
		VALUES ($1, $2, 'b', 'w', 'w', '{}', '{}')`, batch, userA)
	f.system(`INSERT INTO decisions (id, batch_id, n, attempt, owner_id, seq, kind, data, take_ids)
		VALUES ($7, $1, 1, 1, $2, 1, 'judge', $3::jsonb, ARRAY[$4, $5]::uuid[]),
		       ($8, $1, 2, 1, $2, 2, 'judge', $6::jsonb, ARRAY[$5]::uuid[])`,
		batch, userA, `{"seen": [`+seen(old, thumb("a"))+`, `+seen(old, thumb("b"))+`]}`, old, live,
		`{"seen": [`+seen(live, thumb("b"))+`]}`, batch+":1:1:judge:1", batch+":2:1:judge:1")
	put(thumb("a"))
	put(thumb("b"))

	removed, err := NewSweeper(f.pool, f.store).Sweep(ctx)
	if err != nil || removed != 2 {
		t.Fatal(removed, err)
	}
	if exists(thumb("a")) || !exists(thumb("b")) {
		t.Fatal("the old take's own thumbnail must go, the one a live take's decision shows must stay")
	}
	if exists(keyOf(old)) || exists("u/"+userA+"/uploads/"+abandoned.TakeID+".png") {
		t.Fatal("swept objects remain")
	}
	if !exists(keyOf(live)) || !exists(keyOf(fresh)) || !exists("u/"+userB+"/uploads/victim.png") {
		t.Fatal("the sweep removed an object it must keep")
	}
	var left int
	_ = common.System(ctx, f.pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FROM takes WHERE id = ANY($1::uuid[])`,
			[]string{live, fresh, foreign, shared, recent.TakeID}).Scan(&left)
	})
	if left != 5 {
		t.Fatalf("%d of the kept rows left", left)
	}
}

// API 1.153 (contracts/README.md, Image to SVG): an SVG output is an image take with format svg and its .svg signed;
// the format filter lists it or the plain images; the sweep deletes its .svg with it.
func TestSvgTakes(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	plain := f.record(0, "plain")
	base := "u/" + userA + "/runs/" + f.runID + "/1"
	var svg string
	if err := common.System(ctx, f.pool, func(tx pgx.Tx) (err error) {
		w := 64
		svg, err = Record(ctx, tx, Output{OwnerID: userA, SessionID: f.sessionID, RunID: f.runID, Index: 1, Key: base + ".png",
			Kind: "image", Width: &w, Height: &w, Bytes: 10, Svg: &dto.SvgFile{Key: base + ".svg", Bytes: 99},
			MadeWith: dto.MadeWith{WorkflowID: "echo-to-svg", WorkflowTitle: "To SVG (fake)"}})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	got, err := f.service.Get(ctx, callerA, svg)
	if err != nil || got.Format != "svg" || got.Svg == nil || got.Svg.Bytes != 99 || !strings.Contains(got.Svg.URL, "/1.svg") ||
		got.ContentType != "image/png" || !strings.Contains(got.URL, "/1.png") {
		t.Fatalf("%+v %v", got, err)
	}
	if other, _ := f.service.Get(ctx, callerA, plain); other.Format != "" || other.Svg != nil {
		t.Fatalf("a plain take has a format: %+v", other)
	}
	for format, want := range map[string]string{"svg": svg, "png": plain} {
		page, err := f.service.List(ctx, callerA, Filter{Format: format, Limit: 60})
		if err != nil || len(page.Takes) != 1 || page.Takes[0].ID != want {
			t.Fatalf("format %s: %v %v", format, page.Takes, err)
		}
	}
	for _, key := range []string{base + ".png", base + ".svg"} {
		_ = f.store.Put(ctx, key, strings.NewReader("x"), 1, "image/png")
	}
	_ = f.service.Delete(ctx, callerA, svg)
	f.system(`UPDATE takes SET deleted_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, svg)
	if removed, err := NewSweeper(f.pool, f.store).Sweep(ctx); err != nil || removed != 1 {
		t.Fatal(removed, err)
	}
	for _, key := range []string{base + ".png", base + ".svg"} {
		if _, err := f.store.Stat(ctx, key); err == nil {
			t.Fatal("left", key)
		}
	}
}

// API 1.159 (contracts/README.md, YuE2 songs): a song's score is signed on its take; the sweep deletes its .abc with it.
func TestScoreTakes(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	base := "u/" + userA + "/runs/" + f.runID + "/1/0"
	var song string
	if err := common.System(ctx, f.pool, func(tx pgx.Tx) (err error) {
		song, err = Record(ctx, tx, Output{OwnerID: userA, SessionID: f.sessionID, RunID: f.runID, Index: 0, Key: base + ".wav",
			Kind: "audio", Bytes: 10, Audio: &dto.AudioInfo{DurationS: 30},
			Score: &dto.ScoreFile{Key: base + ".abc", Bytes: 99, Plan: "melody"}, MadeWith: dto.MadeWith{WorkflowID: "yue2"}})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	got, err := f.service.Get(ctx, callerA, song)
	if err != nil || got.Score == nil || got.Score.Bytes != 99 || got.Score.Plan != "melody" || !strings.Contains(got.Score.URL, "/0.abc") {
		t.Fatalf("%+v %v", got.Score, err)
	}
	for _, key := range []string{base + ".wav", base + ".abc"} {
		_ = f.store.Put(ctx, key, strings.NewReader("x"), 1, "text/plain")
	}
	_ = f.service.Delete(ctx, callerA, song)
	f.system(`UPDATE takes SET deleted_at = clock_timestamp() - interval '2 hours' WHERE id = $1`, song)
	if removed, err := NewSweeper(f.pool, f.store).Sweep(ctx); err != nil || removed != 1 {
		t.Fatal(removed, err)
	}
	if _, err := f.store.Stat(ctx, base+".abc"); err == nil {
		t.Fatal("left the .abc")
	}
}

// "Use in…" on the ltx templates: image to video takes the take as keyframe row 1 (at 0 s, strength 1 by the item
// defaults); text to video takes no image.
func TestImageInputLtx(t *testing.T) {
	var r registry.Registry
	_ = r.SetHost("mac.mlx", []byte(`{"host": "mac", "env": "mlx", "state": "idle", "updated_at": "2026-11-15T10:00:00Z"}`)) // keys read while present
	for _, kind := range []string{"nodes", "workflows"} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "contracts", "fixtures", "registry", "ltx."+kind+".valid.json"))
		if err == nil {
			err = r.SetRegistry("mac.mlx."+kind, data)
		}
		if err != nil {
			t.Fatal(err)
		}
	}
	i2v, _ := r.Workflow("ltx-image-to-video")
	if key, param, detail := imageInput(i2v, nil); key != "keyframes.images" || param.Type != "rows" || detail != "" {
		t.Fatal(key, detail)
	}
	t2v, _ := r.Workflow("ltx-text-to-video")
	if _, _, detail := imageInput(t2v, nil); detail != "workflow ltx-text-to-video takes no image input" {
		t.Fatal(detail)
	}
}

// API 1.126 (contracts/README.md, Stacks): seeds and same-kind versions share a stack; a video made from an image
// starts its own; stack=true lists one cover per stack with its matching count, pages without gaps; stack_id lists the
// members; Make cover and a star pick the cover; a lineage edge that lands later moves the child's stack; a run's take
// follows its first parent only as a version (Output.Version), and an export never does.
func TestStacks(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	seed0, seed1 := f.record(0, "a toy shop"), f.record(1, "a toy shop")
	other := f.record(2, "") // the same run: a third seed
	// a tool's edit of seed1; a video made from seed0 by a run; a lone import
	edit, video, lone := utility.NewID(), utility.NewID(), utility.NewID()
	for i, run := range []*string{nil, ptr(utility.NewID()), nil} {
		if run != nil {
			f.system(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
				*run, userA, f.sessionID)
		}
		id, kind, parents := []string{edit, video, lone}[i], []string{"image", "video", "image"}[i], [][]string{{seed1}, {seed0}, nil}[i]
		source := []string{"tool", "create", "import"}[i]
		f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, session_id, run_id, output_idx, ready)
			VALUES ($1, $2, $3, $7, 'x', $6, 'image/png', 1, $4, $5, CASE WHEN $5::uuid IS NULL THEN NULL ELSE 0 END, true)`,
			id, userA, kind, f.sessionID, run, "u/k/"+id, source)
		for idx, parent := range parents {
			f.system(`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, $4)`, id, parent, userA, idx)
		}
	}
	stackOf := func(id string) string {
		take, err := f.service.Get(ctx, callerA, id)
		if err != nil {
			t.Fatal(err)
		}
		return take.StackID
	}
	for _, id := range []string{seed1, other, edit} {
		if stackOf(id) != seed0 {
			t.Fatalf("%s is in stack %s, want %s", id, stackOf(id), seed0)
		}
	}
	if stackOf(video) != video || stackOf(lone) != lone {
		t.Fatal("a video from an image, or a lone take, joined a stack")
	}

	list := func(filter Filter) dto.TakePage {
		filter.Stack = true
		filter.Limit = cmp.Or(filter.Limit, 60)
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		return page
	}
	page := list(Filter{})
	if got := ids(page); strings.Join(got, ",") != strings.Join([]string{lone, video, edit}, ",") ||
		page.Takes[2].Stack == nil || page.Takes[2].Stack.Count != 4 || page.Takes[0].Stack.Count != 1 {
		t.Fatal("stacks", got, page.Takes)
	}
	// filters apply to members first; a star, then Make cover, pick the cover
	starred, cover := true, true
	if _, err := f.service.Update(ctx, callerA, seed1, &dto.TakePatch{Starred: &starred}); err != nil {
		t.Fatal(err)
	}
	if page := list(Filter{Starred: &starred}); len(page.Takes) != 1 || page.Takes[0].ID != seed1 || page.Takes[0].Stack.Count != 1 {
		t.Fatal("starred", ids(page))
	}
	if page := list(Filter{Kind: "image"}); len(page.Takes) != 2 || page.Takes[1].ID != seed1 || page.Takes[1].Stack.Count != 4 {
		t.Fatal("the starred member is the cover", ids(page))
	}
	if _, err := f.service.Update(ctx, callerA, other, &dto.TakePatch{Cover: &cover}); err != nil {
		t.Fatal(err)
	}
	if page := list(Filter{Order: "starred"}); page.Takes[0].ID != other {
		t.Fatal("made cover, and a stack with a starred member first", ids(page))
	}
	// pages of one stack each, in every order, without gaps or repeats
	for _, order := range takeOrders {
		var paged []string
		filter := Filter{Limit: 1, Order: order}
		for {
			page := list(filter)
			paged = append(paged, ids(page)...)
			if page.NextCursor == nil {
				break
			}
			filter.After, _ = decodeCursor(*page.NextCursor)
		}
		if want := ids(list(Filter{Order: order})); strings.Join(paged, ",") != strings.Join(want, ",") || len(paged) != 3 {
			t.Fatalf("%s: pages %v, list %v", order, paged, want)
		}
	}
	// stack_id: the members, or with stack its cover alone; another user sees nothing of it
	if page, _ := f.service.List(ctx, callerA, Filter{Limit: 60, StackID: seed0, Order: "oldest"}); len(page.Takes) != 4 ||
		page.Takes[0].ID != seed0 || page.Takes[0].Stack != nil {
		t.Fatal("members", ids(page))
	}
	if page := list(Filter{StackID: seed0}); len(page.Takes) != 1 || page.Takes[0].Stack.Count != 4 {
		t.Fatal("one stack", ids(page))
	}
	if page, _ := f.service.List(ctx, callerB, Filter{Limit: 60, StackID: seed0, Stack: true}); len(page.Takes) != 0 {
		t.Fatal("another user's stack", ids(page))
	}
	// a first parent that lands later (an import's lineage): the lone take moves under the edit's stack
	f.system(`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)`, lone, edit, userA)
	if stackOf(lone) != seed0 {
		t.Fatal("a later first parent did not move the stack")
	}
	// a run's take with an image of the same kind as its first parent: a reference stays alone, a version joins it
	recordOf := func(version bool) string {
		run := utility.NewID()
		f.system(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
			run, userA, f.sessionID)
		var id string
		if err := common.System(ctx, f.pool, func(tx pgx.Tx) (err error) {
			id, err = Record(ctx, tx, Output{OwnerID: userA, SessionID: f.sessionID, RunID: run, Key: "u/" + userA + "/runs/" + run + "/0.png",
				Kind: "image", Bytes: 10, MadeWith: dto.MadeWith{WorkflowID: "echo", Inputs: map[string]any{}},
				Parents: []string{seed1}, Version: version})
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return id
	}
	if ref, version := recordOf(false), recordOf(true); stackOf(ref) != ref || stackOf(version) != seed0 {
		t.Fatal("a reference joined a stack, or a version did not", stackOf(ref), stackOf(version))
	}
	// an export of a video joins nothing
	export := utility.NewID()
	f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, ready)
		VALUES ($1, $2, 'video', 'export', 'x', $3, 'video/mp4', 1, true)`, export, userA, "u/k/"+export)
	f.system(`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)`, export, video, userA)
	if stackOf(export) != export {
		t.Fatal("an export joined its first clip's stack")
	}
}

// Migration 00075's backfill: takes stored before 1.126 get their stack by the same rule.
func TestStacksBackfill(t *testing.T) {
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	db, err := sql.Open("pgx", base)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1) // one connection: the search_path and the role hold for every statement
	for _, q := range []string{`DROP SCHEMA IF EXISTS gallery_backfill CASCADE`, `CREATE SCHEMA gallery_backfill`,
		`SET search_path = gallery_backfill`} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	goose.SetBaseFS(migrations.FS)
	goose.SetLogger(goose.NopLogger())
	_ = goose.SetDialect("postgres")
	if err := goose.UpTo(db, ".", 74); err != nil { // up to the Auto caps (74); the stacks migration (75) runs next
		t.Fatal(err)
	}
	session, run, run2 := utility.NewID(), utility.NewID(), utility.NewID()
	a, b, c, d, e := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	g, h := utility.NewID(), utility.NewID() // a run's take made with a as a reference; an export of d
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []struct {
		query string
		args  []any
	}{
		{`SELECT set_config('app.role', 'system', true)`, nil},
		{`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'S')`, []any{session, userA}},
		{`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
			[]any{run, userA, session}},
		{`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
			[]any{run2, userA, session}},
		{`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, run_id, output_idx, ready) VALUES
			($1, $6, 'image', 'create', 'a', 'k1', 'image/png', 1, $7, 0, true),
			($2, $6, 'image', 'create', 'b', 'k2', 'image/png', 1, $7, 1, true),
			($3, $6, 'image', 'tool', 'c', 'k3', 'image/png', 1, NULL, NULL, true),
			($4, $6, 'video', 'create', 'd', 'k4', 'video/mp4', 1, NULL, NULL, true),
			($5, $6, 'image', 'upload', 'e', 'k5', 'image/png', 1, NULL, NULL, true),
			($8, $6, 'image', 'create', 'g', 'k6', 'image/png', 1, $10, 0, true),
			($9, $6, 'video', 'export', 'h', 'k7', 'video/mp4', 1, NULL, NULL, true)`, []any{a, b, c, d, e, userA, run, g, h, run2}},
		{`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $4, 0), ($3, $5, $4, 0), ($6, $5, $4, 0),
			($7, $3, $4, 0)`, []any{c, b, d, userA, a, g, h}},
	} {
		if _, err := tx.Exec(q.query, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := goose.UpTo(db, ".", 75); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`SET app.role = 'system'`); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT id::text, stack_id::text FROM takes`)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for rows.Next() {
		var id, stack string
		if err := rows.Scan(&id, &stack); err != nil {
			t.Fatal(err)
		}
		got[id] = stack
	}
	if want := map[string]string{a: a, b: a, c: a, d: d, e: e, g: g, h: h}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("stacks %v, want %v", got, want)
	}
}

// Stack by block (contracts/README.md, Stacks; owner 2026-12-01): a Magic board run's take stacks on the earliest live
// take of its kind of the same board, block and panel; another panel, a deleted first take, Make views keep apart.
func TestStackByBlock(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	session, board := utility.NewID(), utility.NewID()
	f.system(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'hidden')`, session, userA)
	f.system(`INSERT INTO magic_boards (id, owner_id, name, doc, session_id) VALUES ($1, $2, 'B', '{}', $3)`, board, userA, session)
	// store stores the output of a new run of block (none: off any board; panel, asset, upscaleOf: "" for none); an
	// Upscale (upscaleOf set) is a version of that take
	store := func(block, panel, asset, upscaleOf, kind string) string {
		run := utility.NewID()
		f.system(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
			run, userA, session)
		if block != "" {
			f.system(`INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, panel, asset, upscale_of)
				VALUES ($1, $2, $3, $4, 'h', nullif($5, ''), nullif($6, ''), nullif($7, '')::uuid)`,
				run, userA, board, block, panel, asset, upscaleOf)
		}
		out := Output{OwnerID: userA, SessionID: session, RunID: run, Key: "u/" + userA + "/runs/" + run + "/0.png",
			Kind: kind, Bytes: 10, MadeWith: dto.MadeWith{WorkflowID: "echo"}}
		if upscaleOf != "" {
			out.Parents, out.Version = []string{upscaleOf}, true
		}
		var id string
		if err := common.System(ctx, f.pool, func(tx pgx.Tx) (err error) {
			id, err = Record(ctx, tx, out)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return id
	}
	take := func(block, panel, asset string) string { return store(block, panel, asset, "", "image") }
	stackOf := func(id string) string {
		got, err := f.service.Get(ctx, callerA, id)
		if err != nil {
			t.Fatal(err)
		}
		return got.StackID
	}
	p1, p2 := take("f1", "p1", ""), take("f1", "p2", "")
	redraw, shot, again := take("f1", "p1", ""), take("s1", "", ""), take("s1", "", "")
	view, view2 := take("a1", "", "a1"), take("a1", "", "a1")
	if stackOf(redraw) != p1 || stackOf(p2) != p2 || stackOf(again) != shot || stackOf(shot) != shot {
		t.Fatal("a redraw or a shot's retake did not stack, or two panels did", stackOf(redraw), stackOf(p2), stackOf(again))
	}
	if stackOf(view) != view || stackOf(view2) != view2 {
		t.Fatal("Make views stacked by block")
	}
	// an Upscale joins its parent's stack; one of a take from off the board never sets the block's stack; a video
	// on the shot starts its own
	if up := store("s1", "", "", shot, "image"); stackOf(up) != shot {
		t.Fatal("an Upscale left its parent's stack", stackOf(up))
	}
	outside := store("", "", "", "", "image")
	if up := store("s2", "", "", outside, "image"); stackOf(up) != outside {
		t.Fatal("an Upscale of an outside take left its parent's stack", stackOf(up))
	}
	if retake := take("s2", "", ""); stackOf(retake) != retake {
		t.Fatal("a retake joined an outside stack through an Upscale", stackOf(retake))
	}
	if video := store("s1", "", "", "", "video"); stackOf(video) != video {
		t.Fatal("a video joined the shot's image stack", stackOf(video))
	}
	// the first take deleted: the next joins the earliest live one; none left: a new stack; nobody else moves
	f.system(`UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1`, p1)
	if next := take("f1", "p1", ""); stackOf(next) != p1 || stackOf(redraw) != p1 {
		t.Fatal("a deleted first take moved a stack", stackOf(next), stackOf(redraw))
	}
	f.system(`UPDATE takes SET deleted_at = clock_timestamp() WHERE id = $1`, p2)
	if next := take("f1", "p2", ""); stackOf(next) != next {
		t.Fatal("a take with no live take before it joined a deleted one's stack")
	}
}

// Migration 00080's backfill: a Magic board's takes restack per board, block, panel and kind onto the earliest live
// take's stack, with what is stacked under them; other takes stay.
func TestStackByBlockBackfill(t *testing.T) {
	base := os.Getenv("TEST_DATABASE_URL")
	if base == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	db, err := sql.Open("pgx", base)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(1) // one connection: the search_path and the role hold for every statement
	for _, q := range []string{`DROP SCHEMA IF EXISTS gallery_block_backfill CASCADE`, `CREATE SCHEMA gallery_block_backfill`,
		`SET search_path = gallery_block_backfill`} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	goose.SetBaseFS(migrations.FS)
	goose.SetLogger(goose.NopLogger())
	_ = goose.SetDialect("postgres")
	if err := goose.UpTo(db, ".", 79); err != nil {
		t.Fatal(err)
	}
	session, board := utility.NewID(), utility.NewID()
	r1, r2, r3, r4, plain := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	// a (p1, deleted), b (p1), c (p1), d (p2), e: a tool's edit stacked under c, x: a take of a run off any board
	a, b, c, d, e, x := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	r5, r6, r7, r8, r9 := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	v, w, u, sTake, v2, x2 := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []struct {
		query string
		args  []any
	}{
		{`SELECT set_config('app.role', 'system', true)`, nil},
		{`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'S')`, []any{session, userA}},
		{`INSERT INTO magic_boards (id, owner_id, name, doc, session_id) VALUES ($1, $2, 'B', '{}', $3)`, []any{board, userA, session}},
		{`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status)
			SELECT r, $2, $3, 'echo', 'fake', '{}', 'done' FROM unnest($1::uuid[]) r`, []any{[]string{r1, r2, r3, r4, plain}, userA, session}},
		{`INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, panel) VALUES
			($1, $5, $6, 'f1', 'h', 'p1'), ($2, $5, $6, 'f1', 'h', 'p1'), ($3, $5, $6, 'f1', 'h', 'p1'), ($4, $5, $6, 'f1', 'h', 'p2')`,
			[]any{r1, r2, r3, r4, userA, board}},
		{`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, run_id, output_idx, ready, created_at, deleted_at) VALUES
			($1, $7, 'image', 'create', 'a', 'k1', 'image/png', 1, $8, 0, true, now() - interval '5 min', now()),
			($2, $7, 'image', 'create', 'b', 'k2', 'image/png', 1, $9, 0, true, now() - interval '4 min', NULL),
			($3, $7, 'image', 'create', 'c', 'k3', 'image/png', 1, $10, 0, true, now() - interval '3 min', NULL),
			($4, $7, 'image', 'create', 'd', 'k4', 'image/png', 1, $11, 0, true, now() - interval '2 min', NULL),
			($5, $7, 'image', 'tool', 'e', 'k5', 'image/png', 1, NULL, NULL, true, now() - interval '1 min', NULL),
			($6, $7, 'image', 'create', 'x', 'k6', 'image/png', 1, $12, 0, true, now(), NULL)`,
			[]any{a, b, c, d, e, x, userA, r1, r2, r3, r4, plain}},
		{`INSERT INTO take_parents (take_id, parent_id, owner_id, idx) VALUES ($1, $2, $3, 0)`, []any{e, c, userA}},
		{`UPDATE takes SET cover_at = '2026-01-01' WHERE id = $1`, []any{c}},
		// v: Make views on a1 (twice: v2); w: a video of f1 / p1; u: an Upscale on s1 of x (off the board, in x's
		// stack), then s: a retake of s1
		{`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status)
			SELECT r, $2, $3, 'echo', 'fake', '{}', 'done' FROM unnest($1::uuid[]) r`, []any{[]string{r5, r6, r7, r8, r9}, userA, session}},
		{`INSERT INTO magic_runs (run_id, owner_id, board_id, block, inputs_hash, panel, asset, upscale_of) VALUES
			($1, $6, $7, 'a1', 'h', NULL, 'a1', NULL), ($2, $6, $7, 'f1', 'h', 'p1', NULL, NULL),
			($3, $6, $7, 's1', 'h', NULL, NULL, $8), ($4, $6, $7, 's1', 'h', NULL, NULL, NULL),
			($5, $6, $7, 'a1', 'h', NULL, 'a1', NULL)`, []any{r5, r6, r7, r8, r9, userA, board, x}},
		{`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, run_id, output_idx, ready, created_at, stack_id) VALUES
			($1, $7, 'image', 'create', 'v', 'k7', 'image/png', 1, $8, 0, true, now() - interval '9 min', NULL),
			($2, $7, 'video', 'create', 'w', 'k8', 'video/mp4', 1, $9, 0, true, now() - interval '9 min', NULL),
			($3, $7, 'image', 'create', 'u', 'k9', 'image/png', 1, $10, 0, true, now() - interval '9 min', $13),
			($4, $7, 'image', 'create', 's', 'k10', 'image/png', 1, $11, 0, true, now() - interval '8 min', NULL),
			($5, $7, 'image', 'create', 'v2', 'k11', 'image/png', 1, $12, 0, true, now() - interval '8 min', NULL),
			($6, $7, 'image', 'create', 'x2', 'k12', 'image/png', 1, NULL, NULL, true, now() - interval '8 min', $13)`,
			[]any{v, w, u, sTake, v2, x2, userA, r5, r6, r7, r8, r9, x}},
	} {
		if _, err := tx.Exec(q.query, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := goose.UpTo(db, ".", 80); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`SET app.role = 'system'`); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT id::text, stack_id::text FROM takes`)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for rows.Next() {
		var id, stack string
		if err := rows.Scan(&id, &stack); err != nil {
			t.Fatal(err)
		}
		got[id] = stack
	}
	want := map[string]string{a: b, b: b, c: b, d: d, e: b, x: x, v: v, w: w, u: x, sTake: sTake, v2: v2, x2: x}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("stacks %v, want %v", got, want)
	}
	var cover string
	if err := db.QueryRow(`SELECT coalesce(cover_at::date::text, '') FROM takes WHERE id = $1`, c).Scan(&cover); err != nil || cover != "2026-01-01" {
		t.Fatal("the cover moved", cover, err)
	}
}

// API 1.126 (contracts/README.md, Places): a take's place (a project, a board, a batch; none for an upload or a baked
// clip, or once its board is deleted), the place filter, source magic and create, and GET /takes/places.
func TestPlaces(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	made := f.record(0, "a fox")
	boardSession, board, boardRun, boardTake := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	batch, batchTake, upload, bake := utility.NewID(), utility.NewID(), utility.NewID(), utility.NewID()
	f.system(`INSERT INTO sessions (id, owner_id, title) VALUES ($1, $2, 'hidden')`, boardSession, userA)
	f.system(`INSERT INTO magic_boards (id, owner_id, name, doc, session_id) VALUES ($1, $2, 'Toy shop board', '{}', $3)`,
		board, userA, boardSession)
	f.system(`INSERT INTO runs (id, owner_id, session_id, workflow_id, env, inputs, status) VALUES ($1, $2, $3, 'echo', 'fake', '{}', 'done')`,
		boardRun, userA, boardSession)
	f.system(`INSERT INTO batches (id, owner_id, session_id, title, workflow_id, workflow_title, snapshot, inputs)
		VALUES ($1, $2, $3, 'Robots', 'echo', 'Echo', '{}', '{}')`, batch, userA, f.sessionID)
	insert := func(id, source string, session, run, batchID any) {
		f.system(`INSERT INTO takes (id, owner_id, kind, source, title, key, content_type, bytes, session_id, run_id, output_idx,
			batch_id, ready) VALUES ($1, $2, 'image', $3, 'x', $4, 'image/png', 1, $5, $6, 0, $7, true)`,
			id, userA, source, "u/k/"+id, session, run, batchID)
	}
	insert(boardTake, "create", boardSession, boardRun, nil)
	insert(batchTake, "pipeline", f.sessionID, nil, batch)
	insert(upload, "upload", nil, nil, nil)
	insert(bake, "bake", nil, nil, nil)

	placeOf := func(id string) *dto.TakePlace {
		take, err := f.service.Get(ctx, callerA, id)
		if err != nil {
			t.Fatal(err)
		}
		return take.Place
	}
	for id, want := range map[string]dto.TakePlace{made: {Kind: "create", ID: f.sessionID, Title: "S"},
		boardTake: {Kind: "magic", ID: board, Title: "Toy shop board"}, batchTake: {Kind: "batch", ID: batch, Title: "Robots"}} {
		if got := placeOf(id); got == nil || *got != want {
			t.Fatalf("place of %s: %v, want %v", id, got, want)
		}
	}
	if placeOf(upload) != nil || placeOf(bake) != nil {
		t.Fatal("an upload or a baked clip has a place")
	}
	list := func(filter Filter) string {
		filter.Limit = 60
		page, err := f.service.List(ctx, callerA, filter)
		if err != nil {
			t.Fatal(err)
		}
		got := ids(page)
		slices.Sort(got)
		return strings.Join(got, ",")
	}
	sorted := func(list ...string) string { slices.Sort(list); return strings.Join(list, ",") }
	for _, c := range []struct {
		filter Filter
		want   string
	}{{Filter{Place: board}, boardTake}, {Filter{Place: boardSession}, ""}, {Filter{Place: f.sessionID}, made},
		{Filter{Place: batch}, batchTake}, {Filter{Source: "magic"}, sorted(boardTake, bake)}, {Filter{Source: "create"}, made},
		{Filter{Source: "bake"}, bake}} {
		if got := list(c.filter); got != c.want {
			t.Errorf("%+v: %s, want %s", c.filter, got, c.want)
		}
	}

	places := func(caller common.Caller, kind string, words ...string) []dto.TakePlaceCount {
		out, err := f.service.Places(ctx, caller, kind, words)
		if err != nil {
			t.Fatal(err)
		}
		return out.Places
	}
	got := places(callerA, "")
	if len(got) != 3 || got[0].ID != batch || got[1].ID != board || got[1].Kind != "magic" || got[2].ID != f.sessionID ||
		got[2].Count != 1 || got[0].Count != 1 {
		t.Fatal("places, newest first", got)
	}
	if got := places(callerA, "magic"); len(got) != 1 || got[0].Title != "Toy shop board" {
		t.Fatal("kind", got)
	}
	if got := places(callerA, "", "TOY", "board"); len(got) != 1 || got[0].ID != board {
		t.Fatal("words", got)
	}
	if got := places(callerB, ""); len(got) != 0 {
		t.Fatal("another user's places", got)
	}
	// a deleted board: its takes lose their place, and it leaves the list
	f.system(`UPDATE magic_boards SET deleted_at = clock_timestamp() WHERE id = $1`, board)
	if placeOf(boardTake) != nil || len(places(callerA, "magic")) != 0 || list(Filter{Source: "magic"}) != sorted(boardTake, bake) {
		t.Fatal("a deleted board")
	}
}

func ptr[T any](v T) *T { return &v }
