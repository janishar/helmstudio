// Magic's right-click menus (MagicBoard frame 10), in the shared menu (components/context-menu.tsx): a block of each
// kind, several blocks, a lane header, the empty lane at a time, an asset, a join, a tie mark, an effect badge, a
// snapshot. Pure builders over the board's actions, so tests can read the items. What phase B can't do yet is greyed
// with the reason (plan 39 §45.11: the block and asset dialogs and Import come later, Music and Sound with plan 38).
import { askName } from "@/components/name-dialog";
import {
  ArrowDown,
  AlignStartVertical,
  ArrowDownUp,
  ArrowUp,
  AtSign,
  Download,
  KeyRound,
  Palette,
  AudioLines,
  Blend,
  Brush,
  Check,
  Square,
  Clapperboard,
  ClipboardPaste,
  Columns2,
  Copy,
  Cpu,
  Eye,
  FileText,
  EyeOff,
  FastForward,
  Film,
  FileUp,
  GitCompare,
  ImagePlus,
  ImageUp,
  Images,
  Link2,
  ListPlus,
  LocateFixed,
  Maximize2,
  Mic,
  MoveHorizontal,
  PencilLine,
  Pencil,
  Wrench,
  Code2,
  Pin,
  PinOff,
  Play,
  Plus,
  Power,
  RefreshCw,
  Repeat,
  RotateCcw,
  Scissors,
  Shapes,
  Timer,
  Trash2,
  Unlink,
  Undo2,
  VolumeX,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Item, MenuItem } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { audioDownloadItem } from "@/lib/audio-download";
import { removeBox, type SheetSpec } from "@/lib/magic-sheet";
import { key, levelItem, menuGroups, mod } from "@/components/context-menu";
import {
  CrossfadeIcon,
  CutIcon,
  DissolveIcon,
  FadeIcon,
  FadeInIcon,
  FadeOutIcon,
  KIND_ICON,
  MorphIcon,
  NoFadeIcon,
  WipeIcon,
} from "@/components/magic/icons";
import {
  DEFAULT_LENGTH,
  clock,
  end,
  freshId,
  inLane,
  secs,
  shown,
  lookOf,
  ownLook,
  withLook,
  rateOf,
  FIT_KINDS,
  SPEED_KINDS,
  usedIn,
  type Asset,
  type Block,
  type Doc,
  type Effect,
  type Join,
  type Kind,
  type Lane,
  type Link,
  type LookBook,
  type MadeAt,
  type Mode,
  type Op,
  type PanelLook,
  type Takes,
  type TransitionKind,
  EST_S,
  estText,
  panelTake,
  statusOf,
} from "@/lib/magic";
import { isSheet, sheetTake, viewName } from "@/lib/magic-assets";
import { makeFrameOps, scenesOf, stages, type Stage } from "@/lib/magic-script";
import { modelOf, type BlockRun, type Kinds } from "@/lib/magic-standard";
import { codeRunOf, isCodeBlock, keptRunOf } from "@/lib/magic-code";
import { durText, fixGuess, tokensText, styleId } from "@/lib/code";
import { quickPicks } from "@/lib/style-picker";
import { referencesItem, asReferenceItem, voiceReferenceItem } from "@/components/magic/references";
import { FADE_MAX, FADE_PICKS } from "@/lib/timeline";
import { fitRow, speedRow } from "@/components/fit";
import { RevoiceIcon } from "@/components/gallery/revoice";
import { shotRevoiceOff } from "@/lib/revoice";
import { UpscaleIcon } from "@/components/gallery/upscale";
import { shotUpscaleOff } from "@/lib/upscale";
import { downloadCode, starItem, takeActions } from "@/components/take/dialogs";
import {
  backTo,
  blockOff,
  detachedOf,
  detachOps,
  hasSound,
  isMuted,
  isOff,
  laneOff,
  laneOffOp,
  muteOp,
  offOps,
  onOnly,
  putBackOps,
} from "@/lib/magic-off";

const RUNS_OFF = "Runs come with the standard request";

export const SOON = {
  dialog: "Comes with the block dialog",
  compare: "Comes with saved boards",
  /** absent: no Gallery */
  gallery: "The Gallery is in studio",
};
/** The effects a block can take as badges (MagicBoard frame 4c). */
export const EFFECTS: Effect[] = [
  { name: "Grade · warm", params: { temperature: 12, contrast: 4 } },
  { name: "Slow · 0.5×", params: { rate: 0.5 } },
  { name: "Stabilize" },
];
export const LENGTHS = [0.5, 1, 2];
const LOOKS: [PanelLook, string][] = [
  ["film", "Film"],
  ["sketch", "Sketch"],
];

/** Make views' model, size and the model's own params for the batch (API 1.98). */
export type ViewsMore = Omit<S<"MagicViewsCreate">, "revision" | "views">;

/** What the menus act through: the board's own actions. */
export type Act = {
  doc: Doc;
  takes: Takes;
  mode: Mode;
  playhead: number;
  sel: string[];
  edit: (op: Op | Op[]) => unknown;
  run: (ids: string[]) => void;
  /** stops these blocks' runs still going (absent: nothing can stop them) */
  stop?: (ids: string[]) => void;
  /** API 1.112: the canvas a block's shown take was made for, when it is not the board's */
  madeAt?: (id: string) => MadeAt | undefined;
  /** API 1.124: the running step of a block's Draft, then upscale pair (studio's status) */
  step?: (id: string) => "draft" | "upscale" | undefined;
  /** API 1.168: a video shot's Slow-mo › (absent: none), each shot's fill versions and own run */
  slowmo?: (b: Block) => MenuItem | null;
  fills?: Record<string, S<"SlowmoFill">[]>;
  /** a morph opened (its dialog, API 1.82) */
  openMorph?: (id: string) => void;
  /** why runs can't go yet; estimates hide with it */
  runOff?: string;
  /** run a block once an edit just made has put it on the board (absent: run it now) */
  runWhenAdded?: (id: string) => void;
  /** API 1.85: the models studio serves a kind (`video`: one takes a shot's video), and a model's name by its id */
  models?: (k: Kind) => { id: string; name: string; video: boolean }[];
  modelName?: (k: Kind, id?: string) => string | undefined;
  /** plan 70: a block's model the caller turned off (its title), and Turn on for it */
  offModel?: (id?: string) => { model: string; title: string } | undefined;
  turnOn?: (model: string) => void;
  /** a block's estimate as a menu shows it ("≈ 1:50"); absent: the kind's guess */
  estimate?: (id: string) => string | undefined;
  select: (ids: string[]) => void;
  /** select it and open it (the block dialog, frame 3) */
  open: (id: string) => void;
  /** the Add dialog at a lane and time, a kind picked */
  add: (lane: string, at: number, kind?: Kind) => void;
  play: (from: number) => void;
  seek: (f: number) => void;
  rename: (lane: string) => void;
  used: (asset: string | null) => void;
  paste: ((lane: string, at: number) => void) | null;
  copyText: (s: string) => void;
  /** API 1.131: a failed audio download's reason (the board's error line) */
  fail?: (s: string) => void;
  /** phase E (absent: greyed with why): an asset opened (the asset dialog, frame 6), "new" makes one */
  openAsset?: (id: string) => void;
  /** Import from Gallery as a copy: into an asset, or (none) as a new one */
  importTo?: (asset?: string) => void;
  /** Generate from board: the shot under a frame, made from it, run (after `before`, the frame's own changes) */
  fromBoard?: (frame: string, before?: Op[]) => void;
  /** API 1.127: the Animatic (the Storyboard lane played in time with the board's sound), from a frame */
  animatic?: (from?: string) => void;
  /** API 1.127: draw a frame's panels (none named: those with no current take in the look; look absent: its own) */
  draw?: (frame: string, panels?: string[], look?: PanelLook) => void;
  /** plan 54: What went in on a block or one of a frame's panels: its take's Made with, or with none what it would send */
  whatWentIn?: (block: string, panel?: string) => void;
  /** API 1.127: the frame dialog opened on one of its panels */
  openPanel?: (frame: string, panel: string) => void;
  /** Gallery takes picked (null: none): of a kind (null: images and video), up to max */
  gallery?:
    | ((o: {
        kind: "image" | "video" | "audio" | null;
        max: number;
        title: string;
        onPick: (takes: { id: string; kind: string; duration?: number; title?: string }[]) => void;
      }) => void)
    | null;
  /** Make views of an asset (null while runs can't go), on an image model (absent: the kind's first) */
  views?: ((asset: string, views: string[], more?: ViewsMore) => void) | null;
  /** the board's id (Make views remembers its size, variant and precision per board) */
  board?: string;
  /** Compare takes of a block (API 1.89: its dialog's Compare) */
  compare?: (id: string) => void;
  /** API 1.116: studio's kinds (which models take references, their limits) */
  kinds?: Kinds | null;
  /** plan 46 phase 4: the header's and the board tools' buttons as items (the Assistant's `toolbar`) */
  toolbar?: () => MenuItem[];
  /** plan 46: the board name's menu (New, Sample, Rename, Delete board) and Rename's save */
  boards?: () => {
    menu: () => { title: string; items: Item[] };
    /** "" once saved, else the refusal */
    rename: (name: string) => Promise<string>;
  } | null;
  /** API 1.115: Detach sound on these shots, its toast after (absent: the edit alone) */
  detach?: (ids: string[]) => void;
  /** API 1.123: Sound › Revoice… opens the Revoice dialog on the shot's shown take (absent: greyed) */
  revoice?: (id: string) => void;
  /** the revoice workflows studio answers (null while unknown) */
  revoiceFlows?: string[] | null;
  /** API 1.127 (plan 51 phase 4): Break down asks the Assistant about a scene; Import script opens its dialog (absent:
   * greyed) */
  breakDown?: (scene: string) => void;
  importScript?: () => void;
  /** API 1.127: the Look panel opened ("import": Import from Looks; absent: greyed) */
  look?: (part?: "import", block?: string) => void;
  /** API 1.124: Upscale… opens the Upscale dialog on the shot's shown take (absent: greyed) */
  upscale?: (id: string) => void;
  /** the upscale workflows studio answers (null while unknown) */
  upscaleFlows?: string[] | null;
  /** API 1.138 (plan 60): the board's runs (a Code shot's held run: its step, stills, tokens) */
  runs?: BlockRun[];
  /** API 1.138: a Code shot out of date by its options, texts, length or canvas alone (Run re-renders, 0 tokens) */
  rerender?: (id: string) => boolean;
  /** API 1.138: why a block can't run (studio's plan: `No render runner`, `Pick a style`, `Under 2 s`) */
  reasonOf?: (id: string) => string | undefined;
  /** API 1.138: a Code shot's cost as a menu shows it ("≈ 3 min · 90k") */
  codeCost?: (id: string) => S<"RunPlanCode"> | undefined;
  /** API 1.138: the code styles that are on (Style ›), null while unknown */
  codeStyles?: S<"CodeStyleList"> | null;
  /** API 1.138: Render a Code shot waiting at its stills (POST …/runs/{run_id}/code) */
  codeRender?: (run: string) => void;
  /** API 1.138: Change… a Code shot's take (its shown one: absent take), or re-render it (`rerender`) */
  codeChange?: (block: string, take?: string, rerender?: boolean) => void;
  /** plan 62 MD1: a stage's page in the side panel */
  stage?: (id: Stage["id"]) => void;
};

