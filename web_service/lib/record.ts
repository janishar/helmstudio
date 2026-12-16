// Record from a mic (plan 85 §1, board docs/mock/MixerExtrasBoard.dc.html XR1-XR5; contracts/README.md "Mixer: stretch,
// sidechain and record"): the input captured as PCM by an AudioWorklet on the mix's own AudioContext (so its samples
// and the players share one clock), written as a 24-bit WAV and uploaded as is, then one clip_add at the start less
// the latency the browser reports. Pure parts first (tested), then the capture.
import { clipEnd, freshId, ms, type Mix, type MixDoc, type Op } from "@/lib/mixer";

/** The upload cap (POST /v1/studio/uploads: 600 s); recording stops by itself there. */
export const MAX_REC_S = 600;

// ------------------------------------------------------------------ WAV

/** A 24-bit PCM WAV of the channels (one for a mono input), little-endian, samples clipped to ±1. */
export function writeWav(chs: Float32Array[], rate: number): ArrayBuffer {
  const n = chs[0]?.length ?? 0;
  const k = chs.length;
  const data = n * k * 3;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const str = (o: number, s: string) =>
    [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, k, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * k * 3, true);
  v.setUint16(32, k * 3, true);
  v.setUint16(34, 24, true);
  str(36, "data");
  v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < k; c++) {
      const x = Math.max(-1, Math.min(1, chs[c][i]));
      const s = Math.round(x < 0 ? x * 0x800000 : x * 0x7fffff);
      v.setUint8(o, s & 0xff);
      v.setUint8(o + 1, (s >> 8) & 0xff);
      v.setUint8(o + 2, (s >> 16) & 0xff);
      o += 3;
    }
  return buf;
}

// ------------------------------------------------------------------ where it lands

export type Latency = { output: number; base: number; input: number };
/** The clip's place (XR4): where recording started less the latency (output + base + the input's), plus the device's
 * Offset (ms, a calibration knob). Before 0:00 the head is trimmed off instead (`in`). */
export function placeAt(start: number, l: Latency, offsetMs = 0): { at: number; in: number } {
  const at = start - (l.output + l.base + l.input) + offsetMs / 1000;
  return at < 0 ? { at: 0, in: ms(-at) } : { at: ms(at), in: 0 };
}

/** The take's title "<track> <n>": one more than the highest n of that track's takes in the mix. */
export function takeTitle(m: Pick<Mix, "takes">, track: string): string {
  const re = new RegExp(`^${track.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} (\\d+)$`);
  const n = Math.max(0, ...Object.values(m.takes).map((t) => Number(re.exec(t.title)?.[1] ?? 0)));
  return `${track} ${n + 1}`;
}

/** The ops that land a recording (one edit, one undo): a clip on the armed track from `at`; when that span is taken
 * there, on a new track under it named as the take ("Guitar 2"); with nothing armed, on a new track "Mic". */
export function landOps(
  d: MixDoc,
  armed: string | null,
  take: { id: string; title: string; seconds: number },
  place: { at: number; in: number },
): Op[] {
  const out = ms(take.seconds);
  const len = out - place.in;
  const t = armed ? d.tracks.find((x) => x.id === armed) : undefined;
  const free =
    t && !t.clips.some((c) => c.at < place.at + len - 5e-4 && clipEnd(c) > place.at + 5e-4);
  const clip = { take_id: take.id, at: place.at, ...(place.in && { in: place.in }), out };
  if (t && free) return [{ op: "clip_add", track: t.id, clip: { id: freshId(d, "c"), ...clip } }];
  const track = freshId(d, "t");
  const id = freshId(d, "c", [track]);
  return [
    {
      op: "track_add",
      track: { id: track, name: t ? take.title : "Mic" },
      ...(t && { after: t.id }),
    },
    { op: "clip_add", track, clip: { id, ...clip } },
  ] as Op[];
}

/** One bar in seconds (4/4 at the mix's bpm, 120 when it has none). */
export const barS = (bpm?: number | null) => (4 * 60) / (bpm || 120);

// ------------------------------------------------------------------ settings kept in this browser

