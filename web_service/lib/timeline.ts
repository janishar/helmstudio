// The timeline rules (contracts/README.md "Timeline rules"): a TypeScript port of contracts/check.py's reference
// (t_normalize, t_edit / t_apply, t_cuts, snap_point, drop_index, frame_at), tested on contracts/fixtures/timelines so
// the editor draws exactly what studio stores. Ported in spirit from the old helmstudio's sequence.js (MIT, same
// owner). Pure: no React, no fetch.
import type { S } from "@/lib/api";

/** 1.113: how a picture of another shape fills the frame (contain, crop, fit width, fit height). */
export type Fit = S<"MagicFit">;
export type Target = {
  width: number;
  height: number;
  fps: number;
  sample_rate: number;
  /** 1.113: absent = contain (what every export did before) */
  fit?: Fit;
};
export type Dissolve = { type: "dissolve"; frames: number };
export type ShotRef = {
  run_id?: string;
  batch_id?: string;
  step?: string;
  status?: string;
  error?: string | null;
};
export type Clip = {
  id: string;
  take_id: string | null;
  in?: number;
  out?: number;
  hold?: number;
  at?: number;
  gain_db?: number;
  mute?: boolean;
  transition_in?: Dissolve;
  alternatives?: string[];
  shot?: ShotRef;
  /** V1: the shot number (API 1.29), given by studio */
  number?: number;
  offline?: boolean;
  /** 1.50, an audio-track clip: the V1 clip it is linked to (its sound) */
  link?: string;
  /** 1.106: seconds its sound rises from silence / falls to silence (a clip with sound) */
  fade_in?: number;
  fade_out?: number;
  /** 1.106, an audio-track clip: seconds of Crossfade into next */
  crossfade?: number;
  /** 1.113, a video or audio take's clip: in..out retimed to fill `hold` (slow or fast to fill) */
  speed?: "fill";
  /** 1.113, a V1 video or image clip: its own fit over the sequence's */
  fit?: Fit;
  /** 1.115: turned off, kept in place (absent = on): black and silence for its length */
  off?: boolean;
  /** 1.168, a slowed V1 video clip: its new frames made by RIFE or GIMM-VFI (a fill version); absent = repeat */
  frames?: SlowmoModel | "repeat";
  /** alpha.12 row 18, V1, Magic Play only (never sent, never written by the Timeline editor): its dissolve shown as a
   * wipe, and frames its picture rises from or falls to black */
  play?: PlayLook;
};
/** 1.168: a slowed clip's frame-fill model (Slow-mo); repeat is stored as absent. */
export type SlowmoModel = "rife" | "gimm";
/** How Magic Play shows a board's fade, wipe and lane fades (studio's Send bakes them). */
export type PlayLook = { look?: "wipe"; black_in?: number; black_out?: number };
/** 1.106: Duck music under voice (a sequence without it: off). */
export type Ducking = { on: boolean; db?: number };
export type MarkerColor = "red" | "orange" | "yellow" | "green" | "blue" | "purple";
/** 1.50: a named point on the sequence. */
export type Marker = { id: string; at: number; name?: string; color?: MarkerColor };
export type Track = {
  name?: string;
  kind: "video" | "audio";
  gain_db?: number;
  mute?: boolean;
  clips: Clip[];
};
export type Doc = {
  target: Target;
  tracks: Track[];
  duration_s?: number;
  frames?: number;
  /** 1.50: absent = none */
  markers?: Marker[];
  /** 1.106: absent = off */
  ducking?: Ducking;
};
/** A normalized document: names, V1 `at`, defaults filled, every time snapped. */
export type Norm = Doc & { duration_s: number; frames: number };
/** What the rules need of a take. */
export type SourceMap = { take_id: string; offset_s: number; new_in_s: number; new_out_s: number };
export type Facts = {
  kind: string;
  duration_s?: number;
  has_audio?: boolean;
  source_map?: SourceMap;
  /** 1.106, an audio take: music, sound or voice (what ducking reads) */
  sound?: string;
  /** 1.123: the take a revoiced take changed (replace takes it on a clip of that take) */
  revoice_of?: string;
  /** 1.124: the take an upscaled take upscaled (the same rule) */
  upscale_of?: string;
};
export type Takes = Record<string, Facts>;
export type Problem = [string, string | null, string | null];
export type Kind = "slot" | "video" | "image" | "audio";

/** The rate table: fps as JSON writes it → the exact rate num/den. */
export const RATES: [number, number, number][] = [
  [23.976, 24000, 1001],
  [24, 24, 1],
  [25, 25, 1],
  [29.97, 30000, 1001],
  [30, 30, 1],
  [48, 48, 1],
  [50, 50, 1],
  [59.94, 60000, 1001],
  [60, 60, 1],
];
export const MAGNET_PX = 8; // the Timeline's and the Mixer's snap reach on screen (API 1.166.1; 6 before)
export const IMAGE_HOLD_S = 3;
export const MAX_AUDIO_TRACKS = 8;
/** 1.106: ducking's default amount, its picks, the ease each side of a line (s) */
export const DUCK_DB = -12;
export const DUCK_PICKS = [-6, -9, -12, -18];
export const DUCK_EASE = 0.3;
/** 1.106: a fade's quick picks and its limit (s); a new crossfade's length */
export const FADE_PICKS = [0.5, 1, 2, 4];
export const FADE_MAX = 10;
export const XFADE_S = 2;
/** 1.113: a fill clip's rate, what it plays ÷ its length */
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 4;
const MAX_CLIPS = 1000;
const MAX_BYTES = 262144;
const MAX_ALTERNATIVES = 32;
const MAX_MARKERS = 200; // 1.50

/** Round half away from zero, exactly (Go math.Round); never JS Math.round on a negative half. */
export const rnd = (x: number) => Math.sign(x) * Math.round(Math.abs(x)) + 0;

/** The target's frame and sample grids: f(s) = rnd(s × num / den), s(f) = f × den / num, in that order. */
export class Grid {
  num: number;
  den: number;
  sr: number;
  constructor(t: Pick<Target, "fps" | "sample_rate">) {
    // 1.113: any whole fps 1-120 is n/1
    const r = RATES.find(([fps]) => Math.abs(fps - t.fps) < 1e-6) ?? [t.fps, Math.round(t.fps), 1];
    this.num = r[1];
    this.den = r[2];
    this.sr = t.sample_rate;
  }
  f = (s: number) => rnd((s * this.num) / this.den);
  s = (f: number) => (f * this.den) / this.num;
  snap = (s: number) => this.s(this.f(s));
  smp = (s: number) => rnd(s * this.sr);
}

const tk = (takes: Takes, id: string | null | undefined) => (id ? takes[id] : undefined);

/** A clip whose shot is queued or running: it cannot be edited until the shot ends (a failed one can, and retried). */
export const shotBusy = (c: Clip) => !!c.shot && c.shot.status !== "failed";

/** slot (no take: an empty slot, or from 1.32 a New line's placeholder on an audio track), video, image or (1.32)
 * audio; an offline clip by its fields (hold = image). */
export function kindOf(c: Clip, takes: Takes): Kind {
  if (!c.take_id) return "slot";
  const t = takes[c.take_id];
  if (t) return t.kind === "image" || t.kind === "audio" ? t.kind : "video";
  return "hold" in c ? "image" : "video";
}

/** A clip's length in frames on the sequence (an audio-track clip: its end's frame minus its start's). */
export function lenOf(c: Clip, kind: Kind, g: Grid, audio = false): number {
  if (audio) return g.f(c.at! + ("hold" in c ? c.hold! : c.out! - c.in!)) - g.f(c.at!);
  return kind === "video" && !("hold" in c) ? g.f(c.out!) - g.f(c.in!) : g.f(c.hold!);
}

/** An audio-track clip's length in target samples: out − in, or (1.32) a line placeholder's hold. */
export const aLen = (c: Clip, g: Grid) =>
  "hold" in c ? g.smp(c.hold!) : g.smp(c.out!) - g.smp(c.in!);

const shotKey = (s: ShotRef) => JSON.stringify([s.run_id, s.batch_id, s.step]);
const shotRef = (s: ShotRef): ShotRef => {
  const o: ShotRef = {};
  if (s.run_id !== undefined) o.run_id = s.run_id;
  if (s.batch_id !== undefined) o.batch_id = s.batch_id;
  if (s.step !== undefined) o.step = s.step;
  return o;
};

/** A written document → the normalized document, or its problems sorted by code, track, clip (check.py
 * t_normalize). `previous` (the stored revision) names takes that may be offline now. */
