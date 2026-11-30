// A video's own sound and Turn off on a Magic board (API 1.115, plan 44, docs/mock/SoundAndDisable.dc.html): Detach
// sound's lane pick (one Sound lane for a multi-select, a new one when none is free under every shot), Turn off's
// toggle, Put sound back, and Play: a shot's own sound at its level, off shots black and silent, off lanes silent.
import { describe, expect, it } from "vitest";
import { sampleBoard } from "@/lib/magic-fixture";
import { backTo, detachOps, offOps, putBackOps, soundText } from "@/lib/magic-off";
import { playable, toSequence } from "@/lib/magic-play";
import { frameAt } from "@/lib/timeline";
import type { Block, Doc } from "@/lib/magic";

const get = (d: Doc, id: string) => d.blocks.find((b) => b.id === id)!;
const sounded = () => {
  const { doc, takes } = sampleBoard();
  for (const id of ["s1", "s3"]) {
    const b = get(doc, id);
    (takes[b.pinned ?? b.takes.at(-1)!] as { has_audio?: boolean }).has_audio = true;
  }
  return { doc, takes };
};

describe("Detach sound", () => {
  it("one shot: studio picks the lane", () => {
    const { doc } = sampleBoard();
    expect(detachOps(doc, [get(doc, "s3")])).toEqual([{ op: "detach", id: "s3" }]);
  });
  it("several: a new Sound lane when the Sound lane is busy under one of them", () => {
    const { doc } = sampleBoard(); // Rain on a shelter (0-9 s) is under Shot 1
    expect(detachOps(doc, [get(doc, "s1"), get(doc, "s3")])).toEqual([
      { op: "lane_add", lane: { id: "l1", name: "Sound", role: "sound" } },
      { op: "detach", id: "s1", lane: "l1" },
      { op: "detach", id: "s3", lane: "l1" },
    ]);
  });
  it("several: the Sound lane when it is free under every one", () => {
    const { doc } = sampleBoard();
    doc.blocks = doc.blocks.filter((b) => b.lane !== "sound");
    expect(detachOps(doc, [get(doc, "s1"), get(doc, "s3")])).toEqual([
      { op: "detach", id: "s1", lane: "sound" },
      { op: "detach", id: "s3", lane: "sound" },
    ]);
  });
  it("Put sound back: the detached block out, the shot's sound on at its level", () => {
    const { doc, takes } = sounded();
    const shot = get(doc, "s3") as Block & { mute?: boolean };
    shot.mute = true;
    const t = shot.takes.at(-1)!;
    const s: Block = {
      ...shot,
      id: "x9",
      lane: "sound",
      kind: "sound",
      name: "Sound of Shot 3",
      request: { kind: "sound" },
      takes: [t],
      pinned: t,
      gain_db: -6,
    };
    doc.blocks.push(s);
    doc.links.push({ block: "x9", to: ["s3"] });
    expect(soundText(doc, shot, takes)).toBe("muted · detached");
    expect(backTo(doc, s, takes)?.id).toBe("s3");
    expect(putBackOps(s, shot)).toEqual([
      { op: "delete", ids: ["x9"], mode: "overwrite" },
      { op: "block", id: "s3", set: { mute: null, gain_db: -6 } },
    ]);
    // Play: a sound block holding a video take plays it as a video's sound
    expect(toSequence(doc, takes).facts[t]).toMatchObject({ kind: "video", has_audio: true });
  });
});

describe("Turn off", () => {
  it("turns all off when any is on, else all on", () => {
    const { doc } = sampleBoard();
    expect(offOps(doc, ["s1", "s2"])).toEqual([
      { op: "block", id: "s1", set: { off: true } },
      { op: "block", id: "s2", set: { off: true } },
    ]);
    for (const id of ["s1", "s2"]) (get(doc, id) as { off?: boolean }).off = true;
    expect(offOps(doc, ["s1", "s2"]).map((o) => "set" in o && o.set)).toEqual([
      { off: null },
      { off: null },
    ]);
  });
});

describe("Play (toSequence)", () => {
  it("plays a shot's own sound at its level; an off shot is black and silence, an off lane silent", () => {
    const { doc, takes } = sounded();
    get(doc, "s1").gain_db = -6;
    (get(doc, "s3") as { off?: boolean }).off = true;
    (doc.lanes.find((l) => l.id === "music") as { off?: boolean }).off = true;
    const { doc: seq, facts } = toSequence(doc, takes);
    expect(seq.tracks[0].clips.find((c) => c.id === "s1")).toMatchObject({ gain_db: -6 });
    expect(seq.tracks[0].clips.find((c) => c.id === "s3")).toMatchObject({ off: true });
    expect(facts[get(doc, "s1").pinned!]).toMatchObject({ kind: "video", has_audio: true });
    const music = seq.tracks.find((t) => t.clips.length === 0 && t.kind === "audio");
    expect(music).toBeTruthy();
    const p = playable(doc, takes)!;
    const fps = doc.target.fps;
    const at1 = frameAt(p.doc, 2 * fps, p.facts);
    expect(at1.sounds.find((s) => s.clip === "s1")?.gain_db).toBe(-6);
    const at3 = frameAt(p.doc, 20 * fps, p.facts);
    expect(at3.pictures.find((x) => x.clip === "s3")).toBeUndefined();
    expect(at3.sounds.find((s) => s.clip === "s3")).toBeUndefined();
    expect(at3.sounds.find((s) => s.clip === "m1")).toBeUndefined();
  });
});
