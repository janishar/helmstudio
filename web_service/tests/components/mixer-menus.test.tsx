// @vitest-environment jsdom
// The Mixer's menus have their Assistant twin (plan 46 §4): every item of every builder has a written id listed under
// screen `mixer` in actions.json, every listed id is reachable, and `press` holds an edit for the mix_edit card,
// a delete for the delete card, and refuses a greyed item with its reason.
import { describe, expect, it, vi } from "vitest";
import { coverage } from "./coverage";
import type { Item } from "@/components/context-menu";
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
  sectionMenu,
  selectionMenu,
  sendMenu,
  stripMenu,
  type Act,
} from "@/components/mixer/menus";
import { zoomItems } from "@/components/timeline/tools";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import { NEW_BANDS, type MixDoc } from "@/lib/mixer";

const T = "11111111-1111-4111-8111-111111111111";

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
    mix: { id: "m1", name: "Hill theme mix", revision: 3, takes: {} },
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
    laneMenu(a, a.doc.buses[0], "fx:size"),
    busMenu(a, a.doc.buses[0]),
    busMenu(a, a.doc.buses[1]),
    sendMenu(a, t, a.doc.buses[0]),
    bandTypeMenu(a, t.eq, t.id, 3),
  ];
}

describe("Mixer menus", () => {
  it("every item has an id listed for the mixer, and every listed id is reachable", () => {
    const c = coverage("mixer", menus());
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    expect(c.stale).toEqual([]);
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
    expect((mixerPress(a, "c1", "clip.regenerate.cover") as Outcome).error).toMatch(
      /Not ready yet/,
    );
    expect((mixerPress(a, "t1", "strip.split_stems") as Outcome).status).toBe("done");
    expect(a.split).toHaveBeenCalledWith(T);
    expect((mixerPress(a, "master", "master.compare") as Outcome).status).toBe("done");
    expect(a.setAB).toHaveBeenCalledWith("master");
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
