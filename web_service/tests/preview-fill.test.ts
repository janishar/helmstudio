// @vitest-environment jsdom
// A slowed clip's fill version keeps its <video> across setDoc (each board read while a run reports progress): it was
// dropped and remade every time, so the Magic player went black about once a second (owner 2026-12-13: "why video
// view flikerin gin this magic").
import { describe, expect, it } from "vitest";
import { Preview } from "@/lib/timeline-preview";
import { normalize, type Doc, type Takes } from "@/lib/timeline";

const T = "aaaaaaaa-0000-4000-8000-000000000004";
const takes: Takes = {
  [T]: {
    kind: "video",
    duration_s: 4,
    fps: 24,
    frames: 96,
    has_audio: true,
    width: 704,
    height: 448,
    bytes: 1,
  },
} as unknown as Takes;
const doc = {
  target: { width: 704, height: 448, fps: 24, sample_rate: 48000 },
  tracks: [
    { kind: "video", clips: [{ id: "a", take_id: T, in: 0, out: 4, hold: 8, speed: "fill" }] },
  ],
} as unknown as Doc;

describe("Preview fill version", () => {
  it("keeps the fill's video across setDoc; a newer version gets its own", () => {
    const n = normalize(doc, takes);
    if (!("document" in n)) throw new Error(JSON.stringify(n.problems));
    const stage = document.createElement("div");
    const p = new Preview(
      stage,
      () => undefined,
      () => undefined,
    );
    const urls = { [T]: "/t.mp4", f1: "/f1.mp4", f2: "/f2.mp4" };
    p.fills = { a: { take: "f1", from: 0 } };
    p.setDoc(n.document, takes, urls);
    const v = stage.querySelector("video")!;
    expect(v.getAttribute("src")).toBe("/f1.mp4");
    p.setDoc(n.document, takes, { ...urls });
    expect(stage.querySelectorAll("video")).toHaveLength(1);
    expect(stage.querySelector("video")).toBe(v);
    p.fills = { a: { take: "f2", from: 0 } };
    p.setDoc(n.document, takes, urls);
    expect([...stage.querySelectorAll("video")].map((x) => x.getAttribute("src"))).toEqual([
      "/f2.mp4",
    ]);
  });
});
