// API 1.112 (plan 43): the canvas op replayed from contracts/fixtures/magic/edits.canvas.json, and the canvas helpers.
import { describe, expect, it } from "vitest";
import fx from "../../contracts/fixtures/magic/edits.canvas.json";
import clipfit from "../../contracts/fixtures/magic/edits.clipfit.json";
import off from "../../contracts/fixtures/magic/edits.off.json";
import look from "../../contracts/fixtures/magic/edits.look.json";
import panels from "../../contracts/fixtures/magic/edits.panels.json";
import { fillSpan } from "@/lib/magic-play";
import {
  apply,
  canvasLatest,
  canvasSummary,
  madeAtText,
  takeSizeText,
  objectFit,
  boardFit,
  rateOf,
  rescale,
  speedWarning,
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

// API 1.113: a block's own fit and speed, contain on the canvas (the board rules' 422s carry no op index)
describe("edits.clipfit.json", () => {
  const cdocs = clipfit.documents as unknown as Record<string, Doc>;
  for (const c of clipfit.cases as unknown as Case[])
    it(c.description, () => {
      let doc = cdocs[c.document];
      let got: unknown;
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) {
          got = { error: r.error };
          break;
        }
        doc = r.doc;
      }
      expect(got ?? doc).toEqual(c.expect);
    });
  it("edits.off.json (API 1.115: mute, off, Detach sound, Put sound back) as studio replays it", () => {
    const odocs = off.documents as unknown as Record<string, Doc>;
    for (const c of off.cases as unknown as Case[]) {
      let doc = odocs[c.document];
      let got: unknown;
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) {
          got = { error: r.error };
          break;
        }
        doc = r.doc;
      }
      expect(got ?? doc, c.description).toEqual(c.expect);
    }
  });
  it("edits.look.json (API 1.127: the Look book op, a block's Look switch) as studio replays it", () => {
    const ldocs = look.documents as unknown as Record<string, Doc>;
    for (const c of look.cases as unknown as Case[]) {
      let doc = ldocs[c.document];
      let got: unknown;
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) {
          got = { error: r.error };
          break;
        }
        doc = r.doc;
      }
      expect(got ?? doc, c.description).toEqual(c.expect);
    }
  });
  it("edits.panels.json (API 1.127: a frame's panels filled after every op; the board rules' refusals are studio's) as studio replays it", () => {
    const pdocs = panels.documents as unknown as Record<string, Doc>;
    for (const c of panels.cases as unknown as Case[]) {
      if ("error" in (c.expect as object)) continue; // the board rules (studio's Check) refuse those
      let doc = pdocs[c.document];
      for (const op of c.ops) {
        const r = apply(doc, op);
        if ("error" in r) throw new Error(`${c.description}: ${r.error}`);
        doc = r.doc;
      }
      expect(doc, c.description).toEqual(c.expect);
    }
  });
  it("a fill block's rate and its warning", () => {
    const b = cdocs.canvas_board.blocks[1];
    const take = { id: "k", block: "s2", status: "done" as const, inputs: "", duration: 4 };
    expect(rateOf({ ...b, speed: "fill" }, take, 24)).toBe(1);
    expect(rateOf(b, take, 24)).toBeNull();
    expect(speedWarning(b, 4.4)).toBe("Shot 2 needs 4.4× to fill; it plays at 4× and stops.");
    expect(speedWarning(b, 1)).toBeNull();
  });
  it("Play's fill clip: the rate held to 0.25-4 (cut above 4×, short below 0.25×)", () => {
    const b = { ...cdocs.canvas_board.blocks[1], length: 24 };
    expect(fillSpan(b, { duration: 2 }, 24)).toEqual({ out: 2, hold: 1 });
    expect(fillSpan(b, { duration: 5 }, 24)).toEqual({ out: 4, hold: 1 });
    expect(fillSpan({ ...b, length: 240 }, { duration: 1 }, 24)).toEqual({ out: 1, hold: 4 });
  });
  it("the canvas toast's Undo is the canvas edit's only while it is the latest", () => {
    expect([canvasLatest(7, 7), canvasLatest(7, 8), canvasLatest(7, 9)]).toEqual([
      true,
      true,
      false,
    ]);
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
  it("plays a board without a fit as Send sends it (crop), the summary saying the same", () => {
    const bare = { ...t, fit: undefined };
    expect(boardFit(bare)).toBe("crop");
    expect(objectFit(bare, 720, 1280)).toBe(objectFit({ ...t, fit: "crop" }, 720, 1280));
    expect(canvasSummary(bare, { ...bare, width: 848 })).toContain("crop");
  });
  it("fits a take by the board's fit", () => {
    // absent = crop (contracts "Magic: canvas"): the player shows what Send makes (studio Target.FitOf)
    expect(objectFit(t, 848, 480)).toBe("cover");
    expect(objectFit({ ...t, fit: "crop" }, 848, 480)).toBe("cover");
    expect(objectFit({ ...t, fit: "contain" }, 848, 480)).toBe("contain");
    expect(objectFit({ ...t, fit: "fit_width" }, 848, 480)).toBe("contain");
    expect(objectFit({ ...t, fit: "fit_height" }, 848, 480)).toBe("cover");
    expect(objectFit({ ...t, width: 1920, height: 1080, fit: "fit_width" }, 720, 1280)).toBe(
      "cover",
    );
  });
});

describe("takeSizeText (owner: a video shows size and duration, an image size, audio duration)", () => {
  it("shows only what the take has", () => {
    expect(takeSizeText({ width: 832, height: 512, duration: 4 })).toBe("832 × 512 · 4.0 s");
    expect(takeSizeText({ width: 1280, height: 720 })).toBe("1280 × 720");
    expect(takeSizeText({ width: null, height: null, duration: 26.4 })).toBe("26.4 s");
    expect(takeSizeText({})).toBe("");
  });
});
