// The Mixer's live engine (plan 64 phase 4): the mix document as a Web Audio graph on Tone.js, loaded only in the
// browser on the Mixer page. Two parts: `planOf` turns a document into a plain graph plan (what plays where, each
// effect's numbers), and `MixEngine` builds that plan from Tone nodes, plays it, follows automation and reads the
// meters. Every number goes through the mapping below, which is the render's twin: each function says the ffmpeg
// filter and arguments the offline render (phase 5) uses for the same sound (docs/plan/64-mixer-candidate.md, "Live
// engine mapping").
import type { Clip, Lane, MixDoc, Point, Track } from "@/lib/mixer";
import { audible, clipEnd, lengthOf } from "@/lib/mixer";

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

/** The EQ's three biquads (RBJ cookbook, as BiquadFilterNode and ffmpeg's biquads both are): a low shelf and a high
 * shelf with slope 1, a peak with Q 1. ffmpeg: `lowshelf=f=<hz>:t=s:w=1:g=<db>,equalizer=f=<hz>:t=q:w=1:g=<db>,
 * highshelf=f=<hz>:t=s:w=1:g=<db>`. */
export type Band = {
  type: "lowshelf" | "peaking" | "highshelf";
  hz: number;
  db: number;
  q: number;
};
export const EQ_Q = 1;
export function eqBands(e: NonNullable<Track["eq"]>): Band[] {
  return [
    { type: "lowshelf", hz: e.low_hz, db: e.low_db, q: EQ_Q },
    { type: "peaking", hz: e.mid_hz, db: e.mid_db, q: EQ_Q },
    { type: "highshelf", hz: e.high_hz, db: e.high_db, q: EQ_Q },
  ];
}
export const eqFilter = (e: NonNullable<Track["eq"]>) =>
  `lowshelf=f=${e.low_hz}:t=s:w=1:g=${e.low_db},equalizer=f=${e.mid_hz}:t=q:w=${EQ_Q}:g=${e.mid_db},highshelf=f=${e.high_hz}:t=s:w=1:g=${e.high_db}`;

/** The compressor as the render's (plan 64 Render mapping, normative): threshold, ratio, a fixed 3 ms attack, 250 ms
 * release, then make-up gain; ffmpeg's knee 8 is a ratio around the threshold, 20·log10(8) ≈ 18 dB wide here.
 * ffmpeg: `acompressor=threshold=<amp>:ratio=<r>:attack=3:release=250:makeup=<amp>:knee=8:link=maximum:detection=peak`. */
export const COMP = { attack: 0.003, release: 0.25, knee: 18.0618 };
export function compressorParams(c: NonNullable<Track["compressor"]>) {
  return {
    threshold: c.threshold_db,
    ratio: c.ratio,
    knee: COMP.knee,
    attack: COMP.attack,
    release: COMP.release,
    makeup: dbToGain(c.makeup_db),
  };
}
export const compressorFilter = (c: NonNullable<Track["compressor"]>) =>
  `acompressor=threshold=${+Math.max(dbToGain(c.threshold_db), 0.000976563).toFixed(6)}:ratio=${c.ratio}:attack=3:release=250:makeup=${+dbToGain(c.makeup_db).toFixed(6)}:knee=8:link=maximum:detection=peak`;

/** A limiter (a track's and the master's): ratio 20, hard knee, 5 ms attack, its release, its ceiling as the
 * threshold. ffmpeg: `alimiter=limit=<amp>:attack=5:release=<ms>:level=false:latency=true`. The live one is a fast compressor
 * (no look-ahead): it may let a transient through that the render's catches. */
export function limiterParams(l: { ceiling_db: number; release_ms: number }) {
  return {
    threshold: l.ceiling_db,
    ratio: 20,
    knee: 0,
    attack: 0.005,
    release: l.release_ms / 1000,
  };
}
export const limiterFilter = (l: { ceiling_db: number; release_ms: number }) =>
  `alimiter=limit=${+dbToGain(l.ceiling_db).toFixed(6)}:attack=5:release=${l.release_ms}:level=false:latency=true`;

