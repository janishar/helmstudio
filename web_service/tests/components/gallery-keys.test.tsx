// @vitest-environment jsdom
// Plan 62 P3 (RedesignCreate S8, S10, S11; RedesignCards 2.3, 2.4): the card's corners and its ⋯ on hover, select
// mode's floating bar with Delete and Undo, the Gallery's keys (S, ⌫, ⌘A, arrows) and the empty Gallery.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { answer, take, video } from "./helpers";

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

afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { Gallery } = await import("@/components/gallery/gallery");
type Take = S<"Take">;
const page = (...takes: Take[]): S<"TakePage"> => ({ takes, next_cursor: null });

function serve() {
  const deleted: string[] = [];
  const patched: unknown[] = [];
  answer("GET", {
    "/v1/studio/takes": () => ({ data: page() }),
    "/v1/studio/takes/{take_id}": () => ({ status: 404, error: { detail: "Not found." } }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
  });
  answer("DELETE", {
    "/v1/studio/takes/{take_id}": (init) => {
      deleted.push((init.params as { path: { take_id: string } }).path.take_id);
      return { status: 204 };
    },
  });
  answer("PATCH", {
    "/v1/studio/takes/{take_id}": (init) => {
      patched.push(init.body);
      return { data: { ...a, starred: true } };
    },
  });
  return { deleted, patched };
}
const a = video(5, 24, { title: "Fox at dusk", starred: false });
const b = take({ title: "Snow owl" });
const grid = () => within(screen.getByRole("list", { name: "Takes" }));
const card = (title: string) => grid().getByTitle(title);
const key = (k: string, more: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(document.body, { key: k, ...more });

describe("Gallery (plan 62 P3)", () => {
  it("a card's corners: the length bottom right; its ⋯ opens the take's menu (Cards 2.3, 2.4)", async () => {
    serve();
    render(<Gallery initial={page(a, b)} />);
    expect(card(a.title).textContent).toContain("5.0 s");
    fireEvent.click(grid().getByRole("button", { name: `More for ${a.title}` }));
    await waitFor(() =>
      expect(screen.getAllByRole("menuitem", { hidden: true }).length).toBeGreaterThan(3),
    );
    expect(document.querySelector(".cm")!.textContent).toContain("Rename");
  });

  it("S stars the take shown; ⌫ hides it with Undo, the DELETE goes when the toast closes", async () => {
    const { deleted, patched } = serve();
    render(<Gallery initial={page(a, b)} />);
    key("s");
    await waitFor(() => expect(patched).toEqual([{ starred: true }]));
    key("Backspace");
    await waitFor(() => expect(grid().queryByTitle(a.title)).toBeNull());
    expect(screen.getByText("Deleted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(card(a.title)).toBeTruthy();
    expect(deleted).toEqual([]);
    key("Delete");
    await waitFor(() => expect(grid().queryByTitle(a.title)).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(deleted).toEqual([a.id]));
  });

  it("→ moves to the next take; ⌘A selects every take shown, with the floating bar (S8)", async () => {
    serve();
    render(<Gallery initial={page(a, b)} />);
    key("ArrowRight");
    await waitFor(() => expect(card(b.title).getAttribute("aria-pressed")).toBe("true"));
    key("a", { metaKey: true });
    const bar = screen.getByRole("group", { name: "Selection" });
    expect(within(bar).getByText("2 selected")).toBeTruthy();
    expect(
      within(bar)
        .getAllByRole("button")
        .map((x) => x.textContent!.trim()),
    ).toEqual(["Star", "Add to timeline", "Save as element", "Done", "Delete"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByText("Deleted 2")).toBeTruthy());
  });

  it("an empty Gallery: Nothing yet · Create · Upload (S10)", () => {
    serve();
    render(<Gallery initial={page()} />);
    expect(screen.getByText("Nothing yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create" }).getAttribute("href")).toBe("/");
    expect(screen.getAllByRole("button", { name: "Upload" })).toHaveLength(2);
  });
});
