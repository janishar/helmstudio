// Magic's board (plan 39 §45.6; contracts/README.md "Magic"): the document one board is (openapi.yaml MagicDoc), and
// the named ops that edit it (MagicOp). Pure: no React, no storage, no runtime imports (contracts/replay_magic.mjs runs
// it under node). Studio applies the same ops (studio_service/api/magic/ops.go); contracts/fixtures/magic/edits.json
// keeps the two the same. Times are frames at the board's fps (API 1.112: the canvas op rescales them on a new fps).

/** API 1.127: scene, a Script lane's (never run); script, that lane (one, the first) */
export type Kind = "frame" | "image" | "video" | "voice" | "music" | "sound" | "scene";
export type Role = "storyboard" | "shots" | "voice" | "music" | "sound" | "free" | "script";
export type TransitionKind = "cut" | "dissolve" | "fade" | "wipe" | "morph" | "crossfade";

/** API 1.112: how a take of another shape fills the canvas (absent: crop). */
export type Fit = "contain" | "crop" | "fit_width" | "fit_height";
/** API 1.113: the kinds a block's own fit and speed are for */
export const FIT_KINDS: readonly Kind[] = ["frame", "image", "video"];
export const SPEED_KINDS: readonly Kind[] = ["video", "voice", "music", "sound"];
export type Target = {
  width: number;
  height: number;
  fps: number;
  sample_rate: number;
  fit?: Fit;
  /** API 1.124: the board's Draft, then upscale (absent: off) */
  draft?: Draft;
};
/** API 1.124: Draft, then upscale: a video shot run with its short side `height`, then upscaled to the canvas. */
export type Draft = { height: 360 | 480 | 576; model: "3b" | "7b" };
/** A video block's own: `{off: true}` never drafts; absent: the board's. */
export type BlockDraft = Draft | { off: true };
export const DRAFT_HEIGHTS = [360, 480, 576] as const;
const draftWhy = (g: BlockDraft, block: boolean): string | null =>
  (
    "off" in g
      ? block && Object.keys(g).length === 1 && g.off === true
      : DRAFT_HEIGHTS.includes(g.height) &&
        ["3b", "7b"].includes(g.model) &&
        Object.keys(g).length === 2
  )
    ? null
    : `draft is {height: 360, 480 or 576, model: 3b or 7b}${block ? " or {off: true}" : ""}`;
/** API 1.124: block b's Draft, then upscale on board d (its own, else the board's), null when off or not a shot. */
export function draftOf(d: Doc, b: Block): Draft | null {
  const g = b.draft ?? d.target.draft;
  return b.kind !== "video" || !g || "off" in g ? null : g;
}
/** API 1.112: the canvas a block's shown take was made for, when it is not the board's now. */
export type MadeAt = { width: number; height: number; fps: number };
/** A lane; its place in `lanes` is its order. `kind`: the kind Add picks first (any kind goes on any lane). */
export type Lane = {
  id: string;
  name: string;
  role: Role;
  hidden?: boolean;
  /** API 1.115: the whole lane turned off (every block on it skipped as an off block is) */
  off?: boolean;
  kind?: Kind;
};
/** An @ pick inside a request: an asset (its picture, or from API 1.120 its voice), or another block's first frame,
 * last frame or take, or a dialogue's line `turn` (0-based) as its take (API 1.120). */
export type Ref =
  | { asset: string; part?: "voice" }
  | { block: string; part: "first" | "last" | "take" }
  | { block: string; part: "turn"; turn: number }
  | { block: string; part: "panel"; panel: string };
/** API 1.127 (plan 50, contracts/README.md "Magic: storyboard panels"): one beat of a frame: its length (frames),
 * what we see, what is said ("Mara: …"), the camera (empty: the same shot goes on; filled: a cut), its take per look. */
export type Panel = {
  id?: string;
  length: number;
  action?: string;
  line?: string;
  camera?: string;
  takes?: { film?: string; sketch?: string };
};
export type PanelLook = "film" | "sketch";
/** The standard generation request (API 1.81, contracts/README.md "Magic: the standard request"): the same shared
 * fields for every model of a kind; `model` is a workflow id from GET /magic/kinds; Advanced is the model's own params. */
export type MagicRequest = {
  kind: Kind;
  model?: string;
  /** a shot's first and last frame, a still's size, the seed and how many runs one Generate makes */
  first?: Ref;
  last?: Ref;
  width?: number;
  height?: number;
  seed?: number;
  count?: number;
  /** a saved voice when `voice` names no asset with one */
  voice_id?: string;
  prompt?: string;
  /** a voice block's line; a dialogue's turns (owner: Dialogue is a Voice block with turns) */
  line?: string;
  turns?: { speaker: string; text: string }[];
  /** a voice block's voice (an asset id) */
  voice?: string;
  /** API 1.127: a frame's panels and the set it shows (absent: film); a shot from a frame's set */
  panels?: Panel[];
  look?: PanelLook;
  panels_look?: PanelLook;
  /** a sound made from a shot's video (its shown take; API 1.85: the model's video workflow runs) */
  from?: string;
  /** a music block's lyrics (empty: an instrumental), key ("D minor", absent: Auto) and BPM (absent: Auto) (API 1.85) */
  lyrics?: string;
  key?: string;
  bpm?: number;
  /** the model of the shot made from a storyboard frame (API 1.83) */
  shot_model?: string;
  /** Run on: its runs go to this host only (absent: Auto), and a sound's Loop (its take repeats to fill the block);
   * neither is one of its inputs (API 1.89) */
  host?: string;
  loop?: boolean;
  /** API 1.127: false leaves the Look out of this block's runs, a Look is its own (the Look switch: Board · Own · Off;
   * absent: the board's, or its scene's own) */
  look_book?: boolean | LookBook;
  /** API 1.127 (contracts/README.md "Magic: script"): a scene's heading and screenplay lines; its refs, the breakdown */
  heading?: string;
  text?: string;
  refs?: Ref[];
  advanced?: Record<string, unknown>;
  /** API 1.138 (plan 60): a Code shot's style and what it takes (MagicCode); its model is the code workflow */
  code?: MagicCode;
};
/** API 1.138: a Code shot's request.code (openapi MagicCode): `<pack>/<name>`, option values, texts, @ picks into
 * the style's inputs, Stills first (absent: off). */