/** A note's length at a tempo (bpm absent: 120); a dotted eighth is ¾ of a beat. */
const BEATS: Record<string, number> = { "1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25 };
export function delaySeconds(d: NonNullable<Track["delay"]>, bpm = 120): number {
  return d.note ? (60 / bpm) * BEATS[d.note] : (d.time_ms ?? 250) / 1000;
}
/** The delay's echoes: a feedback line is the sum of taps at n × time, each `feedback`^(n−1) of the input, down to
 * −60 dB (at most 32, the render's MaxTaps); ping-pong puts odd taps left and even taps right. The live engine runs the feedback line (the
 * same sum); the render writes these taps (`adelay` + `volume` per tap, `amix normalize=0`), the wet sum at `mix`
 * and the dry at 1 − `mix`. */
export function delayTaps(d: NonNullable<Track["delay"]>, bpm = 120) {
  const t = delaySeconds(d, bpm);
  const fb = d.feedback / 100;
  const taps: { at: number; gain: number; side: "both" | "left" | "right" }[] = [];
  for (let n = 1, g = 1; n <= 32 && g >= 0.001; n++, g *= fb)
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
 * exponential fall to −60 dB at `decay`, after `pre` of silence, scaled so its energy is 1 per channel. The render
 * writes the same impulse to a WAV and convolves with `afir=gtype=none` (the bus at 100 % wet). */
export function reverbImpulse(
  kind: keyof typeof ROOMS,
  rate: number,
): [Float32Array, Float32Array] {
  const { decay, pre } = ROOMS[kind];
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

/** A lane's value at `t`: linear between points, held before the first and after the last. */
export function laneValueAt(points: Point[], t: number): number {
  if (!points.length) return 0;
  if (t <= points[0].t) return points[0].v;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (t <= b.t) return b.t === a.t ? b.v : a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v);
  }
  return points[points.length - 1].v;
}
/** What a lane drives: volume the fader (dB → amplitude), pan the panner (−1..1), reverb the send (dB → amplitude),
 * delay the delay's mix (0..1). The render's `volume=eval=frame` expression interpolates the lane's own units the same
 * way (linear between points), then maps. */
export const laneMap: Record<Lane, (v: number) => number> = {
  volume: dbToGain,
  pan: (v) => v / 100,
  reverb: dbToGain,
  delay: (v) => v / 100,
};
/** The lane from `from` for `dur` seconds as a curve of `rate` values a second, mapped (setValueCurveAtTime). */
export function laneCurve(points: Point[], lane: Lane, from: number, dur: number, rate = 50) {
  const n = Math.max(2, Math.ceil(dur * rate) + 1);
  return Float32Array.from({ length: n }, (_, i) =>
    laneMap[lane](laneValueAt(points, from + (i * dur) / (n - 1))),
  );
}

/** A clip's level over time from `t0`: [seconds after t0, amplitude] corners of its fades (linear, as `afade`'s
 * default `tri`). ffmpeg: `afade=t=in:d=<fi>,afade=t=out:st=<len−fo>:d=<fo>` on the clip, then `volume=<gain_db>dB`. */
export function clipEnvelope(c: Clip, t0: number): [number, number][] {
  const g = dbToGain(c.gain_db ?? 0);
  const end = clipEnd(c);
  const fi = c.fade_in ?? 0;
  const fo = c.fade_out ?? 0;
  const at = (t: number) => {
    let k = 1;
    if (fi > 0 && t < c.at + fi) k = Math.min(k, (t - c.at) / fi);
    if (fo > 0 && t > end - fo) k = Math.min(k, (end - t) / fo);
    return g * Math.max(0, k);
  };
  const corners = [Math.max(t0, c.at), c.at + fi, end - fo, end].filter(
    (t, i, all) => t >= Math.max(t0, c.at) && t <= end && all.indexOf(t) === i,
  );
  return corners.sort((a, b) => a - b).map((t) => [t - t0, at(t)]);
}

/** The master's live loudness: the gain that brings the measured loudness to the target, within ±24 dB (null target,
 * or nothing measured yet: none). The render runs two-pass `loudnorm=I=<target>:TP=-1:LRA=11` instead. */
export const loudnessOffset = (target: number | null | undefined, measured: number | null) =>
  target == null || measured == null ? 0 : Math.max(-24, Math.min(24, target - measured));

// ------------------------------------------------------------------ the graph plan

export type Fx =
  | { kind: "eq"; bands: Band[] }
  | { kind: "compressor"; p: ReturnType<typeof compressorParams> }
  | { kind: "delay"; seconds: number; feedback: number; mix: number; pingPong: boolean }
  | { kind: "limiter"; p: ReturnType<typeof limiterParams> };
export type TrackPlan = {
  id: string;
  /** muted, or not soloed while another is: silent */
  on: boolean;
  gain: number;
  pan: number;
  /** the inserts in order: EQ, compressor, delay, limiter (bypassed ones left out) */
  chain: Fx[];
  /** the post-fader send to the reverb bus (amplitude), null: no send */
  send: number | null;
  clips: Clip[];
  lanes: Partial<Record<Lane, Point[]>>;
};
export type GraphPlan = {
  tracks: TrackPlan[];
  room: keyof typeof ROOMS;
  master: {
    gain: number;
    limiter: ReturnType<typeof limiterParams> | null;
    lufs: number | null;
    reference: string | null;
  };
  end: number;
};

/** The document as a graph: per track its inserts, fader, pan and send; the bus; the master. */
export function planOf(d: MixDoc): GraphPlan {
  const bpm = d.bpm ?? 120;
  return {
    tracks: d.tracks.map((t) => {
      const chain: Fx[] = [];
      if (t.eq?.on) chain.push({ kind: "eq", bands: eqBands(t.eq) });
      if (t.compressor?.on) chain.push({ kind: "compressor", p: compressorParams(t.compressor) });
      if (t.delay?.on)
        chain.push({
          kind: "delay",
          seconds: delaySeconds(t.delay, bpm),
          feedback: t.delay.feedback / 100,
          mix: t.delay.mix / 100,
          pingPong: t.delay.ping_pong,
        });
      if (t.limiter?.on) chain.push({ kind: "limiter", p: limiterParams(t.limiter) });
      return {
        id: t.id,
        on: audible(d, t),
        gain: dbToGain(t.gain_db),
        pan: t.pan / 100,
        chain,
        send: t.reverb?.on ? dbToGain(t.reverb.send_db) : null,
        clips: t.clips,
        lanes: { ...(t.automation ?? {}) },
      };
    }),
    room: d.reverb_kind,
    master: {
      gain: dbToGain(d.master.gain_db),
      limiter: d.master.limiter?.on ? limiterParams(d.master.limiter) : null,
      lufs: d.master.lufs ?? null,
      reference: d.master.reference?.take_id ?? null,
    },
    end: lengthOf(d),
  };
}

/** What needs the graph built again (anything else is a value set on a live node): the tracks, their inserts and
 * sends by kind, their clips and lanes, the room, the master's limiter and reference. */
export const shapeOf = (p: GraphPlan) =>
  JSON.stringify([
    p.tracks.map((t) => [
      t.id,
      t.chain.map((f) => f.kind + (f.kind === "delay" ? +f.pingPong : "")),
      t.send != null,
      t.clips,
      t.lanes,
    ]),
    p.room,
    !!p.master.limiter,
    p.master.reference,
  ]);

// ------------------------------------------------------------------ the engine

type ToneLib = typeof import("tone");
type Node = import("tone").ToneAudioNode;
type Param = import("tone").Param<"gain"> | import("tone").Param<"audioRange">;

/** What the page's meters read each frame. */
export type Levels = {
  time: number;
  /** peak amplitude, left and right, since the last read */
  tracks: Record<string, [number, number]>;
  master: [number, number];
  /** 19 bars, 0..1 */
  spectrum: number[];
  /** integrated loudness of what is heard since Play (null: nothing yet) */
  lufs: number | null;
  /** the loudest sample out, dB */
  tp: number;
  /** gain reduction now, dB (≤ 0): a track's compressor and limiter by track id, `master` the master's limiter */
  gr: Record<string, { compressor?: number; limiter?: number }>;
};

type FxNode = { f: Fx; set: (f: Fx) => void; gr?: () => number };
type Built = {
  dispose: () => void;
  tracks: Map<
    string,
    {
      input: Node;
      fader: import("tone").Gain;
      mute: import("tone").Gain;
      panner: import("tone").Panner;
      send: import("tone").Gain | null;
      fx: FxNode[];
      meter: import("tone").Analyser;
      delayMix: { dry: import("tone").Gain; wet: import("tone").Gain } | null;
    }
  >;
  masterGain: import("tone").Gain;
  limiter: import("tone").Compressor | null;
  loud: import("tone").Gain;
  a: import("tone").Gain;
  b: import("tone").Gain;
  out: import("tone").Gain;
  ref: import("tone").Gain;
  meter: import("tone").Analyser;
  fft: import("tone").Analyser;
  kMeter: import("tone").Analyser;
};

/** The live mix: build from a plan, play from a time, read the meters. */
export class MixEngine {
  private buffers = new Map<string, AudioBuffer>();
  private loading = new Map<string, Promise<void>>();
  private built: Built | null = null;
  private plan: GraphPlan | null = null;
  private shape = "";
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

  private constructor(private T: ToneLib) {}

  static async create(): Promise<MixEngine> {
    return new MixEngine(await import("tone"));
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
    await Promise.all(
      Object.entries(takes).map(([id, t]) => {
        if (this.buffers.has(id)) return;
        let p = this.loading.get(id);
        if (!p) {
          p = fetch(t.url)
            .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
            .then((b) => ctx.decodeAudioData(b))
            .then((b) => void this.buffers.set(id, b))
            .catch(() => undefined);
          this.loading.set(id, p);
        }
        return p;
      }),
    );
    if (this.plan) this.rebuild();
  }

  /** The document now: values set on the live nodes, or the graph built again when its shape changed. */
  set(plan: GraphPlan) {
    const shape = shapeOf(plan);
    this.plan = plan;
    if (!this.built || shape !== this.shape) return this.rebuild();
    for (const t of plan.tracks) {
      const n = this.built.tracks.get(t.id);
      if (!n) continue;
      if (!t.lanes.volume) n.fader.gain.rampTo(t.gain, 0.02);
      n.mute.gain.rampTo(t.on ? 1 : 0, 0.02);
      if (!t.lanes.pan) n.panner.pan.rampTo(t.pan, 0.02);
      if (n.send && t.send != null && !t.lanes.reverb) n.send.gain.rampTo(t.send, 0.02);
      t.chain.forEach((f, i) => n.fx[i]?.set(f));
    }
    this.masterValues();
  }

  private masterValues() {
    const b = this.built;
    const m = this.plan?.master;
    if (!b || !m) return;
    b.masterGain.gain.rampTo(m.gain, 0.02);
    if (b.limiter && m.limiter) {
      b.limiter.threshold.value = m.limiter.threshold;
      b.limiter.release.value = m.limiter.release;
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

  private rebuild() {
    const T = this.T;
    const plan = this.plan;
    if (!plan) return;
    const was = this.playing ? this.time : null;
    this.stopPlayers();
    this.built?.dispose();
    const own: Node[] = [];
    const keep = <N extends Node>(n: N) => (own.push(n), n);
    const gain = (g = 1) => keep(new T.Gain(g));

    const out = gain();
    out.toDestination();
    const ref = gain(0);
    ref.toDestination();
    const sum = gain();
    const masterGain = gain(plan.master.gain);
    const a = gain(1);
    const b = gain(0);
    const loud = gain(1);
    sum.connect(masterGain);
    masterGain.connect(a);
    a.connect(out);
    let limiter: import("tone").Compressor | null = null;
    masterGain.connect(loud);
    if (plan.master.limiter) {
      limiter = keep(new T.Compressor(plan.master.limiter));
      loud.chain(limiter, b);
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

    // the reverb bus: the room's impulse, 100 % wet, into the sum
    const busIn = gain();
    const rate = T.getContext().sampleRate;
    const [l, r] = reverbImpulse(plan.room, rate);
    const ir = T.getContext().createBuffer(2, l.length, rate);
    ir.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
    ir.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
    const conv = keep(new T.Convolver({ url: new T.ToneAudioBuffer(ir), normalize: false }));
    busIn.chain(conv, sum);

    const tracks: Built["tracks"] = new Map();
    for (const t of plan.tracks) {
      const input = gain();
      let at: Node = input;
      const fx: FxNode[] = [];
      let delayMix: { dry: import("tone").Gain; wet: import("tone").Gain } | null = null;
      for (const f of t.chain) {
        if (f.kind === "eq") {
          const fs = f.bands.map((x) =>
            keep(new T.Filter({ type: x.type, frequency: x.hz, gain: x.db, Q: x.q, rolloff: -12 })),
          );
          at.chain(...fs);
          at = fs[2];
          fx.push({
            f,
            set: (n) =>
              n.kind === "eq" &&
              n.bands.forEach((x, i) => {
                fs[i].frequency.value = x.hz;
                fs[i].gain.value = x.db;
              }),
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
          const o = { delayTime: f.seconds, feedback: f.feedback, wet: 1, maxDelay: 2 };
          const d = keep(f.pingPong ? new T.PingPongDelay(o) : new T.FeedbackDelay(o));
          const dry = gain(1 - f.mix);
          const wet = gain(f.mix);
          const join = gain();
          at.connect(dry);
          at.chain(d, wet);
          dry.connect(join);
          wet.connect(join);
          at = join;
          delayMix = { dry, wet };
          fx.push({
            f,
            set: (n) => {
              if (n.kind !== "delay") return;
              d.delayTime.value = n.seconds;
              d.feedback.value = n.feedback;
              if (!t.lanes.delay) {
                dry.gain.value = 1 - n.mix;
                wet.gain.value = n.mix;
              }
            },
          });
        } else {
          const c = keep(new T.Compressor(f.p));
          at.connect(c);
          at = c;
          fx.push({
            f,
            set: (n) => {
              if (n.kind !== "limiter") return;
              c.threshold.value = n.p.threshold;
              c.release.value = n.p.release;
            },
            gr: () => c.reduction,
          });
        }
      }
      const fader = gain(t.gain);
      const mute = gain(t.on ? 1 : 0);
      const panner = keep(new T.Panner(t.pan));
      const tm = keep(new T.Analyser({ type: "waveform", size: 256, channels: 2 }));
      at.chain(fader, mute, panner, sum);
      panner.connect(tm);
      let send: import("tone").Gain | null = null;
      if (t.send != null) {
        send = gain(t.send);
        panner.chain(send, busIn);
      }
      tracks.set(t.id, { input, fader, mute, panner, send, fx, meter: tm, delayMix });
    }
    this.built = {
      dispose: () => own.forEach((n) => n.dispose()),
      tracks,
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
    this.masterValues();
    if (was != null) this.start(was);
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
      const n = b.tracks.get(t.id);
      if (!n) continue;
      for (const c of t.clips) {
        const buf = this.buffers.get(c.take_id);
        const end = clipEnd(c);
        if (!buf || end <= t0) continue;
        const g = new T.Gain(0);
        const p = new T.Player(new T.ToneAudioBuffer(buf));
        p.chain(g, n.input);
        const env = clipEnvelope(c, t0);
        for (const [i, [dt, v]] of env.entries())
          if (i === 0) g.gain.setValueAtTime(v, now + dt);
          else g.gain.linearRampToValueAtTime(v, now + dt);
        const s = Math.max(c.at, t0);
        p.start(now + (s - t0), c.in + (s - c.at), end - s);
        this.players.push({
          stop: () => p.stop(),
          dispose: () => (p.dispose(), g.dispose()),
        });
      }
      // automation: the rest of each lane as one curve on its control
      const lanes: [Lane, Param | undefined][] = [
        ["volume", n.fader.gain],
        ["pan", n.panner.pan],
        ["reverb", n.send?.gain],
      ];
      for (const [lane, param] of lanes) {
        const pts = t.lanes[lane];
        if (!pts || !param) continue;
        param.cancelScheduledValues(0);
        param.setValueCurveAtTime(Array.from(laneCurve(pts, lane, t0, dur)), now, dur);
      }
      const dl = t.lanes.delay;
      if (dl && n.delayMix) {
        const wet = laneCurve(dl, "delay", t0, dur);
        n.delayMix.wet.gain.cancelScheduledValues(0);
        n.delayMix.dry.gain.cancelScheduledValues(0);
        n.delayMix.wet.gain.setValueCurveAtTime(Array.from(wet), now, dur);
        n.delayMix.dry.gain.setValueCurveAtTime(
          Array.from(wet, (w) => 1 - w),
          now,
          dur,
        );
      }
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
    this.built?.tracks.forEach((n) =>
      [
        n.fader.gain,
        n.panner.pan,
        n.send?.gain,
        n.delayMix?.wet.gain,
        n.delayMix?.dry.gain,
      ].forEach((p) => p?.cancelScheduledValues(0)),
    );
    if (this.plan) {
      this.shape = "";
      this.set(this.plan);
    }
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
        lufs: null,
        tp: -Infinity,
        gr,
      };
    b.tracks.forEach((n, id) => {
      for (const x of n.fx)
        if (x.gr && (x.f.kind === "compressor" || x.f.kind === "limiter"))
          (gr[id] ??= {})[x.f.kind] = this.playing ? x.gr() : 0;
    });
    if (b.limiter) gr.master = { limiter: this.playing ? b.limiter.reduction : 0 };
    b.tracks.forEach((n, id) => (tracks[id] = this.playing ? peak(n.meter) : [0, 0]));
    const master = this.playing ? peak(b.meter) : ([0, 0] as [number, number]);
    if (this.playing) {
      const k = b.kMeter.getValue() as Float32Array[];
      const ms = k.reduce((s, ch) => s + ch.reduce((a, x) => a + x * x, 0) / ch.length, 0);
      if (ms > 1e-7) {
        this.loudSum += ms;
        this.loudN++;
      }
    }
    const bins = this.playing ? (b.fft.getValue() as Float32Array) : null;
    const spectrum = Array.from({ length: 19 }, (_, i) => {
      if (!bins) return 0;
      const lo = Math.floor(2 ** ((i / 19) * Math.log2(bins.length)));
      const hi = Math.max(lo + 1, Math.floor(2 ** (((i + 1) / 19) * Math.log2(bins.length))));
      let m = -Infinity;
      for (let j = lo; j < hi; j++) m = Math.max(m, bins[j]);
      return Math.max(0, Math.min(1, (m + 90) / 90));
    });
    const lufs = this.measured();
    const master_ = this.ab === "master";
    if (master_) b.loud.gain.rampTo(dbToGain(this.offset()), 0.2);
    return {
      time: this.time,
      tracks,
      master,
      spectrum,
      lufs: lufs == null ? null : lufs + (master_ ? this.offset() : 0),
      tp: gainToDb(Math.max(...master)),
      gr,
    };
  }

  dispose() {
    this.stopPlayers();
    this.built?.dispose();
    this.built = null;
  }
}
