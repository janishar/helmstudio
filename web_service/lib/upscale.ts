// Upscale (plan 48 phase 1, API 1.124; docs/mock/Upscale.dc.html frames 1-3 and 6; contracts/README.md "Upscale"):
// what the dialog works out from the plan: the menu row's greyed reason, the memory line, the estimate, the running
// steps from the run's phases and the result's line. Sizes, times and peaks are studio's (UpscalePlan).
import type { S } from "@/lib/api";

type Take = S<"Take">;
type Run = S<"Run">;
type Plan = S<"UpscalePlan">;

/** The workflows an upscale run is made with (the real pack's and the echo fake), in studio's order. */
export const UPSCALE_WORKFLOWS = ["upscale", "echo-upscale"];

/** The Upscaled mark: a take made by an upscale workflow. */
export const isUpscaled = (t: Pick<Take, "made_with">) =>
  UPSCALE_WORKFLOWS.includes(t.made_with?.workflow_id ?? "");

/** The menu row: absent (null) on anything but a video; else its greyed reason, or "" when it opens the dialog.
 * `workflows`: the upscale workflow ids GET /workflows/{id} found (null while unknown: not greyed). */
export function upscaleOff(t: Take, workflows: string[] | null): string | null {
  if (t.kind !== "video") return null;
  return workflows && !workflows.length ? "No Upscale model: Models" : "";
}

/** "~4.7 min" or "~40 s" (the board's estimate). */
export const about = (seconds: number) =>
  seconds < 60
    ? `~${Math.ceil(seconds)} s`
    : `~${(Math.round(seconds / 6) / 10).toFixed(1)} min`.replace(".0 min", " min");

/** "4.7 min" (the result's line). */
export const took = (seconds: number) => about(seconds).slice(1);

/** The memory line: what it says, its look and the bar's width (percent of the budget). */
export function memoryLine(p: Plan): { text: string; look: "" | "tight" | "bad"; width: number } {
  const peak = Math.round(p.peak_gb);
  const budget = p.budget_gb === null ? null : Math.round(p.budget_gb);
  const over = !!p.reason?.startsWith("Needs ");
  return {
    text: over
      ? `Needs ${Math.ceil(p.peak_gb)} GB · has ${budget}`
      : budget === null
        ? `${peak} GB`
        : `${peak} of ${budget} GB`,
    look: over ? "bad" : p.tiles === "on" ? "tight" : "",
    width:
      over || budget === null ? 100 : Math.min(100, Math.round((100 * p.peak_gb) / (budget || 1))),
  };
}

/** The foot's estimate: "~4.7 min" and the run it waits for. */
export const estimateText = (p: Plan) =>
  about(p.seconds) + (p.after ? ` · after ${p.after.title}` : "");

/** The stage's phases in order (registry `seedvr2/upscale`) and what the running steps say. */
export const STEPS = [
  ["load", "Load model"],
  ["encode", "Encode"],
  ["dit", "Upscale"],
  ["decode", "Decode"],
  ["mux", "Sound"],
] as const;
export type StepState = "done" | "run" | "wait";

/** Each step's state from the run: all done once it succeeded; else those before the phase it is in are done. */
export function stepStates(r: Pick<Run, "status" | "progress">): StepState[] {
  const ids = STEPS.map(([id]) => id as string);
  const at =
    r.status === "succeeded"
      ? ids.length
      : Math.max(0, ids.indexOf(r.progress?.phase_id ?? "load"));
  const active = r.status === "running" || r.status === "queued";
  return ids.map((_, i) => (i < at ? "done" : i === at && active ? "run" : "wait"));
}

/** The result's line: "864×480 → 1280×736 · 4.7 min". */
export function resultLine(
  from: Pick<Take, "width" | "height">,
  made: Pick<Take, "width" | "height">,
  seconds?: number,
) {
  const size = `${from.width}×${from.height} → ${made.width}×${made.height}`;
  return seconds ? `${size} · ${took(seconds)}` : size;
}
