import { beforeEach, describe, expect, it, vi } from "vitest";
import { readView, saveView } from "@/lib/magic-view";

function store() {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  });
}

describe("magic view", () => {
  beforeEach(store);

  it("comes back per board", () => {
    saveView("a", { pps: 90 });
    saveView("a", { left: 400 });
    saveView("b", { pps: 30, left: 5 });
    expect(readView("a", 240)).toEqual({ pps: 90, left: 400 });
    expect(readView("b", 240)).toEqual({ pps: 30, left: 5 });
    expect(readView("c", 240)).toEqual({ pps: undefined, left: undefined });
  });

  it("clamps the zoom and drops bad values", () => {
    saveView("a", { pps: 9000 });
    expect(readView("a", 240).pps).toBe(240);
    localStorage.setItem("magic-view:a", '{"pps":"x","left":-3}');
    expect(readView("a", 240)).toEqual({ pps: undefined, left: undefined });
  });

  it("falls back when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => saveView("a", { pps: 50 })).not.toThrow();
    expect(readView("a", 240)).toEqual({ pps: undefined, left: undefined });
  });
});
