"use client";
// The console (board docs/mock/MixerBoard.dc.html MX1, MX3, MX4; design system ChannelStrip, RotaryKnob, LevelMeter,
// MasterStrip): card strips with their effect chips, pan knob, S M A, fader and meter, the master with loudness, A/B,
// spectrum, true peak, limiter, Reference and target, and the effect popups. A drag shows and sounds at once
// (`onDrag`, laid over the mix on the page) and saves on release (`onSet`).
import { createContext, use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import {
  CHIPS,
  COMP_PRESETS,
  DEFAULTS,
  LUFS,
  NOTES,
  SCALE_MARKS,
  COLOURS,
  chipValue,
  dbText,
  eqDrag,
  eqKey,
  eqDotText,
  eqX,
  eqY,
  faderDb,
  faderTop,
  hzText,
  meterTop,
  panText,
  resetOp,
  stemVars,
  type Colour,
  type EqBand,
  type Effect,
  type MixDoc,
  type Op,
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
  /** the open popup: a track's effect */
  popup: { track: string; fx: Effect | "reference" } | null;
  openPopup: (p: { track: string; fx: Effect | "reference" } | null, at?: DOMRect) => void;
  lane: string | null;
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
  select: (id: string) => void;
  toggleLane: (track: string) => void;
  menu: (on: string) => Item[];
};

/** Each effect's fixed colour (its LED on the strip): the Inspector's effect colours, CSS vars in mixer.css. */
const FX_COLOUR: Record<Effect, string> = {
  eq: "var(--fx-eq)",
  compressor: "var(--fx-comp)",
  reverb: "var(--fx-rev)",
  delay: "var(--fx-dly)",
  limiter: "var(--fx-lim)",
};

const rm = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/** The strip screen's mini spectrum (ChannelStrip, look C): 14 bars from the track's own small FFT, drawn on the
 * page's frame loop while playing; a flat dashed line when stopped, silent, muted or off, or with reduced motion. */
function Spectrum({ id, colour }: { id: string; colour: Colour }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const flat = useRef(false);
  const grad = useRef<CanvasGradient | null>(null);
  const [c1, c2] = COLOURS[colour];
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

/** ChannelStrip (MX1, MX3; look C · Studio): a screen with the name and a live spectrum, LED rows for the effects,
 * glass pan knob, S M A keycaps, fader with a metal cap and an LED segment meter, dB. */
export function Strip({
  t,
  colour,
  source,
  a,
}: {
  t: Track;
  colour: Colour;
  source: string;
  a: StripAct;
}) {
  const soloed = a.doc.tracks.some((x) => x.solo);
  const dim = t.mute || !!t.off || (soloed && !t.solo);
  const automated = !!t.automation && Object.keys(t.automation).length > 0;
  return (
    <div
      className={`mx-st${a.sel.includes(t.id) ? " sel" : ""}${dim ? " dimd" : ""}${t.mute ? " mute" : ""}${t.off ? " is-off" : ""}`}
      style={stemVars(colour)}
      role="group"
      aria-label={`${t.name}, ${source}`}
      onPointerDown={() => a.select(t.id)}
      onContextMenu={(e) => openMenu(e, { title: t.name, items: a.menu(t.id) })}
    >
      <span className="mx-scr" title={`${t.name} · ${source}`}>
        <span className="nm">{t.name}</span>
        <Spectrum id={t.id} colour={colour} />
      </span>
      <div className="mx-fx">
        {CHIPS.map(([fx, label]) => {
          const v = t[fx];
          const open = a.popup?.track === t.id && a.popup.fx === fx;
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
                  open ? null : { track: t.id, fx },
                  e.currentTarget.getBoundingClientRect(),
                )
              }
              onContextMenu={(e) => {
                e.stopPropagation();
                openMenu(e, { title: `${t.name} · ${label}`, items: a.menu(`chip:${t.id}:${fx}`) });
              }}
            >
              <i />
              {label}
              <em>{chipValue(t, fx)}</em>
            </button>
          );
        })}
      </div>
      <Knob
        value={t.pan}
        min={-100}
        max={100}
        bipolar
        glass
        reset={0}
        label={`${t.name} pan`}
        onDrag={(v) => a.onDrag([{ op: "track", id: t.id, set: { pan: v } }])}
        onSet={(v) => a.onSet([{ op: "track", id: t.id, set: { pan: v } }])}
      />
      <span className="mx-kv">{panText(t.pan)}</span>
      <div className="mx-bt">
        <button
          type="button"
          className={`s${t.solo ? " on" : ""}`}
          aria-pressed={t.solo}
          aria-label={`Solo ${t.name}`}
          onClick={() => a.onSet([{ op: "track", id: t.id, set: { solo: !t.solo } }])}
        >
          S
        </button>
        <button
          type="button"
          className={`m${t.mute ? " on" : ""}`}
          aria-pressed={t.mute}
          aria-label={`Mute ${t.name}`}
          onClick={() => a.onSet([{ op: "track", id: t.id, set: { mute: !t.mute } }])}
        >
          M
        </button>
        <button
          type="button"
          className={`a${a.lane === t.id || automated ? " on" : ""}`}
          aria-pressed={a.lane === t.id}
          aria-label={`Automation ${t.name}`}
          onClick={() => a.toggleLane(t.id)}
        >
          A
        </button>
      </div>
      <Fader
        db={t.gain_db}
        meter={t.id}
        height={100}
        auto={!!t.automation?.volume}
        label={`${t.name} volume`}
        onDrag={(v) => a.onDrag([{ op: "track", id: t.id, set: { gain_db: v } }])}
        onSet={(v) => a.onSet([{ op: "track", id: t.id, set: { gain_db: v } }])}
      />
      <Db v={t.gain_db} id={t.id} />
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
function ResetBtn({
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
function KnobCell({
  label,
  text,
  ...k
}: { label: string; text: string } & Omit<React.ComponentProps<typeof Knob>, "label" | "size">) {
  return (
    <span className="mx-kc">
      <small>{label}</small>
      <Knob {...k} label={label} size={44} />
      <b>{text}</b>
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

/** The EQ's curve: the three bands over a log axis (20 Hz–20 kHz); each dot drags its band's gain (up/down) and
 * frequency (left/right), live while it moves and one edit when let go; keys move a focused dot, double-click resets. */
export function EqCurve({
  e,
  onDrag,
  onSet,
}: {
  e: NonNullable<Track["eq"]>;
  onDrag: (set: Record<string, number>) => void;
  onSet: (set: Record<string, number>) => void;
}) {
  const bands = ["low", "mid", "high"] as const;
  const set = (b: EqBand, v: { db: number; hz: number }) => ({
    [`${b}_db`]: v.db,
    [`${b}_hz`]: v.hz,
  });
  const pts: [number, number][] = [
    [0, eqY(e.low_db)],
    ...bands.map((b): [number, number] => [eqX(e[`${b}_hz`]), eqY(e[`${b}_db`])]),
    [300, eqY(e.high_db)],
  ];
  const d = pts
    .map(([px, py], i) => (i ? `S${(px + pts[i - 1][0]) / 2} ${py} ${px} ${py}` : `M${px} ${py}`))
    .join(" ");
  return (
    <div className="mx-eq">
      <svg width="100%" height="110" viewBox="0 0 300 110" preserveAspectRatio="none">
        {[1, 2].map((i) => (
          <line
            key={i}
            x1={i * 100}
            x2={i * 100}
            y1={0}
            y2={110}
            stroke="color-mix(in srgb,var(--t1) 7%,transparent)"
          />
        ))}
        <line
          x1={0}
          x2={300}
          y1={55}
          y2={55}
          stroke="color-mix(in srgb,var(--t1) 10%,transparent)"
        />
        <path d={d} fill="none" stroke="var(--a1)" strokeWidth={2} />
        {bands.map((b, i) => {
          const db = e[`${b}_db`];
          const hz = e[`${b}_hz`];
          const [px, py] = pts[i + 1];
          return (
            <g
              key={b}
              role="slider"
              tabIndex={0}
              aria-label={`${b[0].toUpperCase()}${b.slice(1)}`}
              aria-valuemin={-18}
              aria-valuemax={18}
              aria-valuenow={db}
              aria-valuetext={eqDotText(b, db, hz)}
              onPointerDown={(ev) => {
                const r = (
                  ev.currentTarget as SVGGElement
                ).ownerSVGElement!.getBoundingClientRect();
                let now: { db: number; hz: number } | null = null;
                drag(
                  ev,
                  (dx, dy) => {
                    now = eqDrag(b, db, hz, (dx * 300) / r.width, (dy * 110) / r.height);
                    onDrag(set(b, now));
                  },
                  () => {
                    if (now && (now.db !== db || now.hz !== hz)) onSet(set(b, now));
                  },
                );
              }}
              onDoubleClick={() => onSet(set(b, { db: 0, hz: DEFAULTS.eq[`${b}_hz`] }))}
              onKeyDown={(ev) => {
                const v = eqKey(b, db, hz, ev.key, ev.shiftKey);
                if (!v) return;
                ev.preventDefault();
                if (v.db !== db || v.hz !== hz) onSet(set(b, v));
              }}
            >
              <circle cx={px} cy={py} r={11} fill="transparent" />
              <circle
                cx={px}
                cy={py}
                r={4}
                fill={i === 2 ? "var(--t1)" : "var(--a1)"}
                stroke="var(--s2)"
                strokeWidth={1.5}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** One effect's popup (MX4): its switch, knobs and choices; every change is the effect's op. */
export function EffectPopup({
  t,
  fx,
  doc,
  onDrag,
  onSet,
}: {
  t: Track;
  fx: Effect;
  doc: MixDoc;
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
}) {
  const op = (set: Record<string, unknown> | null) => [{ op: fx, track: t.id, set } as Op];
  const k = (field: string) => ({
    onDrag: (v: number) => onDrag(op({ [field]: v })),
    onSet: (v: number) => onSet(op({ [field]: v })),
  });
  const v = (t[fx] ?? DEFAULTS[fx]) as unknown as Record<string, never>;
  const name = {
    eq: "EQ",
    compressor: "Comp",
    reverb: "Reverb",
    delay: "Delay",
    limiter: "Limiter",
  }[fx];
  const on = !!t[fx]?.on;
  const reset = resetOp(t, fx);
  return (
    <>
      <div className="hd">
        <b>{name}</b>
        <span className="zdim">{t.name}</span>
        <span className="grow" />
        <ResetBtn name={name} ops={reset && [reset]} onSet={onSet} />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${name} on`}
          className={`mx-tgl${on ? "" : " off"}`}
          onClick={() => onSet(op({ on: !on }))}
        />
      </div>
      {fx === "eq" && (
        <>
          <EqCurve
            e={v as unknown as NonNullable<Track["eq"]>}
            onDrag={(set) => onDrag(op(set))}
            onSet={(set) => onSet(op(set))}
          />
          <div className="mx-kr">
            {(["low", "mid", "high"] as const).map((b) => (
              <KnobCell
                key={b}
                label={b}
                text={`${dbText(v[`${b}_db`], true)} dB`}
                value={v[`${b}_db`]}
                min={-18}
                max={18}
                step={0.5}
                bipolar
                reset={0}
                {...k(`${b}_db`)}
              />
            ))}
          </div>
          <div className="mx-kv2">
            {(["low", "mid", "high"] as const).map((b) => (
              <span key={b}>{hzText(v[`${b}_hz`])}</span>
            ))}
          </div>
        </>
      )}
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
          <Gr track={t.id} kind="compressor" />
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
      {fx === "reverb" && (
        <>
          <div className="mx-kr">
            <KnobCell
              label="Send"
              text={`${dbText(v.send_db)} dB`}
              value={v.send_db}
              min={-60}
              max={0}
              reset={-18}
              {...k("send_db")}
            />
          </div>
          <div className="seg w-full" role="radiogroup" aria-label="Room">
            {(["room", "hall", "plate"] as const).map((r) => (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={doc.reverb_kind === r}
                className="flex-1"
                onClick={() => onSet([{ op: "mix", set: { reverb_kind: r } }])}
              >
                {r[0].toUpperCase() + r.slice(1)}
              </button>
            ))}
          </div>
          <div className="mx-kv2">
            <span>Bus</span>
            <b>Reverb · 1</b>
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
          <Gr track={t.id} kind="limiter" />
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
