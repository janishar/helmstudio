// The Mixer's right-click menus (board docs/mock/MixerBoard.dc.html MX3 and MX5, MixerBusesBoard BU3 and BU5, the
// shared ContextMenu) and the same menus as the Assistant's `menu` and `press` (tools/actions.json screen `mixer`, plan
// 46). Each item has its written id; `mixerPress` builds the menu again with an Act whose edits wait for the
// Assistant's card (Apply) and whose deletes ask with the delete card.
import {
  AudioLines,
  Copy,
  FolderOpen,
  Library,
  ListChecks,
  Palette,
  PanelBottom,
  PanelRight,
  Pencil,
  Plus,
  Power,
  Repeat,
  Scissors,
  Send,
  Sparkles,
  Trash2,
  Ungroup,
  Upload,
  Wand2,
} from "lucide-react";
import { mod, type Item, type MenuItem } from "@/components/context-menu";
import { deleteCard, done, failed, type Asked, type Outcome } from "@/lib/assistant";
import { findItem, pick, refusal } from "@/lib/menu-press";
import { BAND_ICONS } from "@/components/mixer/strips";
import { peekTake } from "@/lib/take-cache";
import {
  BAND_TYPES,
  COLOURS,
  COLOUR_ORDER,
  DEFAULTS,
  LUFS,
  NOTES,
  NEW_SEND,
  clipEnd,
  dbText,
  find,
  freshId,
  lanesOf,
  lengthOf,
  loopOps,
  loopRoom,
  loops,
  ms,
  regensOn,
  regenModel,
  YUE2_FLOWS,
  songOf,
  yue2CoverNow,
  resetOp,
  sectionSpans,
  versionWord,
  clipVersions,
  RESET_STRETCH_FIRST,
  readyStretches,
  stretchOf,
  stretchOp,
  stretchText,
  type Clip,
  stripOf,
  type Bus,
  type EQ,
  type Effect,
  type FxType,
  type Lane,
  type Mix,
  type MixDoc,
  type Op,
  type Range,
  type RegenMode,
  type Section,
  type Strip,
  type Track,
  type MixerOff,
} from "@/lib/mixer";

/** Not built yet. */
export const NOT_YET = "Not ready yet";

/** What the menus act through: the page's own entry points. */
export type Act = {
  mix: Pick<Mix, "id" | "name" | "revision" | "takes" | "versions" | "regens" | "stretches">;
  /** plan 70: the Mixer's models the caller turned off (lib/mixer mixerOff): their items greyed with why */
  modelsOff?: MixerOff;
  doc: MixDoc;
  playhead: number;
  sel: string[];
  edit: (ops: Op[]) => void;
  select: (ids: string[]) => void;
  rename: (what: "mix" | "track" | "section" | "bus", id: string, name: string) => void;
  /** asks a name (the name dialog), then renames */
  askRename: (what: "mix" | "track" | "section" | "bus", id: string) => void;
  /** deletes the mix: asks first, unless `now` (the Assistant's delete card asked) */
  remove: (now?: boolean) => void;
  gallery: () => void;
  create: () => void;
  exportOpen: () => void;
  sendOpen: (stems: boolean) => void;
  /** Send to Magic (plan 64 "Send to Magic, small") */
  magicOpen: () => void;
  versions: () => void;
  showTake: (take: string) => void;
  /** the open lanes, by strip (a track, group or FX bus) */
  lanes: Record<string, Lane>;
  openLane: (strip: string, lane: Lane | null) => void;
  loop: string | null;
  setLoop: (section: string | null) => void;
  ab: "mix" | "master";
  setAB: (ab: "mix" | "master") => void;
  copied: { fx: Effect; value: unknown } | null;
  copy: (fx: Effect, value: unknown) => void;
  /** opens Split stems (MX2) on a take, or with none picked */
  split: (take?: string) => void;
  panels: Panels;
  /** plan 66: the range on a lane (RG1), set or cleared */
  range: Range | null;
  setRange: (r: Range | null) => void;
  /** opens Regenerate (RG2) on clips: a range, or none for the whole clip */
  regen: (mode: RegenMode, clips: string[], span: { from: number; to: number } | null) => void;
  /** the tracks' zoom: Zoom out, Zoom in, Fit (the Timeline's items) */
  zoom: Item[];
  /** Snapping (N; alpha.16 row 3): the player bar's magnet, its key and the ruler menu's item */
  snapping: MenuItem;
  /** plan 85 (XR6-XR8): opens Stretch and pitch… on a clip; stops a running stretch (its job cancelled, the stretch
   * off), starts a failed one again, deletes a source's unused versions (asks first) */
  stretch?: {
    open: (clip: string) => void;
    stop: (clip: string) => void;
    retry: (clip: string) => void;
    deleteUnused: (take: string) => void;
  };
};

/** The Snapping item: the magnet's button, N and the ruler menu share it (the Timeline's ruler.snapping). */
export const snapItem = (on: boolean, toggle: () => void): MenuItem => ({
  id: "ruler.snapping",
  label: "Snapping",
  keys: "N",
  checked: on,
  onPick: toggle,
});

/** The ruler and an empty lane (board MX11): Snapping, then Zoom in, Zoom out, Fit. */
export const rulerMenu = (a: Act): Item[] => [
  a.snapping,
  "-",
  ...["zoom.in", "zoom.out", "zoom.fit"].flatMap((id) =>
    a.zoom.filter((i) => i && i !== "-" && i.id === id),
  ),
];

/** The Inspector (right) and the console (bottom), shown or hidden (board MX9, like Timeline's side panel). */
export type Panels = {
  inspector: boolean;
  console: boolean;
  toggle: (p: "inspector" | "console") => void;
};

/** The two panel toggles: the header's buttons, their keys and the mix menu's items. */
export const panelItems = (p: Panels): Item[] => [
  {
    id: "mix.inspector",
    label: "Inspector",
    icon: PanelRight,
    keys: "I",
    checked: p.inspector,
    onPick: () => p.toggle("inspector"),
  },
  {
    id: "mix.console",
    label: "Console",
    icon: PanelBottom,
    keys: "C",
    checked: p.console,
    onPick: () => p.toggle("console"),
  },
];

