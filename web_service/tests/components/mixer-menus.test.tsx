// @vitest-environment jsdom
// The Mixer's menus have their Assistant twin (plan 46 §4): every item of every builder has a written id listed under
// screen `mixer` in actions.json, every listed id is reachable, and `press` holds an edit for the mix_edit card,
// a delete for the delete card, and refuses a greyed item with its reason.
import { describe, expect, it, vi } from "vitest";
import { coverage } from "./coverage";
import { allItems } from "@/lib/menu-press";
import type { Item, MenuItem } from "@/components/context-menu";
import {
  addMenu,
  bandTypeMenu,
  busMenu,
  chipMenu,
  clipMenu,
  laneMenu,
  masterMenu,
  mixMenu,
  mixerPress,
  pointMenu,
  rangeMenu,
  rulerMenu,
  sectionClips,
  sectionMenu,
  selectionMenu,
  sendMenu,
  snapItem,
  stripMenu,
  type Act,
} from "@/components/mixer/menus";
import { zoomItems } from "@/components/timeline/tools";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import { NEW_BANDS, mixerOff, type MixDoc } from "@/lib/mixer";

const made: Record<string, string> = {}; // take id → made_with workflow (plan 69)
vi.mock("@/lib/take-cache", () => ({
  peekTake: (id: string) => (made[id] ? { id, made_with: { workflow_id: made[id] } } : undefined),
}));
vi.mock("@/lib/mixer", async (orig) => ({
  ...(await orig<typeof import("@/lib/mixer")>()),
  yue2CoverNow: () => true,
}));

const T = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

function actOn(over: Partial<Act> = {}): Act {
  const doc: MixDoc = {
    buses: [
      {
        id: "b1",
        kind: "fx",
        name: "Hall",
        gain_db: 0,
        mute: false,
        effect: { type: "reverb", room: "hall", size: 100, mix: 100 },
      },
      { id: "b2", kind: "group", name: "Drums", gain_db: 0, mute: false, out: "b3" },
      { id: "b3", kind: "group", name: "Band", gain_db: 0, mute: false },
    ],
    sections: [{ id: "s1", name: "Chorus", at: 0 }],
    tracks: [
      {
        id: "t1",
        name: "Vocals",
        gain_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        clips: [
          { id: "c1", take_id: T, at: 0, in: 0, out: 10, fade_in: 1 },
          { id: "c2", take_id: T, at: 12, in: 0, out: 4 },
        ],
        eq: { on: true, bands: NEW_BANDS.map((b, i) => (i === 2 ? { ...b, db: 2 } : b)) },
        sends: { b1: { on: true, send_db: -18, pre: false } },
        automation: { volume: [{ t: 1, v: -3 }] },
      },
    ],
    master: { gain_db: 0, lufs: -14, limiter: { on: true, ceiling_db: -1, release_ms: 50 } },
  };
  return {
    mix: {
      id: "m1",
      name: "Hill theme mix",
      revision: 3,
      takes: {
        [T]: { id: T, title: "Hill theme", url: "", duration_s: 20, sound: "music" },
        [T2]: { id: T2, title: "Hill theme", url: "", duration_s: 20, sound: "music" },
      },
      versions: { [T]: [T, T2], [T2]: [T, T2] },
      regens: [],
    },
    doc,
    playhead: 5,
    sel: ["c1", "c2"],
    edit: vi.fn(),
    select: vi.fn(),
    rename: vi.fn(),
    askRename: vi.fn(),
    remove: vi.fn(),
    gallery: vi.fn(),
    create: vi.fn(),
    exportOpen: vi.fn(),
    sendOpen: vi.fn(),
    magicOpen: vi.fn(),
    versions: vi.fn(),
    showTake: vi.fn(),
    lanes: { t1: "volume" },
    openLane: vi.fn(),
    loop: null,
    setLoop: vi.fn(),
    ab: "mix",
    setAB: vi.fn(),
    copied: { fx: "eq", value: {} },
    copy: vi.fn(),
    split: vi.fn(),
    panels: { inspector: true, console: false, toggle: vi.fn() },
    zoom: zoomItems({ onZoomOut: vi.fn(), onZoomIn: vi.fn(), onFit: vi.fn(), fitted: true }),
    snapping: snapItem(true, vi.fn()),
    range: { clips: ["c1"], from: 2, to: 8 },
    setRange: vi.fn(),
    regen: vi.fn(),
    ...over,
  };
}

