"use client";
// Magic's header pieces (plan 62 P6a, RedesignMagicTimeline S1–S3, S10; RedesignMagicDeep MD1, MD13): the stage chip
// (the first stage not done, its menu of every stage), Versions (Snapshots, History and Sends in one popover, each row
// with its own right-click menu) and the time a version was made in short ("now", "4 min", "2 d").
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Layers } from "lucide-react";
import { openMenu, type MenuItem } from "@/components/context-menu";
import { ItemButton } from "@/components/item-button";
import { ErrorNote } from "@/components/kit";
import { historyMenu, sendMenu, snapshotMenu, stageMenu, type Act } from "@/components/magic/menus";
import { byOf, opWords } from "@/components/magic/assistant";
import { timelineHref, type Send, type SendApi } from "@/components/magic/send";
import type { Snapshot } from "@/components/magic/use-board";
import { clock, type Block, type Doc } from "@/lib/magic";
import { scenesOf, stages, type Stage } from "@/lib/magic-script";
import { duration } from "@/lib/hosts";
import { message, type S } from "@/lib/api";

/** A version's age in short: "now" under a minute, else "4 min", "2 h", "3 d". */
export const age = (iso: string, now = Date.now()) =>
  now - Date.parse(iso) < 60_000 ? "now" : duration(now - Date.parse(iso));

/** A stage's count as the chip says it: "3", "0/5", "✓", "—". */
export const stageCount = (s: Stage) =>
  s.count
    .split(" · ")[0]
    .replace(/ \/ /, "/")
    .replace(/ [a-z]+$/, "");

/** Why a stage can't start yet (MD1: the stage list's second line): the stage before it has nothing to give. */
export function stageWhy(d: Doc, s: Stage): string | undefined {
  if (s.done) return undefined;
  const scenes = scenesOf(d);
  const frames = d.blocks.some((b) => b.kind === "frame");
  if (s.id === "breakdown" && !scenes.length) return "No scenes";
  if (s.id === "sheets" && !d.assets.length) return "No assets";
  if (s.id === "storyboard" && !frames)
    return scenes.length && scenes.every((x) => !x.request.refs?.length)
      ? "No scenes broken down"
      : undefined;
  if (s.id === "animatic" && !frames) return "No frames";
  return undefined;
}

/** The stage chip (S1, MD1): a dot per stage, the first not done (else the last) by name and count. Its list: every
 * stage, ticked when done, why it can't start yet under its name; a click opens its page, a right-click its menu
 * (Open, Run this stage). */