const count = (d: MixDoc, kind: "fx" | "group") => d.buses.filter((b) => b.kind === kind).length;
const FX_FULL = "4 FX buses at most";
const GROUPS_FULL = "4 groups at most";
/** A new bus's op with its id picked now (so a route or send can name it in the same edit). */
const newBus = (d: MixDoc, kind: "fx" | "group", effect?: FxType): [string, Op] => {
  const id = freshId(d, "b");
  return [
    id,
    {
      op: "bus_add",
      bus: { id, kind, ...(effect && { effect: { type: effect } }) },
    },
  ];
};
const FX_ADD: [FxType, string][] = [
  ["reverb", "Reverb bus"],
  ["delay", "Delay bus"],
  ["chorus", "Chorus bus"],
];

// ------------------------------------------------------------------ mix and Add

/** New part's clip (API 1.156, board RG6 Add +): the picked music clip, else the first under the playhead, else the
 * first music clip. */
function partClip(a: Act): Clip | undefined {
  const music = (c: Clip | undefined) => !!c && a.mix.takes[c.take_id]?.sound === "music";
  const picked = a.sel.map((id) => find(a.doc, id).clip).find(music);
  const all = a.doc.tracks.flatMap((t) => t.clips).filter(music);
  return picked ?? all.find((c) => c.at <= a.playhead && a.playhead < clipEnd(c)) ?? all[0];
}

/** The tracks' adds (MX2): Add from Gallery, From Create, Split stems, Empty track. */
function trackAdds(a: Act): Item[] {
  const full = a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined;
  return [
    {
      id: "mix.add_from_gallery",
      label: "Add from Gallery",
      icon: Library,
      off: full,
      onPick: a.gallery,
    },
    { id: "mix.from_create", label: "From Create", icon: Sparkles, onPick: a.create },
    {
      id: "mix.split_stems",
      label: "Split stems",
      icon: AudioLines,
      off: full ?? a.modelsOff?.split,
      onPick: () => a.split(),
    },
    {
      id: "mix.empty_track",
      label: "Empty track",
      icon: Plus,
      off: full,
      onPick: () =>
        a.edit([
          {
            op: "track_add",
            track: { id: freshId(a.doc, "t"), name: `Track ${a.doc.tracks.length + 1}` },
          },
        ]),
    },
  ];
}

/** The tracks and groups picked (Group selected). */
const pickedStrips = (a: Act) =>
  a.sel.filter(
    (id) =>
      a.doc.tracks.some((t) => t.id === id) ||
      a.doc.buses.some((b) => b.id === id && b.kind === "group"),
  );

/** The + menu (BU3, RG6): Track ›, New part, Reverb bus, Delay bus, Chorus bus, Group, Group selected. */
export function addMenu(a: Act): Item[] {
  const picked = pickedStrips(a);
  const pc = partClip(a);
  return [
    { id: "mix.add.track", label: "Track", icon: Plus, items: trackAdds(a) },
    {
      id: "mix.new_part",
      label: "New part",
      icon: Wand2,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : pc ? a.modelsOff?.ace : "No music",
      onPick: () => pc && a.regen("new_part", [pc.id], repaintSpan(a, pc)),
    },
    "-",
    ...FX_ADD.map(([fx, label]) => ({
      id: `mix.add.${fx}_bus`,
      label,
      off: count(a.doc, "fx") >= 4 ? FX_FULL : undefined,
      onPick: () => a.edit([newBus(a.doc, "fx", fx)[1]]),
    })),
    {
      id: "mix.add.group",
      label: "Group",
      keys: mod("G"),
      off: count(a.doc, "group") >= 4 ? GROUPS_FULL : undefined,
      onPick: () => a.edit([newBus(a.doc, "group")[1]]),
    },
    "-",
    {
      id: "mix.group_selected",
      label: "Group selected",
      off:
        count(a.doc, "group") >= 4
          ? GROUPS_FULL
          : picked.length
            ? undefined
            : "Select tracks first",
      onPick: () => {
        const [id, op] = newBus(a.doc, "group");
        a.edit([op, { op: "route", tracks: picked, to: id }]);
      },
    },
  ];
}

/** The mix's own menu (its name; Export ▾ shows the Send part). */
export function mixMenu(a: Act): Item[] {
  const empty = !a.doc.tracks.some((t) => t.clips.length) ? "Nothing to play" : undefined;
  return [
    ...addMenu(a),
    "-",
    { id: "mix.export", label: "Export…", icon: Upload, off: empty, onPick: a.exportOpen },
    {
      id: "mix.send_to_timeline",
      label: "Send to Timeline",
      icon: Send,
      off: empty,
      onPick: () => a.sendOpen(false),
    },
    {
      id: "mix.send_stems",
      label: "Send stems to Timeline",
      off: empty,
      onPick: () => a.sendOpen(true),
    },
    { id: "mix.send_to_magic", label: "Send to Magic", off: empty, onPick: a.magicOpen },
    "-",
    { id: "mix.rename", label: "Rename", icon: Pencil, onPick: () => a.askRename("mix", a.mix.id) },
    { id: "mix.versions", label: "Versions", onPick: a.versions },
    "-",
    ...panelItems(a.panels),
    ...a.zoom,
    "-",
    { id: "mix.delete", label: "Delete mix", icon: Trash2, danger: true, onPick: () => a.remove() },
  ];
}

// ------------------------------------------------------------------ strip

/** Why a clip cannot be made again (plan 66): a voice or sound take, or one already running on it. Its models being
 * off greys each mode on its own (modeOff). */
function regenOff(a: Act, c: Clip | undefined): string | undefined {
  if (!c) return "No clip";
  if (c.stretch) return RESET_STRETCH_FIRST;
  if (a.mix.takes[c.take_id]?.sound !== "music") return "Music only";
  if (regensOn(a.mix, c.id).some((g) => g.state === "running")) return "Running";
}

/** The range on clip c, if one is drawn there. */
const rangeOn = (a: Act, c: Clip) =>
  a.range?.clips.includes(c.id) ? { from: a.range.from, to: a.range.to } : null;

