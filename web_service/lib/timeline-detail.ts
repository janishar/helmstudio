// The lanes' detail, made in the browser (plan 23 §27.4, §27.8; owner point 8): filmstrip tiles (a take's frame at a
// tile's source time: a hidden <video> seeks, a canvas keeps the frame) and waveform peaks (decodeAudioData into a
// mono 8 kHz OfflineAudioContext, reduced to a min, max and sum-of-squares pyramid, ×2 per level). At most 2 decoders of each kind run,
// on idle time; frames are an LRU of 300 tiles per take and frame bucket, peaks are kept per take, a take over 20 min
// is skipped (the stripe stays). Only what a drawn strip still wants is decoded: a strip that scrolls away or
// unmounts drops its wants. Listeners hear every new tile or peaks (and a theme change) and redraw.

import { safeUrl } from "@/lib/format";

const MAX_TILES = 300;
const DECODERS = 2;
export const PEAK_RATE = 8000;
const PEAK_BUCKET = 64; // samples per level-0 bucket (8 ms)
const MAX_PEAK_S = 20 * 60;
const PEAK_TRIES = 3;
const PEAK_RETRY_MS = 5000;
/** A tile's pixels: twice the board's 26 px strip, 16:9. */
const TILE_H = 52;
const TILE_W = 92;

type Listener = () => void;
const listeners = new Set<Listener>();
let queued = 0;
/** Redraws on the next animation frame, once for any number of updates. */
function changed() {
  if (queued || typeof requestAnimationFrame === "undefined") return;
  queued = requestAnimationFrame(() => {
    queued = 0;
    for (const l of [...listeners]) l();
  });
}
let themeWatch: MutationObserver | null = null;
export function followDetail(l: Listener): () => void {
  listeners.add(l);
  if (!themeWatch && typeof MutationObserver !== "undefined") {
    themeWatch = new MutationObserver(changed);
    themeWatch.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }
  return () => void listeners.delete(l);
}

const idle = (f: () => void) =>
  typeof requestIdleCallback !== "undefined"
    ? requestIdleCallback(f, { timeout: 200 })
    : setTimeout(f, 0);

// ------------------------------------------------------------------ frames
type Tile = HTMLCanvasElement;
const tiles = new Map<string, Tile>(); // insertion order is the LRU's
const failed = new Set<string>(); // urls that would not load
/** strip id → the tile keys it wants now, with what decoding each needs */
const wants = new Map<string, Map<string, { url: string; t: number }>>();
const busy = new Set<string>();
const players: { el: HTMLVideoElement; url: string; busy: boolean }[] = [];

const tileKey = (take: string, frame: number) => `${take}:${frame}`;

/** A take's tile at a frame bucket, if made (and now the most recent in the LRU). */
export function tile(take: string, frame: number): Tile | undefined {
  const k = tileKey(take, frame);
  const t = tiles.get(k);
  if (t) {
    tiles.delete(k);
    tiles.set(k, t);
  }
  return t;
}

/** What strip `id` wants now (replacing what it wanted before): each a take's frame at time `t` from `url`. */
export function want(id: string, list: { take: string; frame: number; url: string; t: number }[]) {
  const m = new Map<string, { url: string; t: number }>();
  for (const w of list) {
    const k = tileKey(w.take, w.frame);
    if (!tiles.has(k) && !failed.has(w.url)) m.set(k, { url: w.url, t: w.t });
  }
  if (m.size) wants.set(id, m);
  else wants.delete(id);
  if (m.size) idle(pump);
}
export const unwant = (id: string) => void wants.delete(id);

function next(prefer: string | undefined): [string, { url: string; t: number }] | null {
  let any: [string, { url: string; t: number }] | null = null;
  for (const m of wants.values())
    for (const e of m) {
      if (busy.has(e[0]) || tiles.has(e[0]) || failed.has(e[1].url)) continue;
      if (e[1].url === prefer) return e;
      any ??= e;
    }
  return any;
}

function pump() {
  if (typeof document === "undefined") return;
  while (players.length < DECODERS) {
    const el = document.createElement("video");
    el.muted = true;
    el.preload = "auto";
    el.playsInline = true;
    players.push({ el, url: "", busy: false });
  }
  for (const p of players) {
    if (p.busy) continue;
    const job = next(p.url);
    if (!job) return;
    p.busy = true;
    busy.add(job[0]);
    void grab(p, job[0], job[1]).finally(() => {
      p.busy = false;
      busy.delete(job[0]);
      idle(pump);
    });
  }
}

/** The event, false on an error or after 8 s (a seek that never lands must not hold a decoder). */
const once = (el: HTMLVideoElement, ok: string) =>
  new Promise<boolean>((res) => {
    const timer = setTimeout(() => done(false), 8000);
    const done = (v: boolean) => {
      clearTimeout(timer);
      el.removeEventListener(ok, yes);
      el.removeEventListener("error", no);
      res(v);
    };
    const yes = () => done(true);
    const no = () => done(false);
    el.addEventListener(ok, yes);
    el.addEventListener("error", no);
  });

