import { describe, expect, it } from "vitest";
import { stepReport } from "@/components/create/create";

describe("a step's run report", () => {
  it("reads as its stats, not JSON", () => {
    const r = stepReport(
      '{"device": "mps", "frames": 121, "size": [1280, 720], "seconds": {"load": 31.7, "decode": 154.18}, "total_s": 322.33, "peak_gb": 46.89, "peaks_gb": {"decode": 46.89}}',
    );
    expect(r?.line).toBe("5:22 · peak 46.9 GB · mps");
    expect(r?.rows).toEqual([
      ["Time", "load 32 s · decode 2:34"],
      ["Memory", "decode 46.9 GB"],
      ["Made", "1280×720 · 121 frames"],
    ]);
  });
  it("rounds before splitting minutes", () => {
    expect(stepReport('{"total_s": 119.7}')?.line).toBe("2:00");
  });
  it("leaves any other text alone", () => {
    expect(stepReport("A foggy harbour at dawn")).toBeNull();
    expect(stepReport('{"prompt": "x"}')).toBeNull();
    expect(stepReport("[1, 2]")).toBeNull();
  });
});
