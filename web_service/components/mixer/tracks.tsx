"use client";
// The tracks panel (board docs/mock/MixerBoard.dc.html MX1, MX5; design system StemWaveform, SectionMarkers,
// MixerPlayhead): the ruler, the section pills, a lane per track with its stem-coloured clips drawn from the take's
// real peaks, the automation lane under an open track, and the playhead. The playhead's place is one CSS variable
// (`--ph`, px) the page's frame loop sets, so playing redraws nothing.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Repeat } from "lucide-react";
import { MagnetIcon, useWheelZoom } from "@/components/timeline/tools";
import { openMenu, type Item } from "@/components/context-menu";
import { allItems } from "@/lib/menu-press";
import { clock } from "@/lib/format";
import { xfades } from "@/lib/mixer-engine";
import { stepWord } from "@/components/mixer/regen";
import {
  NOTES,
  audible,
  busColours,
  busTag,
  clipEnd,
  clipLen,
  edgeStretchOps,
  ratioOf,
  stretchOf,
  clockTenths,
  colourOf,
  dbText,
  laneRange,
  laneText,
  lanesOf,
  loopOps,
  loopRoom,
  magnet,
  magnetSpan,
  rulerLabel,
  rulerStep,
  ms,
  sectionHue,
  sectionSpans,
  snapTargets,
  stemVars,
  versionsOf,
  stepped,
  type Bus,
  clipVersions,
  type Clip,
  type Lane,
  type Mix,
  type MixDoc,
  type Op,
  type Point,
  type Range,
  type Regen,
  type RegenMode,
  type MixerOff,
  type Strip,
  type Track,
} from "@/lib/mixer";
import { followDetail, peakAt, peaksOf, waveAt, wavePaths } from "@/lib/timeline-detail";
import { useWaveLook } from "@/lib/hydrated";
import { StretchBadge, StretchMark } from "@/components/mixer/stretch";
import { zoomAbout } from "@/lib/timeline-tools";

export const HEAD = 132;
const LANE_H = 46;
const PILL_H = 38;
const AUTO_H = 96;

export type TracksAct = {
  mix: Mix;
  doc: MixDoc;
  pps: number;
  length: number;
  sel: string[];
  select: (ids: string[]) => void;
  seek: (t: number) => void;
  loop: string | null;
  /** the open lanes, by strip (a track, group or FX bus) */
  lanes: Record<string, Lane>;
  openLane: (strip: string, lane: Lane | null) => void;
  onSet: (ops: Op[]) => void;
  onDrag: (ops: Op[]) => void;
  menu: (on: string) => Item[];
  /** sets the zoom (px a second; kept in its bounds) */
  zoom: (pps: number) => void;
  /** the playhead now (s): a zoom with no pointer keeps it still */
  time: () => number;
  /** plan 66: the range (RG1), drawn with ⌥ on a clip, its edges dragged; snapped as the page snaps */
  range: Range | null;
  setRange: (r: Range | null) => void;
  snap: (t: number) => number;
  /** Snapping (N; alpha.16 row 3): drags hold on the playhead, clip edges, sections and beats; ⌘ inverts */
  magnet: boolean;
  /** the snap guide while dragging (set by Tracks) */
  guide?: (g: Guide | null) => void;
  /** opens Regenerate (RG2) on the range */
  ask: (mode: RegenMode, clips: string[]) => void;
  /** plan 70 (RG7): the caller's off models; a range is ACE-Step's, so its Regenerate greys on ACE-Step off */
  modelsOff?: MixerOff;
  /** Mix.regens (RG3): running ones hatched on the lane with their step and ×, failed ones with why */
  regens: Regen[];
  stopRegen: (id: string) => void;
  /** plan 85 (XR1): the armed track (one), R on a lane head arms or disarms it */
  armed?: string | null;
  arm?: (track: string) => void;
  /** what recording draws on a lane (the count-in beat, the red clip) */
  recLane?: (track: string) => React.ReactNode;
  /** a stretch running on a clip: Stop (XR7) */
  stopStretch?: (clip: string) => void;
};

/** The snap guide (board MX11b, MX11c): snapped, the line and the green tag; ⌘ held and free, the orange tag. */
type Guide = { t: number; snapped: boolean };

/** A dragged time on the magnet, the guide shown; `free` rounds it when nothing held it (the range's grid). */
function held(
  a: TracksAct,
  raw: number,
  ev: { metaKey: boolean; ctrlKey: boolean },
  targets: number[],
  free = (t: number) => t,
): number {
  const mod = ev.metaKey || ev.ctrlKey;
  const m = magnet(raw, targets, a.pps, a.magnet !== mod, a.doc.bpm ?? undefined);
  const t = m ?? free(raw);
  a.guide?.(m !== null ? { t, snapped: true } : mod ? { t, snapped: false } : null);
  return t;
}