export type MagicCode = {
  style?: string;
  options?: Record<string, string | number | boolean>;
  texts?: Record<string, string | string[]>;
  inputs?: Record<string, Ref>;
  stills_first?: boolean;
};
/** The kinds that carry a level (gain_db, API 1.101). */
export const AUDIO_KINDS: readonly Kind[] = ["voice", "music", "sound"];
/** A level as the block's badge and menu say it: "−6 dB", "+3 dB" (a true minus sign). */
export const dbText = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)} dB`;
/** An effect badge; baked when sent. */
export type Effect = { name: string; params?: Record<string, number | string>; off?: boolean };
export type Block = {
  id: string;
  lane: string;
  at: number;
  length: number;
  kind: Kind;
  name: string;
  request: MagicRequest;
  /** take ids from its runs, oldest first */
  takes: string[];
  pinned?: string;
  note?: string;
  effects: Effect[];
  /** a shot made from a storyboard frame */
  from_frame?: string;
  /** an audio block's level in dB (API 1.101; -60..12, absent = 0), sent onto its Timeline clips */
  gain_db?: number;
  /** API 1.106, a voice, music or sound block: seconds its sound rises from / falls to silence (absent = 0) */
  fade_in?: number;
  fade_out?: number;
  /** API 1.113, a frame, image or video block: its own fit over the board's */
  fit?: Fit;
  /** API 1.113, a video or sound block: its take retimed to fill the block (slow or fast to fill) */
  speed?: "fill";
  /** API 1.115: a video block's own sound off; any block turned off (kept in place, skipped) */
  mute?: boolean;
  off?: boolean;
  /** API 1.124: a video block's own Draft, then upscale (absent: the board's) */
  draft?: BlockDraft;
  /** API 1.168, a slowed video block: its new frames by RIFE or GIMM-VFI (a fill version); absent = repeat */
  frames?: "rife" | "gimm" | "repeat";
};
/** API 1.106: Duck music under voice (a board without it: on at −12 dB). */
export type Ducking = { on: boolean; db?: number };
export const BOARD_DUCKING: Ducking = { on: true, db: -12 };
/** A voice or music block tied to a shot, or to a run of shots (music stretches with the run). */
export type Link = { block: string; to: string[] };
export type Transition = {
  id: string;
  between?: [string, string];
  start?: string;
  end?: string;
  kind: TransitionKind;
  length: number;
  /** a morph's own (API 1.82): its video request, the takes its runs made and the one it shows */
  request?: MagicRequest;
  takes?: string[];
  pinned?: string;
};
export type Asset = {
  id: string;
  /** API 1.127, plan 52: freeform draws its pictures from their own prompts, no sheet, no voice */
  kind: "character" | "prop" | "place" | "freeform";
  handle: string;
  name: string;
  sheet: string[];
  voice_id?: string;
  note?: string;
  imported_from?: string;
  /** names of sheet takes ("Front", "Side"), by take id */
  views?: Record<string, string>;
  /** API 1.128: the boxes of its next sheet (absent: its kind's default) */
  spec?: SheetSpec;
  /** API 1.128, studio's: each sheet take's spec as drawn (found boxes or layout_off), by take id */
  specs?: Record<string, SheetSpec>;
};
export type AssetKind = Asset["kind"];
export type Doc = {
  target: Target;
  lanes: Lane[];
  blocks: Block[];
  links: Link[];
  transitions: Transition[];
  assets: Asset[];
  notes: string[];
  /** API 1.106: absent = on at −12 dB */
  ducking?: Ducking;
  /** API 1.127: the board's Look (absent: none) */
  look_book?: LookBook;
};
/** API 1.127: one of a Look's colours. */
export type Colour = { hex: string; name: string };
/** API 1.127 (plan 51 phase 2): the board's Look: style words, up to 5 colours, up to 6 mood pictures; the key (absent:
 * the first) is the only picture sent to a model. */
export type LookBook = { words: string; palette: Colour[]; pictures: string[]; key?: string };
/** The Look's key picture: its key, else its first (null: none). */
export const lookKey = (l?: LookBook) => (l?.pictures.length ? (l.key ?? l.pictures[0]) : null);
/** Why `l` is not a Look (the look_book op's refusals, studio's checkLook), null when it is. */
export function lookWhy(l: LookBook): string | null {
  if (l.pictures.length > 6) return "A look book keeps at most 6 pictures.";
  if (l.palette.length > 5) return "A look book keeps at most 5 colours.";
  if ([...l.words].length > 400) return "A look's words are at most 400 characters.";
  if (l.key !== undefined && !l.pictures.includes(l.key)) return "Pick the key from its pictures.";
  if (l.pictures.some((t, i) => !UUID.test(t) || l.pictures.indexOf(t) !== i))
    return "A look's pictures are take ids, each once.";
  for (const c of l.palette) {
    if (!/^#[0-9a-f]{6}$/.test(c.hex)) return "A colour is #rrggbb.";
    const n = [...c.name.trim()].length;
    if (!n || n > 24) return "A colour's name is 1-24 characters.";
  }
  return null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A block's own Look (request.look_book a Look), undefined when it has none. */
export const ownLook = (b: Block): LookBook | undefined =>
  typeof b.request.look_book === "object" ? b.request.look_book : undefined;
/** request with its look_book set (undefined: the board's, the field left out). */
export function withLook(request: MagicRequest, v: MagicRequest["look_book"]): MagicRequest {
  const r = { ...request };
  if (v === undefined) delete r.look_book;
  else r.look_book = v;
  return r;
}
/** The Look block b's runs take (studio's LookFor): none with the switch off; its own; the own Look of the scene over
 * its start; else the board's. */
export function lookFor(d: Doc, b: Block): LookBook | undefined {
  const v = b.request.look_book;
  if (v === false) return undefined;
  if (typeof v === "object") return v;
  const scene = b.kind === "scene" ? undefined : sceneAt(d, b.at);
  return (scene && ownLook(scene)) || d.look_book;
}
/** The parts of block b's Look (lookFor) its run takes (studio's lookParts): words and colours on a frame's Film
 * panel, an image or a shot; the key too, except on a shot with a first or last frame of its own; none with it off. */
export function lookParts(d: Doc, b: Block) {
  const l = lookFor(d, b);
  const none = { words: false, palette: false, key: false };
  if (!l) return none;
  let key = true;
  if (b.kind === "frame") {
    if (b.request.look === "sketch") return none;
  } else if (b.kind === "video") key = !b.request.first && !b.request.last;
  else if (b.kind !== "image") return none;
  return { words: !!l.words.trim(), palette: l.palette.length > 0, key: key && !!lookKey(l) };
}

/** Insert pushes what is after the point along (and a move closes the gap it leaves); Overwrite covers it. */
export type Mode = "insert" | "overwrite";

export type Op =
  | { op: "add"; block: Omit<Block, "id"> & { id?: string }; mode: Mode }
  | { op: "move"; ids: string[]; dt: number; lane?: string; mode: Mode }
  | { op: "trim"; id: string; at?: number; length?: number }
  | { op: "delete"; ids: string[]; mode: Mode }
  | { op: "duplicate"; ids: string[] }
  | { op: "split"; id: string; at: number }
  | { op: "link"; block: string; to: string[] }
  | { op: "unlink"; block: string }
  | {
      op: "transition";
      between?: [string, string];
      start?: string;
      end?: string;
      kind: TransitionKind;
      length?: number;
      /** a morph's request (API 1.82; absent: kept) and its pin (null unpins) */
      request?: MagicRequest;
      pinned?: string | null;
    }
  | { op: "effect"; ids: string[]; effect: Effect }
  | { op: "effect_set"; id: string; index: number; effect: Effect | null }
  | {
      op: "block";
      id: string;
      /** pinned null unpins (an absent key is no change once sent as JSON) */
      set: Partial<Pick<Block, "name" | "note" | "request">> & {
        pinned?: string | null;
        gain_db?: number | null;
        /** API 1.106: 0 or null removes */
        fade_in?: number | null;
        fade_out?: number | null;
        /** API 1.113: null removes */
        fit?: Fit | null;
        speed?: "fill" | null;
        /** API 1.115: false or null turns them on */
        mute?: boolean | null;
        off?: boolean | null;
        /** API 1.124: null: the board's */
        draft?: BlockDraft | null;
        /** API 1.168: repeat or null: frames repeated */
        frames?: "rife" | "gimm" | "repeat" | null;
      };
    }
  /** API 1.115: Detach sound (the shot's own sound as a sound block tied to it) */
  | { op: "detach"; id: string; lane?: string; new_id?: string }
  /** API 1.106: Duck music (absent fields kept) */
  | { op: "ducking"; on?: boolean; db?: number }
  /** API 1.127: the board's Look, whole (null clears it) */
  | { op: "look_book"; set: LookBook | null }
  | { op: "lane_add"; lane: Omit<Lane, "id"> & { id?: string }; after?: string }
  | { op: "lane"; id: string; set: Partial<Omit<Lane, "id" | "off">> & { off?: boolean | null } }
  | { op: "lane_move"; id: string; by: -1 | 1 }
  | { op: "lane_delete"; id: string }
  | { op: "asset_delete"; id: string }
  | { op: "asset_add"; asset: Omit<Asset, "id" | "sheet"> & { id?: string; sheet?: string[] } }
  | {
      op: "asset";
      id: string;
      /** voice_id null takes it off */
      set: Partial<Pick<Asset, "kind" | "name" | "note" | "sheet" | "views">> & {
        voice_id?: string | null;
        /** API 1.128: the next sheet's boxes (null takes them off) */
        spec?: SheetSpec | null;
      };
    }
  /** a block's own picture (an upload, a Gallery take): added to its takes and pinned */
  | { op: "take_add"; id: string; take: string }
  /** API 1.112: the canvas (absent fields kept); a new fps rescales every frame so times in seconds stay */
  | {
      op: "canvas";
      width?: number;
      height?: number;
      fps?: number;
      fit?: Fit;
      draft?: Draft | null;
    };

export type Applied = { doc: Doc } | { error: string };

export const end = (b: Block) => b.at + b.length;
const clone = (d: Doc): Doc => structuredClone(d);
/** Every block, lane and transition id (one namespace). */
const ids = (d: Doc) => [
  ...d.blocks.map((b) => b.id),
  ...d.lanes.map((l) => l.id),
  ...d.transitions.map((t) => t.id),
];

/** A fresh id with this prefix, not used in the document nor in `taken` (blocks an op holds off the document). */
export function freshId(d: Doc, prefix: string, taken: string[] = []): string {
  const used = new Set([...ids(d), ...taken]);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** The lane's blocks in time. */
export const inLane = (d: Doc, lane: string) =>
  d.blocks.filter((b) => b.lane === lane).sort((a, b) => a.at - b.at);

/** Frames → "8 s", "6.5 s". */
export const secs = (frames: number, fps: number) => `${+(frames / fps).toFixed(1)} s`;

/** Frames → "0:10.5" (one decimal) or "0:24" (whole: `whole`). */
export function clock(frames: number, fps: number, whole = false): string {
  const s = Math.max(0, frames / fps);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${whole ? String(Math.floor(r)).padStart(2, "0") : r.toFixed(1).padStart(4, "0")}`;
}

// ------------------------------------------------------------------------------------------------ placing blocks

/** Removes `ids` from the document; Insert closes each gap on its lane. Returns, per lane, the map from an old time
 * to its time after the gaps closed (identity for Overwrite). */
function lift(d: Doc, ids: Set<string>, mode: Mode): Record<string, (t: number) => number> {
  const gone = d.blocks.filter((b) => ids.has(b.id));
  d.blocks = d.blocks.filter((b) => !ids.has(b.id));
  const maps: Record<string, (t: number) => number> = {};
  if (mode === "overwrite") return maps;
  for (const lane of new Set(gone.map((b) => b.lane))) {
    const holes = gone.filter((b) => b.lane === lane);
    // a time inside a hole goes to the hole's start; past the lane's last block, a drop point stays where it is (a
    // move into empty space after everything is not pulled back by the gap it leaves)
    const last = Math.max(0, ...d.blocks.filter((b) => b.lane === lane).map(end));
    const close = (t: number) =>
      t - holes.reduce((n, h) => n + (end(h) <= t ? h.length : h.at < t ? t - h.at : 0), 0);
    maps[lane] = (t) => (t > last ? t : close(t));
    for (const b of d.blocks) if (b.lane === lane) b.at = close(b.at);
  }
  return maps;
}

/** Makes room for [at, at + len) on `lane`: Insert pushes what starts there or later along (a block the point falls
 * inside moves the point to its end); Overwrite cuts the span out (covered blocks go, others are trimmed or split).
 * Returns where the group starts. */
function room(d: Doc, lane: string, at: number, len: number, mode: Mode, taken: string[]): number {
  const here = d.blocks.filter((b) => b.lane === lane);
  if (mode === "insert") {
    // ponytail: a point inside a block goes to its end; splitting it to insert there is the Overwrite tool's job
    const inside = here.find((b) => b.at < at && at < end(b));
    const start = inside ? end(inside) : at;
    for (const b of here) if (b.at >= start) b.at += len;
    return start;
  }
  const stop = at + len;
  for (const b of here) {
    if (b.at >= stop || end(b) <= at) continue;
    if (b.at >= at && end(b) <= stop) d.blocks = d.blocks.filter((x) => x !== b);
    else if (b.at < at && end(b) > stop) {
      // split: the part after the span is a new block with the same request and takes
      const rest = {
        ...structuredClone(b),
        id: freshId(d, "b", taken),
        at: stop,
        length: end(b) - stop,
      };
      b.length = at - b.at;
      d.blocks.push(rest);
    } else if (b.at < at) b.length = at - b.at;
    else {
      b.length = end(b) - stop;
      b.at = stop;
    }
  }
  return at;
}

/** Puts `group` (blocks already off the document) on `lane` from `at`, keeping their spacing. */
function place(d: Doc, group: Block[], lane: string, at: number, mode: Mode) {
  const lo = Math.min(...group.map((b) => b.at));
  const hi = Math.max(...group.map(end));
  const start = Math.max(0, at);
  const taken = group.map((b) => b.id);
  let s = start;
  if (mode === "insert") s = room(d, lane, start, hi - lo, mode, taken);
  else for (const b of group) room(d, lane, start + b.at - lo, b.length, mode, taken);
  for (const b of group) d.blocks.push({ ...b, lane, at: s + b.at - lo });
}

