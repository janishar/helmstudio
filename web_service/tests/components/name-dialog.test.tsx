// @vitest-environment jsdom
// The in-app name dialog (it replaces window.prompt, which Electron lacks): Enter saves, Escape cancels, the text is
// selected on open, empty or unchanged resolves null; and Magic's board rename goes through it to board.rename.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { askName } from "@/components/name-dialog";
import { BoardSwitcher } from "@/components/magic/boards";
import type { Board } from "@/components/magic/use-board";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  HTMLElement.prototype.hidePopover ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  document.body.innerHTML = "";
});

const field = async () =>
  (await screen.findByRole("textbox", { name: "Board name" })) as HTMLInputElement;
const ask = (value = "Fox") => {
  let p!: Promise<string | null>;
  act(() => {
    p = askName("Board name", value, { max: 10 });
  });
  return p;
};

describe("askName", () => {
  it("selects the text on open; Enter saves the trimmed name", async () => {
    const p = ask();
    const f = await field();
    expect(f.selectionStart).toBe(0);
    expect(f.selectionEnd).toBe(3);
    expect(f.maxLength).toBe(10);
    fireEvent.change(f, { target: { value: "  Owl " } });
    fireEvent.submit(f.form!);
    expect(await p).toBe("Owl");
  });
  it("Escape cancels", async () => {
    const p = ask();
    const d = (await field()).closest("dialog")!;
    fireEvent(d, new Event("close"));
    expect(await p).toBeNull();
  });
  it("empty or unchanged does nothing", async () => {
    let p = ask();
    let f = await field();
    fireEvent.change(f, { target: { value: " " } });
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
    fireEvent.submit(f.form!);
    expect(await p).toBeNull();
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    p = ask("Fox");
    f = await field();
    fireEvent.submit(f.form!);
    expect(await p).toBeNull();
  });
});

describe("Magic board rename", () => {
  it("the board menu's Rename asks for the name and calls board.rename", async () => {
    const board = {
      id: "b0",
      name: "Board 0",
      boards: [{ id: "b0", name: "Board 0", lanes: 2 }],
      switchTo: vi.fn(),
      rename: vi.fn(),
      remove: vi.fn(),
      newBoard: vi.fn(),
      sampleBoard: vi.fn(),
    } as unknown as Board;
    render(<BoardSwitcher board={board} />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Board 0" }), {
      button: 2,
      clientX: 5,
      clientY: 5,
    });
    fireEvent.click(await screen.findByText("Rename"));
    const f = await field();
    fireEvent.change(f, { target: { value: "Fox den" } });
    fireEvent.submit(f.form!);
    await waitFor(() => expect(board.rename).toHaveBeenCalledWith("Fox den", "b0"));
  });
});
