// The Look book's colours (API 1.127, plan 51 phase 2; docs/mock/Preproduction.dc.html frame 5): picking mood
// pictures fills the palette with their 5 main colours, each named from a small table; a library Look imports as a
// copy (its words and pictures).
import type { S } from "@/lib/api";
import type { Colour, LookBook } from "@/lib/magic";

/** The names a picked colour can get: the nearest by RGB distance. */
const NAMES: [string, number, number, number][] = [
  ["black", 20, 20, 22],
  ["charcoal", 54, 57, 62],
  ["slate", 96, 108, 122],
  ["grey", 140, 140, 140],
  ["silver", 192, 192, 196],
  ["bone", 236, 228, 212],
  ["white", 248, 248, 246],
  ["deep navy", 29, 42, 58],
  ["navy", 34, 52, 102],
  ["blue", 52, 104, 190],
  ["sky blue", 135, 190, 230],
  ["teal", 46, 128, 128],
  ["wet teal", 95, 138, 134],
  ["deep green", 30, 70, 46],
  ["green", 70, 140, 70],
  ["olive", 120, 120, 60],
  ["mint", 170, 220, 190],
  ["mustard", 200, 160, 50],
  ["sodium", 233, 201, 122],
  ["yellow", 240, 210, 60],
  ["amber", 230, 150, 40],
  ["orange", 235, 120, 40],
  ["rust", 200, 100, 46],
  ["brick", 160, 64, 50],
  ["red", 200, 40, 40],
  ["crimson", 140, 20, 40],
  ["pink", 230, 140, 170],
  ["magenta", 190, 50, 140],
  ["purple", 110, 60, 150],
  ["lavender", 180, 160, 210],
  ["brown", 110, 72, 44],
  ["warm wood", 160, 110, 70],
  ["sand", 214, 190, 150],
  ["cream", 245, 232, 200],
];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hexOf = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const dist = (a: number[], b: number[]) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** A colour's name from the table ("#c8642e" → "rust"). */
export const colourName = (hex: string) => {
  const c = rgb(hex);
  return NAMES.reduce((best, n) =>
    dist(c, n.slice(1) as number[]) < dist(c, best.slice(1) as number[]) ? n : best,
  )[0];
};

/** The `n` main colours of RGBA pixels: 4-bit buckets by count, each at least a step apart from those before (so
 * one big sky gives one blue, not five). ponytail: bucket counts, not k-means; enough for 5 swatches. */
export function paletteOf(px: ArrayLike<number>, n = 5): string[] {
  const buckets = new Map<number, [number, number, number, number]>();
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const k = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
    const b = buckets.get(k) ?? [0, 0, 0, 0];
    b[0] += px[i];
    b[1] += px[i + 1];
    b[2] += px[i + 2];
    b[3] += 1;
    buckets.set(k, b);
  }
  const out: number[][] = [];
  for (const [r, g, b, c] of [...buckets.values()].sort((x, y) => y[3] - x[3])) {
    const m = [r / c, g / c, b / c];
    if (out.every((o) => dist(o, m) > 48 ** 2)) out.push(m);
    if (out.length === n) break;
  }
  return out.map((m) => hexOf(m[0], m[1], m[2]));
}

/** The palette of pictures by their URLs, each named; [] when none can be read (a picture its host won't share). */
export async function picturePalette(urls: string[], n = 5): Promise<Colour[]> {
  const all: number[] = [];
  for (const url of urls) {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = c.height = 48;
      const g = c.getContext("2d");
      if (!g) continue;
      g.drawImage(img, 0, 0, 48, 48);
      all.push(...g.getImageData(0, 0, 48, 48).data);
    } catch {
      // a picture that can't be read leaves the colours to the others (or to typing)
    }
  }
  const named: Colour[] = [];
  for (const hex of paletteOf(all, n)) {
    const base = colourName(hex);
    const taken = named.filter((x) => x.name === base || x.name.startsWith(`${base} `)).length;
    named.push({ hex, name: taken ? `${base} ${taken + 1}` : base });
  }
  return named;
}

/** Import from Looks: a library Look's words and pictures, as a copy (the board's colours kept). */
export const lookFromLibrary = (item: S<"LibraryItem">, was?: LookBook): LookBook => ({
  words: item.text.slice(0, 400),
  palette: was?.palette ?? [],
  pictures: [
    ...new Set(
      item.images.length
        ? item.images.map((i) => i.take_id)
        : item.from_take_id
          ? [item.from_take_id]
          : [],
    ),
  ].slice(0, 6),
});
