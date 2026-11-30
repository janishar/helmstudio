"use client";
// Upscale (plan 48 phase 1, API 1.124; docs/mock/Upscale.dc.html frames 1-3 and 6; UpscaleDialog): a Gallery video
// take's dialog. The plan (POST …/upscale with plan: true) gives each size's reason and each model's time and peak;
// Size (720p, 1080p, 2×), Model (3B, 7B), the Memory line, More (Tiles: Auto | On | Off), the estimate; Upscale asks
// first when the plan says so (the ask rule). Then the steps from the run's phases, the bar and Stop; queued, what it
// waits for; failed, why (Run tiled when it ran untiled). The result: a wipe to drag over the take and the new one,
// four crops, the size line; Again, Show, Keep.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Square } from "lucide-react";
import { ErrorNote, Modal } from "@/components/kit";
import { useUser } from "@/components/shell";
import { Controls, Seg, Step, useLinked } from "@/components/gallery/revoice";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl, sleep } from "@/lib/format";
import { fraction, isActive } from "@/lib/runs";
import {
  STEPS,
  UPSCALE_WORKFLOWS,
  about,
  estimateText,
  memoryLine,
  resultLine,
  stepStates,
} from "@/lib/upscale";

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
      UPSCALE_WORKFLOWS.map((id) =>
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
  | { at: "asking" }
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
  const [size, setSize] = useState<Size>(at ? "canvas" : "1080p");
  const [model, setModel] = useState<Model>("3b");
  const [tiles, setTiles] = useState<Tiles>("auto");
  const [more, setMore] = useState(false);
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

  const result = stage.at === "result";
  const failed = stage.at === "running" && !!stage.error;
  const title = result
    ? "Upscaled"
    : failed
      ? "Stopped"
      : stage.at === "running"
        ? "Upscaling"
        : "Upscale";
  const to = plan ? `${plan.width}×${plan.height}` : "";
  const heading = (
    <span className="flex min-w-0 items-center gap-2.5">
      {result ? (
        <span className="rvok big">
          <Check size={16} strokeWidth={3} aria-hidden />
        </span>
      ) : (
        !failed && (
          <span className="upi">
            <UpscaleIcon size={16} />
          </span>
        )
      )}
      <h2 className="heading m-0">{title}</h2>
      <span className="mono truncate text-[11px] text-t2">
        {stage.at === "running" && !failed
          ? `${at?.place ?? t.title} · → ${to}`
          : at
            ? `${at.place} · ${t.width}×${t.height} → ${to}`
            : `${t.title} · ${t.width}×${t.height}`}
      </span>
    </span>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      heading={heading}
      width={result ? "w-[min(94vw,660px)]" : "w-[min(94vw,560px)]"}
    >
      <div className="upd flex flex-col gap-3">
        {stage.at === "result" ? (
          <Result
            take={t}
            made={stage.made}
            onAgain={() => setStage({ at: "pick" })}
            onShow={onShow && (() => onShow(stage.made))}
            onClose={onClose}
          />
        ) : stage.at === "running" ? (
          <Running
            run={stage.run}
            plan={plan}
            error={stage.error}
            onStop={() => stop(stage.run)}
            onTiled={
              plan?.tiles === "off" ? () => (setTiles("on"), void go({ tiles: "on" })) : undefined
            }
            onClose={onClose}
          />
        ) : (
          <Pick
            take={t}
            sizes={at ? BOARD_SIZES : SIZES}
            plan={plan}
            size={size}
            model={model}
            tiles={tiles}
            more={more}
            asking={stage.at === "asking"}
            error={error}
            onSize={setSize}
            onModel={setModel}
            onTiles={setTiles}
            onMore={() => setMore((m) => !m)}
            onGo={() =>
              plan?.ask && stage.at !== "asking" ? setStage({ at: "asking" }) : void go()
            }
            onNotNow={() => setStage({ at: "pick" })}
            onClose={onClose}
          />
        )}
      </div>
    </Modal>
  );
}

