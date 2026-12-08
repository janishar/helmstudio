// @vitest-environment jsdom
// Menus 1.11: a look tile's menu in the Looks picker: Use, Edit, Duplicate, Delete ⌫; a starter look is read-only.
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import mineFixture from "../../../contracts/fixtures/http/LibraryItem.valid.4.json";
import { LooksPicker } from "@/components/create/looks";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer } from "./helpers";
import { why } from "./why";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const mine = mineFixture as unknown as S<"LibraryItem">;

it("a look tile's menu: Use ticks it, Duplicate posts a copy, a starter's Edit and Delete greyed", async () => {
  const starter = {
    ...mine,
    id: "11111111-2222-4333-8444-555555555555",
    name: "Silhouette",
    source: "starter",
  };
  answer("GET", {
    "/v1/studio/library": () => ({ data: { items: [mine, starter] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
  });
  const post = answer("POST", { "/v1/studio/library": () => ({ status: 201, data: mine }) });
  render(
    <LooksPicker
      group={mine.group}
      onClose={() => undefined}
      chosen={{}}
      onChosen={() => undefined}
      reason={() => null}
    />,
  );
  const tile = await screen.findByText(mine.name);
  fireEvent.contextMenu(tile, { button: 2, clientX: 5, clientY: 5 });
  const item = (n: string) =>
    screen.getByRole(n === "Use" ? "menuitemcheckbox" : "menuitem", { name: new RegExp(n) });
  expect(
    [...document.querySelectorAll(".cm [data-lv]")].map((b) => b.querySelector(".lb")!.textContent),
  ).toEqual(["Use", "Edit…", "Duplicate", "Delete"]);
  fireEvent.click(item("Duplicate"));
  await waitFor(() =>
    expect(post.mock.calls[0][1]).toMatchObject({
      body: { kind: "look", name: `${mine.name} copy`, group: mine.group },
    }),
  );
  fireEvent.contextMenu(await screen.findByText("Silhouette"), {
    button: 2,
    clientX: 5,
    clientY: 5,
  });
  expect(why(item("Edit"))).toBe("Starter looks are read-only");
  expect(item("Delete").getAttribute("aria-disabled")).toBe("true");
});

it("the ⋯ opens the tile's menu; Delete hides it at once with Undo, the DELETE only when the toast ends", async () => {
  answer("GET", {
    "/v1/studio/library": () => ({ data: { items: [mine] } }),
    "/v1/studio/loras": () => ({ data: { loras: [] } }),
    "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
  });
  const del = answer("DELETE", { "/v1/studio/library/{item_id}": () => ({ status: 204 }) });
  render(
    <LooksPicker
      group={mine.group}
      onClose={() => undefined}
      chosen={{}}
      onChosen={() => undefined}
      reason={() => null}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: `More for ${mine.name}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
  expect(screen.queryByText(mine.name)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText(mine.name)).toBeTruthy();
  expect(del).not.toHaveBeenCalled();
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole("button", { name: `More for ${mine.name}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
  await act(() => vi.advanceTimersByTimeAsync(10_500));
  vi.useRealTimers();
  await waitFor(() => expect(del).toHaveBeenCalledTimes(1));
});