export function normalize(
  doc: Doc,
  takes: Takes,
  previous?: Doc | null,
): { document: Norm } | { problems: Problem[] } {
  const probs: Problem[] = [];
  const add = (code: string, track: string | null = null, clip: string | null = null) =>
    probs.push([code, track, clip]);
  if (new TextEncoder().encode(JSON.stringify(doc)).length > MAX_BYTES)
    return { problems: [["too_large", null, null]] };
  const tracks = doc.tracks;
  if (
    !tracks.length ||
    tracks[0].kind !== "video" ||
    tracks.slice(1).some((t) => t.kind !== "audio") ||
    tracks.length > 1 + MAX_AUDIO_TRACKS
  )
    return { problems: [["track_layout", null, null]] };
  if (tracks.reduce((n, t) => n + t.clips.length, 0) > MAX_CLIPS)
    return { problems: [["too_many_clips", null, null]] };
  const g = new Grid(doc.target);
  const known = new Set<string | null>();
  const shots: Record<string, string> = {};
  for (const t of previous?.tracks ?? [])
    for (const c of t.clips) {
      known.add(c.take_id ?? null);
      for (const a of c.alternatives ?? []) known.add(a);
      if (c.shot) shots[c.id] = shotKey(c.shot);
    }
  const ids = new Set<string>();
  const out: Track[] = [];
  const ends: [string, string, number, number][] = [];
  const v1ids = new Set(tracks[0].clips.map((c) => c.id));
  tracks.forEach((t, ti) => {
    const name = ti === 0 ? "V1" : `A${ti + 1}`;
    const video = ti === 0;
    const clips: [Clip, Kind][] = [];
    for (const c of t.clips) {
      const cid = c.id;
      const tid = c.take_id ?? null;
      const take = tk(takes, tid);
      const kind = kindOf(c, takes);
      if (ids.has(cid)) add("duplicate_clip", name, cid);
      ids.add(cid);
      if (kind === "audio" && video) {
        add("wrong_track", name, cid); // 1.32: an audio take goes on A2-A9 only
        continue;
      }
      if (
        [...(tid ? [tid] : []), ...(c.alternatives ?? [])].some((x) => !takes[x] && !known.has(x))
      )
        add("take_not_found", name, cid);
      if (c.shot && shots[cid] !== shotKey(c.shot)) add("shot_invalid", name, cid);
      const n: Clip = { id: cid, take_id: tid };
      if (kind === "video" || kind === "audio") {
        const fill = c.speed === "fill"; // 1.113: its own length in hold, what it plays in in / out
        if ("hold" in c && !fill) add("hold_on_video", name, cid);
        if (fill && !("hold" in c)) {
          add("hold_required", name, cid);
          continue;
        }
        const end = "out" in c ? c.out : take ? take.duration_s : undefined;
        if (end === undefined) {
          add("out_required", name, cid);
          continue;
        }
        let span: number;
        if (video) {
          const i_ = g.f(c.in ?? 0);
          const o_ = g.f(end);
          span = o_ - i_;
          if (take && !(0 <= i_ && o_ - i_ >= 1 && o_ <= g.f(take.duration_s!)))
            add("trim", name, cid);
          n.in = g.s(i_);
          n.out = g.s(o_);
        } else {
          const i_ = g.smp(c.in ?? 0);
          const o_ = g.smp(end);
          span = o_ - i_;
          if (take && !(0 <= i_ && i_ < o_ && o_ <= g.smp(take.duration_s!)))
            add("trim", name, cid);
          if (take && kind === "video" && !take.has_audio) add("no_audio", name, cid);
          if (!("at" in c)) {
            add("at_required", name, cid);
            continue;
          }
          n.in = i_ / g.sr;
          n.out = o_ / g.sr;
          n.at = g.snap(c.at!);
        }
        if (fill) {
          // 1.113: the rate, what it plays ÷ its length, within 0.25× to 4× (frames on V1, else samples)
          if (g.f(c.hold!) < 1) add("hold", name, cid);
          n.hold = g.snap(c.hold!);
          n.speed = "fill";
          const ln = video ? g.f(c.hold!) : g.smp(g.snap(c.hold!));
          if (span > SPEED_MAX * ln || span < SPEED_MIN * ln) add("speed_range", name, cid);
        }
      } else if (!video && !(kind === "slot" && c.shot)) {
        add("wrong_track", name, cid); // 1.32: a New line placeholder is the exception
        continue;
      } else if (!video) {
        if ("in" in c || "out" in c) add("image_trim", name, cid);
        if (!("hold" in c) || !("at" in c)) {
          add(!("hold" in c) ? "hold_required" : "at_required", name, cid);
          continue;
        }
        if (g.f(c.hold!) < 1) add("hold", name, cid);
        n.at = g.snap(c.at!);
        n.hold = g.snap(c.hold!);
      } else {
        if ("in" in c || "out" in c) add("image_trim", name, cid);
        if (!("hold" in c)) {
          add("hold_required", name, cid);
          continue;
        }
        if (g.f(c.hold!) < 1) add("hold", name, cid);
        n.hold = g.snap(c.hold!);
      }
      // 1.113: an image or an empty slot has no time; a fit is a V1 picture's
      if (c.speed !== undefined && kind !== "video" && kind !== "audio")
        add("speed_clip", name, cid);
      if (c.fit !== undefined) {
        if (video && (kind === "video" || kind === "image")) n.fit = c.fit;
        else add("fit_clip", name, cid);
      }
      if (c.frames !== undefined && (c.frames as string) !== "repeat") {
        // 1.168: a slowed V1 video clip's fill; not slowed (1× or faster): dropped, the original plays
        if (!video || kind !== "video") add("frames_clip", name, cid);
        else if (slowed(n, g)) n.frames = c.frames;
      }
      n.gain_db = c.gain_db ?? 0;
      n.mute = c.mute ?? false;
      if (c.off) n.off = true; // 1.115: turned off, kept in place
      if (c.play && video) n.play = c.play; // alpha.12 row 18: Magic Play's own
      if (c.link !== undefined) {
        // 1.50: an audio-track clip linked to a V1 clip
        if (video) add("link_track", name, cid);
        else if (!v1ids.has(c.link)) add("link_not_v1", name, cid);
        n.link = c.link;
      }
      if (c.transition_in) {
        if (video) n.transition_in = c.transition_in;
        else add("dissolve_track", name, cid);
      }
      // 1.106: fades on a clip with sound; a crossfade on an audio-track clip with a take
      const sounding = kind === "video" || kind === "audio";
      for (const k of ["fade_in", "fade_out", "crossfade"] as const) {
        if (!c[k]) continue;
        if (k === "crossfade" && video) add("crossfade_track", name, cid);
        else if (!sounding) add("fade_clip", name, cid);
        else n[k] = c[k];
      }
      const alts = [...new Set([...(c.alternatives ?? []), ...(tid ? [tid] : [])])];
      while (alts.length > MAX_ALTERNATIVES)
        alts.splice(
          alts.findIndex((a) => a !== tid),
          1,
        );
      n.alternatives = alts;
      if (c.shot) n.shot = shotRef(c.shot);
      if (video && c.number !== undefined) n.number = c.number; // 1.29: studio gives it when it stores
      if (tid && !take) n.offline = true;
      clips.push([n, kind]);
    }
    if (video) {
      let pos = 0;
      for (const [n, kind] of clips) {
        n.at = g.s(pos);
        pos += lenOf(n, kind, g);
        clampFades(n, lenOf(n, kind, g), g);
      }
      const din = [...clips.map(([n]) => n.transition_in?.frames ?? 0), 0];
      clips.forEach(([n, kind], k) => {
        const d = din[k];
        if (d && k === 0) add("dissolve_first", name, n.id);
        else if (d && (kind === "slot" || clips[k - 1][1] === "slot"))
          add("dissolve_gap", name, n.id);
        else if (d) {
          const [p, pk] = clips[k - 1];
          const ptk = tk(takes, p.take_id);
          if (
            // 1.113: a fill clip holds its ends
            (pk === "video" &&
              ptk &&
              !("hold" in p) &&
              g.f(p.out!) + d / 2 > g.f(ptk.duration_s!)) ||
            (kind === "video" && !("hold" in n) && g.f(n.in!) - d / 2 < 0)
          )
            add("dissolve_handles", name, n.id);
        }
        const half = Math.floor((k ? din[k] : 0) / 2) + Math.floor(din[k + 1] / 2);
        if (half && half > lenOf(n, kind, g)) add("dissolve_length", name, n.id);
      });
    } else {
      clips.sort((a, b) => a[0].at! - b[0].at!);
      let prevEnd: number | null = null;
      for (const [n] of clips) {
        const a = g.smp(n.at!);
        const e = a + aLen(n, g);
        if (prevEnd !== null && a < prevEnd) add("overlap", name, n.id);
        prevEnd = Math.max(e, prevEnd ?? 0);
        ends.push([name, n.id, a, e]);
      }
      for (const [n] of clips) {
        const ln = lenOf(n, "video", g, true);
        clampFades(n, ln, g);
        if (n.crossfade === undefined) continue;
        // 1.106: into the clip that starts on its end frame, clamped to both lengths; none touching: dropped
        const nx = clips.find(([m]) => m !== n && g.f(m.at!) === g.f(n.at!) + ln)?.[0];
        const d = nx ? Math.min(g.f(n.crossfade), ln, lenOf(nx, "video", g, true)) : 0;
        if (d > 0) n.crossfade = g.s(d);
        else delete n.crossfade;
      }
    }
    out.push({
      name,
      kind: t.kind,
      gain_db: t.gain_db ?? 0,
      mute: t.mute ?? false,
      clips: clips.map(([n]) => n),
    });
  });
  const v1 = out[0].clips;
  let frames: number;
  if (v1.length) {
    const last = v1[v1.length - 1];
    frames = g.f(last.at!) + lenOf(last, kindOf(last, takes), g);
    // alpha.11 row 5: an audio-track clip may run past the picture's end (a music or voiceover tail; the export
    // trims it to the picture); from 1.135 one starting at or after the end is past_end.
    for (const [name, cid, a] of ends) if (a >= g.smp(g.s(frames))) add("past_end", name, cid);
  } else frames = Math.max(0, ...ends.map(([, , , e]) => g.f(e / g.sr)));
  // 1.50: markers snapped to frames, sorted by time then id; none = no `markers`
  const marks: Marker[] = [];
  const mids = new Set<string>();
  if ((doc.markers ?? []).length > MAX_MARKERS) add("too_many_markers");
  for (const m of doc.markers ?? []) {
    if (mids.has(m.id)) add("duplicate_marker", null, m.id);
    mids.add(m.id);
    if (v1.length && g.f(m.at) > frames) add("marker_past_end", null, m.id);
    const nm: Marker = { id: m.id, at: g.snap(m.at) };
    if (m.name !== undefined) nm.name = m.name;
    if (m.color !== undefined) nm.color = m.color;
    marks.push(nm);
  }
  if (probs.length) {
    const key = (p: Problem) => [p[0], p[1] ?? "", p[2] ?? ""];
    return {
      problems: probs.sort((a, b) => {
        const [x, y] = [key(a), key(b)];
        for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
        return 0;
      }),
    };
  }
  const res: Norm = { target: doc.target, tracks: out, duration_s: g.s(frames), frames };
  if (doc.ducking) res.ducking = doc.ducking;
  if (marks.length)
    res.markers = marks.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { document: res };
}

/** 1.106: fades snapped to frames and clamped (fade_in ≤ the length, fade_out ≤ the length − fade_in); 0 is absent. */
function clampFades(n: Clip, len: number, g: Grid) {
  const fi = Math.min(g.f(n.fade_in ?? 0), len);
  const fo = Math.min(g.f(n.fade_out ?? 0), len - fi);
  if (fi > 0) n.fade_in = g.s(fi);
  else delete n.fade_in;
  if (fo > 0) n.fade_out = g.s(fo);
  else delete n.fade_out;
}

