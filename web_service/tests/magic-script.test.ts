// API 1.127 (plan 51 phase 4, contracts/README.md "Magic: script"): a script as scenes, Make frames, the breakdown,
// the pipeline strip, and fixtures/magic/edits.script.json replayed as studio replays it.
import { describe, expect, it } from "vitest";
import fx from "../../contracts/fixtures/magic/edits.script.json";
import { apply, type Block, type Doc, type Op } from "@/lib/magic";
import {
  beats,
  breakDownText,
  breakdown,
  importOps,
  makeFrameOps,
  parseScript,
  sceneSeconds,
  stages,
} from "@/lib/magic-script";

type Case = { description: string; document: string; ops: Op[]; expect: unknown };
const docs = fx.documents as unknown as Record<string, Doc>;

describe("edits.script.json", () => {
  it("replays as studio does (the board rules' refusals are studio's)", () => {
    for (const c of fx.cases as unknown as Case[]) {
      if ("error" in (c.expect as object)) continue;
      let doc = docs[c.document];
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) throw new Error(`${c.description}: ${r.error}`);
        doc = r.doc;
      }
      expect(doc, c.description).toEqual(c.expect);
    }
  });
});

const SCRIPT = `Title: The Last Bus

EXT. BUS STOP – NIGHT

Rain. MARA checks the empty road.

MARA
(quietly)
Not again.

She runs.

INT. TRAIN – NIGHT
MARA: Made it.`;

describe("a script", () => {
  it("one scene per heading; a cue and its lines as NAME: words; a parenthetical dropped", () => {
    expect(parseScript(SCRIPT)).toEqual([
      { heading: "", text: "Title: The Last Bus" },
      {
        heading: "EXT. BUS STOP – NIGHT",
        text: "Rain. MARA checks the empty road.\n\nMARA: Not again.\n\nShe runs.",
      },
      { heading: "INT. TRAIN – NIGHT", text: "MARA: Made it." },
    ]);
    expect(parseScript(".FLASHBACK\nA kitchen.")[0].heading).toBe("FLASHBACK");
    expect(parseScript("  \n")).toEqual([]);
    expect(sceneSeconds("a")).toBe(2);
    expect(sceneSeconds(Array(55).fill("x").join("\n"))).toBe(60);
  });

  it("imports with the Script lane first, scenes one after another after the last", () => {
    const d = docs.plain;
    const ops = importOps(d, parseScript(SCRIPT).slice(1));
    expect(ops[0]).toMatchObject({ op: "lane_add", lane: { name: "Script", role: "script" } });
    let doc = d;
    for (const op of ops) {
      const r = apply(doc, op);
      if ("error" in r) throw new Error(r.error);
      doc = r.doc;
    }
    expect(doc.lanes[0].role).toBe("script");
    const scenes = doc.blocks.filter((b) => b.kind === "scene");
    expect(scenes.map((b) => [b.name, b.at])).toEqual([
      ["Scene 1", 0],
      ["Scene 2", scenes[0].length],
    ]);
    expect(importOps(docs.board, [{ heading: "INT. TRAIN", text: "" }])).toEqual([
      expect.objectContaining({
        op: "add",
        block: expect.objectContaining({ lane: "script", at: 192, name: "Scene 2" }),
      }),
    ]);
  });

  it("beats: an action a panel, a line on the panel before it, 9 at most", () => {
    expect(beats("Rain.\nMARA: Not again.\nMARA: Again.\nShe runs.", 100)).toEqual([
      { length: 33, action: "Rain.", line: "Mara: Not again." },
      { length: 33, line: "Mara: Again." },
      { length: 34, action: "She runs." },
    ]);
    expect(beats(Array.from({ length: 12 }, (_, i) => `Beat ${i}.`).join("\n"), 90)).toHaveLength(
      9,
    );
    expect(beats("", 48)).toEqual([]);
  });

  it("Make frames: one frame over the scene with its refs and beats; not where frames are", () => {
    const d = docs.board;
    const scene = d.blocks[0];
    const ops = makeFrameOps(d, scene) as Op[];
    expect(ops).toHaveLength(1);
    const r = apply(d, ops[0]);
    if ("error" in r) throw new Error(r.error);
    const f = r.doc.blocks.find((b) => b.kind === "frame")!;
    expect([f.at, f.length, f.request.prompt, f.request.refs]).toEqual([
      0,
      192,
      "EXT. BUS STOP – NIGHT",
      scene.request.refs,
    ]);
    expect(f.request.panels!.map((p) => [p.action, p.line])).toEqual([
      ["Rain. MARA checks the empty road.", "Mara: Not again."],
    ]);
    expect(makeFrameOps(r.doc, scene)).toEqual({ error: "It has frames already." });
  });

  it("the breakdown by kind, Break down's words, the strip's stages", () => {
    const d = docs.board;
    const scene = d.blocks[0] as Block;
    const parts = breakdown(d, scene);
    expect([parts.character, parts.prop, parts.place].map((xs) => xs.map((x) => x.handle))).toEqual(
      [["mara"], [], ["stop"]],
    );
    expect(breakDownText(d, scene)).toBe("Break down scene 1.");
    const s = stages(
      d,
      () => false,
      (f) => `${f / 24}s`,
    );
    expect(s.map((x) => `${x.name} ${x.count}${x.done ? " ✓" : ""}`)).toEqual([
      "Script 1 scene ✓",
      "Breakdown 3 assets ✓",
      "Look —",
      "Sheets 0 / 3",
      "Storyboard 0 frames · 0",
      "Animatic —",
      "Shots 0 / 0",
    ]);
  });
});