export function Tracks({
  a: act,
  phRef,
}: {
  a: TracksAct;
  phRef: React.RefObject<HTMLDivElement | null>;
}) {
  const [guide, setGuide] = useState<Guide | null>(null);
  const a: TracksAct = { ...act, guide: setGuide };
  const { doc, pps } = a;
  const width = HEAD + Math.max(a.length, 1) * pps + 40;
  const step = rulerStep(pps);
  // zoom about a point (the Timeline's): the pointer's x for a wheel or pinch, else the playhead on screen, else the
  // centre; scrollLeft as last scrolled (a zoom out may clamp it before this runs)
  const scroller = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  // ruler labels whose start is under the sticky corner fade out: no half labels; the heads' edge shows while scrolled
  const edge = (el: HTMLElement) => {
    el.classList.toggle("sx", el.scrollLeft > 0);
    el.querySelectorAll<HTMLElement>(".mx-rul > span").forEach((l) => {
      l.style.opacity = l.offsetLeft < el.scrollLeft ? "0" : "";
    });
  };
  const anchor = useRef<number | null>(null);
  const seen = useRef(pps);
  useLayoutEffect(() => {
    const el = scroller.current;
    const was = seen.current;
    seen.current = pps;
    if (el) edge(el);
    if (!el || was === pps) return;
    const ph = HEAD + a.time() * was - left.current;
    const x = anchor.current ?? (ph >= HEAD && ph <= el.clientWidth ? ph : el.clientWidth / 2);
    anchor.current = null;
    el.scrollLeft = left.current = zoomAbout(left.current, x, was, pps, HEAD);
    edge(el);
  });
  useWheelZoom(scroller, (k, x) => {
    anchor.current = x;
    a.zoom(pps * k);
  });
  const [, setTick] = useState(0);
  // peaks arrive on their own time: draw again when any lands
  useEffect(() => followDetail(() => setTick((n) => n + 1)), []);
  const at = (e: React.PointerEvent | React.MouseEvent) => {
    const r = phRef.current!.getBoundingClientRect();
    return Math.max(0, (e.clientX - r.left - HEAD) / pps);
  };
  const scrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    a.seek(at(e));
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => a.seek(at(ev as unknown as React.PointerEvent));
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", () => el.removeEventListener("pointermove", mv), {
      once: true,
    });
  };
  return (
    <div className="mx-tr">
      <div
        ref={scroller}
        className="mx-scroll"
        onScroll={(e) => {
          left.current = e.currentTarget.scrollLeft;
          edge(e.currentTarget);
        }}
        onContextMenu={(e) => {
          const el = e.target as HTMLElement;
          if (el === e.currentTarget || el.classList.contains("mx-in"))
            openMenu(e, { title: "Add", items: a.menu("add") });
        }}
      >
        <div ref={phRef} className="mx-in" style={{ width, "--ph": "0px" } as React.CSSProperties}>
          <div className="mx-cor" aria-hidden />
          <div
            className="mx-rul"
            style={{ "--tk": `${step * pps}px` } as React.CSSProperties}
            onPointerDown={scrub}
            onContextMenu={(e) => openMenu(e, { title: "Ruler", items: a.menu("ruler") })}
          >
            {/* labels to the mix's end, none past it (user test 2026-12-09: 7:00 on a 6:05 mix) */}
            {Array.from({ length: Math.floor(a.length / step + 1e-9) + 1 }, (_, i) => (
              <span key={i} style={{ left: i * step * pps }}>
                {rulerLabel(i * step, step)}
              </span>
            ))}
          </div>
          <div className="mx-secs" onPointerDown={scrub}>
            {sectionSpans(doc, Math.max(a.length, ...doc.sections.map((s) => s.at + 8))).map(
              ({ s, from, to }) => (
                <button
                  key={s.id}
                  type="button"
                  className={`mx-sec${s.name.toLowerCase().startsWith("chorus") ? " ch" : ""}${a.loop === s.id ? " lp" : ""}`}
                  style={
                    {
                      "--h": sectionHue(s.name),
                      left: from * pps + 1,
                      width: Math.max(24, (to - from) * pps - 3),
                    } as React.CSSProperties
                  }
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    // ⌥ click: the section as the range, Regenerate open (RG1), as its Repaint section
                    const it = e.altKey
                      ? allItems(a.menu(`section:${s.id}`)).find((i) => i.id === "section.repaint")
                      : null;
                    if (it && !it.off) it.onPick?.();
                    else a.seek(from);
                  }}
                  onContextMenu={(e) =>
                    openMenu(e, { title: s.name, items: a.menu(`section:${s.id}`) })
                  }
                >
                  {s.name}
                  <em>{clock(s.at)}</em>
                </button>
              ),
            )}
          </div>
          {doc.tracks.map((t, i) => (
            <div key={t.id}>
              <TrackLane t={t} i={i} a={a} />
              {a.lanes[t.id] && <AutoLane s={t} lane={a.lanes[t.id]} a={a} />}
            </div>
          ))}
          {/* a bus with A on: its lane row under the tracks (BU5) */}
          {doc.buses
            .filter((b) => a.lanes[b.id])
            .map((b) => (
              <AutoLane key={b.id} s={b} lane={a.lanes[b.id]} a={a} />
            ))}
          <div className="mx-ln mx-addln">
            <span className="mx-lh">
              <button
                type="button"
                className="mx-add"
                aria-label="Add track"
                title={doc.tracks.length >= 16 ? "16 tracks at most" : "Add"}
                disabled={doc.tracks.length >= 16}
                onClick={(e) => openMenu(e, { title: "Add", items: a.menu("add") })}
              >
                +
              </button>
            </span>
          </div>
          <span className="mx-ph" aria-hidden />
          {guide?.snapped && (
            <span
              className="tl-snapl mx-snl"
              style={{ left: HEAD + guide.t * pps - 1 }}
              aria-hidden
            />
          )}
          {guide && (
            <span
              className={`tl-tag mx-sntag${guide.snapped ? " ok" : ""}`}
              style={{ left: HEAD + guide.t * pps + 6 }}
            >
              {guide.snapped && <MagnetIcon size={12} />}
              {clockTenths(guide.t)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function TrackLane({ t, i, a }: { t: Track; i: number; a: TracksAct }) {
  return (
    <div
      className={`mx-ln${audible(a.doc, t) ? "" : " mx-dim"}${t.off ? " is-off" : ""}`}
      style={stemVars(colourOf(t, i))}
    >
      <span
        className="mx-lh"
        onPointerDown={() => a.select([t.id])}
        onContextMenu={(e) => openMenu(e, { title: t.name, items: a.menu(t.id) })}
      >
        <span className="lt">
          <b title={t.name}>{t.name}</b>
          <small>{dbText(t.gain_db)} dB</small>
        </span>
        <button
          type="button"
          className={`mx-q m${t.mute ? " on" : ""}`}
          aria-pressed={t.mute}
          aria-label={`Mute ${t.name}`}
          onClick={() => a.onSet([{ op: "track", id: t.id, set: { mute: !t.mute } }])}
        >
          M
        </button>
        <button
          type="button"
          className={`mx-q s${t.solo ? " on" : ""}`}
          aria-pressed={t.solo}
          aria-label={`Solo ${t.name}`}
          onClick={() => a.onSet([{ op: "track", id: t.id, set: { solo: !t.solo } }])}
        >
          S
        </button>
        {a.arm && (
          <button
            type="button"
            className={`mx-q r${a.armed === t.id ? " on" : ""}`}
            aria-pressed={a.armed === t.id}
            aria-label={`Arm ${t.name} to record`}
            title="Arm to record (R)"
            onClick={() => a.arm?.(t.id)}
          >
            R
          </button>
        )}
      </span>
      <div
        className="mx-lt"
        data-track={t.id}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget || e.button !== 0) return;
          a.select([]);
          const r = e.currentTarget.getBoundingClientRect();
          a.seek(Math.max(0, (e.clientX - r.left) / a.pps));
        }}
        onContextMenu={(e) =>
          e.target === e.currentTarget && openMenu(e, { title: "Ruler", items: a.menu("ruler") })
        }
      >
        {t.clips.map((c) => (
          <ClipPill key={c.id} c={c} t={t} a={a} />
        ))}
        {t.clips.map((c, k) =>
          xfades(t.clips, k)[1] ? (
            <svg
              key={`x${c.id}`}
              className="rg-xf"
              style={{ left: clipEnd(c) * a.pps - 6 }}
              width={12}
              height={LANE_H}
              aria-hidden
            >
              <path
                d="M1 6L11 40M11 6L1 40"
                stroke="#fff"
                strokeWidth={1.6}
                strokeLinecap="round"
              />
            </svg>
          ) : null,
        )}
        {t.clips.map((c) => {
          const st = stretchOf(a.mix, c);
          return st ? (
            <StretchMark
              key={`st${c.id}`}
              c={c}
              s={st}
              pps={a.pps}
              stop={() => a.stopStretch?.(c.id)}
            />
          ) : null;
        })}
        {a.recLane?.(t.id)}
        <RangeMark t={t} a={a} />
        {a.regens.map((g) => (
          <RegenMark key={g.id} g={g} t={t} a={a} />
        ))}
      </div>
    </div>
  );
}

