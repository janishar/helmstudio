// A frame dialog open while a panel's Redraw lands (owner, 2026-12-01: "the circle rerun button did put on gallery but
// not in the panel new image"): saving the dialog's edit keeps the run's new take; the dialog's own picks stay.
import { describe, expect, it } from "vitest";
import { rebaseRequest, type MagicRequest } from "@/lib/magic";

const opened: MagicRequest = {
  kind: "frame",
  prompt: "street",
  panels: [
    { id: "p1", length: 24, action: "walks", takes: { film: "old1" } },
    { id: "p2", length: 24, action: "stops" },
  ],
};

describe("rebaseRequest", () => {
  it("keeps a take the board set while the dialog edited the panel", () => {
    const mine = structuredClone(opened);
    mine.panels![0].action = "runs";
    const board = structuredClone(opened);
    board.panels![0].takes = { film: "new1" };
    board.panels![1].takes = { film: "new2" };
    const out = rebaseRequest(mine, opened, board);
    expect(out.panels![0]).toEqual({ id: "p1", length: 24, action: "runs", takes: { film: "new1" } });
    expect(out.panels![1].takes).toEqual({ film: "new2" });
  });

  it("keeps the dialog's own pick and fields; takes the board's untouched ones", () => {
    const mine = structuredClone(opened);
    mine.panels![0].takes = { film: "picked" };
    const board = { ...structuredClone(opened), prompt: "night street" };
    board.panels![0].takes = { film: "new1" };
    const out = rebaseRequest(mine, opened, board);
    expect(out.panels![0].takes).toEqual({ film: "picked" });
    expect(out.prompt).toBe("night street");
  });

  it("is the board's request when the dialog changed nothing", () => {
    const board = structuredClone(opened);
    board.panels![0].takes = { film: "new1" };
    expect(rebaseRequest(structuredClone(opened), opened, board)).toEqual(board);
  });
});