/** Repaint's range when none is drawn: the section under the playhead within the clip, else 16 s from the playhead
 * (or the clip's start); Regenerate checks 3-90 s. */
export function repaintSpan(a: Act, c: Clip): { from: number; to: number } {
  const on = rangeOn(a, c);
  if (on) return on;
  const end = clipEnd(c);
  const ph = a.playhead >= c.at && a.playhead < end ? a.playhead : c.at;
  const s = sectionSpans(a.doc, lengthOf(a.doc)).find((x) => x.from <= ph && ph < x.to);
  const from = s ? Math.max(c.at, s.from) : ph;
  return { from, to: Math.min(end, s ? s.to : from + 16, from + 90) };
}

/** Plan 70 (RG7): the model a mode runs on clip c (YuE2 for a YuE2 song's whole New take and Cover, else ACE-Step,
 * lib/mixer regenModel) and its off reason, if the caller turned it off. */
const modeOff = (a: Act, mode: RegenMode, c: Clip | undefined) => {
  const song = songOf(c && a.mix.takes[c.take_id], "song");
  const yue = !!song && YUE2_FLOWS.includes(peekTake(song)?.made_with?.workflow_id ?? "");
  const span = mode === "repaint" || mode === "new_part" || !!(c && rangeOn(a, c));
  const m = regenModel(mode, yue, yue2CoverNow(), span);
  return { m, off: a.modelsOff?.[m] };
};

/** Regenerate part › Repaint section · Cover · New take · New part (RG4, RG6), on clip c. */
const regen = (a: Act, p: string, c: Clip | undefined): MenuItem[] => {
  const no = regenOff(a, c);
  const on = (mode: RegenMode) => modeOff(a, mode, c);
  const yue2 = (mode: RegenMode) => (on(mode).m === "yue2" ? "YuE2" : undefined);
  const go = (mode: RegenMode) => () =>
    c &&
    a.regen(
      mode,
      [c.id],
      mode === "repaint" || mode === "new_part" ? repaintSpan(a, c) : rangeOn(a, c),
    );
  // plan 69 (ContextMenus 32): on a YuE2 song, Cover and New take run YuE2 (Cover only where YuE2 Cover is offered)
  return [
    {
      id: `${p}.regenerate.repaint`,
      label: "Repaint section",
      off: no ?? on("repaint").off,
      onPick: go("repaint"),
    },
    {
      id: `${p}.regenerate.cover`,
      label: "Cover",
      meta: yue2("cover"),
      off: no ?? on("cover").off,
      onPick: go("cover"),
    },
    {
      id: `${p}.regenerate.new_take`,
      label: "New take",
      meta: yue2("new_take"),
      off: no ?? on("new_take").off,
      onPick: go("new_take"),
    },
    {
      id: `${p}.regenerate.new_part`,
      label: "New part",
      off: no ?? (a.doc.tracks.length >= 16 ? "16 tracks at most" : on("new_part").off),
      onPick: go("new_part"),
    },
  ];
};
/** The Regenerate part › item itself, greyed with the reason (RG4 "Music only"; RG7 every item's model off). */
export const regenItem = (a: Act, p: string, c: Clip | undefined): Item => {
  const items = regen(a, p, c);
  return {
    id: `${p}.regenerate`,
    label: "Regenerate part",
    off:
      regenOff(a, c) ??
      (items.every((x) => x.off) ? [...new Set(items.map((x) => x.off))].join(" · ") : undefined),
    items,
  };
};

/** The track's clip under the playhead, else its first. */
export const clipUnder = (t: Track, at: number) =>
  t.clips.find((c) => c.at <= at && at < clipEnd(c)) ?? t.clips[0];

const colourItems = (p: string, colour: string | undefined, set: (c: string | null) => void) =>
  COLOUR_ORDER.map((c) => ({
    id: `${p}.colour.${c}`,
    label: c[0].toUpperCase() + c.slice(1),
    meta: COLOURS[c][0],
    checked: colour === c,
    onPick: () => set(colour === c ? null : c),
  }));

/** Output › (BU3, BU7): Master, the groups (one that would loop greyed), New group. A track's or a group's. */
function outputItems(a: Act, p: string, s: Strip): Item[] {
  const self = a.doc.buses.find((b) => b.id === s.id);
  return [
    {
      id: `${p}.output.master`,
      label: "Master",
      checked: !s.out,
      onPick: () => a.edit([{ op: "route", tracks: [s.id], to: null }]),
    },
    ...a.doc.buses
      .filter((g) => g.kind === "group" && g.id !== s.id)
      .map((g): MenuItem => ({
        id: `${p}.output.${g.id}`,
        label: g.name,
        checked: s.out === g.id,
        ...(self && loops(a.doc, g, self) && { off: "That makes a loop", meta: "Loop" }),
        onPick: () => a.edit([{ op: "route", tracks: [s.id], to: g.id }]),
      })),
    "-",
    {
      id: `${p}.output.new_group`,
      label: "New group",
      off: count(a.doc, "group") >= 4 ? GROUPS_FULL : undefined,
      onPick: () => {
        const [id, op] = newBus(a.doc, "group");
        a.edit([op, { op: "route", tracks: [s.id], to: id }]);
      },
    },
  ];
}

/** Send to › (BU3): each FX bus (on: ticked, its dB), then a new reverb, delay or chorus bus with a send to it. */
function sendItems(a: Act, s: Strip): Item[] {
  return [
    ...a.doc.buses
      .filter((b) => b.kind === "fx")
      .map((b) => {
        const x = s.sends?.[b.id];
        return {
          id: `strip.send.${b.id}`,
          label: b.name,
          meta: x?.on ? dbText(x.send_db) : undefined,
          checked: !!x?.on,
          onPick: () =>
            a.edit([
              { op: "send", from: s.id, bus: b.id, set: x ? { on: !x.on } : { ...NEW_SEND } },
            ]),
        };
      }),
    "-",
    ...FX_ADD.map(([fx]) => ({
      id: `strip.send.new_${fx}_bus`,
      label: `New ${fx} bus`,
      off: count(a.doc, "fx") >= 4 ? FX_FULL : undefined,
      onPick: () => {
        const [id, op] = newBus(a.doc, "fx", fx);
        a.edit([op, { op: "send", from: s.id, bus: id, set: { ...NEW_SEND } }]);
      },
    })),
  ];
}

