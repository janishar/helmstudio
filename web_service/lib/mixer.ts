// The Mixer's document on the page (plan 64 phase 3, board docs/mock/MixerBoard.dc.html; contracts/README.md "Mixer"):
// the contract's types, the look of tracks and sections, the strip's readouts and the fader's scale, and the calls to
// studio. Studio keeps the mix rules: the page sends ops and shows the mix studio answers (no local apply).
import { ApiError, api, ok, type S } from "@/lib/api";

export type Mix = S<"Mix">;
export type MixDoc = S<"MixDoc">;
export type Track = S<"MixTrack">;
export type Clip = S<"MixClip">;
export type Section = S<"MixSection">;
export type Op = S<"MixOp">;
export type Lane = S<"MixLane">;
export type Point = S<"MixPoint">;
export type Colour = S<"MixColour">;
export type Stem = S<"MixStem">;
export type Effect = "eq" | "compressor" | "reverb" | "delay" | "limiter";

// ------------------------------------------------------------------ look

/** The stem colours (StemWaveform: `--c1`, `--c2`), fixed in every theme. */
export const COLOURS: Record<Colour, [string, string]> = {
  teal: ["#14b8a6", "#06b6d4"],
  amber: ["#f59e0b", "#f97316"],
  sky: ["#0ea5e9", "#3b82f6"],
  emerald: ["#10b981", "#22c55e"],
  rose: ["#ec4899", "#f43f5e"],
  indigo: ["#6366f1", "#2563eb"],
};
export const COLOUR_ORDER = Object.keys(COLOURS) as Colour[];
const STEM_COLOUR: Record<Stem, Colour> = {
  vocals: "teal",
  drums: "amber",
  bass: "sky",
  other: "emerald",
  guitar: "rose",
  piano: "indigo",
};
/** A track's colour: its own, else its stem's, else by place. */
export const colourOf = (t: Pick<Track, "colour" | "stem">, i: number): Colour =>
  t.colour ?? (t.stem ? STEM_COLOUR[t.stem] : COLOUR_ORDER[i % COLOUR_ORDER.length]);
export const stemVars = (c: Colour) =>
  ({ "--c1": COLOURS[c][0], "--c2": COLOURS[c][1] }) as React.CSSProperties;

/** A section's hue by its name (SectionMarkers): Intro, Verse, Chorus, Bridge, Outro. */
export function sectionHue(name: string): string {
  const n = name.toLowerCase();
  if (n.startsWith("intro")) return "#6366f1";
  if (n.startsWith("chorus")) return "#f59e0b";
  if (n.startsWith("bridge")) return "#10b981";
  if (n.startsWith("outro")) return "#a855f7";
  return "#0ea5e9";
}

// ------------------------------------------------------------------ times

export const clipEnd = (c: Pick<Clip, "at" | "in" | "out">) => c.at + c.out - c.in;
/** The mix's length: its last clip's end. */
export const lengthOf = (d: MixDoc) =>
  Math.max(0, ...d.tracks.flatMap((t) => t.clips.map(clipEnd)));
/** Each section from its start to the next one's (the last to `end`). */
export const sectionSpans = (d: MixDoc, end: number) =>
  [...d.sections]
    .sort((a, b) => a.at - b.at)
    .map((s, i, all) => ({ s, from: s.at, to: Math.max(s.at, all[i + 1]?.at ?? end) }));
/** The tracks' zoom bounds in px a second: fit (the mix, at least 10 s, fills `view`) up to one second filling it,
 * the lanes at most 50 000 px wide. ponytail: the lanes aren't virtualised (Timeline's are); lift the cap with them. */
export function mixZoom(view: number, length: number): [number, number] {
  const fit = view / Math.max(length, 10);
  return [fit, Math.max(fit, Math.min(view, 50000 / Math.max(length, 10)))];
}
/** The ruler's step: the first leaving 80 px between labels; tenths when zoomed in. */
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
export const rulerStep = (pps: number) => STEPS.find((s) => s * pps >= 80) ?? 600;
/** A ruler label: "1:05", or "0:01.5" on a step under a second. */
export function rulerLabel(t: number, step: number) {
  const d = Math.round(t * 10);
  const m = `${Math.floor(d / 600)}:${String(Math.floor(d / 10) % 60).padStart(2, "0")}`;
  return step < 1 ? `${m}.${d % 10}` : m;
}
/** Seconds kept to the millisecond, as studio keeps them. */
export const ms = (s: number) => Math.round(Math.max(0, s) * 1000) / 1000;

