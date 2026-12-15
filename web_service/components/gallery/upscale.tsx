"use client";
// Upscale (plan 48 phase 1, API 1.124; docs/mock/Upscale.dc.html frames 1-3 and 6; UpscaleDialog): a Gallery video
// take's dialog. The plan (POST …/upscale with plan: true) gives each size's reason and each model's time and peak;
// Size (720p, 1080p, 2×), Model (3B, 7B), the Memory line, More (Tiles: Auto | On | Off), the estimate; Upscale asks
// first when the plan says so (the ask rule). Then the steps from the run's phases, the bar and Stop; queued, what it
// waits for; failed, why (Run tiled when it ran untiled). The result: a wipe to drag over the take and the new one,
// four crops, the size line; Again, Show, Keep.
import { useHostLabel } from "@/components/create/memory-chip";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Square } from "lucide-react";
import { ErrorNote, Modal, ModelsLink } from "@/components/kit";
import { openMenu } from "@/components/context-menu";
import { CompareView } from "@/components/create/compare";
import { useUser } from "@/components/shell";
import { Step } from "@/components/gallery/revoice";
import { api, message, ok, type S } from "@/lib/api";
import { sleep } from "@/lib/format";
import { fraction, isActive } from "@/lib/runs";
import { STEPS, SEEDVR2_WORKFLOWS, about, memoryLine, resultLine, stepStates } from "@/lib/upscale";

type Take = S<"Take">;
type Run = S<"Run">;
type Plan = S<"UpscalePlan">;
type Size = "canvas" | "720p" | "1080p" | "2x";
type Model = "3b" | "7b";
type Tiles = "auto" | "on" | "off";

/** The upscale glyph (UpscaleDialog, ContextMenu): two corners pulled apart. */
export const UpscaleIcon = ({ className, size = 16 }: { className?: string; size?: number }) => (
  <svg
    aria-hidden
    className={className}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);

/** API 1.124: the upscale workflows studio answers (never listed: asked for one by one); null while unknown. */
export function useUpscaleFlows(): string[] | null {
  const [flows, setFlows] = useState<string[] | null>(null);
  useEffect(() => {
    let stop = false;
    Promise.all(
      SEEDVR2_WORKFLOWS.map((id) =>
        api
          .GET("/v1/studio/workflows/{workflow_id}", { params: { path: { workflow_id: id } } })
          .then(
            (r) => (r.data ? id : null),
            () => null,
          ),
      ),
    ).then((ids) => !stop && setFlows(ids.filter((id): id is string => id !== null)));
    return () => void (stop = true);
  }, []);
  return flows;
}

type Stage =
  | { at: "pick" }
  | { at: "running"; run: Run; error?: string }
  | { at: "result"; run: Run; made: Take };

const SIZES: [Size, string][] = [
  ["720p", "720p"],
  ["1080p", "1080p"],
  ["2x", "2×"],
];
/** From Magic (frame 1A): the canvas first, the default. */
const BOARD_SIZES: [Size, string][] = [
  ["canvas", "Canvas"],
  ["1080p", "1080p"],
  ["2x", "2×"],
];

type Body = { size: Size; model: Model; tiles: Tiles; plan?: boolean };
/** API 1.124 (phase 2): opened from a Magic shot: its place ("The Lost Lamb · Shot 1"), the block route's plan and
 * run (its id; "" when a match on the block was reused: nothing ran). */
export type UpscaleAt = {
  place: string;
  plan: (body: Body) => Promise<Plan>;
  start: (body: Body) => Promise<string>;
};
const MODELS: [Model, string][] = [
  ["3b", "SeedVR2 3B"],
  ["7b", "SeedVR2 7B"],
];

/** The Upscale dialog of a video take; `onMade`: the new take landed (the Gallery puts it next to the original);
 * `onShow`: Show (selects it). */