/** The range on this lane's clip (RG1): a ringed span with two edge handles, and right of it on the first lane it is on, its
 * times and Regenerate. Right-click: the range menu. */
export function RangeMark({ t, a }: { t: Track; a: TracksAct }) {
  const [dragged, setDragged] = useState<"from" | "to" | null>(null);
  const r = a.range;
  const c = r && t.clips.find((x) => r.clips.includes(x.id));
  if (!r || !c) return null;
  const top = a.doc.tracks.find((x) => x.clips.some((y) => r.clips.includes(y.id)))?.id === t.id;
  // an edge stays inside every clip of the range
  const all = a.doc.tracks.flatMap((x) => x.clips).filter((y) => r.clips.includes(y.id));
  const lo = Math.max(...all.map((x) => x.at));
  const hi = Math.min(...all.map(clipEnd));
  const edge = (e: React.PointerEvent, side: "from" | "to") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const box = el.closest(".mx-lt")!.getBoundingClientRect();
    const targets = snapTargets(a.doc, a.time());
    setDragged(side);
    const mv = (ev: PointerEvent) => {
      const v = Math.min(
        hi,
        Math.max(lo, held(a, (ev.clientX - box.left) / a.pps, ev, targets, a.snap)),
      );
      a.setRange(
        side === "from"
          ? { ...r, from: Math.min(v, r.to - 0.1) }
          : { ...r, to: Math.max(v, r.from + 0.1) },
      );
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener(
      "pointerup",
      () => {
        el.removeEventListener("pointermove", mv);
        setDragged(null);
        a.guide?.(null);
      },
      { once: true },
    );
  };
  return (
    <>
      <span
        className={`rg-rng${dragged ? ` sn-${dragged}` : ""}`}
        style={{ left: r.from * a.pps, width: (r.to - r.from) * a.pps }}
        onPointerDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => openMenu(e, { title: "Range", items: a.menu("range") })}
      >
        <i className="l" aria-label="Range start" onPointerDown={(e) => edge(e, "from")} />
        <i className="r" aria-label="Range end" onPointerDown={(e) => edge(e, "to")} />
      </span>
      {top && (
        <span className="rg-bar" style={{ left: r.to * a.pps + 8 }}>
          <span className="mono">
            {clock(r.from)} – {clock(r.to)}
          </span>
          <button
            type="button"
            className="key"
            disabled={!!a.modelsOff?.ace}
            title={a.modelsOff?.ace}
            onClick={() => a.ask("repaint", r.clips)}
          >
            Regenerate
          </button>
        </span>
      )}
    </>
  );
}

