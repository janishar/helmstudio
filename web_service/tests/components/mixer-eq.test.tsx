// @vitest-environment jsdom
// The 8-band EQ (ParametricEQ, board docs/mock/MixerBusesBoard.dc.html BU6): the band maths (snap, drag on the log
// axis, keys, wheel), the dots as sliders, a band op per edit, a drag live then one edit, an off band turned on by
// its drag, the tiles and the type chip's shared menu.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ParametricEQ } from "@/components/mixer/strips";
import {
  NEW_BANDS,
  bandDrag,
  bandKey,
  bandSnap,
  bandText,
  bandWheel,
  eqX,
  type EQBand,
} from "@/lib/mixer";

afterEach(cleanup);

const bell: EQBand = { type: "bell", hz: 1200, db: 0, q: 1, on: true };

describe("EQ band maths", () => {
  it("snaps as its knobs: 3 figures of Hz in 20–20k, 0.5 dB in ±18, Q 0.1–18", () => {
    expect(bandSnap({ ...bell, hz: 1234.5, db: 2.26, q: 1.234 })).toEqual({
      ...bell,
      hz: 1230,
      db: 2.5,
      q: 1.23,
    });
    expect(bandSnap({ ...bell, hz: 5, db: 40, q: 50 })).toEqual({ ...bell, hz: 20, db: 18, q: 18 });
    expect(bandSnap({ ...bell, hz: 50000, db: -40, q: 0.01 })).toEqual({
      ...bell,
      hz: 20000,
      db: -18,
      q: 0.1,
    });
  });
  it("drags up for gain (a band with gain) and right for frequency on the log axis", () => {
    expect(bandDrag(bell, 0, 0)).toEqual(bell);
    expect(bandDrag(bell, 0, -40)).toEqual({ ...bell, db: 12 });
    expect(bandDrag(bell, eqX(2400) - eqX(1200), 0).hz).toBe(2400);
    // a cut has no gain: up/down leaves it
    const cut: EQBand = { type: "low_cut", hz: 80, db: 0, q: 0.707, on: true };
    expect(bandDrag(cut, 0, -40).db).toBe(0);
  });
  it("moves on arrows: 0.5 dB, a sixth of an octave; shift 5 dB, an octave; the wheel sets Q", () => {
    expect(bandKey(bell, "ArrowUp", false)).toEqual({ ...bell, db: 0.5 });
    expect(bandKey(bell, "ArrowDown", true)).toEqual({ ...bell, db: -5 });
    expect(bandKey(bell, "ArrowRight", false)!.hz).toBe(1350);
    expect(bandKey(bell, "ArrowLeft", true)!.hz).toBe(600);
    expect(bandKey(bell, "Enter", false)).toBeNull();
    expect(bandKey({ ...bell, type: "notch" }, "ArrowUp", false)).toBeNull();
    expect(bandWheel(bell, -100).q).toBe(1.07);
    expect(bandWheel(bell, 100).q).toBe(0.93);
  });
  it("says the band, its type, gain and frequency", () => {
    expect(bandText({ ...bell, db: 2 }, 4)).toBe("5 Bell +2.0 dB at 1.2 kHz");
    expect(bandText({ type: "low_cut", hz: 80, db: 0, q: 0.707, on: true }, 3)).toBe(
      "4 Low cut at 80 Hz",
    );
  });
});

describe("ParametricEQ", () => {
  const e = { on: true, bands: NEW_BANDS.map((b, i) => (i === 1 ? { ...b, db: 2 } : b)) };
  const setup = (over: Partial<React.ComponentProps<typeof ParametricEQ>> = {}) => {
    const fns = { onDrag: vi.fn(), onSet: vi.fn(), menu: vi.fn(() => []) };
    render(<ParametricEQ e={e} owner="t1" name="Vocals" {...fns} {...over} />);
    return fns;
  };
  const dots = () =>
    screen.getAllByRole("slider").filter((s) => s.getAttribute("aria-label")?.startsWith("Band"));

  it("shows 8 dots as sliders, 8 tiles, the selected band's row", () => {
    setup();
    expect(dots().map((x) => x.getAttribute("aria-valuetext"))).toEqual([
      "1 Low shelf 0.0 dB at 120 Hz",
      "2 Bell +2.0 dB at 1.2 kHz",
      "3 High shelf 0.0 dB at 8 kHz",
      "4 Low cut at 30 Hz",
      "5 Bell 0.0 dB at 250 Hz",
      "6 Bell 0.0 dB at 3 kHz",
      "7 Notch at 6 kHz",
      "8 High cut at 18 kHz",
    ]);
    expect(screen.getAllByRole("tab")).toHaveLength(8);
    // the first band that changes the sound is selected
    expect(screen.getByRole("tab", { selected: true }).textContent).toContain("2");
    expect(screen.getByRole("button", { name: /Bell ▾/ })).toBeTruthy();
  });

  it("keys set one band op; double-click resets the band; Tab's focus selects it", () => {
    const f = setup();
    const d = dots();
    fireEvent.keyDown(d[1], { key: "ArrowUp" });
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "eq", track: "t1", band: 2, band_set: { hz: 1200, db: 2.5 } },
    ]);
    fireEvent.doubleClick(d[1]);
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "eq", track: "t1", band: 2, band_set: { ...NEW_BANDS[1], on: true } },
    ]);
    fireEvent.focus(d[6]);
    expect(screen.getByRole("tab", { selected: true }).textContent).toContain("7");
    expect(screen.getByRole("button", { name: /Notch ▾/ })).toBeTruthy();
  });

  it("a drag is live on every move and one edit when let go; an off band turns on", () => {
    Element.prototype.setPointerCapture = vi.fn();
    const box = { width: 336, height: 140 } as DOMRect;
    vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue(box);
    const f = setup();
    const five = dots()[4];
    fireEvent.pointerDown(five, { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(five, { clientX: 0, clientY: -20 });
    fireEvent.pointerMove(five, { clientX: 0, clientY: -40 });
    expect(f.onDrag).toHaveBeenCalledTimes(2);
    expect(f.onSet).not.toHaveBeenCalled();
    fireEvent.pointerUp(five);
    expect(f.onSet).toHaveBeenCalledTimes(1);
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "eq", track: "t1", band: 5, band_set: { hz: 250, db: 12, on: true } },
    ]);
  });

  it("the switch, a band's switch and the type chip's menu (chip:<owner>:eq:<band>)", () => {
    const f = setup({ owner: "master", name: "Master" });
    fireEvent.click(screen.getByRole("switch", { name: "EQ on" }));
    expect(f.onSet).toHaveBeenLastCalledWith([{ op: "eq", track: "master", set: { on: false } }]);
    fireEvent.click(screen.getByRole("switch", { name: "Band 2 on" }));
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "eq", track: "master", band: 2, band_set: { on: false } },
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Bell ▾/ }));
    expect(f.menu).toHaveBeenCalledWith("chip:master:eq:2");
  });
});
