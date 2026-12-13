package studio

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"maps"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/messaging"
)

// The in-app assistant (contracts/README.md "Assistant", API 1.44; plan 18, 22.3). Studio keeps the chats (threads),
// their entries and events, roles, caps and the admin's settings; pipelines runs the agent. One input = one
// command: an input is stored and its cmd.assistant.turn written in one transaction (owner from the thread row, roles
// from the caller's token); each evt.assistant.step is stored as entries and sets the thread's state.

const (
	// MaxAssistantThreads is how many chats a user keeps.
	MaxAssistantThreads = 200
	maxAssistantEntries = 200
	maxAssistantEvents  = 500
	maxScreenJSON       = 16000
)

var (
	clientIDPattern   = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)
	assistantCallID   = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[1-9][0-9]{0,5}:([0-9]|[1-9][0-9])$`)
	screenRoute       = regexp.MustCompile(`^/[^\s]{0,199}$`)
	screenIDKey       = regexp.MustCompile(`^[a-z][a-z_]{0,31}$`)
	screenPart        = regexp.MustCompile(`^[A-Za-z0-9_]{1,64}$`)
	roleNamePattern   = regexp.MustCompile(`^[a-z][a-z0-9_-]{0,31}$`)
	actionNamePattern = regexp.MustCompile(`^[a-z][A-Za-z0-9]{0,47}$`)
	providerNameRe    = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)
	providerModelRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$`)
)

// ------------------------------------------------------------------ settings

// AssistantLimits is assistant.schema.json limits: the caps per user.
type AssistantLimits struct {
	ModelCallsPerDay  *int `json:"model_calls_per_day"`
	TokensPerDay      *int `json:"tokens_per_day"`
	LookAtPerHour     *int `json:"look_at_per_hour"`
	MessagesPerMinute *int `json:"messages_per_minute"`
	// API 1.68 (Auto mode): absent in a PUT = the current one; absent in a stored row = the default
	AutoTakesPerHour      *int `json:"auto_takes_per_hour"`
	AutoGPUMinutesPerHour *int `json:"auto_gpu_minutes_per_hour"`
}

// defaultLimits are the caps before the admin sets any.
func defaultLimits() AssistantLimits {
	return AssistantLimits{new(2000), new(20000000), new(200), new(30), new(40), new(120)}
}

// orAuto fills the Auto caps a row or PUT left out from `from`.
func (l AssistantLimits) orAuto(from AssistantLimits) AssistantLimits {
	l.AutoTakesPerHour = cmp.Or(l.AutoTakesPerHour, from.AutoTakesPerHour)
	l.AutoGPUMinutesPerHour = cmp.Or(l.AutoGPUMinutesPerHour, from.AutoGPUMinutesPerHour)
	return l
}

// check is the 422 detail of limits out of range.
func (l AssistantLimits) check() string {
	in := func(p *int, lo, hi int) bool { return p != nil && *p >= lo && *p <= hi }
	switch {
	case !in(l.ModelCallsPerDay, 1, 100000):
		return "limits.model_calls_per_day must be 1 to 100000"
	case !in(l.TokensPerDay, 1000, 100000000):
		return "limits.tokens_per_day must be 1000 to 100000000"
	case !in(l.LookAtPerHour, 0, 1000):
		return "limits.look_at_per_hour must be 0 to 1000"
	case !in(l.MessagesPerMinute, 1, 60):
		return "limits.messages_per_minute must be 1 to 60"
	case l.AutoTakesPerHour != nil && !in(l.AutoTakesPerHour, 0, 1000):
		return "limits.auto_takes_per_hour must be 0 to 1000"
	case l.AutoGPUMinutesPerHour != nil && !in(l.AutoGPUMinutesPerHour, 0, 600):
		return "limits.auto_gpu_minutes_per_hour must be 0 to 600"
	}
	return ""
}

// AssistantSettings is GET/PUT /admin/assistant's answer.
type AssistantSettings struct {
	Enabled        bool            `json:"enabled"`
	Provider       *string         `json:"provider"`
	Model          *string         `json:"model"`
	Personal       bool            `json:"personal"`      // API 1.61: provider is the caller's own Only-you one
	NameSessions   bool            `json:"name_sessions"` // API 1.119: the caller's own: their sessions named by it
	RunPipelines   bool            `json:"run_pipelines"` // API 1.119: the caller's own: their Auto steps run on it
	WebSearch      bool            `json:"web_search"`
	SearchProvider *string         `json:"search_provider"`
	Limits         AssistantLimits `json:"limits"`
	RemoteEnabled  bool            `json:"remote_enabled"`
	UpdatedAt      *time.Time      `json:"updated_at"`
	WindowTokens   int             `json:"window_tokens"` // API 1.66: the chat window of provider and model
	windows        map[string]int  // "<provider>/<model>" → tokens (assistant_settings.windows)
}

// A model's chat window before the admin sets its own (API 1.66), from API 1.127 its real maximum (owner,
// 2026-12-01: "real will be 1 million for api and subscription and basically lower for local models"): Claude's,
// the local Qwen3.8-27B's, a server's as it reports it (else serverWindow), any API provider's apiWindow.
const (
	defaultWindow = 60000 // no provider set up yet
	claudeWindow  = 1000000
	apiWindow     = claudeWindow
	qwenWindow    = 262144     // runner_service/packs/llm Qwen3.8-27B max_position_embeddings
	serverWindow  = qwenWindow // owner 2026-12-01: "server without an answer make it similar to qwen default size"
	windowTTL     = 10 * time.Minute
	// leanWindow caps the window the admin has not set (owner, 2026-12-08: a 1M window never folds, so every call
	// resent ~100k of old history): a model's own, at most this; the admin's own value stays as set.
	leanWindow = 200000
)

// windowKey names a provider and model in assistant_settings.windows: the model by name, never "the default".
func windowKey(provider, model string) string { return provider + "/" + model }

// window is the chat window of a provider's model: the admin's, else the model's own (modelWindow) up to leanWindow.
func (s *Service) window(ctx context.Context, set AssistantSettings, p providerRow, model string) int {
	if w := set.windows[windowKey(p.Name, model)]; w > 0 {
		return w
	}
	return min(s.modelWindow(ctx, p, model), leanWindow)
}

// modelWindow is a model's own window (API 1.127): by its name (after any "provider/"), else a server's answer to
// pipelines.providers.test window_of, held to 8000..1000000 and kept windowTTL; no answer: serverWindow, not kept.
func (s *Service) modelWindow(ctx context.Context, p providerRow, model string) int {
	name := strings.ToLower(model[strings.LastIndex(model, "/")+1:])
	switch {
	case strings.HasPrefix(name, "claude"):
		return claudeWindow
	case strings.HasPrefix(name, "qwen3.8-27b"):
		return qwenWindow
	case p.Kind != "server": // an API provider (owner, 2026-12-01: "DeepSeek is also 1m", "all api servers 1m")
		return apiWindow
	case s.providerTest == nil:
		return serverWindow
	}
	key := p.Name + "\x00" + p.BaseURL + "\x00" + model
	if v, ok := s.windows.Load(key); ok && time.Since(v.(windowAt).at) < windowTTL {
		return v.(windowAt).tokens
	}
	ask, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	reply, err := s.providerTest(ask, message.ProviderTestRequest{Name: p.Name, Provider: p.snapshot(), WindowOf: &model})
	if err != nil || reply.Code != "" {
		return serverWindow
	}
	w := serverWindow
	if n := reply.Context[model]; n > 0 {
		w = min(max(n, 8000), claudeWindow)
	}
	s.windows.Store(key, windowAt{w, time.Now()})
	return w
}

// windowAt is a server model's window as asked, and when.
type windowAt struct {
	tokens int
	at     time.Time
}

// windowTokens is the window of the settings' provider and model, no model meaning the provider's default one.
func (s *Service) windowTokens(ctx context.Context, tx pgx.Tx, set AssistantSettings) (int, error) {
	if set.Provider == nil {
		return defaultWindow, nil
	}
	p, err := one[providerRow](ctx, tx, `SELECT `+providerCols+` FROM providers WHERE name = $1`, *set.Provider)
	if errors.Is(err, errNotFound) {
		return defaultWindow, nil
	} else if err != nil {
		return 0, err
	}
	return s.window(ctx, set, p, cmp.Or(deref(set.Model), p.DefaultModel)), nil
}

// AssistantSettingsPut is PUT /admin/assistant's body.
type AssistantSettingsPut struct {
	Enabled        *bool            `json:"enabled"`
	Provider       *string          `json:"provider"`
	Model          *string          `json:"model"`
	WebSearch      *bool            `json:"web_search"`
	SearchProvider *string          `json:"search_provider"`
	Limits         *AssistantLimits `json:"limits"`
	WindowTokens   *int             `json:"window_tokens"` // API 1.66: absent = unchanged
	NameSessions   *bool            `json:"name_sessions"` // API 1.119: absent = unchanged
	RunPipelines   *bool            `json:"run_pipelines"` // API 1.119: absent = unchanged
}

// Validate checks the shape; the providers are checked by the service.
func (b *AssistantSettingsPut) Validate() string {
	switch {
	case b.Enabled == nil:
		return "enabled is required"
	case b.Provider != nil && !providerNameRe.MatchString(*b.Provider):
		return "provider must be a provider's name"
	case b.Model != nil && !providerModelRe.MatchString(*b.Model):
		return "model must be a model name"
	case b.SearchProvider != nil && !providerNameRe.MatchString(*b.SearchProvider):
		return "search_provider must be a provider's name"
	case b.WindowTokens != nil && (*b.WindowTokens < 8000 || *b.WindowTokens > 1000000):
		return "window_tokens must be 8000 to 1000000"
	case b.Limits != nil:
		return b.Limits.check()
	}
	return ""
}

