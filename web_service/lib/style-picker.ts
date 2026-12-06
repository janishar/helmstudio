// The code-shot style picker (alpha.11 row 18, docs/mock/CodeShotStyles.dc.html; design system CodeShot): the quick
// picks, the browser's sections (Recent, then each pack: on ones from GET /v1/studio/code/styles, and for admins the
// off and unreadable packs from the Plugins page), its search and 2D/3D filter, and the arrows' moves on the grid.
import type { S } from "@/lib/api";
import { matches, words } from "@/components/search";
import { styleId } from "@/lib/code";

type Style = S<"CodeStyle">;
type List = S<"CodeStyleList">;
type Plugin = S<"Plugin">;

export type Dim = "all" | "2d" | "3d";

/** A tile of the browser: a style that is on (`style`), or an off pack's (admins: not usable). */
export type Tile = {
  /** unique in the browser: Recent's copy and its pack's are two tiles */
  key: string;
  /** `<pack>/<name>` */
  id: string;
  pack: string;
  title: string;
  dim: "2d" | "3d";
  for: string;
  thumb?: string;
  loop?: string;
  style?: Style;
};

export type Section = {
  key: string;
  /** "Recent", "helmstudio · 1.0.0", "Neon pack · 0.3.0" */
  label: string;
  /** the pack's name and title (the menu's Pack ›); absent on Recent */
  pack?: { name: string; title: string; on: boolean };
  tag?: "added" | "off" | "can't read";
  /** a pack that can't be read: why (the scan's words) */
  problem?: string;
  tiles: Tile[];
};

/** A pack's name in the picker: the built-in one is helmstudio's own, an added one its title. */
export const packLabel = (p: { title: string; origin?: string }) =>
  (p.origin ?? "built_in") === "built_in" ? "helmstudio" : p.title;

/** The packs' order (contracts/README.md, Code shots: the style picker): built in first, then by name (byte order). */
const packOrder = (a: { name: string; origin: string }, b: { name: string; origin: string }) =>
  Number(a.origin !== "built_in") - Number(b.origin !== "built_in") ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

const tileOf = (s: Style, section: string): Tile => ({
  key: `${section}:${styleId(s)}`,
  id: styleId(s),
  pack: s.pack,
  title: s.title,
  dim: s.dim,
  for: s.for,
  thumb: s.thumb_url,
  loop: s.loop_url,
  style: s,
});

/** The browser's sections: Recent (hidden while searching or filtering, or empty), then each pack with the tiles
 * that match (every word of `q` in the name, the for line or the pack's name) and fit `dim`; a pack with none left
 * out while filtering. `extra` (admins) adds the code-styles packs that are off (their tiles, `tag` off) and those
 * that can't be read (no tiles, the problem; never while filtering). */
export function sections(list: List, extra: Plugin[], q: string, dim: Dim): Section[] {
  const filtering = words(q).length > 0 || dim !== "all";
  type P = Section & { name: string; origin: string };
  const packs: P[] = list.packs.map((p) => ({
    key: `p:${p.name}`,
    name: p.name,
    origin: p.origin,
    label: `${packLabel(p)} · ${p.version}`,
    pack: { name: p.name, title: packLabel(p), on: true },
    ...(p.origin === "yours" && { tag: "added" as const }),
    tiles: list.styles.filter((s) => s.pack === p.name).map((s) => tileOf(s, `p:${p.name}`)),
  }));
  for (const p of extra) {
    if (p.kind !== "code-styles" || packs.some((x) => x.name === p.name)) continue;
    const origin = p.origin ?? "built_in";
    const base = {
      key: `p:${p.name}`,
      name: p.name,
      origin,
      pack: { name: p.name, title: packLabel({ ...p, origin }), on: false },
    };
    if (p.status === "off")
      packs.push({
        ...base,
        label: `${packLabel({ ...p, origin })} · ${p.version}`,
        tag: "off",
        tiles: (p.styles ?? []).map((s) => ({
          key: `p:${p.name}:${s.name}`,
          id: `${p.name}/${s.name}`,
          pack: p.name,
          title: s.title,
          dim: s.dim,
          for: s.for ?? "",
          thumb: s.thumb_url,
        })),
      });
    else if (p.status === "broken" || p.status === "needs_newer")
      packs.push({
        ...base,
        label: packLabel({ ...p, origin }),
        tag: "can't read",
        problem: p.problem ?? "",
        tiles: [],
      });
  }
  packs.sort(packOrder);
  const fits = (t: Tile, label: string) =>
    (dim === "all" || t.dim === dim) && matches(q, [t.title, t.for, label]);
  const out: Section[] = [];
  const recent = list.recent.flatMap((id) => {
    const s = list.styles.find((x) => styleId(x) === id);
    return s ? [tileOf(s, "recent")] : [];
  });
  if (!filtering && recent.length) out.push({ key: "recent", label: "Recent", tiles: recent });
  for (const p of packs) {
    const tiles = p.tiles.filter((t) => fits(t, p.pack?.title ?? ""));
    if (filtering && !tiles.length) continue;
    out.push({ key: p.key, label: p.label, pack: p.pack, tag: p.tag, problem: p.problem, tiles });
  }
  return out;
}

/** The Inspector's quick picks: the chosen style, then the recent ones, then the list's order; at most `n`. */
export function quickPicks(
  styles: Style[],
  chosen: Style | undefined,
  recent: string[],
  n = 5,
): Style[] {
  const byId = (id: string) => styles.find((s) => styleId(s) === id);
  const all = [chosen, ...recent.map(byId), ...styles].filter((s): s is Style => !!s);
  return all.filter((s, i) => all.findIndex((x) => styleId(x) === styleId(s)) === i).slice(0, n);
}

/** A style without a thumb: its name's initials ("Harbour fog" → "HF"). */
export const initials = (title: string) =>
  title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

/** The tile the arrows move the ring to, from tile `i` among `rects` (the tiles' boxes in order): ← → the previous or
 * next in order (across sections); ↑ ↓ the nearest by centre in the row above or below (across sections); -1 none. */
export function moveRing(
  rects: { left: number; top: number; width: number }[],
  i: number,
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
): number {
  if (!rects.length) return -1;
  if (i < 0) return 0;
  if (key === "ArrowLeft") return Math.max(0, i - 1);
  if (key === "ArrowRight") return Math.min(rects.length - 1, i + 1);
  const at = rects[i];
  const down = key === "ArrowDown";
  const rows = rects.map((r) => r.top).filter((t) => (down ? t > at.top + 1 : t < at.top - 1));
  if (!rows.length) return i;
  const row = down ? Math.min(...rows) : Math.max(...rows);
  const mid = (r: { left: number; width: number }) => r.left + r.width / 2;
  let best = i;
  rects.forEach((r, k) => {
    if (Math.abs(r.top - row) > 1) return;
    if (best === i || Math.abs(mid(r) - mid(at)) < Math.abs(mid(rects[best]) - mid(at))) best = k;
  });
  return best;
}