function menus(): Item[][] {
  const a = actOn();
  const t = a.doc.tracks[0];
  return [
    addMenu(a),
    mixMenu(a),
    stripMenu(a, t),
    clipMenu(a, "c1"),
    selectionMenu(a),
    sectionMenu(a, a.doc.sections[0]),
    masterMenu(a),
    chipMenu(a, t, "eq", t.id),
    pointMenu(a, t, "volume", 0),
    laneMenu(a, t, "volume"),
    rangeMenu(a),
    laneMenu(a, a.doc.buses[0], "fx:size"),
    busMenu(a, a.doc.buses[0]),
    busMenu(a, a.doc.buses[1]),
    sendMenu(a, t, a.doc.buses[0]),
    bandTypeMenu(a, t.eq, t.id, 3),
    rulerMenu(a),
    // plan 85: Key › on a compressor chip; a stretched clip (ready, running, failed)
    chipMenu(a, t, "compressor", t.id),
    ...["c1", "c2", "c3"].map((id) => clipMenu(stretched(), id)),
  ];
}

const V = "33333333-3333-4333-8333-333333333333";
/** c1 stretched 120 % · +2 st (ready), c2 90 % (running), c3 80 % (failed). */
function stretched(over: Partial<Act> = {}): Act {
  const a = actOn(over);
  const st = (ratio: number, semitones = 0) => ({ ratio, semitones, formants: false });
  const [c1, c2] = a.doc.tracks[0].clips;
  return {
    ...a,
    mix: {
      ...a.mix,
      stretches: [
        { take_id: T, ...st(1.2, 2), state: "ready", progress: 1, version_id: V },
        { take_id: T, ...st(0.9), state: "running", progress: 0.42, job_id: V },
        { take_id: T, ...st(0.8), state: "failed", progress: 0, error: "Runner gone" },
      ],
    },
    doc: {
      ...a.doc,
      tracks: [
        {
          ...a.doc.tracks[0],
          clips: [
            { ...c1, stretch: st(1.2, 2) },
            { ...c2, stretch: st(0.9) },
            { id: "c3", take_id: T, at: 20, in: 0, out: 2, stretch: st(0.8) },
          ],
        },
      ],
    },
  };
}

