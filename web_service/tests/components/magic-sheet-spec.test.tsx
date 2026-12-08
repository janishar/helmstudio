// @vitest-environment jsdom
// The boxes of an asset's next sheet in the asset dialog (API 1.128, plan 57; docs/mock/SheetSpec.dc.html frames 1-6),
// in a mock of studio (./magic-api.ts): a character's layout chips, a box's popup (sizes in fractions, tags, name,
// Remove), + Box, the box menu, Make sheet sending the boxes shown; a prop's draft From scenes; Layout off · Redraw.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { reset, seedSample, studio } from "./magic-api";
import { layoutSpec } from "@/lib/magic-sheet";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  api: (await import("./magic-api")).api,
}));
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: (await import("./magic-api")).followSession,
}));
vi.mock("@/components/magic/magic.css", () => ({}));
vi.mock("@/lib/library", async (orig) => ({
  ...(await orig<typeof import("@/lib/library")>()),
  useVoices: () => [],
  useLibrary: () => [],
  useVoice: () => undefined,
}));

const { MagicBoard } = await import("@/components/magic/board");
const { closeMenu } = await import("@/components/context-menu");

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= ((q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  HTMLElement.prototype.hidePopover ??= () => undefined;
  HTMLElement.prototype.showPopover ??= () => undefined;
  document.elementsFromPoint ??= () => [];
});
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("magic-assets-folded", "0"); // the Assets row open (plan 62 S1 folds it)
  reset();
});
afterEach(() => {
  act(closeMenu);
  cleanup();
});

/** the asset's dialog on the sample board (`change` alters the board first) */
async function open(name: string, change?: Parameters<typeof seedSample>[0]) {
  seedSample(change);
  render(<MagicBoard />);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {});
  fireEvent.doubleClick(screen.getByRole("button", { name }));
  const dlg = screen.getByRole("dialog", { name: /@/ });
  await act(async () => {}); // the draft
  return dlg;
}
const lastSpec = () =>
  (
    studio.calls.filter((c) => c.path.endsWith("/edits")).at(-1)?.body as {
      ops: {
        set: { spec: { layout: string; boxes: { name: string; w: number; tags: string[] }[] } };
      }[];
    }
  ).ops[0].set.spec;
const boxNames = (dlg: HTMLElement) =>
  within(within(dlg).getByRole("list", { name: "Boxes" }))
    .getAllByRole("listitem")
    .map((b) => b.getAttribute("aria-label"));

