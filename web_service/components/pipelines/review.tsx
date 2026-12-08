"use client";
// The review grid (docs/mock/Pipeline.dc.html's pick, plan 16.2 Gate): every row parked on a gate with its
// candidates; pick 1 to keep of them, or none (try again, move on or fail, as the gate's branch says), per row and in
// any order. Keyboard: arrows move between candidates, Space picks, Enter sends the pick, R rejects all, F opens the
// focused take full screen. A row parked on a judge (docs/mock/JudgeReview.dc.html) opens with the judge's pick
// pre-selected, each take's reason and checks, A agrees, and a note kept with the pick as a judge example; the
// pipeline's Memory is the aside. Live from the batch's events. The mock's step strip, Add step, the motion prompt and
// the step-settings panel belong to the pipeline's Studio view of a later milestone and are left out.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorNote, Info } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { menuGroups, openMenu } from "@/components/context-menu";
import { takeGroups } from "@/components/take/dialogs";
import { MemoryPanel } from "@/components/pipelines/memory";
import { StateChip, followBatch } from "@/components/pipelines/pipelines";
import { api, message, ok, okOr, type S } from "@/lib/api";
import { audioDownloadItem } from "@/lib/audio-download";
import { Download } from "lucide-react";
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
  const [picks, setPicks] = useState(0);
  const picked = useRef(new Set<number>()); // rows picked here whose pick pipelines has not taken yet
  useEffect(
    () =>
      followBatch(id, ["batch", "row"], (e) => {
        if (e.type === "batch") return setBatch(e.data);
        if (e.type !== "row") return;
        const r = e.data;
        const have = itemsRef.current?.find((x) => x.row === r.row);
        // pipelines took a pick (and wrote its judge example) only now: the memory reads again
        if (r.status !== "waiting" && picked.current.delete(r.row)) setPicks((n) => n + 1);
        if (r.status !== "waiting") {
          if (have) setItems((l) => l?.filter((x) => x.row !== r.row) ?? l);
        } else if (!have || have.visit !== r.parked?.visit || have.attempt !== r.attempt) {
          clearTimeout(reload.current);
          reload.current = setTimeout(() => void load(), 300);
        }
      }),
    [id, load],
  );

  const done = (row: number) => {
    picked.current.add(row);
    setPicks((n) => n + 1);
    // keyboard review goes on: focus moves to the next waiting row's first take
    const next =
      items?.find((x) => x.row !== row && x.row > row) ?? items?.find((x) => x.row !== row);
    setItems((l) => l?.filter((x) => x.row !== row) ?? l);
    if (next)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`#row-${next.row} [role=group] button`)?.focus(),
      );
  };
  // the assistant's pick at a gate (plan 18 §22.5): a card whose Yes sends the row's pick
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- `done` reads its refs on the card's Yes, after render
    reviewTools({
      batch,
      items,
      pick: async (it, takeIds) => {
        await sendPick(id, it, takeIds);
        done(it.row);
      },
    }),
  );
  const summarise = inputSummary(
    (items ?? []).map((x) => ({ inputs: x.inputs }) as unknown as S<"BatchRow">),
  );

  // the memory stays once a judge's row was here: the last pick's example shows after its row has gone
  const judging = !!items?.some((x) => x.kind === "judge");
  const [judges, setJudges] = useState(judging);
  if (judging && !judges) setJudges(true);
  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-5 pt-4 pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="m-0 flex items-center font-display text-[18px] font-bold tracking-[0.02em]">
            {/* the title leads back to its batch (the board draws no back chevron) */}
            <Link href={`/pipelines/batches/${id}`} title="The batch">
              {batch?.title ?? "Review"}
            </Link>
            <Info>
              Parked rows hold nothing in the queue: pick in any order. A judge&apos;s pick is
              pre-selected: A agrees, a click changes it. Arrows move, Space picks, Enter sends, R
              rejects all, F shows a take full screen.
            </Info>
          </h1>
          {items && (
            <span className="rounded-full bg-s2 px-2.5 py-1 text-[12px] font-medium text-t2">
              {items.length} row{items.length === 1 ? "" : "s"} waiting for a pick
            </span>
          )}
          <div className="grow" />
          {batch && <StateChip batch={batch} />}
        </div>
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        {items?.length === 0 && (
          <p className="text-t2">
            No row is waiting for a pick.{" "}
            <Link href={`/pipelines/batches/${id}`} className="underline">
              Back to the batch
            </Link>
          </p>
        )}
        {items?.map((it) => (
          <ReviewRow
            key={`${it.row}:${it.attempt}:${it.gate}:${it.visit}`}
            batchId={id}
            item={it}
            inputs={summarise({ inputs: it.inputs } as unknown as S<"BatchRow">)}
            onDone={() => done(it.row)}
            onError={setError}
            onFull={(i) => setFull({ item: it, i })}
          />
        ))}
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
      </main>
      {judges && batch?.pipeline_id && (
        <aside
          aria-label="Memory"
          className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-3.5 px-[18px] pt-4 pb-6 md:ml-0"
        >
          <MemoryPanel
            key={picks}
            pipelineId={batch.pipeline_id}
            title={batch.pipeline_title ?? batch.title}
          />
        </aside>
      )}
    </>
  );
}

