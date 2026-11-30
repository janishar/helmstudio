package studio

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/registry"
)

// upscaleHosts is a registry with SeedVR2 live on mac (budget macGB, its models with presence) and the echo pack live on
// fake (7 GB), as dev has them.
func upscaleHosts(t *testing.T, macGB, presence string) *registry.Registry {
	t.Helper()
	reg := &registry.Registry{}
	for key, file := range map[string]string{
		"mac.native.nodes": "seedvr2.nodes.valid.json", "mac.native.workflows": "seedvr2.workflows.valid.json",
		"mac.native.models": "seedvr2.models.valid.json",
		"fake.fake.nodes":   "nodes.valid.json", "fake.fake.workflows": "workflows.valid.json",
		"fake.fake.models": "models.valid.json",
	} {
		data, err := os.ReadFile(filepath.Join("..", "..", "..", "contracts", "fixtures", "registry", file))
		if err != nil {
			t.Fatal(err)
		}
		if key == "mac.native.models" {
			data = []byte(strings.ReplaceAll(string(data), `"presence": "present"`, `"presence": "`+presence+`"`))
		}
		if err := reg.SetRegistry(key, data); err != nil {
			t.Fatal(key, err)
		}
	}
	now := time.Now()
	_ = reg.SetHost("mac.native", hostValue("mac", "native", now, `, "memory": {"budget_gb": `+macGB+`, "used_gb": 0}`))
	_ = reg.SetHost("fake.fake", hostValue("fake", "fake", now, `, "memory": {"budget_gb": 7, "used_gb": 0}`))
	return reg
}

// The pick is SeedVR2's upscale on mac whenever mac is live, even when the take's size would not fit its budget untiled
// (20 GB: room for a 16x16 tiled probe, ~7 GB by the pack's peak_gb, not for its plan's 37.6 GB): memory is the plan's
// "Doesn't fit", never a fall-through to dev's fake echo-upscale. Nor is a missing variant.
func TestUpscalePickIgnoresMemory(t *testing.T) {
	s := &Service{registry: upscaleHosts(t, "20", "present")}
	for _, variant := range []string{"7b", "3b"} {
		w, _, host, why := s.upscalePick(variant)
		if w.ID != "upscale" || host != "mac" || why != "" {
			t.Fatalf("%s: got workflow %q host %q why %q, want upscale on mac", variant, w.ID, host, why)
		}
	}
	s = &Service{registry: upscaleHosts(t, "20", "missing")}
	if w, _, host, why := s.upscalePick("7b"); w.ID != "" || host != "" || why != "No Upscale model: Models" {
		t.Fatalf("missing: got workflow %q host %q why %q, want No Upscale model: Models", w.ID, host, why)
	}
}

// peak_gb formulas use exponent literals (seedvr2's "/ 1e6"), as the runner's Python evaluator accepts.
func TestUpscaleExprExponent(t *testing.T) {
	if v, err := evalExpr("2 * 1e6 + 1.5E-1", nil); err != nil || v != 2e6+0.15 {
		t.Fatal(v, err)
	}
}
