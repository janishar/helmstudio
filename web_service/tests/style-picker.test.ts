// Alpha.11 row 18 (docs/mock/CodeShotStyles.dc.html): the style picker's order (Recent, then packs: built in first,
// then added by name; an admin's off and unreadable packs merged in), search and 2D/3D (Recent hidden, empty packs
// left out, the pack's name searched), the quick picks (chosen, recent, list order, no twice) and the arrows' moves.
import { describe, expect, it } from "vitest";
import type { S } from "@/lib/api";
import { initials, moveRing, quickPicks, sections } from "@/lib/style-picker";

type Style = S<"CodeStyle">;
const style = (pack: string, name: string, dim: "2d" | "3d", f = "", title = name): Style =>
  ({
    pack,
    name,
    version: "1.0.0",
    title,
    dim,
    for: f,
    thumb_url: `/t/${name}.webp`,
    options: [],
    inputs: [],
    texts: [],
  }) as Style;
const BUILT = [
  style("code-styles", "cutline", "2d", "Titles"),
  style("code-styles", "foldstage", "3d", "Storybook"),
];
const NEON = [
  style("neon", "gridrun", "3d", "Night drive"),
  style("neon", "neonwork", "2d", "Night city"),
];
const LIST: S<"CodeStyleList"> = {
  styles: [...BUILT, ...NEON],
  packs: [
    { name: "code-styles", title: "Code styles", version: "1.0.0", origin: "built_in" },
    { name: "neon", title: "Neon pack", version: "0.3.0", origin: "yours" },
  ],
  recent: ["neon/gridrun", "code-styles/cutline"],
};
const plugin = (name: string, over: Partial<S<"Plugin">>) =>
  ({
    name,
    title: name,
    version: "1.0.0",
    kind: "code-styles",
    origin: "yours",
    ...over,
  }) as S<"Plugin">;
const EXTRA = [
  plugin("neon", { status: "on" }), // on: already listed, never twice
  plugin("retro", {
    title: "Retro pack",
    status: "off",
    styles: [{ name: "phosphor", title: "Phosphor", dim: "2d", for: "Hacker" }],
  }),
  plugin("aaa", {
    title: "Pixel pack",
    status: "broken",
    problem: "style.json: options[2] has no name",
  }),
  plugin("tools", { kind: "assistant-tools", status: "off" }),
];
const labels = (q = "", dim: "all" | "2d" | "3d" = "all", extra = EXTRA) =>
  sections(LIST, extra, q, dim).map(
    (s) => `${s.label}${s.tag ? ` [${s.tag}]` : ""}: ${s.tiles.map((t) => t.title).join(",")}`,
  );

describe("the browser's sections", () => {
  it("Recent, then the built-in pack, then added ones by name with an admin's off and unreadable packs", () => {
    expect(labels()).toEqual([
      "Recent: gridrun,cutline",
      "helmstudio · 1.0.0: cutline,foldstage",
      "Pixel pack [can't read]: ",
      "Neon pack · 0.3.0 [added]: gridrun,neonwork",
      "Retro pack · 1.0.0 [off]: Phosphor",
    ]);
    const s = sections(LIST, EXTRA, "", "all");
    expect(s[2].problem).toBe("style.json: options[2] has no name");
    expect(s[4].tiles[0].style).toBeUndefined(); // an off pack's tile: not usable
    expect(s[0].tiles[0].key).not.toBe(s[3].tiles[0].key); // Recent's copy is a tile of its own
    expect(labels("", "all", [])).toHaveLength(3); // not an admin: none of those
  });

  it("search or 2D/3D hides Recent and the packs left empty; the pack's name is searched", () => {
    expect(labels("night")).toEqual(["Neon pack · 0.3.0 [added]: gridrun,neonwork"]);
    expect(labels("", "3d")).toEqual([
      "helmstudio · 1.0.0: foldstage",
      "Neon pack · 0.3.0 [added]: gridrun",
    ]);
    expect(labels("night drive", "2d")).toEqual([]);
    expect(labels("NEON pack")).toEqual(["Neon pack · 0.3.0 [added]: gridrun,neonwork"]);
    expect(labels("hacker")).toEqual(["Retro pack · 1.0.0 [off]: Phosphor"]);
  });

  it("a recent style no longer listed is left out; no recent: no Recent", () => {
    expect(labels("", "all", [])[0]).toBe("Recent: gridrun,cutline");
    const none = sections({ ...LIST, recent: ["gone/paper"] }, [], "", "all");
    expect(none.map((s) => s.label)).toEqual(["helmstudio · 1.0.0", "Neon pack · 0.3.0"]);
  });
});

describe("quick picks", () => {
  it("the chosen style, then recent ones, then the list's order; never twice; at most five", () => {
    const ids = (xs: Style[]) => xs.map((s) => s.name);
    expect(ids(quickPicks(LIST.styles, BUILT[0], LIST.recent))).toEqual([
      "cutline",
      "gridrun",
      "foldstage",
      "neonwork",
    ]);
    expect(ids(quickPicks(LIST.styles, NEON[1], []))).toEqual([
      "neonwork",
      "cutline",
      "foldstage",
      "gridrun",
    ]);
    expect(
      quickPicks(
        [...LIST.styles, ...LIST.styles.map((s) => ({ ...s, name: `${s.name}2` }))],
        undefined,
        [],
      ),
    ).toHaveLength(5);
  });
});

describe("the arrows", () => {
  // two sections: a row of 3, then a row of 2 under it
  const R = [
    { left: 0, top: 0, width: 100 },
    { left: 110, top: 0, width: 100 },
    { left: 220, top: 0, width: 100 },
    { left: 0, top: 150, width: 100 },
    { left: 110, top: 150, width: 100 },
  ];
  it("move across sections by order and by the nearest column; stay at the edges", () => {
    expect(moveRing(R, 2, "ArrowRight")).toBe(3);
    expect(moveRing(R, 3, "ArrowLeft")).toBe(2);
    expect(moveRing(R, 2, "ArrowDown")).toBe(4);
    expect(moveRing(R, 4, "ArrowUp")).toBe(1);
    expect(moveRing(R, 4, "ArrowDown")).toBe(4);
    expect(moveRing(R, 0, "ArrowUp")).toBe(0);
    expect(moveRing(R, -1, "ArrowDown")).toBe(0);
    expect(moveRing([], 0, "ArrowDown")).toBe(-1);
  });
});

it("a style without a thumb shows its initials", () => {
  expect(initials("Harbour fog")).toBe("HF");
  expect(initials("Cutline")).toBe("C");
});
