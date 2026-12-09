// @vitest-environment jsdom
// Plan 70 in Create (RedesignCreateDeep CD13b, CD17): a workflow on a model the caller turned off is out of the picker
// and the kind row; Retry (a 409 `<Title> is off`) and Reuse settings on its take show the toast with Turn on, which
// turns the model on (DELETE …/off) and does the press again, then "Turned on · <Title>".
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import coreNodes from "../../../contracts/fixtures/registry/nodes.valid.json";
import echoWorkflows from "../../../contracts/fixtures/registry/workflows.valid.json";
import h3Nodes from "../../../contracts/fixtures/registry/minimax-h3.nodes.valid.json";
import h3Workflows from "../../../contracts/fixtures/registry/minimax-h3.workflows.valid.json";
import { Create } from "@/components/create/create";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: () => () => undefined,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

beforeAll(() => {
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const schemas = Object.fromEntries([...coreNodes.nodes, ...h3Nodes.nodes].map((n) => [n.kind, n]));
const echo = {
  ...echoWorkflows.workflows[0],
  node_schemas: schemas,
  source: "template",
} as unknown as S<"Workflow">;
const h3 = {
  ...h3Workflows.workflows[0],
  node_schemas: schemas,
  source: "template",
} as unknown as S<"Workflow">;
const h3Model = {
  id: "minimax-h3",
  family: "minimax-h3",
  title: "MiniMax H3",
  media: ["video"],
  runtimes: [],
  variants: [],
  addons: [],
  off: true,
};

const run = (over: Partial<S<"Run">>) =>
  ({
    id: "7f3c2a00-0000-4000-8000-000000000001",
    session_id: "s1",
    workflow_id: h3.id,
    inputs: { "sample.seed": 44 },
    status: "failed",
    progress: null,
    error: "boom",
    outputs: [],
    host: "mac",
    attempt: 1,
    created_at: "2026-11-27T10:00:00Z",
    lane: "interactive",
    ...over,
  }) as unknown as S<"Run">;

/** Create on `workflows`, its session's `runs`; studio's answers recorded. */
function create(workflows: S<"Workflow">[], runs: S<"Run">[] = [], reuse?: string) {
  const calls: string[] = [];
  let on = false; // the model, once Turn on
  answer("GET", {
    "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs } }),
    "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    "/v1/studio/library": () => ({ data: { items: [] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/hosts": () => ({
      data: {
        hosts: [{ host: "mac", env: "fake", state: "idle", updated_at: new Date().toISOString() }],
      },
    }),
    "/v1/studio/runs/{run_id}": () => ({ data: runs[0] }),
    "/v1/studio/models": () => ({ data: { hosts: [], models: [{ ...h3Model, off: !on }] } }),
    "/v1/studio/workflows": () => {
      calls.push("GET workflows");
      return { data: { workflows: workflows.map((w) => (on ? { ...w, off: false } : w)) } };
    },
  });
  answer("POST", {
    "/v1/studio/runs/plan": () => ({ data: { host: "mac", peak_gb: null, reason: null } }),
    "/v1/studio/sessions/{session_id}/runs": () => {
      calls.push("POST run");
      return on
        ? {
            status: 202,
            data: run({ id: "7f3c2a00-0000-4000-8000-000000000002", status: "queued" }),
          }
        : { status: 409, error: { detail: "MiniMax H3 is off" } };
    },
    "/v1/studio/takes/{take_id}/reuse": () => {
      calls.push("POST reuse");
      return { data: { workflow_id: h3.id, inputs: {} } };
    },
  });
  answer("DELETE", {
    "/v1/studio/models/{model}/off": (init) => {
      on = true;
      calls.push(`DELETE ${(init.params as { path: { model: string } }).path.model}`);
      return { status: 204 };
    },
    "/v1/studio/runs/{run_id}": () => ({ status: 204 }),
  });
  render(
    <Create
      reuse={reuse}
      initial={{ sessions: [], workflows, sessionId: "s1", runs, takes: [] }}
    />,
  );
  return calls;
}

describe("Create: a model off (plan 70)", () => {
  it("CD13b: its workflows leave the picker and its kind the kind row; the default falls back", async () => {
    create([echo, h3], [run({ status: "succeeded", error: null })]);
    expect(await screen.findByRole("tablist", { name: "Output kind" })).toBeTruthy();
    cleanup();
    vi.restoreAllMocks();
    // the session's newest run is on the off model: Create opens the first workflow left
    create([echo, { ...h3, off: true }], [run({ status: "succeeded", error: null })]);
    const chip = await screen.findByRole("button", { name: /^Workflow: / });
    expect(chip.getAttribute("aria-label")).not.toContain("MiniMax");
    expect(screen.queryByRole("tablist", { name: "Output kind" })).toBeNull();
    // the picker's list (a popover)
    const menu = document.getElementById("workflows")!;
    expect(menu.textContent).toContain("Echo");
    expect(menu.textContent).not.toContain(h3.title);
  });

  it("CD17: Retry refused as off shows the toast; Turn on turns it on and retries", async () => {
    const calls = create([echo, h3], [run({})]);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    const toast = (await screen.findByText("MiniMax H3 is off")).closest<HTMLElement>(".toast")!;
    fireEvent.click(within(toast).getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("Turned on · MiniMax H3")).toBeTruthy();
    await waitFor(() =>
      expect(calls.filter((c) => c !== "GET workflows")).toEqual([
        "POST run",
        "DELETE minimax-h3",
        "POST run",
      ]),
    );
  });

  it("CD17: Reuse settings on a take of an off model shows the toast; Turn on reuses it", async () => {
    const calls = create([echo, { ...h3, off: true }], [], "t1");
    const toast = (await screen.findByText("MiniMax H3 is off")).closest<HTMLElement>(".toast")!;
    expect(calls).toEqual(["POST reuse"]);
    fireEvent.click(within(toast).getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("Turned on · MiniMax H3")).toBeTruthy();
    await waitFor(() =>
      expect(calls.filter((c) => c !== "GET workflows")).toEqual([
        "POST reuse",
        "DELETE minimax-h3",
        "POST reuse",
      ]),
    );
    expect(screen.queryByText(/not available any more/)).toBeNull();
  });

  it("CD17: Generate on a stale pick refused as off shows the toast; Turn on generates again", async () => {
    const calls = create([echo]); // the 409 names the model: the toast finds it by title
    fireEvent.change(await screen.findByLabelText("Prompt"), { target: { value: "a fox" } });
    fireEvent.submit(screen.getByRole("form", { name: "Composer" }));
    const toast = (await screen.findByText("MiniMax H3 is off")).closest<HTMLElement>(".toast")!;
    fireEvent.click(within(toast).getByRole("button", { name: "Turn on" }));
    expect(await screen.findByText("Turned on · MiniMax H3")).toBeTruthy();
    await waitFor(() =>
      expect(calls.filter((c) => c !== "GET workflows")).toEqual([
        "POST run",
        "DELETE minimax-h3",
        "POST run",
      ]),
    );
  });
});
