// @vitest-environment jsdom
// The channel strip in look C · Studio (owner 2026-12-08: "C"; docs/mock/MixerBoard.dc.html MX1, MX3): the screen holds
// the name and a spectrum canvas (no colour bar or source line), every effect row has its LED in its effect's colour,
// and a muted track carries `mute`.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { Strip, type StripAct } from "@/components/mixer/strips";
import type { MixDoc, Track } from "@/lib/mixer";

afterEach(cleanup);
// jsdom has no canvas: the spectrum skips drawing
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const track = (mute: boolean): Track =>
  ({
    id: "t1",
    name: "Vocals",
    gain_db: 0,
    pan: 0,
    mute,
    solo: false,
    clips: [],
    compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
  }) as unknown as Track;

const act = (t: Track): StripAct => ({
  doc: { reverb_kind: "hall", sections: [], tracks: [t] } as unknown as MixDoc,
  sel: [],
  popup: null,
  openPopup: () => undefined,
  lane: null,
  onDrag: () => undefined,
  onSet: () => undefined,
  select: () => undefined,
  toggleLane: () => undefined,
  menu: () => [],
});

describe("Strip, look C", () => {
  it("draws the screen, LED rows in each effect's colour, and the glass knob", () => {
    const t = track(false);
    const { container } = render(<Strip t={t} colour="teal" source="♪ vocals" a={act(t)} />);
    const st = container.querySelector(".mx-st")!;
    expect(st.querySelector(".mx-scr .nm")?.textContent).toBe("Vocals");
    expect(st.querySelector(".mx-scr canvas.sp")).not.toBeNull();
    expect(st.querySelector(".mx-bar, .mx-src")).toBeNull();
    const rows = [...st.querySelectorAll<HTMLElement>(".mx-fx > button")];
    expect(rows.map((b) => b.style.getPropertyValue("--fx"))).toEqual([
      "var(--fx-eq)",
      "var(--fx-comp)",
      "var(--fx-rev)",
      "var(--fx-dly)",
      "var(--fx-lim)",
    ]);
    expect(rows.every((b) => b.querySelector("i"))).toBe(true);
    expect(rows[1].className).toContain("on");
    expect(st.querySelector('.mx-kn circle[fill="url(#gl-body)"]')).not.toBeNull();
    expect(st.className).not.toContain("mute");
  });

  it("marks a muted strip", () => {
    const t = track(true);
    const { container } = render(<Strip t={t} colour="teal" source="♪ vocals" a={act(t)} />);
    expect(container.querySelector(".mx-st.mute")).not.toBeNull();
  });
});
