// @vitest-environment jsdom
// The Mixer Inspector's Track rows (components/mixer/inspector.tsx): grouped Level · Effects · Automation; an effect off
// shows its switch alone and the switch turns it on with studio's defaults; one on shows its short value; the row opens
// the effect's popup; Volume and Pan are knobs that edit the track.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TrackRows, fxValue } from "@/components/mixer/inspector";
import type { Track } from "@/lib/mixer";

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
};

afterEach(cleanup);

function setup() {
  const fns = { openLane: vi.fn(), openPopup: vi.fn(), onDrag: vi.fn(), onSet: vi.fn() };
  render(<TrackRows t={t} lane={null} {...fns} />);
  return fns;
}

describe("Inspector Track rows", () => {
  it("groups the rows under Level, Effects and Automation", () => {
    setup();
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Level",
      "Effects",
      "Automation",
    ]);
  });

  it("shows an effect's short value only while on", () => {
    expect(fxValue(t, "compressor")).toBe("3:1");
    expect(fxValue(t, "delay")).toBe("1/8 · 35%");
    expect(fxValue(t, "limiter")).toBe("");
    expect(fxValue(t, "eq")).toBe("");
    expect(fxValue({ ...t, limiter: { ...t.limiter!, on: true } }, "limiter")).toBe("−1 dB");
  });

  it("switches an effect on in place and opens its popup from the row", () => {
    const f = setup();
    const eq = screen.getByRole("switch", { name: "EQ on" });
    expect(eq.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(eq);
    expect(f.onSet).toHaveBeenCalledWith([{ op: "eq", track: "t3", set: { on: true } }]);
    expect(f.openPopup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("switch", { name: "Comp on" }));
    expect(f.onSet).toHaveBeenLastCalledWith([{ op: "compressor", track: "t3", set: { on: false } }]);
    fireEvent.click(screen.getByText("Reverb"));
    expect(f.openPopup).toHaveBeenCalledWith({ track: "t3", fx: "reverb" }, expect.anything());
  });

  it("edits Volume and Pan with their knobs", () => {
    const f = setup();
    fireEvent.keyDown(screen.getByRole("slider", { name: "Track 3 volume" }), { key: "ArrowUp" });
    expect(f.onSet).toHaveBeenCalledWith([{ op: "track", id: "t3", set: { gain_db: 0.5 } }]);
    fireEvent.keyDown(screen.getByRole("slider", { name: "Track 3 pan" }), { key: "ArrowLeft" });
    expect(f.onSet).toHaveBeenLastCalledWith([{ op: "track", id: "t3", set: { pan: -1 } }]);
  });

  it("opens the automation lane", () => {
    const f = setup();
    fireEvent.click(screen.getByText("Lanes"));
    expect(f.openLane).toHaveBeenCalledWith("t3", "volume");
  });
});