/** An edit (contracts/README.md, Timeline rules: Edits). `delta` and every time are seconds. */
export type Op =
  | { op: "move"; clip: string; index: number }
  | { op: "move"; clip: string; at: number; track?: string }
  | { op: "trim"; clip: string; edge: "in" | "out"; delta: number }
  | { op: "split"; track: string; at: number; id: string; ids?: string[] }
  | { op: "remove" | "lift"; clip: string; ripple?: boolean }
  | { op: "replace"; clip: string; take_id: string }
  | {
      op: "set";
      clip: string;
      gain_db?: number | null;
      mute?: boolean | null;
      hold?: number | null;
      transition_in?: Dissolve | null;
      link?: string | null;
      fade_in?: number | null;
      fade_out?: number | null;
      crossfade?: number | null;
      /** 1.113 */
      speed?: "fill" | null;
      fit?: Fit | null;
      /** 1.115: false or null turns it on */
      off?: boolean | null;
      /** 1.168: Slow-mo (repeat or null: frames repeated) */
      frames?: SlowmoModel | "repeat" | null;
    }
  /** 1.115: Detach sound: a V1 clip's own sound as audio-track clip `id`, linked to it */
  | { op: "detach"; clip: string; track?: string; id: string }
  | { op: "ducking"; on?: boolean; db?: number }
  /** 1.113: the sequence's size, fps and fit (absent kept; fit null = contain) */
  | { op: "canvas"; width?: number; height?: number; fps?: number; fit?: Fit | null }
  | { op: "add"; take_ids: string[]; track?: string; ids: string[] }
  | { op: "insert"; at: number; hold: number; id: string }
  | { op: "place"; at: number; hold: number; id: string; gap_id: string }
  | { op: "fill"; clip: string; take_id: string }
  | { op: "add_track" }
  | { op: "remove_track"; track: string }
  | { op: "track"; track: string; gain_db?: number; mute?: boolean }
  // 1.50: the Timeline tools' ops and the markers'
  | { op: "roll" | "slip" | "slide"; clip: string; delta: number }
  | { op: "overwrite"; clip: string; at: number; track?: string; ids?: string[] }
  | { op: "split_all"; at: number; ids?: string[] }
  | { op: "remove_range"; from: number; to: number; ids?: string[] }
  | { op: "lift_range"; from: number; to: number; ids?: string[] }
  | { op: "marker"; id: string; at: number; name?: string; color?: MarkerColor }
  | { op: "remove_marker"; id: string };

/** The ops that cut and move every track themselves (1.50): no linked clip follows after them. */
const ALL_TRACKS = new Set(["split_all", "remove_range", "lift_range"]);

/** One edit on a normalized document → the document as written (normalize it next), or an error code (t_edit). From
 * 1.50 linked sound clips follow their V1 clip (t_follow). */
export function edit(doc: Doc, op: Op, takes: Takes): Doc | string {
  const raw = editOp(doc, op, takes);
  return typeof raw === "string" ? raw : follow(doc, raw, op, takes);
}

/** t_follow (1.50): an audio-track clip whose V1 clip the edit removed goes too; one whose V1 clip moved moves by as
 * many frames (its content's place: start − in for a video that stays a video, else its start), except after
 * ALL_TRACKS. Moved before 0: `link_start`. */
function follow(before: Doc, raw: Doc, op: Op, takes: Takes): Doc | string {
  if (!raw.tracks.slice(1).some((t) => t.clips.some((c) => c.link !== undefined))) return raw;
  const g = new Grid(raw.target);
  const anchors = (d: Doc) => {
    // a field an edit removed counts 0 (normalize refuses that document anyway)
    const out = new Map<string, [Kind, number, number]>();
    let pos = 0;
    for (const c of d.tracks[0].clips) {
      const kind = kindOf(c, takes);
      const i_ = g.f(c.in ?? 0);
      const vid = kind === "video" && !("hold" in c); // 1.113: a fill clip is timed by its hold
      out.set(c.id, [kind, pos, vid ? pos - i_ : pos]);
      pos += vid ? g.f(c.out ?? 0) - i_ : g.f(c.hold ?? 0);
    }
    return out;
  };
  const [b, a] = [anchors(before), anchors(raw)];
  for (const t of raw.tracks.slice(1)) {
    const keep: Clip[] = [];
    for (const c of t.clips) {
      const ln = c.link;
      if (ln !== undefined && b.has(ln) && !a.has(ln)) continue;
      if (ln !== undefined && b.has(ln) && !ALL_TRACKS.has(op.op)) {
        const [kb, sb, nb] = b.get(ln)!;
        const [ka, sa, na] = a.get(ln)!;
        const sh = ka === kb ? na - nb : sa - sb;
        if (sh) {
          if (g.f(c.at!) + sh < 0) return "link_start";
          c.at = g.s(g.f(c.at!) + sh);
        }
      }
      keep.push(c);
    }
    t.clips = keep;
  }
  return raw;
}

/** V1's clip starts in frames, and its end (the clips' `at` may be stale while an edit runs). */
function v1Starts(clips: Clip[], takes: Takes, g: Grid): [number[], number] {
  const out: number[] = [];
  let pos = 0;
  for (const c of clips) {
    out.push(pos);
    pos += lenOf(c, kindOf(c, takes), g);
  }
  return [out, pos];
}

/** A V1 clip's end moves by df frames: a video's out, else its hold. */
function grow(c: Clip, kind: Kind, df: number, g: Grid) {
  if (kind === "video" && !("hold" in c)) c.out = g.s(g.f(c.out!) + df);
  else c.hold = g.s(g.f(c.hold!) + df);
}

/** A V1 clip's start moves by df frames into it: a video's in, else its hold shrinks. */
function front(c: Clip, kind: Kind, df: number, g: Grid) {
  if (kind === "video" && !("hold" in c)) c.in = g.s(g.f(c.in!) + df);
  else c.hold = g.s(g.f(c.hold!) - df);
}

/** The clip of t strictly around frame f: [index, start, length], else null. */
function inside(
  t: Track,
  f: number,
  onV1: boolean,
  takes: Takes,
  g: Grid,
): [number, number, number] | null {
  const starts = onV1 ? v1Starts(t.clips, takes, g)[0] : null;
  let hit: [number, number, number] | null = null;
  t.clips.forEach((c, k) => {
    const a = starts ? starts[k] : g.f(c.at!);
    const ln = lenOf(c, kindOf(c, takes), g, !onV1);
    if (a < f && f < a + ln) hit = [k, a, ln];
  });
  return hit;
}

/** Cut clip k of t (start a, length ln frames) at frame f: the right part, inserted after it, gets id, keeps the take,
 * alternatives and link, never the dissolve or the shot. */
function cutClip(
  t: Track,
  k: number,
  f: number,
  a: number,
  ln: number,
  id: string,
  onV1: boolean,
  takes: Takes,
  g: Grid,
) {
  const c = t.clips[k];
  const c2: Clip = { ...structuredClone(c), id };
  delete c2.transition_in;
  delete c2.shot;
  if ("hold" in c && c.speed === "fill") {
    // 1.113: the length and what it plays are cut in the same ratio
    const src = onV1 ? g.f : g.smp;
    const p = onV1 ? f - a : g.smp(g.s(f)) - g.smp(c.at!);
    const n = onV1 ? ln : src(c.hold!);
    const m = src(c.in!) + rnd(((src(c.out!) - src(c.in!)) * p) / n);
    c.out = c2.in = onV1 ? g.s(m) : m / g.sr;
    c.hold = g.s(f - a);
    c2.hold = g.s(ln - f + a);
    if (!onV1) c2.at = g.s(f);
  } else if (!onV1) {
    const cut = g.smp(g.s(f)) - g.smp(c.at!) + g.smp(c.in!); // the left part ends on the right part's start sample
    c.out = c2.in = cut / g.sr;
    c2.at = g.s(f);
  } else if (kindOf(c, takes) === "video") c.out = c2.in = g.s(g.f(c.in!) + f - a);
  else {
    c.hold = g.s(f - a);
    c2.hold = g.s(ln - f + a);
  }
  t.clips.splice(k + 1, 0, c2);
}

/** t_relink (1.50): after V1 clips were cut (root: each new part's id → the clip it was cut from), a sound clip linked
 * to one of the parts links to the part it starts in (the last starting at or before it; else the first). */
function relink(d: Doc, root: Map<string, string>, takes: Takes, g: Grid) {
  if (!root.size) return;
  const v1 = d.tracks[0].clips;
  const starts = v1Starts(v1, takes, g)[0];
  const parts = new Map<string, [number, string][]>();
  v1.forEach((c, i) => {
    const r = root.get(c.id) ?? c.id;
    parts.set(r, [...(parts.get(r) ?? []), [starts[i], c.id]]);
  });
  for (const t of d.tracks.slice(1))
    for (const c of t.clips) {
      const ps = c.link !== undefined ? parts.get(root.get(c.link) ?? c.link) : undefined;
      if (!ps) continue;
      const at = ps.filter(([a]) => a <= g.f(c.at!));
      c.link = (at.length ? at[at.length - 1] : ps[0])[1];
    }
}

