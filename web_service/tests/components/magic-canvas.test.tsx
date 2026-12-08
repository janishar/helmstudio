// @vitest-environment jsdom
// The canvas (docs/mock/MagicCanvas.dc.html, plan 43, API 1.112) on the sample board in a mock of studio
// (./magic-api.ts): the size chip opens Canvas, a preset with a new fps is one edit with its toast and Undo, the
// memory warning from the dry run, Custom snapping to 8, Fit greyed for the same shape, the made-at badge, the
// block's "Run again at" row and the fix list's neutral rows asking first above the limit.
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
vi.mock("@/lib/library", async (orig) => ({
  ...(await orig<typeof import("@/lib/library")>()),
  useVoices: () => [],
}));

const { MagicBoard } = await import("@/components/magic/board");
const { closeMenu } = await import("@/components/context-menu");

vi.mock("@/components/magic/magic.css", () => ({}));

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

/** a popover by its label (popovers are not shown in jsdom, so role queries skip them) */
const popOf = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
/** the page on the sample board, loaded */
async function board(ui = <MagicBoard />) {
  if (!studio.boards.length) seedSample();
  const r = render(ui);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {}); // the kinds and the plan
  return r;
}

const canvasCall = () =>
  studio.calls
    .filter((c) => c.path.endsWith("/edits") && !(c.body as { dry_run?: boolean }).dry_run)
    .map((c) => (c.body as { ops: { op: string }[] }).ops)
    .find((ops) => ops[0]?.op === "canvas");
const dialog = () => screen.getByRole("dialog", { name: "Canvas" });

