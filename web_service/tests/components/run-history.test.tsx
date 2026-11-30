// @vitest-environment jsdom
// The block dialog's Run history (owner, 2026-11-29: "its making the whole ui scroll"): the newest 3 runs, then
// "Show all 11 runs", the rest in a scroll area of their own.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Act } from "@/components/magic/menus";
import type { Block } from "@/lib/magic";
import type { BlockRun } from "@/lib/magic-standard";

vi.mock("@/components/magic/magic.css", () => ({}));
const { RunHistory } = await import("@/components/magic/block-dialog");

const runs: BlockRun[] = Array.from({ length: 11 }, (_, i) => ({
  block: "s1",
  run_id: `r${i}`,
  status: "succeeded",
  takes: [],
  seed: i,
  current: true,
  by: "user",
  created_at: "2026-11-29T05:00:00Z",
  render_s: 60,
}));
const b = { id: "s1" } as Block;

afterEach(cleanup);

describe("Run history", () => {
  it("shows the newest 3, the rest behind Show all in their own scroll area", () => {
    render(<RunHistory a={{} as Act} b={b} runs={runs} />);
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual([
      "Run 11",
      "Run 10",
      "Run 9",
    ]);
    expect(screen.queryByRole("list", { name: "Older runs" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all 11 runs" }));
    const older = screen.getByRole("list", { name: "Older runs" });
    expect(older.className).toMatch(/max-h-44/);
    expect(older.className).toMatch(/overflow-y-auto/);
    expect(older.children).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "Show the newest 3" }));
    expect(screen.queryByRole("list", { name: "Older runs" })).toBeNull();
  });

  it("no Show all with 3 runs or fewer", () => {
    render(<RunHistory a={{} as Act} b={b} runs={runs.slice(0, 3)} />);
    expect(screen.getAllByRole("group")).toHaveLength(3);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