export function UpscaleDialog({
  take: t,
  at,
  onClose,
  onMade,
  onShow,
}: {
  take: Take;
  at?: UpscaleAt;
  onClose: () => void;
  onMade: (made: Take) => void;
  onShow?: (made: Take) => void;
}) {
  const hostLabel = useHostLabel();
  const [size, setSize] = useState<Size>(at ? "canvas" : "1080p");
  const [model, setModel] = useState<Model>("3b");
  const [tiles, setTiles] = useState<Tiles>("auto");
  const admin = !!useUser()?.roles.includes("admin"); // System is admins' (the Memory budget link)
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [stage, setStage] = useState<Stage>({ at: "pick" });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const body = { size, model, tiles };
  useEffect(() => {
    let stop = false;
    (at
      ? at.plan({ size, model, tiles, plan: true })
      : ok(
          api.POST("/v1/studio/takes/{take_id}/upscale", {
            params: { path: { take_id: t.id } },
            body: { size: size as Exclude<Size, "canvas">, model, tiles, plan: true },
          }),
        )
    ).then(
      (p) => {
        if (stop) return;
        const got = p as Plan;
        setError("");
        setPlan(got);
        // the default size greyed for this take (Already … or bigger): the first one that is not
        const named = got.sizes.find((s) => s.size === size);
        const free = got.sizes.find((s) => !s.reason);
        if (named?.reason && free && free.size !== size) setSize(free.size);
      },
      (e) => !stop && setError(message(e)),
    );
    return () => void (stop = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `at` is the opener's, made each render
  }, [t.id, size, model, tiles]);

  async function follow(run: Run) {
    setStage({ at: "running", run });
    try {
      // ponytail: polls the run each second, as Revoice does; the session stream could carry it if this matters
      while (isActive(run.status)) {
        await sleep(1000);
        if (!alive.current) return;
        run = await ok(
          api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: run.id } } }),
        );
        if (alive.current) setStage({ at: "running", run });
      }
      const id = run.outputs[0]?.take_id;
      if (run.status !== "succeeded" || !id)
        return setStage({ at: "running", run, error: run.error ?? `The run ${run.status}.` });
      const made = await ok(
        api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } }),
      );
      if (!alive.current) return;
      onMade(made);
      setStage({ at: "result", run, made });
    } catch (e) {
      if (alive.current) setStage({ at: "running", run, error: message(e) });
    }
  }

  async function go(over?: Partial<typeof body>) {
    setError("");
    try {
      if (at) {
        const id = await at.start({ ...body, ...over });
        if (!id) return onClose(); // an upscale on the block with that key: pinned, nothing ran
        const run = await ok(
          api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: id } } }),
        );
        return void follow(run);
      }
      const b = { ...body, ...over };
      const run = (await ok(
        api.POST("/v1/studio/takes/{take_id}/upscale", {
          params: { path: { take_id: t.id } },
          body: { ...b, size: b.size as Exclude<Size, "canvas"> },
        }),
      )) as Run;
      void follow(run);
    } catch (e) {
      setStage({ at: "pick" });
      setError(message(e));
    }
  }

  const stop = (run: Run) =>
    void api
      .POST("/v1/studio/runs/{run_id}/cancel", { params: { path: { run_id: run.id } } })
      .catch(() => undefined);

  // TakeDialogs G17 (open point 12 a): no confirm; the key says the time, each model Fits or Too big
  const result = stage.at === "result";
  const failed = stage.at === "running" && !!stage.error;
  const name = at?.place ?? t.title;
  const heading = (
    <span className="flex min-w-0 items-baseline gap-2">
      <span>Upscale</span>
      <span className="mono truncate text-meta font-normal text-t2">
        {result ? name : `${name} · ${t.width}×${t.height}`}
      </span>
    </span>
  );
  const mem = plan ? memoryLine(plan) : null;
  const why = plan?.reason ?? "";
  const tilesMenu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: "Tiles",
      items: (
        [
          ["auto", "Auto"],
          ["on", "On"],
          ["off", "Off"],
        ] as const
      ).map(([v, label]) => ({ label, checked: tiles === v, onPick: () => setTiles(v) })),
    });
  const foot =
    stage.at === "result"
      ? {
          cancel: false as const,
          actions: (
            <>
              <button
                type="button"
                className="ghost h-key"
                onClick={() => setStage({ at: "pick" })}
              >
                Again
              </button>
              {onShow && (
                <button type="button" className="ghost h-key" onClick={() => onShow(stage.made)}>
                  Show
                </button>
              )}
              <button type="button" className="key" onClick={onClose}>
                Done
              </button>
            </>
          ),
        }
      : stage.at === "running"
        ? {
            status: stage.error || !stage.run.host ? "" : hostLabel(stage.run.host),
            cancel: "Close",
            actions: stage.error ? (
              plan?.tiles === "off" && (
                <button
                  type="button"
                  className="key"
                  onClick={() => (setTiles("on"), void go({ tiles: "on" }))}
                >
                  Run tiled
                </button>
              )
            ) : (
              <button type="button" className="chip" onClick={() => stop(stage.run)}>
                <Square size={12} aria-hidden /> {stage.run.status === "queued" ? "Cancel" : "Stop"}
              </button>
            ),
          }
        : {
            status: (
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  className="chip h-chip-sm"
                  aria-haspopup="menu"
                  onClick={tilesMenu}
                >
                  <span className="text-t2">Tiles</span>
                  {tiles === "auto" ? "Auto" : tiles === "on" ? "On" : "Off"} ▾
                </button>
                {why && (
                  <span className="why">
                    {mem?.look === "bad" ? mem.text : why}
                    {mem?.look === "bad" && admin && plan?.host && (
                      <>
                        {" · "}
                        <Link
                          href={`/settings?tab=hosts&host=${encodeURIComponent(plan.host)}`}
                          className="lk"
                        >
                          Memory budget
                        </Link>
                      </>
                    )}
                  </span>
                )}
                {plan?.after && !why && <span>after {plan.after.title}</span>}
              </span>
            ),
            actions: (
              <button
                type="button"
                className="key"
                disabled={!plan || !!why}
                onClick={() => void go()}
              >
                Upscale{plan && !why ? ` · ${about(plan.seconds)}` : ""}
              </button>
            ),
          };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        result ? "Upscaled" : failed ? "Stopped" : stage.at === "running" ? "Upscaling" : "Upscale"
      }
      heading={heading}
      width={result ? "w-[min(94vw,760px)]" : "w-[min(94vw,600px)]"}
      foot={foot}
    >
      <div className="upd flex flex-col gap-3">
        {stage.at === "result" ? (
          <div className="flex h-[min(56vh,460px)] flex-col">
            <CompareView
              a={t}
              b={stage.made}
              aLabel={`Original ${t.width}×${t.height}`}
              bLabel={`Upscaled ${stage.made.width}×${stage.made.height}`}
            />
            <span className="mono pt-2 text-meta text-t2">
              {resultLine(t, stage.made, stage.made.made_with?.render_s ?? undefined)}
            </span>
          </div>
        ) : stage.at === "running" ? (
          <Running run={stage.run} plan={plan} error={stage.error} />
        ) : (
          <Pick
            sizes={at ? BOARD_SIZES : SIZES}
            plan={plan}
            size={size}
            model={model}
            error={error}
            onSize={setSize}
            onModel={setModel}
          />
        )}
      </div>
    </Modal>
  );
}

