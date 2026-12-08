"use client";
// The batch page (plan 62 P8; RedesignPipelinesEntry P5, P6; RedesignTimelinePipelinesDeep PD8, PD10): the breadcrumb
// (Pipelines › the pipeline › the batch), its state, Pause, the ⋯ menu (Retry failed, Run again, Copy id, Stop) and
// the one main button its state asks for; the rows as one bar, count chips that filter the rows, "~6 min left" (the
// browser's estimate) and what the batch read; a done batch's takes as a strip. Then one table line per row, live
// from the batch's events: a pipeline batch shows the run table (a cell per step, gate and agent node), each row with
// its right-click menu (Open row, Open takes, Pick, Retry, Copy id). The director's chat is the aside.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { MoreHorizontal, Pause } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { Crumbs, ErrorNote, Skeleton } from "@/components/kit";
import { NoMatch, SearchField, useSearch } from "@/components/search";
import { FullScreen } from "@/components/media";
import { followBatch } from "@/components/pipelines/pipelines";
import {
  RowsBar,
  StateDot,
  controlBatch,
  rowMenu,
  useBatchActs,
} from "@/components/pipelines/batch-menu";
import { RunTable } from "@/components/pipelines/run-table";
import { ChatPanel, useChat } from "@/components/pipelines/chat";
import { rowMarks } from "@/lib/chat";
import { api, message, ok, type S } from "@/lib/api";
import {
  appendRows,
  applyBatchEvent,
  canPause,
  canRetry,
  inputSummary,
  minLeft,
  rowState,
  span,
  type BatchView,
} from "@/lib/batches";
import { safeUrl } from "@/lib/format";
import type { PDoc } from "@/lib/pipeline";
import { useScreenTools } from "@/components/assistant/tools";
import { batchTools } from "@/components/pipelines/assistant";

type Row = S<"BatchRow">;

/** A page of rows. */
export const ROWS = 100;

/** The count chips: each filters the rows to its statuses (a second press shows every row again). */
const COUNTS = [
  ["done", "done", "sb-done", ["succeeded"]],
  ["running", "running", "sb-run", ["running", "queued"]],
  ["waiting", "waiting", "sb-wait", ["waiting"]],
  ["failed", "failed", "sb-fail", ["failed"]],
] as const;
type Count = (typeof COUNTS)[number][0];