/** t_edit's op itself. */
function editOp(doc: Doc, op: Op, takes: Takes): Doc | string {
  const d: Doc = structuredClone(doc);
  const g = new Grid(d.target);
  const tracks: Record<string, Track> = Object.fromEntries(d.tracks.map((t) => [t.name, t]));
  const v1 = d.tracks[0].clips;
  const din = (i: number) => (0 < i && i < v1.length ? (v1[i].transition_in?.frames ?? 0) : 0);
  const cutAt = (i: number) => {
    if (i < v1.length) delete v1[i].transition_in;
  };

  if (op.op === "add") {
    const t = tracks[op.track ?? "V1"];
    op.take_ids.forEach((tid, k) => {
      const cid = op.ids[k];
      if (cid === undefined) return;
      const take = takes[tid];
      if (t.name !== "V1") {
        // at the first frame at or after the track's end (in samples): never an overlap
        const end = Math.max(0, ...t.clips.map((c) => g.smp(c.at!) + aLen(c, g)));
        let f = g.f(end / g.sr);
        if (g.smp(g.s(f)) < end) f += 1;
        t.clips.push({ id: cid, take_id: tid, in: 0, out: take.duration_s, at: g.s(f) });
      } else if (take.kind === "image") t.clips.push({ id: cid, take_id: tid, hold: IMAGE_HOLD_S });
      else t.clips.push({ id: cid, take_id: tid, in: 0, out: take.duration_s });
    });
    return d;
  }
  const cuts = [0];
  for (const c of v1) cuts.push(cuts[cuts.length - 1] + lenOf(c, kindOf(c, takes), g));
  if (op.op === "place") {
    // 1.32, Make shot: an empty slot at exactly frames(at) (README, Timeline: Make shot)
    const [f, n, end] = [g.f(op.at), g.f(op.hold), cuts[cuts.length - 1]];
    const made: Clip = { id: op.id, take_id: null, hold: g.s(n) };
    if (f >= end) {
      if (f > end) v1.push({ id: op.gap_id, take_id: null, hold: g.s(f - end) });
      v1.push(made);
      return d;
    }
    let k = 0;
    cuts.forEach((c, i) => {
      if (i < v1.length && c <= f) k = i;
    });
    const gap = v1[k];
    if (gap.take_id || gap.shot)
      return editOp(doc, { op: "insert", at: op.at, hold: g.s(n), id: op.id }, takes);
    const [left, right] = [f - cuts[k], cuts[k + 1] - f - n];
    const parts: Clip[] = [
      ...(left ? [{ ...gap, hold: g.s(left) }] : []),
      made,
      ...(right > 0 ? [{ id: left ? op.gap_id : gap.id, take_id: null, hold: g.s(right) }] : []),
    ];
    v1.splice(k, 1, ...parts);
    cutAt(k + parts.length);
    // longer than the gap: an insert of what overflows, every track moving on together (V1 rippled; the audio too)
    if (right < 0)
      for (const t of d.tracks.slice(1))
        for (const c of t.clips) if (g.f(c.at!) >= cuts[k + 1]) c.at = g.s(g.f(c.at!) - right);
    return d;
  }
  if (op.op === "insert") {
    const f = g.f(op.at);
    let i = 0;
    cuts.forEach((c, k) => {
      if (Math.abs(c - f) <= Math.abs(cuts[i] - f)) i = k; // a tie: the later cut
    });
    v1.splice(i, 0, { id: op.id, take_id: null, hold: op.hold });
    cutAt(i + 1);
    return d;
  }
  if (op.op === "add_track" || op.op === "remove_track" || op.op === "track") {
    if (op.op === "add_track") {
      if (d.tracks.length > MAX_AUDIO_TRACKS) return "too_many_tracks";
      d.tracks.push({ kind: "audio", gain_db: 0, mute: false, clips: [] });
    } else if (op.op === "remove_track") {
      if (op.track === "V1") return "video_track";
      d.tracks.splice(d.tracks.indexOf(tracks[op.track]), 1);
    } else {
      if (op.gain_db !== undefined) tracks[op.track].gain_db = op.gain_db;
      if (op.mute !== undefined) tracks[op.track].mute = op.mute;
    }
    for (const t of d.tracks) delete t.name; // names follow the position
    return d;
  }
  if (op.op === "split") return split(d, tracks[op.track], op, takes, g);
  if (op.op === "split_all") {
    // 1.50: blade on every track at frame `at`
    const f = g.f(op.at);
    const ids = [...(op.ids ?? [])];
    const root = new Map<string, string>();
    let made = false;
    for (const [ti, t] of d.tracks.entries()) {
      const hit = inside(t, f, ti === 0, takes, g);
      if (!hit || t.clips[hit[0]].shot) continue;
      const id = ids.shift();
      if (id === undefined) return "ids_short";
      cutClip(t, hit[0], f, hit[1], hit[2], id, ti === 0, takes, g);
      if (ti === 0) root.set(id, t.clips[hit[0]].id);
      made = true;
    }
    if (!made) return "split_none";
    relink(d, root, takes, g);
    return d;
  }
  if (op.op === "remove_range" || op.op === "lift_range") {
    // 1.50: a range on every track, cut at both ends
    const [lo, hi] = [g.f(op.from), g.f(op.to)];
    if (hi <= lo) return "range_empty";
    for (const [ti, t] of d.tracks.entries()) {
      const starts = v1Starts(t.clips, takes, g)[0];
      for (const [k, c] of t.clips.entries()) {
        const a = ti === 0 ? starts[k] : g.f(c.at!);
        if (c.shot && a < hi && a + lenOf(c, kindOf(c, takes), g, ti > 0) > lo) return "range_shot";
      }
    }
    const ids = [...(op.ids ?? [])];
    const root = new Map<string, string>();
    for (const [ti, t] of d.tracks.entries())
      for (const f of [lo, hi]) {
        const hit = inside(t, f, ti === 0, takes, g);
        if (!hit) continue;
        const id = ids.shift();
        if (id === undefined) return "ids_short";
        cutClip(t, hit[0], f, hit[1], hit[2], id, ti === 0, takes, g);
        if (ti === 0) {
          const r = t.clips[hit[0]].id;
          root.set(id, root.get(r) ?? r);
        }
      }
    relink(d, root, takes, g);
    const [starts, end] = v1Starts(v1, takes, g);
    const gone = starts.flatMap((a, k) => (lo <= a && a < hi ? [k] : []));
    if (gone.length) {
      v1.splice(gone[0], gone.length);
      if (op.op === "lift_range") {
        const id = ids.shift();
        if (id === undefined) return "ids_short";
        v1.splice(gone[0], 0, { id, take_id: null, hold: g.s(Math.min(hi, end) - lo) });
      }
      cutAt(gone[0] + (op.op === "lift_range" ? 1 : 0));
    }
    for (const t of d.tracks.slice(1))
      t.clips = t.clips.filter((c) => {
        const a = g.f(c.at!);
        if (lo <= a && a < hi) return false;
        if (a >= hi && op.op === "remove_range") c.at = g.s(a - (hi - lo)); // open point 4: audio tracks ripple
        return true;
      });
    return d;
  }
  if (op.op === "marker") {
    // 1.50: a marker put (a new id adds one; a known id is replaced whole)
    const m: Marker = { id: op.id, at: op.at };
    if (op.name !== undefined) m.name = op.name;
    if (op.color !== undefined) m.color = op.color;
    d.markers = [...(d.markers ?? []).filter((x) => x.id !== op.id), m];
    return d;
  }
  if (op.op === "remove_marker") {
    if (!(d.markers ?? []).some((x) => x.id === op.id)) return "unknown_marker";
    d.markers = d.markers!.filter((x) => x.id !== op.id);
    return d;
  }
  if (op.op === "detach") return detach(d, op, takes, g); // 1.115
  if (op.op === "canvas") return canvas(d, op, takes)[0]; // 1.113
  if (op.op === "ducking") {
    // 1.106: absent fields kept
    const was = d.ducking ?? { on: false, db: DUCK_DB };
    d.ducking = { on: op.on ?? was.on, db: op.db ?? was.db ?? DUCK_DB };
    return d;
  }

  const t = d.tracks.find((x) => x.clips.some((c) => c.id === op.clip));
  if (!t) return "clip_not_found";
  const i = t.clips.findIndex((c) => c.id === op.clip);
  const c = t.clips[i];
  const kind = kindOf(c, takes);
  const onV1 = t === d.tracks[0];

  if (op.op === "move") {
    if (onV1 && "index" in op) {
      v1.splice(i, 1);
      cutAt(i);
      v1.splice(op.index, 0, c);
      delete c.transition_in;
      cutAt(op.index + 1);
    } else if (!onV1 && "at" in op) {
      t.clips.splice(i, 1);
      tracks[op.track ?? t.name!].clips.push({ ...c, at: op.at });
    } else return "bad_move";
  } else if (op.op === "trim") {
    const df = g.f(op.delta);
    const take = tk(takes, c.take_id);
    const src = kind === "video" && take ? g.f(take.duration_s!) : null;
    if (onV1) {
      const dIn = din(i);
      const dOut = din(i + 1);
      const least = Math.max(1, Math.floor(dIn / 2) + Math.floor(dOut / 2));
      if (kind === "video" && !("hold" in c)) {
        let i_ = g.f(c.in!);
        let o_ = g.f(c.out!);
        if (op.edge === "in") i_ = Math.min(Math.max(i_ + df, Math.floor(dIn / 2)), o_ - least);
        else {
          o_ = Math.max(o_ + df, i_ + least);
          if (src !== null) o_ = Math.min(o_, src - Math.floor(dOut / 2));
        }
        c.in = g.s(i_);
        c.out = g.s(o_);
      } else c.hold = g.s(Math.max(g.f(c.hold!) + (op.edge === "out" ? df : -df), least));
    } else if (kind === "slot") {
      c.hold = g.s(Math.max(g.f(c.hold!) + (op.edge === "out" ? df : -df), 1)); // 1.32: a line placeholder
    } else if ("hold" in c) {
      // 1.113: a fill clip's length; its in edge moves its start (what it plays is kept)
      const h = g.f(c.hold!);
      if (op.edge === "in") {
        const dd = Math.min(Math.max(df, -g.f(c.at!)), h - 1);
        c.at = g.s(g.f(c.at!) + dd);
        c.hold = g.s(h - dd);
      } else c.hold = g.s(Math.max(h + df, 1));
    } else {
      const i_ = g.smp(c.in!);
      const o_ = g.smp(c.out!);
      const frame = g.smp(g.s(1));
      if (op.edge === "in") {
        const dd = Math.max(df, -g.f(c.at!));
        const ni = Math.min(Math.max(i_ + g.smp(g.s(dd)), 0), o_ - frame);
        c.at = g.snap(c.at! + (ni - i_) / g.sr);
        c.in = ni / g.sr;
      } else {
        const no = Math.max(o_ + g.smp(g.s(df)), i_ + frame);
        // a video's sound or an audio take: out never past the take's end, on the sample grid
        const end = take?.duration_s != null && (kind === "video" || kind === "audio");
        c.out = (end ? Math.min(no, g.smp(take.duration_s!)) : no) / g.sr;
      }
    }
  } else if (op.op === "remove" || op.op === "lift") {
    if (op.op === "lift" && !onV1) return "lift_track";
    if (op.op === "lift") t.clips[i] = { id: c.id, take_id: null, hold: g.s(lenOf(c, kind, g)) };
    else t.clips.splice(i, 1);
    if (onV1) cutAt(op.op === "remove" ? i : i + 1);
    else if (op.op === "remove" && op.ripple) {
      // 1.50: the later clips of its audio track move left by its length
      const [a, ln] = [g.f(c.at!), lenOf(c, kind, g, true)];
      for (const x of t.clips) if (g.f(x.at!) >= a) x.at = g.s(g.f(x.at!) - ln);
    }
  } else if (op.op === "roll") {
    // 1.50: the cut before the clip moves by delta; the length is kept
    if (!onV1) return "roll_track";
    if (i === 0) return "roll_first";
    const [df, p] = [g.f(op.delta), v1[i - 1]];
    const pk = kindOf(p, takes);
    if (
      lenOf(p, pk, g) + df < Math.max(1, Math.floor(din(i - 1) / 2) + Math.floor(din(i) / 2)) ||
      lenOf(c, kind, g) - df < Math.max(1, Math.floor(din(i) / 2) + Math.floor(din(i + 1) / 2))
    )
      return "least";
    grow(p, pk, df, g);
    front(c, kind, df, g);
  } else if (op.op === "slip") {
    // 1.50: in and out move by delta; place and length kept
    if (kind === "image" || kind === "slot") return "slip_still";
    const df = g.f(op.delta);
    if (onV1) [c.in, c.out] = [g.s(g.f(c.in!) + df), g.s(g.f(c.out!) + df)];
    else {
      const ds = g.smp(g.s(df)); // on the sample grid
      [c.in, c.out] = [(g.smp(c.in!) + ds) / g.sr, (g.smp(c.out!) + ds) / g.sr];
    }
  } else if (op.op === "slide") {
    // 1.50: the clip moves along V1 by delta; its neighbours give and take the frames
    if (!onV1) return "slide_track";
    if (i === 0 || i === v1.length - 1) return "slide_end";
    const [df, p, nx] = [g.f(op.delta), v1[i - 1], v1[i + 1]];
    const [pk, nk] = [kindOf(p, takes), kindOf(nx, takes)];
    if (
      lenOf(p, pk, g) + df < Math.max(1, Math.floor(din(i - 1) / 2) + Math.floor(din(i) / 2)) ||
      lenOf(nx, nk, g) - df < Math.max(1, Math.floor(din(i + 1) / 2) + Math.floor(din(i + 2) / 2))
    )
      return "least";
    grow(p, pk, df, g);
    front(nx, nk, df, g);
  } else if (op.op === "overwrite") {
    return overwrite(d, t, i, op, takes, g);
  } else if (op.op === "replace") {
    // 1.123: a revoice of the clip's own take is a pick too, 1.124 an upscale of it (Use on clip; contracts/README.md
    // Revoice, Upscale)
    const from = takes[op.take_id];
    if (
      !(c.alternatives ?? []).includes(op.take_id) &&
      (!c.take_id || (from?.revoice_of !== c.take_id && from?.upscale_of !== c.take_id))
    )
      return "not_alternative";
    const take = takes[op.take_id];
    if (!take) return "take_not_found";
    const ln = lenOf(c, kind, g, !onV1);
    const oldIn = kind === "video" || kind === "audio" ? g.f(c.in!) : 0;
    // 1.113: a fill clip stays one, its length and span kept (an image ends it)
    const fill = c.speed === "fill" && take.kind !== "image";
    delete c.speed;
    const span = fill ? g.f(c.out!) - g.f(c.in!) : 0;
    const hold = c.hold;
    delete c.in;
    delete c.out;
    delete c.hold;
    if (take.kind === "image" && onV1) c.hold = g.s(ln);
    else if (fill) {
      const src = g.f(take.duration_s!);
      const i_ = Math.min(oldIn, src - 1);
      Object.assign(c, { in: g.s(i_), out: g.s(Math.min(i_ + span, src)), hold, speed: "fill" });
    } else {
      const src = g.f(take.duration_s!);
      const i_ = Math.min(oldIn, src - 1);
      c.in = g.s(i_);
      c.out = g.s(Math.min(i_ + ln, src));
    }
    c.take_id = op.take_id;
  } else if (op.op === "set") {
    if ("speed" in op && (kind === "video" || kind === "audio")) {
      // 1.113: fill keeps its length (now's, or the op's hold); null back to trim
      if (op.speed === null) {
        delete c.speed;
        delete c.hold;
      } else if (!("hold" in c)) c.hold = onV1 ? g.s(lenOf(c, kind, g)) : g.snap(c.out! - c.in!);
    }
    for (const k of [
      "gain_db",
      "mute",
      "hold",
      "transition_in",
      "link",
      "fade_in",
      "fade_out",
      "crossfade",
      "speed",
      "fit",
      "off",
      "frames",
    ] as const)
      // link: 1.50; fades and crossfade: 1.106 (0 removes too); speed and fit: 1.113; off: 1.115 (false = on);
      // frames: 1.168 (repeat or null: absent)
      if (k in op) {
        const v = (op as Record<string, unknown>)[k];
        if (v === null || (v === 0 && k.includes("fade")) || (k === "off" && !v) || v === "repeat")
          delete c[k];
        else (c as Record<string, unknown>)[k] = v;
      }
    if (c.frames && "frames" in op && !(onV1 && kind === "video" && slowed(c, g)))
      return "frames_clip";
  } else if (op.op === "fill") {
    const take = takes[op.take_id];
    const ln = lenOf(c, kind, g);
    const cur = tk(takes, c.take_id);
    const [i0, o0] = [c.in, c.out];
    const sm = take.source_map;
    delete c.in;
    delete c.out;
    delete c.hold;
    delete c.shot;
    delete c.speed; // 1.113: a new take plays as it is (Trim)
    if (!onV1) {
      // 1.32, an audio track (New line, a line's re-render): the whole take at the slot's start
      c.in = 0;
      c.out = take.duration_s;
    } else if (take.kind === "image") c.hold = g.s(ln);
    else if (sm) {
      // the generated part; replacing its source (or a take made from it): the clip's window, grown on a side only
      // where the generated part lies outside the source (extend), never by the 8-frame snap (retake)
      let [a, b] = [sm.new_in_s, sm.new_out_s];
      const off = sm.offset_s;
      const mine =
        c.take_id === sm.take_id
          ? 0
          : cur?.source_map?.take_id === sm.take_id
            ? cur.source_map.offset_s
            : null;
      if (mine !== null && o0 !== undefined) {
        const end = off + takes[sm.take_id].duration_s!;
        if (!(g.f(a) < g.f(off))) a = i0! - mine + off;
        if (!(g.f(b) > g.f(end))) b = o0 - mine + off;
      }
      c.in = g.s(Math.max(g.f(a), 0));
      c.out = g.s(Math.min(g.f(b), g.f(take.duration_s!)));
    } else {
      c.in = 0;
      c.out = g.s(Math.min(g.f(take.duration_s!), ln));
    }
    c.take_id = op.take_id;
    c.alternatives = [...(c.alternatives ?? []), op.take_id];
  } else return "unknown_op";
  return d;
}

