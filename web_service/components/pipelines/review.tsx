"use client";
// Pick as a culling screen (plan 62 P8; RedesignPipelinesEntry P5, P7): the breadcrumb (… › Batch 12 › Pick),
// Memory · N (its dialog) and where you are ("3 of 20"); a strip of the rows waiting (and those picked here, done),
// then the row picked from the strip: its candidates as a grid that fills the page, each with its judge checks
// (Hands ✓ Text ✗) and the judge's pick marked; Note (a judge example kept with the pick), Reject R, Agree A,
// Pick ↵. Keys: arrows move between candidates, Space picks, Enter sends, R rejects, A agrees, F full screen, J / K
// the next / previous row. A row leaves once picked; the last one ends with "Batch 12 · all picked". Live from the
// batch's events.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Download, NotebookPen } from "lucide-react";
import { Crumbs, EmptyState, ErrorNote, Toast } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { menuGroups, openMenu } from "@/components/context-menu";
import { takeGroups } from "@/components/take/dialogs";
import { peekTake, setStarred, useTakes } from "@/lib/take-cache";
import { MemoryDialog, useMemory } from "@/components/pipelines/memory";
import { followBatch } from "@/components/pipelines/pipelines";
import { api, message, ok, okOr, type S } from "@/lib/api";
import { audioDownloadItem } from "@/lib/audio-download";
import { inputSummary } from "@/lib/batches";
import { safeUrl } from "@/lib/format";
import { gridMove, initialPick, rejectLabel, togglePick } from "@/lib/pipeline-run";
import { useScreenTools } from "@/components/assistant/tools";
import { reviewTools, sendPick } from "@/components/pipelines/assistant";

type Item = S<"BatchReviewItem">;

