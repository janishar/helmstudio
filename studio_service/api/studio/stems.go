package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/utility"
	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Split stems (API 1.149, contracts/README.md "Stems"; plan 64 phase 6): an audio take split into stems by one run of
// the split workflow of the model asked; the projector files each output under the take (gallery.Record, AudioInfo
// stem and stem_of).

// splitModels: a model's workflows in order of preference (the stems pack's, then the fake) and its name in words.
var splitModels = map[string]struct {
	workflows []string
	title     string
}{
	"htdemucs":       {[]string{"split", "echo-split"}, "htdemucs"},
	"bs-roformer-sw": {[]string{"split-6", "echo-split-6"}, "BS-Roformer-SW"},
}

const splitMaxS = 600.0

const noSplitter = "Can't split: no runner that can split is on; start the Mac's runner and ask again."

// splitPick is the first published split workflow of model that can run now (and its split node), else why in words.
// As Upscale, the first one published is the splitter: never a fall-through to the fake for a real take.
func (s *Service) splitPick(name string) (registry.Workflow, string, string) {
	m := splitModels[name]
	templates, now := s.registry.Workflows(), time.Now()
	for _, id := range m.workflows {
		i := slices.IndexFunc(templates, func(w registry.Workflow) bool { return w.ID == id })
		if i < 0 {
			continue
		}
		w := templates[i]
		node := revoiceNode(w, []string{"/split"})
		if node == "" {
			continue
		}
		graph := map[string]registry.Node{}
		for nid, n := range w.Nodes {
			n.Params = merged(w.NodeSchemas[n.Kind], n.Params)
			graph[nid] = n
		}
		nodes, _ := json.Marshal(graph)
		_, _, reason := eligible(s.registry, s.registry.Hosts(), model.Run{WorkflowID: w.ID, Env: w.Env, Nodes: nodes}, now)
		switch {
		case reason == "":
			return w, node, ""
		case strings.HasPrefix(reason, "no live host for env") && !strings.Contains(reason, " has "):
			return registry.Workflow{}, "", noSplitter
		case strings.Contains(reason, " has model "):
			return registry.Workflow{}, "", "Can't split: " + m.title + " is not on this Mac; download it in Models and ask again."
		}
		return registry.Workflow{}, "", "Can't split now: " + reason + "."
	}
	return registry.Workflow{}, "", noSplitter
}

// SplitStems is POST /takes/{id}/stems: one run of the model's split workflow on the take, in its session.
func (s *Service) SplitStems(ctx context.Context, caller common.Caller, takeID string, body *dto.StemSplit) (dto.Run, error) {
	var run dto.Run
	if !utility.IsUUID(takeID) {
		return run, errNotFound
	}
	name := cmp.Or(deref(body.Model), "htdemucs")
	if _, ok := splitModels[name]; !ok {
		return run, network.NewUnprocessableError("model: htdemucs or bs-roformer-sw", nil)
	}
	if !s.registry.Ready() {
		return run, network.NewServiceUnavailableError("studio is starting; try again", nil)
	}
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		var kind string
		var session, stem *string
		var seconds float64
		err := tx.QueryRow(ctx, `SELECT kind, session_id::text, coalesce((audio->>'duration_s')::float8, 0), audio->>'stem'
			FROM takes WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL AND ready`, takeID, caller.ID).
			Scan(&kind, &session, &seconds, &stem)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return errNotFound
		case err != nil:
			return err
		case kind != "audio":
			return network.NewUnprocessableError("Not audio", nil)
		case seconds > splitMaxS:
			return network.NewUnprocessableError("Over 600 s", nil)
		case stem != nil:
			return network.NewUnprocessableError("Already a stem", nil)
		}
		workflow, node, why := s.splitPick(name)
		if why != "" {
			return network.NewConflictError(why, nil)
		}
		sid, err := splitSession(ctx, tx, caller.ID, session)
		if err != nil {
			return err
		}
		run, err = s.createRun(ctx, tx, caller, sid, &dto.RunRequest{WorkflowID: workflow.ID,
			Inputs: jsonInputs(map[string]any{node + ".source": map[string]any{"take_id": takeID}})})
		return err
	})
	if err != nil {
		return run, err
	}
	return run, s.placeQueued(ctx, &run)
}

// splitSession is the take's session, else the caller's newest.
func splitSession(ctx context.Context, tx pgx.Tx, ownerID string, sessionID *string) (string, error) {
	if sessionID != nil {
		return *sessionID, nil
	}
	var id string
	err := tx.QueryRow(ctx, `SELECT id::text FROM sessions WHERE owner_id = $1 ORDER BY updated_at DESC LIMIT 1`, ownerID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", network.NewConflictError("open Create once first: Split needs a session", nil)
	}
	return id, err
}

// splitStemsTool is the Assistant's split_stems: no card (seconds to minutes of GPU, nothing lost); it answers the
// run, which the Assistant awaits.
func (s *Service) splitStemsTool(ctx context.Context, caller common.Caller, raw json.RawMessage) message.ToolsReply {
	var args struct {
		TakeID string  `json:"take_id"`
		Model  *string `json:"model"`
	}
	if err := strictArgs(raw, &args); err != nil {
		return toolErr("invalid", "args: %v", err)
	} else if !utility.IsUUID(args.TakeID) {
		return toolErr("invalid", "args: take_id must be a uuid")
	}
	run, err := s.SplitStems(ctx, caller, args.TakeID, &dto.StemSplit{Model: args.Model})
	if err != nil {
		return apiRefused(err, "split_stems")
	}
	return message.ToolsReply{Result: run}
}

// fileStem keeps an output's audio.stem only on a split workflow's output with a stem part and a source take, setting
// stem_of to that take (the run's first parent); any other's stem (and any stem_of sent) is dropped. True: kept.
func fileStem(workflowID string, a *gallerydto.AudioInfo, lineage []string) bool {
	if a == nil {
		return false
	}
	a.StemOf = nil
	if a.Stem == nil || !slices.Contains(gallery.SplitWorkflows, workflowID) || !slices.Contains(mixer.Stems, *a.Stem) ||
		len(lineage) == 0 {
		a.Stem = nil
		return false
	}
	a.StemOf = &lineage[0]
	return true
}