export function StageChip({
  act: a,
  shotDone,
  onStage,
}: {
  act: Act;
  shotDone: (b: Block) => boolean;
  onStage: (s: Stage["id"]) => void;
}) {
  const fps = a.doc.target.fps;
  const list = stages(a.doc, shotDone, (f) => clock(f, fps));
  const now = list.find((s) => !s.done) ?? list.at(-1)!;
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="stgc"
        popoverTarget="magic-stages"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Stage: ${now.name} ${stageCount(now)}`}
        style={{ anchorName: "--magic-stages" } as React.CSSProperties}
        onContextMenu={(e) => openMenu(e, stageMenu(a, now.id))}
      >
        <span className="dots" aria-hidden>
          {list.map((s) => (
            <i key={s.id} className={s === now ? "cur" : s.done ? "on" : ""} />
          ))}
        </span>
        <b>{now.name}</b>
        <span className="text-t2">{stageCount(now)}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      <div
        ref={pop}
        id="magic-stages"
        popover="auto"
        role="dialog"
        aria-label="Stages"
        className="pop vrs w-[260px] flex-col gap-0.5 p-1.5 open:flex"
        onToggle={(e) => setOpen((e as unknown as { newState: string }).newState === "open")}
        style={
          {
            positionAnchor: "--magic-stages",
            positionArea: "bottom",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        {list.map((s) => {
          const why = stageWhy(a.doc, s);
          return (
            <button
              key={s.id}
              type="button"
              className={`vr ${s === now ? "on" : ""}`}
              aria-current={s === now ? "step" : undefined}
              onClick={() => {
                pop.current?.hidePopover?.();
                onStage(s.id);
              }}
              onContextMenu={(e) => openMenu(e, stageMenu(a, s.id))}
            >
              <span className="w-3.5 shrink-0 text-a1" aria-label={s.done ? "done" : undefined}>
                {s.done ? "✓" : ""}
              </span>
              <span className={`flex min-w-0 grow flex-col ${why ? "text-t2" : ""}`}>
                <b className="font-medium">{s.name}</b>
                {why && <small className="text-micro">{why}</small>}
              </span>
              <em>{stageCount(s)}</em>
            </button>
          );
        })}
      </div>
    </>
  );
}

type Rev = S<"MagicRevisionItem">;
type Tab = "snapshots" | "history" | "sends";

// the press that light-dismissed the popover is not the press that opens it again (Menus 1.9)
let closedAt = 0;
/** `board.versions`' pick: opens Versions, or closes it when open. */
export function toggleVersions() {
  const el = document.getElementById("magic-versions");
  if (!el) return;
  let isOpen = false;
  try {
    isOpen = el.matches(":popover-open");
  } catch {
    /* jsdom knows no :popover-open */
  }
  if (isOpen) el.hidePopover?.();
  else if (Date.now() - closedAt > 250) el.showPopover?.();
}

/** Versions (S2, MD13): one popover, its tabs Snapshots, History and Sends. A row's right-click is its menu. */
export function Versions({
  item,
  snapshots,
  onSave,
  onRestore,
  onRename,
  onDelete,
  revisions,
  revision,
  onRestoreRev,
  sends,
  sendsApi,
  onSendsChanged,
}: {
  /** the toolbar's `board.versions` (its pick opens the popover) */
  item: MenuItem;
  snapshots: Snapshot[];
  onSave: () => void;
  onRestore: (s: Snapshot) => void;
  onRename: (s: Snapshot) => void;
  onDelete: (s: Snapshot) => void;
  revisions: (() => Promise<Rev[]>) | null;
  revision: number;
  onRestoreRev: (rev: number) => void;
  sends: Send[];
  sendsApi: SendApi | null;
  onSendsChanged: () => void;
}) {
  const [tab, setTab] = useState<Tab>("snapshots");
  const [open, setOpen] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pop.current;
    const on = (e: Event) => {
      const now = (e as ToggleEvent).newState === "open";
      if (!now) closedAt = Date.now();
      setOpen(now);
    };
    el?.addEventListener("toggle", on);
    return () => el?.removeEventListener("toggle", on);
  }, []);
  const hide = () => pop.current?.hidePopover?.();
  return (
    <>
      <ItemButton
        item={item}
        className="chip bevel h-9 rounded-field max-md:hidden"
        toggle="none"
        aria-haspopup="dialog"
        aria-expanded={open}
        glyph={<Layers size={14} aria-hidden />}
        style={{ anchorName: "--magic-versions" } as React.CSSProperties}
      />
      <div
        ref={pop}
        id="magic-versions"
        popover="auto"
        role="dialog"
        aria-label="Versions"
        className="pop w-[min(400px,calc(100vw-32px))] flex-col gap-2 p-2.5 open:flex"
        style={
          {
            positionAnchor: "--magic-versions",
            positionArea: "bottom span-left",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        <div className="seg self-start" role="tablist" aria-label="Versions">
          {(
            [
              ["snapshots", "Snapshots"],
              ["history", "History"],
              ["sends", "Sends"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="vrs flex max-h-[min(60vh,420px)] flex-col gap-0.5 overflow-y-auto">
          {tab === "snapshots" && (
            <>
              {snapshots.map((s) => (
                <div
                  key={s.id}
                  className="vr"
                  tabIndex={-1}
                  onContextMenu={(e) =>
                    openMenu(
                      e,
                      snapshotMenu(s.name, {
                        restore: () => (hide(), onRestore(s)),
                        rename: () => onRename(s),
                        remove: () => onDelete(s),
                      }),
                    )
                  }
                >
                  <b className="grow truncate">{s.name}</b>
                  <em>{age(s.at)}</em>
                  <button
                    type="button"
                    className="chip h-7 px-2.5 text-meta"
                    onClick={() => (hide(), onRestore(s))}
                  >
                    Restore
                  </button>
                </div>
              ))}
              <button type="button" className="vr add" onClick={onSave}>
                Save now
              </button>
            </>
          )}
          {tab === "history" && open && (
            <History
              revisions={revisions}
              revision={revision}
              onRestore={(r) => (hide(), onRestoreRev(r))}
            />
          )}
          {tab === "sends" && (
            <Sends
              list={sends}
              api={sendsApi}
              revision={revision}
              onRestore={(r) => (hide(), onRestoreRev(r))}
              onChanged={onSendsChanged}
            />
          )}
        </div>
      </div>
    </>
  );
}

/** History (MD13): who made each kept revision, what, when; Restore on any but the board now. */
function History({
  revisions,
  revision,
  onRestore,
}: {
  revisions: (() => Promise<Rev[]>) | null;
  revision: number;
  onRestore: (rev: number) => void;
}) {
  const [list, setList] = useState<Rev[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!revisions) return;
    let gone = false;
    revisions().then(
      (l) => !gone && setList(l),
      (e) => !gone && setError(message(e)),
    );
    return () => {
      gone = true;
    };
  }, [revisions, revision]);
  if (!revisions) return <p className="vr-none">History needs a board in studio</p>;
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!list)
    return (
      <div role="status" aria-label="Loading" className="skl">
        {[70, 55, 62].map((w) => (
          <span key={w} className="sk h-4" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  return list.map((r) => {
    const by = byOf(r);
    const now = r.revision === revision;
    return (
      <div
        key={r.revision}
        className={`vr ${now ? "on" : ""}`}
        tabIndex={-1}
        onContextMenu={(e) =>
          openMenu(e, historyMenu({ restore: (x) => onRestore(x.revision) }, r, revision))
        }
      >
        <span className={`by ${by.ai ? "ai" : ""}`}>
          {by.ai ? "AI" : by.text === "by studio" ? "Studio" : "You"}
        </span>
        <span className="grow truncate">{opWords(r.ops_summary)}</span>
        <em>{now ? "now" : r.saved_at ? age(r.saved_at) : `rev ${r.revision}`}</em>
        {!now && (
          <button
            type="button"
            className="chip h-7 px-2.5 text-[12px]"
            onClick={() => onRestore(r.revision)}
          >
            Restore
          </button>
        )}
      </div>
    );
  });
}

/** Sends (MD13): each send's name, revision and age, "Board changed since" when the board moved on; Open. */
function Sends({
  list,
  api,
  revision,
  onRestore,
  onChanged,
}: {
  list: Send[];
  api: SendApi | null;
  revision: number;
  onRestore: (rev: number) => void;
  onChanged: () => void;
}) {
  const [error, setError] = useState("");
  if (!api) return <p className="vr-none">Sends need a board in studio</p>;
  const on = {
    open: (s: Send) => s.timeline_id && window.location.assign(timelineHref(s.timeline_id)),
    restore: (s: Send) => onRestore(s.revision),
    remove: (s: Send) => api.remove(s.id).then(onChanged, (e) => setError(message(e))),
  };
  return (
    <>
      {error && <ErrorNote>{error}</ErrorNote>}
      {!list.length && <p className="vr-none">Nothing sent</p>}
      {list.map((s, i) => {
        const ok = s.status === "done" && !!s.timeline_id && !s.timeline_gone;
        return (
          <div
            key={s.id}
            className="vr"
            tabIndex={-1}
            onContextMenu={(e) => openMenu(e, sendMenu(on, s))}
          >
            <span className="flex min-w-0 grow flex-col">
              <b className="truncate">{s.name}</b>
              <small className="mono text-t2">
                rev {s.revision} ·{" "}
                {s.status === "baking"
                  ? `baking ${s.baked}/${s.bakes}`
                  : s.status === "failed"
                    ? "not sent"
                    : age(s.made_at)}
                {i === 0 && ok && s.revision !== revision && (
                  <span className="text-stale"> · Board changed since</span>
                )}
              </small>
            </span>
            {ok ? (
              <a className="chip h-7 px-2.5 text-[12px]" href={timelineHref(s.timeline_id!)}>
                Open
              </a>
            ) : (
              <button
                type="button"
                className="chip h-7 w-7 justify-center p-0 text-[12px]"
                aria-label={`${s.name}: menu`}
                title={s.failure ?? (s.timeline_gone ? "Its sequence was deleted" : undefined)}
                onClick={(e) => openMenu(e, sendMenu(on, s))}
              >
                ⋯
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
