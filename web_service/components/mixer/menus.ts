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
  resetOp,
  type Effect,
  type Lane,
  type Mix,
  type MixDoc,
  type Op,
  type Section,
  type Track,
} from "@/lib/mixer";

/** Not built yet (Regenerate part and Repaint: the music pack). */
export const NOT_YET = "Not ready yet";

/** What the menus act through: the page's own entry points. */
export type Act = {
  mix: Pick<Mix, "id" | "name" | "revision" | "takes">;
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

/** The + menu (MX2): Add from Gallery, From Create, Split stems, Empty track. */
export function addMenu(a: Act): Item[] {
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

const regen = (p: string): Item[] => [
  {
    id: `${p}.regenerate.repaint`,
    label: "Repaint section",
    off: NOT_YET,
    onPick: () => undefined,
  },
  { id: `${p}.regenerate.cover`, label: "Cover", off: NOT_YET, onPick: () => undefined },
  { id: `${p}.regenerate.new_take`, label: "New take", off: NOT_YET, onPick: () => undefined },
];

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
    { id: "strip.regenerate", label: "Regenerate part", items: regen("strip") },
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
    { id: "clip.regenerate", label: "Regenerate part", items: regen("clip") },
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
    { id: "section.repaint", label: "Repaint section", off: NOT_YET, onPick: () => undefined },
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

/** A thing's menu by its name in the summary: `mix`, `add`, `master`, `selection`, a track or clip id,
 * `section:<id>`, `chip:<track>:<effect>`, `lane:<track>:<lane>`, `point:<track>:<lane>:<index>`. */
export function mixerMenu(a: Act, on: string): { title: string; items: Item[] } | null {
  const [kind, x, y, z] = on.split(":");
  if (on === "mix") return { title: a.mix.name, items: mixMenu(a) };
  if (on === "add") return { title: "Add", items: addMenu(a) };
  if (on === "master") return { title: "Master", items: masterMenu(a) };
  if (on === "selection") return { title: "Selection", items: selectionMenu(a) };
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