// ------------------------------------------------------------------------------------------------ ties and joins

/** Moves each tied block with its shot: by the shot's own move (a run of shots: the first one's), or fitted to the
 * run when it was fitted before. `before`: the blocks as they were; `moved`: blocks the op moved itself. */
function follow(d: Doc, before: Map<string, Block>, moved: Set<string>) {
  const now = new Map(d.blocks.map((b) => [b.id, b]));
  for (const l of d.links) {
    const b = now.get(l.block);
    if (!b || moved.has(b.id)) continue;
    const was = l.to.map((id) => before.get(id));
    const is = l.to.map((id) => now.get(id));
    if (was.some((x) => !x) || is.some((x) => !x)) continue;
    const span = (xs: (Block | undefined)[]) => [
      Math.min(...xs.map((x) => x!.at)),
      Math.max(...xs.map((x) => end(x!))),
    ];
    const [a0, e0] = span(was);
    const [a1, e1] = span(is);
    // its shots stayed put: leave it where the op put it (Insert on its own lane may have pushed it along)
    if (a0 === a1 && e0 === e1 && was.every((x, i) => x!.at === is[i]!.at)) continue;
    const old = before.get(b.id) ?? b;
    if (l.to.length > 1 && old.at === a0 && end(old) === e0) {
      b.at = a1;
      b.length = e1 - a1;
    } else b.at = old.at + (is[0]!.at - was[0]!.at);
  }
}

/** Drops what points at blocks or lanes that are gone, and joins that no longer touch; blocks in lane, time order. */
function tidy(d: Doc): Doc {
  const ids = new Set(d.blocks.map((b) => b.id));
  const lanes = new Set(d.lanes.map((l) => l.id));
  d.links = d.links.filter((l) => ids.has(l.block) && l.to.every((t) => ids.has(t)));
  const byId = new Map(d.blocks.map((b) => [b.id, b]));
  d.transitions = d.transitions.filter((t) => {
    if (t.between) {
      const [a, b] = t.between.map((x) => byId.get(x));
      return !!a && !!b && a.lane === b.lane && end(a) === b.at;
    }
    return lanes.has(t.start ?? t.end ?? "");
  });
  const order = new Map(d.lanes.map((l, i) => [l.id, i]));
  d.blocks.sort((a, b) => order.get(a.lane)! - order.get(b.lane)! || a.at - b.at);
  return d;
}

// ------------------------------------------------------------------------------------------------ the ops

/** Applies one op, all or nothing (as studio will): the new document, or why it can't. */
/** A morph's request, takes and pin (API 1.82): kept from `was` while it stays a morph, then the op's request and
 * pinned; another kind takes neither (studio_service/api/magic morphSet). */
function morphSet(
  t: Transition,
  was: Transition | undefined,
  op: { request?: MagicRequest; pinned?: string | null },
): string {
  if (t.kind !== "morph")
    return op.request !== undefined || op.pinned !== undefined ? "Only a morph has a request." : "";
  if (was?.kind === "morph") {
    if (was.request) t.request = was.request;
    if (was.takes?.length) t.takes = was.takes;
    if (was.pinned) t.pinned = was.pinned;
  }
  if (op.request !== undefined) {
    if (op.request?.kind !== "video") return "A morph's request is a video's.";
    t.request = op.request;
  }
  if (op.pinned !== undefined) {
    if (op.pinned !== null && !(t.takes ?? []).includes(op.pinned))
      return "That take isn't the morph's.";
    if (op.pinned === null) delete t.pinned;
    else t.pinned = op.pinned;
  }
  return "";
}

export function apply(doc: Doc, op: Op): Applied {
  const r = applyOp(doc, op);
  if ("doc" in r) normPanels(r.doc); // API 1.127: every frame's panels fill it (studio's NormPanels)
  return r;
}