async function grab(
  p: { el: HTMLVideoElement; url: string },
  key: string,
  job: { url: string; t: number },
) {
  const el = p.el;
  if (p.url !== job.url) {
    p.url = job.url;
    const loaded = once(el, "loadeddata");
    el.src = job.url;
    if (!(await loaded)) {
      failed.add(job.url);
      p.url = "";
      return;
    }
  }
  const seeked = once(el, "seeked");
  el.currentTime = Math.min(job.t, Math.max(0, (el.duration || job.t) - 0.01));
  if (!(await seeked)) return;
  const c = document.createElement("canvas");
  c.width = TILE_W;
  c.height = TILE_H;
  const x = c.getContext("2d");
  if (!x) return;
  // cover: the frame fills the tile, cut at the sides or the top
  const vw = el.videoWidth || TILE_W;
  const vh = el.videoHeight || TILE_H;
  const s = Math.max(TILE_W / vw, TILE_H / vh);
  x.drawImage(el, (TILE_W - vw * s) / 2, (TILE_H - vh * s) / 2, vw * s, vh * s);
  tiles.set(key, c);
  while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value!);
  changed();
}

/** A poster (plan 22's thumbnail), the tiles' stand-in while frames load and a still's every tile; undefined
 * until it has loaded. */
const posters = new Map<string, HTMLImageElement>();
export function poster(url: string): HTMLImageElement | undefined {
  let im = posters.get(url);
  if (!im) {
    im = new Image();
    im.onload = changed;
    im.src = url;
    posters.set(url, im);
  }
  return im.complete && im.naturalWidth ? im : undefined;
}

// ------------------------------------------------------------------ peaks
/** A take's peaks (plan 76): per level, each bucket's signed min, max and sum of x² over the channels; level 0 is 64
 * samples at 8 kHz, each next level two of the one before. `len` samples a channel, `ch` channels. */
export type Level = { min: Float32Array; max: Float32Array; sq: Float32Array };
export type Peaks = { levels: Level[]; len: number; ch: number };
const peaks = new Map<string, Peaks | "loading" | "none">();
const tries = new Map<string, number>();
let decoding = 0;
const waiting: (() => void)[] = [];

/** A take's peaks if made; asks for them once (null: not yet, or never: offline, too long, undecodable). */
export function peaksOf(take: string, url: string | undefined, duration: number): Peaks | null {
  const have = peaks.get(take);
  if (have) return typeof have === "string" ? null : have;
  if (!url || duration > MAX_PEAK_S || typeof OfflineAudioContext === "undefined") {
    peaks.set(take, "none");
    return null;
  }
  peaks.set(take, "loading");
  // counted when scheduled, not when run: many strips ask in one render, before any idle callback runs
  const run = () => {
    void decode(url)
      .then((p) => peaks.set(take, p))
      .catch((e: unknown) => {
        // no fake bars: the pill stays plain, but the reason is said once and the take asked again a few times
        const n = (tries.get(take) ?? 0) + 1;
        tries.set(take, n);
        if (n === 1) console.warn(`No peaks for take ${take}:`, e);
        peaks.set(take, "none");
        if (n < PEAK_TRIES)
          setTimeout(() => {
            if (peaks.get(take) === "none") peaks.delete(take);
            changed();
          }, PEAK_RETRY_MS * n);
      })
      .finally(() => {
        decoding--;
        waiting.shift()?.();
        changed();
      });
  };
  const start = () => {
    decoding++;
    idle(run);
  };
  if (decoding < DECODERS) start();
  else waiting.push(start);
  return null;
}

/** The peaks of `take` were asked for and will never come (offline, too long, undecodable). */
export const peaksFailed = (take: string) => peaks.get(take) === "none";

async function decode(url: string): Promise<Peaks> {
  // safeUrl: a signed link under another host (localhost vs 127.0.0.1) is fetched same-origin, not blocked as CORS
  const r = await fetch(safeUrl(url) ?? url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const buf = await new OfflineAudioContext(1, 1, PEAK_RATE).decodeAudioData(await r.arrayBuffer());
  return pyramid(Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)));
}

/** The pyramid of signed min, max and sum of x² over the channels' samples (8 kHz). */
export function pyramid(channels: Float32Array[]): Peaks {
  const len = channels[0]?.length ?? 0;
  const k = Math.ceil(len / PEAK_BUCKET);
  const l0 = {
    min: new Float32Array(k).fill(Infinity),
    max: new Float32Array(k).fill(-Infinity),
    sq: new Float32Array(k),
  };
  for (const ch of channels)
    for (let i = 0; i < len; i++) {
      const v = ch[i];
      const b = (i / PEAK_BUCKET) | 0;
      if (v < l0.min[b]) l0.min[b] = v;
      if (v > l0.max[b]) l0.max[b] = v;
      l0.sq[b] += v * v;
    }
  const levels: Level[] = [l0];
  while (levels[levels.length - 1].max.length > 1) {
    const p = levels[levels.length - 1];
    const n = Math.ceil(p.max.length / 2);
    const q = { min: new Float32Array(n), max: new Float32Array(n), sq: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const j = Math.min(2 * i + 1, p.max.length - 1);
      q.min[i] = Math.min(p.min[2 * i], p.min[j]);
      q.max[i] = Math.max(p.max[2 * i], p.max[j]);
      q.sq[i] = p.sq[2 * i] + (j > 2 * i ? p.sq[j] : 0);
    }
    levels.push(q);
  }
  return { levels, len, ch: channels.length };
}