describe("sheet boxes", () => {
  it("a character: layout chips, a box's popup, + Box, the box menu, and Make sheet sends the boxes", async () => {
    const dlg = await open("Asset @mara, Character");
    expect(boxNames(dlg)).toEqual([
      "Front",
      "Left",
      "Right",
      "Back",
      "Face",
      "Face, left",
      "Face, right",
    ]);
    // MD3: the layout as a chip ("Tall ▾"), its popup the layouts (hidden in jsdom); N boxes beside it
    expect(within(dlg).getByRole("button", { name: /^Tall/ })).toBeTruthy();
    expect(within(dlg).getByText("7 boxes")).toBeTruthy();
    const layout = within(dlg).getByRole("group", { name: "Layout", hidden: true });
    expect(
      within(layout)
        .getByRole("button", { name: "Tall", hidden: true })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(within(layout).getByRole("button", { name: "Wide", hidden: true }));
    await waitFor(() => expect(boxNames(dlg)).toEqual(["Front", "Side", "Back", "Head"]));
    expect(lastSpec().layout).toBe("wide");
    // a box: two thirds wide, its neighbour a third; a half's step that leaves no fraction is greyed
    fireEvent.click(within(dlg).getByRole("listitem", { name: "Front" }));
    let pop = within(dlg).getByRole("dialog", { name: "Box" });
    fireEvent.click(
      within(within(pop).getByRole("group", { name: "Width" })).getByRole("button", { name: "⅔" }),
    );
    await waitFor(() =>
      expect(lastSpec().boxes.map((b) => +b.w.toFixed(3))).toEqual([0.667, 0.333, 0.5, 0.5]),
    );
    pop = within(dlg).getByRole("dialog", { name: "Box" });
    // a tag of its own, then a name taken refused as studio refuses it
    fireEvent.change(within(pop).getByRole("textbox", { name: "Add a tag" }), {
      target: { value: "Running" },
    });
    fireEvent.keyDown(within(pop).getByRole("textbox", { name: "Add a tag" }), { key: "Enter" });
    await waitFor(() => expect(lastSpec().boxes[0].tags).toContain("running"));
    pop = within(dlg).getByRole("dialog", { name: "Box" });
    const name = within(pop).getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "side" } });
    fireEvent.blur(name);
    expect(within(pop).getByText("Name taken")).toBeTruthy();
    fireEvent.change(name, { target: { value: "Running" } });
    fireEvent.blur(name);
    await waitFor(() => expect(boxNames(dlg)[0]).toBe("Running"));
    fireEvent.click(
      within(within(dlg).getByRole("dialog", { name: "Box" })).getByRole("button", {
        name: "Close",
      }),
    );
    // + Box joins the last row
    fireEvent.click(within(dlg).getByRole("button", { name: "Box" }));
    await waitFor(() =>
      expect(boxNames(dlg)).toEqual(["Running", "Side", "Back", "Head", "Box 5"]),
    );
    // three in the row: two thirds would leave a sixth each, which no prompt can say
    const w5 = within(within(dlg).getByRole("dialog", { name: "Box" })).getByRole("group", {
      name: "Width",
    });
    expect((within(w5).getByRole("button", { name: "⅔" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((within(w5).getByRole("button", { name: "½" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.click(
      within(within(dlg).getByRole("dialog", { name: "Box" })).getByRole("button", {
        name: "Close",
      }),
    );
    // right-click a box: Edit, Remove
    fireEvent.contextMenu(within(dlg).getByRole("listitem", { name: "Box 5" }), {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    const rows = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")];
    expect(rows.map((r) => r.textContent)).toEqual(["Edit", "Remove"]);
    fireEvent.click(rows[1]);
    await waitFor(() => expect(boxNames(dlg)).toEqual(["Running", "Side", "Back", "Head"]));
    // main moves to the box it is turned on in
    fireEvent.click(within(dlg).getByRole("listitem", { name: "Side" }));
    fireEvent.click(
      within(within(dlg).getByRole("dialog", { name: "Box" })).getByRole("button", {
        name: "main",
      }),
    );
    await waitFor(() => expect(lastSpec().boxes[1].tags).toContain("main"));
    expect(lastSpec().boxes[0].tags).not.toContain("main");
    fireEvent.click(
      within(within(dlg).getByRole("dialog", { name: "Box" })).getByRole("button", {
        name: "Close",
      }),
    );
    // Make sheet makes the boxes shown
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make sheet/ }));
    await waitFor(() =>
      expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
        views: [],
        spec: {
          layout: "wide",
          boxes: [{ name: "Running" }, { name: "Side" }, { name: "Back" }, { name: "Head" }],
        },
      }),
    );
  });

  it("a prop: its draft from the scenes, a pill for the chips, its scene tag; Make sheet sends the draft", async () => {
    const dlg = await open("Asset @red-umbrella, Prop");
    await waitFor(() => expect(within(dlg).getByText("From scenes")).toBeTruthy());
    expect(within(dlg).queryByRole("group", { name: "Layout", hidden: true })).toBeNull();
    expect(
      within(within(dlg).getByRole("listitem", { name: "In a hand" })).getByText("Scene 2"),
    ).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make sheet/ }));
    await waitFor(() =>
      expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
        spec: {
          layout: "prop",
          boxes: expect.arrayContaining([expect.objectContaining({ scene: "Scene 2" })]),
        },
      }),
    );
  });

  it("Save as layout: a chip beside Tall and Wide, Name taken, its menu renames and deletes (frame 9)", async () => {
    const { giveName } = await import("@/components/name-dialog");
    const dlg = await open("Asset @mara, Character");
    const layout = within(dlg).getByRole("group", { name: "Layout", hidden: true });
    const chip = (name: string) => within(layout).queryByRole("button", { name, hidden: true });
    fireEvent.click(chip("Wide")!);
    await waitFor(() => expect(boxNames(dlg)).toEqual(["Front", "Side", "Back", "Head"]));
    const save = within(dlg).getByRole("button", { name: "Save as layout" });
    giveName("Winged horse");
    fireEvent.click(save);
    await waitFor(() => expect(chip("Winged horse")?.getAttribute("aria-pressed")).toBe("true"));
    expect(chip("Wide")!.getAttribute("aria-pressed")).toBe("false");
    expect(studio.layouts[0].spec).toMatchObject({
      layout: "wide",
      boxes: [{ name: "Front" }, { name: "Side" }, { name: "Back" }, { name: "Head" }],
    });
    // the same name in another case: studio's Name taken
    giveName("WINGED HORSE");
    fireEvent.click(save);
    await within(dlg).findByText("Name taken");
    // another layout, then the saved chip puts its boxes back
    fireEvent.click(chip("Tall")!);
    await waitFor(() => expect(boxNames(dlg)).toHaveLength(7));
    expect(chip("Winged horse")!.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(chip("Winged horse")!);
    await waitFor(() => expect(boxNames(dlg)).toEqual(["Front", "Side", "Back", "Head"]));
    // right-click: Rename, Delete
    const menu = (name: string) => {
      fireEvent.contextMenu(chip(name)!, { button: 2, clientX: 40, clientY: 40 });
      return [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")];
    };
    let rows = menu("Winged horse");
    expect(rows.map((r) => r.textContent)).toEqual(["Rename", "Delete"]);
    giveName("Pegasus");
    fireEvent.click(rows[0]);
    await waitFor(() => expect(chip("Pegasus")).toBeTruthy());
    expect(within(dlg).queryByText("Name taken")).toBeNull(); // a change that went through clears it
    rows = menu("Pegasus");
    fireEvent.click(rows[1]);
    await waitFor(() => expect(chip("Pegasus")).toBeNull());
    expect(studio.layouts).toEqual([]);
  });

  it("a sheet drawn off its boxes: Layout off and Redraw (frame 5)", async () => {
    const dlg = await open("Asset @mara, Character", (d) => {
      const m = d.assets.find((x) => x.id === "mara")!;
      m.views = { "mara-1": "Turnaround" };
      m.specs = { "mara-1": { ...layoutSpec("tall"), layout_off: true } };
    });
    expect(within(dlg).getByText("Layout off")).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: "Redraw" }));
    await waitFor(() =>
      expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
        views: [],
        spec: { layout: "tall" },
      }),
    );
  });
});
