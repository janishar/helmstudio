"use client";
// The run table of a pipeline batch (plan 8.3, docs/mock/PipelineGraph.dc.html's table): one line per row, one cell
// per step, gate, judge, write, decide, agent and custom node the row reached, each one line of text (its last
// visit: "done · 4 takes", "done · 2 attempts", a fanned-out step's shots summed up), opening its takes; a judge's
// one line in its tone (its verdict and first failed criterion), opening its attempts side by side with each take's
// reason per criterion (docs/mock/AgentNodes.dc.html); the takes it ended with, and per row Open in gallery, Pick
// and Retry. The row's number opens its execution view. Rows the director added or changed are marked
// (docs/mock/DirectorChat.dc.html).
import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { Modal } from "@/components/kit";
import { api, ok, type S } from "@/lib/api";
import { canRetry, inputSummary } from "@/lib/batches";
import { safeUrl } from "@/lib/format";
import {
  canPick,
  cellSummary,
  judgeLine,
  judgeSummary,
  rowTakes,
  runColumns,
  settledCell,
  unreached,
  type CellLine,
} from "@/lib/pipeline-run";
import { nodeLabel, type PDoc } from "@/lib/pipeline";
import { useTakes } from "@/lib/take-cache";

type Row = S<"BatchRow">;

const TONE: Record<CellLine["tone"], string> = {
  "": "mono text-[12px] text-t2",
  ok: "text-a1",
  run: "font-medium text-a2",
  warn: "text-warn",
  wait: "text-[#c1a8f5]",
};