const icon = (C: (p: { className?: string }) => React.ReactNode) => C as unknown as LucideIcon;
const kindIcon = (k: Kind) => KIND_ICON[k];
const blockById = (d: Doc, id: string) => d.blocks.find((b) => b.id === id);
const laneOf = (d: Doc, id: string) => d.lanes.find((l) => l.id === id);
/** a block's run estimate, as the menu shows it ("≈ 1:50", "≈ 12 s") */
const est = (k: Kind) => estText(EST_S[k], true);
/** a run item, off with the board's reason while runs can't go (its estimate hidden) */
const gate = (a: Act, it: MenuItem): MenuItem =>
  a.runOff ? { ...it, meta: undefined, off: it.off ?? a.runOff } : it;
/** the shots on the board (its Shots lanes), in time */
const shotsOf = (d: Doc) =>
  d.lanes.filter((l) => l.role === "shots").flatMap((l) => inLane(d, l.id));
const linkOf = (d: Doc, id: string) => d.links.find((l) => l.block === id);

/** A greyed row with its reason on the right (never on hover only). */
const why = (it: MenuItem, reason: string): MenuItem => ({
  ...it,
  onPick: undefined,
  off: reason,
  meta: reason,
});

/** API 1.115: Turn off / Turn on (⇧E) these blocks: Turn on when every one is off. */
export function offItem(a: Act, ids: string[]): MenuItem {
  const bs = a.doc.blocks.filter((b) => ids.includes(b.id));
  return {
    id: "block.turn_off",
    label: bs.length && bs.every(blockOff) ? "Turn on" : "Turn off",
    icon: Power,
    keys: "⇧E",
    onPick: () => a.edit(offOps(a.doc, ids)),
  };
}

const detach = (a: Act, bs: Block[]) =>
  a.detach ? a.detach(bs.map((b) => b.id)) : a.edit(detachOps(a.doc, bs));

/** API 1.115 (SoundAndDisable frame 6): a shot's own sound: Mute, the level, Detach sound; API 1.123 (Revoice frame
 * 4c, 4d) Revoice…. */
export function soundItems(a: Act, b: Block): Item[] {
  const db = b.gain_db ?? 0;
  const rvOff = a.revoice
    ? shotRevoiceOff(
        {
          sound: hasSound(b, a.takes),
          off: isOff(a.doc, b),
          detached: isMuted(b) && !!detachedOf(a.doc, b, a.takes),
        },
        a.revoiceFlows ?? null,
      )
    : SOON.gallery;
  return [
    {
      id: "sound.mute",
      label: "Mute sound",
      icon: VolumeX,
      checked: isMuted(b),
      onPick: () => a.edit(muteOp(b)),
    },
    levelItem("sound.level", db, (v) =>
      a.edit({ op: "block", id: b.id, set: { gain_db: v || null } }),
    ),
    "-",
    { id: "sound.detach", label: "Detach sound", icon: AudioLines, onPick: () => detach(a, [b]) },
    rvOff
      ? why({ id: "sound.revoice", label: "Revoice…", icon: icon(RevoiceIcon) }, rvOff)
      : {
          id: "sound.revoice",
          label: "Revoice…",
          icon: icon(RevoiceIcon),
          onPick: () => a.revoice!(b.id),
        },
  ];
}

/** The sound strip's own menu: the Sound rows. */
export const soundMenu = (a: Act, b: Block) => ({
  title: `${b.name.split(" · ")[0]}'s sound`,
  items: soundItems(a, b),
});

/** API 1.106 (AudioFades frame 4): a sound block's fades, Crossfade into next (music and sound) and Remove fades. */
export function fadeItems(a: Act, b: Block): Item[] {
  const d = a.doc;
  const fps = d.target.fps;
  const fade = (k: "fade_in" | "fade_out", label: string, icon: LucideIcon): MenuItem => ({
    id: `block.${k}`,
    label,
    icon,
    meta: b[k] ? `${+b[k].toFixed(2)} s` : undefined,
    seconds: {
      title: label.replace("…", ""),
      value: b[k] ?? 1,
      picks: FADE_PICKS,
      max: FADE_MAX,
      note: "0 to 10 s. Enter sets it.",
      onSet: (v) => a.edit({ op: "block", id: b.id, set: { [k]: v || null } }),
    },
  });
  const next = inLane(d, b.lane).find((x) => x.at === end(b));
  const join = next && d.transitions.find((t) => t.between?.join() === `${b.id},${next.id}`);
  const xf = join?.kind === "crossfade" ? join : undefined;
  const sound = (x?: Block) => !!x && (x.kind === "music" || x.kind === "sound");
  const cross: Item = sound(b) && {
    id: "block.crossfade",
    label: xf ? `Crossfade ${secs(xf.length, fps)}…` : "Crossfade into next",
    icon: icon(CrossfadeIcon),
    off: !next ? "No block after" : !sound(next) ? "Not into a voice block" : undefined,
    meta: !next ? "No block after" : undefined,
    ...(xf
      ? {
          seconds: {
            title: "Crossfade",
            value: xf.length / fps,
            picks: [1, 2, 4],
            max: FADE_MAX,
            note: `Up to 10 s. ${b.name} runs ${secs(xf.length, fps)} longer.`,
            onSet: (v: number) =>
              a.edit({
                op: "transition",
                between: [b.id, next!.id],
                kind: v ? "crossfade" : "cut",
                ...(v ? { length: Math.max(1, Math.round(v * fps)) } : {}),
              }),
          },
        }
      : {
          onPick: () => a.edit({ op: "transition", between: [b.id, next!.id], kind: "crossfade" }),
        }),
  };
  const any = !!(b.fade_in || b.fade_out || xf);
  return [
    "-",
    fade("fade_in", "Fade in…", icon(FadeInIcon)),
    fade("fade_out", "Fade out…", icon(FadeOutIcon)),
    cross,
    {
      id: "block.remove_fades",
      label: "Remove fades",
      icon: icon(NoFadeIcon),
      off: any ? undefined : "No fades",
      meta: any ? undefined : "No fades",
      onPick: () =>
        a.edit([
          { op: "block", id: b.id, set: { fade_in: null, fade_out: null } },
          ...(xf ? [{ op: "transition" as const, between: xf.between, kind: "cut" as const }] : []),
        ]),
    },
  ];
}

/** "Tie to ›": each shot; music also the run of every shot. */
function tieItems(a: Act, b: Block): Item[] {
  const shots = shotsOf(a.doc).filter((s) => s.id !== b.id);
  const tied = linkOf(a.doc, b.id)?.to.join();
  return [
    ...shots.map((s) => ({
      id: `block.tie_to.${s.id}`,
      label: s.name,
      checked: tied === s.id,
      onPick: () => a.edit({ op: "link", block: b.id, to: [s.id] }),
    })),
    b.kind === "music" &&
      shots.length > 1 && {
        id: "block.tie_to.all_shots",
        label: `Shots 1–${shots.length}`,
        checked: tied === shots.map((s) => s.id).join(),
        onPick: () => a.edit({ op: "link", block: b.id, to: shots.map((s) => s.id) }),
      },
  ];
}

/** "Move to lane ›": every other lane. */
const laneItems = (a: Act, ids: string[], from?: string): Item[] =>
  a.doc.lanes
    .filter((l) => l.id !== from)
    .map((l) => ({
      id: `block.move_to_lane.${l.id}`,
      label: l.name,
      onPick: () => a.edit({ op: "move", ids, dt: 0, lane: l.id, mode: a.mode }),
    }));

// API 1.113: Add effect no longer offers Slow (Time › does it); an old board's Slow badge keeps working
const effectItems = (a: Act, ids: string[]): Item[] =>
  EFFECTS.filter((e) => !e.name.startsWith("Slow")).map((e) => ({
    id: `block.add_effect.${e.name.split(" ")[0].toLowerCase()}`,
    label: e.name,
    onPick: () => a.edit({ op: "effect", ids, effect: e }),
  }));

/** API 1.113 (ClipFit frame 4): Fit › on frame, image and video blocks, Time › on video and sound blocks; on several
 * selected, the rows set all of them in one edit. */
export function fitTimeItems(a: Act, bs: Block[]): Item[] {
  const pics = bs.filter((b) => FIT_KINDS.includes(b.kind));
  const timed = bs.filter((b) => SPEED_KINDS.includes(b.kind));
  const one = bs.length === 1 ? bs[0] : undefined;
  const rate = one ? rateOf(one, shown(one, a.takes), a.doc.target.fps) : null;
  return [
    !!pics.length &&
      fitRow(one?.fit, "Board default", (fit) =>
        a.edit(pics.map((b) => ({ op: "block", id: b.id, set: { fit } }))),
      ),
    !!timed.length &&
      speedRow("Time", !!one && one.speed === "fill", rate, (fill) =>
        a.edit(timed.map((b) => ({ op: "block", id: b.id, set: { speed: fill ? "fill" : null } }))),
      ),
  ];
}

/** Fits a tied block to what it is tied to: a line to its shot's end, music to the run. */
function fit(a: Act, b: Block) {
  const l = linkOf(a.doc, b.id);
  const to = l?.to.map((id) => blockById(a.doc, id)).filter((x): x is Block => !!x) ?? [];
  if (!to.length) return;
  const at = l!.to.length > 1 ? Math.min(...to.map((x) => x.at)) : b.at;
  const stop = Math.max(...to.map(end));
  if (stop > at) a.edit({ op: "trim", id: b.id, at, length: stop - at });
}

/** Run, or (API 1.112, MagicCanvas frame 3a) "Run again at 1080 × 1920" for a take made at another canvas. */
function runLabel(a: Act, b: Block): { id: string; label: string; icon: LucideIcon } {
  const m = a.madeAt?.(b.id);
  if (!m) return { id: "block.run", label: "Run", icon: WandSparkles };
  const t = a.doc.target;
  const at =
    m.width !== t.width || m.height !== t.height ? `${t.width} × ${t.height}` : `${t.fps} fps`;
  return { id: "block.run", label: `Run again at ${at}`, icon: RefreshCw };
}

/** A block's menu, by its kind; several selected blocks get the several menu. */
/** Plan 70: the block's own model when the caller turned it off. */
const offOf = (a: Act, b: Block) => a.offModel?.(b.request.model);