/** A regenerate on this lane (RG3): its span hatched, "Repaint 42%" and × (Stop); a failed one its reason and ×. */
function RegenMark({ g, t, a }: { g: Regen; t: Track; a: TracksAct }) {
  const c = t.clips.find((x) => g.clips.includes(x.id));
  if (!c) return null;
  const from = g.from ?? c.at;
  const to = g.to ?? clipEnd(c);
  const failed = g.state === "failed";
  return (
    <span
      className={`rg-run${failed ? " bad" : ""}`}
      role="status"
      style={{ left: from * a.pps, width: Math.max(24, (to - from) * a.pps) }}
    >
      <b>{failed ? (g.error ?? "Failed") : `${stepWord(g)} ${Math.round(g.progress * 100)}%`}</b>
      <span className="grow" />
      <button
        type="button"
        className="rg-x"
        aria-label={failed ? "Clear" : "Stop"}
        onClick={() => a.stopRegen(g.id)}
      >
        ×
      </button>
      {!failed && <span className="bar" style={{ width: `${g.progress * 100}%` }} />}
    </span>
  );
}

/** StemWaveform: the pill, its mirrored bars from the take's peaks (the played part brighter), no text, fades,
 * and when picked its trim handles. Drag moves it (onto another track too), the ends trim it. */
