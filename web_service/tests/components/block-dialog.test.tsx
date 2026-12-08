// @vitest-environment jsdom
// The block dialog on one screen (plan 53, docs/mock/BlockDialog.dc.html; owner, 2026-12-01: "can we think of a non
// scrolling ui", then "Approve it"): the top bar's dropdowns, the prompt that fills the left column, Takes · History ·
// Notes, the foot's chips (each opens its popup, a native popover: Esc closes it before the dialog) and Run.
import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { reset, seedSample, studio } from "./magic-api";
import type { Doc } from "@/lib/magic";
import type { Act } from "@/components/magic/menus";
import { FAKE_KINDS } from "@/lib/magic-standard";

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
async function open(
  block: RegExp,
  dialog: RegExp,
  change?: (d: Doc) => void,
  after?: (w: ReturnType<typeof seedSample>) => void,
) {
  const w = seedSample((d) => {
    d.look_book = { words: "soft grain", palette: [], pictures: [] };
    change?.(d);
  });
  after?.(w);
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
  it("a shot: the model's chips first, the prompt grows, a chip per setting, Run with its estimate", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    // MD9: the model and Run on lead the foot (no dropdowns in the title line), ⋯ at its right
    expect(chips(dlg)[0]).toBe("Model");
    expect(within(dlg).queryByRole("combobox", { name: "Model" })).toBeNull();
    expect(within(dlg).getByRole("button", { name: "More" })).toBeTruthy();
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
    // a default value is left off the chip (MD9)
    const seed = within(dlg).getByRole("button", { name: /^Seed/ });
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
    expect(chips(dlg)).toEqual(["Model", "Voice", "Seed", "Time", "Level", "Fades"]);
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
    expect(src).toContain("max-h-[min(430px,44vh)]"); // 44: a row of takes stays whole at 900
  });
  it("Sound: on/off, level and Detach sound in its popup", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/, undefined, (w) => {
      Object.assign(w.takes["s1-t1"], { has_audio: true });
    });
    const shot = () => doc().blocks.find((b) => b.id === "s1")!;
    const pop = popup("Sound");
    fireEvent.click(within(pop).getByRole("switch", { name: "Sound on", hidden: true }));
    await waitFor(() => expect(shot().mute).toBe(true));
    expect(within(dlg).getByRole("button", { name: "Sound Off" })).toBeTruthy();
    expect(
      within(pop).getByRole("slider", { name: "Level in decibels", hidden: true }),
    ).toBeTruthy();
    fireEvent.click(within(pop).getByRole("button", { name: "Detach sound", hidden: true }));
    await waitFor(() =>
      expect(doc().blocks.some((b) => b.kind === "sound" && b.lane !== "sound")).toBe(true),
    );
  });

  it("a shot whose take has no sound: the Sound chip reads None, its popup No sound", async () => {
    const dlg = await open(/Video block Shot 1/, /^Video · Shot 1/);
    expect(within(dlg).getByRole("button", { name: "Sound None" })).toBeTruthy();
    expect(within(popup("Sound")).getByText("No sound")).toBeTruthy();
  });

  it("an off block: Off and Turn on in the top bar; an off lane: Turn on lane", async () => {
    const dlg = await open(/Video block Shot 2/, /^Video · Shot 2/, (d) => {
      d.blocks.find((b) => b.id === "s2")!.off = true;
    });
    fireEvent.click(within(dlg).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(doc().blocks.find((b) => b.id === "s2")!.off).toBeFalsy());
    cleanup();
    reset();
    const dlg2 = await open(/Voice block Line 1/, /^Voice · Line 1/, (d) => {
      d.lanes.find((l) => l.id === "lines")!.off = true;
    });
    fireEvent.click(within(dlg2).getByRole("button", { name: "Turn on lane" }));
    await waitFor(() => expect(doc().lanes.find((l) => l.id === "lines")!.off).toBeFalsy());
  });

  it("ties: one Tied N chip, its popup a row per tied block, Unlink only on the tied block itself", async () => {
    const dlg = await open(/Music block Soft rain theme/, /^Music · Soft rain theme/);
    expect([...dlg.querySelectorAll(".tie2")].map((x) => x.textContent)).toEqual(["Tied 3"]);
    const pop = popup("Tied");
    expect(within(pop).getByText(/Shot 2/)).toBeTruthy();
    fireEvent.click(within(pop).getAllByRole("button", { name: "Unlink", hidden: true })[0]);
    await waitFor(() => expect(doc().links.some((l) => l.block === "m1")).toBe(false));
    cleanup();
    reset();
    await open(/Video block Shot 1/, /^Video · Shot 1/);
    expect(
      within(popup("Tied")).queryByRole("button", { name: "Unlink", hidden: true }),
    ).toBeNull();
  });

  it("a dialogue: its lines take the Line box's place and fill the left pane", async () => {
    const dlg = await open(/Voice block Line 1/, /Line 1/, (d) => {
      const v = d.blocks.find((b) => b.id === "v1")!;
      v.request = { kind: "voice", turns: [{ speaker: "mara", text: "Hi." }] };
    });
    expect(within(dlg).queryByRole("textbox", { name: "Line" })).toBeNull();
    expect(within(dlg).getByDisplayValue("Hi.")).toBeTruthy();
  });

  it("references a run can't take: the reason replaces their count, in the error colour", async () => {
    const video = FAKE_KINDS.kinds.find((k) => k.kind === "video")!;
    const kindFields = video.fields;
    video.fields = [...kindFields, "refs"];
    video.models.push({
      workflow_id: "refs-model",
      name: "Refs",
      title: "Refs",
      fields: ["prompt", "refs", "length", "size", "seed"],
      greyed: {},
      seconds: 10,
      advanced: [],
      refs: {
        images: 9,
        videos: 3,
        audios: 3,
        total: 12,
        max_s: 15,
        mentions: { image: "<Picture {n}>", video: "<Video {n}>", audio: "<Audio {n}>" },
        audio_needs_picture: true,
        not_with: ["first", "last"],
      },
    });
    try {
      const dlg = await open(/Video block Shot 3/, /^Video · Shot 3/, undefined, (w) => {
        const s3 = w.docs[w.at].blocks.find((b) => b.id === "s3")!;
        s3.request = { ...s3.request, model: "refs-model", refs: [{ block: "v2", part: "take" }] };
      });
      const why = await within(dlg).findByText(/Line 2 has no take to use yet/);
      expect(why.className).toContain("bad");
      expect(
        within(dlg)
          .getByRole("button", { name: /^Run(?! on)/ })
          .getAttribute("title"),
      ).toMatch(/Line 2 has no take/);
    } finally {
      video.models.pop();
      video.fields = kindFields;
    }
  });

  it("closing saves the request, but not for a block deleted while open", async () => {
    const { BlockDialog } = await import("@/components/magic/block-dialog");
    const { sampleBoard } = await import("@/lib/magic-fixture");
    const { doc: d, takes } = sampleBoard();
    const b = d.blocks.find((x) => x.id === "s3")!;
    const actOf = (doc: Doc) =>
      ({ doc, takes, edit: vi.fn(() => true), run: vi.fn() }) as unknown as Act;
    for (const gone of [false, true]) {
      const a1 = actOf(d);
      const ui = render(
        <BlockDialog act={a1} block={b} kinds={FAKE_KINDS} runs={[]} onClose={() => undefined} />,
      );
      const dlg = await screen.findByRole("dialog");
      fireEvent.change(within(dlg).getByRole("textbox", { name: "Prompt" }), {
        target: { value: "a new prompt" },
      });
      // the dialog leaves: closed (the block still there), or the block deleted (undo, the Assistant, another tab)
      const a2 = actOf(gone ? { ...d, blocks: d.blocks.filter((x) => x.id !== b.id) } : d);
      ui.rerender(
        <BlockDialog
          act={a2}
          block={null}
          kinds={FAKE_KINDS}
          runs={[]}
          onClose={() => undefined}
        />,
      );
      await act(async () => {});
      expect(a1.edit).not.toHaveBeenCalled();
      if (gone) expect(a2.edit).not.toHaveBeenCalled();
      else
        expect(a2.edit).toHaveBeenCalledWith(
          expect.objectContaining({
            op: "block",
            id: "s3",
            set: { request: expect.objectContaining({ prompt: "a new prompt" }) },
          }),
        );
      cleanup();
    }
  });
});
