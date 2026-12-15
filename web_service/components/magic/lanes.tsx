"use client";
// Magic's lanes (MagicBoard frames 1, 4, 5): the Assets row off the ruler, the ruler and playhead, each lane with its
// blocks (a node with a preview and a status), the joins with their transition chips, tie marks, effect badges.
// Drag a block to move it (snapping to edges, the playhead and the ruler; Alt is Overwrite), its right edge to trim;
// the board draws the op's result while dragging, with dashed outlines where things were.
import { BlockFill } from "@/components/magic/slowmo";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Square, Pin } from "lucide-react";
import { useStoredFlag } from "@/lib/hydrated";
import { Marks, OffBadge } from "@/components/fit";
import { openMenu } from "@/components/context-menu";
import { RevoiceIcon } from "@/components/gallery/revoice";
import { UpscaleIcon } from "@/components/gallery/upscale";
import { sectionColor } from "@/components/create/audio";
import { JOIN_ICON, KIND_NAME, Wave } from "@/components/magic/icons";
import { Waveform } from "@/components/timeline/detail";
import { blockOff, hasSound, isMuted, isOff, laneOff, soundText } from "@/lib/magic-off";
import { MorphBlocks } from "@/components/magic/send";
import {
  assetMenu,
  blockMenu,
  soundMenu,
  effectMenu,
  emptyMenu,
  joinMenu,
  laneMenu,
  panelMenu,
  sectionMenu,
  tieMenu,
  type Act,
} from "@/components/magic/menus";
import {
  BOARD_DUCKING,
  apply,
  ownLook,
  clock,
  type Role,
  end,
  inLane,
  joins,
  secs,
  dbText,
  canvasText,
  madeAtBadge,
  playRate,
  rateOf,
  sectionsOf,
  panelTake,
  shown,
  snap,
  snapGroup,
  statusOf,
  usedIn,
  type Block,
  type Doc,
  type Lane,
  type Op,
  type Ref,
  type SnapKind,
  type Takes,
} from "@/lib/magic";
import { virtualWindow, zoomAbout } from "@/lib/timeline-tools";
import { useWheelZoom } from "@/components/timeline/tools";
import { blockFades, soundJoin, voiceSpans } from "@/lib/magic-play";
import { modelOf } from "@/lib/magic-standard";
import { DuckShades, FadeCurve, FadeHandles, XfadeBadge, sText, spansIn } from "@/components/fades";
import { SoundMark, soundLook, type SoundLook } from "@/components/magic/sound-mark";
import { ASSET_KIND_CLS, ASSET_KIND_NAME } from "@/lib/magic-assets";
import { plural, safeUrl } from "@/lib/format";
import type { S } from "@/lib/api";
import { codeRunOf, codeStepText, isCodeBlock } from "@/lib/magic-code";

/** The wave's colour under each look's mark. */
const WAVE: Record<SoundLook, string> = {
  voice: "var(--kind-voice)",
  music: "var(--kind-music)",
  sound: "var(--kind-sound)",
};

const LH_PX = 120;
const LH_PHONE = 64;
/** Lane names that fit a phone's narrow head. */
const PHONE_NAME: Partial<Record<Role, string>> = { storyboard: "Board", voice: "Lines" };
const DRAG_PX = 3;
const SNAP_PX = 8;
/** A lane's height by what it holds (the board's). */
const HEIGHT: Record<Lane["role"], number> = {
  storyboard: 104,
  shots: 118,
  voice: 84,
  music: 70,
  sound: 84,
  free: 84,
  script: 70, // API 1.127: a scene's heading and first line
};

type Ptr = Pick<
  PointerEvent,
  "clientX" | "clientY" | "altKey" | "shiftKey" | "metaKey" | "ctrlKey"
>;
type Drag = {
  kind: "move" | "trim";
  id: string;
  ids: string[];
  x0: number;
  started: boolean;
  alt: boolean;
};
/** The Assistant's change drawn on the board (API 1.87, MagicBoard frame 8): the document it would make, each block it
 * adds, moves or changes, and the ones it removes (drawn faded where they were). */
export type Proposal = {
  doc: Doc;
  marks: Record<string, "new" | "moved" | "changed">;
  removed: Block[];
};
/** a proposed block's outline and its chip: dashed green new, dashed blue moved or changed */
const MARK = {
  new: ["outline-2 outline-offset-1 outline-dashed outline-a1", "bg-a1 text-on1", "New"],
  moved: [
    "outline-2 outline-offset-1 outline-dashed outline-linked",
    "bg-linked text-[#111]",
    "Moved",
  ],
  changed: [
    "outline-2 outline-offset-1 outline-dashed outline-linked",
    "bg-linked text-[#111]",
    "Changed",
  ],
} as const;

export type Preview = {
  op: Op;
  snapped: { t: number; kind: SnapKind } | null;
  /** where the tip goes, in the lanes' own px */
  x: number;
  y: number;
};

/** "@mara", "@Shot 2 · last frame". */
export function refText(d: Doc, r: Ref): string {
  if ("asset" in r)
    return `@${d.assets.find((a) => a.id === r.asset)?.handle ?? "gone"}${r.part ? " · voice" : ""}`;
  const b = d.blocks.find((x) => x.id === r.block);
  const name = b?.name.split(" · ")[0] ?? "gone";
  if (r.part === "turn") return `@${name} · line ${r.turn + 1}`;
  if (r.part === "panel")
    return `@${name} · panel ${(b?.request.panels ?? []).findIndex((p) => p.id === r.panel) + 1}`;
  return `@${name} · ${{ first: "first frame", last: "last frame", take: "take" }[r.part]}`;
}

export const STATUS = {
  draft: ["dr", "Draft"],
  done: ["done", "Done"],
  old: ["old", "Out of date"],
  failed: ["fail", "Failed"],
} as const;

