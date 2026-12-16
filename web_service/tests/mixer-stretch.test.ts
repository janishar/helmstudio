// Stretch and pitch (plan 85 §2) and the sidechain's plan (§3): a clip's end with its stretch, the ⌥ edge drag's
// ops, the words, the versions, the engine's plan (the ready version played, a keyed compressor and its tap).
import { describe, expect, it } from "vitest";
import {
  clipEnd,
  clipLen,
  edgeStretchOps,
  lengthOf,
  loopRoom,
  preview,
  stretchOf,
  stretchText,
  withStretch,
  type Clip,
  type MixDoc,
} from "@/lib/mixer";
import { planOf, shapeOf } from "@/lib/mixer-engine";

const T = "11111111-1111-4111-8111-111111111111";
const V = "22222222-2222-4222-8222-222222222222";
const clip = (over: Partial<Clip> = {}): Clip => ({
  id: "c1",
  take_id: T,
  at: 10,
  in: 2,
  out: 12,
  ...over,
});
const docOf = (clips: Clip[]): MixDoc => ({
  tracks: [
    { id: "t1", name: "Bass", gain_db: 0, pan: 0, mute: false, solo: false, clips },
    {
      id: "t2",
      name: "Kick",
      gain_db: 0,
      pan: 0,
      mute: true,
      solo: false,
      clips: [],
      compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 2 },
    },
  ],
  sections: [],
  buses: [],
  master: { gain_db: 0, lufs: -14 },
});

describe("a clip's end with its stretch", () => {
  it("at + (out − in) × ratio, everywhere the page reads it", () => {
    const c = clip({ stretch: { ratio: 1.2, semitones: 2, formants: false } });
    expect(clipLen(c)).toBeCloseTo(12);
    expect(clipEnd(c)).toBeCloseTo(22);
    expect(clipEnd(clip())).toBe(20);
    expect(lengthOf(docOf([c]))).toBeCloseTo(22);
    // Loop's room counts the stretched length
    expect(loopRoom(docOf([c]), "c1", 50)).toBe(3);
  });

  it("withStretch keeps fields absent; {1, 0} or null takes it off", () => {
    const c = clip({ stretch: { ratio: 1.2, semitones: 2, formants: true } });
    expect(withStretch(c, { ratio: 0.9 }).stretch).toEqual({
      ratio: 0.9,
      semitones: 2,
      formants: true,
    });
    expect(withStretch(c, { ratio: 1, semitones: 0 }).stretch).toBeUndefined();
    expect(withStretch(c, null).stretch).toBeUndefined();
    // the draft shows it at once (a knob's drag, the Assistant's card)
    const d = preview(docOf([clip()]), [
      { op: "clip", id: "c1", set: { stretch: { ratio: 1.5 } } },
    ]);
    expect(clipEnd(d.tracks[0].clips[0])).toBeCloseTo(25);
  });

  it("its words: the badge, the Inspector's row", () => {
    expect(stretchText({ ratio: 1.2, semitones: 2 })).toBe("120% · +2 st");
    expect(stretchText({ ratio: 0.9, semitones: 0 })).toBe("90%");
    expect(stretchText({ ratio: 1, semitones: -1.5 })).toBe("−1.5 st");
    expect(stretchText({ ratio: 1.2, semitones: 2 }, true)).toBe("120% · +2.0 st");
  });
});

describe("⌥ drag on an edge (XR6)", () => {
  it("the end edge: one clip op, ratio = new length ÷ the span, clamped 50-200 %", () => {
    const c = clip();
    expect(edgeStretchOps(c, "tail", 12)).toEqual([
      { op: "clip", id: "c1", set: { stretch: { ratio: 1.2 } } },
    ]);
    expect(edgeStretchOps(c, "tail", 40)[0]).toEqual({
      op: "clip",
      id: "c1",
      set: { stretch: { ratio: 2 } },
    });
  });
  it("the start edge keeps the end: moved first when it grows, stretched first when it shrinks", () => {
    const c = clip();
    expect(edgeStretchOps(c, "head", 15)).toEqual([
      { op: "clip_move", id: "c1", at: 5 },
      { op: "clip", id: "c1", set: { stretch: { ratio: 1.5 } } },
    ]);
    expect(edgeStretchOps(c, "head", 8)).toEqual([
      { op: "clip", id: "c1", set: { stretch: { ratio: 0.8 } } },
      { op: "clip_move", id: "c1", at: 12 },
    ]);
  });
});

describe("versions and the engine's plan", () => {
  const st = { ratio: 1.2, semitones: 2, formants: false };
  const stretches = [
    { take_id: T, ...st, state: "ready" as const, progress: 1, version_id: V },
    {
      take_id: T,
      ratio: 0.9,
      semitones: 0,
      formants: false,
      state: "running" as const,
      progress: 0.4,
    },
  ];
  it("a clip's state is the one with its take and key", () => {
    expect(stretchOf({ stretches }, clip({ stretch: st }))?.version_id).toBe(V);
    expect(stretchOf({ stretches }, clip({ stretch: { ...st, formants: true } }))).toBeUndefined();
    expect(stretchOf({ stretches }, clip())).toBeUndefined();
  });
  it("the plan plays a stretched clip's ready version; a running one plays its take", () => {
    const d = docOf([
      clip({ stretch: st }),
      clip({ id: "c2", at: 30, stretch: { ...st, ratio: 0.9, semitones: 0 } }),
    ]);
    const p = planOf(d, stretches);
    expect(p.tracks[0].plays).toEqual({ c1: V });
    expect(p.end).toBeCloseTo(30 + 9);
  });
  it("a keyed compressor carries its key and ffmpeg's numbers; the key changes the graph; a muted source keys nothing", () => {
    const d = docOf([clip()]);
    d.tracks[0].compressor = { on: true, threshold_db: -20, ratio: 4, makeup_db: 6, key: "t2" };
    const p = planOf(d);
    const comp = p.tracks[0].chain.find((f) => f.kind === "compressor");
    expect(comp).toMatchObject({ key: "t2", keyed: { ratio: 4 } });
    expect(comp?.kind === "compressor" && comp.keyed.threshold).toBeCloseTo(0.1);
    expect(comp?.kind === "compressor" && comp.keyed.makeup).toBeCloseTo(1.9953, 3);
    expect(p.tracks[1].keys).toBe(false); // Kick muted
    const unkeyed = planOf({
      ...d,
      tracks: [
        { ...d.tracks[0], compressor: { ...d.tracks[0].compressor!, key: undefined } },
        d.tracks[1],
      ],
    });
    expect(shapeOf(unkeyed)).not.toBe(shapeOf(p));
    // solo never silences a key
    const solo = planOf({
      ...d,
      tracks: [
        { ...d.tracks[0], solo: true },
        { ...d.tracks[1], mute: false },
      ],
    });
    expect([solo.tracks[1].on, solo.tracks[1].keys]).toEqual([false, true]);
    // a source behind a muted group keys nothing (as the render's keySounds)
    const grouped = planOf({
      ...d,
      tracks: [d.tracks[0], { ...d.tracks[1], mute: false, out: "g1" }],
      buses: [
        {
          id: "g1",
          kind: "group",
          name: "Drums",
          gain_db: 0,
          pan: 0,
          mute: true,
        } as MixDoc["buses"][number],
      ],
    });
    expect(grouped.tracks[1].keys).toBe(false);
    expect(grouped.groups[0].keys).toBe(false);
  });
});
