"use client";
// Pipelines (plan 62 P8; RedesignPipelinesEntry P1, P2; RedesignTimelinePipelinesDeep PD1): the page header with the
// Pipelines | Batches tabs, search, New (a pipeline) and New batch. Pipelines: filter chips, a card per pipeline (its
// chain, its facts, its last batch's bar) and the selected one's aside (chain, models, remote calls, memory, Run ⌘↵,
// Open, ⋯ Duplicate · Rename · Delete…). Batches: state chips and one table of every batch, a row's one main button by
// its state and its ⋯ / right-click menu (components/pipelines/batch-menu).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Copy, MoreHorizontal, Pencil, Play, Trash2 } from "lucide-react";
import { key, menuGroups, Mod, mod, openMenu, type Item } from "@/components/context-menu";
import { EmptyState, ErrorNote, Modal, PageHeader } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { MemoryDialog, useMemory } from "@/components/pipelines/memory";
import { NewBatch } from "@/components/pipelines/new-batch";
import { RowsBar, StateDot, useBatchActs } from "@/components/pipelines/batch-menu";
import { useScreenTools } from "@/components/assistant/tools";
import { listTools, type Draft } from "@/components/pipelines/assistant";
import { useUser } from "@/components/shell";
import { api, message, ok, type S } from "@/lib/api";
import { BATCH_PAGE } from "@/lib/batches";
import { shortWhen } from "@/lib/format";
import { useHydrated } from "@/lib/hydrated";
import { blankPipeline, facts, isAgent, KIND_NAMES, nodeLabel, order } from "@/lib/pipeline";
import { followEvents } from "@/lib/runs";

type Batch = S<"Batch">;
type Pipeline = S<"Pipeline">;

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

const ended = (b: Batch) => ["done", "failed", "stopped"].includes(b.status);

/** A node of a pipeline as a pill: inputs and outputs `.pl-io`, gates `.pl-gt`, agent nodes `.pl-ag`, steps plain. */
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

/** A node's short name in a chain: a step's workflow, the output "Out", the rest by kind. */
const chainLabel = (p: Pipeline, id: string) => {
  const n = p.nodes[id];
  if (n.kind === "step") return p.workflow_titles[n.workflow] ?? nodeLabel(p, id);
  return n.kind === "output" ? "Out" : KIND_NAMES[n.kind];
};

/** The chain on a pipeline's card: Inputs › each node › Out, in row order. */
function Chain({ p }: { p: Pipeline }) {
  const ids = order(p);
  return (
    <div
      className="flex flex-wrap items-center gap-1"
      aria-label={ids.map((id) => chainLabel(p, id)).join(", ")}
    >
      {ids.map((id, i) => (
        <span key={id} className="contents">
          {i > 0 && (
            <span className="text-micro text-t2" aria-hidden>
              ›
            </span>
          )}
          <NodePill kind={p.nodes[id].kind}>{chainLabel(p, id)}</NodePill>
        </span>
      ))}
    </div>
  );
}

type Tab = "pipelines" | "batches";
type Filter = "all" | "agents" | "running";

/** The Batches tab's state chips and the statuses each keeps; Failed also keeps the stopped ones. */
const STATES = [
  ["all", "All", []],
  ["running", "Running", ["queued", "running"]],
  ["waiting", "Waiting", ["waiting"]],
  ["paused", "Paused", ["paused"]],
  ["failed", "Failed", ["failed", "stopped"]],
  ["done", "Done", ["done"]],
] as const satisfies readonly (readonly [string, string, readonly S<"BatchStatus">[]])[];
type State = (typeof STATES)[number][0];
const hasAgents = (p: Pipeline) => Object.values(p.nodes).some((n) => isAgent(n.kind));

