// @vitest-environment jsdom
// alpha.5 items 12 and 14, plan 62 TD2: a Sequences row's ⋯ › Clone makes "<name> clone" and opens it;
// a sequence's name follows its session's `session` events while nobody chose it (a typed name stays).
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Sequences } from "@/components/timeline/dialogs";
import { act } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { giveName } from "@/components/name-dialog";
import type { S } from "@/lib/api";
import { retitled } from "@/lib/timeline";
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
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const tl = {
  id: "t1",
  name: "The Last Tide",
  title_source: "user",
  named_by: null,
} as S<"Timeline">;

it("the open sequence's ⋯ › Clone posts from_timeline_id and opens the clone (TD2)", async () => {
  answer("GET", {
    "/v1/studio/timelines": () => ({ data: { timelines: [{ ...tl, clips: 2, duration_s: 4 }] } }),
  });
  const post = answer("POST", {
    "/v1/studio/timelines": () => ({
      status: 201,
      data: { ...tl, id: "t2", name: "The Last Tide clone" },
    }),
  });
  const onOpen = vi.fn();
  const onClose = vi.fn();
  render(
    <Sequences
      open
      onClose={onClose}
      current={tl}
      onOpen={onOpen}
      onNew={vi.fn()}
      onRenamed={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "The Last Tide: menu" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Clone/ }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith("t2"));
  expect(post.mock.calls[0][1]).toEqual({ body: { from_timeline_id: "t1" } });
  expect(onClose).toHaveBeenCalled();
});

it("a clone that fails says why and opens nothing", async () => {
  answer("GET", {
    "/v1/studio/timelines": () => ({ data: { timelines: [{ ...tl, clips: 2, duration_s: 4 }] } }),
  });
  answer("POST", {});
  const onOpen = vi.fn();
  render(
    <Sequences
      open
      onClose={vi.fn()}
      current={tl}
      onOpen={onOpen}
      onNew={vi.fn()}
      onRenamed={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "The Last Tide: menu" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /Clone/ }));
  await screen.findByText("Not found.");
  expect(onOpen).not.toHaveBeenCalled();
});

it("retitled: prompt then model replace a default name; a typed or model name stays", () => {
  const untitled = { name: "Untitled sequence", title_source: "default", named_by: null } as const;
  const p = retitled(untitled, { title: "Shot a", title_source: "prompt", named_by: null });
  expect(p).toEqual({ name: "Shot a", title_source: "prompt", named_by: null });
  const m = retitled(p!, { title: "Red fox at dusk", title_source: "model", named_by: "Fake" });
  expect(m).toEqual({ name: "Red fox at dusk", title_source: "model", named_by: "Fake" });
  expect(retitled(m!, { title: "Shot a", title_source: "prompt", named_by: null })).toBeUndefined();
  const mine = { name: "Mine", title_source: "user", named_by: null } as const;
  expect(
    retitled(mine, { title: "Red fox", title_source: "model", named_by: "Fake" }),
  ).toBeUndefined();
});

it("a sequence row's menu (Menus 1.11, TD2): Open, Rename, Clone, Export… on the open one, Delete… with its confirm", async () => {
  const other = { id: "t2", name: "Fox teaser", clips: 2, duration_s: 9 };
  answer("GET", {
    "/v1/studio/timelines": () => ({
      data: { timelines: [{ ...tl, clips: 3, duration_s: 12 }, other] },
    }),
  });
  const patch = answer("PATCH", {
    "/v1/studio/timelines/{timeline_id}": () => ({ data: { ...other, name: "Fox cut" } }),
  });
  const del = answer("DELETE", { "/v1/studio/timelines/{timeline_id}": () => ({ status: 204 }) });
  const onExport = vi.fn();
  const onDeleted = vi.fn();
  render(
    <Sequences
      open
      onClose={vi.fn()}
      current={tl}
      onOpen={vi.fn()}
      onNew={vi.fn()}
      onRenamed={vi.fn()}
      onDeleted={onDeleted}
      onExport={onExport}
    />,
  );
  const row = await screen.findByRole("button", { name: /^Fox teaser(?!:)/ });
  fireEvent.contextMenu(row, { button: 2, clientX: 10, clientY: 10 });
  const items = () => screen.getAllByRole("menuitem");
  expect(items().map((b) => b.querySelector(".lb")!.textContent)).toEqual([
    "Open",
    "Rename",
    "Clone",
    "Export…",
    "Delete…",
  ]);
  expect(screen.getByRole("menuitem", { name: /Export…/ }).getAttribute("aria-disabled")).toBe(
    "true",
  );
  giveName("Fox cut");
  fireEvent.click(screen.getByRole("menuitem", { name: /Rename/ }));
  await waitFor(() => expect(patch.mock.calls[0][1]).toMatchObject({ body: { name: "Fox cut" } }));
  fireEvent.contextMenu(await screen.findByRole("button", { name: /^Fox cut(?!:)/ }), {
    button: 2,
    clientX: 10,
    clientY: 10,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: /Delete/ }));
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Delete Fox cut?" })).getByRole("button", {
      name: "Delete",
    }),
  );
  await waitFor(() => expect(del).toHaveBeenCalled());
  expect(onDeleted).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByRole("button", { name: /^Fox cut(?!:)/ })).toBeNull());
  fireEvent.contextMenu(screen.getByRole("button", { name: /^The Last Tide(?!:)/ }), {
    button: 2,
    clientX: 10,
    clientY: 10,
  });
  fireEvent.click(screen.getByRole("menuitem", { name: /Export…/ }));
  expect(onExport).toHaveBeenCalled();
});

it("plan 63 TD2: a sequence row starts with its first clip's picture, an empty box without one", async () => {
  answer("GET", {
    "/v1/studio/timelines": () => ({
      data: {
        timelines: [
          { ...tl, clips: 3, duration_s: 12, thumb_url: "https://files.test/t1.webp" },
          { id: "t2", name: "Fox teaser", clips: 0, duration_s: 0, thumb_url: null },
        ],
      },
    }),
  });
  render(
    <Sequences
      open
      onClose={vi.fn()}
      current={tl}
      onOpen={vi.fn()}
      onNew={vi.fn()}
      onRenamed={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
  const row = (await screen.findByText("Fox teaser")).closest("button")!;
  expect(row.querySelector("img")).toBeNull();
  const first = screen.getByText("The Last Tide").closest("button")!;
  expect(first.querySelector("img")!.getAttribute("src")).toBe("https://files.test/t1.webp");
});
