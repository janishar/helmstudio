// The Mixer's document on the page (plan 64 phase 3, board docs/mock/MixerBoard.dc.html; contracts/README.md "Mixer"):
// the contract's types, the look of tracks and sections, the strip's readouts and the fader's scale, and the calls to
// studio. Studio keeps the mix rules: the page sends ops and shows the mix studio answers (no local apply).
import { ApiError, api, ok, type S } from "@/lib/api";
import { desktop } from "@/lib/desktop";
import { MAGNET_PX, snapPoint } from "@/lib/timeline";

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
export type Bus = S<"MixBus">;
export type Send = S<"MixSend">;
export type EQ = S<"MixEQ">;
export type EQBand = S<"MixEQBand">;
export type BandType = EQBand["type"];
export type FxEffect = S<"MixEffect">;
export type FxType = FxEffect["type"];
/** A strip's inserts (EQ Comp Dly Lim); the reverb is a bus since plan 68. */
export type Effect = "eq" | "compressor" | "delay" | "limiter";
/** A strip with inserts, fader and sends: a track or a group (an FX bus has only EQ). */
export type Strip = Track | Bus;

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
/** An FX bus's look by its effect (board BU1: Hall, Echo, Wide), its own colour over it. */
export const FX_LOOK: Record<FxType, [string, string]> = {
  reverb: ["#8a6cf0", "#6d4fe0"],
  delay: ["#2f9fe0", "#2563eb"],
  chorus: ["#d946ef", "#a21caf"],
};
const GROUP_ORDER: Colour[] = ["amber", "emerald", "rose", "sky"];
/** A bus's two colours: its own, else an FX bus's effect look, a group's by its place among the groups. */
export function busColours(d: MixDoc, b: Bus): [string, string] {
  if (b.colour) return COLOURS[b.colour];
  if (b.kind === "fx") return FX_LOOK[b.effect?.type ?? "reverb"];
  const i = d.buses.filter((x) => x.kind === "group").indexOf(b);
  return COLOURS[GROUP_ORDER[Math.max(0, i) % GROUP_ORDER.length]];
}
export const busVars = (d: MixDoc, b: Bus) => {
  const [c1, c2] = busColours(d, b);
  return { "--c1": c1, "--c2": c2 } as React.CSSProperties;
};
/** "FX 2" (its place among the FX buses) or "Group". */
export const busTag = (d: MixDoc, b: Bus) =>
  b.kind === "fx" ? `FX ${d.buses.filter((x) => x.kind === "fx").indexOf(b) + 1}` : "Group";
/** An FX bus's effect LED: "Rev" "Hall", "Dly" "1/4", "Cho" "0.8". */
export function fxLed(e: FxEffect | undefined): [string, string] {
  if (!e || e.type === "reverb") {
    const r = e?.room ?? "room";
    return ["Rev", r[0].toUpperCase() + r.slice(1)];
  }
  if (e.type === "delay") return ["Dly", e.note ?? `${e.time_ms}ms`];
  return ["Cho", String(e.rate_hz)];
}
/** The FX buses' sources: the tracks and groups whose send to it is on. */
export const sourcesOf = (d: MixDoc, bus: string): Strip[] =>
  [...d.tracks, ...d.buses].filter((s) => s.sends?.[bus]?.on);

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

/** A clip's stretch ratio (1: none). */
export const ratioOf = (c: Pick<Clip, "stretch">) => c.stretch?.ratio ?? 1;
/** A clip's length on the mix: its span of the take × its stretch (API 1.174). Every reader of a clip's end or length
 * goes through this or clipEnd. */
export const clipLen = (c: Pick<Clip, "in" | "out" | "stretch">) => (c.out - c.in) * ratioOf(c);
export const clipEnd = (c: Pick<Clip, "at" | "in" | "out" | "stretch">) => c.at + clipLen(c);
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

/** The effect chips in strip order (EQ Comp Dly Lim), with their short value ("3:1", "1/8", "−1"). */
export const CHIPS: [Effect, string][] = [
  ["eq", "EQ"],
  ["compressor", "Comp"],
  ["delay", "Dly"],
  ["limiter", "Lim"],
];
export function chipValue(t: Strip, fx: Effect): string {
  if (fx === "compressor" && t.compressor) return `${t.compressor.ratio}:1`;
  if (fx === "delay" && t.delay) return t.delay.note ?? `${t.delay.time_ms}ms`;
  if (fx === "limiter" && t.limiter) return dbText(t.limiter.ceiling_db).replace(".0", "");
  return "";
}
/** A band that changes the sound: on, and a cut or notch, or a bell or shelf off 0 dB. */
export const bandActive = (b: EQBand) => b.on && (!hasGain(b.type) || b.db !== 0);
/** The EQ in a word for the Inspector ("6 bands", "1 band", "Flat"). */
export function eqText(e: EQ | undefined): string {
  if (!e) return "Off";
  const n = e.bands.filter(bandActive).length;
  return n ? `${n} band${n > 1 ? "s" : ""}` : "Flat";
}

