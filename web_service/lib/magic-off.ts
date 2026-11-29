// API 1.115 (plan 44, docs/mock/SoundAndDisable.dc.html): a video's own sound and Turn off on a Magic board, as pure
// helpers over lib/magic's document: what is off (a block, or every block on an off lane), a shot's sound (its shown
// take has sound, its level, muted, detached) and the ops of Turn off / on, Detach sound and Put sound back.
import {
  end,
  freshId,
  inLane,
  shown,
  type Block,
  type Doc,
  type Lane,
  type Op,
  type TakeInfo,
  type Takes,
} from "@/lib/magic";

// ponytail: lib/magic.ts gains these 1.115 fields with its apply (the lead's file); read through these until then
type B = Block & { mute?: boolean; off?: boolean };
type L = Lane & { off?: boolean };
type T = TakeInfo & { has_audio?: boolean };
const asOp = (o: unknown) => o as Op;

export const laneOff = (l: Lane | undefined) => !!(l as L | undefined)?.off;
export const blockOff = (b: Block) => !!(b as B).off;
/** Off: turned off itself, or on a lane turned off. */
export const isOff = (d: Doc, b: Block) =>
  blockOff(b) || laneOff(d.lanes.find((l) => l.id === b.lane));
export const isMuted = (b: Block) => !!(b as B).mute;
/** The blocks a run, an estimate or a fix list takes: those not off. */
export const onOnly = (d: Doc, bs: Block[]) => bs.filter((b) => !isOff(d, b));

/** A take with sound (a video's own, from 1.115's has_audio). */
export const takeHasAudio = (t: TakeInfo | undefined) => !!(t as T | undefined)?.has_audio;
/** A video block whose shown take has sound: it draws the strip and offers Sound ›. */
export const hasSound = (b: Block, takes: Takes) =>
  b.kind === "video" && takeHasAudio(shown(b, takes));

/** A shot's detached sound: a sound block tied to it that shows the shot's own shown take. */
export function detachedOf(d: Doc, b: Block, takes: Takes): Block | undefined {
  const t = shown(b, takes);
  if (!t) return undefined;
  return d.links
    .filter((l) => l.to.includes(b.id))
    .map((l) => d.blocks.find((x) => x.id === l.block))
    .find((x) => x?.kind === "sound" && shown(x, takes)?.id === t.id);
}

/** The shot a detached sound goes back to: tied to it, the same shown take, muted. */
export function backTo(d: Doc, s: Block, takes: Takes): Block | undefined {
  if (s.kind !== "sound") return undefined;
  const link = d.links.find((l) => l.block === s.id);
  const shot = link && d.blocks.find((x) => x.id === link.to[0]);
  return shot && isMuted(shot) && detachedOf(d, shot, takes)?.id === s.id ? shot : undefined;
}

/** The strip's words: "0 dB", "−6 dB", "muted", "muted · detached". */
export function soundText(d: Doc, b: Block, takes: Takes): string {
  if (isMuted(b)) return detachedOf(d, b, takes) ? "muted · detached" : "muted";
  const db = b.gain_db ?? 0;
  return `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)} dB`;
}

/** Turn off / on (⇧E): every block off when any is on, else all on; one edit. */
export function offOps(d: Doc, ids: string[]): Op[] {
  const bs = d.blocks.filter((b) => ids.includes(b.id));
  const on = bs.some((b) => !blockOff(b));
  return bs.map((b) => asOp({ op: "block", id: b.id, set: { off: on ? true : null } }));
}
export const laneOffOp = (l: Lane): Op =>
  asOp({ op: "lane", id: l.id, set: { off: laneOff(l) ? null : true } });
export const muteOp = (b: Block): Op =>
  asOp({ op: "block", id: b.id, set: { mute: isMuted(b) ? null : true } });
/** A level step, held to −60..12 dB; 0 is absent. */
export const levelOp = (b: Block, by: number | null): Op =>
  asOp({
    op: "block",
    id: b.id,
    set: {
      gain_db: by === null ? null : Math.max(-60, Math.min(12, (b.gain_db ?? 0) + by)) || null,
    },
  });

/** Detach sound on one or more shots, one edit. One shot: studio picks the lane (the first Sound lane free over
 * it, else a new one). Several: the first Sound lane free over every one of them, else one new "Sound" lane at the
 * end, so the sounds land side by side. */
export function detachOps(d: Doc, shots: Block[]): Op[] {
  if (shots.length === 1) return [asOp({ op: "detach", id: shots[0].id })];
  // ponytail: shots that overlap each other in time would still collide on the one lane (studio refuses that one)
  const free = (l: Lane) =>
    shots.every((s) => !inLane(d, l.id).some((x) => x.at < end(s) && s.at < end(x)));
  const lane = d.lanes.find((l) => l.role === "sound" && free(l));
  if (lane) return shots.map((s) => asOp({ op: "detach", id: s.id, lane: lane.id }));
  const id = freshId(d, "l");
  return [
    { op: "lane_add", lane: { id, name: "Sound", role: "sound" } },
    ...shots.map((s) => asOp({ op: "detach", id: s.id, lane: id })),
  ];
}

/** Put sound back: the detached block deleted, the shot's sound on again at its level; one edit. */
export const putBackOps = (s: Block, shot: Block): Op[] => [
  { op: "delete", ids: [s.id], mode: "overwrite" },
  asOp({ op: "block", id: shot.id, set: { mute: null, gain_db: s.gain_db || null } }),
];