// readAssistantSettings reads the settings row (off, with the default caps, before the first PUT).
func readAssistantSettings(ctx context.Context, tx pgx.Tx) (AssistantSettings, error) {
	out := AssistantSettings{Limits: defaultLimits()}
	err := tx.QueryRow(ctx, `SELECT enabled, provider, model, web_search, search_provider, limits, updated_at, windows
		FROM assistant_settings`).Scan(&out.Enabled, &out.Provider, &out.Model, &out.WebSearch, &out.SearchProvider,
		&out.Limits, &out.UpdatedAt, &out.windows)
	if errors.Is(err, pgx.ErrNoRows) {
		err = nil
	}
	out.Limits = out.Limits.orAuto(defaultLimits())
	if err == nil {
		err = ownChoice(ctx, tx, &out)
	}
	return out, err
}

// ownChoice puts the tx user's own assistant provider (API 1.61: an Only-you one) in place of the deployment's.
func ownChoice(ctx context.Context, tx pgx.Tx, set *AssistantSettings) error {
	var provider string
	var model *string
	var names, runs bool
	err := tx.QueryRow(ctx, `SELECT provider, model, name_sessions, run_pipelines FROM assistant_personal
		WHERE owner_id::text = current_setting('app.user_id', true)`).Scan(&provider, &model, &names, &runs)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err == nil {
		set.Provider, set.Model, set.Personal, set.NameSessions, set.RunPipelines = &provider, model, true, names, runs
	}
	return err
}

// GetAssistantSettings is GET /admin/assistant.
func (s *Service) GetAssistantSettings(ctx context.Context, caller common.Caller) (AssistantSettings, error) {
	if !caller.IsAdmin() {
		return AssistantSettings{}, errAdmin
	}
	var out AssistantSettings
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		if out, err = readAssistantSettings(ctx, tx); err == nil {
			out.WindowTokens, err = s.windowTokens(ctx, tx, out)
		}
		return err
	})
	out.RemoteEnabled = s.remoteOn
	return out, err
}

// PutAssistantSettings is PUT /admin/assistant: the provider an enabled server or remote one with that model, the
// search provider an enabled one of kind search; remote and web search need the deployment's switch (409).
func (s *Service) PutAssistantSettings(ctx context.Context, caller common.Caller, body *AssistantSettingsPut) (AssistantSettings, error) {
	if !caller.IsAdmin() {
		return AssistantSettings{}, errAdmin
	}
	unprocessable := func(format string, args ...any) error {
		return network.NewUnprocessableError(fmt.Sprintf(format, args...), nil)
	}
	off := network.NewConflictError("remote models are off on this deployment", nil)
	var out AssistantSettings
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		now, err := readAssistantSettings(ctx, tx)
		if err != nil {
			return err
		}
		rows, err := readProviders(ctx, tx, true)
		if err != nil {
			return err
		}
		find := func(name *string) (providerRow, bool) {
			at := slices.IndexFunc(rows, func(p providerRow) bool { return name != nil && p.Name == *name })
			if at < 0 {
				return providerRow{}, false
			}
			return rows[at], true
		}
		webSearch := body.WebSearch != nil && *body.WebSearch
		switch p, ok := find(body.Provider); {
		case *body.Enabled && body.Provider == nil:
			return unprocessable("turning the assistant on needs a provider")
		case body.Provider != nil && (!ok || p.Kind == "search"):
			return unprocessable("provider %s is not an enabled server or remote provider", *body.Provider)
		case body.Model != nil && body.Provider == nil:
			return unprocessable("model needs a provider")
		case body.Model != nil && !slices.Contains(p.Models, *body.Model):
			return unprocessable("model %s is not one of %s's models", *body.Model, p.Name)
		case p.Kind == "remote" && !s.remoteOn:
			return off
		}
		switch q, ok := find(body.SearchProvider); {
		case body.SearchProvider != nil && (!ok || q.Kind != "search"):
			return unprocessable("search_provider %s is not an enabled provider of kind search", *body.SearchProvider)
		case webSearch && body.SearchProvider == nil:
			return unprocessable("web search needs a search_provider")
		case (webSearch || body.SearchProvider != nil) && !s.remoteOn:
			return off
		}
		limits := now.Limits
		if body.Limits != nil {
			limits = body.Limits.orAuto(now.Limits)
		}
		windows := maps.Clone(now.windows)
		if windows == nil {
			windows = map[string]int{}
		}
		if p, ok := find(body.Provider); ok && body.WindowTokens != nil {
			windows[windowKey(p.Name, cmp.Or(deref(body.Model), p.DefaultModel))] = *body.WindowTokens
		}
		// API 1.61: an Only-you provider is the caller's own choice; the deployment's stays for everyone else
		provider, model := body.Provider, body.Model
		if p, ok := find(body.Provider); ok && p.OwnerID != nil {
			// API 1.119: the caller's own switches, absent = unchanged
			if _, err := tx.Exec(ctx, `INSERT INTO assistant_personal (owner_id, provider, model, name_sessions, run_pipelines)
				VALUES ($1, $2, $3, coalesce($4, false), coalesce($5, false))
				ON CONFLICT (owner_id) DO UPDATE SET provider = excluded.provider, model = excluded.model,
				name_sessions = coalesce($4, assistant_personal.name_sessions),
				run_pipelines = coalesce($5, assistant_personal.run_pipelines), updated_at = clock_timestamp()`,
				caller.ID, p.Name, body.Model, body.NameSessions, body.RunPipelines); err != nil {
				return err
			}
			provider, model = nil, nil
			err := tx.QueryRow(ctx, `SELECT provider, model FROM assistant_settings`).Scan(&provider, &model)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
		} else if body.NameSessions != nil && *body.NameSessions {
			return unprocessable("name_sessions needs your own provider as the Assistant's model")
		} else if body.RunPipelines != nil && *body.RunPipelines {
			return unprocessable("run_pipelines needs your own provider as the Assistant's model")
		} else if _, err := tx.Exec(ctx, `DELETE FROM assistant_personal WHERE owner_id = $1`, caller.ID); err != nil {
			return err
		}
		err = tx.QueryRow(ctx, `INSERT INTO assistant_settings (id, enabled, provider, model, web_search, search_provider, limits,
			windows) VALUES (true, $1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled,
			provider = excluded.provider, model = excluded.model, web_search = excluded.web_search,
			search_provider = excluded.search_provider, limits = excluded.limits, windows = excluded.windows,
			updated_at = clock_timestamp()
			RETURNING enabled, provider, model, web_search, search_provider, limits, updated_at, windows`,
			*body.Enabled, provider, model, webSearch, body.SearchProvider, limits, windows).Scan(&out.Enabled,
			&out.Provider, &out.Model, &out.WebSearch, &out.SearchProvider, &out.Limits, &out.UpdatedAt, &out.windows)
		if err != nil {
			return err
		}
		if err = ownChoice(ctx, tx, &out); err != nil {
			return err
		}
		out.WindowTokens, err = s.windowTokens(ctx, tx, out)
		return err
	})
	out.RemoteEnabled = s.remoteOn
	return out, err
}

// AssistantStatus is what every user may know: on or off, where the model runs, web search, the caps, whether it thinks.
type AssistantStatus struct {
	Enabled   bool               `json:"enabled"`
	Provider  *AssistantProvider `json:"provider"`
	WebSearch *string            `json:"web_search"`
	Limits    AssistantLimits    `json:"limits"`
	Thinks    bool               `json:"thinks"` // API 1.54 (plan 29): the model thinks (modelThinking is not "")
	Sees      bool               `json:"sees"`   // API 1.65: the model sees images (modelSees)
	// API 1.72 (plan 32): a usable provider is saved (on or off), the caller is an admin, the drawer opens by itself
	// now, and the assistant-tools plugins that are on
	SetUp       bool              `json:"set_up"`
	CanSetUp    bool              `json:"can_set_up"`
	FirstLaunch bool              `json:"first_launch"`
	Tools       []AssistantPlugin `json:"tools"`
	neverSet    bool              // AssistantSettings.updated_at is null
}

// AssistantProvider names where the model runs.
type AssistantProvider struct {
	Title    string `json:"title"`
	Name     string `json:"name"` // API 1.133: the provider's name (alpha.11 row 6): the chip's Cache matches the model's 30-day rate with it
	Remote   bool   `json:"remote"`
	Model    string `json:"model"`              // API 1.72
	Window   int    `json:"window"`             // API 1.127: the model's chat window (AssistantSettings.window_tokens)
	Thinking string `json:"thinking,omitempty"` // API 1.127: the level thinks resolves (modelThinking); "" when it doesn't think
}

// AssistantPlugin is an assistant-tools plugin that is on (API 1.72).
type AssistantPlugin struct {
	Name  string `json:"name"`
	Title string `json:"title"`
}

