// The Mixer's live engine (plan 64 phase 4, plan 68 phase 4): the mix document as a Web Audio graph on Tone.js,
// loaded only in the browser on the Mixer page. Two parts: `planOf` turns a document into a plain graph plan (what
// plays where, each effect's numbers), and `MixEngine` builds that plan from Tone nodes, plays it, follows automation
// and reads the meters. Every number goes through the mapping below, which is the render's twin: each function says
// the ffmpeg filter and arguments the offline render (studio api/mixer/render.go) uses for the same sound
// (docs/plan/64-mixer-candidate.md "Live engine mapping"; docs/plan/68-mixer-buses.md "Live engine", "Built").
import { safeUrl } from "@/lib/format";
import type {
  Bus,
  Clip,
  EQ,
  EQBand,
  FxEffect,
  Lane,
  MixDoc,
  Point,
  StretchState,
  Track,
} from "@/lib/mixer";
import {
  audible,
  busAudible,
  cascade,
  clipEnd,
  isCut,
  lengthOf,
  ratioOf,
  rbj,
  stepped,
  stretchOf,
} from "@/lib/mixer";
import { KEYED_COMP_SOURCE, type KeyedParams } from "@/lib/keyed-comp";
import { addModule } from "@/lib/record";

// ------------------------------------------------------------------ the mapping (live ↔ render)

/** dB to amplitude; −60 dB and below is silence (the fader's −∞). ffmpeg: `volume=<db>dB` (−60: `volume=0`). */
export const dbToGain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));
export const gainToDb = (g: number) => (g > 0 ? 20 * Math.log10(g) : -Infinity);

/** Pan −100..100 as Web Audio's StereoPannerNode works on a stereo input (equal power): the 2×2 matrix out = M · in.
 * ffmpeg: `pan=stereo|c0=<ll>*c0+<rl>*c1|c1=<lr>*c0+<rr>*c1`. */
export function panMatrix(pan: number): { ll: number; rl: number; lr: number; rr: number } {
  const p = Math.max(-1, Math.min(1, pan / 100));
  const x = (p <= 0 ? p + 1 : p) * (Math.PI / 2);
  const gl = Math.cos(x);
  const gr = Math.sin(x);
  return p <= 0 ? { ll: 1, rl: gl, lr: 0, rr: gr } : { ll: gl, rl: 0, lr: gr, rr: 1 };
}
export function panFilter(pan: number): string {
  const m = panMatrix(pan);
  const f = (v: number) => +v.toFixed(6);
  return `pan=stereo|c0=${f(m.ll)}*c0+${f(m.rl)}*c1|c1=${f(m.lr)}*c0+${f(m.rr)}*c1`;
}

/** The 8-band EQ as the engine builds it: each band that is on, in order (a bell or shelf at 0 dB is the identity,
 * which the render leaves out). Bells and notches are BiquadFilterNodes (`peaking`, `notch`: Q as is); cuts too
 * (`highpass`, `lowpass`: Web Audio's Q there is in dB, so 20·log10(q)); shelves are IIRFilterNodes with the RBJ
 * coefficients (Web Audio's shelves have no Q). A 48 dB/oct cut is four (`cascade`). ffmpeg: `eqFilter`. */
export type Band =
  | { type: "peaking" | "notch" | "highpass" | "lowpass"; hz: number; db: number; q: number }
  | { type: "iir"; ff: number[]; fb: number[] };
export function eqBands(e: EQ, rate = 48000): Band[] {
  return e.bands
    .filter((b) => b.on)
    .flatMap(cascade) // a 48 dB cut: four biquads
    .map((b): Band => {
      if (b.type === "low_shelf" || b.type === "high_shelf") {
        const [b0, b1, b2, a0, a1, a2] = rbj(b, rate);
        return { type: "iir", ff: [b0, b1, b2], fb: [a0, a1, a2] };
      }
      const type = (
        { bell: "peaking", notch: "notch", low_cut: "highpass", high_cut: "lowpass" } as const
      )[b.type];
      const cut = type === "highpass" || type === "lowpass";
      return { type, hz: b.hz, db: b.db, q: cut ? 20 * Math.log10(b.q) : b.q };
    });
}
/** A Tone Param as `rampSafe` needs it. */
export type Rampable = {
  minValue: number;
  maxValue: number;
  linearRampTo: (v: number, t: number) => unknown;
  exponentialRampTo: (v: number, t: number) => unknown;
};
/** Ramps a param to `v` over 20 ms: never to a non-finite value (skipped), clamped to the param's range; exponential
 * (`exp`, for frequencies) only to a value above 0, else linear. Tone's own `rampTo` ramps a dB param (a biquad's
 * gain) exponentially, which turns NaN once the gain crosses 0 dB (a bell dragged from -3 to +3 dB: "Value must be
 * within [-Infinity, 1541.27], got: NaN"). */
export function rampSafe(p: Rampable, v: number, exp = false) {
  if (!Number.isFinite(v)) return;
  const x = Math.min(p.maxValue, Math.max(p.minValue, v));
  if (exp && x > 0) p.exponentialRampTo(x, 0.02);
  else p.linearRampTo(x, 0.02);
}
/** The render's EQ (render.go eqSteps): one biquad per band that is on, a 0 dB bell or shelf none. */
export function eqFilter(e: EQ): string {
  const steps = e.bands.flatMap((b: EQBand) => {
    if (!b.on) return [];
    const w = `t=q:w=${b.q}`;
    if (isCut(b.type)) {
      const k = b.type === "low_cut" ? "highpass" : "lowpass";
      return cascade(b).map((x) => `${k}=f=${b.hz}:p=2:t=q:w=${x.q}`);
    }
    if (b.type === "notch") return [`bandreject=f=${b.hz}:${w}`];
    if (b.db === 0) return [];
    const kind = { bell: "equalizer", low_shelf: "lowshelf", high_shelf: "highshelf" }[b.type];
    return [`${kind}=f=${b.hz}:${b.type !== "bell" && b.q === 0.707 ? "t=s:w=1" : w}:g=${b.db}`];
  });
  return steps.join(",");
}

/** Web Audio's DynamicsCompressorNode adds make-up gain of its own, (1 / its curve's gain at 0 dBFS)^0.6 (the spec,
 * Chromium's kernel and its knee curve); ffmpeg's acompressor and alimiter add none. This is the gain that takes it
 * back out: the curve's gain at 0 dBFS, to the 0.6. */
export function autoMakeupUndo(threshold: number, ratio: number, knee: number): number {
  const lin = (db: number) => 10 ** (db / 20);
  const db = (x: number) => 20 * Math.log10(x);
  const lt = lin(threshold);
  const kneeCurve = (x: number, k: number) => (x < lt ? x : lt + (1 - Math.exp(-k * (x - lt))) / k);
  const slopeAt = (x: number, k: number) =>
    x < lt ? 1 : (db(kneeCurve(x * 1.001, k)) - db(kneeCurve(x, k))) / (db(x * 1.001) - db(x));
  const kneeEnd = lin(threshold + knee);
  let [lo, hi, k] = [0.1, 10000, 5];
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeEnd, k) < 1 / ratio) hi = k;
    else lo = k;
    k = Math.sqrt(lo * hi);
  }
  const atFull =
    1 < kneeEnd ? kneeCurve(1, k) : lin(db(kneeCurve(kneeEnd, k)) + (0 - threshold - knee) / ratio);
  return atFull ** 0.6;
}

type Comp = NonNullable<Track["compressor"]>;
/** The compressor as the render's (plan 64 Render mapping, normative): threshold, ratio, a fixed 3 ms attack, 250 ms
 * release, then make-up gain; ffmpeg's knee 8 is a ratio around the threshold, 20·log10(8) ≈ 18 dB wide, centred on
 * it, so the live knee (which starts at its threshold) starts half a knee lower. `makeup` also takes Web Audio's own
 * make-up back out (autoMakeupUndo).
 * ffmpeg: `acompressor=threshold=<amp>:ratio=<r>:attack=3:release=250:makeup=<amp>:knee=8:link=maximum:detection=peak`. */
export const COMP = { attack: 0.003, release: 0.25, knee: 18.0618 };
export function compressorParams(c: Comp) {
  const threshold = c.threshold_db - COMP.knee / 2;
  return {
    threshold,
    ratio: c.ratio,
    knee: COMP.knee,
    attack: COMP.attack,
    release: COMP.release,
    makeup: dbToGain(c.makeup_db) * autoMakeupUndo(threshold, c.ratio, COMP.knee),
  };
}
export const compressorFilter = (c: Comp) =>
  `acompressor=threshold=${+Math.max(dbToGain(c.threshold_db), 0.000976563).toFixed(6)}:ratio=${c.ratio}:attack=3:release=250:makeup=${+dbToGain(c.makeup_db).toFixed(6)}:knee=8:link=maximum:detection=peak`;

