// Colour swatches (plan 77, docs/mock/IdeogramOptions.dc.html I4): a rows param whose only item is a 7-character
// string (`#RRGGBB`, Ideogram's `encode.palette`) is drawn as swatches, never typed as hex (owner, 2026-12-11). From
// image takes an image's 5 main colours in the browser: drawn at 64 px, k-means (k = 5, 12 passes, seeds spread over
// the pixels by brightness), the clusters biggest first. No server call.
import { Copy, X } from "lucide-react";
import { key, type Item } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { itemSpecs } from "@/lib/video";

type Param = S<"ParamSchema">;

/** The item field of a rows param drawn as swatches, if it is one. */
export const swatchKey = (p: Param) => {
  if (p.type !== "rows") return undefined;
  const specs = itemSpecs(p);
  return specs.length === 1 && specs[0][1].type === "string" && specs[0][1].max === 7
    ? specs[0][0]
    : undefined;
};

const hexOf = (c: number[]) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
const dist = (a: number[], b: number[]) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** The `k` main colours of RGBA pixels (transparent ones skipped), the biggest cluster first, as `#RRGGBB`. */
export function kmeans(px: ArrayLike<number>, k = 5, passes = 12): string[] {
  const pts: number[][] = [];
  for (let i = 0; i + 3 < px.length; i += 4)
    if (px[i + 3] >= 128) pts.push([px[i], px[i + 1], px[i + 2]]);
  if (!pts.length) return [];
  const byLight = [...pts].sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  let centres = Array.from({ length: Math.min(k, pts.length) }, (_, i) => [
    ...byLight[Math.floor(((i + 0.5) * byLight.length) / Math.min(k, pts.length))],
  ]);
  let counts: number[] = [];
  for (let pass = 0; pass < passes; pass++) {
    const sums = centres.map(() => [0, 0, 0]);
    counts = centres.map(() => 0);
    for (const p of pts) {
      let best = 0;
      for (let c = 1; c < centres.length; c++)
        if (dist(p, centres[c]) < dist(p, centres[best])) best = c;
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      counts[best]++;
    }
    centres = centres.map((c, i) => (counts[i] ? sums[i].map((s) => s / counts[i]) : c));
  }
  return [
    ...new Set(
      centres
        .map((c, i) => [c, counts[i]] as const)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([c]) => hexOf(c)),
    ),
  ];
}

/** An image's 5 main colours by its URL; [] when it can't be read (a host that won't share its pixels). */
export async function imageColours(url: string, k = 5): Promise<string[]> {
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d");
    if (!g) return [];
    g.drawImage(img, 0, 0, 64, 64);
    return kmeans(g.getImageData(0, 0, 64, 64).data, k);
  } catch {
    return [];
  }
}

/** `have` with `add` in its free slots (at most `max`), a colour already there skipped. */
export const addColours = (have: string[], add: string[], max: number) => {
  const out = [...have];
  for (const h of add.map((x) => x.toUpperCase()))
    if (out.length < max && !out.some((x) => x.toUpperCase() === h)) out.push(h);
  return out;
};

/** The colour the picker is reset to after an add: `hex` with blue's lowest bit flipped, so picking the same colour
 * again still fires `change` (it fires only when the value changes) and the picker opens where it was. */
export const nudge = (hex: string) =>
  `#${hex.slice(1, 5)}${(parseInt(hex.slice(5, 7), 16) ^ 1).toString(16).padStart(2, "0")}`;

/** A swatch's right-click menu (docs/mock/ContextMenus.dc.html, Create · a colour swatch): Copy hex, Remove. */
export const swatchMenu = (hex: string, remove: () => void): { title: string; items: Item[] } => ({
  title: hex,
  items: [
    {
      id: "swatch.copy_hex",
      label: "Copy hex",
      icon: Copy,
      onPick: () => void navigator.clipboard?.writeText(hex),
    },
    "-",
    { id: "swatch.remove", label: "Remove", icon: X, danger: true, keys: key("Delete"), onPick: remove },
  ],
});
