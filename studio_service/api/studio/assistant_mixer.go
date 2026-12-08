package studio

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// The Assistant's Mixer tools (API 1.148, contracts/README.md "Mixer"; plan 64 phase 2): each one or more of the mix
// routes, asked in process as the thread's owner via assistant. A card tool (edit_mix and restore_mix: card mix_edit;
// delete_mix: card delete) asked without `confirmed` answers its preview and does nothing else; the user's Yes asks
// again with `confirmed` under the same call id (magicConfirmed).

// isMixTool is a tool of the mix routes.
func isMixTool(name string) bool {
	return slices.ContainsFunc(toolCatalog()[name].Routes, func(r string) bool { return strings.Contains(r, "/v1/studio/mixer/") })
}

// mixArgs are every Mixer tool's args (tools/catalog.json input); each takes only its own.
type mixArgs struct {
	MixID        string          `json:"mix_id"`
	BaseRevision int             `json:"base_revision"`
	Revision     int             `json:"revision"`
	To           int             `json:"to"`
	Ops          json.RawMessage `json:"ops"`
	Name         *string         `json:"name"`
	Takes        []string        `json:"takes"`
	Q            *string         `json:"q"`
	Before       *int            `json:"before"`
	Limit        *int            `json:"limit"`
	Mode         string          `json:"mode"` // API 1.149: render_mix
	LUFS         *float64        `json:"lufs"`
	Out          *string         `json:"out"` // helm mcp's own (a path there): ignored here
	At           float64         `json:"at"`  // mix_frame
}

// mixTool answers one Mixer tool call.
func (s *Service) mixTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	raw := req.Args
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	var top map[string]json.RawMessage
	var a mixArgs
	if err := json.Unmarshal(raw, &top); err != nil || top == nil || strictArgs(raw, &a) != nil {
		return toolErr("invalid", "args must be an object of the tool's input")
	}
	if refused := checkArgs(req.Tool, top); refused != nil {
		return *refused
	}
	if req.Tool != "list_mixes" && req.Tool != "create_mix" && !utility.IsUUID(a.MixID) {
		return toolErr("invalid", "args: mix_id is a mix's id (list_mixes)")
	}
	base := "/v1/studio/mixer/mixes/" + a.MixID
	call := s.magicCaller(ctx, caller)
	switch req.Tool {
	case "list_mixes":
		path := "/v1/studio/mixer/mixes"
		if a.Q != nil {
			path += "?q=" + url.QueryEscape(*a.Q)
		}
		var out json.RawMessage
		return orRefused(call(http.MethodGet, path, nil, &out), out)
	case "create_mix": // no card: nothing is lost or run
		body := map[string]any{}
		if a.Name != nil {
			body["name"] = *a.Name
		}
		if a.Takes != nil {
			body["takes"] = a.Takes
		}
		var mix dto.Mix
		return orRefused(call(http.MethodPost, "/v1/studio/mixer/mixes", body, &mix),
			map[string]any{"mix_id": mix.ID, "name": mix.Name, "revision": mix.Revision})
	case "show_mix":
		var mix json.RawMessage
		return orRefused(call(http.MethodGet, base, nil, &mix), map[string]any{"mix": mix})
	case "mix_revisions":
		limit := 10
		if a.Limit != nil {
			limit = *a.Limit
		}
		path := fmt.Sprintf("%s/revisions?limit=%d", base, limit)
		if a.Before != nil {
			path += fmt.Sprintf("&before=%d", *a.Before)
		}
		var out json.RawMessage
		return orRefused(call(http.MethodGet, path, nil, &out), out)
	case "try_mix_edit", "edit_mix":
		dry := req.Tool == "try_mix_edit" || !req.Confirmed
		var done dto.MixEditResult
		if refused := call(http.MethodPost, base+"/edits", map[string]any{"base_revision": a.BaseRevision, "ops": a.Ops,
			"dry_run": dry}, &done); refused != nil {
			return *refused
		}
		out := map[string]any{"revision": done.Revision, "diff": done.Diff, "warnings": done.Warnings, "summary": done.Summary}
		if req.Tool == "edit_mix" && dry { // the mix_edit card's preview: the change, named
			out["name"] = done.Mix.Name
			return message.ToolsReply{Preview: out}
		}
		return message.ToolsReply{Result: out}
	case "restore_mix":
		if !req.Confirmed {
			var revs dto.MixRevisionList
			if refused := call(http.MethodGet, fmt.Sprintf("%s/revisions?before=%d&limit=1", base, a.To+1), nil, &revs); refused != nil {
				return *refused
			}
			if len(revs.Revisions) == 0 || revs.Revisions[0].Revision != a.To {
				return toolErr("invalid", "revision %d is not kept", a.To)
			}
			return message.ToolsReply{Preview: map[string]any{"revision": a.Revision, "to": revs.Revisions[0]}}
		}
		var mix dto.Mix
		return orRefused(call(http.MethodPost, base+"/restore", map[string]any{"revision": a.Revision, "to": a.To}, &mix),
			map[string]any{"revision": mix.Revision})
	case "render_mix", "send_mix_to_timeline": // API 1.149: no card (ffmpeg only, nothing lost); absent revision: the current
		body := map[string]any{"revision": a.Revision, "mode": a.Mode}
		if req.Tool == "send_mix_to_timeline" {
			body["mode"] = "send"
			if a.Name != nil {
				body["name"] = *a.Name
			}
		} else if raw, ok := top["lufs"]; ok { // null: as mixed (alpha.13 row 7)
			body["lufs"] = raw
		}
		if a.Revision == 0 {
			var mix dto.Mix
			if refused := call(http.MethodGet, base, nil, &mix); refused != nil {
				return *refused
			}
			body["revision"] = mix.Revision
		}
		if a.Mode == "mix" || a.Mode == "takes" { // Send to Magic: wait for take_id / take_ids, then edit_board
			var job *mediaJobState
			if refused := call(http.MethodPost, base+"/render", body, &job); refused != nil {
				return *refused
			}
			job, refused := waitJob(ctx, call, job, jobWait)
			if refused != nil {
				return *refused
			}
			return message.ToolsReply{Result: map[string]any{"job": job.Raw}}
		}
		var job json.RawMessage
		return orRefused(call(http.MethodPost, base+"/render", body, &job), map[string]any{"job": job})
	case "mix_frame":
		var out json.RawMessage
		return orRefused(call(http.MethodGet, fmt.Sprintf("%s/frame?at=%g", base, a.At), nil, &out), out)
	case "rename_mix": // alpha.13 row 7: no card (another rename undoes it)
		var mix dto.Mix
		return orRefused(call(http.MethodPatch, base, map[string]any{"name": a.Name}, &mix),
			map[string]any{"mix_id": mix.ID, "name": mix.Name})
	case "delete_mix":
		if !req.Confirmed { // the delete card's preview: its name and size
			var mix dto.Mix
			if refused := call(http.MethodGet, base, nil, &mix); refused != nil {
				return *refused
			}
			return message.ToolsReply{Preview: map[string]any{"name": mix.Name, "tracks": len(mix.Doc.Tracks),
				"duration_s": mix.DurationS}}
		}
		if refused := call(http.MethodDelete, base, nil, nil); refused != nil {
			return *refused
		}
		return message.ToolsReply{Result: map[string]any{"deleted": a.MixID}}
	}
	return toolErr("invalid", "studio does not serve %s", req.Tool)
}