/** A track strip (MX3, BU3): Rename, Colour ›, Duplicate, Output ›, Send to ›, Split stems, Regenerate part ›, Show
 * in Gallery, Turn off, Delete. */
export function stripMenu(a: Act, t: Track): Item[] {
  const take = t.clips[0]?.take_id;
  return [
    { id: "strip.rename", label: "Rename", icon: Pencil, onPick: () => a.askRename("track", t.id) },
    {
      id: "strip.colour",
      label: "Colour",
      icon: Palette,
      items: colourItems("strip", t.colour, (c) =>
        a.edit([{ op: "track", id: t.id, set: { colour: c as Track["colour"] | null } }]),
      ),
    },
    {
      id: "strip.duplicate",
      label: "Duplicate",
      icon: Copy,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined,
      onPick: () => a.edit([{ op: "track_duplicate", id: t.id }]),
    },
    { id: "strip.output", label: "Output", items: outputItems(a, "strip", t) },
    { id: "strip.send", label: "Send to", items: sendItems(a, t) },
    {
      id: "strip.split_stems",
      label: "Split stems",
      icon: AudioLines,
      off: !take
        ? "No take on it"
        : t.stem || a.mix.takes[take]?.stem
          ? "Already a stem"
          : a.modelsOff?.split,
      onPick: () => take && a.split(take),
    },
    regenItem(a, "strip", clipUnder(t, a.playhead)),
    {
      id: "strip.show_in_gallery",
      label: "Show in Gallery",
      icon: FolderOpen,
      off: take ? undefined : "No take on it",
      onPick: () => take && a.showTake(take),
    },
    {
      id: "strip.turn_off",
      label: t.off ? "Turn on" : "Turn off",
      icon: Power,
      onPick: () => a.edit([{ op: "track", id: t.id, set: { off: !t.off } }]),
    },
    "-",
    {
      id: "strip.delete",
      label: "Delete",
      icon: Trash2,
      keys: "⌫",
      danger: true,
      onPick: () => a.edit([{ op: "track_delete", id: t.id }]),
    },
  ];
}

/** An FX bus (BU3): Rename, Colour ›, Effect ›, Mute, Automation, Turn off, Delete bus. A group: Rename, Colour ›,
 * Select tracks, Output ›, Mute, Solo, Automation, Turn off, Ungroup, Delete bus. */
export function busMenu(a: Act, b: Bus): Item[] {
  const set = (s: object): Op => ({ op: "bus", id: b.id, set: s });
  const fx = b.kind === "fx";
  const e = b.effect;
  const effect = (id: string, label: string, to: object, on: boolean) => ({
    id: `bus.effect.${id}`,
    label,
    checked: on,
    onPick: () => a.edit([set({ effect: to })]),
  });
  const under = [...a.doc.tracks, ...a.doc.buses].filter((s) => s.out === b.id).map((s) => s.id);
  return [
    { id: "bus.rename", label: "Rename", icon: Pencil, onPick: () => a.askRename("bus", b.id) },
    {
      id: "bus.colour",
      label: "Colour",
      icon: Palette,
      items: colourItems("bus", b.colour, (c) => a.edit([set({ colour: c })])),
    },
    fx && {
      id: "bus.effect",
      label: "Effect",
      items: [
        ...(["room", "hall", "plate"] as const).map((r) =>
          effect(
            `reverb_${r}`,
            `Reverb · ${r[0].toUpperCase()}${r.slice(1)}`,
            { type: "reverb", room: r },
            e?.type === "reverb" && e.room === r,
          ),
        ),
        "-",
        ...NOTES.slice(0, 3).map((n) =>
          effect(
            `delay_${n.replace("/", "_").replace(".", "d")}`,
            `Delay · ${n}`,
            { type: "delay", note: n },
            e?.type === "delay" && e.note === n,
          ),
        ),
        "-",
        effect("chorus", "Chorus", { type: "chorus" }, e?.type === "chorus"),
      ],
    },
    !fx && {
      id: "bus.select_tracks",
      label: "Select tracks",
      icon: ListChecks,
      off: under.length ? undefined : "No tracks in it",
      onPick: () => a.select(under),
    },
    !fx && { id: "bus.output", label: "Output", items: outputItems(a, "bus", b) },
    "-",
    {
      id: "bus.mute",
      label: b.mute ? "Unmute" : "Mute",
      keys: "M",
      onPick: () => a.edit([set({ mute: !b.mute })]),
    },
    !fx && {
      id: "bus.solo",
      label: b.solo ? "Unsolo" : "Solo",
      keys: "S",
      onPick: () => a.edit([set({ solo: !b.solo })]),
    },
    {
      id: "bus.automation",
      label: "Automation",
      keys: "A",
      checked: !!a.lanes[b.id],
      onPick: () => a.openLane(b.id, a.lanes[b.id] ? null : "volume"),
    },
    {
      id: "bus.turn_off",
      label: b.off ? "Turn on" : "Turn off",
      icon: Power,
      onPick: () => a.edit([set({ off: !b.off })]),
    },
    "-",
    !fx && {
      id: "bus.ungroup",
      label: "Ungroup",
      icon: Ungroup,
      onPick: () => a.edit([{ op: "bus_delete", id: b.id }]),
    },
    {
      id: "bus.delete",
      label: "Delete bus",
      icon: Trash2,
      keys: "⌫",
      danger: true,
      onPick: () => a.edit([{ op: "bus_delete", id: b.id }]),
    },
  ];
}

