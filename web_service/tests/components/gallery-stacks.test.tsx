// @vitest-environment jsdom
// Plan 49 phase 2, stacks (API 1.126; docs/mock/Gallery2.dc.html frames 1, 2 and 5; ContextMenus frame 19): the
// Stack toggle (on by default, remembered), a stack's tile (×N, Enter, double-click or ×N opens it with a chip; × or
// Esc goes back), the stack's and a version's menus, Delete N takes…, and the inspector's Versions strip.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { STACK_KEY } from "@/lib/takes";
import { openTakeDialog, TakeDialogs } from "@/components/take/dialogs";
import { answer, take } from "./helpers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/gallery",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
beforeEach(() => localStorage.clear());
afterEach(() => {
  history.replaceState(null, ""); // no stack history step leaks into the next test
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { Gallery, memberLine, versionLabel } = await import("@/components/gallery/gallery");
type Take = S<"Take">;
const page = (...takes: Take[]): S<"TakePage"> => ({ takes, next_cursor: null });

// a stack of three: the reference, its edit and its upscale (the cover); and a lone take
const ref = take({ title: "Toy repair shop (The cozy toy repair shop at dusk)" });
const edit = take({
  title: "Toy repair shop",
  source: "tool",
  stack_id: ref.id,
  parents: [ref.id],
});
const up = take({
  title: "Toy repair shop · 1280×736",
  stack_id: ref.id,
  parents: [edit.id],
  made_with: { workflow_id: "upscale", workflow_title: "Upscale", inputs: {} } as S<"MadeWith">,
});
const cover = { ...up, stack: { count: 3 } };
const lone = { ...take({ title: "Fox crossing" }), stack: { count: 1 } };

/** Serves the list (a stack_id query: its members, oldest first), PATCH and DELETE; returns every list query. */
function serve() {
  const queries: Record<string, unknown>[] = [];
  const deleted: string[] = [];
  const patched: Record<string, unknown>[] = [];
  answer("GET", {
    "/v1/studio/takes": (init) => {
      const q = (init.params as { query: Record<string, unknown> }).query;
      queries.push(q);
      if (q.stack_id && q.stack) return { data: page() };
      if (q.stack_id === lone.stack_id) return { data: page(lone) };
      return { data: q.stack_id ? page(ref, edit, up) : page(cover, lone) };
    },
    "/v1/studio/takes/{take_id}": () => ({ data: { ...lone, children: [] } }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    "/v1/studio/tools": () => ({ data: { tools: [] } }),
  });
  answer("PATCH", {
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      patched.push({ id, ...(init.body as object) });
      return { data: [ref, edit, up, lone].find((t) => t.id === id) };
    },
  });
  answer("DELETE", {
    "/v1/studio/takes/{take_id}": (init) => {
      deleted.push((init.params as { path: { take_id: string } }).path.take_id);
      return { status: 204 };
    },
  });
  return { queries, deleted, patched };
}

/** A tile in the grid (the Versions strip carries the same titles). */
const grid = () => within(screen.getByRole("list", { name: "Takes" }));
const tile = (title: string) => grid().getByTitle(title);
const findTile = (title: string) => grid().findByTitle(title);
const noTile = (title: string) => grid().queryByTitle(title);

const labels = () =>
  [...document.querySelectorAll(".cm [data-lv] .lb")].map((x) => x.textContent ?? "");

describe("Stacks (plan 49 phase 2)", () => {
  it("Stack is on by default and remembered off; the list sends stack only while on", async () => {
    const { queries } = serve();
    const { unmount } = render(<Gallery />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack: true }));
    const toggle = screen.getByRole("button", { name: "Stack" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("stack"));
    expect(localStorage.getItem(STACK_KEY)).toBe("0");
    unmount();
    render(<Gallery />);
    expect(screen.getByRole("button", { name: "Stack" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("a stack's tile shows ×N; Enter opens it with a chip; × and Esc go back", async () => {
    const { queries } = serve();
    render(<Gallery initial={page(cover, lone)} />);
    const cover1 = tile(cover.title);
    expect(within(cover1).getByRole("img", { name: "Open stack of 3" }).textContent).toBe("×3");
    expect(within(tile(lone.title)).queryByRole("img", { name: /Open stack/ })).toBeNull();
    fireEvent.keyDown(cover1, { key: "Enter" });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack_id: ref.id }));
    expect(queries.at(-1)).not.toHaveProperty("stack");
    const chip = screen.getByRole("button", { name: "Close stack" });
    expect(chip.textContent).toBe("Stack · Toy repair shop");
    // the members say what they are: Up and Edit · time
    expect(await findTile(edit.title)).toBeTruthy();
    expect(tile(edit.title).querySelector("small")!.textContent).toMatch(/^Edit · /);
    fireEvent.click(chip);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack: true }));
    expect(queries.at(-1)).not.toHaveProperty("stack_id");
    // ×N opens it too; Esc goes back
    fireEvent.click(within(await findTile(cover.title)).getByRole("img", { name: /Open stack/ }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack_id: ref.id }));
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close stack" })).toBeNull());
    // the browser's Back closes an opened stack and stays in the Gallery (owner, 2026-11-30)
    fireEvent.click(within(await findTile(cover.title)).getByRole("img", { name: /Open stack/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Close stack" })).toBeTruthy());
    history.back();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close stack" })).toBeNull());
    expect(queries.at(-1)).not.toHaveProperty("stack_id");
  });

  it("a stack's menu: the cover's, then Open stack, Star all, Add all to timeline, Delete 3 takes…", async () => {
    const { deleted, patched } = serve();
    render(<Gallery initial={page(cover, lone)} />);
    fireEvent.contextMenu(tile(cover.title), { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Open stack"));
    const l = labels();
    expect(l.slice(l.indexOf("Open stack"))).toEqual([
      "Open stack",
      "Star all",
      "Add all to timeline",
      "Delete 3 takes…",
    ]);
    expect(l).not.toContain("Delete");
    expect(document.querySelector(".cm")!.textContent).toContain(`${cover.title} ×3`);
    fireEvent.click(screen.getByRole("menuitem", { name: /Star all/ }));
    await waitFor(() =>
      expect(patched.map((p) => p.id).sort()).toEqual([ref.id, edit.id, up.id].sort()),
    );
    expect(patched.every((p) => p.starred === true)).toBe(true);

    fireEvent.contextMenu(tile(cover.title), { button: 2, clientX: 10, clientY: 10 });
    await act(async () => undefined); // the menu's offers load
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete 3 takes/ }));
    const dialog = await screen.findByRole("dialog", { name: "Delete 3 takes?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted.sort()).toEqual([ref.id, edit.id, up.id].sort()));
    // the stack read again: none left, its tile goes
    await waitFor(() => expect(noTile(cover.title)).toBeNull());
    expect(tile(lone.title)).toBeTruthy();
  });

  it("a stack's menu acts on the members that match the list's filters, as its count does", async () => {
    const { queries, patched } = serve();
    render(<Gallery initial={page(cover, lone)} batch={{ id: "b1", title: "Batch" }} />);
    fireEvent.contextMenu(tile(cover.title), { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Star all"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Star all/ }));
    await waitFor(() => expect(patched).toHaveLength(3));
    expect(queries).toContainEqual({ batch_id: "b1", stack_id: ref.id, limit: 200 });
  });

  it("a version in an opened stack offers Make cover (not on the cover); Stack off offers Show in stack", async () => {
    const { patched, queries } = serve();
    render(<Gallery initial={page(cover, lone)} />);
    fireEvent.doubleClick(tile(cover.title));
    const member = await findTile(edit.title);
    fireEvent.contextMenu(member, { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Make cover"));
    expect(labels()).not.toContain("Open stack");
    fireEvent.click(screen.getByRole("menuitem", { name: /Make cover/ }));
    await waitFor(() => expect(patched).toContainEqual({ id: edit.id, cover: true }));
    act(closeMenu);
    // now the edit is the cover: it offers no Make cover, the upscale does
    fireEvent.contextMenu(tile(edit.title), { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Delete"));
    expect(labels()).not.toContain("Make cover");
    act(closeMenu);
    fireEvent.contextMenu(tile(up.title), { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Make cover"));
    act(closeMenu);

    fireEvent.click(screen.getByRole("button", { name: "Close stack" }));
    fireEvent.click(screen.getByRole("button", { name: "Stack" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("stack"));
    fireEvent.contextMenu(await findTile(lone.title), { button: 2, clientX: 10, clientY: 10 });
    await act(async () => undefined);
    fireEvent.click(screen.getByRole("menuitem", { name: /Show in stack/ }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack_id: lone.stack_id }));
  });

  it("the Versions strip is the take's stack, oldest first; a click shows one", async () => {
    const { queries } = serve();
    render(<Gallery initial={page(cover, lone)} />);
    render(<TakeDialogs />);
    const strip = await screen.findByRole("group", { name: "Versions" });
    expect(queries).toContainEqual({ stack_id: ref.id, order: "oldest", limit: 200 });
    expect(
      within(strip)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Toy repair shop", "Edit", "Up"]);
    expect(within(strip).getAllByRole("button")[2].getAttribute("aria-pressed")).toBe("true");
    // plan 56: an upscale has Compare with original beside Versions
    fireEvent.click(screen.getByRole("button", { name: "Compare with original" }));
    expect(await screen.findByRole("dialog", { name: "Compare with original" })).toBeTruthy();
    act(() => openTakeDialog(null));
    // a stack of the take alone shows no strip
    fireEvent.click(tile(lone.title));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Versions" })).toBeNull());
    expect(screen.queryByRole("button", { name: "Compare with original" })).toBeNull();
    expect(queries).toContainEqual({ stack_id: lone.stack_id, order: "oldest", limit: 200 });
  });
});

// plan 49 phase 3 (API 1.126): a Magic name's last part labels a version ("Toy shop · Front": Front)
it("a Magic view is labelled by its name; a take without a mark by its short name", () => {
  const board = { kind: "magic" as const, id: ref.id, title: "Toy shop board" };
  const front = take({ title: "Toy repair shop · Front", place: board });
  expect([versionLabel(front), versionLabel(edit), versionLabel(ref)]).toEqual([
    "Front",
    "Edit",
    "Toy repair shop",
  ]);
  expect(memberLine(front)).toMatch(/^Front · /);
});