/** A limiter (a track's, a group's and the master's): ratio 20, hard knee, 5 ms attack, its release, its ceiling as
 * the threshold. ffmpeg: `alimiter=limit=<amp>:attack=5:release=<ms>:level=false:latency=true`. The live one is a
 * fast compressor (no look-ahead): it may let a transient through that the render's catches; `undo` is the gain
 * after it that takes Web Audio's own make-up back out. */
export function limiterParams(l: { ceiling_db: number; release_ms: number }) {
  return {
    threshold: l.ceiling_db,
    ratio: 20,
    knee: 0,
    attack: 0.005,
    release: l.release_ms / 1000,
    undo: autoMakeupUndo(l.ceiling_db, 20, 0),
  };
}
export const limiterFilter = (l: { ceiling_db: number; release_ms: number }) =>
  `alimiter=limit=${+dbToGain(l.ceiling_db).toFixed(6)}:attack=5:release=${l.release_ms}:level=false:latency=true`;

/** A note's length at a tempo (bpm absent: 120); a dotted eighth is ¾ of a beat. */
const BEATS: Record<string, number> = { "1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25 };
type Timed = { note?: string; time_ms?: number };
export function delaySeconds(d: Timed, bpm = 120): number {
  return d.note ? (60 / bpm) * BEATS[d.note] : (d.time_ms ?? 250) / 1000;
}
/** The delay's echoes: a feedback line is the sum of taps at n × time, each `feedback`^(n−1) of the input, down to
 * −60 dB (at most 32, the render's MaxTaps, and none past 90 s, aecho's longest delay); ping-pong puts the mono sum's
 * odd taps left and even taps right. The live engine runs the feedback line (the same sum; ping-pong as two delays
 * crossing, fed the mono sum on the left); the render writes these taps (`aecho=0:1:<ms|…>:<gain|…>`; ping-pong
 * `pan=mono|c0=0.5*c0+0.5*c1` then one aecho per side, joined), the wet sum at `mix` and the dry at 1 − `mix`. A
 * delay bus is the same at full wet; with a Feedback lane both run taps (`echo n at feedback(t)^n`). */
export const MAX_ECHO = 90;
export function delayTaps(d: Timed & { feedback: number; ping_pong?: boolean }, bpm = 120) {
  const t = delaySeconds(d, bpm);
  const fb = d.feedback / 100;
  const taps: { at: number; gain: number; side: "both" | "left" | "right" }[] = [];
  for (let n = 1, g = 1; n <= 32 && g >= 0.001 && n * t <= MAX_ECHO; n++, g *= fb)
    taps.push({ at: n * t, gain: g, side: d.ping_pong ? (n % 2 ? "left" : "right") : "both" });
  return taps;
}

/** The reverb bus's rooms: decay to −60 dB and pre-delay, seconds. */
export const ROOMS = {
  room: { decay: 0.8, pre: 0.005 },
  hall: { decay: 2.5, pre: 0.02 },
  plate: { decay: 1.6, pre: 0 },
} as const;
/** mulberry32: the impulse's noise (the render draws ffmpeg's own noise under the same envelope). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** The reverb's impulse response: stereo noise (mulberry32, seed 1 left and 2 right, uniform −1..1) under an
 * exponential fall to −60 dB at the room's decay × size %, after its pre-delay of silence, scaled so its energy is 1
 * per channel. The render draws the same envelope over ffmpeg's noise (`aevalsrc`) and convolves with
 * `afir=irnorm=2` (energy 1 per channel). */
export function reverbImpulse(
  kind: keyof typeof ROOMS,
  rate: number,
  size = 100,
): [Float32Array, Float32Array] {
  const { pre } = ROOMS[kind];
  const decay = (ROOMS[kind].decay * size) / 100;
  const n = Math.round((pre + decay) * rate);
  const p = Math.round(pre * rate);
  return [1, 2].map((seed) => {
    const r = rng(seed);
    const ch = new Float32Array(n);
    let e = 0;
    for (let i = p; i < n; i++) {
      const v = (r() * 2 - 1) * Math.exp((-6.9078 * (i - p)) / (decay * rate));
      ch[i] = v;
      e += v * v;
    }
    const k = e > 0 ? 1 / Math.sqrt(e) : 0;
    for (let i = p; i < n; i++) ch[i] *= k;
    return ch;
  }) as [Float32Array, Float32Array];
}

/** The chorus (render.go fxReturn, chorus): per channel 20 ms then ffmpeg's `vibrato=f=<rate>:d=<depth>`, the right's
 * LFO half a cycle on. vibrato delays by B − d·(B−1)(1 − cos θ)/2 samples (B = 5 ms at 48 kHz, its table a sine
 * from its low point, θ = 2π·rate·t from the mix's start); live: a DelayNode at `base` whose delayTime a cosine LFO
 * × `amp` moves (the right's × −amp). */
export const CHORUS = { pre: 0.02, buf: 240 / 48000, half: 119.5 / 48000 };
export const chorusBase = (depth: number) => CHORUS.pre + CHORUS.buf - (depth / 100) * CHORUS.half;
export const chorusAmp = (depth: number) => (depth / 100) * CHORUS.half;
/** The LFO's phase (radians) at mix time t: its rate's integral from 0 (a Rate lane steps). */
export function chorusPhase(rate: number, lane: Point[] | undefined, t: number): number {
  if (!lane?.length) return 2 * Math.PI * rate * t;
  let cyc = 0;
  let at = 0;
  let f = lane[0].v;
  for (const p of lane) {
    if (p.t >= t) break;
    cyc += f * (Math.max(0, p.t) - at);
    at = Math.max(0, p.t);
    f = p.v;
  }
  return 2 * Math.PI * (cyc + f * (t - at));
}

/** A lane's value at `t`: linear between points, held before the first and after the last; a stepped lane (Time,
 * Rate) holds each point's value to the next. */
export function laneValueAt(points: Point[], t: number, step = false): number {
  if (!points.length) return 0;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (step ? t < b.t : t <= b.t) {
      if (step) return a.v;
      return b.t === a.t ? b.v : a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v);
    }
  }
  return points[points.length - 1].v;
}
/** What a lane drives: volume the fader and send:<bus> the send (dB → amplitude), pan the panner (−1..1), delay the
 * delay's mix, fx:mix the reverb's wet and fx:depth the chorus (% → 0..1); time, feedback, rate, size their own
 * numbers. The render's `volume=eval=frame` expressions interpolate the lane's own units the same way (linear between
 * points), then map. */
export function laneMap(l: Lane): (v: number) => number {
  if (l === "volume" || l.startsWith("send:")) return dbToGain;
  if (l === "pan" || l === "delay" || l === "fx:mix") return (v) => v / 100;
  return (v) => v;
}
const curved = (l: Lane) => l === "volume" || l.startsWith("send:") || l === "fx:feedback";
/** The lane from `from` for `dur` seconds as [seconds after from, mapped value] corners to ramp linearly between: one
 * per point, and for the curved lanes (dB, feedback's powers) `steps` more inside each segment, so the control follows
 * the line closely with a few events per point. A stepped lane: its corners are steps (setValueAtTime). */
export function laneRamps(
  points: Point[],
  lane: Lane,
  from: number,
  dur: number,
  steps = 8,
  map = laneMap(lane),
) {
  const end = from + dur;
  const ts = [from, ...points.map((p) => p.t).filter((t) => t > from && t < end), end];
  const step = stepped(lane);
  const all = ts.flatMap((t, i) =>
    i && curved(lane) && !step
      ? Array.from({ length: steps }, (_, k) => ts[i - 1] + ((k + 1) * (t - ts[i - 1])) / steps)
      : [t],
  );
  return all
    .filter((t, i) => !i || t > all[i - 1])
    .map((t) => [t - from, map(laneValueAt(points, t, step))] as [number, number]);
}

/** A clip's level over time from `t0`: [seconds after t0, amplitude] corners of its fades (linear, as `afade`'s
 * default `tri`). ffmpeg: `afade=t=in:d=<fi>,afade=t=out:st=<len−fo>:d=<fo>` on the clip, then `volume=<gain_db>dB`. */