// ------------------------------------------------------------------ readouts

const MINUS = "−";
/** "−3.0", "0.0", "−12", "+2.5"; −60 and below "−∞". */
export function dbText(db: number, sign = false): string {
  if (db <= -60) return `${MINUS}∞`;
  const a = Math.abs(db);
  const n = a >= 10 ? String(Math.round(a)) : a.toFixed(1);
  return db < 0 && n !== "0.0" && n !== "0" ? `${MINUS}${n}` : `${sign && db > 0 ? "+" : ""}${n}`;
}
/** "C", "L12", "R18". */
export const panText = (p: number) =>
  Math.round(p) === 0 ? "C" : p < 0 ? `L${Math.round(-p)}` : `R${Math.round(p)}`;

/** The fader's scale (ChannelStrip, LevelMeter): dB at % from the top; between marks it is linear. */
const SCALE: [number, number][] = [
  [12, 0],
  [6, 4],
  [0, 22],
  [-6, 38],
  [-12, 53],
  [-24, 72],
  [-60, 96],
];
export const SCALE_MARKS: [string, number][] = [
  ["+6", 4],
  ["0", 22],
  [`${MINUS}6`, 38],
  [`${MINUS}12`, 53],
  [`${MINUS}24`, 72],
  [`${MINUS}∞`, 96],
];
/** % from the top for a level in dB. */
export function faderTop(db: number): number {
  const d = Math.max(-60, Math.min(12, db));
  for (let i = 1; i < SCALE.length; i++) {
    const [d0, p0] = SCALE[i - 1];
    const [d1, p1] = SCALE[i];
    if (d >= d1) return p0 + ((d0 - d) / (d0 - d1)) * (p1 - p0);
  }
  return 96;
}
/** The level in dB at % from the top (faderTop's inverse), to 0.1 dB. */
export function faderDb(top: number): number {
  const p = Math.max(0, Math.min(96, top));
  for (let i = 1; i < SCALE.length; i++) {
    const [d0, p0] = SCALE[i - 1];
    const [d1, p1] = SCALE[i];
    if (p <= p1) return Math.round((d0 + ((p - p0) / (p1 - p0)) * (d1 - d0)) * 10) / 10;
  }
  return -60;
}
/** % from the top for a meter's level (0..1 amplitude), on the fader's scale. */
export const meterTop = (amp: number) => faderTop(amp > 0 ? 20 * Math.log10(amp) : -60);

/** The effect chips in strip order (EQ Comp Rev Dly Lim), with their short value ("3:1", "−18", "1/8", "−1"). */
export const CHIPS: [Effect, string][] = [
  ["eq", "EQ"],
  ["compressor", "Comp"],
  ["reverb", "Rev"],
  ["delay", "Dly"],
  ["limiter", "Lim"],
];
export function chipValue(t: Track, fx: Effect): string {
  if (fx === "compressor" && t.compressor) return `${t.compressor.ratio}:1`;
  if (fx === "reverb" && t.reverb) return dbText(t.reverb.send_db);
  if (fx === "delay" && t.delay) return t.delay.note ?? `${t.delay.time_ms}ms`;
  if (fx === "limiter" && t.limiter) return dbText(t.limiter.ceiling_db).replace(".0", "");
  return "";
}
/** The EQ in a word for the Inspector ("+2 high", "flat"). */
export function eqText(t: Track): string {
  const e = t.eq;
  if (!e) return "Off";
  const bands = [
    [e.low_db, "low"],
    [e.mid_db, "mid"],
    [e.high_db, "high"],
  ] as const;
  const top = [...bands].sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]))[0];
  return top[0] ? `${top[0] > 0 ? "+" : MINUS}${Math.abs(top[0])} ${top[1]}` : "Flat";
}