export function Review({
  id,
  initial,
}: {
  id: string;
  initial?: { batch: S<"Batch">; review: S<"BatchReview"> };
}) {
  const [batch, setBatch] = useState(initial?.batch ?? null);
  const [items, setItems] = useState<Item[] | null>(initial?.review.items ?? null);
  const [error, setError] = useState("");
  const [full, setFull] = useState<{ item: Item; i: number } | null>(null);
  // the row shown: the URL's #row-N, else the first waiting
  const [cur, setCur] = useState<number | null>(() => {
    const m = typeof location !== "undefined" ? /^#row-(\d+)$/.exec(location.hash) : null;
    return m ? Number(m[1]) : null;
  });
  // rows picked here: they stay in the strip, done
  const [doneRows, setDoneRows] = useState<{ row: number; thumb?: string | null }[]>([]);
  const [allPicked, setAllPicked] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const path = { params: { path: { batch_id: id } } };
      const [b, r] = await Promise.all([
        ok(api.GET("/v1/studio/batches/{batch_id}", path)),
        ok(api.GET("/v1/studio/batches/{batch_id}/review", path)),
      ]);
      setBatch(b);
      setItems(r.items);
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only when the server's read failed
    if (!initial) void load();
  }, [initial, load]);

  // live: a row leaving its gate drops out; a row newly parked (or parked again) reloads the grid
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  });
  const reload = useRef<ReturnType<typeof setTimeout>>(undefined);
  const memory = useMemory(batch?.pipeline_id ?? null);
  const picked = useRef(new Set<number>()); // rows picked here whose pick pipelines has not taken yet
  const reloadMemory = useRef(memory.load);
  useEffect(() => {
    reloadMemory.current = memory.load;
  });
  useEffect(
    () =>
      followBatch(id, ["batch", "row"], (e) => {
        if (e.type === "batch") return setBatch(e.data);
        if (e.type !== "row") return;
        const r = e.data;
        const have = itemsRef.current?.find((x) => x.row === r.row);
        // pipelines took a pick (and wrote its judge example) only now: the memory reads again
        if (r.status !== "waiting" && picked.current.delete(r.row)) void reloadMemory.current();
        if (r.status !== "waiting") {
          if (have) setItems((l) => l?.filter((x) => x.row !== r.row) ?? l);
        } else if (!have || have.visit !== r.parked?.visit || have.attempt !== r.attempt) {
          clearTimeout(reload.current);
          reload.current = setTimeout(() => void load(), 300);
        }
      }),
    [id, load],
  );

  const list = items ?? [];
  const at = Math.max(
    0,
    list.findIndex((x) => x.row === cur),
  );
  const item = list[at];
  const go = (d: number) => {
    if (!list.length) return;
    setCur(list[(at + d + list.length) % list.length].row);
  };

  const done = (it: Item) => {
    picked.current.add(it.row);
    setDoneRows((l) => [
      ...l.filter((x) => x.row !== it.row),
      { row: it.row, thumb: it.candidates[0]?.thumb_url },
    ]);
    const rest = list.filter((x) => x.row !== it.row);
    // the next waiting row (after this one, else the first)
    setCur((rest.find((x) => x.row > it.row) ?? rest[0])?.row ?? null);
    setItems((l) => l?.filter((x) => x.row !== it.row) ?? l);
    if (!rest.length) setAllPicked(true);
  };
  // the assistant's pick at a gate (plan 18 §22.5): a card whose Yes sends the row's pick
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- `done` reads its refs on the card's Yes, after render
    reviewTools({
      batch,
      items,
      pick: async (it, takeIds) => {
        await sendPick(id, it, takeIds);
        done(it);
      },
    }),
  );
  const summarise = inputSummary(
    list.map((x) => ({ inputs: x.inputs }) as unknown as S<"BatchRow">),
  );

  // the strip: the rows waiting and those picked here, by row
  const strip = [
    ...list.map((x) => ({
      row: x.row,
      thumb: (x.suggested?.length
        ? x.candidates.find((c) => c.take_id === x.suggested![0])
        : x.candidates[0]
      )?.thumb_url,
      waiting: true,
    })),
    ...doneRows
      .filter((d) => !list.some((x) => x.row === d.row))
      .map((d) => ({ ...d, waiting: false })),
  ].sort((a, b) => a.row - b.row);
  const counts = memory.list?.counts;
  const batchHref = `/pipelines/batches/${id}`;

  return (
    <main id="main" className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-5 pb-5">
      <header className="flex h-header shrink-0 items-center gap-2.5">
        <Crumbs
          trail={[
            ["Pipelines", "/pipelines?tab=batches"],
            ...(batch?.pipeline_id
              ? [
                  [
                    `${batch.pipeline_title ?? "Pipeline"} v${batch.pipeline_version}`,
                    `/pipelines/${batch.pipeline_id}`,
                  ] as [string, string],
                ]
              : []),
            [batch?.title ?? "Batch", batchHref],
          ]}
          title="Pick"
        />
        <span className="grow" />
        {batch?.pipeline_id && (
          <button
            type="button"
            className="chip h-chip-sm"
            aria-haspopup="dialog"
            onClick={() => setMemoryOpen(true)}
          >
            Memory · {counts ? counts.judge_example + counts.note : "—"}
          </button>
        )}
        {items && (
          <span className="mono text-meta text-t2">
            {list.length ? `${at + 1} of ${list.length}` : "0 left"}
          </span>
        )}
      </header>
      {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
      {items?.length === 0 ? (
        <EmptyState
          action={
            <Link href={batchHref} className="chip">
              Back to batch
            </Link>
          }
        >
          Nothing to pick
        </EmptyState>
      ) : (
        <div className="flex min-h-0 flex-1 gap-4">
          <nav
            aria-label="Rows"
            className="flex w-[150px] shrink-0 flex-col gap-1.5 overflow-y-auto"
          >
            {strip.map((s) => (
              <button
                key={s.row}
                type="button"
                aria-current={item?.row === s.row ? "true" : undefined}
                disabled={!s.waiting}
                aria-label={`Row ${s.row}${s.waiting ? ", waiting" : ", picked"}`}
                className={`flex items-center gap-2 rounded-field p-1.5 text-left ${item?.row === s.row ? "bg-s3 shadow-[inset_0_0_0_1px_var(--ln)]" : "hover:bg-s2"} disabled:opacity-60`}
                onClick={() => setCur(s.row)}
              >
                <span className="mono w-[22px] text-micro text-t2">{s.row}</span>
                <span className="block h-[50px] w-[88px] overflow-hidden rounded-lg bg-s4">
                  {s.thumb && (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={safeUrl(s.thumb)}
                      alt=""
                      className="size-full object-cover"
                    />
                  )}
                </span>
                <i
                  aria-hidden
                  className={`size-[7px] shrink-0 rounded-full ${s.waiting ? "sb-wait" : "sb-done"}`}
                />
              </button>
            ))}
          </nav>
          {item && (
            <Cull
              key={`${item.row}:${item.attempt}:${item.gate}:${item.visit}`}
              batchId={id}
              item={item}
              inputs={summarise({ inputs: item.inputs } as unknown as S<"BatchRow">)}
              onDone={() => done(item)}
              onError={setError}
              onFull={(i) => setFull({ item, i })}
              onRow={go}
            />
          )}
        </div>
      )}
      {allPicked && batch && (
        <Toast
          tone="ok"
          onClose={() => setAllPicked(false)}
          actions={
            <Link href={batchHref} className="lk">
              Open
            </Link>
          }
        >
          {batch.title} · all picked
        </Toast>
      )}
      {full && (
        <FullScreen
          take={
            {
              id: full.item.candidates[full.i].take_id,
              kind: full.item.candidates[full.i].kind,
              title: `Row ${full.item.row}${full.item.candidates[full.i].seed != null ? ` · seed ${full.item.candidates[full.i].seed}` : ""}`,
              url: full.item.candidates[full.i].url,
              thumb_url: full.item.candidates[full.i].thumb_url,
              video: full.item.candidates[full.i].video,
            } as S<"Take">
          }
          onClose={() => setFull(null)}
          onStep={(d) =>
            setFull(
              (f) =>
                f && {
                  ...f,
                  i: (f.i + d + f.item.candidates.length) % f.item.candidates.length,
                },
            )
          }
        />
      )}
      {batch?.pipeline_id && (
        <MemoryDialog
          open={memoryOpen}
          onClose={() => {
            setMemoryOpen(false);
            void memory.load();
          }}
          pipelineId={batch.pipeline_id}
          title={batch.pipeline_title ?? batch.title}
        />
      )}
    </main>
  );
}

