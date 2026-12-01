// @vitest-environment jsdom
// The block dialog on one screen (plan 53, docs/mock/BlockDialog.dc.html; owner, 2026-12-01: "can we think of a non
// scrolling ui", then "Approve it"): the top bar's dropdowns, the prompt that fills the left column, Takes · History ·
// Notes, the foot's chips (each opens its popup, a native popover: Esc closes it before the dialog) and Run.
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { reset, seedSample, studio } from "./magic-api";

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
  reset();
});
afterEach(() => {
  act(closeMenu);
  cleanup();
});

const doc = () => studio.boards[0].docs[studio.boards[0].at];

/** the sample board with a block opened */
async function open(block: RegExp, dialog: RegExp) {
  seedSample((d) => {
    d.look_book = { words: "soft grain", palette: [], pictures: [] };
  });
  render(<MagicBoard />);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {});
  fireEvent.doubleClick(await screen.findByRole("button", { name: block }));
  return screen.findByRole("dialog", { name: dialog });
}

/** the foot's chips, in order: their names ("Seed", "Fit") */
const chips = (dlg: HTMLElement) =>
  [...dlg.querySelectorAll<HTMLButtonElement>(".bb .cp")].map(
    (c) => c.querySelector(".cl")!.textContent,
  );
/** a chip's popup (a popover: hidden in jsdom, which has no :popover-open, so `hidden` queries; a hidden node's own
 * aria-label is no accessible name, so by the attribute) */
const popup = (name: string) =>
  screen
    .getAllByRole("dialog", { hidden: true })
    .find((x) => x.getAttribute("aria-label") === name)!;