// assistantConfig is the settings as an input sees them: the status and the command's settings snapshot. The
// assistant is on only while its provider is still enabled with that model (a remote one under the switch); web
// search only while its provider is and the switch is on.
func (s *Service) assistantConfig(ctx context.Context, tx pgx.Tx) (AssistantStatus, message.AssistantSettings, error) {
	set, err := readAssistantSettings(ctx, tx)
	if err != nil {
		return AssistantStatus{}, message.AssistantSettings{}, err
	}
	rows, err := readProviders(ctx, tx, true)
	if err != nil {
		return AssistantStatus{}, message.AssistantSettings{}, err
	}
	status := AssistantStatus{Limits: set.Limits, Tools: []AssistantPlugin{}, neverSet: set.UpdatedAt == nil}
	snap := message.AssistantSettings{Providers: map[string]map[string]any{}, Limits: toJSON(set.Limits)}
	for _, p := range rows {
		model := cmp.Or(deref(set.Model), p.DefaultModel)
		if p.Name != deref(set.Provider) || !slices.Contains(p.Models, model) ||
			!(p.Kind == "server" || p.Kind == "remote" && s.remoteOn) {
			continue
		}
		status.SetUp = true
		if !set.Enabled {
			continue
		}
		status.Enabled = true
		level := modelThinking(p.Preset, model, p.Thinking)
		status.Provider = &AssistantProvider{Title: cmp.Or(deref(p.Title), p.Name), Name: p.Name, Remote: p.Kind == "remote", Model: model,
			Thinking: level, Window: s.window(ctx, set, p, model)}
		status.Thinks = level != ""
		status.Sees = modelSees(p.Preset, model)
		snap.Sees = status.Sees
		snap.Source = map[string]any{"kind": p.Kind, "provider": p.Name, "model": model}
		snap.WindowTokens = status.Provider.Window
		if p.Kind == "server" {
			snap.Source["host"] = deref(p.Host)
		}
		snap.Providers[p.Name] = p.snapshot()
	}
	for _, q := range rows {
		if status.Enabled && set.WebSearch && s.remoteOn && q.Kind == "search" && q.Name == deref(set.SearchProvider) {
			title := cmp.Or(deref(q.Title), q.Name)
			status.WebSearch, snap.Search = &title, &q.Name
			snap.Providers[q.Name] = q.snapshot()
		}
	}
	return status, snap, nil
}

// ------------------------------------------------------------------ threads, entries, events

// AssistantThread is the HTTP AssistantThread.
type AssistantThread struct {
	ID        string          `json:"id"`
	Title     string          `json:"title"`
	State     string          `json:"state"`
	ClientID  *string         `json:"client_id"`
	Pending   json.RawMessage `json:"pending"`
	Caps      json.RawMessage `json:"caps"`
	Auto      bool            `json:"auto"` // API 1.68: the chat's Auto switch
	CreatedAt time.Time       `json:"created_at"`
	UpdatedAt time.Time       `json:"updated_at"`
	Usage     json.RawMessage `json:"usage,omitempty"` // API 1.127: the last model call's prompt and cache hits
	Running   int             `json:"running"`         // API 1.169: its background runs still going
}

// AssistantEntry is one stored entry of a chat.
type AssistantEntry struct {
	ID    string          `json:"id"`
	Turn  int             `json:"turn"`
	Kind  string          `json:"kind"`
	At    time.Time       `json:"at"`
	Text  *string         `json:"text,omitempty"`
	Line  json.RawMessage `json:"line,omitempty"`
	Card  json.RawMessage `json:"card,omitempty"`
	Error json.RawMessage `json:"error,omitempty"`
	Steer *string         `json:"steer,omitempty"` // API 1.59: waiting, read or next (a message sent while a turn worked)
	Takes []string        `json:"takes,omitempty"` // API 1.65: a user entry's attached images
	Files json.RawMessage `json:"files,omitempty"` // API 1.146: its attached files, [{name, chars, pages?}] (no text)
	Run   json.RawMessage `json:"run,omitempty"`   // API 1.169: a run entry's AssistantRunCard
}

const entryCols = `id::text, turn, kind, at, text, line, card, error, steer, takes::text[],
	(SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', f->>'name', 'chars', length(f->>'text'), 'pages', f->'pages'))
		ORDER BY i) FROM jsonb_array_elements(files) WITH ORDINALITY AS x(f, i)) AS files, run`

// threadRow is an assistant_threads row.
type threadRow struct {
	ID        string
	OwnerID   string
	Title     string
	State     string
	ClientID  *string
	Pending   json.RawMessage
	Caps      json.RawMessage
	Roles     []string
	Actions   []string
	Turn      int
	StepSeq   int
	CreatedAt time.Time
	UpdatedAt time.Time
	Auto      bool
	Usage     json.RawMessage
	Running   int
}

const threadCols = `id::text, owner_id::text, title, state, client_id, pending, caps, roles, actions, turn, step_seq,
	created_at, updated_at, auto, usage, (SELECT count(*)::int FROM assistant_runs r WHERE r.thread_id = assistant_threads.id
	AND r.state = 'running')`

func (t threadRow) dto() AssistantThread {
	pending := t.Pending
	if len(pending) == 0 {
		pending = json.RawMessage("null")
	}
	return AssistantThread{ID: t.ID, Title: t.Title, State: t.State, ClientID: t.ClientID, Pending: pending, Caps: t.Caps,
		Auto: t.Auto, CreatedAt: t.CreatedAt, UpdatedAt: t.UpdatedAt, Usage: t.Usage, Running: t.Running}
}

// pending is AssistantPending.
type pending struct {
	Turn    int               `json:"turn"`
	Actions []json.RawMessage `json:"actions"`
	Cards   []string          `json:"cards"`
}

// actionIDs are the ids of the pending actions.
func (p pending) actionIDs() []string {
	ids := []string{}
	for _, raw := range p.Actions {
		var a struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(raw, &a)
		ids = append(ids, a.ID)
	}
	return ids
}

// lockThread reads the caller's thread for update: unknown, malformed or another user's is 404 (row-level security).
func lockThread(ctx context.Context, tx pgx.Tx, id string) (threadRow, error) {
	if !utility.IsUUID(id) {
		return threadRow{}, errNotFound
	}
	return one[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE id = $1 FOR UPDATE`, id)
}

// putAssistantEvent adds one event to the chat's stream.
func putAssistantEvent(ctx context.Context, tx pgx.Tx, threadID, ownerID string, body map[string]any) error {
	var seq int64
	if err := tx.QueryRow(ctx, `UPDATE assistant_threads SET event_seq = event_seq + 1 WHERE id = $1 RETURNING event_seq`,
		threadID).Scan(&seq); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO assistant_events (thread_id, seq, owner_id, body) VALUES ($1, $2, $3, $4)`, threadID,
		seq, ownerID, toJSON(body))
	return err
}

// threadEvent sends the thread's state as it is now.
func threadEvent(ctx context.Context, tx pgx.Tx, id string) (threadRow, error) {
	t, err := one[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE id = $1`, id)
	if err == nil {
		err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "thread", "thread": t.dto()})
	}
	return t, err
}

// putEntry stores an entry under key (a line's or card's call id replaces the one before) and sends it.
func putEntry(ctx context.Context, tx pgx.Tx, t threadRow, key string, turn int, kind string, text *string, line, card, failure any) (AssistantEntry, error) {
	nullable := func(v any) any {
		if v == nil {
			return nil
		}
		return toJSON(v)
	}
	entry, err := one[AssistantEntry](ctx, tx, `INSERT INTO assistant_entries (id, thread_id, owner_id, key, turn, kind, text,
		line, card, error) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (thread_id, key) DO UPDATE SET
		text = excluded.text, line = excluded.line, card = excluded.card, error = excluded.error RETURNING `+entryCols,
		utility.NewID(), t.ID, t.OwnerID, key, turn, kind, text, nullable(line), nullable(card), nullable(failure))
	if err == nil {
		err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
	}
	return entry, err
}

// AssistantThreadList is GET /assistant/threads.
type AssistantThreadList struct {
	Status     AssistantStatus   `json:"status"`
	Threads    []AssistantThread `json:"threads"`
	NextCursor *string           `json:"next_cursor"` // API 1.92
}

// ListAssistantThreads is GET /assistant/threads: the caller's chats, newest first, and the status.
func (s *Service) ListAssistantThreads(ctx context.Context, caller common.Caller, page Page) (AssistantThreadList, error) {
	out := AssistantThreadList{Threads: []AssistantThread{}}
	args := sqlArgs{}
	match := matchSQL(page.Words, &args, `title`) // API 1.92
	tail, err := keysetSQL(page, &args, `updated_at`, `id`)
	if err != nil {
		return out, err
	}
	err = s.tx(ctx, caller, func(tx pgx.Tx) error {
		var err error
		if out.Status, _, err = s.assistantConfig(ctx, tx); err != nil {
			return err
		}
		if out.Status, err = s.statusFor(ctx, tx, caller, out.Status); err != nil {
			return err
		}
		rows, err := collect[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE true`+match+tail, args...)
		rows, out.NextCursor = pageOf(rows, page.Limit, func(t threadRow) (time.Time, string) { return t.UpdatedAt, t.ID })
		for _, t := range rows {
			out.Threads = append(out.Threads, t.dto())
		}
		return err
	})
	return out, err
}

// statusFor adds what only GET /assistant/threads tells the caller (API 1.72): the plugins' tools, whether they may
// set it up, and whether their drawer opens by itself now (an admin, never set up, not yet marked).
func (s *Service) statusFor(ctx context.Context, tx pgx.Tx, caller common.Caller, st AssistantStatus) (AssistantStatus, error) {
	plugins, err := assistantPlugins(ctx, tx)
	if err != nil {
		return st, err
	}
	for _, p := range plugins {
		st.Tools = append(st.Tools, AssistantPlugin{Name: p.Name, Title: p.Title})
	}
	st.CanSetUp = caller.IsAdmin()
	if st.CanSetUp && st.neverSet {
		// row-level security: only the caller's own mark is seen
		err = tx.QueryRow(ctx, `SELECT NOT EXISTS (SELECT 1 FROM assistant_first_launch)`).Scan(&st.FirstLaunch)
	}
	return st, err
}

