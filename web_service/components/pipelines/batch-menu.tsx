"use client";
// A batch's look and actions, shared by the Batches table and the batch page (plan 62 P8; RedesignPipelinesEntry P1,
// P2, P6; RedesignTimelinePipelinesDeep PD8): its state as a dot and a word, its rows as one bar in segments, the one
// main button its state asks for (Pick · 4, Retry failed, Resume, Open collection, Run again) and its ⋯ / right-click
// menu (Open ↵, Pick, Retry failed, Pause, Run again, Copy id, Stop), with Run again's and Stop's dialogs.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Images,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
} from "lucide-react";
import { key, menuGroups, type Menu } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { api, message, ok, type S } from "@/lib/api";
import {
  batchState,
  canPause,
  canResume,
  canRetry,
  canStop,
  minLeft,
  retryFailedRows,
} from "@/lib/batches";
import { canPick } from "@/lib/pipeline-run";

type Batch = S<"Batch">;

/** Pause, Resume or Stop: the batch as it is now. */
export function controlBatch(id: string, op: "pause" | "resume" | "stop") {
  const p = { params: { path: { batch_id: id } } };
  if (op === "pause") return api.POST("/v1/studio/batches/{batch_id}/pause", p);
  if (op === "resume") return api.POST("/v1/studio/batches/{batch_id}/resume", p);
  return api.POST("/v1/studio/batches/{batch_id}/stop", p);
}

const ended = (b: Batch) => ["done", "failed", "stopped"].includes(b.status);
/** Retry failed: it has failed rows that can run again. */
export const retryable = (b: Batch) =>
  !!b.counts.failed && canRetry(b, { status: "failed" } as S<"BatchRow">);
/** Run again: a pipeline batch that has ended. */
export const canAgain = (b: Batch) => !!b.pipeline_id && ended(b);

/** The state as a dot and one word (Waiting warn, Running linked, Failed bad, the rest t2). */
export function StateDot({ batch }: { batch: Batch }) {
  const s = batchState(batch);
  return (
    <span className={`sdot ${s.tone}`} title={batch.reason ?? undefined}>
      {s.label}
    </span>
  );
}

/** Rows as one bar (done, running, waiting, failed, the rest) and "12/20" rows done. */
export function RowsBar({ counts: c, tall }: { counts: S<"BatchCounts">; tall?: boolean }) {
  const left = c.total - c.succeeded - c.running - (c.waiting ?? 0) - c.failed;
  const bar = (
    // tall: the batch page's own bar, in a column (flex: none, or .sbar's grow takes the page's height)
    <span className="sbar" style={tall ? { height: 10, flex: "none" } : undefined} aria-hidden>
      {(
        [
          ["sb-done", c.succeeded],
          ["sb-run", c.running],
          ["sb-wait", c.waiting ?? 0],
          ["sb-fail", c.failed],
          ["", left],
        ] as const
      ).map(([k, n], i) => (n > 0 ? <i key={i} className={k} style={{ flex: n }} /> : null))}
    </span>
  );
  if (tall) return bar;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {bar}
      <span className="mono text-meta whitespace-nowrap text-t2">
        {c.succeeded}/{c.total}
      </span>
    </span>
  );
}

/** A batch's actions: its menu, its main button and the dialogs they open. `put` takes the batch as it is after an
 * action; `onRow` each row a Retry failed sent back (the batch page shows it at once). */