export function RunTable({
  batch: b,
  rows,
  doc,
  titles,
  busy,
  onRetry,
  onOpen,
  marks = {},
  media,
  onMenu,
}: {
  batch: S<"Batch">;
  rows: Row[];
  doc: PDoc | null;
  titles: Record<string, string>;
  busy: string;
  onRetry: (r: Row) => void;
  /** opens takes full screen */
  onOpen: (ids: string[]) => void;
  /** the rows the director added or changed (lib/chat rowMarks) */
  marks?: Record<number, { how: "added" | "changed" }>;
  /** workflow id → what it makes, to name a step's column by it */
  media?: Record<string, string | undefined>;
  /** a row's right-click: its menu (PD10) */
  onMenu?: (e: React.MouseEvent, r: Row) => void;
}) {
  const cols = runColumns(doc, rows, titles, media);
  const summarise = inputSummary(rows);
  const pick = canPick(b);
  const [judged, setJudged] = useState<{ row: Row; cell: S<"BatchCell">; title: string } | null>(
    null,
  );
  const name = (id: string) => (doc ? nodeLabel(doc, id, titles) : id);
  return (
    <>
      <table className="grid-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Inputs</th>
            {cols.map((c) => (
              <th key={c.node}>{c.title}</th>
            ))}
            <th>Takes</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const inputs = summarise(r);
            const out = rowTakes(r);
            return (
              <tr key={r.row} onContextMenu={onMenu && ((e) => onMenu(e, r))}>
                <td className="m">
                  <Link
                    href={`/pipelines/batches/${b.id}/rows/${r.row}`}
                    title="Execution view"
                    aria-label={`Row ${r.row}: execution view`}
                    className="text-t2 no-underline hover:text-t1"
                  >
                    {r.row}
                  </Link>
                </td>
                <td className="max-w-[240px]" title={inputs}>
                  <span className="block truncate">{inputs || "—"}</span>
                  {marks[r.row] && (
                    <span className="st mt-1 text-[#c1a8f5] shadow-[inset_0_0_0_1px_#c1a8f5]">
                      {marks[r.row].how} by the director
                    </span>
                  )}
                </td>
                {cols.map((c) => {
                  const cell = settledCell(
                    r.cells?.find((x) => x.node === c.node),
                    r.status,
                  );
                  if (cell?.kind === "judge" && cell.attempts.length) {
                    const j = judgeSummary(cell, name);
                    return (
                      <td key={c.node}>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          className={`max-w-[280px] truncate p-0 text-left hover:brightness-125 ${TONE[j.tone]}`}
                          title="Every attempt with its reasons"
                          onClick={() => setJudged({ row: r, cell, title: c.title })}
                        >
                          {j.text}
                        </button>
                      </td>
                    );
                  }
                  if (!cell?.attempts.length)
                    return (
                      <td key={c.node} className="m">
                        {unreached(r)}
                      </td>
                    );
                  const l = cellSummary(cell);
                  const tone = `max-w-[260px] truncate ${TONE[l.tone]}`;
                  return (
                    <td key={c.node} title={l.error ?? undefined}>
                      {l.takes.length ? (
                        <button
                          type="button"
                          className={`p-0 text-left hover:brightness-125 ${tone}`}
                          aria-label={`Open the takes of row ${r.row}, ${c.title}: ${l.text}`}
                          onClick={() => onOpen(l.takes)}
                        >
                          {l.text}
                        </button>
                      ) : (
                        <span className={`block ${tone}`}>{l.text}</span>
                      )}
                    </td>
                  );
                })}
                <td>
                  {out.thumb ? (
                    <button
                      type="button"
                      className="flex items-center gap-1.5 p-0"
                      aria-label={`Open row ${r.row}'s takes full screen`}
                      onClick={() => onOpen(out.ids)}
                    >
                      <img
                        loading="lazy"
                        decoding="async"
                        src={safeUrl(out.thumb)}
                        alt=""
                        className="h-10 w-16 rounded-md bg-s3 object-cover"
                      />
                      {out.ids.length > 1 && (
                        <span className="mono text-[11px] text-t2">+{out.ids.length - 1}</span>
                      )}
                    </button>
                  ) : (
                    <span className="mono text-[12px] text-t2">—</span>
                  )}
                </td>
                <td>
                  <span className="flex items-center gap-1.5">
                    {r.status === "succeeded" && out.ids.length > 0 && (
                      <Link href="/gallery" className="chip bevel h-[30px]">
                        Open in gallery
                      </Link>
                    )}
                    {r.status === "waiting" && pick && (
                      <Link
                        href={`/pipelines/batches/${b.id}/review#row-${r.row}`}
                        className="chip bevel h-[30px]"
                      >
                        Pick
                      </Link>
                    )}
                    {canRetry(b, r) && (
                      <button
                        type="button"
                        className="chip bevel h-[30px]"
                        disabled={busy === `row${r.row}`}
                        onClick={() => onRetry(r)}
                      >
                        Retry
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {judged && <JudgeAttempts batchId={b.id} {...judged} onClose={() => setJudged(null)} />}
    </>
  );
}

/** A judge cell opened (PD7): one tab per attempt ("Try 2 · pass"), and a grid of the takes it saw: each check's
 * ✓ / ✕ per take (from the row's decisions; without them, the take's first failed must) and each take's reason; the
 * kept take ringed. */
function JudgeAttempts({
  batchId,
  row,
  cell,
  title,
  onClose,
}: {
  batchId: string;
  row: Row;
  cell: S<"BatchCell">;
  title: string;
  onClose: () => void;
}) {
  const [decisions, setDecisions] = useState<S<"Decision">[]>([]);
  useEffect(() => {
    let stop = false;
    ok(
      api.GET("/v1/studio/batches/{batch_id}/rows/{row}/decisions", {
        params: {
          path: { batch_id: batchId, row: String(row.row) },
          query: { attempt: row.attempt },
        },
      }),
    )
      .then((l) => !stop && setDecisions(l.decisions))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [batchId, row.row, row.attempt]);
  const ids = cell.attempts.flatMap((a) => a.judged?.takes.map((t) => t.take_id) ?? []);
  const take = useTakes(ids);
  const [on, setOn] = useState(cell.attempts.length - 1);
  const a = cell.attempts[on] ?? cell.attempts[0];
  const takes = a.judged?.takes ?? [];
  const d = decisions.find((x) => x.id === a.decision_id)?.judge;
  const kept = a.take_ids.length ? a.take_ids : (a.judged?.suggested ?? []);
  const checks = (t: (typeof takes)[number]) =>
    d?.takes.find((x) => x.take_id === t.take_id)?.checks ??
    (t.first_failed ? [{ criterion: t.first_failed, pass: false }] : []);
  const criteria = [...new Set(takes.flatMap((t) => checks(t).map((c) => c.criterion)))];
  const cols = { gridTemplateColumns: `140px repeat(${takes.length}, minmax(0, 1fr))` };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Row ${row.row} · ${title}`}
      width="w-[min(96vw,1000px)]"
      tools={
        cell.attempts.length > 1 && (
          <div role="tablist" aria-label="Attempts" className="seg">
            {cell.attempts.map((x, i) => {
              const line = judgeLine(x);
              const pass = x.judged?.verdict === "pass";
              return (
                <button
                  key={x.visit}
                  type="button"
                  role="tab"
                  aria-selected={i === on}
                  title={line.text}
                  onClick={() => setOn(i)}
                >
                  Try {x.visit}
                  {pass && " · pass"}
                </button>
              );
            })}
          </div>
        )
      }
      foot={{ cancel: "Close" }}
    >
      {takes.length ? (
        <div className="grid items-center gap-x-3 gap-y-2 text-ui" style={cols}>
          <span />
          {takes.map((t, i) => {
            const tk = take(t.take_id);
            return (
              <span
                key={t.take_id}
                className={`block aspect-video overflow-hidden rounded-lg bg-s4 ${kept.includes(t.take_id) ? "shadow-[0_0_0_2px_var(--a1)]" : ""}`}
                aria-label={`Take ${i + 1}${kept.includes(t.take_id) ? ", kept" : ""}`}
              >
                {tk?.thumb_url && (
                  <img
                    loading="lazy"
                    decoding="async"
                    src={safeUrl(tk.thumb_url)}
                    alt=""
                    className="size-full object-cover"
                  />
                )}
              </span>
            );
          })}
          {criteria.map((k) => (
            <Fragment key={k}>
              <span className="truncate text-t2">{k}</span>
              {takes.map((t) => {
                const c = checks(t).find((x) => x.criterion === k);
                return (
                  <span
                    key={t.take_id}
                    className={c ? (c.pass ? "text-t2" : "text-bad") : "text-t2"}
                    aria-label={c ? `${k}: ${c.pass ? "passed" : "failed"}` : `${k}: not checked`}
                  >
                    {c ? (c.pass ? "✓" : "✕") : "—"}
                  </span>
                );
              })}
            </Fragment>
          ))}
          <span className="text-t2">Reason</span>
          {takes.map((t) => (
            <span key={t.take_id} className="line-clamp-2 text-meta" title={t.reason}>
              {kept.includes(t.take_id) && <b className="font-semibold">Kept · </b>}
              {t.reason}
            </span>
          ))}
        </div>
      ) : (
        <p className="m-0 text-ui text-t2">{judgeLine(a).text}</p>
      )}
    </Modal>
  );
}