// MarkAssistantFirstLaunch is POST /assistant/first-launch: the caller's drawer opened by itself once (API 1.72).
func (s *Service) MarkAssistantFirstLaunch(ctx context.Context, caller common.Caller) error {
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO assistant_first_launch (owner_id) VALUES ($1) ON CONFLICT DO NOTHING`, caller.ID)
		return err
	})
}

// AssistantThreadCreate is POST /assistant/threads's body.
type AssistantThreadCreate struct {
	ClientID string `json:"client_id"`
}

// Validate checks client_id.
func (b *AssistantThreadCreate) Validate() string {
	if !clientIDPattern.MatchString(b.ClientID) {
		return "client_id must be 8-64 letters, digits, _ or -"
	}
	return ""
}

var errAssistantOff = network.NewConflictError("the assistant is off", nil)

// CreateAssistantThread is POST /assistant/threads (New chat): the caller's newest idle chat with a message not
// summarized since gets its summary asked for in the same transaction.
func (s *Service) CreateAssistantThread(ctx context.Context, caller common.Caller, body *AssistantThreadCreate) (AssistantThread, error) {
	var out AssistantThread
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		status, snap, err := s.assistantConfig(ctx, tx)
		if err != nil {
			return err
		} else if !status.Enabled {
			return errAssistantOff
		}
		var count int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM assistant_threads`).Scan(&count); err != nil {
			return err
		} else if count >= MaxAssistantThreads {
			return network.NewConflictError(fmt.Sprintf("you have %d chats; delete one first", MaxAssistantThreads), nil)
		}
		previous, err := one[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE state = 'idle'
			AND last_message_at IS NOT NULL AND summarized_at IS NULL ORDER BY last_message_at DESC LIMIT 1 FOR UPDATE`)
		if err == nil {
			err = summarize(ctx, tx, previous, snap)
		}
		if err != nil && !errors.Is(err, errNotFound) {
			return err
		}
		t, err := one[threadRow](ctx, tx, `INSERT INTO assistant_threads (id, owner_id, client_id) VALUES ($1, $2, $3)
			RETURNING `+threadCols, utility.NewID(), caller.ID, body.ClientID)
		out = t.dto()
		return err
	})
	return out, err
}

// summarize asks for a finished chat's summary (cmd.assistant.turn input summarize; tx holds the thread).
func summarize(ctx context.Context, tx pgx.Tx, t threadRow, snap message.AssistantSettings) error {
	turn := t.Turn + 1
	if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET turn = $2, summarized_at = clock_timestamp() WHERE id = $1`,
		t.ID, turn); err != nil {
		return err
	}
	return messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:%d", t.ID, turn),
		Data: message.AssistantTurn{ThreadID: t.ID, Turn: turn, ClientID: cmp.Or(deref(t.ClientID), "summarize"),
			Roles: t.Roles, Tools: []string{}, Actions: []string{}, Settings: snap, Input: map[string]any{"kind": "summarize"}}})
}

// SummarizeIdle asks for the summary of every chat whose last message is 24 h old (plan 18, 22.8), at most 50 a
// pass; nothing while the assistant is off.
func (s *Service) SummarizeIdle(ctx context.Context) (int, error) {
	done := 0
	err := common.System(ctx, s.db, func(tx pgx.Tx) error {
		status, snap, err := s.assistantConfig(ctx, tx)
		if err != nil || !status.Enabled {
			return err
		}
		rows, err := collect[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE state = 'idle'
			AND summarized_at IS NULL AND last_message_at < clock_timestamp() - interval '24 hours'
			ORDER BY last_message_at LIMIT 50 FOR UPDATE SKIP LOCKED`)
		for _, t := range rows {
			if err == nil {
				err = summarize(ctx, tx, t, snap)
				done++
			}
		}
		return err
	})
	return done, err
}

// RunAssistantSweep runs SummarizeIdle every 10 minutes until ctx ends.
func (s *Service) RunAssistantSweep(ctx context.Context) {
	tick := time.NewTicker(10 * time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if _, err := s.SummarizeIdle(ctx); err != nil && ctx.Err() == nil {
				log.Printf("assistant sweep: %v", err)
			}
		}
	}
}

// AssistantThreadDetail is GET /assistant/threads/{id}.
type AssistantThreadDetail struct {
	AssistantThread
	Entries []AssistantEntry `json:"entries"`
}

// GetAssistantThread is GET /assistant/threads/{id}: the chat with its newest 200 entries, oldest first.
func (s *Service) GetAssistantThread(ctx context.Context, caller common.Caller, id string) (AssistantThreadDetail, error) {
	var out AssistantThreadDetail
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		if !utility.IsUUID(id) {
			return errNotFound
		}
		t, err := one[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE id = $1`, id)
		if err != nil {
			return err
		}
		out.AssistantThread = t.dto()
		out.Entries, err = collect[AssistantEntry](ctx, tx, `SELECT * FROM (SELECT `+entryCols+` FROM assistant_entries
			WHERE thread_id = $1 ORDER BY at DESC, id DESC LIMIT $2) e ORDER BY at, id`, id, maxAssistantEntries)
		return err
	})
	return out, err
}

// AssistantThreadPatch is PATCH /assistant/threads/{id}'s body (API 1.68; plan 62 P9: title, the Chats list's Rename).
type AssistantThreadPatch struct {
	Auto  *bool   `json:"auto"`
	Title *string `json:"title"`
}

// Validate checks the shape.
func (b *AssistantThreadPatch) Validate() string {
	if b.Title != nil {
		t := strings.TrimSpace(*b.Title)
		b.Title = &t
		if t == "" || utf8.RuneCountInString(t) > 120 {
			return "title: 1-120 characters"
		}
	}
	if b.Auto == nil && b.Title == nil {
		return "auto or title is required"
	}
	return ""
}

// PatchAssistantThread is PATCH /assistant/threads/{id} (API 1.68): the chat's Auto switch, from its next input; its
// title (plan 62 P9), kept from now on (a first message names only a chat still called New chat).
func (s *Service) PatchAssistantThread(ctx context.Context, caller common.Caller, id string, body *AssistantThreadPatch) (AssistantThread, error) {
	var out AssistantThread
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := lockThread(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET auto = COALESCE($2, auto), title = COALESCE($3, title)
			WHERE id = $1`, t.ID, body.Auto, body.Title); err != nil {
			return err
		}
		t, err = threadEvent(ctx, tx, t.ID)
		out = t.dto()
		return err
	})
	return out, err
}

// DeleteAssistantThread is DELETE /assistant/threads/{id}: its rows go, and cmd.assistant.delete in the same
// transaction drops its checkpoints and summary in pipelines.
func (s *Service) DeleteAssistantThread(ctx context.Context, caller common.Caller, id string) error {
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := lockThread(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM assistant_threads WHERE id = $1`, t.ID); err != nil {
			return err
		}
		return messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: t.ID + ":delete",
			Data: message.AssistantDelete{ThreadID: t.ID}})
	})
}

// AssistantEventPage is GET …/events's JSON.
type AssistantEventPage struct {
	Events  []json.RawMessage `json:"events"`
	LastSeq int64             `json:"last_seq"`
}

// AssistantEvents is the chat's events after since (at most 500).
func (s *Service) AssistantEvents(ctx context.Context, caller common.Caller, id string, since int64) (AssistantEventPage, []sseEvent, error) {
	out := AssistantEventPage{Events: []json.RawMessage{}, LastSeq: since}
	var events []sseEvent
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		if !utility.IsUUID(id) {
			return errNotFound
		}
		if _, err := one[struct{ ID string }](ctx, tx, `SELECT id::text FROM assistant_threads WHERE id = $1`, id); err != nil {
			return err
		}
		type row struct {
			Seq  int64
			Body map[string]any
		}
		rows, err := collect[row](ctx, tx, `SELECT seq, body FROM assistant_events WHERE thread_id = $1 AND seq > $2
			ORDER BY seq LIMIT $3`, id, since, maxAssistantEvents)
		for _, r := range rows {
			r.Body["seq"] = r.Seq
			out.Events = append(out.Events, toJSON(r.Body))
			events = append(events, sseEvent{r.Seq, fmt.Sprint(r.Body["type"]), r.Body})
			out.LastSeq = r.Seq
		}
		return err
	})
	return out, events, err
}

// ------------------------------------------------------------------ inputs

// AssistantScreen is assistant.schema.json screen, checked field by field (pipelines refuses an off-contract command).
type AssistantScreen struct {
	Route   *string           `json:"route"`
	IDs     map[string]string `json:"ids"`
	Roles   []string          `json:"roles"`
	AsOf    *time.Time        `json:"as_of"`
	Hidden  *bool             `json:"hidden"`
	Actions []string          `json:"actions"`
	Fields  map[string]any    `json:"fields"`
	// API 1.118 (plan 46): every red line shown, and the parts of fields left out whole (read with readScreen)
	Errors []struct {
		Where string  `json:"where"`
		Field *string `json:"field"`
		Key   *string `json:"key"`
		Row   *string `json:"row"`
		Text  string  `json:"text"`
	} `json:"errors,omitempty"`
	More []struct {
		Part  string `json:"part"`
		What  string `json:"what"`
		Chars *int   `json:"chars"`
	} `json:"more,omitempty"`
	// the selection's menu items (plan 46 phase 2): pipelines checks each item against the schema
	Items *struct {
		On    string            `json:"on"`
		Title string            `json:"title"`
		Items []json.RawMessage `json:"items"`
	} `json:"items,omitempty"`
}

