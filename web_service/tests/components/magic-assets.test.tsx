// @vitest-environment jsdom
// Magic's assets and storyboard on the sample board (MagicBoard frames 6 and 7; plan 39 phase E), in a mock of studio
// (./magic-api.ts): + Asset makes one with a free handle and Make views fills its sheet; a frame opened with its
// style, framing and Generate from board, which makes the shot under it and runs it; the rough cut plays the frames
// with their lines; the @ menu in a prompt.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { finishRuns, reset, seedSample, studio } from "./magic-api";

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

/** the page on the sample board, loaded */
async function board() {
  seedSample();
  render(<MagicBoard />);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {}); // the kinds and the plan
}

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

describe("assets", () => {
  it("+ Asset makes one with a free handle; Make views puts the views on its sheet (frame 6)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "+ Asset" }));
    let dlg = screen.getByRole("dialog", { name: /New asset/ });
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Name" }), {
      target: { value: "Mara" },
    });
    expect((within(dlg).getByRole("textbox", { name: /^Handle/ }) as HTMLInputElement).value).toBe(
      "@mara-2",
    );
    fireEvent.click(within(dlg).getByRole("button", { name: "Make asset" }));
    dlg = screen.getByRole("dialog", { name: /Character · @mara-2/ });
    expect(within(dlg).getByText(/Not used yet/)).toBeTruthy();
    // the kind's views, the missing ones on; Back off, "Smiling" added
    const pick = within(dlg).getByRole("group", { name: "Views to make" });
    fireEvent.click(within(pick).getByRole("button", { name: "Back" }));
    const add = within(dlg).getByRole("textbox", { name: "Add a view" });
    fireEvent.change(add, { target: { value: "Smiling" } });
    fireEvent.keyDown(add, { key: "Enter" });
    expect(within(pick).getByRole("button", { name: "Smiling" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    // what it makes (API 1.98): studio's size, changed in the setup and kept for the board
    const line = within(dlg).getByRole("button", { name: /^768 × 1024/ });
    fireEvent.click(line);
    const w = within(dlg).getByRole("spinbutton", { name: "Width" });
    fireEvent.change(w, { target: { value: "640" } });
    fireEvent.blur(w);
    expect(within(dlg).getByRole("button", { name: /^640 × 1024/ })).toBeTruthy();
    // No reference (API 1.125): greyed while the sheet is empty
    const noRef = within(dlg).getByRole("switch", { name: "No reference" }) as HTMLButtonElement;
    expect(noRef.disabled).toBe(true);
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make 4/ }));
    // studio makes them (the size picked goes with them), then they are on the sheet
    const views = within(dlg).getByRole("list", { name: "Views" });
    await waitFor(() => expect(within(views).getAllByText(/· making/)).toHaveLength(4));
    expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
      views: ["Front", "Side", "Full figure", "Smiling"],
      width: 640,
    });
    finishRuns();
    await waitFor(() =>
      expect(
        within(views)
          .getAllByRole("listitem")
          .map((x) => x.getAttribute("aria-label")),
      ).toEqual(["Front", "Side", "Full figure", "Smiling"]),
    );
    // with a sheet, No reference sends reference false (a fresh look; the sheet stays)
    expect(noRef.disabled).toBe(false);
    fireEvent.click(noRef);
    expect(noRef.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make 1/ }));
    await waitFor(() =>
      expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).toMatchObject({
        views: ["Back"],
        reference: false,
      }),
    );
    // the Assets row has it, and Import is the studio's
    expect(screen.getByRole("button", { name: "Asset @mara-2, Character" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("an asset opened shows where it is used, lit on a small board", async () => {
    await board();
    fireEvent.doubleClick(screen.getByRole("button", { name: "Asset @mara, Character" }));
    const dlg = screen.getByRole("dialog", { name: /Character · @mara/ });
    expect(within(dlg).getByRole("heading", { name: /Used in · 7/ })).toBeTruthy();
    expect(within(dlg).getByRole("img", { name: "Where it is used, on the board" })).toBeTruthy();
    expect(within(dlg).getByText(/asset → frame → first frame chain/)).toBeTruthy();
  });
});

describe("the storyboard", () => {
  it("a frame opened: style, framing; Generate from board makes the shot under it and runs it (frame 7)", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 3/ }), {
      key: "Enter",
    });
    const dlg = screen.getByRole("dialog", { name: /Board · Frame 3/ });
    fireEvent.click(within(dlg).getByRole("button", { name: "Rough" }));
    fireEvent.click(
      within(within(dlg).getByRole("group", { name: "Framing" })).getByRole("button", {
        name: "Close",
      }),
    );
    fireEvent.click(within(dlg).getByRole("button", { name: "Generate from board" }));
    // the frame's changes and the new shot, made from it, running
    const shot = screen.getByRole("button", { name: /Video block Shot 4/ });
    expect(await within(shot).findByText(/%/)).toBeTruthy();
    expect(within(dlg).getByText("was made from this frame")).toBeTruthy();
  });

  it("the rough cut plays the frames in order with their lines", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 1/ }), {
      key: "Enter",
    });
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /Board · Frame 1/ })).getByRole("button", {
        name: "Rough cut",
      }),
    );
    const cut = screen.getByRole("dialog", { name: /Rough cut/ });
    expect(within(cut).getByText("Every night, the same bus.")).toBeTruthy();
    expect(within(cut).getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(within(cut).getByRole("button", { name: "Next frame" }));
    expect(within(cut).getByText(/2 of 3/)).toBeTruthy();
  });

  it("@ in a prompt offers the board's assets; a pick writes the handle and joins the refs", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 3/ }), {
      key: "Enter",
    });
    const dlg = screen.getByRole("dialog", { name: /Board · Frame 3/ });
    const box = within(dlg).getByRole("textbox", { name: "What happens" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "then @um", selectionStart: 8 } });
    box.setSelectionRange(8, 8);
    fireEvent.select(box);
    fireEvent.click(within(dlg).getByRole("option", { name: /@red-umbrella/ }));
    expect(box.value).toBe("then @red-umbrella ");
    expect(within(dlg).getByText("@red-umbrella", { selector: ".rc.big" })).toBeTruthy();
  });
});

describe("the board's Stop runs", () => {
  it("says Stopping, then Stopped once none of them is going (it stayed on for good)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: /^Stop runs/ }));
    // a small confirm on its own button, not a bar that pushes the board
    const ask = document.querySelector<HTMLElement>('[aria-label="Stop runs?"]')!;
    expect(ask.textContent).toMatch(/^Stop \d/);
    fireEvent.click(within(ask).getByText("Stop runs", { selector: "button" }));
    await waitFor(() =>
      expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain("Stopped 1 run"),
    );
  });
});
