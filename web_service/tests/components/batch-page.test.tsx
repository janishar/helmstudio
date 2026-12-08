// @vitest-environment jsdom
// The batch page (plan 62 P8; RedesignPipelinesEntry P5, P6; PD8, PD10): the breadcrumb, the state as a word, Pick · N
// as the one main button, the count chips filtering the rows, the ⋯ menu (Retry failed, Run again, Copy id, Stop), a
// row's right-click menu, Run again's two choices, and every menu id listed for the Assistant (actions.json).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import rowFixture from "../../../contracts/fixtures/http/BatchRow.valid.1.json";
import { BatchRun } from "@/components/pipelines/batch";
import { ToolsContext, Registry } from "@/components/assistant/tools";
import type { S } from "@/lib/api";
import { coverage } from "./coverage";
import { answer } from "./helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/pipelines/pipelines", () => ({ followBatch: () => () => undefined }));

beforeAll(() => {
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
  push.mockReset();
});

const batch = batchFixture as unknown as S<"Batch">; // waiting, 8 done, 3 waiting, 1 failed of 12
const base = rowFixture as unknown as S<"BatchRow">;
const rows: S<"BatchRow">[] = [
  { ...base, row: 1, status: "succeeded" },
  { ...base, row: 2, status: "waiting", take_ids: [], run_id: null },
  { ...base, row: 3, status: "failed", error: "CUDA out of memory" },
];

function show() {
  answer("GET", {});
  const reg = new Registry();
  reg.setPath(`/pipelines/batches/${batch.id}`);
  render(
    <ToolsContext value={reg}>
      <BatchRun id={batch.id} initial={{ batch, page: { rows, next_cursor: null } }} />
    </ToolsContext>,
  );
  return reg;
}
const labels = () =>
  within(screen.getByRole("menu"))
    .getAllByRole("menuitem")
    .map((m) => m.querySelector(".lb")!.textContent);

describe("batch page", () => {
  it("draws the breadcrumb, the state word and Pick · N; the count chips filter the rows", () => {
    show();
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Pipelines" }).getAttribute("href")).toBe(
      "/pipelines?tab=batches",
    );
    expect(within(crumbs).getByRole("heading", { level: 1 }).textContent).toBe(batch.title);
    expect(screen.getByText("Waiting")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Pick · 3" }).getAttribute("href")).toBe(
      `/pipelines/batches/${batch.id}/review`,
    );
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 3);
    fireEvent.click(screen.getByRole("button", { name: "1 failed" }));
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 1);
    fireEvent.click(screen.getByRole("button", { name: "1 failed" }));
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 3);
  });

  it("the ⋯ menu, a row's menu and Run again's dialog; every id listed for the Assistant", async () => {
    const reg = show();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(labels()).toEqual(["Retry failed", "Run again", "Copy id", "Stop"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    const failed = within(screen.getByRole("table")).getAllByRole("row")[3];
    fireEvent.contextMenu(failed, { button: 2, clientX: 10, clientY: 10 });
    expect(labels()).toEqual(["Open row", "Open takes", "Pick", "Retry", "Copy id"]);
    const spec = reg.current()!.spec;
    const menus = [
      spec.menu!("selection")!.items,
      ...rows.map((r) => spec.menu!(String(r.row))!.items),
    ];
    expect(coverage("batches", menus).unlisted).toEqual([]);
    expect(coverage("batches", menus).noId).toEqual([]);
    // Run again: only an ended pipeline batch; here its dialog's two choices
    const ended = { ...batch, status: "done" as const };
    cleanup();
    answer("GET", {});
    const post = answer("POST", {
      "/v1/studio/batches/{batch_id}/again": () => ({ data: { ...ended, id: "nb1" } }),
    });
    render(
      <BatchRun id={batch.id} initial={{ batch: ended, page: { rows, next_cursor: null } }} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Run again/ }));
    const d = screen.getByRole("dialog", { name: /Run again/, hidden: true });
    fireEvent.click(within(d).getByRole("radio", { name: /Decide again/, hidden: true }));
    fireEvent.click(within(d).getByRole("button", { name: "Run again", hidden: true }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/pipelines/batches/nb1"));
    expect(post.mock.calls[0][1]).toMatchObject({ body: { decisions: "again" } });
  });
});