// check is the 422 detail.
func (sc *AssistantScreen) check() string {
	switch {
	case sc.Route == nil || !screenRoute.MatchString(*sc.Route):
		return "screen.route must be a path"
	case sc.IDs == nil || len(sc.IDs) > 16:
		return "screen.ids: at most 16 ids"
	case sc.Roles == nil || len(sc.Roles) > 8:
		return "screen.roles: at most 8 roles"
	case sc.AsOf == nil || sc.Hidden == nil || sc.Fields == nil:
		return "screen needs as_of, hidden and fields"
	case sc.Actions == nil || len(sc.Actions) > 64 || len(slices.Compact(slices.Sorted(slices.Values(sc.Actions)))) < len(sc.Actions):
		return "screen.actions: at most 64 actions, none twice"
	}
	if len(sc.Errors) > 100 || len(sc.More) > 32 {
		return "screen: at most 100 errors and 32 more"
	}
	n := utf8.RuneCountInString
	if it := sc.Items; it != nil && (n(it.On) < 1 || n(it.On) > 200 || n(it.Title) > 200 || it.Items == nil || len(it.Items) > 64) {
		return "screen.items: on (1-200 characters), a title and at most 64 items"
	}
	in := func(s *string, most int) bool { return s == nil || (*s != "" && n(*s) <= most) }
	for _, e := range sc.Errors {
		if n(e.Where) < 1 || n(e.Where) > 80 || n(e.Text) < 1 || n(e.Text) > 500 || !in(e.Field, 80) || !in(e.Key, 120) || !in(e.Row, 40) {
			return "screen.errors: each needs where (1-80 characters) and text (1-500)"
		}
	}
	for _, m := range sc.More {
		if !screenPart.MatchString(m.Part) || n(m.What) < 1 || n(m.What) > 120 || m.Chars == nil || *m.Chars < 0 {
			return "screen.more: each needs part (a fields key), what (1-120 characters) and chars"
		}
	}
	for key, value := range sc.IDs {
		if !screenIDKey.MatchString(key) || utf8.RuneCountInString(value) > 80 {
			return "screen.ids." + key + ": a name like session_id and at most 80 characters"
		}
	}
	for _, role := range sc.Roles {
		if !roleNamePattern.MatchString(role) {
			return "screen.roles: each like admin"
		}
	}
	for _, name := range sc.Actions {
		if !actionNamePattern.MatchString(name) {
			return "screen.actions: each like navigate"
		}
	}
	return ""
}

// AssistantResult is assistant.schema.json result: what one action did in the tab.
type AssistantResult struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Line   *struct {
		Text string `json:"text"`
		Undo *bool  `json:"undo"`
	} `json:"line"`
	Result json.RawMessage `json:"result,omitempty"`
	Error  *string         `json:"error,omitempty"`
}

// resultLine maps a result's status to its line's.
var resultLine = map[string]string{"done": "done", "failed": "failed", "did_not_run": "did_not_run", "cancelled": "cancelled",
	"still_running": "running"}

// AssistantPost is POST …/messages's body: a message, results, an answer or continue.
type AssistantPost struct {
	Kind     string            `json:"kind"`
	ClientID string            `json:"client_id"`
	Text     *string           `json:"text"`
	Screen   json.RawMessage   `json:"screen"`
	Turn     *int              `json:"turn"`
	Results  []AssistantResult `json:"results"`
	CardID   *string           `json:"card_id"`
	Answer   *string           `json:"answer"`
	Takes    []string          `json:"takes"`  // API 1.65: attached images (message only)
	Files    []AssistantFile   `json:"files"`  // API 1.146: attached text files and PDFs, as text (message only)
	RunID    *string           `json:"run_id"` // API 1.169: a run card's Continue (continue only)
	screen   *AssistantScreen
}

// AssistantFile is an attached text file or PDF, read in the browser (API 1.146).
type AssistantFile struct {
	Name  string `json:"name"`
	Text  string `json:"text"`
	Pages *int   `json:"pages,omitempty"`
}

// maxFileText is a message's files' text in all, in characters (API 1.146).
const maxFileText = 60000

// sent is the files as a turn or steer carries them.
func sent(files []AssistantFile) []message.AssistantFile {
	out := make([]message.AssistantFile, len(files))
	for i, f := range files {
		out[i] = message.AssistantFile{Name: f.Name, Text: f.Text}
	}
	return out
}

// Validate checks the body of its kind (every other field absent).
func (b *AssistantPost) Validate() string {
	has := map[string]bool{"text": b.Text != nil, "screen": b.Screen != nil, "turn": b.Turn != nil, "results": b.Results != nil,
		"card_id": b.CardID != nil, "answer": b.Answer != nil, "takes": b.Takes != nil, "files": b.Files != nil, "run_id": b.RunID != nil}
	allowed, known := map[string][]string{"message": {"text", "screen", "takes", "files"}, "results": {"turn", "results", "screen"},
		"answer": {"card_id", "answer"}, "continue": {"run_id"}, "stop": {}}[b.Kind]
	if !known {
		return "kind must be message, results, answer, continue or stop"
	}
	if b.RunID != nil && !utility.IsUUID(*b.RunID) {
		return "run_id must be a run id"
	}
	if !clientIDPattern.MatchString(b.ClientID) {
		return "client_id must be 8-64 letters, digits, _ or -"
	}
	for field, set := range has {
		if set && !slices.Contains(allowed, field) {
			return "unknown field " + field
		}
	}
	if b.Screen != nil {
		if len(b.Screen) > maxScreenJSON {
			return fmt.Sprintf("screen: at most %d characters", maxScreenJSON)
		}
		b.screen = new(AssistantScreen)
		decoder := json.NewDecoder(bytes.NewReader(b.Screen))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(b.screen); err != nil {
			return "screen is not a screen summary"
		} else if detail := b.screen.check(); detail != "" {
			return detail
		}
	}
	switch b.Kind {
	case "message":
		if b.Text != nil {
			*b.Text = strings.TrimSpace(*b.Text)
		}
		switch {
		case b.Text == nil || *b.Text == "" || utf8.RuneCountInString(*b.Text) > 4000:
			return "text must be 1-4000 characters"
		case b.screen == nil:
			return "screen is required"
		case len(b.Takes) > 8 || len(slices.Compact(slices.Sorted(slices.Values(b.Takes)))) < len(b.Takes):
			return "takes: at most 8, none twice"
		}
		for _, id := range b.Takes {
			if !utility.IsUUID(id) {
				return "takes: each a take id"
			}
		}
		if b.Files != nil && (len(b.Files) < 1 || len(b.Files) > 4) {
			return "files: 1 to 4"
		}
		chars := 0
		for _, f := range b.Files {
			switch {
			case f.Name == "" || utf8.RuneCountInString(f.Name) > 200:
				return "files: each name 1-200 characters"
			case f.Text == "":
				return "files: " + f.Name + " has no text"
			case strings.ContainsRune(f.Text, 0) || strings.ContainsRune(f.Name, 0):
				return "files: no NUL characters"
			case f.Pages != nil && (*f.Pages < 1 || *f.Pages > 10000):
				return "files: pages 1 to 10000"
			}
			chars += utf8.RuneCountInString(f.Text)
		}
		if chars > maxFileText {
			return fmt.Sprintf("files: at most %d characters in all", maxFileText)
		}
	case "results":
		if b.Turn == nil || *b.Turn < 1 || len(b.Results) < 1 || len(b.Results) > 30 {
			return "turn and 1 to 30 results are required"
		}
		for _, r := range b.Results {
			switch {
			case !assistantCallID.MatchString(r.ID):
				return "results: each id is a call id"
			case resultLine[r.Status] == "":
				return "results: status must be done, failed, did_not_run, cancelled or still_running"
			case r.Line == nil || r.Line.Undo == nil || r.Line.Text == "" || utf8.RuneCountInString(r.Line.Text) > 300:
				return "results: line needs text (1-300 characters) and undo"
			case r.Error != nil && utf8.RuneCountInString(*r.Error) > 500:
				return "results: error is at most 500 characters"
			case r.Result != nil && !bytes.HasPrefix(bytes.TrimSpace(r.Result), []byte("{")):
				return "results: result must be an object"
			}
		}
	case "answer":
		switch {
		case b.CardID == nil || !assistantCallID.MatchString(*b.CardID):
			return "card_id must be a card's id"
		case b.Answer == nil || (*b.Answer != "yes" && *b.Answer != "not_now"):
			return "answer must be yes or not_now"
		}
	}
	return ""
}

// AssistantAccepted is POST …/messages's 202.
type AssistantAccepted struct {
	Thread AssistantThread `json:"thread"`
	Entry  *AssistantEntry `json:"entry"`
	Steer  bool            `json:"steer,omitempty"` // API 1.59: the message joined the running answer
}

// cleanRoles are the token's roles as a command carries them.
func cleanRoles(roles []string) []string {
	out := []string{}
	for _, r := range slices.Compact(slices.Sorted(slices.Values(roles))) {
		if roleNamePattern.MatchString(r) && len(out) < 8 {
			out = append(out, r)
		}
	}
	return out
}

