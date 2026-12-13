package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/studio_service/api/gallery"
	gallerydto "github.com/helmstudio/studio_service/api/gallery/dto"
	"github.com/helmstudio/studio_service/api/studio/model"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// isVersion is whether a run's takes are versions of their first parent, to join its stack (API 1.126, plan 49 "Calls
// made"): versionRule, with the run's Magic row read.
func isVersion(ctx context.Context, tx pgx.Tx, workflows *registry.Registry, run model.Run, lineage []string) (bool, error) {
	if len(lineage) == 0 {
		return false, nil
	}
	var asset *string
	err := tx.QueryRow(ctx, `SELECT asset FROM magic_runs WHERE run_id = $1 AND owner_id = $2`, run.ID, run.OwnerID).Scan(&asset)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	return versionRule(workflows, run, lineage, err == nil, asset != nil), nil
}

// versionRule: Upscale and Revoice; on a Magic board only Make views (an asset's run); elsewhere a workflow offered as
// a take's action (Edit, Repaint, Extend, Retake a section…) given that take directly, not by a mention. A reference
// (an element, a board frame's asset sheet, a style picture, a voice's clip) never stacks a take under it.
func versionRule(workflows *registry.Registry, run model.Run, lineage []string, magic, asset bool) bool {
	switch {
	case len(lineage) == 0:
		return false
	case slices.Contains(gallery.UpscaleWorkflows, run.WorkflowID) || slices.Contains(gallery.RevoiceWorkflows, run.WorkflowID) ||
		run.WorkflowID == yue2Score: // API 1.162: a score render is a version of its source
		return true
	case run.WorkflowID == aceMusicScore || run.WorkflowID == aceMusicRetake: // API 1.170: a new take beside its source
		return false
	case magic:
		return asset
	case workflows == nil:
		return false
	}
	workflow, found := workflows.Workflow(run.WorkflowID)
	direct := parents(run.Nodes, workflows.Schemas())
	return found && workflow.Action != "" && len(direct) > 0 && direct[0] == lineage[0]
}

// madeWith snapshots what made an output of run (Take.made_with): the workflow (a user workflow's title and version as
// the run stored them), every settable param of every node of the graph the run was sent with (resolved again from
// the registry for a run stored before it kept its graph; a wired param is not settable) with seed in place of a
// random seed, the bypass switches the run asked for, the prompt node's text as typed and the <family>/model node, and
// what the mention and look expansion did (typed, elements, looks). A param the run set to "auto" holds the value the
// runner chose (resolved, "<node>.<param>" → value) with typed keeping "auto". With no graph it keeps the inputs as
// requested.
func madeWith(workflows *registry.Registry, run model.Run, seed *int64, resolved map[string]int64) gallerydto.MadeWith {
	inputs := map[string]any{}
	_ = json.Unmarshal(run.Inputs, &inputs)
	out := gallerydto.MadeWith{WorkflowID: run.WorkflowID, WorkflowTitle: run.WorkflowID, Inputs: inputs, Seed: seed,
		WorkflowVersion: run.WorkflowVersion, Host: run.Host}
	if text, ok := inputs["prompt.text"].(string); ok {
		out.Prompt = &text
	}
	var workflow registry.Workflow
	found := false
	if workflows != nil {
		workflow, found = workflows.Workflow(run.WorkflowID)
	}
	if found {
		out.WorkflowTitle = workflow.Title
	}
	if run.WorkflowTitle != nil {
		out.WorkflowTitle = *run.WorkflowTitle
	}
	schemas := workflow.NodeSchemas
	if !found && workflows != nil {
		schemas = workflows.Schemas()
	}
	nodes := map[string]registry.Node{}
	_ = json.Unmarshal(run.Nodes, &nodes)
	if len(nodes) == 0 && found {
		nodes, _ = resolve(workflow, inputs) // nil when the workflow changed since
	}
	if len(nodes) == 0 {
		return out
	}
	var exp expansion // the prompt as typed, the elements it mentioned
	_ = json.Unmarshal(run.Mentions, &exp)
	out.Typed, out.Elements, out.Looks, out.Voices = exp.Typed, exp.Elements, exp.Looks, exp.Voices
	for _, u := range runUsed(run.Loras) {
		out.Loras = append(out.Loras, gallerydto.MadeWithLora{Node: u.Node, ID: u.ID, Source: u.Source, Name: u.Name,
			Strength: u.Strength, Mode: u.Mode, SHA256: u.SHA256})
	}
	out.Inputs, out.Prompt = map[string]any{}, nil
	for key, value := range inputs {
		if strings.HasSuffix(key, ".bypass") {
			out.Inputs[key] = value
		}
	}
	prompted := false
	for _, id := range slices.Sorted(maps.Keys(nodes)) { // the first prompt and model node by id: stable made_with
		node := nodes[id]
		for name, value := range node.Params {
			if _, wired := node.In[name]; wired {
				continue
			}
			if seed != nil && isSeed(schemas, node.Kind, name) && randomSeed(value) {
				value = *seed
			}
			if chosen, ok := resolved[id+"."+name]; ok && chosen >= 1 && value == "auto" {
				value = chosen
				out.Typed = setKey(out.Typed, id+"."+name, "auto")
			}
			out.Inputs[id+"."+name] = value
		}
		switch {
		case node.Kind == "prompt" && !prompted:
			prompted = true
			value, typed := exp.Typed[id+".text"]
			if !typed {
				value = node.Params["text"]
			}
			if text, ok := value.(string); ok {
				out.Prompt = &text
			}
		case strings.HasSuffix(node.Kind, "/model") && out.Model == nil:
			out.Model = &gallerydto.Model{Variant: stringParam(node.Params["variant"]), Precision: stringParam(node.Params["precision"])}
			if workflows != nil && run.Host != nil {
				if model, ok := workflows.Model(*run.Host+"."+run.Env, strings.TrimSuffix(node.Kind, "/model")); ok {
					out.Model.ID = &model.ID
				}
			}
		}
	}
	var std map[string]string
	if found && workflow.Standard != nil {
		std = workflow.Standard.Fields
	}
	out.Sent = sentOf(nodes, schemas, std, exp.Cells)
	return out
}