export function clipEnvelope(c: Clip, t0: number, xin = 0, xout = 0): [number, number][] {
  const g = dbToGain(c.gain_db ?? 0);
  const cut = clipEnd(c);
  // API 1.155: a crossfade widens the clip by half of it at that edge and stands in for its fade there (equal
  // power: sin in, cos out; ffmpeg's afade curve=qsin), drawn as 8 linear steps
  const start = c.at - xin / 2;
  const end = cut + xout / 2;
  const fi = xin > 0 ? 0 : (c.fade_in ?? 0);
  const fo = xout > 0 ? 0 : (c.fade_out ?? 0);
  const at = (t: number) => {
    let k = 1;
    if (xin > 0 && t < start + xin)
      k = Math.min(k, Math.sin((Math.PI / 2) * Math.max(0, (t - start) / xin)));
    if (xout > 0 && t > end - xout)
      k = Math.min(k, Math.cos((Math.PI / 2) * Math.min(1, (t - end + xout) / xout)));
    if (fi > 0 && t < c.at + fi) k = Math.min(k, (t - c.at) / fi);
    if (fo > 0 && t > cut - fo) k = Math.min(k, (cut - t) / fo);
    return g * Math.max(0, k);
  };
  const steps = (a: number, d: number) =>
    d > 0 ? Array.from({ length: 9 }, (_, i) => a + (d * i) / 8) : [];
  const from = Math.max(t0, start);
  const corners = [
    from,
    c.at + fi,
    cut - fo,
    end,
    ...steps(start, xin),
    ...steps(end - xout, xout),
  ].filter((t, i, all) => t >= from && t <= end && all.indexOf(t) === i);
  return corners.sort((a, b) => a - b).map((t) => [t - t0, at(t)]);
}

/** A track's clip k's crossfades (API 1.155): into it (the clip before's, when that one ends where k starts, within
 * 1 ms) and out of it (its own, when the next starts at its end); 0 none. The studio's mixer.Xfades. */
export function xfades(clips: Clip[], k: number): [number, number] {
  const touches = (a: Clip, b: Clip) => Math.abs(b.at - clipEnd(a)) < 0.0005;
  const c = clips[k];
  const prev = clips[k - 1];
  const next = clips[k + 1];
  return [
    prev?.crossfade && touches(prev, c) ? prev.crossfade : 0,
    next && c.crossfade && touches(c, next) ? c.crossfade : 0,
  ];
}

/** The master's live loudness: the gain that brings the measured loudness to the target, within ±24 dB (null target,
 * or nothing measured yet: none). The render measures with `loudnorm=I=<target>:TP=-1:LRA=50` and applies the gain to the target instead. */
export const loudnessOffset = (target: number | null | undefined, measured: number | null) =>
  target == null || measured == null ? 0 : Math.max(-24, Math.min(24, target - measured));

// ------------------------------------------------------------------ the graph plan

export type Fx =
  | { kind: "eq"; bands: Band[] }
  | {
      kind: "compressor";
      p: ReturnType<typeof compressorParams>;
      /** API 1.174: a sidechain, the strip whose pre-fader tap drives it (the `keyed-comp` worklet, ffmpeg's law) */
      key?: string;
      keyed: KeyedParams;
    }
  | { kind: "delay"; seconds: number; feedback: number; mix: number; pingPong: boolean }
  | { kind: "limiter"; p: ReturnType<typeof limiterParams> };
/** A send that is on: its FX bus, level (amplitude), pre (after the limiter) or post (after the pan). */
export type SendPlan = { bus: string; gain: number; pre: boolean };
/** A track's or group's strip. */
export type StripPlan = {
  id: string;
  /** muted, off, under a muted group, or not soloed while another is: silent (its sends too) */
  on: boolean;
  gain: number;
  pan: number;
  /** the inserts in order: EQ, compressor, delay, limiter (bypassed ones left out) */
  chain: Fx[];
  /** the group it feeds; null: the master */
  out: string | null;
  sends: SendPlan[];
  lanes: Record<string, Point[]>;
  /** its pre-fader tap keys others: not muted or off (solo never silences a key) */
  keys: boolean;
};
/** `plays`: a stretched clip's ready version (clip id → take id); a stretched clip without one plays its take at 1×. */
export type TrackPlan = StripPlan & { clips: Clip[]; plays: Record<string, string> };
/** An FX bus's effect, live: a reverb (its room's impulse at its size, or a Size lane's lowest and highest: two
 * convolvers), a delay at full wet (a Time lane: a line per time it steps to; a Feedback lane: taps), a chorus. */
export type FxSpec =
  | {
      kind: "reverb";
      room: keyof typeof ROOMS;
      size: number;
      mix: number;
      sizes: [number, number] | null;
    }
  | {
      kind: "delay";
      seconds: number;
      feedback: number;
      pingPong: boolean;
      /** a Time lane's times (s), each a line its parts feed; null: one line */
      times: number[] | null;
      /** a Feedback lane: the taps a line has (its highest feedback's echoes); 0: a feedback line */
      taps: number;
    }
  | { kind: "chorus"; rate: number; depth: number };
export type FxPlan = {
  id: string;
  on: boolean;
  gain: number;
  effect: FxSpec;
  eq: Band[] | null;
  lanes: Record<string, Point[]>;
};
export type GraphPlan = {
  tracks: TrackPlan[];
  groups: StripPlan[];
  fx: FxPlan[];
  master: {
    gain: number;
    eq: Band[] | null;
    limiter: ReturnType<typeof limiterParams> | null;
    lufs: number | null;
    reference: string | null;
  };
  bpm: number;
  end: number;
};

function chainOf(s: Track | Bus, bpm: number): Fx[] {
  const chain: Fx[] = [];
  if (s.eq?.on) chain.push({ kind: "eq", bands: eqBands(s.eq) });
  if (s.compressor?.on)
    chain.push({
      kind: "compressor",
      p: compressorParams(s.compressor),
      ...(s.compressor.key && { key: s.compressor.key }),
      keyed: {
        threshold: dbToGain(s.compressor.threshold_db),
        ratio: s.compressor.ratio,
        makeup: dbToGain(s.compressor.makeup_db),
      },
    });
  if (s.delay?.on)
    chain.push({
      kind: "delay",
      seconds: delaySeconds(s.delay, bpm),
      feedback: s.delay.feedback / 100,
      mix: s.delay.mix / 100,
      pingPong: s.delay.ping_pong,
    });
  if (s.limiter?.on) chain.push({ kind: "limiter", p: limiterParams(s.limiter) });
  return chain;
}

function fxSpec(e: FxEffect, lanes: Record<string, Point[]>, bpm: number): FxSpec {
  const span = (l?: Point[]) =>
    l?.length ? [Math.min(...l.map((p) => p.v)), Math.max(...l.map((p) => p.v))] : null;
  if (e.type === "delay") {
    const fb = span(lanes["fx:feedback"]);
    const times = lanes["fx:time"]?.length
      ? [...new Set(lanes["fx:time"].map((p) => p.v / 1000))]
      : null;
    const seconds = delaySeconds(e, bpm);
    return {
      kind: "delay",
      seconds,
      feedback: (e.feedback ?? 35) / 100,
      pingPong: !!e.ping_pong,
      times,
      taps: fb
        ? delayTaps({ time_ms: Math.min(...(times ?? [seconds])) * 1000, feedback: fb[1] }).length
        : 0,
    };
  }
  if (e.type === "chorus") return { kind: "chorus", rate: e.rate_hz ?? 0.8, depth: e.depth ?? 40 };
  const s = span(lanes["fx:size"]);
  return {
    kind: "reverb",
    room: e.room ?? "room",
    size: e.size ?? 100,
    mix: (e.mix ?? 100) / 100,
    sizes: s ? [s[0], s[1]] : null,
  };
}

/** The document as a graph: per track and group its inserts, fader, pan, out and sends; the FX buses; the master.
 * `stretches` (Mix.stretches) picks each stretched clip's ready version. */
export function planOf(d: MixDoc, stretches: StretchState[] = []): GraphPlan {
  const bpm = d.bpm ?? 120;
  const buses = d.buses ?? [];
  const fxIds = new Set(buses.filter((b) => b.kind === "fx").map((b) => b.id));
  const groupIds = new Set(buses.filter((b) => b.kind === "group").map((b) => b.id));
  const strip = (s: Track | Bus, on: boolean): StripPlan => ({
    id: s.id,
    on,
    gain: dbToGain(s.gain_db),
    pan: (s.pan ?? 0) / 100,
    chain: chainOf(s, bpm),
    out: s.out && groupIds.has(s.out) ? s.out : null,
    sends: Object.entries(s.sends ?? {})
      .filter(([id, x]) => x.on && fxIds.has(id))
      .map(([bus, x]) => ({ bus, gain: dbToGain(x.send_db), pre: x.pre })),
    lanes: { ...(s.automation ?? {}) },
    // a muted or off source, or one behind a muted or off group, keys nothing (the render's keySounds)
    keys: busAudible(d, s as Bus),
  });
  const plays = (t: Track) =>
    Object.fromEntries(
      t.clips.flatMap((c) => {
        const v = stretchOf({ stretches }, c);
        return v?.state === "ready" && v.version_id ? [[c.id, v.version_id]] : [];
      }),
    );
  return {
    tracks: d.tracks.map((t) => ({ ...strip(t, audible(d, t)), clips: t.clips, plays: plays(t) })),
    groups: buses.filter((b) => b.kind === "group").map((b) => strip(b, busAudible(d, b))),
    fx: buses
      .filter((b) => b.kind === "fx")
      .map((b) => ({
        id: b.id,
        on: busAudible(d, b),
        gain: dbToGain(b.gain_db),
        effect: fxSpec(b.effect ?? { type: "reverb" }, b.automation ?? {}, bpm),
        eq: b.eq?.on ? eqBands(b.eq) : null,
        lanes: { ...(b.automation ?? {}) },
      })),
    master: {
      gain: dbToGain(d.master.gain_db),
      eq: d.master.eq?.on ? eqBands(d.master.eq) : null,
      limiter: d.master.limiter?.on ? limiterParams(d.master.limiter) : null,
      lufs: d.master.lufs ?? null,
      reference: d.master.reference?.take_id ?? null,
    },
    bpm,
    end: lengthOf(d),
  };
}

