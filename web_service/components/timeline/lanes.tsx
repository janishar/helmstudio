"use client";
// The tracks (docs/mock/Timeline.dc.html, the lanes panel) and the tools on them (plan 23 §27.2, §27.5; board
// docs/mock/TimelineTools.dc.html): the tool row above, the ruler with its markers, V1's clips, A1 (V1's own sound),
// the extra audio tracks and the playhead. Select: drag a clip to reorder (V1, by midpoint) or move it (audio: another
// audio lane), an edge (7 px) to ripple trim. Trim: an edge ripple trims, the cut between two V1 clips rolls, the body
// slips (⌥: slides). Blade: a dashed cut line follows the pointer; a click cuts (⇧: every track). Range: drag marks in
// and out. Overwrite: drag a clip over what is there. Drags snap (N; ⌘ inverts) to cuts, the playhead, the range and
// markers within 6 px, clamp at their bounds, and draw the draft; the op goes to the editor on release. Hover scrub
// draws a line under the pointer. Zoom (§27.4): Ctrl / ⌘ / ⌥ + wheel and a trackpad pinch zoom about the pointer;
// every other zoom (keys, the row's buttons) keeps the playhead still when it is on screen, else the centre; Fit
// starts at 0. Only what meets the virtual window (the screen and one each side, §27.8) is drawn: clips, the ruler's
// canvas, filmstrips and waveforms. The playhead brought off screen (playing, ↑ ↓, End) pages the view to it.
import { Marks, OffBadge } from "@/components/fit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Ellipsis, Link2, X } from "lucide-react";
import type { S } from "@/lib/api";
import { fillState, type Fill } from "@/lib/slowmo";
import { clock, safeUrl } from "@/lib/format";
import { actionShot } from "@/components/timeline/actions";
import { MagnetIcon, ToolIcon, useWheelZoom } from "@/components/timeline/tools";
import { Filmstrip, RulerCanvas, Waveform } from "@/components/timeline/detail";
import { DuckShades, FadeCurve, FadeHandles, XfadeBadge, sText, spansIn } from "@/components/fades";
import {
  Grid,
  aLen,
  cuts,
  dropIndex,
  duckOf,
  into,
  xfade,
  kindOf,
  lenOf,
  shortTime,
  timecode,
  type Clip,
  type Norm,
  type Op,
  type Takes,
  shotBusy,
  madeAt,
  madeAtBadge,
  rateOf,
  detachedOf,
} from "@/lib/timeline";
import {
  clampFrames,
  cutText,
  fits,
  virtualWindow,
  zoomAbout,
  signed,
  snapTo,
  trimZone,
  withIds,
  type SnapPt,
  type Tool,
} from "@/lib/timeline-tools";

type TTake = S<"TimelineTake">;

const HEAD = 72; // the lane name column (px)
const EDGE_PX = 7;
const DRAG_PX = 3;
const RULER = 22; // the board's ruler
const TOP = RULER + 2; // the lines' top: below the ruler
/** A clip narrower than this is a colour block, no text (the board's "Zoomed out to fit"). */
const TEXT_PX = 70;

/** Marker colours (TimelineMarkerColor); none: the accent. */
export const MARKER_COLORS: Record<string, string> = {
  red: "var(--bad)",
  orange: "#ff9f43",
  yellow: "var(--warn)",
  green: "#8bd17c",
  blue: "#6cb6ff",
  purple: "#c9a7ff",
};

/** A V1 clip's shot number as a name ("Shot 4", API 1.29), else its take's title. */
export function shotName(c: Clip, title?: string): string {
  return c.number ? `Shot ${c.number}` : (title ?? "Clip");
}

/** A clip's title and its mono line (the board's "Shot 2 · fox trots in" / "LTX · 5.0 s · dissolve in 12 f"). */
export function clipText(
  c: Clip,
  audio: boolean,
  takes: Record<string, TTake>,
  facts: Takes,
  g: Grid,
  progress?: string,
): { title: string; line: string } {
  const len = `${g.s(lenOf(c, kindOf(c, facts), g, audio)).toFixed(1)} s`;
  const t = c.take_id ? takes[c.take_id] : undefined;
  if (c.shot && audio && !c.take_id) {
    // a New line's placeholder (API 1.32, docs/mock/TimelineAudio.dc.html): "Speaking line", "New line failed"
    const st = c.shot.status ?? "queued";
    if (st === "failed")
      return { title: "New line failed", line: c.shot.error ?? "the run failed" };
    return { title: st === "running" ? "Speaking line" : "New line", line: progress ?? st };
  }
  if (c.shot) {
    const st = c.shot.status ?? "queued";
    // a take action's shot: "Retaking Shot 3", "Extending", "Retake failed" (docs/mock/TakeActions.dc.html)
    const a = actionShot(c, shotName(c, t?.title));
    if (a?.failed) return { title: a.title, line: c.shot.error ?? "the run failed" };
    return {
      title:
        a?.title ??
        (c.shot.batch_id ? "Re-rendering" : t ? `Redoing ${shotName(c, t.title)}` : "New shot"),
      line: st === "failed" ? `failed: ${c.shot.error ?? "the run failed"}` : (progress ?? st),
    };
  }
  if (!c.take_id) return { title: "Empty", line: `${len} · new shot here` };
  if (c.offline) return { title: "Offline", line: `take deleted · ${len}` };
  if (c.off) {
    // 1.115 (SoundAndDisable frame 5): "off · black 5.0 s" on V1, "off" on an audio track
    const { title } = clipText({ ...c, off: undefined }, audio, takes, facts, g);
    return { title, line: audio ? "off" : `off · black ${len}` };
  }
  if (audio) {
    const db = c.gain_db ?? 0;
    return {
      // an audio take names its length (docs/mock/TimelineAudio.dc.html: "Dialogue · harbour scene · 0:09")
      title:
        t?.kind === "audio"
          ? `${t.title} · ${clock(g.s(lenOf(c, "audio", g, true)))}`
          : (t?.title ?? "Clip"),
      line: c.mute ? "muted" : `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)} dB`,
    };
  }
  const maker = (t?.workflow_title ?? (t?.kind === "image" ? "Image" : "Video")).split(" ")[0];
  const fade = c.transition_in ? ` · dissolve in ${c.transition_in.frames} f` : "";
  return {
    title:
      t?.kind === "image"
        ? `Still · ${t.title}`
        : c.number && !audio
          ? `Shot ${c.number} · ${t?.title ?? "clip"}`
          : (t?.title ?? "Clip"),
    line: `${maker} · ${len}${fade}`,
  };
}

/** An audio take's cues on its clip (API 1.32): each line's tick at its start in the clip, a trimmed-out one not
 * drawn (sequence time = at + cue − in). */