describe("the block dialog without scrolling (plan 53)", () => {
  it("a shot: top bar dropdowns, the prompt grows, a chip per setting, Run with its estimate", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    // the top bar: the model as a dropdown
    expect(within(dlg).getByRole("combobox", { name: "Model" }).className).toContain("dd");
    // the prompt fills the left column
    const prompt = within(dlg).getByRole("textbox", { name: "Prompt" });
    expect(prompt.className).toContain("grow");
    expect(prompt.className).not.toMatch(/(^| )h-\[84px\]/);
    // the foot: the board's order; no section headings left
    expect(chips(dlg)).toEqual(
      expect.arrayContaining(["Length", "Size", "Seed", "Fit", "Time", "Upscale", "Look"]),
    );
    const order = chips(dlg);
    expect(order.indexOf("Length")).toBeLessThan(order.indexOf("Seed"));
    expect(order.indexOf("Fit")).toBeLessThan(order.indexOf("Upscale"));
    expect(order.indexOf("Upscale")).toBeLessThan(order.indexOf("Look"));
    for (const gone of ["Its sound", "Draft, then upscale", "Picture", "@ References", "Notes"])
      expect(within(dlg).queryByRole("heading", { name: gone })).toBeNull();
    expect(within(dlg).queryByRole("button", { name: "Save and close" })).toBeNull();
    expect(within(dlg).queryByRole("button", { name: /^Generate/ })).toBeNull();
    expect(within(dlg).getByRole("button", { name: /^Run(?! on)/ }).className).toContain("key");
  });

  it("each chip opens its own popup: a native popover named the setting, anchored to the chip", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    for (const c of dlg.querySelectorAll<HTMLButtonElement>(".bb .cp")) {
      const id = c.getAttribute("popovertarget")!;
      const pop = document.getElementById(id)!;
      expect(c.getAttribute("aria-haspopup")).toBe("dialog");
      // popover="auto": Esc and a press outside close it, Esc before the dialog's own
      expect(pop.getAttribute("popover")).toBe("auto");
      expect(pop.getAttribute("role")).toBe("dialog");
      expect(pop.getAttribute("aria-label")).toBe(c.querySelector(".cl")!.textContent);
      expect(pop.style.getPropertyValue("position-anchor")).toBe(`--${id}`);
    }
    // the popup's open state shows on its chip
    const seed = within(dlg).getByRole("button", { name: /^Seed / });
    expect(seed.getAttribute("aria-expanded")).toBe("false");
    const ev = new Event("toggle");
    Object.assign(ev, { newState: "open" });
    fireEvent(popup("Seed"), ev);
    expect(seed.getAttribute("aria-expanded")).toBe("true");
  });

  it("Seed, Fit and Upscale change from their popups; the chip shows the value", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    const seed = popup("Seed");
    fireEvent.change(within(seed).getByRole("spinbutton", { name: "Seed", hidden: true }), {
      target: { value: "42" },
    });
    fireEvent.click(
      within(within(seed).getByRole("group", { name: "Seeds", hidden: true })).getByRole("button", {
        name: "2",
        hidden: true,
      }),
    );
    expect(within(dlg).getByRole("button", { name: "Seed 42 · 2" })).toBeTruthy();
    // Random clears the seed
    fireEvent.click(within(seed).getByRole("button", { name: "Random", hidden: true }));
    expect(within(dlg).getByRole("button", { name: "Seed Random · 2" })).toBeTruthy();
    // Fit: the tiles, Board first
    fireEvent.click(within(popup("Fit")).getByRole("radio", { name: "Fill", hidden: true }));
    const shot = () => doc().blocks.find((b) => b.name.startsWith("Shot 1"))!;
    await waitFor(() => expect(shot().fit).toBe("crop"));
    expect(within(dlg).getByRole("button", { name: "Fit Fill" })).toBeTruthy();
    // Upscale: Draft, then upscale's three
    fireEvent.click(within(popup("Upscale")).getByRole("button", { name: "On", hidden: true }));
    await waitFor(() => expect(shot().draft).toBeTruthy());
    expect(within(dlg).getByRole("button", { name: "Upscale On" })).toBeTruthy();
  });

  it("Takes · History · Notes on the right; Pin on the picked take", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    const view = within(dlg).getByRole("group", { name: "Show" });
    expect(
      within(view)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-pressed")),
    ).toEqual(["true", "false", "false"]);
    expect(within(dlg).getByRole("list", { name: "Takes" })).toBeTruthy();
    fireEvent.click(within(view).getByRole("button", { name: /^History/ }));
    expect(within(dlg).queryByRole("list", { name: "Takes" })).toBeNull();
    expect(within(dlg).getAllByRole("group", { name: /^Run \d/ }).length).toBeGreaterThan(0);
    fireEvent.click(within(view).getByRole("button", { name: "Notes" }));
    expect(within(dlg).getByRole("textbox", { name: "Notes" }).className).toContain("grow");
  });

  it("a voice: Voice, Seed, Time, Level and Fades chips; Fades sets the block's fade in", async () => {
    const dlg = await open(/Voice block Line 1/, /^Voice · Line 1/);
    expect(chips(dlg)).toEqual(["Voice", "Seed", "Time", "Level", "Fades"]);
    expect(within(dlg).getByRole("textbox", { name: "Line" }).className).toContain("grow");
    const fades = popup("Fades");
    const fin = within(fades).getByRole("spinbutton", { name: "Fade in, s", hidden: true });
    fireEvent.change(fin, { target: { value: "0.5" } });
    fireEvent.blur(fin);
    await waitFor(() => expect(doc().blocks.find((b) => b.name === "Line 1")!.fade_in).toBe(0.5));
    expect(within(dlg).getByRole("button", { name: "Fades 0.5 · 0 s" })).toBeTruthy();
  });

  it("no scroll at 1440 × 900: a fixed height, the panes and the foot keep inside it", () => {
    // jsdom has no layout: the classes and the rules that hold the height
    const css = readFileSync("components/magic/magic.css", "utf8");
    const rule = (sel: string) =>
      css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
    expect(rule(".bdlg .pane")).toMatch(/overflow: hidden/);
    expect(rule(".bdlg .pane")).toMatch(/min-height: 0/);
    expect(rule(".bdlg .bb")).toMatch(/flex: 0 0 auto/);
    const src = readFileSync("components/magic/block-dialog.tsx", "utf8");
    // 820 tall on a 900 window (BlockDialog frame 1), a column of top bar, body (min-h-0, grows) and foot
    expect(src).toContain("md:h-[min(92vh,820px)] open:flex open:flex-col");
    expect(src).toContain("grid min-h-0 grow");
    // the stage gives way first on a short window
    expect(src).toContain("max-h-[min(430px,46vh)]");
  });
});