const clipName = (c: Clip) => (c.number ? `Shot ${c.number}` : `clip ${c.id}`);
const dz = (c?: Clip) => c?.transition_in?.frames ?? 0;

/** 1.113, the `canvas` op on a copy d (check.py t_canvas): width and height snapped to steps of 8 (16-4096), any fps,
 * the fit (null: contain); absent fields kept. A new frame grid keeps every cut in seconds; a dissolve keeps its
 * seconds in even frames, 2 shorter while its handles or a clip's length do not hold it, else it goes; audio clips
 * start on the nearest frame and one running into the next clip or past V1's end is cut there; markers snap. A clip
 * rounding to no frames: `canvas_short`. Answers [the document or the code, warnings]. */
/** 1.115, Detach sound on a copy d (t_detach): a V1 video clip's own sound as audio-track clip `id` (its take, in,
 * out, hold and speed, at its start, its gain_db, mute and fades, linked to it) on `track` (absent: the first audio
 * track with no clip over its span in samples, else a new track); the V1 clip is muted and loses gain_db and fades. */
function detach(d: Doc, op: Extract<Op, { op: "detach" }>, takes: Takes, g: Grid): Doc | string {
  const v1 = d.tracks[0].clips;
  const i = v1.findIndex((c) => c.id === op.clip);
  if (i < 0)
    return d.tracks.some((t) => t.clips.some((c) => c.id === op.clip))
      ? "detach_track"
      : "unknown_clip";
  const c = v1[i];
  const take = tk(takes, c.take_id);
  if (!take || c.offline || take.kind !== "video" || !take.has_audio) return "no_audio";
  const nw: Clip = {
    id: op.id,
    take_id: c.take_id,
    in: c.in,
    out: c.out,
    at: g.s(v1Starts(v1, takes, g)[0][i]),
  };
  if ("hold" in c) nw.hold = c.hold;
  if ("speed" in c) nw.speed = c.speed;
  nw.gain_db = c.gain_db;
  nw.mute = c.mute;
  if ("fade_in" in c) nw.fade_in = c.fade_in;
  if ("fade_out" in c) nw.fade_out = c.fade_out;
  nw.link = c.id;
  const lo = g.smp(nw.at!);
  const hi = lo + aLen(nw, g);
  const free = (t: Track) =>
    t.clips.every((x) => g.smp(x.at!) >= hi || g.smp(x.at!) + aLen(x, g) <= lo);
  let t: Track | undefined;
  if (op.track !== undefined) {
    t = d.tracks.slice(1).find((x) => x.name === op.track);
    if (!t) return "unknown_track";
  } else {
    t = d.tracks.slice(1).find(free);
    if (!t) {
      if (d.tracks.length > MAX_AUDIO_TRACKS) return "too_many_tracks";
      t = { kind: "audio", gain_db: 0, mute: false, clips: [] };
      d.tracks.push(t);
    }
  }
  t.clips.push(nw);
  c.mute = true;
  delete c.gain_db;
  delete c.fade_in;
  delete c.fade_out;
  return d;
}

function canvas(d: Doc, op: Extract<Op, { op: "canvas" }>, takes: Takes): [Doc | string, string[]] {
  const tg = d.target;
  const warns: string[] = [];
  const go = new Grid(tg);
  const nt: Target = { ...tg };
  for (const k of ["width", "height"] as const)
    if (op[k] !== undefined) nt[k] = Math.min(Math.max(Math.floor((op[k]! + 4) / 8) * 8, 16), 4096);
  if (op.fps !== undefined) nt.fps = op.fps;
  if (op.fit) nt.fit = op.fit;
  else if ("fit" in op) delete nt.fit;
  d.target = nt;
  const ng = new Grid(nt);
  if (ng.num === go.num && ng.den === go.den) return [d, warns];
  const v1 = d.tracks[0].clips;
  const [starts] = v1Starts(v1, takes, go);
  const lens: number[] = [];
  for (const [k, c] of v1.entries()) {
    const kind = kindOf(c, takes);
    const a = starts[k];
    const e = a + lenOf(c, kind, go);
    const ln = ng.f(go.s(e)) - ng.f(go.s(a));
    if (ln < 1) return ["canvas_short", []];
    lens.push(ln);
    if (kind === "video" && !("hold" in c)) {
      const take = tk(takes, c.take_id);
      let i_ = ng.f(c.in!);
      if (take && i_ + ln > ng.f(take.duration_s!)) i_ = Math.max(0, ng.f(take.duration_s!) - ln);
      c.in = ng.s(i_);
      c.out = ng.s(i_ + ln);
    } else {
      if ("in" in c) {
        c.in = ng.snap(c.in!);
        c.out = ng.snap(c.out!);
      }
      c.hold = ng.s(ln);
    }
    const x = dz(c);
    if (x)
      c.transition_in = {
        type: "dissolve",
        frames: 2 * Math.max(1, rnd(((x / 2) * ng.num * go.den) / (ng.den * go.num))),
      };
  }
  for (const [k, c] of v1.entries()) {
    const x0 = dz(c);
    if (!k || !x0) continue;
    const p = v1[k - 1];
    const nxt = k + 1 < v1.length ? dz(v1[k + 1]) : 0;
    const pin = k > 1 ? dz(p) : 0;
    const [ptk, ctk] = [tk(takes, p.take_id), tk(takes, c.take_id)];
    const holds = (x: number) => {
      const h = Math.floor(x / 2);
      if (
        !("hold" in p) &&
        ptk &&
        kindOf(p, takes) === "video" &&
        ng.f(p.out!) + h > ng.f(ptk.duration_s!)
      )
        return false;
      if (!("hold" in c) && ctk && kindOf(c, takes) === "video" && ng.f(c.in!) - h < 0)
        return false;
      return Math.floor(pin / 2) + h <= lens[k - 1] && h + Math.floor(nxt / 2) <= lens[k];
    };
    let x = x0;
    while (x >= 2 && !holds(x)) x -= 2;
    if (x >= 2) {
      c.transition_in!.frames = x;
      if (x !== x0) warns.push(`canvas_dissolve: ${clipName(c)}'s dissolve is now ${x} frames`);
    } else {
      delete c.transition_in;
      warns.push(`canvas_dissolve: ${clipName(c)}'s dissolve is gone`);
    }
  }
  const end = lens.reduce((a, b) => a + b, 0);
  for (const t of d.tracks.slice(1)) {
    t.clips.sort((a, b) => a.at! - b.at!);
    for (const c of t.clips) {
      c.at = ng.snap(c.at!);
      if ("hold" in c) {
        if (ng.f(c.hold!) < 1) return ["canvas_short", []];
        c.hold = ng.snap(c.hold!);
      }
    }
    for (const [k, c] of t.clips.entries()) {
      const stop = [
        ...(k + 1 < t.clips.length ? [ng.smp(t.clips[k + 1].at!)] : []),
        ...(v1.length ? [ng.smp(ng.s(end))] : []),
      ];
      if (!stop.length) continue;
      const [a, room] = [ng.smp(c.at!), Math.min(...stop)];
      if (a + aLen(c, ng) <= room || room <= a) continue;
      if ("hold" in c) c.hold = (room - a) / ng.sr;
      else c.out = (ng.smp(c.in!) + room - a) / ng.sr;
      warns.push(
        `canvas_cut: clip ${c.id} now ends where the next clip or the sequence starts or ends`,
      );
    }
  }
  for (const m of d.markers ?? [])
    m.at = v1.length ? Math.min(ng.snap(m.at), ng.s(end)) : ng.snap(m.at);
  return [d, warns];
}