// PostAssistant is POST …/messages: the input is stored and its command written in one transaction (202).
func (s *Service) PostAssistant(ctx context.Context, caller common.Caller, id string, body *AssistantPost) (AssistantAccepted, error) {
	var out AssistantAccepted
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		t, err := lockThread(ctx, tx, id)
		if err != nil {
			return err
		}
		// Continue here: the chat's actions run in this tab now; no command. updated_at moves so a tab replaying the
		// chat's events never takes the snapshot before the move for the newer one
		if body.Kind == "continue" && body.RunID != nil { // API 1.169: a run card's Continue
			if status, _, err := s.assistantConfig(ctx, tx); err != nil {
				return err
			} else if !status.Enabled {
				return errAssistantOff
			}
			return continueRun(ctx, tx, t, *body.RunID, body.ClientID, &out)
		}
		if body.Kind == "continue" {
			if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET client_id = $2, updated_at = clock_timestamp() WHERE id = $1`, t.ID, body.ClientID); err != nil {
				return err
			}
			t, err = threadEvent(ctx, tx, t.ID)
			out.Thread = t.dto()
			return err
		}
		out.Thread = t.dto()
		var wait *pending
		if len(t.Pending) > 0 && string(t.Pending) != "null" {
			wait = new(pending)
			if err := json.Unmarshal(t.Pending, wait); err != nil {
				return err
			}
		}
		// the turn runs: it works, or waits on its tab's actions (a wait only on a server card runs nothing)
		running := t.State == "working" || t.State == "waiting" && wait != nil && len(wait.Actions) > 0
		// Stop (API 1.59): the running turn ends at its next step; a chat not running has nothing to stop. Each Stop
		// has its own id (pipelines' inbox keeps ids for good: a second Stop after its restart must still arrive)
		if body.Kind == "stop" {
			if !running {
				return nil
			} else if deref(t.ClientID) != body.ClientID {
				return network.NewConflictError("this chat is working in another tab", nil)
			}
			if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET stopped_turn = $2 WHERE id = $1`, t.ID, t.Turn); err != nil {
				return err
			}
			return messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:stop:%s", t.ID, utility.NewID()),
				Data: message.AssistantSteer{ThreadID: t.ID, Turn: t.Turn, Stop: true, At: time.Now().UTC().Format(time.RFC3339Nano)}})
		}
		status, snap, err := s.assistantConfig(ctx, tx)
		if err != nil {
			return err
		} else if !status.Enabled {
			return errAssistantOff
		}
		snap.Auto = t.Auto                        // API 1.68: the chat's switch travels with every input
		plugins, err := assistantPlugins(ctx, tx) // API 1.61: the on assistant-tools plugins' tools, at every input
		if err != nil {
			return err
		}
		skills, err := assistantSkills(ctx, tx) // API 1.64: the skills that are on, one line each
		if err != nil {
			return err
		}
		off, err := s.offModels(ctx, tx) // API 1.161: off models left out of the turn
		if err != nil {
			return err
		}
		cards, guides := s.turnGuides(off) // API 1.71: the held families' cards; read_model_guide while a guide exists
		turn, actions := t.Turn+1, t.Actions
		if body.screen != nil {
			actions = body.screen.Actions
		}
		roles := cleanRoles(caller.Roles)
		lookAt := status.Sees // API 1.65: a model that sees looks itself, no ask run
		if _, ok := s.askWorkflow(off); ok && *status.Limits.LookAtPerHour > 0 {
			lookAt = true
		}
		_, _, noListen := s.listenWorkflow(off) // API 1.108: listen is offered only when a listen workflow can run now
		listen := noListen == ""
		input := map[string]any{"kind": body.Kind}
		var watches []watch
		set := `turn = $2, state = 'working', client_id = $3, pending = NULL, roles = $4, actions = $5, updated_at = clock_timestamp()`
		switch body.Kind {
		case "message":
			var recent int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM assistant_entries WHERE owner_id = $1 AND kind = 'user'
				AND at > clock_timestamp() - interval '1 minute'`, t.OwnerID).Scan(&recent); err != nil {
				return err
			} else if n := *status.Limits.MessagesPerMinute; recent >= n {
				return network.NewTooManyRequestsError(fmt.Sprintf("at most %d messages a minute", n), nil)
			}
			if len(body.Takes) > 0 {
				var stray string
				err := tx.QueryRow(ctx, `SELECT x::text FROM unnest($1::uuid[]) WITH ORDINALITY AS u(x, i)
					WHERE NOT EXISTS (SELECT 1 FROM takes WHERE id = x AND owner_id = $2 AND deleted_at IS NULL AND ready)
					ORDER BY i LIMIT 1`, body.Takes, t.OwnerID).Scan(&stray)
				if err == nil {
					return network.NewUnprocessableError("takes: "+stray+" is not one of your takes", nil)
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return err
				}
			}
			messageID, said := utility.NewID(), withTakes(*body.Text, body.Takes)
			input["message_id"], input["text"], input["screen"] = messageID, said, body.Screen
			input["at"] = time.Now().UTC().Format(time.RFC3339Nano)
			// steer (API 1.59): from the tab running the turn, while it works or runs that tab's actions, the message
			// joins the running answer; `next` keeps the turn it starts if the answer ends before reading it
			mine := deref(t.ClientID) == body.ClientID
			if t.State == "working" && !mine {
				return network.NewConflictError("this chat is working in another tab", nil)
			}
			if mine && running {
				next := message.AssistantTurn{ClientID: body.ClientID, Roles: roles, Tools: offeredTools(roles, snap.Search != nil, lookAt, listen, len(skills) > 0, guides, actions),
					Actions: append([]string{}, actions...), Settings: snap, Input: map[string]any{"kind": "message", "screen": body.Screen},
					Plugins: plugins, Skills: skills, Guides: cards}
				entry, err := one[AssistantEntry](ctx, tx, `INSERT INTO assistant_entries (id, thread_id, owner_id, key, turn, kind, text,
					steer, next, takes, files) VALUES ($1, $2, $3, $4, $5, 'user', $6, 'waiting', $7, $8::uuid[], $9::jsonb) RETURNING `+entryCols,
					utility.NewID(), t.ID, t.OwnerID, "message:"+messageID, t.Turn, *body.Text, toJSON(next), nilIfEmpty(body.Takes),
					filesJSON(body.Files))
				if err == nil {
					err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
				}
				if err != nil {
					return err
				}
				out.Entry, out.Steer = &entry, true
				return messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:steer:%s", t.ID, messageID),
					Data: message.AssistantSteer{ThreadID: t.ID, Turn: t.Turn, SteerID: messageID, Text: said, At: input["at"].(string),
						Files: sent(body.Files)}})
			}
			if wait != nil { // parked on a tab that went away: what it waits on never ran
				results := []map[string]any{}
				for _, aid := range wait.actionIDs() {
					results = append(results, map[string]any{"id": aid, "status": "did_not_run", "error": "the tab was closed",
						"line": map[string]any{"text": "Did not run", "undo": false}})
				}
				if len(results) > 0 {
					input["results"] = results
				}
				if err := cancelCards(ctx, tx, t, wait.Cards); err != nil {
					return err
				}
			}
			// steers still waiting (the turn ended or parked on a card before reading them) go first, in order: never
			// answered later as an out-of-order turn
			steers, files, _, err := takeSteers(ctx, tx, t, "next")
			if err != nil {
				return err
			} else if len(steers) > 0 {
				text := []rune(strings.Join(append(steers, said), "\n\n"))
				input["text"] = string(text[max(0, len(text)-maxTurnText):]) // the newest words win
			}
			if files := turnFiles(append(files, sent(body.Files)...)); files != nil {
				input["files"] = files
			}
			if runs, _, err := takeRuns(ctx, tx, t, false); err != nil { // API 1.169: ended background runs not yet read
				return err
			} else if len(runs) > 0 {
				input["runs"] = runs
			}
			entry, err := putEntry(ctx, tx, t, "message:"+messageID, turn, "user", body.Text, nil, nil, nil)
			if err == nil && (len(body.Takes) > 0 || len(body.Files) > 0) { // API 1.65, 1.146: its images and files, the entry sent again with them
				entry, err = one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET takes = $3::uuid[], files = $4::jsonb
					WHERE thread_id = $1 AND key = $2 RETURNING `+entryCols, t.ID, "message:"+messageID, nilIfEmpty(body.Takes),
					filesJSON(body.Files))
				if err == nil {
					err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
				}
			}
			if err != nil {
				return err
			}
			out.Entry = &entry
			set += `, caps = '{"model_calls": 0, "tool_calls": 0, "memory_writes": 0}', last_message_at = clock_timestamp(),
				summarized_at = NULL, title = CASE WHEN title = 'New chat' THEN $6 ELSE title END`
		case "results", "answer":
			if deref(t.ClientID) != body.ClientID {
				return network.NewConflictError("this chat is working in another tab", nil)
			}
			if body.Kind == "answer" {
				if wait == nil || t.State != "waiting" || !slices.Contains(wait.Cards, *body.CardID) {
					return network.NewConflictError("nothing waits on "+*body.CardID, nil)
				}
				if err := setCard(ctx, tx, t, *body.CardID, *body.Answer); err != nil {
					return err
				}
				input["card_id"], input["answer"] = *body.CardID, *body.Answer
				break
			}
			for _, r := range body.Results {
				if wait == nil || t.State != "waiting" || !slices.Contains(wait.actionIDs(), r.ID) || *body.Turn != wait.Turn {
					return network.NewConflictError("nothing waits on "+r.ID, nil)
				}
			}
			for _, r := range body.Results {
				line := map[string]any{"id": r.ID, "status": resultLine[r.Status], "text": r.Line.Text, "undo": *r.Line.Undo}
				var moved struct {
					Background bool `json:"background"`
				}
				if r.Status == "still_running" && json.Unmarshal(r.Result, &moved) == nil && moved.Background {
					line["status"] = "done" // API 1.169: the wait handed to the background did its part
				}
				if _, err := putEntry(ctx, tx, t, r.ID, wait.Turn, "line", nil, line, nil, nil); err != nil {
					return err
				}
			}
			input["results"] = body.Results
			if body.screen != nil {
				input["screen"] = body.Screen
			}
			if watches, err = backgroundRuns(ctx, tx, *wait, body.Results); err != nil { // API 1.169
				return err
			}
		}
		args := []any{t.ID, turn, body.ClientID, roles, actions}
		if body.Kind == "message" {
			args = append(args, cutRunes(*body.Text, 120))
		}
		if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET `+set+` WHERE id = $1`, args...); err != nil {
			return err
		}
		data := message.AssistantTurn{ThreadID: t.ID, Turn: turn, ClientID: body.ClientID, Roles: roles,
			Tools: offeredTools(roles, snap.Search != nil, lookAt, listen, len(skills) > 0, guides, actions), Actions: append([]string{}, actions...), Settings: snap,
			Input: input, Plugins: plugins, Skills: skills, Guides: cards}
		if err := messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:%d", t.ID, turn),
			Data: data}); err != nil {
			return err
		}
		if err := watchRuns(ctx, tx, t, watches, data); err != nil { // API 1.169: kept with the turn's command
			return err
		}
		t, err = threadEvent(ctx, tx, t.ID)
		out.Thread = t.dto()
		return err
	})
	return out, err
}

// setCard sets a card entry's state (yes, not_now, cancelled) and sends it.
func setCard(ctx context.Context, tx pgx.Tx, t threadRow, cardID, state string) error {
	entry, err := one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET card = jsonb_set(card, '{state}', to_jsonb($3::text))
		WHERE thread_id = $1 AND key = $2 AND kind = 'card' RETURNING `+entryCols, t.ID, cardID, state)
	if errors.Is(err, errNotFound) {
		return nil
	} else if err != nil {
		return err
	}
	return putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
}

