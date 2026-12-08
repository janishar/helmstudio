// The board as a sequence for the Timeline's player (plan 39 §45.6; kept out of lib/magic.ts so that one has no runtime
// imports).
import { normalize, type Doc as SeqDoc, type Norm, type Takes as SeqTakes } from "@/lib/timeline";
import {
  BOARD_DUCKING,
  end,
  inLane,
  panelStarts,
  panelTake,
  shown,
  turnTakes,
  type Block,
  type Doc,
  type Panel,
  type PanelLook,
  type Takes,
} from "@/lib/magic";
import { isMuted, isOff, takeHasAudio } from "@/lib/magic-off";

/** API 1.106: a block's sound fades as played and sent: its own, a lane's start or end transition on its first or last
 * block (the longer), and the crossfade into the next block of its lane (any kind of join between two sound blocks). */
export function blockFades(d: Doc, b: Block) {
  const fps = d.target.fps;
  const bs = inLane(d, b.lane);
  const i = bs.indexOf(b);
  const sound = (x?: Block) =>
    !!x && (x.kind === "voice" || x.kind === "music" || x.kind === "sound");
  const lane = (k: "start" | "end") => d.transitions.find((t) => t[k] === b.lane)?.length ?? 0;
  let fade_in = b.fade_in ?? 0;
  let fade_out = b.fade_out ?? 0;
  if (i === 0) fade_in = Math.max(fade_in, lane("start") / fps);
  if (i === bs.length - 1) fade_out = Math.max(fade_out, lane("end") / fps);
  const next = bs[i + 1];
  const j =
    next && sound(b) && sound(next) && end(b) === next.at
      ? d.transitions.find((t) => t.between?.[0] === b.id && t.between?.[1] === next.id)
      : undefined;
  return { fade_in, fade_out, crossfade: j ? j.length / fps : 0 };
}

/** API 1.106: the crossfade a sound block plays into the next block of its lane (frames), and whether it blends (its
 * shown take runs at least the block plus the crossfade, one frame's slack) or dips; null without one. */
export function soundJoin(
  d: Doc,
  b: Block,
  takes: Takes,
): { frames: number; mode: "blend" | "dip" } | null {
  const fps = d.target.fps;
  const n = Math.round(blockFades(d, b).crossfade * fps);
  if (!n) return null;
  const t = shown(b, takes);
  const blend = t?.duration !== undefined && t.duration + 1 / fps >= (b.length + n) / fps;
  return { frames: n, mode: blend ? "blend" : "dip" };
}

/** API 1.106: Duck music's voice spans on the board (s): each voice block's time, a blend's tail in. */
export function voiceSpans(d: Doc, takes: Takes): [number, number][] {
  const fps = d.target.fps;
  return d.blocks
    .filter((b) => b.kind === "voice")
    .map((b) => {
      const x = soundJoin(d, b, takes);
      return [b.at / fps, (end(b) + (x?.mode === "blend" ? x.frames : 0)) / fps];
    });
}

/** API 1.113: a fill block's take over its block, in frames: what it plays (`out`) and its length (`hold`), the rate
 * held to 0.25-4 (above 4× the take is cut, below 0.25× it stops short and the rest is empty), as Send does. */
export function fillSpan(b: Block, take: { duration?: number }, fps: number) {
  const len = b.length;
  const span = take.duration ? Math.max(1, Math.round(take.duration * fps)) : len;
  return { out: Math.min(span, 4 * len) / fps, hold: Math.min(len, 4 * span) / fps };
}

/** A sound block's clips: its take over the block; a dialogue's turns one after another, a Loop's take again and
 * again, each its own length, the last cut at the block's end (API 1.89, as studio's Send). */