/** Frame 1: Size, Model, Memory, More (Tiles), the estimate; frame 1C the ask; frame 6A when it does not fit. */
function Pick({
  take: t,
  sizes,
  plan,
  size,
  model,
  tiles,
  more,
  asking,
  error,
  onSize,
  onModel,
  onTiles,
  onMore,
  onGo,
  onNotNow,
  onClose,
}: {
  take: Take;
  sizes: [Size, string][];
  plan: Plan | null;
  size: Size;
  model: Model;
  tiles: Tiles;
  more: boolean;
  asking: boolean;
  error: string;
  onSize: (s: Size) => void;
  onModel: (m: Model) => void;
  onTiles: (t: Tiles) => void;
  onMore: () => void;
  onGo: () => void;
  onNotNow: () => void;
  onClose: () => void;
}) {
  const mem = plan ? memoryLine(plan) : null;
  const admin = !!useUser()?.roles.includes("admin"); // System is admins' (the Memory budget link)
  const why = plan?.reason ?? "";
  return (
    <>
      <div className="uprow">
        <span className="lbx">Size</span>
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
        <span className="mono text-[11px] text-t2">
          {plan ? `${plan.width}×${plan.height}` : ""}
        </span>
      </div>
      <div className="uprow items-start">
        <span className="lbx pt-2.5">Model</span>
        <div className="upms flex-1" role="radiogroup" aria-label="Model">
          {MODELS.map(([v, label]) => {
            const cost = plan?.models.find((m) => m.model === v);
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
                <b>
                  {label}
                  {v === "3b" && <span className="df">DEFAULT</span>}
                </b>
                <span className="mono text-[11px] text-t2">
                  {!cost
                    ? " "
                    : cost.present
                      ? `${about(cost.seconds)} · ${Math.round(cost.peak_gb)} GB`
                      : "Not downloaded: Models"}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      {mem && plan && (
        <div className={`upmem ${mem.look}`}>
          <div className="top2">
            <b>Memory</b>
            <span>{mem.text}</span>
            {plan.tiles === "on" && <span className="mono">tiles</span>}
          </div>
          <div className={`upbar ${mem.look === "bad" ? "over" : ""}`} aria-hidden>
            <i style={{ width: `${mem.width}%` }} />
          </div>
          {mem.look === "bad" && (
            <span className="text-[11px] text-t1b">
              Try a smaller size
              {admin && plan.host && (
                <>
                  {" · "}
                  <Link
                    href={`/system?tab=hosts&host=${encodeURIComponent(plan.host)}`}
                    className="underline"
                  >
                    Memory budget
                  </Link>
                </>
              )}
            </span>
          )}
        </div>
      )}
      {more && (
        <div className="uprow">
          <span className="lbx">Tiles</span>
          <Seg
            label="Tiles"
            value={tiles}
            onChange={onTiles}
            options={[
              ["auto", "Auto"],
              ["on", "On"],
              ["off", "Off"],
            ]}
          />
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {asking && plan ? (
        <div className="ask" role="alertdialog" aria-label="Ask">
          <b>
            Upscale “{t.title}” to {plan.width}×{plan.height}?
          </b>
          <span className="mono text-[11px] text-t2">
            {model.toUpperCase()} · {about(plan.seconds)}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="key h-8 rounded-xl px-4 text-[13px] font-semibold"
              onClick={onGo}
            >
              Upscale
            </button>
            <button type="button" className="chip bevel" onClick={onNotNow}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <button type="button" className="chip mr-auto" aria-expanded={more} onClick={onMore}>
            More
          </button>
          {why && <span className="why">{mem?.look === "bad" ? "Doesn't fit" : why}</span>}
          {plan && !why && (
            <span className="mono text-[11px] text-t2">
              <b className="text-t1">{about(plan.seconds)}</b>
              {estimateText(plan).slice(about(plan.seconds).length)}
            </span>
          )}
          <button type="button" className="chip bevel" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="key h-9 rounded-xl px-[18px] text-[13px] font-semibold"
            disabled={!plan || !!why}
            onClick={onGo}
          >
            Upscale
          </button>
        </div>
      )}
    </>
  );
}

/** Frame 2: the steps from the run's phases, the bar, the time left, Stop and Close (it keeps running); queued,
 * what it waits for; frame 6B: stopped, why, Run tiled. */
function Running({
  run,
  plan,
  error,
  onStop,
  onTiled,
  onClose,
}: {
  run: Run;
  plan: Plan | null;
  error?: string;
  onStop: () => void;
  onTiled?: () => void;
  onClose: () => void;
}) {
  const st = stepStates(run);
  const left = run.progress?.eta_s;
  const queued = run.status === "queued" && !error;
  const failedAt = error
    ? Math.max(0, st.indexOf("run") >= 0 ? st.indexOf("run") : st.lastIndexOf("done") + 1)
    : -1;
  return (
    <>
      {queued ? (
        <div className="rvwait">
          <span className="rvspin" aria-hidden />
          <span>{plan?.after ? `After ${plan.after.title}` : "Waiting for a runner"}</span>
        </div>
      ) : (
        <div className="rvsteps">
          {STEPS.map(([id, label], i) =>
            i === failedAt ? (
              <div key={id} className="rvstep fail" aria-label={`${label} · failed`}>
                <span className="font-bold text-[#ff8a80]" aria-hidden>
                  !
                </span>
                <span>
                  {label}: {error}
                </span>
                <span className="mono" />
              </div>
            ) : (
              <Step key={id} state={error && i > failedAt ? "wait" : st[i]} label={label} />
            ),
          )}
        </div>
      )}
      {!error && !queued && (
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-s4" aria-hidden>
            <span
              className="block h-1.5 rounded-full bg-a1"
              style={{ width: `${Math.round(fraction(run) * 100)}%` }}
            />
          </div>
          {left ? <span className="mono text-[11px] text-t2">{about(left)} left</span> : null}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <span className="mono mr-auto text-[11px] text-t2">{run.host ?? ""}</span>
        {!error && (
          <button type="button" className="chip bevel" onClick={onStop}>
            <Square size={12} aria-hidden /> {queued ? "Cancel" : "Stop"}
          </button>
        )}
        <button type="button" className="chip bevel" onClick={onClose}>
          Close
        </button>
        {error && onTiled && (
          <button
            type="button"
            className="key h-9 rounded-xl px-[18px] text-[13px] font-semibold"
            onClick={onTiled}
          >
            Run tiled
          </button>
        )}
      </div>
    </>
  );
}

/** Frame 3A: a wipe to drag (the take left, the new one right), the player, four crops, the size line; Again, Show,
 * Keep (the take is already saved). */
function Result({
  take: t,
  made,
  onAgain,
  onShow,
  onClose,
}: {
  take: Take;
  made: Take;
  onAgain: () => void;
  onShow?: () => void;
  onClose: () => void;
}) {
  const p = useLinked(2);
  const [x, setX] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || (e.type === "pointermove" && !e.buttons)) return;
    setX(Math.max(0, Math.min(100, (100 * (e.clientX - r.left)) / (r.width || 1))));
  };
  const d = t.video?.duration_s ?? 0;
  const poster = (k: Take) => safeUrl(k.video?.poster_url);
  const spots = ["38% 42%", "62% 55%", "20% 85%", "80% 10%"];
  return (
    <>
      <div
        ref={box}
        className="upcmp"
        role="slider"
        aria-label="Wipe"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(x)}
        tabIndex={0}
        onPointerDown={drag}
        onPointerMove={drag}
        onKeyDown={(e) =>
          (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
          setX((v) => Math.max(0, Math.min(100, v + (e.key === "ArrowLeft" ? -5 : 5))))
        }
      >
        {[t, made].map((k, i) => (
          <video
            key={k.id}
            ref={p.ref(i)}
            src={safeUrl(k.url)}
            poster={poster(k)}
            muted={i === 0}
            playsInline
            preload="auto"
            onTimeUpdate={i === 0 ? p.onTime : undefined}
            onEnded={i === 0 ? p.stop : undefined}
            style={{ clipPath: i === 0 ? `inset(0 ${100 - x}% 0 0)` : `inset(0 0 0 ${x}%)` }}
          />
        ))}
        <span className="wl" style={{ left: `${x}%` }} />
        <span className="la" style={{ left: 10 }}>
          draft
        </span>
        <span className="la" style={{ right: 10 }}>
          upscaled
        </span>
      </div>
      <Controls p={p} d={d} />
      <div className="upcrops" aria-hidden>
        {[t, made].flatMap((k, i) =>
          spots.map((at) => (
            <span
              key={`${i}${at}`}
              className="upcrop"
              style={{ backgroundImage: `url(${poster(k)})`, backgroundPosition: at }}
            >
              <span>{i ? "upscaled" : "draft"}</span>
            </span>
          )),
        )}
      </div>
      <div className="rvsum">
        <span className="rvok">
          <Check size={11} strokeWidth={3} aria-hidden />
        </span>
        <span>{resultLine(t, made, made.made_with?.render_s ?? undefined)}</span>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <button type="button" className="chip bevel" onClick={onAgain}>
          Again
        </button>
        {onShow && (
          <button type="button" className="chip bevel" onClick={onShow}>
            Show
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          className="key h-9 rounded-xl px-[18px] text-[13px] font-semibold"
          onClick={onClose}
        >
          Keep
        </button>
      </div>
    </>
  );
}