export function useBatchActs({
  put,
  onError,
  onRow,
}: {
  put: (b: Batch) => void;
  onError: (m: string) => void;
  onRow?: (r: S<"BatchRow">) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [again, setAgain] = useState<{ b: Batch; how: "same" | "again" } | null>(null);
  const [stopping, setStopping] = useState<Batch | null>(null);

  async function run(b: Batch, what: string, f: () => Promise<void>) {
    setBusy(`${b.id}:${what}`);
    onError("");
    try {
      await f();
    } catch (e) {
      onError(message(e));
    } finally {
      setBusy("");
    }
  }
  const control = (b: Batch, op: "pause" | "resume" | "stop") =>
    run(b, op, async () => put(await ok(controlBatch(b.id, op))));
  /** Retry failed: each failed row, then the batch as it is now. */
  const retryFailed = (b: Batch) =>
    run(b, "retry", async () => {
      const errors = await retryFailedRows(b, onRow);
      put(
        await ok(
          api.GET("/v1/studio/batches/{batch_id}", { params: { path: { batch_id: b.id } } }),
        ),
      );
      if (errors.length) onError(errors.join(" · "));
    });
  /** Run again: a new batch of the source's snapshot, rows and seeds; `same` reuses its decisions. */
  const runAgain = (b: Batch, decisions: "same" | "again") =>
    run(b, "again", async () => {
      const x = await ok(
        api.POST("/v1/studio/batches/{batch_id}/again", {
          params: { path: { batch_id: b.id } },
          body: { decisions },
        }),
      );
      setAgain(null);
      router.push(`/pipelines/batches/${x.id}`);
    });

  const working = (b: Batch) => (busy.startsWith(`${b.id}:`) ? "Working" : undefined);
  /** The ⋯ and right-click menu; `page`: on the batch's own page (no Open, Pick or Pause: the header has them). */
  const menu = (b: Batch, page = false): Menu & { title: string } => ({
    title: b.title,
    items: menuGroups({
      open: page
        ? []
        : [
            {
              id: "batch.open",
              label: "Open",
              icon: ArrowRight,
              keys: key("Enter"),
              onPick: () => router.push(`/pipelines/batches/${b.id}`),
            },
          ],
      run: [
        !page && {
          id: "batch.pick",
          label: "Pick",
          icon: Check,
          off: canPick(b) && b.pipeline_id ? undefined : "No row waits for a pick",
          onPick: () => router.push(`/pipelines/batches/${b.id}/review`),
        },
        {
          id: "batch.retry",
          label: "Retry failed",
          icon: RotateCcw,
          off: retryable(b) ? working(b) : "No failed rows",
          onPick: () => void retryFailed(b),
        },
        !page &&
          (canResume(b)
            ? {
                id: "batch.resume",
                label: "Resume",
                icon: Play,
                off: working(b),
                onPick: () => void control(b, "resume"),
              }
            : {
                id: "batch.pause",
                label: "Pause",
                icon: Pause,
                off: canPause(b) ? working(b) : ended(b) ? "Ended" : "Not running",
                onPick: () => void control(b, "pause"),
              }),
        {
          id: "batch.again",
          label: "Run again",
          icon: Repeat,
          off: canAgain(b) ? undefined : b.pipeline_id ? "Not ended" : "Pipeline batches only",
          onPick: () => setAgain({ b, how: "same" }),
        },
      ],
      organise: [
        {
          id: "batch.copy_id",
          label: "Copy id",
          icon: Copy,
          onPick: () => void navigator.clipboard?.writeText(b.id),
        },
      ],
      end: [
        {
          id: "batch.stop",
          label: "Stop",
          icon: Square,
          danger: true,
          off: canStop(b) ? undefined : "Ended",
          onPick: () => setStopping(b),
        },
      ],
    }),
  });

  /** The one main button its state asks for; `big`: the page header's 40 px key, else a table row's small chip. */
  function primary(b: Batch, big = false) {
    const sm = big ? "h-key px-[18px]" : "h-chip-sm px-3 text-ui";
    const chip = `chip ${sm}`;
    if (canPick(b) && b.pipeline_id)
      return (
        <Link
          href={`/pipelines/batches/${b.id}/review`}
          className={`key ${sm} inline-flex items-center`}
        >
          Pick · {b.counts.waiting}
        </Link>
      );
    if (retryable(b))
      return (
        <button
          type="button"
          className={chip}
          disabled={!!working(b)}
          onClick={() => void retryFailed(b)}
        >
          Retry failed
        </button>
      );
    if (canResume(b))
      return (
        <button
          type="button"
          className={chip}
          disabled={!!working(b)}
          onClick={() => void control(b, "resume")}
        >
          Resume
        </button>
      );
    if (b.status === "done")
      return (
        <Link
          href={`/gallery?batch=${encodeURIComponent(b.id)}`}
          className={big ? `key ${sm} inline-flex items-center` : chip}
        >
          Open collection
        </Link>
      );
    if (canAgain(b))
      return (
        <button type="button" className={chip} onClick={() => setAgain({ b, how: "same" })}>
          Run again
        </button>
      );
    const eta = !big && minLeft(b);
    return eta ? <span className="mono text-meta text-t2">{eta}</span> : null;
  }

  const dialogs = (
    <>
      <Modal
        open={!!again}
        onClose={() => setAgain(null)}
        title={`Run again · ${again?.b.title ?? ""}`}
        width="w-[min(92vw,420px)]"
        foot={{
          status: "Same version · rows · seeds · picks asked again",
          actions: (
            <button
              type="button"
              className="key h-key px-[18px]"
              disabled={!!again && busy === `${again.b.id}:again`}
              onClick={() => again && void runAgain(again.b, again.how)}
            >
              Run again
            </button>
          ),
        }}
      >
        <div role="radiogroup" aria-label="Decisions" className="grid grid-cols-2 gap-2">
          {(
            [
              ["same", "Same decisions", "No model asked"],
              ["again", "Decide again", "Every model asked"],
            ] as const
          ).map(([v, t, sub]) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={again?.how === v}
              className={`flex flex-col items-start gap-0.5 rounded-field px-3 py-2.5 text-left ${again?.how === v ? "bg-s5 shadow-[inset_0_0_0_1px_var(--ln)]" : "bg-s3"}`}
              onClick={() => setAgain((a) => a && { ...a, how: v })}
            >
              <b className="text-ui font-semibold">{t}</b>
              <small className="text-meta text-t2">{sub}</small>
            </button>
          ))}
        </div>
      </Modal>
      <Modal
        open={!!stopping}
        onClose={() => setStopping(null)}
        title={`Stop ${stopping?.title ?? ""}?`}
        foot={{
          cancel: "Keep running",
          actions: (
            <button
              type="button"
              className="danger h-key"
              disabled={!!stopping && busy === `${stopping.id}:stop`}
              onClick={() => {
                const b = stopping;
                setStopping(null);
                if (b) void control(b, "stop");
              }}
            >
              Stop
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">
          Unfinished rows are cancelled. Done rows and takes stay.
        </p>
      </Modal>
    </>
  );

  return { busy, menu, primary, dialogs, control, retryFailed, setAgain };
}

/** A row's menu (PD10), by the row's right-click and the Assistant: Open row ↵ (its execution), Open takes, Pick,
 * Retry, Copy id (its run's). */
export function rowMenu(
  b: Batch,
  r: S<"BatchRow">,
  a: {
    go: (href: string) => void;
    open: (ids: string[]) => void;
    retry: (r: S<"BatchRow">) => void;
    busy?: boolean;
  },
): Menu & { title: string } {
  const at = `/pipelines/batches/${b.id}`;
  return {
    title: `Row ${r.row}`,
    items: menuGroups({
      open: [
        !!b.pipeline_id && {
          id: "row.open",
          label: "Open row",
          icon: ArrowRight,
          keys: key("Enter"),
          onPick: () => a.go(`${at}/rows/${r.row}`),
        },
        {
          id: "row.open_takes",
          label: "Open takes",
          icon: Images,
          off: r.take_ids.length ? undefined : "No takes yet",
          onPick: () => a.open(r.take_ids),
        },
      ],
      run: [
        !!b.pipeline_id && {
          id: "row.pick",
          label: "Pick",
          icon: Check,
          off: r.status === "waiting" && canPick(b) ? undefined : "Not waiting for a pick",
          onPick: () => a.go(`${at}/review#row-${r.row}`),
        },
        {
          id: "row.retry",
          label: "Retry",
          icon: RotateCcw,
          off: canRetry(b, r) ? (a.busy ? "Working" : undefined) : "Not failed",
          onPick: () => a.retry(r),
        },
      ],
      organise: [
        {
          id: "row.copy_id",
          label: "Copy id",
          icon: Copy,
          off: r.run_id ? undefined : "No run yet",
          onPick: () => void navigator.clipboard?.writeText(r.run_id ?? ""),
        },
      ],
    }),
  };
}