/** A block's status chip: Done, 62%, Out of date, Draft, Failed. */
/** A block's status; running, with Stop after it when `onStop` stops its runs (its dialog). */
export function StatusChip({
  d,
  b,
  takes,
  step,
  code,
  rerender,
  onStop,
}: {
  d: Doc;
  b: Block;
  takes: Takes;
  /** API 1.124 (Upscale frame 4B): the running step of a Draft, then upscale pair */
  step?: "draft" | "upscale";
  /** API 1.138 (MagicCodeShots frame 1): a Code shot's held run: Writing, Stills · waiting, Rendering 3/8 */
  code?: S<"RunCode">;
  /** API 1.138: out of date by its options, texts, length or canvas alone (Run re-renders) */
  rerender?: boolean;
  onStop?: () => void;
}) {
  const st = statusOf(d, b, takes);
  const step2 = code && st.s === "running" ? codeStepText(code) : null;
  if (st.s === "running")
    return (
      <>
        <span className={`mst ${step2?.cls ?? "run"}`}>
          {step2 ? (
            step2.text
          ) : (
            <>
              {step && <>{step === "draft" ? "Draft" : "Upscaling"} </>}
              {Math.round(st.progress)}%
            </>
          )}
        </span>
        {onStop && (
          <button
            type="button"
            className="chip bevel rounded-field bg-s4"
            title="Stops its runs: a queued one at once, a running one at its next safe point"
            onClick={onStop}
          >
            <Square size={13} aria-hidden />
            Stop
          </button>
        )}
      </>
    );
  const [cls, text] = STATUS[st.s];
  return (
    <span className={`mst ${cls}`}>
      {text}
      {st.s === "old" && rerender && <span className="sub2"> · re-render</span>}
    </span>
  );
}

