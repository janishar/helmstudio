// @vitest-environment jsdom
// The owner's second-round answers on the pipeline screens: the title menu (Rename, All pipelines; Q4), a judge's
// checkpoints folded under one line that opens on click (Q8), saved positions kept unless crowded (Q10), and the
// Pipelines panel's ⋯ menu holding Rename and Delete (Q12).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import execFixture from "../../../contracts/fixtures/http/RowExecution.valid.2.json";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import pipelineFixture from "../../../contracts/fixtures/http/Pipeline.valid.1.json";
import { Execution } from "@/components/pipelines/execution";
import { Pipelines } from "@/components/pipelines/pipelines";
import type { CanvasProps } from "@/components/pipelines/canvas";
import { api, type S } from "@/lib/api";
import { needsLayout } from "@/lib/pipeline-run";
import type { PDoc } from "@/lib/pipeline";
import { answer } from "./helpers";
import { coverage } from "./coverage";
import { Registry, ToolsContext } from "@/components/assistant/tools";

const canvas: CanvasProps[] = [];
vi.mock("next/dynamic", () => ({
  default: () => (p: CanvasProps) => {
    canvas.push(p);
    return null;
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/shell", () => ({ useUser: () => ({ name: "Ada" }) }));
vi.stubGlobal(
  "EventSource",
  class {
    addEventListener() {}
    close() {}
  },
);

beforeAll(() => {
  HTMLElement.prototype.hidePopover ??= () => undefined;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  canvas.length = 0;
});

const exec = execFixture as unknown as S<"RowExecution">;
const batch = batchFixture as unknown as S<"Batch">;
type Step = S<"RowExecution">["steps"][number];

/** The fixture's judge (step 4, its verdict) with its submit and wait before it and its route after. */
function judged(): S<"RowExecution"> {
  const [inputs, submit, wait, verdict] = exec.steps;
  const part = (step: number, p: Step["part"], over: Partial<Step> = {}): Step => ({
    ...verdict,
    step,
    part: p,
    decision: undefined,
    memory: undefined,
    what: `judge ${p}`,
    changed: [],
    status: "finished",
    ...over,
  });
  return {
    ...exec,
    steps: [
      inputs,
      submit,
      wait,
      part(4, "submit"),
      part(5, "wait"),
      { ...verdict, step: 6, status: "finished" },
      part(7, "route", { changed: ["judge.picked"] }),
      part(8, "apply", { node: "rewrite", status: "current" }),
    ],
  };
}

describe("Execution", () => {
  it("P5, P8: the breadcrumb with the row's stepper, attempts as tabs, a step's menu (PD10)", async () => {
    answer("GET", { "/v1/studio/hosts": () => ({ data: { hosts: [] } }) });
    const b = { ...batch, pipeline_id: pipelineFixture.id };
    const reg = new Registry();
    reg.setPath(`/pipelines/batches/${exec.batch_id}/rows/${exec.row}`);
    render(
      <ToolsContext value={reg}>
        <Execution batch={b} initial={{ ...exec, attempts: 2, attempt: 2 }} />
      </ToolsContext>,
    );
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(
      within(crumbs)
        .getAllByRole("link")
        .map((l) => l.getAttribute("href")),
    ).toEqual([
      "/pipelines?tab=batches",
      `/pipelines/${pipelineFixture.id}`,
      `/pipelines/batches/${exec.batch_id}`,
    ]);
    expect(within(crumbs).getByRole("heading", { level: 1 }).textContent).toBe(`Row ${exec.row}`);
    expect(screen.getByRole("tab", { name: "Attempt 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    // a step's right-click: Show state, Retry from here, Copy state
    const first = screen.getByRole("button", { name: /^Step 1: / }).closest("tr")!;
    fireEvent.contextMenu(first, { button: 2, clientX: 10, clientY: 10 });
    const labels = within(screen.getByRole("menu"))
      .getAllByRole("menuitem")
      .map((m) => m.querySelector(".lb")!.textContent);
    expect(labels).toEqual(["Show state", "Retry from here", "Copy state"]);
    const menus = exec.steps.map((t) => reg.current()!.spec.menu!(String(t.step))!.items);
    expect(coverage("batches", menus).unlisted).toEqual([]);
  });

  it("folds a judge's checkpoints under one line that opens on click", () => {
    answer("GET", { "/v1/studio/hosts": () => ({ data: { hosts: [] } }) });
    const { container } = render(<Execution batch={batch} initial={judged()} />);
    const names = () =>
      [...container.querySelectorAll("tbody tr td:nth-child(2)")].map((t) => t.textContent);
    expect(names()).toEqual(["Inputs", "Step 1 · submit", "Step 1 · wait", "Judge", "Write"]);
    const head = screen.getByRole("button", { name: /^Judge, steps 4 to 7/ });
    expect(head.textContent).toBe("4–7");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(head);
    expect(names()).toEqual([
      "Inputs",
      "Step 1 · submit",
      "Step 1 · wait",
      "Judge",
      "submit",
      "wait",
      "verdict · memory read 1",
      "route",
      "Write",
    ]);
    // each checkpoint is still a step to pick (and to retry from)
    fireEvent.click(screen.getByRole("button", { name: "Step 5: wait" }));
    expect(screen.getByText(/Judge · wait · step 5/)).toBeTruthy();
  });

  it("keeps saved positions unless cards overlap or sit off-screen", () => {
    const at = (x: number, y: number) => ({ x, y });
    const placed = (ps: { x: number; y: number }[]) =>
      ({
        ...exec.pipeline,
        nodes: Object.fromEntries(
          Object.entries(exec.pipeline.nodes).map(([id, n], i) => [id, { ...n, position: ps[i] }]),
        ),
      }) as PDoc;
    const grid = Object.keys(exec.pipeline.nodes).map((_, i) => at((i % 4) * 220, (i >> 2) * 200));
    expect(needsLayout(exec.pipeline as PDoc)).toBe(true); // none saved
    expect(needsLayout(placed(grid))).toBe(false);
    expect(needsLayout(placed([grid[0], at(40, 30), ...grid.slice(2)]))).toBe(
      true, // the first two overlap
    );
    expect(needsLayout(placed([...grid.slice(0, -1), at(9000, 0)]))).toBe(true); // off-screen
    answer("GET", { "/v1/studio/hosts": () => ({ data: { hosts: [] } }) });
    render(<Execution batch={batch} initial={{ ...exec, pipeline: placed(grid) }} />);
    expect(canvas.at(-1)!.doc.nodes.judge.position).toEqual(grid[3]);
  });
});

describe("Pipelines panel (PD1)", () => {
  it("shows Run and Open; Duplicate, Rename and Delete… in the ⋯ menu", () => {
    answer("GET", {});
    render(
      <Pipelines
        initial={{ batches: [], next_cursor: null }}
        pipelines={[pipelineFixture as unknown as S<"Pipeline">]}
        workflows={[]}
      />,
    );
    const aside = screen.getByRole("complementary", { name: "Selected pipeline" });
    const shown = within(aside)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(shown).toEqual(expect.arrayContaining([expect.stringMatching(/^Run /), "Open"]));
    expect(shown).not.toContain("Rename");
    // plan 46: the ⋯ button opens the shared menu (the right-click's and the Assistant's too)
    fireEvent.click(within(aside).getByRole("button", { name: /^More for / }));
    const menu = screen.getByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((m) => m.querySelector(".lb")!.textContent),
    ).toEqual(["Open", "Run…", "Duplicate", "Rename", "Delete…"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Rename/ }));
    expect(screen.getByRole("dialog", { name: "Rename pipeline", hidden: true })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New pipeline" })).toBeTruthy();
  });
});

describe("P2: a batch row's menu", () => {
  it("Open, Pick, Retry failed, Pause, Run again, Copy id, Stop; greyed with why", async () => {
    answer("GET", {});
    const write = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText: write } });
    const b = {
      ...batch,
      status: "done" as const,
      counts: { ...batch.counts, waiting: 0, failed: 0 },
    };
    render(
      <Pipelines
        initial={{ batches: [b], next_cursor: null }}
        pipelines={[pipelineFixture as unknown as S<"Pipeline">]}
        workflows={[]}
        tab="batches"
      />,
    );
    const row = screen.getByText(b.title, { selector: "td *, td" }).closest("tr")!;
    fireEvent.contextMenu(row, { button: 2, clientX: 10, clientY: 10 });
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((m) => m.querySelector(".lb")!.textContent)).toEqual([
      "Open",
      "Pick",
      "Retry failed",
      "Pause",
      "Run again",
      "Copy id",
      "Stop",
    ]);
    const off = items.map((m) => m.getAttribute("aria-disabled") === "true");
    expect(off).toEqual([false, true, true, true, false, false, true]);
    fireEvent.click(items[5]);
    await waitFor(() => expect(write).toHaveBeenCalledWith(b.id));
  });
});
