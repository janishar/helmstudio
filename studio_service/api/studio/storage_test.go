package studio

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/registry"
)

func TestComposeTakes(t *testing.T) {
	got := composeTakes([]storageRow{{"image", 2, 100, 10, 1}, {"video", 1, 1000, 50, 1}, {"other", 9, 9, 9, 9}}, dto.StorageCount{})
	want := []dto.StorageKind{{Kind: "video", Count: 1, Bytes: 1000}, {Kind: "audio"}, {Kind: "image", Count: 2, Bytes: 100},
		{Kind: "thumbnails", Count: 2, Bytes: 60}}
	for i, k := range want {
		if got.Kinds[i] != k {
			t.Fatalf("kind %d: %+v, want %+v", i, got.Kinds[i], k)
		}
	}
	if got.Count != 3 || got.Bytes != 1160 || got.Deleted != nil {
		t.Fatalf("%+v", got)
	}
	if got = composeTakes(nil, dto.StorageCount{Count: 1, Bytes: 5}); got.Deleted == nil || got.Deleted.Bytes != 5 {
		t.Fatalf("deleted: %+v", got.Deleted)
	}
}

func TestHostsStorage(t *testing.T) {
	now := time.Now()
	key := func(host, env, os string, age time.Duration, storage string) registry.Host {
		return registry.Host{Host: host, Env: env, UpdatedAt: now.Add(-age), Machine: &registry.Machine{OS: os}, Storage: json.RawMessage(storage)}
	}
	report := `{"measuring": false, "disks": [{"name": "This Mac", "root": "/", "connected": true}],
		"models": {"bytes": 1000, "disks": [], "items": [], "other": {"count": 0, "bytes": 0}},
		"caches": {"bytes": 30, "loras": 20, "downloads": 10}, "app": {"bytes": 999, "home": 40, "vm": 500, "bundle": 6}}`
	values := []registry.Host{
		key("a-box", "torch", "linux", 0, report),
		key("mac", "mlx", "macos", 0, ``), // no report
		key("mac", "torch", "macos", time.Minute, report),
		key("old", "torch", "linux", time.Hour, `{"measuring": true, "disks": []}`),
	}
	got := hostsStorage(values, now, 100, 200)
	if len(got) != 3 || got[0].Host != "mac" || got[1].Host != "a-box" || got[2].Host != "old" {
		t.Fatalf("order: %+v", got)
	}
	// mac: VM net of takes and database (500 − 300), its total adds them
	if got[0].App.Bytes != 40+6+200 || *got[0].Bytes != 1000+30+246+300 || got[0].Online {
		t.Fatalf("mac: app %d, bytes %d, online %v", got[0].App.Bytes, *got[0].Bytes, got[0].Online)
	}
	if got[1].App.Bytes != 546 || *got[1].Bytes != 1000+30+546 || !got[1].Online {
		t.Fatalf("a-box: app %d, bytes %d", got[1].App.Bytes, *got[1].Bytes)
	}
	if got[2].Bytes != nil || got[2].Online || string(got[2].Disks) != "[]" {
		t.Fatalf("measuring: %+v", got[2])
	}
	// the VM never goes below 0
	if got := hostsStorage(values[2:3], now, 1000, 1000); got[0].App.Bytes != 46 {
		t.Fatalf("net vm: %d", got[0].App.Bytes)
	}
}