/** A send (BU3: its LED row or Inspector row): Post-fader, Pre-fader, Automation, Turn off. */
export function sendMenu(a: Act, s: Strip, bus: Bus): Item[] {
  const x = s.sends?.[bus.id];
  const set = (v: object | null): Op => ({ op: "send", from: s.id, bus: bus.id, set: v });
  const lane: Lane = `send:${bus.id}`;
  return [
    {
      id: "send.post",
      label: "Post-fader",
      checked: !!x && !x.pre,
      onPick: () => a.edit([set(x ? { pre: false } : { ...NEW_SEND })]),
    },
    {
      id: "send.pre",
      label: "Pre-fader",
      checked: !!x?.pre,
      onPick: () => a.edit([set(x ? { pre: true } : { ...NEW_SEND, pre: true })]),
    },
    "-",
    {
      id: "send.automation",
      label: "Automation",
      keys: "A",
      checked: a.lanes[s.id] === lane,
      onPick: () => a.openLane(s.id, a.lanes[s.id] === lane ? null : lane),
    },
    {
      id: "send.turn_off",
      label: x?.on ? "Turn off" : "Turn on",
      icon: Power,
      onPick: () => a.edit([set(x ? { on: !x.on } : { ...NEW_SEND })]),
    },
  ];
}
// ------------------------------------------------------------------ clip

/** A clip (MX3): Split at playhead, Fade ›, Duplicate, Loop ›, Regenerate part ›, Show in Gallery, Delete. */
export function clipMenu(a: Act, clipId: string): Item[] {
  const { clip: c } = find(a.doc, clipId);
  if (!c) return [];
  const inside = a.playhead > c.at + 0.01 && a.playhead < clipEnd(c) - 0.01;
  const len = clipEnd(c) - c.at;
  const max = Math.min(10, Math.floor(len * 10) / 10);
  const toEnd = loopRoom(a.doc, c.id, lengthOf(a.doc));
  const fade = (side: "in" | "out") => ({
    id: `clip.fade.${side}`,
    label: side === "in" ? "Fade in" : "Fade out",
    meta: c[`fade_${side}`] ? `${c[`fade_${side}`]} s` : undefined,
    seconds: {
      title: side === "in" ? "Fade in" : "Fade out",
      value: c[`fade_${side}`] ?? 1,
      picks: [0.5, 1, 2, 4].filter((s) => s <= max),
      max,
      note: "",
      onSet: (s: number) =>
        a.edit([{ op: "clip", id: c.id, set: { [`fade_${side}`]: s || null } }]),
    },
  });
  const show: Item = {
    id: "clip.show_in_gallery",
    label: "Show in Gallery",
    icon: FolderOpen,
    onPick: () => a.showTake(c.take_id),
  };
  // plan 85 (XR11, ContextMenus 39): a stretch running or failed has its own short menu
  const st = stretchOf(a.mix, c);
  if (st?.state === "running")
    return [
      {
        id: "clip.stretch.stop",
        label: "Stop stretch",
        onPick: () => a.stretch?.stop(c.id),
      },
      regenItem(a, "clip", c),
      show,
    ];
  if (st?.state === "failed")
    return [
      {
        id: "clip.stretch.retry",
        label: "Retry",
        meta: st.error,
        onPick: () => a.stretch?.retry(c.id),
      },
      {
        id: "clip.stretch.original",
        label: "Original",
        onPick: () => a.edit([stretchOp(c.id, null)]),
      },
      show,
    ];
  return [
    {
      id: "clip.split",
      label: "Split at playhead",
      icon: Scissors,
      keys: "S",
      off: inside ? undefined : "Playhead outside the clip",
      onPick: () => a.edit([{ op: "clip_split", id: c.id, at: ms(a.playhead) }]),
    },
    {
      id: "clip.fade",
      label: "Fade",
      items: [
        fade("in"),
        fade("out"),
        {
          id: "clip.fade.remove",
          label: "No fades",
          off: c.fade_in || c.fade_out ? undefined : "No fades",
          onPick: () => a.edit([{ op: "clip", id: c.id, set: { fade_in: null, fade_out: null } }]),
        },
      ],
    },
    {
      id: "clip.stretch",
      label: "Stretch and pitch…",
      onPick: () => a.stretch?.open(c.id),
    },
    stretchItem(a, c),
    {
      id: "clip.duplicate",
      label: "Duplicate",
      icon: Copy,
      onPick: () => a.edit([{ op: "clip_duplicate", id: c.id }]),
    },
    {
      id: "clip.loop",
      label: "Loop",
      icon: Repeat,
      items: [
        ...[2, 4, 8].map((n) => ({
          id: `clip.loop.${n}`,
          label: `×${n}`,
          off: loopRoom(a.doc, c.id) < n ? "Next clip in the way" : undefined,
          onPick: () => a.edit(loopOps(a.doc, c.id, n)),
        })),
        {
          id: "clip.loop.end",
          label: "To end",
          meta: toEnd > 1 ? `×${toEnd}` : undefined,
          off: toEnd > 1 ? undefined : "No room",
          onPick: () => a.edit(loopOps(a.doc, c.id, toEnd)),
        },
      ],
    },
    regenItem(a, "clip", c),
    versionsItem(a, c),
    show,
    "-",
    {
      id: "clip.delete",
      label: "Delete",
      icon: Trash2,
      keys: "⌫",
      danger: true,
      onPick: () => a.edit([{ op: "clip_delete", ids: [c.id] }]),
    },
  ];
}

/** Stretch › Original · the ready versions made of its take ("120% · +2 st ✓") · Delete unused… (XR11). The rows of
 * versions share their id (actions.json `clip.stretch.version`): press picks one by its label as `value`. The
 * submenu shares `clip.stretch` (press finds Stretch and pitch… first). */
function stretchItem(a: Act, c: Clip): Item {
  const vs = readyStretches(a.mix, c.take_id);
  const on = (v: { ratio: number; semitones: number; formants: boolean }) =>
    !!c.stretch &&
    Math.abs(c.stretch.ratio - v.ratio) < 5e-4 &&
    Math.abs(c.stretch.semitones - v.semitones) < 5e-3 &&
    c.stretch.formants === v.formants;
  return {
    id: "clip.stretch",
    label: "Stretch",
    items: [
      {
        id: "clip.stretch.original",
        label: "Original",
        checked: !c.stretch,
        onPick: c.stretch ? () => a.edit([stretchOp(c.id, null)]) : undefined,
        off: c.stretch ? undefined : "Original now",
      },
      ...vs.map((v): MenuItem => ({
        id: "clip.stretch.version",
        label: stretchText(v),
        checked: on(v),
        onPick: on(v)
          ? undefined
          : () =>
              a.edit([
                stretchOp(c.id, { ratio: v.ratio, semitones: v.semitones, formants: v.formants }),
              ]),
        off: on(v) ? "Playing" : undefined,
      })),
      "-",
      {
        id: "clip.stretch.delete_unused",
        label: "Delete unused…",
        danger: true,
        off: vs.length ? undefined : "None made",
        onPick: () => a.stretch?.deleteUnused(c.take_id),
      },
    ],
  };
}

