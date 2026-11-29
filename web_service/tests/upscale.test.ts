// Upscale's dialog logic (lib/upscale.ts; docs/mock/Upscale.dc.html): the menu row, the memory line, the estimate,
// the steps from the run's phases, the result's line.
import { describe, expect, it } from "vitest";
import type { S } from "@/lib/api";
import {
  about,
  estimateText,
  isUpscaled,
  memoryLine,
  resultLine,
  stepStates,
  upscaleOff,
} from "@/lib/upscale";

const plan = (over: Partial<S<"UpscalePlan">> = {}): S<"UpscalePlan"> => ({
  width: 1280,
  height: 736,
  model: "3b",
  tiles: "off",
  seconds: 282,
  peak_gb: 37.4,
  budget_gb: 60,
  host: "mac-studio",
  fits: true,
  ask: false,
  reason: null,
  after: null,
  frames: 124,
  chunks: 1,
  sizes: [],
  models: [],
  ...over,
});

describe("upscale", () => {
  it("shows the row on videos only, greyed without a model", () => {
    const t = (kind: string) => ({ kind }) as S<"Take">;
    expect(upscaleOff(t("image"), ["upscale"])).toBeNull();
    expect(upscaleOff(t("video"), null)).toBe("");
    expect(upscaleOff(t("video"), [])).toBe("No Upscale model: Models");
    expect(isUpscaled({ made_with: { workflow_id: "echo-upscale" } as S<"MadeWith"> })).toBe(true);
  });
  it("says the memory as the board does", () => {
    expect(memoryLine(plan())).toEqual({ text: "37 of 60 GB", look: "", width: 62 });
    expect(memoryLine(plan({ tiles: "on", peak_gb: 42 })).look).toBe("tight");
    const bad = memoryLine(
      plan({
        peak_gb: 41.2,
        budget_gb: 24,
        reason: "Needs 42 GB · has 24: a smaller size or another host",
      }),
    );
    expect(bad).toEqual({ text: "Needs 42 GB · has 24", look: "bad", width: 100 });
  });
  it("estimates and names what it waits for", () => {
    expect(about(282)).toBe("~4.7 min");
    expect(about(40)).toBe("~40 s");
    expect(estimateText(plan({ after: { run_id: "r", title: "MiniMax H3" } }))).toBe(
      "~4.7 min · after MiniMax H3",
    );
  });
  it("ticks the steps from the run's phases", () => {
    expect(
      stepStates({
        status: "running",
        progress: { node: "upscale", step: 1, of: 1, phase_id: "dit" },
      }),
    ).toEqual(["done", "done", "run", "wait", "wait"]);
    expect(stepStates({ status: "succeeded", progress: null })).toEqual(Array(5).fill("done"));
  });
  it("says the result's sizes and time", () => {
    expect(resultLine({ width: 864, height: 480 }, { width: 1280, height: 736 }, 282)).toBe(
      "864×480 → 1280×736 · 4.7 min",
    );
  });
});