const bandKinds = (bs: Band[] | null) => bs?.map((b) => b.type).join(",") ?? null;
const chainKinds = (c: Fx[]) =>
  c.map((f) =>
    f.kind === "delay"
      ? `delay${+f.pingPong}`
      : f.kind === "eq"
        ? `eq:${bandKinds(f.bands)}`
        : f.kind === "compressor" && f.key
          ? `compressor<${f.key}`
          : f.kind,
  );
const stripShape = (s: StripPlan) => [
  s.id,
  chainKinds(s.chain),
  s.out,
  s.sends.map((x) => `${x.bus}${x.pre ? "p" : ""}`),
];
/** What needs the graph built again (anything else is a value set on a live node, or a restart of the players and
 * lanes): the strips, their inserts (an EQ's band kinds), outs and sends; the FX buses' effects as built; the
 * master's EQ and limiter. */
export const shapeOf = (p: GraphPlan) =>
  JSON.stringify([
    p.tracks.map(stripShape),
    p.groups.map(stripShape),
    p.fx.map((f) => [
      f.id,
      f.effect.kind,
      f.effect.kind === "reverb" && !!f.effect.sizes,
      f.effect.kind === "delay" && [f.effect.pingPong, f.effect.times?.length ?? 0, f.effect.taps],
      bandKinds(f.eq),
    ]),
    bandKinds(p.master.eq),
    !!p.master.limiter,
  ]);
/** What needs the players and lanes started again while playing: the clips, the lanes, the reference, the delay
 * lines' times (a Time lane's) and the reverb's lane sizes. */
export const motionOf = (p: GraphPlan) =>
  JSON.stringify([
    p.tracks.map((t) => [t.clips, t.lanes, t.plays]),
    p.groups.map((g) => g.lanes),
    p.fx.map((f) => [f.lanes]),
    p.master.reference,
  ]);

// ------------------------------------------------------------------ the engine

type ToneLib = typeof import("tone");
type Node = import("tone").ToneAudioNode;
type Gain = import("tone").Gain;
type Param =
  import("tone").Param<"gain"> | import("tone").Param<"audioRange"> | import("tone").Param<"time">;

/** What the page's meters read each frame. */
export type Levels = {
  time: number;
  /** peak amplitude, left and right, since the last read: by track, group and FX bus id */
  tracks: Record<string, [number, number]>;
  master: [number, number];
  /** 19 bars, 0..1 */
  spectrum: number[];
  /** each strip's mini spectrum, 14 bars 0..1 (empty when stopped) */
  spectra: Record<string, number[]>;
  /** integrated loudness of what is heard since Play (null: nothing yet) */
  lufs: number | null;
  /** the loudest sample out, dB */
  tp: number;
  /** gain reduction now, dB (≤ 0): a strip's compressor and limiter by its id, `master` the master's limiter */
  gr: Record<string, { compressor?: number; limiter?: number }>;
};

type FxNode = { f: Fx; set: (f: Fx) => void; gr?: () => number };
type StripNodes = {
  input: Gain;
  fader: Gain;
  mute: Gain;
  panner: import("tone").Panner;
  sends: Map<string, Gain>;
  fx: FxNode[];
  /** the pre-fader tap a keyed compressor reads (0 while muted or off) */
  keyTap: Gain;
  /** keyed compressors waiting for their key's tap (wired once every strip is built) */
  keyIns: { key: string; node: AudioNode }[];
  meter: import("tone").Analyser;
  fft: import("tone").Analyser;
  delayMix: { dry: Gain; wet: Gain } | null;
};
type BusNodes = {
  input: Gain;
  fader: Gain;
  mute: Gain;
  meter: import("tone").Analyser;
  fft: import("tone").Analyser;
  eq: FxNode | null;
  /** the effect's values (no rebuild) */
  set: (e: FxSpec) => void;
  /** the lanes' controls from `now` (mix time t0) for `dur`; the LFOs started */
  start: (p: FxPlan, now: number, t0: number, dur: number) => void;
  stop: () => void;
};
type Built = {
  dispose: () => void;
  strips: Map<string, StripNodes>;
  fx: Map<string, BusNodes>;
  masterEq: FxNode | null;
  masterGain: Gain;
  limiter: { c: import("tone").Compressor; undo: Gain } | null;
  loud: Gain;
  a: Gain;
  b: Gain;
  out: Gain;
  ref: Gain;
  meter: import("tone").Analyser;
  fft: import("tone").Analyser;
  kMeter: import("tone").Analyser;
};

/** The controls a strip's lanes move. */
const laneParams = (n: StripNodes) => [
  n.fader.gain,
  n.panner.pan,
  ...[...n.sends.values()].map((s) => s.gain),
  n.delayMix?.wet.gain,
  n.delayMix?.dry.gain,
];

/** FFT bins (dB) in `n` log-spaced bars, 0..1 (-90 dB to 0). */
export function bands(bins: Float32Array, n: number): number[] {
  // bin 0 is DC; each bar takes new bins, so low bars don't repeat one bin
  let prev = 1;
  return Array.from({ length: n }, (_, i) => {
    const lo = Math.max(prev, Math.floor(2 ** ((i / n) * Math.log2(bins.length))));
    const hi = Math.min(
      bins.length,
      Math.max(lo + 1, Math.floor(2 ** (((i + 1) / n) * Math.log2(bins.length)))),
    );
    prev = hi;
    let m = -Infinity;
    for (let j = lo; j < hi; j++) m = Math.max(m, bins[j]);
    return Math.max(0, Math.min(1, (m + 90) / 90));
  });
}

/** Lays a lane's corners on a control from `now`: the first set, then ramps (a stepped lane: steps). */
function ramp(param: Param, pts: [number, number][], now: number, step = false) {
  pts.forEach(([dt, v], i) =>
    i && !step ? param.linearRampToValueAtTime(v, now + dt) : param.setValueAtTime(v, now + dt),
  );
}

/** The live mix: build from a plan, play from a time, read the meters. */
export class MixEngine {
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<void>>();
  private built: Built | null = null;
  private plan: GraphPlan | null = null;
  private shape = "";
  private motion = "";
  private irs = new Map<string, AudioBuffer>();
  private players: { stop: (t?: number) => void; dispose: () => void }[] = [];
  private playing = false;
  private from = 0;
  private startedAt = 0;
  private loudSum = 0;
  private loudN = 0;
  /** what B (Master) plays; A plays the mix as is */
  ab: "mix" | "master" = "mix";
  /** the reference take instead of the mix */
  listenRef = false;
  /** API 1.155: clips playing another of their versions, heard and not saved (clip id → take id) */
  private previews = new Map<string, string>();

  private constructor(private T: ToneLib) {}

  /** the `keyed-comp` worklet loaded (a keyed compressor falls back to Web Audio's, unkeyed, without it) */
  private keyed = false;
  /** the input heard through a track's strip (Monitor) */
  private monitorOn: { track: string; node: AudioNode } | null = null;

  static async create(): Promise<MixEngine> {
    const e = new MixEngine(await import("tone"));
    e.keyed = await addModule(e.raw, "keyed-comp", KEYED_COMP_SOURCE).then(
      () => true,
      (err: unknown) => (console.warn("keyed-comp not loaded:", err), false),
    );
    return e;
  }

