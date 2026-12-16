// @vitest-environment jsdom
// Record's input (plan 85 §1): one getUserMedia at a time; a capture that arrives after a close (or unmount) is
// closed at once, so no second stream keeps the mic on.
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MixDoc } from "@/lib/mixer";

const opens: { resolve: (c: unknown) => void }[] = [];
vi.mock("@/lib/record", async (orig) => {
  const m = await orig<typeof import("@/lib/record")>();
  return {
    ...m,
    inputs: async () => [],
    Capture: {
      open: () => new Promise((resolve) => opens.push({ resolve })),
    },
  };
});
import { useRecorder } from "@/components/mixer/record";

const doc: MixDoc = {
  tracks: [{ id: "t1", name: "Bass", gain_db: 0, pan: 0, mute: false, solo: false, clips: [] }],
  sections: [],
  buses: [],
  master: { gain_db: 0, lufs: -14 },
};
const mix = { id: "m1", name: "Mix", doc } as unknown as Parameters<typeof useRecorder>[0]["mix"];
const fakeCap = () => ({ close: vi.fn(), onLevel: null, source: null });

beforeEach(() => {
  opens.length = 0;
  localStorage.clear();
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: vi.fn() },
    configurable: true,
  });
});
afterEach(() => vi.useRealTimers());

const hook = () => {
  const engine = { current: { raw: {}, monitor: vi.fn() } as never }; // a ref: stable, as the page's
  return renderHook(() =>
    useRecorder({
      mix,
      doc,
      engine,
      edit: async () => "",
    }),
  );
};

describe("Record's input opens once", () => {
  it("arm, then Try again while the prompt is up: one getUserMedia, one capture", async () => {
    vi.useFakeTimers();
    const r = hook();
    act(() => r.result.current.arm("t1"));
    await act(async () => void vi.runAllTimers()); // the arm effect's open
    act(() => r.result.current.tryAgain()); // a second open while pending
    expect(opens.length).toBe(1);
    const c = fakeCap();
    await act(async () => opens[0].resolve(c));
    expect(c.close).not.toHaveBeenCalled();
  });

  it("unmounted while the prompt is up: the late capture is closed at once", async () => {
    vi.useFakeTimers();
    const r = hook();
    act(() => r.result.current.arm("t1"));
    await act(async () => void vi.runAllTimers());
    expect(opens.length).toBe(1);
    r.unmount();
    const c = fakeCap();
    await act(async () => opens[0].resolve(c));
    expect(c.close).toHaveBeenCalledTimes(1);
  });
});

describe("Count-in ends in recording", () => {
  it("flips to rec at its end though the page re-renders faster than the 50 ms check (e2e 2026-12-16)", async () => {
    vi.useFakeTimers();
    localStorage.setItem("hs-mix-arm", JSON.stringify({ m1: "t1" }));
    const param = {
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    };
    const node = () => ({
      frequency: {},
      gain: param,
      connect: (n: unknown) => n,
      start: vi.fn(),
      stop: vi.fn(),
    });
    const raw = { currentTime: 10, createOscillator: node, createGain: node, destination: {} };
    const engine = {
      current: {
        raw,
        time: 10,
        monitor: vi.fn(),
        play: vi.fn(async () => undefined),
        ctxAt: () => raw.currentTime + 2, // one bar at 120 bpm counts in first
      } as never,
    };
    const r = renderHook(() => useRecorder({ mix, doc, engine, edit: async () => "" }));
    await act(async () => void vi.advanceTimersByTime(1)); // the arm effect's open
    await act(async () => opens[0].resolve({ ...fakeCap(), keep: vi.fn() }));
    await act(async () => void r.result.current.record());
    expect(r.result.current.phase.k).toBe("count");
    // 3 s of 20 ms frames, each re-rendering the page (a new `edit`, so a new `stop`)
    for (let i = 0; i < 150; i++) {
      raw.currentTime += 0.02;
      act(() => {
        vi.advanceTimersByTime(20);
        r.rerender();
      });
    }
    expect(r.result.current.phase.k).toBe("rec");
  });
});