export function Lanes({
  doc,
  takes,
  act,
  pps,
  startLeft,
  onLeft,
  frame,
  sel,
  snapOn,
  phone,
  renaming,
  usedAsset,
  onSelect,
  onCommit,
  onSeek,
  onZoom,
  onView,
  onRename,
  onLaneClick,
  proposal,
  onProposalMenu,
}: {
  /** the Assistant's change, drawn in place of the board until Apply or Discard */
  proposal?: Proposal | null;
  /** a block the change draws: its menu (Apply, Discard) */
  onProposalMenu?: (e: React.MouseEvent) => void;
  doc: Doc;
  takes: Takes;
  act: Act;
  /** px per second */
  pps: number;
  /** the scroll this board was left at (this browser), restored once the view has a width */
  startLeft?: number;
  onLeft: (left: number) => void;
  frame: number;
  sel: string[];
  snapOn: boolean;
  phone: boolean;
  renaming: string | null;
  usedAsset: string | null;
  onSelect: (id: string | null, add: boolean) => void;
  onCommit: (op: Op) => void;
  onSeek: (f: number) => void;
  onZoom: (pps: number) => void;
  onView: (w: number) => void;
  onRename: (lane: string, name: string | null) => void;
  onLaneClick: (lane: string, at: number) => void;
}) {
  const fps = doc.target.fps;
  const pf = pps / fps; // px per frame
  const head = phone ? LH_PHONE : LH_PX;
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [pv, setPv] = useState<Preview | null>(null);
  // the playhead held by its line: the pointer's y down the line (its readout's place), null when not held
  const [phY, setPhY] = useState<number | null>(null);
  const [view, setView] = useState(0);
  // the virtual window (track px) the audio blocks draw their waveforms in (not laid out yet: none drawn)
  const [win, setWin] = useState<[number, number]>([-Infinity, Infinity]);

  // the board drawn while dragging: the op applied (a refused op keeps the last one that worked)
  const draft = pv ? apply(doc, pv.op) : null;
  const shownDoc = proposal ? proposal.doc : draft && "doc" in draft ? draft.doc : doc;
  const moved = new Set(pv ? ("ids" in pv.op ? pv.op.ids : "id" in pv.op ? [pv.op.id] : []) : []);
  const lastFrame = Math.max(0, ...shownDoc.blocks.map(end), ...doc.blocks.map(end));
  // API 1.106: Duck music (a board without the setting: on, −12 dB)
  const ducking = shownDoc.ducking ?? BOARD_DUCKING;
  const duck = ducking.on ? { db: ducking.db ?? -12, spans: voiceSpans(shownDoc, takes) } : null;
  const trackW = Math.max(view - head, (lastFrame + 8 * fps) * pf);

  // the visible width, for Fit and the span in view
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setView(el.clientWidth);
      setWin(virtualWindow(el.scrollLeft, el.clientWidth - head));
      onView(el.clientWidth - head);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [head, onView]);

  // back to the scroll the board was left at (the browser clamps it to the board's length)
  const restored = useRef(false);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (restored.current || !el || !view) return;
    restored.current = true;
    if (startLeft) el.scrollLeft = startLeft;
  }, [view, startLeft]);

  // ⌘ / Ctrl + wheel and a trackpad pinch zoom at the pointer (React's wheel listener is passive)
  const z = useRef({ pps, onZoom, anchor: null as number | null });
  useEffect(() => {
    z.current.pps = pps;
    z.current.onZoom = onZoom;
  });
  const seen = useRef(pps);
  useLayoutEffect(() => {
    const el = scroller.current;
    const was = seen.current;
    seen.current = pps;
    if (!el || was === pps) return;
    const x = z.current.anchor ?? head + frame * (was / fps) - el.scrollLeft;
    z.current.anchor = null;
    el.scrollLeft = zoomAbout(el.scrollLeft, x, was, pps, head);
  }, [pps, head, frame, fps]);
  useWheelZoom(scroller, (k, x) => {
    z.current.anchor = x;
    z.current.onZoom(z.current.pps * k);
  });

  /** the frame under a client x on a lane's track */
  const frameAt = (clientX: number) => {
    const el = scroller.current!;
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.round((clientX - r.left + el.scrollLeft - head) / pf));
  };

  /** the pointer in the lanes' own px (scrolled), where the drag's tip goes */
  const tipAt = (e: Ptr) => {
    const el = scroller.current!;
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left + el.scrollLeft + 12, y: e.clientY - r.top + 14 };
  };
  // the drag follows the window, not the block: the block moves to another lane's element while it is dragged
  const down = (e: React.PointerEvent, b: Block, kind: Drag["kind"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const ids = kind === "move" && sel.includes(b.id) && sel.length > 1 ? sel : [b.id];
    drag.current = { kind, id: b.id, ids, x0: e.clientX, started: false, alt: e.altKey };
    const mv = (m: PointerEvent) => live.current.move(m);
    const stop = (u: PointerEvent) => {
      removeEventListener("pointermove", mv);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      live.current.up(u);
    };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };
  const move = (e: Ptr) => {
    const g = drag.current;
    if (!g) return;
    if (!g.started && Math.abs(e.clientX - g.x0) < DRAG_PX) return;
    g.started = true;
    const tol = snapOn ? SNAP_PX / pf : 0;
    const dt = Math.round((e.clientX - g.x0) / pf);
    const b = doc.blocks.find((x) => x.id === g.id)!;
    if (g.kind === "trim") {
      const want = end(b) + dt;
      const s = snapOn ? snap(doc, want, tol, frame, new Set([b.id])) : null;
      const length = Math.max(1, (s?.t ?? want) - b.at);
      // never over the next block on its lane
      const next = inLane(doc, b.lane).find((x) => x.at >= end(b));
      const op: Op = {
        op: "trim",
        id: b.id,
        length: next ? Math.min(length, next.at - b.at) : length,
      };
      setPv({ op, snapped: s, ...tipAt(e) });
      return;
    }
    const group = doc.blocks.filter((x) => g.ids.includes(x.id));
    const lo = Math.min(...group.map((x) => x.at));
    const len = Math.max(...group.map(end)) - lo;
    const s = snapOn
      ? snapGroup(doc, lo + dt, len, tol, frame, new Set(g.ids))
      : { at: lo + dt, snapped: null };
    const hit = document
      .elementsFromPoint?.(e.clientX, e.clientY)
      .map((el) => el.closest<HTMLElement>(".lt[data-lane]"))
      .find(Boolean);
    const lane = hit?.dataset.lane;
    const one = new Set(group.map((x) => x.lane)).size === 1;
    const op: Op = {
      op: "move",
      ids: g.ids,
      dt: Math.max(-lo, s.at - lo),
      ...(lane && one && lane !== b.lane ? { lane } : {}),
      mode: e.altKey ? "overwrite" : act.mode,
    };
    setPv({ op, snapped: s.snapped, ...tipAt(e) });
  };
  const up = (e: Ptr) => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    if (!g.started) {
      onSelect(g.id, e.shiftKey || e.metaKey || e.ctrlKey);
      return;
    }
    const p = pv;
    setPv(null);
    if (p && (p.op.op !== "move" || p.op.dt || p.op.lane)) onCommit(p.op);
  };

  const live = useRef({ move, up });
  useEffect(() => {
    live.current = { move, up };
  });

  // the ruler: click or drag to put the playhead there
  const rulerDown = (e: React.PointerEvent) => {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    onSeek(frameAt(e.clientX));
  };

  // ticks: the first step of 1, 2, 5, 10, 30, 60 s with 20 px between; a label every fourth
  const step = [1, 2, 5, 10, 30, 60].find((s) => s * pps >= 20) ?? 120;
  const labels: number[] = [];
  for (let s = 0; s * pps <= trackW; s += step * 4) labels.push(s);

  const tiedSel = new Set(
    doc.links.filter((l) => sel.some((id) => l.to.includes(id))).map((l) => l.block),
  );
  const used = usedAsset ? new Set(usedIn(doc, usedAsset).map((b) => b.id)) : null;
  const visible = shownDoc.lanes.filter((l) => !l.hidden);
  const ghosts = proposal
    ? proposal.removed
    : pv && draft && "doc" in draft
      ? doc.blocks.filter((b) => {
          const now = shownDoc.blocks.find((x) => x.id === b.id);
          return !now || now.at !== b.at || now.lane !== b.lane;
        })
      : [];

  return (
    <div
      ref={scroller}
      className={`scroller ${used ? "dimb" : ""}`}
      // the scroll as --sl: the playhead clips itself under the lane names (no re-render)
      onScroll={(e) => {
        e.currentTarget.style.setProperty("--sl", `${e.currentTarget.scrollLeft}px`);
        if (restored.current) onLeft(Math.round(e.currentTarget.scrollLeft));
        const w = virtualWindow(e.currentTarget.scrollLeft, view - head);
        if (w[0] !== win[0] || w[1] !== win[1]) setWin(w);
      }}
      style={{ "--lh": `${head}px` } as React.CSSProperties}
    >
      <div className="relative" style={{ width: head + trackW }}>
        <div className="rulc" aria-hidden />
        <div
          className="rul"
          role="slider"
          aria-label="Playhead"
          aria-valuemin={0}
          aria-valuemax={lastFrame}
          aria-valuenow={frame}
          aria-valuetext={clock(frame, fps)}
          tabIndex={0}
          style={{ width: trackW, "--px": `${step * pps}px` } as React.CSSProperties}
          onPointerDown={rulerDown}
          onPointerMove={(e) => e.buttons & 1 && onSeek(frameAt(e.clientX))}
          onKeyDown={(e) => {
            const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (by) {
              e.preventDefault();
              onSeek(Math.max(0, frame + by * (e.shiftKey ? fps : 1)));
            }
          }}
        >
          {labels.map((s) => (
            <span key={s} style={{ left: s * pps }}>
              {clock(s * fps, fps, true)}
            </span>
          ))}
        </div>
        <div className="relative flex flex-col gap-1.5">
          {visible.map((lane) => {
            const bs = inLane(shownDoc, lane.id);
            // API 1.115: a shot's sound strip takes 10 px more (SoundAndDisable frame 1)
            const strip = bs.some((b) => hasSound(b, takes)) ? 10 : 0;
            const h = bs.length || lane.role !== "free" ? HEIGHT[lane.role] + strip : 46;
            const count = countText(shownDoc, lane, bs, fps);
            const off = laneOff(lane);
            return (
              <div key={lane.id} className="ln" role="group" aria-label={`Lane ${lane.name}`}>
                {renaming === lane.id ? (
                  <div className="lh">
                    <input
                      aria-label="Lane name"
                      defaultValue={lane.name}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onRename(lane.id, e.currentTarget.value);
                        if (e.key === "Escape") onRename(lane.id, null);
                      }}
                      onBlur={(e) => onRename(lane.id, e.currentTarget.value)}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className={`lh ${off ? "off" : ""}`}
                    aria-label={`${lane.name}${off ? ", off" : ""}, lane menu`}
                    onClick={(e) => openMenu(e, laneMenu(act, lane))}
                    onContextMenu={(e) => openMenu(e, laneMenu(act, lane))}
                    onDoubleClick={() => act.rename(lane.id)}
                  >
                    <b>{(phone && PHONE_NAME[lane.role]) || lane.name}</b>
                    <small>{count}</small>
                  </button>
                )}
                <div
                  className={`lt ${bs.length ? "" : "empty"} ${off ? "off" : ""} ${pv?.op.op === "move" && pv.op.lane === lane.id ? "drop" : ""}`}
                  data-lane={lane.id}
                  style={
                    {
                      width: trackW,
                      height: h,
                      "--px4": `${4 * pps}px`,
                    } as React.CSSProperties
                  }
                  onClick={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const t = frameAt(e.clientX);
                    const s = snapOn ? snap(doc, t, SNAP_PX / pf, frame) : null;
                    onLaneClick(lane.id, s?.t ?? t);
                  }}
                  onContextMenu={(e) => {
                    if (e.target !== e.currentTarget) return;
                    openMenu(e, emptyMenu(act, lane, frameAt(e.clientX)));
                  }}
                >
                  {!bs.length && "Empty · click to add"}
                  {ghosts
                    .filter((b) => b.lane === lane.id)
                    .map((b) => (
                      <div
                        key={`g${b.id}`}
                        aria-hidden
                        className={`blk ghostb ${proposal ? "opacity-40 outline-2 outline-dashed outline-bad" : ""}`}
                        style={{ left: b.at * pf + 2, width: Math.max(8, b.length * pf - 4) }}
                      />
                    ))}
                  {bs.map((b) => (
                    <BlockView
                      key={b.id}
                      d={shownDoc}
                      b={b}
                      takes={takes}
                      pf={pf}
                      act={act}
                      cls={[
                        sel.includes(b.id) && "sel",
                        moved.has(b.id) && "lift",
                        tiedSel.has(b.id) && !sel.includes(b.id) && "tied",
                        used?.has(b.id) && "use",
                        proposal?.marks[b.id] && MARK[proposal.marks[b.id]][0],
                      ]}
                      mark={proposal?.marks[b.id]}
                      onMarkMenu={onProposalMenu}
                      onDown={down}
                      duck={b.kind === "music" ? duck : null}
                      win={win}
                    />
                  ))}
                  {/* API 1.106: a blend's tail, the outgoing take running on under the next block's head */}
                  {bs.map((b) => {
                    const x = soundJoin(shownDoc, b, takes);
                    if (x?.mode !== "blend") return null;
                    return (
                      <span
                        key={`x${b.id}`}
                        className="tl-ext"
                        title={`${sText(x.frames / fps)} extra, made for the crossfade`}
                        style={
                          {
                            left: end(b) * pf,
                            width: x.frames * pf,
                            "--xk": b.kind === "music" ? "var(--kind-music)" : "var(--linked)",
                          } as React.CSSProperties
                        }
                      >
                        <FadeCurve w={x.frames * pf} fin={0} fout={x.frames * pf} />
                      </span>
                    );
                  })}
                  <MorphBlocks act={act} lane={lane} pf={pf} />
                  {joins(shownDoc, lane.id)
                    // a cut is drawn on a Shots lane only (where the picture cuts); elsewhere only a set transition
                    .filter((j) => j.kind !== "cut" || lane.role === "shots")
                    .map((j) => {
                      // API 1.106: a join of two sound blocks plays as a crossfade: the sky badge (amber: a dip)
                      const [pa, pb] = (j.between ?? []).map((id) =>
                        shownDoc.blocks.find((x) => x.id === id),
                      );
                      const sj =
                        pa && pb && j.kind !== "cut" ? soundJoin(shownDoc, pa, takes) : null;
                      if (sj && pa && pb)
                        return (
                          <XfadeBadge
                            key={j.key}
                            left={j.at * pf}
                            seconds={j.length / fps}
                            dip={sj.mode === "dip"}
                            title={
                              sj.mode === "dip"
                                ? `Dip ${secs(j.length, fps)}: ${pa.name} was made before the crossfade`
                                : `Crossfade ${secs(j.length, fps)} · ${pb.name} fades in under it`
                            }
                            note={`Up to 10 s. ${pa.name} runs ${secs(j.length, fps)} longer.`}
                            onSet={(v) =>
                              act.edit({
                                op: "transition",
                                between: j.between!,
                                kind: v ? "crossfade" : "cut",
                                ...(v ? { length: Math.max(1, Math.round(v * fps)) } : {}),
                              })
                            }
                          />
                        );
                      const Icon = JOIN_ICON[j.kind];
                      const left = j.start ? j.at * pf + 22 : j.end ? j.at * pf - 22 : j.at * pf;
                      const name = `${j.kind[0].toUpperCase()}${j.kind.slice(1)}${j.kind === "cut" ? "" : ` ${secs(j.length, fps)}`}`;
                      return (
                        <button
                          key={j.key}
                          type="button"
                          className={`tj ${j.kind}`}
                          aria-label={`${name}, ${j.between ? "join" : j.start ? "lane start" : "lane end"}`}
                          title={name}
                          style={{ left }}
                          onClick={(e) => openMenu(e, joinMenu(act, j))}
                          onContextMenu={(e) => openMenu(e, joinMenu(act, j))}
                        >
                          <Icon />
                          {j.kind !== "cut" && secs(j.length, fps)}
                        </button>
                      );
                    })}
                </div>
              </div>
            );
          })}
          <span
            className={`ph ${phY !== null ? "grab" : ""}`}
            style={
              {
                left: head + frame * pf,
                top: -26,
                "--x": `${head + frame * pf}px`,
              } as React.CSSProperties
            }
          >
            <span aria-hidden>{clock(frame, fps)}</span>
            {/* AudioFades frame 5: the line is a handle along its whole height (4 px each side), to frames */}
            <span
              aria-hidden
              data-playhead
              className={`phg ${phY !== null ? "on" : ""}`}
              style={{ top: 26 }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                setPhY(e.clientY - e.currentTarget.getBoundingClientRect().top);
              }}
              onPointerMove={(e) => {
                if (phY === null || !(e.buttons & 1)) return;
                const r = e.currentTarget.getBoundingClientRect();
                setPhY(e.clientY - r.top);
                onSeek(frameAt(e.clientX));
              }}
              onPointerUp={() => setPhY(null)}
              onPointerCancel={() => setPhY(null)}
              onClick={(e) => e.stopPropagation()}
            />
            {phY !== null && (
              <span className="phr" style={{ top: 26 + Math.max(0, phY - 12) }} role="status">
                {clock(frame, fps)}
              </span>
            )}
          </span>
          {pv?.snapped && (
            <span className="snapl" style={{ left: head + pv.snapped.t * pf }} aria-hidden>
              <span>
                Snap · {pv.snapped.kind === "edge" ? "edge" : pv.snapped.kind}{" "}
                {clock(pv.snapped.t, fps)}
              </span>
            </span>
          )}
        </div>
        {pv && draft && <DragTip doc={doc} draft={draft} pv={pv} takes={takes} />}
      </div>
    </div>
  );
}

