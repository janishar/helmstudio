// @vitest-environment jsdom
// The channel strip in look C · Studio (owner 2026-12-08: "C"; docs/mock/MixerBoard.dc.html MX1, MX3; MixerBusesBoard
// BU1): the screen holds the name and a spectrum canvas (no colour bar or source line), every insert row has its LED
// in its effect's colour, a send row per FX bus (two a row from 3, a pre send's LED a ring), its output pill, and a
// muted track carries `mute`; a group's strip is tagged GROUP; an FX bus's strip has its effect LED, EQ, sources, M A.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { FxStrip, Strip, type StripAct } from "@/components/mixer/strips";
import type { Bus, MixDoc, Track } from "@/lib/mixer";

afterEach(cleanup);
// jsdom has no canvas: the spectrum skips drawing
HTMLCanvasElement.prototype.getContext = (() => null) as never;

const fx = (id: string, name: string, type: "reverb" | "delay" | "chorus"): Bus => ({
  id,
  kind: "fx",
  name,
  gain_db: 0,
  mute: false,
  effect:
    type === "reverb"
      ? { type, room: "hall", size: 100, mix: 100 }
      : type === "delay"
        ? { type, note: "1/4", feedback: 35, ping_pong: false }
        : { type, rate_hz: 0.8, depth: 40 },
});
const drums: Bus = {
  id: "b4",
  kind: "group",
  name: "Drums",
  gain_db: -2,
  mute: false,
  colour: "amber",
};

const track = (mute: boolean, over: Partial<Track> = {}): Track => ({
  id: "t1",
  name: "Vocals",
  gain_db: 0,
  pan: 0,
  mute,
  solo: false,
  clips: [],
  compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
  ...over,
});

const act = (t: Track, buses: Bus[] = [fx("b1", "Hall", "reverb")], onSet = vi.fn()): StripAct => ({
  doc: { sections: [], tracks: [t], buses, master: { gain_db: 0, lufs: -14 } } as MixDoc,
  sel: [],
  popup: null,
  openPopup: () => undefined,
  lanes: [],
  onDrag: () => undefined,
  onSet,
  select: () => undefined,
  toggleLane: () => undefined,
  menu: () => [],
});
const TEAL: [string, string] = ["#14b8a6", "#06b6d4"];

describe("Strip, look C", () => {
  it("draws the screen, LED rows in each effect's colour, a send row, and the glass knob", () => {
    const t = track(false, { sends: { b1: { on: true, send_db: -22, pre: false } } });
    const { container } = render(<Strip s={t} colours={TEAL} source="♪ vocals" a={act(t)} />);
    const st = container.querySelector(".mx-st")!;
    expect(st.querySelector(".mx-scr .nm")?.textContent).toBe("Vocals");
    expect(st.querySelector(".mx-scr canvas.sp")).not.toBeNull();
    expect(st.querySelector(".mx-bar, .mx-src")).toBeNull();
    const rows = [...st.querySelectorAll<HTMLElement>(".mx-fx:not(.bu-sd) > button")];
    expect(rows.map((b) => b.style.getPropertyValue("--fx"))).toEqual([
      "var(--fx-eq)",
      "var(--fx-comp)",
      "var(--fx-dly)",
      "var(--fx-lim)",
    ]);
    expect(rows.every((b) => b.querySelector("i"))).toBe(true);
    expect(rows[1].className).toContain("on");
    const send = st.querySelector<HTMLElement>(".mx-fx.bu-sd > button")!;
    expect(send.textContent).toBe("Hall−22");
    expect(send.className).toBe("on");
    expect(st.querySelector('.mx-kn circle[fill="url(#gl-body)"]')).not.toBeNull();
    expect(st.className).not.toContain("mute");
  });

  it("marks a muted strip", () => {
    const t = track(true);
    const { container } = render(<Strip s={t} colours={TEAL} source="♪ vocals" a={act(t)} />);
    expect(container.querySelector(".mx-st.mute")).not.toBeNull();
  });

  it("lays 3+ sends two a row, a pre send's LED a ring; a click turns a send on; its output when grouped", () => {
    const onSet = vi.fn();
    const t = track(false, {
      out: "b4",
      sends: { b2: { on: true, send_db: -30, pre: true } },
    });
    const buses = [
      fx("b1", "Hall", "reverb"),
      fx("b2", "Echo", "delay"),
      fx("b3", "Wide", "chorus"),
      drums,
    ];
    const { container } = render(<Strip s={t} colours={TEAL} source="" a={act(t, buses, onSet)} />);
    const sd = container.querySelector(".mx-fx.bu-sd")!;
    expect(sd.className).toContain("two");
    const [hall, echo] = sd.querySelectorAll("button");
    expect(echo.querySelector("i")!.className).toBe("pre");
    fireEvent.click(hall);
    expect(onSet).toHaveBeenCalledWith([
      { op: "send", from: "t1", bus: "b1", set: { on: true, send_db: -18, pre: false } },
    ]);
    expect(container.querySelector(".bu-out")!.textContent).toBe("→ Drums");
  });

  it("a group's strip is tagged GROUP and edits with bus ops", () => {
    const onSet = vi.fn();
    const t = track(false);
    const { container } = render(
      <Strip
        s={drums}
        colours={TEAL}
        source="Group"
        a={act(t, [fx("b1", "Hall", "reverb"), drums], onSet)}
      />,
    );
    expect(container.querySelector(".mx-st.bu-grp .bu-k")!.textContent).toBe("GROUP");
    fireEvent.click(container.querySelector('[aria-label="Mute Drums"]')!);
    expect(onSet).toHaveBeenCalledWith([{ op: "bus", id: "b4", set: { mute: true } }]);
  });

  it("an FX bus's strip: FX n, its effect LED and EQ, its sources, M and A only", () => {
    const t = track(false, { sends: { b1: { on: true, send_db: -18, pre: false } } });
    const b = fx("b1", "Hall", "reverb");
    const { container } = render(<FxStrip b={b} a={act(t, [b])} />);
    const st = container.querySelector(".mx-st.bu-aux")!;
    expect(st.querySelector(".bu-k")!.textContent).toBe("FX 1");
    expect(st.querySelector(".bu-eff")!.textContent).toBe("RevHallEQ");
    expect(st.querySelector(".mx-kv")!.textContent).toBe("1 in");
    expect([...st.querySelectorAll(".mx-bt button")].map((x) => x.textContent)).toEqual(["M", "A"]);
  });
});