/** "gave up after 2 retries" (docs/mock/JudgeReview): a judge that found none that pass after looping back. */
const gaveUp = (n: number) => `gave up after ${n} ${n === 1 ? "retry" : "retries"}`;

/** One row's candidates, culled. */
function Cull({
  batchId,
  item,
  inputs,
  onDone,
  onError,
  onFull,
  onRow,
}: {
  batchId: string;
  item: Item;
  inputs: string;
  onDone: () => void;
  onError: (m: string) => void;
  onFull: (i: number) => void;
  /** J / K: the next (+1) or previous (−1) waiting row */
  onRow: (d: number) => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => initialPick(item));
  const [note, setNote] = useState("");
  const [noting, setNoting] = useState(false);
  const judge = item.kind === "judge";
  const suggested = item.suggested ?? [];
  const [focus, setFocus] = useState(0);
  const [busy, setBusy] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = item.candidates.length;
  useTakes(item.candidates.map((c) => c.take_id)); // their starred, for Star and S (alpha.12 row 5)
  const cols = n > 4 ? 4 : n > 1 ? 2 : 1;

  async function send(body: S<"BatchPick">) {
    if (busy) return;
    setBusy(true);
    try {
      // 409: the row moved on meanwhile (another tab picked, or it was stopped); it leaves the grid either way
      await okOr(
        api.POST("/v1/studio/batches/{batch_id}/rows/{row}/pick", {
          params: { path: { batch_id: batchId, row: String(item.row) } },
          body,
        }),
        409,
      );
      onDone();
    } catch (e) {
      onError(message(e));
      setBusy(false);
    }
  }
  const withNote = judge && note.trim() ? { note: note.trim() } : {};
  const pick = () => picked.length && void send({ gate: item.gate, take_ids: picked, ...withNote });
  const reject = () => void send({ gate: item.gate, reject: true, ...withNote });
  const agree = () =>
    judge && suggested.length && void send({ gate: item.gate, take_ids: suggested, ...withNote });

  // the keys work anywhere on the page but in a field
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keys.current = (e) => {
      const t = e.target as HTMLElement;
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        t.closest("input, textarea, dialog, [role=menu]") ||
        document.querySelector("dialog[open]")
      )
        return;
      const k = e.key;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(k)) {
        e.preventDefault();
        const to = gridMove(focus, k, n, cols);
        setFocus(to);
        refs.current[to]?.focus();
      } else if (k === "Enter") {
        // another button or link keeps its own Enter (Reject, Agree, the nav): only a tile or the page sends the pick
        if (t.closest("button, a") && !refs.current.includes(t as HTMLButtonElement)) return;
        e.preventDefault();
        pick();
      } else if (k === " " && t.tagName !== "BUTTON") {
        e.preventDefault();
        setPicked((p) => togglePick(p, item.candidates[focus].take_id, item.keep));
      } else if (k.toLowerCase() === "r") {
        e.preventDefault();
        reject();
      } else if (k.toLowerCase() === "a" && judge) {
        e.preventDefault();
        agree();
      } else if (k.toLowerCase() === "f") {
        e.preventDefault();
        onFull(focus);
      } else if (k.toLowerCase() === "s") {
        // alpha.12 row 5: S stars the focused take, as Gallery
        e.preventDefault();
        const id = item.candidates[focus].take_id;
        void setStarred(id, !peekTake(id)?.starred).catch((x) => onError(message(x)));
      } else if (k.toLowerCase() === "j" || k.toLowerCase() === "k") {
        e.preventDefault();
        onRow(k.toLowerCase() === "j" ? 1 : -1);
      }
    };
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  return (
    <section
      id={`row-${item.row}`}
      aria-labelledby={`rv-${item.row}`}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 id={`rv-${item.row}`} className="m-0 shrink-0 font-display text-[20px] font-bold">
          Row {item.row}
        </h2>
        <span className="mono min-w-0 truncate text-micro text-t2" title={inputs}>
          {[
            inputs,
            item.keep > 1 && `pick 1 to ${item.keep}`,
            item.visit > 1 && `attempt ${item.visit}`,
            judge && item.verdict === "fail" && item.visit > 1 && gaveUp(item.visit - 1),
            item.model,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <div
        role="group"
        aria-label={`Row ${item.row} candidates`}
        className="grid min-h-0 flex-1 gap-3"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {item.candidates.map((c, i) => {
          const on = picked.includes(c.take_id);
          const theirs = suggested.includes(c.take_id);
          return (
            <button
              key={c.take_id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              tabIndex={i === focus ? 0 : -1}
              aria-pressed={on}
              aria-label={`Take ${i + 1}${c.seed != null ? `, seed ${c.seed}` : ""}${theirs ? ", the judge's pick" : ""}${on ? ", picked" : ""}`}
              className={`relative flex min-h-[120px] flex-col overflow-hidden rounded-[14px] bg-inset p-0 ${on ? "shadow-[0_0_0_2px_var(--a1)]" : ""}`}
              onFocus={() => setFocus(i)}
              onClick={() => setPicked((p) => togglePick(p, c.take_id, item.keep))}
              onKeyDown={(e) => {
                // Enter sends the pick (the page's keys handle it): no click, so it does not toggle too
                if (e.key === "Enter") e.preventDefault();
              }}
              onDoubleClick={() => onFull(i)}
              // plan 56: the take's menu, the shared take dialogs
              onContextMenu={(e) => {
                const g = takeGroups(
                  { id: c.take_id, kind: c.kind, title: `Row ${item.row} · take ${i + 1}` },
                  { onError, starKeys: "S" },
                );
                openMenu(e, {
                  title: `Take ${i + 1}`,
                  // the shared group order (Menus 1.2): Run, Take, then Star (S; alpha.12 row 5) and Download
                  items: menuGroups({
                    run: g.run,
                    take: g.take,
                    organise: [
                      ...g.organise,
                      c.kind === "audio" &&
                        audioDownloadItem(
                          { id: "take.download", label: "Download", icon: Download },
                          c.take_id,
                          onError,
                        ),
                    ],
                  }),
                });
              }}
            >
              <img
                loading="lazy"
                decoding="async"
                src={safeUrl(c.thumb_url)}
                alt=""
                className="min-h-0 w-full flex-1 object-contain"
              />
              {theirs && (
                <span className="absolute top-2 left-2 rounded-full bg-a1 px-2 text-micro leading-[18px] font-semibold text-on1">
                  Judge
                </span>
              )}
              {c.judge && (
                <span
                  className="absolute right-2 bottom-2 left-2 flex flex-wrap gap-1.5"
                  title={c.judge.reason}
                >
                  {c.judge.checks.map((k) => (
                    <span
                      key={k.criterion}
                      className={`max-w-full truncate rounded-full px-2 text-micro leading-[18px] ${k.pass ? "bg-s3 text-t1" : "bg-[color-mix(in_srgb,var(--warn)_30%,var(--s3))] text-t1"}`}
                    >
                      {k.criterion} {k.pass ? "✓" : "✗"}
                    </span>
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {judge && noting && (
        <input
          autoFocus
          aria-label="Why this one? Kept with your pick as an example for the judge"
          className="in"
          maxLength={2000}
          placeholder="The softer one keeps the fox's face; sharpness matters less"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              pick();
            }
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        {judge && (
          <button
            type="button"
            className="chip"
            aria-pressed={noting}
            onClick={() => setNoting((v) => !v)}
          >
            <NotebookPen size={16} aria-hidden />
            Note
          </button>
        )}
        <span className="grow" />
        <button
          type="button"
          className="ghost h-key"
          disabled={busy}
          title={rejectLabel(item)}
          onClick={reject}
        >
          Reject <kbd className="font-mono text-micro opacity-70">R</kbd>
        </button>
        {judge && suggested.length > 0 && (
          <button type="button" className="chip h-key" disabled={busy} onClick={agree}>
            Agree <kbd className="font-mono text-micro opacity-70">A</kbd>
          </button>
        )}
        <button
          type="button"
          className="key h-key px-[18px]"
          disabled={busy || !picked.length}
          onClick={pick}
        >
          Pick{picked.length > 1 ? ` ${picked.length}` : ""}{" "}
          <kbd className="font-mono text-micro opacity-70">↵</kbd>
        </button>
      </div>
    </section>
  );
}