export function blockMenu(a: Act, b: Block): { title: string; items: Item[] } {
  if (a.sel.length > 1 && a.sel.includes(b.id)) return multiMenu(a, a.sel);
  if (b.kind === "scene") return sceneMenu(a, b);
  const d = a.doc;
  const link = linkOf(d, b.id);
  const tiedTo = link && blockById(d, link.to[0]);
  const lane = laneOf(d, b.lane);
  const open: MenuItem = {
    id: "block.open",
    label: "Open",
    icon: Maximize2,
    keys: key("Enter"),
    onPick: () => a.open(b.id),
  };
  // plan 54 (StoryboardPanels frame 7): its take's Made with, or with none what it would send
  const went: MenuItem = {
    id: "block.what_went_in",
    label: "What went in",
    icon: FileText,
    onPick: () => (a.whatWentIn ? a.whatWentIn(b.id) : a.open(b.id)),
  };
  // a block running has Stop where Run was, its progress on the right
  const going = Object.values(a.takes).find((t) => t.block === b.id && t.status === "running");
  const run: MenuItem =
    going && a.stop
      ? {
          id: "block.stop",
          label: "Stop",
          icon: Square,
          meta: `${Math.round(going.progress ?? 0)}%`,
          onPick: () => a.stop!([b.id]),
        }
      : gate(a, {
          ...runLabel(a, b),
          meta: a.estimate ? a.estimate(b.id) : est(b.kind),
          onPick: () => a.run([b.id]),
        });
  const play: MenuItem = {
    id: "block.play",
    label: "Play",
    icon: Play,
    keys: "Space",
    onPick: () => a.play(b.at),
  };
  const off = isOff(d, b);
  const dup: MenuItem = {
    id: "block.duplicate",
    label: "Duplicate",
    icon: Copy,
    keys: mod("D"),
    onPick: () => a.edit({ op: "duplicate", ids: [b.id] }),
  };
  const move: MenuItem = {
    id: "block.move_to_lane",
    label: "Move to lane",
    icon: ArrowDownUp,
    items: laneItems(a, [b.id], b.lane),
  };
  const del: MenuItem = {
    id: "block.delete",
    label: "Delete",
    icon: Trash2,
    keys: key("Delete"),
    danger: true,
    onPick: () => a.edit({ op: "delete", ids: [b.id], mode: a.mode }),
  };
  const tie: MenuItem = { id: "block.tie_to", label: "Tie to", icon: Link2, items: tieItems(a, b) };
  const unlink: MenuItem | false = !!link && {
    id: "block.unlink",
    label: "Unlink",
    icon: Unlink,
    onPick: () => a.edit({ op: "unlink", block: b.id }),
  };
  const title = b.name;
  // API 1.115 (SoundAndDisable frame 6): an off block: Run greyed, Turn on (or its lane's)
  if (off)
    return {
      title,
      items: [
        open,
        went,
        why(runLabel(a, b), "Turned off"),
        play,
        blockOff(b) || !lane
          ? offItem(a, [b.id])
          : {
              id: "block.turn_on_lane",
              label: "Turn on lane",
              icon: Power,
              onPick: () => a.edit(laneOffOp(lane)),
            },
        "-",
        del,
      ],
    };
  // a detached sound goes back onto its shot, one edit
  const back = backTo(d, b, a.takes);
  const putBack: MenuItem | false = !!back && {
    id: "block.put_sound_back",
    label: "Put sound back",
    icon: Undo2,
    onPick: () => a.edit(putBackOps(b, back)),
  };
  // API 1.101: an audio block's level, 3 dB a step, -60 to 12 as a Timeline clip's gain
  const db = b.gain_db ?? 0;
  const gain = (v: number) => () => a.edit({ op: "block", id: b.id, set: { gain_db: v } });
  const level: Item[] = [
    asReferenceItem(a, b.id), // API 1.116: a voice, music or sound take as a shot's reference
    "-",
    levelItem("block.level", db, (v) => gain(v)()),
    ...fitTimeItems(a, [b]),
    ...fadeItems(a, b),
  ];
  if (b.kind === "voice")
    return {
      title,
      items: [
        open,
        went,
        run,
        play,
        b.request.turns
          ? { id: "block.voice", label: "Voice", icon: Mic, off: "Each line has its speaker: Open" }
          : {
              id: "block.voice",
              label: "Voice",
              icon: Mic,
              items: d.assets
                .filter((x) => x.voice_id)
                .map((x) => ({
                  id: `block.voice.${x.handle}`,
                  label: `@${x.handle}`,
                  checked: b.request.voice === x.id,
                  onPick: () =>
                    a.edit({
                      op: "block",
                      id: b.id,
                      set: { request: { ...b.request, voice: x.id } },
                    }),
                })),
              off: d.assets.some((x) => x.voice_id) ? undefined : "No asset has a voice yet",
            },
        ...level,
        "-",
        tiedTo
          ? {
              id: "block.go_to_tied",
              label: `Go to ${tiedTo.name.split(" · ")[0]}`,
              icon: LocateFixed,
              onPick: () => a.select([tiedTo.id]),
            }
          : tie,
        !!tiedTo && {
          id: "block.fit_to_shot",
          label: "Fit to shot",
          icon: MoveHorizontal,
          onPick: () => fit(a, b),
        },
        unlink,
        "-",
        dup,
        move,
        offItem(a, [b.id]),
        "-",
        del,
      ],
    };
  if (b.kind === "music")
    return {
      title,
      items: [
        open,
        went,
        run,
        play,
        {
          id: "block.model",
          label: "Model",
          icon: Cpu,
          items: [
            ...(a.models?.("music") ?? []).map((m, i) => ({
              id: `block.model.${m.id}`,
              label: m.name,
              checked: b.request.model ? b.request.model === m.id : i === 0,
              onPick: () =>
                a.edit({
                  op: "block",
                  id: b.id,
                  set: { request: { ...b.request, model: m.id, advanced: undefined } },
                }),
            })),
            // plan 70 (MD16): its own model, off: ticked and greyed
            ...(offOf(a, b)
              ? [
                  {
                    id: `block.model.${b.request.model}`,
                    label: offOf(a, b)!.title,
                    checked: true,
                    off: "Off",
                  },
                ]
              : []),
          ],
          off: a.models?.("music").length || offOf(a, b) ? undefined : "No music model on any host",
        },
        ...level,
        "-",
        tie,
        !!link && {
          id: "block.fit_to_shots",
          label: "Fit to shots",
          icon: MoveHorizontal,
          onPick: () => fit(a, b),
        },
        unlink,
        "-",
        dup,
        move,
        offItem(a, [b.id]),
        "-",
        del,
      ],
    };
  if (b.kind === "sound") {
    const shot = (b.request.from && blockById(d, b.request.from)) || tiedTo;
    const video = a.models?.("sound").find((m) => m.video);
    return {
      title,
      items: [
        open,
        went,
        run,
        play,
        putBack,
        gate(a, {
          id: "block.make_from_video",
          label: shot ? `Make from ${shot.name.split(" · ")[0]} video` : "Make from a shot's video",
          icon: Film,
          off: !shot
            ? "Tie it to a shot first"
            : !video
              ? "No sound model takes a video"
              : shown(shot, a.takes)
                ? undefined
                : `${shot.name.split(" · ")[0]} has no take yet`,
          // the request made from the shot's video on a model that takes one (MMAudio), then its run
          onPick: () => {
            const keep = a.models?.("sound").some((m) => m.video && m.id === b.request.model);
            a.edit({
              op: "block",
              id: b.id,
              set: {
                request: {
                  ...b.request,
                  from: shot!.id,
                  model: keep ? b.request.model : video!.id,
                  advanced: keep ? b.request.advanced : undefined,
                },
              },
            });
            a.run([b.id]);
          },
        }),
        {
          // API 1.89: the take repeats to fill the block (MagicBoard 2g)
          id: "block.loop",
          label: "Loop",
          icon: Repeat,
          checked: !!b.request.loop,
          off: b.request.from ? "Not with a shot's video" : undefined,
          onPick: () =>
            a.edit({
              op: "block",
              id: b.id,
              set: { request: { ...b.request, loop: b.request.loop ? undefined : true } },
            }),
        },
        ...level,
        "-",
        tie,
        unlink,
        "-",
        dup,
        move,
        offItem(a, [b.id]),
        "-",
        del,
      ],
    };
  }
  if (b.kind === "frame") {
    const made = d.blocks.find((x) => x.from_frame === b.id);
    const shots = d.lanes.find((l) => l.role === "shots");
    return {
      title,
      items: [
        open,
        going && a.stop
          ? run
          : gate(a, {
              id: "frame.draw_panels",
              label: "Draw panels",
              icon: RefreshCw,
              keys: "R",
              onPick: () => (a.draw ? a.draw(b.id) : a.run([b.id])),
            }),
        {
          id: "frame.animatic",
          label: "Animatic",
          icon: Film,
          keys: "Space",
          off: a.animatic ? undefined : "Comes with the board",
          onPick: () => a.animatic?.(b.id),
        },
        {
          id: "frame.look",
          label: "Look",
          icon: Brush,
          items: (
            LOOKS.map(([l, label]) => ({
              id: `frame.look.${l}`,
              label,
              checked: lookOf(b) === l,
              onPick: () =>
                a.edit({ op: "block", id: b.id, set: { request: { ...b.request, look: l } } }),
            })) as Item[]
          ).concat(["-", ...lookBookItems(a, b)]),
        },
        asReferenceItem(a, b.id),
        ...fitTimeItems(a, [b]),
        "-",
        gate(a, {
          id: "block.generate_from_board",
          label: "Generate from board",
          icon: Clapperboard,
          meta: a.runOff ? undefined : est("video"),
          off: made
            ? `${made.name} is made from it`
            : shots
              ? a.fromBoard
                ? undefined
                : (a.runOff ?? RUNS_OFF)
              : "Add a Shots lane first",
          onPick: () => a.fromBoard?.(b.id),
        }),
        "-",
        dup,
        offItem(a, [b.id]),
        "-",
        del,
      ],
    };
  }
  // a shot (video) or a still (image)
  const pinned = !!b.pinned;
  const take = shown(b, a.takes);
  const split = a.playhead > b.at && a.playhead < end(b);
  const sounds = d.lanes.find((l) => l.role === "sound");
  // API 1.138 (MagicCodeShots frame 4): a Code shot's own rows
  const code = isCodeBlock(b) ? codeShotItems(a, b, run, !!going) : null;
  const codeTake = (x: Item) => !!x && x !== "-" && x.id === "block.code_download";
  // the shared group order (Menus 1.2): Open; Run; Take; Edit in time; Links; Turn off · Delete
  return {
    title,
    items: menuGroups({
      open: [open],
      run: [
        ...(code ? code.top : [run]),
        gate(a, {
          id: "block.run_up_to_here",
          label: "Run up to here",
          icon: FastForward,
          onPick: () =>
            a.run(
              onOnly(d, inLane(d, b.lane))
                .filter((x) => x.at <= b.at)
                .map((x) => x.id),
            ),
        }),
        ...(code ? code.after.filter((x) => !codeTake(x)) : []),
      ],
      take: [
        went,
        ...(code ? code.after.filter(codeTake) : []),
        compareItem(a, b),
        // API 1.138: a Code shot renders at any size
        code
          ? why({ id: "block.upscale", label: "Upscale…", icon: icon(UpscaleIcon) }, "Change size")
          : upscaleItem(a, b),
        pinned
          ? {
              id: "block.unpin",
              label: "Unpin take",
              icon: PinOff,
              onPick: () => a.edit({ op: "block", id: b.id, set: { pinned: null } }),
            }
          : take
            ? {
                id: "block.pin",
                label: "Pin take",
                icon: Pin,
                onPick: () => a.edit({ op: "block", id: b.id, set: { pinned: take.id } }),
              }
            : why({ id: "block.pin", label: "Pin take", icon: Pin }, "No take yet"),
        referencesItem(a, b),
        hasSound(b, a.takes) && {
          id: "block.sound",
          label: "Sound",
          icon: AudioLines,
          items: soundItems(a, b),
        },
      ],
      time: [
        {
          id: "block.split",
          label: "Split at playhead",
          icon: Scissors,
          keys: "S",
          off: split ? undefined : "Put the playhead on it",
          onPick: () => a.edit({ op: "split", id: b.id, at: a.playhead }),
        },
        dup,
        ...fitTimeItems(a, [b]),
        b.kind === "video" && a.slowmo?.(b), // API 1.168
        { id: "block.add_effect", label: "Add effect", icon: Blend, items: effectItems(a, [b.id]) },
        lane?.role !== "shots" && lane && move,
      ],
      links: [
        {
          // a shot ties a line, a cue or a sound to itself
          id: "block.tie_to",
          label: "Tie to",
          icon: Link2,
          items: d.blocks
            .filter((x) => x.kind === "voice" || x.kind === "music" || x.kind === "sound")
            .map((x) => ({
              id: `block.tie_to.${x.id}`,
              label: x.name,
              checked: linkOf(d, x.id)?.to.join() === b.id,
              onPick: () => a.edit({ op: "link", block: x.id, to: [b.id] }),
            })),
          off: d.blocks.some((x) => x.kind === "voice" || x.kind === "music" || x.kind === "sound")
            ? undefined
            : "No line, cue or sound to tie yet",
        },
        b.kind === "video" &&
          gate(a, {
            id: "block.make_sound",
            label: "Make sound from video",
            icon: AudioLines,
            off: !sounds
              ? "Add a Sound lane first"
              : !a.models?.("sound").some((m) => m.video)
                ? "No sound model takes a video"
                : take
                  ? undefined
                  : "No take yet",
            // a sound under the shot on the Sound lane, tied to it, made from its video, then run (MagicBoard frame 10)
            onPick: () => {
              const id = freshId(d, "b");
              a.edit([
                {
                  op: "add",
                  mode: "overwrite",
                  block: {
                    id,
                    lane: sounds!.id,
                    at: b.at,
                    length: b.length,
                    kind: "sound",
                    name: `Sound of ${b.name.split(" · ")[0]}`,
                    request: {
                      kind: "sound",
                      model: a.models?.("sound").find((m) => m.video)?.id,
                      from: b.id,
                    },
                    takes: [],
                    effects: [],
                  },
                },
                { op: "link", block: id, to: [b.id] },
              ]);
              if (a.runWhenAdded) a.runWhenAdded(id);
              else a.run([id]);
            },
          }),
        asReferenceItem(a, b.id),
        (b.kind === "video" || b.kind === "image") && {
          id: "block.look_book",
          label: "Look",
          icon: Palette,
          items: lookBookItems(a, b),
        },
        b.kind === "video" && {
          id: "block.use_last_frame",
          label: "Use last frame in a new shot",
          icon: ImagePlus,
          onPick: () =>
            a.edit({
              op: "add",
              mode: "insert",
              block: {
                lane: b.lane,
                at: end(b),
                length: b.length,
                kind: "video",
                name: `After ${b.name.split(" · ")[0]}`,
                request: {
                  kind: "video",
                  model: b.request.model,
                  first: { block: b.id, part: "last" },
                },
                takes: [],
                effects: [],
              },
            }),
        },
      ],
      end: [offItem(a, [b.id]), del],
    }),
  };
}