/** Split at the playhead `at` the clip of `t` under it; the right part gets `id`, keeps the take and alternatives,
 * never the dissolve or the shot. From 1.50 a V1 split cuts the clip's linked sound clips at that frame too (`ids`, in
 * track order) and relinks them. */
function split(
  d: Doc,
  t: Track,
  op: { at: number; id: string; ids?: string[] },
  takes: Takes,
  g: Grid,
): Doc | string {
  const f = g.f(op.at);
  const onV1 = t === d.tracks[0];
  let hit: [number, Clip, number, number] | null = null;
  t.clips.forEach((c, k) => {
    const a = g.f(c.at!);
    const ln = lenOf(c, kindOf(c, takes), g, !onV1);
    if (a <= f && f < a + ln) hit = [k, c, f - a, ln];
  });
  if (!hit) return "split_none";
  const [k, c, p, ln] = hit as [number, Clip, number, number];
  if (p === 0) return "split_edge";
  if (c.shot) return "split_shot";
  cutClip(t, k, f, f - p, ln, op.id, onV1, takes, g);
  if (onV1) {
    const ids = [...(op.ids ?? [])];
    for (const at of d.tracks.slice(1)) {
      const hit = inside(at, f, false, takes, g);
      if (!hit || at.clips[hit[0]].link !== c.id || at.clips[hit[0]].shot) continue;
      const id = ids.shift();
      if (id === undefined) return "ids_short";
      cutClip(at, hit[0], f, hit[1], hit[2], id, false, takes, g);
    }
    relink(d, new Map([[op.id, c.id]]), takes, g);
  }
  return d;
}

/** t_overwrite (1.50, Overwrite): the clip goes in at `at` over what is there. V1: it leaves an empty slot of its
 * length, the frames [at, at + length) are cut out of V1 and it goes in there, an empty slot first past V1's end; no
 * ripple. Audio (on `track`, default its own): the clips under it are cut around it, a right part starting on the first
 * frame at or after its end. New ids from `ids`: a right part, then (V1) the slot it leaves, then the gap. */
function overwrite(
  d: Doc,
  t: Track,
  i: number,
  op: { at: number; track?: string; ids?: string[] },
  takes: Takes,
  g: Grid,
): Doc | string {
  const c = t.clips[i];
  const ids = [...(op.ids ?? [])];
  const v1 = d.tracks[0].clips;
  if (t === d.tracks[0]) {
    if ((op.track ?? "V1") !== "V1") return "overwrite_track";
    const kind = kindOf(c, takes);
    const [n, lo] = [lenOf(c, kind, g), g.f(op.at)];
    const hi = lo + n;
    const moved: Clip = { ...c };
    delete moved.transition_in;
    const [starts, end] = v1Starts(v1, takes, g);
    const hole: Clip = { id: "", take_id: null, hold: g.s(n) };
    v1[i] = hole;
    if (i + 1 < v1.length) delete v1[i + 1].transition_in;
    const parts = v1.map((x, k) => {
      const xk = kindOf(x, takes);
      return [x, starts[k], starts[k] + lenOf(x, xk, g), xk] as [Clip, number, number, Kind];
    });
    if (parts.some(([x, a, b]) => x.shot && a < hi && b > lo)) return "overwrite_shot";
    const root = new Map<string, string>();
    let right: Clip | null = null;
    const span = parts.find(([, a, b]) => a < lo && b > hi);
    if (span) {
      const id = ids.shift();
      if (id === undefined) return "ids_short";
      right = { ...structuredClone(span[0]), id };
      delete right.transition_in;
      delete right.shot;
      front(right, span[3], hi - span[1], g);
      root.set(id, span[0].id);
    }
    const holeId = ids.shift();
    if (holeId === undefined) return "ids_short";
    hole.id = holeId;
    const gap: Clip[] = [];
    if (lo > end) {
      const id = ids.shift();
      if (id === undefined) return "ids_short";
      gap.push({ id, take_id: null, hold: g.s(lo - end) });
    }
    const before: Clip[] = [];
    const after: Clip[] = right ? [right] : [];
    for (const [x, a, b, xk] of parts) {
      if (b <= lo) before.push(x);
      else if (a >= hi) after.push(x);
      else if (a < lo) {
        grow(x, xk, lo - b, g);
        before.push(x);
      } else if (b > hi) {
        front(x, xk, hi - a, g);
        after.push(x);
      }
    }
    if (after.length) delete after[0].transition_in;
    v1.splice(0, v1.length, ...before, ...gap, moved, ...after);
    relink(d, root, takes, g);
    return d;
  }
  const tt = d.tracks.find((x) => x.name === (op.track ?? t.name));
  if (!tt) return "unknown_track";
  if (tt === d.tracks[0]) return "overwrite_track";
  t.clips.splice(i, 1);
  const at = g.snap(op.at);
  const lo = g.smp(at);
  const hi = lo + aLen(c, g);
  let fe = g.f(hi / g.sr);
  if (g.smp(g.s(fe)) < hi) fe += 1; // the first frame at or after its end
  const re = g.smp(g.s(fe));
  const under = (x: Clip) => g.smp(x.at!) < hi && g.smp(x.at!) + aLen(x, g) > lo;
  if (tt.clips.some((x) => under(x) && x.shot)) return "overwrite_shot";
  const keep: Clip[] = [];
  for (const x of [...tt.clips].sort((p, q) => g.smp(p.at!) - g.smp(q.at!))) {
    if (!under(x)) {
      keep.push(x);
      continue;
    }
    const [xs, is] = [g.smp(x.at!), g.smp(x.in!)];
    const xe = xs + aLen(x, g);
    if (xs < lo) {
      const x2: Clip = { ...structuredClone(x), in: (is + re - xs) / g.sr, at: g.s(fe) };
      x.out = (is + lo - xs) / g.sr;
      keep.push(x);
      if (xe > re) {
        const id = ids.shift();
        if (id === undefined) return "ids_short";
        keep.push({ ...x2, id });
      }
    } else if (xe > re) {
      x.in = (is + re - xs) / g.sr;
      x.at = g.s(fe);
      keep.push(x);
    }
  }
  tt.clips = [...keep, { ...c, at }];
  return d;
}

export type Applied =
  { document: Norm; warnings?: string[] } | { problems: Problem[] } | { error: string };

/** An edit, then normalize against the edited document as the previous revision (t_apply). `fill` then drops a
 * dissolve the new take cannot carry and cuts an audio-track clip a shorter V1 now ends inside (removed when it
 * starts at or after the end; from 1.135 a tail already past the old end keeps its length), so a fill never fails. */
export function apply(doc: Doc, op: Op, takes: Takes): Applied {
  const raw = edit(doc, op, takes);
  if (typeof raw === "string") return { error: raw };
  let r: Applied = normalize(raw, takes, doc);
  if (op.op === "canvas" && "document" in r) {
    // 1.113: what the new grid changed beyond the op, as the edit's warnings
    const warnings = canvas(structuredClone(doc), op, takes)[1];
    if (warnings.length) return { document: r.document, warnings };
  }
  if (op.op === "fill") {
    const probs = "problems" in r ? r.problems : [];
    const bad = new Set(
      probs
        .filter((p) => p[0] === "dissolve_handles" || p[0] === "dissolve_length")
        .map((p) => p[2]),
    );
    const g = new Grid(raw.target);
    for (const t of raw.tracks.slice(1)) {
      // 1.32: a filled line running into the next clip of its track is cut at its start
      const order = [...t.clips].sort((a, b) => g.smp(a.at!) - g.smp(b.at!));
      order.slice(1).forEach((c, k) => {
        const prev = order[k];
        if (probs.some((p) => p[0] === "overlap" && p[2] === c.id) && "out" in prev)
          prev.out = (g.smp(prev.in!) + g.smp(c.at!) - g.smp(prev.at!)) / g.sr;
      });
    }
    let frames = 0;
    for (const c of raw.tracks[0].clips) {
      if (bad.has(c.id)) delete c.transition_in;
      frames += lenOf(c, kindOf(c, takes), g);
    }
    // 1.135: a fill cuts only what it displaced. With V1 clips, an audio-track clip that ended inside the old
    // picture and now runs past the new end is cut there; one starting at or after the new end goes (past_end);
    // a tail (already past the old end) keeps its length, the export trims it.
    const end = g.smp(g.s(frames));
    const old = g.smp(
      g.s(doc.tracks[0].clips.reduce((f, c) => f + lenOf(c, kindOf(c, takes), g), 0)),
    );
    const was = new Map(
      doc.tracks.slice(1).flatMap((t) => t.clips.map((c) => [c.id, g.smp(c.at!) + aLen(c, g)])),
    );
    for (const t of raw.tracks[0].clips.length ? raw.tracks.slice(1) : []) {
      t.clips = t.clips.filter((c) => g.smp(c.at!) < end);
      for (const c of t.clips) {
        if ((was.get(c.id) ?? 0) > old) continue;
        const a = g.smp(c.at!);
        if ("hold" in c)
          c.hold = Math.min(g.smp(c.hold!), end - a) / g.sr; // 1.32: a line placeholder
        else if ("out" in c) c.out = Math.min(g.smp(c.out!), g.smp(c.in!) + end - a) / g.sr; // never past its out
      }
    }
    r = normalize(raw, takes, doc);
  }
  return r;
}