  /** The AudioContext under Tone (the recorder captures on it: one clock with the players). */
  get raw(): AudioContext {
    return this.T.getContext().rawContext as AudioContext;
  }
  /** An AudioWorkletNode on `raw`: Tone's context is standardized-audio-context's, which the browser's own
   * `new AudioWorkletNode` refuses ("parameter 1 is not of type 'BaseAudioContext'"); Tone picks the right class. */
  worklet = (name: string, options?: AudioWorkletNodeOptions): AudioWorkletNode =>
    this.T.getContext().createAudioWorkletNode(name, options);
  /** The context time mix time `t` plays at (playing), else null. */
  ctxAt(t: number): number | null {
    return this.playing ? this.startedAt + (t - this.from) : null;
  }
  /** Hears `node` (the mic) through track `track`'s strip, from its input (null: off). */
  monitor(track: string | null, node: AudioNode | null) {
    const was = this.monitorOn;
    if (was) {
      try {
        was.node.disconnect(this.built?.strips.get(was.track)?.input.input as unknown as AudioNode);
      } catch {
        /* not wired */
      }
    }
    this.monitorOn = track && node ? { track, node } : null;
    this.wireMonitor();
  }
  private wireMonitor() {
    const m = this.monitorOn;
    const to = m && this.built?.strips.get(m.track)?.input;
    if (m && to) m.node.connect(to.input as unknown as AudioNode);
  }

  get isPlaying() {
    return this.playing;
  }
  get time() {
    return this.playing ? this.from + (this.T.now() - this.startedAt) : this.from;
  }

  /** Fetches and decodes the takes not yet held; a take that fails stays silent. */
  async load(takes: Record<string, { url: string }>) {
    const ctx = this.T.getContext();
    let added = false;
    await Promise.all(
      Object.entries(takes).map(([id, t]) => {
        if (this.buffers.has(id)) return;
        let p = this.loading.get(id);
        if (!p) {
          p = fetch(safeUrl(t.url) ?? t.url) // same-origin, whatever host signed it
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
            .then((b) => ctx.decodeAudioData(b))
            .then((b) => {
              this.buffers.set(id, b);
              added = true;
            })
            .catch((e: unknown) => console.warn(`Take ${id} not loaded:`, e));
          this.loading.set(id, p);
        }
        return p;
      }),
    );
    // a new take only changes what the players play: start them again where play is (the graph stays)
    if (added && this.playing) this.start(this.time);
  }

  /** Plays clip `clip` with take `take` (one of its versions, loaded) until cleared (null): a preview, never saved;
   * it starts at once where play is, the edges as the document has them (API 1.155, Versions' rows and A/B). */
  preview(clip: string, take: string | null) {
    if (take == null) this.previews.delete(clip);
    else this.previews.set(clip, take);
    if (this.playing) this.start(this.time);
  }

  /** The document now: values set on the live nodes, the players and lanes started again when the clips or lanes
   * changed, or the graph built again when its shape changed. */
  set(plan: GraphPlan) {
    const shape = shapeOf(plan);
    const motion = motionOf(plan);
    this.plan = plan;
    if (!this.built || shape !== this.shape) return this.rebuild();
    if (motion !== this.motion && this.playing) this.start(this.time);
    this.motion = motion;
    for (const t of [...plan.tracks, ...plan.groups]) {
      const n = this.built.strips.get(t.id);
      if (!n) continue;
      if (!t.lanes.volume) n.fader.gain.rampTo(t.gain, 0.02);
      n.mute.gain.rampTo(t.on ? 1 : 0, 0.02);
      n.keyTap.gain.rampTo(t.keys ? 1 : 0, 0.02);
      if (!t.lanes.pan) n.panner.pan.rampTo(t.pan, 0.02);
      for (const s of t.sends)
        if (!t.lanes[`send:${s.bus}`]) n.sends.get(s.bus)?.gain.rampTo(s.gain, 0.02);
      t.chain.forEach((f, i) => n.fx[i]?.set(f));
      const dl = t.chain.find((f) => f.kind === "delay");
      if (n.delayMix && dl?.kind === "delay" && !t.lanes.delay) {
        n.delayMix.dry.gain.rampTo(1 - dl.mix, 0.02);
        n.delayMix.wet.gain.rampTo(dl.mix, 0.02);
      }
    }
    for (const f of plan.fx) {
      const n = this.built.fx.get(f.id);
      if (!n) continue;
      if (!f.lanes.volume) n.fader.gain.rampTo(f.gain, 0.02);
      n.mute.gain.rampTo(f.on ? 1 : 0, 0.02);
      if (f.eq) n.eq?.set({ kind: "eq", bands: f.eq });
      n.set(f.effect);
    }
    if (plan.master.eq) this.built.masterEq?.set({ kind: "eq", bands: plan.master.eq });
    this.masterValues();
  }

  private masterValues() {
    const b = this.built;
    const m = this.plan?.master;
    if (!b || !m) return;
    b.masterGain.gain.rampTo(m.gain, 0.02);
    if (b.limiter && m.limiter) {
      b.limiter.c.threshold.value = m.limiter.threshold;
      b.limiter.c.release.value = m.limiter.release;
      b.limiter.undo.gain.value = m.limiter.undo;
    }
    const master = this.ab === "master";
    b.loud.gain.rampTo(master ? dbToGain(this.offset()) : 1, 0.2);
    b.a.gain.rampTo(master ? 0 : 1, 0.02);
    b.b.gain.rampTo(master ? 1 : 0, 0.02);
    b.out.gain.rampTo(this.listenRef ? 0 : 1, 0.02);
    b.ref.gain.rampTo(this.listenRef ? 1 : 0, 0.02);
  }

  setAB(ab: "mix" | "master") {
    this.ab = ab;
    this.masterValues();
  }
  setRef(on: boolean) {
    this.listenRef = on;
    this.masterValues();
  }

  /** B's loudness gain now, dB. */
  private offset() {
    return loudnessOffset(this.plan?.master.lufs, this.measured());
  }
  private measured(): number | null {
    return this.loudN ? -0.691 + 10 * Math.log10(this.loudSum / this.loudN) : null;
  }

  /** A room's impulse at a size, as an AudioBuffer (kept). */
  private ir(room: keyof typeof ROOMS, size: number): AudioBuffer {
    const key = `${room}:${size}`;
    let ir = this.irs.get(key);
    if (!ir) {
      const rate = this.T.getContext().sampleRate;
      const [l, r] = reverbImpulse(room, rate, size);
      ir = this.T.getContext().createBuffer(2, l.length, rate);
      ir.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
      ir.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
      if (this.irs.size > 24) this.irs.clear(); // ponytail: a size knob's drag makes one a step; kept a few
      this.irs.set(key, ir);
    }
    return ir;
  }

