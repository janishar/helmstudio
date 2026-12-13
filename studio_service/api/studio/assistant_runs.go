package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/messaging"
)

// Assistant background runs (API 1.169, plan 80; contracts/README.md, Assistant: background runs): an await on a run
// answered still_running leaves the run watched (assistant_runs) with a `run` entry; its end turns the entry into the
// result card and, in Auto, starts a run_done turn.

// watch is a run an await moved to the background.
type watch struct {
	RunID, Title string
	Stopped      bool // the tab's Stop moved it (its result says so; the stop POST may land after it)
}

// runCard is AssistantRunCard.
type runCard struct {
	RunID    string   `json:"run_id"`
	State    string   `json:"state"`
	Title    string   `json:"title"`
	TakeIDs  []string `json:"take_ids"`
	TookS    *float64 `json:"took_s,omitempty"`
	Error    *string  `json:"error,omitempty"`
	Continue bool     `json:"continue"`
}

var errNothingToContinue = network.NewConflictError("nothing to continue", nil)

// backgroundRuns are the results' awaits on a run answered still_running: the caller's runs only.
func backgroundRuns(ctx context.Context, tx pgx.Tx, wait pending, results []AssistantResult) ([]watch, error) {
	out := []watch{}
	for _, raw := range wait.Actions {
		var a struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			Args struct {
				What  string `json:"what"`
				ID    string `json:"id"`
				Title string `json:"title"`
			} `json:"args"`
		}
		var stopped bool
		if json.Unmarshal(raw, &a) != nil || a.Name != "await" || a.Args.What != "run" || !utility.IsUUID(a.Args.ID) ||
			!slices.ContainsFunc(results, func(r AssistantResult) bool {
				var res struct {
					Stopped bool `json:"stopped"`
				}
				if r.ID != a.ID || r.Status != "still_running" {
					return false
				}
				stopped = json.Unmarshal(r.Result, &res) == nil && res.Stopped
				return true
			}) {
			continue
		}
		var title string
		err := tx.QueryRow(ctx, `SELECT coalesce(workflow_title, workflow_id) FROM runs WHERE id = $1`, a.Args.ID).Scan(&title)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		} else if err != nil {
			return nil, err
		}
		out = append(out, watch{RunID: a.Args.ID, Title: cutRunes(cmp.Or(a.Args.Title, title), 60), Stopped: stopped})
	}
	return out, nil
}

// watchRuns starts watching runs (once per chat and run), each with its running entry; next is the turn command a
// run_done turn is made from. A run that ended meanwhile ends its watch at once.
func watchRuns(ctx context.Context, tx pgx.Tx, t threadRow, ws []watch, next message.AssistantTurn) error {
	if len(ws) == 0 {
		return nil
	}
	var stopped bool
	if err := tx.QueryRow(ctx, `SELECT coalesce(stopped_turn = $2, false) FROM assistant_threads WHERE id = $1`, t.ID,
		t.Turn).Scan(&stopped); err != nil {
		return err
	}
	for _, w := range ws {
		// already watched: skipped before the run's lock (the projector ending it would wait on this chat's lock)
		var watched bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM assistant_runs WHERE thread_id = $1 AND run_id = $2)`, t.ID,
			w.RunID).Scan(&watched); err != nil {
			return err
		} else if watched {
			continue
		}
		// FOR SHARE waits for a projector ending the run right now, so its status is never older than the watch
		run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1 FOR SHARE`, w.RunID)
		if err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO assistant_runs (thread_id, owner_id, run_id, title, stopped, next)
			VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, t.ID, t.OwnerID, w.RunID, w.Title, stopped || w.Stopped, toJSON(next))
		if err != nil {
			return err
		} else if tag.RowsAffected() == 0 {
			continue
		}
		card := runCard{RunID: w.RunID, State: "running", Title: w.Title, TakeIDs: []string{}}
		entry, err := one[AssistantEntry](ctx, tx, `INSERT INTO assistant_entries (id, thread_id, owner_id, key, turn, kind, run)
			VALUES ($1, $2, $3, $4, $5, 'run', $6) ON CONFLICT (thread_id, key) DO UPDATE SET run = excluded.run, at = clock_timestamp()
			RETURNING `+entryCols, utility.NewID(), t.ID, t.OwnerID, "run:"+w.RunID, t.Turn, toJSON(card))
		if err == nil {
			err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
		}
		if err != nil {
			return err
		}
		if run.Status == "succeeded" || run.Status == "failed" || run.Status == "cancelled" {
			if err := endWatches(ctx, tx, run); err != nil {
				return err
			}
		}
	}
	return nil
}