function ClipPill({ c, t, a }: { c: Clip; t: Track; a: TracksAct }) {
  const take = a.mix.takes[c.take_id];
  const [off, setOff] = useState<{
    kind: "move" | "head" | "tail";
    dx: number;
    dy: number;
    head: number;
    tail: number;
    /** ⌥ on an edge: the new length (mix seconds), stretched (XR6) */
    len?: number;
  } | null>(null);
  const sel = a.sel.includes(c.id);
  const pps = a.pps;
  // API 1.174: the clip's length on the mix is its span × its stretch; the wave reads the take's seconds
  const r = ratioOf(c);
  const len = clipLen(c);
  const stretching = off?.len !== undefined;
  const left = (c.at + (off && !stretching ? off.dx + off.head : 0)) * pps;
  const w = Math.max(2, (len - (off && !stretching ? off.head - off.tail : 0)) * pps);
  const inAt = c.in + (off && !stretching ? off.head / r : 0);
  const spp = 1 / (pps * r); // the take's seconds a pixel
  const peaks = take ? peaksOf(c.take_id, take.url, take.duration_s) : null;
  const look = useWaveLook();
  // Wave (plan 76): a column a pixel (at most 4,000 a pill), white tones (peak 50%, RMS 92%)
  const cw = Math.max(1, w / 4000);
  const wave = useMemo(
    () =>
      peaks && look === "wave"
        ? wavePaths(
            Array.from({ length: Math.ceil(w / cw) }, (_, i) =>
              waveAt(peaks, inAt + i * cw * spp, inAt + (i + 1) * cw * spp),
            ),
            PILL_H,
            (PILL_H - 4) / 2,
            0,
            cw,
          )
        : null,
    [peaks, look, inAt, w, spp, cw],
  );
  const bars: string[] = [];
  if (peaks && !wave)
    for (let x = 1.5; x < w; x += 3.5) {
      const h = Math.max(1, peakAt(peaks, inAt + x * spp, inAt + (x + 3.5) * spp) * (PILL_H - 4));
      bars.push(
        `M${x.toFixed(1)} ${(PILL_H / 2 - h / 2).toFixed(1)}V${(PILL_H / 2 + h / 2).toFixed(1)}`,
      );
    }
  const d = bars.join("");
  // the loop handle: drag right to repeat the clip back to back, whole repeats only (ghosts while dragging)
  const [reps, setReps] = useState(0);
  const loopDrag = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const room = loopRoom(a.doc, c.id) - 1;
    let n = 0;
    const mv = (ev: PointerEvent) => {
      n = Math.max(0, Math.min(room, Math.round((ev.clientX - x0) / pps / len)));
      setReps(n);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener(
      "pointerup",
      () => {
        el.removeEventListener("pointermove", mv);
        setReps(0);
        if (n) a.onSet(loopOps(a.doc, c.id, n + 1));
      },
      { once: true },
    );
  };
  const vs = clipVersions(a.mix, a.doc, c);
  /** ⌥ drag on the clip draws a range on it (RG1), snapped */
  const drawRange = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const box = el.parentElement!.getBoundingClientRect();
    const targets = snapTargets(a.doc, a.time());
    const tAt = (ev: { clientX: number; metaKey: boolean; ctrlKey: boolean }) =>
      Math.min(
        clipEnd(c),
        Math.max(c.at, held(a, (ev.clientX - box.left) / pps, ev, targets, a.snap)),
      );
    const t0 = tAt(e);
    const mv = (ev: PointerEvent) => {
      const t1 = tAt(ev);
      if (t1 !== t0) a.setRange({ clips: [c.id], from: Math.min(t0, t1), to: Math.max(t0, t1) });
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener(
      "pointerup",
      () => {
        el.removeEventListener("pointermove", mv);
        a.guide?.(null);
      },
      { once: true },
    );
  };
  const move = (e: React.PointerEvent, kind: "move" | "head" | "tail") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!sel) a.select([c.id]);
    if (kind === "move" && e.altKey) return drawRange(e);
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const maxOut = take?.duration_s ?? c.out;
    // ⌥ on an edge stretches (XR6): the length follows, the pitch kept; 50-200 % of its span; snapped as edges are
    const alt = kind !== "move" && e.altKey;
    const span = c.out - c.in;
    let o: NonNullable<typeof off> = { kind, dx: 0, dy: 0, head: 0, tail: 0 };
    const targets = snapTargets(a.doc, a.time(), c.id);
    const mv = (ev: PointerEvent) => {
      const dt = (ev.clientX - x0) / pps;
      if (alt) {
        const edge =
          kind === "tail" ? held(a, clipEnd(c) + dt, ev, targets) : held(a, c.at + dt, ev, targets);
        const l = kind === "tail" ? edge - c.at : clipEnd(c) - edge;
        o = { ...o, len: Math.min(span * 2, Math.max(span / 2, l)) };
      } else if (kind === "move") {
        // its start or its end on the magnet, whichever lands nearer (MX11b)
        const mod = ev.metaKey || ev.ctrlKey;
        const s = magnetSpan(
          c.at + dt,
          len,
          targets,
          pps,
          a.magnet !== mod,
          a.doc.bpm ?? undefined,
        );
        const dx = Math.max(-c.at, s ? s.at - c.at : dt);
        a.guide?.(s ? { t: s.line, snapped: true } : mod ? { t: c.at + dx, snapped: false } : null);
        o = { ...o, dx, dy: ev.clientY - y0 };
      } else if (kind === "head") {
        const d = held(a, c.at + dt, ev, targets) - c.at;
        o = { ...o, head: Math.max(-c.in * r, Math.max(-c.at, Math.min(len - 0.05, d))) };
      } else {
        const d = held(a, clipEnd(c) + dt, ev, targets) - clipEnd(c);
        o = { ...o, tail: Math.min((maxOut - c.out) * r, Math.max(-(len - 0.05), d)) };
      }
      setOff(o);
    };
    const up = () => {
      el.removeEventListener("pointermove", mv);
      a.guide?.(null);
      setOff(null);
      if (o.len !== undefined) {
        if (Math.abs(o.len - len) * pps >= 1)
          a.onSet(edgeStretchOps(c, kind as "head" | "tail", o.len));
      } else if (kind === "move") {
        const rows = Math.round(o.dy / LANE_H);
        const ti = a.doc.tracks.findIndex((x) => x.id === t.id);
        const to = a.doc.tracks[Math.max(0, Math.min(a.doc.tracks.length - 1, ti + rows))];
        if (Math.abs(o.dx) * pps < 2 && to.id === t.id) return;
        a.onSet([
          {
            op: "clip_move",
            id: c.id,
            at: ms(c.at + o.dx),
            ...(to.id !== t.id && { track: to.id }),
          },
        ]);
      } else if (kind === "head" && o.head)
        a.onSet([{ op: "clip_trim", id: c.id, in: ms(c.in + o.head / r) }]);
      else if (kind === "tail" && o.tail)
        a.onSet([{ op: "clip_trim", id: c.id, out: ms(c.out + o.tail / r) }]);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up, { once: true });
  };
  const name = take?.title ?? t.name;
  return (
    <>
      {Array.from({ length: reps }, (_, i) => (
        <span
          key={i}
          className="mx-gh"
          aria-hidden
          style={{ left: (clipEnd(c) + i * len) * pps, width: len * pps }}
        />
      ))}
      {/* XR6: ⌥ on an edge, the new extent dashed, the edge's handle and "↔ 120%" */}
      {off?.len !== undefined &&
        (() => {
          const from = off.kind === "tail" ? c.at : clipEnd(c) - off.len;
          const edge = off.kind === "tail" ? from + off.len : from;
          return (
            <>
              <span
                className="xr-ghost"
                aria-hidden
                style={{ left: from * pps, width: off.len * pps }}
              />
              <span className="xr-h" aria-hidden style={{ left: edge * pps - 3 }} />
              <span className="xr-tip" style={{ left: edge * pps - 30 }}>
                ↔ {Math.round((off.len / (c.out - c.in)) * 100)}%
              </span>
            </>
          );
        })()}
      {/* MX11b, MX11c: a dashed ghost of where it was (moved) or of the part trimmed off */}
      {off && off.len === undefined && (off.dx || off.head || off.tail) ? (
        <span
          className="mx-gh"
          aria-hidden
          style={
            off.kind === "move"
              ? { left: c.at * pps, width: len * pps }
              : off.kind === "head"
                ? { left: Math.min(c.at, c.at + off.head) * pps, width: Math.abs(off.head) * pps }
                : {
                    left: Math.min(clipEnd(c), clipEnd(c) + off.tail) * pps,
                    width: Math.abs(off.tail) * pps,
                  }
          }
        />
      ) : null}
      <div
        className={`mx-cl${sel ? " sel" : ""}${off ? (off.kind === "move" ? " lift" : off.kind === "head" ? " tr-l" : " tr-r") : ""}`}
        data-clip={c.id}
        role="button"
        tabIndex={0}
        aria-label={`${name}, ${clock(c.at)} to ${clock(clipEnd(c))}`}
        title={`${name} · ${clock(len)}`}
        aria-pressed={sel}
        style={
          {
            left,
            width: w,
            "--l": `${left}px`,
            transform: off?.dy ? `translateY(${off.dy}px)` : undefined,
            zIndex: off ? 5 : undefined,
          } as React.CSSProperties
        }
        onPointerDown={(e) => move(e, "move")}
        onContextMenu={(e) => {
          if (!sel) a.select([c.id]);
          openMenu(e, { title: name, items: a.menu(a.sel.length > 1 && sel ? "selection" : c.id) });
        }}
      >
        {wave ? (
          <>
            <svg width={w} height={PILL_H} aria-hidden opacity={0.55} shapeRendering="crispEdges">
              <path d={wave[0]} fill="rgba(255,255,255,.5)" />
              <path d={wave[1]} fill="rgba(255,255,255,.92)" />
            </svg>
            <span className="lit" aria-hidden>
              <svg width={w} height={PILL_H} shapeRendering="crispEdges">
                <path d={wave[0]} fill="rgba(255,255,255,.5)" />
                <path d={wave[1]} fill="rgba(255,255,255,.92)" />
              </svg>
            </span>
          </>
        ) : (
          d && (
            <>
              <svg width={w} height={PILL_H} aria-hidden>
                <path d={d} stroke="rgba(255,255,255,.42)" strokeWidth={2} strokeLinecap="round" />
              </svg>
              <span className="lit" aria-hidden>
                <svg width={w} height={PILL_H}>
                  <path d={d} stroke="rgba(255,255,255,.8)" strokeWidth={2} strokeLinecap="round" />
                </svg>
              </span>
            </>
          )
        )}
        {c.fade_in ? <span className="mx-fi in" style={{ width: c.fade_in * pps }} /> : null}
        {c.fade_out ? <span className="mx-fi out" style={{ width: c.fade_out * pps }} /> : null}
        {vs.length > 1 && (
          <span className="rg-vb" title="Versions">
            {vs.indexOf(c.take_id) + 1}/{vs.length}
          </span>
        )}
        <StretchBadge c={c} mix={a.mix} left={vs.length > 1} />
        {/* no text over the waveform: the lane head names the track (owner, 2026-12-08) */}
        {sel && (
          <>
            <span
              className="mx-hd l"
              aria-label="Trim start (⌥ stretch)"
              onPointerDown={(e) => move(e, "head")}
            />
            <span
              className="mx-hd r"
              aria-label="Trim end (⌥ stretch)"
              onPointerDown={(e) => move(e, "tail")}
            />
            <span className="mx-lp" aria-label="Loop" title="Loop" onPointerDown={loopDrag}>
              <Repeat size={10} strokeWidth={2.5} />
            </span>
          </>
        )}
      </div>
    </>
  );
}

