// Sheet specs (API 1.128, plan 57; contracts/README.md "Magic: sheets"; board docs/mock/SheetSpec.dc.html): a sheet is
// boxes on one picture in rows of simple fractions. normSpec is studio's NormSpec (api/magic/sheet.go), refusal for
// refusal; the layouts are studio's defaults (api/studio/magic_sheet_spec.go); the editor's moves keep every row
// filling the width and the rows the height, so a spec never asks for a size the prompt can't say.
import {
  FRACTIONS,
  LAYOUTS,
  rows,
  type AssetKind,
  type Layout,
  type SheetBox,
  type SheetSpec,
} from "@/lib/magic";

export { FRACTIONS, LAYOUTS, bare, normSpec, rows } from "@/lib/magic";
export type { Layout, SheetBox, SheetSpec } from "@/lib/magic";
/** How the editor says FRACTIONS. */
export const FRACTION_LABEL = ["¼", "⅓", "½", "⅔", "¾", "Full"];

export const LAYOUT_NAME: Record<Layout, string> = {
  tall: "Tall",
  wide: "Wide",
  flying: "Flying",
  serpent: "Serpent",
  tiny: "Tiny",
  prop: "Prop",
  place: "Place",
};

/** The tags the box popup offers first. */
export const TAGS = ["front", "side", "back", "close-up", "face", "main"];

// [name, tags, pose, row, w] per box, and each row's height (studio's defaultBoxes)
type Def = [string, string, string, number, number];
const DEFAULTS: Record<Layout, { heights: number[]; boxes: Def[] }> = {
  tall: {
    heights: [0.5, 0.5],
    boxes: [
      [
        "Front",
        "front main face",
        "full body, head to feet, front view, facing the camera",
        0,
        0.25,
      ],
      ["Left", "side", "full body, head to feet, left profile", 0, 0.25],
      ["Right", "side", "full body, head to feet, right profile", 0, 0.25],
      ["Back", "back", "full body, head to feet, back view, seen from behind", 0, 0.25],
      ["Face", "close-up", "head-and-shoulders close-up, facing the camera", 1, 1 / 3],
      [
        "Face, left",
        "close-up",
        "head-and-shoulders close-up, head turned three-quarters toward the left edge of the picture",
        1,
        1 / 3,
      ],
      [
        "Face, right",
        "close-up",
        "head-and-shoulders close-up, head turned three-quarters toward the right edge of the picture (facing the opposite way to the one before)",
        1,
        1 / 3,
      ],
    ],
  },
  wide: {
    heights: [0.5, 0.5],
    boxes: [
      ["Front", "front main face", "full body, front view, facing the camera", 0, 0.5],
      [
        "Side",
        "side",
        "full body, side view, in profile, the whole length from head to tail",
        0,
        0.5,
      ],
      ["Back", "back", "full body, back view, seen from behind", 1, 0.5],
      ["Head", "close-up", "head close-up, facing the camera", 1, 0.5],
    ],
  },
  flying: {
    heights: [2 / 3, 1 / 3],
    boxes: [
      [
        "Wings spread",
        "flying",
        "full body in flight, wings fully spread, the whole wingspan inside the panel",
        0,
        1,
      ],
      [
        "Front",
        "front main face",
        "full body, front view, wings folded, facing the camera",
        1,
        1 / 3,
      ],
      ["Back", "back", "full body, back view, wings folded, seen from behind", 1, 1 / 3],
      ["Face", "close-up", "head close-up, facing the camera", 1, 1 / 3],
    ],
  },
  serpent: {
    heights: [0.5, 0.5],
    boxes: [
      [
        "Full length",
        "main side",
        "the whole body loosely coiled, head to tail tip, seen from the side",
        0,
        1,
      ],
      ["Head", "close-up face front", "head close-up, facing the camera", 1, 0.5],
      ["Detail", "detail", "a close-up of its scales and markings", 1, 0.5],
    ],
  },
  tiny: {
    heights: [2 / 3, 1 / 3],
    boxes: [
      [
        "Body",
        "front main face",
        "full body, large in the panel, front three-quarter view",
        0,
        2 / 3,
      ],
      ["Scale", "", "full body beside an ordinary coffee mug for scale", 0, 1 / 3],
      ["Side", "side", "full body, side view, in profile", 1, 0.5],
      ["Face", "close-up", "head close-up, facing the camera", 1, 0.5],
    ],
  },
  prop: {
    heights: [0.5, 0.5],
    boxes: [
      ["Front", "front main", "front view", 0, 0.25],
      ["Side", "side", "side view", 0, 0.25],
      ["Back", "back", "back view", 0, 0.25],
      ["Top", "top", "top view, seen from above", 0, 0.25],
      ["Close-up", "close-up", "a large close-up of its key detail{detail}", 1, 0.5],
      ["Scale", "", "the object next to a plain grey human silhouette for scale", 1, 0.5],
    ],
  },
  place: {
    heights: [0.5, 0.5],
    boxes: [
      ["Wide", "wide main", "a wide establishing view of the place", 0, 0.5],
      [
        "Reverse",
        "reverse",
        "the reverse angle: the camera turned around 180 degrees, looking back toward where the first view's camera stood, so the far wall of the first view is not seen",
        0,
        0.5,
      ],
      ["Key area", "", "a closer view of its key area{detail}", 1, 0.5],
      [
        "Plan",
        "",
        "seen straight down from above: a clean top-down floor plan of the place in simple lines, no walls or roof sides visible",
        1,
        0.5,
      ],
    ],
  },
};

