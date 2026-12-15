// Upscale (plan 48 phase 1, API 1.124; docs/mock/Upscale.dc.html frames 1-3 and 6; contracts/README.md "Upscale"):
// what the dialog works out from the plan: the menu row's greyed reason, the memory line, the estimate, the running
// steps from the run's phases and the result's line. Sizes, times and peaks are studio's (UpscalePlan).
import type { S } from "@/lib/api";

type Take = S<"Take">;
type Run = S<"Run">;
type Plan = S<"UpscalePlan">;

/** SeedVR2's upscale workflows (the real pack's and the echo fake), in studio's order: the Upscale dialog's. */
export const SEEDVR2_WORKFLOWS = ["upscale", "echo-upscale"];
/** Every workflow an upscale run is made with (plan 82 adds Real-ESRGAN and PiperSR): the Upscaled mark. */
export const UPSCALE_WORKFLOWS = [...SEEDVR2_WORKFLOWS, "realesrgan-upscale", "pipersr-upscale"];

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

// ------------------------------------------------------------------------------------------------ Magic (phase 2)

/** API 1.124: a Magic shot's Upscale…: null on anything but a shot; else why it is greyed, or "" when it opens. */
export function shotUpscaleOff(
  o: {
    video: boolean;
    off: boolean;
    take?: { width?: number; height?: number };
    canvas: { width: number; height: number };
  },
  workflows: string[] | null,
): string | null {
  if (!o.video) return null;
  if (o.off) return "Turned off";
  if (!o.take) return "No take yet";
  if (workflows && !workflows.length) return "No Upscale model: Models";
  const { width = 0, height = 0 } = o.take;
  return width >= o.canvas.width && height >= o.canvas.height ? "At canvas size" : "";
}

/** The Upscale time formula (studio's, README Upscale): 3B 20 + 2.4 × MP × frames s, 7B 25 + 2.8 × …; tiles × 1.3
 * above the measured 1280×736 (Auto). */
export function upscaleSeconds(model: "3b" | "7b", w: number, h: number, frames: number) {
  const mp = (w * h) / 1e6;
  const s = model === "7b" ? 25 + 2.8 * mp * frames : 20 + 2.4 * mp * frames;
  return mp > 0.95 ? s * 1.3 : s;
}

/** A draft's size for the canvas (Draft, then upscale): the canvas's shape, its short side `short` on 16, the long
 * side on 64 (the model's grid snaps what runs). */
export function draftSize(t: { width: number; height: number }, short: number) {
  const k = short / Math.min(t.width, t.height);
  const s = Math.round(short / 16) * 16;
  const l = Math.round((Math.max(t.width, t.height) * k) / 64) * 64;
  return t.width >= t.height ? { width: l, height: s } : { width: s, height: l };
}

// ------------------------------------------------------------------------------------- Timeline and Export (phase 3)

/** API 1.124 (phase 3): a Timeline V1 clip's Upscale…: null on anything but a video clip with a take; else why it is
 * greyed, or "" when it opens. */
export function clipUpscaleOff(
  o: {
    video: boolean;
    off: boolean;
    take?: { width?: number | null; height?: number | null };
    canvas: { width: number; height: number };
  },
  workflows: string[] | null,
): string | null {
  if (!o.video || !o.take) return null;
  return shotUpscaleOff(
    {
      video: true,
      off: o.off,
      take: { width: o.take.width ?? 0, height: o.take.height ?? 0 },
      canvas: o.canvas,
    },
    workflows,
  );
}

/** Export's below-size chip (plan 82, T1c-a): "3 shots below 1920×1080" (the output size) and the shot numbers for
 * its CountPopup, from the plan's below_canvas and each clip's shot number; null when none. */
export function belowCanvas(
  below: { clip: string }[] | undefined,
  shot: (clip: string) => number,
  size: { width: number; height: number },
): { text: string; numbers: number[] } | null {
  if (!below?.length) return null;
  const n = below.length;
  return {
    text: `${n} ${n === 1 ? "shot" : "shots"} below ${size.width}×${size.height}`,
    numbers: below.map((b) => shot(b.clip)),
  };
}

// ------------------------------------------------------------------------------- Export's Upscale card (plan 82)

type Upscales = NonNullable<S<"ExportPlan">["upscales"]>;
/** A pick of the card: off, or a row of plan.upscales. */
export type ExportPick = "off" | Upscales[number]["model"];