export function soundClips(b: Block, takes: Takes, fps: number, d?: Doc) {
  const pieces = b.request.turns ? turnTakes(b, takes, d) : [shown(b, takes)];
  // a sound made from a shot's video follows the shot: no Loop (API 1.90)
  const loop = !!b.request.loop && !b.request.turns && !b.request.from;
  const out: {
    id: string;
    take_id: string;
    in: number;
    out: number;
    at: number;
    gain_db?: number;
    fade_in?: number;
    fade_out?: number;
    crossfade?: number;
    hold?: number;
    speed?: "fill";
  }[] = [];
  // the block's level is each clip's gain, as studio's Send (API 1.101)
  const gain = b.gain_db ? { gain_db: b.gain_db } : {};
  let at = b.at;
  const stop = end(b);
  // API 1.113: Slow or fast to fill: the one take retimed over the block (pitch kept)
  if (b.speed === "fill" && !b.request.turns && !loop && pieces[0]) {
    const f = fillSpan(b, pieces[0], fps);
    out.push({
      id: b.id,
      take_id: pieces[0].id,
      in: 0,
      out: f.out,
      hold: f.hold,
      speed: "fill",
      at: at / fps,
      ...gain,
    });
    at = stop;
  }
  for (let i = 0; i < pieces.length && at < stop; i++) {
    const t = pieces[i];
    if (!t) continue;
    // a take of unknown length fills the block, as before
    const n = Math.min(stop - at, t.duration ? Math.floor(t.duration * fps + 1e-6) : stop - at);
    if (n < 1) break;
    out.push({
      id: out.length ? `${b.id}.${out.length}` : b.id,
      take_id: t.id,
      in: 0,
      out: n / fps,
      at: at / fps,
      ...gain,
    });
    at += n;
    if (loop && out.length < 100) i = -1; // ponytail: 100 clips a block, as studio's Send
  }
  // API 1.106: the fades on its first and last clip, the crossfade on its last
  if (d && out.length) {
    const f = blockFades(d, b);
    if (f.fade_in) out[0].fade_in = f.fade_in;
    if (f.fade_out) out.at(-1)!.fade_out = f.fade_out;
    if (f.crossfade) out.at(-1)!.crossfade = f.crossfade;
  }
  return out;
}

/** The blocks the picture plays, in time: the Shots lane's, and a Storyboard frame wherever no shot covers it (the
 * rough cut of a board with few or no shots yet). */
export function pictures(d: Doc): Block[] {
  const lane = (r: string) => {
    const l = d.lanes.find((x) => x.role === r);
    return l ? inLane(d, l.id) : [];
  };
  const shots = lane("shots");
  const frames = lane("storyboard").filter(
    (f) => !shots.some((s) => s.at < end(f) && f.at < end(s)),
  );
  return [...shots, ...frames].sort((a, b) => a.at - b.at);
}

/** The picture joins Play crosses over the cut (a wipe as one, alpha.12 row 18); a fade goes through black. */
const CROSS = ["dissolve", "wipe"];

/** A morph's shown take (its pinned one, else its latest done one) when it is a video, as Send reads it. */
function morphTake(t: Doc["transitions"][number], takes: Takes) {
  const ok = (id?: string) => (id && takes[id]?.status === "done" ? takes[id] : undefined);
  const m = ok(t.pinned) ?? [...(t.takes ?? [])].reverse().map(ok).find(Boolean);
  return m?.kind === "video" ? m : undefined;
}

/** The board as a sequence for the Timeline's player (lib/timeline-preview.ts): the Shots lane on V1 (gaps as empty
 * slots), voice, music and sound lanes on audio tracks. alpha.12 row 18: a join between two pictures with takes
 * looks as Send bakes it, in Play-only fields (`play`, never sent): a dissolve as it is, a wipe a dissolve shown as a
 * wipe, a fade the outgoing to black over the first half and the incoming up from black over the second (each side's
 * sound with it), the Shots lane's start and end fades from and to black, a morph's shown take as its own clip
 * centred on the cut (none: a cut). `joins` false: every join a cut (the Animatic). */