/** A layout's default spec, fresh. */
export function layoutSpec(layout: Layout): SheetSpec {
  const d = DEFAULTS[layout];
  let y = 0,
    x = 0,
    row = 0;
  const boxes = d.boxes.map(([name, tags, pose, r, w]) => {
    if (r !== row) [y, x, row] = [y + d.heights[row], 0, r];
    const b = { name, tags: tags.split(" ").filter(Boolean), pose, x, y, w, h: d.heights[r] };
    x += w;
    return b;
  });
  return { layout, boxes };
}

/** A kind's default spec (none for a freeform asset). */
export const kindSpec = (kind: AssetKind): SheetSpec | undefined => {
  const l = LAYOUTS[kind]?.[0];
  return l ? layoutSpec(l) : undefined;
};

/** A fraction of FRACTIONS for v (else undefined). */
const fraction = (v: number) => FRACTIONS.find((f) => Math.abs(f - v) < 0.001);

/** Rows as [height, boxes] rebuilt into a spec with x and y set; undefined when a size is no fraction. */
function build(layout: Layout, rs: { h: number; boxes: SheetBox[] }[]): SheetSpec | undefined {
  let y = 0;
  const boxes: SheetBox[] = [];
  for (const r of rs) {
    let x = 0;
    for (const b of r.boxes) {
      if (fraction(b.w) === undefined || fraction(r.h) === undefined) return undefined;
      boxes.push({ ...b, x, y, h: r.h });
      x += b.w;
    }
    y += r.h;
  }
  return { layout, boxes };
}
const rowsOf = (s: SheetSpec) =>
  rows(s).map((r) => ({ h: s.boxes[r[0]].h, boxes: r.map((i) => ({ ...s.boxes[i] })) }));

/** Box i at width w: the rest of its row share what is left evenly; undefined when that is no fraction. */
export function setWidth(s: SheetSpec, i: number, w: number): SheetSpec | undefined {
  const rs = rowsOf(s);
  const r = rs.find((x) => x.boxes.some((b) => b.name === s.boxes[i].name))!;
  const others = r.boxes.filter((b) => b.name !== s.boxes[i].name);
  if (!others.length) return w === 1 ? s : undefined;
  const rest = (1 - w) / others.length;
  for (const b of r.boxes) b.w = b.name === s.boxes[i].name ? w : rest;
  return build(s.layout, rs);
}

/** Box i's row at height h: the other rows share what is left evenly; undefined when that is no fraction. */
export function setHeight(s: SheetSpec, i: number, h: number): SheetSpec | undefined {
  const rs = rowsOf(s);
  const k = rs.findIndex((x) => x.boxes.some((b) => b.name === s.boxes[i].name));
  if (rs.length === 1) return h === 1 ? s : undefined;
  const rest = (1 - h) / (rs.length - 1);
  rs.forEach((r, j) => (r.h = j === k ? h : rest));
  return build(s.layout, rs);
}

/** A new box ("Box n"): in the last row when its boxes can share it evenly, else a new row; undefined when neither
 * fits or the sheet has 12. */
export function addBox(s: SheetSpec): SheetSpec | undefined {
  if (s.boxes.length >= 12) return undefined;
  const names = new Set(s.boxes.map((b) => b.name.toLowerCase()));
  let n = s.boxes.length + 1;
  while (names.has(`box ${n}`)) n++;
  const box: SheetBox = { name: `Box ${n}`, tags: [], pose: "", x: 0, y: 0, w: 1, h: 1 };
  const rs = rowsOf(s);
  const last = rs.at(-1)!;
  const w = 1 / (last.boxes.length + 1);
  if (fraction(w) !== undefined)
    return build(s.layout, [
      ...rs.slice(0, -1),
      { h: last.h, boxes: [...last.boxes, box].map((b) => ({ ...b, w })) },
    ]);
  const h = 1 / (rs.length + 1);
  return build(
    s.layout,
    [...rs, { h, boxes: [box] }].map((r) => ({ ...r, h })),
  );
}

/** Box i gone: its row's others share the width evenly, an emptied row's height goes to the rest evenly; undefined
 * for the last box. */
export function removeBox(s: SheetSpec, i: number): SheetSpec | undefined {
  if (s.boxes.length <= 1) return undefined;
  const name = s.boxes[i].name;
  const rs = rowsOf(s).map((r) => ({ ...r, boxes: r.boxes.filter((b) => b.name !== name) }));
  const kept = rs.filter((r) => r.boxes.length);
  for (const r of kept)
    if (Math.abs(r.boxes.reduce((t, b) => t + b.w, 0) - 1) > 0.001)
      r.boxes.forEach((b) => (b.w = 1 / r.boxes.length));
  if (kept.length < rs.length) kept.forEach((r) => (r.h = 1 / kept.length));
  return build(s.layout, kept);
}

/** Whether a spec was drafted from the scenes (a box carries its scene). */
export const drafted = (s: SheetSpec) => s.boxes.some((b) => b.scene);