/** "gave up after 2 retries" (docs/mock/JudgeReview): a judge that found none that pass after looping back. */
const gaveUp = (n: number) => `gave up after ${n} ${n === 1 ? "retry" : "retries"}`;

function ReviewRow({
  batchId,
  item,
  inputs,
  onDone,
  onError,
  onFull,
}: {
  batchId: string;
  item: Item;
  inputs: string;
  onDone: () => void;
  onError: (m: string) => void;
  onFull: (i: number) => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => initialPick(item));
  const [note, setNote] = useState("");
  const judge = item.kind === "judge";
  const suggested = item.suggested ?? [];
  const same = (a: string[]) =>
    a.length === suggested.length && a.every((x) => suggested.includes(x));
  const [focus, setFocus] = useState(0);
  const [busy, setBusy] = useState(false);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const n = item.candidates.length;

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
  const idx = (t: string) => item.candidates.findIndex((c) => c.take_id === t) + 1;

  return (
    <section
      id={`row-${item.row}`}
      aria-labelledby={`rv-${item.row}`}
      className="panel flex flex-col gap-3.5 p-5"
      style={{ background: "var(--in)" }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`rv-${item.row}`} className="m-0 font-display text-[20px] font-bold">
          Row {item.row} ·{" "}
          {judge
            ? `${item.gate_title ?? "Judge"} ${suggested.length ? `suggests ${suggested.length === 1 ? `take ${idx(suggested[0])}` : `${suggested.length} takes`}` : "found none that pass"}`
            : (item.gate_title ?? `Pick ${item.keep === 1 ? "one" : `up to ${item.keep}`}`)}
        </h2>
        <span className="max-w-[60%] truncate text-[12px] text-t2" title={inputs}>
          {inputs}
          {inputs && " · "}
          {item.keep === 1 ? "pick 1" : `pick 1 to ${item.keep}`} of {n}
          {item.visit > 1 && ` · attempt ${item.visit}`}
          {judge && item.verdict === "fail" && item.visit > 1 && ` · ${gaveUp(item.visit - 1)}`}
          {item.model && ` · ${item.model}`}
        </span>
      </div>
      <div
        role="group"
        aria-label={`Row ${item.row} candidates`}
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        onKeyDown={(e) => {
          const k = e.key;
          if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(k)) {
            e.preventDefault();
            // the columns as drawn (2 below lg, 4 from lg)
            const cols = getComputedStyle(e.currentTarget).gridTemplateColumns.split(" ").length;
            const to = gridMove(focus, k, n, cols);
            setFocus(to);
            refs.current[to]?.focus();
          } else if (k === "Enter") {
            e.preventDefault();
            pick();
          } else if (k.toLowerCase() === "r" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            reject();
          } else if (k.toLowerCase() === "a" && !e.metaKey && !e.ctrlKey && judge) {
            e.preventDefault();
            agree();
          } else if (k.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            onFull(focus);
          }
        }}
      >
        {item.candidates.map((c, i) => {
          const on = picked.includes(c.take_id);
          const theirs = suggested.includes(c.take_id);
          return (
            <div key={c.take_id} className="flex min-w-0 flex-col gap-1.5">
              <button
                ref={(el) => {
                  refs.current[i] = el;
                }}
                type="button"
                tabIndex={i === focus ? 0 : -1}
                aria-pressed={on}
                aria-label={`Take ${i + 1}${c.seed != null ? `, seed ${c.seed}` : ""}${theirs ? ", the judge's pick" : ""}${on ? ", picked" : ""}`}
                className={`flex min-h-[150px] flex-col overflow-hidden rounded-field p-0 text-[12px] ${on ? "border-2 border-a2 bg-s1 text-t1" : "border border-dashed border-dash bg-panel text-t2"}`}
                onFocus={() => setFocus(i)}
                onClick={() => setPicked((p) => togglePick(p, c.take_id, item.keep))}
                onKeyDown={(e) => {
                  // Enter sends the pick (the grid handles it): no click, so it does not toggle too
                  if (e.key === "Enter") e.preventDefault();
                }}
                onDoubleClick={() => onFull(i)}
                // plan 56: the take's menu, the shared take dialogs
                onContextMenu={(e) =>
                  openMenu(e, {
                    title: `Take ${i + 1}`,
                    // the shared group order (Menus 1.2): Run, Take, then Download under Organise
                    items: menuGroups({
                      ...takeGroups({
                        id: c.take_id,
                        kind: c.kind,
                        title: `Row ${item.row} · take ${i + 1}`,
                      }),
                      organise: [
                        c.kind === "audio" &&
                          audioDownloadItem(
                            { id: "take.download", label: "Download", icon: Download },
                            c.take_id,
                            onError,
                          ),
                      ],
                    }),
                  })
                }
              >
                <img
                  loading="lazy"
                  decoding="async"
                  src={safeUrl(c.thumb_url)}
                  alt=""
                  className="min-h-0 w-full flex-1 object-contain"
                  style={{
                    background: "var(--in)",
                    aspectRatio: c.width && c.height ? `${c.width} / ${c.height}` : "1",
                  }}
                />
                <span className="mono px-2 py-1.5">
                  take{c.seed != null && ` · seed ${c.seed}`}
                  {theirs ? " · judge's pick" : on && " · picked"}
                </span>
              </button>
              {c.judge && (
                <>
                  <span className="text-[12px] text-[var(--t1b)]">{c.judge.reason}</span>
                  <span className="flex flex-wrap gap-1">
                    {c.judge.checks.map((k) => (
                      <span
                        key={k.criterion}
                        title={`${k.criterion} (${k.level === "must" ? "must" : "nice to have"}): ${k.pass ? "passed" : "failed"}`}
                        className={`max-w-full truncate rounded-full px-[7px] py-px text-[11px] ${k.pass ? "bg-s3 text-t2" : "text-warn shadow-[inset_0_0_0_1px_var(--warn)]"}`}
                      >
                        {k.criterion}
                      </span>
                    ))}
                  </span>
                </>
              )}
            </div>
          );
        })}
      </div>
      {judge && (
        <>
          <label htmlFor={`note-${item.row}`} className="text-[12px] text-t2">
            Why this one? Kept with your pick as an example for the judge (optional)
          </label>
          <input
            id={`note-${item.row}`}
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
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-lg bg-s5 px-2.5 py-1 font-mono text-[12px]">
          {picked.length} of {item.keep} picked
          {judge && suggested.length > 0 && same(picked) && " · the judge's"}
        </span>
        <div className="grow" />
        <button type="button" className="chip bevel" disabled={busy} title="R" onClick={reject}>
          {rejectLabel(item)}
        </button>
        {judge && suggested.length > 0 && (
          <button type="button" className="chip bevel" disabled={busy} title="A" onClick={agree}>
            Agree · A
          </button>
        )}
        <button
          type="button"
          className="key h-11 px-6 text-[14px]"
          style={{ background: "var(--a2)", color: "var(--on2)" }}
          disabled={busy || !picked.length}
          title="Enter"
          onClick={pick}
        >
          Pick {picked.length > 1 ? picked.length : ""}
        </button>
      </div>
    </section>
  );
}
