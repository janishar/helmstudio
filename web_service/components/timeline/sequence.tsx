"use client";
// The Timeline's rows 12 and 13 (docs/mock/ClipFit.dc.html, API 1.113): Sequence settings (Magic's Canvas dialog for
// a sequence: size, any fps, the Fit; one `canvas` edit), the clip inspector's Fit and Time, and the clip menu's Fit ›
// and Speed › rows. The edits are lib/timeline.ts's; the picture is the player's object-fit and playbackRate.
import { useState } from "react";
import type { Item } from "@/components/context-menu";
import { FitTiles, RateLine, TimeSeg, fitRow, speedRow } from "@/components/fit";
import { CanvasDialog } from "@/components/magic/canvas";
import {
  Grid,
  apply,
  kindOf,
  madeAt,
  rateOf,
  shortClip,
  span,
  type Clip,
  type Norm,
  type Op,
  type Takes,
} from "@/lib/timeline";
import type { S } from "@/lib/api";

const nameOf = (w: string) => w.replace(/^canvas_\w+: /, "");

/** The canvas op's warnings as the dialog says them ("Shot 3's dissolve is now 10 frames: its clip is short of
 * handles."). */
export function canvasWords(ws: string[]): string[] {
  return ws.map((w) =>
    w.startsWith("canvas_dissolve") && !w.endsWith("gone")
      ? `${nameOf(w)}: its clip is short of handles.`
      : `${nameOf(w)}.`,
  );
}

/** Sequence settings (ClipFit frame 1): the header's size chip opens it. */
export function SequenceSettings({
  open,
  doc,
  facts,
  takes,
  onClose,
  onApply,
  onRerender,
}: {
  open: boolean;
  doc: Norm;
  facts: Takes;
  takes: Record<string, S<"TimelineTake">>;
  onClose: () => void;
  /** commits the op (one edit) */
  onApply: (op: Op, warnings: string[]) => void;
  /** TD4: opens Re-render on these V1 clips at the sequence's size */
  onRerender?: (clips: string[]) => void;
}) {
  const t = doc.target;
  const tryOp = (op: Op) => apply(doc, op, facts);
  // the V1 clips a workflow made (fitted, not re-rendered, on a new size)
  const made = doc.tracks[0].clips.filter((c) => {
    const tk = c.take_id ? takes[c.take_id] : undefined;
    return tk?.workflow_id && !c.offline && (tk.kind === "video" || tk.kind === "image");
  });
  // those made at another size than W × H
  const sizedOff = (W: number, H: number) =>
    made.filter((c) => !!madeAt(takes[c.take_id!], { ...t, width: W, height: H }));
  return (
    <CanvasDialog
      open={open}
      title="Sequence settings"
      target={t}
      def="contain"
      timeline
      onClose={onClose}
      check={(op) => {
        const r = tryOp(op as Op);
        if ("error" in r && r.error === "canvas_short") {
          const who = op.fps ? shortClip(doc, op.fps, facts) : null;
          return `${who ?? "A clip"} is too short for ${op.fps} fps.`;
        }
        return "error" in r ? r.error : "problems" in r ? r.problems[0][0] : "";
      }}
      warnings={(op) => {
        const r = tryOp(op as Op);
        return "document" in r ? canvasWords(r.warnings ?? []) : [];
      }}
      note={(W, H, F) => {
        const resized = W !== t.width || H !== t.height;
        const vids = made.filter((c) => takes[c.take_id!].kind === "video").length;
        const n = (k: number) => `${k} clip${k > 1 ? "s" : ""}`;
        if (made.length && resized) return `${n(made.length)} fitted · 0 re-rendered`;
        if (F !== t.fps)
          return vids ? `${n(vids)} retimed · 0 re-rendered` : `Times move to ${F} fps`;
        return "";
      }}
      rerender={
        onRerender && {
          count: (W, H) => sizedOff(W, H).length,
          onPick: (W, H) => onRerender(sizedOff(W, H).map((c) => c.id)),
        }
      }
      onApply={(op) => {
        const r = tryOp(op as Op);
        if (!("document" in r)) return false;
        onApply(op as Op, canvasWords(r.warnings ?? []));
        return true;
      }}
    />
  );
}

/** The clip menu's Fit › (a V1 video or image) and Speed › (a video or audio take's clip; an audio clip also Fill to
 * the next clip) rows (ClipFit frame 4). */