/** "3 frames", "3 shots · 0:24", "2 lines", "1 cue", "2 sounds", "empty"; API 1.115: "lane off", "4 shots · 1 off",
 * "1 line · off". */
function countText(d: Doc, lane: Lane, bs: Block[], fps: number): string {
  if (laneOff(lane)) return "lane off";
  if (!bs.length) return "empty";
  const n = bs.length;
  const word = {
    storyboard: "frame",
    shots: "shot",
    voice: "line",
    music: "cue",
    sound: "sound",
    free: "block",
    script: "scene",
  }[lane.role];
  const s = `${n} ${word}${n === 1 ? "" : "s"}`;
  const offs = bs.filter((b) => isOff(d, b)).length;
  if (offs) return `${s} · ${offs === n ? "off" : `${offs} off`}`;
  return lane.role === "shots" ? `${s} · ${clock(Math.max(...bs.map(end)), fps, true)}` : s;
}

/** What the drag does: "Shot 2 → B-roll · 0:10.0 – 0:18.0 · Line 2 comes too", or why it can't. */
function DragTip({
  doc,
  draft,
  pv,
  takes,
}: {
  doc: Doc;
  draft: ReturnType<typeof apply>;
  pv: Preview;
  takes?: Takes;
}) {
  const fps = doc.target.fps;
  let text: string;
  if ("error" in draft) text = draft.error;
  else {
    const op = pv.op;
    const id = "ids" in op ? op.ids[0] : "id" in op ? op.id : "";
    const b = draft.doc.blocks.find((x) => x.id === id);
    const was = doc.blocks.find((x) => x.id === id);
    if (!b || !was) return null;
    const lane = draft.doc.lanes.find((l) => l.id === b.lane)?.name;
    const n = "ids" in op && op.ids.length > 1 ? `${op.ids.length} blocks` : b.name.split(" · ")[0];
    const comes = draft.doc.links
      .filter((l) => l.to.includes(id) && !("ids" in op && op.ids.includes(l.block)))
      .map((l) => draft.doc.blocks.find((x) => x.id === l.block))
      .filter((x) => x && x.at !== doc.blocks.find((y) => y.id === x.id)?.at)
      .map((x) => x!.name.split(" · ")[0]);
    // API 1.168 (SF9): a shot longer than its take says the rate it would play at slowed
    const dur = b.kind === "video" && takes ? shown(b, takes)?.duration : undefined;
    const slow =
      dur && b.length > Math.round(dur * fps) ? ` · ${+(dur / (b.length / fps)).toFixed(2)}×` : "";
    text =
      op.op === "trim"
        ? `Trim end · ${secs(was.length, fps)} → ${secs(b.length, fps)}${slow}`
        : `${n}${b.lane !== was.lane ? ` → ${lane}` : ""} · ${clock(b.at, fps)} – ${clock(end(b), fps)}${comes.length ? ` · ${comes.join(", ")} come${comes.length > 1 ? "" : "s"} too` : ""}${op.op === "move" && op.mode === "overwrite" ? " · Overwrite" : ""}`;
  }
  return (
    <span className="tip" role="status" style={{ left: pv.x, top: pv.y }}>
      {text}
    </span>
  );
}

