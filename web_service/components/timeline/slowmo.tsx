"use client";
// Slow-mo on the Timeline (API 1.168, plan 79; board docs/mock/SlowmoFill.dc.html SF1-SF7, SF10): an edit that leaves
// a V1 video clip slower than 1× asks how to fill first (guard), a plain out-edge drag past the take's end asks Slow-mo
// or Keep (pastEnd), the clip menu's Slow-mo › (versions, Fill again…, Delete version…, Delete unused…, Stop, Try
// again) and their confirms.
import { useState } from "react";
import { Clock, type LucideIcon } from "lucide-react";
import type { Item } from "@/components/context-menu";
import { Toast } from "@/components/kit";
import {
  SlowmoConfirm,
  SlowmoDialog,
  type SlowmoAnswer,
  type SlowmoAsk,
} from "@/components/slowmo";
import { shotName } from "@/components/timeline/lanes";
import { api, message, ok, type S } from "@/lib/api";
import {
  MODEL_NAME,
  deleteUnused,
  fillAgain,
  rateWords,
  sizeWords,
  versionName,
  type Fill,
} from "@/lib/slowmo";
import {
  Grid,
  apply,
  kindOf,
  slowed,
  type Clip,
  type Facts,
  type Norm,
  type Op,
} from "@/lib/timeline";

type Timeline = S<"Timeline">;
type Pending = {
  ask: SlowmoAsk;
  clip: string;
  hold: number;
  plain?: { out: number; keep: Op | null };
};

const FILL_MAX_S = 20;

/** The fill version a clip plays now (for the preview): its current ready one while its key still holds. */
export function playingFills(
  doc: Norm | null,
  tl: Timeline | null,
): Record<string, { take: string; from: number }> {
  const out: Record<string, { take: string; from: number }> = {};
  if (!doc || !tl?.fills) return out;
  const g = new Grid(doc.target);
  for (const c of doc.tracks[0]?.clips ?? []) {
    const f = tl.fills[c.id]?.find((x) => x.current && x.state === "ready");
    if (f?.take_id && c.frames === f.model && c.hold !== undefined && g.f(c.hold) === f.frames)
      out[c.id] = { take: f.take_id, from: c.in ?? 0 };
  }
  return out;
}