export function cueTicks(
  c: Clip,
  t: TTake | undefined,
): { line: number; x: number; voice: string }[] {
  const cues = t?.audio?.cues ?? [];
  const a = c.in ?? 0;
  const b = c.out ?? 0;
  return cues
    .filter((q) => q.start_s >= a && q.start_s < b)
    .map((q) => ({
      line: q.line,
      x: q.start_s - a,
      voice: q.voice_id,
    }));
}

type Mode = "in" | "out" | "move" | "roll" | "slip" | "slide" | "overwrite" | "range";
type Drag = {
  id: string;
  track: number;
  mode: Mode;
  x0: number;
  started: boolean;
  /** the dragged clip's (roll: the incoming clip's) start and end */
  span: [number, number];
  /** the document at pointer down: every draft is computed from it, not from the draft drawn */
  doc: Norm;
  /** overwrite: the ids its op makes, fixed for the drag */
  ids?: string[];
  /** range: where it started (s) */
  t0?: number;
};
/** What a drag shows: its op so far, the snap point it holds on, whether it stopped at a bound. */
type Shown = { d: Drag; op: Op | null; to: SnapPt | null; clamped: boolean };

const CURSOR: Record<Tool, string> = {
  select: "default",
  trim: "ew-resize",
  blade: "crosshair",
  range: "text",
  overwrite: "move",
};
const ZONE_CURSOR = {
  roll: "col-resize",
  roll_next: "col-resize",
  in: "w-resize",
  out: "e-resize",
  body: "grab",
};

/** What a right-click in the lanes is on (alpha.5 item 17). */
export type LaneAt =
  | { kind: "clip"; id: string }
  /** 1.115: a V1 clip's A1 strip (its own sound) */
  | { kind: "a1"; id: string }
  | { kind: "gap"; track: string; t: number }
  | { kind: "track"; track: string }
  | { kind: "ruler"; t: number }
  | { kind: "marker"; id: string };

/** The thing under a right-click: a clip, a marker, the ruler, an audio track's header or an empty spot on it. */
export function menuTarget(el: Element, t: number): LaneAt | null {
  const x = el.closest<HTMLElement>(
    "[data-a1], [data-clip], [data-marker], [data-ruler], [data-head], [data-track]",
  );
  const d = x?.dataset;
  if (!d) return null;
  if (d.a1) return { kind: "a1", id: d.a1 };
  if (d.clip) return { kind: "clip", id: d.clip };
  if (d.marker) return { kind: "marker", id: d.marker };
  if (d.ruler !== undefined) return { kind: "ruler", t };
  if (d.head) return { kind: "track", track: d.head };
  return { kind: "gap", track: d.track!, t };
}