/** The groups `out` leads through, nearest first (studio's Doc.Chain). */
export function chainOf(d: MixDoc, out: string | undefined): Bus[] {
  const chain: Bus[] = [];
  for (let o = out; o && chain.length <= d.buses.length;) {
    const g = d.buses.find((b) => b.id === o);
    if (!g) break;
    chain.push(g);
    o = g.out;
  }
  return chain;
}
/** Any track or group soloed and playing: not muted or off, nor a group it goes through (studio's soloing). */
const soloing = (d: MixDoc) => {
  const plays = (out: string | undefined) => !chainOf(d, out).some((g) => g.mute || g.off);
  return (
    d.tracks.some((x) => x.solo && !x.mute && !x.off && plays(x.out)) ||
    d.buses.some((b) => b.kind === "group" && b.solo && !b.mute && !b.off && plays(b.out))
  );
};
/** A track plays: not off or muted, nor a group it goes through; soloed (itself or a group it goes through) when any
 * track or group is (studio's Doc.Audible). */
export function audible(d: MixDoc, t: Track): boolean {
  if (t.mute || t.off) return false;
  let soloed = t.solo;
  for (const g of chainOf(d, t.out)) {
    if (g.mute || g.off) return false;
    soloed = soloed || !!g.solo;
  }
  return soloed || !soloing(d);
}
/** A bus passes sound: not off or muted, nor a group it goes through; FX returns are solo-safe (BusAudible). */
export const busAudible = (d: MixDoc, b: Bus) =>
  !b.mute && !b.off && !chainOf(d, b.out).some((g) => g.mute || g.off);
/** Whether routing group `b` into group `a` loops: `a` is `b` or under it. */
export const loops = (d: MixDoc, a: Bus, b: Bus) =>
  a.id === b.id || chainOf(d, a.out).some((g) => g.id === b.id);

// ------------------------------------------------------------------ the 8-band EQ (BU6, ParametricEQ)

export const SHELF_Q = 0.707;
/** A new EQ's bands (contracts MixEQ): 1-3 low shelf, bell, high shelf at 0 dB (on), 4-8 off. */
export const NEW_BANDS: EQBand[] = [
  { type: "low_shelf", hz: 120, db: 0, q: SHELF_Q, on: true },
  { type: "bell", hz: 1200, db: 0, q: 1, on: true },
  { type: "high_shelf", hz: 8000, db: 0, q: SHELF_Q, on: true },
  { type: "low_cut", hz: 30, db: 0, q: SHELF_Q, on: false },
  { type: "bell", hz: 250, db: 0, q: 1, on: false },
  { type: "bell", hz: 3000, db: 0, q: 1, on: false },
  { type: "notch", hz: 6000, db: 0, q: 4, on: false },
  { type: "high_cut", hz: 18000, db: 0, q: SHELF_Q, on: false },
];
/** Each band's fixed colour (its dot and tile). */
export const BAND_COLOURS = [
  "#f59e0b",
  "#84cc16",
  "#14b8a6",
  "#38bdf8",
  "#818cf8",
  "#c084fc",
  "#f472b6",
  "#fb7185",
];
export const BAND_TYPES: [BandType, string][] = [
  ["bell", "Bell"],
  ["low_shelf", "Low shelf"],
  ["high_shelf", "High shelf"],
  ["low_cut", "Low cut"],
  ["high_cut", "High cut"],
  ["notch", "Notch"],
];
/** Each type's glyph (a 16 × 12 path). */
export const BAND_GLYPH: Record<BandType, string> = {
  bell: "M1 9C5 9 6 2 8 2S11 9 15 9",
  low_shelf: "M1 3H5C8 3 8 9 11 9H15",
  high_shelf: "M1 9H5C8 9 8 3 11 3H15",
  low_cut: "M2 10C4 3 5 3 8 3H15",
  high_cut: "M1 3H8C11 3 12 3 14 10",
  notch: "M1 3H6L8 10L10 3H15",
};
/** Cuts and notch have no gain. */
export const hasGain = (t: BandType) => t === "bell" || t === "low_shelf" || t === "high_shelf";

/** One band's RBJ biquad at a sample rate: [b0, b1, b2, a0, a1, a2], as ffmpeg's `equalizer`, `lowshelf`,
 * `highshelf`, `highpass`/`lowpass` (p=2), `bandreject` with `t=q:w=<q>` (a shelf at Q 0.707: `t=s:w=1`, slope 1,
 * which is Q 1/√2). Web Audio's BiquadFilterNode is the same cookbook. */
