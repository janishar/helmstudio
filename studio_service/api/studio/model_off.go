package studio

import (
	"context"
	"log"
	"maps"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/magic"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Models: off (contracts/README.md "Models: off", API 1.161, plan 70): each user's own off models (table model_off,
// row-level security). Studio leaves their workflows out wherever the user picks and refuses runs that name them with
// 409 `<Title> is off`; turning one off also unloads it from every host's memory at once.

// offSet is the caller's off models by family → the model's title.
type offSet map[string]string

// of is the title of the off model workflow (family, nodes) is on ("" when none): its family or a node kind's.
func (o offSet) of(family string, nodes map[string]registry.Node) string {
	if t, ok := o[family]; ok {
		return t
	}
	for _, n := range nodes {
		if f, _, ok := strings.Cut(n.Kind, "/"); ok {
			if t, off := o[f]; off {
				return t
			}
		}
	}
	return ""
}

// visible is ws without the workflows of off models.
func (o offSet) visible(ws []registry.Workflow) []registry.Workflow {
	if len(o) == 0 {
		return ws
	}
	return slices.DeleteFunc(slices.Clone(ws), func(w registry.Workflow) bool { return o.of(w.Family, w.Nodes) != "" })
}

// pickable is what a Magic request resolves its model from: every workflow when it names its model (an off one is
// then refused, by runnable), else the visible ones (studio's default skips an off model).
func (o offSet) pickable(all []registry.Workflow, req map[string]any) []registry.Workflow {
	if reqString(req, "model") != "" {
		return all
	}
	return o.visible(all)
}

// blockOff is `<Title> is off` when block b names a model that is off ("" otherwise).
func (o offSet) blockOff(all []registry.Workflow, b *magic.Block) string {
	if len(o) == 0 || isCodeShot(b) || reqString(b.Request, "model") == "" {
		return ""
	}
	if w, why := magicModel(all, b.Kind, b.Request); why == "" {
		if t := o.of(w.Family, w.Nodes); t != "" {
			return t + " is off"
		}
	}
	return ""
}

// offIDs are the model ids tx's user turned off (none for System: its runs ignore off).
func offIDs(ctx context.Context, tx pgx.Tx) ([]string, error) {
	return collect[string](ctx, tx, `SELECT model FROM model_off WHERE owner_id::text = current_setting('app.user_id', true)`)
}

// offModels is tx's user's offSet: their off models that a present host publishes.
func (s *Service) offModels(ctx context.Context, tx pgx.Tx) (offSet, error) {
	ids, err := offIDs(ctx, tx)
	out := offSet{}
	if len(ids) == 0 {
		return out, err
	}
	for _, p := range s.registry.Published() {
		for _, m := range p.Models {
			if slices.Contains(ids, m.ID) {
				out[m.Family] = m.Title
			}
		}
	}
	return out, err
}

// callerOff is offModels in a transaction of its own.
func (s *Service) callerOff(ctx context.Context, caller common.Caller) (offSet, error) {
	var out offSet
	err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
		out, err = s.offModels(ctx, tx)
		return err
	})
	return out, err
}

// refuseOff is the 409 `<Title> is off` for the first of ws on a model tx's user turned off.
func (s *Service) refuseOff(ctx context.Context, tx pgx.Tx, ws ...registry.Workflow) error {
	off, err := s.offModels(ctx, tx)
	if err != nil {
		return err
	}
	for _, w := range ws {
		if t := off.of(w.Family, w.Nodes); t != "" {
			return network.NewConflictError(t+" is off", nil)
		}
	}
	return nil
}

// blockWorkflows is offModels' pickable for a Magic request in tx.
func (s *Service) blockWorkflows(ctx context.Context, tx pgx.Tx, req map[string]any) ([]registry.Workflow, error) {
	off, err := s.offModels(ctx, tx)
	return off.pickable(s.registry.Workflows(), req), err
}

// GuideOff is the 409 of GET /model-guides/{family} (and its files) for a family the caller turned off.
func (s *Service) GuideOff(ctx context.Context, caller common.Caller, family string) error {
	off, err := s.callerOff(ctx, caller)
	if t, ok := off[family]; ok && err == nil {
		return network.NewConflictError(t+" is off", nil)
	}
	return err
}

// TurnModelOff answers PUT /models/{model}/off: the caller's row, then the model's resident entries unloaded on every
// host (a system action, as the admin's Unload: at once to an idle env, after its run to a busy one), only when the
// row is new.
func (s *Service) TurnModelOff(ctx context.Context, caller common.Caller, model string) error {
	if err := s.ready(); err != nil {
		return err
	}
	published := false
	for _, p := range s.registry.Published() {
		published = published || slices.ContainsFunc(p.Models, func(m registry.Model) bool { return m.ID == model })
	}
	if !published {
		return errNotFound
	}
	added := false
	err := s.tx(ctx, caller, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO model_off (owner_id, model) VALUES ($1, $2) ON CONFLICT DO NOTHING`, caller.ID, model)
		added = tag.RowsAffected() == 1
		return err
	})
	if err != nil || !added {
		return err // already off: no unload again (another user's shared model, the host queue)
	}
	return s.unloadModel(ctx, model)
}

// TurnModelOn answers DELETE /models/{model}/off: always done (a model whose host is away too); loads nothing.
func (s *Service) TurnModelOn(ctx context.Context, caller common.Caller, model string) error {
	return s.tx(ctx, caller, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `DELETE FROM model_off WHERE owner_id = $1 AND model = $2`, caller.ID, model)
		return err
	})
}

// unloadModel queues one req.runner.unload per env holding entries of model, naming them; nothing resident: nothing
// sent. A pinned entry is unloaded too (its pin stays). Memory is shared: another user's next run loads it again.
func (s *Service) unloadModel(ctx context.Context, model string) error {
	if s.dispatcher == nil {
		return nil
	}
	byHost := map[string]map[string]message.Unload{}
	for _, k := range s.registry.Hosts() {
		if k.Env == "server" {
			continue
		}
		for _, r := range k.Resident {
			if r.Model != model {
				continue
			}
			c := message.Component{Component: r.Component, Model: r.Model, Variant: r.Variant, Precision: r.Precision, Compute: r.Compute}
			for _, l := range r.Loras {
				if l.LoraID != nil && l.Strength != nil {
					c.Loras = append(c.Loras, message.ComponentLora{LoraID: *l.LoraID, Strength: *l.Strength})
				}
			}
			if byHost[k.Host] == nil {
				byHost[k.Host] = map[string]message.Unload{}
			}
			request := byHost[k.Host][k.Env]
			request.ForEnv, request.Components = k.Env, append(request.Components, c)
			byHost[k.Host][k.Env] = request
		}
	}
	for _, host := range slices.Sorted(maps.Keys(byHost)) {
		if _, err := s.queueUnloads(ctx, host, byHost[host]); err != nil {
			return err
		}
		log.Printf("models: %s off, unloading it on %s (%d envs)", model, host, len(byHost[host]))
	}
	return nil
}