/** Several blocks: run them, move, effects, duplicate, delete. */
export function multiMenu(a: Act, ids: string[]): { title: string; items: Item[] } {
  const bs = ids.map((id) => blockById(a.doc, id)).filter((b): b is Block => !!b);
  const runnable = onOnly(a.doc, bs);
  const lanes = new Set(bs.map((b) => b.lane));
  return {
    title: `${bs.length} blocks`,
    items: [
      gate(a, {
        id: "multi.run",
        label: `Run ${runnable.length}`,
        icon: WandSparkles,
        meta: estText(
          runnable.reduce((n, b) => n + EST_S[b.kind], 0),
          true,
        ),
        onPick: () => a.run(runnable.map((b) => b.id)),
      }),
      {
        id: "multi.move_to_lane",
        label: "Move to lane",
        icon: ArrowDownUp,
        off: lanes.size > 1 ? "Pick blocks from one lane" : undefined,
        items: laneItems(a, ids, [...lanes][0]),
      },
      // plan 62 (MD12, open point 14): each block starts where the first selected one starts (one per lane)
      {
        id: "multi.align",
        label: "Align",
        icon: AlignStartVertical,
        off:
          lanes.size < bs.length
            ? "Pick one block a lane"
            : bs.every((b) => b.at === bs[0].at)
              ? "Already aligned"
              : undefined,
        onPick: () =>
          a.edit(
            bs
              .filter((b) => b.at !== bs[0].at)
              .map((b): Op => ({ op: "move", ids: [b.id], dt: bs[0].at - b.at, mode: a.mode })),
          ),
      },
      ...fitTimeItems(a, bs),
      { id: "multi.add_effect", label: "Add effect", icon: Blend, items: effectItems(a, ids) },
      {
        id: "multi.duplicate",
        label: "Duplicate",
        icon: Copy,
        keys: mod("D"),
        onPick: () => a.edit({ op: "duplicate", ids }),
      },
      bs.every((b) => hasSound(b, a.takes)) && {
        id: "multi.detach_sound",
        label: "Detach sound",
        icon: AudioLines,
        onPick: () => detach(a, bs),
      },
      offItem(a, ids),
      "-",
      {
        id: "multi.delete",
        label: `Delete ${bs.length}`,
        icon: Trash2,
        keys: key("Delete"),
        danger: true,
        onPick: () => a.edit({ op: "delete", ids, mode: a.mode }),
      },
    ],
  };
}

const KINDS: Kind[] = ["video", "image", "voice", "music", "sound", "frame"];
const KIND_LABEL: Record<Kind, string> = {
  video: "Video",
  image: "Image",
  voice: "Voice",
  music: "Music",
  sound: "Sound",
  frame: "Board frame",
  scene: "Scene",
};

/** A lane header's menu. */
export function laneMenu(a: Act, lane: Lane): { title: string; items: Item[] } {
  if (lane.role === "script") return scriptLaneMenu(a, lane);
  const d = a.doc;
  const bs = inLane(d, lane.id);
  const i = d.lanes.indexOf(lane);
  const runnable = laneOff(lane) ? [] : onOnly(d, bs);
  return {
    title: `Lane · ${lane.name}`,
    items: [
      { id: "lane.rename", label: "Rename", icon: PencilLine, onPick: () => a.rename(lane.id) },
      {
        id: "lane.add_here",
        label: "Add here",
        icon: Plus,
        items: KINDS.map((k) => ({
          id: `lane.add_here.${k}`,
          label: KIND_LABEL[k],
          icon: kindIcon(k),
          onPick: () => a.add(lane.id, a.playhead, k),
        })),
      },
      lane.role === "storyboard" && {
        id: "lane.animatic",
        label: "Animatic",
        icon: Film,
        off: !bs.length ? "Nothing on it" : a.animatic ? undefined : "Comes with the board",
        onPick: () => a.animatic?.(bs[0]?.id),
      },
      gate(a, {
        id: "lane.run",
        label: "Run lane",
        icon: WandSparkles,
        meta: runnable.length
          ? estText(
              runnable.reduce((n, b) => n + EST_S[b.kind], 0),
              true,
            )
          : undefined,
        off: !bs.length ? "Nothing on it" : runnable.length ? undefined : "Turned off",
        onPick: () => a.run(runnable.map((b) => b.id)),
      }),
      {
        id: "lane.default_kind",
        label: "Default kind",
        icon: Shapes,
        items: KINDS.map((k) => ({
          id: `lane.default_kind.${k}`,
          label: KIND_LABEL[k],
          checked: (lane.kind ?? defaultKind(lane)) === k,
          onPick: () => a.edit({ op: "lane", id: lane.id, set: { kind: k } }),
        })),
      },
      "-",
      {
        id: "lane.move_up",
        label: "Move up",
        icon: ArrowUp,
        off: i > 0 ? undefined : "It's the first lane",
        onPick: () => a.edit({ op: "lane_move", id: lane.id, by: -1 }),
      },
      {
        id: "lane.move_down",
        label: "Move down",
        icon: ArrowDown,
        off: i < d.lanes.length - 1 ? undefined : "It's the last lane",
        onPick: () => a.edit({ op: "lane_move", id: lane.id, by: 1 }),
      },
      {
        id: "lane.hide",
        label: "Hide",
        icon: EyeOff,
        onPick: () => a.edit({ op: "lane", id: lane.id, set: { hidden: true } }),
      },
      {
        id: "lane.turn_off",
        label: laneOff(lane) ? "Turn on lane" : "Turn off lane",
        icon: Power,
        onPick: () => a.edit(laneOffOp(lane)),
      },
      {
        id: "lane.new_below",
        label: "New lane below",
        icon: ListPlus,
        onPick: () =>
          a.edit({ op: "lane_add", after: lane.id, lane: { name: nextLaneName(d), role: "free" } }),
      },
      "-",
      {
        id: "lane.delete",
        label: "Delete lane",
        icon: Trash2,
        meta: bs.length ? `${bs.length} block${bs.length === 1 ? "" : "s"}` : undefined,
        danger: true,
        onPick: () => a.edit({ op: "lane_delete", id: lane.id }),
      },
    ],
  };
}

/** The kind Add picks first on a lane (plan 39 45.14 point 6: the role only picks the default). */
export function defaultKind(lane: Lane): Kind {
  if (lane.kind) return lane.kind;
  return (
    {
      storyboard: "frame",
      shots: "video",
      voice: "voice",
      music: "music",
      sound: "sound",
      free: "video",
      script: "scene",
    } as const
  )[lane.role];
}

/** "Lane 8": the next free lane's name. */
export function nextLaneName(d: Doc): string {
  let n = d.lanes.length + 1;
  while (d.lanes.some((l) => l.name === `Lane ${n}`)) n++;
  return `Lane ${n}`;
}

