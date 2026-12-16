// @vitest-environment jsdom
// Plan 85 on the page (docs/mock/MixerExtrasBoard.dc.html XR6-XR10): the Stretch and pitch popup sends one clip op on
// Apply (Reset back to none), the clip's badge and the Inspector's row read the stretch, and a keyed strip's Comp
// row reads its key with the ducking bar under it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { StretchBadge, StretchPopup, StretchRows } from "@/components/mixer/stretch";
import { Strip, type StripAct } from "@/components/mixer/strips";
import type { Clip, MixDoc, Track } from "@/lib/mixer";

afterEach(cleanup);
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const T = "11111111-1111-4111-8111-111111111111";
const c: Clip = { id: "c1", take_id: T, at: 16, in: 0, out: 14 };
const takes = { [T]: { id: T, title: "Bass 1", url: "", duration_s: 14 } };

describe("Stretch and pitch (XR6)", () => {
  it("Length and Pitch by their knobs' keys, Formants, then Apply: one clip op", () => {
    const onSet = vi.fn();
    const r = render(
      <StretchPopup c={c} t={undefined} mix={{ takes }} name="Bass 1" onSet={onSet} />,
    );
    expect(r.getByText("0:14.0 → 0:14.0")).toBeTruthy();
    const length = r.getByRole("slider", { name: "Length" });
    for (let i = 0; i < 2; i++) fireEvent.keyDown(length, { key: "ArrowUp", shiftKey: true });
    const pitch = r.getByRole("slider", { name: "Pitch" });
    for (let i = 0; i < 2; i++) fireEvent.keyDown(pitch, { key: "ArrowUp", shiftKey: true });
    expect(r.getByText("120%")).toBeTruthy();
    expect(r.getByText("+2.0 st")).toBeTruthy();
    expect(r.getByText("0:14.0 → 0:16.8")).toBeTruthy();
    fireEvent.click(r.getByRole("switch", { name: "Formants" }));
    fireEvent.click(r.getByRole("button", { name: "Apply" }));
    expect(onSet).toHaveBeenCalledWith([
      { op: "clip", id: "c1", set: { stretch: { ratio: 1.2, semitones: 2, formants: true } } },
    ]);
  });

  it("a ⌥-dragged ratio is kept exact: Apply after Pitch alone sends no ratio", () => {
    const onSet = vi.fn();
    const st = { ratio: 1.237, semitones: 0, formants: false };
    const r = render(
      <StretchPopup
        c={{ ...c, stretch: st }}
        t={undefined}
        mix={{ takes }}
        name="Bass 1"
        onSet={onSet}
      />,
    );
    expect(r.getByText("124%")).toBeTruthy();
    fireEvent.keyDown(r.getByRole("slider", { name: "Pitch" }), { key: "ArrowUp", shiftKey: true });
    fireEvent.click(r.getByRole("button", { name: "Apply" }));
    expect(onSet).toHaveBeenCalledWith([
      { op: "clip", id: "c1", set: { stretch: { semitones: 1, formants: false } } },
    ]);
  });

  it("Reset, then Apply takes it off (null); a vocals stem starts with Formants on", () => {
    const onSet = vi.fn();
    const st = { ratio: 1.2, semitones: 2, formants: true };
    const t = { stem: "vocals" } as Track;
    const r = render(
      <StretchPopup c={{ ...c, stretch: st }} t={t} mix={{ takes }} name="Bass 1" onSet={onSet} />,
    );
    expect(r.getByRole("switch", { name: "Formants" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(r.getByRole("button", { name: "Reset Stretch" }));
    fireEvent.click(r.getByRole("button", { name: "Apply" }));
    expect(onSet).toHaveBeenCalledWith([{ op: "clip", id: "c1", set: { stretch: null } }]);
  });

  it("the badge (done, failed with why) and the Inspector's row (XR8)", () => {
    const st = { ratio: 1.2, semitones: 2, formants: false };
    const ready = { stretches: [{ take_id: T, ...st, state: "ready" as const, progress: 1 }] };
    const failed = {
      stretches: [
        { take_id: T, ...st, state: "failed" as const, progress: 0, error: "Runner gone" },
      ],
    };
    const r = render(<StretchBadge c={{ ...c, stretch: st }} mix={ready} />);
    expect(r.getByText("120% · +2 st")).toBeTruthy();
    r.rerender(<StretchBadge c={{ ...c, stretch: st }} mix={failed} />);
    expect(r.getByText("Stretch failed").getAttribute("title")).toBe("Runner gone");
    r.rerender(<StretchRows c={{ ...c, stretch: st }} mix={ready} open={vi.fn()} stop={vi.fn()} />);
    expect(r.getByText("120% · +2.0 st")).toBeTruthy();
    const stop = vi.fn();
    r.rerender(
      <StretchRows
        c={{ ...c, stretch: st }}
        mix={{ stretches: [{ take_id: T, ...st, state: "running", progress: 0.42 }] }}
        open={vi.fn()}
        stop={stop}
      />,
    );
    expect(r.getByText("42%")).toBeTruthy();
    fireEvent.click(r.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalled();
  });
});

describe("Sidechain on the strip (XR10)", () => {
  it("the Comp row reads its key, the ducking bar under it", () => {
    const tr = (id: string, name: string, over: Partial<Track> = {}): Track => ({
      id,
      name,
      gain_db: 0,
      pan: 0,
      mute: false,
      solo: false,
      clips: [],
      ...over,
    });
    const bass = tr("t1", "Bass", {
      compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 2, key: "t2" },
    });
    const doc: MixDoc = {
      tracks: [bass, tr("t2", "Kick")],
      sections: [],
      buses: [],
      master: { gain_db: 0, lufs: -14 },
    };
    const a = {
      doc,
      sel: [],
      popup: null,
      openPopup: vi.fn(),
      lanes: [],
      onDrag: vi.fn(),
      onSet: vi.fn(),
      select: vi.fn(),
      toggleLane: vi.fn(),
      menu: () => [],
    } as unknown as StripAct;
    const r = render(<Strip s={bass} colours={["#000", "#fff"]} source="" a={a} />);
    const comp = r.getByRole("button", { name: "Comp" });
    expect(comp.textContent).toBe("CompKick");
    expect(comp.getAttribute("title")).toBe("Comp ← Kick");
    // the key names the compressor only, not the other chips
    expect(r.getByRole("button", { name: /^EQ/ }).getAttribute("title")).toBeNull();
    expect(r.container.querySelector(".sc-gr")).toBeTruthy();
  });
});