function applyOp(doc: Doc, op: Op): Applied {
  const d = clone(doc);
  const before = new Map(doc.blocks.map((b) => [b.id, b]));
  const get = (id: string) => d.blocks.find((b) => b.id === id);
  const lane = (id: string) => d.lanes.find((l) => l.id === id);
  switch (op.op) {
    case "add": {
      if (!lane(op.block.lane)) return { error: "That lane is gone." };
      if (op.block.length < 1) return { error: "A block needs a length." };
      if (op.block.id && ids(d).includes(op.block.id)) return { error: "That id is taken." };
      const b = { ...structuredClone(op.block), id: op.block.id ?? freshId(d, "b") } as Block;
      for (const k of ["mute", "off"] as const) if (k in b && !b[k]) delete b[k]; // API 1.115: absent = on
      sceneRefs(d, b); // API 1.127: a frame under a scene starts with its refs
      place(d, [b], b.lane, b.at, op.mode);
      follow(d, before, new Set([b.id]));
      return { doc: tidy(d) };
    }
    case "move": {
      const group = op.ids.map(get).filter((b): b is Block => !!b);
      if (!group.length) return { error: "Nothing to move." };
      const from = new Set(group.map((b) => b.lane));
      if (op.lane && !lane(op.lane)) return { error: "That lane is gone." };
      if (op.lane && from.size > 1 && [...from].some((l) => l !== op.lane))
        return { error: "Move blocks from one lane at a time." };
      const copies = group.map((b) => structuredClone(b));
      const maps = lift(d, new Set(op.ids), op.mode);
      // per target lane, the group's blocks on it; a drop point counts in the lane as it looked while dragging
      for (const l of op.lane ? [op.lane] : [...from]) {
        const part = copies.filter((b) => op.lane || b.lane === l);
        const at = Math.max(0, Math.min(...part.map((b) => b.at)) + op.dt);
        place(d, part, l, (maps[l] ?? ((t: number) => t))(at), op.mode);
      }
      follow(d, before, new Set(op.ids));
      return { doc: tidy(d) };
    }
    case "trim": {
      const b = get(op.id);
      if (!b) return { error: "That block is gone." };
      const at = op.at ?? b.at;
      const length = op.length ?? end(b) - at;
      if (at < 0 || length < 1) return { error: "A block needs a length." };
      const others = d.blocks.filter((x) => x.lane === b.lane && x !== b);
      if (others.some((x) => x.at < at + length && end(x) > at))
        return { error: "It would cover the block next to it." };
      b.at = at;
      b.length = length;
      follow(d, before, new Set([b.id]));
      return { doc: tidy(d) };
    }
    case "delete": {
      if (!op.ids.some(get)) return { error: "Nothing to delete." };
      lift(d, new Set(op.ids), op.mode);
      follow(d, before, new Set());
      return { doc: tidy(d) };
    }
    case "duplicate": {
      const group = op.ids.map(get).filter((b): b is Block => !!b);
      if (!group.length) return { error: "Nothing to duplicate." };
      for (const l of new Set(group.map((b) => b.lane))) {
        const part = group.filter((b) => b.lane === l);
        const copies: Block[] = [];
        for (const b of part) {
          // fresh one by one: each copy's id is taken before the next is made
          const c = { ...structuredClone(b), id: freshId(d, "b"), name: `${b.name} copy` };
          delete c.pinned;
          d.blocks.push(c);
          copies.push(c);
        }
        d.blocks = d.blocks.filter((b) => !copies.includes(b));
        place(d, copies, l, Math.max(...part.map(end)), "insert");
      }
      follow(d, before, new Set());
      return { doc: tidy(d) };
    }
    case "split": {
      const b = get(op.id);
      if (!b || !(b.at < op.at && op.at < end(b))) return { error: "The playhead isn't on it." };
      const rest: Block = {
        ...structuredClone(b),
        id: freshId(d, "b"),
        at: op.at,
        length: end(b) - op.at,
      };
      b.length = op.at - b.at;
      d.blocks.push(rest);
      // the join after it now follows the second part
      for (const t of d.transitions)
        if (t.between?.[0] === b.id) t.between = [rest.id, t.between[1]];
      return { doc: tidy(d) };
    }
    case "link": {
      const b = get(op.block);
      if (!b || !op.to.length || op.to.some((t) => !get(t) || t === op.block))
        return { error: "Tie it to a shot." };
      d.links = [...d.links.filter((l) => l.block !== op.block), { block: op.block, to: op.to }];
      return { doc: tidy(d) };
    }
    case "unlink":
      d.links = d.links.filter((l) => l.block !== op.block);
      return { doc: d };
    case "transition": {
      if ([op.between, op.start, op.end].filter((x) => x !== undefined).length !== 1)
        return { error: "Pick a join." };
      const same = (t: Transition) =>
        op.between
          ? t.between?.join() === op.between.join()
          : op.start
            ? t.start === op.start
            : t.end === op.end;
      const was = d.transitions.find(same);
      d.transitions = d.transitions.filter((t) => !same(t));
      if (op.between) {
        const [a, b] = op.between.map(get);
        if (!a || !b || a.lane !== b.lane || end(a) !== b.at)
          return { error: "Those blocks don't meet." };
      }
      // API 1.106: a crossfade joins two music or sound blocks that meet
      if (
        op.kind === "crossfade" &&
        !op.between?.every((id) => ["music", "sound"].includes(get(id)!.kind))
      )
        return { error: "A crossfade joins two music or sound blocks." };
      // a cut between two blocks is no transition; at a lane's start or end, a cut is none either
      if (op.kind !== "cut") {
        const t: Transition = {
          id: was?.id ?? freshId(d, "t"),
          ...(op.between
            ? { between: op.between }
            : op.start
              ? { start: op.start }
              : { end: op.end }),
          kind: op.kind,
          length: op.length ?? was?.length ?? Math.round(DEFAULT_LENGTH[op.kind] * d.target.fps),
        };
        const why = morphSet(t, was, op);
        if (why) return { error: why };
        d.transitions.push(t);
      }
      return { doc: tidy(d) };
    }
    case "effect": {
      for (const id of op.ids) get(id)?.effects.push({ ...op.effect });
      return { doc: d };
    }
    case "effect_set": {
      const b = get(op.id);
      if (!b?.effects[op.index]) return { error: "That effect is gone." };
      if (op.effect) b.effects[op.index] = op.effect;
      else b.effects.splice(op.index, 1);
      return { doc: d };
    }
    case "block": {
      const b = get(op.id);
      if (!b) return { error: "That block is gone." };
      // API 1.113: the board rules' 422s, by the block's index
      const bi = d.blocks.indexOf(b);
      if (op.set.fit && !FIT_KINDS.includes(b.kind))
        return { error: `blocks[${bi}]: fit is for picture blocks` };
      if (op.set.speed && !SPEED_KINDS.includes(b.kind))
        return { error: `blocks[${bi}]: speed is for video and sound blocks` };
      if (op.set.mute && b.kind !== "video")
        return { error: `blocks[${bi}]: mute is for video blocks` };
      if (op.set.draft && b.kind !== "video")
        // API 1.124
        return { error: `blocks[${bi}]: draft is for video blocks` };
      if (op.set.frames && op.set.frames !== "repeat" && b.kind !== "video")
        return { error: `blocks[${bi}]: frames is for video blocks` }; // API 1.168
      const why = op.set.draft ? draftWhy(op.set.draft, true) : null;
      if (why) return { error: `blocks[${bi}]: ${why}` };
      Object.assign(b, structuredClone(op.set));
      for (const k of ["fit", "speed", "mute", "off", "draft", "frames"] as const)
        if (k in op.set && (!op.set[k] || op.set[k] === "repeat")) delete b[k];
      if ("pinned" in op.set && !op.set.pinned) delete b.pinned;
      if ("gain_db" in op.set && !op.set.gain_db) delete b.gain_db; // 0 or null: no level
      for (const k of ["fade_in", "fade_out"] as const) {
        if (!(k in op.set)) continue;
        if (op.set[k] && !AUDIO_KINDS.includes(b.kind))
          return { error: `${k} is for voice, music and sound blocks` };
        if (!op.set[k]) delete b[k]; // API 1.106: 0 or null removes
      }
      return { doc: d };
    }
    case "ducking": {
      const was = d.ducking ?? BOARD_DUCKING;
      d.ducking = { on: op.on ?? was.on, db: op.db ?? was.db ?? -12 };
      return { doc: d };
    }
    case "look_book": {
      if (op.set === null) {
        delete d.look_book;
        return { doc: d };
      }
      const l: LookBook = {
        words: op.set.words ?? "",
        palette: structuredClone(op.set.palette ?? []),
        pictures: [...(op.set.pictures ?? [])],
        ...(op.set.key !== undefined ? { key: op.set.key } : {}),
      };
      const why = lookWhy(l);
      if (why) return { error: why };
      d.look_book = l;
      return { doc: d };
    }
    case "lane_add": {
      if (op.lane.id && ids(d).includes(op.lane.id)) return { error: "That id is taken." };
      const l = { ...op.lane, id: op.lane.id ?? freshId(d, "l") } as Lane;
      if ("off" in l && !l.off) delete l.off; // API 1.115
      const i = op.after ? d.lanes.findIndex((x) => x.id === op.after) + 1 : d.lanes.length;
      d.lanes.splice(l.role === "script" ? 0 : i || d.lanes.length, 0, l); // API 1.127: the script lane is the first
      return { doc: d };
    }
    case "lane": {
      const l = lane(op.id);
      if (!l) return { error: "That lane is gone." };
      if (op.set.name !== undefined && !op.set.name.trim())
        return { error: "Give the lane a name." };
      Object.assign(l, op.set);
      if ("off" in op.set && !op.set.off) delete l.off; // API 1.115: false or null turns it on
      return { doc: d };
    }
    case "lane_move": {
      const i = d.lanes.findIndex((l) => l.id === op.id);
      const j = i + op.by;
      if (i < 0 || j < 0 || j >= d.lanes.length) return { error: "It can't go further." };
      [d.lanes[i], d.lanes[j]] = [d.lanes[j], d.lanes[i]];
      return { doc: tidy(d) };
    }
    case "lane_delete": {
      if (!lane(op.id)) return { error: "That lane is gone." };
      d.lanes = d.lanes.filter((l) => l.id !== op.id);
      d.blocks = d.blocks.filter((b) => b.lane !== op.id);
      return { doc: tidy(d) };
    }
    case "asset_delete": {
      const gone = d.assets.find((a) => a.id === op.id);
      d.assets = d.assets.filter((a) => a.id !== op.id);
      const picks = (r?: Ref) => !!r && "asset" in r && r.asset === op.id;
      // its @ picks go (refs, the first and last frame; a voice stays as it is); its mentions in the prompt become its name
      for (const b of d.blocks) {
        const q = b.request;
        if (q.refs) q.refs = q.refs.filter((r) => !picks(r));
        if (picks(q.first)) delete q.first;
        if (picks(q.last)) delete q.last;
        if (gone && q.prompt !== undefined)
          q.prompt = replaceMention(q.prompt, gone.handle, gone.name);
        // API 1.127: and in its panels' words
        if (gone && b.kind === "frame" && q.panels)
          for (const p of q.panels) {
            if (p.action !== undefined) p.action = replaceMention(p.action, gone.handle, gone.name);
            if (p.line !== undefined) p.line = replaceMention(p.line, gone.handle, gone.name);
          }
      }
      return { doc: d };
    }
    case "asset_add": {
      const n = op.asset;
      if (n.id && d.assets.some((a) => a.id === n.id)) return { error: "That id is taken." };
      if (!ASSET_KINDS.includes(n.kind)) return { error: KIND_ERROR };
      if (!n.name.trim()) return { error: "Give it a name." };
      if (!HANDLE.test(n.handle))
        return { error: "A handle starts with a letter: letters, digits, - or _." };
      if (d.assets.some((a) => a.handle.toLowerCase() === n.handle.toLowerCase()))
        return { error: "That handle is taken." };
      const a = structuredClone({ ...n, id: n.id ?? freshAssetId(d) }) as Asset;
      a.sheet = unique(a.sheet ?? []);
      keepViews(a);
      if (a.kind === "freeform" && a.voice_id) return { error: NO_VOICE };
      d.assets.push(a);
      return { doc: d };
    }
    case "asset": {
      const a = d.assets.find((x) => x.id === op.id);
      if (!a) return { error: "That asset is gone." };
      const s = structuredClone(op.set);
      if (s.kind !== undefined && !ASSET_KINDS.includes(s.kind)) return { error: KIND_ERROR };
      if (s.name !== undefined && !s.name.trim()) return { error: "Give it a name." };
      if (s.kind !== undefined) {
        // API 1.128: a spec is one kind's layout; its sheets read as the new kind's default
        if (s.kind !== a.kind) {
          delete a.spec;
          delete a.specs;
        }
        a.kind = s.kind;
      }
      if (s.name !== undefined) a.name = s.name;
      if (s.note !== undefined) a.note = s.note;
      if ("voice_id" in s) {
        if (s.voice_id) a.voice_id = s.voice_id;
        else delete a.voice_id;
      }
      if (s.sheet !== undefined) a.sheet = unique(s.sheet);
      if (s.views !== undefined) a.views = s.views;
      // API 1.128: snapped and checked as studio does; found and layout_off are studio's
      if ("spec" in s) {
        if (s.spec) {
          const spec = bare(s.spec);
          const why = normSpec(spec, a.kind);
          if (why) return { error: `spec: ${why}` };
          a.spec = spec;
        } else delete a.spec;
      }
      keepViews(a);
      if (a.kind === "freeform" && a.voice_id) return { error: NO_VOICE };
      return { doc: d };
    }
    case "take_add": {
      const b = get(op.id);
      if (!b) return { error: "That block is gone." };
      if (!b.takes.includes(op.take)) {
        if (b.takes.length >= 200) return { error: "A block keeps at most 200 takes." };
        b.takes.push(op.take);
      }
      b.pinned = op.take;
      return { doc: d };
    }
    case "canvas":
      return canvas(d, op);
    case "detach":
      return detach(d, op);
  }
}

/** API 1.115, Detach sound: the shot's own sound as a sound block at its place and length, on `lane` (free there) or
 * the first Sound lane free over it, else a new Sound lane at the end (never over another block), its shown take
 * pinned, its gain_db and speed, tied to it; the shot is muted and loses gain_db. Whether the take has sound is the
 * caller's to know (studio checks it). studio's api/magic opDetach, op for op. */
function detach(d: Doc, op: { id: string; lane?: string; new_id?: string }): Applied {
  const s = d.blocks.find((b) => b.id === op.id);
  if (!s) return { error: "That block is gone." };
  const take = s.pinned ?? s.takes[s.takes.length - 1];
  if (s.kind !== "video" || !take) return { error: `${s.name} has no sound to detach` };
  if (op.new_id && ids(d).includes(op.new_id)) return { error: "That id is taken." };
  const id = op.new_id ?? freshId(d, "b");
  const free = (l: Lane) =>
    !d.blocks.some((b) => b.lane === l.id && b.at < end(s) && end(b) > s.at);
  let lane: Lane | undefined;
  if (op.lane !== undefined) {
    lane = d.lanes.find((l) => l.id === op.lane);
    if (!lane) return { error: "That lane is gone." };
    if (!free(lane)) return { error: `${lane.name} is taken there` };
  } else lane = d.lanes.find((l) => l.role === "sound" && free(l));
  if (!lane) {
    lane = { id: freshId(d, "l", [id]), name: "Sound", role: "sound" };
    d.lanes.push(lane);
  }
  const b: Block = {
    id,
    lane: lane.id,
    at: s.at,
    length: s.length,
    kind: "sound",
    name: `Sound of ${s.name.split(" · ")[0]}`,
    request: { kind: "sound" },
    takes: [take],
    pinned: take,
    effects: [],
  };
  if (s.gain_db !== undefined) b.gain_db = s.gain_db;
  if (s.speed) b.speed = s.speed;
  d.blocks.push(b);
  d.links.push({ block: id, to: [s.id] });
  s.mute = true;
  delete s.gain_db;
  return { doc: tidy(d) };
}

// ------------------------------------------------------------------------------------------------ the canvas (API 1.112)

/** A side snapped to the nearest multiple of 8 (halves up), then held to 16-8192. */
export const snap8 = (v: number) => Math.min(8192, Math.max(16, Math.floor((v + 4) / 8) * 8));
/** Frames `x` at fps `from` as frames at fps `to`, half up in whole numbers (studio's R). */
export const rescale = (x: number, from: number, to: number) =>
  Math.floor((2 * x * to + from) / (2 * from));
