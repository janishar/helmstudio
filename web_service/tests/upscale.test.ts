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
  draftSize,
  shotUpscaleOff,
  upscaleSeconds,
  clipUpscaleOff,
  belowCanvas,
  exportProgress,
} from "@/lib/upscale";
import { inputsOf, statusOf, type Block, type Doc, type TakeInfo } from "@/lib/magic";
import { chainText } from "@/components/magic/block-dialog";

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

// API 1.124 (plan 48 phase 2): Magic's Upscale… row, Draft, then upscale's sizes and time, Compare takes' names
describe("upscale in Magic", () => {
  const canvas = { width: 1280, height: 736 };
  it("greys a shot's Upscale… with its reason", () => {
    const o = { video: true, off: false, take: { width: 864, height: 480 }, canvas };
    expect(shotUpscaleOff({ ...o, video: false }, null)).toBeNull();
    expect(shotUpscaleOff(o, null)).toBe("");
    expect(shotUpscaleOff({ ...o, off: true }, null)).toBe("Turned off");
    expect(shotUpscaleOff({ ...o, take: undefined }, null)).toBe("No take yet");
    expect(shotUpscaleOff(o, [])).toBe("No Upscale model: Models");
    expect(shotUpscaleOff({ ...o, take: canvas }, null)).toBe("At canvas size");
  });
  it("sizes a draft from the canvas's shape", () => {
    expect([360, 480, 576].map((s) => draftSize(canvas, s))).toEqual([
      { width: 640, height: 368 },
      { width: 832, height: 480 },
      { width: 1024, height: 576 },
    ]);
    expect(draftSize({ width: 720, height: 1280 }, 480)).toEqual({ width: 480, height: 832 });
  });
  it("times an upscale as studio's plan does", () => {
    expect(Math.round(upscaleSeconds("3b", 1280, 736, 124))).toBe(300); // 20 + 2.4 × 0.94 × 124
    expect(upscaleSeconds("7b", 640, 360, 120)).toBeCloseTo(25 + 2.8 * 0.2304 * 120);
    expect(upscaleSeconds("3b", 1920, 1080, 10)).toBeCloseTo((20 + 2.4 * 2.0736 * 10) * 1.3);
  });
  it("names an upscale and a draft in Compare takes", () => {
    expect(chainText({ upscaled: true, width: 1280, height: 736 } as TakeInfo)).toBe(
      " · upscaled 1280×736",
    );
    expect(chainText({ draft: true, width: 864, height: 480 } as TakeInfo)).toBe(
      " · draft 864×480",
    );
    expect(chainText({} as TakeInfo)).toBe("");
  });
});

describe("a shown upscale whose draft is not the newest (Upscale frame 6C)", () => {
  it("is out of date", () => {
    const b = {
      id: "s1",
      lane: "shots",
      at: 0,
      length: 24,
      kind: "video",
      name: "Shot 1",
      request: { kind: "video" },
      takes: ["d1", "u1", "d2"],
      pinned: "u1",
      effects: [],
    } as Block;
    const d = {
      target: { width: 1280, height: 736, fps: 24, sample_rate: 48000 },
      lanes: [],
      blocks: [b],
      links: [],
      transitions: [],
      assets: [],
      notes: [],
    } as unknown as Doc; // fmt: skip
    const now = inputsOf(d, b, {});
    const take = (id: string, more: Partial<TakeInfo>): TakeInfo => ({
      id,
      block: "s1",
      status: "done",
      inputs: now,
      ...more,
    });
    const takes = { d1: take("d1", { draft: true }), u1: take("u1", { upscaled: true, of: "d1" }) };
    expect(statusOf(d, b, takes).s).toBe("done");
    expect(statusOf(d, b, { ...takes, d2: take("d2", { draft: true }) }).s).toBe("old");
  });
});

describe("Timeline and Export (phase 3)", () => {
  it("a V1 clip's Upscale…: only on a video with a take; greyed as a shot's", () => {
    const o = {
      video: true,
      off: false,
      take: { width: 864, height: 480 },
      canvas: { width: 1280, height: 736 },
    };
    expect(clipUpscaleOff({ ...o, video: false }, null)).toBeNull();
    expect(clipUpscaleOff({ ...o, take: undefined }, null)).toBeNull();
    expect(clipUpscaleOff(o, ["upscale"])).toBe("");
    expect(clipUpscaleOff({ ...o, off: true }, null)).toBe("Turned off");
    expect(clipUpscaleOff(o, [])).toBe("No Upscale model: Models");
    expect(clipUpscaleOff({ ...o, take: { width: 1280, height: 736 } }, null)).toBe(
      "At canvas size",
    );
  });
  it("Export's shots below the output size: the short line and their numbers for the popup", () => {
    const shot = (c: string) => ({ a: 2, b: 4, c: 5 })[c] ?? 0;
    const size = { width: 1920, height: 1080 };
    expect(belowCanvas([], shot, size)).toBeNull();
    expect(belowCanvas([{ clip: "a" }], shot, size)).toEqual({
      text: "1 shot below 1920×1080",
      numbers: [2],
    });
    expect(
      belowCanvas(
        ["a", "b", "c"].map((clip) => ({ clip })),
        shot,
        size,
      ),
    ).toEqual({
      text: "3 shots below 1920×1080",
      numbers: [2, 4, 5],
    });
  });
});

describe("exportProgress", () => {
  const line = (status: string, frames: number) =>
    exportProgress(
      { status, progress: { frames, total: 100 } } as never,
      [],
      () => 0,
      () => 1,
      100,
    ).line;
  it("reads Saving once every frame is written (alpha.18 row 4)", () => {
    expect(line("running", 99)).toBe("Frame 99 / 100");
    expect(line("running", 100)).toBe("Saving");
    expect(line("succeeded", 100)).toBe("Frame 100 / 100");
  });
});
