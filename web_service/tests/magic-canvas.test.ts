// API 1.112 (plan 43): the canvas op replayed from contracts/fixtures/magic/edits.canvas.json, and the canvas helpers.
import { describe, expect, it } from "vitest";
import fx from "../../contracts/fixtures/magic/edits.canvas.json";
import {
  apply,
  canvasSummary,
  madeAtText,
  objectFit,
  rescale,
  sameShape,
  snap8,
  type Doc,
  type Op,
  type Target,
} from "@/lib/magic";

type Case = { description: string; document: string; ops: Op[]; expect: unknown };
const docs = fx.documents as unknown as Record<string, Doc>;

describe("edits.canvas.json", () => {
  for (const c of fx.cases as unknown as Case[])
    it(c.description, () => {
      let doc = docs[c.document];
      let got: unknown;
      for (const [i, op] of c.ops.entries()) {
        const r = apply(doc, op);
        if ("error" in r) {
          got = { error: r.error, op_index: i };
          break;
        }
        doc = r.doc;
      }
      expect(got ?? doc).toEqual(c.expect);
    });
});

const t: Target = { width: 1080, height: 1920, fps: 30, sample_rate: 48000 };
describe("the canvas", () => {
  it("snaps to 8 and holds 16-8192; rescales half up", () => {
    expect([snap8(1990), snap8(1080), snap8(3), snap8(8190)]).toEqual([1992, 1080, 16, 8192]);
    expect([rescale(101, 24, 30), rescale(198, 24, 12)]).toEqual([126, 99]);
  });
  it("says the change and the badge", () => {
    const was = { ...t, width: 848, height: 480, fps: 24 };
    expect(canvasSummary(was, t)).toBe("Canvas 848 × 480 · 24 fps → 1080 × 1920 · 30 fps, crop");
    expect(canvasSummary(t, { ...t, fit: "fit_width" })).toBe("Canvas fit: fit width");
    expect(madeAtText({ width: 848, height: 480, fps: 24 }, t)).toBe("made at 848 × 480 · 24 fps");
    expect(madeAtText({ width: 1080, height: 1920, fps: 24 }, t)).toBe("made at 24 fps");
    expect(sameShape({ width: 848, height: 480 }, { width: 1696, height: 960 })).toBe(true);
  });
  it("fits a take by the board's fit", () => {
    expect(objectFit(t, 848, 480)).toBe("cover");
    expect(objectFit({ ...t, fit: "fit_width" }, 848, 480)).toBe("contain");
    expect(objectFit({ ...t, fit: "fit_height" }, 848, 480)).toBe("cover");
    expect(objectFit({ ...t, width: 1920, height: 1080, fit: "fit_width" }, 720, 1280)).toBe(
      "cover",
    );
  });
});