/** Versions › Original · Take n ✓ · Back to original (RG4): only when the clip's take has more than itself; a pick
 * saves it (the `clip` op's take_id; ⌘Z takes it back). */
function versionsItem(a: Act, c: Clip): Item {
  const vs = clipVersions(a.mix, a.doc, c);
  if (vs.length < 2) return null;
  const pickV = (v: string) => () => a.edit([{ op: "clip", id: c.id, set: { take_id: v } }]);
  return {
    id: "clip.versions",
    label: "Versions",
    items: [
      ...vs.map((v, i) => ({
        id: `clip.versions.${i + 1}`,
        label: versionWord(i),
        checked: v === c.take_id,
        onPick: v === c.take_id ? undefined : pickV(v),
      })),
      "-",
      {
        id: "clip.versions.original",
        label: "Back to original",
        off: vs[0] === c.take_id ? "Original now" : undefined,
        onPick: pickV(vs[0]),
      },
    ],
  };
}

/** The range (RG1, RG6): Repaint section · Cover · New take · New part · Clear (Esc). */
export function rangeMenu(a: Act): Item[] {
  const r = a.range;
  if (!r) return [];
  const go = (mode: RegenMode) => () => a.regen(mode, r.clips, { from: r.from, to: r.to });
  const off = a.modelsOff?.ace; // a range is ACE-Step's (regenModel)
  return [
    { id: "range.repaint", label: "Repaint section", off, onPick: go("repaint") },
    { id: "range.cover", label: "Cover", off, onPick: go("cover") },
    { id: "range.new_take", label: "New take", off, onPick: go("new_take") },
    {
      id: "range.new_part",
      label: "New part",
      off: r.clips.length > 1 ? "One clip" : a.doc.tracks.length >= 16 ? "16 tracks at most" : off,
      onPick: go("new_part"),
    },
    "-",
    { id: "range.clear", label: "Clear", keys: "Esc", onPick: () => a.setRange(null) },
  ];
}

/** A section's music to repaint (flow 5): the picked track's clip under the whole section, else every stem of one song
 * there (one run serves them all; their clips in line), else the first music clip there. */
export function sectionClips(a: Act, from: number, to: number): string[] {
  const music = (c: Clip) =>
    a.mix.takes[c.take_id]?.sound === "music" && c.at <= from + 5e-4 && clipEnd(c) >= to - 5e-4;
  const picked = a.sel.map((id) => find(a.doc, id).track).find(Boolean);
  const tracks = picked ? [picked] : a.doc.tracks;
  const clips = tracks.flatMap((t) => t.clips.filter(music));
  const first = clips.find((c) => a.mix.takes[c.take_id]?.stem_of) ?? clips[0];
  if (!first) return [];
  const song = a.mix.takes[first.take_id]?.stem_of;
  if (!song) return [first.id];
  return clips
    .filter(
      (c) =>
        a.mix.takes[c.take_id]?.stem_of === song &&
        Math.abs(c.in - c.at - (first.in - first.at)) < 1e-3,
    )
    .map((c) => c.id);
}

/** Several clips picked: Duplicate and Delete. */
export function selectionMenu(a: Act): Item[] {
  const clips = a.sel.filter((id) => find(a.doc, id).clip);
  if (!clips.length) return [];
  return [
    {
      id: "clip.duplicate",
      label: `Duplicate ${clips.length}`,
      icon: Copy,
      onPick: () => a.edit(clips.map((id) => ({ op: "clip_duplicate", id }) as Op)),
    },
    "-",
    {
      id: "clip.delete",
      label: `Delete ${clips.length}`,
      icon: Trash2,
      danger: true,
      onPick: () => a.edit([{ op: "clip_delete", ids: clips }]),
    },
  ];
}

// ------------------------------------------------------------------ section, master, chip

/** A section marker (MX3): Loop, Repaint section, Rename. */
export function sectionMenu(a: Act, s: Section): Item[] {
  return [
    {
      id: "section.loop",
      label: "Loop",
      icon: Repeat,
      checked: a.loop === s.id,
      onPick: () => a.setLoop(a.loop === s.id ? null : s.id),
    },
    (() => {
      const span = sectionSpans(a.doc, lengthOf(a.doc)).find((x) => x.s.id === s.id);
      const clips = span ? sectionClips(a, span.from, span.to) : [];
      const len = span ? span.to - span.from : 0;
      return {
        id: "section.repaint",
        label: "Repaint section",
        off: !clips.length
          ? "No music here"
          : len < 3 || len > 90
            ? "Range 3-90 s"
            : a.modelsOff?.ace,
        onPick: () => span && a.regen("repaint", clips, { from: span.from, to: span.to }),
      };
    })(),
    {
      id: "section.rename",
      label: "Rename",
      icon: Pencil,
      onPick: () => a.askRename("section", s.id),
    },
  ];
}

/** The master (MX3): Reset, Target ›, Limiter off, Compare Mix · Master. */
export function masterMenu(a: Act): Item[] {
  const m = a.doc.master;
  const target = (v: number | null, id: string, label: string) => ({
    id,
    label,
    checked: (m.lufs ?? null) === v,
    onPick: () => a.edit([{ op: "master", set: { lufs: v as never } }]),
  });
  return [
    {
      id: "master.reset",
      label: "Reset",
      onPick: () =>
        a.edit([
          {
            op: "master",
            set: { gain_db: 0, lufs: -14, limiter: DEFAULTS.limiter, reference: null },
          },
        ]),
    },
    {
      id: "master.target",
      label: "Target",
      items: [
        ...LUFS.map((v) => target(v, `master.target.${v}`, `${dbText(v)} LUFS`)),
        target(null, "master.target.as_mixed", "As mixed"),
      ],
    },
    {
      id: "master.limiter_off",
      label: m.limiter?.on ? "Limiter off" : "Limiter on",
      onPick: () =>
        a.edit([
          {
            op: "master",
            set: { limiter: { ...(m.limiter ?? DEFAULTS.limiter), on: !m.limiter?.on } },
          },
        ]),
    },
    {
      id: "master.compare",
      label: "Compare Mix · Master",
      checked: a.ab === "master",
      onPick: () => a.setAB(a.ab === "master" ? "mix" : "master"),
    },
  ];
}

