// @vitest-environment jsdom
// The Mixer's menus have their Assistant twin (plan 46 §4): every item of every builder has a written id listed under
// screen `mixer` in actions.json, every listed id is reachable, and `press` holds an edit for the mix_edit card,
// a delete for the delete card, and refuses a greyed item with its reason.
import { describe, expect, it, vi } from "vitest";
import { coverage } from "./coverage";
import type { Item } from "@/components/context-menu";
import {
  addMenu,
  chipMenu,
  clipMenu,
  laneMenu,
  masterMenu,
  mixMenu,
  mixerPress,
  pointMenu,
  sectionMenu,
  selectionMenu,
  stripMenu,
  type Act,
} from "@/components/mixer/menus";
import { zoomItems } from "@/components/timeline/tools";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import type { MixDoc } from "@/lib/mixer";

const T = "11111111-1111-4111-8111-111111111111";

function actOn(over: Partial<Act> = {}): Act {
  const doc: MixDoc = {
    reverb_kind: "hall",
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
        eq: {
          on: true,
          low_db: 0,
          mid_db: 0,
          high_db: 2,
          low_hz: 120,
          mid_hz: 1200,
          high_hz: 8000,
        },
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
    magicOpen: vi.fn(),
    versions: vi.fn(),
    showTake: vi.fn(),
    lane: { track: "t1", lane: "volume" },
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
    chipMenu(a, t, "eq"),
    pointMenu(a, t, "volume", 0),
    laneMenu(a, t, "volume"),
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
    expect((mixerPress(a, "mix", "mix.send_to_magic") as Outcome).status).toBe("done");
    expect(a.magicOpen).toHaveBeenCalled();
    expect((mixerPress(a, "master", "master.compare") as Outcome).status).toBe("done");
    expect(a.setAB).toHaveBeenCalledWith("master");
  });

  it("a fade is set with a value", async () => {
    const a = actOn();
    const r = mixerPress(a, "c1", "clip.fade.out", 2) as Asked;
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "clip", id: "c1", set: { fade_out: 2 } }]);
  });
});