/** A lane's value with no points: the strip's own control (a send absent: −∞). */
function stillOf(d: MixDoc, s: Strip, lane: Lane): number {
  if (lane === "volume") return s.gain_db;
  if (lane === "pan") return s.pan ?? 0;
  if (lane === "delay") return s.delay?.mix ?? 0;
  if (lane.startsWith("send:")) return s.sends?.[lane.slice(5)]?.send_db ?? -60;
  const e = (s as Bus).effect;
  const bpm = d.bpm ?? 120;
  const beats: Record<string, number> = { "1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25 };
  const v: Record<string, number | undefined> = {
    "fx:size": e?.size,
    "fx:mix": e?.mix,
    "fx:time":
      e?.time_ms ?? (e?.note && NOTES.includes(e.note) ? (60000 / bpm) * beats[e.note] : undefined),
    "fx:feedback": e?.feedback,
    "fx:rate": e?.rate_hz,
    "fx:depth": e?.depth,
  };
  return v[lane] ?? laneRange(lane)[0];
}

/** The automation lane (MX5, BU5) under its track, or a bus's under the tracks: the strip's name and its lane picker
 * (Volume, Pan, Delay, a send per FX bus; an FX bus's Volume and its effect's params), the points as a line (Time and
 * Rate as steps); click adds a point, drag moves one, right-click a point or the lane for their menus. */
function AutoLane({ s, lane, a }: { s: Strip; lane: Lane; a: TracksAct }) {
  const pts = s.automation?.[lane] ?? [];
  const [lo, hi] = laneRange(lane);
  const [drag, setDrag] = useState<{ i: number; p: Point; points: Point[] } | null>(null);
  const shown = drag?.points ?? pts;
  const body = useRef<HTMLDivElement>(null);
  const pps = a.pps;
  const bus = "kind" in s ? (s as Bus) : null;
  const step = stepped(lane);
  const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (AUTO_H - 16);
  const vAt = (py: number) => {
    const v = lo + (1 - (py - 8) / (AUTO_H - 16)) * (hi - lo);
    return Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10;
  };
  const still = stillOf(a.doc, s, lane);
  const sorted = (p: Point[]) =>
    [...p].sort((x, y2) => x.t - y2.t).filter((x, i, all) => !i || x.t !== all[i - 1].t);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = body.current!.getBoundingClientRect();
    return { t: ms((e.clientX - r.left) / pps), v: vAt(e.clientY - r.top) };
  };
  const grab = (e: React.PointerEvent, i: number, list: Point[]) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    let cur = { i, p: list[i], points: list };
    setDrag(cur);
    const mv = (ev: PointerEvent) => {
      const p = local(ev);
      const points = list.map((x, j) => (j === i ? p : x));
      cur = { i, p, points };
      setDrag(cur);
      a.onDrag([{ op: "automation", track: s.id, lane, points: sorted(points) }]);
    };
    const up = () => {
      el.removeEventListener("pointermove", mv);
      setDrag(null);
      a.onSet([{ op: "automation", track: s.id, lane, points: sorted(cur.points) }]);
    };
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up, { once: true });
  };
  const w = Math.max(a.length, 1) * pps + 40;
  const all = shown.length
    ? [{ t: 0, v: shown[0].v }, ...shown, { t: w / pps, v: shown[shown.length - 1].v }]
    : [];
  const line = all.length
    ? all
        .map((p, i) => {
          const x = (p.t * pps).toFixed(1);
          const py = y(p.v).toFixed(1);
          if (!i) return `M${x} ${py}`;
          return step ? `H${x}V${py}` : `L${x} ${py}`;
        })
        .join("")
    : `M0 ${y(still)}H${w}`;
  const label = lanesOf(a.doc, s.id).find(([l]) => l === lane)?.[1] ?? lane;
  const colours = bus ? busColours(a.doc, bus) : null;
  return (
    <div
      className={`mx-al${bus ? " bu-al" : ""}`}
      style={
        colours ? ({ "--c1": colours[0], "--c2": colours[1] } as React.CSSProperties) : undefined
      }
    >
      <span className="mx-lh col">
        <small className="zlb" style={colours ? { color: colours[0] } : undefined}>
          {bus ? `${s.name} · ${busTag(a.doc, bus)}` : s.name}
        </small>
        <button
          type="button"
          className="c sm"
          aria-haspopup="menu"
          aria-label={`${s.name} lane`}
          onClick={(e) =>
            openMenu(e, { title: `${s.name} · lane`, items: a.menu(`lane:${s.id}:${lane}`) })
          }
        >
          {label} ▾
        </button>
      </span>
      <div
        ref={body}
        className="mx-alb"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const p = local(e);
          const points = sorted([...pts.filter((x) => x.t !== p.t), p]);
          grab(
            e,
            points.findIndex((x) => x.t === p.t),
            points,
          );
        }}
        onContextMenu={(e) =>
          openMenu(e, { title: `${s.name} · ${label}`, items: a.menu(`lane:${s.id}:${lane}`) })
        }
      >
        <svg width={w} height={AUTO_H} aria-hidden>
          <path d={line} fill="none" stroke="var(--a2)" strokeWidth={2} />
        </svg>
        {shown.map((p, i) => (
          <span
            key={i}
            className="mx-pt"
            role="slider"
            tabIndex={0}
            aria-label={`Point at ${clock(p.t)}`}
            aria-valuenow={p.v}
            aria-valuetext={laneText(lane, p.v)}
            style={{ left: p.t * pps, top: y(p.v) }}
            onPointerDown={(e) => grab(e, i, pts)}
            onContextMenu={(e) => {
              e.stopPropagation();
              openMenu(e, {
                title: laneText(lane, p.v),
                items: a.menu(`point:${s.id}:${lane}:${i}`),
              });
            }}
          />
        ))}
        {drag && (
          <span
            className="mx-tip"
            style={{ left: drag.p.t * pps + 10, top: Math.max(0, y(drag.p.v) - 26) }}
          >
            {laneText(lane, drag.p.v)} · {clock(drag.p.t)}
          </span>
        )}
      </div>
    </div>
  );
}