export const FIT_WORDS: Record<Fit, string> = {
  contain: "fit",
  crop: "crop",
  fit_width: "fit width",
  fit_height: "fit height",
};
/** "848 × 480 · 24 fps" */
export const canvasText = (t: { width: number; height: number; fps: number }) =>
  `${t.width} × ${t.height} · ${t.fps} fps`;
/** The header's short canvas (RedesignMagicTimeline S1): "16:9 · 24" by the nearest common shape within 2 % (848 × 480
 * is 16:9), else "1000×700 · 24". */
export function canvasShort(t: { width: number; height: number; fps: number }): string {
  const r = t.width / t.height;
  const shape = (
    [
      [16, 9],
      [9, 16],
      [1, 1],
      [4, 3],
      [3, 4],
      [21, 9],
      [4, 5],
    ] as const
  ).find(([w, h]) => Math.abs(r / (w / h) - 1) < 0.02);
  return `${shape ? `${shape[0]}:${shape[1]}` : `${t.width}×${t.height}`} · ${+t.fps.toFixed(3)}`;
}
/** Whether two sizes have the same shape (nothing to fit). */
export const sameShape = (
  a: { width: number; height: number },
  b: { width: number; height: number },
) => a.width * b.height === b.width * a.height;
/** History's words for a canvas op on `was`: "Canvas 848 × 480 · 24 fps → 1080 × 1920 · 30 fps, crop", the fit
 * alone "Canvas fit: fit width". */
export function canvasSummary(was: Target, now: Target): string {
  const fit = FIT_WORDS[boardFit(now)];
  if (canvasText(was) === canvasText(now)) return `Canvas fit: ${fit}`;
  return `Canvas ${canvasText(was)} → ${canvasText(now)}, ${fit}`;
}
/** The grey badge on a block: only the parts that differ from the board's ("848 × 480 · 24 fps"); its title says
 * "Made at" (owner, 2026-11-29: "yes shorten the badge"). */
export function madeAtBadge(m: MadeAt, t: Target): string {
  const size = m.width !== t.width || m.height !== t.height ? `${m.width} × ${m.height}` : "";
  const fps = m.fps !== t.fps ? `${m.fps} fps` : "";
  return [size, fps].filter(Boolean).join(" · ") || canvasText(m);
}
/** The fix list's words: "made at 848 × 480 · 24 fps". */
export const madeAtText = (m: MadeAt, t: Target): string => `made at ${madeAtBadge(m, t)}`;
/** A take's size and length for the dialogs' model line: a video "832 × 512 · 4.0 s", an image its size, audio its
 * length (a still has no duration, audio no size). */
export function takeSizeText(t: {
  width?: number | null;
  height?: number | null;
  duration?: number | null;
}): string {
  return [
    t.width && t.height ? `${t.width} × ${t.height}` : "",
    t.duration ? `${t.duration.toFixed(1)} s` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
/** A board's fit: absent = crop (contracts/README.md "Magic: canvas"), as studio's Target.FitOf, so the player
 * shows what Send to Timeline makes. A screen that wants another look passes its own fit. */
export const boardFit = (t: { fit?: Fit | null }): Fit => t.fit ?? "crop";

/** How a picture of this size fills the canvas by the fit, as CSS object-fit (a take of unknown size: contain, cover
 * for crop). fit_width on a wider take and fit_height on a taller one show it whole; the others cover. */
export function objectFit(t: Target, w?: number | null, h?: number | null): "cover" | "contain" {
  const fit = boardFit(t);
  if (fit === "crop") return "cover";
  if (fit === "contain") return "contain";
  if (!w || !h) return "contain";
  const wider = w * t.height > t.width * h;
  return (fit === "fit_width") === wider ? "contain" : "cover";
}

/** Whether a canvas edit made on revision `rev` is still the board's latest at `now` (on its way: rev; stored: rev
 * + 1): the toast's Undo takes back only the canvas change itself (row 6's review). */
export const canvasLatest = (rev: number, now: number) => now === rev || now === rev + 1;

/** API 1.113: a fill block's rate, its shown take's seconds ÷ the block's (before the 0.25-4 hold); null without. */
export function rateOf(b: Block, take: TakeInfo | undefined, fps: number): number | null {
  if (b.speed !== "fill" || !take?.duration || b.length < 1) return null;
  return take.duration / (b.length / fps);
}
/** The rate it plays at: held to 0.25-4. */
export const playRate = (r: number) => Math.min(4, Math.max(0.25, r));
/** "×0.8", "×1.33": a rate as the mark says it. */
export const rateText = (r: number) => `${+r.toFixed(2)}×`;
/** The warning of a fill block outside 0.25-4: "Shot 2 needs 4.4× to fill; it plays at 4× and stops." */
export const speedWarning = (b: Block, r: number) =>
  r > 4 || r < 0.25
    ? `${b.name} needs ${+r.toFixed(1)}× to fill; it plays at ${r > 4 ? 4 : 0.25}× and stops.`
    : null;

function canvas(d: Doc, op: Extract<Op, { op: "canvas" }>): Applied {
  const t = d.target;
  const fps = op.fps ?? t.fps;
  if (!Number.isInteger(fps) || fps < 1 || fps > 120)
    return { error: "fps is a whole number from 1 to 120." };
  for (const v of [op.width, op.height])
    if (v !== undefined && (!Number.isFinite(v) || v < 1 || v > 8192))
      return { error: "width and height are 1 to 8192." };
  const why = op.draft ? draftWhy(op.draft, false) : null; // API 1.124
  if (why) return { error: why };
  if (fps !== t.fps) {
    const r = (x: number) => rescale(x, t.fps, fps);
    for (const b of d.blocks) {
      const at = r(b.at);
      const length = r(b.at + b.length) - at;
      if (length < 1) return { error: `${b.name} is too short for ${fps} fps.` };
      b.at = at;
      b.length = length;
    }
    for (const x of d.transitions) if (x.length > 0) x.length = Math.max(1, r(x.length));
  }
  d.target = {
    ...t,
    width: op.width !== undefined ? snap8(op.width) : t.width,
    height: op.height !== undefined ? snap8(op.height) : t.height,
    fps,
    ...(op.fit ? { fit: op.fit } : {}),
  };
  if (op.draft) d.target.draft = { ...op.draft };
  else if (op.draft === null) delete d.target.draft; // API 1.124: null turns it off
  return { doc: tidy(d) };
}

export const ASSET_KINDS: AssetKind[] = ["character", "prop", "place", "freeform"];
const KIND_ERROR = "kind must be character, prop, place or freeform";
/** plan 52: "no voice"; a talking creature is a character (studio's api/magic noVoice) */
const NO_VOICE = "A freeform asset has no voice.";
/** An asset's @ handle (LibraryItem.handle's rule, lib/mentions.ts HANDLE). */
export const HANDLE = /^[a-z](?:[a-z0-9_-]{0,38}[a-z0-9])?$/;
const unique = (ids: string[]) => [...new Set(ids)];
/** Drops the names of takes no longer on its sheet (none: no views). */
function keepViews(a: Asset) {
  if (a.views) for (const id of Object.keys(a.views)) if (!a.sheet.includes(id)) delete a.views[id];
  if (a.views && !Object.keys(a.views).length) delete a.views;
  if (a.specs) for (const id of Object.keys(a.specs)) if (!a.sheet.includes(id)) delete a.specs[id];
  if (a.specs && !Object.keys(a.specs).length) delete a.specs;
}
/** The first unused a<n> among the board's assets. */
export function freshAssetId(d: Doc): string {
  let n = 1;
  while (d.assets.some((a) => a.id === `a${n}`)) n++;
  return `a${n}`;
}
const WORD = /[A-Za-z0-9_]/;
/** The text with every mention of handle h (the Mentions grammar, lib/mentions.ts: `@@` is a literal @, an @ after a
 * word character is text, a token is the run of letters, digits, _ and - minus trailing - and _) written as `to`. */
export function replaceMention(text: string, h: string, to: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text.startsWith("@@", i)) {
      out += "@@";
      i += 2;
      continue;
    }
    if (text[i] === "@" && (i === 0 || !WORD.test(text[i - 1]))) {
      let j = i + 1;
      while (j < text.length && /[A-Za-z0-9_-]/.test(text[j])) j++;
      const tok = text.slice(i + 1, j).replace(/[-_]+$/, "");
      out += tok && /^[A-Za-z]/.test(tok) && tok.toLowerCase() === h.toLowerCase() ? to : `@${tok}`;
      i += 1 + tok.length;
      continue;
    }
    out += text[i];
    i++;
  }
  return out;
}

/** Seconds a new transition of each kind lasts. */
export const DEFAULT_LENGTH: Record<TransitionKind, number> = {
  cut: 0,
  dissolve: 0.5,
  fade: 1,
  wipe: 0.5,
  morph: 1,
  crossfade: 2,
};

// ------------------------------------------------------------------------------------------------ snapping

export type SnapKind = "edge" | "playhead" | "ruler";
/** Where a time snaps: the nearest block edge (blocks in `skip` aside), the playhead or a whole second on the ruler,
 * within `tol` frames; edges and the playhead win over the ruler. */
