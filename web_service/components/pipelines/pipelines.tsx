"use client";
// Pipelines (docs/mock/Pipelines.dc.html, plan 7.2): the saved pipelines (search, filter chips, a card each with its
// chain of nodes and its last batch), the selected pipeline's panel (its steps, its Memory box with Open memory, Run,
// Open graph, Duplicate; Rename and Delete in the ⋯ menu by its title: owner's Q12), New pipeline and New batch, and the Recent batches table (the 4 newest; All
// batches shows the rest). The "Models it
// will load" box lists each step's workflow and each model a node names, and whether remote calls are on (a listed
// pipeline carries no resolved models: auto stays "auto"); the cards' tags mark a director ("chat") and remote calls.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  Images,
  MoreHorizontal,
  Pencil,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { EmptyState, ErrorNote, Info, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { MemoryDialog, useMemory } from "@/components/pipelines/memory";
import { NewBatch } from "@/components/pipelines/new-batch";
import { useScreenTools } from "@/components/assistant/tools";
import { listTools, type Draft } from "@/components/pipelines/assistant";
import { useUser } from "@/components/shell";
import { api, message, ok, type S } from "@/lib/api";
import {
  BATCH_PAGE,
  batchState,
  canPause,
  canResume,
  canRetry,
  doneRows,
  retryFailedRows,
} from "@/lib/batches";
import { when } from "@/lib/format";
import { useHydrated } from "@/lib/hydrated";
import {
  blankPipeline,
  facts,
  isAgent,
  KIND_NAMES,
  nodeLabel,
  order,
  type PDoc,
} from "@/lib/pipeline";
import { followEvents } from "@/lib/runs";

type Batch = S<"Batch">;
type Pipeline = S<"Pipeline">;

/** The batches shown until All batches. */
export const RECENT = 4;

/** The batch's events, as JSON (the polling form of the stream). */
export const batchEvents = (id: string, since: number) =>
  ok(
    api.GET("/v1/studio/batches/{batch_id}/events", {
      params: { path: { batch_id: id }, query: { since } },
    }),
  ) as Promise<S<"BatchEventPage">>;

/** Follows a batch's event log (SSE, else polling) while mounted; `types` picks the SSE event types. */
export function followBatch(
  id: string,
  types: ("batch" | "row" | "chat")[],
  onEvent: (e: S<"BatchEvent">) => void,
) {
  return followEvents<S<"BatchEvent">>(
    `/api/v1/studio/batches/${encodeURIComponent(id)}/events`,
    types,
    onEvent,
    (since) => batchEvents(id, since),
  );
}

/** Pause, Resume or Stop: the batch as it is now. */
export function controlBatch(id: string, op: "pause" | "resume" | "stop") {
  const p = { params: { path: { batch_id: id } } };
  if (op === "pause") return api.POST("/v1/studio/batches/{batch_id}/pause", p);
  if (op === "resume") return api.POST("/v1/studio/batches/{batch_id}/resume", p);
  return api.POST("/v1/studio/batches/{batch_id}/stop", p);
}

const ended = (b: Batch) => ["done", "failed", "stopped"].includes(b.status);
/** Retry failed on a batch's line: it has failed rows that can run again. */
const retryable = (b: Batch) =>
  !!b.counts.failed && canRetry(b, { status: "failed" } as S<"BatchRow">);

/** The state chip of the mock: .st with its tone. */
export function StateChip({ batch }: { batch: Batch }) {
  const s = batchState(batch);
  return (
    <span className={`st ${s.tone && `st-${s.tone}`}`} title={batch.reason ?? undefined}>
      {s.label}
    </span>
  );
}

/** Rows done of total, with the bar: the accent once every row has ended, the second accent until then. */
export function RowsDone({ counts }: { counts: S<"BatchCounts"> }) {
  const done = doneRows(counts);
  return (
    <>
      <span className="prog" aria-hidden>
        <b
          style={{
            width: `${Math.round((done / counts.total) * 100)}%`,
            background: done === counts.total ? "var(--a1)" : "var(--a2)",
          }}
        />
      </span>
      {done} / {counts.total}
    </>
  );
}

/** A node of a pipeline as the mock's pill: inputs and outputs `.pl-io`, gates `.pl-gt`, steps plain. */
export function NodePill({ kind, children }: { kind: string; children: React.ReactNode }) {
  const tone =
    kind === "inputs" || kind === "output"
      ? "pl-io"
      : kind === "gate"
        ? "pl-gt"
        : isAgent(kind as S<"PipelineNode">["kind"])
          ? "pl-ag"
          : "";
  return <span className={`pl ${tone}`}>{children}</span>;
}

/** The chain on a pipeline's card: Inputs → each step's workflow → Gate → Output, in row order. */
function Chain({ p }: { p: Pipeline }) {
  const ids = order(p);
  const label = (id: string) => {
    const n = p.nodes[id];
    return n.kind === "step"
      ? (p.workflow_titles[n.workflow] ?? nodeLabel(p, id))
      : KIND_NAMES[n.kind];
  };
  return (
    <div className="chain" aria-label={ids.map(label).join(", ")}>
      {ids.map((id, i) => (
        <span key={id} className="contents">
          {i > 0 && <ArrowRight size={12} className="shrink-0 text-t2" aria-hidden />}
          <NodePill kind={p.nodes[id].kind}>{label(id)}</NodePill>
        </span>
      ))}
    </div>
  );
}

type Filter = "all" | "agents" | "running";

/** All batches' state chips (Search.dc.html frame 5) and the statuses each keeps; Failed also keeps the stopped ones */
const STATES = [
  ["all", "All", []],
  ["running", "Running", ["queued", "running"]],
  ["waiting", "Waiting for you", ["waiting"]],
  ["paused", "Paused", ["paused"]],
  ["done", "Done", ["done"]],
  ["failed", "Failed", ["failed", "stopped"]],
] as const satisfies readonly (readonly [string, string, readonly S<"BatchStatus">[]])[];
type State = (typeof STATES)[number][0];
const hasAgents = (p: Pipeline) => Object.values(p.nodes).some((n) => isAgent(n.kind));

export function Pipelines({
  initial,
  workflows,
  pipelines: givenPipelines,
}: {
  initial?: S<"BatchPage">;
  workflows?: S<"Workflow">[];
  pipelines?: Pipeline[];
}) {
  const hydrated = useHydrated(); // local times differ from the server render
  const router = useRouter();
  const [batches, setBatches] = useState<Batch[] | null>(initial?.batches ?? null);
  const [cursor, setCursor] = useState<string | null>(initial?.next_cursor ?? null);
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(givenPipelines ?? null);
  const [selectedId, setSelectedId] = useState<string | null>(givenPipelines?.[0]?.id ?? null);
  const [filter, setFilter] = useState<Filter>("all");
  const [state, setState] = useState<State>("all");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [creating, setCreating] = useState(false);
  const [running, setRunning] = useState<Pipeline | null>(null);
  const [renaming, setRenaming] = useState<{ p: Pipeline; title: string } | null>(null);
  const [deleting, setDeleting] = useState<Pipeline | null>(null);
  const [all, setAll] = useState(false);
  const user = useUser();

  const load = useCallback(async () => {
    setError("");
    // each list on its own: one that can't be read leaves the other shown
    const [p, l] = await Promise.allSettled([
      ok(api.GET("/v1/studio/batches", { params: { query: { limit: BATCH_PAGE } } })),
      ok(api.GET("/v1/studio/pipelines")),
    ]);
    if (p.status === "fulfilled") {
      setBatches(p.value.batches);
      setCursor(p.value.next_cursor);
    }
    if (l.status === "fulfilled") {
      setPipelines(l.value.pipelines as Pipeline[]);
      setSelectedId((s) => s ?? l.value.pipelines[0]?.id ?? null);
    }
    const failed = [p, l].find((r) => r.status === "rejected");
    if (failed) setError(message(failed.reason));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only when the server's read failed
    if (!initial || !givenPipelines) void load();
  }, [initial, givenPipelines, load]);

  /** Load more: the next page of every batch */
  async function more() {
    if (!cursor) return;
    setBusy("more");
    try {
      const p = await ok(
        api.GET("/v1/studio/batches", { params: { query: { limit: 60, cursor } } }),
      );
      setBatches((l) => [...(l ?? []), ...p.batches.filter((b) => !l?.some((x) => x.id === b.id))]);
      setCursor(p.next_cursor);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  // live: the unfinished batches' own event logs (at most 5 per user), their `batch` events only
  const live = (batches ?? [])
    .filter((b) => !ended(b))
    .map((b) => b.id)
    .join(",");
  const put = (b: Batch) => {
    setBatches((l) => l?.map((x) => (x.id === b.id ? b : x)) ?? l);
    setPipelines(
      (l) => l?.map((p) => (p.last_batch?.id === b.id ? { ...p, last_batch: b } : p)) ?? l,
    );
  };
  const putRef = useRef(put);
  useEffect(() => {
    putRef.current = put;
  });
  useEffect(() => {
    if (!live) return;
    const stops = live
      .split(",")
      .map((id) => followBatch(id, ["batch"], (e) => e.type === "batch" && putRef.current(e.data)));
    return () => stops.forEach((s) => s());
  }, [live]);

  async function control(b: Batch, op: "pause" | "resume") {
    setBusy(b.id);
    setError("");
    try {
      put(await ok(controlBatch(b.id, op)));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  /** Retry failed: each failed row of the batch, page by page, then the batch as it is now. */
  async function retryFailed(b: Batch) {
    setBusy(b.id);
    setError("");
    try {
      const errors = await retryFailedRows(b);
      put(
        await ok(
          api.GET("/v1/studio/batches/{batch_id}", { params: { path: { batch_id: b.id } } }),
        ),
      );
      if (errors.length) setError(errors.join(" · "));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  /** A Recent batches row's menu (Menus 1.11): Open takes, Execution view, Pick…, Retry, Copy inputs. */
  const batchMenu = (b: Batch): { title: string; items: Item[] } => ({
    title: `${b.title} · ${b.counts.total} runs`,
    items: [
      {
        id: "batch.open_takes",
        label: "Open takes",
        icon: Images,
        onPick: () => router.push(`/gallery?batch=${encodeURIComponent(b.id)}`),
      },
      {
        id: "batch.execution",
        label: "Execution view",
        icon: ArrowRight,
        onPick: () => router.push(`/pipelines/batches/${b.id}`),
      },
      {
        id: "batch.pick",
        label: "Pick…",
        icon: Check,
        off: b.counts.waiting && b.pipeline_id ? undefined : "No row waits for a pick",
        onPick: () => router.push(`/pipelines/batches/${b.id}/review`),
      },
      {
        id: "batch.retry",
        label: "Retry",
        icon: RotateCcw,
        off: retryable(b) ? (busy === b.id ? "Working" : undefined) : "No failed rows",
        onPick: () => void retryFailed(b),
      },
      {
        id: "batch.copy_inputs",
        label: "Copy inputs",
        icon: Copy,
        onPick: () =>
          void ok(
            api.GET("/v1/studio/batches/{batch_id}/rows", {
              params: { path: { batch_id: b.id }, query: { limit: 200 } },
            }),
          )
            .then((r) =>
              navigator.clipboard?.writeText(
                r.rows.map((x) => JSON.stringify(x.inputs)).join("\n"),
              ),
            )
            .catch((e) => setError(message(e))),
      },
    ],
  });

  /** New pipeline or Duplicate: the new one opens in its editor. */
  async function create(body: S<"PipelineCreate">) {
    setBusy("create");
    setError("");
    try {
      const p = await ok(api.POST("/v1/studio/pipelines", { body }));
      router.push(`/pipelines/${p.id}`);
    } catch (e) {
      setError(message(e));
      setBusy("");
    }
  }

  async function rename(given?: { p: Pipeline; title: string }) {
    const r = given ?? renaming;
    if (!r) return;
    setBusy("rename");
    try {
      const p = await ok(
        api.PATCH("/v1/studio/pipelines/{pipeline_id}", {
          params: { path: { pipeline_id: r.p.id } },
          body: { title: r.title.trim() },
        }),
      );
      setPipelines((l) => l?.map((x) => (x.id === p.id ? (p as Pipeline) : x)) ?? l);
      setRenaming(null);
    } catch (e) {
      setError(message(e));
      if (given) throw e;
    } finally {
      setBusy("");
    }
  }
  /** A pipeline's menu (the More button and a right-click on its card; plan 46: the Assistant's too): Open, Run,
   * Rename (its dialog), Delete (its confirm). */
  const pipelineMenu = (p: Pipeline): { title: string; items: Item[]; then: () => void } => ({
    title: p.title,
    then: () => setSelectedId(p.id),
    items: [
      {
        id: "pipeline.open",
        label: "Open",
        icon: ArrowRight,
        onPick: () => router.push(`/pipelines/${p.id}`),
      },
      { id: "pipeline.run", label: "Run…", icon: Play, onPick: () => setRunning(p) },
      {
        id: "pipeline.rename",
        label: "Rename",
        icon: Pencil,
        onPick: () => setRenaming({ p, title: p.title }),
      },
      "-",
      {
        id: "pipeline.delete",
        label: "Delete",
        icon: Trash2,
        danger: true,
        onPick: () => setDeleting(p),
      },
    ],
  });
  const openPipelineMenu = (e: React.MouseEvent, p: Pipeline) => {
    const m = pipelineMenu(p);
    if (openMenu(e, { title: m.title, items: m.items })) m.then();
  };

  async function remove() {
    if (!deleting) return;
    setBusy("delete");
    try {
      await ok(
        api.DELETE("/v1/studio/pipelines/{pipeline_id}", {
          params: { path: { pipeline_id: deleting.id } },
        }),
      );
      setPipelines((l) => l?.filter((x) => x.id !== deleting.id) ?? l);
      setSelectedId(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setDeleting(null);
      setBusy("");
    }
  }

  const runningCount = (pipelines ?? []).filter((p) => p.last_batch && !ended(p.last_batch)).length;
  // the whole list is loaded (at most 100 pipelines a user): the browser searches it, with the tabs
  const plSearch = useSearch({
    items: pipelines?.filter(
      (p) =>
        filter === "all" ||
        (filter === "agents" ? hasAgents(p) : p.last_batch && !ended(p.last_batch)),
    ),
    text: (p) => [p.title],
    id: (p) => p.id,
    onPick: (p) => router.push(`/pipelines/${p.id}`),
    min: -1,
  });
  const shown = plSearch.shown;
  // All batches: words and a state chip, asked of the server (q, state) past the pages loaded
  const keeps: readonly string[] = STATES.find(([k]) => k === state)![2];
  const bSearch = useSearch({
    items: batches?.filter((b) => !keeps.length || keeps.includes(b.status)),
    text: (b) => [b.title, b.pipeline_title, b.workflow_title],
    id: (b) => b.id,
    scope: state === "all" ? "" : state,
    server: (q, c) =>
      ok(
        api.GET("/v1/studio/batches", {
          params: {
            query: {
              q: q || undefined,
              state: keeps.length ? (keeps as S<"BatchStatus">[]) : undefined,
              cursor: c ?? undefined,
              limit: 60,
            },
          },
        }),
      ).then((p) => ({ items: p.batches, next: p.next_cursor })),
    onPick: (b) =>
      router.push(
        b.status === "done"
          ? `/gallery?batch=${encodeURIComponent(b.id)}`
          : `/pipelines/batches/${b.id}`,
      ),
    onError: setError,
    min: -1,
  });
  const narrowed = !!bSearch.q.trim() || state !== "all";
  const selected = pipelines?.find((p) => p.id === selectedId) ?? null;
  // the assistant's list actions (plan 18 §22.5): New batch filled (Undo) and Submit as a card
  const draft = useRef<Draft | null>(null);
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- the draft is read when an action runs, after render
    listTools({
      pipelines,
      batches,
      selected,
      drafting: creating || !!running,
      draft: () => draft.current,
      openDraft: () => (selected ? setRunning(selected) : setCreating(true)),
      menu: (id) => {
        const p = pipelines?.find((x) => x.id === id);
        // Menus 1.11: a Recent batches row's menu by the batch's id
        const b = !p && batches?.find((x) => x.id === id);
        return p ? pipelineMenu(p) : b ? { ...batchMenu(b), then: () => undefined } : null;
      },
      rename: (id, title) => {
        const p = pipelines?.find((x) => x.id === id);
        return p ? rename({ p, title }) : Promise.reject(new Error("no such pipeline"));
      },
    }),
  );

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pt-4 pb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="m-0 flex items-center font-display text-[22px] font-bold tracking-[0.01em]">
            Pipelines
            <Info>
              A pipeline runs once per row of inputs as one unattended batch. Steps run workflows;
              agent nodes judge, write, decide and remember. A batch always runs the version it was
              submitted with.
            </Info>
          </h1>
          <div className="grow" />
          <SearchField
            {...plSearch.field}
            id="pl-search"
            label="Search pipelines"
            className="w-60 max-md:w-full"
          />
          <button
            type="button"
            className="chip bevel h-10"
            disabled={busy === "create"}
            onClick={() => void create(blankPipeline("Untitled pipeline"))}
          >
            New pipeline
          </button>
          <button
            type="button"
            className="key h-10 rounded-xl px-[18px] text-[14px] tracking-[0.02em]"
            onClick={() => setCreating(true)}
          >
            New batch
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Filter pipelines" className="seg flex-wrap">
            {(
              [
                ["all", `All · ${pipelines?.length ?? 0}`],
                ["agents", `With agent nodes · ${(pipelines ?? []).filter(hasAgents).length}`],
                ["running", `Has a running batch · ${runningCount}`],
              ] as const
            ).map(([f, l]) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="grow" />
          <span className="flex items-center gap-1.5 text-[11px] text-t2">
            <NodePill kind="inputs">input / output</NodePill>
            <NodePill kind="step">step</NodePill>
            <NodePill kind="judge">agent node</NodePill>
            <NodePill kind="gate">gate</NodePill>
          </span>
        </div>

        {error && <ErrorNote onRetry={batches && pipelines ? undefined : load}>{error}</ErrorNote>}

        {plSearch.q && !shown.length && pipelines?.length !== 0 && (
          <NoMatch what="pipelines" onClear={() => plSearch.setQ("")} />
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => {
            const b = p.last_batch;
            const sel = p.id === selectedId;
            return (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                id={plSearch.rowId(p)}
                aria-pressed={sel}
                aria-label={`${p.title}, version ${p.version}`}
                className={`panel flex min-w-0 cursor-pointer flex-col gap-2.5 px-4 py-3.5 ${sel ? "bg-s2 outline-2 outline-offset-3 outline-a1" : ""} ${plSearch.rows[plSearch.active] === p ? "sf-on" : ""}`}
                onClick={() => setSelectedId(p.id)}
                onContextMenu={(e) => openPipelineMenu(e, p)}
                onDoubleClick={() => router.push(`/pipelines/${p.id}`)}
                onKeyDown={(e) => {
                  if (e.key === " ") {
                    e.preventDefault();
                    setSelectedId(p.id);
                  } else if (e.key === "Enter") router.push(`/pipelines/${p.id}`);
                }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="m-0 truncate font-display text-[15px] font-bold">
                    <Marked text={p.title} q={plSearch.q} />
                  </h3>
                  <span className="mono text-[11px] text-t2">v{p.version}</span>
                </div>
                <Chain p={p} />
                <div className="flex flex-wrap gap-1.5">
                  {facts(p).map((t, i) => (
                    <span key={i} className="tag">
                      {t}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-2.5 text-[13px]">
                  {b ? <StateChip batch={b} /> : <span className="st">Never run</span>}
                  <span className="mono text-right text-[12px] text-t2">
                    {b ? `${doneRows(b.counts)} / ${b.counts.total} rows` : "0 rows"}
                  </span>
                </div>
              </div>
            );
          })}
          {pipelines?.length === 0 && (
            <EmptyState
              action={
                <button
                  type="button"
                  className="chip"
                  disabled={busy === "create"}
                  onClick={() => void create(blankPipeline("Untitled pipeline"))}
                >
                  New pipeline
                </button>
              }
            >
              No pipelines
            </EmptyState>
          )}
        </div>

        <div className="flex items-center gap-2">
          <h2 className="heading flex items-center">
            Recent batches
            <Info>
              Parked rows do not hold up the queue; picks can be made in any order from one grid.
              Three failures in a row with the same error pause a batch.
            </Info>
          </h2>
          <div className="grow" />
          <button
            type="button"
            className="chip bevel h-[30px]"
            aria-pressed={all}
            disabled={busy === "more"}
            onClick={() => {
              setAll(!all);
              bSearch.setQ("");
              setState("all");
            }}
          >
            All batches
          </button>
        </div>
        {all && (
          <div className="flex flex-wrap items-center gap-2">
            <SearchField {...bSearch.field} label="Search batches" className="w-72 max-md:w-full" />
            <div role="group" aria-label="Batch state" className="flex flex-wrap gap-1.5">
              {STATES.map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={state === k}
                  className="chip bevel h-[30px]"
                  onClick={() => setState(k)}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="panel shrink-0 overflow-x-auto px-2 py-1.5">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Batch</th>
                <th>Pipeline</th>
                <th>Rows done</th>
                <th>State</th>
                <th>Started</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(all ? bSearch.rows : batches?.slice(0, RECENT))?.map((b) => (
                <tr
                  key={b.id}
                  onContextMenu={(e) => openMenu(e, batchMenu(b))}
                  id={all ? bSearch.rowId(b) : undefined}
                  className={all && bSearch.rows[bSearch.active] === b ? "sf-on" : ""}
                >
                  <td className="m max-w-[200px] truncate" title={b.title}>
                    <Marked text={b.title} q={bSearch.q} />
                  </td>
                  <td className="font-semibold">
                    <Marked text={b.pipeline_title ?? b.workflow_title ?? ""} q={bSearch.q} />
                  </td>
                  <td className="m">
                    <RowsDone counts={b.counts} />
                  </td>
                  <td>
                    <StateChip batch={b} />
                  </td>
                  <td className="m">{hydrated && when(b.started_at ?? b.created_at)}</td>
                  <td>
                    <span className="flex gap-1.5">
                      {!!b.counts.waiting && b.pipeline_id && (
                        <Link
                          href={`/pipelines/batches/${b.id}/review`}
                          className="chip bevel h-[30px] bg-a1 font-semibold text-on1"
                        >
                          Pick
                        </Link>
                      )}
                      {retryable(b) && (
                        <button
                          type="button"
                          className="chip bevel h-[30px]"
                          disabled={busy === b.id}
                          onClick={() => void retryFailed(b)}
                        >
                          Retry failed
                        </button>
                      )}
                      {b.status === "done" ? (
                        // the board's done row: its takes in the Gallery, filtered to the batch
                        <Link
                          href={`/gallery?batch=${encodeURIComponent(b.id)}`}
                          className="chip bevel h-[30px]"
                        >
                          Open collection
                        </Link>
                      ) : (
                        <Link href={`/pipelines/batches/${b.id}`} className="chip bevel h-[30px]">
                          Open
                        </Link>
                      )}
                      {canPause(b) && (
                        <button
                          type="button"
                          className="chip bevel h-[30px]"
                          disabled={busy === b.id}
                          onClick={() => void control(b, "pause")}
                        >
                          Pause
                        </button>
                      )}
                      {canResume(b) && (
                        <button
                          type="button"
                          className="chip bevel h-[30px]"
                          disabled={busy === b.id}
                          onClick={() => void control(b, "resume")}
                        >
                          Resume
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
              {batches?.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      action={
                        <button type="button" className="chip" onClick={() => setCreating(true)}>
                          New batch
                        </button>
                      }
                    >
                      No batches
                    </EmptyState>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {all && !!batches?.length && narrowed && !bSearch.rows.length && !bSearch.searching && (
            <NoMatch
              what="batches"
              onClear={() => {
                bSearch.setQ("");
                setState("all");
              }}
            />
          )}
          {all && (
            <div className="flex items-center gap-3 px-2 pt-1.5 pb-1">
              <span className="mono text-[11px] text-t2">
                {bSearch.searching ? "Searching older batches…" : `${bSearch.rows.length} shown`}
              </span>
              {(narrowed ? bSearch.olderNext : !!cursor) && !bSearch.searching && (
                <button
                  type="button"
                  className="chip bevel h-[30px]"
                  disabled={busy === "more"}
                  onClick={() => (narrowed ? bSearch.moreOlder() : void more())}
                >
                  Load more
                </button>
              )}
            </div>
          )}
        </div>

        <NewBatch
          open={creating}
          onClose={() => setCreating(false)}
          workflows={workflows}
          draftRef={draft}
        />
        {running && (
          <NewBatch open onClose={() => setRunning(null)} pipeline={running} draftRef={draft} />
        )}
      </main>

      {selected && (
        <aside
          aria-label="Selected pipeline"
          className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-3.5 px-[18px] pt-4 pb-6 md:ml-0"
        >
          <div className="relative flex flex-col gap-1 pr-9">
            <h2 className="m-0 flex items-center gap-2 font-display text-[18px] font-bold">
              <span className="min-w-0 truncate">{selected.title}</span>
              <Info>
                Edits change only new batches.{" "}
                {selected.last_batch && !ended(selected.last_batch)
                  ? `Running batch ${selected.last_batch.title} keeps`
                  : "A running batch keeps"}{" "}
                the version it was submitted with.
              </Info>
            </h2>
            <button
              type="button"
              aria-label={`More for ${selected.title}`}
              title="More"
              className="absolute top-0 right-0 grid size-8 place-items-center rounded-field text-t2 hover:bg-s2"
              onClick={(e) => openPipelineMenu(e, selected)}
            >
              <MoreHorizontal size={18} aria-hidden />
            </button>
            <span className="mono text-[11px] text-t2">
              {[
                collectionOf(selected),
                `v${selected.version}`,
                user?.name,
                hydrated && when(selected.updated_at),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
          <h3 className="heading">Steps</h3>
          <Steps p={selected} />
          <ModelsBox p={selected} />
          {hasAgents(selected) && <MemoryBox key={selected.id} p={selected} />}
          <div className="grow" />
          <button
            type="button"
            className="key h-12 text-[14px]"
            onClick={() => setRunning(selected)}
          >
            Run
          </button>
          <div className="grid grid-cols-2 gap-2">
            <Link href={`/pipelines/${selected.id}`} className="act justify-center">
              Open graph
            </Link>
            <button
              type="button"
              className="act justify-center"
              disabled={busy === "create"}
              onClick={() => void create({ based_on: selected.id })}
            >
              Duplicate
            </button>
          </div>
        </aside>
      )}

      <Modal open={!!renaming} onClose={() => setRenaming(null)} title="Rename pipeline">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <input
            autoFocus
            aria-label="Title"
            className="in"
            maxLength={80}
            value={renaming?.title ?? ""}
            onChange={(e) => setRenaming((r) => r && { ...r, title: e.target.value })}
          />
          <div className="flex justify-end gap-2">
            <button type="button" className="chip bevel" onClick={() => setRenaming(null)}>
              Cancel
            </button>
            <button
              type="submit"
              className="chip bevel bg-a1 font-semibold text-on1"
              disabled={busy === "rename" || !renaming?.title.trim()}
            >
              Rename
            </button>
          </div>
        </form>
      </Modal>
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title="Delete this pipeline?">
        <p className="mb-4 text-[13px] text-t2">
          “{deleting?.title}” is deleted. Its batches and their takes stay.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" className="chip bevel" onClick={() => setDeleting(null)}>
            Keep it
          </button>
          <button
            type="button"
            className="chip bevel bg-a1 font-semibold text-on1"
            disabled={busy === "delete"}
            onClick={() => void remove()}
          >
            Delete
          </button>
        </div>
      </Modal>
    </>
  );
}

/** The collection a pipeline's output names (the first output, by node id), as the aside's slug. */
const collectionOf = (p: Pipeline) =>
  Object.keys(p.nodes)
    .sort()
    .map((id) => p.nodes[id])
    .find((n) => n.kind === "output")?.collection;

/** The selected pipeline's nodes in row order, as the mock's step list. */
function Steps({ p }: { p: Pipeline }) {
  const doc: PDoc = p;
  const line = (id: string): [string, string, string] => {
    const n = doc.nodes[id];
    switch (n.kind) {
      case "inputs":
        return ["Inputs", n.inputs.map((i) => i.label ?? i.name).join(", "), ""];
      case "step": {
        const seeds = n.seeds ?? 1;
        return [
          "Step",
          nodeLabel(doc, id, p.workflow_titles),
          [n.preset, `${seeds} seed${seeds === 1 ? "" : "s"}`].filter(Boolean).join(" · "),
        ];
      }
      case "gate": {
        const loop = doc.edges.find((e) => e[0] === id)?.[1];
        return [
          "Gate",
          n.title ?? `Pick from ${nodeLabel(doc, n.takes, p.workflow_titles)}`,
          [`keep ${n.keep ?? 1}`, typeof loop === "object" && `retry max ${loop.max}`]
            .filter(Boolean)
            .join(" · "),
        ];
      }
      case "output":
        return ["Output", `collection ${n.collection}`, ""];
      case "judge": {
        const loop = doc.edges.find((e) => e[0] === id)?.[1];
        const checks = (n.criteria.must ?? []).length + (n.criteria.nice ?? []).length;
        const seeds = (doc.nodes[n.takes] as S<"PipelineStepNode"> | undefined)?.seeds ?? 1;
        return [
          "Judge",
          n.title ?? `${checks} check${checks === 1 ? "" : "s"}`,
          [
            `best ${n.keep ?? 1} of ${seeds}`,
            n.mode === "auto" ? "Auto" : "Suggest",
            typeof loop === "object" && `retry max ${loop.max}`,
          ]
            .filter(Boolean)
            .join(" · "),
        ];
      }
      case "write":
        return [
          "Write",
          n.title ?? (n.list ? "Write a list" : `Rewrite ${(n.to ?? "").slice(1)}`),
          n.list ? `list · max ${n.list.max}` : "",
        ];
      case "agent":
        return [
          "Agent",
          nodeLabel(doc, id),
          [
            n.director && "chat",
            n.list && `list · max ${n.list.max}`,
            `${(n.tools ?? []).length} tools`,
          ]
            .filter(Boolean)
            .join(" · "),
        ];
      case "custom":
        return ["Custom", n.title ?? n.node, ""];
      case "decide":
        return ["Decide", n.title ?? n.question, `${Object.keys(n.routes).length} routes`];
      case "memory":
        return [
          "Memory",
          n.title ?? (n.op === "read" ? "Read past picks and notes" : `Note ${n.key}`),
          "",
        ];
    }
  };
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {order(doc).map((id) => {
        const [pill, text, meta] = line(id);
        const kind = doc.nodes[id].kind;
        return (
          <li key={id} className="flex items-center gap-2.5 rounded-xl bg-s2 px-3 py-2">
            <NodePill kind={kind}>{pill}</NodePill>
            <span
              className={`min-w-0 flex-1 truncate ${kind === "inputs" || kind === "output" ? "text-[12px] text-t2" : "text-[13px]"}`}
            >
              {text}
            </span>
            {meta && <span className="mono text-[11px] text-t2">{meta}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** The selected pipeline's "Models it will load" (docs/mock/Pipelines.dc.html): each step's workflow, each model a
 * node names (local, a local server, remote) and whether remote calls are on. */
function ModelsBox({ p }: { p: Pipeline }) {
  const rows = new Map<string, string>();
  for (const id of order(p)) {
    const n = p.nodes[id];
    if (n.kind === "step") rows.set(p.workflow_titles[n.workflow] ?? n.workflow, "local");
    if (n.kind === "judge" || n.kind === "write" || n.kind === "decide" || n.kind === "agent") {
      const m = n.model ?? "auto";
      if (m.startsWith("server:")) rows.set(m.slice(7), "local server");
      else if (m.startsWith("remote:")) rows.set(m.slice(7), "remote");
      else if (m !== "auto") rows.set(p.workflow_titles[m] ?? m, "local");
    }
  }
  return (
    <>
      <div className="flex items-center">
        <h3 className="heading">Models it will load</h3>
        <Info>
          Auto models are resolved at Submit: a judge reuses its step&apos;s own vision model when
          its family has one. Submit checks memory for the worst case across every branch and shows
          what leaves the machine.
        </Info>
      </div>
      <div className="flex flex-col gap-2 rounded-xl bg-s1 px-3 py-2.5">
        {[...rows].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 text-[13px]">
            <span className="truncate">{k}</span>
            <span className="mono text-[12px] text-t2">{v}</span>
          </div>
        ))}
        <div className="flex justify-between text-[13px]">
          <span>Remote calls</span>
          <span className="mono text-[12px] text-t2">{p.remote?.enabled ? "on" : "off"}</span>
        </div>
      </div>
    </>
  );
}

/** The selected pipeline's Memory box (docs/mock/Pipelines.dc.html): its counts and Open memory. */
function MemoryBox({ p }: { p: Pipeline }) {
  const { list, load } = useMemory(p.id);
  const [open, setOpen] = useState(false);
  const c = list?.counts;
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-s1 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center text-[13px] font-semibold">
          Memory
          <Info>
            Judge examples come from your picks at review, with your note. A batch reads the
            snapshot taken at submit.
          </Info>
        </span>
        <span className="mono text-[12px] text-t2">
          {c ? `${c.judge_example + c.note} entries` : "—"}
        </span>
      </div>
      <div className="flex justify-between text-[13px]">
        <span>Judge examples</span>
        <span className="mono text-[12px] text-t2">{c?.judge_example ?? "—"}</span>
      </div>
      <div className="flex justify-between text-[13px]">
        <span>Notes</span>
        <span className="mono text-[12px] text-t2">{c?.note ?? "—"}</span>
      </div>
      <button
        type="button"
        className="chip bevel h-[30px] self-start"
        onClick={() => setOpen(true)}
      >
        Open memory
      </button>
      <MemoryDialog
        open={open}
        onClose={() => {
          setOpen(false);
          void load();
        }}
        pipelineId={p.id}
        title={p.title}
        name={(id) => nodeLabel(p, id, p.workflow_titles)}
      />
    </div>
  );
}
