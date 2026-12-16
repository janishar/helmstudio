package studio

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// manageHostsTool is the Assistant's manage_hosts (API 1.173, plan 83; admins only, card delete): add answers the
// one-time join command (the token, never a key), rename the label; remove asked without the user's Yes answers its
// card's preview and does nothing else, the Yes removes it (magicConfirmed).
func (s *Service) manageHostsTool(ctx context.Context, caller common.Caller, req *message.ToolsRequest) message.ToolsReply {
	var top map[string]json.RawMessage
	var a struct {
		Action  string       `json:"action"`
		Name    string       `json:"name"`
		Label   *string      `json:"label"`
		Machine string       `json:"machine"`
		Link    string       `json:"link"`
		SSH     *dto.HostSSH `json:"ssh"`
	}
	raw := req.Args
	if len(raw) == 0 {
		raw = []byte(`{}`)
	}
	if err := json.Unmarshal(raw, &top); err != nil || top == nil || strictArgs(raw, &a) != nil {
		return toolErr("invalid", "args must be an object of the tool's input")
	}
	if refused := checkArgs(req.Tool, top); refused != nil {
		return *refused
	}
	if !dto.AppHostName.MatchString(a.Name) { // it goes into the URL path
		return toolErr("invalid", "args: name must be 2-16 lower-case letters and digits, starting with a letter")
	}
	call := s.magicCaller(ctx, caller)
	path := "/v1/studio/admin/hosts/" + a.Name
	switch a.Action {
	case "add":
		var out json.RawMessage
		return orRefused(call(http.MethodPost, "/v1/studio/admin/hosts", dto.HostAdd{Name: a.Name, Label: a.Label,
			Machine: a.Machine, Link: a.Link, SSH: a.SSH}, &out), out)
	case "rename":
		var out json.RawMessage
		return orRefused(call(http.MethodPatch, path, dto.HostLabelPut{Label: a.Label}, &out), out)
	case "remove":
		if !req.Confirmed { // the delete card's preview: the host as the Hosts list shows it
			var list dto.HostList
			if refused := call(http.MethodGet, "/v1/studio/hosts", nil, &list); refused != nil {
				return *refused
			}
			if list.Machines != nil {
				for _, m := range *list.Machines {
					if m.Host == a.Name {
						return message.ToolsReply{Preview: map[string]any{"host": m.Host, "label": m.Label,
							"machine": m.Machine, "join": m.Join}}
					}
				}
			}
			for _, h := range list.Hosts {
				if h.Host == a.Name || a.Name == "mac" || a.Name == "fake" {
					return toolErr("conflict", "Remove in make-secrets")
				}
			}
			return toolErr("not_found", "not found")
		}
		if refused := call(http.MethodDelete, path, nil, nil); refused != nil {
			return *refused
		}
		return message.ToolsReply{Result: map[string]any{"removed": a.Name}}
	}
	return toolErr("invalid", "args: action is add, rename or remove")
}