export function snap(
  d: Doc,
  t: number,
  tol: number,
  playhead: number,
  skip: Set<string> = new Set(),
): { t: number; kind: SnapKind } | null {
  const pts: { t: number; kind: SnapKind }[] = [{ t: playhead, kind: "playhead" }];
  for (const b of d.blocks)
    if (!skip.has(b.id)) pts.push({ t: b.at, kind: "edge" }, { t: end(b), kind: "edge" });
  let best: { t: number; kind: SnapKind } | null = null;
  for (const p of pts)
    if (Math.abs(p.t - t) <= tol && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  if (best) return best;
  const sec = Math.round(t / d.target.fps) * d.target.fps;
  return Math.abs(sec - t) <= tol / 2 ? { t: sec, kind: "ruler" } : null;
}

/** A dragged group's start snapped by either of its ends (the group is `len` long). */
export function snapGroup(
  d: Doc,
  at: number,
  len: number,
  tol: number,
  playhead: number,
  skip: Set<string>,
): { at: number; snapped: { t: number; kind: SnapKind } | null } {
  const a = snap(d, at, tol, playhead, skip);
  const b = snap(d, at + len, tol, playhead, skip);
  if (a && (!b || Math.abs(a.t - at) <= Math.abs(b.t - at - len))) return { at: a.t, snapped: a };
  if (b) return { at: b.t - len, snapped: b };
  return { at, snapped: null };
}

// ------------------------------------------------------------------------------------------------ what the board shows

/** A join on a lane: two blocks that meet (`between`), or the lane's start or end (its first or last block). */
export type Join = {
  key: string;
  at: number;
  lane: string;
  between?: [string, string];
  start?: string;
  end?: string;
  kind: TransitionKind;
  length: number;
};

/** The lane's joins with their transitions (a meeting without one is a cut); a start or end only when it has one. */
export function joins(d: Doc, laneId: string): Join[] {
  const bs = inLane(d, laneId);
  const out: Join[] = [];
  const find = (f: (t: Transition) => boolean) => d.transitions.find(f);
  const st = find((t) => t.start === laneId);
  if (st && bs.length)
    out.push({
      key: `s:${laneId}`,
      at: bs[0].at,
      lane: laneId,
      start: laneId,
      kind: st.kind,
      length: st.length,
    });
  for (let i = 0; i + 1 < bs.length; i++) {
    const [a, b] = [bs[i], bs[i + 1]];
    if (end(a) !== b.at) continue;
    const t = find((x) => x.between?.[0] === a.id && x.between?.[1] === b.id);
    out.push({
      key: `${a.id}>${b.id}`,
      at: b.at,
      lane: laneId,
      between: [a.id, b.id],
      kind: t?.kind ?? "cut",
      length: t?.length ?? 0,
    });
  }
  const en = find((t) => t.end === laneId);
  if (en && bs.length)
    out.push({
      key: `e:${laneId}`,
      at: end(bs.at(-1)!),
      lane: laneId,
      end: laneId,
      kind: en.kind,
      length: en.length,
    });
  return out;
}

/** A tied block that runs past its shot ("Line 1 runs 3 s past Shot 1"). */
export type Overrun = { block: string; shot: string; by: number };
export function overruns(d: Doc): Overrun[] {
  const byId = new Map(d.blocks.map((b) => [b.id, b]));
  const out: Overrun[] = [];
  for (const l of d.links) {
    const b = byId.get(l.block);
    const last = byId.get(l.to.at(-1)!);
    if (b && last && l.to.length === 1 && end(b) > end(last))
      out.push({ block: b.id, shot: last.id, by: end(b) - end(last) });
  }
  return out;
}

/** The board's length: its last block's end. */
export const duration = (d: Doc) => Math.max(0, ...d.blocks.map(end));

/** The blocks an asset is used in (its @ picks, a voice that is it). */
export const usedIn = (d: Doc, asset: string) => {
  const picks = (r?: Ref) => !!r && "asset" in r && r.asset === asset;
  return d.blocks.filter(
    (b) =>
      b.request.voice === asset ||
      !!b.request.turns?.some((t) => t.speaker === asset) || // a dialogue's speaker (API 1.89)
      picks(b.request.first) ||
      picks(b.request.last) ||
      (b.request.refs ?? []).some(picks) ||
      Object.values(b.request.code?.inputs ?? {}).some(picks), // API 1.138: a Code shot's input pick
  );
};

// ------------------------------------------------------------------------------------------------ takes and status

/** A take as the board needs it, read from studio (lib/magic-standard.ts takesOf). */
export type TakeInfo = {
  id: string;
  block: string;
  status: "running" | "done" | "failed";
  progress?: number;
  /** the block's inputs when its run started (studio keeps a hash on the run, §45.7) */
  inputs: string;
  error?: string;
  seed?: number;
  /** the picture (a CSS background): a fake take's gradients, a studio take's thumbnail */
  art?: string;
  /** a studio take's signed link and kind (the block dialog's stage) */
  url?: string;
  kind?: "image" | "video" | "audio";
  /** an audio take's class (API 1.85): music draws an album cover, sound and voice an orb */
  sound?: "music" | "sound" | "voice";
  /** API 1.89: its seconds, a song's sections, and the dialogue turn its run made it for */
  duration?: number;
  sections?: { label: string; start_s: number; end_s: number }[];
  turn?: number;
  /** API 1.127: the frame's panel its run drew (its id) and the look it drew in */
  panel?: string;
  look?: PanelLook;
  /** API 1.94: the model variant its run loaded, its title ("Turbo") */
  variant?: string;
  /** API 1.106: seconds its run went past its block for a crossfade */
  tail?: number;
  /** API 1.112: its own size (a picture's) and fps (a video's); Play fits and retimes it to the canvas */
  width?: number;
  height?: number;
  fps?: number;
  /** API 1.115: a video has sound (the shot's sound strip; Play plays it) */
  has_audio?: boolean;
  /** API 1.123: made by a revoice run of the shot (its `revoice_of`, or a revoice workflow): the Revoiced mark */
  revoiced?: boolean;
  /** API 1.124: made by an upscale run of the shot (its `upscale_of`): the Upscaled mark; or a Draft, then upscale
   * pair's draft (Compare takes names each) */
  upscaled?: boolean;
  draft?: boolean;
  /** API 1.124: an upscale's source take (its run's `upscale_of`) */
  of?: string;
};
export type Takes = Record<string, TakeInfo>;

/** The take a block shows: its pinned one, else its latest done one. */
export function shown(b: Block, takes: Takes): TakeInfo | undefined {
  if (b.request.turns) return turnTakes(b, takes).find(Boolean); // a dialogue shows its first line's
  if (b.kind === "frame" && b.request.panels?.length) {
    // API 1.127: a frame shows its first panel's take in its look
    const t = b.request.panels[0].takes?.[lookOf(b)];
    return t && takes[t]?.status === "done" ? takes[t] : undefined;
  }
  if (b.pinned && takes[b.pinned]?.status === "done") return takes[b.pinned];
  return [...b.takes]
    .reverse()
    .map((id) => takes[id])
    .find((t) => t?.status === "done");
}

/** What a block's take depends on: its request, the frame it was made from, the takes of blocks it @-picks. */
export function inputsOf(d: Doc, b: Block, takes: Takes): string {
  // Run on and Loop are not inputs (API 1.89)
  const request = { ...b.request };
  delete request.host;
  delete request.loop;
  const byId = new Map(d.blocks.map((x) => [x.id, x]));
  const take = (id?: string) => {
    const x = id ? byId.get(id) : undefined;
    return x ? (shown(x, takes)?.id ?? null) : null;
  };
  const asset = (id: string) => {
    const a = d.assets.find((x) => x.id === id);
    return a ? [a.sheet, a.voice_id ?? null] : null;
  };
  const pick = (r?: Ref) =>
    !r
      ? null
      : "asset" in r
        ? asset(r.asset)
        : r.part === "turn" // a dialogue's line: that line's take (API 1.120)
          ? (byId.has(r.block) && turnTakes(byId.get(r.block)!, takes)[r.turn]?.id) || null
          : r.part === "panel" // API 1.127: a frame's panel's Film take
            ? (byId.get(r.block)?.request.panels?.find((p) => p.id === r.panel)?.takes?.film ??
              null)
            : take(r.block);
  // API 1.138: a Code shot's input picks follow their takes too
  const picks = [...(b.request.refs ?? []), ...Object.values(b.request.code?.inputs ?? {})].map(
    pick,
  );
  // API 1.127: a shot made from a frame follows the frame's words, assets and panels in its set (studio's frameInputs)
  const frame = b.from_frame ? byId.get(b.from_frame) : undefined;
  const set = b.request.panels_look ?? "film";
  return JSON.stringify([
    request,
    picks,
    pick(b.request.first),
    pick(b.request.last),
    b.request.voice ? asset(b.request.voice) : null,
    frame
      ? [
          frame.request.prompt ?? null,
          (frame.request.refs ?? []).map((r) => ("asset" in r ? asset(r.asset) : null)),
          (frame.request.panels ?? []).map((p) => [
            p.length,
            p.action,
            p.line,
            p.camera,
            p.takes?.[set],
          ]),
        ]
      : null,
    // API 1.127: the parts of the Look its run takes (only then, as studio's hash)
    ...lookInputs(d, b),
  ]);
}

const lookInputs = (d: Doc, b: Block) => {
  const p = lookParts(d, b);
  const l = lookFor(d, b);
  if (!l || !(p.words || p.palette || p.key)) return [];
  return [
    {
      look: {
        ...(p.words ? { words: l.words } : {}),
        ...(p.palette ? { palette: l.palette } : {}),
        ...(p.key ? { key: lookKey(l) } : {}),
      },
    },
  ];
};

export type Status =
  | { s: "draft" }
  | { s: "running"; progress: number }
  | { s: "done" }
  | { s: "old" }
  | { s: "failed"; error: string };

// ------------------------------------------------------------------------------------------------ dialogue (API 1.89)

/** Turn i of a dialogue as the line block its run is made from: its text the line, its speaker the voice. */
export function turnBlock(b: Block, i: number): Block {
  const t = b.request.turns?.[i];
  const request: MagicRequest = { ...b.request, line: t?.text, voice: t?.speaker };
  delete request.turns;
  delete request.count;
  delete request.voice_id;
  return { ...b, request };
}

/** Each turn's take: the newest done take still on the block made from its inputs now (with the board `d`: a line
 * moved, or one before it removed, keeps its take; API 1.90), else its turn's newest (undefined: none yet). */
export function turnTakes(b: Block, takes: Takes, d?: Doc): (TakeInfo | undefined)[] {
  const done = [...b.takes]
    .reverse()
    .map((id) => takes[id])
    .filter((t): t is TakeInfo => t?.turn != null && t.status === "done");
  return (b.request.turns ?? []).map((_, i) => {
    const now = d ? inputsOf(d, turnBlock(b, i), takes) : undefined;
    return done.find((t) => now != null && t.inputs === now) ?? done.find((t) => t.turn === i);
  });
}

/** Each turn's status, as a line block's (its runs are the takes made for that turn). */
export function turnStatuses(d: Doc, b: Block, takes: Takes): Status[] {
  const shownOf = turnTakes(b, takes, d);
  return (b.request.turns ?? []).map((_, i) => {
    const mine = Object.values(takes).filter((t) => t.block === b.id && t.turn === i);
    const run = mine.findLast((t) => t.status === "running");
    if (run) return { s: "running", progress: run.progress ?? 0 };
    const t = shownOf[i];
    if (!t) {
      const last = mine.at(-1);
      return last?.status === "failed"
        ? { s: "failed", error: last.error ?? "failed" }
        : { s: "draft" };
    }
    return t.inputs === inputsOf(d, turnBlock(b, i), takes) ? { s: "done" } : { s: "old" };
  });
}

/** A dialogue's status from its turns': running when one is, failed when one failed with no take, draft when none has
 * a take, out of date when one is out of date or has no take yet, else done (studio's rule). */
function dialogueStatus(turns: Status[]): Status {
  return panelsStatus(turns, "Line");
}

/** A dialogue's or a frame's status from its parts' (turns, panels), each named "Line 2" or "Panel 2" in an error. */
function panelsStatus(turns: Status[], noun: string): Status {
  const running = turns.find((t) => t.s === "running");
  if (running) return running;
  const failed = turns.findIndex((t) => t.s === "failed");
  if (failed >= 0)
    return {
      s: "failed",
      error: `${noun} ${failed + 1}: ${(turns[failed] as { error: string }).error}`,
    };
  if (turns.every((t) => t.s === "draft")) return { s: "draft" };
  return turns.some((t) => t.s !== "done") ? { s: "old" } : { s: "done" };
}

/** A song's sections on its block, in seconds into it: its shown take's (API 1.89), else the lyrics' `[tags]` spread
 * over the block by their lines (`guess`). */
export function sectionsOf(
  b: Block,
  take: TakeInfo | undefined,
  seconds: number,
): { label: string; start_s: number; end_s: number; guess?: boolean }[] {
  if (take?.sections?.length) return take.sections;
  const parts: { label: string; lines: number }[] = [];
  for (const raw of (b.request.lyrics ?? "").split("\n")) {
    const line = raw.trim();
    const tag = /^\[([^\]]{1,40})\]$/.exec(line);
    if (tag) parts.push({ label: tag[1].trim(), lines: 0 });
    else if (line && parts.length) parts.at(-1)!.lines++;
  }
  // ponytail: by lines, not by sung time; the take's own sections (ACE-Step) replace the guess
  const total = parts.reduce((n, p) => n + Math.max(1, p.lines), 0);
  let at = 0;
  return parts.map((p) => {
    const start = at;
    at += (Math.max(1, p.lines) / total) * seconds;
    return { label: p.label, start_s: start, end_s: at, guess: true };
  });
}