/** An effect chip (MX3): Bypass, Copy, Paste, Reset. `owner` is the strip's id (a track, group, FX bus or `master`). */
export function chipMenu(
  a: Act,
  s: Partial<Pick<Strip, Effect>>,
  fx: Effect,
  owner: string,
): Item[] {
  const v = s[fx];
  const set = (x: object | null) => a.edit([{ op: fx, track: owner, set: x } as Op]);
  const reset = resetOp(s, fx, owner);
  return [
    {
      id: "chip.bypass",
      label: "Bypass",
      checked: !!v && !v.on,
      off: v ? undefined : "Off",
      onPick: () => set({ on: !v?.on }),
    },
    {
      id: "chip.copy",
      label: "Copy",
      icon: Copy,
      off: v ? undefined : "Off",
      onPick: () => a.copy(fx, v),
    },
    {
      id: "chip.paste",
      label: "Paste",
      off: a.copied?.fx === fx ? undefined : "Nothing copied",
      onPick: () => {
        const { ...p } = a.copied?.value as Record<string, unknown>;
        if (fx === "eq") {
          // an EQ pastes its switch and each band (one op a band)
          const e = p as unknown as EQ;
          return a.edit([
            { op: "eq", track: owner, set: { on: e.on } },
            ...e.bands.map((b, i): Op => ({ op: "eq", track: owner, band: i + 1, band_set: b })),
          ]);
        }
        // a delay pastes its time or its note, not both
        if (fx === "delay" && p.note) delete p.time_ms;
        set(p);
      },
    },
    ...(fx === "compressor" && owner !== "master" ? [keyItem(a, owner), "-" as const] : []),
    {
      id: "chip.reset",
      label: "Reset",
      off: reset ? undefined : v ? "At defaults" : "Off",
      onPick: () => reset && a.edit([reset]),
    },
  ];
}

/** Why strip `src` can't key `owner`'s compressor (XR9): itself, or a loop through outputs and keys together (a group
 * keying a strip inside it, two strips keying each other); studio refuses the same (README, Mixer: sidechain). */
export function keyOff(d: MixDoc, owner: string, src: string): "Itself" | "Loop" | undefined {
  if (src === owner) return "Itself";
  // src's sound reaches owner through outputs or keys: owner keyed by src would close a loop when owner's sound
  // reaches src the same way
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    const s = stripOf(d, from);
    const next = [
      ...(s?.out ? [s.out] : []),
      ...[...d.tracks, ...d.buses].filter((x) => x.compressor?.key === from).map((x) => x.id),
    ];
    return next.some((n) => reaches(n, to, seen));
  };
  return reaches(owner, src) ? "Loop" : undefined;
}

/** Key › Itself · tracks · groups (XR9): the strip itself greyed "Itself", a loop "Loop". */
export function keyItems(a: Act, owner: string): MenuItem[] {
  const s = stripOf(a.doc, owner);
  const key = s?.compressor?.key;
  const set = (k: string | null) =>
    a.edit([{ op: "compressor", track: owner, set: { key: k } } as Op]);
  const row = (x: Strip): MenuItem => {
    const off = keyOff(a.doc, owner, x.id);
    return {
      id: `chip.key.${x.id}`,
      label: x.name,
      checked: key === x.id,
      off,
      onPick: () => set(x.id),
    };
  };
  const groups = a.doc.buses.filter((b) => b.kind === "group");
  return [
    { id: "chip.key.self", label: "Itself", checked: !key, onPick: () => set(null) },
    "-",
    ...a.doc.tracks.map(row),
    ...(groups.length ? ["-" as const, ...groups.map(row)] : []),
  ] as MenuItem[];
}
const keyItem = (a: Act, owner: string): MenuItem => ({
  id: "chip.key.menu",
  label: "Key",
  items: keyItems(a, owner),
});

/** An EQ band's type (BU6's type chip): Bell, Low shelf, High shelf, Low cut, High cut, Notch. */
export function bandTypeMenu(a: Act, e: EQ | undefined, owner: string, band: number): Item[] {
  const b = (e ?? DEFAULTS.eq).bands[band - 1];
  if (!b) return [];
  return BAND_TYPES.map(([t, label]) => ({
    id: `eq.band.type.${t}`,
    label,
    icon: BAND_ICONS[t],
    checked: b.type === t,
    onPick: () => a.edit([{ op: "eq", track: owner, band, band_set: { type: t } }]),
  }));
}

// ------------------------------------------------------------------ automation

/** A lane's id in a menu: lane.volume, lane.pan, lane.delay, lane.send.<bus>, lane.fx.<param>. */
const laneId = (l: Lane) => `lane.${l.replace(":", ".")}`;

/** A point (MX5): Delete point, Clear lane, Hide lane. `s` a track, group or FX bus. */
export function pointMenu(a: Act, s: Strip, lane: Lane, i: number): Item[] {
  const pts = s.automation?.[lane] ?? [];
  return [
    {
      id: "point.delete",
      label: "Delete point",
      onPick: () =>
        a.edit([{ op: "automation", track: s.id, lane, points: pts.filter((_, j) => j !== i) }]),
    },
    {
      id: "point.clear_lane",
      label: "Clear lane",
      onPick: () => a.edit([{ op: "automation", track: s.id, lane, points: null }]),
    },
    "-",
    { id: "point.hide_lane", label: "Hide lane", onPick: () => a.openLane(s.id, null) },
  ];
}