export function toSequence(d: Doc, takes: Takes, joins = true) {
  const fps = d.target.fps;
  const s = (f: number) => f / fps;
  const v1: Record<string, unknown>[] = [];
  const facts: Record<string, Record<string, unknown>> = {};
  const pics = pictures(d);
  const between = (x: Block | undefined, y: Block | undefined, kinds: string[]) =>
    joins && x && y && shown(x, takes) && shown(y, takes)
      ? d.transitions.find(
          (t) => t.between?.[0] === x.id && t.between?.[1] === y.id && kinds.includes(t.kind),
        )
      : undefined;
  // a morph: the first block gives its last half, the second its first half, the take plays between (as Send)
  const head: Record<string, number> = {};
  const tail: Record<string, number> = {};
  const morphs: Record<string, Record<string, unknown>[]> = {};
  pics.forEach((b, i) => {
    const n = pics[i + 1];
    const t = between(b, n, ["morph"]);
    const m = t && morphTake(t, takes);
    if (!t || !m || !n) return;
    const h1 = Math.floor(t.length / 2);
    const h2 = t.length - h1;
    if (t.length < 1 || h1 >= b.length - (head[b.id] ?? 0) || h2 >= n.length) return;
    tail[b.id] = h1;
    head[n.id] = h2;
    const have = Math.min(t.length, m.duration ? Math.floor(m.duration * fps + 1e-6) : t.length);
    morphs[b.id] = [
      { id: `morph-${t.id}`, take_id: m.id, in: 0, out: s(have) },
      ...(have < t.length
        ? [{ id: `morph-${t.id}.rest`, take_id: null, hold: s(t.length - have) }]
        : []),
    ];
    facts[m.id] = {
      kind: "video",
      duration_s: Math.max(s(t.length), m.duration ?? 0),
      has_audio: takeHasAudio(m),
    };
  });
  // the Shots lane's fade in and out: its first block's first frames from black, its last's last to black
  const shots = d.lanes.find((l) => l.role === "shots");
  const inShots = shots ? inLane(d, shots.id) : [];
  const laneFade = (k: "start" | "end") =>
    joins && shots ? (d.transitions.find((t) => t[k] === shots.id)?.length ?? 0) : 0;
  let t = 0;
  pics.forEach((b, i) => {
    if (b.at > t) v1.push({ id: `gap${t}`, take_id: null, hold: s(b.at - t) });
    const take = shown(b, takes);
    const tr = between(pics[i - 1], b, CROSS);
    const next = between(b, pics[i + 1], CROSS);
    const fadeIn = between(pics[i - 1], b, ["fade"]);
    const fadeOut = between(b, pics[i + 1], ["fade"]);
    const hd = head[b.id] ?? 0;
    const tl = tail[b.id] ?? 0;
    const len = b.length - hd - tl;
    let fill = take && b.kind === "video" && b.speed === "fill" ? fillSpan(b, take, fps) : null;
    // a video without the media a dissolve reads past its cut (always before its start; after its end when its take
    // is no longer) holds its first or last frame there, as Send's bake does: a fill at 1×
    if (
      !fill &&
      take &&
      b.kind === "video" &&
      (tr || (next && (take.duration ?? 0) * fps < b.length + next.length / 2))
    )
      fill = { out: s(b.length), hold: s(b.length) };
    // a morph's halves come off the block's ends; a fill keeps its rate over what is left
    const rate = fill ? fill.out / fill.hold : 1;
    const held = fill ? Math.min(fill.hold, s(b.length - tl)) - s(hd) : 0;
    const black_in = Math.max(
      fadeIn ? fadeIn.length - Math.floor(fadeIn.length / 2) : 0,
      take && b === inShots[0] ? laneFade("start") : 0,
    );
    const black_out = Math.max(
      fadeOut ? Math.floor(fadeOut.length / 2) : 0,
      take && b === inShots.at(-1) ? laneFade("end") : 0,
    );
    const play = {
      ...(tr?.kind === "wipe" ? { look: "wipe" } : {}),
      ...(black_in ? { black_in } : {}),
      ...(black_out ? { black_out } : {}),
    };
    const video = !!take && b.kind === "video";
    v1.push({
      id: b.id,
      take_id: take?.id ?? null,
      // a still (a frame, an image) holds; a video plays in to out; API 1.113 a fill video over its block
      ...(fill
        ? { in: s(hd) * rate, out: (s(hd) + held) * rate, hold: held, speed: "fill" }
        : video
          ? { in: s(hd), out: s(b.length - tl) }
          : { hold: s(len) }),
      ...(tr ? { transition_in: { type: "dissolve", frames: tr.length } } : {}),
      ...(Object.keys(play).length ? { play } : {}),
      // a fade's sound goes with its picture
      ...(video && black_in ? { fade_in: s(black_in) } : {}),
      ...(video && black_out ? { fade_out: s(black_out) } : {}),
      ...(take && b.fit ? { fit: b.fit } : {}),
      // API 1.115: a shot's own sound at its level, muted; off plays black and silence in place (joins as cuts)
      ...(video && b.gain_db ? { gain_db: b.gain_db } : {}),
      ...(take && isMuted(b) ? { mute: true } : {}),
      ...(isOff(d, b) ? { off: true } : {}),
    });
    // below 0.25× the take stops short: the rest of the block is empty
    if (fill && Math.round((s(len) - held) * fps) >= 1)
      v1.push({ id: `${b.id}.rest`, take_id: null, hold: s(len) - held });
    v1.push(...(morphs[b.id] ?? []));
    t = end(b);
  });
  const audio = d.lanes
    .filter((l) => ["voice", "music", "sound"].includes(l.role))
    .slice(0, 8)
    .map((l) => ({
      kind: "audio" as const,
      // API 1.115: off blocks (and an off lane's) are silence
      clips: inLane(d, l.id)
        .filter((b) => !isOff(d, b))
        .flatMap((b) => soundClips(b, takes, fps, d)),
    }));
  for (const b of d.blocks)
    for (const take of b.request.turns ? turnTakes(b, takes, d) : [shown(b, takes)]) {
      if (!take) continue;
      // API 1.115: a sound block may hold a video take (a detached sound): the take's own kind and sound
      const kind =
        b.kind === "video" || take.kind === "video" || facts[take.id]?.kind === "video"
          ? "video"
          : b.kind === "frame" || b.kind === "image"
            ? "image"
            : "audio";
      const was = facts[take.id]?.duration_s as number | undefined;
      facts[take.id] = {
        kind,
        duration_s: Math.max(s(b.length), take.duration ?? 0, was ?? 0),
        has_audio: kind === "video" ? takeHasAudio(take) : false,
        // API 1.106: what ducking reads (a dialogue is voice)
        ...(kind === "audio" ? { sound: b.kind } : {}),
      };
    }
  return {
    doc: {
      target: d.target,
      tracks: [{ kind: "video" as const, clips: v1 }, ...audio],
      ducking: d.ducking ?? BOARD_DUCKING,
    },
    facts,
  };
}