/** What an edge snaps to: 0 and every clip's start and end on every track, but the dragged clip's own. */
export function cuts(doc: Doc, takes: Takes, exclude?: string): number[] {
  const g = new Grid(doc.target);
  const out = new Set([0]);
  doc.tracks.forEach((t, ti) => {
    for (const c of t.clips)
      if (c.id !== exclude) {
        out.add(c.at!);
        out.add(
          ti === 0
            ? g.s(g.f(c.at!) + lenOf(c, kindOf(c, takes), g))
            : c.at! + ("hold" in c ? c.hold! : c.out! - c.in!),
        );
      }
  });
  return [...out].sort((a, b) => a - b);
}

/** A dragged edge: the nearest cut when within `px` on screen (a tie: the earlier), else its frame (the Mixer's
 * magnet passes its own reach and a grid with no frames). */
export function snapPoint(
  t: number,
  list: number[],
  pxPerS: number,
  g: Pick<Grid, "snap">,
  px = MAGNET_PX,
): number {
  let best: number | undefined;
  for (const c of list)
    if (
      best === undefined ||
      Math.abs(c - t) < Math.abs(best - t) ||
      (Math.abs(c - t) === Math.abs(best - t) && c < best)
    )
      best = c;
  return best !== undefined && Math.abs(best - t) * pxPerS <= px ? best : g.snap(t);
}

/** Moving a V1 clip: its index among the others = how many others have their midpoint before `mid`. */
export function dropIndex(doc: Doc, clip: string, mid: number, takes: Takes): number {
  const g = new Grid(doc.target);
  const m2 = 2 * g.f(mid);
  return doc.tracks[0].clips.filter(
    (c) => c.id !== clip && 2 * g.f(c.at!) + lenOf(c, kindOf(c, takes), g) < m2,
  ).length;
}

export type Picture = {
  clip: string;
  t: number | null;
  opacity: number;
  offline?: true;
  /** 1.113: a fill clip's rate; the clip's own fit */
  rate?: number;
  fit?: Fit;
  /** alpha.12 row 18: a wipe's revealed part (0-1), the incoming shown from the right edge leftward (ffmpeg wipeleft) */
  wipe?: number;
  /** alpha.12 row 18: how lit it is in a fade from or to black (0 black, absent 1) */
  lit?: number;
};
export type Sound = { clip: string; t: number; gain_db: number; fade: number; rate?: number };

/** 1.113: a fill clip's rate, what it plays ÷ its length (null for any other clip). */
export const rateOf = (c: Clip) => (c.speed === "fill" ? (c.out! - c.in!) / c.hold! : null);
/** 1.168: a fill clip playing slower than 1×, compared in frames (Slow-mo is for it). */
export function slowed(c: Clip, g: Grid): boolean {
  return c.speed === "fill" && c.hold !== undefined && g.f(c.out!) - g.f(c.in!) < g.f(c.hold);
}

/** The source seconds a V1 video clip starting at frame a plays at frame f: in + (f − a) frames; a fill clip's in +
 * seconds(f − a) × its rate, held at in and out past its ends (a dissolve's handles). */
export function srcAt(c: Clip, f: number, a: number, g: Grid): number {
  const r = rateOf(c);
  if (r === null) return g.s(g.f(c.in!) + f - a);
  return Math.min(Math.max(c.in! + g.s(f - a) * r, c.in!), c.out!);
}

/** What the preview shows and plays at sequence frame f (frame_at): pictures bottom first and sounds. */
export function frameAt(
  doc: Doc,
  f: number,
  takes: Takes,
): { pictures: Picture[]; sounds: Sound[] } {
  const g = new Grid(doc.target);
  const pics: Picture[] = [];
  const sounds: Sound[] = [];
  const v1t = doc.tracks[0];
  const v1 = v1t.clips;
  // 1.115: a dissolve next to an off clip plays as a cut
  const dins = [
    ...v1.map((c, k) => (c.off || (k && v1[k - 1].off) ? 0 : (c.transition_in?.frames ?? 0))),
    0,
  ];
  v1.forEach((c, k) => {
    const kind = kindOf(c, takes);
    const a = g.f(c.at!);
    const ln = lenOf(c, kind, g);
    const start = a - Math.floor(dins[k] / 2);
    const end = a + ln + Math.floor(dins[k + 1] / 2);
    if (kind === "slot" || c.off || !(start <= f && f < end)) return; // 1.115: off is black and silence
    const mixIn = dins[k] && f < a + Math.floor(dins[k] / 2) ? (f - start) / dins[k] : 1;
    const outFrom = a + ln - Math.floor(dins[k + 1] / 2);
    const mixOut = dins[k + 1] && f >= outFrom ? (f - outFrom) / dins[k + 1] : 0;
    const src = kind === "video" ? srcAt(c, f, a, g) : null;
    // alpha.12 row 18 (Magic Play): a wipe's incoming at full opacity, revealed; frames from and to black
    const wipe = c.play?.look === "wipe" && mixIn < 1;
    const bi = c.play?.black_in ?? 0;
    const bo = c.play?.black_out ?? 0;
    let lit = 1;
    if (bi && f < a + bi) lit *= Math.max(0, (f - a) / bi);
    if (bo && f >= a + ln - bo) lit *= Math.max(0, (a + ln - f) / bo);
    const pic: Picture = { clip: c.id, t: src, opacity: wipe ? 1 : mixIn };
    if (wipe) pic.wipe = mixIn;
    if (lit < 1) pic.lit = lit;
    if (c.speed) pic.rate = rateOf(c)!;
    if (c.fit) pic.fit = c.fit;
    if (c.offline) {
      pics.push({ ...pic, offline: true });
      return;
    }
    pics.push(pic);
    if (kind === "video" && takes[c.take_id!]?.has_audio && !c.mute && !v1t.mute)
      sounds.push({
        clip: c.id,
        t: src!,
        gain_db: (v1t.gain_db ?? 0) + (c.gain_db ?? 0),
        fade: (mixIn < 1 ? mixIn : 1 - mixOut) * ramp(f, a, a + ln, c, g),
        ...(c.speed ? { rate: rateOf(c)! } : {}),
      });
  });
  const duck = duckOf(doc, takes);
  for (const t of doc.tracks.slice(1))
    for (const c of t.clips) {
      if (!c.take_id || c.offline || c.mute || t.mute || c.off) continue;
      const a = g.f(c.at!);
      const end = a + lenOf(c, "video", g, true);
      const x = xfade(doc, c, takes);
      const prev = into(doc, t, c, takes);
      const stop = x?.mode === "blend" ? end + x.frames : end;
      if (!(a <= f && f < stop)) continue;
      let fade = 1;
      if (prev) {
        const h = prev.mode === "blend" ? prev.frames : prev.frames / 2;
        if (f < a + h) fade = (f - a) / h;
      } else fade = ramp(f, a, end, { fade_in: c.fade_in }, g);
      if (x?.mode === "blend") {
        if (f >= end) fade *= (end + x.frames - f) / x.frames;
      } else if (x) {
        if (f >= end - x.frames / 2) fade *= (end - f) / (x.frames / 2);
      } else fade *= ramp(f, a, end, { fade_out: c.fade_out }, g);
      if (duck && takes[c.take_id]?.sound === "music")
        fade *= duckGain(g.s(f), duck.spans, duck.db);
      const r = rateOf(c) || 1; // 1.113: a fill clip plays at its rate
      sounds.push({
        clip: c.id,
        t: f < end ? c.in! + g.s(f - a) * r : c.out! + g.s(f - end) * r,
        gain_db: (t.gain_db ?? 0) + (c.gain_db ?? 0),
        fade,
        ...(c.speed ? { rate: r } : {}),
      });
    }
  return { pictures: pics, sounds };
}

/** 1.106: a clip's own fade in and out at frame f over [a, end): linear in amplitude. */
function ramp(f: number, a: number, end: number, c: Pick<Clip, "fade_in" | "fade_out">, g: Grid) {
  const fi = c.fade_in ? g.f(c.fade_in) : 0;
  const fo = c.fade_out ? g.f(c.fade_out) : 0;
  let k = 1;
  // never below 0: a dissolve's handle before a or after end is silent under a fade
  if (fi && f < a + fi) k *= Math.max(0, (f - a) / fi);
  if (fo && f >= end - fo) k *= Math.max(0, (end - f) / fo);
  return k;
}

/** 1.106: an audio-track clip's Crossfade into next, in frames, and whether it blends (its take has that much sound
 * past `out`, in samples) or dips; null without one. */
export function xfade(
  doc: Doc,
  c: Clip,
  takes: Takes,
): { frames: number; mode: "blend" | "dip" } | null {
  if (!c.crossfade || !c.take_id || "hold" in c || c.off) return null; // 1.115: off is silence
  const g = new Grid(doc.target);
  const take = c.offline ? undefined : takes[c.take_id];
  const blend = !!take?.duration_s && g.smp(c.out!) + g.smp(c.crossfade) <= g.smp(take.duration_s);
  return { frames: g.f(c.crossfade), mode: blend ? "blend" : "dip" };
}

/** 1.106: the crossfade of the clip on track t that ends on c's start frame, if it has one. */
export function into(doc: Doc, t: Track, c: Clip, takes: Takes) {
  const g = new Grid(doc.target);
  const a = g.f(c.at!);
  const p = t.clips.find(
    (x) => x !== c && x.crossfade && g.f(x.at!) + lenOf(x, "video", g, true) === a,
  );
  return p ? xfade(doc, p, takes) : null;
}

/** 1.106: the duck envelope at t (seconds) over the voice spans [a, b): 0 away from them, 1 inside, linear over
 * DUCK_EASE each side. */
export function duckEnvelope(t: number, spans: [number, number][]): number {
  let e = 0;
  for (const [a, b] of spans)
    e = Math.max(
      e,
      Math.min(
        1,
        Math.max(0, Math.min((t - (a - DUCK_EASE)) / DUCK_EASE, (b + DUCK_EASE - t) / DUCK_EASE)),
      ),
    );
  return e;
}

/** 1.106: a music sound's level factor at t: 10^(db × e(t) / 20). */
export const duckGain = (t: number, spans: [number, number][], db: number) =>
  10 ** ((db * duckEnvelope(t, spans)) / 20);

/** 1.106: the sequence's ducking when on (its amount and the voice clips' sounding spans, crossfade tails in), else
 * null. */