/** API 1.106: the frames of the crossfade-kind join after a music or sound block (0: none). */
export function xfadeAfter(d: Doc, b: Block): number {
  if (b.kind !== "music" && b.kind !== "sound") return 0;
  const t = d.transitions.find((x) => x.between?.[0] === b.id && x.kind === "crossfade");
  return t?.length ?? 0;
}

/** API 1.106: whether a music or sound block's crossfade into the next dips (its shown take is shorter than the block
 * and the crossfade, one frame's slack), else blends; null without one. */
export function xfadeMode(d: Doc, b: Block, takes: Takes): "blend" | "dip" | null {
  const n = xfadeAfter(d, b);
  if (!n) return null;
  const t = shown(b, takes);
  const fps = d.target.fps;
  return t?.duration !== undefined && t.duration + 1 / fps >= (b.length + n) / fps
    ? "blend"
    : "dip";
}

/** Derived, never stored (§45.7): running when a run of it is going, failed when its last run failed and nothing is
 * done, draft with no take, out of date when its inputs changed after the take shown was made, else done; a
 * dialogue's from its turns' (API 1.89). */
export function statusOf(d: Doc, b: Block, takes: Takes): Status {
  if (b.request.turns) return dialogueStatus(turnStatuses(d, b, takes));
  if (b.kind === "frame" && b.request.panels?.length)
    return panelsStatus(panelStatuses(d, b, takes), "Panel");
  // a block's takes, then its runs that have none yet (in studio: running or failed, `run:<id>`)
  const ts = [
    ...b.takes.map((id) => takes[id]).filter(Boolean),
    ...Object.values(takes).filter((t) => t.block === b.id && !b.takes.includes(t.id)),
  ];
  const run = ts.findLast((t) => t.status === "running");
  if (run) return { s: "running", progress: run.progress ?? 0 };
  const t = shown(b, takes);
  if (!t) {
    const last = ts.at(-1);
    return last?.status === "failed"
      ? { s: "failed", error: last.error ?? "failed" }
      : { s: "draft" };
  }
  if (t.inputs !== inputsOf(d, b, takes)) return { s: "old" };
  // API 1.124 (Upscale frame 6C): an upscale whose draft is no longer the block's newest draft
  if (t.of && b.takes.slice(b.takes.indexOf(t.of) + 1).some((id) => takes[id]?.draft))
    return { s: "old" };
  // API 1.106: a take made with a crossfade's tail is out of date once the join needs more than it has
  if (t.tail && t.duration !== undefined) {
    const need = xfadeAfter(d, b);
    if (need && t.duration + 1 / d.target.fps < (b.length + need) / d.target.fps)
      return { s: "old" };
  }
  return { s: "done" };
}

// ------------------------------------------------------------------------------------------------ undo

/** The board's history in this browser: Undo and Redo step through documents. Studio writes (a run adding a take)
 * change every document in it instead, so undo never takes a take back (§45.12). */
export type History = { past: Doc[]; now: Doc; future: Doc[] };
export const MAX_UNDO = 100;
export const history = (now: Doc): History => ({ past: [], now, future: [] });
export const commit = (h: History, doc: Doc): History => ({
  past: [...h.past, h.now].slice(-MAX_UNDO),
  now: doc,
  future: [],
});
export const undo = (h: History): History =>
  h.past.length
    ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] }
    : h;
export const redo = (h: History): History =>
  h.future.length ? { past: [...h.past, h.now], now: h.future[0], future: h.future.slice(1) } : h;
export const everywhere = (h: History, f: (d: Doc) => Doc): History => ({
  past: h.past.map(f),
  now: f(h.now),
  future: h.future.map(f),
});

/** Seconds a run of each kind takes, a guess where studio's plan has none (≈ 1:50 a shot, 12 s a line, …). */
export const EST_S: Record<Kind, number> = {
  frame: 6,
  image: 6,
  video: 110,
  voice: 12,
  music: 40,
  sound: 25,
  scene: 0, // API 1.127: never runs
};

/** "≈ 1 min 50 s", "≈ 6 min", "≈ 12 s"; `short`: "≈ 1:50". */
export function estText(sec: number, short = false): string {
  const r = Math.round(sec);
  if (r < 60) return `≈ ${r} s`;
  const m = Math.floor(r / 60);
  const x = r % 60;
  if (short && m < 5) return x ? `≈ ${m}:${String(x).padStart(2, "0")}` : `≈ ${m} min`;
  return x && m < 5 ? `≈ ${m} min ${x} s` : `≈ ${Math.round(r / 60)} min`;
}

// ------------------------------------------------------------------------------------------------ panels (API 1.127)

/** A frame's shown look (absent: film). */
export const lookOf = (b: Block): PanelLook => (b.request.look === "sketch" ? "sketch" : "film");

/** How many panels a new frame of `length` frames gets: one per about 1.5 s, 1 to 6, never more than its frames. */
export function defaultPanels(length: number, fps: number): number {
  return Math.max(1, Math.min(Math.ceil(length / Math.max(fps, 1) / 1.5 - 1e-9), 6, length));
}

/** A panel as studio stores it: its known fields, empty words and takes left out (Go's omitempty). */
function cleanPanel(p: Panel): Panel {
  const out: Panel = { ...(p.id ? { id: p.id } : {}), length: p.length };
  for (const k of ["action", "line", "camera"] as const) if (p[k]) out[k] = p[k];
  const t = {
    ...(p.takes?.film ? { film: p.takes.film } : {}),
    ...(p.takes?.sketch ? { sketch: p.takes.sketch } : {}),
  };
  if (Object.keys(t).length) out.takes = t;
  return out;
}

/** Panels made to fill `length` frames: each at least 1, scaled when they don't add up (floor(l × L ÷ sum)), the
 * longest giving back what the floors took over, the remainder on the last; past `length` panels dropped. */
export function fitPanels(ps: Panel[], length: number): Panel[] {
  ps = ps.slice(0, length).map((p) => ({ ...p, length: Math.max(p.length, 1) }));
  const sum = ps.reduce((n, p) => n + p.length, 0);
  if (sum === length || !ps.length) return ps;
  let used = 0;
  for (const p of ps.slice(0, -1)) {
    p.length = Math.max(1, Math.floor((p.length * length) / sum));
    used += p.length;
  }
  while (used > length - 1) {
    let k = 0;
    for (let i = 0; i < ps.length - 1; i++) if (ps[i].length > ps[k].length) k = i;
    ps[k].length--;
    used--;
  }
  ps[ps.length - 1].length = length - used;
  return ps;
}

/** Every frame's panels after an edit (studio's NormPanels): a frame with none gets defaultPanels evenly (the
 * remainder on the last), a panel with no id the first unused p<n>, lengths that fill the frame. */
export function normPanels(d: Doc) {
  for (const b of d.blocks) {
    if (b.kind !== "frame") continue;
    const raw = b.request.panels;
    if (raw !== undefined && !Array.isArray(raw)) continue;
    let ps = (raw ?? []).map(cleanPanel);
    if (!ps.length) {
      const n = defaultPanels(b.length, d.target.fps);
      const each = Math.floor(b.length / n);
      ps = Array.from({ length: n }, (_, i) => ({
        length: i < n - 1 ? each : b.length - (n - 1) * each,
      }));
    }
    const taken = ps.map((p) => p.id).filter(Boolean) as string[];
    for (const p of ps)
      for (let k = 1; !p.id; k++)
        if (!taken.includes(`p${k}`)) {
          p.id = `p${k}`;
          taken.push(p.id);
        }
    b.request.panels = fitPanels(ps, b.length);
  }
}

/** Panel p of frame b in `look` as the image block its run is made from (studio's panelBlock): its inputs are the
 * frame's words and picks, the look and the panel's words; not its length (a retime keeps its picture). */
