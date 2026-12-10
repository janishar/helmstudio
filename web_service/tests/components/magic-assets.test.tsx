// @vitest-environment jsdom
// Magic's assets and storyboard on the sample board (MagicBoard frames 6 and 7; plan 39 phase E), in a mock of studio
// (./magic-api.ts): + Asset makes one with a free handle and Make sheet fills its sheet; a frame opened with its
// panels, look, Draw and Generate from board, which makes the shot under it and runs it (API 1.127); the Animatic
// plays the panels; the @ menu in a prompt.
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
  localStorage.setItem("magic-assets-folded", "0"); // the Assets row open (plan 62 S1 folds it)
  reset();
});
afterEach(() => {
  act(closeMenu);
  cleanup();
});

describe("assets", () => {
  it("+ Asset makes one with a free handle; Make sheet puts its sheet first, Add a view after (Preproduction frame 2)", async () => {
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
    expect(within(dlg).getByText("Not used yet")).toBeTruthy();
    // Make sheet (API 1.127): the sheet's 2K size, changed in the setup and kept for the board
    expect(within(dlg).getByText("No sheet")).toBeTruthy();
    // MD4: the size chip's popup (a popover: hidden in jsdom)
    within(dlg).getByRole("button", { name: /^2048 × 2048/ });
    const w = within(dlg).getByRole("spinbutton", { name: "Width", hidden: true });
    fireEvent.change(w, { target: { value: "1536" } });
    fireEvent.blur(w);
    expect(within(dlg).getByRole("button", { name: /^1536 × 2048/ })).toBeTruthy();
    // Reference (API 1.125; MD3 says it on): greyed while the sheet is empty; a character has no Detail
    const noRef = within(dlg).getByRole("switch", { name: "Reference" }) as HTMLButtonElement;
    expect(noRef.disabled).toBe(true);
    expect(within(dlg).queryByRole("textbox", { name: "Detail" })).toBeNull();
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make sheet/ }));
    const views = within(dlg).getByRole("list", { name: "Views" });
    await waitFor(() => expect(within(views).getAllByText("Turnaround")).toHaveLength(1));
    expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
      views: [],
      width: 1536,
    });
    // Add a view (the Views tab, MD3): a named single view, at studio's size
    fireEvent.click(within(dlg).getByRole("tab", { name: "Views" }));
    const add = within(dlg).getByRole("textbox", { name: "Add a view" });
    fireEvent.change(add, { target: { value: "Front" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).toEqual(
        expect.objectContaining({ views: ["Front"] }),
      ),
    );
    expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).not.toHaveProperty(
      "width",
    );
    finishRuns();
    // the sheet first, big; the view after it
    await waitFor(() =>
      expect(
        within(views)
          .getAllByRole("listitem")
          .map((x) => x.getAttribute("aria-label")),
      ).toEqual(["Turnaround", "Front"]),
    );
    expect(within(dlg).getByRole("button", { name: "Turnaround full screen" })).toBeTruthy();
    // and a corner icon, like the Note's expand (owner, 2026-12-01)
    expect(within(dlg).getByRole("button", { name: "Full screen" })).toBeTruthy();
    // a sheet's menu: make again, never renamed or a frame
    fireEvent.contextMenu(within(views).getAllByRole("listitem")[0], {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    const rows = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].map(
      (b) => b.textContent,
    );
    expect(rows.some((t) => t?.startsWith("Make again"))).toBe(true);
    expect(rows.some((t) => /Rename|first frame/.test(t ?? ""))).toBe(false);
    act(closeMenu);
    // with a sheet, Reference off sends reference false (a fresh look; the sheet stays); Make sheet reads Redraw
    fireEvent.click(within(dlg).getByRole("tab", { name: "Sheet" }));
    const ref = within(dlg).getByRole("switch", { name: "Reference" }) as HTMLButtonElement;
    expect(ref.disabled).toBe(false);
    expect(ref.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(ref);
    expect(ref.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(within(dlg).getByRole("button", { name: /^Redraw sheet/ }));
    await waitFor(() =>
      expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).toMatchObject({
        views: [],
        reference: false,
      }),
    );
    // the Assets row has it, and Import is the studio's
    expect(screen.getByRole("button", { name: "Asset @mara-2, Character" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Import" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it("a Freeform asset: a prompt and a size make its first picture; Add picture names and prompts more; no sheet or voice; its menus (Preproduction frames 10-12)", async () => {
    await board();
    fireEvent.click(screen.getByRole("button", { name: "+ Asset" }));
    let dlg = screen.getByRole("dialog", { name: /New asset/ });
    fireEvent.click(within(dlg).getByRole("button", { name: "Freeform" }));
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Name" }), {
      target: { value: "Ship" },
    });
    // a prompt is needed; the size is 2K in the board's shape
    expect(
      (within(dlg).getByRole("button", { name: /^Make asset/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Prompt" }), {
      target: { value: "A long silver airship" },
    });
    expect(within(dlg).getByRole("button", { name: /^2048 × 1152/ })).toBeTruthy();
    fireEvent.click(within(dlg).getByRole("button", { name: /^Make asset/ }));
    dlg = screen.getByRole("dialog", { name: /Freeform · @ship/ });
    await waitFor(() =>
      expect(studio.calls.find((c) => c.path.endsWith("/views"))?.body).toMatchObject({
        views: [],
        prompts: ["A long silver airship"],
        width: 2048,
        height: 1152,
      }),
    );
    expect(
      studio.calls.some(
        (c) =>
          JSON.stringify(c.body ?? "").includes('"kind":"freeform"') &&
          JSON.stringify(c.body).includes('"note":"A long silver airship"'),
      ),
    ).toBe(true);
    // no sheet, detail, voice or note
    for (const n of [/^Make sheet/, "Add a view"])
      expect(within(dlg).queryByRole("button", { name: n })).toBeNull();
    expect(within(dlg).queryByRole("textbox", { name: "Detail" })).toBeNull();
    expect(within(dlg).queryByRole("heading", { name: "Voice" })).toBeNull();
    expect(within(dlg).queryByRole("textbox", { name: "Note" })).toBeNull();
    finishRuns();
    const pics = within(dlg).getByRole("list", { name: "Pictures" });
    await waitFor(() => expect(within(pics).getByRole("listitem", { name: "Main" })).toBeTruthy());
    // Add picture: its name and its own prompt, at the size picked
    const add = () => within(dlg).getByRole("button", { name: /^Add( ≈|$)/ }) as HTMLButtonElement;
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Name" }), {
      target: { value: "Reverse" },
    });
    expect(add().disabled).toBe(true);
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Prompt" }), {
      target: { value: "Seen from behind" },
    });
    fireEvent.click(add());
    await waitFor(() =>
      expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).toMatchObject({
        views: ["Reverse"],
        prompts: ["Seen from behind"],
        width: 2048,
        height: 1152,
      }),
    );
    finishRuns();
    await within(pics).findByRole("listitem", { name: "Reverse" });
    // a picture's menu: Make again, Rename picture, Take off
    fireEvent.contextMenu(within(pics).getByRole("listitem", { name: "Reverse" }), {
      button: 2,
      clientX: 40,
      clientY: 40,
    });
    let rows = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].map(
      (b) => b.textContent ?? "",
    );
    for (const r of ["Make again", "Rename picture", "Make it the first", "Take off"])
      expect(rows.some((t) => t.startsWith(r))).toBe(true);
    expect(rows.some((t) => t.startsWith("Take off the sheet"))).toBe(false);
    act(closeMenu);
    // the Assets row: the Freeform badge, its pictures; its menu: Add picture, Import a picture, no Voice
    const row = screen.getByRole("button", { name: "Asset @ship, Freeform" });
    expect(row.querySelector(".kb.k-free")).toBeTruthy();
    expect(within(row).getByText("2 pictures")).toBeTruthy();
    fireEvent.contextMenu(row, { button: 2, clientX: 40, clientY: 40 });
    rows = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].map(
      (b) => b.textContent ?? "",
    );
    expect(rows.some((t) => t.startsWith("Add picture"))).toBe(true);
    expect(rows.some((t) => t.startsWith("Import a picture"))).toBe(true);
    expect(rows.some((t) => /^Voice|^Make sheet/.test(t))).toBe(false);
  });

  it("a sheet made elsewhere (the Assistant, helm mcp) shows its own settings; Redraw sheet reuses them (API 1.163)", async () => {
    const { FAKE_KINDS } = await import("@/lib/magic-standard");
    const { remember } = await import("@/lib/take-cache");
    const image = FAKE_KINDS.kinds.find((k) => k.kind === "image")!;
    studio.kinds = {
      ...FAKE_KINDS,
      kinds: FAKE_KINDS.kinds.map((k) =>
        k === image
          ? {
              ...k,
              models: [
                ...k.models,
                { ...k.models[0], workflow_id: "h3-image", name: "H3", family: "h3" },
              ],
            }
          : k,
      ),
    };
    remember([
      {
        id: "umb-sheet",
        kind: "image",
        width: 1024,
        height: 1536,
        made_with: { workflow_id: "h3-image", inputs: { "model.variant": "base" } },
      } as never,
    ]);
    const box = (name: string, x: number) => ({
      name,
      tags: [],
      pose: name,
      x,
      y: 0,
      w: 0.5,
      h: 1,
    });
    seedSample();
    studio.boards[0].docs[0].assets = studio.boards[0].docs[0].assets.map((a) =>
      a.id === "umbrella"
        ? {
            ...a,
            sheet: ["umb-sheet", ...a.sheet],
            views: { "umb-sheet": "Prop sheet" },
            specs: {
              "umb-sheet": {
                layout: "prop",
                boxes: [box("Front", 0), box("Clasp", 0.5)],
                detail: "the brass clasp",
              },
            },
          }
        : a,
    );
    render(<MagicBoard />);
    await screen.findByRole("toolbar", { name: "Board tools" });
    await act(async () => {});
    fireEvent.doubleClick(screen.getByRole("button", { name: "Asset @red-umbrella, Prop" }));
    const dlg = screen.getByRole("dialog", { name: /Prop · @red-umbrella/ });
    expect(
      (within(dlg).getByRole("combobox", { name: "Sheet model" }) as HTMLSelectElement).value,
    ).toBe("h3-image");
    expect(within(dlg).getByRole("button", { name: /^1024 × 1536/ })).toBeTruthy();
    expect((within(dlg).getByRole("textbox", { name: "Detail" }) as HTMLInputElement).value).toBe(
      "the brass clasp",
    );
    fireEvent.click(within(dlg).getByRole("button", { name: /^Redraw sheet/ }));
    await waitFor(() =>
      expect(studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body).toMatchObject({
        views: [],
        model: "h3-image",
        width: 1024,
        height: 1536,
        detail: "the brass clasp",
        spec: { layout: "prop", boxes: [{ name: "Front" }, { name: "Clasp" }] },
      }),
    );
    const sent = studio.calls.filter((c) => c.path.endsWith("/views")).at(-1)?.body as {
      spec: Record<string, unknown>;
    };
    expect(sent.spec).not.toHaveProperty("detail");
  });

  it("an asset opened shows where it is used, lit on a small board", async () => {
    await board();
    fireEvent.doubleClick(screen.getByRole("button", { name: "Asset @mara, Character" }));
    const dlg = screen.getByRole("dialog", { name: /Character · @mara/ });
    // MD5: "Used in 7 ▾" in the title line; its popup the chips and the board small (hidden in jsdom)
    expect(within(dlg).getByRole("button", { name: /^Used in 7/ })).toBeTruthy();
    expect(within(dlg).getByRole("heading", { name: /Used in 7/, hidden: true })).toBeTruthy();
    // only the lanes it is used in; no chain line (owner, 2026-12-01)
    const bars = within(dlg).getByRole("img", {
      name: "Where it is used, on the board",
      hidden: true,
    });
    for (const row of bars.children) expect(row.querySelector('[style*="var(--a1)"]')).toBeTruthy();
    expect(within(dlg).queryByText(/first frame chain/)).toBeNull();
  });
});