describe("Mixer menus", () => {
  it("every item has an id listed for the mixer, and every listed id is reachable", () => {
    const c = coverage("mixer", menus());
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    expect(c.stale).toEqual([]);
  });

  it("the ruler menu (MX11): Snapping ✓ N, a rule, Zoom in, Zoom out, Fit; press toggles at once", () => {
    const a = actOn();
    const shown = rulerMenu(a).map((i) => (i && i !== "-" ? i.label : i));
    expect(shown).toEqual(["Snapping", "-", "Zoom in", "Zoom out", "Fit"]);
    const snapping = rulerMenu(a)[0] as MenuItem;
    expect([snapping.checked, snapping.keys]).toEqual([true, "N"]);
    expect(asked(mixerPress(a, "ruler", "ruler.snapping"))).toBe(false);
    expect(a.snapping.onPick).toHaveBeenCalled();
  });

  it("press toggles a panel at once, no card", () => {
    const a = actOn();
    expect(asked(mixerPress(a, "mix", "mix.console"))).toBe(false);
    expect(a.panels.toggle).toHaveBeenCalledWith("console");
  });

  it("press zooms at once, no card (the Timeline's zoom items)", () => {
    const onZoomIn = vi.fn();
    const a = actOn({ zoom: zoomItems({ onZoomOut: vi.fn(), onZoomIn, onFit: vi.fn() }) });
    expect(asked(mixerPress(a, "mix", "zoom.in"))).toBe(false);
    expect(onZoomIn).toHaveBeenCalled();
  });

  it("press holds an edit for the mix_edit card; its Yes applies it", async () => {
    const a = actOn();
    const r = mixerPress(a, "t1", "strip.duplicate") as Asked;
    expect(asked(r)).toBe(true);
    expect(r.card.kind).toBe("mix_edit");
    expect(a.edit).not.toHaveBeenCalled();
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "track_duplicate", id: "t1" }]);
  });

  it("press holds a bus op (send pre) for the mix_edit card, its row the item (plan 68)", async () => {
    const a = actOn();
    const r = mixerPress(a, `send:t1:${a.doc.buses[0].id}`, "send.pre") as Asked;
    expect(r.card.kind).toBe("mix_edit");
    expect(r.card.rows[0][0]).toBe("Change");
    expect(r.card.rows[0][1]).toMatch(/Pre-fader$/);
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([
      { op: "send", from: "t1", bus: a.doc.buses[0].id, set: { pre: true } },
    ]);
  });

  it("press asks with the delete card before a delete", async () => {
    const a = actOn();
    const r = mixerPress(a, "c1", "clip.delete") as Asked;
    expect(r.card.kind).toBe("delete");
    expect(a.edit).not.toHaveBeenCalled();
    const m = mixerPress(a, "mix", "mix.delete") as Asked;
    expect(m.card.kind).toBe("delete");
    await m.yes();
    expect(a.remove).toHaveBeenCalledWith(true);
  });

  it("press refuses a greyed item with its reason, and does what changes nothing at once", () => {
    const a = actOn({ playhead: 11 });
    expect((mixerPress(a, "c1", "clip.split") as Outcome).error).toMatch(
      /Playhead outside the clip/,
    );
    const voice = actOn({
      mix: {
        ...actOn().mix,
        takes: { [T]: { id: T, title: "Line", url: "", duration_s: 9, sound: "voice" } },
      },
    });
    expect((mixerPress(voice, "c1", "clip.regenerate.cover") as Outcome).error).toMatch(
      /Music only/,
    );
    expect((mixerPress(a, "t1", "strip.split_stems") as Outcome).status).toBe("done");
    expect(a.split).toHaveBeenCalledWith(T);
    expect((mixerPress(a, "mix", "mix.send_to_magic") as Outcome).status).toBe("done");
    expect(a.magicOpen).toHaveBeenCalled();
    expect((mixerPress(a, "master", "master.compare") as Outcome).status).toBe("done");
    expect(a.setAB).toHaveBeenCalledWith("master");
  });

  it("on a YuE2 song, Regenerate part › Cover and New take say YuE2 (plan 69, ContextMenus 32)", () => {
    const sub = () =>
      (
        clipMenu(actOn({ range: null }), "c1").find(
          (x) => !!x && x !== "-" && x.id === "clip.regenerate",
        ) as {
          items: MenuItem[];
        }
      ).items.map((x) => `${x.label}${x.meta ? ` · ${x.meta}` : ""}`);
    expect(sub()).toEqual(["Repaint section", "Cover", "New take", "New part"]);
    made[T] = "yue2-score";
    expect(sub()).toEqual(["Repaint section", "Cover · YuE2", "New take · YuE2", "New part"]);
    delete made[T];
  });

  it("plan 70 (RG7): on a YuE2 song each Regenerate item greys when its own model is off", () => {
    made[T] = "yue2";
    const sub = (off: Record<string, boolean>) => {
      const a = actOn({
        range: null,
        modelsOff: mixerOff(Object.entries(off).map(([id, o]) => ({ id, off: o }))),
      });
      const it = clipMenu(a, "c1").find((x) => !!x && x !== "-" && x.id === "clip.regenerate") as {
        off?: string;
        items: MenuItem[];
      };
      return [it.off, ...it.items.map((x) => `${x.label}: ${x.off ?? "on"}`)];
    };
    expect(sub({ "ace-step-1.5": true })).toEqual([
      undefined,
      "Repaint section: ACE-Step is off",
      "Cover: on",
      "New take: on",
      "New part: ACE-Step is off",
    ]);
    expect(sub({ "yue2-3b": true })).toEqual([
      undefined,
      "Repaint section: on",
      "Cover: YuE2 is off",
      "New take: YuE2 is off",
      "New part: on",
    ]);
    expect(sub({ "ace-step-1.5": true, "yue2-3b": true })[0]).toBe("ACE-Step is off · YuE2 is off");
    const a = actOn({ range: null, modelsOff: mixerOff([{ id: "yue2-3b", off: true }]) });
    expect((mixerPress(a, "c1", "clip.regenerate.new_take") as Outcome).error).toMatch(
      /YuE2 is off/,
    );
    expect(a.regen).not.toHaveBeenCalled();
    delete made[T];
  });

  it("plan 70 (RG7): ACE-Step off greys Regenerate part; Stems off greys Split stems, saying why", () => {
    expect(
      mixerOff([
        { id: "ace-step-1.5", off: true },
        { id: "stems-v1", off: false },
      ]),
    ).toEqual({
      ace: "ACE-Step is off",
    });
    const a = actOn({
      modelsOff: mixerOff([
        { id: "ace-step-1.5", off: true },
        { id: "stems-v1", off: true },
      ]),
    });
    const item = (items: Item[], id: string) =>
      allItems(items).find((x) => x.id === id) as Item & { off?: string };
    expect(item(clipMenu(a, "c1"), "clip.regenerate").off).toBe("ACE-Step is off");
    expect((mixerPress(a, "c1", "clip.regenerate.cover") as Outcome).error).toMatch(
      /ACE-Step is off/,
    );
    expect(item(addMenu(a), "mix.new_part").off).toBe("ACE-Step is off");
    expect(item(rangeMenu(a), "range.cover").off).toBe("ACE-Step is off");
    expect(item(addMenu(a), "mix.split_stems").off).toBe("Stems is off");
    expect(item(stripMenu(a, a.doc.tracks[0]), "strip.split_stems").off).toBe("Stems is off");
    expect(a.regen).not.toHaveBeenCalled();
  });

  it("Regenerate part opens Regenerate: Repaint on the range, else the section at the playhead (plan 66)", () => {
    const a = actOn();
    expect(asked(mixerPress(a, "c1", "clip.regenerate.repaint"))).toBe(false);
    expect(a.regen).toHaveBeenCalledWith("repaint", ["c1"], { from: 2, to: 8 });
    const b = actOn({ range: null, playhead: 13 });
    mixerPress(b, "t1", "strip.regenerate.cover");
    expect(b.regen).toHaveBeenCalledWith("cover", ["c2"], null); // the clip under the playhead, whole
    mixerPress(b, "c1", "clip.regenerate.repaint");
    expect(b.regen).toHaveBeenCalledWith("repaint", ["c1"], { from: 0, to: 10 }); // Chorus from 0, the clip's end
    const running = actOn({
      mix: {
        ...actOn().mix,
        regens: [
          {
            id: "g",
            state: "running",
            step: "repaint",
            progress: 0.4,
            mode: "repaint",
            via: "stem",
            clips: ["c1"],
            from: 2,
            to: 8,
            run_ids: [],
            estimate_s: 9,
            created_at: "",
          },
        ],
      },
    });
    expect((mixerPress(running, "c1", "clip.regenerate.cover") as Outcome).error).toMatch(
      /Running/,
    );
  });

  it("New part (Lego, RG6) opens Regenerate on New part: the range, the clip, or Add's picked clip", () => {
    const a = actOn();
    mixerPress(a, "range", "range.new_part");
    expect(a.regen).toHaveBeenCalledWith("new_part", ["c1"], { from: 2, to: 8 });
    mixerPress(a, "c1", "clip.regenerate.new_part");
    expect(a.regen).toHaveBeenLastCalledWith("new_part", ["c1"], { from: 2, to: 8 });
    const b = actOn({ range: null, sel: ["c2"] });
    mixerPress(b, "mix", "mix.new_part");
    expect(b.regen).toHaveBeenCalledWith("new_part", ["c2"], expect.objectContaining({}));
  });

  it("the range menu regenerates it or clears it; a section repaints its music", () => {
    const a = actOn();
    mixerPress(a, "range", "range.new_take");
    expect(a.regen).toHaveBeenCalledWith("new_take", ["c1"], { from: 2, to: 8 });
    mixerPress(a, "range", "range.clear");
    expect(a.setRange).toHaveBeenCalledWith(null);
    expect((mixerPress(a, "section:s1", "section.repaint") as Outcome).error).toMatch(
      /No music here/, // the Chorus runs 0-16 s, past c1 (0-10): no clip under the whole section
    );
    expect(sectionClips(a, 1, 9)).toEqual(["c1"]);
  });

  it("Versions › picks one with the mix_edit card; Back to original", async () => {
    const a = actOn();
    const r = mixerPress(a, "c1", "clip.versions.2") as Asked;
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "clip", id: "c1", set: { take_id: T2 } }]);
    expect((mixerPress(a, "c1", "clip.versions.original") as Outcome).error).toMatch(
      /Original now/,
    );
  });

  it("Add: an FX bus or a group with its id; Group selected adds one and routes the picked tracks into it", async () => {
    const a = actOn({ sel: ["t1"] });
    const r = mixerPress(a, "mix", "mix.add.delay_bus") as Asked;
    await r.yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "bus_add", bus: { id: "b4", kind: "fx", effect: { type: "delay" } } },
    ]);
    await (mixerPress(a, "mix", "mix.group_selected") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "bus_add", bus: { id: "b4", kind: "group" } },
      { op: "route", tracks: ["t1"], to: "b4" },
    ]);
    expect((mixerPress(actOn({ sel: [] }), "mix", "mix.group_selected") as Outcome).error).toMatch(
      /Select tracks first/,
    );
  });

  it("Output › routes a track; a group's output that would loop is greyed; Send to › and a send's Pre-fader", async () => {
    const a = actOn();
    await (mixerPress(a, "t1", "strip.output.b2") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([{ op: "route", tracks: ["t1"], to: "b2" }]);
    // Band (b3) into Drums (b2) would loop: Drums feeds Band
    expect((mixerPress(a, "b3", "bus.output.b2") as Outcome).error).toMatch(/That makes a loop/);
    await (mixerPress(a, "t1", "strip.send.b1") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "send", from: "t1", bus: "b1", set: { on: false } },
    ]);
    await (mixerPress(a, "send:t1:b1", "send.pre") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "send", from: "t1", bus: "b1", set: { pre: true } },
    ]);
    await (mixerPress(a, "t1", "strip.send.new_chorus_bus") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "bus_add", bus: { id: "b4", kind: "fx", effect: { type: "chorus" } } },
      { op: "send", from: "t1", bus: "b4", set: { on: true, send_db: -18, pre: false } },
    ]);
  });

  it("a bus's Effect ›, Delete bus (the delete card), a band's type, a bus lane", async () => {
    const a = actOn();
    await (mixerPress(a, "b1", "bus.effect.delay_1_8") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "bus", id: "b1", set: { effect: { type: "delay", note: "1/8" } } },
    ]);
    expect((mixerPress(a, "b1", "bus.delete") as Asked).card.kind).toBe("delete");
    await (mixerPress(a, "chip:t1:eq:5", "eq.band.type.notch") as Asked).yes();
    expect(a.edit).toHaveBeenLastCalledWith([
      { op: "eq", track: "t1", band: 5, band_set: { type: "notch" } },
    ]);
    expect((mixerPress(a, "lane:b1:fx:size", "lane.fx.mix") as Outcome).status).toBe("done");
    expect(a.openLane).toHaveBeenCalledWith("b1", "fx:mix");
  });

  it("a fade is set with a value", async () => {
    const a = actOn();
    const r = mixerPress(a, "c1", "clip.fade.out", 2) as Asked;
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "clip", id: "c1", set: { fade_out: 2 } }]);
  });
});

