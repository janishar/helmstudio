// @vitest-environment jsdom
// Alpha.11 row 18 (docs/mock/CodeShotStyles.dc.html frames 1-5; ContextMenus frame 26): the Style card and quick
// thumbs (chosen, then recent), All opens the browser ringed on the chosen style; search and 2D/3D hide Recent and ring
// the first result; ↵ uses the ringed tile and closes; Esc clears the search before it closes; the style menu (Use,
// Open guide; admins Pack ›) with ids from actions.json; Open guide; a chosen style that is off now.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StylePicker, styleItems } from "@/components/create/style-picker";
import type { S } from "@/lib/api";
import { answer } from "./helpers";
import { coverage } from "./coverage";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
let roles = ["user"];
vi.mock("@/components/shell", () => ({ useUser: () => ({ id: "u1", roles }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.querySelectorAll(".cm").forEach((m) => m.parentElement?.remove());
  roles = ["user"];
});

const style = (
  pack: string,
  name: string,
  title: string,
  dim: "2d" | "3d",
  f: string,
  loop = false,
) =>
  ({
    pack,
    name,
    version: "1.0.0",
    title,
    dim,
    for: f,
    thumb_url: `/files/${name}.webp`,
    ...(loop && { loop_url: `/files/${name}-loop.webp` }),
    options: [],
    inputs: [],
    texts: [],
  }) as S<"CodeStyle">;
const CUT = style("code-styles", "cutline", "Cutline", "2d", "Titles, openings, credits", true);
const INK = style("code-styles", "brushtale", "Brushtale", "2d", "Legend, calm");
const FOLD = style("code-styles", "foldstage", "Foldstage", "3d", "Storybook, pop-up scenes", true);
const GRID = style("neon", "gridrun", "Gridrun", "3d", "Night drive, music");
const LIST: S<"CodeStyleList"> = {
  styles: [CUT, INK, FOLD, GRID],
  packs: [
    { name: "code-styles", title: "Code styles", version: "1.0.0", origin: "built_in" },
    { name: "neon", title: "Neon pack", version: "0.3.0", origin: "yours" },
  ],
  recent: ["neon/gridrun"],
};

function start(over: Partial<Parameters<typeof StylePicker>[0]> = {}) {
  const onUse = vi.fn();
  const reload = vi.fn();
  render(<StylePicker list={LIST} error="" reload={reload} chosen={CUT} onUse={onUse} {...over} />);
  return { onUse, reload };
}
const browser = () => screen.getByRole("dialog", { name: "Styles" });
const ringed = () => browser().querySelector(".cs-st.rg")?.querySelector("b")?.textContent;
const sectionNames = () =>
  within(browser())
    .getAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);

describe("the Inspector's Style", () => {
  it("the card, the quick thumbs (chosen, then recent, then the list) and All N", () => {
    start();
    const card = screen.getByRole("button", { name: "Style: Cutline" });
    expect(card.textContent).toContain("Titles, openings, credits");
    expect(card.getAttribute("aria-haspopup")).toBe("dialog");
    const quick = [...document.querySelectorAll(".cs-qr .q")].map((b) =>
      b.getAttribute("aria-label"),
    );
    expect(quick).toEqual(["Cutline", "Gridrun", "Brushtale", "Foldstage"]);
    expect(screen.getByRole("button", { name: "Cutline" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "All 4" })).toBeTruthy();
  });

  it("a quick thumb uses its style; the chosen one does nothing", () => {
    const { onUse } = start();
    fireEvent.click(screen.getByRole("button", { name: "Gridrun" }));
    fireEvent.click(screen.getByRole("button", { name: "Cutline" }));
    expect(onUse.mock.calls.map((c) => c[0].name)).toEqual(["gridrun"]);
  });

  it("a chosen style whose pack is off: the card faded and Style is off, Plugins for admins", () => {
    roles = ["admin"];
    start({ chosen: undefined, offStyle: GRID, list: { ...LIST, styles: [CUT], recent: [] } });
    expect(screen.getByRole("button", { name: "Style: Gridrun" }).className).toContain("gone");
    expect(screen.getByRole("alert").textContent).toBe("Style is offPlugins");
  });

  it("loading and a load error with Retry", () => {
    const { reload } = start({
      list: null,
      error: "Can't load styles: code service not reachable",
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reload).toHaveBeenCalled();
  });

  it("a reload that fails with the list loaded still says why, with Retry", () => {
    const { reload } = start({ error: "Can't load styles: code service not reachable" });
    expect(screen.getByRole("alert").textContent).toContain("Can't load styles");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(reload).toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Quick styles" })).toBeTruthy();
  });
});

describe("the browser", () => {
  it("opens ringed on the chosen style: Recent, then each pack; the ringed tile plays its loop", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    expect(sectionNames()).toEqual(["Recent1", "helmstudio · 1.0.03", "Neon pack · 0.3.0added1"]);
    await waitFor(() => expect(ringed()).toBe("Cutline"));
    const tile = browser().querySelector(".cs-st.rg")!;
    expect(tile.getAttribute("aria-pressed")).toBe("true");
    expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline-loop.webp");
    expect(tile.querySelector(".pb")).toBeTruthy();
    // hover only plays a loop: the ring (what ↵ uses) stays
    const fold = within(browser()).getByTitle("Storybook, pop-up scenes");
    fireEvent.mouseEnter(fold);
    expect(ringed()).toBe("Cutline");
    expect(fold.querySelector("img")!.getAttribute("src")).toBe("/files/foldstage-loop.webp");
    expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline.webp");
    fireEvent.mouseLeave(fold);
    expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline-loop.webp");
    // a loop that fails leaves the still, which comes back once the loop stops
    fireEvent.error(tile.querySelector("img")!);
    expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline.webp");
    fireEvent.mouseEnter(fold);
    expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline.webp");
  });

  it("reduced motion: no loop plays", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    try {
      start();
      fireEvent.click(screen.getByRole("button", { name: "All 4" }));
      await waitFor(() => expect(ringed()).toBe("Cutline"));
      const tile = browser().querySelector(".cs-st.rg")!;
      expect(tile.querySelector("img")!.getAttribute("src")).toBe("/files/cutline.webp");
      expect(tile.querySelector(".pb")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("search and 2D/3D hide Recent, ring the first result, mark the hits; nothing: Clear", () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    const field = within(browser()).getByRole("searchbox", { name: "Search styles" });
    fireEvent.change(field, { target: { value: "night" } });
    expect(sectionNames()).toEqual(["Neon pack · 0.3.0added1"]);
    expect(ringed()).toBe("Gridrun");
    expect(browser().querySelector("mark")!.textContent).toBe("Night");
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.click(within(browser()).getByRole("button", { name: "3D" }));
    expect(sectionNames()).toEqual(["helmstudio · 1.0.01", "Neon pack · 0.3.0added1"]);
    expect(ringed()).toBe("Foldstage");
    fireEvent.change(field, { target: { value: "underwater" } });
    expect(within(browser()).getByText("No styles match.")).toBeTruthy();
    fireEvent.click(within(browser()).getByText("Clear search"));
    expect(sectionNames()).toHaveLength(3);
  });

  it("arrows move the ring, ↵ uses the ringed style and closes; ↓ from search rings the first tile", async () => {
    const { onUse } = start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    await waitFor(() => expect(ringed()).toBe("Cutline"));
    const pane = browser().querySelector(".pane")!;
    fireEvent.keyDown(pane, { key: "ArrowRight" });
    expect(ringed()).toBe("Brushtale");
    fireEvent.mouseEnter(within(browser()).getByTitle("Storybook, pop-up scenes")); // hover never changes ↵
    fireEvent.keyDown(document.activeElement!, { key: "Enter" });
    expect(onUse.mock.calls.map((c) => c[0].name)).toEqual(["brushtale"]);
    expect(screen.queryByRole("dialog", { name: "Styles" })).toBeNull();
    // again: ↓ from the search field, no filter: the first tile (Recent's), not the chosen one
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    const field = within(browser()).getByRole("searchbox", { name: "Search styles" });
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("data-key")).toBe("recent:neon/gridrun");
    fireEvent.change(field, { target: { value: "drive" } });
    fireEvent.keyDown(field, { key: "Enter" }); // never uses from the search field
    expect(onUse).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(document.activeElement?.querySelector("b")?.textContent).toBe("Gridrun");
  });

  it("Esc clears the search first, then closes", () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    const field = within(browser()).getByRole("searchbox", { name: "Search styles" });
    fireEvent.change(field, { target: { value: "night" } });
    fireEvent.keyDown(browser().querySelector(".pane")!, { key: "Escape" });
    expect((field as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(field, { key: "Escape" }); // an empty field: closes
    expect(screen.queryByRole("dialog", { name: "Styles" })).toBeNull();
  });

  it("an admin sees off and unreadable packs and + Styles; others do not", async () => {
    roles = ["admin"];
    answer("GET", {
      "/v1/studio/admin/plugins": () => ({
        data: {
          plugins: [
            {
              name: "retro",
              title: "Retro pack",
              version: "1.0.0",
              kind: "code-styles",
              origin: "yours",
              status: "off",
              styles: [{ name: "phosphor", title: "Phosphor", dim: "2d", for: "Hacker, sci-fi" }],
            },
            {
              name: "pixel",
              title: "Pixel pack",
              version: "1.0.0",
              kind: "code-styles",
              origin: "yours",
              status: "broken",
              problem: "style.json: options[2] has no name",
            },
          ],
        },
      }),
    });
    const { onUse } = start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    await waitFor(() => expect(sectionNames()).toHaveLength(5));
    expect(sectionNames().slice(3)).toEqual(["Pixel packcan't read", "Retro pack · 1.0.0off1"]);
    expect(within(browser()).getByText("style.json: options[2] has no name")).toBeTruthy();
    const off = within(browser()).getByTitle("Pack is off");
    expect(off.className).toContain("off");
    fireEvent.click(off);
    expect(onUse).not.toHaveBeenCalled();
    expect(within(browser()).getByTitle("Settings › Plugins").textContent).toContain("+ Styles");
  });
});

describe("the style menu", () => {
  const act3 = { guide: () => {}, pack: () => {}, plugins: () => {} };
  it("Use (absent on the chosen), Open guide; admins Pack › Disable or Enable, Plugins; ids in actions.json", () => {
    const ids = (items: ReturnType<typeof styleItems>) => coverage("create", [items]).ids;
    const tile = {
      title: "Gridrun",
      id: "neon/gridrun",
      pack: { name: "neon", title: "Neon pack", on: true },
      use: () => {},
      enter: true,
    };
    expect(ids(styleItems(tile, false, act3))).toEqual(["style.use", "style.guide"]);
    expect(ids(styleItems(tile, true, act3))).toEqual([
      "style.use",
      "style.guide",
      "style.pack_disable",
      "style.pack_plugins",
    ]);
    const off = {
      title: "Phosphor",
      id: "retro/phosphor",
      pack: { name: "retro", title: "Retro pack", on: false },
    };
    expect(ids(styleItems(off, true, act3))).toEqual([
      "style.guide",
      "style.pack_enable",
      "style.pack_plugins",
    ]);
    const all = [styleItems(tile, true, act3), styleItems(off, true, act3)];
    expect(coverage("create", all).noId).toEqual(["Pack", "Pack"]); // the submenu's own row: not pressed
    expect(coverage("create", all).unlisted).toEqual([]);
  });

  it("right-click a tile: its name, Use ↵ and Open guide; Open guide shows its GUIDE.md", async () => {
    answer("GET", {
      "/v1/studio/code/styles/{pack}/{name}/guide": (init) => ({
        data: {
          pack: "neon",
          name: "gridrun",
          title: "Gridrun",
          text: `# Gridrun ${JSON.stringify((init.params as { path: unknown }).path)}`,
        },
      }),
    });
    start();
    fireEvent.click(screen.getByRole("button", { name: "All 4" }));
    fireEvent.contextMenu(within(browser()).getAllByTitle("Night drive, music")[0], {
      button: 2,
      clientX: 9,
      clientY: 9,
    });
    const menu = await screen.findByRole("menu", { name: "Gridrun" });
    expect(menu.textContent).toBe("GridrunUse↵Open guide");
    fireEvent.click(within(menu).getByText("Open guide"));
    await waitFor(() =>
      expect(document.querySelector(".cs-gd")!.textContent).toBe(
        '# Gridrun {"pack":"neon","name":"gridrun"}',
      ),
    );
  });

  it("the Style card's menu has no Use", async () => {
    start();
    fireEvent.contextMenu(screen.getByRole("button", { name: "Style: Cutline" }), {
      button: 2,
      clientX: 9,
      clientY: 9,
    });
    const menu = await screen.findByRole("menu", { name: "Cutline" });
    expect(menu.textContent).toBe("CutlineOpen guide");
    act(() => fireEvent.keyDown(menu, { key: "Escape" }));
  });
});
