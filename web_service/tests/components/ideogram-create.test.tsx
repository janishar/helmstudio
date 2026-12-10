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
import { answer } from "./helpers";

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
const models = (enhancerOn: string[]) => ({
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

function start(enhancerOn: string[]) {
  const runs: Record<string, unknown>[] = [];
  answer("GET", {
    "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [done] } }),
    "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    "/v1/studio/library": () => ({ data: { items: [] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/models": () => ({ data: models(enhancerOn) }),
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
      initial={{ sessions: [], workflows: [workflow], sessionId: "s1", runs: [done], takes: [] }}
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
