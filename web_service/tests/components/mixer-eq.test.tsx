// @vitest-environment jsdom
// The EQ curve's dots (MX4): drag maths, keys, double-click reset and their slider a11y.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EqCurve } from "@/components/mixer/strips";
import { DEFAULTS, eqDrag, eqKey, eqDotText, eqSnap, eqX } from "@/lib/mixer";

afterEach(cleanup);

describe("EQ dot maths", () => {
  it("snaps like the knob and keeps each band in its range", () => {
    expect(eqSnap("mid", 2.26, 1234)).toEqual({ db: 2.5, hz: 1200 });
    expect(eqSnap("low", 40, 5)).toEqual({ db: 18, hz: 20 });
    expect(eqSnap("high", -40, 50000)).toEqual({ db: -18, hz: 20000 });
    expect(eqSnap("mid", 0, 100)).toEqual({ db: 0, hz: 200 });
  });
  it("drags up for gain and right for frequency on the log axis", () => {
    expect(eqDrag("mid", 0, 1200, 0, 0)).toEqual({ db: 0, hz: 1200 });
    expect(eqDrag("mid", 0, 1200, 0, -45)).toEqual({ db: 18, hz: 1200 });
    expect(eqDrag("mid", 0, 1200, 100, 5)).toEqual({ db: -2, hz: 8000 });
    expect(eqDrag("low", 0, 120, eqX(240) - eqX(120), 0).hz).toBe(240);
  });
  it("moves on arrows: 0.5 dB, a sixth of an octave; shift 5 dB, an octave", () => {
    expect(eqKey("mid", 0, 1200, "ArrowUp", false)).toEqual({ db: 0.5, hz: 1200 });
    expect(eqKey("mid", 0, 1200, "ArrowDown", true)).toEqual({ db: -5, hz: 1200 });
    expect(eqKey("mid", 0, 1200, "ArrowRight", false)).toEqual({ db: 0, hz: 1300 });
    expect(eqKey("mid", 0, 1200, "ArrowLeft", true)).toEqual({ db: 0, hz: 600 });
    expect(eqKey("mid", 0, 1200, "Enter", false)).toBeNull();
  });
  it("says the band, gain and frequency", () => {
    expect(eqDotText("mid", 2, 1200)).toBe("Mid +2.0 dB at 1.2 kHz");
    expect(eqDotText("low", -3, 120)).toBe("Low −3.0 dB at 120 Hz");
  });
});

describe("EqCurve", () => {
  const e = { ...DEFAULTS.eq, mid_db: 2 };
  it("shows each dot as a slider", () => {
    render(<EqCurve e={e} onDrag={vi.fn()} onSet={vi.fn()} />);
    const s = screen.getAllByRole("slider");
    expect(s.map((x) => x.getAttribute("aria-valuetext"))).toEqual([
      "Low 0.0 dB at 120 Hz",
      "Mid +2.0 dB at 1.2 kHz",
      "High 0.0 dB at 8 kHz",
    ]);
    expect(s[1].getAttribute("aria-valuenow")).toBe("2");
  });
  it("keys set one edit; double-click resets gain and frequency", () => {
    const onSet = vi.fn();
    render(<EqCurve e={{ ...e, high_hz: 4000 }} onDrag={vi.fn()} onSet={onSet} />);
    const [, mid, high] = screen.getAllByRole("slider");
    fireEvent.keyDown(mid, { key: "ArrowUp" });
    expect(onSet).toHaveBeenLastCalledWith({ mid_db: 2.5, mid_hz: 1200 });
    fireEvent.doubleClick(high);
    expect(onSet).toHaveBeenLastCalledWith({ high_db: 0, high_hz: 8000 });
    expect(onSet).toHaveBeenCalledTimes(2);
  });
  it("a drag is live on every move and one edit when let go", () => {
    Element.prototype.setPointerCapture = vi.fn();
    const box = { width: 300, height: 110 } as DOMRect;
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue(box);
    const onDrag = vi.fn();
    const onSet = vi.fn();
    render(<EqCurve e={e} onDrag={onDrag} onSet={onSet} />);
    const mid = screen.getAllByRole("slider")[1];
    fireEvent.pointerDown(mid, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(mid, { clientX: 0, clientY: -10 });
    fireEvent.pointerMove(mid, { clientX: 0, clientY: -20 });
    expect(onDrag).toHaveBeenCalledTimes(2);
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.pointerUp(mid);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet).toHaveBeenLastCalledWith({ mid_db: 10, mid_hz: 1200 });
  });
});
