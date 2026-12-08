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
  it("the chip opens the Look page (MD6); words and a colour are saved; a colour's right-click removes it", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Look" }));
    const dlg = screen.getByRole("region", { name: "Look stage" });
    expect(within(dlg).getByRole("region", { name: "Mood" })).toBeTruthy();
    const words = within(dlg).getByRole("textbox", { name: "Style words" });
    fireEvent.change(words, { target: { value: "35 mm film, soft grain" } });
    // the Style box opens full screen like the asset Note
    expect(within(dlg).getByRole("button", { name: "Expand" })).toBeTruthy();
    fireEvent.blur(words);
    await waitFor(() => expect(doc().look_book?.words).toBe("35 mm film, soft grain"));
    fireEvent.click(within(dlg).getByRole("button", { name: "Add a colour" }));
    await waitFor(() =>
      expect(doc().look_book?.palette).toEqual([{ hex: "#808080", name: "grey" }]),
    );
    expect(
      studio.calls.some((c) => JSON.stringify(c.body ?? "").includes('"op":"look_book"')),
    ).toBe(true);
    fireEvent.contextMenu(await within(dlg).findByLabelText("grey"), {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    const remove = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((b) =>
      b.textContent?.startsWith("Remove"),
    )!;
    fireEvent.click(remove);
    await waitFor(() => expect(doc().look_book?.palette).toEqual([]));
  });

  it("a shot's Look switch: Board, Off (request.look_book false), Own (a copy of the board's, Edit opens its panel)", async () => {
    seedSample((d) => {
      d.look_book = { words: "soft grain", palette: [], pictures: [] };
    });
    render(<MagicBoard />);
    await screen.findByRole("toolbar", { name: "Board tools" });
    await act(async () => {});
    fireEvent.doubleClick(await screen.findByRole("button", { name: /Video block Shot 1/ }));
    // plan 53: the Look chip on the dialog's foot; its popup holds the switch (a popover: hidden in jsdom)
    // a default value is left off the chip (MD9)
    const shotDlg = await screen.findByRole("dialog", { name: /Shot 1/ });
    const chip = within(shotDlg).getByRole("button", { name: /^Look$/ });
    expect(chip.getAttribute("aria-haspopup")).toBe("dialog");
    const sw = () => screen.getByRole("group", { name: "Look", hidden: true });
    const pressed = () =>
      within(sw())
        .getAllByRole("button", { hidden: true })
        .filter((b) => b.getAttribute("aria-pressed") === "true")
        .map((b) => b.textContent);
    expect(pressed()).toEqual(["Board"]);
    fireEvent.click(within(sw()).getByRole("button", { name: "Off", hidden: true }));
    expect(pressed()).toEqual(["Off"]);
    expect(screen.getByRole("button", { name: "Look Off" })).toBeTruthy();
    fireEvent.click(within(sw()).getByRole("button", { name: "Own", hidden: true }));
    expect(pressed()).toEqual(["Own"]);
    fireEvent.click(screen.getByRole("button", { name: "Edit", hidden: true }));
    const shot = () => doc().blocks.find((b) => b.kind === "video" && b.name.startsWith("Shot 1"))!;
    await waitFor(() =>
      expect(shot().request.look_book).toEqual({ words: "soft grain", palette: [], pictures: [] }),
    );
    const dlg = await screen.findByRole("dialog", { name: /Shot 1 · own look/ });
    expect(within(dlg).getByRole("button", { name: "Copy board's" })).toBeTruthy();
    const words = within(dlg).getByRole("textbox", { name: "Style words" });
    fireEvent.change(words, { target: { value: "dream haze" } });
    fireEvent.blur(words);
    await waitFor(() =>
      expect((shot().request.look_book as { words: string }).words).toBe("dream haze"),
    );
    expect(doc().look_book?.words).toBe("soft grain"); // the board's is kept
  });
});