// cancelCards cancels the cards a parked turn waits on.
func cancelCards(ctx context.Context, tx pgx.Tx, t threadRow, cards []string) error {
	for _, id := range cards {
		if err := setCard(ctx, tx, t, id, "cancelled"); err != nil {
			return err
		}
	}
	return nil
}

// ------------------------------------------------------------------ steps (the projector)

// ApplyAssistantStep stores one evt.assistant.step of ownerID's thread: its words, lines and cards as entries, and,
// for the thread's current turn, its state, pending and caps. An unknown thread, another owner's, or a step at or
// below the last one applied (a republish) is skipped.
func (p *Projector) ApplyAssistantStep(ctx context.Context, ownerID string, step message.AssistantStep) error {
	return common.System(ctx, p.pool, func(tx pgx.Tx) error {
		t, err := lockThread(ctx, tx, step.ThreadID)
		if errors.Is(err, errNotFound) || (err == nil && t.OwnerID != ownerID) {
			log.Printf("assistant projector: step %d for unknown thread %s (owner %s)", step.Seq, step.ThreadID, ownerID)
			return nil
		} else if err != nil {
			return err
		}
		if step.Seq <= t.StepSeq {
			return nil
		}
		// API 1.97: a progress step (nothing pending, not done) carries the next step's seq: its lines only, the
		// thread's seq and state stay
		progress := !step.Done && len(step.Actions) == 0 && len(step.Cards) == 0
		key := fmt.Sprintf("step:%d", step.Seq)
		if text := strings.TrimSpace(step.Text); text != "" {
			if _, err := putEntry(ctx, tx, t, key, step.Turn, "assistant", &step.Text, nil, nil, nil); err != nil {
				return err
			}
		}
		for _, raw := range step.Lines {
			var line struct {
				ID string `json:"id"`
			}
			if json.Unmarshal(raw, &line) != nil || line.ID == "" {
				continue
			}
			// a server card's call ends in a line of the same id: its own entry, never over the card's
			lineKey := line.ID
			var carded bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM assistant_entries WHERE thread_id = $1 AND key = $2
				AND kind = 'card')`, t.ID, line.ID).Scan(&carded); err != nil {
				return err
			} else if carded {
				lineKey += ":line"
			}
			if _, err := putEntry(ctx, tx, t, lineKey, step.Turn, "line", nil, raw, nil, nil); err != nil {
				return err
			}
		}
		// API 1.127: the last model call's usage, kept on the chat; a progress step sends the thread when it changed
		if len(step.Usage) > 0 && string(step.Usage) != "null" {
			tag, err := tx.Exec(ctx, `UPDATE assistant_threads SET usage = $2::jsonb WHERE id = $1 AND usage IS DISTINCT FROM $2::jsonb`,
				t.ID, string(step.Usage))
			if err != nil {
				return err
			}
			if progress && tag.RowsAffected() > 0 {
				_, err = threadEvent(ctx, tx, t.ID)
				return err
			}
		}
		if progress {
			return nil
		}
		cardIDs := []string{}
		for _, raw := range step.Cards {
			var card struct {
				ID string `json:"id"`
			}
			if json.Unmarshal(raw, &card) != nil || card.ID == "" {
				continue
			}
			cardIDs = append(cardIDs, card.ID)
			if _, err := putEntry(ctx, tx, t, card.ID, step.Turn, "card", nil, nil, raw, nil); err != nil {
				return err
			}
		}
		if len(step.Error) > 0 && string(step.Error) != "null" {
			var failure struct {
				Text string `json:"text"`
			}
			_ = json.Unmarshal(step.Error, &failure)
			if _, err := putEntry(ctx, tx, t, key+":error", step.Turn, "notice", &failure.Text, nil, nil, step.Error); err != nil {
				return err
			}
		}
		set, args := `step_seq = $2`, []any{t.ID, step.Seq}
		if step.Turn >= t.Turn { // an older turn's end (a new message came first) leaves the new one's state
			state, wait := "idle", any(nil)
			if !step.Done {
				state = "waiting"
				wait = toJSON(pending{Turn: step.Turn, Actions: append([]json.RawMessage{}, step.Actions...), Cards: cardIDs})
			}
			// a summary's end (summarized_at set; a new message clears it) leaves the chat's place in Chats
			set += `, state = $3, pending = $4, updated_at = CASE WHEN summarized_at IS NULL THEN clock_timestamp() ELSE updated_at END`
			args = append(args, state, wait)
			if len(step.Caps) > 0 {
				set += `, caps = $5`
				args = append(args, step.Caps)
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET `+set+` WHERE id = $1`, args...); err != nil {
			return err
		}
		if step.Done && step.Turn >= t.Turn {
			// a stopped turn takes its unread steers as read; else they start the next turn
			var stopped bool
			if err := tx.QueryRow(ctx, `SELECT coalesce(stopped_turn = $2, false) FROM assistant_threads WHERE id = $1`,
				t.ID, step.Turn).Scan(&stopped); err != nil {
				return err
			}
			if stopped {
				_, _, _, err = takeSteers(ctx, tx, t, "read")
			} else if err = nextFromSteers(ctx, tx, t); err == nil {
				err = autoRunDone(ctx, tx, t.ID) // API 1.169: runs that ended while it worked, when nothing else started
			}
			if err != nil {
				return err
			}
		}
		_, err = threadEvent(ctx, tx, t.ID)
		return err
	})
}

// nextFromSteers (API 1.59): the turn ended with steers unread; they become the next message, in order, as one new
// turn (the command kept with the last one, its screen; text their texts joined), and show "sent as the next message".
func nextFromSteers(ctx context.Context, tx pgx.Tx, t threadRow) error {
	texts, files, last, err := takeSteers(ctx, tx, t, "next")
	if err != nil || len(texts) == 0 {
		return err
	}
	var data message.AssistantTurn
	if err := json.Unmarshal(last, &data); err != nil {
		return err
	}
	data.ThreadID, data.Turn = t.ID, t.Turn+1
	data.Settings.Auto = t.Auto // API 1.68: the switch now, not at the steer
	data.Input["message_id"], data.Input["text"] = utility.NewID(), cutRunes(strings.Join(texts, "\n\n"), maxTurnText)
	if files := turnFiles(files); files != nil {
		data.Input["files"] = files
	}
	data.Input["at"] = time.Now().UTC().Format(time.RFC3339Nano)
	delete(data.Input, "runs")
	if runs, _, err := takeRuns(ctx, tx, t, false); err != nil { // API 1.169: as a message, it carries the ended runs
		return err
	} else if len(runs) > 0 {
		data.Input["runs"] = runs
	}
	if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET turn = $2, state = 'working', pending = NULL, roles = $3, actions = $4,
		caps = '{"model_calls": 0, "tool_calls": 0, "memory_writes": 0}', last_message_at = clock_timestamp(), summarized_at = NULL,
		updated_at = clock_timestamp() WHERE id = $1`, t.ID, data.Turn, data.Roles, data.Actions); err != nil {
		return err
	}
	return messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:%d", t.ID, data.Turn),
		Data: data})
}

// maxTurnText is a turn's or steer's text to pipelines: the user's 4000 characters and their images' line (API 1.65).
const maxTurnText = 4400

// withTakes is a message's text as pipelines reads it (API 1.65): its attached images as a last line of refs.
func withTakes(text string, takes []string) string {
	if len(takes) == 0 {
		return text
	}
	refs := make([]string, len(takes))
	for i, id := range takes {
		refs[i] = "[[take:" + id + "]]"
	}
	return text + "\n\n(attached: " + strings.Join(refs, " ") + ")"
}

// turnFiles is the files one turn carries (API 1.146): its steers' and its own in order, the newest 16 whose text in
// all stays within maxFileText (the newest win, as maxTurnText); nil when none.
func turnFiles(files []message.AssistantFile) []message.AssistantFile {
	i, chars := len(files), 0
	for ; i > 0 && len(files)-i < 16; i-- {
		if chars += utf8.RuneCountInString(files[i-1].Text); chars > maxFileText {
			break
		}
	}
	if i == len(files) {
		return nil
	}
	return files[i:]
}

// filesJSON is a message's files as stored (NULL for none).
func filesJSON(files []AssistantFile) any {
	if len(files) == 0 {
		return nil
	}
	return toJSON(files)
}

// nilIfEmpty is NULL for no takes.
func nilIfEmpty(ids []string) any {
	if len(ids) == 0 {
		return nil
	}
	return ids
}

// takeSteers sets the thread's waiting steers to steer (next or read), at now, and sends them; their texts and files
// in order and the last one's kept command.
func takeSteers(ctx context.Context, tx pgx.Tx, t threadRow, steer string) ([]string, []message.AssistantFile, json.RawMessage, error) {
	type steerRow struct {
		Key   string
		Text  string
		Next  json.RawMessage
		Takes []string
		Files []AssistantFile
	}
	rows, err := collect[steerRow](ctx, tx, `SELECT key, text, next, takes::text[], coalesce(files, '[]') FROM assistant_entries
		WHERE thread_id = $1 AND steer = 'waiting' ORDER BY at, id`, t.ID)
	if err != nil || len(rows) == 0 {
		return nil, nil, nil, err
	}
	texts, files := []string{}, []message.AssistantFile{}
	for _, r := range rows {
		texts = append(texts, withTakes(r.Text, r.Takes))
		files = append(files, sent(r.Files)...)
		entry, err := one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET steer = $3, at = clock_timestamp()
			WHERE thread_id = $1 AND key = $2 RETURNING `+entryCols, t.ID, r.Key, steer)
		if err == nil {
			err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
		}
		if err != nil {
			return nil, nil, nil, err
		}
	}
	return texts, files, rows[len(rows)-1].Next, nil
}