/** From Gallery (the empty lane's menu, Add's step 1: MagicBoard frame 2a): a Gallery take placed on the lane at the
 * point, at its own length, Insert or Overwrite (`mode`, else the board's). An audio lane picks audio. */
export function fromGallery(a: Act, lane: Lane, at: number, mode: Mode = a.mode) {
  const k = defaultKind(lane);
  const kind = k === "voice" || k === "music" || k === "sound" ? "audio" : null;
  a.gallery?.({
    kind,
    max: 1,
    title: `From Gallery · ${lane.name} at ${clock(at, a.doc.target.fps, true)}`,
    onPick: ([t]) => {
      if (!t) return;
      const bk: Kind =
        t.kind === "audio" ? (kind ? k : "voice") : t.kind === "video" ? "video" : "image";
      const fps = a.doc.target.fps;
      a.edit({
        op: "add",
        mode,
        block: {
          lane: lane.id,
          at,
          length: Math.max(1, Math.round((t.duration ?? 4) * fps)),
          kind: bk,
          name:
            (t.title ?? "").slice(0, 60) ||
            `${KIND_LABEL[bk]} ${a.doc.blocks.filter((x) => x.kind === bk).length + 1}`,
          request: { kind: bk },
          takes: [t.id],
          pinned: t.id,
          effects: [],
        },
      });
    },
  });
}

/** The empty lane at a time. */
export function emptyMenu(a: Act, lane: Lane, at: number): { title: string; items: Item[] } {
  if (lane.role === "script")
    return {
      title: `${lane.name} · at ${clock(at, a.doc.target.fps, true)}`,
      items: [
        {
          id: "empty.add.scene",
          label: "Add scene",
          icon: kindIcon("scene"),
          onPick: () => a.add(lane.id, at, "scene"),
        },
        importScriptItem(a),
        "-",
        {
          id: "empty.playhead_here",
          label: "Playhead here",
          icon: LocateFixed,
          onPick: () => a.seek(at),
        },
      ],
    };
  // plan 62 MD19: Add (the dialog, every kind) and the lane's own kind; the others are in the dialog
  const own = defaultKind(lane);
  return {
    title: `${lane.name} · at ${clock(at, a.doc.target.fps, true)}`,
    items: [
      { id: "empty.add", label: "Add", icon: Plus, onPick: () => a.add(lane.id, at) },
      {
        id: `empty.add.${own}`,
        label: own === "frame" ? "Frame" : KIND_LABEL[own],
        icon: kindIcon(own),
        onPick: () => a.add(lane.id, at, own),
      },
      "-",
      {
        id: "empty.paste",
        label: "Paste",
        icon: ClipboardPaste,
        keys: mod("V"),
        off: a.paste ? undefined : "Copy a block first",
        onPick: () => a.paste?.(lane.id, at),
      },
      {
        id: "empty.from_gallery",
        label: "From Gallery",
        icon: Images,
        off: a.gallery ? undefined : SOON.gallery,
        onPick: () => fromGallery(a, lane, at),
      },
      {
        id: "empty.playhead_here",
        label: "Playhead here",
        icon: LocateFixed,
        onPick: () => a.seek(at),
      },
    ],
  };
}

/** An asset in the Assets row. */
export function assetMenu(
  a: Act,
  x: Asset,
  /** its dialog's ⋯ (MD5): no Open */
  inDialog = false,
): { title: string; items: Item[] } {
  const n = usedIn(a.doc, x.id).length;
  const free = x.kind === "freeform";
  return {
    title: `@${x.handle}`,
    items: [
      !inDialog && {
        id: "asset.open",
        label: "Open",
        icon: Maximize2,
        keys: key("Enter"),
        off: a.openAsset ? undefined : "Comes with the board",
        onPick: () => a.openAsset?.(x.id),
      },
      asReferenceItem(a, x.id, true),
      voiceReferenceItem(a, x), // API 1.120: its voice as a sound
      {
        id: "asset.show_used",
        label: "Show where used",
        icon: Eye,
        meta: String(n),
        off: n ? undefined : "Not used yet",
        onPick: () => a.used(x.id),
      },
      {
        id: "asset.copy_handle",
        label: `Copy @${x.handle}`,
        icon: AtSign,
        onPick: () => a.copyText(`@${x.handle}`),
      },
      // plan 52: a freeform asset's pictures each need a prompt, so Add picture opens it; it has no voice
      free
        ? {
            id: "asset.make_views",
            label: "Add picture",
            icon: ImagePlus,
            off: a.openAsset ? undefined : "Comes with the board",
            onPick: () => a.openAsset?.(x.id),
          }
        : {
            id: "asset.make_views",
            label: "Make sheet",
            icon: Images,
            off: a.views ? undefined : (a.runOff ?? RUNS_OFF),
            onPick: () => a.views?.(x.id, []),
          },
      free
        ? null
        : {
            id: "asset.voice",
            label: "Voice",
            icon: Mic,
            meta: x.voice_id ? undefined : "none",
            off: a.openAsset ? undefined : "Comes with the board",
            onPick: () => a.openAsset?.(x.id),
          },
      {
        id: "asset.import_view",
        label: free ? "Import a picture" : "Import a view",
        icon: ImageUp,
        off: a.importTo ? undefined : SOON.gallery,
        onPick: () => a.importTo?.(x.id),
      },
      {
        id: "asset.rename",
        label: "Rename",
        icon: PencilLine,
        onPick: () => {
          void askName("Asset name", x.name).then(
            (name) => name && a.edit({ op: "asset", id: x.id, set: { name } }),
          );
        },
      },
      "-",
      {
        id: "asset.delete",
        label: "Delete",
        icon: Trash2,
        meta: n ? `used in ${n}` : undefined,
        danger: true,
        onPick: () => a.edit({ op: "asset_delete", id: x.id }),
      },
    ],
  };
}

/** A view on an asset's sheet (the asset dialog, frame 6): open it full screen, rename it, make it the first (the
 * picture @ picks send), take it off the sheet. A sheet (API 1.127, Preproduction frame 2): open, make again, make it
 * the first, take off; never renamed and never offered as a frame. */
export function viewMenu(
  a: Act,
  x: Asset,
  take: string,
  onOpen?: () => void,
): { title: string; items: Item[] } {
  const i = x.sheet.indexOf(take);
  const sheet = isSheet(x.views?.[take]);
  const free = x.kind === "freeform";
  const p = sheet ? "sheet" : "view";
  return {
    title: `@${x.handle} · ${viewName(x, take)}`,
    items: [
      ...(onOpen
        ? [
            {
              id: sheet ? "sheet.open" : "view.full_screen",
              label: "Open full screen",
              icon: Maximize2,
              keys: "F",
              onPick: onOpen,
            },
            "-" as const,
          ]
        : []),
      sheet
        ? {
            id: "sheet.remake",
            label: "Make again",
            icon: RefreshCw,
            off: a.views ? undefined : (a.runOff ?? RUNS_OFF),
            onPick: () => a.views?.(x.id, [], { first: i === 0 }),
          }
        : null,
      // plan 52: a freeform picture again, under its name, from a prompt asked for (studio keeps no prompt per picture)
      free
        ? {
            id: "view.remake",
            label: "Make again",
            icon: RefreshCw,
            off: a.views ? undefined : (a.runOff ?? RUNS_OFF),
            onPick: () => {
              void askName("Prompt", "", { max: 4000 }).then(
                (p) => p && a.views?.(x.id, [viewName(x, take)], { prompts: [p] }),
              );
            },
          }
        : null,
      sheet
        ? null
        : {
            id: "view.rename",
            label: free ? "Rename picture" : "Rename view",
            icon: PencilLine,
            onPick: () => {
              void askName(free ? "Picture name" : "View name", viewName(x, take), {
                max: 40,
              }).then(
                (name) =>
                  name &&
                  a.edit({ op: "asset", id: x.id, set: { views: { ...x.views, [take]: name } } }),
              );
            },
          },
      {
        id: `${p}.${sheet ? "first" : "make_first"}`,
        label: "Make it the first",
        icon: ArrowUp,
        meta: i === 0 ? undefined : "@ picks send it",
        off: i === 0 ? "It's the first" : undefined,
        onPick: () =>
          a.edit({
            op: "asset",
            id: x.id,
            set: { sheet: [take, ...x.sheet.filter((t) => t !== take)] },
          }),
      },
      "-",
      {
        id: `${p}.${sheet ? "remove" : "take_off"}`,
        label: free ? "Take off" : "Take off the sheet",
        icon: Trash2,
        danger: true,
        onPick: () =>
          a.edit({ op: "asset", id: x.id, set: { sheet: x.sheet.filter((t) => t !== take) } }),
      },
    ],
  };
}

/** A box of an asset's next sheet (API 1.128, plan 57; SheetSpec frame 1): Edit (its popup; from the Assistant, the
 * asset dialog), Remove (the row's others share its room; greyed for the last box). `spec` is the one shown. */
export function boxMenu(
  a: Act,
  x: Asset,
  spec: SheetSpec,
  i: number,
  onEdit?: () => void,
): { title: string; items: Item[] } {
  const left = removeBox(spec, i);
  return {
    title: spec.boxes[i].name,
    items: [
      {
        id: "box.edit",
        label: "Edit",
        icon: PencilLine,
        off: onEdit || a.openAsset ? undefined : "Comes with the board",
        onPick: () => (onEdit ? onEdit() : a.openAsset?.(x.id)),
      },
      "-",
      {
        id: "box.remove",
        label: "Remove",
        icon: Trash2,
        danger: true,
        off: left ? undefined : "The last box",
        onPick: () => left && a.edit({ op: "asset", id: x.id, set: { spec: left } }),
      },
    ],
  };
}

/** A saved layout's chip in the asset dialog (API 1.129, plan 57 Save as layout; SheetSpec frame 9): Rename, Delete. */
export function layoutMenu(
  name: string,
  on: { rename: () => void; remove: () => void },
): { title: string; items: Item[] } {
  return {
    title: name,
    items: [
      { id: "layout.rename", label: "Rename", icon: PencilLine, onPick: on.rename },
      "-",
      { id: "layout.delete", label: "Delete", icon: Trash2, danger: true, onPick: on.remove },
    ],
  };
}

const JOIN_KINDS: { kind: TransitionKind; label: string; icon: LucideIcon; note?: string }[] = [
  { kind: "cut", label: "Cut", icon: icon(CutIcon) },
  { kind: "dissolve", label: "Dissolve", icon: icon(DissolveIcon) },
  { kind: "fade", label: "Fade", icon: icon(FadeIcon) },
  { kind: "wipe", label: "Wipe", icon: icon(WipeIcon) },
  { kind: "morph", label: "Morph", icon: icon(MorphIcon), note: "generated" },
  { kind: "crossfade", label: "Crossfade", icon: icon(CrossfadeIcon) },
];