export function BatchRun({
  id,
  initial,
}: {
  id: string;
  initial?: { batch: S<"Batch">; page: S<"BatchRowPage"> };
}) {
  const [view, setView] = useState<BatchView | null>(
    initial ? { batch: initial.batch, rows: initial.page.rows } : null,
  );
  const [cursor, setCursor] = useState<string | null>(initial?.page.next_cursor ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [only, setOnly] = useState<Count | null>(null);
  const [viewer, setViewer] = useState<{ takes: S<"Take">[]; i: number } | null>(null);
  // the rows' search (past 8 rows or with more pages): the loaded rows at once, then the server's q on every row
  const search = useSearch({
    items: view?.rows,
    text: (r) => [
      ...Object.values(r.inputs).filter((v): v is string => typeof v === "string"),
      r.status,
    ],
    id: (r) => String(r.row),
    more: !!cursor,
    server: (q, c) =>
      ok(
        api.GET("/v1/studio/batches/{batch_id}/rows", {
          params: { path: { batch_id: id }, query: { q, cursor: c ?? undefined, limit: ROWS } },
        }),
      ).then((p) => ({ items: p.rows, next: p.next_cursor })),
    onError: setError,
  });
  const router = useRouter();
  // a pipeline batch: the pipeline now, for its node and workflow titles (cells name nodes the snapshot had)
  const pipelineId = view?.batch.pipeline_id ?? null;
  const [pipeline, setPipeline] = useState<S<"Pipeline"> | null>(null);
  useEffect(() => {
    if (!pipelineId) return;
    let stop = false;
    api
      .GET("/v1/studio/pipelines/{pipeline_id}", { params: { path: { pipeline_id: pipelineId } } })
      .then((r) => !stop && r.data && setPipeline(r.data as S<"Pipeline">))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [pipelineId]);

  const load = useCallback(async () => {
    setError("");
    try {
      const path = { path: { batch_id: id } };
      const [batch, page] = await Promise.all([
        ok(api.GET("/v1/studio/batches/{batch_id}", { params: path })),
        ok(
          api.GET("/v1/studio/batches/{batch_id}/rows", {
            params: { ...path, query: { limit: ROWS } },
          }),
        ),
      ]);
      setView({ batch, rows: page.rows });
      setCursor(page.next_cursor);
    } catch (e) {
      setError(message(e));
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only when the server's read failed
    if (!initial) void load();
  }, [initial, load]);

  // live: every event of the batch, once it is loaded (a row not loaded yet comes with its page)
  const loaded = view !== null;
  useEffect(() => {
    if (!loaded) return;
    return followBatch(id, ["batch", "row"], (e) => setView((v) => v && applyBatchEvent(v, e)));
  }, [id, loaded]);

  async function more() {
    if (!cursor) return;
    setBusy("more");
    try {
      const p = await ok(
        api.GET("/v1/studio/batches/{batch_id}/rows", {
          params: { path: { batch_id: id }, query: { limit: ROWS, cursor } },
        }),
      );
      setView((v) => v && { ...v, rows: appendRows(v.rows, p.rows) });
      setCursor(p.next_cursor);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  const showRow = (row: Row) =>
    setView((v) => v && applyBatchEvent(v, { seq: 0, type: "row", ts: "", data: row }));
  const acts = useBatchActs({
    put: (batch) => setView((v) => v && { ...v, batch }),
    onError: setError,
    onRow: showRow,
  });

  async function retry(r: Row) {
    setBusy(`row${r.row}`);
    setError("");
    try {
      showRow(
        await ok(
          api.POST("/v1/studio/batches/{batch_id}/rows/{row}/retry", {
            params: { path: { batch_id: id, row: String(r.row) } },
          }),
        ),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy("");
    }
  }

  // the row's takes, fetched when its thumbnail is opened; the arrow keys step through them
  const opening = useRef(false);
  async function openTakes(r: Row | string[]) {
    if (opening.current) return;
    opening.current = true;
    try {
      const takes = await Promise.all(
        (Array.isArray(r) ? r : r.take_ids).map((t) =>
          ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: t } } })),
        ),
      );
      if (takes.length) setViewer({ takes, i: 0 });
    } catch (e) {
      setError(message(e));
    } finally {
      opening.current = false;
    }
  }

  // the director's chat, when the batch's pipeline has a director (Batch.director)
  const chat = useChat(view?.batch.director ? id : null);
  const menuOfRow = (r: Row) =>
    rowMenu(view!.batch, r, {
      go: (href) => router.push(href),
      open: (ids) => void openTakes(ids),
      retry: (x) => void retry(x),
      busy: busy === `row${r.row}`,
    });
  // the assistant's batch actions (plan 18 §22.5): the header's own calls; resume, retry, again and stop are cards
  useScreenTools(
    view
      ? {
          ...batchTools({
            view,
            pipeline,
            control: async (op) => {
              const batch = await ok(controlBatch(id, op));
              setView((v) => v && { ...v, batch });
              return batch;
            },
            retry: async (row, fromStep) => {
              const r = await ok(
                api.POST("/v1/studio/batches/{batch_id}/rows/{row}/retry", {
                  params: { path: { batch_id: id, row: String(row) } },
                  ...(fromStep && { body: { from_step: fromStep } }),
                }),
              );
              showRow(r);
              return r;
            },
            again: async (decisions) => {
              const batch = await ok(
                api.POST("/v1/studio/batches/{batch_id}/again", {
                  params: { path: { batch_id: id } },
                  body: { decisions },
                }),
              );
              router.push(`/pipelines/batches/${batch.id}`);
              return batch;
            },
          }),
          // plan 62 P8: the ⋯ menu ("selection") and a row's menu (its number) are pressed by the Assistant
          menu: (on: string) => {
            if (on === "selection") return acts.menu(view.batch, true);
            const r = view.rows.find((x) => String(x.row) === on);
            return r ? menuOfRow(r) : null;
          },
          selected: () => "selection",
        }
      : { screen: "batches", sees: ["Batch"], summary: () => ({ loading: true }), actions: {} },
  );
  if (!view)
    return (
      <main id="main" className="flex min-w-0 flex-1 flex-col gap-4 px-5 pt-4 pb-6">
        {error ? <ErrorNote onRetry={load}>{error}</ErrorNote> : <Skeleton rows={6} />}
      </main>
    );

  const { batch: b } = view;
  const c = b.counts;
  const summarise = inputSummary(view.rows);
  const isPipeline = !!b.pipeline_id;
  const keeps: readonly string[] | null = only ? COUNTS.find(([k]) => k === only)![3] : null;
  const rows = keeps ? search.rows.filter((r) => keeps.includes(r.status)) : search.rows;
  const left = minLeft(b);
  const took =
    b.started_at && b.finished_at
      ? span(Date.parse(b.finished_at) - Date.parse(b.started_at))
      : null;
  const facts = [
    left && `${left} left`,
    took,
    b.memory && `memory read: ${b.memory.examples} examples, ${b.memory.notes} notes`,
    b.again_of && (b.same_decisions ? "same decisions" : "decided again"),
    b.remote &&
      `remote ${b.remote.calls}/${b.remote.max_calls} calls · ${b.remote.tokens.toLocaleString("en-US")}/${b.remote.max_tokens.toLocaleString("en-US")} tokens${b.remote.network_failures ? ` · ${b.remote.network_failures} retried` : ""}`,
  ].filter(Boolean);
  const thumbs = b.status === "done" ? view.rows.filter((r) => r.thumb_url) : [];
  const n = (k: Count) =>
    k === "done"
      ? c.succeeded
      : k === "running"
        ? c.running + c.queued
        : k === "waiting"
          ? (c.waiting ?? 0)
          : c.failed;

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3 px-5 pb-5">
        <header className="flex h-header shrink-0 items-center gap-2.5">
          <Crumbs
            trail={[
              ["Pipelines", "/pipelines?tab=batches"],
              ...(isPipeline
                ? [
                    [
                      `${b.pipeline_title ?? "Pipeline"} v${b.pipeline_version}`,
                      `/pipelines/${b.pipeline_id}`,
                    ] as [string, string],
                  ]
                : []),
            ]}
            title={b.title}
          />
          <StateDot batch={b} />
          <span className="grow" />
          {canPause(b) && (
            <button
              type="button"
              aria-label="Pause"
              title="Pause"
              className="grid size-9 place-items-center rounded-full text-t2 hover:bg-s3"
              disabled={!!acts.busy}
              onClick={() => void acts.control(b, "pause")}
            >
              <Pause size={16} aria-hidden />
            </button>
          )}
          <button
            type="button"
            aria-label="More"
            className="grid size-9 place-items-center rounded-full text-t2 hover:bg-s3"
            onClick={(e) => openMenu(e, acts.menu(b, true))}
          >
            <MoreHorizontal size={18} aria-hidden />
          </button>
          {acts.primary(b, true)}
        </header>
        <RowsBar counts={c} tall />
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Rows by state" className="flex flex-wrap gap-2">
            {COUNTS.filter(([k]) => k === "done" || n(k)).map(([k, l, tone]) => (
              <button
                key={k}
                type="button"
                className="cntb"
                aria-pressed={only === k}
                onClick={() => setOnly((o) => (o === k ? null : k))}
              >
                <i className={tone} aria-hidden />
                {n(k)} {l}
              </button>
            ))}
          </div>
          <span className="grow" />
          <span className="mono text-micro text-t2">{facts.join(" · ")}</span>
        </div>
        {b.reason && (b.status === "paused" || b.status === "failed") && (
          <p className="m-0 rounded-field bg-s2 px-3 py-2 text-ui">
            {b.status === "paused" ? "Paused: " : "Failed: "}
            {b.reason}
          </p>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        {thumbs.length > 0 && (
          <div className="flex items-center gap-2 overflow-hidden">
            {thumbs.slice(0, 8).map((r) => (
              <button
                key={r.row}
                type="button"
                aria-label={`Row ${r.row}'s takes`}
                className="shrink-0 p-0"
                onClick={() => void openTakes(r)}
              >
                <img
                  loading="lazy"
                  decoding="async"
                  src={safeUrl(r.thumb_url)}
                  alt=""
                  className="h-[54px] w-24 rounded-lg bg-s3 object-cover"
                />
              </button>
            ))}
            {thumbs.length > 8 && (
              <span className="mono text-micro text-t2">+{thumbs.length - 8}</span>
            )}
          </div>
        )}

        {search.show && (
          <div className="flex justify-end">
            <SearchField {...search.field} label="Search rows" className="w-72 max-md:w-full" />
          </div>
        )}
        <div className="shrink-0 overflow-x-auto rounded-[20px_20px_20px_8px] bg-s1 px-2 py-1.5">
          {isPipeline ? (
            <RunTable
              batch={b}
              rows={rows}
              doc={(pipeline as PDoc | null) ?? null}
              titles={pipeline?.workflow_titles ?? {}}
              busy={busy}
              onRetry={(r) => void retry(r)}
              onOpen={(ids) => void openTakes(ids)}
              onMenu={(e, r) => openMenu(e, menuOfRow(r))}
              marks={chat.view ? rowMarks(chat.view.messages) : undefined}
            />
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Inputs</th>
                  <th>Step 1 · {b.workflow_title}</th>
                  <th>Takes</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const inputs = summarise(r);
                  return (
                    <tr key={r.row} onContextMenu={(e) => openMenu(e, menuOfRow(r))}>
                      <td className="m">{r.row}</td>
                      <td className="max-w-[420px] truncate" title={inputs}>
                        {inputs || "—"}
                      </td>
                      <td
                        className={
                          r.status === "failed"
                            ? "max-w-[360px] truncate text-bad"
                            : r.status === "running"
                              ? "font-medium text-linked"
                              : "m"
                        }
                        title={r.error ?? undefined}
                      >
                        {rowState(r)}
                        {r.attempt > 1 && ` · attempt ${r.attempt}`}
                      </td>
                      <td>
                        {r.thumb_url ? (
                          <button
                            type="button"
                            className="flex items-center gap-1.5 p-0"
                            aria-label={`Open row ${r.row}'s takes full screen`}
                            onClick={() => void openTakes(r)}
                          >
                            <img
                              loading="lazy"
                              decoding="async"
                              src={safeUrl(r.thumb_url)}
                              alt=""
                              className="h-7 w-12 rounded-md bg-s3 object-cover"
                            />
                            {r.take_ids.length > 1 && (
                              <span className="mono text-micro text-t2">
                                +{r.take_ids.length - 1}
                              </span>
                            )}
                          </button>
                        ) : (
                          <span className="mono text-meta text-t2">—</span>
                        )}
                      </td>
                      <td>
                        {canRetry(b, r) && (
                          <button
                            type="button"
                            className="chip h-chip-sm"
                            disabled={busy === `row${r.row}`}
                            onClick={() => void retry(r)}
                          >
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {search.q && !search.rows.length && !search.searching && (
            <NoMatch what="rows" onClear={() => search.setQ("")} />
          )}
          {search.q && search.searching && (
            <p role="status" className="m-0 p-2 text-center text-ui text-t2">
              Searching more rows…
            </p>
          )}
          {(search.q ? search.olderNext && !search.searching : !!cursor) && (
            <div className="flex justify-center p-2">
              <button
                type="button"
                className="chip h-chip-sm"
                disabled={busy === "more"}
                onClick={() => (search.q ? search.moreOlder() : void more())}
              >
                {search.q ? "Load more matches" : "More rows"}
              </button>
            </div>
          )}
        </div>
        {acts.dialogs}

        {viewer && (
          <FullScreen
            take={viewer.takes[viewer.i]}
            onClose={() => setViewer(null)}
            onStep={(d) =>
              setViewer((v) => v && { ...v, i: (v.i + d + v.takes.length) % v.takes.length })
            }
          />
        )}
      </main>
      {b.director && (
        <aside
          aria-label="Chat with director"
          className="aside m-3.5 flex max-h-[calc(100dvh-28px)] flex-[1_1_340px] flex-col gap-3 px-[18px] pt-4 pb-5 md:ml-0"
        >
          <ChatPanel batch={b} chat={chat} />
        </aside>
      )}
    </>
  );
}