export function useSlowmo({
  tl,
  base,
  facts,
  commit,
  reload,
  setError,
}: {
  tl: Timeline | null;
  /** the document edits apply to (the draft, else the stored one) */
  base: Norm | null;
  facts: Record<string, Facts>;
  commit: (ops: Op | Op[]) => void;
  reload: () => Promise<void>;
  setError: (e: string) => void;
}) {
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirm, setConfirm] = useState<{
    title: string;
    line: string;
    go: () => Promise<void>;
  } | null>(null);

  const ask = (c: Clip, hold: number, plain?: Pending["plain"]) => {
    if (!base || !c.take_id) return;
    const g = new Grid(base.target);
    const out = plain?.out ?? c.out!;
    const title = tl?.takes[c.take_id]?.title;
    setPending({
      clip: c.id,
      hold,
      plain,
      ask: {
        shot: shotName(c, title),
        rate: (out - (c.in ?? 0)) / hold,
        takeId: c.take_id,
        span: { in: c.in ?? 0, out, frames: g.f(hold), fps: base.target.fps },
        other: plain ? `Keep ${(out - (c.in ?? 0)).toFixed(1)} s` : undefined,
      },
    });
  };

  /** An op that leaves a V1 video clip slower than 1× (a set hold, a fill clip's edge drag) asks first: true when it
   * asked (nothing is committed until the popup's Fill). */
  const guard = (op: Op): boolean => {
    if (!base) return false;
    const holdSet = op.op === "set" && typeof op.hold === "number" && !("frames" in op);
    if (op.op !== "trim" && !holdSet) return false;
    const c = base.tracks[0]?.clips.find((x) => x.id === op.clip);
    if (!c || kindOf(c, facts) !== "video" || !c.take_id || c.offline) return false;
    const r = apply(base, op, facts);
    if (!("document" in r)) return false;
    const n = r.document.tracks[0].clips.find((x) => x.id === op.clip);
    const g = new Grid(base.target);
    if (!n || !slowed(n, g) || n.hold === c.hold) return false;
    ask(n, n.hold!);
    return true;
  };

  /** A plain clip's out edge dragged past its take's end (SF10): Slow-mo over `length`, or Keep (`keep`: the drag
   * stopped at the take's end). */
  const pastEnd = (clip: string, length: number, keep: Op | null) => {
    const c = base?.tracks[0]?.clips.find((x) => x.id === clip);
    const d = c?.take_id ? facts[c.take_id]?.duration_s : undefined;
    if (!base || !c || d === undefined) return keep && commit(keep);
    const g = new Grid(base.target);
    const out = g.s(g.f(d));
    const plays = out - (c.in ?? 0);
    ask(c, g.snap(Math.min(length, 4 * plays)), { out, keep });
  };

  const done = (p: Pending, a: SlowmoAnswer) => {
    setPending(null);
    const c = base?.tracks[0]?.clips.find((x) => x.id === p.clip);
    if (!c) return;
    if (a.group === "other") return p.plain?.keep && commit(p.plain.keep);
    const frames = a.pick === "repeat" ? null : a.pick;
    if (!p.plain) return commit({ op: "set", clip: c.id, hold: p.hold, frames });
    const grow = p.plain.out - c.out!;
    commit([
      ...(grow > 1e-9 ? [{ op: "trim", clip: c.id, edge: "out", delta: grow } as Op] : []),
      { op: "set", clip: c.id, speed: "fill", hold: p.hold, frames },
    ]);
  };

  const run = (what: () => Promise<unknown>) =>
    void what()
      .then(() => reload())
      .catch((e) => setError(message(e)));

  /** The clip menu's Slow-mo › (SF5, SF5B, SF7B). */
  const menuItem = (c: Clip, off?: string): Item => {
    if (!base || !tl) return null;
    const kind = kindOf(c, facts);
    if (kind === "image" || kind === "slot")
      return {
        id: "clip.slowmo",
        label: "Slow-mo",
        icon: Clock as LucideIcon,
        off: "Not a video",
        items: [],
      };
    if (kind !== "video" || !c.take_id || c.offline) return null;
    const g = new Grid(base.target);
    const fills: Fill[] = tl.fills?.[c.id] ?? [];
    const own = fills.find((f) => f.current);
    const plays = (c.out ?? 0) - (c.in ?? 0);
    const why = !slowed(c, g) ? "Not slowed" : plays > FILL_MAX_S ? "Over 20 s" : undefined;
    const ready = fills.filter((f) => f.state === "ready");
    // the ready one that plays (still while a new one renders over it: alpha.18 row 8)
    const playing = fills.find((f) => f.current && f.state === "ready");
    const onOriginal = !playing;
    const same = (f: Fill) =>
      Math.abs(f.in - (c.in ?? 0)) < 0.02 && Math.abs(f.out - (c.out ?? 0)) < 0.02;
    const take = c.take_id;
    const items: Item[] = [
      {
        id: "clip.slowmo.original",
        label: "Original",
        checked: onOriginal,
        onPick: () => c.frames && commit({ op: "set", clip: c.id, frames: null }),
      },
      ...ready.map((f): Item => ({
        id: "clip.slowmo.version",
        label: MODEL_NAME[f.model],
        meta: rateWords(f.rate),
        checked: f.current,
        off: same(f) ? undefined : "Another part of the take",
        // a version made at another rate restores the length it was made for
        onPick: () =>
          commit({ op: "set", clip: c.id, speed: "fill", hold: g.s(f.frames), frames: f.model }),
      })),
      "-",
      own?.state === "waiting" || own?.state === "running"
        ? {
            id: "clip.slowmo.stop",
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
        : own?.state === "failed"
          ? {
              id: "clip.slowmo.try_again",
              label: "Try again",
              onPick: () => run(() => fillAgain(take, own, { timeline_id: tl.id })),
            }
          : {
              id: "clip.slowmo.fill_again",
              label: "Fill again…",
              off: why,
              onPick: () => ask(c, c.hold!),
            },
      playing && {
        id: "clip.slowmo.delete",
        label: "Delete version…",
        danger: true,
        onPick: () => {
          const used = playing.uses; // every sequence and board, counted by studio
          setConfirm({
            title: `Delete ${versionName(playing)}?`,
            line: `Used by ${used} clip${used === 1 ? "" : "s"}`,
            go: () =>
              ok(
                api.DELETE("/v1/studio/takes/{take_id}", {
                  params: { path: { take_id: playing.take_id! } },
                }),
              ).then(() => setToast(`Deleted · ${shotName(c, tl.takes[take]?.title)} on Original`)),
          });
        },
      },
      (() => {
        const unused = ready.filter((f) => !f.used);
        const bytes = unused.reduce((n, f) => n + f.bytes, 0);
        const kept = ready.find((f) => f.used);
        return {
          id: "clip.slowmo.delete_unused",
          label: "Delete unused…",
          danger: true,
          off: unused.length ? undefined : "None unused",
          onPick: () =>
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
      id: "clip.slowmo",
      label: "Slow-mo",
      icon: Clock as LucideIcon,
      off: off ?? (why === "Not slowed" && !ready.length ? why : undefined),
      items,
    };
  };

  const dialogs = (
    <>
      {pending && (
        <SlowmoDialog
          key={`${pending.clip}:${pending.hold}`}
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
  return { guard, pastEnd, menuItem, dialogs };
}