/** A join's name: "Join · Shot 2 → Shot 3", "Start · Shots". */
export function joinTitle(d: Doc, j: Join): string {
  const short = (id: string) => blockById(d, id)?.name.split(" · ")[0] ?? "?";
  if (j.between) return `Join · ${short(j.between[0])} → ${short(j.between[1])}`;
  return `${j.start ? "Start" : "End"} · ${laneOf(d, j.lane)?.name}`;
}

/** A join (a transition point): its kind, its length, Remove (a cut). A lane's start or end: Fade or none. */
/** A morph's own items (API 1.82): open it, generate its take. */
function morphItems(a: Act, j: Join): Item[] {
  const t = a.doc.transitions.find(
    (x) => x.kind === "morph" && x.between?.join() === j.between?.join(),
  );
  if (!t) return [];
  return [
    "-",
    {
      id: "join.open_morph",
      label: "Open",
      icon: Maximize2,
      keys: key("Enter"),
      off: a.openMorph ? undefined : "Comes with the board",
      onPick: () => a.openMorph?.(t.id),
    },
    gate(a, {
      id: "join.generate_morph",
      label: t.takes?.length ? "Generate again" : "Generate",
      icon: WandSparkles,
      meta: a.estimate?.(t.id) ?? "generated",
      onPick: () => a.run([t.id]),
    }),
  ];
}

/** A send (frame 9's sends list): open its sequence, put the board back as it was sent, take it off the list. */
export function sendMenu(
  on: {
    open: (s: S<"MagicSend">) => void;
    restore: (s: S<"MagicSend">) => void;
    remove: (s: S<"MagicSend">) => void;
  },
  s: S<"MagicSend">,
): { title: string; items: Item[] } {
  return {
    title: s.name,
    items: [
      {
        id: "send.open_in_timeline",
        label: "Open in Timeline",
        icon: Film,
        off:
          s.status === "baking"
            ? "Still baking"
            : s.status === "failed"
              ? (s.failure ?? "Not sent")
              : s.timeline_gone
                ? "Its sequence was deleted"
                : undefined,
        onPick: () => on.open(s),
      },
      {
        id: "send.restore_board",
        label: `Restore board to rev ${s.revision}`,
        icon: RotateCcw,
        onPick: () => on.restore(s),
      },
      "-",
      {
        id: "send.remove",
        label: "Remove from list",
        icon: Trash2,
        meta: s.status === "baking" ? "stops it" : undefined,
        onPick: () => on.remove(s),
      },
    ],
  };
}

export function joinMenu(a: Act, j: Join): { title: string; items: Item[] } {
  const fps = a.doc.target.fps;
  const where = j.between ? { between: j.between } : j.start ? { start: j.start } : { end: j.end };
  const set = (kind: TransitionKind, length?: number) =>
    a.edit({ op: "transition", ...where, kind, ...(length ? { length } : {}) });
  // API 1.106: two music or sound blocks join by a cut or a crossfade; pictures never by a crossfade
  const sounds = j.between?.every((id) =>
    ["music", "sound"].includes(blockById(a.doc, id)?.kind ?? ""),
  );
  const kinds = sounds
    ? JOIN_KINDS.filter((k) => k.kind === "cut" || k.kind === "crossfade")
    : j.between
      ? JOIN_KINDS.filter((k) => k.kind !== "crossfade")
      : JOIN_KINDS.filter((k) => k.kind === "fade");
  return {
    title: joinTitle(a.doc, j),
    items: [
      ...kinds.map((k) => ({
        id: `join.${k.kind}`,
        label: k.label,
        icon: k.icon,
        checked: j.kind === k.kind,
        meta:
          k.kind === "cut"
            ? undefined
            : (k.note ?? secs(j.kind === k.kind ? j.length : DEFAULT_LENGTH[k.kind] * fps, fps)),
        onPick: () => set(k.kind),
      })),
      ...(j.kind === "morph" && j.between ? morphItems(a, j) : []),
      "-",
      {
        id: "join.length",
        label: "Length",
        icon: Timer,
        off: j.kind === "cut" ? "A cut has no length" : undefined,
        items: LENGTHS.map((s) => ({
          id: `join.length.${s}`,
          label: `${s} s`,
          checked: j.length === Math.round(s * fps),
          onPick: () => set(j.kind, Math.round(s * fps)),
        })),
      },
      {
        id: "join.remove",
        label: "Remove",
        icon: Trash2,
        meta: j.between ? "makes a Cut" : undefined,
        off: j.kind === "cut" ? "It's a cut" : undefined,
        onPick: () => set("cut"),
      },
    ],
  };
}

/** A tie mark on a voice, music or sound block. */
export function tieMenu(a: Act, link: Link): { title: string; items: Item[] } {
  const b = blockById(a.doc, link.block)!;
  const to = link.to.map((id) => blockById(a.doc, id)).filter((x): x is Block => !!x);
  const short = (x: Block) => x.name.split(" · ")[0];
  const target =
    to.length > 1 ? `${short(to[0])}–${short(to.at(-1)!).replace(/^\D+/, "")}` : short(to[0]);
  return {
    title: `Tie · ${short(b)} → ${target}`,
    items: [
      {
        id: "tie.go_to",
        label: `Go to ${short(to[0])}`,
        icon: LocateFixed,
        onPick: () => a.select([to[0].id]),
      },
      { id: "tie.tie_to", label: "Tie to", icon: Link2, items: tieItems(a, b) },
      {
        id: "tie.fit",
        label: to.length > 1 ? "Fit to shots" : "Fit to shot",
        icon: MoveHorizontal,
        onPick: () => fit(a, b),
      },
      "-",
      {
        id: "tie.unlink",
        label: "Unlink",
        icon: Unlink,
        onPick: () => a.edit({ op: "unlink", block: b.id }),
      },
    ],
  };
}

/** An effect badge. Edit shows the block's effects in the side panel. */
export function effectMenu(a: Act, b: Block, index: number): { title: string; items: Item[] } {
  const e = b.effects[index];
  const others = a.sel.filter((id) => id !== b.id);
  return {
    title: e.name,
    items: [
      { id: "effect.edit", label: "Edit", icon: PencilLine, onPick: () => a.open(b.id) },
      {
        id: "effect.turn_off",
        label: e.off ? "Turn on" : "Turn off",
        icon: Power,
        onPick: () => a.edit({ op: "effect_set", id: b.id, index, effect: { ...e, off: !e.off } }),
      },
      {
        id: "effect.copy_to_selected",
        label: "Copy to selected",
        icon: Copy,
        off: others.length ? undefined : "Select other blocks first",
        onPick: () => a.edit({ op: "effect", ids: others, effect: e }),
      },
      "-",
      {
        id: "effect.remove",
        label: "Remove",
        icon: Trash2,
        danger: true,
        onPick: () => a.edit({ op: "effect_set", id: b.id, index, effect: null }),
      },
    ],
  };
}

/** A snapshot: a named copy of the board to come back to (kept in this browser until phase C keeps revisions). */
export function snapshotMenu(
  name: string,
  on: { restore: () => void; rename: () => void; remove: () => void },
): { title: string; items: Item[] } {
  return {
    title: name,
    items: [
      { id: "snapshot.restore", label: "Restore", icon: RotateCcw, onPick: on.restore },
      { id: "snapshot.compare", label: "Compare with now", icon: GitCompare, off: SOON.compare },
      { id: "snapshot.rename", label: "Rename", icon: PencilLine, onPick: on.rename },
      "-",
      { id: "snapshot.delete", label: "Delete", icon: Trash2, danger: true, onPick: on.remove },
    ],
  };
}

/** A take in the block dialog (frame 3's takes): pin or unpin it, show it, copy its id. */
export function takeMenu(
  a: Act,
  b: Block,
  take: string,
  n: number,
  show: () => void,
): { title: string; items: Item[] } {
  const pinned = b.pinned === take;
  const info = a.takes[take];
  const done = info?.status === "done";
  const code = done && isCodeBlock(b);
  // the shared group order (Menus 1.2): Show; Re-render…; the take's rows and Pin; Download, Copy take id
  return {
    title: `Take ${n}`,
    items: menuGroups({
      open: [{ id: "take.show", label: "Show", icon: Eye, onPick: show }],
      run: [
        code && {
          id: "take.code_rerender",
          label: "Re-render…",
          icon: RefreshCw,
          off: a.codeChange ? undefined : SOON.dialog,
          onPick: () => a.codeChange?.(b.id, take, true),
        },
      ],
      take: [
        // plan 56: the shared What went in and Compare with original (an upscale's source)
        ...(done
          ? takeActions(
              { id: take, kind: info.kind, of: info.of, title: `${b.name} · take ${n}` },
              { code: false },
            )
          : []),
        // API 1.138 (MagicCodeShots frame 4): a Code shot's take, edited through the board so the new take joins it
        code && {
          id: "take.code_edit",
          label: "Edit code shot…",
          icon: Pencil,
          off: a.codeChange ? undefined : SOON.dialog,
          onPick: () => a.codeChange?.(b.id, take),
        },
        code && {
          id: "take.code_download",
          label: "Download code",
          icon: Download,
          yours: true,
          onPick: () => void downloadCode(take).catch((e) => a.fail?.(String(e?.message ?? e))),
        },
        pinned
          ? {
              id: "take.unpin",
              label: "Unpin",
              icon: Pin,
              onPick: () => a.edit({ op: "block", id: b.id, set: { pinned: null } }),
            }
          : {
              id: "take.pin",
              label: `Pin take ${n}`,
              icon: Pin,
              onPick: () => a.edit({ op: "block", id: b.id, set: { pinned: take } }),
            },
      ],
      organise: [
        // alpha.12 row 5 (ContextMenus frame 29): no key, S is Split on the board
        done && starItem({ id: take }, { onError: (x) => a.fail?.(x) }),
        done &&
          info.kind === "audio" &&
          audioDownloadItem({ id: "take.download", label: "Download", icon: Download }, take, (x) =>
            a.fail?.(x),
          ),
        { id: "take.copy_id", label: "Copy take id", icon: Copy, onPick: () => a.copyText(take) },
      ],
    }),
  };
}

/** "≈ 3 min · 90k" (a write), "≈ 1 min · 0 tokens" (a re-render): a Code shot's cost in a menu. */
const codeKeys = (c?: S<"RunPlanCode">, rerender = false) =>
  !c
    ? undefined
    : rerender
      ? `≈ ${durText(c.render_s)} · 0 tokens`
      : `≈ ${durText(c.write_s + c.render_s)} · ${tokensText(c.tokens)}`;

/** API 1.138 (plan 60, MagicCodeShots frame 4): a Code shot's rows. `top` in Run's place: Render and Fix… at the wait
 * (with Stop), Retry and Fix… when failed, Re-render when only its options, texts, length or canvas changed, else Run
 * with its cost; `after` Run up to here: Change…, Style ›, Download code. Run greyed with studio's reason. */
