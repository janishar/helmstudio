// Record from a mic (plan 85 §1): the 24-bit WAV, where the take lands (latency, Offset, before 0:00), its title, and
// the new-track fallback when the span is taken or nothing is armed.
import { describe, expect, it, vi } from "vitest";
import { barS, Capture, landOps, placeAt, takeTitle, troubleOf, writeWav } from "@/lib/record";
import type { MixDoc } from "@/lib/mixer";

const s24 = (v: DataView, o: number) => {
  const x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getUint8(o + 2) << 16);
  return x & 0x800000 ? x - 0x1000000 : x;
};
const text = (v: DataView, o: number, n: number) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)));

describe("writeWav", () => {
  it("mono: a 24-bit PCM header and its samples, clipped to ±1", () => {
    const v = new DataView(writeWav([new Float32Array([0, 0.5, -1, 2])], 48000));
    expect([text(v, 0, 4), text(v, 8, 4), text(v, 12, 4), text(v, 36, 4)]).toEqual([
      "RIFF",
      "WAVE",
      "fmt ",
      "data",
    ]);
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // channels
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(48000 * 3); // bytes a second
    expect(v.getUint16(32, true)).toBe(3); // block
    expect(v.getUint16(34, true)).toBe(24);
    expect(v.getUint32(40, true)).toBe(12);
    expect(v.getUint32(4, true)).toBe(36 + 12);
    expect([0, 1, 2, 3].map((i) => s24(v, 44 + i * 3))).toEqual([
      0,
      Math.round(0.5 * 0x7fffff),
      -0x800000,
      0x7fffff,
    ]);
  });

  it("stereo: frames interleaved L R", () => {
    const v = new DataView(
      writeWav([new Float32Array([0.25, -0.25]), new Float32Array([-0.5, 0.5])], 44100),
    );
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint16(32, true)).toBe(6);
    expect(v.getUint32(40, true)).toBe(12);
    expect([0, 1, 2, 3].map((i) => s24(v, 44 + i * 3))).toEqual([
      Math.round(0.25 * 0x7fffff),
      Math.round(-0.5 * 0x800000),
      Math.round(-0.25 * 0x800000),
      Math.round(0.5 * 0x7fffff),
    ]);
  });
});

describe("placeAt", () => {
  const l = { output: 0.02, base: 0.005, input: 0.01 };
  it("start less output + base + input latency, plus the device's Offset", () => {
    expect(placeAt(48, l)).toEqual({ at: 47.965, in: 0 });
    expect(placeAt(48, l, 15)).toEqual({ at: 47.98, in: 0 });
  });
  it("before 0:00: at 0, the head trimmed", () => {
    expect(placeAt(0, l)).toEqual({ at: 0, in: 0.035 });
  });
});

describe("takeTitle", () => {
  it('"<track> <n>": one more than the highest of that track\'s', () => {
    const takes = (titles: string[]) =>
      Object.fromEntries(
        titles.map((title, i) => [String(i), { id: String(i), title, url: "", duration_s: 1 }]),
      );
    expect(takeTitle({ takes: takes([]) }, "Guitar")).toBe("Guitar 1");
    expect(takeTitle({ takes: takes(["Guitar 1", "Guitar 3", "Bass 7"]) }, "Guitar")).toBe(
      "Guitar 4",
    );
    expect(takeTitle({ takes: takes(["Mic (1) 2"]) }, "Mic (1)")).toBe("Mic (1) 3");
  });
});