/** The Inspector's waveform (`mx-wv`): the clip's span of its take as a mirrored envelope. */
export function MiniWave({
  take,
  url,
  seconds,
  from,
  to,
}: {
  take: string;
  url: string;
  seconds: number;
  from: number;
  to: number;
}) {
  const p = peaksOf(take, url, seconds);
  const n = 72;
  const look = useWaveLook();
  if (p && look === "wave") {
    // Wave (plan 76): n × 4 columns in a1's tones, as tall as the span's loudest
    const N = n * 4;
    const cols = Array.from({ length: N }, (_, i) =>
      waveAt(p, from + ((to - from) * i) / N, from + ((to - from) * (i + 1)) / N),
    );
    const top = Math.max(0.01, ...cols.map(([lo, hi]) => Math.max(-lo, hi)));
    const [peak, rms] = wavePaths(cols, 48, 22 / top);
    return (
      <div className="mx-wv" aria-hidden>
        <svg viewBox={`0 0 ${N} 48`} preserveAspectRatio="none" shapeRendering="crispEdges">
          <path d={peak} fill="color-mix(in srgb, var(--a1) 60%, #000)" />
          <path d={rms} fill="color-mix(in srgb, var(--a1) 70%, #fff)" />
        </svg>
      </div>
    );
  }
  const hs = p
    ? Array.from({ length: n }, (_, i) =>
        peakAt(p, from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n),
      )
    : [];
  const top = Math.max(0.01, ...hs);
  const d = hs
    .map((h, i) => `M${i * 4 + 2} ${24 - (h / top) * 22}V${24 + (h / top) * 22}`)
    .join("");
  return (
    <div className="mx-wv" aria-hidden>
      <svg viewBox={`0 0 ${n * 4} 48`} preserveAspectRatio="none">
        <path d={d} stroke="var(--a1)" strokeWidth={2.4} strokeLinecap="round" opacity={0.75} />
      </svg>
    </div>
  );
}