export function Pipelines({
  initial,
  workflows,
  pipelines: givenPipelines,
  tab: givenTab = "pipelines",
}: {
  initial?: S<"BatchPage">;
  workflows?: S<"Workflow">[];
  pipelines?: Pipeline[];
  /** the tab opened (`?tab=batches`) */
  tab?: Tab;
}) {
  const hydrated = useHydrated(); // local times differ from the server render
  const router = useRouter();
  const [tab, setTabState] = useState<Tab>(givenTab);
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
  const user = useUser();
  const setTab = (t: Tab) => {
    setTabState(t);
    // the tab in the address, so Back and a reload keep it (no navigation)
    window.history.replaceState(null, "", t === "batches" ? "?tab=batches" : location.pathname);
  };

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

  const acts = useBatchActs({ put, onError: setError });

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
  /** A pipeline's menu (its ⋯ and a right-click on its card; plan 46: the Assistant's too), in the shared group order:
   * Open ↵; Run… ⌘↵; Duplicate, Rename; Delete… ⌫. */
  const pipelineMenu = (p: Pipeline): { title: string; items: Item[]; then: () => void } => ({
    title: p.title,
    then: () => setSelectedId(p.id),
    items: menuGroups({
      open: [
        {
          id: "pipeline.open",
          label: "Open",
          icon: ArrowRight,
          keys: key("Enter"),
          onPick: () => router.push(`/pipelines/${p.id}`),
        },
      ],
      run: [
        {
          id: "pipeline.run",
          label: "Run…",
          icon: Play,
          keys: mod("↵"),
          onPick: () => setRunning(p),
        },
      ],
      organise: [
        {
          id: "pipeline.duplicate",
          label: "Duplicate",
          icon: Copy,
          off: busy === "create" ? "Working" : undefined,
          onPick: () => void create({ based_on: p.id }),
        },
        {
          id: "pipeline.rename",
          label: "Rename",
          icon: Pencil,
          onPick: () => setRenaming({ p, title: p.title }),
        },
      ],
      end: [
        {
          id: "pipeline.delete",
          label: "Delete…",
          icon: Trash2,
          keys: key("Delete"),
          danger: true,
          onPick: () => setDeleting(p),
        },
      ],
    }),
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
  // the whole list is loaded (at most 100 pipelines a user): the browser searches it, with the chips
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
  // Batches: words and a state chip, asked of the server (q, state) past the pages loaded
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
    onPick: (b) => router.push(`/pipelines/batches/${b.id}`),
    onError: setError,
    min: -1,
  });
  const narrowed = !!bSearch.q.trim() || state !== "all";
  const selected = pipelines?.find((p) => p.id === selectedId) ?? null;
  const waitingBatches = (batches ?? []).filter((b) => b.status === "waiting").length;
  // ⌘↵ runs the selected pipeline (its Run button's key)
  useEffect(() => {
    if (tab !== "pipelines" || !selected) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || document.querySelector("dialog[open]"))
        return;
      e.preventDefault();
      setRunning(selected);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [tab, selected]);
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
        // a batch row's menu by the batch's id
        const b = !p && batches?.find((x) => x.id === id);
        return p
          ? pipelineMenu(p)
          : b
            ? { ...acts.menu(b), title: b.title, then: () => undefined }
            : null;
      },
      rename: (id, title) => {
        const p = pipelines?.find((x) => x.id === id);
        return p ? rename({ p, title }) : Promise.reject(new Error("no such pipeline"));
      },
    }),
  );

  const count = (k: State) =>
    k === "all"
      ? (batches ?? []).length
      : (batches ?? []).filter((b) =>
          (STATES.find(([x]) => x === k)![2] as readonly string[]).includes(b.status),
        ).length;

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pb-6">
        <PageHeader
          title="Pipelines"
          tabs={
            <div role="tablist" aria-label="Pipelines or batches" className="seg">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "pipelines"}
                onClick={() => setTab("pipelines")}
              >
                Pipelines
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "batches"}
                onClick={() => setTab("batches")}
              >
                Batches
                {waitingBatches > 0 && (
                  <span className="ml-1.5 rounded-full bg-[color-mix(in_srgb,var(--warn)_26%,transparent)] px-1.5 text-micro text-t1">
                    {waitingBatches}
                    <span className="sr-only"> waiting</span>
                  </span>
                )}
              </button>
            </div>
          }
          search={
            tab === "pipelines" ? (
              <SearchField
                {...plSearch.field}
                id="pl-search"
                label="Search pipelines"
                className="w-60 max-md:w-full"
              />
            ) : (
              <SearchField
                {...bSearch.field}
                id="pl-search"
                label="Search batches"
                className="w-60 max-md:w-full"
              />
            )
          }
        >
          {tab === "pipelines" && (
            <button
              type="button"
              className="chip"
              aria-label="New pipeline"
              disabled={busy === "create"}
              onClick={() => void create(blankPipeline("Untitled pipeline"))}
            >
              + New
            </button>
          )}
          {/* P1: a chip beside the list (the aside's Run is the primary); the primary on Batches */}
          <button
            type="button"
            className={tab === "pipelines" ? "chip" : "key h-key px-[18px]"}
            onClick={() => setCreating(true)}
          >
            New batch
          </button>
        </PageHeader>

        {error && <ErrorNote onRetry={batches && pipelines ? undefined : load}>{error}</ErrorNote>}

        {tab === "pipelines" ? (
          <>
            <div role="group" aria-label="Filter pipelines" className="flex flex-wrap gap-2">
              {(
                [
                  ["all", `All · ${pipelines?.length ?? 0}`],
                  ["agents", `Agents · ${(pipelines ?? []).filter(hasAgents).length}`],
                  ["running", `Running · ${runningCount}`],
                ] as const
              ).map(([f, l]) => (
                <button
                  key={f}
                  type="button"
                  className="chip h-chip-sm"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                >
                  {l}
                </button>
              ))}
            </div>
            {plSearch.q && !shown.length && pipelines?.length !== 0 && (
              <NoMatch what="pipelines" onClear={() => plSearch.setQ("")} />
            )}
            <div className="grid grid-cols-1 content-start gap-3.5 md:grid-cols-2 xl:grid-cols-3">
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
                    className={`flex min-w-0 cursor-pointer flex-col gap-3 rounded-[20px_20px_20px_8px] bg-s2 px-4 py-3.5 ${sel ? "shadow-[0_0_0_2px_var(--a1)]" : ""} ${plSearch.rows[plSearch.active] === p ? "sf-on" : ""}`}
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
                    <div className="flex items-baseline gap-2">
                      <h3 className="m-0 min-w-0 truncate text-title">
                        <Marked text={p.title} q={plSearch.q} />
                      </h3>
                      <span className="grow" />
                      <span className="mono text-micro text-t2">v{p.version}</span>
                    </div>
                    <Chain p={p} />
                    <span className="mono text-micro text-t2">{facts(p).join(" · ")}</span>
                    {b ? (
                      <RowsBar counts={b.counts} />
                    ) : (
                      <span className="text-micro text-t2">No batches</span>
                    )}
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
          </>
        ) : (
          <>
            <div role="group" aria-label="Batch state" className="flex flex-wrap gap-2">
              {STATES.filter(([k]) => k !== "paused" || count(k)).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={state === k}
                  className="chip h-chip-sm"
                  onClick={() => setState(k)}
                >
                  {l} · {count(k)}
                </button>
              ))}
            </div>
            <div className="shrink-0 overflow-x-auto rounded-[20px_20px_20px_8px] bg-s1 px-2 py-1.5">
              <table className="grid-table">
                <thead>
                  <tr>
                    <th>Batch</th>
                    <th>Pipeline</th>
                    <th>State</th>
                    <th>Rows done</th>
                    <th>Started</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {bSearch.rows.map((b) => (
                    <tr
                      key={b.id}
                      tabIndex={0}
                      onContextMenu={(e) => openMenu(e, acts.menu(b))}
                      onDoubleClick={() => router.push(`/pipelines/batches/${b.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && e.target === e.currentTarget)
                          router.push(`/pipelines/batches/${b.id}`);
                      }}
                      id={bSearch.rowId(b)}
                      className={`cursor-default hover:bg-s2 ${bSearch.rows[bSearch.active] === b ? "sf-on" : ""}`}
                    >
                      <td className="max-w-[200px] truncate font-semibold" title={b.title}>
                        <Marked text={b.title} q={bSearch.q} />
                      </td>
                      <td className="text-t2">
                        <Marked text={b.pipeline_title ?? b.workflow_title ?? ""} q={bSearch.q} />
                      </td>
                      <td>
                        <StateDot batch={b} />
                      </td>
                      <td className="w-[220px]">
                        <RowsBar counts={b.counts} />
                      </td>
                      <td className="m">{hydrated && shortWhen(b.started_at ?? b.created_at)}</td>
                      <td>
                        <span className="flex items-center justify-end gap-2">
                          {acts.primary(b)}
                          <button
                            type="button"
                            aria-label={`More for ${b.title}`}
                            className="grid size-8 place-items-center rounded-full text-t2 hover:bg-s3"
                            onClick={(e) => openMenu(e, acts.menu(b))}
                          >
                            <MoreHorizontal size={16} aria-hidden />
                          </button>
                        </span>
                      </td>
                    </tr>
                  ))}
                  {batches?.length === 0 && (
                    <tr>
                      <td colSpan={6}>
                        <EmptyState
                          action={
                            <button
                              type="button"
                              className="chip"
                              onClick={() => setCreating(true)}
                            >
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
              {!!batches?.length && narrowed && !bSearch.rows.length && !bSearch.searching && (
                <NoMatch
                  what="batches"
                  onClear={() => {
                    bSearch.setQ("");
                    setState("all");
                  }}
                />
              )}
              {(bSearch.searching || (narrowed ? bSearch.olderNext : !!cursor)) && (
                <div className="flex items-center justify-center gap-3 px-2 pt-1.5 pb-1">
                  {bSearch.searching ? (
                    <span className="mono text-micro text-t2">Searching…</span>
                  ) : (
                    <button
                      type="button"
                      className="chip h-chip-sm"
                      disabled={busy === "more"}
                      onClick={() => (narrowed ? bSearch.moreOlder() : void more())}
                    >
                      Load more
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        <NewBatch
          open={creating}
          onClose={() => setCreating(false)}
          workflows={workflows}
          draftRef={draft}
        />
        {running && (
          <NewBatch open onClose={() => setRunning(null)} pipeline={running} draftRef={draft} />
        )}
        {acts.dialogs}
      </main>

      {tab === "pipelines" && selected && (
        <aside
          aria-label="Selected pipeline"
          className="aside m-3.5 flex flex-[0_0_340px] flex-col gap-3.5 px-[18px] pt-4 pb-5 md:ml-0"
        >
          <div className="flex items-center gap-2">
            <h2 className="m-0 min-w-0 truncate text-title">{selected.title}</h2>
            <span className="mono text-micro text-t2">v{selected.version}</span>
            <span className="grow" />
            <button
              type="button"
              aria-label={`More for ${selected.title}`}
              className="grid size-8 place-items-center rounded-full text-t2 hover:bg-s3"
              onClick={(e) => openPipelineMenu(e, selected)}
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
          </div>
          <span className="mono -mt-2 text-micro text-t2">
            {[user?.name, hydrated && shortWhen(selected.updated_at, false)]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <Chain p={selected} />
          <Models p={selected} />
          <div className="flex justify-between gap-2 text-ui">
            <span>Remote calls</span>
            <span className="text-t2">{selected.remote?.enabled ? "On" : "Off"}</span>
          </div>
          {hasAgents(selected) && <MemoryRow key={selected.id} p={selected} />}
          <span className="text-micro text-t2">Edits change new batches only</span>
          <div className="grow" />
          <div className="flex gap-2">
            <button
              type="button"
              className="key h-key flex-1 px-[18px]"
              onClick={() => setRunning(selected)}
            >
              Run{" "}
              <kbd className="ml-1.5 font-mono text-micro opacity-70">
                <Mod k="↵" />
              </kbd>
            </button>
            <button
              type="button"
              className="chip h-key"
              onClick={() => router.push(`/pipelines/${selected.id}`)}
            >
              Open
            </button>
          </div>
        </aside>
      )}

      <Modal
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Rename pipeline"
        foot={{
          actions: (
            <button
              type="submit"
              form="pl-rename"
              className="key h-key px-[18px]"
              disabled={busy === "rename" || !renaming?.title.trim()}
            >
              Rename
            </button>
          ),
        }}
      >
        <form
          id="pl-rename"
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
        </form>
      </Modal>
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this pipeline?"
        foot={{
          cancel: "Keep it",
          actions: (
            <button
              type="button"
              className="danger h-key"
              disabled={busy === "delete"}
              onClick={() => void remove()}
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">“{deleting?.title}” goes. Its batches and takes stay.</p>
      </Modal>
    </>
  );
}

/** The selected pipeline's models (PD1): each step's workflow and each model a node names, and where it runs. */
function Models({ p }: { p: Pipeline }) {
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
    <div className="flex flex-col gap-1.5">
      <h3 className="heading">Models</h3>
      {[...rows].map(([k, v]) => (
        <div key={k} className="flex justify-between gap-2 text-ui">
          <span className="truncate">{k}</span>
          <span className="text-t2">{v}</span>
        </div>
      ))}
    </div>
  );
}

/** The selected pipeline's memory (PD1): its counts; a click opens the Memory dialog. */
function MemoryRow({ p }: { p: Pipeline }) {
  const { list, load } = useMemory(p.id);
  const [open, setOpen] = useState(false);
  const c = list?.counts;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="-mx-2 flex justify-between gap-2 rounded-field px-2 py-1 text-left text-ui hover:bg-s3"
        onClick={() => setOpen(true)}
      >
        <span>Memory</span>
        <span className="text-t2">{c ? `${c.judge_example} examples · ${c.note} notes` : "—"}</span>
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
    </>
  );
}
