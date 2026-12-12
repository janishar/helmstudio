package studio

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Storage (API 1.167, plan 78; contracts/README.md "Storage"): the takes by kind from the database, and for admins
// the database's size and each host's `storage` report, which the host's supervising runner measures and publishes
// on its hosts key (asked through runner.storage.<host>).

// StorageAsk asks a host's supervising runner to measure or clear (req.runner.storage, 5 s); an error is no answer.
type StorageAsk func(ctx context.Context, host string, req message.StorageRequest) (message.StorageReply, error)

// SetStorageAsk sets how hosts are asked to measure and clear (nil: 503).
func (s *Service) SetStorageAsk(fn StorageAsk) { s.storageAsk = fn }

// storageKinds is the order kinds are listed in.
var storageKinds = []string{"video", "audio", "image", "thumbnails"}

// sideBytes is a take's files stored beside it: a video's poster, the thumbnail, an SVG, a score ({key, bytes}).
const sideBytes = `coalesce((video->'poster'->>'bytes')::bigint, 0) + coalesce((thumb->>'bytes')::bigint, 0)
	+ coalesce((svg->>'bytes')::bigint, 0) + coalesce((score->>'bytes')::bigint, 0)`

const hasSide = `(video->'poster' IS NOT NULL OR thumb IS NOT NULL OR svg IS NOT NULL OR score IS NOT NULL)`

// storageRow is one take kind's ready, not deleted takes: count and bytes, their side files' bytes and how many have one.
type storageRow struct {
	Kind                    string
	Count, Bytes, Side, Has int64
}

// storageTakes reads the takes tx sees (row-level security scopes a user's): ready, not deleted, by kind.
func storageTakes(ctx context.Context, tx pgx.Tx) (dto.StorageTakes, error) {
	rows, err := collect[storageRow](ctx, tx, `SELECT kind, count(*), coalesce(sum(bytes), 0)::bigint,
		coalesce(sum(`+sideBytes+`), 0)::bigint, count(*) FILTER (WHERE `+hasSide+`)
		FROM takes WHERE ready AND deleted_at IS NULL GROUP BY kind`)
	if err != nil {
		return dto.StorageTakes{}, err
	}
	deleted, err := one[dto.StorageCount](ctx, tx, `SELECT count(*), coalesce(sum(bytes + `+sideBytes+`), 0)::bigint
		FROM takes WHERE deleted_at IS NOT NULL`)
	if err != nil {
		return dto.StorageTakes{}, err
	}
	return composeTakes(rows, deleted), nil
}

// composeTakes is the four kinds in order from the rows by take kind, thumbnails summed over them.
func composeTakes(rows []storageRow, deleted dto.StorageCount) dto.StorageTakes {
	out := dto.StorageTakes{Kinds: make([]dto.StorageKind, len(storageKinds))}
	for i, k := range storageKinds {
		out.Kinds[i].Kind = k
	}
	for _, r := range rows {
		i := slices.Index(storageKinds[:3], r.Kind)
		if i < 0 {
			continue
		}
		out.Kinds[i].Count += r.Count
		out.Kinds[i].Bytes += r.Bytes
		out.Kinds[3].Count += r.Has
		out.Kinds[3].Bytes += r.Side
		out.Count += r.Count
	}
	for _, k := range out.Kinds {
		out.Bytes += k.Bytes
	}
	if deleted.Count > 0 {
		out.Deleted = &deleted
	}
	return out
}

// Storage answers GET /storage.
func (s *Service) Storage(ctx context.Context, caller common.Caller) (dto.Storage, error) {
	var out dto.Storage
	if !caller.IsAdmin() {
		err := s.tx(ctx, caller, func(tx pgx.Tx) (err error) {
			out.Takes, err = storageTakes(ctx, tx)
			return err
		})
		return out, err
	}
	var database int64
	err := common.System(ctx, s.db, func(tx pgx.Tx) (err error) {
		if out.Takes, err = storageTakes(ctx, tx); err != nil {
			return err
		}
		database, err = one[int64](ctx, tx, `SELECT pg_database_size(current_database())`)
		return err
	})
	if err != nil {
		return out, err
	}
	out.DatabaseBytes = &database
	out.Hosts = hostsStorage(s.registry.Hosts(), time.Now(), out.Takes.Bytes, database)
	return out, nil
}

// storageKeys is each host's freshest key with a `storage` report, macOS hosts first, then by name.
func storageKeys(values []registry.Host) []registry.Host {
	var out []registry.Host
	for _, v := range values {
		if len(v.Storage) == 0 || string(v.Storage) == "null" {
			continue
		}
		i := slices.IndexFunc(out, func(h registry.Host) bool { return h.Host == v.Host })
		switch {
		case i < 0:
			out = append(out, v)
		case v.UpdatedAt.After(out[i].UpdatedAt):
			out[i] = v
		}
	}
	mac := func(h registry.Host) int {
		if h.Machine != nil && h.Machine.OS == "macos" {
			return 0
		}
		return 1
	}
	slices.SortFunc(out, func(a, b registry.Host) int { return cmp.Or(mac(a)-mac(b), cmp.Compare(a.Host, b.Host)) })
	return out
}

