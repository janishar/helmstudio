// @vitest-environment jsdom
// plan 62 P4c (RedesignCreateDeep CD14-CD16): a code shot's Graph tab greyed with why, Stills first a toggle chip,
// the wait bar (Change, Fix ≈ guess, Stop, Render; 3 / 3 fixes used), the failed shot's Fix with its guess, and the
// graph's loading turning into "Graph didn't load" with Retry.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import codeWorkflows from "../../../contracts/fixtures/registry/code.workflows.valid.json";
import { Create } from "@/components/create/create";
import { CodeFix, CodeWait } from "@/components/create/code";
import { GraphLoading } from "@/components/graph/loading";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: () => () => undefined,
}));

beforeAll(() => {
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const code = {
  ...codeWorkflows.workflows[0],
  node_schemas: {},
  source: "template",
} as unknown as S<"Workflow">;

const run = (round: number): S<"Run"> =>
  ({
    id: "r1",
    session_id: "s1",
    workflow_id: code.id,
    inputs: {},
    status: "running",
    progress: null,
    error: null,
    outputs: [],
    code: { round, tokens_in: 3000, tokens_out: 1000, step: "preview", stills: [] },
  }) as unknown as S<"Run">;

describe("CD14: a code shot in Create", () => {
  it("Graph is greyed (Code has no graph) and Stills first is a toggle chip", async () => {
    answer("GET", {
      "/v1/studio/code/styles": () => ({ data: { styles: [], packs: [], recent: [] } }),
      "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
      "/v1/studio/models": () => ({ data: { models: [], hosts: [] } }),
      "/v1/studio/library": () => ({ data: { items: [] } }),
      "/v1/studio/loras": () => ({ data: { loras: [] } }),
    });
    render(
      <Create
        initial={{ sessions: [], workflows: [code], sessionId: "s1", runs: [], takes: [] }}
      />,
    );
    const graph = await screen.findByRole("button", { name: "Graph" });
    expect(graph).toHaveProperty("disabled", true);
    expect(graph.getAttribute("title")).toBe("Code has no graph");
    expect(screen.getByRole("button", { name: "Studio", pressed: true })).toBeTruthy();
    const stills = screen.getByRole("button", { name: "Stills first" });
    const was = stills.getAttribute("aria-pressed");
    fireEvent.click(stills);
    expect(stills.getAttribute("aria-pressed")).toBe(was === "true" ? "false" : "true");
    // CD14 "Style · none"
    expect(await screen.findByText("No styles")).toBeTruthy();
  });
});

describe("CD15: the wait bar", () => {
  it("Change, Fix with its guess, Stop and Render; after 3 rounds only Render", () => {
    const stop = vi.fn();
    const { rerender } = render(
      <CodeWait run={run(1)} onDone={() => {}} onError={() => {}} stop={stop} />,
    );
    const field = screen.getByLabelText("Change");
    expect(field.getAttribute("placeholder")).toBe("Change");
    expect(screen.getByRole("button", { name: /^Fix\s*≈ 1k$/ })).toHaveProperty("disabled", true);
    fireEvent.change(field, { target: { value: "slower" } });
    expect(screen.getByRole("button", { name: /^Fix\s*≈ 1k$/ })).toHaveProperty("disabled", false);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /^Render/ }).textContent).toContain("0 tokens");
    rerender(<CodeWait run={run(3)} onDone={() => {}} onError={() => {}} stop={stop} />);
    expect(screen.getByLabelText("Change").getAttribute("placeholder")).toBe("3 / 3 fixes used");
    expect(screen.getByRole("button", { name: /^Fix/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /^Render/ })).toHaveProperty("disabled", false);
  });

  it("a failed shot: Change and Fix with its guess, no Render", () => {
    render(<CodeFix run={run(0)} onDone={() => {}} onError={() => {}} />);
    expect(screen.getByRole("button", { name: /^Fix\s*≈ 2k$/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Render/ })).toBeNull();
  });
});

describe("CD16: the graph loading", () => {
  it("shows node shimmers, then after 10 s Graph didn't load and Retry", async () => {
    vi.useFakeTimers();
    render(<GraphLoading />);
    expect(screen.getByRole("status", { name: "Loading the graph" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(10_000));
    vi.useRealTimers();
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Graph didn't load"),
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
