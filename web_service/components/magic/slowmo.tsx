"use client";
// Slow-mo in Magic (API 1.168, plan 79; board docs/mock/SlowmoFill.dc.html SF1-SF9): an edit that slows a video shot
// (Time › fill on a shot longer than its take, a fill shot's trim) asks how to fill first; a plain shot dragged longer
// than its take asks Slow-mo or Black (today's empty rest); the block menu's Slow-mo › and its confirms; a shot's fill
// badge and bar.
import { useState } from "react";
import { Clock, type LucideIcon } from "lucide-react";
import type { Item, MenuItem } from "@/components/context-menu";
import { Toast } from "@/components/kit";
import {
  SlowmoConfirm,
  SlowmoDialog,
  type SlowmoAnswer,
  type SlowmoAsk,
} from "@/components/slowmo";
import { api, message, ok } from "@/lib/api";
import { shown, type Block, type Doc, type Op, type Takes } from "@/lib/magic";
import {
  MODEL_NAME,
  deleteUnused,
  fillAgain,
  fillState,
  rateWords,
  sizeWords,
  versionName,
  type Fill,
} from "@/lib/slowmo";

type Pending = { ask: SlowmoAsk; ops: Op[]; block: string };

/** The block a list of ops leaves slower than 1×, or longer than its take without speed (a plain drag), and how. */
export function slowedBy(
  before: Doc,
  after: Doc,
  ops: Op[],
  takes: Takes,
): { b: Block; take: string; dur: number; plain: boolean } | null {
  if (ops.some((o) => o.op === "block" && "frames" in o.set)) return null;
  const ids = new Set(
    ops.flatMap((o) => (o.op === "trim" || o.op === "block" ? [o.id] : [])) as string[],
  );
  const fps = after.target.fps;
  for (const b of after.blocks) {
    if (!ids.has(b.id) || b.kind !== "video") continue;
    const was = before.blocks.find((x) => x.id === b.id);
    const t = shown(b, takes);
    if (!was || !t?.duration || !t.id) continue;
    const own = Math.round(t.duration * fps);
    if (b.speed === "fill" && b.length > own && (was.length !== b.length || was.speed !== "fill"))
      return { b, take: t.id, dur: t.duration, plain: false };
    if (b.speed !== "fill" && b.length > own && b.length > was.length)
      return { b, take: t.id, dur: t.duration, plain: true };
  }
  return null;
}