// endWatches is called in the transaction that made run terminal: each chat watching it gets its result card (the
// entry moves to now), its running count, and in Auto a run_done turn when it is idle.
func endWatches(ctx context.Context, tx pgx.Tx, run model.Run) error {
	state := map[string]string{"succeeded": "done", "failed": "failed", "cancelled": "cancelled"}[run.Status]
	if state == "" {
		return nil
	}
	rows, _ := tx.Query(ctx, `UPDATE assistant_runs SET state = $2, ended_at = clock_timestamp() WHERE run_id = $1
		AND state = 'running' RETURNING thread_id::text, owner_id::text, title`, run.ID, state)
	type ended struct{ ThreadID, OwnerID, Title string }
	watched, err := pgx.CollectRows(rows, pgx.RowToStructByPos[ended])
	if err != nil || len(watched) == 0 {
		return err
	}
	takeIDs := []string{}
	if state == "done" {
		rows, _ := tx.Query(ctx, `SELECT take_id::text FROM run_outputs WHERE run_id = $1 AND take_id IS NOT NULL ORDER BY idx`, run.ID)
		if takeIDs, err = pgx.CollectRows(rows, pgx.RowTo[string]); err != nil {
			return err
		}
		takeIDs = append([]string{}, takeIDs[:min(len(takeIDs), 16)]...)
	}
	took := time.Since(run.CreatedAt).Seconds()
	if run.FinishedAt != nil {
		took = run.FinishedAt.Sub(run.CreatedAt).Seconds()
	}
	took = float64(int(max(took, 0)))
	var failure *string
	if state == "failed" && run.Error != nil {
		failure = new(string)
		*failure = cutRunes(*run.Error, 500)
	}
	for _, w := range watched {
		card := runCard{RunID: run.ID, State: state, Title: w.Title, TakeIDs: takeIDs, TookS: &took, Error: failure, Continue: true}
		entry, err := one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET run = $3, at = clock_timestamp()
			WHERE thread_id = $1 AND key = $2 RETURNING `+entryCols, w.ThreadID, "run:"+run.ID, toJSON(card))
		if err == nil {
			err = putAssistantEvent(ctx, tx, w.ThreadID, w.OwnerID, map[string]any{"type": "entry", "entry": entry})
		}
		if err == nil {
			err = autoRunDone(ctx, tx, w.ThreadID)
		}
		if err == nil {
			_, err = threadEvent(ctx, tx, w.ThreadID)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// autoRunDone starts a run_done turn for the chat's ended runs not yet read, never a stopped wait's: only in Auto and
// only while the chat is idle (a busy chat starts it when its turn ends).
func autoRunDone(ctx context.Context, tx pgx.Tx, threadID string) error {
	t, err := lockThread(ctx, tx, threadID)
	if err != nil || t.State != "idle" || !t.Auto {
		return err
	}
	_, err = startRunDone(ctx, tx, t, "", true)
	return err
}

// continueRun is a run card's Continue: a run_done turn with every ended run not yet read.
func continueRun(ctx context.Context, tx pgx.Tx, t threadRow, runID, clientID string, out *AssistantAccepted) error {
	var state string
	var read bool
	err := tx.QueryRow(ctx, `SELECT state, read FROM assistant_runs WHERE thread_id = $1 AND run_id = $2`, t.ID, runID).Scan(&state, &read)
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	} else if err == nil && (state == "running" || read) {
		return errNothingToContinue
	} else if err != nil {
		return err
	} else if t.State != "idle" {
		return network.NewConflictError("the chat is busy", nil)
	}
	if started, err := startRunDone(ctx, tx, t, clientID, false); err != nil {
		return err
	} else if !started {
		return errNothingToContinue
	}
	t, err = one[threadRow](ctx, tx, `SELECT `+threadCols+` FROM assistant_threads WHERE id = $1`, t.ID)
	out.Thread = t.dto()
	return err
}

// startRunDone starts the run_done turn from the newest run's kept command: false when no run waits to be read.
func startRunDone(ctx context.Context, tx pgx.Tx, t threadRow, clientID string, auto bool) (bool, error) {
	runs, next, err := takeRuns(ctx, tx, t, auto)
	if err != nil || len(runs) == 0 {
		return false, err
	}
	var data message.AssistantTurn
	if err := json.Unmarshal(next, &data); err != nil {
		return false, err
	}
	data.ThreadID, data.Turn = t.ID, t.Turn+1
	data.Settings.Auto = t.Auto
	data.Input = map[string]any{"kind": "run_done", "runs": runs}
	if clientID != "" {
		data.ClientID = clientID
	}
	if _, err := tx.Exec(ctx, `UPDATE assistant_threads SET turn = $2, state = 'working', client_id = $3, pending = NULL,
		caps = '{"model_calls": 0, "tool_calls": 0, "memory_writes": 0}', updated_at = clock_timestamp() WHERE id = $1`,
		t.ID, data.Turn, data.ClientID); err != nil {
		return false, err
	}
	if err := messaging.Enqueue(ctx, tx, messaging.Command{JobID: t.ID, OwnerID: t.OwnerID, MsgID: fmt.Sprintf("%s:%d", t.ID, data.Turn),
		Data: data}); err != nil {
		return false, err
	}
	_, err = threadEvent(ctx, tx, t.ID)
	return err == nil, err
}

// takeRuns marks the chat's ended runs not yet read as read (without the stopped ones when auto), their cards lose
// Continue; the runs as cmd.assistant.turn has them, oldest end first, and the newest one's kept command.
func takeRuns(ctx context.Context, tx pgx.Tx, t threadRow, auto bool) ([]map[string]any, json.RawMessage, error) {
	type row struct {
		RunID string
		Next  json.RawMessage
	}
	// the oldest 16 a turn; the rest wait for the next one
	rows, _ := tx.Query(ctx, `WITH r AS (UPDATE assistant_runs SET read = true WHERE thread_id = $1 AND run_id IN (
		SELECT run_id FROM assistant_runs WHERE thread_id = $1 AND state <> 'running' AND NOT read AND NOT ($2 AND stopped)
		ORDER BY ended_at, run_id LIMIT 16) RETURNING run_id, next, ended_at) SELECT run_id::text, next FROM r ORDER BY ended_at, run_id`,
		t.ID, auto)
	got, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil || len(got) == 0 {
		return nil, nil, err
	}
	runs := []map[string]any{}
	for _, r := range got {
		entry, err := one[AssistantEntry](ctx, tx, `UPDATE assistant_entries SET run = jsonb_set(run, '{continue}', 'false')
			WHERE thread_id = $1 AND key = $2 RETURNING `+entryCols, t.ID, "run:"+r.RunID)
		if err == nil {
			err = putAssistantEvent(ctx, tx, t.ID, t.OwnerID, map[string]any{"type": "entry", "entry": entry})
		}
		if err != nil {
			return nil, nil, err
		}
		var card runCard
		if err := json.Unmarshal(entry.Run, &card); err != nil {
			return nil, nil, err
		}
		ran := map[string]any{"run_id": card.RunID, "title": card.Title, "take_ids": card.TakeIDs,
			"status": map[string]string{"done": "succeeded", "failed": "failed", "cancelled": "cancelled"}[card.State]}
		if card.Error != nil {
			ran["error"] = *card.Error
		}
		runs = append(runs, ran)
	}
	return runs, got[len(got)-1].Next, nil
}