export function rbj(b: EQBand, rate: number): [number, number, number, number, number, number] {
  const w = (2 * Math.PI * Math.min(b.hz, rate * 0.49)) / rate;
  const cs = Math.cos(w);
  const shelf = b.type === "low_shelf" || b.type === "high_shelf";
  const al = Math.sin(w) / (2 * (shelf && b.q === SHELF_Q ? Math.SQRT1_2 : b.q));
  const A = 10 ** (b.db / 40);
  const sa = 2 * Math.sqrt(A) * al;
  switch (b.type) {
    case "bell":
      return [1 + al * A, -2 * cs, 1 - al * A, 1 + al / A, -2 * cs, 1 - al / A];
    case "low_shelf":
      return [
        A * (A + 1 - (A - 1) * cs + sa),
        2 * A * (A - 1 - (A + 1) * cs),
        A * (A + 1 - (A - 1) * cs - sa),
        A + 1 + (A - 1) * cs + sa,
        -2 * (A - 1 + (A + 1) * cs),
        A + 1 + (A - 1) * cs - sa,
      ];
    case "high_shelf":
      return [
        A * (A + 1 + (A - 1) * cs + sa),
        -2 * A * (A - 1 + (A + 1) * cs),
        A * (A + 1 + (A - 1) * cs - sa),
        A + 1 - (A - 1) * cs + sa,
        2 * (A - 1 - (A + 1) * cs),
        A + 1 - (A - 1) * cs - sa,
      ];
    case "low_cut":
      return [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2, 1 + al, -2 * cs, 1 - al];
    case "high_cut":
      return [(1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + al, -2 * cs, 1 - al];
    default:
      return [1, -2 * cs, 1, 1 + al, -2 * cs, 1 - al];
  }
}
/** A cut at 48 dB/oct (contracts MixEQSlope): four 12 dB biquads in series, three Butterworth, the band's Q last. */
export const isCut = (t: BandType) => t === "low_cut" || t === "high_cut";
export const slopeOf = (b: EQBand) => (isCut(b.type) && b.slope === 48 ? 48 : 12);
export const cascade = (b: EQBand): EQBand[] =>
  slopeOf(b) === 48 ? [...Array(3).fill({ ...b, q: SHELF_Q }), b] : [b];
/** A band's gain in dB at `hz` (48 kHz, the render's rate); a 48 dB cut its four biquads'. */
export function bandDb(b: EQBand, hz: number): number {
  if (slopeOf(b) === 48) return cascade(b).reduce((s, x) => s + biquadDb(x, hz), 0);
  return biquadDb(b, hz);
}
function biquadDb(b: EQBand, hz: number): number {
  const [b0, b1, b2, a0, a1, a2] = rbj(b, 48000);
  const w = (2 * Math.PI * hz) / 48000;
  const [c1, s1, c2, s2] = [Math.cos(w), Math.sin(w), Math.cos(2 * w), Math.sin(2 * w)];
  const nr = b0 + b1 * c1 + b2 * c2;
  const ni = b1 * s1 + b2 * s2;
  const dr = a0 + a1 * c1 + a2 * c2;
  const di = a1 * s1 + a2 * s2;
  return 10 * Math.log10(Math.max(1e-12, (nr * nr + ni * ni) / (dr * dr + di * di)));
}
/** The curve's axes in its 336 × 140 box: x log 20 Hz–20 kHz, y 0 dB at 70 and ±12 dB at 30 and 110. */
export const EQ_W = 336;
export const EQ_H = 140;
export const eqX = (hz: number) => (Math.log10(hz / 20) / 3) * EQ_W;
export const eqY = (db: number) => 70 - (db * 40) / 12;
/** "120 Hz", "1.2 kHz". */
export const hzText = (v: number) =>
  v >= 1000 ? `${+(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** A band as its knobs hold it: 3 significant figures of Hz in 20–20 000, 0.5 dB steps in ±18, Q 0.1–18. */
export const bandSnap = (b: EQBand): EQBand => ({
  ...b,
  hz: clamp(Number(b.hz.toPrecision(3)), 20, 20000),
  db: clamp(Math.round(b.db * 2) / 2, -18, 18),
  q: clamp(Math.round(b.q * 100) / 100, 0.1, 18),
});
/** Whether a drag sets Q (EQ Eight): ⌥ on any band, or a cut's or notch's ↕ (they have no gain). */
export const dragsQ = (b: EQBand, alt: boolean) => alt || !hasGain(b.type);
/** A dot dragged by (dx, dy) curve units from where it started: ↔ Hz, ↕ dB (a band with gain) or Q (a cut, a notch;
 * Q doubles every 40 units up); ⌥: ↕ Q only. */
export function bandDrag(b: EQBand, dx: number, dy: number, alt = false): EQBand {
  // a box not laid out yet (width 0) gives NaN or an infinity: no move
  if (!Number.isFinite(dx)) dx = 0;
  if (!Number.isFinite(dy)) dy = 0;
  if (dragsQ(b, alt)) {
    const hz = alt ? b.hz : 20 * 10 ** (((eqX(b.hz) + dx) / EQ_W) * 3);
    return bandSnap({ ...b, hz, q: b.q * 2 ** (-dy / 40) });
  }
  const hz = 20 * 10 ** (((eqX(b.hz) + dx) / EQ_W) * 3);
  return bandSnap({ ...b, hz, db: b.db - (dy * 12) / 40 });
}
/** A Q as the knob and the drag tag show it: "0.60", "1.2", "4". */
export const qText = (q: number) => (q < 1 ? q.toFixed(2) : String(+q.toFixed(2)));
/** A focused dot's key: up/down 0.5 dB (shift 5), left/right a sixth of an octave (shift an octave). */
export function bandKey(b: EQBand, key: string, shift: boolean): EQBand | null {
  if ((key === "ArrowUp" || key === "ArrowDown") && hasGain(b.type))
    return bandSnap({ ...b, db: b.db + (key === "ArrowUp" ? 0.5 : -0.5) * (shift ? 10 : 1) });
  if (key === "ArrowLeft" || key === "ArrowRight")
    return bandSnap({
      ...b,
      hz: b.hz * 2 ** ((key === "ArrowRight" ? 1 : -1) * (shift ? 1 : 1 / 6)),
    });
  return null;
}
/** The wheel on a dot: Q up (wheel up) or down by 2^0.1 a notch. */
export const bandWheel = (b: EQBand, deltaY: number) =>
  bandSnap({ ...b, q: b.q * 2 ** (deltaY < 0 ? 0.1 : -0.1) });
/** "5 Bell +2.0 dB at 1.2 kHz". */
export const bandText = (b: EQBand, i: number) =>
  `${i + 1} ${BAND_TYPES.find((x) => x[0] === b.type)![1]}${hasGain(b.type) ? ` ${dbText(b.db, true)} dB` : ""}${slopeOf(b) === 48 ? " 48 dB/oct" : ""} at ${hzText(b.hz)}`;

/** What an effect starts at (studio's defaults): shown before one is set. */
export const DEFAULTS = {
  eq: { on: true, bands: NEW_BANDS },
  compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
  delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
  limiter: { on: true, ceiling_db: -1, release_ms: 50 },
} satisfies Record<Effect, object>;
export const NEW_SEND: Send = { on: true, send_db: -18, pre: false };
/** An FX bus's effect at its type's defaults (studio's NewEffect). */
export const NEW_EFFECT: Record<FxType, FxEffect> = {
  reverb: { type: "reverb", room: "room", size: 100, mix: 100 },
  delay: { type: "delay", note: "1/4", feedback: 35, ping_pong: false },
  chorus: { type: "chorus", rate_hz: 0.8, depth: 40 },
};
export const FX_NAMES: Record<FxType, string> = {
  reverb: "Reverb",
  delay: "Delay",
  chorus: "Chorus",
};

const sameBands = (a: EQBand[], b: EQBand[]) =>
  a.length === b.length &&
  a.every((x, i) => (Object.keys(x) as (keyof EQBand)[]).every((k) => x[k] === b[i][k]));
/** Reset (the popup's icon, the chip's menu): the effect's values back to its defaults in one op, its switch kept;
 * null when it is off or already there. An EQ (a track's, group's, FX bus's or the master's: `owner`) resets its
 * bands. */
export function resetOp(t: Partial<Pick<Strip, Effect>>, fx: Effect, owner: string): Op | null {
  const v = t[fx] as Record<string, unknown> | undefined;
  if (!v) return null;
  if (fx === "eq")
    return sameBands((v as EQ).bands, NEW_BANDS) ? null : { op: "eq", track: owner, reset: true };
  const d = DEFAULTS[fx] as Record<string, unknown>;
  if (Object.keys(d).every((k) => k === "on" || v[k] === d[k]) && v.time_ms == null) return null;
  return { op: fx, track: owner, set: { ...d, on: v.on } } as Op;
}
/** The compressor's presets (MX4 Gentle, Vocal, Punch): values, not a mode. */
export const COMP_PRESETS = {
  Gentle: { threshold_db: -18, ratio: 2, makeup_db: 2 },
  Vocal: { threshold_db: -20, ratio: 3, makeup_db: 3 },
  Punch: { threshold_db: -14, ratio: 4, makeup_db: 4 },
} as const;
export const NOTES: S<"MixNote">[] = ["1/4", "1/8", "1/8.", "1/16"];
export const LUFS: S<"MixLUFS">[] = [-14, -16, -9];
/** Each FX effect's lanes (`fx:<param>`): name, label and range (studio's FXParams). */
export const FX_PARAMS: Record<FxType, [string, string, number, number][]> = {
  reverb: [
    ["size", "Size", 50, 200],
    ["mix", "Mix", 0, 100],
  ],
  delay: [
    ["time", "Time", 1, 2000],
    ["feedback", "Feedback", 0, 95],
  ],
  chorus: [
    ["rate", "Rate", 0.1, 10],
    ["depth", "Depth", 0, 100],
  ],
};
/** A strip's lanes in its picker (BU5): a track's Volume, Pan, Delay and a send per FX bus; a group's Volume, Pan
 * and sends; an FX bus's Volume and its effect's params. [lane, label]. */
export function lanesOf(d: MixDoc, owner: string): [Lane, string][] {
  const fx = d.buses.find((b) => b.id === owner && b.kind === "fx");
  if (fx)
    return [
      ["volume", "Volume"],
      ...FX_PARAMS[fx.effect?.type ?? "reverb"].map(([p, l]): [Lane, string] => [`fx:${p}`, l]),
    ];
  const sends = d.buses
    .filter((b) => b.kind === "fx")
    .map((b): [Lane, string] => [`send:${b.id}`, `${b.name} send`]);
  const group = d.buses.some((b) => b.id === owner);
  return [
    ["volume", "Volume"],
    ["pan", "Pan"],
    ...(group ? [] : [["delay", "Delay"] as [Lane, string]]),
    ...sends,
  ];
}
/** A lane's range (MixLane). */
export function laneRange(l: Lane): [number, number] {
  if (l === "volume") return [-60, 12];
  if (l === "pan") return [-100, 100];
  if (l === "delay") return [0, 100];
  if (l.startsWith("send:")) return [-60, 0];
  const p = Object.values(FX_PARAMS)
    .flat()
    .find((x) => `fx:${x[0]}` === l);
  return p ? [p[2], p[3]] : [0, 100];
}
/** Time and Rate lanes step (a point holds to the next); the others ramp. */
export const stepped = (l: Lane) => l === "fx:time" || l === "fx:rate";
/** A lane's value in words: "−6.0 dB", "L12", "40%", "140 %", "250 ms", "0.8 Hz". */
export function laneText(l: Lane, v: number): string {
  if (l === "pan") return panText(v);
  if (l === "delay") return `${Math.round(v)}%`;
  if (l === "fx:time") return `${Math.round(v)} ms`;
  if (l === "fx:rate") return `${Math.round(v * 10) / 10} Hz`;
  if (l.startsWith("fx:")) return `${Math.round(v)} %`;
  return `${dbText(v)} dB`;
}

/** An id no track, clip, section or bus has (studio's own pattern: `t<n>`, `c<n>`, `s<n>`, `b<n>`). */
export function freshId(d: MixDoc, p: "t" | "c" | "s" | "b", taken: string[] = []): string {
  const used = new Set([
    ...taken,
    ...d.tracks.flatMap((t) => [t.id, ...t.clips.map((c) => c.id)]),
    ...d.sections.map((s) => s.id),
    ...d.buses.map((b) => b.id),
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
  return 1 + Math.max(0, Math.floor((stop - e + 1e-9) / clipLen(c)));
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

/** The track, clip or bus under an id. */
export function find(d: MixDoc, id: string): { track?: Track; clip?: Clip; bus?: Bus } {
  for (const t of d.tracks) {
    if (t.id === id) return { track: t };
    const c = t.clips.find((x) => x.id === id);
    if (c) return { track: t, clip: c };
  }
  const bus = d.buses.find((b) => b.id === id);
  return bus ? { bus } : {};
}
/** The track or bus with an id (a strip's owner). */
export const stripOf = (d: MixDoc, id: string): Track | Bus | undefined =>
  d.tracks.find((t) => t.id === id) ?? d.buses.find((b) => b.id === id);

/** The document with the value ops of a drag (a fader, a knob, a switch) laid over it, as studio will answer them:
 * `track` and `bus` sets, the effects (on a track, group, FX bus or the master's EQ), sends, `master` and `mix` sets
 * (given fields over what is there, from the defaults when new; null takes it off), `automation` lanes whole. Other
 * ops wait for studio: they are left out here. */
export function preview(d: MixDoc, ops: Op[]): MixDoc {
  let doc = d;
  const on = (id: string, f: (s: Strip) => Strip) => {
    if (id === "master") return;
    doc = doc.tracks.some((t) => t.id === id)
      ? { ...doc, tracks: doc.tracks.map((t) => (t.id === id ? (f(t) as Track) : t)) }
      : { ...doc, buses: doc.buses.map((b) => (b.id === id ? (f(b) as Bus) : b)) };
  };
  const merge = <T extends object>(was: T | undefined, base: T, set: object | null) =>
    set === null ? undefined : (Object.assign({}, was ?? base, set) as T);
  const eqOf = (was: EQ | undefined, op: Extract<Op, { op: "eq" }>): EQ | undefined => {
    if (op.set === null) return undefined;
    let e: EQ = { ...(was ?? DEFAULTS.eq), bands: [...(was ?? DEFAULTS.eq).bands] };
    if (op.reset) e = { ...e, bands: [...NEW_BANDS] };
    if (op.set) e = { ...e, ...op.set };
    if (op.band && op.band_set) {
      const i = op.band - 1;
      e.bands[i] = { ...e.bands[i], ...op.band_set };
    }
    return e;
  };
  for (const op of ops) {
    if (op.op === "track") on(op.id, (t) => ({ ...t, ...(op.set as Partial<Track>) }));
    else if (op.op === "bus")
      on(op.id, (s) => {
        const { effect, ...rest } = op.set;
        const b = { ...(s as Bus), ...(rest as Partial<Bus>) };
        if (effect) {
          const was = b.effect ?? NEW_EFFECT.reverb;
          const base = effect.type && effect.type !== was.type ? NEW_EFFECT[effect.type] : was;
          const e = { ...base, ...effect } as FxEffect;
          if (effect.time_ms != null) delete e.note;
          if (effect.note) delete e.time_ms;
          b.effect = e;
        }
        return b;
      });
    else if (op.op === "automation")
      on(op.track, (t) => {
        const a = { ...(t.automation ?? {}) };
        if (op.points?.length) a[op.lane] = op.points;
        else delete a[op.lane];
        return { ...t, automation: a };
      });
    else if (op.op === "eq") {
      if (op.track === "master")
        doc = { ...doc, master: { ...doc.master, eq: eqOf(doc.master.eq, op) } };
      else on(op.track, (t) => ({ ...t, eq: eqOf(t.eq, op) }));
    } else if (op.op === "compressor" || op.op === "limiter")
      on(op.track, (t) => ({
        ...t,
        [op.op]: merge(t[op.op] as object, DEFAULTS[op.op], op.set),
      }));
    else if (op.op === "delay")
      on(op.track, (t) => {
        const set = op.set && { ...op.set };
        const was = t.delay && { ...t.delay };
        if (was && set?.time_ms != null) delete was.note;
        if (was && set?.note) delete was.time_ms;
        return { ...t, delay: merge(was, DEFAULTS.delay as Track["delay"] & object, set) };
      });
    else if (op.op === "send")
      on(op.from, (t) => {
        const sends = { ...(t.sends ?? {}) };
        if (op.set === null) delete sends[op.bus];
        else sends[op.bus] = { ...(sends[op.bus] ?? NEW_SEND), ...op.set };
        return { ...t, sends };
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
    } else if (op.op === "clip" && op.set.stretch !== undefined) {
      // a stretch shown while its knob or edge is dragged (and the Assistant's card drawn): the clip's new length
      const st = op.set.stretch;
      doc = {
        ...doc,
        tracks: doc.tracks.map((t) => ({
          ...t,
          clips: t.clips.map((c) => (c.id === op.id ? withStretch(c, st) : c)),
        })),
      };
    } else if (op.op === "mix")
      doc = { ...doc, ...(op.set.bpm !== undefined && { bpm: op.set.bpm ?? undefined }) };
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
 * succeeds; a failed or cancelled one throws its detail. `onStep` gets the job's progress (0..1; 0 before the first). */
export async function renderMix(
  m: Pick<Mix, "id" | "revision">,
  body: Omit<S<"MixRender">, "revision">,
  wait = sleep,
  onStep?: (f: number) => void,
): Promise<S<"MediaJob">> {
  let job = await ok(
    api.POST("/v1/studio/mixer/mixes/{mix_id}/render", {
      ...path(m.id),
      body: { ...body, revision: m.revision },
    }),
  );
  while (job.status !== "succeeded") {
    if (ended(job.status)) throw new Error(job.failure?.detail ?? `Render ${job.status}.`);
    onStep?.(job.progress ? job.progress.frames / Math.max(1, job.progress.total) : 0);
    await wait(1000);
    job = await ok(
      api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: job.id } } }),
    );
  }
  return job;
}

/** Export's render body (MX6): stems, or a master when a loudness is picked (or as mixed, when the master's reference
 * match or limiter is on), else the mix; a mix or master take titled as the file saved (alpha.15 row 8: it was
 * `<mix> · Master` though Mix MP3 was picked). */
export function exportBody(
  r: { kind: "mix" | "stems"; lufs: number | null; name: string },
  master: Pick<MixDoc["master"], "reference" | "limiter">,
): Omit<S<"MixRender">, "revision"> {
  if (r.kind === "stems") return { mode: "stems" };
  const name = r.name.trim().slice(0, 80) || undefined;
  if (r.lufs != null) return { mode: "master", lufs: r.lufs as S<"MixLUFS">, name };
  return master.reference?.match || master.limiter?.on
    ? { mode: "master", lufs: null, name }
    : { mode: "mix", name };
}

/** Plan 70: the models the Mixer runs, by model id (GET /v1/studio/models), and the reason when the caller turned one
 * off: ACE-Step (Repaint, Cover, New take, Lego's New part), YuE2 (plan 69: New take on a YuE2 song, YuE2 Cover),
 * Stems (Split stems, Via song). */
const MIXER_MODELS = {
  ace: ["ace-step-1.5", "ACE-Step is off"],
  yue2: ["yue2-3b", "YuE2 is off"],
  split: ["stems-v1", "Stems is off"],
} as const;
export type MixerOff = Partial<Record<keyof typeof MIXER_MODELS, string>>;
export const mixerOff = (models: Pick<S<"Model">, "id" | "off">[]): MixerOff =>
  Object.fromEntries(
    Object.entries(MIXER_MODELS).flatMap(([k, [id, why]]) =>
      models.some((m) => m.id === id && m.off) ? [[k, why]] : [],
    ),
  );
/** The model a Regenerate mode runs (plan 69, studio's mixer_regen.go): YuE2 for a whole clip's New take on a YuE2
 * song, and its Cover where YuE2 Cover is offered; ACE-Step for the rest (a range, Repaint, New part, Lego). No
 * fallback (plan 70): when it is off the item is greyed with its reason. */
export const regenModel = (
  mode: RegenMode,
  yue: boolean,
  cover: boolean,
  span: boolean,
): "ace" | "yue2" =>
  !span && yue && (mode === "new_take" || (mode === "cover" && cover)) ? "yue2" : "ace";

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
export type LegoModel = "base-2b" | "xl-base";
export type Variant = Exclude<NonNullable<S<"MixRegenerate">["variant"]>, LegoModel>;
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
export const LEGO_MODELS: [LegoModel, string, string?][] = [
  ["base-2b", "2B base"],
  ["xl-base", "XL base", "richer"],
];
export const VARIANTS: [Variant, string, string?][] = [
  ["xl-turbo", "XL turbo"],
  ["xl-sft", "XL sft", "best"],
  ["turbo-2b", "2B turbo", "fast"],
];

/** YuE2 (plan 69): the workflows that make a YuE2 song (New take on one reruns it); yue2-cover covers any song. */
export const YUE2_FLOWS = ["yue2", "yue2-cover", "yue2-score"];
/** The take a New take regenerates on a clip take: its own, or a stem's song Via song; none Via stem or Lego. */
export const songOf = (t: S<"MixTake"> | undefined, via: string) =>
  !t ? undefined : !t.stem ? t.id : via === "song" ? t.stem_of : undefined;
/** Whether the Mixer offers YuE2 Cover: yue2-cover registered (its pack installed), and not in the Mac app (plan 69
 * decision 11: covers dev only; its runner registers it only with envs/sheetsage). Read again after a minute (a
 * runner that comes or goes); false until read. */
let coverOn: boolean | undefined;
let coverRead: Promise<boolean> | undefined;
let coverAt = 0;
export function yue2Cover(): Promise<boolean> {
  if (Date.now() - coverAt > 60_000) {
    coverAt = Date.now();
    coverRead = desktop()
      ? Promise.resolve(false)
      : ok(api.GET("/v1/studio/workflows")).then(
          (r) => r.workflows.some((w) => w.id === "yue2-cover"),
          () => ((coverAt = 0), false), // a failed read is tried again next time
        );
  }
  return coverRead!.then((on) => (coverOn = on));
}
export const yue2CoverNow = () => (void yue2Cover(), coverOn === true);

/** A range edge snapped (plan 66 decision 9): to the beat when the mix has a bpm, else to 0.1 s. */
export function snapTime(t: number, bpm?: number): number {
  const step = bpm ? 60 / bpm : 0.1;
  return Math.round(Math.max(0, Math.round(t / step) * step) * 1000) / 1000;
}

// ------------------------------------------------------------------ snapping (alpha.16 row 3, board MX11-MX11c)

/** What a dragged time snaps to: the playhead, the section markers and every clip's start and end on any track
 * (`skip`'s own aside: a small drag would snap back to it). */
export const snapTargets = (d: MixDoc, playhead: number, skip?: string): number[] => [
  playhead,
  ...d.sections.map((s) => s.at),
  ...d.tracks.flatMap((t) =>
    t.clips.filter((c) => c.id !== skip).flatMap((c) => [c.at, clipEnd(c)]),
  ),
];

/** A dragged time on the magnet: the nearest target (with a bpm, the nearest beat too) within MAGNET_PX (the Timeline's), else null.
 * `on` is the toggle with ⌘ held flipping it. The Timeline's snapPoint, with no frame grid. */
export function magnet(
  t: number,
  targets: number[],
  pps: number,
  on: boolean,
  bpm?: number,
): number | null {
  if (!on) return null;
  const beat = bpm ? 60 / bpm : 0;
  const list = beat ? [...targets, Math.round(t / beat) * beat] : targets;
  const s = snapPoint(t, list, pps, { snap: () => NaN }, MAGNET_PX); // NaN: nothing in reach
  return Number.isNaN(s) ? null : s;
}

/** A moved span (start `at`, `len` long) on the magnet: its start or its end, whichever lands nearer; `at` the new
 * start, `line` where it snapped. Null: neither in reach. */
export function magnetSpan(
  at: number,
  len: number,
  targets: number[],
  pps: number,
  on: boolean,
  bpm?: number,
): { at: number; line: number } | null {
  const a = magnet(at, targets, pps, on, bpm);
  const b = magnet(at + len, targets, pps, on, bpm);
  if (a !== null && (b === null || Math.abs(a - at) <= Math.abs(b - at - len)))
    return { at: a, line: a };
  return b === null ? null : { at: b - len, line: b };
}

/** m:ss.t, the Inspector's From and To (board RG1 "0:48.0"). */
export const clockTenths = (t: number) => {
  const d = Math.round(Math.max(0, t) * 10);
  return `${Math.floor(d / 600)}:${String(Math.floor((d % 600) / 10)).padStart(2, "0")}.${d % 10}`;
};

const LEGO_PER_S = { "base-2b": 0.76, "xl-base": 0.85 }; // warm s per second heard (XL base: 78 s for 92 s)
/** Warm GPU seconds of one run, studio's regenEstimate twin (plan 66's measured rates: a 30 s window repaint, the
 * whole song for a cover; the split when Via song; Lego on the 2B base on the seconds heard, rangeS 0 the whole). */
export function regenEstimate(
  mode: RegenMode,
  variant: Variant | LegoModel,
  split: "htdemucs" | "bs-roformer-sw" | "",
  songS: number,
  rangeS: number,
): number {
  if (variant === "base-2b" || variant === "xl-base")
    return Math.round(LEGO_PER_S[variant] * (rangeS > 0 ? Math.min(songS, rangeS + 60) : songS));
  let perS = { "turbo-2b": 0.1, "xl-turbo": 0.15, "xl-sft": 1.0, yue2: 2.0 }[variant]; // yue2: plan 69, ~2x the song
  let heardS = songS;
  if (mode === "repaint") {
    perS = { "turbo-2b": 0.1, "xl-turbo": 0.14, "xl-sft": 1.26, yue2: 2.0 }[variant];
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

// ------------------------------------------------------------------ stretch and pitch (API 1.174, plan 85 §2)

export type Stretch = S<"MixStretch">;
export type StretchState = S<"MixStretchState">;
export const STRETCH = { min: 0.5, max: 2, st: 12 };
/** A ratio kept to 0.001 in 0.5-2, semitones to 0.01 in ±12 (studio's rounding). */
export const ratioIn = (r: number) =>
  Math.round(Math.min(STRETCH.max, Math.max(STRETCH.min, r)) * 1000) / 1000;
export const semisIn = (s: number) =>
  Math.round(Math.min(STRETCH.st, Math.max(-STRETCH.st, s)) * 100) / 100;
/** The clip with a stretch set over its own (fields absent kept; null or {1, 0} takes it off). */
export function withStretch(c: Clip, set: Partial<Stretch> | null): Clip {
  const was = c.stretch ?? { ratio: 1, semitones: 0, formants: false };
  const next = set && { ...was, ...set };
  const { stretch: _, ...rest } = c;
  void _;
  return next && (next.ratio !== 1 || next.semitones !== 0) ? { ...rest, stretch: next } : rest;
}
/** Formants on by default for a vocals stem or a voice take (README, Mixer: stretch). */
export const formantsDefault = (t: Pick<Track, "stem"> | undefined, take?: S<"MixTake">) =>
  t?.stem === "vocals" || take?.stem === "vocals" || take?.sound === "voice";
/** "120% · +2 st" (a badge, a menu row); "90%"; "+2 st". `fine`: the Inspector's "120% · +2.0 st". */
export function stretchText(s: Pick<Stretch, "ratio" | "semitones">, fine = false): string {
  const parts: string[] = [];
  if (s.ratio !== 1) parts.push(`${Math.round(s.ratio * 1000) / 10}%`);
  if (s.semitones !== 0 || fine) {
    const v = fine ? Math.abs(s.semitones).toFixed(1) : String(+Math.abs(s.semitones).toFixed(2));
    parts.push(`${s.semitones < 0 ? MINUS : "+"}${v} st`);
  }
  if (fine && s.ratio === 1) parts.unshift("100%");
  return parts.join(" · ");
}
const sameKey = (a: Pick<Stretch, "ratio" | "semitones" | "formants">, b: typeof a) =>
  Math.abs(a.ratio - b.ratio) < 5e-4 &&
  Math.abs(a.semitones - b.semitones) < 5e-3 &&
  a.formants === b.formants;
/** The state of a clip's stretch version (Mix.stretches), or none (not stretched, or not listed yet). */
export const stretchOf = (m: Pick<Mix, "stretches">, c: Clip): StretchState | undefined =>
  c.stretch
    ? (m.stretches ?? []).find((s) => s.take_id === c.take_id && sameKey(s, c.stretch!))
    : undefined;
/** The ready versions made of a clip's take (Stretch ›'s rows), its own first when ready. */
export const readyStretches = (m: Pick<Mix, "stretches">, take: string): StretchState[] =>
  (m.stretches ?? []).filter((s) => s.take_id === take && s.state === "ready");
/** The clip op that sets a stretch (null: off). */
export const stretchOp = (id: string, set: Partial<Stretch> | null): Op => ({
  op: "clip",
  id,
  set: { stretch: set },
});
/** ⌥ drag on an edge (XR6): the clip at its new length `len` (mix seconds), the pitch kept, as one edit. The end edge
 * keeps the start; the start edge keeps the end (a clip_move, ordered so no step overlaps the next clip). */
export function edgeStretchOps(c: Clip, side: "head" | "tail", len: number): Op[] {
  const ratio = ratioIn(len / (c.out - c.in));
  const op = stretchOp(c.id, { ratio });
  if (side === "tail") return [op];
  const end = clipEnd(c);
  const at = ms(end - (c.out - c.in) * ratio);
  const move: Op = { op: "clip_move", id: c.id, at };
  return at < c.at ? [move, op] : [op, move];
}
/** POST …/stretch {clip}: starts a clip's stretch version again (Retry). */
export const retryStretch = (mixId: string, clip: string) =>
  ok(api.POST("/v1/studio/mixer/mixes/{mix_id}/stretch", { ...path(mixId), body: { clip } }));
/** Stop (XR7): cancels its media job; the caller then takes the clip's stretch off (one revision). */
export const cancelJob = (jobId: string) =>
  ok(api.POST("/v1/studio/media-jobs/{job_id}/cancel", { params: { path: { job_id: jobId } } }));
/** Delete unused…: the versions of a source no clip of any mix plays. */
export const deleteUnusedStretches = (take: string) =>
  ok(
    api.DELETE("/v1/studio/takes/{take_id}/stretches", {
      params: { path: { take_id: take }, query: { unused: true } },
    }),
  );
/** Regenerate on a stretched clip is greyed (a regenerated range must align with the source). */
export const RESET_STRETCH_FIRST = "Reset stretch first";