export function useBlockSlowmo({
  doc,
  takes,
  fills,
  board,
  edit,
  reload,
  setError,
}: {
  doc: Doc;
  takes: Takes;
  fills: Record<string, Fill[]>;
  board: string;
  /** the board's edit, never asking again */
  edit: (ops: Op[]) => unknown;
  reload: () => void;
  setError: (e: string) => void;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    line: string;
    go: () => Promise<void>;
  } | null>(null);
  const [toast, setToast] = useState("");

  /** Asks first when `ops` (applied: `next`) slow a video shot: true when it asked. */
  const guard = (ops: Op[], next: Doc): boolean => {
    const hit = slowedBy(doc, next, ops, takes);
    if (!hit) return false;
    const fps = next.target.fps;
    setPending({
      ops,
      block: hit.b.id,
      ask: {
        shot: hit.b.name.split(" · ")[0],
        rate: hit.dur / (hit.b.length / fps),
        takeId: hit.take,
        span: { in: 0, out: hit.dur, frames: hit.b.length, fps },
        other: hit.plain ? "Black" : undefined,
      },
    });
    return true;
  };

  const done = (p: Pending, a: SlowmoAnswer) => {
    setPending(null);
    if (a.group === "other") return void edit(p.ops);
    const frames = a.pick === "repeat" ? null : a.pick;
    edit([...p.ops, { op: "block", id: p.block, set: { speed: "fill", frames } }]);
  };

  const run = (what: () => Promise<unknown>) =>
    void what()
      .then(() => reload())
      .catch((e) => setError(message(e)));

  /** The block menu's Slow-mo › (SF5, SF5B, SF7B), on a video shot. */
  const menuItem = (b: Block): MenuItem | null => {
    if (b.kind === "image")
      return {
        id: "block.slowmo",
        label: "Slow-mo",
        icon: Clock as LucideIcon,
        off: "Not a video",
        items: [],
      };
    if (b.kind !== "video") return null;
    const t = shown(b, takes);
    const list = fills[b.id] ?? [];
    const own = list.find((f) => f.current);
    const ready = list.filter((f) => f.state === "ready");
    // the ready one that plays (still while a new one renders over it: alpha.18 row 8)
    const playing = list.find((f) => f.current && f.state === "ready");
    const fps = doc.target.fps;
    const slow = b.speed === "fill" && !!t?.duration && t.duration / (b.length / fps) < 1;
    const why = !t?.id
      ? "No take yet"
      : !slow
        ? "Not slowed"
        : t.duration! > 20
          ? "Over 20 s"
          : undefined;
    const take = t?.id;
    const items: Item[] = [
      {
        id: "block.slowmo.original",
        label: "Original",
        checked: !playing,
        onPick: () => b.frames && edit([{ op: "block", id: b.id, set: { frames: null } }]),
      },
      ...ready.map((f): Item => ({
        id: "block.slowmo.version",
        label: MODEL_NAME[f.model],
        meta: rateWords(f.rate),
        checked: f.current,
        // a version made at another rate restores the length it was made for
        onPick: () =>
          edit([
            ...(f.frames !== b.length ? [{ op: "trim", id: b.id, length: f.frames } as Op] : []),
            { op: "block", id: b.id, set: { speed: "fill", frames: f.model } },
          ]),
      })),
      "-",
      own && (own.state === "waiting" || own.state === "running")
        ? {
            id: "block.slowmo.stop",
            label: "Stop",
            onPick: () =>
              run(() =>
                ok(
                  api.POST("/v1/studio/runs/{run_id}/cancel", {
                    params: { path: { run_id: own.run_id! } },
                  }),
                ),
              ),
          }
        : own?.state === "failed" && take
          ? {
              id: "block.slowmo.try_again",
              label: "Try again",
              onPick: () => run(() => fillAgain(take, own, { board_id: board })),
            }
          : {
              id: "block.slowmo.fill_again",
              label: "Fill again…",
              off: why,
              onPick: () => take && askAgain(b, take, t!.duration!),
            },
      playing && {
        id: "block.slowmo.delete",
        label: "Delete version…",
        danger: true,
        onPick: () => {
          const used = playing.uses; // every sequence and board, counted by studio
          setConfirm({
            title: `Delete ${versionName(playing)}?`,
            line: `Used by ${used} shot${used === 1 ? "" : "s"}`,
            go: () =>
              ok(
                api.DELETE("/v1/studio/takes/{take_id}", {
                  params: { path: { take_id: playing.take_id! } },
                }),
              ).then(() => setToast(`Deleted · ${b.name.split(" · ")[0]} on Original`)),
          });
        },
      },
      (() => {
        const unused = ready.filter((f) => !f.used);
        const bytes = unused.reduce((n, f) => n + f.bytes, 0);
        const kept = ready.find((f) => f.used);
        return {
          id: "block.slowmo.delete_unused",
          label: "Delete unused…",
          danger: true,
          off: unused.length && take ? undefined : "None unused",
          onPick: () =>
            take &&
            setConfirm({
              title: `Delete ${unused.length} unused? · ${sizeWords(bytes)}`,
              line: kept ? `Keeps ${versionName(kept)} and Original` : "Keeps Original",
              go: () =>
                deleteUnused(take).then((r) =>
                  setToast(`Deleted ${r.deleted} · ${sizeWords(r.bytes)}`),
                ),
            }),
        } satisfies Item;
      })(),
    ];
    return {
      id: "block.slowmo",
      label: "Slow-mo",
      icon: Clock as LucideIcon,
      off: why === "Not slowed" && !ready.length ? why : !t?.id ? why : undefined,
      items,
    };
  };

  /** Fill again…: the popup at the shot's own length. */
  const askAgain = (b: Block, take: string, dur: number) => {
    const fps = doc.target.fps;
    setPending({
      ops: [],
      block: b.id,
      ask: {
        shot: b.name.split(" · ")[0],
        rate: dur / (b.length / fps),
        takeId: take,
        span: { in: 0, out: dur, frames: b.length, fps },
      },
    });
  };

  const dialogs = (
    <>
      {pending && (
        <SlowmoDialog
          key={`${pending.block}:${pending.ask.span.frames}`}
          ask={pending.ask}
          onCancel={() => setPending(null)}
          onDone={(a) => done(pending, a)}
        />
      )}
      {confirm && (
        <SlowmoConfirm
          title={confirm.title}
          line={confirm.line}
          onCancel={() => setConfirm(null)}
          onDelete={() => {
            const go = confirm.go;
            setConfirm(null);
            run(go);
          }}
        />
      )}
      {toast && (
        <Toast tone="ok" onClose={() => setToast("")}>
          {toast}
        </Toast>
      )}
    </>
  );
  return { guard, menuItem, dialogs };
}

/** A shot's fill on the board (SF3, SF4, SF7): the badge ("RIFE 42%", Waiting, RIFE, ! Fill failed) and the bar. */
export function BlockFill({ fills }: { fills?: Fill[] }) {
  const { badge } = fillState(fills);
  if (!badge) return null;
  return (
    <>
      <span className={`sfb ${badge.look}`} title={badge.title}>
        {badge.look === "run" && <span className="sfspin" aria-hidden />}
        {badge.text}
      </span>
      {badge.look === "run" && (
        <span className="sfbar" aria-hidden>
          <i style={{ width: `${badge.pct ?? 0}%` }} />
        </span>
      )}
    </>
  );
}