/** The board as the player's normalized sequence: a dissolve or wipe the clips can't carry (too long for a clip, no
 * picture on a side) plays as a cut, the other joins as they are (alpha.12 row 18); null when it can't play at all. */
export function playable(d: Doc, takes: Takes): { doc: Norm; facts: SeqTakes } | null {
  const { doc, facts } = toSequence(d, takes);
  const v1 = doc.tracks[0].clips as {
    id: string;
    transition_in?: unknown;
    play?: { look?: string };
  }[];
  for (;;) {
    const n = normalize(doc as unknown as SeqDoc, facts as SeqTakes);
    if ("document" in n) return { doc: n.document, facts: facts as SeqTakes };
    // a clip too short for its joins names itself: its own join goes, else the next one
    const drop = n.problems
      .filter(([code]) => code.startsWith("dissolve_"))
      .map(([, , id]) => {
        const k = v1.findIndex((c) => c.id === id);
        return v1[k]?.transition_in ? v1[k] : v1[k + 1]?.transition_in ? v1[k + 1] : undefined;
      })
      .filter((c) => !!c);
    if (!drop.length) return null;
    for (const c of drop) {
      delete c.transition_in;
      delete c.play?.look; // a wipe's look; a fade's frames from black stay
    }
  }
}

/** One panel of the Animatic (API 1.127): its frame, its number, where it starts on the board and how long it is. */
export type Cut = { block: Block; panel: Panel; n: number; at: number; length: number };

/** The Animatic's panels (StoryboardPanels frame 5): the Storyboard lane's frames in time (off ones left out), each
 * panel at its place on the board. */
export function animaticCuts(d: Doc): Cut[] {
  const lane = d.lanes.find((l) => l.role === "storyboard");
  if (!lane) return [];
  return inLane(d, lane.id)
    .filter((b) => b.kind === "frame" && !isOff(d, b))
    .flatMap((b) => {
      const st = panelStarts(b);
      return (b.request.panels ?? []).map((panel, i) => ({
        block: b,
        panel,
        n: i + 1,
        at: b.at + st[i],
        length: panel.length,
      }));
    });
}

/** The Animatic as a sequence for the player: each panel's take in its frame's look (`look`: all in one) holding for
 * its length on V1 (an empty panel and the gaps black), with the board's sound as Play has it (levels, fades, ducking,
 * off blocks silent); null when it can't play. Nothing is stored. */
export function animaticPlayable(
  d: Doc,
  takes: Takes,
  look?: PanelLook,
): { doc: Norm; facts: SeqTakes } | null {
  const fps = d.target.fps;
  const { doc, facts } = toSequence(d, takes, false);
  const v1: Record<string, unknown>[] = [];
  let t = 0;
  for (const c of animaticCuts(d)) {
    if (c.at > t) v1.push({ id: `gap${t}`, take_id: null, hold: (c.at - t) / fps });
    const take = panelTake(c.block, c.panel, takes, look);
    v1.push({ id: `${c.block.id}.${c.panel.id}`, take_id: take?.id ?? null, hold: c.length / fps });
    if (take) facts[take.id] = { kind: "image", duration_s: c.length / fps, has_audio: false };
    t = c.at + c.length;
  }
  doc.tracks[0] = { kind: "video" as const, clips: v1 };
  const n = normalize(doc as unknown as SeqDoc, facts as SeqTakes);
  return "document" in n ? { doc: n.document, facts: facts as SeqTakes } : null;
}
