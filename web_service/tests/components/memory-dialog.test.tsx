// @vitest-environment jsdom
// The Memory dialog (plan 62 PD2): Examples | Notes with counts, a line's menu (Edit, Copy, Delete ⌫), Edit in place
// sent as PATCH /memory/{item_id} (Enter saves), Note [Add] switching to Notes.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryDialog } from "@/components/pipelines/memory";
import type { S } from "@/lib/api";
import { answer } from "./helpers";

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
});

const item = (id: string, kind: S<"MemoryItem">["kind"], text: string): S<"MemoryItem"> =>
  ({
    id,
    kind,
    pipeline_id: "p1",
    key: null,
    text,
    kept: [],
    rejected: [],
    agreed: null,
    source: { kind: "user", batch_id: null, row: null, node: null, visit: null },
    created_at: "2026-12-08T10:00:00Z",
    updated_at: "2026-12-08T10:00:00Z",
  }) as unknown as S<"MemoryItem">;

describe("Memory dialog (PD2)", () => {
  it("tabs with counts, Edit in place as PATCH, Add switches to Notes", async () => {
    const items = [
      item("00000000-0000-4000-8000-000000000001", "judge_example", "Fox centred beats fox sharp"),
      item("00000000-0000-4000-8000-000000000002", "note", "Mara wears the yellow coat"),
    ];
    answer("GET", {
      "/v1/studio/memory": () => ({ data: { items, counts: { judge_example: 1, note: 1 } } }),
    });
    const patch = answer("PATCH", {
      "/v1/studio/memory/{item_id}": () => ({ data: items[0] }),
    });
    const post = answer("POST", { "/v1/studio/memory": () => ({ status: 201, data: items[1] }) });
    render(<MemoryDialog open onClose={() => undefined} pipelineId="p1" title="Still to clip" />);
    const d = screen.getByRole("dialog", { name: "Memory · Still to clip", hidden: true });
    expect(await within(d).findByText("2/500")).toBeTruthy();
    expect(within(d).getByRole("tab", { name: "Examples 1", hidden: true })).toBeTruthy();
    const line = within(d)
      .getByText(/Fox centred beats fox sharp/)
      .closest("li")!;
    fireEvent.contextMenu(line, { button: 2, clientX: 10, clientY: 10 });
    const labels = within(screen.getByRole("menu"))
      .getAllByRole("menuitem")
      .map((m) => m.querySelector(".lb")!.textContent);
    expect(labels).toEqual(["Edit", "Copy", "Delete"]);
    fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /Edit/ }));
    const box = within(d).getByRole("textbox", { name: "Edit", hidden: true });
    fireEvent.change(box, { target: { value: "Fox centred wins" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0][1]).toMatchObject({
      params: { path: { item_id: items[0].id } },
      body: { text: "Fox centred wins" },
    });
    fireEvent.change(within(d).getByLabelText("Add a note"), { target: { value: "No text" } });
    fireEvent.click(within(d).getByRole("button", { name: "Add", hidden: true }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        within(d).getByRole("tab", { name: "Notes 1", hidden: true }).getAttribute("aria-selected"),
      ).toBe("true"),
    );
  });
});