describe("the canvas", () => {
  it("the chip opens Canvas; a preset and fps apply as one edit, with the toast's Undo (frames 1, 4)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Canvas 1280 × 720 · 24 fps" }));
    const dlg = dialog();
    expect(within(dlg).getByText("now 1280 × 720 · 24 fps")).toBeTruthy();
    const apply = within(dlg).getByRole("button", { name: "Apply" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true); // nothing changed yet
    const size = within(dlg).getByRole("combobox", { name: "Size" }) as HTMLSelectElement;
    const pick = [...size.options].find((o) => o.textContent === "9:16 · 1080 × 1920")!;
    fireEvent.change(size, { target: { value: pick.value } });
    fireEvent.click(within(dlg).getByRole("button", { name: "30" }));
    expect(
      within(dlg).getByRole("radio", { name: "Center crop" }).getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(within(dlg).getByRole("radio", { name: "Fit width" }));
    expect(within(dlg).getByText(/made at 1280 × 720: they're fitted, not re-run/)).toBeTruthy();
    // studio's dry run: big for the host, Apply still works
    await waitFor(() =>
      expect(
        within(dlg).getByText("Big for mac-studio: shots may run out of memory."),
      ).toBeTruthy(),
    );
    fireEvent.click(apply);
    await act(async () => {});
    expect(canvasCall()).toEqual([
      { op: "canvas", width: 1080, height: 1920, fps: 30, fit: "fit_width" },
    ]);
    expect(screen.getByRole("button", { name: "Canvas 1080 × 1920 · 30 fps" })).toBeTruthy();
    const toast = screen.getByText("Canvas · 1080 × 1920 · 30 fps").parentElement!;
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Canvas 1280 × 720 · 24 fps" })).toBeTruthy();
  });

  it("Draft, then upscale: the switch, the draft size and model go as the canvas op's draft (Upscale frame 4A)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Canvas 1280 × 720 · 24 fps" }));
    const dlg = dialog();
    fireEvent.click(within(dlg).getByRole("switch", { name: "Draft, then upscale" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "640×368" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "7B" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Apply" }));
    await act(async () => {});
    expect(canvasCall()).toEqual([{ op: "canvas", draft: { height: 360, model: "7b" } }]);
  });

  it("Custom snaps to 8 on leaving a side; an fps only greys the Fit (frames 1c, 1d)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Canvas 1280 × 720 · 24 fps" }));
    const dlg = dialog();
    const w = within(dlg).getByRole("textbox", { name: "Width" });
    fireEvent.change(w, { target: { value: "1990" } });
    fireEvent.blur(w);
    expect((w as HTMLInputElement).value).toBe("1992");
    expect(within(dlg).getByText("Steps of 8: 1990 became 1992.")).toBeTruthy();
    expect((within(dlg).getByRole("combobox", { name: "Size" }) as HTMLSelectElement).value).toBe(
      "-1",
    );
    fireEvent.change(w, { target: { value: "1280" } });
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Frame rate" }), {
      target: { value: "25" },
    });
    expect(within(dlg).getByText("same shape")).toBeTruthy();
    expect(
      (within(dlg).getByRole("radio", { name: "Fit width" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(dlg).getByText(/made at 24 fps: they're retimed, not re-run/)).toBeTruthy();
  });

  it("a shot made at another canvas: its grey badge, Run again at, and the fix list's neutral row (frame 3)", async () => {
    const b = seedSample();
    b.madeAt = { s1: { width: 848, height: 480, fps: 24 } };
    studio.ask = true;
    await board();
    const shot = screen.getByRole("button", { name: /Video block Shot 1/ });
    expect(within(shot).getByText("848 × 480").className).toContain("mbg");
    fireEvent.contextMenu(shot, { button: 2, clientX: 10, clientY: 10 });
    expect(within(popOf("Shot 1 · bus stop")).getByText("Run again at 1280 × 720")).toBeTruthy();
    closeMenu();
    // not counted in the amber warning: Shot 3 (out of date) is the one block to fix
    expect(
      screen.getByRole("button", { name: "1 block to fix: 1 out of date · 1 at another size" }),
    ).toBeTruthy();
    const list = popOf("Blocks to fix");
    const row = within(list)
      .getAllByRole("listitem", { hidden: true })
      .find((r) => r.textContent?.includes("made at 848 × 480"))!;
    expect(row.textContent).toContain("Shot 1");
    fireEvent.click(within(list).getByText("Run again at the new size", { selector: "button" }));
    await act(async () => {});
    // above the limit it asks first
    const ask = popOf("Run again?");
    expect(ask.textContent).toContain("Run 1 shot again?");
    fireEvent.click(within(ask).getByText("Run 1", { selector: "button" }));
    await act(async () => {});
    const run = studio.calls.filter((c) => c.path.endsWith("/run")).at(-1)!;
    expect((run.body as { blocks: string[] }).blocks).toEqual(["s1"]);
  });

  it("only shots at another canvas: the fix icon is grey", async () => {
    const b = seedSample();
    b.madeAt = { s1: { width: 1280, height: 720, fps: 30 } };
    b.runs = b.runs.map((r) => ({ ...r, current: true }));
    await board();
    expect(
      within(screen.getByRole("button", { name: /Video block Shot 1/ })).getByText("30 fps"),
    ).toBeTruthy();
    const icon = screen.getByRole("button", { name: /^Blocks to fix: / });
    expect(icon.className).toContain("neu");
    expect(icon.textContent).toBe("1");
  });

  it("row 6's review: the toast's Undo takes back only the canvas edit; after another edit the toast goes", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "Canvas 1280 × 720 · 24 fps" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "30" }));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Apply" }));
    await act(async () => {});
    expect(screen.getByText("Canvas · 1280 × 720 · 30 fps")).toBeTruthy();
    // another edit lands after it: Duplicate a shot
    const shot = screen.getByRole("button", { name: /Video block Shot 1/ });
    fireEvent.contextMenu(shot, { button: 2, clientX: 10, clientY: 10 });
    fireEvent.click(screen.getByRole("menuitem", { name: /Duplicate/ }));
    await act(async () => {});
    expect(screen.queryByText("Canvas · 1280 × 720 · 30 fps")).toBeNull();
    expect(studio.calls.some((c) => c.path.endsWith("/undo"))).toBe(false);
  });

  it("row 13: a shot's Time › Slow or fast to fill and Fit › are one block edit each (ClipFit frames 4, 5)", async () => {
    await board();
    const shot = screen.getByRole("button", { name: /Video block Shot 1/ });
    fireEvent.contextMenu(shot, { button: 2, clientX: 10, clientY: 10 });
    expect(screen.queryByRole("menuitem", { name: /Slow · 0.5×/ })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Time/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Slow or fast to fill/ }));
    await act(async () => {});
    const ops = studio.calls
      .filter((c) => c.path.endsWith("/edits") && !(c.body as { dry_run?: boolean }).dry_run)
      .map((c) => (c.body as { ops: unknown[] }).ops);
    expect(ops).toContainEqual([{ op: "block", id: "s1", set: { speed: "fill" } }]);
  });

  it("row 6's review: the fake still under the playhead takes the canvas's shape", async () => {
    await board();
    const vid = screen.getByRole("img", { name: "Board preview" });
    expect(vid.style.backgroundImage).toBe("");
    const stage = vid.firstElementChild as HTMLElement;
    expect(stage.style.width).toContain("100cqw");
  });
});
