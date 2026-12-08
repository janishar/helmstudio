// The Mixer's right-click menus (board docs/mock/MixerBoard.dc.html MX3 and MX5, the shared ContextMenu) and the same
// menus as the Assistant's `menu` and `press` (tools/actions.json screen `mixer`, plan 46). Each item has its written
// id; `mixerPress` builds the menu again with an Act whose edits wait for the Assistant's card (Apply) and whose
// deletes ask with the delete card.
import {
  AudioLines,
  Copy,
  FolderOpen,
  Library,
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
  Upload,
  Wand2,
} from "lucide-react";
import { key, type Item } from "@/components/context-menu";
import { deleteCard, done, failed, type Asked, type Outcome } from "@/lib/assistant";
import { findItem, pick, refusal } from "@/lib/menu-press";
import {
  COLOURS,
  COLOUR_ORDER,
  DEFAULTS,
  LANES,
  LUFS,
  clipEnd,
  dbText,
  find,
  freshId,
  lengthOf,
  loopOps,
  loopRoom,
  ms,
  regensOn,
  resetOp,
  sectionSpans,
  versionWord,
  clipVersions,
  type Clip,
  type Effect,
  type Lane,
  type Mix,
  type MixDoc,
  type Op,
  type Range,
  type RegenMode,
  type Section,
  type Track,
} from "@/lib/mixer";

/** Not built yet. */
export const NOT_YET = "Not ready yet";

/** What the menus act through: the page's own entry points. */
export type Act = {
  mix: Pick<Mix, "id" | "name" | "revision" | "takes" | "versions" | "regens">;
  doc: MixDoc;
  playhead: number;
  sel: string[];
  edit: (ops: Op[]) => void;
  select: (ids: string[]) => void;
  rename: (what: "mix" | "track" | "section", id: string, name: string) => void;
  /** asks a name (the name dialog), then renames */
  askRename: (what: "mix" | "track" | "section", id: string) => void;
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
  lane: { track: string; lane: Lane } | null;
  openLane: (track: string, lane: Lane | null) => void;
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
};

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

const trackOf = (a: Act, id: string) => a.doc.tracks.find((t) => t.id === id);

// ------------------------------------------------------------------ mix and Add

/** New part's clip (API 1.156, board RG6 Add +): the picked music clip, else the first under the playhead, else the
 * first music clip. */
function partClip(a: Act): Clip | undefined {
  const music = (c: Clip | undefined) => !!c && a.mix.takes[c.take_id]?.sound === "music";
  const picked = a.sel.map((id) => find(a.doc, id).clip).find(music);
  const all = a.doc.tracks.flatMap((t) => t.clips).filter(music);
  return picked ?? all.find((c) => c.at <= a.playhead && a.playhead < clipEnd(c)) ?? all[0];
}

