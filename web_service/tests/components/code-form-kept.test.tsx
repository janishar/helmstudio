// @vitest-environment jsdom
// alpha.11: Create's code shot form (style, texts, length…) is kept when you go to another page during a run and
// come back on the same session (lib/workflow.ts leftForm), never reset to the defaults; the Length popup offers 15 s.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import codeWorkflows from "../../../contracts/fixtures/registry/code.workflows.valid.json";
import { Create } from "@/components/create/create";
import type { S } from "@/lib/api";
import { leftForm } from "@/lib/workflow";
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
  globalThis.requestAnimationFrame ??= (f: FrameRequestCallback) =>
    setTimeout(() => f(0), 0) as unknown as number;
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const code = {
  ...codeWorkflows.workflows[0],
  node_schemas: {},
  source: "template",
} as unknown as S<"Workflow">;
const style = (name: string, title: string) => ({
  pack: "code-styles",
  name,
  version: "1.0.0",
  title,
  dim: "2d",
  for: "Titles",
  thumb_url: "/files/t.webp",
  options: [],
  inputs: [],
  sound: [],
  texts: [],
});

function start() {
  answer("GET", {
    "/v1/studio/sessions/{session_id}/runs": () => ({ data: { runs: [] } }),
    "/v1/studio/sessions/{session_id}/takes": () => ({ data: { takes: [] } }),
    "/v1/studio/library": () => ({ data: { items: [] } }),
    "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/models": () => ({ data: { models: [], hosts: [] } }),
    "/v1/studio/code/styles": () => ({
      data: {
        styles: [style("cutline", "Cutline"), style("brushtale", "Brushtale")],
        packs: [
          { name: "code-styles", title: "Code styles", version: "1.0.0", origin: "built_in" },
        ],
        recent: [],
      },
    }),
  });
  answer("POST", { "/v1/studio/code/plan": () => ({ status: 422, data: { detail: "no" } }) });
  render(
    <Create
      initial={{
        sessions: [],
        workflows: [code],
        sessionId: "s1",
        runs: [
          {
            id: "r1",
            session_id: "s1",
            workflow_id: code.id,
            inputs: {},
            status: "running",
            progress: null,
            error: null,
            outputs: [],
            host: "mac",
          } as unknown as S<"Run">,
        ],
        takes: [],
      }}
    />,
  );
}

const lengthChip = () => document.querySelector<HTMLElement>('[aria-controls="code-length"]')!;

describe("Create: the code form", () => {
  it("keeps its length over going to another page and back; 15 s is a pick", async () => {
    start();
    await waitFor(() => expect(lengthChip().textContent).toBe("10 s"));
    fireEvent.click(lengthChip());
    fireEvent.click(screen.getByRole("button", { name: "15 s", hidden: true }));
    expect(lengthChip().textContent).toBe("15 s");
    expect((leftForm.current?.code as { style: string }).style).toBeTruthy();
    cleanup(); // another page
    start();
    await waitFor(() => expect(lengthChip().textContent).toBe("15 s"));
  });

  it("a reload starts from the defaults", async () => {
    start();
    await waitFor(() => expect(lengthChip()).toBeTruthy());
    fireEvent.click(lengthChip());
    fireEvent.click(screen.getByRole("button", { name: "30 s", hidden: true }));
    cleanup();
    leftForm.current = null; // a reload
    start();
    await waitFor(() => expect(lengthChip().textContent).toBe("10 s"));
  });
});