export function fitSpeedRows(
  doc: Norm,
  c: Clip,
  ti: number,
  facts: Takes,
  commit: (op: Op) => void,
  /** opens the inspector on the clip's Length (Slow or fast to fill…) */
  inspect: () => void,
  off?: string,
): Item[] {
  const kind = kindOf(c, facts);
  const g = new Grid(doc.target);
  const fill = c.speed === "fill";
  let toNext: Item = null;
  if (ti > 0 && kind === "audio") {
    const [, e] = span(c, ti, facts, g);
    const next = doc.tracks[ti].clips
      .filter((x) => x !== c && x.at! >= e - 1e-9)
      .sort((a, b) => a.at! - b.at!)[0];
    if (next) {
      const hold = next.at! - c.at!;
      const r = (c.out! - c.in!) / hold;
      toNext = {
        id: "speed.fill_to_next",
        label: "Fill to the next clip",
        meta: `${+r.toFixed(2)}×`,
        off: off ?? (r > 4 || r < 0.25 ? "Past 0.25× to 4×" : undefined),
        onPick: () => commit({ op: "set", clip: c.id, speed: "fill", hold }),
      };
    }
  }
  return [
    ti === 0 &&
      (kind === "video" || kind === "image") &&
      fitRow(c.fit, "Sequence default", (fit) => commit({ op: "set", clip: c.id, fit }), off),
    (kind === "video" || kind === "audio") &&
      speedRow(
        "Speed",
        fill,
        rateOf(c),
        (on) => {
          if (!on) return commit({ op: "set", clip: c.id, speed: null });
          commit({ op: "set", clip: c.id, speed: "fill" });
          inspect();
        },
        off,
        toNext,
      ),
  ];
}

/** The clip inspector's Fit (a V1 picture) and Time (a video or audio take's clip) (ClipFit frame 3); `lengthOnly`
 * (plan 62 S9: Fit and Speed are chips) only a fill clip's Length and rate. */
export function FitTime({
  doc,
  c,
  ti,
  facts,
  commit,
  disabled,
  lengthOnly,
}: {
  doc: Norm;
  c: Clip;
  ti: number;
  facts: Takes;
  commit: (op: Op) => void;
  disabled?: boolean;
  lengthOnly?: boolean;
}) {
  const kind = kindOf(c, facts);
  const pic = !lengthOnly && ti === 0 && (kind === "video" || kind === "image");
  const timed = kind === "video" || kind === "audio";
  const fill = c.speed === "fill";
  const g = new Grid(doc.target);
  const [a, e] = span(c, ti, facts, g);
  const len = e - a;
  const [typed, setTyped] = useState<string | null>(null);
  if (!pic && !timed) return null;
  const plays = (c.out ?? 0) - (c.in ?? 0);
  const want = typed !== null ? Number(typed) : len;
  const rate = fill && want > 0 ? plays / want : null;
  const least = plays / 4;
  const setLen = () => {
    if (typed === null) return;
    const n = Number(typed);
    setTyped(null);
    if (!(n > 0) || Math.abs(n - len) < 1e-6) return;
    if (plays / n > 4 || plays / n < 0.25) return setTyped(typed);
    commit({ op: "set", clip: c.id, hold: n });
  };
  return (
    <>
      {pic && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] text-t2" id={`fit-${c.id}`}>
            Fit
          </span>
          <FitTiles
            value={c.fit ?? null}
            def="Sequence"
            label={`fit-${c.id}`}
            disabled={disabled}
            onChange={(fit) => commit({ op: "set", clip: c.id, fit })}
          />
        </div>
      )}
      {timed && (
        <div className="flex flex-col gap-1.5">
          {!lengthOnly && <span className="text-[12px] text-t2">Time</span>}
          {!lengthOnly && (
            <TimeSeg
              fill={fill}
              disabled={disabled}
              onChange={(on) =>
                commit(
                  on
                    ? { op: "set", clip: c.id, speed: "fill" }
                    : { op: "set", clip: c.id, speed: null },
                )
              }
            />
          )}
          {fill && (
            <label className="flex items-center gap-2 text-[13px]">
              Length
              <input
                className="in mono w-20 px-2 py-0.5"
                aria-label="Length, s"
                inputMode="decimal"
                disabled={disabled}
                value={typed ?? len.toFixed(1)}
                onChange={(ev) => setTyped(ev.target.value)}
                onBlur={setLen}
                onKeyDown={(ev) => ev.key === "Enter" && ev.currentTarget.blur()}
              />
              <span className="mono text-t2">s</span>
            </label>
          )}
          {rate !== null && (
            <RateLine
              rate={rate}
              length={want}
              plays={`the take plays ${plays.toFixed(1)} s`}
              fix={
                rate > 4
                  ? `make it ${least.toFixed(1)} s or longer`
                  : `make it ${(plays * 4).toFixed(1)} s or shorter`
              }
            />
          )}
          {fill && ti > 0 && <p className="mono m-0 text-[11px] text-t2">Audio keeps its pitch.</p>}
        </div>
      )}
    </>
  );
}