export type CountIn = 0 | 1 | 2;
export type RecPrefs = {
  input?: string;
  count: CountIn;
  click: boolean;
  /** ms per device id ("" the default device) */
  offsets: Record<string, number>;
};
const PREFS = "hs-mix-rec";
const ARM = "hs-mix-arm";
const read = <T>(k: string, d: T): T => {
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(k) ?? "{}") };
  } catch {
    return d;
  }
};
export const recPrefs = (): RecPrefs => read(PREFS, { count: 1, click: false, offsets: {} });
export const saveRecPrefs = (p: RecPrefs) => localStorage.setItem(PREFS, JSON.stringify(p));
/** The armed track of a mix (page state per mix and browser, never the document). */
export const armedOf = (mix: string): string | null =>
  read<Record<string, string>>(ARM, {})[mix] ?? null;
export function setArmed(mix: string, track: string | null) {
  const all = read<Record<string, string>>(ARM, {});
  if (track) all[mix] = track;
  else delete all[mix];
  localStorage.setItem(ARM, JSON.stringify(all));
}

// ------------------------------------------------------------------ the mic

/** Why Record can't run (XR5), in the board's words; null: it can. */
export type MicTrouble = "Needs HTTPS" | "Mic blocked" | "Mic off in System Settings" | "No mic";
/** The input's trouble from a getUserMedia error. */
export function troubleOf(e: unknown, mac: boolean): MicTrouble {
  const n = (e as { name?: string })?.name;
  if (n === "NotFoundError" || n === "OverconstrainedError" || n === "NotReadableError")
    return "No mic";
  return mac ? "Mic off in System Settings" : "Mic blocked";
}

/** The capture processor: posts each 2048 frames' channels and the context time of their first frame. */
const CAPTURE = `class Capture extends AudioWorkletProcessor {
  constructor() {
    super(); this.buf = null; this.n = 0; this.t = 0;
    // Stop: the partial chunk (under 2048 frames) too, then a reply, so the take ends where Stop was pressed
    this.port.onmessage = () => {
      const part = this.buf && this.n > 0 ? this.buf.map((b) => b.slice(0, this.n)) : null;
      this.port.postMessage({ t: this.t, chs: part, flush: true });
      this.buf = null; this.n = 0;
    };
  }
  process(inputs) {
    const ch = inputs[0];
    if (!ch || !ch.length) return true;
    const len = ch[0].length;
    if (!this.buf || this.buf.length !== ch.length) { this.buf = ch.map(() => new Float32Array(2048)); this.n = 0; }
    if (this.n === 0) this.t = currentTime;
    for (let c = 0; c < ch.length; c++) this.buf[c].set(ch[c], this.n);
    this.n += len;
    if (this.n >= 2048) {
      this.port.postMessage({ t: this.t, chs: this.buf }, this.buf.map((b) => b.buffer));
      this.buf = null; this.n = 0;
    }
    return true;
  }
}
registerProcessor("hs-capture", Capture);`;

const modules = new WeakMap<BaseAudioContext, Map<string, Promise<void>>>();
/** Adds a worklet module from its source once per context (a Blob URL: no static file to serve). */
export function addModule(ctx: BaseAudioContext, name: string, source: string): Promise<void> {
  let m = modules.get(ctx);
  if (!m) modules.set(ctx, (m = new Map()));
  let p = m.get(name);
  if (!p) {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    p = ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    m.set(name, p);
  }
  return p;
}

/** Makes an AudioWorkletNode on the capture's context (the engine's `worklet`: Tone's context is not the browser's). */
export type Worklet = (name: string, options?: AudioWorkletNodeOptions) => AudioWorkletNode;

type Chunk = { t: number; chs: Float32Array[] | null; flush?: boolean };
/** A peak a chunk (≈ 43 ms at 48 kHz): the meter, and the red clip's live wave. */
export type Level = { peak: [number, number]; clip: boolean };

/** The open input: its stream on the mix's context, captured from open until close; `take(from, to)` gives the
 * samples between two context times. Levels and the stream's latency for the meter and the placement. */
export class Capture {
  private chunks: Chunk[] = [];
  private keepFrom = Infinity;
  readonly source: MediaStreamAudioSourceNode;
  private node: AudioWorkletNode;
  private sink: GainNode;
  onLevel: ((l: Level) => void) | null = null;