describe("landOps", () => {
  const doc: MixDoc = {
    tracks: [
      {
        id: "t1",
        name: "Guitar",
        gain_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        clips: [{ id: "c1", take_id: "x", at: 10, in: 0, out: 5 }],
      },
    ],
    sections: [],
    buses: [],
    master: { gain_db: 0, lufs: -14 },
  };
  const take = { id: "T", title: "Guitar 2", seconds: 4 };
  it("a free span: one clip_add on the armed track", () => {
    expect(landOps(doc, "t1", take, { at: 20, in: 0 })).toEqual([
      { op: "clip_add", track: "t1", clip: { id: "c2", take_id: "T", at: 20, out: 4 } },
    ]);
  });
  it("the span taken: a new track under it named as the take, then the clip (one edit)", () => {
    expect(landOps(doc, "t1", take, { at: 12, in: 0.5 })).toEqual([
      { op: "track_add", track: { id: "t2", name: "Guitar 2" }, after: "t1" },
      { op: "clip_add", track: "t2", clip: { id: "c2", take_id: "T", at: 12, in: 0.5, out: 4 } },
    ]);
  });
  it("touching the clip before is free; nothing armed lands on a new track Mic", () => {
    expect(landOps(doc, "t1", take, { at: 15, in: 0 })[0].op).toBe("clip_add");
    expect(landOps(doc, null, take, { at: 0, in: 0 })[0]).toEqual({
      op: "track_add",
      track: { id: "t2", name: "Mic" },
    });
  });
});

describe("count-in and states", () => {
  it("a bar is four beats at the mix's bpm, 120 when absent", () => {
    expect(barS(undefined)).toBe(2);
    expect(barS(90)).toBeCloseTo(2.6667, 4);
  });
  it("getUserMedia's errors in the board's words", () => {
    expect(troubleOf({ name: "NotAllowedError" }, false)).toBe("Mic blocked");
    expect(troubleOf({ name: "NotAllowedError" }, true)).toBe("Mic off in System Settings");
    expect(troubleOf({ name: "NotFoundError" }, false)).toBe("No mic");
  });
});

describe("Stop flushes the last partial chunk", () => {
  it("take() after flush() holds the worklet's partial chunk, not zeros", async () => {
    // a Capture without an AudioContext: its fields as the constructor sets them, a fake worklet port
    const posted: unknown[] = [];
    const c = Object.assign(Object.create(Capture.prototype), {
      chunks: [],
      keepFrom: 0,
      flushed: null,
      onLevel: null,
      ctx: { sampleRate: 1000 },
      stream: { getAudioTracks: () => [{ getSettings: () => ({ channelCount: 1 }) }] },
      node: { port: { postMessage: (m: unknown) => posted.push(m) } },
    }) as Capture;
    c.onChunk({ t: 0, chs: [new Float32Array(4).fill(0.5)] }); // a full chunk (4 frames here)
    const done = c.flush();
    expect(posted).toEqual(["flush"]);
    c.onChunk({ t: 0.004, chs: [new Float32Array(2).fill(0.25)], flush: true }); // the worklet's reply
    await done;
    expect(Array.from(c.take(0, 0.006))).toEqual([
      Float32Array.from([0.5, 0.5, 0.5, 0.5, 0.25, 0.25]),
    ]);
  });
});

describe("Capture.open", () => {
  it("makes its worklet with the engine's factory, never the browser's AudioWorkletNode on Tone's context", async () => {
    // e2e 2026-12-16: Tone's context is standardized-audio-context's; `new AudioWorkletNode(it, …)` threw and Record
    // showed "Mic blocked"
    const node = { connect: vi.fn(() => node), port: {} };
    const ctx = {
      state: "running",
      audioWorklet: { addModule: vi.fn(async () => undefined) },
      createMediaStreamSource: () => ({ connect: () => node }),
      createGain: () => ({ gain: {}, connect: vi.fn() }),
      destination: {},
    } as unknown as AudioContext;
    const stream = { getAudioTracks: () => [{ getSettings: () => ({ channelCount: 1 }) }] };
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      value: { getUserMedia: async () => stream },
      configurable: true,
    });
    const worklet = vi.fn(() => node as unknown as AudioWorkletNode);
    const c = await Capture.open(ctx, worklet);
    expect(worklet).toHaveBeenCalledWith(
      "hs-capture",
      expect.objectContaining({ channelCount: 1 }),
    );
    expect(c.stream).toBe(stream);
  });
});