describe("the storyboard", () => {
  it("a frame opened: its panels and look; Draw makes the panels with no take in the look; a panel's words; Generate from board makes the shot under it and runs it", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 3/ }), {
      key: "Enter",
    });
    const dlg = screen.getByRole("dialog", { name: /Frame · Frame 3/ });
    expect(
      within(within(dlg).getByRole("list", { name: "Panel list" })).getAllByRole("listitem"),
    ).toHaveLength(6);
    // Sketch (the Look chip's popup): no panel has a Sketch take yet, Draw makes all six in it
    const look = (name: string) =>
      fireEvent.click(
        within(within(dlg).getByRole("group", { name: "Look", hidden: true })).getByRole("button", {
          name,
          hidden: true,
        }),
      );
    look("Sketch");
    fireEvent.click(within(dlg).getByRole("button", { name: /^Draw 6/ }));
    await waitFor(() =>
      expect(
        studio.calls.some(
          (c) => c.path.endsWith("/run") && JSON.stringify(c.body).includes('"look":"sketch"'),
        ),
      ).toBe(true),
    );
    // a panel's fields: Line and Camera behind their chips
    fireEvent.click(within(dlg).getAllByRole("listitem")[2]);
    const panel = within(dlg).getByRole("group", { name: "Panel 3" });
    fireEvent.change(within(panel).getByRole("textbox", { name: "Action" }), {
      target: { value: "She looks up" },
    });
    fireEvent.click(within(panel).getByRole("button", { name: "Line" }));
    fireEvent.change(within(panel).getByRole("textbox", { name: "Line" }), {
      target: { value: "Mara: Not again." },
    });
    look("Film");
    // its ⋯ (MD7): Generate from board, with the dialog's changes first
    fireEvent.click(within(dlg).getByRole("button", { name: "More" }));
    fireEvent.click(
      [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((b) =>
        b.textContent?.startsWith("Generate from board"),
      )!,
    );
    // the frame's changes and the new shot, made from it, running
    const shot = screen.getByRole("button", { name: /Video block Shot 4/ });
    expect(await within(shot).findByText(/%/)).toBeTruthy();
    const edit = studio.calls.filter((c) => c.path.endsWith("/edits")).at(-1);
    expect(JSON.stringify(edit?.body)).toContain("Mara: Not again.");
  });

  it("the Animatic plays the panels in time; the arrows step a panel", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 1/ }), {
      key: "Enter",
    });
    // its ⋯ (MD7): Animatic closes the dialog and plays in the player dock
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /Frame · Frame 1/ })).getByRole("button", {
        name: "More",
      }),
    );
    fireEvent.click(
      [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((b) =>
        b.textContent?.startsWith("Animatic"),
      )!,
    );
    // MD8: in the player dock while the side panel is open
    const cut = screen.getByRole("group", { name: "Animatic" });
    expect(within(cut).getAllByRole("listitem")).toHaveLength(18);
    expect(screen.getByText(/^panel 1 · /)).toBeTruthy();
    fireEvent.keyDown(cut, { key: "ArrowRight" });
    expect(await screen.findByText(/^panel 2 · /)).toBeTruthy();
    // Space on a button is the button's own (not prevented: the browser clicks it)
    expect(
      fireEvent.keyDown(within(cut).getByRole("button", { name: "Close" }), { key: " " }),
    ).toBe(true);
    fireEvent.click(within(cut).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("group", { name: "Animatic" })).toBeNull();
  });

  it("@ in a prompt offers the board's assets; a pick writes the handle and joins the refs", async () => {
    await board();
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 3/ }), {
      key: "Enter",
    });
    const dlg = screen.getByRole("dialog", { name: /Frame · Frame 3/ });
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
    fireEvent.click(
      within(screen.getByRole("toolbar", { name: "Board tools" })).getByRole("button", {
        name: "Stop",
      }),
    );
    // a small confirm on its own button, not a bar that pushes the board
    const ask = document.querySelector<HTMLElement>('[aria-label="Stop runs?"]')!;
    expect(ask.textContent).toMatch(/^Stop \d/);
    fireEvent.click(within(ask).getByText("Stop", { selector: "button" }));
    await waitFor(() =>
      expect(screen.getAllByRole("status").map((s) => s.textContent)).toContain("Stopped 1 run"),
    );
  });
});