export function panelBlock(b: Block, p: Panel, look: PanelLook): Block {
  const request = { ...b.request, look } as MagicRequest & { panel?: unknown };
  delete request.panels;
  delete request.shot_model;
  delete request.count;
  request.panel = { action: p.action ?? "", camera: p.camera ?? "" };
  return { ...b, length: 1, request };
}

/** Each panel's start in its frame (frames). */
export function panelStarts(b: Block): number[] {
  let at = 0;
  return (b.request.panels ?? []).map((p) => {
    const s = at;
    at += p.length;
    return s;
  });
}

/** Each panel's status in `look` (absent: the frame's): its take is the one it picks; out of date when the run that
 * made it ran on other inputs; running or failed from its runs. */
export function panelStatuses(d: Doc, b: Block, takes: Takes, look = lookOf(b)): Status[] {
  return (b.request.panels ?? []).map((p) => {
    const mine = Object.values(takes).filter(
      (t) => t.block === b.id && t.panel === p.id && (t.look ?? "film") === look,
    );
    const run = mine.findLast((t) => t.status === "running");
    if (run) return { s: "running", progress: run.progress ?? 0 };
    const id = p.takes?.[look];
    const t = id ? takes[id] : undefined;
    if (!id || !t || t.status !== "done") {
      const last = mine.at(-1);
      return last?.status === "failed"
        ? { s: "failed", error: last.error ?? "failed" }
        : { s: "draft" };
    }
    return t.inputs === inputsOf(d, panelBlock(b, p, look), takes) ? { s: "done" } : { s: "old" };
  });
}

/** A model's length grid in frames (API 1.167.1, `MagicModel.frames`). */
export type FramesGrid = { fps: number; min: number; step: number; max: number | null };

/** A shot from a frame on Keyframes (LTX): the clip's seconds and each panel's time on it, as studio sends them
 * (alpha.16 rows 14, 15): `frames` block frames at `fps` on the model's grid (capped at its max); a clip shorter than
 * the frame scales every start by clip ÷ frame; each on the 0.1 s grid, at most the clip's last frame. */
export function keyframeTimes(lengths: number[], fps: number, frames: number, grid?: FramesGrid) {
  const f = Math.max(fps, 1);
  let at = 0;
  const starts = lengths.map((n) => ((at += n), (at - n) / f));
  const span = at / f;
  if (!grid) return { clip: frames / f, times: starts.map((s) => Math.floor(s * 10) / 10) };
  let n =
    grid.min + Math.round((Math.round((frames / f) * grid.fps) - grid.min) / grid.step) * grid.step;
  if (grid.max != null && n > grid.max)
    n = grid.min + Math.floor((grid.max - grid.min) / grid.step) * grid.step;
  n = Math.max(n, grid.min);
  const clip = n / grid.fps;
  const k = span > clip ? clip / span : 1;
  const end = Math.max(0, Math.floor(((n - 1) / grid.fps) * 10) / 10);
  return { clip, times: starts.map((s) => Math.min(Math.floor(s * k * 10) / 10, end)) };
}

/** A panel's picked take in `look` as the board draws it (done), else undefined. */
export function panelTake(
  b: Block,
  p: Panel,
  takes: Takes,
  look = lookOf(b),
): TakeInfo | undefined {
  const id = p.takes?.[look];
  return id && takes[id]?.status === "done" ? takes[id] : undefined;
}

const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

/** A dialog's open copy of a request moved onto the board's newer one (`was` what it last saw, `now` the board's):
 * a field the dialog left as it was takes the board's; a panel's takes too, so a run's take that lands while the
 * dialog is open is never saved over (owner, 2026-12-01: "did put on gallery but not in the panel new image"). */
export function rebaseRequest(
  mine: MagicRequest,
  was: MagicRequest,
  now: MagicRequest,
): MagicRequest {
  if (was === now || same(was, now)) return mine;
  const out = { ...mine } as Record<string, unknown>;
  const m = mine as Record<string, unknown>;
  const w = was as Record<string, unknown>;
  const n = now as Record<string, unknown>;
  for (const k of new Set([...Object.keys(m), ...Object.keys(n)])) {
    if (!same(m[k], w[k])) continue;
    if (n[k] === undefined) delete out[k];
    else out[k] = n[k];
  }
  // panels the dialog changed keep its edits, with the board's takes unless the dialog picked one itself
  if (!same(m.panels, w.panels) && mine.panels) {
    out.panels = mine.panels.map((p) => {
      const old = was.panels?.find((x) => x.id === p.id);
      const cur = now.panels?.find((x) => x.id === p.id);
      if (!cur || !same(p.takes, old?.takes)) return p;
      const q = { ...p, takes: cur.takes };
      if (!cur.takes) delete q.takes;
      return q;
    });
  }
  return out as MagicRequest;
}

// ------------------------------------------------------------------ the script (API 1.127, plan 51 phase 4)

/** The scene on d's Script lane over frame `at` (studio's SceneAt). */
export const sceneAt = (d: Doc, at: number) =>
  d.blocks.find((b) => b.kind === "scene" && b.at <= at && at < end(b));

/** A new frame with no refs starts with the refs of the scene its start is under (studio's sceneRefs). */
function sceneRefs(d: Doc, b: Block) {
  if (b.kind !== "frame" || b.request.refs?.length) return;
  const refs = sceneAt(d, b.at)?.request.refs;
  if (refs?.length) b.request.refs = structuredClone(refs);
}

// ------------------------------------------------------------ sheet specs (API 1.128, plan 57; "Magic: sheets")

/** A sheet's layout: a character's tall, wide, flying, serpent or tiny; a prop's prop; a place's place. */
export type Layout = "tall" | "wide" | "flying" | "serpent" | "tiny" | "prop" | "place";
/** One box of a sheet (MagicSheetBox): x, y, w, h fractions of the picture. */
export type SheetBox = {
  name: string;
  tags: string[];
  pose: string;
  scene?: string;
  x: number;
  y: number;
  w: number;
  h: number;
};
/** A sheet's spec (MagicSheetSpec): boxes in rows of simple fractions; found and layout_off are studio's. */
export type SheetSpec = {
  layout: Layout;
  boxes: SheetBox[];
  found?: { x: number; y: number; w: number; h: number }[];
  layout_off?: boolean;
  /** API 1.163, studio's: the detail a drawn sheet was drawn with */
  detail?: string;
};

/** The widths and heights a box may take, smallest first, and how the editor says them. */
export const FRACTIONS = [0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];

/** The layouts a spec starts from, by kind (characters pick one). */
export const LAYOUTS: Partial<Record<AssetKind, Layout[]>> = {
  character: ["tall", "wide", "flying", "serpent", "tiny"],
  prop: ["prop"],
  place: ["place"],
};

const snapFraction = (f: number): [number, boolean] => {
  const x = FRACTIONS.find((v) => Math.abs(f - v) <= 0.02);
  return x === undefined ? [f, false] : [x, true];
};
const TAG = /^[a-z][a-z0-9 -]{0,23}$/;

/** A spec's boxes by row, top to bottom (indexes into boxes). */
export function rows(s: SheetSpec): number[][] {
  const out: number[][] = [];
  s.boxes.forEach((b, i) => {
    const last = out.at(-1);
    if (last && Math.abs(s.boxes[last[0]].y - b.y) < 0.01) last.push(i);
    else out.push([i]);
  });
  return out;
}

/** s snapped and checked in place (studio's NormSpec): "" or why not. */
export function normSpec(s: SheetSpec, kind: AssetKind): string {
  const layouts = LAYOUTS[kind] ?? [];
  if (!layouts.includes(s.layout))
    return layouts.length
      ? `layout must be one of ${layouts.join(", ")} for a ${kind}`
      : "only a character, prop or place has a sheet";
  if (s.boxes.length < 1 || s.boxes.length > 12) return "a sheet has 1-12 boxes";
  const names = new Set<string>();
  let mains = 0,
    faces = 0;
  for (const [i, b] of s.boxes.entries()) {
    const where = `boxes[${i}]`;
    b.name = b.name.trim();
    b.tags ??= [];
    const [w, okW] = snapFraction(b.w);
    const [h, okH] = snapFraction(b.h);
    b.w = w;
    b.h = h;
    const len = (t: string) => [...t].length;
    if (!b.name || len(b.name) > 40 || names.has(b.name.toLowerCase()))
      return `${where}: names are 1-40 characters, each once`;
    if (len(b.pose) > 300) return `${where}: pose is at most 300 characters`;
    if (b.scene != null && (!b.scene.trim() || len(b.scene) > 40))
      return `${where}: scene is 1-40 characters`;
    if (b.tags.length > 8) return `${where}: at most 8 tags`;
    if (!okW || !okH)
      return `${where}: w and h are a quarter, a third, a half, two thirds, three quarters or the whole`;
    if (b.x < -0.01 || b.y < -0.01 || b.x > 1 || b.y > 1) return `${where}: x and y are 0-1`;
    names.add(b.name.toLowerCase());
    if (b.tags.some((t, j) => !TAG.test(t) || b.tags.indexOf(t) !== j))
      return `${where}: tags are lower-case words of 1-24 characters, each once`;
    if (b.tags.includes("main")) mains++;
    if (b.tags.includes("face")) faces++;
  }
  if (mains > 1 || faces > 1) return "one box at most is tagged main, one face";
  s.boxes.sort((a, b) => (Math.abs(a.y - b.y) >= 0.01 ? a.y - b.y : a.x - b.x));
  let y = 0;
  for (const [r, row] of rows(s).entries()) {
    const h = s.boxes[row[0]].h;
    let x = 0;
    for (const i of row) {
      const b = s.boxes[i];
      if (b.h !== h) return `row ${r + 1}: its boxes are one height`;
      [b.x, b.y] = [x, y];
      x += b.w;
    }
    if (Math.abs(x - 1) > 0.001) return `row ${r + 1}: its boxes fill the width`;
    y += h;
  }
  if (Math.abs(y - 1) > 0.001) return "the rows fill the height";
  if (s.found?.length && s.found.length !== s.boxes.length) return "found is one box per box";
  return "";
}

/** The spec to store: no found boxes, no layout_off (studio's, on a drawn sheet). */
export const bare = (s: SheetSpec): SheetSpec => ({
  layout: s.layout,
  boxes: s.boxes.map((b) => ({ ...b })),
});