export function codeShotItems(
  a: Act,
  b: Block,
  run: MenuItem,
  going: boolean,
): { top: Item[]; after: Item[] } {
  const live = a.runs ? codeRunOf(a.runs, b.id) : undefined;
  const kept = a.runs ? keptRunOf(a.runs, b.id) : undefined;
  const waiting = live?.code?.step === "wait";
  const take = shown(b, a.takes);
  const failed = !going && a.runs?.findLast((r) => r.block === b.id)?.status === "failed";
  const cost = a.codeCost?.(b.id);
  const reason = a.reasonOf?.(b.id);
  const rerender = !!take && !!a.rerender?.(b.id);
  const fix: MenuItem = {
    id: "block.fix",
    label: "Fix…",
    icon: Wrench,
    meta: live?.code || kept?.code ? `≈ ${tokensText(fixGuess((live ?? kept)!.code!))}` : undefined,
    onPick: () => a.open(b.id),
  };
  const top: Item[] = [];
  if (waiting)
    top.push(
      {
        id: "block.render",
        label: "Render",
        icon: Play,
        meta: cost ? `≈ ${durText(cost.render_s)}` : undefined,
        off: a.codeRender ? undefined : SOON.dialog,
        onPick: () => a.codeRender?.(live!.run_id),
      },
      fix,
      run, // Stop, while it waits
    );
  else if (going) top.push(run, why(fix, "Not waiting"));
  else {
    const item: MenuItem = failed
      ? { id: "block.retry", label: "Retry", icon: RotateCcw }
      : rerender
        ? { id: "block.rerender", label: "Re-render", icon: RefreshCw }
        : { id: "block.run", label: run.label, icon: run.icon };
    top.push(
      reason
        ? why(item, reason)
        : gate(a, { ...item, meta: codeKeys(cost, rerender) ?? run.meta, onPick: run.onPick }),
      kept ? fix : why(fix, "Not waiting"),
    );
  }
  const list = a.codeStyles;
  const chosen = list?.styles.find((s) => styleId(s) === b.request.code?.style);
  const setStyle = (id: string) =>
    a.edit({
      op: "block",
      id: b.id,
      // a new style starts from its own options, texts and inputs (Create's)
      set: {
        request: {
          ...b.request,
          code: {
            ...b.request.code,
            style: id,
            options: undefined,
            texts: undefined,
            inputs: undefined,
          },
        },
      },
    });
  const after: Item[] = [
    // a greyed row says why on its right (never on hover only)
    !take || !a.codeChange
      ? why(
          { id: "block.code_change", label: "Change…", icon: Pencil },
          !take ? "No code take" : SOON.dialog,
        )
      : {
          id: "block.code_change",
          label: "Change…",
          icon: Pencil,
          onPick: () => a.codeChange?.(b.id),
        },
    {
      id: "block.code_style",
      label: "Style",
      icon: Code2,
      off: list ? undefined : "Loading styles",
      items: [
        ...(list ? quickPicks(list.styles, chosen, list.recent) : []).map((s) => ({
          id: `block.code_style.${s.pack}.${s.name}`,
          label: s.title,
          checked: s === chosen,
          onPick: () => s !== chosen && setStyle(styleId(s)),
        })),
        "-",
        {
          id: "block.code_style.all",
          label: `All ${list?.styles.length ?? ""}…`.replace("  ", " "),
          onPick: () => a.open(b.id),
        },
      ],
    },
    take
      ? {
          id: "block.code_download",
          label: "Download code",
          icon: Download,
          yours: true,
          onPick: () => void downloadCode(take.id).catch((e) => a.fail?.(String(e?.message ?? e))),
        }
      : why(
          { id: "block.code_download", label: "Download code", icon: Download, yours: true },
          "No code take",
        ),
  ];
  return { top, after };
}

/** API 1.124 (Upscale frame 5B): a shot's Upscale…, after Compare takes; absent on a still. */
export function upscaleItem(a: Act, b: Block): MenuItem | false {
  const t = shown(b, a.takes);
  const off = shotUpscaleOff(
    { video: b.kind === "video", off: isOff(a.doc, b), take: t, canvas: a.doc.target },
    a.upscaleFlows ?? null,
  );
  if (off === null) return false;
  const item: MenuItem = { id: "block.upscale", label: "Upscale…", icon: icon(UpscaleIcon) };
  return off || !a.upscale
    ? why(item, off || SOON.dialog)
    : { ...item, onPick: () => a.upscale!(b.id) };
}

/** Compare takes (frame 10): its dialog's two takes side by side; off with fewer than two. */
export function compareItem(a: Act, b: Block): MenuItem {
  const n = b.takes.filter((id) => a.takes[id]?.status === "done").length;
  const item: MenuItem = { id: "block.compare_takes", label: "Compare takes", icon: Columns2 };
  const off =
    n > 1 ? (a.compare ? undefined : SOON.dialog) : n ? "Only one take yet" : "No takes yet";
  return off ? why(item, off) : { ...item, onPick: () => a.compare?.(b.id) };
}

/** A dialogue's line in its form (API 1.89): move it, remove it; from 1.120 use its take as a shot's reference. */
export function turnMenu(
  i: number,
  n: number,
  on: { up: () => void; down: () => void; remove: () => void },
  use?: Item,
): { title: string; items: Item[] } {
  return {
    title: `Line ${i + 1}`,
    items: [
      ...(use ? [use, "-" as const] : []),
      {
        id: "turn.move_up",
        label: "Move up",
        icon: ArrowUp,
        off: i > 0 ? undefined : "It's the first line",
        onPick: on.up,
      },
      {
        id: "turn.move_down",
        label: "Move down",
        icon: ArrowDown,
        off: i < n - 1 ? undefined : "It's the last line",
        onPick: on.down,
      },
      "-",
      { id: "turn.remove", label: "Remove line", icon: Trash2, danger: true, onPick: on.remove },
    ],
  };
}

/** A song's section marker on its music block (API 1.89): the playhead to it, play from it. */
export function sectionMenu(
  a: Act,
  b: Block,
  label: string,
  at: number,
): { title: string; items: Item[] } {
  return {
    title: `${b.name.split(" · ")[0]} · ${label}`,
    items: [
      {
        id: "section.play_from_here",
        label: "Play from here",
        icon: Play,
        keys: "Space",
        onPick: () => a.play(at),
      },
      {
        id: "section.playhead_here",
        label: "Playhead here",
        icon: LocateFixed,
        onPick: () => a.seek(at),
      },
    ],
  };
}

/** A run in the block dialog's run history: run it again with its seed, copy its id. */
export function runMenu(
  a: Act,
  b: Block,
  run: { run_id: string; seed?: number | null },
  n: number,
): { title: string; items: Item[] } {
  const seed = run.seed != null && run.seed >= 0 ? run.seed : undefined;
  return {
    title: `Run ${n}`,
    items: [
      gate(a, {
        id: "run.run_again",
        label: seed != null ? `Run again · seed ${seed}` : "Run again",
        icon: WandSparkles,
        onPick: () => {
          if (seed != null && seed !== b.request.seed)
            a.edit({ op: "block", id: b.id, set: { request: { ...b.request, seed } } });
          a.run([b.id]);
        },
      }),
      "-",
      { id: "run.copy_id", label: "Copy run id", icon: Copy, onPick: () => a.copyText(run.run_id) },
    ],
  };
}

// ------------------------------------------------------------------ the Assistant (plan 39 phase F, frame 8)

/** The change's own menu (on the bar and on a block it draws). */
export function proposalMenu(
  on: { apply: () => void; discard: () => void },
  title: string,
): { title: string; items: Item[] } {
  return {
    title,
    items: [
      { id: "proposal.apply", label: "Apply", icon: Check, onPick: on.apply },
      { id: "proposal.discard", label: "Discard", icon: X, onPick: on.discard },
    ],
  };
}

/** A revision's own menu: Restore rev N (not the board as it is now). */
export function historyMenu(
  on: { restore: (r: S<"MagicRevisionItem">) => void },
  r: S<"MagicRevisionItem">,
  now: number,
): { title: string; items: Item[] } {
  return {
    title: `rev ${r.revision}`,
    items: [
      {
        id: "history.restore",
        label: `Restore rev ${r.revision}`,
        icon: RotateCcw,
        off: r.revision === now ? "It's the board now" : undefined,
        onPick: () => on.restore(r),
      },
    ],
  };
}

/** The Look chip (API 1.127, Preproduction frame 8): edit it in its panel, import a library Look, clear it. */
export function lookMenu(a: Act): { title: string; items: Item[] } {
  const l = a.doc.look_book;
  return {
    title: "Look",
    items: [
      {
        id: "look.edit",
        label: l ? "Edit look" : "Make a look",
        icon: Palette,
        off: a.look ? undefined : "Not here",
        onPick: () => a.look?.(),
      },
      {
        id: "look.import",
        label: "Import from Looks…",
        icon: Download,
        off: a.look ? undefined : "Not here",
        onPick: () => a.look?.("import"),
      },
      "-",
      {
        id: "look.clear",
        label: "Clear look",
        icon: Trash2,
        danger: true,
        off: l ? undefined : "No look yet",
        onPick: () => a.edit({ op: "look_book", set: null }),
      },
    ],
  };
}

/** API 1.127 (Own Look): Board / Own / Off for a frame, image or shot (a scene: Board / Own). Own copies the board's
 * Look when the block has none yet and opens its Look panel. */
function lookBookItems(a: Act, b: Block): MenuItem[] {
  const v = b.request.look_book;
  const set = (look_book: Block["request"]["look_book"]) =>
    a.edit({ op: "block", id: b.id, set: { request: withLook(b.request, look_book) } });
  const items: MenuItem[] = [
    {
      id: "block.look_book.board",
      label: "Board",
      checked: v === undefined || v === true,
      onPick: () => set(undefined),
    },
    {
      id: "block.look_book.own",
      label: "Own",
      checked: typeof v === "object",
      off: a.look ? undefined : "Not here",
      onPick: () => {
        if (typeof v !== "object")
          set(structuredClone(a.doc.look_book) ?? { words: "", palette: [], pictures: [] });
        a.look?.(undefined, b.id);
      },
    },
  ];
  if (b.kind !== "scene")
    items.push({
      id: "block.look_book.off",
      label: "Off",
      checked: v === false,
      onPick: () => set(false),
    });
  return items;
}

/** Where the Look panel writes: the board's Look (the look_book op) or a block's own (its request.look_book). */
export function lookTarget(a: Act, block?: string) {
  const b: Block | undefined = block ? a.doc.blocks.find((x) => x.id === block) : undefined;
  const l = b ? ownLook(b) : a.doc.look_book;
  const put = (next: LookBook) => {
    const { key, ...rest } = next;
    const v = key && rest.pictures.includes(key) ? next : rest;
    if (b) a.edit({ op: "block", id: b.id, set: { request: { ...b.request, look_book: v } } });
    else a.edit({ op: "look_book", set: v });
  };
  return { b, l, put };
}

