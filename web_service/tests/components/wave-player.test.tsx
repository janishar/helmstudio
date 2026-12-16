// @vitest-environment jsdom
// Create's stage player and the full-screen viewer's (components/create/audio.tsx WavePlayer; plan 76, board
// WaveformLook W2, W6, W7): Wave or Bars by the device's setting; the zoom group − ×N + (Fit only when zoomed), its
// keys, ⌘ + wheel; the scrubber's span band.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WavePlayer } from "@/components/create/audio";
import { setWaveLook } from "@/lib/hydrated";

const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeAll(() => {
  // an 800 px waveform, measured at once
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => 800,
  });
  globalThis.ResizeObserver = class {
    constructor(private cb: () => void) {}
    observe() {
      this.cb();
    }
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterAll(() => {
  if (width) Object.defineProperty(HTMLElement.prototype, "clientWidth", width);
});
afterEach(() => {
  cleanup();
  localStorage.removeItem("hs-wave");
});

const wave = () => screen.getByRole("group", { name: "Waveform of the take" });
const zoom = () => screen.getByRole("group", { name: "Zoom" });
const value = () => zoom().querySelector(".tl-zv")!.textContent;

describe("WavePlayer", () => {
  it("draws Wave by default; Bars at fit still 100 bars", () => {
    render(<WavePlayer url="/files/u/a.wav" duration={120} />);
    expect(wave().querySelector("canvas")).toBeTruthy();
    act(() => setWaveLook("bars"));
    expect(wave().querySelector("canvas")).toBeNull();
    expect(wave().querySelectorAll("span.flex-1")).toHaveLength(100);
  });

  it("− / + / Fit change the zoom; Fit shows only when zoomed; the scrubber shows the span", () => {
    render(<WavePlayer url="/files/u/a.wav" duration={120} />);
    expect(value()).toBe("×1");
    expect(screen.queryByRole("button", { name: "Zoom to fit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(value()).toBe("×1"); // never under fit
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(value()).toBe("×2"); // 1.25⁴
    const band = screen.getByLabelText("Scrub the take").previousElementSibling as HTMLElement;
    expect(band.style.width).toBe(`${100 / 1.25 ** 4}%`);
    // Bars zoomed: 3 px bars every 5 px over the visible span
    act(() => setWaveLook("bars"));
    expect(wave().querySelectorAll("span.w-\\[3px\\]")).toHaveLength(800 / 5 + 1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom to fit" }));
    expect(value()).toBe("×1");
    expect(screen.queryByRole("button", { name: "Zoom to fit" })).toBeNull();
    // the deepest: one 8 ms bucket a column (120 s on 800 px: ×18.75)
    for (let i = 0; i < 30; i++) fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(value()).toBe("×19");
  });

  it("⌘ + wheel zooms; ⌘= / ⇧Z while the player has focus (the viewer: always)", () => {
    const { rerender } = render(<WavePlayer url="/files/u/a.wav" duration={120} />);
    fireEvent.keyDown(window, { key: "=", metaKey: true });
    expect(value()).toBe("×1"); // no focus: the page's keys
    fireEvent.wheel(wave().firstElementChild!, { deltaY: -100, ctrlKey: true });
    expect(value()).toBe("×1.3");
    fireEvent.focus(screen.getByRole("button", { name: "Play" }));
    fireEvent.keyDown(window, { key: "=", metaKey: true });
    expect(value()).toBe("×1.6");
    fireEvent.keyDown(window, { key: "Z", shiftKey: true });
    expect(value()).toBe("×1");
    rerender(<WavePlayer url="/files/u/a.wav" duration={120} zoomKeys />);
    fireEvent.blur(screen.getByRole("button", { name: "Play" }));
    fireEvent.keyDown(window, { key: "=", ctrlKey: true });
    expect(value()).toBe("×1.3");
  });
});