// hostsStorage is the admin's hosts: each report passed on with online, the app's size (the first host's VM net of
// the takes and the database, which live in it on the Mac app) and, when not measuring, the host's total.
func hostsStorage(values []registry.Host, now time.Time, takes, database int64) []dto.HostStorage {
	out := []dto.HostStorage{}
	for i, v := range storageKeys(values) {
		var h dto.HostStorage
		if err := json.Unmarshal(v.Storage, &h); err != nil {
			log.Printf("storage: %s.%s's report is unreadable: %v", v.Host, v.Env, err)
			continue
		}
		h.Host, h.Online = v.Host, v.Live(now)
		if len(h.Disks) == 0 || string(h.Disks) == "null" {
			h.Disks = json.RawMessage(`[]`)
		}
		var models struct {
			Bytes int64 `json:"bytes"`
		}
		_ = json.Unmarshal(h.Models, &models)
		total := models.Bytes
		if h.Caches != nil {
			total += h.Caches.Bytes
		}
		if a := h.App; a != nil {
			vm := deref(a.VM)
			if i == 0 {
				vm = max(0, vm-takes-database)
			}
			a.Bytes = deref(a.Home) + deref(a.Bundle) + vm
			total += a.Bytes
		}
		if i == 0 {
			total += takes + database
		}
		if !h.Measuring {
			h.Bytes = &total
		}
		out = append(out, h)
	}
	return out
}

// AskStorage answers POST /admin/storage/measure (action measure; host "" = every host with a report) and
// /admin/storage/clear-caches (action clear): 202 once each host's runner answered.
func (s *Service) AskStorage(ctx context.Context, caller common.Caller, host, action string) (dto.StorageAsked, error) {
	out := dto.StorageAsked{Hosts: []string{}}
	if !caller.IsAdmin() {
		return out, errAdmin
	}
	values := s.registry.Hosts()
	hosts := []string{}
	if host == "" {
		for _, v := range storageKeys(values) {
			hosts = append(hosts, v.Host)
		}
	} else {
		if !slices.ContainsFunc(values, func(v registry.Host) bool { return v.Host == host }) {
			return out, errNotFound
		}
		hosts = append(hosts, host)
	}
	asked := []string{}
	for _, h := range hosts {
		if s.storageAsk == nil {
			break
		}
		if reply, err := s.storageAsk(ctx, h, message.StorageRequest{Action: action}); err == nil && reply.Accepted {
			asked = append(asked, h)
		}
	}
	// one host named: it answered or 503; every host: those that answered (an NVIDIA box switched off does not
	// block the Mac's measure), 503 only when none did
	if len(asked) == 0 && len(hosts) > 0 {
		return out, network.NewServiceUnavailableError(hosts[0]+" is offline", nil)
	}
	hosts = asked
	log.Printf("storage: %s asked %v to %s", caller.ID, hosts, action)
	out.Hosts = hosts
	return out, nil
}

// clearCachesTool is the Assistant's clear_caches (admin, API 1.167): asked without the user's Yes it answers the
// delete card's preview (what goes: the host's LoRA copies and download leftovers, from its last report); confirmed,
// the host's runner is asked to clear (an offline host: conflict, said as is).
func (s *Service) clearCachesTool(ctx context.Context, caller common.Caller, raw json.RawMessage, confirmed bool) message.ToolsReply {
	var a struct {
		Host string `json:"host"`
	}
	if err := strictArgs(raw, &a); err != nil || a.Host == "" || len(a.Host) > 64 {
		return toolErr("invalid", "args: host is required")
	}
	if !confirmed {
		out, err := s.Storage(ctx, caller)
		if err != nil {
			return internalErr(ctx, "storage", err)
		}
		i := slices.IndexFunc(out.Hosts, func(h dto.HostStorage) bool { return h.Host == a.Host })
		if i < 0 {
			return toolErr("not_found", "%s has no storage report", a.Host)
		}
		c := cmp.Or(out.Hosts[i].Caches, &dto.StorageCaches{})
		return cardPreview("Clear caches?", [][2]string{{"Host", a.Host}, {"LoRA copies", decimalGB(c.Loras)},
			{"Downloads", decimalGB(c.Downloads)}, {"Total", decimalGB(c.Bytes)}}, "Model hashes are kept.")
	}
	asked, err := s.AskStorage(ctx, caller, a.Host, "clear")
	switch {
	case errors.Is(err, errNotFound):
		return toolErr("not_found", "no host %s", a.Host)
	case errors.Is(err, errAdmin):
		return toolErr("forbidden", "clear_caches needs the admin role")
	case err != nil:
		return toolErr("conflict", "%s is offline", a.Host)
	}
	return message.ToolsReply{Result: map[string]any{"hosts": asked.Hosts}}
}

// decimalGB is bytes as Finder says them: GB, or MB under 1 GB.
func decimalGB(n int64) string {
	if n < 1e9 {
		return fmt.Sprintf("%.0f MB", float64(n)/1e6)
	}
	return fmt.Sprintf("%.1f GB", float64(n)/1e9)
}