/** A track plays: not off or muted, and soloed when any playing-eligible track is (studio's Doc.Audible). */
export const audible = (d: MixDoc, t: Track) =>
  !t.mute && !t.off && (!d.tracks.some((x) => x.solo && !x.mute && !x.off) || t.solo);

/** What an effect starts at (studio's defaults, plan 64 Built): shown before one is set. */
export const DEFAULTS = {
  eq: { on: true, low_db: 0, mid_db: 0, high_db: 0, low_hz: 120, mid_hz: 1200, high_hz: 8000 },
  compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
  reverb: { on: true, send_db: -18 },
  delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
  limiter: { on: true, ceiling_db: -1, release_ms: 50 },
} satisfies Record<Effect, object>;

/** Reset (the popup's icon, the chip's menu): the effect's values back to its defaults in one op, its switch kept;
 * null when it is off or already there. */
export function resetOp(t: Track, fx: Effect): Op | null {
  const v = t[fx] as Record<string, unknown> | undefined;
  const d = DEFAULTS[fx] as Record<string, unknown>;
  if (!v || (Object.keys(d).every((k) => k === "on" || v[k] === d[k]) && v.time_ms == null))
    return null;
  return { op: fx, track: t.id, set: { ...d, on: v.on } } as Op;
}

// ------------------------------------------------------------------ the EQ curve's dots (MX4)