/** G17 Pick: Size with the size it makes; each model's time and peak with Fits or Too big (not downloaded: Models). */
function Pick({
  sizes,
  plan,
  size,
  model,
  error,
  onSize,
  onModel,
}: {
  sizes: [Size, string][];
  plan: Plan | null;
  size: Size;
  model: Model;
  error: string;
  onSize: (s: Size) => void;
  onModel: (m: Model) => void;
}) {
  return (
    <>
      <div className="uprow">
        <div className="seg" role="group" aria-label="Size">
          {sizes.map(([v, label]) => {
            const off = plan?.sizes.find((s) => s.size === v)?.reason ?? undefined;
            return (
              <button
                key={v}
                type="button"
                aria-pressed={v === size}
                aria-disabled={off ? true : undefined}
                title={off}
                onClick={() => !off && onSize(v)}
              >
                {label}
              </button>
            );
          })}
        </div>
        <span className="mono text-meta text-t2">
          {plan ? `${plan.width} × ${plan.height}` : ""}
        </span>
      </div>
      <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Model">
        {MODELS.map(([v, label]) => {
          const cost = plan?.models.find((m) => m.model === v);
          const budget = plan?.budget_gb ?? null;
          const fit = !cost?.present || budget === null ? null : cost.peak_gb <= budget;
          return (
            <button
              key={v}
              type="button"
              className="upm"
              role="radio"
              aria-checked={v === model}
              aria-disabled={cost && !cost.present ? true : undefined}
              onClick={() => onModel(v)}
            >
              <b>{label}</b>
              <span className="mono text-meta text-t2">
                {cost?.present ? `${about(cost.seconds)} · ${Math.round(cost.peak_gb)} GB` : ""}
              </span>
              <span className="grow" />
              {cost && !cost.present && <ModelsLink model="seedvr2" />}
              {fit !== null && cost && budget !== null && (
                <>
                  {/* G17 After: its peak against the memory budget on its own line, red past it */}
                  <span className="basis-full" />
                  <span className={`upbar ${fit ? "" : "over"}`}>
                    <i
                      style={{
                        width: `${Math.round(Math.min(cost.peak_gb / budget, 1) * 1000) / 10}%`,
                      }}
                    />
                  </span>
                  <span className={`tag ${fit ? "" : "text-bad"}`}>{fit ? "Fits" : "Too big"}</span>
                </>
              )}
            </button>
          );
        })}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  );
}

/** G17 Running: the steps from the run's phases, the bar, "40% · 1:50 left"; queued, what it waits for; stopped, why. */
function Running({ run, plan, error }: { run: Run; plan: Plan | null; error?: string }) {
  const st = stepStates(run);
  const left = run.progress?.eta_s;
  const queued = run.status === "queued" && !error;
  const pct = Math.round(fraction(run) * 100);
  if (error)
    return (
      <p role="alert" className="m-0 text-ui">
        Stopped · {error}
      </p>
    );
  return (
    <>
      {queued ? (
        <div className="rvwait">
          <span className="rvspin" aria-hidden />
          <span>{plan?.after ? `After ${plan.after.title}` : "Waiting for a runner"}</span>
        </div>
      ) : (
        <div className="rvsteps">
          {STEPS.map(([id, label], i) => (
            <Step key={id} state={st[i]} label={label} />
          ))}
        </div>
      )}
      {!queued && (
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-s4" aria-hidden>
            <span className="block h-1.5 rounded-full bg-a1" style={{ width: `${pct}%` }} />
          </div>
          <span className="mono text-meta text-t2">
            {pct}%{left ? ` · ${about(left)} left` : ""}
          </span>
        </div>
      )}
    </>
  );
}
