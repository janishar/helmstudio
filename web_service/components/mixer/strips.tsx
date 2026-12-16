"use client";
// The console (board docs/mock/MixerBoard.dc.html MX1, MX3, MX4, MixerBusesBoard BU1, BU3, BU6; design system
// ChannelStrip, BusStrip, RotaryKnob, LevelMeter, MasterStrip, ParametricEQ): card strips with their effect chips and
// send rows, pan knob, output, S M A, fader and meter; FX bus strips; the master with loudness, A/B, spectrum, true
// peak, EQ, limiter, Reference and target; the effect popups and the 8-band EQ. A drag shows and sounds at once
// (`onDrag`, laid over the mix on the page) and saves on release (`onSet`).
import { createContext, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, type LucideIcon } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import {
  BAND_COLOURS,
  BAND_GLYPH,
  BAND_TYPES,
  CHIPS,
  COMP_PRESETS,
  DEFAULTS,
  EQ_H,
  EQ_W,
  LUFS,
  NEW_BANDS,
  NEW_SEND,
  NOTES,
  SCALE_MARKS,
  audible,
  bandActive,
  bandDb,
  bandDrag,
  bandKey,
  bandSnap,
  bandText,
  bandWheel,
  dragsQ,
  isCut,
  qText,
  slopeOf,
  busAudible,
  busColours,
  busTag,
  chipValue,
  stripOf,
  dbText,
  eqX,
  eqY,
  faderDb,
  faderTop,
  fxLed,
  hasGain,
  hzText,
  meterTop,
  panText,
  resetOp,
  sourcesOf,
  type BandType,
  type Bus,
  type EQ,
  type EQBand,
  type Effect,
  type MixDoc,
  type Op,
  type Strip,
  type Track,
} from "@/lib/mixer";
import type { Levels } from "@/lib/mixer-engine";

// ------------------------------------------------------------------ levels: the page's frame loop writes, meters read

export type LevelBus = Map<string, Set<(l: Levels) => void>>;
export const LevelsContext = createContext<LevelBus | null>(null);
/** Calls `f` with each frame's levels while mounted (no render per frame). */
export function useLevels(f: (l: Levels) => void) {
  const bus = use(LevelsContext);
  const ref = useRef(f);
  useLayoutEffect(() => {
    ref.current = f;
  });
  useEffect(() => {
    if (!bus) return;
    const k = "all";
    const fn = (l: Levels) => ref.current(l);
    if (!bus.has(k)) bus.set(k, new Set());
    bus.get(k)!.add(fn);
    return () => void bus.get(k)?.delete(fn);
  }, [bus]);
}

// ------------------------------------------------------------------ drag

/** Pointer drag on an element: `move` with the pointer's offset from where it went down, `end` on release. */
function drag(
  e: React.PointerEvent,
  move: (dx: number, dy: number, ev: PointerEvent) => void,
  end: () => void,
) {
  if (e.button !== 0) return;
  e.preventDefault();
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture(e.pointerId);
  const x0 = e.clientX;
  const y0 = e.clientY;
  const mv = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0, ev);
  const up = () => {
    el.removeEventListener("pointermove", mv);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    end();
  };
  el.addEventListener("pointermove", mv);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

// ------------------------------------------------------------------ knob

const pt = (a: number, r: number, c: number) => {
  const rad = (a * Math.PI) / 180;
  return `${(c + r * Math.sin(rad)).toFixed(2)} ${(c - r * Math.cos(rad)).toFixed(2)}`;
};
const arc = (a0: number, a1: number, r: number, c: number) =>
  `M${pt(a0, r, c)} A${r} ${r} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} ${a1 > a0 ? 1 : 0} ${pt(a1, r, c)}`;

/** RotaryKnob: a 270° arc; `bipolar` (pan) fills from the top toward the value, else from the start. Drag up or down
 * (Shift: fine), ↑ ↓ keys, double-click resets. `glass`: the strip's glass knob (look C), arc and pointer in `--kc`. */