export function duckOf(doc: Doc, takes: Takes): { db: number; spans: [number, number][] } | null {
  if (!doc.ducking?.on) return null;
  const g = new Grid(doc.target);
  const spans: [number, number][] = [];
  for (const t of doc.tracks.slice(1))
    for (const c of t.clips) {
      if (t.mute || c.mute || c.offline || c.off || !c.take_id) continue;
      if (takes[c.take_id]?.sound !== "voice") continue;
      const x = xfade(doc, c, takes);
      const a = g.f(c.at!);
      const end = a + lenOf(c, "video", g, true) + (x?.mode === "blend" ? x.frames : 0);
      spans.push([g.s(a), g.s(end)]);
    }
  return { db: doc.ducking.db ?? DUCK_DB, spans };
}

// ---------------------------------------------------------------- editor helpers (not in check.py)

/** The rules' facts of a sequence's takes (Timeline.takes): an offline one is absent. */
export function factsOf(takes: Record<string, S<"TimelineTake">>): Takes {
  return Object.fromEntries(
    Object.entries(takes).map(([id, t]) => [
      id,
      {
        kind: t.kind,
        duration_s: t.video?.duration_s ?? t.audio?.duration_s,
        has_audio: t.kind === "audio" || (t.video?.has_audio ?? false),
        ...(t.sound ? { sound: t.sound } : {}),
        ...(t.revoice_of ? { revoice_of: t.revoice_of } : {}),
        ...(t.upscale_of ? { upscale_of: t.upscale_of } : {}),
      },
    ]),
  );
}

/** 1.113 (check.py t_made_at): {width, height, fps} of a V1 video or image clip's take a workflow made for another
 * size or (a video) fps than the sequence's; null for an upload, import, export or bake (never made for a size). */
export function madeAt(
  take: Pick<S<"TimelineTake">, "kind" | "workflow_id" | "width" | "height" | "video"> | undefined,
  t: Target,
): { width: number; height: number; fps: number | null } | null {
  if (!take?.workflow_id || !take.width || !take.height) return null;
  if (take.kind !== "video" && take.kind !== "image") return null;
  const fps = take.kind === "video" ? (take.video?.fps ?? null) : null;
  if (
    take.width === t.width &&
    take.height === t.height &&
    (fps === null || Math.abs(fps - t.fps) < 1e-6)
  )
    return null;
  return { width: take.width, height: take.height, fps };
}

/** The grey badge on a clip, only the part that differs: "1280 × 720 · 24 fps"; its title says "Made at" (owner,
 * 2026-11-29: "yes shorten the badge"). */
export function madeAtBadge(m: { width: number; height: number; fps: number | null }, t: Target) {
  const size = m.width !== t.width || m.height !== t.height ? `${m.width} × ${m.height}` : "";
  const fps = m.fps !== null && Math.abs(m.fps - t.fps) > 1e-6 ? `${m.fps} fps` : "";
  return [size, fps].filter(Boolean).join(" · ");
}
/** The same in words: "made at 1280 × 720 · 24 fps". */
export const madeAtText = (m: { width: number; height: number; fps: number | null }, t: Target) =>
  `made at ${madeAtBadge(m, t)}`;

/** "1280 × 720 · 24 fps" */
export const sizeText = (t: Pick<Target, "width" | "height" | "fps">) =>
  `${t.width} × ${t.height} · ${t.fps} fps`;
/** The fit's name in the tiles and menus (the Canvas dialog says Center crop). */
export const FIT_LABEL: Record<Fit, string> = {
  contain: "Fit",
  crop: "Fill",
  fit_width: "Fit width",
  fit_height: "Fit height",
};
const FIT_WORDS: Record<Fit, string> = {
  contain: "fit",
  crop: "crop",
  fit_width: "fit width",
  fit_height: "fit height",
};
/** History's words for a canvas op (README): "Sequence 1280 × 720 · 24 fps → 1080 × 1920 · 30 fps, crop", the fit
 * alone "Sequence fit: crop". */
export function canvasSummary(was: Target, now: Target): string {
  const fit = FIT_WORDS[now.fit ?? "contain"];
  if (sizeText(was) === sizeText(now)) return `Sequence fit: ${fit}`;
  return `Sequence ${sizeText(was)} → ${sizeText(now)}, ${fit}`;
}

/** The V1 clip a new fps would round to no frames (`canvas_short`'s): "Shot 3", else null. */
export function shortClip(doc: Doc, fps: number, takes: Takes): string | null {
  const go = new Grid(doc.target);
  const ng = new Grid({ ...doc.target, fps });
  const [starts] = v1Starts(doc.tracks[0].clips, takes, go);
  for (const [k, c] of doc.tracks[0].clips.entries()) {
    const a = starts[k];
    const e = a + lenOf(c, kindOf(c, takes), go);
    if (ng.f(go.s(e)) - ng.f(go.s(a)) < 1) return c.number ? `Shot ${c.number}` : "A clip";
  }
  return null;
}

/** A new clip id, unique in the document. */
export function newId(doc: Doc): string {
  const used = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  for (;;) {
    const id = Math.random().toString(36).slice(2, 10);
    if (/^[a-z0-9]{1,16}$/.test(id) && !used.has(id)) return id;
  }
}

/** A clip's start and end on the sequence, in seconds (V1 and audio tracks alike). */
export function span(c: Clip, track: number, takes: Takes, g: Grid): [number, number] {
  const len = lenOf(c, kindOf(c, takes), g, track > 0);
  return [c.at!, g.s(g.f(c.at!) + len)];
}

/** "0:05.12": minutes, seconds and hundredths. */
export function timecode(s: number): string {
  const cs = Math.max(0, Math.round(s * 100));
  const m = Math.floor(cs / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${m}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}

/** "0:21": minutes and whole seconds. */
export const shortTime = (s: number) =>
  `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The document a write sends (TimelineUpdate): what the server ignores or answers only is left out. */
export function writable(doc: Doc): { target: Target; tracks: Track[] } {
  return {
    target: doc.target,
    tracks: doc.tracks.map((t) => ({
      kind: t.kind,
      gain_db: t.gain_db,
      mute: t.mute,
      clips: t.clips.map((c) => {
        const out: Clip = { ...c };
        delete out.offline;
        if (t.kind === "video") delete out.at;
        if (out.shot) out.shot = shotRef(out.shot);
        return out;
      }),
    })),
  };
}

/** The V1 clip under sequence frame f (its index), or -1. */
export function clipAt(doc: Doc, f: number, takes: Takes): number {
  const g = new Grid(doc.target);
  return doc.tracks[0].clips.findIndex((c) => {
    const a = g.f(c.at!);
    return a <= f && f < a + lenOf(c, kindOf(c, takes), g);
  });
}

/** A sequence's name from its session's `session` event (API 1.76, contracts/README.md Timeline: names): the
 * namer's (or the prompt's) title replaces one nobody chose; a name the user typed stays, as the replay brings old
 * events again. Undefined: no change. */
export function retitled<T extends Pick<S<"Timeline">, "name" | "title_source" | "named_by">>(
  cur: T,
  e: { title: string; title_source?: S<"TitleSource">; named_by?: string | null },
): T | undefined {
  if (cur.title_source === "user" || cur.title_source === "model" || !e.title_source)
    return undefined;
  if (e.title_source !== "prompt" && e.title_source !== "model") return undefined;
  return { ...cur, name: e.title, title_source: e.title_source, named_by: e.named_by ?? null };
}

/** What a refused edit says (lib/timeline codes; studio's 422 carries its own messages). */
const WORDS: Record<string, string> = {
  split_none: "No clip is under the playhead.",
  split_edge: "The playhead is on a cut: move it into a clip to split.",
  split_shot: "A clip being generated cannot be split.",
  too_many_tracks: "A sequence has at most 8 audio tracks.",
  not_alternative: "That take was not made for this slot.",
  dissolve_first: "The first clip cannot dissolve in.",
  dissolve_gap: "A dissolve needs a clip on both sides of the cut.",
  dissolve_handles: "Not enough footage past the cut for that dissolve: trim the clips first.",
  dissolve_length: "The dissolve is longer than the clip.",
  overlap: "Clips on an audio track cannot overlap.",
  past_end: "A sound starts after the picture ends.", // 1.135: a tail may run past the end (trimmed at export)
  trim: "That trim is outside the take.",
  hold: "A still lasts at least one frame.",
  no_audio: "That take has no sound.",
  // 1.50, the tools (plan 23)
  roll_first: "The first clip has no cut before it to roll.",
  roll_track: "Roll works on V1's cuts.",
  slide_end: "Slide needs a clip on both sides.",
  slide_track: "Slide works on V1.",
  slip_still: "A still or an empty slot has nothing to slip.",
  least: "That leaves a clip shorter than its dissolves.",
  overwrite_shot: "A clip being generated cannot be overwritten.",
  overwrite_track: "Overwrite keeps a clip on its kind of track.",
  range_empty: "The range is empty.",
  range_shot: "A clip being generated is inside the range.",
  link_start: "A linked sound clip would start before 0.",
  // 1.113
  canvas_short: "A clip is too short for that frame rate.",
  speed_range: "Slow or fast to fill plays 0.25× to 4×: change the length.",
  speed_clip: "A still or an empty slot has no time to fill.",
  fit_clip: "Fit is for a picture on V1.",
  frames_clip: "Slow-mo fill is for a slowed video clip.",
  marker_past_end: "A marker would be past the end of the picture.",
  too_many_markers: "A sequence has at most 200 markers.",
  // 1.115
  detach_track: "Detach sound is for a clip on V1.",
};
/** 1.115: a V1 clip's detached sound: an audio-track clip linked to it that holds the same take. */
export const detachedOf = (doc: Doc, c: Clip) =>
  c.take_id
    ? doc.tracks
        .slice(1)
        .flatMap((t) => t.clips)
        .find((x) => x.link === c.id && x.take_id === c.take_id)
    : undefined;

export const say = (code: string) =>
  WORDS[code] ?? `The edit was refused (${code.replace(/_/g, " ")}).`;
/** What the first of a refused edit's problems says. */
export const sayProblems = (p: Problem[]) => say(p[0][0]);

/** A docked form's Generate started: the sequence with the slot's placeholder, or why not. */
export type Started = { error: string } | { timeline: S<"Timeline">; clip: string };

/** A docked form (New shot, a take action's form, New line) as the assistant reads it for its card; Generate is
 * the form's own. */
export type Docked = {
  model: string;
  size?: string;
  /** "at 0:12 · 2.0 s · 1 seed" */
  detail: string;
  prompt: string;
  /** the run for /runs/plan (time and memory); null when the form does not resolve yet */
  run: S<"RunRequest"> | null;
  generate: () => Promise<Started>;
};
/** What the assistant asks of a docked form: its prompt, length, where the result goes, the voice. */
export type Want = {
  kind?: "extend" | "retake" | "insert" | "replace";
  prompt?: string;
  seconds?: number;
  voice?: string;
};
/** The form the assistant asked for, once it is open; "none" when the clip offers no such action. */
export type FormSlot = Docked | "none" | null;
