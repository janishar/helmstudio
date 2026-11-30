// The Look book (API 1.127, plan 51 phase 2): which blocks take which parts (as studio's lookParts), a Look change
// putting them out of date (inputsOf), the colours from pictures and their names, From Looks, the Look and mood
// picture menus and their press on Magic.
import { describe, expect, it, vi } from "vitest";
import {
  inputsOf,
  lookFor,
  lookKey,
  lookParts,
  statusOf,
  type Block,
  type Doc,
  type LookBook,
} from "@/lib/magic";
import { colourName, lookFromLibrary, paletteOf } from "@/lib/magic-look";
import { sampleBoard } from "@/lib/magic-fixture";
import { blockMenu, lookMenu, moodMenu, type Act } from "@/components/magic/menus";
import { magicMenu } from "@/components/magic/press";
import { lookStale } from "@/components/magic/look-book";
import type { S } from "@/lib/api";

const P = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const LOOK: LookBook = {
  words: "35 mm film, soft grain",
  palette: [{ hex: "#c8642e", name: "rust" }],
  pictures: P,
  key: P[1],
};
const blk = (
  kind: Block["kind"],
  request: Partial<Block["request"]> = {},
  more: Partial<Block> = {},
): Block =>
  ({
    id: "x",
    lane: "l",
    at: 0,
    length: 24,
    kind,
    name: "X",
    request: { kind, ...request },
    takes: [],
    effects: [],
    ...more,
  }) as Block;