export function Knob({
  value,
  min,
  max,
  label,
  bipolar,
  glass,
  size = 40,
  step = 1,
  reset,
  onDrag,
  onSet,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  bipolar?: boolean;
  glass?: boolean;
  size?: number;
  step?: number;
  reset: number;
  onDrag: (v: number) => void;
  onSet: (v: number) => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const v = live ?? value;
  const u = (v - min) / (max - min);
  const a = bipolar ? 135 * (u * 2 - 1) : -135 + 270 * u;
  const c = size / 2;
  const r = size * 0.38;
  const kc = glass ? "var(--kc)" : "var(--a1)";
  const clamp = (x: number) => Math.max(min, Math.min(max, Math.round(x / step) * step));
  const commit = (x: number) => {
    setLive(null);
    if (x !== value) onSet(x);
  };
  return (
    <svg
      className="mx-kn"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={v}
      onPointerDown={(e) => {
        const start = v;
        let now = v;
        drag(
          e,
          (_, dy, ev) => {
            now = clamp(start - (dy / (ev.shiftKey ? 600 : 150)) * (max - min));
            setLive(now);
            onDrag(now);
          },
          () => commit(now),
        );
      }}
      onDoubleClick={() => commit(reset)}
      onKeyDown={(e) => {
        const d =
          e.key === "ArrowUp" || e.key === "ArrowRight"
            ? 1
            : e.key === "ArrowDown" || e.key === "ArrowLeft"
              ? -1
              : 0;
        if (!d) return;
        e.preventDefault();
        commit(clamp(v + d * step * (e.shiftKey ? 10 : 1)));
      }}
    >
      <path
        d={arc(-135, 135, r, c)}
        fill="none"
        stroke="color-mix(in srgb,var(--t1) 12%,transparent)"
        strokeWidth={3}
        strokeLinecap="round"
      />
      {Math.abs(a - (bipolar ? 0 : -135)) > 0.5 && (
        <path
          className="va"
          d={arc(bipolar ? 0 : -135, a, r, c)}
          fill="none"
          stroke={kc}
          strokeWidth={3.5}
          strokeLinecap="round"
        />
      )}
      {glass ? (
        <>
          <circle cx={c} cy={c - r} r={1.2} fill="var(--t2)" />
          <circle cx={c} cy={c} r={size * 0.285} fill="url(#gl-rim)" />
          <circle
            cx={c}
            cy={c}
            r={size * 0.25}
            fill="url(#gl-body)"
            stroke="color-mix(in srgb,var(--shd) 40%,transparent)"
            strokeWidth={0.6}
          />
          <ellipse
            cx={c - size * 0.065}
            cy={c - size * 0.11}
            rx={size * 0.14}
            ry={size * 0.08}
            fill="url(#gl-spec)"
          />
        </>
      ) : (
        <>
          <circle
            cx={c}
            cy={c}
            r={size * 0.28}
            fill="var(--s3)"
            stroke="var(--ln)"
            strokeWidth={1}
          />
          <circle cx={c} cy={c} r={size * 0.28} fill="url(#mxdome)" />
        </>
      )}
      <line
        className="va"
        x1={c}
        y1={c}
        x2={pt(a, size * 0.205, c).split(" ")[0]}
        y2={pt(a, size * 0.205, c).split(" ")[1]}
        stroke={kc}
        strokeWidth={2}
        strokeLinecap="round"
      />
      {!glass && <circle cx={c} cy={c} r={1.6} fill="var(--a1)" />}
    </svg>
  );
}

/** The dome's shine, the glass knob's rim, body and shine, and the spectrum's gradient, once on the page. */
export const MixerDefs = () => (
  <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
    <defs>
      <radialGradient id="mxdome" cx="40%" cy="35%" r="70%">
        <stop offset="0" stopColor="#fff" stopOpacity=".28" />
        <stop offset="1" stopColor="#000" stopOpacity=".32" />
      </radialGradient>
      <radialGradient id="gl-body" cx="45%" cy="38%" r="70%">
        <stop offset="0" stopColor="#5b6470" />
        <stop offset=".7" stopColor="#262b31" />
        <stop offset="1" stopColor="#111418" />
      </radialGradient>
      <linearGradient id="gl-rim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#cfd5dc" />
        <stop offset="1" stopColor="#3a4048" />
      </linearGradient>
      <radialGradient id="gl-spec" cx="50%" cy="40%" r="60%">
        <stop offset="0" stopColor="#fff" stopOpacity=".75" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="mxspg" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stopColor="#0d9488" />
        <stop offset=".6" stopColor="#2dd4bf" />
        <stop offset=".9" stopColor="#38bdf8" />
        <stop offset="1" stopColor="#f59e0b" />
      </linearGradient>
    </defs>
  </svg>
);

// ------------------------------------------------------------------ fader and meter

/** The meter's zone colour at a height (LevelMeter, LED segments): green, amber from 62 %, red from 86 %. */
const zone = (h: number) => (h >= 86 ? "#f43f5e" : h >= 62 ? "#f59e0b" : "#22c55e");

/** LevelMeter: stereo LED segments with a peak hold and a clip light, fed by the frame loop. */
export function Meter({ id, wide }: { id: string; wide?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const hold = useRef([0, 0, 0, 0]); // held heights, and when held
  const clipAt = useRef(-Infinity);
  useLevels((l) => {
    const el = ref.current;
    if (!el) return;
    const v = id === "master" ? l.master : l.tracks[id];
    if (!v) return;
    const now = performance.now();
    el.querySelectorAll<HTMLElement>("i").forEach((ch, i) => {
      const h = Math.max(0, 100 - meterTop(v[i]) - 4) / 0.96;
      const b = ch.firstElementChild as HTMLElement;
      b.style.height = `${h}%`;
      b.style.backgroundSize = `auto, 100% ${h > 0 ? (100 / h) * 100 : 10000}%`;
      if (h >= hold.current[i] || now - hold.current[i + 2] > 1500) {
        hold.current[i] = h;
        hold.current[i + 2] = now;
      }
      const em = ch.lastElementChild as HTMLElement;
      em.style.bottom = `${hold.current[i]}%`;
      em.style.background = hold.current[i] > 2 ? zone(hold.current[i]) : "transparent";
    });
    if (Math.max(...v) >= 1) clipAt.current = now;
    el.querySelector(".mx-led")?.classList.toggle("on", now - clipAt.current < 2000);
  });
  return (
    <span ref={ref} className={`mx-mt${wide ? " w" : ""}`} aria-hidden>
      {[0, 1].map((i) => (
        <i key={i}>
          <b style={{ height: 0 }} />
          <em />
        </i>
      ))}
      <span className="mx-led" />
    </span>
  );
}

/** The fader with its dB scale and meter (ChannelStrip): drag the track or cap, double-click for 0 dB. */
export function Fader({
  db,
  meter,
  wide,
  auto,
  height,
  label,
  onDrag,
  onSet,
}: {
  db: number;
  meter: string;
  wide?: boolean;
  /** automated: the cap in a2 */
  auto?: boolean;
  height?: number;
  label: string;
  onDrag: (db: number) => void;
  onSet: (db: number) => void;
}) {
  const [live, setLive] = useState<number | null>(null);
  const v = live ?? db;
  const top = faderTop(v);
  const track = useRef<HTMLSpanElement>(null);
  const at = (y: number) => {
    const r = track.current!.getBoundingClientRect();
    return faderDb(((y - r.top) / r.height) * 100);
  };
  const commit = (x: number) => {
    setLive(null);
    if (x !== db) onSet(x);
  };
  return (
    <div
      className="mx-fd"
      style={
        height
          ? ({ "--fh": `${height}px` } as React.CSSProperties)
          : { height: "auto", alignSelf: "stretch" }
      }
    >
      <span className="mx-sc" aria-hidden>
        {SCALE_MARKS.map(([t, p]) => (
          <span key={t} className={t === "0" ? "u" : ""} style={{ top: `${p}%` }}>
            {t}
          </span>
        ))}
      </span>
      <span
        ref={track}
        className="mx-ft"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={-60}
        aria-valuemax={12}
        aria-valuenow={v}
        aria-valuetext={`${dbText(v)} dB`}
        style={{ "--u": "22%" } as React.CSSProperties}
        onPointerDown={(e) => {
          let now = at(e.clientY);
          setLive(now);
          onDrag(now);
          drag(
            e,
            (_, __, ev) => {
              now = at(ev.clientY);
              setLive(now);
              onDrag(now);
            },
            () => commit(now),
          );
        }}
        onDoubleClick={() => commit(0)}
        onKeyDown={(e) => {
          const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
          if (!d) return;
          e.preventDefault();
          commit(
            Math.max(-60, Math.min(12, Math.round((v + d * (e.shiftKey ? 0.1 : 1)) * 10) / 10)),
          );
        }}
      >
        <span className="un" />
        <span className="fl" style={{ top: `${top}%` }} />
        <span className={`mx-th${auto ? " au" : ""}`} style={{ top: `${top}%` }} />
      </span>
      <Meter id={meter} wide={wide} />
    </div>
  );
}

// ------------------------------------------------------------------ the strip

export type StripAct = {
  doc: MixDoc;
  sel: string[];
  /** the open popup: a strip's effect (a track's, group's, FX bus's or the master's: `track` its id) */
  popup: { track: string; fx: Effect | "reference" | "stretch" } | null;
  openPopup: (p: { track: string; fx: Effect | "reference" } | null, at?: DOMRect) => void;
  /** the strips whose lane is open (a track's, a bus's) */
  lanes: string[];
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
  select: (id: string) => void;
  toggleLane: (strip: string) => void;
  menu: (on: string) => Item[];
};

/** Each effect's fixed colour (its LED on the strip): the Inspector's effect colours, CSS vars in mixer.css. */
const FX_COLOUR: Record<Effect, string> = {
  eq: "var(--fx-eq)",
  compressor: "var(--fx-comp)",
  delay: "var(--fx-dly)",
  limiter: "var(--fx-lim)",
};

const rm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/** The strip screen's mini spectrum (ChannelStrip, look C): 14 bars from the strip's own small FFT, drawn on the
 * page's frame loop while playing; a flat dashed line when stopped, silent, muted or off, or with reduced motion. */
function Spectrum({ id, colours: [c1, c2] }: { id: string; colours: [string, string] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const flat = useRef(false);
  const grad = useRef<CanvasGradient | null>(null);
  const draw = (v: number[] | undefined) => {
    const cv = ref.current;
    const g = cv?.getContext?.("2d");
    if (!cv || !g) return;
    const still = !v || v.every((x) => x < 0.02);
    if (still && flat.current) return;
    flat.current = still;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(84 * dpr);
    if (cv.width !== w) {
      cv.width = w;
      cv.height = Math.round(20 * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, 84, 20);
    if (still) g.fillStyle = c1;
    else {
      if (!grad.current) {
        grad.current = g.createLinearGradient(0, 20, 0, 0);
        grad.current.addColorStop(0, c1);
        grad.current.addColorStop(0.7, c2);
        grad.current.addColorStop(1, "#f43f5e");
      }
      g.fillStyle = grad.current;
    }
    for (let i = 0; i < 14; i++) {
      const h = still ? 1.5 : Math.max(1.5, (v![i] ?? 0) * 20);
      g.beginPath();
      g.roundRect(0.8 + i * 6, 20 - h, 4.4, h, 1);
      g.fill();
    }
  };
  // a colour change redraws the line
  useLayoutEffect(() => {
    flat.current = false;
    grad.current = null;
    draw(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c1, c2]);
  useLevels((l) => draw(rm?.matches ? undefined : l.spectra[id]));
  return <canvas ref={ref} className="sp" width={84} height={20} aria-hidden />;
}

/** The S M A keycaps (an FX bus: M A). */
function Keys({
  s,
  name,
  a,
  op,
}: {
  s: Strip;
  name: string;
  a: StripAct;
  op: (set: object) => Op;
}) {
  const automated = !!s.automation && Object.keys(s.automation).length > 0;
  const lane = a.lanes.includes(s.id);
  const fx = "kind" in s && s.kind === "fx";
  return (
    <div className="mx-bt">
      {!fx && (
        <button
          type="button"
          className={`s${s.solo ? " on" : ""}`}
          aria-pressed={!!s.solo}
          aria-label={`Solo ${name}`}
          onClick={() => a.onSet([op({ solo: !s.solo })])}
        >
          S
        </button>
      )}
      <button
        type="button"
        className={`m${s.mute ? " on" : ""}`}
        aria-pressed={s.mute}
        aria-label={`Mute ${name}`}
        onClick={() => a.onSet([op({ mute: !s.mute })])}
      >
        M
      </button>
      <button
        type="button"
        className={`a${lane || automated ? " on" : ""}`}
        aria-pressed={lane}
        aria-label={`Automation ${name}`}
        onClick={() => a.toggleLane(s.id)}
      >
        A
      </button>
    </div>
  );
}

/** The send rows (BU1): an LED per FX bus, name and dB; two a row from 3 buses (dB on hover); a pre send's LED a
 * hollow ring. Click: the send on or off; right-click: the send's menu. */
function SendRows({ s, name, a }: { s: Strip; name: string; a: StripAct }) {
  const fx = a.doc.buses.filter((b) => b.kind === "fx");
  if (!fx.length) return null;
  return (
    <div className={`mx-fx bu-sd${fx.length > 2 ? " two" : ""}`}>
      {fx.map((b) => {
        const x = s.sends?.[b.id];
        const on = !!x?.on;
        return (
          <button
            key={b.id}
            type="button"
            className={on ? "on" : ""}
            style={{ "--fx": busColours(a.doc, b)[0] } as React.CSSProperties}
            title={x ? `${b.name} ${dbText(x.send_db)} dB${x.pre ? " · Pre" : ""}` : b.name}
            aria-pressed={on}
            aria-label={`${name} send to ${b.name}`}
            onClick={() =>
              a.onSet([
                {
                  op: "send",
                  from: s.id,
                  bus: b.id,
                  set: x ? { on: !x.on } : { ...NEW_SEND },
                },
              ])
            }
            onContextMenu={(e) => {
              e.stopPropagation();
              openMenu(e, { title: `${name} → ${b.name}`, items: a.menu(`send:${s.id}:${b.id}`) });
            }}
          >
            <i className={x?.pre ? "pre" : ""} />
            {b.name}
            <em>{x ? dbText(x.send_db) : ""}</em>
          </button>
        );
      })}
    </div>
  );
}

/** ChannelStrip (MX1, MX3, BU1; look C · Studio): a screen with the name and a live spectrum, LED rows for the
 * inserts and the sends, glass pan knob, its output (`→ Drums`), S M A keycaps, fader with a metal cap and an LED
 * segment meter, dB. A group's (BusStrip, group) has a GROUP tag and its colour's tint. */
export function Strip({
  s,
  colours,
  source,
  a,
}: {
  s: Strip;
  colours: [string, string];
  source: string;
  a: StripAct;
}) {
  const group = "kind" in s;
  const name = s.name;
  const op = (set: object): Op =>
    group ? { op: "bus", id: s.id, set } : ({ op: "track", id: s.id, set } as Op);
  const off = !!s.off;
  const dim = s.mute || off || (group ? !busAudible(a.doc, s as Bus) : !audible(a.doc, s as Track));
  const out = s.out ? a.doc.buses.find((b) => b.id === s.out) : undefined;
  const pan = s.pan ?? 0;
  const keyName = s.compressor?.key ? stripOf(a.doc, s.compressor.key)?.name : undefined;
  return (
    <div
      className={`mx-st${group ? " bu-grp" : ""}${a.sel.includes(s.id) ? " sel" : ""}${dim ? " dimd" : ""}${s.mute ? " mute" : ""}${off ? " is-off" : ""}`}
      style={{ "--c1": colours[0], "--c2": colours[1] } as React.CSSProperties}
      role="group"
      aria-label={`${name}, ${source}`}
      onPointerDown={() => a.select(s.id)}
      onContextMenu={(e) => openMenu(e, { title: name, items: a.menu(s.id) })}
    >
      <span className="mx-scr" title={`${name} · ${source}`}>
        {group && <span className="bu-k">GROUP</span>}
        <span className="nm">{name}</span>
        <Spectrum id={s.id} colours={colours} />
      </span>
      <div className="mx-fx">
        {CHIPS.map(([fx, label]) => {
          const v = s[fx];
          const open = a.popup?.track === s.id && a.popup.fx === fx;
          return (
            <button
              key={fx}
              type="button"
              className={`${v?.on ? "on" : ""}${open ? " hot" : ""}`}
              style={{ "--fx": FX_COLOUR[fx] } as React.CSSProperties}
              aria-expanded={open}
              aria-label={`${label}${v ? (v.on ? "" : " bypassed") : " off"}`}
              onClick={(e) =>
                a.openPopup(
                  open ? null : { track: s.id, fx },
                  e.currentTarget.getBoundingClientRect(),
                )
              }
              onContextMenu={(e) => {
                e.stopPropagation();
                openMenu(e, { title: `${name} · ${label}`, items: a.menu(`chip:${s.id}:${fx}`) });
              }}
              title={fx === "compressor" && keyName ? `Comp ← ${keyName}` : undefined}
            >
              <i />
              {label}
              <em>{fx === "compressor" && keyName ? keyName : chipValue(s, fx)}</em>
            </button>
          );
        }).flatMap((b, i) =>
          // a keyed compressor (XR10): its ducking under its LED row
          CHIPS[i][0] === "compressor" && keyName && s.compressor?.on
            ? [b, <KeyGr key="sc-gr" track={s.id} />]
            : [b],
        )}
      </div>
      <SendRows s={s} name={name} a={a} />
      <Knob
        value={pan}
        min={-100}
        max={100}
        bipolar
        glass
        reset={0}
        label={`${name} pan`}
        onDrag={(v) => a.onDrag([op({ pan: v })])}
        onSet={(v) => a.onSet([op({ pan: v })])}
      />
      {a.doc.buses.some((b) => b.kind === "group") && (
        <span
          className={`bu-out${out ? "" : " nil"}`}
          style={out ? ({ "--bc": busColours(a.doc, out)[0] } as React.CSSProperties) : undefined}
        >
          {out ? `→ ${out.name}` : ""}
        </span>
      )}
      <span className="mx-kv">{panText(pan)}</span>
      <Keys s={s} name={name} a={a} op={op} />
      <Fader
        db={s.gain_db}
        meter={s.id}
        height={100}
        auto={!!s.automation?.volume}
        label={`${name} volume`}
        onDrag={(v) => a.onDrag([op({ gain_db: v })])}
        onSet={(v) => a.onSet([op({ gain_db: v })])}
      />
      <Db v={s.gain_db} id={s.id} />
    </div>
  );
}

/** BusStrip, FX (BU1): `FX n` and its name, the effect LED (`Rev Hall`, `Dly 1/4`, `Cho 0.8`: selects it) and EQ,
 * its sources (`4 in`), M and A, fader and meter. */
export function FxStrip({ b, a }: { b: Bus; a: StripAct }) {
  const colours = busColours(a.doc, b);
  const [k, v] = fxLed(b.effect);
  const open = a.popup?.track === b.id && a.popup.fx === "eq";
  const op = (set: object): Op => ({ op: "bus", id: b.id, set });
  return (
    <div
      className={`mx-st bu-aux${a.sel.includes(b.id) ? " sel" : ""}${b.mute || b.off ? " dimd" : ""}${b.mute ? " mute" : ""}${b.off ? " is-off" : ""}`}
      style={{ "--c1": colours[0], "--c2": colours[1] } as React.CSSProperties}
      role="group"
      aria-label={`${b.name}, ${busTag(a.doc, b)}`}
      onPointerDown={() => a.select(b.id)}
      onContextMenu={(e) => openMenu(e, { title: b.name, items: a.menu(b.id) })}
    >
      <span className="mx-scr">
        <span className="bu-k">{busTag(a.doc, b)}</span>
        <span className="nm">{b.name}</span>
        <Spectrum id={b.id} colours={colours} />
      </span>
      <div className="mx-fx bu-eff">
        <button
          type="button"
          className={b.off ? "" : "on"}
          style={{ "--fx": colours[0] } as React.CSSProperties}
          aria-label={`${b.name} effect`}
          onClick={() => a.select(b.id)}
        >
          <i />
          {k}
          <em>{v}</em>
        </button>
        <button
          type="button"
          className={`${b.eq?.on ? "on" : ""}${open ? " hot" : ""}`}
          style={{ "--fx": FX_COLOUR.eq } as React.CSSProperties}
          aria-expanded={open}
          aria-label={`EQ${b.eq ? (b.eq.on ? "" : " bypassed") : " off"}`}
          onClick={(e) =>
            a.openPopup(
              open ? null : { track: b.id, fx: "eq" },
              e.currentTarget.getBoundingClientRect(),
            )
          }
          onContextMenu={(e) => {
            e.stopPropagation();
            openMenu(e, { title: `${b.name} · EQ`, items: a.menu(`chip:${b.id}:eq`) });
          }}
        >
          <i />
          EQ
          <em />
        </button>
      </div>
      <span className="bu-kn" />
      <span className="mx-kv">{sourcesOf(a.doc, b.id).length} in</span>
      <Keys s={b} name={b.name} a={a} op={op} />
      <Fader
        db={b.gain_db}
        meter={b.id}
        height={100}
        auto={!!b.automation?.volume}
        label={`${b.name} volume`}
        onDrag={(v) => a.onDrag([op({ gain_db: v })])}
        onSet={(v) => a.onSet([op({ gain_db: v })])}
      />
      <Db v={b.gain_db} id={b.id} />
    </div>
  );
}
/** The dB under a fader: "0.0" in a1; rose once the meter clipped (the last 2 s). */
function Db({ v, id }: { v: number; id: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const at = useRef(-Infinity);
  useLevels((l) => {
    const p = id === "master" ? l.master : l.tracks[id];
    if (p && Math.max(...p) >= 1) at.current = performance.now();
    ref.current?.classList.toggle("bad", performance.now() - at.current < 2000);
  });
  return (
    <span ref={ref} className={`mx-db${v === 0 ? " u" : ""}`}>
      {dbText(v)}
    </span>
  );
}

// ------------------------------------------------------------------ master

/** MasterStrip (MX1): fader and wide meter; LUFS, A/B, spectrum, true peak, limiter, Reference, target. */
export function MasterStrip({
  doc,
  ab,
  setAB,
  a,
  targetMenu,
}: {
  doc: MixDoc;
  ab: "mix" | "master";
  setAB: (ab: "mix" | "master") => void;
  a: StripAct;
  targetMenu: () => Item[];
}) {
  const m = doc.master;
  const lufs = useRef<HTMLElement>(null);
  const tp = useRef<HTMLElement>(null);
  const spec = useRef<SVGSVGElement>(null);
  useLevels((l) => {
    if (lufs.current)
      lufs.current.textContent = l.lufs == null ? "—" : dbText(Math.round(l.lufs * 10) / 10);
    if (tp.current)
      tp.current.textContent = Number.isFinite(l.tp) ? dbText(Math.round(l.tp * 10) / 10) : "—";
    spec.current?.querySelectorAll("rect").forEach((r, i) => {
      const h = Math.max(1, (l.spectrum[i] ?? 0) * 44);
      r.setAttribute("y", String(44 - h));
      r.setAttribute("height", String(h));
    });
  });
  const refOpen = a.popup?.track === "master" && a.popup.fx === "reference";
  const eqOpen = a.popup?.track === "master" && a.popup.fx === "eq";
  return (
    <div
      className="mx-ms"
      role="group"
      aria-label="Master"
      onContextMenu={(e) => openMenu(e, { title: "Master", items: a.menu("master") })}
    >
      <span className="mx-scr">
        <span className="nm">Master</span>
      </span>
      <div className="mx-mb">
        <Fader
          db={m.gain_db}
          meter="master"
          wide
          label="Master volume"
          onDrag={(v) => a.onDrag([{ op: "master", set: { gain_db: v } }])}
          onSet={(v) => a.onSet([{ op: "master", set: { gain_db: v } }])}
        />
        <div className="mx-mc">
          <span className="mx-lufs" title="Integrated loudness">
            <b ref={lufs}>—</b>
            <small>LUFS</small>
          </span>
          <div className="mx-ab" role="radiogroup" aria-label="Compare">
            <button
              type="button"
              role="radio"
              aria-checked={ab === "mix"}
              className={`a${ab === "mix" ? " on" : ""}`}
              onClick={() => setAB("mix")}
            >
              A Mix
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={ab === "master"}
              className={`b${ab === "master" ? " on" : ""}`}
              onClick={() => setAB("master")}
            >
              B Master
            </button>
          </div>
          <div className="mx-spc" aria-hidden>
            <svg
              ref={spec}
              width="100%"
              height="44"
              viewBox="0 0 110 44"
              preserveAspectRatio="none"
            >
              {Array.from({ length: 19 }, (_, i) => (
                <rect
                  key={i}
                  x={i * 5.8}
                  y={43}
                  width={3.6}
                  height={1}
                  rx={1.5}
                  fill="url(#mxspg)"
                />
              ))}
            </svg>
          </div>
          <span className="mx-kv2">
            <span>TP</span>
            <b ref={tp}>—</b>
          </span>
          <span className="mx-kv2">
            <button
              type="button"
              className={`mx-eqk${eqOpen ? " hot" : ""}`}
              aria-expanded={eqOpen}
              onClick={(e) =>
                a.openPopup(
                  eqOpen ? null : { track: "master", fx: "eq" },
                  e.currentTarget.getBoundingClientRect(),
                )
              }
            >
              EQ
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={!!m.eq?.on}
              aria-label="Master EQ"
              className={`mx-tgl sm${m.eq?.on ? "" : " off"}`}
              onClick={() => a.onSet([{ op: "eq", track: "master", set: { on: !m.eq?.on } }])}
            />
          </span>
          <span className="mx-kv2">
            <span>Limiter</span>
            <button
              type="button"
              role="switch"
              aria-checked={!!m.limiter?.on}
              aria-label="Master limiter"
              className={`mx-tgl sm${m.limiter?.on ? "" : " off"}`}
              onClick={() =>
                a.onSet([
                  {
                    op: "master",
                    set: { limiter: { ...(m.limiter ?? DEFAULTS.limiter), on: !m.limiter?.on } },
                  },
                ])
              }
            />
          </span>
          <button
            type="button"
            className={`c sm st${m.reference ? " on" : ""}`}
            aria-expanded={refOpen}
            onClick={(e) =>
              a.openPopup(
                refOpen ? null : { track: "master", fx: "reference" },
                e.currentTarget.getBoundingClientRect(),
              )
            }
          >
            Reference ▾
          </button>
          <button
            type="button"
            className="c sm st"
            aria-label="Loudness target"
            onClick={(e) => openMenu(e, { title: "Target", items: targetMenu() })}
          >
            {m.lufs == null ? "As mixed" : dbText(m.lufs)} ▾
          </button>
        </div>
      </div>
      <Db v={m.gain_db} id="master" />
    </div>
  );
}

// ------------------------------------------------------------------ effect popups (MX4)

/** A popup's Reset (`mx-rst`): a quiet icon before its switch, greyed when already at defaults. */
export function ResetBtn({
  name,
  ops,
  onSet,
}: {
  name: string;
  ops: Op[] | null;
  onSet: (ops: Op[]) => void;
}) {
  return (
    <button
      type="button"
      className="mx-rst"
      title="Reset"
      aria-label={`Reset ${name}`}
      disabled={!ops}
      onClick={() => ops && onSet(ops)}
    >
      <RotateCcw size={14} aria-hidden />
    </button>
  );
}

/** A knob with its caps label over it and its value under it (`mx-kc`). */
export function KnobCell({
  label,
  text,
  dim,
  ...k
}: { label: string; text: string; dim?: boolean } & Omit<
  React.ComponentProps<typeof Knob>,
  "label" | "size"
>) {
  return (
    <span className={`mx-kc${dim ? " pq-dim" : ""}`}>
      <small>{label}</small>
      <Knob {...k} label={label} size={44} />
      <b>{text}</b>
    </span>
  );
}

/** A keyed compressor's ducking on its strip (`sc-gr`, XR10): the reduction from the right, live. */
function KeyGr({ track }: { track: string }) {
  const bar = useRef<HTMLElement>(null);
  useLevels((l) => {
    const r = Math.min(0, l.gr[track]?.compressor ?? 0);
    if (bar.current) bar.current.style.width = `${Math.min(100, (-r / 24) * 100)}%`;
  });
  return (
    <span className="sc-gr" aria-hidden>
      <b ref={bar} style={{ width: 0 }} />
    </span>
  );
}

/** The gain reduction bar (`mx-gr`), live. */
function Gr({ track, kind }: { track: string; kind: "compressor" | "limiter" }) {
  const bar = useRef<HTMLElement>(null);
  const txt = useRef<HTMLElement>(null);
  useLevels((l) => {
    const r = Math.min(0, l.gr[track]?.[kind] ?? 0);
    if (bar.current) bar.current.style.width = `${Math.min(100, (-r / 24) * 100)}%`;
    if (txt.current) txt.current.textContent = `${dbText(Math.round(r * 10) / 10)} dB`;
  });
  return (
    <span className="mx-gr">
      GR
      <i>
        <b ref={bar} style={{ width: 0 }} />
      </i>
      <span ref={txt}>0.0 dB</span>
    </span>
  );
}

/** A band type's glyph (BU6 tiles, the type chip). */
export const Glyph = ({ t }: { t: BandType }) => (
  <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden>
    <path
      d={BAND_GLYPH[t]}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Each band type's glyph as a menu icon (the shared menu takes a Lucide-shaped icon). */
export const BAND_ICONS = Object.fromEntries(
  BAND_TYPES.map(([t]) => {
    const I = ({ size = 16 }: { size?: number }) => (
      <svg width={size} height={(size * 3) / 4} viewBox="0 0 16 12" aria-hidden>
        <path
          d={BAND_GLYPH[t]}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
    return [t, I as unknown as LucideIcon];
  }),
) as Record<BandType, LucideIcon>;

const GRID: [number, number][] = [
  [50, 0.45],
  [100, 0.9],
  [200, 0.45],
  [500, 0.45],
  [1000, 0.9],
  [2000, 0.45],
  [5000, 0.45],
  [10000, 0.9],
];
const XS = Array.from({ length: 161 }, (_, i) => (i * EQ_W) / 160);
const hzAt = (x: number) => 20 * 10 ** ((x / EQ_W) * 3);
const yIn = (y: number) => Math.max(1, Math.min(EQ_H - 1, y));

/** ParametricEQ (BU6, MixerBoard MX4): the curve over 20 Hz–20 kHz and ±18 dB with 8 numbered dots in their band
 * colours (off: hollow), the selected band's area tinted; 8 band tiles; the selected band's number, type (the shared
 * menu), a cut's slope (12 | 48 dB/oct), switch, Freq, Gain (greyed for cuts and notch) and Q. A dot drags ↕ dB ↔ Hz
 * (an off band turns on; a cut or notch ↕ Q; ⌥ ↕ Q on any band, a tag says "Q 1.2" while it moves), the wheel sets
 * Q, double-click resets the band; arrows (Shift: more) move a focused dot, Tab the next band. Live while
 * dragged, one edit when let go. The same popup on a track, group, FX bus's return and the master. */
export function ParametricEQ({
  e,
  owner,
  name,
  tag,
  onDrag,
  onSet,
  menu,
}: {
  e: EQ | undefined;
  owner: string;
  name: string;
  tag?: string;
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
  menu: (on: string) => Item[];
}) {
  const eq = e ?? DEFAULTS.eq;
  const [sel, setSel] = useState(() => Math.max(0, eq.bands.findIndex(bandActive)));
  const b = eq.bands[sel];
  const svg = useRef<SVGSVGElement>(null);
  // a Q drag under way (BU6b): its band, ⌥ or not, the Q it is at
  const [qTag, setQTag] = useState<{ i: number; alt: boolean; q: number } | null>(null);
  const band = (i: number, set: Partial<EQBand>): Op[] => [
    { op: "eq", track: owner, band: i + 1, band_set: set },
  ];
  const on = !!e?.on;
  const reset = resetOp({ eq: e }, "eq", owner);
  // the wheel on a dot sets its Q (a listener of our own: React's wheel is passive)
  const wheel = useRef<(ev: WheelEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    wheel.current = (ev) => {
      const i = Number((ev.target as Element).closest("[data-band]")?.getAttribute("data-band"));
      if (!Number.isInteger(i) || !(ev.target as Element).closest("[data-band]")) return;
      ev.preventDefault();
      setSel(i);
      onSet(band(i, { q: bandWheel(eq.bands[i], ev.deltaY).q }));
    };
  });
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const f = (ev: WheelEvent) => wheel.current(ev);
    el.addEventListener("wheel", f, { passive: false });
    return () => el.removeEventListener("wheel", f);
  }, []);
  const active = on ? eq.bands.filter((x) => x.on) : [];
  const curve = XS.map((x) => {
    const hz = hzAt(x);
    return `${x.toFixed(1)},${yIn(eqY(active.reduce((s, x2) => s + bandDb(x2, hz), 0))).toFixed(1)}`;
  }).join(" ");
  const area =
    on && b.on
      ? `0,70 ${XS.map((x) => `${x.toFixed(1)},${yIn(eqY(bandDb(b, hzAt(x)))).toFixed(1)}`).join(" ")} ${EQ_W},70`
      : null;
  const kind = BAND_TYPES.find((x) => x[0] === b.type)![1];
  const gain = hasGain(b.type);
  return (
    <>
      <div className="hd">
        <b>EQ</b>
        <span className="zdim">{name}</span>
        {tag && (
          <span className="bu-tag" style={{ marginLeft: 0 }}>
            {tag}
          </span>
        )}
        <span className="grow" />
        <ResetBtn name="EQ" ops={reset && [reset]} onSet={onSet} />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="EQ on"
          className={`mx-tgl${on ? "" : " off"}`}
          onClick={() => onSet([{ op: "eq", track: owner, set: { on: !on } }])}
        />
      </div>
      <div className="mx-eq pq-eq">
        <svg ref={svg} width="100%" height={EQ_H} viewBox={`0 0 ${EQ_W} ${EQ_H}`}>
          {GRID.map(([hz, o]) => (
            <line
              key={hz}
              x1={eqX(hz)}
              x2={eqX(hz)}
              y1={0}
              y2={EQ_H}
              stroke="var(--s4)"
              strokeOpacity={o}
            />
          ))}
          <line x1={0} x2={EQ_W} y1={70} y2={70} stroke="var(--s4)" />
          {[30, 110].map((y) => (
            <line key={y} x1={0} x2={EQ_W} y1={y} y2={y} stroke="var(--s4)" strokeDasharray="2 4" />
          ))}
          {(
            [
              [100, "100"],
              [1000, "1k"],
              [10000, "10k"],
            ] as const
          ).map(([hz, t]) => (
            <text key={t} x={eqX(hz) + 3} y={136} className="pq-t">
              {t}
            </text>
          ))}
          <text x={3} y={27} className="pq-t">
            +12
          </text>
          <text x={3} y={120} className="pq-t">
            −12
          </text>
          {area && <polygon points={area} fill={BAND_COLOURS[sel]} fillOpacity={0.3} />}
          <polyline
            points={curve}
            fill="none"
            stroke="var(--a1)"
            strokeWidth={2.5}
            opacity={on ? 1 : 0.4}
            style={{ filter: "drop-shadow(0 0 4px color-mix(in srgb,var(--a1) 60%,transparent))" }}
          />
          {eq.bands.map((x, i) => {
            const cx = eqX(x.hz);
            const cy = yIn(eqY(hasGain(x.type) ? x.db : 0));
            const c = BAND_COLOURS[i];
            return (
              <g
                key={i}
                data-band={i}
                role="slider"
                tabIndex={0}
                aria-label={`Band ${i + 1}`}
                aria-valuemin={-18}
                aria-valuemax={18}
                aria-valuenow={x.db}
                aria-valuetext={bandText(x, i)}
                onFocus={() => setSel(i)}
                onPointerDown={(ev) => {
                  setSel(i);
                  const r = svg.current!.getBoundingClientRect();
                  let now: EQBand | null = null;
                  drag(
                    ev,
                    (dx, dy, pe) => {
                      const n: EQBand = {
                        ...bandDrag(x, (dx * EQ_W) / r.width, (dy * EQ_H) / r.height, pe.altKey),
                        on: true,
                      };
                      now = n;
                      onDrag(band(i, n));
                      setQTag(dragsQ(x, pe.altKey) ? { i, alt: pe.altKey, q: n.q } : null);
                    },
                    () => {
                      setQTag(null);
                      const n = now as EQBand | null;
                      if (n && (n.hz !== x.hz || n.db !== x.db || n.q !== x.q || !x.on))
                        onSet(
                          band(i, { hz: n.hz, db: n.db, ...(n.q !== x.q && { q: n.q }), on: true }),
                        );
                    },
                  );
                }}
                onDoubleClick={() =>
                  onSet(
                    band(i, { ...NEW_BANDS[i], on: x.on, ...(x.slope === 48 && { slope: 12 }) }),
                  )
                }
                onKeyDown={(ev) => {
                  const v = bandKey(x, ev.key, ev.shiftKey);
                  if (!v) return;
                  ev.preventDefault();
                  if (v.db !== x.db || v.hz !== x.hz) onSet(band(i, { hz: v.hz, db: v.db }));
                }}
              >
                <circle cx={cx} cy={cy} r={12} fill="transparent" />
                {i === sel && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={11.5}
                    fill="none"
                    stroke="var(--t1)"
                    strokeWidth={1.5}
                  />
                )}
                {x.on ? (
                  <circle cx={cx} cy={cy} r={7.5} fill={c} stroke="#fff" strokeWidth={1.2} />
                ) : (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={7}
                    fill="var(--in)"
                    stroke={c}
                    strokeOpacity={0.6}
                    strokeWidth={1.5}
                  />
                )}
                <text x={cx} y={cy + 3} className={`pq-n${x.on ? "" : " off"}`}>
                  {i + 1}
                </text>
              </g>
            );
          })}
          {qTag &&
            (() => {
              // ↕ beside the dot, the Q in an a1 tag above it
              const x = eq.bands[qTag.i];
              const cx = eqX(x.hz);
              const cy = yIn(eqY(hasGain(x.type) ? x.db : 0));
              const t = `${qTag.alt ? "⌥ " : ""}Q ${qText(qTag.q)}`;
              const w = t.length * 6.2 + 8;
              const ax = cx + 17;
              return (
                <g pointerEvents="none" aria-hidden>
                  <path
                    d={`M${ax} ${cy - 11}v22M${ax - 3.5} ${cy - 7.5}l3.5-3.5 3.5 3.5M${ax - 3.5} ${cy + 7.5}l3.5 3.5 3.5-3.5`}
                    fill="none"
                    stroke="var(--t1)"
                    strokeWidth={1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <rect x={cx - w / 2} y={cy - 34} width={w} height={16} rx={5} fill="var(--a1)" />
                  <text x={cx} y={cy - 22.5} className="pq-tg">
                    {t}
                  </text>
                </g>
              );
            })()}
        </svg>
      </div>
      <div className="pq-bs" role="tablist" aria-label="Bands">
        {eq.bands.map((x, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === sel}
            className={`pq-b${i === sel ? " sel" : ""}${x.on ? "" : " off"}`}
            style={{ "--bc": BAND_COLOURS[i] } as React.CSSProperties}
            onClick={() => setSel(i)}
          >
            <b>{i + 1}</b>
            <Glyph t={x.type} />
          </button>
        ))}
      </div>
      <div className="pq-sel" style={{ "--bc": BAND_COLOURS[sel] } as React.CSSProperties}>
        <span className="pq-num">{sel + 1}</span>
        <button
          type="button"
          className="c sm pq-type"
          aria-haspopup="menu"
          onClick={(ev) =>
            openMenu(ev, { title: `Band ${sel + 1}`, items: menu(`chip:${owner}:eq:${sel + 1}`) })
          }
        >
          <Glyph t={b.type} />
          {kind} ▾
        </button>
        {isCut(b.type) && (
          <span className="pq-sl" role="radiogroup" aria-label="Slope" title="dB/oct">
            {([12, 48] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={slopeOf(b) === v}
                onClick={() => slopeOf(b) !== v && onSet(band(sel, { slope: v }))}
              >
                {v}
              </button>
            ))}
          </span>
        )}
        <span className="grow" />
        <button
          type="button"
          role="switch"
          aria-checked={b.on}
          aria-label={`Band ${sel + 1} on`}
          className={`mx-tgl sm${b.on ? "" : " off"}`}
          onClick={() => onSet(band(sel, { on: !b.on }))}
        />
      </div>
      <div className="mx-kr">
        <KnobCell
          label="Freq"
          text={hzText(b.hz)}
          value={Math.log10(b.hz)}
          min={Math.log10(20)}
          max={Math.log10(20000)}
          step={0.001}
          reset={Math.log10(NEW_BANDS[sel].hz)}
          onDrag={(v) => onDrag(band(sel, { hz: bandSnap({ ...b, hz: 10 ** v }).hz }))}
          onSet={(v) => onSet(band(sel, { hz: bandSnap({ ...b, hz: 10 ** v }).hz }))}
        />
        <KnobCell
          label="Gain"
          dim={!gain}
          text={gain ? `${dbText(b.db, true)} dB` : "—"}
          value={b.db}
          min={-18}
          max={18}
          step={0.5}
          bipolar
          reset={0}
          onDrag={(v) => gain && onDrag(band(sel, { db: v }))}
          onSet={(v) => gain && onSet(band(sel, { db: v }))}
        />
        <KnobCell
          label="Q"
          text={qText(b.q)}
          value={Math.log10(b.q)}
          min={-1}
          max={Math.log10(18)}
          step={0.001}
          reset={Math.log10(NEW_BANDS[sel].q)}
          onDrag={(v) => onDrag(band(sel, { q: bandSnap({ ...b, q: 10 ** v }).q }))}
          onSet={(v) => onSet(band(sel, { q: bandSnap({ ...b, q: 10 ** v }).q }))}
        />
      </div>
    </>
  );
}

/** One effect's popup (MX4): its switch, knobs and choices; every change is the effect's op. `s` holds the strip's
 * effects (a track's or group's; an FX bus's and the master's only their EQ), `owner` its id for the op. */
export function EffectPopup({
  s,
  owner,
  name,
  tag,
  fx,
  doc,
  onDrag,
  onSet,
  menu,
}: {
  s: Partial<Pick<Strip, Effect>>;
  owner: string;
  name: string;
  tag?: string;
  fx: Effect;
  doc: MixDoc;
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
  menu: (on: string) => Item[];
}) {
  if (fx === "eq")
    return (
      <ParametricEQ
        e={s.eq}
        owner={owner}
        name={name}
        tag={tag}
        onDrag={onDrag}
        onSet={onSet}
        menu={menu}
      />
    );
  const op = (set: Record<string, unknown> | null) => [{ op: fx, track: owner, set } as Op];
  const k = (field: string) => ({
    onDrag: (v: number) => onDrag(op({ [field]: v })),
    onSet: (v: number) => onSet(op({ [field]: v })),
  });
  const v = (s[fx] ?? DEFAULTS[fx]) as unknown as Record<string, never>;
  const label = { compressor: "Comp", delay: "Delay", limiter: "Limiter" }[fx];
  const on = !!s[fx]?.on;
  const reset = resetOp(s, fx, owner);
  return (
    <>
      <div className="hd">
        <b>{label}</b>
        <span className="zdim">{name}</span>
        {tag && (
          <span className="bu-tag" style={{ marginLeft: 0 }}>
            {tag}
          </span>
        )}
        <span className="grow" />
        <ResetBtn name={label} ops={reset && [reset]} onSet={onSet} />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${label} on`}
          className={`mx-tgl${on ? "" : " off"}`}
          onClick={() => onSet(op({ on: !on }))}
        />
      </div>
      {fx === "compressor" && (
        <>
          <div className="mx-kr">
            <KnobCell
              label="Thresh"
              text={`${dbText(v.threshold_db)} dB`}
              value={v.threshold_db}
              min={-60}
              max={0}
              reset={-18}
              {...k("threshold_db")}
            />
            <KnobCell
              label="Ratio"
              text={`${v.ratio}:1`}
              value={v.ratio}
              min={1}
              max={20}
              step={0.5}
              reset={3}
              {...k("ratio")}
            />
            <KnobCell
              label="Makeup"
              text={`${dbText(v.makeup_db, true)} dB`}
              value={v.makeup_db}
              min={0}
              max={24}
              step={0.5}
              reset={0}
              {...k("makeup_db")}
            />
          </div>
          {owner !== "master" && (
            <div className="sc-key">
              <small>Key</small>
              <span className="grow" />
              {(() => {
                const key = s.compressor?.key;
                const kn = key ? stripOf(doc, key)?.name : undefined;
                return (
                  <button
                    type="button"
                    className={`c sm${kn ? " on" : ""}`}
                    aria-haspopup="menu"
                    aria-label={`Key: ${kn ?? "Itself"}`}
                    onClick={(e) => {
                      const k = menu(`chip:${owner}:compressor`).find(
                        (i) => i && i !== "-" && i.id === "chip.key.menu",
                      );
                      if (k && k !== "-") openMenu(e, { title: "Key", items: k.items ?? [] });
                    }}
                  >
                    {kn ?? "Itself"} ▾
                  </button>
                );
              })()}
            </div>
          )}
          <Gr track={owner} kind="compressor" />
          <div className="row">
            {Object.entries(COMP_PRESETS).map(([n, p]) => (
              <button
                key={n}
                type="button"
                className="c sm"
                aria-pressed={
                  v.threshold_db === p.threshold_db &&
                  v.ratio === p.ratio &&
                  v.makeup_db === p.makeup_db
                }
                onClick={() => onSet(op({ on: true, ...p }))}
              >
                {n}
              </button>
            ))}
          </div>
        </>
      )}
      {fx === "delay" && <DelayBody v={v} doc={doc} op={op} k={k} onSet={onSet} />}
      {fx === "limiter" && (
        <>
          <div className="mx-kr">
            <KnobCell
              label="Ceiling"
              text={`${dbText(v.ceiling_db)} dB`}
              value={v.ceiling_db}
              min={-12}
              max={0}
              step={0.1}
              reset={-1}
              {...k("ceiling_db")}
            />
            <KnobCell
              label="Release"
              text={`${v.release_ms} ms`}
              value={v.release_ms}
              min={1}
              max={1000}
              reset={50}
              {...k("release_ms")}
            />
          </div>
          <Gr track={owner} kind="limiter" />
        </>
      )}
    </>
  );
}
function DelayBody({
  v,
  doc,
  op,
  k,
  onSet,
}: {
  v: Record<string, never>;
  doc: MixDoc;
  op: (s: Record<string, unknown>) => Op[];
  k: (f: string) => { onDrag: (v: number) => void; onSet: (v: number) => void };
  onSet: (ops: Op[]) => void;
}) {
  const sync = !!v.note;
  const bpm = doc.bpm ?? 120;
  const ni = NOTES.indexOf(v.note);
  return (
    <>
      <div className="seg w-full" role="radiogroup" aria-label="Time">
        <button
          type="button"
          role="radio"
          aria-checked={!sync}
          className="flex-1"
          onClick={() => sync && onSet(op({ time_ms: Math.round((60000 / bpm) * 0.5) }))}
        >
          ms
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={sync}
          className="flex-1"
          onClick={() => !sync && onSet(op({ note: "1/8" }))}
        >
          Sync
        </button>
      </div>
      <div className="mx-kr">
        {sync ? (
          <KnobCell
            label="Time"
            text={v.note}
            value={ni}
            min={0}
            max={NOTES.length - 1}
            reset={1}
            onDrag={() => undefined}
            onSet={(i) => onSet(op({ note: NOTES[i] }))}
          />
        ) : (
          <KnobCell
            label="Time"
            text={`${v.time_ms} ms`}
            value={v.time_ms}
            min={1}
            max={2000}
            reset={250}
            {...k("time_ms")}
          />
        )}
        <KnobCell
          label="Feedback"
          text={`${v.feedback}%`}
          value={v.feedback}
          min={0}
          max={95}
          reset={35}
          {...k("feedback")}
        />
        <KnobCell
          label="Mix"
          text={`${v.mix}%`}
          value={v.mix}
          min={0}
          max={100}
          reset={20}
          {...k("mix")}
        />
      </div>
      {sync && (
        <div className="row">
          {NOTES.map((n) => (
            <button
              key={n}
              type="button"
              className="c sm"
              aria-pressed={v.note === n}
              onClick={() => onSet(op({ note: n }))}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="mx-kv2">
        <span>Ping-pong</span>
        <button
          type="button"
          role="switch"
          aria-checked={!!v.ping_pong}
          aria-label="Ping-pong"
          className={`mx-tgl${v.ping_pong ? "" : " off"}`}
          onClick={() => onSet(op({ ping_pong: !v.ping_pong }))}
        />
      </div>
      <label className="mx-kv2">
        <span>Tempo</span>
        <span>
          <input
            className="mx-bpm"
            type="number"
            min={20}
            max={300}
            defaultValue={bpm}
            key={bpm}
            aria-label="Tempo"
            onBlur={(e) => {
              const n = Math.round(Number(e.target.value));
              if (n >= 20 && n <= 300 && n !== bpm) onSet([{ op: "mix", set: { bpm: n } }]);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />{" "}
          <b>BPM</b>
        </span>
      </label>
    </>
  );
}

/** The master's Reference popup (MX4): Take | Upload, the picked take, Amount, Match, and Hear (the reference in place
 * of the mix: the A/B against it). */
export function ReferencePopup({
  doc,
  title,
  hear,
  setHear,
  pick,
  onDrag,
  onSet,
}: {
  doc: MixDoc;
  title?: string;
  hear: boolean;
  setHear: (on: boolean) => void;
  pick: (upload: boolean) => void;
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
}) {
  const r = doc.master.reference;
  const set = (s: Record<string, unknown>) => [{ op: "master", set: { reference: s } } as Op];
  return (
    <>
      <div className="hd">
        <b>Reference</b>
        <span className="zdim">Master</span>
        <span className="grow" />
        <ResetBtn
          name="Reference"
          ops={r && r.strength !== 70 ? set({ strength: 70 }) : null}
          onSet={onSet}
        />
        {r && (
          <button
            type="button"
            role="switch"
            aria-checked={r.match}
            aria-label="Match"
            className={`mx-tgl${r.match ? "" : " off"}`}
            onClick={() => onSet(set({ match: !r.match }))}
          />
        )}
      </div>
      <div className="seg w-full">
        <button type="button" className="flex-1" onClick={() => pick(false)}>
          Take
        </button>
        <button type="button" className="flex-1" onClick={() => pick(true)}>
          Upload
        </button>
      </div>
      {r ? (
        <>
          <div className="zrw">
            <span className="col">
              <b className="font-medium">{title ?? "Reference"}</b>
            </span>
            <span className="grow" />
            <button
              type="button"
              className="c sm"
              onClick={() => onSet([{ op: "master", set: { reference: null } }])}
            >
              Remove
            </button>
          </div>
          <div className="mx-kr">
            <KnobCell
              label="Amount"
              text={`${r.strength}%`}
              value={r.strength}
              min={0}
              max={100}
              reset={70}
              onDrag={(v) => onDrag(set({ strength: v }))}
              onSet={(v) => onSet(set({ strength: v }))}
            />
          </div>
          <div className="mx-kv2">
            <span>Hear</span>
            <button
              type="button"
              role="switch"
              aria-checked={hear}
              aria-label="Hear the reference"
              className={`mx-tgl${hear ? "" : " off"}`}
              onClick={() => setHear(!hear)}
            />
          </div>
        </>
      ) : (
        <p className="m-0 text-meta text-t2">No reference</p>
      )}
    </>
  );
}

export { LUFS };
