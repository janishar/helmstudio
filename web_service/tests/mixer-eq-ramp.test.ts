// The EQ drag crash (owner, 2026-12-09: "eq is crashing draging the 2nd point"): Tone's rampTo ramps a biquad's
// gain (a dB param) exponentially, which goes NaN once it crosses 0 dB. A fake Param with Tone's checks: a value in
// its range, and an exponential ramp only between two values of one sign (Tone interpolates v0 * (v1 / v0)^t).
import { describe, expect, it } from "vitest";
import { bandDrag, NEW_BANDS, type EQBand } from "@/lib/mixer";
import { eqBands, rampSafe, type Rampable } from "@/lib/mixer-engine";

function param(v0: number, minValue: number, maxValue: number) {
  let v = v0;
  const check = (x: number) => {
    if (!(x >= minValue && x <= maxValue))
      throw new RangeError(`Value must be within [${minValue}, ${maxValue}], got: ${x}`);
  };
  const p: Rampable & { value: () => number } = {
    minValue,
    maxValue,
    value: () => v,
    linearRampTo: (x) => (check(x), (v = x)),
    exponentialRampTo: (x) => {
      check(x === 0 ? 1e-7 : x);
      check(v * (Math.abs(x) / v) ** 0.5); // mid-ramp, as cancelAndHoldAtTime reads it
      v = x;
    },
  };
  return p;
}
const biquad = (b: { hz: number; db: number; q: number }) => ({
  frequency: param(b.hz, 0, 24000),
  gain: param(b.db, -Infinity, 1541.27),
  Q: param(b.q, -3.4e38, 3.4e38),
});
/** Tone's rampTo before the fix: frequency and decibels exponential. */
const toneRampTo = (p: Rampable, x: number, exp: boolean) =>
  exp ? p.exponentialRampTo(x, 0.02) : p.linearRampTo(x, 0.02);

describe("EQ drag on the live engine", () => {
  const all = { on: true, bands: NEW_BANDS.map((b) => ({ ...b, on: true })) };

  it("reproduces the crash: band 2 (a bell) dragged from −3 dB to +3 dB, gain ramped exponentially", () => {
    const at = (db: number) => eqBands({ ...all, bands: all.bands.map((b, i) => (i === 1 ? { ...b, db } : b)) })[1];
    const was = at(-3) as { hz: number; db: number; q: number };
    const now = at(3) as { db: number };
    expect(() => toneRampTo(biquad(was).gain, now.db, true)).toThrow(/got: NaN/);
  });

  it("drags every band, of every type, over the whole box with no NaN and no throw", () => {
    const types: EQBand["type"][] = ["bell", "low_shelf", "high_shelf", "low_cut", "high_cut", "notch"];
    for (const type of types)
      for (let i = 0; i < 8; i++) {
        const start = { ...NEW_BANDS[i], type, on: true };
        const bands = all.bands.map((b, k) => (k === i ? start : b));
        const built = eqBands({ on: true, bands })[i];
        const nodes = built.type === "iir" ? null : biquad(built);
        for (const dx of [-400, -50, 0, 37, 400])
          for (const dy of [-200, -40, 0, 13, 200]) {
            const moved = bandDrag(start, dx, dy);
            for (const k of ["hz", "db", "q"] as const) expect(Number.isFinite(moved[k])).toBe(true);
            const b = eqBands({ on: true, bands: bands.map((x, k) => (k === i ? moved : x)) })[i];
            if (b.type === "iir") {
              expect([...b.ff, ...b.fb].every(Number.isFinite)).toBe(true);
              continue;
            }
            rampSafe(nodes!.frequency, b.hz, true);
            rampSafe(nodes!.gain, b.db);
            rampSafe(nodes!.Q, b.q);
            expect(nodes!.gain.value()).toBe(b.db);
          }
      }
  });

  it("never ramps to a non-finite value, clamps to the range, exponential only above 0", () => {
    const p = param(5, 0, 10);
    rampSafe(p, NaN, true);
    rampSafe(p, Infinity);
    expect(p.value()).toBe(5);
    rampSafe(p, 50, true);
    expect(p.value()).toBe(10);
    rampSafe(p, -1, true); // clamped to 0: linear, not exponential
    expect(p.value()).toBe(0);
  });

  it("a drag in a box not laid out (width 0) leaves the band where it was", () => {
    const b = NEW_BANDS[1];
    expect(bandDrag(b, NaN, Infinity)).toEqual(bandDrag(b, 0, 0));
  });
});