/** A mood picture of the Look (API 1.127): make it the key (the only one sent to a model), remove it. */
export function moodMenu(
  a: Act,
  take: string,
  /** a block's own Look (API 1.127) in place of the board's */
  block?: string,
): { title: string; items: Item[] } {
  const { l, put: set } = lookTarget(a, block);
  const isKey = !!l && (l.key ?? l.pictures[0]) === take;
  return {
    title: isKey ? "Look · key" : "Look · picture",
    items: [
      {
        id: "look.key",
        label: "Make it the key",
        icon: KeyRound,
        off: isKey ? "It is the key" : undefined,
        onPick: () => l && set({ ...l, key: take }),
      },
      "-",
      {
        id: "look.remove_picture",
        label: "Remove picture",
        icon: X,
        danger: true,
        onPick: () => {
          if (!l) return;
          const { key, ...rest } = l;
          set({
            ...rest,
            pictures: l.pictures.filter((t) => t !== take),
            ...(key && key !== take ? { key } : {}),
          });
        },
      },
    ],
  };
}

/** API 1.127 (StoryboardPanels frame 3): a panel on the lane or in the frame dialog: Open, Redraw, Move earlier or
 * later, Use as first or last frame in › (the board's shots; greyed on a References shot, and with no Film take),
 * Delete (greyed on the only panel). */
export function panelMenu(a: Act, b: Block, id: string): { title: string; items: Item[] } {
  const ps = b.request.panels ?? [];
  const i = ps.findIndex((p) => p.id === id);
  const p = ps[i];
  const title = `${b.name.split(" · ")[0]} · panel ${i + 1}`;
  if (!p) return { title, items: [] };
  const set = (panels: typeof ps) =>
    a.edit({ op: "block", id: b.id, set: { request: { ...b.request, panels } } });
  const swap = (j: number) => {
    const next = [...ps];
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };
  const shots = a.doc.blocks.filter((x) => x.kind === "video");
  const film = p.takes?.film;
  const refsModel = (x: Block) => !!(a.kinds && modelOf(a.kinds, x.request)?.refs);
  const frameIn = (end: "first" | "last"): MenuItem => ({
    id: `panel.use_${end}`,
    label: end === "first" ? "Use as first frame in" : "Use as last frame in",
    icon: end === "first" ? ArrowUp : ArrowDown,
    off: !film ? "Draw its Film take first" : shots.length ? undefined : "No shots yet",
    items: shots.map((x) => ({
      id: `panel.use_${end}.${x.id}`,
      label: x.name,
      off: refsModel(x) ? "References takes panels as pictures" : undefined,
      checked: (() => {
        const r = x.request[end];
        return !!r && "panel" in r && r.block === b.id && r.panel === id;
      })(),
      onPick: () =>
        a.edit({
          op: "block",
          id: x.id,
          set: { request: { ...x.request, [end]: { block: b.id, part: "panel", panel: id } } },
        }),
    })),
  });
  // the next panel takes the deleted one's length (the last: the one before)
  const remove = () => {
    const next = ps.filter((x) => x.id !== id);
    const k = Math.min(i, next.length - 1);
    next[k] = { ...next[k], length: next[k].length + p.length };
    set(next);
  };
  return {
    title,
    items: [
      {
        id: "panel.open",
        label: "Open",
        icon: Eye,
        keys: key("Enter"),
        onPick: () => (a.openPanel ? a.openPanel(b.id, id) : a.open(b.id)),
      },
      // plan 54: a drawn panel only (an undrawn one sends its frame's run, not its own)
      ...(p && panelTake(b, p, a.takes)
        ? [
            {
              id: "panel.what_went_in",
              label: "What went in",
              icon: FileText,
              onPick: () => (a.whatWentIn ? a.whatWentIn(b.id, id) : a.open(b.id)),
            },
          ]
        : []),
      gate(a, {
        id: "panel.redraw",
        label: "Redraw",
        icon: RefreshCw,
        keys: "R",
        onPick: () => (a.draw ? a.draw(b.id, [id]) : a.run([b.id])),
      }),
      {
        id: "panel.move_earlier",
        label: "Move earlier",
        icon: ArrowUp,
        keys: "[",
        off: i === 0 ? "It is the first" : undefined,
        onPick: () => swap(i - 1),
      },
      {
        id: "panel.move_later",
        label: "Move later",
        icon: ArrowDown,
        keys: "]",
        off: i === ps.length - 1 ? "It is the last" : undefined,
        onPick: () => swap(i + 1),
      },
      "-",
      frameIn("first"),
      frameIn("last"),
      "-",
      {
        id: "panel.delete",
        label: "Delete",
        icon: X,
        keys: key("Delete"),
        danger: true,
        off: ps.length < 2 ? "A frame keeps one panel" : undefined,
        onPick: remove,
      },
    ],
  };
}

// ------------------------------------------------------------------ the script (API 1.127, plan 51 phase 4)

const importScriptItem = (a: Act): MenuItem => ({
  id: "lane.import_script",
  label: "Import script…",
  icon: FileUp,
  off: a.importScript ? undefined : "Comes with the board",
  onPick: () => a.importScript?.(),
});

/** A scene (Preproduction frame 8): Break down (the Assistant), Make frames, Edit script, Delete. */
export function sceneMenu(a: Act, b: Block): { title: string; items: Item[] } {
  const frames = makeFrameOps(a.doc, b);
  return {
    title: b.name,
    items: [
      {
        id: "scene.break_down",
        label: "Break down",
        icon: WandSparkles,
        meta: "Assistant",
        off: a.breakDown ? undefined : "Needs the Assistant",
        onPick: () => a.breakDown?.(b.id),
      },
      {
        id: "scene.make_frames",
        label: "Make frames",
        icon: kindIcon("frame"),
        off: "error" in frames ? frames.error : undefined,
        onPick: () => "error" in frames || a.edit(frames),
      },
      {
        id: "scene.edit",
        label: "Edit script",
        icon: PencilLine,
        keys: key("Enter"),
        onPick: () => a.open(b.id),
      },
      { id: "block.look_book", label: "Look", icon: Palette, items: lookBookItems(a, b) },
      "-",
      {
        id: "scene.delete",
        label: "Delete",
        icon: Trash2,
        keys: key("Delete"),
        danger: true,
        onPick: () => a.edit({ op: "delete", ids: [b.id], mode: a.mode }),
      },
    ],
  };
}

/** The Script lane's header: Rename, Import script, Hide, Delete (it stays the first lane: no moves). */
function scriptLaneMenu(a: Act, lane: Lane): { title: string; items: Item[] } {
  const n = inLane(a.doc, lane.id).length;
  return {
    title: `Lane · ${lane.name}`,
    items: [
      { id: "lane.rename", label: "Rename", icon: PencilLine, onPick: () => a.rename(lane.id) },
      importScriptItem(a),
      {
        id: "lane.hide",
        label: "Hide",
        icon: EyeOff,
        onPick: () => a.edit({ op: "lane", id: lane.id, set: { hidden: true } }),
      },
      "-",
      {
        id: "lane.delete",
        label: "Delete lane",
        icon: Trash2,
        meta: n ? `${n} scene${n === 1 ? "" : "s"}` : undefined,
        danger: true,
        onPick: () => a.edit({ op: "lane_delete", id: lane.id }),
      },
    ],
  };
}

/** plan 62 MD1: what a stage's run does now: the things left to do and how they go (none: nothing to run, and why). */
export function stageWork(a: Act, id: Stage["id"]): { n: number; off?: string; go: () => void } {
  const d = a.doc;
  const none = (off: string) => ({ n: 0, off, go: () => undefined });
  if (id === "breakdown") {
    // the Assistant breaks one scene down at a time
    const left = scenesOf(d).filter((s) => !s.request.refs?.length);
    if (!a.breakDown) return none("Comes with the Assistant");
    if (!left.length) return none(scenesOf(d).length ? "Every scene is broken down" : "No scenes");
    return { n: left.length, go: () => a.breakDown!(left[0].id) };
  }
  if (id === "sheets") {
    const left = d.assets.filter((x) => x.kind !== "freeform" && !sheetTake(x));
    if (!a.views) return none(a.runOff ?? RUNS_OFF);
    if (!left.length) return none(d.assets.length ? "Every asset has a sheet" : "No assets");
    return { n: left.length, go: () => left.forEach((x) => a.views!(x.id, [])) };
  }
  if (id === "storyboard") {
    const left = onOnly(d, d.blocks).filter(
      (b) =>
        b.kind === "frame" &&
        (b.request.panels ?? []).some((p) => !panelTake(b, p, a.takes, lookOf(b))),
    );
    if (!a.draw) return none(a.runOff ?? RUNS_OFF);
    if (!left.length)
      return none(d.blocks.some((b) => b.kind === "frame") ? "Every panel is drawn" : "No frames");
    return { n: left.length, go: () => left.forEach((b) => a.draw!(b.id)) };
  }
  if (id === "shots") {
    const left = onOnly(d, d.blocks).filter(
      (b) => b.kind === "video" && !["done", "running"].includes(statusOf(d, b, a.takes).s),
    );
    if (a.runOff) return none(a.runOff);
    if (!left.length)
      return none(d.blocks.some((b) => b.kind === "video") ? "Every shot is done" : "No shots");
    return { n: left.length, go: () => a.run(left.map((b) => b.id)) };
  }
  return none("Nothing to run");
}

/** plan 62 MD1: a stage (the stage chip's list, its page's ⋯): Open its page, Run this stage. */
export function stageMenu(a: Act, id: Stage["id"]): { title: string; items: Item[] } {
  const s = stages(a.doc, (b) => statusOf(a.doc, b, a.takes).s === "done", String).find(
    (x) => x.id === id,
  );
  const w = stageWork(a, id);
  return {
    title: s?.name ?? "Stage",
    items: [
      {
        id: "stage.open",
        label: "Open",
        icon: Maximize2,
        off: a.stage ? undefined : "Comes with the board",
        onPick: () => a.stage?.(id),
      },
      {
        id: "stage.run",
        label: "Run this stage",
        icon: Play,
        meta: w.n ? String(w.n) : undefined,
        off: w.off,
        onPick: w.go,
      },
    ],
  };
}

/** plan 62 MD6: a colour of the Look (the board's, or a block's own): Remove. */
export function colourMenu(a: Act, i: number, block?: string): { title: string; items: Item[] } {
  const { l, put } = lookTarget(a, block);
  const c = l?.palette[i];
  return {
    title: c ? `Colour · ${c.name}` : "Colour",
    items: [
      {
        id: "look.remove_colour",
        label: "Remove",
        icon: X,
        danger: true,
        off: c ? undefined : "No such colour",
        onPick: () => l && put({ ...l, palette: l.palette.filter((_, j) => j !== i) }),
      },
    ],
  };
}
