// The Sample board as studio keeps it (alpha.18 row 13: studio refused it, "takes are {film, sketch} take ids"):
// no block takes, no panel takes, no model names.
import { expect, it } from "vitest";
import { sampleDoc } from "@/components/magic/use-board";

it("keeps no fake takes, on blocks or their panels", () => {
  const d = sampleDoc();
  const frames = d.blocks.filter((b) => b.request.panels?.length);
  expect(frames.length).toBeGreaterThan(0);
  for (const b of d.blocks) {
    expect(b.takes).toEqual([]);
    expect(b.request.model).toBeUndefined();
    for (const p of b.request.panels ?? []) expect(p.takes).toEqual({});
  }
});
