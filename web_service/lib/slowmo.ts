// Slow-mo (API 1.168, contracts/README.md "Slow-mo"; plan 79, board docs/mock/SlowmoFill.dc.html): a slowed video
// clip's new frames by RIFE or GIMM-VFI, rendered as a fill version from its original take. The popup's choice, its
// device memory, a version's words and the fill route's plan.
import { useEffect, useRef } from "react";
import { api, ok, type S } from "@/lib/api";
import { about } from "@/lib/upscale";

export type Fill = S<"SlowmoFill">;
export type FillPlan = S<"FillPlan">;
export type SlowmoModel = "rife" | "gimm";
/** The popup's pick: repeat (frames repeated, as before) or a model. */
export type FillPick = "repeat" | SlowmoModel;

export const MODEL_NAME: Record<SlowmoModel, string> = { rife: "RIFE", gimm: "GIMM-VFI" };
const LAST = "helm.slowmo.last"; // the device's last pick (open point 1b)
const GROUP = "helm.slowmo.group"; // a plain drag's group (open point 11a)

/** The device's last pick, RIFE until one is made. */
export function lastPick(): FillPick {
  try {
    const v = localStorage.getItem(LAST);
    return v === "repeat" || v === "rife" || v === "gimm" ? v : "rife";
  } catch {
    return "rife";
  }
}
export function rememberPick(p: FillPick) {
  try {
    localStorage.setItem(LAST, p);
  } catch {
    /* private mode: nothing kept */
  }
}
/** A plain drag's first group: Slow-mo until the other is picked on this device. */
export function lastGroup(): "slowmo" | "other" {
  try {
    return localStorage.getItem(GROUP) === "other" ? "other" : "slowmo";
  } catch {
    return "slowmo";
  }
}
export function rememberGroup(g: "slowmo" | "other") {
  try {
    localStorage.setItem(GROUP, g);
  } catch {
    /* private mode */
  }
}

/** "0.5×" */
export const rateWords = (r: number) => `${+r.toFixed(2)}×`;
/** "RIFE · 0.5×" (a version's name in the menu and the confirm). */
export const versionName = (f: Pick<Fill, "model" | "rate">) =>
  `${MODEL_NAME[f.model]} · ${rateWords(f.rate)}`;

/** The popup's line for a model: its estimate, or why it cannot run (greyed). */
export function modelLine(plan: FillPlan | null, m: SlowmoModel): { text: string; off: boolean } {
  const c = plan?.models.find((x) => x.model === m);
  if (!c) return { text: "", off: false };
  if (c.reason) return { text: c.reason, off: true };
  return { text: about(c.seconds), off: false };
}

/** The pick the popup starts on: the device's last, else the next that can run, else Repeat frames (SF2). */
export function startPick(plan: FillPlan | null): FillPick {
  const want = lastPick();
  const can = (m: SlowmoModel) => !modelLine(plan, m).off;
  if (want === "repeat" || !plan) return want;
  if (can(want)) return want;
  return (["rife", "gimm"] as const).find(can) ?? "repeat";
}

/** The fill route's plan for a span (nothing runs). */
export async function fillPlan(
  takeId: string,
  span: { in: number; out: number; frames: number; fps: number },
): Promise<FillPlan> {
  return ok(
    api.POST("/v1/studio/takes/{take_id}/fill", {
      params: { path: { take_id: takeId } },
      body: { ...span, plan: true },
    }),
  ) as Promise<FillPlan>;
}

/** Try again: the fill run for a failed version's key, in the sequence's or board's session. */
export async function fillAgain(
  takeId: string,
  f: Fill,
  at: { timeline_id: string } | { board_id: string },
) {
  return ok(
    api.POST("/v1/studio/takes/{take_id}/fill", {
      params: { path: { take_id: takeId } },
      body: { model: f.model, in: f.in, out: f.out, frames: f.frames, fps: f.fps, ...at },
    }),
  );
}

/** Delete unused: the original's fill versions no clip or block plays. */
export async function deleteUnused(takeId: string) {
  return ok(
    api.DELETE("/v1/studio/takes/{take_id}/fills", {
      params: { path: { take_id: takeId }, query: { unused: true } },
    }),
  );
}

/** "1.2 GB", "340 MB" */
export const sizeWords = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

/** A clip's or block's state from its fills: its own (current) one, and the badge it shows. */
export function fillState(fills: Fill[] | undefined): {
  own?: Fill;
  badge?: { text: string; look: "run" | "ok" | "bad"; title?: string; pct?: number };
} {
  const own = fills?.find((f) => f.current);
  if (!own) return {};
  const name = MODEL_NAME[own.model];
  switch (own.state) {
    case "ready":
      return { own, badge: { text: name, look: "ok" } };
    case "waiting":
      return { own, badge: { text: "Waiting", look: "run", pct: 0 } };
    case "running": {
      const pct = Math.round((own.progress ?? 0) * 100);
      return { own, badge: { text: `${name} ${pct}%`, look: "run", pct } };
    }
    default:
      return { own, badge: { text: "! Fill failed", look: "bad", title: own.error ?? undefined } };
  }
}

/** Whether any clip or block waits for or renders its fill (the editor polls while one does). */
export const filling = (fills: Record<string, Fill[]> | undefined) =>
  Object.values(fills ?? {}).some((l) =>
    l.some((f) => f.current && (f.state === "waiting" || f.state === "running")),
  );

/** The fill workflows (studio's gallery.FillWorkflows). */
const FILL_WORKFLOWS = ["fill", "echo-fill"];
const WATCH_MS = 5000;

/** The caller's open fill runs of `takes` in any session (GET /v1/studio/queue): their ids, sorted, joined. */
export async function openFills(takes: string[]): Promise<string> {
  const q = await ok(api.GET("/v1/studio/queue"));
  return q.runs
    .filter((r) => {
      const src = (r.inputs as Record<string, unknown>)["fill.source"] as { take_id?: string } | undefined;
      return FILL_WORKFLOWS.includes(r.workflow_id) && !!src?.take_id && takes.includes(src.take_id);
    })
    .map((r) => r.id)
    .sort()
    .join(",");
}

/** alpha.18 row 8: a fill run of a slowed clip's or shot's take starts or ends in another session (a board's, a
 * sequence's, the fill route's): `reload` once the caller's open fill runs of `takes` change. Session events only
 * reach the surface whose session holds the run. ponytail: polls the queue every 5 s while a slowed one is shown;
 * an owner-wide run stream if that ever costs. */
export function useFillWatch(takes: string[], reload: () => unknown) {
  const key = [...new Set(takes)].sort().join(",");
  const fn = useRef(reload);
  useEffect(() => {
    fn.current = reload;
  }, [reload]);
  useEffect(() => {
    if (!key) return;
    const ids = key.split(",");
    let last: string | undefined;
    let gone = false;
    const tick = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      openFills(ids).then(
        (now) => {
          if (gone) return;
          if (last !== undefined && now !== last) void Promise.resolve(fn.current()).catch(() => undefined);
          last = now;
        },
        () => undefined,
      );
    };
    tick();
    const t = setInterval(tick, WATCH_MS);
    return () => {
      gone = true;
      clearInterval(t);
    };
  }, [key]);
}