// sentOf is made_with.sent (API 1.127, plan 54): every {take_id} value of nodes in the order sent (node id, its params
// in the schema's order, row, field), each with the tag the prompt names it by: a rows param's mention for its row, a
// standard first or last frame (or a node so named) First / Last, a timed row "At 1.5 s", else the param's label or
// name; its crop, and cells' name for its path.
func sentOf(nodes map[string]registry.Node, schemas map[string]registry.NodeSchema, std, cells map[string]string) []gallerydto.MadeWithSent {
	var out []gallerydto.MadeWithSent
	add := func(path string, ref map[string]any, tag string) {
		id, ok := ref["take_id"].(string)
		if !ok {
			return
		}
		s := gallerydto.MadeWithSent{Path: path, TakeID: id, Tag: tag, Cell: cells[path]}
		s.Crop, _ = ref["crop"].(map[string]any)
		out = append(out, s)
	}
	end := map[string]string{}
	for field, path := range std {
		if field == "first" || field == "last" {
			end[path] = strings.ToUpper(field[:1]) + field[1:]
		}
	}
	for _, id := range slices.Sorted(maps.Keys(nodes)) {
		node := nodes[id]
		for _, p := range schemas[node.Kind].Params {
			if _, wired := node.In[p.Name]; wired {
				continue
			}
			key := id + "." + p.Name
			name := cmp.Or(p.Label, p.Name)
			if e := cmp.Or(end[key], map[string]string{"first": "First", "last": "Last"}[id]); e != "" {
				name = e
			}
			switch v := node.Params[p.Name].(type) {
			case map[string]any:
				add(key, v, name)
			case []any:
				at := rowField(p, "seconds")
				for i, item := range v {
					row, _ := item.(map[string]any)
					tag := name + " " + strconv.Itoa(i+1)
					if s, ok := number(row[at]); at != "" && ok {
						tag = "At " + secondsWords(s)
					} else if p.Mention != "" {
						tag = strings.ReplaceAll(p.Mention, "{n}", strconv.Itoa(i+1))
					}
					for _, field := range slices.Sorted(maps.Keys(row)) {
						if ref, ok := row[field].(map[string]any); ok {
							add(fmt.Sprintf("%s[%d].%s", key, i+1, field), ref, tag)
						}
					}
				}
			}
		}
	}
	return out
}