/** A lane's picker (BU5): the strip's lanes (lanesOf), the open one ticked. */
export function lanePicker(a: Act, s: Strip, lane: Lane): Item[] {
  const all = lanesOf(a.doc, s.id);
  const sends = all.filter(([l]) => l.startsWith("send:"));
  const own = all.filter(([l]) => !l.startsWith("send:"));
  const item = ([l, label]: [Lane, string]) => ({
    id: laneId(l),
    label,
    checked: l === lane,
    onPick: () => a.openLane(s.id, l),
  });
  return [...own.map(item), sends.length > 0 && "-", ...sends.map(item)];
}

/** A lane (MX5, BU5): its picker, then Clear lane, Hide lane. */
export function laneMenu(a: Act, s: Strip, lane: Lane): Item[] {
  return [
    ...lanePicker(a, s, lane),
    "-",
    {
      id: "lane.clear",
      label: "Clear lane",
      off: s.automation?.[lane] ? undefined : "No points",
      onPick: () => a.edit([{ op: "automation", track: s.id, lane, points: null }]),
    },
    { id: "lane.hide", label: "Hide lane", onPick: () => a.openLane(s.id, null) },
  ];
}

// ------------------------------------------------------------------ the Assistant (plan 46)

/** A thing's menu by its name in the summary: `mix`, `add`, `master`, `selection`, `range`, a track, clip or bus id,
 * `section:<id>`, `chip:<strip>:<effect>` (`chip:<strip>:eq:<band>` the band's type), `send:<strip>:<bus>`,
 * `lane:<strip>:<lane>`, `point:<strip>:<lane>:<index>` (a lane `send:b1` or `fx:size` keeps its colon). */
export function mixerMenu(a: Act, on: string): { title: string; items: Item[] } | null {
  const [kind, x, ...rest] = on.split(":");
  if (on === "mix") return { title: a.mix.name, items: mixMenu(a) };
  if (on === "add") return { title: "Add", items: addMenu(a) };
  if (on === "master") return { title: "Master", items: masterMenu(a) };
  if (on === "selection") return { title: "Selection", items: selectionMenu(a) };
  if (on === "range") return a.range ? { title: "Range", items: rangeMenu(a) } : null;
  if (on === "ruler") return { title: "Ruler", items: rulerMenu(a) };
  if (kind === "section") {
    const s = a.doc.sections.find((s) => s.id === x);
    return s ? { title: s.name, items: sectionMenu(a, s) } : null;
  }
  const s = x ? stripOf(a.doc, x) : undefined;
  if (kind === "chip" && rest[0]) {
    const fx = rest[0] as Effect;
    const owner = x === "master" ? { eq: a.doc.master.eq } : s;
    const name = x === "master" ? "Master" : s?.name;
    if (!owner) return null;
    if (fx === "eq" && rest[1])
      return {
        title: `${name} · band ${rest[1]}`,
        items: bandTypeMenu(a, owner.eq, x, Number(rest[1])),
      };
    return { title: `${name} · ${fx}`, items: chipMenu(a, owner, fx, x) };
  }
  if (kind === "send" && s && rest[0]) {
    const b = a.doc.buses.find((b) => b.id === rest[0] && b.kind === "fx");
    return b ? { title: `${s.name} → ${b.name}`, items: sendMenu(a, s, b) } : null;
  }
  // a lane name may hold a colon (send:b1, fx:size): the point's index is the last part
  if (kind === "lane" && s && rest.length)
    return { title: `${s.name} · ${rest.join(":")}`, items: laneMenu(a, s, rest.join(":")) };
  if (kind === "point" && s && rest.length > 1)
    return {
      title: `${s.name} · point`,
      items: pointMenu(a, s, rest.slice(0, -1).join(":"), Number(rest[rest.length - 1])),
    };
  const f = find(a.doc, on);
  if (f.clip)
    return { title: a.mix.takes[f.clip.take_id]?.title ?? f.clip.id, items: clipMenu(a, on) };
  if (f.track) return { title: f.track.name, items: stripMenu(a, f.track) };
  if (f.bus) return { title: f.bus.name, items: busMenu(a, f.bus) };
  return null;
}

const findVersion = (items: Item[], label: string, title: string) => {
  const sub = findItem(items, "clip.stretch.original", [title]);
  const parent = items.find((i) => i && i !== "-" && i.id === "clip.stretch" && i.items);
  const row = (parent as MenuItem | undefined)?.items?.find(
    (i) => i && i !== "-" && i.id === "clip.stretch.version" && i.label === label,
  ) as MenuItem | undefined;
  return row && sub ? { item: row, path: [...sub.path.slice(0, -1), row.label] } : null;
};

/** Presses an item for the Assistant: the menu built again, the item picked with edits held; then an edit is the
 * mix_edit card (Apply; ⌘Z on the page takes it back), a delete the delete card, anything else done at once. */
export function mixerPress(a: Act, on: string, id: string, value?: unknown): Outcome | Asked {
  const held: Op[] = [];
  const wrapped: Act = { ...a, edit: (ops) => void held.push(...ops), remove: () => undefined };
  const m = mixerMenu(wrapped, on);
  if (!m) return failed(`Press · no ${on} on this mix`);
  // the stretch versions share one id: `value` names the row ("120% · +2 st")
  const f =
    id === "clip.stretch.version" && typeof value === "string"
      ? findVersion(m.items, value, m.title)
      : findItem(m.items, id, [m.title]);
  const no = refusal(f, id, id === "clip.stretch.version" ? undefined : value);
  if (no) return no;
  const line = f!.path.join(" › ");
  if (id === "mix.delete")
    return deleteCard(
      `Delete ${a.mix.name}`,
      a.mix.name,
      "Its takes",
      "Its versions go too.",
      async () => {
        a.remove(true);
        return done(`Deleted ${a.mix.name}`);
      },
    );
  pick(f!.item, value);
  if (!held.length) return done(line);
  const apply = async () => (a.edit(held), done(`Applied · ${line}`));
  if (f!.item.danger)
    return deleteCard(line, line, "The takes", "⌘Z on the page brings it back.", apply);
  return {
    card: {
      kind: "mix_edit",
      title: "Assistant's change",
      rows: [["Change", line]],
      tags: ["changes the mix"],
      go: "APPLY",
      fine: "The same as the menu item on the page. ⌘Z on the page takes it back.",
      always: true,
    },
    yes: apply,
  };
}