export function Lanes({
  doc,
  takes,
  facts,
  pps,
  frame,
  sel,
  track,
  progress,
  onSelect,
  onTrack,
  onSeek,
  onPreview,
  onCommit,
  onZoom,
  onAddTrack,
  onRemoveTrack,
  range,
  onContext,
  nameOf,
  tool = "select",
  snap = true,
  scrub = false,
  onHover,
  onRange,
  marker,
  onMarker,
  toolbar,
  onView,
  onPastEnd,
  fills,
  runProgress,
}: {
  /** API 1.168: a plain V1 video clip's out edge dragged past its take's end (its new length; `keep`: the drag
   * stopped at the take's end): the Slow-mo popup (SF10) */
  onPastEnd?: (clip: string, length: number, keep: Op | null) => void;
  /** API 1.168: each slowed clip's fill versions and own run (the bar, %, Waiting, the badge, Fill failed) */
  fills?: Record<string, Fill[]>;
  /** run id → its live progress ("Fill 3 / 10", the session's events) */
  runProgress?: Record<string, string>;
  doc: Norm;
  takes: Record<string, TTake>;
  facts: Takes;
  /** pixels per second */
  pps: number;
  frame: number;
  sel: string[];
  /** the selected audio track's name */
  track: string | null;
  /** clip id → its shot's progress ("3 / 8") */
  progress: Record<string, string>;
  /** a click on a clip (`add`: Shift / ⌘; `one`: ⌥, only this clip, not its linked ones) */
  onSelect: (id: string, add: boolean, one?: boolean) => void;
  onTrack: (name: string) => void;
  onSeek: (frame: number) => void;
  /** a drag in progress (null: none): drawn at once, not saved */
  onPreview: (op: Op | null) => void;
  onCommit: (op: Op) => void;
  onZoom: (pps: number) => void;
  onAddTrack?: () => void;
  /** an audio lane's ×: remove that track */
  onRemoveTrack?: (name: string) => void;
  /** the marked range (sequence seconds), drawn as a band with its I / O flags */
  range?: [number, number] | null;
  /** a right-click (or an audio clip's ⋯, API 1.32) on a clip, a gap (an audio lane's empty spot, at its time), a
   * track header, the ruler (at its time) or a marker: its menu (alpha.5 item 17) */
  onContext?: (e: React.MouseEvent, at: LaneAt) => void;
  /** a cue's speaker ("Mara"), from its voice */
  nameOf?: (voiceId: string) => string;
  /** the active tool (plan 23) */
  tool?: Tool;
  /** snapping on (N) */
  snap?: boolean;
  /** hover scrub on (⇧S): a line under the pointer, and `onHover` with its frame */
  scrub?: boolean;
  /** the frame under the pointer (null: it left), for hover scrub and M */
  onHover?: (frame: number | null) => void;
  /** the Range tool's drag: the new range */
  onRange?: (r: [number, number] | null) => void;
  /** the selected marker's id */
  marker?: string | null;
  /** a marker's flag clicked */
  onMarker?: (id: string) => void;
  /** the tool row, above the scrolling lanes */
  toolbar?: React.ReactNode;
  /** the visible track width (px), for the zoom field and Fit */
  onView?: (width: number) => void;
}) {
  const g = new Grid(doc.target);
  const drag = useRef<Drag | null>(null);
  const [shift, setShift] = useState<{ id: string; dx: number; track?: number } | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [hover, setHover] = useState<{ t: number; all: boolean; to: SnapPt | null } | null>(null);
  const suppress = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const end = g.s(doc.frames);
  // 1.132: a sound tail may run past the picture's end; the lanes reach its end so it shows whole
  const tail = Math.max(
    end,
    ...doc.tracks.slice(1).flatMap((t) => t.clips.map((c) => (g.smp(c.at!) + aLen(c, g)) / g.sr)),
  );
  const width = Math.max(tail * pps + 160, 600);
  // 1.106: Duck music's spans, and a fade handle's drag (the curve follows it)
  const duck = duckOf(doc, facts);
  // the playhead held by its line: the pointer's y in the lanes (its readout's place), null when not held
  const [phY, setPhY] = useState<number | null>(null);
  const [fadeDraft, setFadeDraft] = useState<{
    id: string;
    fade_in: number;
    fade_out: number;
  } | null>(null);
  const v1 = doc.tracks[0];
  const markers = doc.markers ?? [];
  // the visible track width and the virtual window (track px; not laid out yet: everything)
  const [view, setView] = useState(0);
  const [win, setWin] = useState<[number, number]>([-Infinity, Infinity]);
  const showing = (x0: number, w: number) => x0 + w >= win[0] && x0 <= win[1];

  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const w = Math.max(1, el.clientWidth - HEAD);
      setView(w);
      setWin(virtualWindow(el.scrollLeft, w));
      onView?.(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onView]);
  // the scroll before a re-render: a zoom out shrinks the lanes, and the browser clamps scrollLeft before the zoom's
  // layout effect can read where the view was
  const scrolled = useRef(0);
  const onScroll = () => {
    const el = scroller.current;
    if (el) scrolled.current = el.scrollLeft;
    // the scroll as --sl: the playhead clips itself under the track names (no re-render)
    if (el) el.style.setProperty("--sl", `${el.scrollLeft}px`);
    if (!el || !view) return;
    const w = virtualWindow(el.scrollLeft, view);
    if (w[0] !== win[0] || w[1] !== win[1]) setWin(w);
  };

  // zoom about a point: the pointer's x for a wheel or pinch, else the playhead on screen, else the centre
  const anchor = useRef<number | null>(null);
  const seen = useRef(pps);
  const now = g.s(frame);
  useLayoutEffect(() => {
    const el = scroller.current;
    const was = seen.current;
    seen.current = pps;
    if (!el || was === pps) return;
    const phWas = HEAD + now * was - scrolled.current;
    const x =
      anchor.current ?? (phWas >= HEAD && phWas <= el.clientWidth ? phWas : el.clientWidth / 2);
    anchor.current = null;
    // Fit shows the whole sequence from 0
    el.scrollLeft =
      view && pps * Math.max(end, 5) <= view + 1
        ? 0
        : zoomAbout(scrolled.current, x, was, pps, HEAD);
    scrolled.current = el.scrollLeft;
    if (view) setWin(virtualWindow(el.scrollLeft, view));
  }, [pps, now, view, end]);
  // the playhead moved off screen (playing, ↑ ↓, Home / End): page the view so it sits a tenth in
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !view) return;
    const x = HEAD + now * pps - el.scrollLeft;
    if (x >= HEAD && x <= el.clientWidth - 2) return;
    el.scrollLeft = Math.max(0, now * pps - view / 10);
    scrolled.current = el.scrollLeft;
    setWin(virtualWindow(el.scrollLeft, view));
    // only a move of the playhead, not a zoom, pages
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
  // ⌘ / Ctrl / ⌥ + wheel and a pinch zoom at the pointer
  useWheelZoom(scroller, (k, x) => {
    anchor.current = x;
    onZoom(pps * k);
  });

  /** The snap points besides the cuts: the playhead, the range's ends and the markers. */
  const extra: SnapPt[] = [
    { t: g.s(frame), kind: "playhead" },
    ...(range ? range.map((t) => ({ t, kind: "range" as const })) : []),
    ...markers.map((m) => ({ t: m.at, kind: "marker" as const })),
  ];
  const points = (base: Norm, exclude?: string): SnapPt[] => [
    ...cuts(base, facts, exclude).map((t) => ({ t, kind: "cut" as const })),
    ...extra,
  ];
  /** A marker flag dragged along the ruler: the marker at the pointer (snapped; its own place is no target). */
  const markDrag = useRef<{ x0: number; moved: boolean } | null>(null);
  const markerAt = (m: (typeof markers)[number], e: React.PointerEvent): Op => {
    const pts = points(doc).filter((p) => !(p.kind === "marker" && p.t === m.at));
    const t = Math.min(snapTo(timeAt(e.clientX), pts, pps, g, snapOn(e)).t, end);
    return {
      op: "marker",
      id: m.id,
      at: t,
      ...(m.name && { name: m.name }),
      ...(m.color && { color: m.color }),
    };
  };
  /** Sequence seconds under a client x. */
  const timeAt = (clientX: number) => {
    const r = content.current?.getBoundingClientRect();
    return Math.max(0, (clientX - (r?.left ?? 0) - HEAD) / pps);
  };
  const snapOn = (e: { metaKey: boolean; ctrlKey: boolean }) => snap !== (e.metaKey || e.ctrlKey);

  /** The op a drag makes so far (null: nothing changes), the snap point and whether it stopped at a bound. */
  function opOf(
    d: Drag,
    e: { clientX: number; clientY: number; metaKey: boolean; ctrlKey: boolean },
  ): Omit<Shown, "d"> {
    const base = d.doc;
    const dt = (e.clientX - d.x0) / pps;
    const on = snapOn(e);
    const pts = points(base, d.id);
    // the edge's own place is no target: a small drag would snap back to it
    const sn = (t: number, from: number) =>
      snapTo(
        t,
        pts.filter((p) => p.t !== from),
        pps,
        g,
        on,
      );
    const none = { op: null, to: null, clamped: false };
    const bt = base.tracks[d.track];
    const c = bt.clips.find((x) => x.id === d.id)!;
    const clamp = (df: number, mk: (k: number) => Op) => {
      const r = clampFrames(df, (k) => fits(base, mk(k), facts));
      return { op: r.df ? mk(r.df) : null, clamped: r.clamped };
    };
    if (d.mode === "move") {
      if (d.track === 0) {
        const index = dropIndex(base, d.id, (d.span[0] + d.span[1]) / 2 + dt, facts);
        return index === bt.clips.findIndex((x) => x.id === d.id)
          ? none
          : { op: { op: "move", clip: d.id, index }, to: null, clamped: false };
      }
      const s = sn(c.at! + dt, c.at!);
      const lane = laneAt(e.clientX, e.clientY);
      const name = lane > 0 ? base.tracks[lane]?.name : undefined;
      return {
        op: { op: "move", clip: d.id, at: Math.max(0, s.t), ...(name && { track: name }) },
        to: s.to,
        clamped: false,
      };
    }
    if (d.mode === "in" || d.mode === "out") {
      const edgeT = d.mode === "in" ? d.span[0] : d.span[1];
      const s = sn(edgeT + dt, edgeT);
      const edge = d.mode;
      return {
        ...clamp(g.f(s.t - edgeT), (k) => ({ op: "trim", clip: d.id, edge, delta: g.s(k) })),
        to: s.to,
      };
    }
    if (d.mode === "roll" || d.mode === "slide") {
      const s = sn(d.span[0] + dt, d.span[0]);
      const op = d.mode;
      return {
        ...clamp(g.f(s.t - d.span[0]), (k) => ({ op, clip: d.id, delta: g.s(k) })),
        to: s.to,
      };
    }
    if (d.mode === "slip")
      return {
        ...clamp(g.f(dt), (k) => ({ op: "slip", clip: d.id, delta: g.s(k) })),
        to: null,
      };
    if (d.mode === "overwrite") {
      const s = sn(d.span[0] + dt, d.span[0]);
      const lane = d.track > 0 ? laneAt(e.clientX, e.clientY) : 0;
      const name = lane > 0 ? base.tracks[lane]?.name : undefined;
      if (g.f(s.t) === g.f(d.span[0]) && (!name || name === bt.name)) return none;
      return {
        op: {
          op: "overwrite",
          clip: d.id,
          at: Math.max(0, s.t),
          ...(name && { track: name }),
          ids: d.ids,
        },
        to: s.to,
        clamped: false,
      };
    }
    return none;
  }
  const laneAt = (x: number, y: number) => {
    const el = document
      .elementsFromPoint?.(x, y)
      .find((e) => e instanceof HTMLElement && e.dataset.lane !== undefined);
    return el ? Number((el as HTMLElement).dataset.lane) : -1;
  };

  function down(e: React.PointerEvent<HTMLButtonElement>, c: Clip, ti: number) {
    // Range drags on the lanes themselves; Blade cuts on the click
    if (e.button !== 0 || shotBusy(c) || tool === "range" || tool === "blade") return;
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const clips = doc.tracks[ti].clips;
    const i = clips.findIndex((k) => k.id === c.id);
    let id = c.id;
    let mode: Mode;
    if (tool === "select") mode = x < EDGE_PX ? "in" : r.width - x < EDGE_PX ? "out" : "move";
    else if (tool === "overwrite") mode = "overwrite";
    else {
      const z = trimZone(x, r.width, ti === 0 && i > 0, ti === 0 && i < clips.length - 1);
      if (z === "roll_next") id = clips[i + 1].id;
      mode =
        z === "roll" || z === "roll_next"
          ? "roll"
          : z === "body"
            ? e.altKey && ti === 0
              ? "slide"
              : "slip"
            : z;
    }
    const k = clips.find((x) => x.id === id)!;
    const a = k.at!;
    drag.current = {
      id,
      track: ti,
      mode,
      x0: e.clientX,
      started: false,
      span: [a, g.s(g.f(a) + lenOf(k, kindOf(k, facts), g, ti > 0))],
      doc,
      ids:
        mode === "overwrite"
          ? (withIds({ op: "overwrite", clip: id, at: 0 }, doc) as { ids: string[] }).ids
          : undefined,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  /** The Range tool: a drag anywhere on the lanes or the ruler marks in and out. */
  function rangeDown(e: React.PointerEvent<HTMLDivElement>) {
    if (tool !== "range" || e.button !== 0) return;
    const r0 = content.current?.getBoundingClientRect();
    if (e.clientX - (r0?.left ?? 0) < HEAD) return; // the track names and their buttons
    const t = snapTo(timeAt(e.clientX), points(doc), pps, g, snapOn(e)).t;
    drag.current = {
      id: "",
      track: 0,
      mode: "range",
      x0: e.clientX,
      started: false,
      span: [t, t],
      doc,
      t0: t,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) {
      // the pointer over the lanes: the blade line and hover scrub
      if (tool !== "blade" && !scrub) return;
      const s = snapTo(timeAt(e.clientX), points(doc), pps, g, tool === "blade" && snapOn(e));
      const t = Math.min(s.t, end);
      if (hover?.t !== t || hover.all !== e.shiftKey || hover.to !== s.to)
        setHover({ t, all: e.shiftKey, to: tool === "blade" ? s.to : null });
      if (scrub) onHover?.(g.f(t));
      return;
    }
    const dx = e.clientX - d.x0;
    if (!d.started && Math.abs(dx) < DRAG_PX) return;
    d.started = true;
    if (d.mode === "range") {
      const t = snapTo(timeAt(e.clientX), points(d.doc), pps, g, snapOn(e)).t;
      const r: [number, number] = [Math.min(d.t0!, t), Math.min(Math.max(d.t0!, t), end)];
      onRange?.(g.f(r[1]) > g.f(r[0]) ? r : null);
      return;
    }
    const r = opOf(d, e);
    setShown({ d, ...r });
    if (d.mode === "move" && tool === "select") setShift({ id: d.id, dx });
    else onPreview(r.op);
  }
  function up(e: React.PointerEvent) {
    const d = drag.current;
    drag.current = null;
    if (!d?.started) return;
    suppress.current = true;
    setShift(null);
    setShown(null);
    onPreview(null);
    if (d.mode === "range") return;
    const { op } = opOf(d, e);
    // API 1.168: a plain V1 video clip dragged past its take's end asks Slow-mo or Keep (SF10)
    if (d.mode === "out" && d.track === 0 && onPastEnd) {
      const c = d.doc.tracks[0].clips.find((x) => x.id === d.id);
      const src = c?.take_id ? facts[c.take_id]?.duration_s : undefined;
      const want = d.span[1] - d.span[0] + (e.clientX - d.x0) / pps;
      if (c && src !== undefined && kindOf(c, facts) === "video" && c.speed !== "fill") {
        if (g.f(want) > g.f(src) - g.f(c.in ?? 0)) return onPastEnd(c.id, want, op);
      }
    }
    if (op) onCommit(op);
  }
  function cancel() {
    drag.current = null;
    setShift(null);
    setShown(null);
    onPreview(null);
  }

  /** Blade: cut the clip under the pointer on its track (⇧: every track) at the cut line's frame. */
  function blade(e: React.MouseEvent, trackName: string) {
    const at = Math.min(snapTo(timeAt(e.clientX), points(doc), pps, g, snapOn(e)).t, end);
    onCommit(e.shiftKey ? { op: "split_all", at } : { op: "split", track: trackName, at, id: "" });
  }

  const seekAt = (e: React.PointerEvent<HTMLElement>) => onSeek(g.f(timeAt(e.clientX)));

  const clipButton = (c: Clip, ti: number, height: number) => {
    const audio = ti > 0;
    const x0 = c.at! * pps;
    const wAll = g.s(lenOf(c, kindOf(c, facts), g, audio)) * pps;
    // virtualised (§27.8): off the window and not selected, not drawn
    if (!showing(x0, Math.max(wAll, 6)) && !sel.includes(c.id)) return null;
    const { title, line: line0 } = clipText(c, audio, takes, facts, g, progress[c.id]);
    // 1.115: a dissolve next to an off clip plays as a cut; a V1 clip whose sound is on its own track says so
    const v1i = audio ? -1 : doc.tracks[0].clips.indexOf(c);
    const prevOff = v1i > 0 && !!doc.tracks[0].clips[v1i - 1].off;
    let line = prevOff && !c.off ? line0.replace(/dissolve in \d+ f/, "dissolve in: a cut") : line0;
    if (!audio && !c.off && c.mute && detachedOf(doc, c)) line += " · sound detached";
    const t = c.take_id ? takes[c.take_id] : undefined;
    const kind = kindOf(c, facts);
    const made = !audio && !c.offline ? madeAt(t, doc.target) : null;
    const w = wAll;
    const on = sel.includes(c.id);
    const look = c.shot
      ? "border border-a2 bg-s2"
      : !c.take_id
        ? "tl-empty text-t2" // an empty slot: grey stripes, dashed edge (owner, 2026-12-07: "empty shot should be distinct color")
        : c.offline
          ? "border border-dashed border-bad bg-transparent text-bad"
          : // Cards 2.1: one media look, s3 with a 3 px kind edge (data-kind)
            "tl-media";
    const pct = c.shot && progress[c.id]?.match(/(\d+) \/ (\d+)$/);
    // a V1 take's filmstrip at the clip's foot (§27.4), the poster its stand-in while frames load
    const film =
      !audio && !!t && !c.shot && !c.offline && !c.off && (kind === "video" || kind === "image");
    const tiny = w < TEXT_PX;
    // an audio take's clip: a waveform strip, its dialogue's cue ticks and the ⋯ menu (docs/mock/TimelineAudio.dc.html)
    const wave = audio && t?.kind === "audio" && !c.offline;
    const ticks = wave && height > 40 && !tiny ? cueTicks(c, t) : [];
    const menu = audio && !!c.take_id && !c.offline && !!onContext && !tiny;
    const failedLine = audio && !c.take_id && c.shot?.status === "failed";
    const linked = audio && c.link !== undefined;
    // 1.106 (AudioFades): an audio clip with a take has fades (a crossfade's ends replace them), handles, a badge
    const fades = audio && !!c.take_id && !c.offline && !c.shot;
    const lenS = g.s(lenOf(c, "video", g, true));
    const x = fades ? xfade(doc, c, facts) : null;
    const pre = fades ? into(doc, doc.tracks[ti], c, facts) : null;
    const fd = fadeDraft?.id === c.id ? fadeDraft : null;
    const fin = pre
      ? g.s(pre.mode === "blend" ? pre.frames : pre.frames / 2)
      : (fd?.fade_in ?? c.fade_in ?? 0);
    const fout = x
      ? x.mode === "blend"
        ? 0
        : g.s(x.frames / 2)
      : (fd?.fade_out ?? c.fade_out ?? 0);
    const dipped = x?.mode === "dip" || pre?.mode === "dip";
    const music = fades && facts[c.take_id!]?.sound === "music" && duck;
    const button = (
      <button
        key={c.id}
        type="button"
        data-clip={c.id}
        aria-pressed={on}
        aria-label={`${title}, ${line}${linked ? ", linked" : ""}${on ? ", selected" : ""}`}
        onPointerDown={(e) => down(e, c, ti)}
        onPointerMove={(e) => {
          // Trim's grab zone shows in the cursor
          if (tool !== "trim" || drag.current) return;
          const r = e.currentTarget.getBoundingClientRect();
          const clips = doc.tracks[ti].clips;
          const i = clips.findIndex((k) => k.id === c.id);
          const z = trimZone(
            e.clientX - r.left,
            r.width,
            ti === 0 && i > 0,
            ti === 0 && i < clips.length - 1,
          );
          e.currentTarget.style.cursor = ZONE_CURSOR[z];
        }}
        onClick={(e) => {
          if (suppress.current) {
            suppress.current = false;
            return;
          }
          if (tool === "blade") return blade(e, ti === 0 ? "V1" : doc.tracks[ti].name!);
          onSelect(c.id, e.shiftKey || e.metaKey || e.ctrlKey, e.altKey);
        }}
        data-kind={audio ? (facts[c.take_id ?? ""]?.sound ?? "sound") : kind}
        className={`tl-clip absolute top-0 ${fades ? "fhost" : ""} ${film ? "fs" : ""} ${wave ? "wv" : ""} ${failedLine ? "border border-bad bg-s2" : audio && c.shot && !c.take_id ? "border border-linked bg-s2" : look} ${on ? "tl-on" : ""} ${shift?.id === c.id ? "z-10 opacity-80" : ""} ${c.off ? "is-off" : ""}`}
        style={{
          left: c.at! * pps,
          width: Math.max(w, 6),
          height,
          transform: shift?.id === c.id ? `translateX(${shift.dx}px)` : undefined,
          cursor: shotBusy(c) ? "default" : tool === "trim" ? undefined : CURSOR[tool],
        }}
      >
        {/* Cards 2.6: the trim handles, a 4 px bar at each end on hover */}
        {!!c.take_id && !c.offline && !tiny && (
          <>
            <span aria-hidden className="tl-hdl l" />
            <span aria-hidden className="tl-hdl r" />
          </>
        )}
        {film && (
          <Filmstrip
            id={c.id}
            take={c.take_id!}
            url={kind === "video" ? safeUrl(t.url) : undefined}
            posterUrl={safeUrl(t.thumb_url) ?? (kind === "image" ? safeUrl(t.url) : undefined)}
            still={kind === "image"}
            x0={x0}
            w={Math.max(w, 6)}
            src={[c.in ?? 0, g.s(lenOf(c, kind, g))]}
            pps={pps}
            fps={doc.target.fps}
            win={win}
          />
        )}
        {wave && (
          <Waveform
            take={c.take_id!}
            url={safeUrl(t.url)}
            duration={t.audio?.duration_s ?? 0}
            x0={x0}
            w={Math.max(w, 6)}
            h={height}
            src={c.in ?? 0}
            pps={pps}
            win={win}
            fallback={
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-0 top-[21px] block h-4 opacity-70"
                style={{
                  background:
                    "repeating-linear-gradient(90deg, transparent 0 2px, color-mix(in srgb, var(--linked) 70%, transparent) 2px 3px)",
                  maskImage:
                    "linear-gradient(180deg, transparent 20%, #000 20% 80%, transparent 80%)",
                }}
              />
            }
          />
        )}
        {height > 40 && !tiny && (
          <b className={`flex items-center gap-1 ${menu ? "pr-6" : ""}`}>
            {linked && <Link2 size={11} aria-hidden className="shrink-0" />}
            {title}
          </b>
        )}
        {/* 1.113 (ClipFit frames 2 and 3): made at another size or fps (grey, not a warning), its own fit and rate */}
        {!audio && !tiny && height > 40 && made && (
          <span
            className="cmark w-fit"
            title={`Made at ${made.width} × ${made.height}; fitted to the sequence`}
          >
            {madeAtBadge(made, doc.target)}
          </span>
        )}
        {!tiny && (c.fit || c.speed || c.off) && (
          <span className="absolute right-1.5 bottom-[3px] z-[1] flex gap-1">
            {!audio && <FillBadge fills={fills?.[c.id]} runProgress={runProgress} />}
            <Marks fit={c.fit} rate={rateOf(c)} />
            {c.off && <OffBadge />}
          </span>
        )}
        {!audio && <FillBar fills={fills?.[c.id]} runProgress={runProgress} />}
        {ticks.map((k) => (
          <span key={k.line} aria-hidden>
            <span
              className="absolute top-5 bottom-[3px] block w-px bg-t1"
              style={{ left: k.x * pps }}
            />
            <small
              className="absolute bottom-[3px] rounded bg-s1 px-1"
              style={{ left: k.x * pps + 3 }}
            >
              {k.line} {nameOf?.(k.voice) ?? ""}
            </small>
          </span>
        ))}
        {tiny ? null : pct ? (
          <span className="flex items-center gap-1.5">
            <span className="block h-1 flex-1 rounded-[2px] bg-s5">
              <span
                className="block h-1 rounded-[2px] bg-a2"
                style={{ width: `${(100 * Number(pct[1])) / Number(pct[2])}%` }}
              />
            </span>
            <small>{line}</small>
          </span>
        ) : ticks.length ? (
          <small className="absolute right-2 bottom-[3px]">{line}</small>
        ) : (
          <small className={wave ? "flex justify-between gap-2" : ""}>
            {wave && t?.workflow_title && <span>{t.workflow_title}</span>}
            {height > 40 ? line : `${title === "Clip" ? "" : title} · ${line}`}
          </small>
        )}
        {fades && (
          <FadeCurve
            w={Math.max(w, 6)}
            fin={fin * pps}
            fout={fout * pps}
            color={dipped ? "var(--warn)" : undefined}
          />
        )}
        {music && (
          <DuckShades spans={spansIn(duck.spans, c.at!, c.at! + lenS)} pps={pps} db={duck.db} />
        )}
        {!shotBusy(c) && tool === "select" && (
          <>
            <span aria-hidden className="tl-edge left-0" />
            <span aria-hidden className="tl-edge right-0" />
          </>
        )}
      </button>
    );
    const extra = fades && (
      <>
        {tool === "select" && !tiny && (
          <span
            className={`fhs ${on ? "fsel" : ""}`}
            style={{ left: c.at! * pps, width: Math.max(w, 6), height }}
          >
            <FadeHandles
              len={lenS}
              pps={pps}
              fadeIn={pre ? 0 : (c.fade_in ?? 0)}
              fadeOut={x ? 0 : (c.fade_out ?? 0)}
              snap={(p) => snapTo(c.at! + p, points(doc, c.id), pps, g, snap).t - c.at!}
              onDraft={(f) => setFadeDraft(f && { id: c.id, ...f })}
              onSet={(k, v) => onCommit({ op: "set", clip: c.id, [k]: v || null })}
            />
          </span>
        )}
        {x?.mode === "blend" && (
          <span
            className="tl-ext"
            title={`${sText(g.s(x.frames))} extra, under the next clip's head`}
            style={{
              left: (c.at! + lenS) * pps,
              width: g.s(x.frames) * pps,
              top: 0,
              bottom: "auto",
              height,
            }}
          >
            <FadeCurve w={g.s(x.frames) * pps} fin={0} fout={g.s(x.frames) * pps} />
          </span>
        )}
        {x && (
          <XfadeBadge
            left={(c.at! + lenS) * pps}
            seconds={g.s(x.frames)}
            dip={x.mode === "dip"}
            className="tlx"
            title={
              x.mode === "dip"
                ? `Dip ${sText(g.s(x.frames))}: ${title} has no sound past its cut`
                : `Crossfade ${sText(g.s(x.frames))} · the next clip fades in under it`
            }
            note={
              x.mode === "dip"
                ? `Up to 10 s. ${title} has no sound past its cut: it dips.`
                : `Up to 10 s. ${title} plays on ${sText(g.s(x.frames))} under the next clip.`
            }
            onSet={(v) => onCommit({ op: "set", clip: c.id, crossfade: v })}
          />
        )}
      </>
    );
    if (!menu)
      return extra ? (
        <span key={c.id}>
          {button}
          {extra}
        </span>
      ) : (
        button
      );
    return (
      <span key={c.id}>
        {button}
        {extra}
        <button
          type="button"
          aria-label="Clip menu"
          aria-haspopup="menu"
          onClick={(e) => onContext(e, { kind: "clip", id: c.id })}
          className="absolute top-0.5 z-10 grid size-[22px] place-items-center rounded-lg bg-s3 text-t2"
          style={
            {
              left: c.at! * pps + Math.max(w, 6) - 26,
              anchorName: `--menu-${c.id}`,
            } as React.CSSProperties
          }
        >
          <Ellipsis size={14} aria-hidden />
        </button>
      </span>
    );
  };

  // ---- what a drag shows (the board's shared states): the ripple ghost and edge, the tool's tag, the snap line
  const xOf = (t: number) => HEAD + t * pps;
  const overlay = (() => {
    if (!shown?.op) return null;
    const { d, op, clamped } = shown;
    const [a, b] = d.span;
    const out: React.ReactNode[] = [];
    const tag = (x: number, text: string, warn = false) =>
      out.push(
        <span key="tag" className={`tl-tag ${warn ? "warn" : ""}`} style={{ left: x - 4, top: 2 }}>
          {text}
        </span>,
      );
    if (op.op === "trim") {
      const delta = op.delta;
      // V1 ripples: the clip's length changes at its end; an audio clip's edge itself moves
      const onV1 = d.track === 0;
      const grow = op.edge === "out" ? delta : -delta;
      const edgeT = onV1
        ? op.edge === "out"
          ? b + grow
          : a
        : op.edge === "out"
          ? b + delta
          : a + delta;
      const ghost: [number, number] | null = onV1
        ? grow < 0
          ? [b + grow, b]
          : null
        : op.edge === "out" && delta < 0
          ? [b + delta, b]
          : op.edge === "in" && delta > 0
            ? [a, a + delta]
            : null;
      // the ruler, V1 and A1 above
      const top = d.track === 0 ? RULER + 6 : RULER + 110 + 62 * (d.track - 1);
      if (ghost)
        out.push(
          <span
            key="ghost"
            aria-hidden
            className="tl-ghost"
            style={{ left: xOf(ghost[0]), width: (ghost[1] - ghost[0]) * pps, top }}
          />,
        );
      out.push(
        <span
          key="edge"
          aria-hidden
          className={`tl-edgebar ${clamped ? "warn" : ""}`}
          style={{ left: xOf(edgeT) - 3, top }}
        />,
      );
      tag(
        xOf(edgeT),
        onV1
          ? `Ripple ${signed(grow, g)} · later clips move ${grow < 0 ? "left" : "right"}`
          : `Trim ${signed(delta, g)}`,
        onV1,
      );
    } else if (op.op === "slip") tag(xOf(a), `Slip ${signed(op.delta, g)} · place and length kept`);
    else if (op.op === "slide") tag(xOf(a + op.delta), `Slide ${signed(op.delta, g)}`);
    else if (op.op === "roll") tag(xOf(a + op.delta), `Roll ${signed(op.delta, g)} · length kept`);
    else if (op.op === "overwrite") tag(xOf(op.at), `Overwrite at ${timecode(op.at)}`);
    if (clamped && op.op !== "trim")
      out.push(
        <span
          key="edge"
          aria-hidden
          className="tl-edgebar warn"
          style={{ left: xOf(a) - 3, top: RULER + 6 }}
        />,
      );
    return out;
  })();
  const snapLine = shown?.to;
  const kindWord = { cut: "cut", playhead: "playhead", range: "range", marker: "marker" };

  return (
    <div className="panel flex shrink-0 flex-col gap-2 rounded-[28px_28px_28px_12px] px-3.5 pt-3 pb-3.5">
      {toolbar}
      <div ref={scroller} className="overflow-x-auto" onScroll={onScroll}>
        <div
          ref={content}
          className="relative flex flex-col gap-1.5"
          style={{ width: width + HEAD, cursor: CURSOR[tool] }}
          onPointerDown={rangeDown}
          onContextMenu={(e) => {
            const at = menuTarget(e.target as Element, timeAt(e.clientX));
            if (at) onContext?.(e, at);
          }}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
          onPointerLeave={() => {
            if (drag.current) return;
            setHover(null);
            onHover?.(null);
          }}
        >
          <div className="flex">
            {/* the lane names stay put when the lanes scroll (board: Zoomed in to frames); this covers the ruler */}
            <span aria-hidden className="sticky left-0 z-30 w-[72px] shrink-0 bg-s1" />
            <div
              role="slider"
              data-ruler
              tabIndex={-1}
              aria-label="Time ruler: click to move the playhead"
              aria-valuemin={0}
              aria-valuemax={doc.frames}
              aria-valuenow={frame}
              aria-valuetext={shortTime(g.s(frame))}
              className="mono relative h-[22px] flex-1 cursor-pointer text-[11px] text-t2"
              onPointerDown={(e) => {
                // a right-click opens the ruler's menu and leaves the playhead (alpha.5 item 17)
                if (tool === "range" || e.button !== 0) return;
                seekAt(e);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => tool !== "range" && e.buttons === 1 && seekAt(e)}
            >
              <RulerCanvas pps={pps} fps={doc.target.fps} win={win} width={width} />
              {markers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={marker === m.id}
                  data-marker={m.id}
                  aria-label={`Marker${m.name ? ` ${m.name}` : ""} at ${timecode(m.at)}`}
                  title={`${m.name ?? "Marker"} · ${timecode(m.at)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    markDrag.current = { x0: e.clientX, moved: false };
                  }}
                  onPointerMove={(e) => {
                    // a flag dragged along the ruler moves the marker (snapping as clips do)
                    e.stopPropagation();
                    const d = markDrag.current;
                    if (!d || e.buttons !== 1 || (!d.moved && Math.abs(e.clientX - d.x0) < DRAG_PX))
                      return;
                    d.moved = true;
                    onPreview(markerAt(m, e));
                  }}
                  onPointerUp={(e) => {
                    const d = markDrag.current;
                    if (!d?.moved) return void (markDrag.current = null);
                    onPreview(null);
                    onCommit(markerAt(m, e));
                  }}
                  onClick={() => {
                    if (markDrag.current?.moved) return void (markDrag.current = null);
                    markDrag.current = null;
                    onSeek(g.f(m.at));
                    onMarker?.(m.id);
                  }}
                  className="absolute top-0 z-10 h-[14px] w-[10px] -translate-x-1/2 p-0 aria-pressed:outline-2 aria-pressed:outline-t1"
                  style={{
                    left: m.at * pps,
                    background: m.color ? MARKER_COLORS[m.color] : "var(--a1)",
                    clipPath: "polygon(0 0, 100% 0, 100% 65%, 50% 100%, 0 65%)",
                  }}
                />
              ))}
            </div>
          </div>

          <div className="flex h-14 items-stretch" data-lane={0}>
            <span className="sticky left-0 z-30 bg-s1 mono flex w-[72px] shrink-0 items-center text-[11px] text-t2">
              V1
            </span>
            <div className="relative flex-1" role="group" aria-label="V1: the picture">
              {v1.clips.map((c) => clipButton(c, 0, 56))}
              {!v1.clips.length && (
                <span className="flex h-full items-center text-[13px] text-t2">
                  No clips yet: add some from the gallery.
                </span>
              )}
            </div>
          </div>

          <div className="flex h-9 items-stretch">
            <span className="sticky left-0 z-30 bg-s1 mono flex w-[72px] shrink-0 items-center text-[11px] text-t2">
              A1
            </span>
            <div className="relative flex-1" aria-label="A1: the clips' own sound" role="group">
              {v1.clips.map((c) => {
                const t = c.take_id ? takes[c.take_id] : undefined;
                if (!t?.video?.has_audio || c.offline) return null;
                const w = g.s(lenOf(c, "video", g)) * pps;
                if (!showing(c.at! * pps, Math.max(w, 6))) return null;
                const gain = (c.gain_db ?? 0) + (v1.gain_db ?? 0);
                // 1.115 (SoundAndDisable frames 4 and 5): grey "muted · detached" when its sound is on a track
                const detached = c.mute && !!detachedOf(doc, c);
                return (
                  <button
                    key={c.id}
                    type="button"
                    tabIndex={-1}
                    aria-hidden
                    data-clip={c.id}
                    data-a1={c.id}
                    onClick={(e) =>
                      tool === "blade" ? blade(e, "V1") : onSelect(c.id, false, e.altKey)
                    }
                    className={`tl-clip wv absolute top-0 h-9 justify-center border border-line bg-s2 ${c.off ? "is-off" : detached ? "opacity-55" : c.mute ? "opacity-50" : ""}`}
                    style={{ left: c.at! * pps, width: Math.max(w, 6), cursor: CURSOR[tool] }}
                  >
                    <Waveform
                      take={c.take_id!}
                      url={safeUrl(t.url)}
                      duration={t.video?.duration_s ?? 0}
                      x0={c.at! * pps}
                      w={Math.max(w, 6)}
                      h={36}
                      src={c.in ?? 0}
                      pps={pps}
                      win={win}
                    />
                    {w >= TEXT_PX && (
                      <small>
                        {c.off
                          ? "off"
                          : detached
                            ? "muted · detached"
                            : `${c.number ? `Shot ${c.number} sound` : "clip audio"} · ${c.mute ? "muted" : `${gain > 0 ? "+" : ""}${gain} dB`}`}
                      </small>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {doc.tracks.slice(1).map((t, i) => (
            <div key={t.name} className="flex h-14 items-stretch" data-lane={i + 1}>
              <span
                className="sticky left-0 z-30 bg-s1 flex w-[72px] shrink-0 items-center gap-1.5"
                data-head={t.name}
              >
                <button
                  type="button"
                  aria-pressed={track === t.name}
                  onClick={() => onTrack(t.name!)}
                  className={`mono text-left text-[11px] aria-pressed:text-a1 ${t.mute ? "text-t2 line-through" : "text-t2"}`}
                  aria-label={`Track ${t.name}${t.mute ? ", muted" : ""}: settings`}
                >
                  {t.name}
                </button>
                {onRemoveTrack && (
                  <button
                    type="button"
                    aria-label={`Remove ${t.name}`}
                    title="Remove track"
                    onClick={() => onRemoveTrack(t.name!)}
                    className="grid size-[22px] place-items-center rounded-lg bg-s3 text-t2"
                  >
                    <X size={12} aria-hidden />
                  </button>
                )}
              </span>
              <div
                className="relative flex-1"
                role="group"
                aria-label={`${t.name}: sound`}
                data-track={t.name}
              >
                {t.clips.map((c) => clipButton(c, i + 1, 56))}
              </div>
            </div>
          ))}
          {onAddTrack && doc.tracks.length < 9 && (
            <button
              type="button"
              className="chip bevel sticky left-0 z-30 h-8 w-fit rounded-field text-[12px]"
              onClick={onAddTrack}
            >
              + Audio track
            </button>
          )}

          {range && (
            <span
              aria-label={`Range ${shortTime(range[0])} to ${shortTime(range[1])}`}
              className="pointer-events-none absolute top-[22px] bottom-0 block border-x-2 border-a2"
              style={{
                left: HEAD + range[0] * pps,
                width: (range[1] - range[0]) * pps,
                background: "color-mix(in srgb, var(--a2) 12%, transparent)",
              }}
            >
              <span
                aria-hidden
                className="mono absolute -top-[18px] -left-0.5 rounded bg-a2 px-1 text-[11px] text-[var(--on2)]"
              >
                I
              </span>
              <span
                aria-hidden
                className="mono absolute -top-[18px] -right-0.5 rounded bg-a2 px-1 text-[11px] text-[var(--on2)]"
              >
                O
              </span>
            </span>
          )}
          <span
            className={`tl-ph ${phY !== null ? "grab" : ""}`}
            style={
              {
                left: HEAD + g.s(frame) * pps - 1,
                "--x": `${HEAD + g.s(frame) * pps - 1}px`,
              } as React.CSSProperties
            }
          >
            {/* AudioFades frame 5: the line is a handle along its whole height (4 px each side), snapping as drags do */}
            <span
              aria-hidden
              data-playhead
              className={`phg ${phY !== null ? "on" : ""}`}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                setPhY(e.clientY - (content.current?.getBoundingClientRect().top ?? 0));
              }}
              onPointerMove={(e) => {
                if (phY === null || !(e.buttons & 1)) return;
                const t = snapTo(timeAt(e.clientX), points(doc), pps, g, snapOn(e)).t;
                setPhY(e.clientY - (content.current?.getBoundingClientRect().top ?? 0));
                onSeek(g.f(Math.min(t, end)));
              }}
              onPointerUp={() => setPhY(null)}
              onPointerCancel={() => setPhY(null)}
              onClick={(e) => e.stopPropagation()}
            />
            {phY !== null && (
              <span className="phr" style={{ top: Math.max(TOP, phY - 24) }} role="status">
                {timecode(g.s(frame))}
              </span>
            )}
          </span>
          {overlay}
          {snapLine && (
            <>
              <span
                aria-hidden
                className="tl-snapl"
                style={{ left: xOf(snapLine.t) - 1, top: TOP, bottom: 0 }}
              />
              <span className="tl-tag ok" style={{ left: xOf(snapLine.t) - 4, top: 2 }}>
                <MagnetIcon size={12} /> Snap · {kindWord[snapLine.kind]} {timecode(snapLine.t)}
              </span>
            </>
          )}
          {hover && !shown && !shift && tool === "blade" && (
            <>
              <span
                aria-hidden
                className="tl-bl"
                style={{ left: xOf(hover.t) - 1, top: TOP, bottom: 0 }}
              />
              <span
                aria-hidden
                className="tl-cur"
                style={{ left: xOf(hover.t) + 5, top: TOP + 18 }}
              >
                <ToolIcon tool="blade" size={14} />
              </span>
              <span className="tl-tag" style={{ left: xOf(hover.t) - 4, top: 2 }}>
                Cut {cutText(hover.t, pps, g, hover.all)}
              </span>
            </>
          )}
          {hover && !shown && !shift && tool !== "blade" && scrub && (
            <span
              aria-hidden
              className="pointer-events-none absolute top-0 bottom-0 z-10 block w-px bg-t2"
              style={{ left: xOf(hover.t) }}
            >
              <span className="mono absolute top-0 left-1 rounded bg-s3 px-1 text-[11px] whitespace-nowrap text-t1">
                {timecode(hover.t)}
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** API 1.168 (SF3, SF4, SF7): a slowed clip's fill: "RIFE 42%" or Waiting while it renders, the model once it plays,
 * "! Fill failed" (its reason on hover). */
function FillBadge({
  fills,
  runProgress,
}: {
  fills?: Fill[];
  runProgress?: Record<string, string>;
}) {
  const { own, badge } = fillState(fills);
  if (!badge || !own) return null;
  const live = own.run_id && runProgress?.[own.run_id]?.match(/(\d+) \/ (\d+)$/);
  const text =
    own.state === "running" && live
      ? `${badge.text.split(" ")[0]} ${Math.round((Number(live[1]) / Number(live[2])) * 100)}%`
      : badge.text;
  return (
    <span className={`sfb ${badge.look}`} title={badge.title}>
      {badge.look === "run" && <span className="sfspin" aria-hidden />}
      {text}
    </span>
  );
}

/** The thin bar on a clip's foot while its fill renders (SF3). */
function FillBar({ fills, runProgress }: { fills?: Fill[]; runProgress?: Record<string, string> }) {
  const { own, badge } = fillState(fills);
  if (!own || badge?.look !== "run") return null;
  const live = own.run_id && runProgress?.[own.run_id]?.match(/(\d+) \/ (\d+)$/);
  const pct = live ? (Number(live[1]) / Number(live[2])) * 100 : (badge.pct ?? 0);
  return (
    <span className="sfbar" aria-hidden>
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}