describe("the Look book", () => {
  it("reaches frames (not sketches), images and shots; a shot with a first frame takes no key; the switch and sound none", () => {
    const d = { ...sampleBoard().doc, look_book: LOOK } as Doc;
    const all = { words: true, palette: true, key: true };
    const none = { words: false, palette: false, key: false };
    expect(lookParts(d, blk("frame"))).toEqual(all);
    expect(lookParts(d, blk("frame", { look: "sketch" }))).toEqual(none);
    expect(lookParts(d, blk("image"))).toEqual(all);
    expect(lookParts(d, blk("video"))).toEqual(all);
    // API 1.127: a shot made from a frame takes the key (References sends it; studio leaves it out elsewhere)
    expect(lookParts(d, blk("video", {}, { from_frame: "f1" }))).toEqual(all);
    expect(lookParts(d, blk("video", { first: { asset: "a1" } }))).toEqual({ ...all, key: false });
    expect(lookParts(d, blk("voice"))).toEqual(none);
    expect(lookParts(d, blk("image", { look_book: false }))).toEqual(none);
    expect(lookParts({ ...d, look_book: undefined }, blk("image"))).toEqual(none);
    expect(lookKey(LOOK)).toBe(P[1]);
    expect(lookKey({ ...LOOK, key: undefined })).toBe(P[0]);
    expect(lookKey({ ...LOOK, pictures: [], key: undefined })).toBeNull();
  });

  it("a Look change puts the blocks it reaches out of date, the others keep their inputs", () => {
    const { doc, takes } = sampleBoard();
    const was = Object.fromEntries(doc.blocks.map((b) => [b.id, inputsOf(doc, b, takes)]));
    const d = { ...doc, look_book: LOOK };
    for (const b of d.blocks) {
      const p = lookParts(d, b);
      expect(inputsOf(d, b, takes) !== was[b.id], b.name).toBe(p.words || p.palette || p.key);
    }
    // the takes made before the Look: the shots and frames with a take it reaches are counted
    const a = { doc: d, takes } as unknown as Act;
    const stale = lookStale(a);
    expect(stale.length).toBeGreaterThan(0);
    for (const id of stale)
      expect(
        statusOf(
          d,
          d.blocks.find((b) => b.id === id)!,
          takes,
        ).s,
      ).toBe("old");
  });

  it("picks 5 colours apart and names them from the table", () => {
    const px: number[] = [];
    const fill = (n: number, c: number[]) => {
      for (let i = 0; i < n; i++) px.push(...c, 255);
    };
    fill(500, [200, 100, 46]);
    fill(498, [202, 101, 47]); // the same colour again: one swatch
    fill(300, [29, 42, 58]);
    fill(100, [236, 228, 212]);
    fill(50, [0, 0, 0]);
    fill(40, [60, 140, 70]);
    fill(10, [255, 0, 0]);
    const hexes = paletteOf(px);
    expect(hexes).toHaveLength(5);
    expect(hexes.map(colourName)).toEqual(["rust", "deep navy", "bone", "black", "green"]);
    expect(paletteOf([])).toEqual([]);
  });

  it("From Looks copies a library Look's words and pictures, keeping the board's colours", () => {
    const item = {
      text: "x".repeat(500),
      images: [{ take_id: P[0] }, { take_id: P[0] }],
      from_take_id: null,
    } as unknown as S<"LibraryItem">;
    expect(lookFromLibrary(item, LOOK)).toEqual({
      words: "x".repeat(400),
      palette: LOOK.palette,
      pictures: [P[0]],
    });
    expect(lookFromLibrary({ ...item, images: [], from_take_id: P[1] }).pictures).toEqual([P[1]]);
  });

  it("the Look and a mood picture's menus edit the Look; press reaches them as look and look/<take>", () => {
    const edit = vi.fn();
    const look = vi.fn();
    const a = {
      doc: { ...sampleBoard().doc, look_book: LOOK },
      takes: {},
      edit,
      look,
    } as unknown as Act;
    const items = lookMenu(a).items.filter((x) => x && x !== "-") as {
      id: string;
      onPick: () => void;
    }[];
    expect(items.map((x) => x.id)).toEqual(["look.edit", "look.import", "look.clear"]);
    items[1].onPick();
    expect(look).toHaveBeenCalledWith("import");
    items[2].onPick();
    expect(edit).toHaveBeenLastCalledWith({ op: "look_book", set: null });
    const mood = moodMenu(a, P[0]).items.filter((x) => x && x !== "-") as {
      id: string;
      onPick: () => void;
      off?: string;
    }[];
    mood[0].onPick();
    expect(edit).toHaveBeenLastCalledWith({ op: "look_book", set: { ...LOOK, key: P[0] } });
    moodMenu(a, P[1])
      .items.filter((x) => x && x !== "-")
      .forEach((x) => {
        const it = x as { id: string; onPick: () => void; off?: string };
        if (it.id === "look.key") expect(it.off).toBe("It is the key");
        if (it.id === "look.remove_picture") it.onPick();
      });
    // the key removed: the first is the key again
    expect(edit).toHaveBeenLastCalledWith({
      op: "look_book",
      set: { words: LOOK.words, palette: LOOK.palette, pictures: [P[0]] },
    });
    expect(magicMenu(a, "look")?.kind).toBe("look");
    expect(magicMenu(a, `look/${P[0]}`)?.kind).toBe("mood");
    expect(magicMenu(a, "look/nope")).toBeNull();
    expect(lookMenu({ ...a, doc: { ...a.doc, look_book: undefined } }).items.at(-1)).toMatchObject({
      off: "No look yet",
    });
  });

  it("an own Look replaces the board's; a scene's reaches the blocks under it; Look › Board / Own / Off", () => {
    const dream: LookBook = { words: "pastel haze", palette: [], pictures: [] };
    const night: LookBook = { words: "blue night", palette: [], pictures: [] };
    const scene = blk("scene", { look_book: night }, { id: "sc1", at: 0, length: 48 });
    const own = blk("frame", { look_book: dream }, { id: "f1", at: 0 });
    const under = blk("video", {}, { id: "s1", at: 24 });
    const later = blk("video", {}, { id: "s2", at: 96 });
    const d = { ...sampleBoard().doc, look_book: LOOK, blocks: [scene, own, under, later] } as Doc;
    expect(lookFor(d, own)).toBe(dream);
    expect(lookFor(d, under)).toBe(night);
    expect(lookFor(d, later)).toBe(LOOK);
    expect(lookFor(d, blk("video", { look_book: false }, { at: 24 }))).toBeUndefined();
    // an own Look's change turns only its block out of date
    const was = d.blocks.map((b) => inputsOf(d, b, {}));
    const d2 = {
      ...d,
      blocks: [
        scene,
        { ...own, request: { ...own.request, look_book: { ...dream, words: "pink" } } },
        under,
        later,
      ],
    };
    expect(d2.blocks.map((b, i) => inputsOf(d2, b, {}) !== was[i])).toEqual([
      false,
      true,
      false,
      false,
    ]);
    // Look › Board / Own / Off on a shot (a scene: Board and Own); Own copies the board's and opens the panel
    const edits: unknown[] = [];
    const opened: unknown[] = [];
    const a = {
      doc: d,
      takes: {},
      sel: [],
      edit: (op: unknown) => edits.push(op),
      look: (...args: unknown[]) => opened.push(args),
    } as unknown as Act;
    type Sub = { id: string; items?: Sub[]; onPick?: () => void; checked?: boolean };
    const sub = (b: Block) =>
      (blockMenu(a, b).items.filter(Boolean) as Sub[]).find((i) => i.id === "block.look_book")!
        .items!;
    expect(sub(later).map((i) => [i.id, !!i.checked])).toEqual([
      ["block.look_book.board", true],
      ["block.look_book.own", false],
      ["block.look_book.off", false],
    ]);
    sub(later)[1].onPick!();
    expect(edits.at(-1)).toEqual({
      op: "block",
      id: "s2",
      set: { request: { kind: "video", look_book: LOOK } },
    });
    expect(opened.at(-1)).toEqual([undefined, "s2"]);
    expect(sub(scene).map((i) => i.id)).toEqual(["block.look_book.board", "block.look_book.own"]);
  });
});
