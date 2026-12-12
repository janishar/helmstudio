// @vitest-environment jsdom
// Plan 77 (docs/mock/IdeogramOptions.dc.html I1, I3, I4): Ideogram 4.6 in Create from its canonical fixtures. Quick
// chips variant, No enhance (the Magic prompt add-on: greyed and held on where it is missing), Size; the Inspector's
// Colour is the swatches field with "n / 16" and no Snapback without references; a colour picked goes into the run
// as `encode.palette` rows.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import igWorkflows from "../../../contracts/fixtures/registry/ideogram-4-6.workflows.valid.json";
import igNodes from "../../../contracts/fixtures/registry/ideogram-4-6.nodes.valid.json";
import { Create } from "@/components/create/create";
import type { S } from "@/lib/api";
import { answer, take } from "./helpers";

vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: () => () => undefined,
}));

beforeAll(() => {
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const workflow = {
  ...igWorkflows.workflows[0],
  node_schemas: Object.fromEntries(igNodes.nodes.map((n) => [n.kind, n])),
  source: "template",
} as unknown as S<"Workflow">;

const modelHost = (h: string) => ({
  host: h,
  live: true,
  envs: ["torch"],
  models_root: null,
  free_bytes: null,
  total_bytes: null,
});
const models = (enhancerOn: string[], turboOn = ["gcp", "mac"]) => ({
  hosts: [modelHost("gcp"), modelHost("mac")],
  licences: [],
  models: [
    {
      id: "ideogram-4.6",
      family: "ideogram-4-6",
      title: "Ideogram 4.6",
      media: ["image"],
      runtimes: [{ runtime: "torch", env: "torch" }],
      variants: [
        {
          id: "dev",
          title: "Dev",
          precisions: ["bf16", "int8"],
          dir: "Ideogram-4.6-dev",
          licence: null,
          gated: false,
          download_bytes: null,
          components: [],
          hosts: ["gcp", "mac"].map((host) => ({ host, state: "present" })),
        },
      ],
      addons: [
        {
          component: "magic_prompt",
          title: "Magic prompt",
          dir: null,
          licence: null,
          gated: false,
          download_bytes: null,
          hosts: ["gcp", "mac"].map((host) => ({
            host,
            state: enhancerOn.includes(host) ? "present" : "missing",
          })),
        },
        {
          component: "turbotime",
          title: "TurboTime",
          dir: null,
          licence: null,
          gated: false,
          download_bytes: null,
          hosts: ["gcp", "mac"].map((host) => ({
            host,
            state: turboOn.includes(host) ? "present" : "missing",
          })),
        },
      ],
    },
  ],
});
const host = (name: string, kind: string, device: string) => ({
  host: name,
  env: "torch",
  state: "idle",
  updated_at: "2026-11-22T00:00:00Z",
  device: { kind, name: device, memory_total_gb: 96 },
});

// a run already in the session, so the aside is the Inspector (not the empty session's Elements)
const done = {
  id: "r0",
  session_id: "s1",
  workflow_id: workflow.id,
  inputs: {},
  status: "succeeded",
  progress: null,
  error: null,
  outputs: [],
  host: "mac",
} as unknown as S<"Run">;

function start(
  enhancerOn: string[],
  {
    turboOn,
    last = done,
    takes = [],
  }: { turboOn?: string[]; last?: S<"Run">; takes?: ReturnType<typeof take>[] } = {},
) {
  const runs: Record<string, unknown>[] = [];
  answer("GET", {
    "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [last] } }),
    "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes } }),
    "/v1/studio/library": () => ({ data: { items: [] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/models": () => ({ data: models(enhancerOn, turboOn) }),
    "/v1/studio/hosts": () => ({
      data: {
        hosts: [host("mac", "mps", "Apple M5 Pro"), host("gcp", "cuda", "RTX PRO 6000")],
      },
    }),
  });
  answer("POST", {
    "/v1/studio/runs/plan": () => ({ data: { host: "mac", peak_gb: 21, reason: null } }),
    "/v1/studio/sessions/{session_id}/runs": ({ body }) => {
      runs.push(body as Record<string, unknown>);
      return {
        status: 202,
        data: {
          id: `r${runs.length}`,
          session_id: "s1",
          workflow_id: workflow.id,
          inputs: {},
          status: "queued",
          progress: null,
          error: null,
          outputs: [],
          host: null,
        },
      };
    },
  });
  render(
    <Create
      initial={{ sessions: [], workflows: [workflow], sessionId: "s1", runs: [last], takes }}
    />,
  );
  const form = screen.getByRole("form", { name: "Composer" });
  const box = form.querySelector("textarea");
  if (box) fireEvent.change(box, { target: { value: "a fox at dusk" } }); // Generate waits for a prompt
  return { runs, composer: form };
}

const inspector = () => screen.getByRole("complementary", { name: "Inspector" });
const enhanceChip = (c: HTMLElement) => within(c).getByRole("button", { name: /^No enhance/ });

describe("Create: Ideogram 4.6", () => {
  it("quick chips, Colour as swatches, no Snapback without references", async () => {
    const { composer } = start(["mac"]);
    await waitFor(() => expect(enhanceChip(composer).textContent).toBe("No enhance on"));
    const colour = within(inspector()).getByRole("heading", { name: /^Colour/ });
    expect(colour.textContent).toBe("Colour0 / 16");
    expect(within(inspector()).getByRole("button", { name: "Add colour" })).toBeTruthy();
    expect(within(inspector()).queryByRole("switch", { name: "Snapback" })).toBeNull();
    expect(within(inspector()).queryByText("Precision")).toBeTruthy();
  });

  it("the Magic prompt add-on missing: the chip greyed, held on", async () => {
    const { composer } = start([]);
    await waitFor(() => expect(enhanceChip(composer).getAttribute("aria-disabled")).toBe("true"));
    expect(enhanceChip(composer).textContent).toBe("No enhance onMagic prompt not downloaded");
  });

  it("a picked colour goes into the run as encode.palette", async () => {
    const { runs, composer } = start(["mac"]);
    const input = await waitFor(() => {
      const el = inspector().querySelector<HTMLInputElement>('input[type="color"]');
      expect(el).toBeTruthy();
      return el!;
    });
    input.value = "#e4572e";
    fireEvent(input, new Event("change"));
    await waitFor(() =>
      expect(within(inspector()).getByRole("heading", { name: /^Colour/ }).textContent).toBe(
        "Colour1 / 16",
      ),
    );
    expect(within(inspector()).getByRole("listitem", { name: "#E4572E" })).toBeTruthy();
    fireEvent.click(composer.querySelector<HTMLButtonElement>('button[type="submit"]')!);
    await waitFor(() => expect(runs).toHaveLength(1));
    expect((runs[0].inputs as Record<string, unknown>)["encode.palette"]).toEqual([
      { hex: "#E4572E" },
    ]);
  });
});

describe("Create: Ideogram 4.6 advanced (plan 77 W11-W15)", () => {
  it("Quality has Steps and Decode; the caption editor's Run sends the caption with Enhance off", async () => {
    const { runs } = start(["mac"]);
    await waitFor(() => expect(within(inspector()).queryByText("Steps")).toBeTruthy());
    expect(within(inspector()).getByText("Chunked")).toBeTruthy();
    fireEvent.click(within(inspector()).getByRole("button", { name: /^Caption/ }));
    const editor = await screen.findByRole("region", { name: "Caption" });
    // opened from the prompt: it is the Summary
    expect(within(editor).getByDisplayValue("a fox at dusk")).toBeTruthy();
    fireEvent.click(within(editor).getByRole("button", { name: "+ Text" }));
    // a new element opens for typing
    fireEvent.change(within(editor).getByRole("textbox", { name: "Text" }), {
      target: { value: "HELMSTUDIO" },
    });
    expect(within(editor).getByRole("status").textContent).toBe("Valid");
    fireEvent.click(within(editor).getByRole("button", { name: "Run" }));
    await waitFor(() => expect(runs).toHaveLength(1));
    const inputs = runs[0].inputs as Record<string, unknown>;
    expect(inputs["enhance.bypass"] ?? true).toBe(true); // the template's own value is not sent
    const cap = JSON.parse(String(inputs["encode.caption"]));
    expect(cap.high_level_description).toBe("a fox at dusk");
    expect(cap.compositional_deconstruction.elements).toEqual([
      { type: "text", text: "HELMSTUDIO", desc: "" },
    ]);
    // the editor closed; the card counts the elements
    await waitFor(() =>
      expect(within(inspector()).getByRole("button", { name: /^Caption/ }).textContent).toBe(
        "Caption1 element",
      ),
    );
    // a caption set greys Enhance, held off (docs/mock/CreateEnhance.dc.html)
    const chip = enhanceChip(screen.getByRole("form", { name: "Composer" }));
    expect(chip.getAttribute("aria-disabled")).toBe("true");
    expect(chip.textContent).toBe("No enhance onCaption set");
    expect(chip.title).toBe("Caption set. Reset the caption to use Enhance.");
  });

  it("the JSON view shows the first problem with its line and blocks Run", async () => {
    start(["mac"]);
    fireEvent.click(await within(inspector()).findByRole("button", { name: /^Caption/ }));
    const editor = await screen.findByRole("region", { name: "Caption" });
    fireEvent.click(within(editor).getByRole("tab", { name: "JSON" }));
    const box = within(editor).getByRole("textbox", { name: "Caption JSON" });
    fireEvent.change(box, {
      target: { value: (box as HTMLTextAreaElement).value.replace('"medium"', '"medim"') },
    });
    expect(within(editor).getByRole("status").textContent).toMatch(
      /^Line \d+: unknown key "medim"/,
    );
    expect(within(editor).getByRole("button", { name: "Run" })).toHaveProperty("disabled", true);
  });

  it("the Size popup: wide aspects and tiers; 8K only from 4:1", async () => {
    const { composer } = start(["mac"]);
    await waitFor(() => expect(within(inspector()).queryByText("Steps")).toBeTruthy());
    const chip = await waitFor(() => {
      const el = composer.querySelector<HTMLElement>('[aria-controls="canvas-pop"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(chip.textContent).toBe("1:1 · 1K");
    fireEvent.click(chip);
    const pop = document.getElementById("canvas-pop")!;
    expect(within(pop).getByRole("button", { name: "6:1", hidden: true })).toBeTruthy();
    fireEvent.click(within(pop).getByRole("button", { name: "16:9", hidden: true }));
    expect(
      within(pop).getByRole("button", { name: "8K", hidden: true }).getAttribute("aria-disabled"),
    ).toBe("true");
    fireEvent.click(within(pop).getByRole("button", { name: "4K", hidden: true }));
    const width = within(pop).getByRole("spinbutton", { name: "Width", hidden: true });
    const height = within(pop).getByRole("spinbutton", { name: "Height", hidden: true });
    expect([(width as HTMLInputElement).value, (height as HTMLInputElement).value]).toEqual([
      "4096",
      "2304",
    ]);
    expect(chip.textContent).toBe("16:9 · 4K");
    // typed sides: kept as typed, the runner's refusal under them
    fireEvent.change(width, { target: { value: "8192" } });
    fireEvent.change(height, { target: { value: "4096" } });
    expect(within(pop).getByRole("alert", { hidden: true }).textContent).toBe("Over 4096 × 4096");
    fireEvent.change(height, { target: { value: "1024" } });
    expect(within(pop).getByRole("alert", { hidden: true }).textContent).toBe("Past 6:1");
    fireEvent.change(width, { target: { value: "4096" } });
    fireEvent.change(height, { target: { value: "2304" } });
    expect(within(pop).queryByRole("alert", { hidden: true })).toBeNull();
    fireEvent.click(within(pop).getByRole("button", { name: "4:1", hidden: true }));
    expect(
      within(pop).getByRole("button", { name: "8K", hidden: true }).getAttribute("aria-disabled"),
    ).toBeNull();
    // 8K is off at 1:1: an aspect click keeps the largest tier allowed, not 1K
    fireEvent.click(within(pop).getByRole("button", { name: "8K", hidden: true }));
    fireEvent.click(within(pop).getByRole("button", { name: "1:1", hidden: true }));
    expect(chip.textContent).toBe("1:1 · 4K");
    // Decode Full greyed by its rule: the reason as its tooltip, no add-on hint, no Get
    fireEvent.click(within(inspector()).getByRole("button", { name: /^Decode/ }));
    const menu = await screen.findByRole("group", { name: "Decode" });
    const full = within(menu).getByRole("button", { name: /^Full/ });
    await waitFor(() => expect(full.getAttribute("aria-disabled")).toBe("true"));
    expect(full.title).not.toMatch(/add-ons/);
    expect(full.title).toBeTruthy();
    expect(within(full.parentElement!).queryByRole("link", { name: /Get/ })).toBeNull();
  });

  it("Steps: the TurboTime add-on missing greys 8 and 4 with Get › to Models", async () => {
    start(["mac"], { turboOn: [] });
    fireEvent.click(await within(inspector()).findByRole("button", { name: /^Steps/ }));
    const menu = await screen.findByRole("group", { name: "Steps" });
    const turbo = within(menu).getByRole("button", { name: /^8/ });
    await waitFor(() => expect(turbo.getAttribute("aria-disabled")).toBe("true"));
    expect(turbo.title).toMatch(/optional add-ons\.$/);
    const row = turbo.parentElement!;
    expect(within(row).getByRole("link", { name: /Get/ }).getAttribute("href")).toMatch(/models/);
  });

  it("the take's Magic prompt Edit opens the caption editor with Enhance's caption", async () => {
    const caption = JSON.stringify({
      high_level_description: "a neon alley",
      style_description: { aesthetics: "", lighting: "", photo: "", medium: "photograph" },
      compositional_deconstruction: { background: "", elements: [] },
    });
    start(["mac"], {
      last: { ...done, resolved: { texts: { "enhance.text": caption } } } as unknown as S<"Run">,
      takes: [take({ run_id: "r0" })],
    });
    const line = await screen.findByRole("group", { name: "Enhance prompt" });
    fireEvent.click(within(line).getByRole("button", { name: "Edit" }));
    const editor = await screen.findByRole("region", { name: "Caption" });
    expect(within(editor).getByDisplayValue("a neon alley")).toBeTruthy();
  });
});
