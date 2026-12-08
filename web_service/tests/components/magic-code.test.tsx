// @vitest-environment jsdom
// Code shots in Magic (plan 60 phase 2, API 1.138; docs/mock/MagicCodeShots.dc.html): which block is one, its request
// edited by the shared style form without writing what it didn't change, the brief line, the plan's code line, the
// step badges (frame 1), the dialog's Code mode (frames 2 and 3), the menus with their greyed reasons (frame 4), Add's
// Code under Video, and the Run card's code line (frame 5).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { reset, seedSample, studio } from "./magic-api";
import type { S } from "@/lib/api";
import type { Block, Doc, Takes } from "@/lib/magic";
import { FAKE_KINDS, type BlockRun, type Kinds } from "@/lib/magic-standard";
import { sizeWhy } from "@/lib/code";
import {
  briefLine,
  briefOf,
  codeOf,
  codeStepText,
  formOf,
  inputPicks,
  isCodeBlock,
  planCodeRows,
  withModel,
} from "@/lib/magic-code";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  api: (await import("./magic-api")).api,
}));
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: (await import("./magic-api")).followSession,
}));
vi.mock("@/components/magic/magic.css", () => ({}));
vi.mock("next/navigation", async (orig) => ({
  ...(await orig<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/library", async (orig) => ({
  ...(await orig<typeof import("@/lib/library")>()),
  useVoices: () => [],
  useLibrary: () => [],
}));

const { MagicBoard } = await import("@/components/magic/board");
const { blockMenu, takeMenu } = await import("@/components/magic/menus");
const { closeMenu } = await import("@/components/context-menu");
const { StatusChip } = await import("@/components/magic/lanes");
const { sampleBoard } = await import("@/lib/magic-fixture");
type Act = import("@/components/magic/menus").Act;
type Item = import("@/components/context-menu").Item;
type MenuItem = import("@/components/context-menu").MenuItem;

const PALETTE = {
  name: "palette",
  type: "enum",
  label: "Palette",
  default: "Newsprint",
  enum: ["Newsprint", "Lagoon", "Plum"],
} as S<"ParamSchema">;
const CUT: S<"CodeStyle"> = {
  pack: "base",
  name: "cutline",
  version: "1.1.0",
  title: "Cutline",
  dim: "2d",
  for: "Titles, openings, credits",
  thumb_url: "",
  options: [
    PALETTE,
    { name: "tempo", type: "int", label: "Tempo", default: 120 } as S<"ParamSchema">,
  ],
  inputs: [{ name: "logo", label: "Logo", accepts: "image", optional: true }],
  texts: [
    { name: "title", label: "Title", max: 80 },
    { name: "credits", label: "Credits", max: 200, rows: 20, credits: true },
  ],
};
const ROUTE: S<"CodeStyle"> = {
  ...CUT,
  name: "routeworn",
  title: "Routeworn",
  options: [],
  texts: [],
};
const LIST: S<"CodeStyleList"> = {
  styles: [CUT, ROUTE],
  packs: [{ name: "base", title: "Base", version: "1.1.0", origin: "built_in" }],
  recent: [],
};
const CODE_MODEL = {
  workflow_id: "echo-code",
  name: "Code",
  title: "Code shot",
  code: true,
  family: "code",
  fields: ["prompt", "length", "size", "seed"],
  greyed: { refs: "Code can't take references" },
  seconds: null,
  advanced: [],
} as unknown as S<"MagicModel">;
const KINDS: Kinds = {
  ...FAKE_KINDS,
  kinds: FAKE_KINDS.kinds.map((k) =>
    k.kind === "video" ? { ...k, models: [...k.models, CODE_MODEL] } : k,
  ),
};
const fps = 24;
const codeBlock = (over: Partial<Block> = {}): Block => ({
  id: "c1",
  lane: "shots",
  at: 24 * fps,
  length: 5 * fps,
  kind: "video",
  name: "Title · The Last Tide",
  request: {
    kind: "video",
    model: "echo-code",
    prompt: "Slow open",
    code: { style: "base/cutline" },
  },
  takes: [],
  effects: [],
  ...over,
});
const RUN = (over: Partial<BlockRun> = {}): BlockRun =>
  ({
    block: "c1",
    run_id: "rc1",
    status: "running",
    takes: [],
    current: true,
    by: "user",
    created_at: "2026-12-06T05:00:00Z",
    seed: -1,
    ...over,
  }) as BlockRun;
const CODE = (over: Partial<S<"RunCode">> = {}): S<"RunCode"> => ({
  step: "write",
  round: 0,
  style: { pack: "base", name: "cutline", version: "1.1.0" },
  tokens_in: 30000,
  tokens_out: 10000,
  budget: 300000,
  writer: { provider: "p", model: "m" },
  ...over,
});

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

describe("lib/magic-code", () => {
  it("a Code shot is a video block on a code workflow", () => {
    expect(isCodeBlock(codeBlock())).toBe(true);
    expect(isCodeBlock(codeBlock({ kind: "image" }))).toBe(false);
    expect(
      isCodeBlock(codeBlock({ request: { kind: "video", model: "ltx-image-to-video" } })),
    ).toBe(false);
  });

  it("the form writes only what changed: opening a block leaves its request as it was", () => {
    const was = { style: "base/cutline", texts: { title: "The Last Tide" } };
    const f = formOf(CUT, was);
    expect(codeOf(CUT, f, was)).toEqual(was); // no default options written (they'd change the render hash)
    const picked = codeOf(CUT, { ...f, options: { palette: "Plum" } }, was);
    expect(picked).toEqual({ ...was, options: { palette: "Plum" } });
    // credits go as "Role: Name" lines and come back as rows; an emptied text is left out
    const rows = codeOf(CUT, { ...f, texts: { title: " ", credits: [["Music", "Ines"]] } }, was);
    expect(rows.texts).toEqual({ credits: ["Music: Ines"] });
    expect(formOf(CUT, rows).texts.credits).toEqual([["Music", "Ines"]]);
  });

  it("a shot moved to Code takes a style (or keeps its own); moved off Code drops request.code", () => {
    const ltx = { kind: "video" as const, model: "ltx-image-to-video", prompt: "rain" };
    expect(withModel(ltx, "echo-code", "base/cutline")).toEqual({
      ...ltx,
      model: "echo-code",
      code: { style: "base/cutline" },
    });
    const code = codeBlock().request;
    expect(withModel(code, "echo-code", "base/routeworn").code).toEqual({ style: "base/cutline" });
    const off = withModel(code, "ltx-image-to-video", "base/cutline");
    expect(off.model).toBe("ltx-image-to-video");
    expect("code" in off).toBe(false);
    expect(off.prompt).toBe("Slow open");
  });

  it("an input's picks match its kind", () => {
    const { doc } = sampleBoard();
    const pics = inputPicks(doc, "c1", "image");
    expect(pics).toContainEqual({ block: "s1", part: "last" });
    expect(pics.some((r) => "asset" in r)).toBe(true);
    expect(inputPicks(doc, "c1", "video")).toContainEqual({ block: "s2", part: "take" });
    expect(inputPicks(doc, "c1", "video").some((r) => "asset" in r)).toBe(false);
  });

  it("the brief line names the scene, panels, cast and Look", () => {
    const { doc } = sampleBoard();
    doc.lanes.unshift({ id: "script", name: "Script", role: "script" } as Doc["lanes"][number]);
    doc.blocks.push({
      id: "sc1",
      lane: "script",
      at: 0,
      length: 40 * fps,
      kind: "scene",
      name: "Scene 1",
      request: {
        kind: "scene",
        heading: "EXT. BUS STOP – NIGHT",
        text: "Rain.",
        refs: [{ asset: "mara" }],
      },
      takes: [],
      effects: [],
    });
    doc.look_book = {
      words: "rain, sodium light",
      palette: [{ hex: "#1d2a3a", name: "ink" }],
      pictures: [],
    };
    const br = briefOf(doc, codeBlock({ at: 0 }));
    expect(briefLine(br)).toMatch(/^EXT\. BUS STOP · \d panels? · @mara · Look$/);
    expect(briefLine(briefOf({ ...doc, blocks: [], look_book: undefined }, codeBlock()))).toBe(
      "Prompt only",
    );
  });

  it("the plan's code rows, the step badges, the size rule", () => {
    const plan = {
      blocks: [
        {
          block: "c1",
          seconds: 180,
          source: "style",
          host: "mac",
          peak_gb: 1,
          reason: null,
          code: {
            write_s: 240,
            render_s: 120,
            tokens: 90000,
            budget: 1,
            workers: 4,
            peak_gb: 1,
            fits: null,
          },
        },
        {
          block: "c2",
          seconds: 180,
          source: "style",
          host: "mac",
          peak_gb: 1,
          reason: null,
          code: {
            write_s: 180,
            render_s: 60,
            tokens: 90000,
            budget: 1,
            workers: 4,
            peak_gb: 1,
            fits: null,
          },
        },
        { block: "s1", seconds: 60, source: "yours", host: "mac", peak_gb: 1, reason: null },
      ],
      tokens: 180000,
      writers_busy: 1,
      seconds: 840,
    } as unknown as S<"MagicPlan">;
    // GPU is the render time: the total less the writing
    expect(planCodeRows(plan)).toEqual({
      rows: [
        ["GPU", "≈ 7 min"],
        ["Code", "2 · write ≈ 7 min"],
        ["Tokens", "180k"],
      ],
      wait: "1 waits for a writer",
    });
    expect(planCodeRows({ ...plan, blocks: [plan.blocks[2]] }).rows).toEqual([]);
    expect(codeStepText(CODE({ step: "wait" }))).toEqual({ cls: "wait", text: "Stills · waiting" });
    expect(codeStepText(CODE({ step: "render", chunks: { done: 3, of: 8 } })).text).toBe(
      "Rendering 3/8",
    );
    expect(codeStepText(CODE({ step: "preview" })).text).toBe("Writing");
    expect(sizeWhy(1920, 804)).toBe("");
    expect(sizeWhy(1921, 804)).toBe("Even sides, 320 to 3840");
    expect(sizeWhy(3840, 3840)).toBe("Over 3840 × 2160 pixels");
  });
});

/** an Act on the sample board with a Code shot on the Shots lane */
function actOn(over: Partial<Act> = {}, b: Block = codeBlock()) {
  const { doc, takes } = sampleBoard();
  doc.blocks.push(b);
  return {
    doc,
    takes,
    mode: "insert",
    playhead: 0,
    sel: [],
    edit: vi.fn(),
    run: vi.fn(),
    stop: vi.fn(),
    select: vi.fn(),
    open: vi.fn(),
    add: vi.fn(),
    play: vi.fn(),
    seek: vi.fn(),
    rename: vi.fn(),
    used: vi.fn(),
    paste: null,
    copyText: vi.fn(),
    codeStyles: LIST,
    codeChange: vi.fn(),
    codeRender: vi.fn(),
    codeCost: () => ({
      write_s: 60,
      render_s: 120,
      tokens: 90000,
      budget: 1,
      workers: 4,
      peak_gb: 1,
      fits: null,
    }),
    runs: [],
    ...over,
  } as unknown as Act &
    Record<
      "edit" | "run" | "open" | "codeChange" | "codeRender" | "stop",
      ReturnType<typeof vi.fn>
    >;
}
const labels = (items: Item[]) =>
  items
    .filter((x): x is MenuItem => !!x && x !== "-")
    .map((x) => (x.off ? `${x.label} [${x.off}]` : x.label));
const item = (items: Item[], id: string) =>
  items.find((x): x is MenuItem => !!x && x !== "-" && x.id === id)!;

describe("a Code shot's menu (frame 4)", () => {
  it("waiting at its stills: Render, Fix… and Stop; Change… and Download code need a take", () => {
    const run = RUN({ code: CODE({ step: "wait", round: 1, stills: [] }) });
    const takes: Takes = {
      "run:rc1": { id: "run:rc1", block: "c1", status: "running", progress: 40, inputs: "" },
    };
    const a = actOn({ runs: [run] });
    const m = blockMenu({ ...a, takes: { ...a.takes, ...takes } }, a.doc.blocks.at(-1)!);
    const l = labels(m.items);
    expect(l.slice(0, 5)).toEqual(["Open", "Render", "Fix…", "Stop", "Run up to here"]);
    expect(l).toContain("Change… [No code take]");
    expect(l).toContain("Download code [No code take]");
    expect(l).toContain("Upscale… [Change size]");
    expect(l.some((x) => x.startsWith("Sound"))).toBe(false);
    expect(item(m.items, "block.render").meta).toBe("≈ 2 min");
    expect(item(m.items, "block.fix").meta).toBe("≈ 10k");
    item(m.items, "block.render").onPick!();
    expect(a.codeRender).toHaveBeenCalledWith("rc1");
  });

  it("done: Run with its time and tokens, Fix… not waiting; a re-render costs 0 tokens", () => {
    const b = codeBlock({ takes: ["t1"] });
    const takes: Takes = { t1: { id: "t1", block: "c1", status: "done", inputs: "x" } };
    const a = actOn({ runs: [RUN({ status: "succeeded", takes: ["t1"] })] }, b);
    const m = blockMenu({ ...a, takes: { ...a.takes, ...takes } }, b);
    expect(item(m.items, "block.run").meta).toBe("≈ 3 min · 90k");
    expect(item(m.items, "block.fix").off).toBe("Not waiting");
    expect(item(m.items, "block.code_change").off).toBeUndefined();
    const re = blockMenu({ ...a, takes: { ...a.takes, ...takes }, rerender: () => true }, b);
    expect(item(re.items, "block.rerender").meta).toBe("≈ 2 min · 0 tokens");
    item(re.items, "block.code_change").onPick!();
    expect(a.codeChange).toHaveBeenCalledWith("c1");
    // Download code is yours (the Assistant never presses it); an older take with a newest run failed: Retry
    expect(item(m.items, "block.code_download").yours).toBe(true);
    const failed = blockMenu(
      {
        ...a,
        takes: { ...a.takes, ...takes },
        runs: [
          RUN({ status: "succeeded", takes: ["t1"] }),
          RUN({ run_id: "rc2", status: "failed" }),
        ],
      },
      b,
    );
    expect(labels(failed.items)).toContain("Retry");
  });

  it("failed: Retry; greyed with studio's reason; Style › picks a style and starts from its own settings", () => {
    const b = codeBlock({
      request: {
        kind: "video",
        model: "echo-code",
        code: { style: "base/cutline", options: { palette: "Plum" } },
      },
    });
    const a = actOn({ runs: [RUN({ status: "failed", error: "boom" })] }, b);
    expect(labels(blockMenu(a, b).items)).toContain("Retry");
    const off = blockMenu({ ...a, reasonOf: () => "No render runner" }, b);
    expect(item(off.items, "block.retry").off).toBe("No render runner");
    const style = item(blockMenu(a, b).items, "block.code_style");
    expect(style.items!.filter((x) => x !== "-").map((x) => (x as MenuItem).label)).toEqual([
      "Cutline",
      "Routeworn",
      "All 2…",
    ]);
    (style.items![1] as MenuItem).onPick!();
    expect(a.edit).toHaveBeenCalledWith({
      op: "block",
      id: "c1",
      set: {
        request: {
          ...b.request,
          code: {
            style: "base/routeworn",
            options: undefined,
            texts: undefined,
            inputs: undefined,
          },
        },
      },
    });
  });

  it("its take: Edit code shot… and Re-render… go through the board", () => {
    const b = codeBlock({ takes: ["t1"] });
    const a = actOn({}, b);
    const m = takeMenu(
      { ...a, takes: { t1: { id: "t1", block: "c1", status: "done", inputs: "", kind: "video" } } },
      b,
      "t1",
      1,
      vi.fn(),
    );
    item(m.items, "take.code_edit").onPick!();
    item(m.items, "take.code_rerender").onPick!();
    expect(a.codeChange).toHaveBeenNthCalledWith(1, "c1", "t1");
    expect(a.codeChange).toHaveBeenNthCalledWith(2, "c1", "t1", true);
    const l = labels(m.items);
    // the shared group order (Menus 1.2): Show, Re-render… (Run), then the take's rows with Pin last
    expect(l.indexOf("Re-render…")).toBeLessThan(l.indexOf("Edit code shot…"));
    expect(l.indexOf("Edit code shot…")).toBeLessThan(l.indexOf("Download code"));
    expect(l.indexOf("Download code")).toBeLessThan(l.indexOf("Pin take 1"));
  });
});

describe("the step badges (frame 1)", () => {
  it("Writing, Stills · waiting, Rendering 3/8, Out of date · re-render", () => {
    const { doc } = sampleBoard();
    const b = codeBlock();
    doc.blocks.push(b);
    const running: Takes = {
      "run:r": { id: "run:r", block: "c1", status: "running", progress: 10, inputs: "" },
    };
    const chip = (code?: S<"RunCode">, takes = running, rerender = false) => {
      cleanup();
      render(<StatusChip d={doc} b={b} takes={takes} code={code} rerender={rerender} />);
      return document.body.textContent;
    };
    expect(chip(CODE())).toBe("Writing");
    expect(chip(CODE({ step: "wait" }))).toBe("Stills · waiting");
    expect(chip(CODE({ step: "render", chunks: { done: 3, of: 8 } }))).toBe("Rendering 3/8");
    const old: Takes = { t1: { id: "t1", block: "c1", status: "done", inputs: "made before" } };
    b.takes = ["t1"];
    expect(chip(undefined, old, true)).toBe("Out of date · re-render");
  });
});

/** the board with a Code shot on the Shots lane, the styles and kinds studio answers */
async function board(
  change?: (d: Doc) => void,
  after?: (w: ReturnType<typeof seedSample>) => void,
) {
  studio.kinds = KINDS;
  studio.codeStyles = LIST;
  const w = seedSample((d) => {
    d.blocks.push(codeBlock());
    change?.(d);
  });
  w.docs[0].blocks.find((b) => b.id === "c1")!.request.model = "echo-code"; // seedSample drops model names
  after?.(w);
  render(<MagicBoard />);
  await screen.findByRole("toolbar", { name: "Board tools" });
  await act(async () => {});
  return w;
}
const chips = (dlg: HTMLElement) =>
  [...dlg.querySelectorAll<HTMLButtonElement>(".bb .cp")].map(
    (c) => c.querySelector(".cl")!.textContent,
  );

describe("the Code block dialog (frames 2 and 3)", () => {
  it("the badge, the style, Text, Writer first, the options in one chip, Stills first; no Upscale or Sound; Run with time and tokens", async () => {
    await board();
    const blk = await screen.findByRole("button", { name: /^Code block Title/ });
    expect(blk.querySelector(".cs-kb")!.textContent).toBe("</>");
    fireEvent.doubleClick(blk);
    const dlg = await screen.findByRole("dialog", { name: /Code · Title/ });
    expect(await within(dlg).findByRole("button", { name: "Style: Cutline" })).toBeTruthy();
    expect(within(dlg).getByRole("textbox", { name: "Title" })).toBeTruthy();
    expect(within(dlg).getByRole("group", { name: "Credits" })).toBeTruthy();
    // MD11: Writer leads; the style's options are one chip, a row each in its popup
    expect(chips(dlg)).toEqual([
      "Writer",
      "Length",
      "Size",
      "Seed",
      "Fit",
      "Time",
      "Look",
      "Options",
      "Stills first",
      "Advanced",
    ]);
    const opts = within(dlg).getByRole("group", { name: "Options", hidden: true });
    expect(within(opts).getByText("Palette")).toBeTruthy();
    expect(within(opts).getByText("Tempo")).toBeTruthy();
    await waitFor(() =>
      expect(dlg.querySelector(".bb .key")!.textContent).toBe("Run≈ 3 min · 90k tokens"),
    );
  });

  it("a board with a script: the plan leaves its scenes out, so Run still says its time and tokens", async () => {
    await board((d) => {
      d.lanes.unshift({ id: "script", name: "Script", role: "script" } as Doc["lanes"][number]);
      d.blocks.push({
        id: "sc1",
        lane: "script",
        at: 0,
        length: 240,
        kind: "scene",
        name: "Scene 1",
        request: { kind: "scene", heading: "EXT. BUS STOP – NIGHT", text: "Rain." },
        takes: [],
        effects: [],
      } as unknown as Block);
    });
    fireEvent.doubleClick(await screen.findByRole("button", { name: /^Code block Title/ }));
    const dlg = await screen.findByRole("dialog", { name: /Code · Title/ });
    await waitFor(() =>
      expect(dlg.querySelector(".bb .key")!.textContent).toBe("Run≈ 3 min · 90k tokens"),
    );
  });

  it("an option picked writes request.code.options only; Run saves it", async () => {
    const w = await board();
    fireEvent.doubleClick(await screen.findByRole("button", { name: /^Code block Title/ }));
    const dlg = await screen.findByRole("dialog", { name: /Code · Title/ });
    await within(dlg).findByRole("button", { name: "Style: Cutline" });
    fireEvent.click(within(dlg).getByRole("button", { name: "Plum", hidden: true }));
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Title" }), {
      target: { value: "The Last Tide" },
    });
    // Stills first: a switch in its chip, off by default on a board
    const stills = within(dlg).getByRole("switch", { name: "Stills first" });
    expect(stills.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(stills);
    // Run saves the request first (the dialog has no Save, plan 53)
    fireEvent.click(dlg.querySelector<HTMLButtonElement>(".bb .key")!);
    await waitFor(() =>
      expect(w.docs[w.at].blocks.find((b) => b.id === "c1")!.request.code).toEqual({
        style: "base/cutline",
        options: { palette: "Plum" },
        texts: { title: "The Last Tide" },
        stills_first: true,
      }),
    );
  });

  it("waiting at its stills: the stills on stage, the foot gives way to the change line, Fix, Stop and Render", async () => {
    await board(undefined, (w) =>
      w.runs.push({
        ...RUN({
          code: CODE({
            step: "wait",
            round: 1,
            stills: [
              { t: 0.5, url: "https://x/s0.webp" },
              { t: 2.5, url: "https://x/s1.webp" },
            ],
          }),
        }),
        progress: 40,
      } as never),
    );
    const blk = await screen.findByRole("button", { name: /^Code block Title/ });
    expect(blk.className).toContain("wt");
    expect(within(blk).getByText("Stills · waiting")).toBeTruthy();
    // the side panel (frame 1): a still as its picture, the stills, Size; Render in Run's place
    fireEvent.pointerDown(blk, { button: 0, clientX: 100, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 100, clientY: 10 });
    const side = screen.getByRole("complementary", { name: "Block details" });
    expect(within(side).getByText("Stills · waiting")).toBeTruthy();
    expect(side.querySelector<HTMLElement>(".pic")!.style.backgroundImage).toContain("s0.webp");
    expect(within(side).getByRole("group", { name: "Stills" })).toBeTruthy();
    expect(within(side).getByText("Size")).toBeTruthy();
    expect(within(side).queryByRole("button", { name: "Run" })).toBeNull();
    expect(within(side).queryByRole("button", { name: "Run up to here" })).toBeNull();
    expect(within(side).getByRole("button", { name: /^Render/ })).toBeTruthy();
    fireEvent.doubleClick(blk);
    const dlg = await screen.findByRole("dialog", { name: /Code · Title/ });
    expect(await within(dlg).findByRole("img", { name: "Still at 0:00.5" })).toBeTruthy();
    expect(within(dlg).getByRole("group", { name: "Stills" })).toBeTruthy();
    const wait = await within(dlg).findByRole("group", { name: "Stills first" });
    expect(within(wait).getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(within(dlg).getAllByRole("button", { name: "Stop" })).toHaveLength(1); // none in the header
    fireEvent.click(within(wait).getByRole("button", { name: /^Render/ }));
    await waitFor(() =>
      expect(
        studio.calls.some((c) => c.method === "POST" && c.path === "/v1/studio/runs/{run_id}/code"),
      ).toBe(true),
    );
    expect(dlg.querySelector(".bb")).toBeNull();
  });
});

describe("Add and Run", () => {
  it("Add › Video › Code adds a Code shot and opens its dialog", async () => {
    const w = await board();
    fireEvent.click(screen.getAllByRole("button", { name: /^Add/ })[0]);
    const dlg = await screen.findByRole("dialog", { name: /^Add/ });
    fireEvent.click(within(dlg).getByRole("button", { name: /^Video/ }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Code" }));
    fireEvent.click(within(dlg).getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("dialog", { name: /Code · Code 2/ })).toBeTruthy();
    await waitFor(() =>
      expect(w.docs[w.at].blocks.filter((b) => b.request.model === "echo-code")).toHaveLength(2),
    );
  });

  it("Generate from board on a board with no Code shot: a frame's Code shot gets the first style", async () => {
    studio.kinds = KINDS;
    studio.codeStyles = LIST;
    const w = seedSample((d) => {
      d.blocks.find((b) => b.id === "f3")!.request.shot_model = "echo-code";
    });
    render(<MagicBoard />);
    await screen.findByRole("toolbar", { name: "Board tools" });
    await act(async () => {});
    fireEvent.keyDown(screen.getByRole("button", { name: /Board block Frame 3/ }), {
      key: "Enter",
    });
    const dlg = screen.getByRole("dialog", { name: /Frame · Frame 3/ });
    // its ⋯ (MD7): Generate from board, with the dialog's changes first
    fireEvent.click(within(dlg).getByRole("button", { name: "More" }));
    fireEvent.click(
      [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((b) =>
        b.textContent?.startsWith("Generate from board"),
      )!,
    );
    await waitFor(() =>
      expect(w.docs[w.at].blocks.find((b) => b.from_frame === "f3")?.request.code).toEqual({
        style: "base/cutline",
      }),
    );
  });

  it("Run board above the limit: the card's GPU, Code, Tokens rows and writers busy", async () => {
    studio.ask = true;
    studio.writersBusy = 1;
    // nothing running: the main button is Run (plan 62 S3; Stop while runs go)
    await board(undefined, (w) => void (w.runs = w.runs.filter((r) => r.status !== "running")));
    fireEvent.click(screen.getByRole("button", { name: /^Run \d/ }));
    const card = (await screen.findByText("1 waits for a writer")).closest<HTMLElement>(
      "[role=alertdialog]",
    )!;
    expect(within(card).getByText("1 · write ≈ 1 min")).toBeTruthy();
    expect(within(card).getByText("90k")).toBeTruthy();
    expect(within(card).getByText("GPU")).toBeTruthy();
  });
});
