// @vitest-environment jsdom
// Plan 49 phase 2, stacks (API 1.126; docs/mock/Gallery2.dc.html frames 1, 2 and 5; ContextMenus frame 19): the
// Stack toggle (on by default, remembered), a stack's tile (×N, Enter, double-click or ×N opens it with a chip; × or
// Esc goes back), the stack's and a version's menus, Delete N takes…, and the inspector's Versions strip. Name stacks
// (API 1.139; docs/mock/GalleryNameStacks.dc.html): on by default, one choice with Stack; the tile's shared name, Open stack,
// Names off, the chip, Esc and Back, a deleted cover read again. The lineage tests run with names off.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { NAMES_KEY, STACK_KEY } from "@/lib/takes";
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
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(NAMES_KEY, "0");
});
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

describe("Name stacks (API 1.139)", () => {
  beforeEach(() => localStorage.removeItem(NAMES_KEY));
  // three takes of one name, each its own lineage; the newest the cover; and a lone take
  const s1 = take({ title: "shot_01", created_at: "2026-11-01T00:00:00Z" });
  const s2 = take({ title: "shot_01_v2", created_at: "2026-11-02T00:00:00Z" });
  const s3 = take({ title: "shot_01_final", created_at: "2026-11-03T00:00:00Z" });
  const named = { ...s3, stack: { count: 3, name: "shot_01" } };
  const fox = {
    ...take({ title: "Fox crossing (at dawn)" }),
    stack: { count: 1, name: "Fox crossing (at dawn)" },
  };

  /** group=name: the tiles (after a delete: s2 the cover of 2); name_key: the members. */
  function serveNames() {
    const queries: Record<string, unknown>[] = [];
    const deleted: string[] = [];
    answer("GET", {
      "/v1/studio/takes": (init) => {
        const q = (init.params as { query: Record<string, unknown> }).query;
        queries.push(q);
        if (q.name_key && q.group)
          return { data: page({ ...s2, stack: { count: 2, name: "shot_01" } }) };
        if (q.name_key) return { data: page(s3, s2, s1) };
        return { data: q.group ? page(named, fox) : page() };
      },
      "/v1/studio/takes/{take_id}": () => ({ data: { ...s3, children: [] } }),
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
      "/v1/studio/tools": () => ({ data: { tools: [] } }),
    });
    answer("DELETE", {
      "/v1/studio/takes/{take_id}": (init) => {
        deleted.push((init.params as { path: { take_id: string } }).path.take_id);
        return { status: 204 };
      },
    });
    return { queries, deleted };
  }

  it("on by default: group=name, Stack not lit; the tile shows the shared name and ×N, a lone take its own", async () => {
    const { queries } = serveNames();
    render(<Gallery />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "name" }));
    expect(queries.at(-1)).not.toHaveProperty("stack");
    expect(screen.getByRole("button", { name: "Stack names" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    const stackChip = screen.getByRole("button", { name: "Stack" }) as HTMLButtonElement;
    expect([stackChip.disabled, stackChip.getAttribute("aria-pressed")]).toEqual([false, "false"]);
    const t = await findTile(s3.title);
    expect(t.querySelector("b")!.textContent).toBe("shot_01");
    expect(within(t).getByRole("img", { name: "Open stack of 3" }).textContent).toBe("×3");
    expect(tile(fox.title).querySelector("b")!.textContent).toBe("Fox crossing");
  });

  it("Stack and Stack names are one choice: either switches the other off; the lit one turns grouping off", async () => {
    // owner, 2026-12-06: "i would want to move between stack and tag right now i have to switch off one to go to other"
    const { queries } = serveNames();
    render(<Gallery />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "name" }));
    const stack = () => screen.getByRole("button", { name: "Stack" });
    const names = () => screen.getByRole("button", { name: "Stack names" });
    const lit = () => [stack().getAttribute("aria-pressed"), names().getAttribute("aria-pressed")];
    fireEvent.click(stack()); // names → stack in one click
    expect(lit()).toEqual(["true", "false"]);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack: true }));
    expect(queries.at(-1)).not.toHaveProperty("group");
    fireEvent.click(names()); // stack → names in one click
    expect(lit()).toEqual(["false", "true"]);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "name" }));
    fireEvent.click(names()); // the lit one: no grouping, and no lineage stacks coming back
    expect(lit()).toEqual(["false", "false"]);
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("group"));
    expect(queries.at(-1)).not.toHaveProperty("stack");
  });

  it("Enter opens it by name_key and kind with a chip; Esc and Back go back", async () => {
    const { queries } = serveNames();
    render(<Gallery initial={page(named, fox)} />);
    fireEvent.keyDown(tile(s3.title), { key: "Enter" });
    await waitFor(() =>
      expect(queries.at(-1)).toMatchObject({ name_key: "shot_01", kind: "image" }),
    );
    expect(queries.at(-1)).not.toHaveProperty("group");
    expect(screen.getByRole("button", { name: "Close stack" }).textContent).toBe("Stack · shot_01");
    expect(await findTile(s1.title)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close stack" })).toBeNull());
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "name" }));
    expect(queries.at(-1)).not.toHaveProperty("name_key");
    fireEvent.click(within(await findTile(s3.title)).getByRole("img", { name: /Open stack/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Close stack" })).toBeTruthy());
    history.back();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close stack" })).toBeNull());
    expect(queries.at(-1)).not.toHaveProperty("name_key");
  });

  it("its menu: Open stack and Names off lead; Open stack opens it, Names off turns names off for the Gallery", async () => {
    const { queries } = serveNames();
    render(<Gallery initial={page(named, fox)} />);
    fireEvent.contextMenu(tile(s3.title), { button: 2, clientX: 10, clientY: 10 });
    await waitFor(() => expect(labels()).toContain("Open stack"));
    expect(labels().slice(0, 2)).toEqual(["Open stack", "Names off"]);
    expect(document.querySelector(".cm")!.textContent).toContain("shot_01 ×3");
    fireEvent.click(screen.getByRole("menuitem", { name: /Open stack/ }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ name_key: "shot_01" }));
    fireEvent.click(screen.getByRole("button", { name: "Close stack" }));
    await waitFor(() => expect(grid().queryByTitle(s1.title)).toBeNull());
    fireEvent.contextMenu(await findTile(s3.title), { button: 2, clientX: 10, clientY: 10 });
    await act(async () => undefined);
    fireEvent.click(screen.getByRole("menuitem", { name: /Names off/ }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack: true }));
    expect(queries.at(-1)).not.toHaveProperty("group");
    expect(localStorage.getItem(NAMES_KEY)).toBe("0");
  });

  it("a deleted cover: the group is read again by name and kind, the tile stays with the new count", async () => {
    const { queries, deleted } = serveNames();
    render(<Gallery initial={page(named, fox)} />);
    fireEvent.contextMenu(tile(s3.title), { button: 2, clientX: 10, clientY: 10 });
    await act(async () => undefined);
    fireEvent.click(screen.getByRole("menuitem", { name: /^Delete/ }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this take?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleted).toEqual([s3.id]));
    await waitFor(() =>
      expect(queries).toContainEqual({
        group: "name",
        name_key: "shot_01",
        kind: "image",
        limit: 1,
      }),
    );
    const t = await findTile(s2.title);
    expect(t.querySelector("b")!.textContent).toBe("shot_01");
    expect(within(t).getByRole("img", { name: "Open stack of 2" })).toBeTruthy();
    expect(noTile(s3.title)).toBeNull();
  });

  // owner, 2026-12-06: "ui flikering" "on scroll". The server's page (read by name) stood for any first list: under
  // another list the first live read reshuffled the grid and the next page went with that page's cursor (422).
  describe("the server's first page (read by name) and paging", () => {
    let seen: (() => void) | null = null;
    beforeEach(() => {
      vi.useFakeTimers();
      seen = null;
      // the sentinel in view: its callback fires when `seen()` is called
      vi.stubGlobal(
        "IntersectionObserver",
        class {
          constructor(private cb: (es: { isIntersecting: boolean }[]) => void) {}
          observe() {
            seen = () => this.cb([{ isIntersecting: true }]);
          }
          disconnect() {
            seen = null;
          }
        },
      );
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
    const more = { ...take({ title: "Owl (at night)" }), stack: { count: 1, name: "Owl" } };
    function servePages() {
      const queries: Record<string, unknown>[] = [];
      answer("GET", {
        "/v1/studio/takes": (init) => {
          const q = (init.params as { query: Record<string, unknown> }).query;
          queries.push(q);
          if (q.cursor) return { data: page(more) };
          return { data: { takes: [named, fox], next_cursor: q.group ? "names-2" : "plain-2" } };
        },
        "/v1/studio/takes/{take_id}": () => ({ data: { ...s3, children: [] } }),
        "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
        "/v1/studio/tools": () => ({ data: { tools: [] } }),
      });
      const firsts = () => queries.filter((q) => !q.cursor && !q.name_key && !q.stack_id);
      return { queries, firsts };
    }
    const ids = () =>
      screen.getAllByRole("listitem").map((li) => li.querySelector("button")?.title ?? "");

    it("names on: it stands; only the 5 s live read reads the first page again, and it keeps the list", async () => {
      const { queries, firsts } = servePages();
      render(<Gallery initial={{ takes: [named, fox], next_cursor: "names-2" }} />);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(firsts()).toEqual([]);
      await act(async () => seen?.());
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(queries.filter((q) => q.cursor)).toEqual([
        { group: "name", cursor: "names-2", limit: 60 },
      ]);
      expect(firsts()).toHaveLength(3); // one live read per 5 s, no first-page loop
      expect(firsts().every((q) => q.group === "name")).toBe(true);
      expect(ids()).toEqual([s3.title, fox.title, more.title]);
    });

    it("names off: the viewer's own first page is read once, and never with the server page's cursor", async () => {
      localStorage.setItem(NAMES_KEY, "0");
      localStorage.setItem(STACK_KEY, "0");
      const { queries, firsts } = servePages();
      render(<Gallery initial={{ takes: [named, fox], next_cursor: "names-2" }} />);
      await act(async () => seen?.()); // the sentinel in view before the page comes
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(firsts()).toEqual([{ limit: 60 }]);
      await act(async () => seen?.());
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(queries.filter((q) => q.cursor)).toEqual([{ cursor: "plain-2", limit: 60 }]);
    });
  });

  it("every tile of the grid keeps the edges' room, a stack's or not (one row height)", async () => {
    serveNames();
    render(<Gallery initial={page(named, fox)} />);
    const room = (title: string) => tile(title).firstElementChild!.className.includes("mt-2.5");
    expect([room(s3.title), room(fox.title)]).toEqual([true, true]);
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
