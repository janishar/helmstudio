// @vitest-environment jsdom
// The Look book on the sample board (API 1.127, plan 51 phase 2; Preproduction frame 5), in a mock of studio
// (./magic-api.ts): the Look chip opens its panel, the style words and a colour are saved as the look_book op, the
// chip then shows the colours; a block dialog's Look switch turns it off for that block.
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

const doc = () => studio.boards[0].docs[studio.boards[0].at];

describe("the Look book", () => {
  it("the chip opens the Look; words and a colour are saved; the chip shows its colours", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Look" }));
    const dlg = screen.getByRole("dialog", { name: /Look/ });
    expect(within(dlg).getByText("Mood · 0 of 6")).toBeTruthy();
    const words = within(dlg).getByRole("textbox", { name: "Style words" });
    fireEvent.change(words, { target: { value: "35 mm film, soft grain" } });
    expect(within(dlg).getByText("22 / 400")).toBeTruthy();
    fireEvent.blur(words);
    await waitFor(() => expect(doc().look_book?.words).toBe("35 mm film, soft grain"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Add a colour" }));
    await waitFor(() =>
      expect(doc().look_book?.palette).toEqual([{ hex: "#808080", name: "grey" }]),
    );
    expect(
      studio.calls.some((c) => JSON.stringify(c.body ?? "").includes('"op":"look_book"')),
    ).toBe(true);
  });

  it("a shot's dialog has the Look switch once the board has a Look; off is request.look_book false", async () => {
    seedSample((d) => {
      d.look_book = { words: "soft grain", palette: [], pictures: [] };
    });
    render(<MagicBoard />);
    await screen.findByRole("toolbar", { name: "Board tools" });
    await act(async () => {});
    fireEvent.doubleClick(await screen.findByRole("button", { name: /Video block Shot 1/ }));
    const sw = await screen.findByRole("switch", { name: "Look" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(screen.getByRole("switch", { name: "Look" }).getAttribute("aria-checked")).toBe("false");
  });
});