/** [min, max, rms] over [a, b) seconds, from the coarsest level with at least 4 buckets in the span (the edges reach
 * past it by under a quarter); [0, 0, 0] past the end. */
export function waveAt(p: Peaks, a: number, b: number): [number, number, number] {
  const span = (b - a) * PEAK_RATE;
  let l = 0;
  while (l + 1 < p.levels.length && PEAK_BUCKET * 2 ** (l + 1) * 4 <= span) l++;
  const size = PEAK_BUCKET * 2 ** l;
  const lv = p.levels[l];
  const i0 = Math.max(0, Math.floor((a * PEAK_RATE) / size));
  const i1 = Math.min(lv.max.length, Math.max(i0 + 1, Math.ceil((b * PEAK_RATE) / size)));
  if (i0 >= i1) return [0, 0, 0];
  let lo = Infinity;
  let hi = -Infinity;
  let sq = 0;
  for (let i = i0; i < i1; i++) {
    if (lv.min[i] < lo) lo = lv.min[i];
    if (lv.max[i] > hi) hi = lv.max[i];
    sq += lv.sq[i];
  }
  const n = p.ch * (Math.min(p.len, i1 * size) - i0 * size);
  return [lo, hi, n > 0 ? Math.sqrt(sq / n) : 0];
}

/** The loudest |x| over [a, b) seconds (Bars), from `waveAt`. */
export function peakAt(p: Peaks, a: number, b: number): number {
  const [lo, hi] = waveAt(p, a, b);
  return Math.max(0, -lo, hi);
}

/** Level 0 as max |x| per bucket (Create's 100 bars). */
export const absPeaks = (p: Peaks) =>
  p.levels[0].max.map((hi, i) => Math.max(hi, -p.levels[0].min[i]));

// ------------------------------------------------------------------ the Wave look (plan 76)
export type Col = [min: number, max: number, rms: number];

/** A Wave column's two spans in px: min..max, at least 1 px tall (silence: a line), and −RMS..+RMS inside it
 * (empty when rb ≤ rt); amplitude × `gain` px about `mid`. */
function waveSpans([lo, hi, r]: Col, mid: number, gain: number) {
  const y = (v: number) => mid - Math.max(-1, Math.min(1, v)) * gain;
  const c = (y(hi) + y(lo)) / 2;
  const top = Math.min(y(hi), c - 0.5);
  const bot = Math.max(y(lo), c + 0.5);
  return [top, bot, Math.max(top, y(Math.min(r, hi))), Math.min(bot, y(Math.max(-r, lo)))];
}

/** The Wave's two shapes as SVG path data: per column at `x0 + i × w`, min..max (the peak tone) and −RMS..+RMS inside
 * it (the RMS tone); amplitude × `gain` px about the middle of `h`. */
export function wavePaths(cols: Col[], h: number, gain: number, x0 = 0, w = 1): [string, string] {
  let peak = "";
  let rms = "";
  const rect = (x: number, a: number, b: number) =>
    `M${+x.toFixed(2)} ${+a.toFixed(2)}h${+w.toFixed(2)}V${+b.toFixed(2)}h${-w.toFixed(2)}Z`;
  cols.forEach((col, i) => {
    const x = x0 + i * w;
    const [top, bot, rt, rb] = waveSpans(col, h / 2, gain);
    peak += rect(x, top, bot);
    if (rb > rt) rms += rect(x, rt, rb);
  });
  return [peak, rms];
}

/** The Wave's peak and RMS tones from a `#rrggbb` colour: 60% of it with black, 70% with white (the design system's
 * `color-mix`, for a canvas); another colour form is kept as it is. */
export function waveTones(c: string): [string, string] {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (!m) return [c, c];
  const n = parseInt(m[1], 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255];
  const mix = (k: number, to: number) =>
    `rgb(${ch.map((v) => Math.round(v * k + to * (1 - k))).join(" ")})`;
  return [mix(0.6, 0), mix(0.7, 255)];
}

/** A canvas's Wave: `cols` from `x0` (CSS px, `w` a column) in the tones of `color`, at `alpha`: two fillRect
 * passes. */
export function drawWave(
  x: CanvasRenderingContext2D,
  cols: Col[],
  h: number,
  gain: number,
  color: string,
  w: number,
  x0 = 0,
  alpha = 1,
) {
  const spans = cols.map((col) => waveSpans(col, h / 2, gain));
  const [pt, rt] = waveTones(color);
  x.globalAlpha = alpha;
  x.fillStyle = pt;
  spans.forEach(([top, bot], i) => x.fillRect(x0 + i * w, top, w, bot - top));
  x.fillStyle = rt;
  spans.forEach(([, , a, b], i) => {
    if (b > a) x.fillRect(x0 + i * w, a, w, b - a);
  });
}