function BlockView({
  d,
  b,
  takes,
  pf,
  act,
  cls,
  mark,
  onMarkMenu,
  onDown,
  duck,
  win,
}: {
  /** the lanes' virtual window (track px): an audio block draws its waveform only there */
  win: [number, number];
  /** API 1.106, a music block: Duck music's amount and voice spans (s), null when off */
  duck?: { db: number; spans: [number, number][] } | null;
  d: Doc;
  b: Block;
  takes: Takes;
  pf: number;
  act: Act;
  cls: (string | false | undefined)[];
  /** the Assistant's change: its chip (New, Moved, Changed) and its menu */
  mark?: Proposal["marks"][string];
  onMarkMenu?: (e: React.MouseEvent) => void;
  onDown: (e: React.PointerEvent, b: Block, kind: "move" | "trim") => void;
}) {
  const fps = d.target.fps;
  const width = Math.max(10, b.length * pf - 4);
  const st = statusOf(d, b, takes);
  const take = shown(b, takes);
  const link = d.links.find((l) => l.block === b.id);
  const to = link?.to.map((id) => d.blocks.find((x) => x.id === id)?.name.split(" · ")[0]) ?? [];
  const refs = (b.request.refs ?? []).map((r) => ({ r, text: refText(d, r) }));
  const tieMark = link && (
    <button
      type="button"
      className="lkm"
      title={`Tied to ${to.length > 1 ? `${to[0]}–${to.at(-1)!.replace(/^\D+/, "")}` : to[0]}`}
      aria-label={`Tie to ${to.join(", ")}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openMenu(e, tieMenu(act, link));
      }}
      onContextMenu={(e) => {
        e.stopPropagation();
        openMenu(e, tieMenu(act, link));
      }}
    >
      <svg
        width="10"
        height="10"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
      </svg>
    </button>
  );
  const fx = b.effects.map((e, i) => (
    <button
      key={i}
      type="button"
      className={`fx ${e.off ? "off" : ""}`}
      title="Effect"
      onPointerDown={(ev) => ev.stopPropagation()}
      onClick={(ev) => {
        ev.stopPropagation();
        openMenu(ev, effectMenu(act, b, i));
      }}
      onContextMenu={(ev) => {
        ev.stopPropagation();
        openMenu(ev, effectMenu(act, b, i));
      }}
    >
      {e.name}
    </button>
  ));
  const scene = b.kind === "scene"; // API 1.127: its heading, first line and whole breakdown
  const chips = refs.slice(0, scene ? refs.length : 1).map(({ r, text }, i) => (
    <span
      key={i}
      className={`rc ${"asset" in r ? (d.assets.find((a) => a.id === r.asset)?.kind === "character" ? "ch" : "") : "lk"}`}
    >
      {text}
    </span>
  ));
  // API 1.116 (MagicReferences 3): a shot on a references model shows the count as its mark
  if (b.kind === "video" && refs.length && modelOf(act.kinds ?? null, b.request)?.refs)
    chips.splice(
      0,
      chips.length,
      <span key="refs" className="rc lk" title={refs.map((x) => x.text).join(", ")}>
        {refs.length}
      </span>,
    );
  else if (refs.length > 1 && !scene)
    chips.push(
      <span
        key="more"
        className="rc"
        title={refs
          .slice(1)
          .map((x) => x.text)
          .join(", ")}
      >
        +{refs.length - 1}
      </span>,
    );
  // API 1.138 (MagicCodeShots frame 1): a Code shot's step, its stills in the strip at the wait
  const code = isCodeBlock(b);
  const held = code && act.runs ? codeRunOf(act.runs, b.id)?.code : undefined;
  const status = (
    <StatusChip
      d={d}
      b={b}
      takes={takes}
      step={act.step?.(b.id)}
      code={held}
      rerender={code && act.rerender?.(b.id)}
    />
  );
  const made = act.madeAt?.(b.id);
  // API 1.106 (AudioFades frame 1): a voice, music or sound block's fades: the curve, the handles, the ducked stretches
  const sound = b.kind === "voice" || b.kind === "music" || b.kind === "sound";
  const [fd, setFd] = useState<{ fade_in: number; fade_out: number } | null>(null);
  const bf = sound ? blockFades(d, b) : null;
  const x = sound ? soundJoin(d, b, takes) : null;
  const prev = sound ? inLane(d, b.lane).find((p) => end(p) === b.at) : undefined;
  const pre = prev ? soundJoin(d, prev, takes) : null;
  const fin = pre
    ? (pre.mode === "blend" ? pre.frames : pre.frames / 2) / fps
    : (fd?.fade_in ?? bf?.fade_in ?? 0);
  const fout = x
    ? x.mode === "blend"
      ? 0
      : x.frames / 2 / fps
    : (fd?.fade_out ?? bf?.fade_out ?? 0);
  const pps = pf * fps;
  const still = held?.step === "wait" ? safeUrl(held.stills?.[0]?.url) : undefined;
  const art = still ? `url("${still}")` : take?.art;
  const look = soundLook(b, take);
  // API 1.115 (SoundAndDisable frames 1 and 3): the shot's own sound strip; off in place
  const strip = hasSound(b, takes);
  const off = isOff(d, b);
  // plan 76 W5: the take's real waveform (Wave or Bars) on the lanes' time (the orb covers its first 40 px), at a fill
  // block's rate, drawn over the lanes' window only; the fixed shape while it loads or with no take
  const audioRow = (orb: React.ReactNode, color: string) => {
    const h = b.kind === "music" ? 20 : 16;
    const w = width - 40;
    const fixed = <Wave color={color} width={w} height={h} />;
    const rate = rateOf(b, take, fps);
    const wpps = pps / (rate ? playRate(rate) : 1);
    return (
      <div className="arow">
        {orb}
        {take?.kind === "audio" && take.url && w > 0 ? (
          <span className="relative block min-w-0 flex-1 overflow-hidden" style={{ height: h }}>
            <Waveform
              take={take.id}
              url={safeUrl(take.url)}
              duration={take.duration ?? 0}
              x0={b.at * pf + 42}
              w={w}
              h={h}
              src={40 / wpps}
              pps={wpps}
              win={win}
              color={color.slice(4, -1)}
              fallback={fixed}
            />
          </span>
        ) : (
          fixed
        )}
      </div>
    );
  };
  return (
    <>
      <div
        role="button"
        tabIndex={0}
        data-block={b.id}
        data-kind={b.kind}
        aria-label={`${code ? "Code" : KIND_NAME[b.kind]} block ${b.name}, ${secs(b.length, fps)}`}
        aria-pressed={cls.includes("sel")}
        className={[
          "blk",
          sound && "fhost",
          st.s === "old" && "old",
          st.s === "failed" && "fl",
          held?.step === "wait" && "wt",
          off && "is-off",
          // Cards 2.5: dense by width (status as a dot under 200 px, marks gone under 120)
          width < 120 ? "w1" : width < 200 ? "w2" : undefined,
          ...cls,
        ]
          .filter(Boolean)
          .join(" ")}
        style={{ left: b.at * pf + 2, width }}
        onPointerDown={(e) => onDown(e, b, "move")}
        onDoubleClick={() => act.open(b.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            act.open(b.id);
          }
        }}
        onContextMenu={(e) => {
          if (mark && onMarkMenu) return onMarkMenu(e);
          if (!act.sel.includes(b.id)) act.select([b.id]);
          openMenu(e, blockMenu({ ...act, sel: act.sel.includes(b.id) ? act.sel : [b.id] }, b));
        }}
      >
        <div className="bh">
          {code ? (
            <span className={`kb k-${b.kind} cs-kb`} title="Video · Code">
              {"</>"}
            </span>
          ) : (
            <span className={`kb k-${b.kind}`}>{KIND_NAME[b.kind]}</span>
          )}
          <b>{scene ? b.request.heading?.split(" – ")[0] || b.name : b.name}</b>
          {take?.revoiced && (
            // API 1.123: its shown take was made by Revoice (RevoiceDialog's Revoiced mark)
            <span className="rvtag" title="Revoiced" aria-label="Revoiced">
              <RevoiceIcon size={10} />
            </span>
          )}
          {take?.upscaled && (
            // API 1.124 (Upscale frame 4C): its shown take is an upscale (UpscaleDialog's Upscaled mark)
            <span className="rvtag" title="Upscaled" aria-label="Upscaled">
              <UpscaleIcon size={10} />
            </span>
          )}
          {b.kind === "video" && <BlockFill fills={act.fills?.[b.id]} />}
          {ownLook(b) && (
            // API 1.127 (Own Look): its Look is its own, the dot its first colour
            <i
              className="lkdot"
              title="Own look"
              aria-label="Own look"
              style={{ background: ownLook(b)!.palette[0]?.hex }}
            />
          )}
          <span className="len">{scene ? "" : secs(b.length, fps)}</span>
        </div>
        {scene && (
          <div className="scn">
            <span className="hd2">{b.request.heading || b.name}</span>
            <span className="l1">{b.request.text?.split("\n").find((l) => l.trim())}</span>
          </div>
        )}
        {b.kind === "frame" && (
          // API 1.127 (StoryboardPanels frame 1): its panels in its look, each as wide as it is long
          <div className="pnls" role="group" aria-label={`${b.name} panels`}>
            {(b.request.panels ?? []).map((p, i) => {
              const t = panelTake(b, p, takes);
              const title = [`Panel ${i + 1}`, secs(p.length, fps), p.camera]
                .filter(Boolean)
                .join(" · ");
              return (
                <button
                  key={p.id ?? i}
                  type="button"
                  className={`pnl ${t ? "" : "none"}`}
                  style={{ flex: p.length, backgroundImage: t?.art }}
                  title={title}
                  aria-label={title}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (act.openPanel) act.openPanel(b.id, p.id ?? "");
                    else act.open(b.id);
                  }}
                  onContextMenu={(e) => {
                    e.stopPropagation();
                    act.select([b.id]);
                    openMenu(e, panelMenu({ ...act, sel: [b.id] }, b, p.id ?? ""));
                  }}
                >
                  {!t && <i>{i + 1}</i>}
                </button>
              );
            })}
          </div>
        )}
        {(b.kind === "video" || b.kind === "image") && (
          <div className={`art fs ${art ? "" : "none"}`} style={{ backgroundImage: art }} />
        )}
        {strip && (
          <button
            type="button"
            className={`snd ${isMuted(b) ? "mu" : ""} ${cls.includes("sel") ? "on" : ""}`}
            title="Its sound"
            aria-label={`${b.name}'s sound, ${soundText(d, b, takes)}`}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              act.select([b.id]);
            }}
            onContextMenu={(e) => {
              e.stopPropagation();
              act.select([b.id]);
              openMenu(e, soundMenu({ ...act, sel: [b.id] }, b));
            }}
          >
            <Wave color="currentColor" width={width - 60} height={12} />
            <span>{soundText(d, b, takes)}</span>
          </button>
        )}
        {b.kind === "voice" && (
          <span className="scr">
            {b.request.turns?.length
              ? `${b.request.turns.length} turns`
              : b.request.line
                ? `"${b.request.line}"`
                : "No line yet"}
          </span>
        )}
        {/* plan 39 phase H: the cover or orb by the shown take's class (a sound placed on the Music lane is an orb) */}
        {look && audioRow(<SoundMark look={look} art={art} />, WAVE[look])}
        {/* API 1.89: a song's sections as markers (a click puts the playhead there) */}
        {b.kind === "music" && (
          <div
            className="pointer-events-none absolute inset-x-0 top-[22px] z-[1] h-3.5"
            role="group"
            aria-label="Sections"
          >
            {sectionsOf(b, take, b.length / fps)
              .filter((c) => c.start_s * fps < b.length)
              .map((c, i, all) => {
                const at = b.at + Math.round(c.start_s * fps);
                // the label fits the gap to the next marker; under 36 px only the tick stays (owner, 2026-12-09:
                // "when size goes below a certain level remove the marker names"); the name is its tooltip
                const next = all[i + 1] ? all[i + 1].start_s : b.length / fps;
                const gap = (next - c.start_s) * fps * pf - 4;
                const named = gap >= 36;
                return (
                  <button
                    key={i}
                    type="button"
                    className="pointer-events-auto absolute top-0 h-3.5 max-w-[80px] truncate border-l-2 pl-1 text-left text-[11px] leading-[14px] text-t1"
                    style={{
                      left: c.start_s * fps * pf,
                      borderLeftColor: sectionColor(c.label),
                      width: named ? undefined : 8,
                      maxWidth: named ? Math.min(80, gap) : undefined,
                    }}
                    title={c.guess ? `${c.label} · about here (from the lyrics)` : c.label}
                    aria-label={`${c.label} at ${clock(at, fps)}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      act.seek(at);
                    }}
                    onContextMenu={(e) => {
                      e.stopPropagation();
                      openMenu(e, sectionMenu(act, b, c.label, at));
                    }}
                  >
                    {named ? c.label : null}
                  </button>
                );
              })}
          </div>
        )}
        <div className="bf">
          {/* API 1.112 (MagicCanvas frame 3a): made at another canvas, played fitted; not a warning */}
          {made && (
            <span className="mbg" title={`Made at ${canvasText(made)}; fitted to this canvas`}>
              {madeAtBadge(made, d.target)}
            </span>
          )}
          {b.kind === "voice" || b.kind === "music" ? null : chips}
          {fx}
          {(b.kind === "voice" || b.kind === "music" || b.kind === "sound") && tieMark}
          {/* API 1.101: a level that is not 0 dB */}
          {!!b.gain_db && (
            <span className="mono text-[11px] text-t2" title="Level">
              {dbText(b.gain_db)}
            </span>
          )}
          {(b.kind === "music" || (b.kind === "sound" && b.request.model)) && (
            <span className="text-[11px] text-t2">
              {act.modelName?.(b.kind, b.request.model) ?? b.request.model}
            </span>
          )}
          <span className="grow" />
          {/* API 1.113 (ClipFit frame 5): its own fit and a fill's rate */}
          <Marks fit={b.fit} rate={rateOf(b, shown(b, takes), fps)} />
          {mark && (
            <span
              className={`rounded-[5px] px-1.5 text-[11px] leading-[15px] font-semibold ${MARK[mark][1]}`}
            >
              {MARK[mark][2]}
            </span>
          )}
          {b.pinned && (
            <span className="pin" title="Pinned take">
              <Pin size={10} aria-hidden />
            </span>
          )}
          {blockOff(b) && <OffBadge />}
          {!scene && status}
        </div>
        {sound && (
          <FadeCurve
            w={width}
            fin={fin * pps}
            fout={fout * pps}
            color={x?.mode === "dip" || pre?.mode === "dip" ? "var(--warn)" : undefined}
          />
        )}
        {duck && (
          <DuckShades
            spans={spansIn(duck.spans, b.at / fps, end(b) / fps)}
            pps={pps}
            db={duck.db}
          />
        )}
        <span className="redge" aria-hidden onPointerDown={(e) => onDown(e, b, "trim")} />
      </div>
      {sound && (
        <span
          className={`fhs ${cls.includes("sel") ? "fsel" : ""}`}
          style={{ left: b.at * pf + 2, width }}
        >
          <FadeHandles
            len={b.length / fps}
            pps={pps}
            fadeIn={pre ? 0 : (b.fade_in ?? 0)}
            fadeOut={x ? 0 : (b.fade_out ?? 0)}
            snap={(p) => {
              const t = b.at + p * fps;
              const s = snap(d, t, 6 / pf, act.playhead, new Set([b.id]));
              return s && s.kind !== "ruler" ? (s.t - b.at) / fps : p;
            }}
            onDraft={setFd}
            onSet={(k, v) => act.edit({ op: "block", id: b.id, set: { [k]: v || null } })}
          />
        </span>
      )}
    </>
  );
}

/** The Assets row (frame 1): this board's assets, off the ruler. */
export function AssetsRow({
  doc,
  act,
  usedAsset,
  voiceName,
}: {
  doc: Doc;
  act: Act;
  usedAsset: string | null;
  /** a saved voice's name ("Warm") */
  voiceName?: (id: string) => string | undefined;
}) {
  // its first view's picture, else a colour of its handle
  const thumbOf = (x: Doc["assets"][number]): React.CSSProperties => {
    const art = x.sheet.map((t) => act.takes[t]?.art).find(Boolean);
    return art
      ? { backgroundImage: art, backgroundSize: "cover", backgroundPosition: "center" }
      : { background: artOf(x.handle) };
  };
  // plan 62 (S1): folded to one line (its count and pictures) until opened; remembered in this browser
  const [folded, setFolded] = useStoredFlag("magic-assets-folded");
  const toggle = (
    <button
      type="button"
      className="ashd"
      aria-expanded={!folded}
      aria-controls="magic-assets"
      onClick={() => setFolded(!folded)}
    >
      <b>Assets</b>
      <small className="mono">{doc.assets.length}</small>
      {folded &&
        doc.assets
          .slice(0, 8)
          .map((x) => <span key={x.id} className="ath sm" style={thumbOf(x)} />)}
      <ChevronDown size={14} className="ml-auto" aria-hidden />
    </button>
  );
  if (folded)
    return (
      <div className="shelf folded" role="group" aria-label="Assets, off the time ruler">
        {toggle}
      </div>
    );
  return (
    <div className="shelf" role="group" aria-label="Assets, off the time ruler">
      <div className="lh" style={{ position: "static" }}>
        {toggle}
      </div>
      <div id="magic-assets" className="shb overflow-x-auto">
        {doc.assets.map((x) => {
          const used = usedIn(doc, x.id);
          const count = (k: Block["kind"], w: string) => {
            const n = used.filter((b) => b.kind === k).length;
            return n ? `${n} ${w}${n === 1 ? "" : "s"}` : "";
          };
          const u = [
            count("frame", "frame"),
            count("video", "shot"),
            count("voice", "line"),
            count("sound", "sound"),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={x.id}
              type="button"
              className={`mast ${usedAsset === x.id ? "hov" : ""}`}
              aria-label={`Asset @${x.handle}, ${ASSET_KIND_NAME[x.kind]}`}
              aria-pressed={usedAsset === x.id}
              title="Click: where it's used · double-click or Enter: open"
              onClick={() => act.used(usedAsset === x.id ? null : x.id)}
              onDoubleClick={() => act.openAsset?.(x.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && act.openAsset) {
                  e.preventDefault();
                  act.openAsset(x.id);
                }
              }}
              onContextMenu={(e) => openMenu(e, assetMenu(act, x))}
            >
              <span className="ath" aria-hidden style={thumbOf(x)} />
              <span>
                <span className="nm">
                  @{x.handle}
                  <span className={`kb ${ASSET_KIND_CLS[x.kind]}`}>{ASSET_KIND_NAME[x.kind]}</span>
                </span>
                <small>
                  {x.voice_id
                    ? `voice · ${voiceName?.(x.voice_id) ?? x.voice_id}`
                    : plural(x.sheet.length, x.kind === "freeform" ? "picture" : "view")}
                </small>
                <small className="u">{u || "not used yet"}</small>
              </span>
            </button>
          );
        })}
        <button
          type="button"
          className="astb"
          disabled={!act.openAsset}
          onClick={() => act.openAsset?.("new")}
        >
          + Asset
        </button>
        <button
          type="button"
          className="astb"
          disabled={!act.importTo}
          title={act.importTo ? "Import from Gallery, as a copy" : "The Gallery is in studio"}
          onClick={() => act.importTo?.()}
        >
          Import
        </button>
      </div>
    </div>
  );
}

const artOf = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `radial-gradient(60% 60% at 40% 35%, hsl(${h} 70% 65% / .8), transparent 70%), linear-gradient(160deg, hsl(${(h + 40) % 360} 40% 24%), hsl(${h} 45% 10%))`;
};