  private rebuild() {
    const T = this.T;
    const plan = this.plan;
    if (!plan) return;
    const was = this.playing ? this.time : null;
    this.stopPlayers();
    this.built?.dispose();
    const own: { dispose: () => void }[] = [];
    const keep = <N extends { dispose: () => void }>(n: N) => (own.push(n), n);
    const gain = (g = 1) => keep(new T.Gain(g));
    const raw = T.getContext().rawContext as AudioContext;

    /** A part made again when its numbers change (an IIR shelf, a convolver): the new one fades in over 20 ms as
     * the old fades out (plan 68: "swapped with a 20 ms crossfade on edit"). */
    const swapper = <N extends { dispose: () => void }>(
      input: Gain,
      output: Gain,
      make: () => { node: N; wire: (i: Gain, o: Gain) => void },
    ) => {
      const mk = (g0: number) => {
        const m = make();
        const g = new T.Gain(g0);
        m.wire(input, g);
        g.connect(output);
        return { node: m.node, g };
      };
      let cur = mk(1);
      let gone = false;
      keep({
        dispose: () => {
          gone = true;
          cur.node.dispose();
          cur.g.dispose();
        },
      });
      return () => {
        if (gone) return;
        const old = cur;
        cur = mk(0);
        cur.g.gain.rampTo(1, 0.02);
        old.g.gain.rampTo(0, 0.02);
        setTimeout(() => (old.node.dispose(), old.g.dispose()), 80);
      };
    };
    const nativeOf = (n: AudioNode) => ({ dispose: () => n.disconnect() });

    /** An 8-band EQ from `at`: its out and its node (values set in place; a shelf's IIR swapped). */
    const eqChain = (at: Gain, f: Extract<Fx, { kind: "eq" }>): [Gain, FxNode] => {
      const sets: ((b: Band) => void)[] = [];
      let cur = at;
      for (const b0 of f.bands) {
        const next = gain();
        if (b0.type === "iir") {
          let coeffs = b0;
          const swap = swapper(cur, next, () => {
            const n = raw.createIIRFilter(coeffs.ff, coeffs.fb);
            return {
              node: nativeOf(n),
              wire: (i, o) => (i.connect(n), n.connect(o.input as unknown as AudioNode)),
            };
          });
          sets.push((b) => {
            if (b.type !== "iir") return;
            if (
              b.ff.every((v, k) => v === coeffs.ff[k]) &&
              b.fb.every((v, k) => v === coeffs.fb[k])
            )
              return;
            coeffs = b;
            swap();
          });
        } else {
          const bq = keep(
            new T.BiquadFilter({ type: b0.type, frequency: b0.hz, gain: b0.db, Q: b0.q }),
          );
          cur.chain(bq, next);
          sets.push((b) => {
            if (b.type === "iir") return;
            rampSafe(bq.frequency, b.hz, true);
            rampSafe(bq.gain, b.db);
            rampSafe(bq.Q, b.q);
          });
        }
        cur = next;
      }
      return [cur, { f, set: (n) => n.kind === "eq" && n.bands.forEach((b, i) => sets[i]?.(b)) }];
    };

    /** A feedback echo line from `at` into `to` (100 % of its echoes): echo n at n × seconds, feedback^(n−1);
     * ping-pong the mono sum's echoes left, right, left. Its setter. */
    const echoLine = (at: Node, to: Node, seconds: number, feedback: number, pingPong: boolean) => {
      // maxDelay 3 s: the longest note (a quarter at 20 bpm) or time
      if (pingPong) {
        // the render's taps: the mono sum left at t, 3t…, right at 2t, 4t…, each × feedback
        const mono = gain();
        mono.channelCount = 1; // the speakers down-mix: (L + R) / 2
        mono.channelCountMode = "explicit";
        const l = keep(new T.Delay(seconds, 3));
        const r = keep(new T.Delay(seconds, 3));
        const lr = gain(feedback);
        const rl = gain(feedback);
        const merge = keep(new T.Merge());
        at.chain(mono, l);
        l.chain(lr, r);
        r.chain(rl, l);
        l.connect(merge, 0, 0);
        r.connect(merge, 0, 1);
        merge.connect(to);
        return (s: number, fb: number) => {
          l.delayTime.value = r.delayTime.value = s;
          lr.gain.value = rl.gain.value = fb;
        };
      }
      const fd = keep(new T.FeedbackDelay({ delayTime: seconds, feedback, wet: 1, maxDelay: 3 }));
      at.chain(fd, to);
      return (s: number, fb: number) => {
        fd.delayTime.value = s;
        fd.feedback.value = fb;
      };
    };

    /** Taps (a Feedback lane, render.go taps): a cascade of `n` delays of `seconds`, tap k × feedback(t)^k; the
     * tap gains to move. */
    const tapLine = (at: Node, to: Node, seconds: number, n: number, pingPong: boolean) => {
      let src: Node = at;
      if (pingPong) {
        const mono = gain();
        mono.channelCount = 1;
        mono.channelCountMode = "explicit";
        at.connect(mono);
        src = mono;
      }
      const merge = pingPong ? keep(new T.Merge()) : null;
      merge?.connect(to);
      const taps: Gain[] = [];
      for (let k = 0; k < n; k++) {
        const d = keep(new T.Delay(seconds, 3));
        src.connect(d);
        const g = gain(1);
        d.connect(g);
        if (merge) g.connect(merge, 0, k % 2);
        else g.connect(to);
        taps.push(g);
        src = d;
      }
      return taps;
    };

    const out = gain();
    out.toDestination();
    const ref = gain(0);
    ref.toDestination();
    const sum = gain();
    const masterGain = gain(plan.master.gain);
    const a = gain(1);
    const b = gain(0);
    const loud = gain(1);
    let masterEq: FxNode | null = null;
    if (plan.master.eq) {
      const [eqOut, node] = eqChain(sum, { kind: "eq", bands: plan.master.eq });
      eqOut.connect(masterGain);
      masterEq = node;
    } else sum.connect(masterGain);
    masterGain.connect(a);
    a.connect(out);
    let limiter: Built["limiter"] = null;
    masterGain.connect(loud);
    if (plan.master.limiter) {
      limiter = {
        c: keep(new T.Compressor(plan.master.limiter)),
        undo: gain(plan.master.limiter.undo),
      };
      loud.chain(limiter.c, limiter.undo, b);
    } else loud.connect(b);
    b.connect(out);
    const meter = keep(new T.Analyser({ type: "waveform", size: 1024, channels: 2 }));
    const fft = keep(new T.Analyser({ type: "fft", size: 256 }));
    out.connect(meter);
    out.connect(fft);
    // loudness: K-weighting (a +4 dB shelf at 1.68 kHz and a 38 Hz high-pass) on the mix before the master's
    // loudness gain (B adds that gain to the reading)
    const k1 = keep(new T.Filter({ type: "highshelf", frequency: 1681, gain: 4, rolloff: -12 }));
    const k2 = keep(new T.Filter({ type: "highpass", frequency: 38, Q: 0.5, rolloff: -12 }));
    const kMeter = keep(new T.Analyser({ type: "waveform", size: 2048, channels: 2 }));
    masterGain.chain(k1, k2, kMeter);
    const meters = (at: Node) => {
      // 1024 samples (~21 ms at 48 kHz) covers a frame's worth between reads, so peaks are not missed
      const m = keep(new T.Analyser({ type: "waveform", size: 1024, channels: 2 }));
      // the strip's mini spectrum: a small FFT (64 bins) is plenty for 14 bars
      const f = keep(new T.Analyser({ type: "fft", size: 256 }));
      at.connect(m);
      at.connect(f);
      return [m, f] as const;
    };

    // the FX buses: their sends summed → the effect → EQ → fader → mute → the master's sum
    const fxs: Built["fx"] = new Map();
    for (const f of plan.fx) {
      const input = gain();
      const wet = gain();
      const e = f.effect;
      let setFx: BusNodes["set"] = () => undefined;
      let startFx: BusNodes["start"] = () => undefined;
      let stopFx = () => undefined as void;
      if (e.kind === "reverb") {
        // dry (1 − mix) and wet (mix), a convolver on the room's impulse at its size; a Size lane: two, at its
        // lowest and highest, blended by where the lane is between them (render.go reverbLanes)
        const dry = gain(1 - e.mix);
        const w = gain(e.mix);
        input.connect(dry);
        dry.connect(wet);
        w.connect(wet);
        const blends: Gain[] = [];
        const cur = { room: e.room, size: e.size, sizes: e.sizes };
        const swaps = (e.sizes ?? [e.size]).map((_, j) => {
          const g = gain(e.sizes && j ? 0 : 1);
          blends.push(g);
          g.connect(w);
          return swapper(input, g, () => {
            const c = new T.Convolver({
              url: new T.ToneAudioBuffer(this.ir(cur.room, cur.sizes ? cur.sizes[j] : cur.size)),
              normalize: false,
            });
            return { node: c, wire: (i, o) => i.chain(c, o) };
          });
        });
        setFx = (n) => {
          if (n.kind !== "reverb") return;
          if (!f.lanes["fx:mix"]) {
            dry.gain.rampTo(1 - n.mix, 0.02);
            w.gain.rampTo(n.mix, 0.02);
          }
          const moved = n.sizes
            ? n.sizes[0] !== cur.sizes?.[0] || n.sizes[1] !== cur.sizes?.[1]
            : n.size !== cur.size;
          if (n.room !== cur.room || moved) {
            Object.assign(cur, { room: n.room, size: n.size, sizes: n.sizes });
            swaps.forEach((s) => s());
          }
        };
        startFx = (p, now, t0, dur) => {
          const mix = p.lanes["fx:mix"];
          if (mix) {
            const pts = laneRamps(mix, "fx:mix", t0, dur);
            ramp(w.gain, pts, now);
            ramp(
              dry.gain,
              pts.map(([t, v]) => [t, 1 - v]),
              now,
            );
          }
          const sz = p.lanes["fx:size"];
          const sizes = p.effect.kind === "reverb" ? p.effect.sizes : null;
          if (sz && sizes && blends.length === 2 && sizes[1] > sizes[0]) {
            const k = (v: number) =>
              Math.max(0, Math.min(1, (v - sizes[0]) / (sizes[1] - sizes[0])));
            const pts = laneRamps(sz, "fx:size", t0, dur, 8, k);
            ramp(blends[1].gain, pts, now);
            ramp(
              blends[0].gain,
              pts.map(([t, v]) => [t, 1 - v]),
              now,
            );
          }
        };
        stopFx = () => {
          [dry.gain, w.gain, ...blends.map((g) => g.gain)].forEach((p) =>
            p.cancelScheduledValues(0),
          );
        };
      } else if (e.kind === "delay") {
        // at full wet; a Time lane: the input cut where the time steps, each part echoed on a line at its own time
        // (earlier echoes keep theirs); a Feedback lane: taps, echo n at feedback(t)^n (render.go delayLanes)
        const times = e.times ?? [e.seconds];
        const gates = times.map(() => gain(e.times ? 0 : 1));
        const lines = times.map((s, j) => {
          input.connect(gates[j]);
          return e.taps
            ? { taps: tapLine(gates[j], wet, s, e.taps, e.pingPong), set: null }
            : { taps: [] as Gain[], set: echoLine(gates[j], wet, s, e.feedback, e.pingPong) };
        });
        const tapGains = (fb: number) =>
          lines.forEach((l) => l.taps.forEach((g, k) => (g.gain.value = fb ** k)));
        if (e.taps) tapGains(e.feedback);
        setFx = (n) => {
          if (n.kind !== "delay") return;
          if (!e.times) lines[0].set?.(n.seconds, n.feedback);
          else lines.forEach((l) => l.set?.(times[lines.indexOf(l)], n.feedback));
          if (!f.lanes["fx:feedback"] && n.taps) tapGains(n.feedback);
        };
        startFx = (p, now, t0, dur) => {
          const tl = p.lanes["fx:time"];
          if (tl && e.times)
            times.forEach((s, j) =>
              ramp(
                gates[j].gain,
                laneRamps(tl, "fx:time", t0, dur, 0, (v) => +(v / 1000 === s)),
                now,
                true,
              ),
            );
          const fb = p.lanes["fx:feedback"];
          if (fb)
            for (const l of lines)
              l.taps.forEach((g, k) =>
                ramp(
                  g.gain,
                  laneRamps(fb, "fx:feedback", t0, dur, 8, (v) => (v / 100) ** k),
                  now,
                ),
              );
        };
        stopFx = () => {
          gates.forEach((g) => g.gain.cancelScheduledValues(0));
          lines.forEach((l) => l.taps.forEach((g) => g.gain.cancelScheduledValues(0)));
        };
      } else {
        // the chorus: a voice a channel, a delay a cosine LFO moves (chorusBase, chorusAmp), the right's × −1
        const split = keep(new T.Split());
        const merge = keep(new T.Merge());
        input.connect(split);
        const voices = [0, 1].map((c) => {
          const d = keep(new T.Delay(chorusBase(e.depth), 0.05));
          const amp = gain((c ? -1 : 1) * chorusAmp(e.depth));
          amp.connect(d.delayTime);
          split.connect(d, c, 0);
          d.connect(merge, 0, c);
          return { d, amp };
        });
        merge.connect(wet);
        let osc: OscillatorNode | null = null;
        let depth = e.depth;
        const setDepth = (v: number) =>
          voices.forEach(({ d, amp }, c) => {
            d.delayTime.rampTo(chorusBase(v), 0.02);
            amp.gain.rampTo((c ? -1 : 1) * chorusAmp(v), 0.02);
          });
        setFx = (n) => {
          if (n.kind !== "chorus") return;
          if (!f.lanes["fx:depth"] && n.depth !== depth) setDepth((depth = n.depth));
          if (osc && !f.lanes["fx:rate"]) osc.frequency.setValueAtTime(n.rate, raw.currentTime);
        };
        startFx = (p, now, t0, dur) => {
          stopFx();
          const rl = p.lanes["fx:rate"];
          const ph = chorusPhase(e.rate, rl, t0);
          const o = raw.createOscillator();
          o.setPeriodicWave(
            raw.createPeriodicWave([0, Math.cos(ph)], [0, -Math.sin(ph)], {
              disableNormalization: true,
            }),
          );
          o.frequency.setValueAtTime(rl ? laneValueAt(rl, t0, true) : e.rate, now);
          if (rl)
            laneRamps(rl, "fx:rate", t0, dur).forEach(([dt, v], i) =>
              i ? o.frequency.setValueAtTime(v, now + dt) : undefined,
            );
          voices.forEach(({ amp }) => o.connect(amp.input as unknown as AudioNode));
          o.start(now);
          osc = o;
          const dl = p.lanes["fx:depth"];
          if (dl)
            voices.forEach(({ d, amp }, c) => {
              ramp(d.delayTime, laneRamps(dl, "fx:depth", t0, dur, 8, chorusBase), now);
              ramp(
                amp.gain,
                laneRamps(dl, "fx:depth", t0, dur, 8, (v) => (c ? -1 : 1) * chorusAmp(v)),
                now,
              );
            });
        };
        stopFx = () => {
          try {
            osc?.stop();
          } catch {
            /* not started */
          }
          osc?.disconnect();
          osc = null;
          voices.forEach(({ d, amp }) => {
            d.delayTime.cancelScheduledValues(0);
            amp.gain.cancelScheduledValues(0);
          });
        };
        keep({ dispose: () => stopFx() });
      }
      let at: Gain = wet;
      let eq: FxNode | null = null;
      if (f.eq) [at, eq] = eqChain(wet, { kind: "eq", bands: f.eq });
      const fader = gain(f.gain);
      const mute = gain(f.on ? 1 : 0);
      at.chain(fader, mute, sum);
      const [m, ff] = meters(mute);
      fxs.set(f.id, {
        input,
        fader,
        mute,
        meter: m,
        fft: ff,
        eq,
        set: setFx,
        start: startFx,
        stop: () => (stopFx(), fader.gain.cancelScheduledValues(0)),
      });
    }

    // tracks and groups: input → inserts → mute → [pre sends] → fader → pan → out (a group's input or the sum);
    // post sends after the pan
    const strips: Built["strips"] = new Map();
    const all = [...plan.tracks, ...plan.groups];
    for (const t of all) strips.set(t.id, this.strip(t, gain, keep, eqChain, echoLine, meters));
    // a keyed compressor's second input: its key's pre-fader tap (strip order does not matter, as ffmpeg's labels)
    for (const n of strips.values())
      for (const k of n.keyIns) {
        const src = strips.get(k.key);
        if (src) src.keyTap.connect(k.node, 0, 1);
      }
    for (const t of all) {
      const n = strips.get(t.id)!;
      n.panner.connect(t.out ? (strips.get(t.out)?.input ?? sum) : sum);
      for (const s of t.sends) {
        const g = n.sends.get(s.bus)!;
        g.connect(fxs.get(s.bus)!.input);
      }
    }
    this.built = {
      dispose: () => own.forEach((n) => n.dispose()),
      strips,
      fx: fxs,
      masterEq,
      masterGain,
      limiter,
      loud,
      a,
      b,
      out,
      ref,
      meter,
      fft,
      kMeter,
    };
    this.shape = shapeOf(plan);
    this.motion = motionOf(plan);
    this.masterValues();
    this.wireMonitor();
    if (was != null) this.start(was);
  }

