// The keyed compressor (plan 85 §3) against ffmpeg's own sidechaincompress: a stored render (tests/fixtures, made once
// with Homebrew's ffmpeg 9.0.2 from the signals below) matches the port within −60 dB, and a few known points of the law.
import { describe, expect, it } from "vitest";
import fixture from "./fixtures/sidechaincompress.json";
import { KEYED_COMP_SOURCE, makeKeyedComp } from "@/lib/keyed-comp";

const RATE = 8000;
function signals(n = 8000) {
  const main = new Float32Array(n);
  const key = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    main[i] = 0.5 * Math.sin(2 * Math.PI * 220 * t);
    const k = t % 0.25;
    key[i] = 0.9 * Math.exp(-k * 30) * Math.sin(2 * Math.PI * 60 * k);
  }
  return { main, key };
}

describe("keyed-comp", () => {
  it("matches ffmpeg's sidechaincompress within −60 dB", () => {
    const b = Buffer.from(fixture.out, "base64");
    const want = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
    const { main, key } = signals();
    const c = makeKeyedComp(RATE);
    c.set({ threshold: 0.1, ratio: 4, makeup: 2 });
    // in 128-sample blocks, as the worklet runs
    let least = 0;
    for (let i = 0; i < main.length; i += 128)
      least = Math.min(
        least,
        c.run(
          [main.subarray(i, i + 128)],
          [key.subarray(i, i + 128)],
          Math.min(128, main.length - i),
        ),
      );
    let err = 0;
    let sig = 0;
    for (let i = 0; i < want.length; i++) {
      err += (main[i] - want[i]) ** 2;
      sig += want[i] ** 2;
    }
    const db = 10 * Math.log10(err / sig);
    expect(db).toBeLessThan(-60);
    expect(least).toBeLessThan(-3); // the kick ducks it
  });

  it("below the knee only makeup; a silent key keys nothing; a loud steady key settles at the ratio's gain", () => {
    const c = makeKeyedComp(48000);
    c.set({ threshold: 0.1, ratio: 4, makeup: 1 });
    const one = (k: number, n = 48000) => {
      const m = new Float32Array(n).fill(0.5);
      const r = c.run([m], [new Float32Array(n).fill(k)], n);
      return { out: m[n - 1], r };
    };
    expect(one(0).out).toBeCloseTo(0.5, 9);
    expect(one(0).r).toBe(0);
    // a key at 1.0 (20 dB over a −20 dB threshold, past the knee): 20 / 4 = 5 dB over, 15 dB down
    const loud = one(1);
    expect(20 * Math.log10(loud.out / 0.5)).toBeCloseTo(-15, 3);
    expect(loud.r).toBeLessThan(-14.9);
    // makeup applied after, as ffmpeg's
    c.set({ threshold: 0.1, ratio: 4, makeup: 2 });
    expect(one(0, 48000 * 3).out).toBeCloseTo(1, 6);
  });

  it("attack and release coefficients are ffmpeg's: min(1, 4000 / (ms × rate))", () => {
    const c = makeKeyedComp(48000);
    c.set({ threshold: 0.001, ratio: 20, makeup: 1, attack: 3, release: 250 });
    // one sample of a 1.0 key moves the detector by the attack coefficient: 4000 / (3 × 48000)
    const m = [new Float32Array(1).fill(1)];
    c.run(m, [new Float32Array(1).fill(1)], 1);
    const a = 4000 / (3 * 48000);
    const thres = Math.log(0.001);
    const slope = Math.log(a);
    // past the knee stop (0.001 × √8): plain ratio law
    const g = Math.exp((slope - thres) / 20 + thres - slope);
    expect(m[0][0]).toBeCloseTo(g, 6); // float32 samples
  });

  it("the worklet module carries the same law and registers keyed-comp", () => {
    expect(KEYED_COMP_SOURCE).toContain('registerProcessor("keyed-comp"');
    expect(KEYED_COMP_SOURCE).toContain("attackCoeff");
    // its source text runs on its own (nothing outside it)
    const make = new Function(
      `${KEYED_COMP_SOURCE.split("class KeyedComp")[0]}; return makeKeyedComp;`,
    )();
    const c = make(8000);
    c.set({ threshold: 0.1, ratio: 4, makeup: 2 });
    const { main, key } = signals(256);
    expect(c.run([main], [key], 256)).toBeLessThanOrEqual(0);
  });
});
