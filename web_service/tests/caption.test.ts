// Ideogram's caption (plan 77 W14, W15): the editor's model against the official verifier's rules, the key orders
// Run writes, the element and list edits, the box maths and the menus (ids listed under create in actions.json).
import { describe, expect, it } from "vitest";
import {
  addElement,
  addEntry,
  blank,
  boxMenu,
  boxOf,
  cardText,
  compact,
  duplicateElement,
  entryMenu,
  moveElement,
  moveEntry,
  moved,
  parse,
  pretty,
  problems,
  removeBox,
  resized,
  rowMenu,
  setElement,
  type Instr,
  type T2I,
} from "@/lib/caption";
import { aspectTier, fields as fieldsOf, optionRuleBlocks, tierSize, tierWhy, tierOf } from "@/lib/workflow";
import igWorkflows from "../../contracts/fixtures/registry/ideogram-4-6.workflows.valid.json";
import igNodes from "../../contracts/fixtures/registry/ideogram-4-6.nodes.valid.json";
import type { S } from "@/lib/api";
import { coverage } from "./components/coverage";

const t2i = () => blank("A neon sign", false) as T2I;

describe("the caption", () => {
  it("a new one is valid and written in the verifier's key orders", () => {
    let c = addElement(t2i(), "text", [100, 200, 300, 400]);
    c = setElement(c, 0, { text: "HELMSTUDIO", desc: "pink neon", color_palette: ["#E43F5A"] });
    c = addElement(c, "obj");
    expect(problems(pretty(c))).toEqual([]);
    expect(compact(c)).toBe(
      '{"high_level_description":"A neon sign","style_description":{"aesthetics":"","lighting":"","photo":"","medium":"photograph"},"compositional_deconstruction":{"background":"","elements":[{"type":"text","bbox":[100,200,300,400],"text":"HELMSTUDIO","desc":"pink neon","color_palette":["#E43F5A"]},{"type":"obj","desc":""}]}}',
    );
    // another medium: art_style after medium, no photo
    const art = {
      ...c,
      style_description: { aesthetics: "", lighting: "", medium: "painting", art_style: "oil" },
    };
    expect(compact(art)).toContain('"medium":"painting","art_style":"oil"');
    expect(problems(pretty(art))).toEqual([]);
  });

  it("problems name the line of the key they are about", () => {
    const raw = pretty(t2i()).replace('"medium"', '"medim"');
    expect(problems(raw)[0]).toMatch(/^Line 7: unknown key "medim"/);
    expect(problems("{")[0]).toMatch(/^Line 1: not JSON/);
    expect(problems('{"high_level_description": "x"}')).toEqual([
      "compositional_deconstruction: missing",
    ]);
    const bad = pretty(setElement(addElement(t2i(), "obj"), 0, { bbox: [500, 0, 100, 10] }));
    expect(problems(bad)).toEqual(["element 1: box start past its end"]);
    const many = pretty({
      ...t2i(),
      style_description: { ...t2i().style_description!, color_palette: Array(17).fill("#000000") },
    });
    expect(problems(many)[0]).toMatch(/at most 16 colours/);
  });

  it("an edit's instruction caption: four lists in order, entries moved between them", () => {
    let c = blank("Put the woman in the alley", true) as Instr;
    c = addEntry(c, "content_change_instructions", "background_variation");
    c = addEntry(c, "content_that_stay_the_same", "character_reference:character_same");
    expect(problems(pretty(c))).toEqual([]);
    c = moveEntry(c, "content_change_instructions", 0, "style_change_instructions");
    expect(c.instruction_caption.content_change_instructions).toEqual([]);
    expect(c.instruction_caption.style_change_instructions).toEqual([
      { type: "background_variation", desc: "" },
    ]);
    expect(cardText(compact(c))).toBe("2 lines");
    expect(parse(compact(c))).toEqual(c);
  });

  it("rows: duplicate, move, remove box; the card counts them", () => {
    let c = addElement(addElement(t2i(), "obj", [0, 0, 100, 100]), "text");
    c = duplicateElement(c, 0);
    expect(c.compositional_deconstruction.elements[1].bbox).toEqual([20, 20, 120, 120]);
    c = moveElement(c, 2, -1);
    expect(c.compositional_deconstruction.elements[1].type).toBe("text");
    c = removeBox(c, 0);
    expect(c.compositional_deconstruction.elements[0]).toEqual({ type: "obj", desc: "" });
    expect(cardText(compact(c))).toBe("3 elements");
    expect(cardText("")).toBe("Plain");
  });

  it("boxes: drawn from two corners, moved inside the frame, resized by a corner", () => {
    expect(boxOf(0.5, 0.25, 0.1, 0.75)).toEqual([250, 100, 750, 500]);
    expect(moved([100, 100, 300, 300], 900, -500)).toEqual([0, 800, 200, 1000]);
    expect(resized([100, 100, 300, 300], 2, 50, 400)).toEqual([100, 50, 400, 100]);
  });

  it("the menus: ids listed under create, greyed at the ends and by box", () => {
    const e = { type: "obj" as const, desc: "" };
    const act = { edit: () => {}, duplicate: () => {}, remove: () => {} };
    const row = rowMenu(0, 1, e, { ...act, draw: () => {}, unbox: () => {}, move: () => {} });
    const entry = entryMenu(
      "content_change_instructions",
      0,
      { type: "spot_change", desc: "" },
      { ...act, move: () => {} },
    );
    const c = coverage("create", [boxMenu(0, e, act).items, row.items, entry.items]);
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    const off = (id: string) =>
      (row.items.find((i) => i && i !== "-" && i.id === id) as { off?: string }).off;
    expect([
      off("caption.row.draw_box"),
      off("caption.row.remove_box"),
      off("caption.row.move_up"),
    ]).toEqual([undefined, "No box", "First"]);
    expect(entry.title).toBe("Change 1 · Spot");
  });
});

describe("sizes and Decode (W11, W13)", () => {
  it("tiers by the long side; 8K only where the area allows", () => {
    expect(tierSize(16 / 9, 4, 16)).toEqual({ width: 4096, height: 2304 });
    expect(tierSize(9 / 16, 2, 16)).toEqual({ width: 1152, height: 2048 });
    expect(tierWhy(1, 8, 16, 256, 8192)).toBe("Over 4096 × 4096");
    expect(tierWhy(4, 8, 16, 256, 8192)).toBeNull();
    // an aspect click keeps the tier, else the largest allowed below (8K at 4:1 → 1:1 is 4K, not 1K)
    expect(aspectTier(1, 8, 16, 256, 8192)).toBe(4);
    expect(aspectTier(1, 2, 16, 256, 8192)).toBe(2);
    expect(tierWhy(6, 1, 16, 256, 8192)).toBe("Under 256 px");
    expect(tierOf(4096, 2304)).toBe(4);
    expect(tierOf(1000, 1000)).toBeNull();
  });

  it("Decode Full is greyed Too big over 2048² (its own rule)", () => {
    const w = {
      ...igWorkflows.workflows[0],
      node_schemas: Object.fromEntries(igNodes.nodes.map((n) => [n.kind, n])),
    } as unknown as S<"Workflow">;
    const all = fieldsOf(w);
    expect(optionRuleBlocks(w, all, { "canvas.width": "2048", "canvas.height": "2048" })).toEqual(
      {},
    );
    expect(optionRuleBlocks(w, all, { "canvas.width": "4096", "canvas.height": "2304" })).toEqual({
      "decode.mode": { full: "Too big" },
    });
  });
});