const CREDIT = "Powered by PiperSR from ModelPiper — https://modelpiper.com";
/** The popup's rows in order (T1c-a): pick, label, title (the model; Natural carries the credit). */
export const EXPORT_UPSCALES: [ExportPick, string, string][] = [
  ["auto", "Auto", ""],
  ["off", "Off", ""],
  ["anime", "Fast", "Real-ESRGAN anime"],
  ["general", "Sharp", "Real-ESRGAN general"],
  ["natural", "Natural", `PiperSR · ${CREDIT}`],
  ["3b", "Best", "SeedVR2 3B"],
];
/** Auto's title: its rule, Natural or Sharp elsewhere as Natural can run. */
export const autoTitle = (naturalOff: boolean) =>
  `Per shot: Fast on LTX and Code, ${naturalOff ? "Sharp" : "Natural"} elsewhere`;

/** A run's model as the card says it (the job line's "· Natural"). */
export const upscaleLabel = (m: S<"UpscaleModel"> | ExportPick) =>
  m === "7b" ? "Best 7B" : (EXPORT_UPSCALES.find(([p]) => p === m)?.[1] ?? m);

/** "≈ 6 min" or "≈ 40 s" (T1c's times). */
export const approx = (seconds: number) =>
  seconds < 60 ? `≈ ${Math.ceil(seconds)} s` : `≈ ${Math.round(seconds / 60)} min`;

/** The last pick (browser), first time Auto; one the plan greys now falls back to Auto (Off when Auto is greyed). */
export function upscalePick(saved: string | null, rows: Upscales | undefined): ExportPick {
  const row = (m: string) => rows?.find((r) => r.model === m);
  if (saved === "off") return "off";
  const p = row(saved ?? "") && !row(saved!)!.reason ? (saved as ExportPick) : "auto";
  return p === "auto" && row("auto")?.reason ? "off" : p;
}

type Job = S<"MediaJob">;
type Run2 = Pick<Run, "id" | "status" | "progress">;
/** The export job's bar and line (T1c-d): the upscales' frames (all shots), then the export's. While waiting the
 * line is "Upscaling 2 / 3 · Shot 4" with "· Natural · ≈ 3 min" (the run's eta); after it the export's frames.
 * `runs`: the job's runs as last fetched; `frames`: a clip's take's frames; `exportFrames`: the plan's. */
export function exportProgress(
  job: Pick<Job, "status" | "progress" | "upscale">,
  runs: Run2[],
  frames: (clip: string) => number,
  shot: (clip: string) => number,
  exportFrames: number,
): { pct: number; line: string; tail: string } {
  const up = job.upscale?.runs ?? [];
  const waiting = !!job.upscale?.waiting;
  const at = up.map((u) => runs.find((r) => r.id === u.run_id));
  const size = up.map((u, i) => frames(u.clip) || at[i]?.progress?.of || 1);
  const upTotal = size.reduce((a, b) => a + b, 0);
  const upDone = waiting
    ? at.reduce((a, r, i) => {
        if (r?.status === "succeeded") return a + size[i];
        const p = r?.progress;
        return a + (p ? Math.min(1, p.step / p.of) * size[i] : 0);
      }, 0)
    : upTotal;
  const pr = job.progress;
  const exTotal = pr?.total ?? exportFrames;
  const exDone = waiting ? 0 : (pr?.frames ?? 0);
  const pct = (100 * (upDone + exDone)) / Math.max(1, upTotal + exTotal);
  // alpha.18 row 4: every frame written (the runner says so as ffmpeg ends) → the file is being stored
  const saving = pr && job.status === "running" && pr.frames >= pr.total;
  if (!waiting || !up.length)
    return {
      pct,
      line: saving ? "Saving" : pr ? `Frame ${pr.frames} / ${pr.total}` : job.status,
      tail: "",
    };
  const f = at.findIndex((r) => r?.status !== "succeeded");
  const k = f < 0 ? up.length - 1 : f;
  const eta = at[k]?.progress?.eta_s;
  return {
    pct,
    line: `Upscaling ${k + 1} / ${up.length} · Shot ${shot(up[k].clip)}`,
    tail: ` · ${upscaleLabel(up[k].model)}${eta ? ` · ${approx(eta)}` : ""}`,
  };
}
