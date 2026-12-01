// API 1.128 (plan 57, contracts/README.md "Magic: sheets"): fixtures/magic/edits.sheets.json replayed as studio replays
// it (refusals too), the layouts' defaults, and the editor's moves that keep rows filling the width and the height.
import { describe, expect, it } from "vitest";
import fx from "../../contracts/fixtures/magic/edits.sheets.json";
import layouts from "../../contracts/fixtures/magic/sheet-layouts.json";
import { apply, type Doc, type Op } from "@/lib/magic";
import {
  LAYOUTS,
  addBox,
  layoutSpec,
  normSpec,
  removeBox,
  setHeight,
  setWidth,
  type Layout,
  type SheetSpec,
} from "@/lib/magic-sheet";

type Case = { description: string; document: string; ops: Op[]; expect: unknown };
const docs = fx.documents as unknown as Record<string, Doc>;
const sizes = (s: SheetSpec) => s.boxes.map((b) => [b.name, +b.w.toFixed(3), +b.h.toFixed(3)]);

describe("edits.sheets.json", () => {
  it("replays as studio does, refusals word for word", () => {
    for (const c of fx.cases as unknown as Case[]) {
      let doc = docs[c.document];
      let error: string | undefined;
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) {
          error = r.error;
          break;
        }
        doc = r.doc;
      }
      expect(error ? { error } : doc, c.description).toEqual(c.expect);
    }
  });
});

describe("sheet specs", () => {
  it("the layouts' defaults are studio's (contracts/fixtures/magic/sheet-layouts.json)", () => {
    const all = layouts.layouts as Record<string, SheetSpec>;
    expect(Object.keys(all).sort()).toEqual(Object.values(LAYOUTS).flat().sort());
    for (const [l, spec] of Object.entries(all)) expect(layoutSpec(l as Layout), l).toEqual(spec);
  });

  it("every layout's default passes studio's rules, tall, prop and place as today's grids", () => {
    for (const [kind, ls] of Object.entries(LAYOUTS))
      for (const l of ls!) {
        const s = layoutSpec(l);
        expect(normSpec(structuredClone(s), kind as "character"), l).toBe("");
      }
    expect(sizes(layoutSpec("tall"))).toEqual([
      ["Front", 0.25, 0.5],
      ["Left", 0.25, 0.5],
      ["Right", 0.25, 0.5],
      ["Back", 0.25, 0.5],
      ["Face", 0.333, 0.5],
      ["Face, left", 0.333, 0.5],
      ["Face, right", 0.333, 0.5],
    ]);
    expect(layoutSpec("flying").boxes[1]).toMatchObject({ x: 0, y: 2 / 3, h: 1 / 3 });
  });

  it("a width shares the rest of its row; a height the rest of the rows; none that can't be said", () => {
    const wide = layoutSpec("wide");
    expect(sizes(setWidth(wide, 0, 2 / 3)!).slice(0, 2)).toEqual([
      ["Front", 0.667, 0.5],
      ["Side", 0.333, 0.5],
    ]);
    // four quarters: one at a half leaves a sixth each, which no prompt can say
    expect(setWidth(layoutSpec("tall"), 0, 0.5)).toBeUndefined();
    const hi = setHeight(wide, 3, 1 / 3)!;
    expect(sizes(hi).map((x) => x[2])).toEqual([0.667, 0.667, 0.333, 0.333]);
    expect(hi.boxes[2].y).toBeCloseTo(2 / 3);
    expect(normSpec(structuredClone(hi), "character")).toBe("");
  });

  it("+ Box joins the last row while it can share it, else a new row; Remove gives its room back", () => {
    const wide = layoutSpec("wide");
    const three = addBox(wide)!;
    expect(sizes(three).slice(2)).toEqual([
      ["Back", 0.333, 0.5],
      ["Head", 0.333, 0.5],
      ["Box 5", 0.333, 0.5],
    ]);
    // the tall bottom row has three: a fourth makes quarters
    expect(
      addBox(layoutSpec("tall"))!
        .boxes.slice(4)
        .map((b) => b.w),
    ).toEqual([0.25, 0.25, 0.25, 0.25]);
    const back = removeBox(three, 4)!;
    expect(sizes(back)).toEqual(sizes(wide));
    // a row emptied: the rows left share the height
    const serpent = removeBox(layoutSpec("serpent"), 0)!;
    expect(sizes(serpent)).toEqual([
      ["Head", 0.5, 1],
      ["Detail", 0.5, 1],
    ]);
    expect(removeBox({ layout: "prop", boxes: [serpent.boxes[0]] }, 0)).toBeUndefined();
    for (const s of [three, back, serpent])
      expect(normSpec(structuredClone(s), "character")).toBe("");
  });
});
