// @vitest-environment jsdom
// The Gallery's search and filters (components/gallery/gallery.tsx; plan 49, docs/mock/Gallery2.dc.html frames 1, 3, 4):
// the placeholder of the wider search (API 1.27), Kind as four (Audio holds its classes), Filter ▾ (From, Starred,
// Place: API 1.126) with its count, chips and the place's menu, and the Pipelines list's Open collection:
// a clearable "Batch · <title>" chip that sends batch_id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import actions from "@/gen/actions.json";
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

const { Gallery } = await import("@/components/gallery/gallery");

const BOARD = {
  kind: "magic" as const,
  id: "11111111-2222-4333-8444-555555555555",
  title: "Toy shop board",
};
const BATCH = "22222222-3333-4444-8555-666666666666";
const page = (...takes: S<"Take">[]): S<"TakePage"> => ({ takes, next_cursor: null });

/** Serves the takes list; returns the query of every list call. */
function serve() {
  const queries: Record<string, unknown>[] = [];
  answer("GET", {
    "/v1/studio/takes": (init) => {
      const q = (init.params as { query: Record<string, unknown> }).query;
      if (!q.stack_id) queries.push(q); // the inspector's Versions strip reads the take's stack
      return { data: page() };
    },
    "/v1/studio/takes/{take_id}": () => ({ data: take() }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    "/v1/studio/takes/places": () => ({ data: { places: [{ ...BOARD, count: 42 }] } }),
  });
  return queries;
}

/** A button in the Filter popover (jsdom draws a popover as hidden: read by its id). */
const inFilter = (name: string | RegExp) =>
  within(document.getElementById("gallery-filter")!).getByRole("button", { name, hidden: true });

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

describe("Gallery filters", () => {
  it("a short search; the header's count; one View ▾ with Group and Sort (RedesignCreate S7, plan 62 P3)", async () => {
    const queries = serve();
    render(<Gallery initial={page(take(), take())} />);
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe("Search");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Gallery");
    expect(screen.getByTitle("Shown").textContent).toBe("2");
    // one header line: the kinds, Filter and View sit in the PageHeader; no Sort chip
    const header = within(document.querySelector("header")!);
    expect(header.getByRole("group", { name: "Kind" })).toBeTruthy();
    expect(header.getByRole("button", { name: "Filter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Sort/ })).toBeNull();
    const items = () =>
      screen
        .getAllByRole("menuitemcheckbox", { hidden: true })
        .map((m) => m.textContent!.replace("✓", ""));
    const ticked = () =>
      screen
        .getAllByRole("menuitemcheckbox", { hidden: true })
        .filter((m) => m.getAttribute("aria-checked") === "true")
        .map((m) => m.textContent!.replace("✓", ""));
    // Group: None · Similar · Name (Name on by default); Sort: Newest · Oldest · Longest (API 1.144) · Starred · Name
    fireEvent.click(header.getByRole("button", { name: /^View/ }));
    expect(items()).toEqual([
      "None",
      "Similar",
      "Name",
      "Session",
      "Newest",
      "Oldest",
      "Longest",
      "Starred",
      "Name",
    ]);
    expect(ticked()).toEqual(["Name", "Newest"]);
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "None", hidden: true }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("group"));
    fireEvent.click(header.getByRole("button", { name: /^View/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Longest", hidden: true }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ order: "longest" }));
    fireEvent.click(header.getByRole("button", { name: /^View/ }));
    expect(ticked()).toEqual(["None", "Longest"]);
  });

  it("Place lists where takes were made; a pick sends place and shows its chip (API 1.126)", async () => {
    const queries = serve();
    render(<Gallery initial={page(take({ place: BOARD }))} />);
    // the inspector's Place row links to the board
    expect(screen.getByRole("link", { name: "Toy shop board" }).getAttribute("href")).toBe(
      `/magic?b=${BOARD.id}`,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Filter/ }));
    const place = await waitFor(() => inFilter(/Toy shop board/));
    expect(place.textContent).toBe("Toy shop board42");
    fireEvent.click(place);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ place: BOARD.id }));
    expect(screen.getByRole("button", { name: /^Filter/ }).textContent).toBe("Filter1");
    expect(screen.getByRole("button", { name: "Clear place Toy shop board" }).textContent).toBe(
      "Toy shop board",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear place Toy shop board" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("place"));
    // From has Magic: a board's takes
    fireEvent.click(inFilter("Magic"));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ source: "magic" }));
  });

  it("a place's menu: Only this, Open board (ContextMenus frame 20)", async () => {
    const queries = serve();
    render(<Gallery initial={page(take())} />);
    fireEvent.click(inFilter("Starred"));
    fireEvent.click(screen.getByRole("button", { name: /^Filter/ }));
    fireEvent.contextMenu(await waitFor(() => inFilter(/Toy shop board/)));
    expect(
      screen.getAllByRole("menuitem", { hidden: true }).map((m) => m.textContent!.replace("✓", "")),
    ).toEqual(["Only this", "Open board"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Only this/, hidden: true }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ place: BOARD.id }));
    expect(queries.at(-1)).not.toHaveProperty("starred");
    const items = (actions as { screens: { gallery: { items: Record<string, unknown> } } }).screens
      .gallery.items;
    expect(["place.only", "place.open"].every((id) => id in items)).toBe(true);
  });

  it("a batch's collection shows a clearable chip and clearing it lists everything", async () => {
    const queries = serve();
    render(<Gallery initial={page(take())} batch={{ id: BATCH, title: "Shot list × 14" }} />);
    // the server's first page stands for the batch: no list call until the filter changes
    expect(queries).toHaveLength(0);
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
    const chip = screen.getByRole("button", { name: "Clear batch Shot list × 14" });
    expect(chip.textContent).toBe("Batch · Shot list × 14");
    fireEvent.click(inFilter("Starred"));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ batch_id: BATCH, starred: true }));
    fireEvent.click(chip);
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("batch_id"));
    expect(screen.queryByRole("button", { name: /Clear batch/ })).toBeNull();
  });

  it("kind is one of four; From and Starred sit in Filter, each on shows as a chip (plan 49)", async () => {
    const queries = serve();
    render(<Gallery initial={page(take())} />);
    const kind = screen.getByRole("group", { name: "Kind" });
    const from = within(document.getElementById("gallery-filter")!).getByRole("group", {
      name: "From",
      hidden: true,
    });
    const lit = (g: HTMLElement) =>
      [...g.querySelectorAll("button[aria-pressed=true]")].map((b) => b.textContent);
    expect([...kind.querySelectorAll("button")].map((b) => b.textContent)).toEqual([
      "All",
      "Images",
      "Video",
      "Audio",
    ]);
    expect([lit(kind), lit(from)]).toEqual([["All"], ["Any"]]);
    fireEvent.click(screen.getByRole("button", { name: "Video" }));
    fireEvent.click(inFilter("Starred"));
    fireEvent.click(inFilter("Pipelines"));
    await waitFor(() =>
      expect(queries.at(-1)).toMatchObject({ kind: "video", starred: true, source: "pipeline" }),
    );
    expect(lit(from)).toEqual(["Pipelines"]);
    expect(screen.getByRole("button", { name: /^Filter/ }).textContent).toBe("Filter2");
    fireEvent.click(screen.getByRole("button", { name: "Clear Starred" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("starred"));
    fireEvent.click(inFilter("Clear"));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("source"));
    expect(screen.queryByRole("group", { name: "Filters on" })).toBeNull();
  });

  it("Audio holds Voice, Music and Sound (API 1.79 classes) and shows rows", async () => {
    const queries = serve();
    render(<Gallery initial={page(take())} />);
    expect(screen.queryByRole("group", { name: "Audio" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "audio" }));
    // TakeDialogs G3: once on, Audio ▾ lists its classes as a menu
    const pickClass = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Audio" }));
      expect(
        screen
          .getAllByRole("menuitemcheckbox", { hidden: true })
          .map((m) => m.textContent!.replace("✓", "")),
      ).toEqual(["All audio", "Voice", "Music", "Sound"]);
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name, hidden: true }));
    };
    pickClass("Music");
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "music" }));
    // Audio stays lit while one of its classes is picked
    expect(screen.getByRole("button", { name: "Audio" }).getAttribute("aria-pressed")).toBe("true");
    pickClass("All audio");
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "audio" }));
  });
});
