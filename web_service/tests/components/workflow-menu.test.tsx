// @vitest-environment jsdom
// Menus 1.11: a workflow row's menu in Create's workflow picker: Open ↵, Rename, Duplicate, Delete ⌫; a template only
// opens and duplicates.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkflowPicker } from "@/components/create/workflows";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";
import { why } from "./why";

beforeAll(() => {
  HTMLElement.prototype.hidePopover ??= () => undefined;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const wf = (id: string, source = "template") =>
  ({
    id,
    title: id,
    source,
    media: "image",
    nodes: {},
    node_schemas: {},
  }) as unknown as S<"Workflow">;

it("a workflow row's menu: Open, Rename, Duplicate, Delete; a template's Rename and Delete greyed", async () => {
  const post = answer("POST", {
    "/v1/studio/workflows": () => ({ status: 201, data: wf("mine copy", "mine") }),
  });
  const onPick = vi.fn();
  const onChanged = vi.fn();
  render(
    <WorkflowPicker
      workflows={[wf("Upscale chain", "mine"), wf("Text to image")]}
      label="x"
      onPick={onPick}
      onChanged={onChanged}
      onDeleted={() => undefined}
      onError={() => undefined}
    />,
  );
  const row = (name: string) => screen.getByRole("menuitemradio", { name, hidden: true });
  fireEvent.contextMenu(row("Text to image"), { button: 2, clientX: 5, clientY: 5 });
  const labels = () =>
    screen
      .getAllByRole("menuitem", { hidden: true })
      .map((m) => m.querySelector(".lb")!.textContent);
  expect(labels()).toEqual(["Open", "Rename", "Duplicate", "Delete"]);
  const item = (n: string) => screen.getByRole("menuitem", { name: new RegExp(n), hidden: true });
  expect(why(item("Rename"))).toBe("A template is read-only");
  fireEvent.click(item("Duplicate"));
  await waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(post.mock.calls[0][1]).toEqual({ body: { based_on: "Text to image" } });
  fireEvent.contextMenu(row("Upscale chain"), { button: 2, clientX: 5, clientY: 5 });
  expect(item("Rename").getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(item("Open"));
  expect(onPick).toHaveBeenCalledWith("Upscale chain");
});