// ApplyAssistantSteered marks the steers a turn read (evt.assistant.steered, API 1.59): read, at now (they show where
// they were read), each sent. An unknown thread, another owner's or a steer not waiting is skipped.
func (p *Projector) ApplyAssistantSteered(ctx context.Context, ownerID string, read message.AssistantSteered) error {
	return common.System(ctx, p.pool, func(tx pgx.Tx) error {
		t, err := lockThread(ctx, tx, read.ThreadID)
		if errors.Is(err, errNotFound) || (err == nil && t.OwnerID != ownerID) {
			return nil
		} else if err != nil {
			return err
		}
		for _, id := range read.SteerIDs {
			entry, err := one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET steer = 'read', at = clock_timestamp()
				WHERE thread_id = $1 AND key = $2 AND steer = 'waiting' RETURNING `+entryCols, t.ID, "message:"+id)
			if errors.Is(err, errNotFound) {
				continue
			} else if err == nil {
				err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
			}
			if err != nil {
				return err
			}
		}
		return nil
	})
}

// ------------------------------------------------------------------ memory (pipelines.assistant.memory)

// AssistantMemoryAsk asks pipelines about the assistant's memory; an error is no answer.
type AssistantMemoryAsk func(ctx context.Context, req message.AssistantMemoryRequest) (message.AssistantMemoryReply, error)

// SetAssistantMemory sets how the service reaches the assistant's memory; without one the Memory list answers 503.
func (s *Service) SetAssistantMemory(fn AssistantMemoryAsk) { s.assistantMemory = fn }

// AssistantMemoryItem is the HTTP AssistantMemoryItem: the chat that saved it by title, or null.
type AssistantMemoryItem struct {
	ID        string         `json:"id"`
	Kind      string         `json:"kind"`
	Text      string         `json:"text"`
	Thread    map[string]any `json:"thread"`
	CreatedAt string         `json:"created_at"`
	UpdatedAt string         `json:"updated_at"`
	// Shots is a film's shot list (API 1.69): a Projects item save_shots wrote.
	Shots json.RawMessage `json:"shots,omitempty"`
}

// AssistantMemoryList is GET /assistant/memory.
type AssistantMemoryList struct {
	Items  []AssistantMemoryItem `json:"items"`
	Counts map[string]int        `json:"counts"`
}

var memoryKinds = []string{"preference", "project", "worked", "summary"}

// askAssistantMemory sends req in the caller's namespace: no answer or internal is 503, not_found 404, invalid 422.
func (s *Service) askAssistantMemory(ctx context.Context, caller common.Caller, req message.AssistantMemoryRequest) (message.AssistantMemoryReply, error) {
	req.OwnerID = caller.ID
	unavailable := network.NewServiceUnavailableError("the pipeline service did not answer; try again", nil)
	if s.assistantMemory == nil {
		return message.AssistantMemoryReply{}, unavailable
	}
	reply, err := s.assistantMemory(ctx, req)
	switch {
	case err != nil || reply.Code == "internal":
		return reply, unavailable
	case reply.Code == "not_found":
		return reply, errNotFound
	case reply.Code != "":
		return reply, network.NewUnprocessableError(cmp.Or(reply.Error, "invalid"), nil)
	}
	return reply, nil
}

// memoryItems names each item's chat (the caller's threads; a deleted one is null).
func (s *Service) memoryItems(ctx context.Context, caller common.Caller, items []message.AssistantMemoryItem) ([]AssistantMemoryItem, error) {
	ids := []string{}
	for _, it := range items {
		if it.ThreadID != nil && utility.IsUUID(*it.ThreadID) {
			ids = append(ids, *it.ThreadID)
		}
	}
	titles := map[string]string{}
	if len(ids) > 0 {
		err := s.tx(ctx, caller, func(tx pgx.Tx) error {
			rows, err := collect[struct{ ID, Title string }](ctx, tx, `SELECT id::text, title FROM assistant_threads
				WHERE id = ANY($1::uuid[])`, ids)
			for _, r := range rows {
				titles[r.ID] = r.Title
			}
			return err
		})
		if err != nil {
			return nil, err
		}
	}
	out := []AssistantMemoryItem{}
	for _, it := range items {
		item := AssistantMemoryItem{ID: it.ID, Kind: it.Kind, Text: it.Text, CreatedAt: it.CreatedAt, UpdatedAt: it.UpdatedAt, Shots: it.Shots}
		if title, ok := titles[deref(it.ThreadID)]; ok {
			item.Thread = map[string]any{"id": *it.ThreadID, "title": title}
		}
		out = append(out, item)
	}
	return out, nil
}

// ListAssistantMemory is GET /assistant/memory?kind=.
func (s *Service) ListAssistantMemory(ctx context.Context, caller common.Caller, kind string) (AssistantMemoryList, error) {
	if kind != "" && !slices.Contains(memoryKinds, kind) {
		return AssistantMemoryList{}, network.NewUnprocessableError("kind must be preference, project, worked or summary", nil)
	}
	reply, err := s.askAssistantMemory(ctx, caller, message.AssistantMemoryRequest{Op: "list", Kind: kind})
	if err != nil {
		return AssistantMemoryList{}, err
	}
	out := AssistantMemoryList{Counts: map[string]int{}}
	for _, k := range memoryKinds {
		out.Counts[k] = reply.Counts[k]
	}
	out.Items, err = s.memoryItems(ctx, caller, reply.Items)
	return out, err
}

// ClearAssistantMemory is DELETE /assistant/memory (Clear all).
func (s *Service) ClearAssistantMemory(ctx context.Context, caller common.Caller) error {
	_, err := s.askAssistantMemory(ctx, caller, message.AssistantMemoryRequest{Op: "clear"})
	return err
}

// AssistantMemoryPatch is PATCH /assistant/memory/{id}'s body.
type AssistantMemoryPatch struct {
	Text string `json:"text"`
}

// Validate trims text.
func (b *AssistantMemoryPatch) Validate() string {
	if b.Text = strings.TrimSpace(b.Text); b.Text == "" || utf8.RuneCountInString(b.Text) > 500 {
		return "text must be 1-500 characters"
	}
	return ""
}

// EditAssistantMemory is PATCH /assistant/memory/{id}.
func (s *Service) EditAssistantMemory(ctx context.Context, caller common.Caller, id string, body *AssistantMemoryPatch) (AssistantMemoryItem, error) {
	if !utility.IsUUID(id) {
		return AssistantMemoryItem{}, errNotFound
	}
	reply, err := s.askAssistantMemory(ctx, caller, message.AssistantMemoryRequest{Op: "edit", ItemID: id, Text: body.Text})
	if err != nil {
		return AssistantMemoryItem{}, err
	} else if reply.Item == nil {
		return AssistantMemoryItem{}, network.NewServiceUnavailableError("the pipeline service did not answer; try again", nil)
	}
	items, err := s.memoryItems(ctx, caller, []message.AssistantMemoryItem{*reply.Item})
	if err != nil {
		return AssistantMemoryItem{}, err
	}
	return items[0], nil
}

// DeleteAssistantMemory is DELETE /assistant/memory/{id}.
func (s *Service) DeleteAssistantMemory(ctx context.Context, caller common.Caller, id string) error {
	if !utility.IsUUID(id) {
		return errNotFound
	}
	_, err := s.askAssistantMemory(ctx, caller, message.AssistantMemoryRequest{Op: "delete", ItemID: id})
	return err
}

// ------------------------------------------------------------------ cache (pipelines.assistant.cache, API 1.66)

// AssistantCacheAsk asks pipelines for the prompt cache hits per provider and model; an error is no answer.
type AssistantCacheAsk func(ctx context.Context, req message.AssistantCacheRequest) (message.AssistantCacheReply, error)

// SetAssistantCache sets how the service reaches the hit rate; without one GET /admin/assistant/cache answers 503.
func (s *Service) SetAssistantCache(fn AssistantCacheAsk) { s.assistantCache = fn }

// cacheDays is the window GET /admin/assistant/cache counts.
const cacheDays = 30

// AssistantCacheModel is one provider and model's hits and their rate (null with no prompt tokens).
type AssistantCacheModel struct {
	message.AssistantCacheModel
	HitRate *float64 `json:"hit_rate"`
}

// AssistantCacheStats is GET /admin/assistant/cache.
type AssistantCacheStats struct {
	Days   int                   `json:"days"`
	Models []AssistantCacheModel `json:"models"`
}

// GetAssistantCache is GET /admin/assistant/cache: the last 30 days' hit rate per provider and model.
func (s *Service) GetAssistantCache(ctx context.Context, caller common.Caller) (AssistantCacheStats, error) {
	if !caller.IsAdmin() {
		return AssistantCacheStats{}, errAdmin
	}
	unavailable := network.NewServiceUnavailableError("the pipeline service did not answer; try again", nil)
	if s.assistantCache == nil {
		return AssistantCacheStats{}, unavailable
	}
	reply, err := s.assistantCache(ctx, message.AssistantCacheRequest{Days: cacheDays})
	if err != nil || reply.Code != "" {
		return AssistantCacheStats{}, unavailable
	}
	out := AssistantCacheStats{Days: cacheDays, Models: []AssistantCacheModel{}}
	for _, m := range reply.Models {
		row := AssistantCacheModel{AssistantCacheModel: m}
		if m.PromptTokens > 0 {
			rate := min(float64(m.HitTokens)/float64(m.PromptTokens), 1)
			row.HitRate = &rate
		}
		out.Models = append(out.Models, row)
	}
	return out, nil
}