/** The + menu (MX2, RG6): Add from Gallery, From Create, Split stems, New part, Empty track. */
export function addMenu(a: Act): Item[] {
  const pc = partClip(a);
  return [
    {
      id: "mix.add_from_gallery",
      label: "Add from Gallery",
      icon: Library,
      keys: key("G", "mod"),
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined,
      onPick: a.gallery,
    },
    { id: "mix.from_create", label: "From Create", icon: Sparkles, onPick: a.create },
    {
      id: "mix.split_stems",
      label: "Split stems",
      icon: AudioLines,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined,
      onPick: () => a.split(),
    },
    {
      id: "mix.new_part",
      label: "New part",
      icon: Wand2,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : pc ? undefined : "No music",
      onPick: () => pc && a.regen("new_part", [pc.id], repaintSpan(a, pc)),
    },
    "-",
    {
      id: "mix.empty_track",
      label: "Empty track",
      icon: Plus,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined,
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

/** Why a clip cannot be made again (plan 66): a voice or sound take, or one already running on it. */
function regenOff(a: Act, c: Clip | undefined): string | undefined {
  if (!c) return "No clip";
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

/** Regenerate part › Repaint section · Cover · New take · New part (RG4, RG6), on clip c. */
const regen = (a: Act, p: string, c: Clip | undefined): Item[] => {
  const off = regenOff(a, c);
  const go = (mode: RegenMode) => () =>
    c &&
    a.regen(
      mode,
      [c.id],
      mode === "repaint" || mode === "new_part" ? repaintSpan(a, c) : rangeOn(a, c),
    );
  return [
    { id: `${p}.regenerate.repaint`, label: "Repaint section", off, onPick: go("repaint") },
    { id: `${p}.regenerate.cover`, label: "Cover", off, onPick: go("cover") },
    { id: `${p}.regenerate.new_take`, label: "New take", off, onPick: go("new_take") },
    {
      id: `${p}.regenerate.new_part`,
      label: "New part",
      off: off ?? (a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined),
      onPick: go("new_part"),
    },
  ];
};
/** The Regenerate part › item itself, greyed with the reason (RG4 "Music only"). */
export const regenItem = (a: Act, p: string, c: Clip | undefined): Item => ({
  id: `${p}.regenerate`,
  label: "Regenerate part",
  off: regenOff(a, c),
  items: regen(a, p, c),
});

/** The track's clip under the playhead, else its first. */
export const clipUnder = (t: Track, at: number) =>
  t.clips.find((c) => c.at <= at && at < clipEnd(c)) ?? t.clips[0];

/** A strip (MX3): Rename, Colour ›, Duplicate, Split stems, Regenerate part ›, Show in Gallery, Delete. */
export function stripMenu(a: Act, t: Track): Item[] {
  const take = t.clips[0]?.take_id;
  return [
    { id: "strip.rename", label: "Rename", icon: Pencil, onPick: () => a.askRename("track", t.id) },
    {
      id: "strip.colour",
      label: "Colour",
      icon: Palette,
      items: COLOUR_ORDER.map((c) => ({
        id: `strip.colour.${c}`,
        label: c[0].toUpperCase() + c.slice(1),
        meta: COLOURS[c][0],
        checked: t.colour === c,
        onPick: () =>
          a.edit([{ op: "track", id: t.id, set: { colour: t.colour === c ? null : c } }]),
      })),
    },
    {
      id: "strip.duplicate",
      label: "Duplicate",
      icon: Copy,
      off: a.doc.tracks.length >= 16 ? "16 tracks at most" : undefined,
      onPick: () => a.edit([{ op: "track_duplicate", id: t.id }]),
    },
    {
      id: "strip.split_stems",
      label: "Split stems",
      icon: AudioLines,
      off: !take
        ? "No take on it"
        : t.stem || a.mix.takes[take]?.stem
          ? "Already a stem"
          : undefined,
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
    "-",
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
    {
      id: "clip.show_in_gallery",
      label: "Show in Gallery",
      icon: FolderOpen,
      onPick: () => a.showTake(c.take_id),
    },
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
  return [
    { id: "range.repaint", label: "Repaint section", onPick: go("repaint") },
    { id: "range.cover", label: "Cover", onPick: go("cover") },
    { id: "range.new_take", label: "New take", onPick: go("new_take") },
    {
      id: "range.new_part",
      label: "New part",
      off:
        r.clips.length > 1
          ? "One clip"
          : a.doc.tracks.length >= 16
            ? "16 tracks at most"
            : undefined,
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
        off: !clips.length ? "No music here" : len < 3 || len > 90 ? "Range 3-90 s" : undefined,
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

/** An effect chip (MX3): Bypass, Copy, Paste, Reset. */
export function chipMenu(a: Act, t: Track, fx: Effect): Item[] {
  const v = t[fx];
  const set = (s: object | null) => a.edit([{ op: fx, track: t.id, set: s } as Op]);
  const reset = resetOp(t, fx);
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
        // a delay pastes its time or its note, not both
        if (fx === "delay" && p.note) delete p.time_ms;
        set(p);
      },
    },
    {
      id: "chip.reset",
      label: "Reset",
      off: reset ? undefined : v ? "At defaults" : "Off",
      onPick: () => reset && a.edit([reset]),
    },
  ];
}

// ------------------------------------------------------------------ automation

/** A lane point (MX5): Delete point, Clear lane, Hide lane. */
export function pointMenu(a: Act, t: Track, lane: Lane, i: number): Item[] {
  const pts = t.automation?.[lane] ?? [];
  return [
    {
      id: "point.delete",
      label: "Delete point",
      onPick: () =>
        a.edit([{ op: "automation", track: t.id, lane, points: pts.filter((_, j) => j !== i) }]),
    },
    {
      id: "point.clear_lane",
      label: "Clear lane",
      onPick: () => a.edit([{ op: "automation", track: t.id, lane, points: null }]),
    },
    "-",
    { id: "point.hide_lane", label: "Hide lane", onPick: () => a.openLane(t.id, null) },
  ];
}

/** A lane (MX5): Volume, Pan, Reverb send, Delay send, Clear lane, Hide lane. */
export function laneMenu(a: Act, t: Track, lane: Lane): Item[] {
  return [
    ...LANES.map(([l, , label]) => ({
      id: `lane.${l}`,
      label,
      checked: l === lane,
      onPick: () => a.openLane(t.id, l),
    })),
    "-",
    {
      id: "lane.clear",
      label: "Clear lane",
      off: t.automation?.[lane] ? undefined : "No points",
      onPick: () => a.edit([{ op: "automation", track: t.id, lane, points: null }]),
    },
    { id: "lane.hide", label: "Hide lane", onPick: () => a.openLane(t.id, null) },
  ];
}

// ------------------------------------------------------------------ the Assistant (plan 46)

/** A thing's menu by its name in the summary: `mix`, `add`, `master`, `selection`, `range`, a track or clip id,
 * `section:<id>`, `chip:<track>:<effect>`, `lane:<track>:<lane>`, `point:<track>:<lane>:<index>`. */
export function mixerMenu(a: Act, on: string): { title: string; items: Item[] } | null {
  const [kind, x, y, z] = on.split(":");
  if (on === "mix") return { title: a.mix.name, items: mixMenu(a) };
  if (on === "add") return { title: "Add", items: addMenu(a) };
  if (on === "master") return { title: "Master", items: masterMenu(a) };
  if (on === "selection") return { title: "Selection", items: selectionMenu(a) };
  if (on === "range") return a.range ? { title: "Range", items: rangeMenu(a) } : null;
  if (kind === "section") {
    const s = a.doc.sections.find((s) => s.id === x);
    return s ? { title: s.name, items: sectionMenu(a, s) } : null;
  }
  const t = x ? trackOf(a, x) : undefined;
  if (kind === "chip" && t && y)
    return { title: `${t.name} · ${y}`, items: chipMenu(a, t, y as Effect) };
  if (kind === "lane" && t && y)
    return { title: `${t.name} · ${y}`, items: laneMenu(a, t, y as Lane) };
  if (kind === "point" && t && y)
    return { title: `${t.name} · point`, items: pointMenu(a, t, y as Lane, Number(z)) };
  const f = find(a.doc, on);
  if (f.clip)
    return { title: a.mix.takes[f.clip.take_id]?.title ?? f.clip.id, items: clipMenu(a, on) };
  if (f.track) return { title: f.track.name, items: stripMenu(a, f.track) };
  return null;
}

/** Presses an item for the Assistant: the menu built again, the item picked with edits held; then an edit is the
 * mix_edit card (Apply; ⌘Z on the page takes it back), a delete the delete card, anything else done at once. */
export function mixerPress(a: Act, on: string, id: string, value?: unknown): Outcome | Asked {
  const held: Op[] = [];
  const wrapped: Act = { ...a, edit: (ops) => void held.push(...ops), remove: () => undefined };
  const m = mixerMenu(wrapped, on);
  if (!m) return failed(`Press · no ${on} on this mix`);
  const f = findItem(m.items, id, [m.title]);
  const no = refusal(f, id, value);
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