// withPipeline adds made_with.pipeline to a pipeline batch run's take: the batch's pipeline as snapshot, and the step
// node and visit its idempotency key names.
func withPipeline(ctx context.Context, tx pgx.Tx, run model.Run, made gallerydto.MadeWith) (gallerydto.MadeWith, error) {
	if run.BatchID == nil || run.BatchRow == nil || run.Key == nil {
		return made, nil
	}
	key, ok := parsePipelineKey(*run.Key)
	ok = ok && key.Turn < 0
	var pipeline gallerydto.MadeWithPipeline
	// a sequence's Re-render (API 1.17) has no pipeline: its snapshot's id is the timeline's
	err := tx.QueryRow(ctx, `SELECT coalesce(pipeline_id, timeline_id)::text, pipeline_title, pipeline_version FROM batches
		WHERE id = $1 AND (pipeline_id IS NOT NULL OR timeline_id IS NOT NULL)`, *run.BatchID).Scan(&pipeline.ID, &pipeline.Title, &pipeline.Version)
	if errors.Is(err, pgx.ErrNoRows) || !ok {
		return made, nil
	} else if err != nil {
		return made, err
	}
	pipeline.Node, pipeline.Attempt, pipeline.Row = key.Step, key.Visit+1, *run.BatchRow
	made.Pipeline = &pipeline
	return made, nil
}

// isSeed reports whether param name of a node of kind is a seed: its schema says so, or, without a schema, it is
// named seed.
func isSeed(schemas map[string]registry.NodeSchema, kind, name string) bool {
	schema, ok := schemas[kind]
	if !ok {
		return name == "seed"
	}
	params := schema.Params
	index := slices.IndexFunc(params, func(param registry.Param) bool { return param.Name == name })
	return index >= 0 && params[index].Type == "seed"
}

// randomSeed reports whether a seed value asks the runner for a random one: null or -1.
func randomSeed(value any) bool {
	switch number := value.(type) {
	case nil:
		return true
	case int64:
		return number == -1
	case float64:
		return number == -1
	}
	return false
}

// stringParam is a string param, or nil.
func stringParam(value any) *string {
	if s, ok := value.(string); ok {
		return &s
	}
	return nil
}

// Backfill makes a take of every run output stored before the gallery (run_outputs.take_id is null), as System, and
// returns how many it made, each dated when its run finished (gallery order). Idempotent: an output that already has a take keeps it.
func (p *Projector) Backfill(ctx context.Context) (int, error) {
	made := 0
	err := common.System(ctx, p.pool, func(tx pgx.Tx) error {
		rows, _ := tx.Query(ctx, `SELECT `+model.OutputCols+`, o.bytes FROM run_outputs o JOIN runs r ON r.id = o.run_id
			WHERE o.take_id IS NULL ORDER BY r.created_at, r.id, o.idx`)
		outputs, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (struct {
			model.Output
			Bytes int64
		}, error) {
			var o struct {
				model.Output
				Bytes int64
			}
			err := row.Scan(&o.RunID, &o.Index, &o.Key, &o.Kind, &o.Width, &o.Height, &o.Seed, &o.TakeID, &o.Video, &o.Audio, &o.Thumb, &o.Bytes)
			return o, err
		})
		if err != nil {
			return err
		}
		for _, o := range outputs {
			run, err := one[model.Run](ctx, tx, `SELECT `+model.RunCols+` FROM runs WHERE id = $1`, o.RunID)
			if err != nil {
				return err
			}
			with, err := withPipeline(ctx, tx, run, madeWith(p.Workflows, run, o.Seed, resolvedParams(run.Resolved)))
			if err != nil {
				return err
			}
			lineage := runParents(run.Nodes, run.Mentions, p.Workflows.Schemas())
			version, err := isVersion(ctx, tx, p.Workflows, run, lineage)
			if err != nil {
				return err
			}
			takeID, err := gallery.Record(ctx, tx, gallery.Output{OwnerID: run.OwnerID, SessionID: run.SessionID, RunID: run.ID,
				Index: o.Index, Key: o.Key, Kind: o.Kind, Width: o.Width, Height: o.Height, Bytes: o.Bytes,
				MadeWith: with, CreatedAt: cmp.Or(run.FinishedAt, &run.CreatedAt),
				BatchID: run.BatchID, Parents: lineage, Version: version})
			if err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE run_outputs SET take_id = $3 WHERE run_id = $1 AND idx = $2`, o.RunID, o.Index, takeID); err != nil {
				return err
			}
			made++
		}
		return nil
	})
	return made, err
}