  /** One track's or group's strip, wired up to its pan (its out and sends' targets wired by rebuild). */
  private strip(
    t: StripPlan,
    gain: (g?: number) => Gain,
    keep: <N extends { dispose: () => void }>(n: N) => N,
    eqChain: (at: Gain, f: Extract<Fx, { kind: "eq" }>) => [Gain, FxNode],
    echoLine: (
      at: Node,
      to: Node,
      s: number,
      fb: number,
      pp: boolean,
    ) => (s: number, fb: number) => void,
    meters: (at: Node) => readonly [import("tone").Analyser, import("tone").Analyser],
  ): StripNodes {
    const T = this.T;
    const input = gain();
    let at: Gain = input;
    const fx: FxNode[] = [];
    const keyIns: StripNodes["keyIns"] = [];
    let delayMix: StripNodes["delayMix"] = null;
    for (const f of t.chain) {
      if (f.kind === "eq") {
        const [o, node] = eqChain(at, f);
        at = o;
        fx.push(node);
      } else if (f.kind === "compressor" && f.key && this.keyed) {
        const node = this.worklet("keyed-comp", {
          numberOfInputs: 2,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        keep({ dispose: () => ((node.port.onmessage = null), node.disconnect()) });
        node.port.postMessage(f.keyed);
        let gr = 0;
        node.port.onmessage = (e: MessageEvent<number>) => (gr = e.data);
        const out = gain();
        at.connect(node, 0, 0);
        node.connect(out.input as unknown as AudioNode);
        at = out;
        keyIns.push({ key: f.key, node });
        fx.push({
          f,
          set: (n) => n.kind === "compressor" && node.port.postMessage(n.keyed),
          gr: () => gr,
        });
      } else if (f.kind === "compressor") {
        const c = keep(new T.Compressor(f.p));
        const mk = gain(f.p.makeup);
        at.chain(c, mk);
        at = mk;
        fx.push({
          f,
          set: (n) => {
            if (n.kind !== "compressor") return;
            c.threshold.value = n.p.threshold;
            c.ratio.value = n.p.ratio;
            mk.gain.value = n.p.makeup;
          },
          gr: () => c.reduction,
        });
      } else if (f.kind === "delay") {
        const dry = gain(1 - f.mix);
        const wet = gain(f.mix);
        const join = gain();
        at.connect(dry);
        const setDelay = echoLine(at, wet, f.seconds, f.feedback, f.pingPong);
        dry.connect(join);
        wet.connect(join);
        at = join;
        delayMix = { dry, wet };
        fx.push({ f, set: (n) => n.kind === "delay" && setDelay(n.seconds, n.feedback) });
      } else {
        const c = keep(new T.Compressor(f.p));
        const undo = gain(f.p.undo);
        at.chain(c, undo);
        at = undo;
        fx.push({
          f,
          set: (n) => {
            if (n.kind !== "limiter") return;
            c.threshold.value = n.p.threshold;
            c.release.value = n.p.release;
            undo.gain.value = n.p.undo;
          },
          gr: () => c.reduction,
        });
      }
    }
    // the key tap: after the inserts, before mute and fader (README, Mixer: sidechain); solo never silences it
    const keyTap = gain(t.keys ? 1 : 0);
    at.connect(keyTap);
    // mute before the fader: a pre send is silent with its strip (render: a muted strip plays nothing)
    const mute = gain(t.on ? 1 : 0);
    const fader = gain(t.gain);
    const panner = keep(new T.Panner(t.pan));
    at.chain(mute, fader, panner);
    const sends = new Map<string, Gain>();
    for (const s of t.sends) {
      const g = gain(s.gain);
      (s.pre ? mute : panner).connect(g);
      sends.set(s.bus, g);
    }
    const [meter, fft] = meters(panner);
    return { input, fader, mute, panner, sends, fx, keyTap, keyIns, meter, fft, delayMix };
  }

  /** Plays from `at` (absent: where it is). */
  async play(at = this.time) {
    await this.T.start();
    if (!this.built) this.rebuild();
    this.loudSum = 0;
    this.loudN = 0;
    this.start(at);
  }

  private start(at: number) {
    const T = this.T;
    const plan = this.plan;
    const b = this.built;
    if (!plan || !b) return;
    this.stopPlayers();
    const now = T.now() + 0.05;
    this.from = Math.max(0, at);
    this.startedAt = now;
    this.playing = true;
    const t0 = this.from;
    const dur = Math.max(0.1, plan.end - t0);
    for (const t of plan.tracks) {
      const n = b.strips.get(t.id);
      if (!n) continue;
      for (const [k, c] of t.clips.entries()) {
        const heard = this.previews.get(c.id); // a version heard, not saved (Versions' row)
        // API 1.174: a stretched clip plays its ready version from in × ratio; until then its take at 1×, cut at its
        // span's out and its new end
        const version = !heard && c.stretch ? t.plays[c.id] : undefined;
        const take = heard ?? version ?? c.take_id;
        const buf = this.buffers.get(take);
        const [xin, xout] = xfades(t.clips, k);
        const end = clipEnd(c) + xout / 2;
        if (!buf || end <= t0) continue;
        const g = new T.Gain(0);
        const p = new T.Player(new T.ToneAudioBuffer(buf));
        p.chain(g, n.input);
        const env = clipEnvelope(c, t0, xin, xout);
        for (const [i, [dt, v]] of env.entries())
          if (i === 0) g.gain.setValueAtTime(v, now + dt);
          else g.gain.linearRampToValueAtTime(v, now + dt);
        const s = Math.max(c.at - xin / 2, t0);
        if (version) p.start(now + (s - t0), c.in * ratioOf(c) + (s - c.at), end - s);
        else if (c.stretch && !heard) {
          const from = c.in + (s - c.at);
          const d = Math.min(end - s, c.out + xout / 2 - from);
          if (d > 0) p.start(now + (s - t0), from, d);
        } else p.start(now + (s - t0), c.in + (s - c.at), end - s);
        this.players.push({
          stop: () => p.stop(),
          dispose: () => (p.dispose(), g.dispose()),
        });
      }
    }
    // automation: the rest of each lane as ramps between its corners (a few events per point); a control whose lane is
    // gone keeps its static value (set() puts it back)
    for (const t of [...plan.tracks, ...plan.groups]) {
      const n = b.strips.get(t.id);
      if (!n) continue;
      laneParams(n).forEach((p) => p?.cancelScheduledValues(0));
      const lanes: [Lane, Param | undefined][] = [
        ["volume", n.fader.gain],
        ["pan", n.panner.pan],
        ...[...n.sends].map(([bus, g]): [Lane, Param] => [`send:${bus}`, g.gain]),
      ];
      for (const [lane, param] of lanes) {
        const pts = t.lanes[lane];
        if (pts && param) ramp(param, laneRamps(pts, lane, t0, dur), now);
      }
      const dl = t.lanes.delay;
      if (dl && n.delayMix) {
        const wet = laneRamps(dl, "delay", t0, dur);
        ramp(n.delayMix.wet.gain, wet, now);
        ramp(
          n.delayMix.dry.gain,
          wet.map(([x, w]) => [x, 1 - w]),
          now,
        );
      }
    }
    for (const f of plan.fx) {
      const n = b.fx.get(f.id);
      if (!n) continue;
      n.stop();
      if (f.lanes.volume) ramp(n.fader.gain, laneRamps(f.lanes.volume, "volume", t0, dur), now);
      n.start(f, now, t0, dur);
    }
    const refBuf = plan.master.reference && this.buffers.get(plan.master.reference);
    if (refBuf && t0 < refBuf.duration) {
      const p = new T.Player(new T.ToneAudioBuffer(refBuf));
      p.connect(b.ref);
      p.start(now, t0);
      this.players.push({ stop: () => p.stop(), dispose: () => p.dispose() });
    }
  }

  private stopPlayers() {
    for (const p of this.players) {
      try {
        p.stop();
      } catch {
        /* not started */
      }
      p.dispose();
    }
    this.players = [];
  }

  pause() {
    if (!this.playing) return;
    this.from = this.time;
    this.playing = false;
    this.stopPlayers();
    // the lanes' curves stop where they are: the static values back
    this.built?.strips.forEach((n) => laneParams(n).forEach((p) => p?.cancelScheduledValues(0)));
    this.built?.fx.forEach((n) => n.stop());
    if (this.plan) this.set(this.plan); // the static values back
  }

  seek(t: number) {
    if (this.playing) this.start(t);
    else this.from = Math.max(0, t);
  }

  /** The meters now. */
  read(): Levels {
    const b = this.built;
    const peak = (a: import("tone").Analyser): [number, number] => {
      const v = a.getValue();
      const chs = Array.isArray(v) ? v : [v, v];
      return chs.slice(0, 2).map((ch) => ch.reduce((m, x) => Math.max(m, Math.abs(x)), 0)) as [
        number,
        number,
      ];
    };
    const tracks: Levels["tracks"] = {};
    const gr: Levels["gr"] = {};
    if (!b)
      return {
        time: this.time,
        tracks,
        master: [0, 0],
        spectrum: [],
        spectra: {},
        lufs: null,
        tp: -Infinity,
        gr,
      };
    b.strips.forEach((n, id) => {
      for (const x of n.fx)
        if (x.gr && (x.f.kind === "compressor" || x.f.kind === "limiter"))
          (gr[id] ??= {})[x.f.kind] = this.playing ? x.gr() : 0;
    });
    if (b.limiter) gr.master = { limiter: this.playing ? b.limiter.c.reduction : 0 };
    const meters: [string, { meter: import("tone").Analyser; fft: import("tone").Analyser }][] = [
      ...b.strips,
      ...b.fx,
    ];
    for (const [id, n] of meters) tracks[id] = this.playing ? peak(n.meter) : [0, 0];
    const master = this.playing ? peak(b.meter) : ([0, 0] as [number, number]);
    if (this.playing) {
      const k = b.kMeter.getValue() as Float32Array[];
      const ms = k.reduce((s, ch) => s + ch.reduce((a, x) => a + x * x, 0) / ch.length, 0);
      if (ms > 1e-7) {
        this.loudSum += ms;
        this.loudN++;
      }
    }
    const spectrum = this.playing ? bands(b.fft.getValue() as Float32Array, 19) : [];
    const spectra: Levels["spectra"] = {};
    if (this.playing)
      for (const [id, n] of meters) spectra[id] = bands(n.fft.getValue() as Float32Array, 14);
    const lufs = this.measured();
    const master_ = this.ab === "master";
    if (master_) b.loud.gain.rampTo(dbToGain(this.offset()), 0.2);
    return {
      time: this.time,
      tracks,
      master,
      spectrum,
      spectra,
      lufs: lufs == null ? null : lufs + (master_ ? this.offset() : 0),
      tp: gainToDb(Math.max(...master)),
      gr,
    };
  }

  dispose() {
    this.stopPlayers();
    this.built?.fx.forEach((n) => n.stop());
    this.built?.dispose();
    this.built = null;
  }
}
