// @vitest-environment jsdom
// The Mixer Inspector's rows (components/mixer/inspector.tsx; MixerBusesBoard BU2): a track's Level (with Output),
// Effects, Sends; an effect off shows its switch alone and the switch turns it on with studio's defaults; one on
// shows its short value; the row opens the effect's popup; Volume and Pan are knobs; a send's Pre | Post and knob; an
// FX bus's Effect, Return and Sources; a group's Tracks.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FxRows, StripRows, fxValue } from "@/components/mixer/inspector";
import { NEW_BANDS, type Bus, type MixDoc, type Track } from "@/lib/mixer";
import type { Item } from "@/components/context-menu";

const hall: Bus = {
  id: "b1",
  kind: "fx",
  name: "Hall",
  gain_db: -4,
  mute: false,
  effect: { type: "reverb", room: "hall", size: 120, mix: 100 },
};
const t: Track = {
  id: "t3",
  name: "Track 3",
  gain_db: 0,
  pan: 0,
  mute: false,
  solo: false,
  clips: [],
  compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
  delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
  limiter: { on: false, ceiling_db: -1, release_ms: 50 },
  sends: { b1: { on: true, send_db: -18, pre: false } },
};
const doc: MixDoc = {
  sections: [],
  tracks: [t],
  buses: [hall, { id: "b2", kind: "group", name: "Drums", gain_db: 0, mute: false }],
  master: { gain_db: 0, lufs: -14 },
};

afterEach(cleanup);

function setup(menu: (on: string) => Item[] = vi.fn(() => [])) {
  const fns = { openPopup: vi.fn(), onDrag: vi.fn(), onSet: vi.fn(), menu };
  render(<StripRows s={t} r={{ doc, ...fns }} />);
  return fns;
}

describe("Inspector strip rows", () => {
  it("groups the rows under Level, Effects and Sends", () => {
    setup();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Level",
      "Effects",
      "Sends",
    ]);
  });

  it("shows an effect's short value only while on", () => {
    expect(fxValue(t, "compressor")).toBe("3:1");
    expect(fxValue(t, "delay")).toBe("1/8");
    expect(fxValue(t, "limiter")).toBe("");
    expect(fxValue(t, "eq")).toBe("");
    expect(fxValue({ ...t, limiter: { ...t.limiter!, on: true } }, "limiter")).toBe("−1 dB");
    const bands = NEW_BANDS.map((b, i) => (i < 2 ? { ...b, db: 2 } : b));
    expect(fxValue({ eq: { on: true, bands } }, "eq")).toBe("2 bands");
  });

  it("switches an effect on in place and opens its popup from the row", () => {
    const f = setup();
    const eq = screen.getByRole("switch", { name: "EQ on" });
    expect(eq.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(eq);
    expect(f.onSet).toHaveBeenCalledWith([{ op: "eq", track: "t3", set: { on: true } }]);
    expect(f.openPopup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Comp on" }));
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "compressor", track: "t3", set: { on: false } },
    ]);
    fireEvent.click(screen.getByText("Delay"));
    expect(f.openPopup).toHaveBeenCalledWith({ track: "t3", fx: "delay" }, expect.anything());
  });

  it("edits Volume and Pan with their knobs", () => {
    const f = setup();
    fireEvent.keyDown(screen.getByRole("slider", { name: "Track 3 volume" }), { key: "ArrowUp" });
    expect(f.onSet).toHaveBeenCalledWith([{ op: "track", id: "t3", set: { gain_db: 0.5 } }]);
    fireEvent.keyDown(screen.getByRole("slider", { name: "Track 3 pan" }), { key: "ArrowLeft" });
    expect(f.onSet).toHaveBeenLastCalledWith([{ op: "track", id: "t3", set: { pan: -1 } }]);
  });

  it("Output opens the strip's Output menu; a send's Pre | Post and its knob", () => {
    const menu = vi.fn((): Item[] => [
      {
        id: "strip.output",
        label: "Output",
        items: [{ id: "strip.output.master", label: "Master" }],
      },
    ]);
    const f = setup(menu);
    fireEvent.click(screen.getByRole("button", { name: "Master ▾" }));
    expect(menu).toHaveBeenCalledWith("t3");
    fireEvent.click(screen.getByRole("radio", { name: "Pre" }));
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "send", from: "t3", bus: "b1", set: { pre: true } },
    ]);
    fireEvent.keyDown(screen.getByRole("slider", { name: "Hall send" }), { key: "ArrowUp" });
    expect(f.onSet).toHaveBeenLastCalledWith([
      { op: "send", from: "t3", bus: "b1", set: { send_db: -17.5, on: true } },
    ]);
  });
});

describe("Inspector FX bus rows", () => {
  it("Effect, Return, Sources; another effect or room is a bus op", () => {
    const fns = { openPopup: vi.fn(), onDrag: vi.fn(), onSet: vi.fn(), menu: vi.fn(() => []) };
    render(<FxRows b={hall} r={{ doc, ...fns }} />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Effect",
      "Return",
      "Sources",
    ]);
    expect(screen.getByText("120 %")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Chorus" }));
    expect(fns.onSet).toHaveBeenLastCalledWith([
      { op: "bus", id: "b1", set: { effect: { type: "chorus" } } },
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "Plate" }));
    expect(fns.onSet).toHaveBeenLastCalledWith([
      { op: "bus", id: "b1", set: { effect: { room: "plate" } } },
    ]);
    expect(screen.getByText("Track 3")).toBeTruthy();
  });
});