  private constructor(
    private ctx: AudioContext,
    readonly stream: MediaStream,
    worklet: Worklet,
  ) {
    this.source = ctx.createMediaStreamSource(stream);
    const chs = Math.min(2, stream.getAudioTracks()[0]?.getSettings().channelCount ?? 1);
    this.node = worklet("hs-capture", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: chs,
      channelCountMode: "explicit",
    });
    // a worklet runs only while pulled: into a silent gain to the destination
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node).connect(this.sink).connect(ctx.destination);
    this.node.port.onmessage = (e: MessageEvent<Chunk>) => this.onChunk(e.data);
  }

  private flushed: (() => void) | null = null;
  /** A chunk from the worklet: kept from keepFrom on; a flush's reply ends flush(). Public for the tests. */
  onChunk(c: Chunk) {
    if (c.flush) {
      this.flushed?.();
      this.flushed = null;
    }
    if (!c.chs) return;
    {
      const chs = c.chs;
      if (c.t + 0.1 >= this.keepFrom) this.chunks.push({ t: c.t, chs });
      let a = 0;
      let b = 0;
      for (let i = 0; i < chs[0].length; i++) {
        a = Math.max(a, Math.abs(chs[0][i]));
        b = Math.max(b, Math.abs((chs[1] ?? chs[0])[i]));
      }
      this.onLevel?.({ peak: [a, b], clip: a >= 0.999 || b >= 0.999 });
    }
  }

  /** Asks the worklet for its partial chunk and waits for it (at most 500 ms: a stopped context never answers). */
  flush(): Promise<void> {
    return new Promise((done) => {
      const t = setTimeout(done, 500);
      this.flushed = () => (clearTimeout(t), done());
      this.node.port.postMessage("flush");
    });
  }

  /** Asks for the input (`device` "" the default) and opens it on `ctx`. Throws getUserMedia's error. */
  static async open(ctx: AudioContext, worklet: Worklet, device?: string): Promise<Capture> {
    await addModule(ctx, "hs-capture", CAPTURE);
    // the meter runs before Play: wake the context (allowed after a press; else it waits for one)
    if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(device && { deviceId: { exact: device } }),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    return new Capture(ctx, stream, worklet);
  }

  get channels() {
    return Math.min(2, this.stream.getAudioTracks()[0]?.getSettings().channelCount ?? 1);
  }
  get rate() {
    return this.ctx.sampleRate;
  }
  /** The latency the browser reports (s): the context's output and base, the input track's own. */
  latency(): Latency {
    const s = this.stream.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined;
    return {
      output: this.ctx.outputLatency || 0,
      base: this.ctx.baseLatency || 0,
      input: s?.latency ?? 0,
    };
  }
  /** Keeps the samples from context time `t` on (earlier ones dropped). */
  keep(t: number) {
    this.keepFrom = t;
    this.chunks = this.chunks.filter((c) => c.t + 0.1 >= t);
  }
  /** The samples from context time `from` to `to` (each channel), and drops them. */
  take(from: number, to: number): Float32Array[] {
    const rate = this.ctx.sampleRate;
    const n = Math.max(0, Math.round((to - from) * rate));
    const k = this.channels;
    const out = Array.from({ length: k }, () => new Float32Array(n));
    for (const c of this.chunks) {
      const at = Math.round((c.t - from) * rate);
      for (let ch = 0; ch < k; ch++) {
        const src = c.chs![ch] ?? c.chs![0];
        for (let i = Math.max(0, -at); i < src.length && at + i < n; i++) out[ch][at + i] = src[i];
      }
    }
    this.chunks = [];
    this.keepFrom = Infinity;
    return out;
  }
  close() {
    this.node.port.onmessage = null;
    this.source.disconnect();
    this.node.disconnect();
    this.sink.disconnect();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

/** The audio inputs (their labels once the mic was allowed). */
export async function inputs(): Promise<{ id: string; label: string }[]> {
  const all = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []);
  return (all ?? [])
    .filter((d) => d.kind === "audioinput" && d.deviceId !== "communications")
    .map((d, i) => ({
      id: d.deviceId === "default" ? "" : d.deviceId,
      label: d.label.replace(/^Default - /, "") || `Input ${i + 1}`,
    }));
}

/** A click (count-in and Click): a short sine blip at context time `t`, higher on the bar's first beat. */
export function click(ctx: AudioContext, t: number, accent: boolean) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.3, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + 0.07);
}