// plan 85 (XR11, ContextMenus 39): Stretch and pitch…, Stretch ›, Stop stretch, Retry, Key ›; the user's own items
describe("Mixer menus · mic, stretch, sidechain", () => {
  const labels = (items: Item[]) => items.map((i) => (i && i !== "-" ? i.label : i));
  const sub = (items: Item[], id: string) =>
    (items.find((i) => i && i !== "-" && i.id === id) as MenuItem).items ?? [];

  it("a clip: Stretch and pitch… and Stretch › Original, its versions, Delete unused…", () => {
    const a = stretched();
    const items = clipMenu(a, "c1");
    expect(labels(items).slice(0, 4)).toEqual([
      "Split at playhead",
      "Fade",
      "Stretch and pitch…",
      "Stretch",
    ]);
    const s = items[3] as MenuItem;
    expect(labels(s.items!)).toEqual(["Original", "120% · +2 st", "-", "Delete unused…"]);
    expect((s.items![1] as MenuItem).checked).toBe(true);
    // Original takes the stretch off (one clip op); Regenerate is greyed on a stretched clip
    (s.items![0] as MenuItem).onPick!();
    expect(a.edit).toHaveBeenCalledWith([{ op: "clip", id: "c1", set: { stretch: null } }]);
    expect((items.find((i) => i && i !== "-" && i.id === "clip.regenerate") as MenuItem).off).toBe(
      "Reset stretch first",
    );
  });

  it("running: Stop stretch; failed: Retry (why beside it) and Original", () => {
    const stop = vi.fn();
    const retry = vi.fn();
    const a = stretched({
      stretch: { open: vi.fn(), stop, retry, deleteUnused: vi.fn() },
    });
    const run = clipMenu(a, "c2");
    expect(labels(run)).toEqual(["Stop stretch", "Regenerate part", "Show in Gallery"]);
    (run[0] as MenuItem).onPick!();
    expect(stop).toHaveBeenCalledWith("c2");
    const bad = clipMenu(a, "c3");
    expect(labels(bad)).toEqual(["Retry", "Original", "Show in Gallery"]);
    expect((bad[0] as MenuItem).meta).toBe("Runner gone");
    (bad[0] as MenuItem).onPick!();
    expect(retry).toHaveBeenCalledWith("c3");
  });

  it("press picks a stretch version by its label (the rows share clip.stretch.version)", async () => {
    const a = stretched();
    a.doc.tracks[0].clips[0] = { ...a.doc.tracks[0].clips[0], stretch: undefined };
    const r = mixerPress(a, "c1", "clip.stretch.version", "120% · +2 st") as Asked;
    expect(r.card.kind).toBe("mix_edit");
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([
      { op: "clip", id: "c1", set: { stretch: { ratio: 1.2, semitones: 2, formants: false } } },
    ]);
  });

  it("Comp chip: Key › Itself ✓, tracks, groups; itself greyed Itself, a loop greyed Loop", () => {
    const a = actOn();
    a.doc.tracks.push({
      id: "t2",
      name: "Kick",
      gain_db: 0,
      pan: 0,
      mute: false,
      solo: false,
      clips: [],
      out: "b2",
      compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0, key: "t1" },
    });
    const t = a.doc.tracks[0];
    const items = chipMenu(a, t, "compressor", t.id);
    expect(labels(items)).toEqual(["Bypass", "Copy", "Paste", "Key", "-", "Reset"]);
    const key = sub(items, "chip.key.menu");
    expect(labels(key)).toEqual(["Itself", "-", "Vocals", "Kick", "-", "Drums", "Band"]);
    const row = (id: string) => key.find((i) => i && i !== "-" && i.id === id) as MenuItem;
    expect(row("chip.key.self").checked).toBe(true);
    expect(row("chip.key.t1").off).toBe("Itself");
    // Vocals keys Kick already: Kick keying Vocals loops, and so do Drums and Band (Kick plays into them)
    expect(row("chip.key.t2").off).toBe("Loop");
    expect(row("chip.key.b2").off).toBe("Loop");
    expect(row("chip.key.b3").off).toBe("Loop");
    // Kick's own compressor: keyed by its own group Drums loops
    const k = sub(chipMenu(a, a.doc.tracks[1], "compressor", "t2"), "chip.key.menu");
    const krow = (id: string) => k.find((i) => i && i !== "-" && i.id === id) as MenuItem;
    expect(krow("chip.key.b2").off).toBe("Loop");
    krow("chip.key.self").onPick!();
    expect(a.edit).toHaveBeenCalledWith([{ op: "compressor", track: "t2", set: { key: null } }]);
  });

  it("the mic is the user's: no strip.arm or mix.record.* in any mixer menu or actions.json", async () => {
    const ids = menus()
      .flatMap(allItems)
      .map((i) => i.id ?? "");
    expect(ids.filter((id) => id === "strip.arm" || id.startsWith("mix.record"))).toEqual([]);
    const { coverage: cov } = await import("./coverage");
    const c = cov("mixer", [
      [{ id: "strip.arm", label: "Arm to record" }],
      [{ id: "mix.record.click", label: "Click" }],
    ]);
    expect(c.unlisted).toEqual(["strip.arm", "mix.record.click"]);
  });
});