export type EqBand = "low" | "mid" | "high";
/** Each band's frequency range (contracts MixEQ). */
export const EQ_HZ: Record<EqBand, [number, number]> = {
  low: [20, 500],
  mid: [200, 8000],
  high: [2000, 20000],
};
/** The curve's axes in its 300 × 110 viewBox: x log 20 Hz–20 kHz, y ±18 dB around 55. */
export const eqX = (hz: number) => (Math.log10(hz / 20) / 3) * 300;
export const eqY = (db: number) => 55 - (db / 18) * 45;
/** "120 Hz", "1.2 kHz". */
export const hzText = (v: number) =>
  v >= 1000 ? `${+(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** A band's gain and frequency as the knob would hold them: 0.5 dB steps, 2 significant figures of Hz, in range. */
export function eqSnap(b: EqBand, db: number, hz: number): { db: number; hz: number } {
  const [lo, hi] = EQ_HZ[b];
  return {
    db: clamp(Math.round(db * 2) / 2, -18, 18),
    hz: clamp(Number(hz.toPrecision(2)), lo, hi),
  };
}
/** A dot dragged by (dx, dy) viewBox units from where it started. */
export function eqDrag(b: EqBand, db: number, hz: number, dx: number, dy: number) {
  const x = eqX(hz) + dx;
  return eqSnap(b, db - (dy / 45) * 18, 20 * 10 ** ((x / 300) * 3));
}
/** A focused dot's arrow key: up/down 0.5 dB (shift 5), left/right a sixth of an octave (shift an octave). */
export function eqKey(b: EqBand, db: number, hz: number, key: string, shift: boolean) {
  const n = shift ? 10 : 1;
  if (key === "ArrowUp" || key === "ArrowDown")
    return eqSnap(b, db + (key === "ArrowUp" ? 0.5 : -0.5) * n, hz);
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const to = hz * 2 ** ((key === "ArrowRight" ? 1 : -1) * (shift ? 1 : 1 / 6));
    return eqSnap(b, db, to);
  }
  return null;
}
/** "Mid +2.0 dB at 1.2 kHz". */
export const eqDotText = (b: EqBand, db: number, hz: number) =>
  `${b[0].toUpperCase()}${b.slice(1)} ${dbText(db, true)} dB at ${hzText(hz)}`;

/** The compressor's presets (MX4 Gentle, Vocal, Punch): values, not a mode. */
export const COMP_PRESETS = {
  Gentle: { threshold_db: -18, ratio: 2, makeup_db: 2 },
  Vocal: { threshold_db: -20, ratio: 3, makeup_db: 3 },
  Punch: { threshold_db: -14, ratio: 4, makeup_db: 4 },
} as const;
export const NOTES: S<"MixNote">[] = ["1/4", "1/8", "1/8.", "1/16"];
export const LUFS: S<"MixLUFS">[] = [-14, -16, -9];
export const LANES: [Lane, string, string][] = [
  ["volume", "Vol", "Volume"],
  ["pan", "Pan", "Pan"],
  ["reverb", "Rev", "Reverb send"],
  ["delay", "Dly", "Delay send"],
];
/** A lane's range (MixLane) and its value in words. */
export const LANE_RANGE: Record<Lane, [number, number]> = {
  volume: [-60, 12],
  pan: [-100, 100],
  reverb: [-60, 0],
  delay: [0, 100],
};
export const laneText = (l: Lane, v: number) =>
  l === "pan" ? panText(v) : l === "delay" ? `${Math.round(v)}%` : `${dbText(v)} dB`;

/** An id no track, clip or section has (studio's own pattern: `t<n>`, `c<n>`, `s<n>`). */
export function freshId(d: MixDoc, p: "t" | "c" | "s", taken: string[] = []): string {
  const used = new Set([
    ...taken,
    ...d.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]),
    ...d.sections.map((s) => s.id),
  ]);
  let n = 1;
  while (used.has(`${p}${n}`)) n++;
  return `${p}${n}`;
}

/** The ops that put each take on a new track of its own, its whole length at 0:00 (Add from Gallery). */
export function addTakesOps(
  d: MixDoc,
  takes: { id: string; title: string; seconds: number; stem?: Stem }[],
): Op[] {
  const ids: string[] = [];
  return takes.flatMap((t) => {
    const track = freshId(d, "t", ids);
    ids.push(track);
    const clip = freshId(d, "c", ids);
    ids.push(clip);
    return [
      {
        op: "track_add",
        track: {
          id: track,
          name: t.title.slice(0, 80) || "Track",
          ...(t.stem && { stem: t.stem }),
        },
      },
      { op: "clip_add", track, clip: { id: clip, take_id: t.id, at: 0, out: ms(t.seconds) } },
    ] as Op[];
  });
}

/** Loop: how many times a clip fits back to back, itself included, before the next clip on its track or `end`. */
export function loopRoom(d: MixDoc, id: string, end = 3600): number {
  const { track: t, clip: c } = find(d, id);
  if (!t || !c) return 0;
  const e = clipEnd(c);
  const stop = Math.min(end, 3600, ...t.clips.filter((x) => x.at >= e - 1e-9).map((x) => x.at));
  return 1 + Math.max(0, Math.floor((stop - e + 1e-9) / (c.out - c.in)));
}

/** Loop: the clip `times` in all, each copy right after the last (chained clip_duplicate with new_id). */
export function loopOps(d: MixDoc, id: string, times: number): Op[] {
  const ids: string[] = [];
  let from = id;
  const ops: Op[] = [];
  for (let i = 1; i < times; i++) {
    const n = freshId(d, "c", ids);
    ids.push(n);
    ops.push({ op: "clip_duplicate", id: from, new_id: n });
    from = n;
  }
  return ops;
}

/** The track and clip under an id. */
export function find(d: MixDoc, id: string): { track?: Track; clip?: Clip } {
  for (const t of d.tracks) {
    if (t.id === id) return { track: t };
    const c = t.clips.find((x) => x.id === id);
    if (c) return { track: t, clip: c };
  }
  return {};
}

/** The document with the value ops of a drag (a fader, a knob, a switch) laid over it, as studio will answer them:
 * `track`, the effects, `master` and `mix` sets (given fields over what is there, from the defaults when new; null
 * takes it off), `automation` lanes whole. Other ops wait for studio: they are left out here. */
export function preview(d: MixDoc, ops: Op[]): MixDoc {
  let doc = d;
  const onTrack = (id: string, f: (t: Track) => Track) =>
    (doc = { ...doc, tracks: doc.tracks.map((t) => (t.id === id ? f(t) : t)) });
  const merge = <T extends object>(was: T | undefined, base: T, set: object | null) =>
    set === null ? undefined : (Object.assign({}, was ?? base, set) as T);
  for (const op of ops) {
    if (op.op === "track") onTrack(op.id, (t) => ({ ...t, ...(op.set as Partial<Track>) }));
    else if (op.op === "automation")
      onTrack(op.track, (t) => {
        const a = { ...(t.automation ?? {}) };
        if (op.points?.length) a[op.lane] = op.points;
        else delete a[op.lane];
        return { ...t, automation: a };
      });
    else if (op.op === "eq" || op.op === "compressor" || op.op === "reverb" || op.op === "limiter")
      onTrack(op.track, (t) => ({
        ...t,
        [op.op]: merge(t[op.op] as object, DEFAULTS[op.op], op.set),
      }));
    else if (op.op === "delay")
      onTrack(op.track, (t) => {
        const set = op.set && { ...op.set };
        const was = t.delay && { ...t.delay };
        if (was && set?.time_ms != null) delete was.note;
        if (was && set?.note) delete was.time_ms;
        return { ...t, delay: merge(was, DEFAULTS.delay as Track["delay"] & object, set) };
      });
    else if (op.op === "master") {
      const m = { ...doc.master };
      for (const [k, v] of Object.entries(op.set)) {
        const key = k as keyof typeof m;
        if (key === "limiter" || key === "reference")
          (m as Record<string, unknown>)[key] =
            v === null
              ? undefined
              : { ...(m[key] ?? (key === "limiter" ? DEFAULTS.limiter : {})), ...(v as object) };
        else (m as Record<string, unknown>)[key] = v;
      }
      doc = { ...doc, master: m };
    } else if (op.op === "mix")
      doc = {
        ...doc,
        ...(op.set.reverb_kind && { reverb_kind: op.set.reverb_kind }),
        ...(op.set.bpm !== undefined && { bpm: op.set.bpm ?? undefined }),
      };
  }
  return doc;
}

// ------------------------------------------------------------------ studio

const path = (mix_id: string) => ({ params: { path: { mix_id } } });
export const listMixes = () =>
  ok(api.GET("/v1/studio/mixer/mixes", { params: { query: { limit: 100 } } })).then((r) => r.mixes);
export const getMix = (id: string) => ok(api.GET("/v1/studio/mixer/mixes/{mix_id}", path(id)));
export const createMix = (body: S<"MixCreate"> = {}) =>
  ok(api.POST("/v1/studio/mixer/mixes", { body }));
export const renameMix = (id: string, name: string) =>
  ok(api.PATCH("/v1/studio/mixer/mixes/{mix_id}", { ...path(id), body: { name } }));
export const deleteMix = (id: string) =>
  ok(api.DELETE("/v1/studio/mixer/mixes/{mix_id}", path(id)));
/** POST …/edits on the mix's revision: studio's answer (the mix, its change in words). */
export const editMix = (m: Pick<Mix, "id" | "revision">, ops: Op[], dry_run = false) =>
  ok(
    api.POST("/v1/studio/mixer/mixes/{mix_id}/edits", {
      ...path(m.id),
      headers: { "X-Helm-Client": "web" },
      body: { base_revision: m.revision, ops, dry_run },
    }),
  );
export const undoMix = (m: Pick<Mix, "id" | "revision">, redo = false) =>
  ok(
    redo
      ? api.POST("/v1/studio/mixer/mixes/{mix_id}/redo", {
          ...path(m.id),
          body: { revision: m.revision },
        })
      : api.POST("/v1/studio/mixer/mixes/{mix_id}/undo", {
          ...path(m.id),
          body: { revision: m.revision },
        }),
  );
export const mixRevisions = (id: string) =>
  ok(api.GET("/v1/studio/mixer/mixes/{mix_id}/revisions", path(id))).then((r) => r.revisions);
export const restoreMix = (m: Pick<Mix, "id" | "revision">, to: number) =>
  ok(
    api.POST("/v1/studio/mixer/mixes/{mix_id}/restore", {
      ...path(m.id),
      body: { revision: m.revision, to },
    }),
  );
/** A 409: the mix moved on (another tab, the Assistant). */
export const stale = (e: unknown) => e instanceof ApiError && e.status === 409;

// ------------------------------------------------------------------ render and stems (plan 64 phases 5 and 6)

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
const ended = (s: string) => s === "failed" || s === "cancelled";

/** POST …/render at the mix's revision (README, Mixer: render), then the media job asked about once a second until it
 * succeeds; a failed or cancelled one throws its detail. */
export async function renderMix(
  m: Pick<Mix, "id" | "revision">,
  body: Omit<S<"MixRender">, "revision">,
  wait = sleep,
): Promise<S<"MediaJob">> {
  let job = await ok(
    api.POST("/v1/studio/mixer/mixes/{mix_id}/render", {
      ...path(m.id),
      body: { ...body, revision: m.revision },
    }),
  );
  while (job.status !== "succeeded") {
    if (ended(job.status)) throw new Error(job.failure?.detail ?? `Render ${job.status}.`);
    await wait(1000);
    job = await ok(
      api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: job.id } } }),
    );
  }
  return job;
}

/** The parts each model makes (README, Stems), in the run's order. */
export const STEM_MODELS: [S<"StemModel">, string, Stem[]][] = [
  ["htdemucs", "htdemucs", ["vocals", "drums", "bass", "other"]],
  ["bs-roformer-sw", "BS-Roformer-SW", ["vocals", "drums", "bass", "guitar", "piano", "other"]],
];

/** POST …/takes/{id}/stems (README, Stems), then the run asked about once a second until it ends: its stems in order,
 * each a take with its part. `onStep` gets the run's progress (0..1). */
export async function splitStems(
  takeId: string,
  model: S<"StemModel">,
  onStep?: (f: number) => void,
  wait = sleep,
): Promise<{ id: string; title: string; seconds: number; stem?: Stem }[]> {
  let run = await ok(
    api.POST("/v1/studio/takes/{take_id}/stems", {
      params: { path: { take_id: takeId } },
      body: { model },
    }),
  );
  while (run.status !== "succeeded") {
    if (ended(run.status)) throw new Error(run.error ?? `Split ${run.status}.`);
    if (run.progress) onStep?.(run.progress.step / Math.max(1, run.progress.of));
    await wait(1000);
    run = await ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: run.id } } }));
  }
  return run.outputs.flatMap((o) =>
    o.take_id
      ? [
          {
            id: o.take_id,
            stem: o.audio?.stem,
            title: o.audio?.stem ? o.audio.stem[0].toUpperCase() + o.audio.stem.slice(1) : "Stem",
            seconds: o.audio?.duration_s ?? 0,
          },
        ]
      : [],
  );
}

// ------------------------------------------------------------------ Send to Magic (plan 64 "Send to Magic, small")

type Board = S<"MagicBoard">;
type MagicOp = S<"MagicOp">;
/** A rendered take to place: its block's name and seconds. */
export type Placed = { take: string; name: string; seconds: number };

/** The ops that place takes on a board from 0:00 as music blocks: a mix on the first music lane free over its length
 * (else a new music lane named as the mix), each stem on a new music lane named as its track. */
export function magicSendOps(
  doc: Board["doc"],
  items: Placed[],
  stems: boolean,
  laneName: string,
): MagicOp[] {
  const fps = doc.target.fps;
  const taken = new Set([...doc.lanes.map((l) => l.id), ...doc.blocks.map((b) => b.id)]);
  const fresh = (p: string) => {
    let n = 1;
    while (taken.has(`${p}${n}`)) n++;
    taken.add(`${p}${n}`);
    return `${p}${n}`;
  };
  const ops: MagicOp[] = [];
  for (const it of items) {
    const length = Math.max(1, Math.round(it.seconds * fps));
    let lane = stems
      ? undefined
      : doc.lanes.find(
          (l) =>
            l.role === "music" &&
            !l.off &&
            !doc.blocks.some((b) => b.lane === l.id && b.at < length),
        )?.id;
    if (!lane) {
      lane = fresh("l");
      const name = (stems ? it.name : laneName).slice(0, 80);
      ops.push({ op: "lane_add", lane: { id: lane, name, role: "music" } } as MagicOp);
    }
    ops.push({
      op: "add",
      mode: "overwrite",
      block: {
        id: fresh("b"),
        lane,
        at: 0,
        length,
        kind: "music",
        name: it.name.slice(0, 60),
        request: { kind: "music" },
        takes: [it.take],
        pinned: it.take,
        effects: [],
      },
    } as MagicOp);
  }
  return ops;
}

/** Send to Magic: the mix rendered as mixed (or each track as a take), then placed on the board (or a new one named as
 * the mix) from 0:00 in one edit. Answers the board. */
export async function sendToMagic(
  m: Mix,
  to: { board: string | null; stems: boolean },
  wait = sleep,
): Promise<Board> {
  const job = await renderMix(m, { mode: to.stems ? "takes" : "mix" }, wait);
  const ids = to.stems ? (job.take_ids ?? []) : job.take_id ? [job.take_id] : [];
  if (!ids.length) throw new Error("Nothing rendered.");
  const prefix = `${m.name} · `; // a stem take is titled "<mix> · <track>"
  const items = await Promise.all(
    ids.map(async (take) => {
      const t = await ok(
        api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: take } } }),
      );
      const name = to.stems && t.title.startsWith(prefix) ? t.title.slice(prefix.length) : m.name;
      return { take, name, seconds: t.audio?.duration_s ?? lengthOf(m.doc) };
    }),
  );
  const b = (
    to.board
      ? await ok(
          api.GET("/v1/studio/magic/boards/{board_id}", {
            params: { path: { board_id: to.board } },
          }),
        )
      : await ok(api.POST("/v1/studio/magic/boards", { body: { name: m.name.slice(0, 80) } }))
  ) as Board;
  try {
    const r = await ok(
      api.POST("/v1/studio/magic/boards/{board_id}/edits", {
        params: { path: { board_id: b.id } },
        headers: { "X-Helm-Client": "web" },
        body: { base_revision: b.revision, ops: magicSendOps(b.doc, items, to.stems, m.name) },
      }),
    );
    return r.board;
  } catch (e) {
    if (!to.board)
      // the new board stays empty: take it away
      await api.DELETE("/v1/studio/magic/boards/{board_id}", {
        params: { path: { board_id: b.id } },
      });
    throw e;
  }
}
// ------------------------------------------------------------------ regenerate (API 1.155, plan 66 phase 5)

export type Regen = S<"MixRegen">;
export type RegenMode = S<"MixRegenerate">["mode"];
export type Variant = NonNullable<S<"MixRegenerate">["variant"]>;
/** A range on one clip, or on stems of one song (a section's Repaint, flow 5): mix seconds. */
export type Range = { clips: string[]; from: number; to: number };

export const MODE_WORDS: Record<RegenMode, string> = {
  repaint: "Repaint",
  cover: "Cover",
  new_take: "New take",
  new_part: "New part",
};
/** Lego's parts (API 1.156, board RG6 Part ▾): ACE-Step's twelve tracks, in its order. */
export type LegoTrack = S<"LegoTrack">;
export const LEGO_TRACKS: LegoTrack[] = [
  "vocals",
  "backing_vocals",
  "drums",
  "bass",
  "guitar",
  "keyboard",
  "percussion",
  "strings",
  "synth",
  "fx",
  "brass",
  "woodwinds",
];
/** A part as a track's name (studio's partWord): "Strings", "Backing vocals", "FX". */
export const partWord = (t: string) =>
  t === "fx" ? "FX" : t[0].toUpperCase() + t.slice(1).replace(/_/g, " ");
/** A stem's part as Lego names it (piano is keyboard; `other` has none). */
export const LEGO_OF: Record<string, LegoTrack> = {
  vocals: "vocals",
  drums: "drums",
  bass: "bass",
  guitar: "guitar",
  piano: "keyboard",
};
/** Model ▾ (board RG2): the variant, its word, its note. */
export const VARIANTS: [Variant, string, string?][] = [
  ["xl-turbo", "XL turbo"],
  ["xl-sft", "XL sft", "best"],
  ["turbo-2b", "2B turbo", "fast"],
];

/** A range edge snapped (plan 66 decision 9): to the beat when the mix has a bpm, else to 0.1 s. */
export function snapTime(t: number, bpm?: number): number {
  const step = bpm ? 60 / bpm : 0.1;
  return Math.round(Math.max(0, Math.round(t / step) * step) * 1000) / 1000;
}

/** m:ss.t, the Inspector's From and To (board RG1 "0:48.0"). */
export const clockTenths = (t: number) => {
  const d = Math.round(Math.max(0, t) * 10);
  return `${Math.floor(d / 600)}:${String(Math.floor((d % 600) / 10)).padStart(2, "0")}.${d % 10}`;
};

/** Warm GPU seconds of one run, studio's regenEstimate twin (plan 66's measured rates: a 30 s window repaint, the
 * whole song for a cover; the split when Via song; Lego on the 2B base on the seconds heard, rangeS 0 the whole). */
export function regenEstimate(
  mode: RegenMode,
  variant: Variant | "base-2b",
  split: "htdemucs" | "bs-roformer-sw" | "",
  songS: number,
  rangeS: number,
): number {
  if (variant === "base-2b")
    return Math.round(0.76 * (rangeS > 0 ? Math.min(songS, rangeS + 60) : songS));
  let perS = { "turbo-2b": 0.1, "xl-turbo": 0.15, "xl-sft": 1.0 }[variant];
  let heardS = songS;
  if (mode === "repaint") {
    perS = { "turbo-2b": 0.1, "xl-turbo": 0.14, "xl-sft": 1.26 }[variant];
    heardS = Math.min(songS, rangeS + 60);
  }
  let s = perS * heardS; // the split runs on the whole song
  if (split === "htdemucs") s += 0.037 * songS;
  else if (split === "bs-roformer-sw") s += 0.46 * songS;
  return Math.round(s);
}

/** A clip take's versions (Mix.versions: oldest first, itself among them), or none. */
export const versionsOf = (m: Pick<Mix, "versions">, take: string): string[] =>
  m.versions?.[take] ?? [];
/** Clip c's versions (RG4): its take's, but none on an untouched part of a clip whose range was regenerated (it holds
 * the original while another clip of its track holds a later version: plan 66, versions per section). */
export const clipVersions = (m: Pick<Mix, "versions">, doc: MixDoc, c: Clip): string[] => {
  const vs = versionsOf(m, c.take_id);
  if (c.take_id !== vs[0]) return vs;
  const t = doc.tracks.find((x) => x.clips.some((y) => y.id === c.id));
  return t?.clips.some((x) => x.take_id !== vs[0] && vs.includes(x.take_id)) ? [] : vs;
};
/** A version's word: the first is the Original, then Take 2, Take 3… (board RG4). */
export const versionWord = (i: number) => (i ? `Take ${i + 1}` : "Original");

/** The regenerates on a clip (Mix.regens), running or failed. */
export const regensOn = (m: Pick<Mix, "regens">, clip: string) =>
  (m.regens ?? []).filter((g) => g.clips.includes(clip));

/** POST …/regenerate at the mix's revision: the regenerate, running (README, Mixer: regenerate). */
export const regenerate = (
  m: Pick<Mix, "id" | "revision">,
  body: Omit<S<"MixRegenerate">, "base_revision">,
) =>
  ok(
    api.POST("/v1/studio/mixer/mixes/{mix_id}/regenerate", {
      ...path(m.id),
      body: { ...body, base_revision: m.revision },
    }),
  );
/** DELETE …/regenerate/{id}: stops a running one, or clears a failed one. */
export const stopRegen = (mixId: string, regenId: string) =>
  ok(
    api.DELETE("/v1/studio/mixer/mixes/{mix_id}/regenerate/{regen_id}", {
      params: { path: { mix_id: mixId, regen_id: regenId } },
    }),
  );
