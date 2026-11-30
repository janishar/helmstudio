// @vitest-environment jsdom
// The Gallery's search and filters (components/gallery/gallery.tsx; plan 49, docs/mock/Gallery2.dc.html frames 1, 3, 4):
// the placeholder of the wider search (API 1.27), Kind as four (Audio holds its classes), Filter ▾ (From, Starred,
// This project: the session Create opened last) with its count and chips, and the Pipelines list's Open collection:
// a clearable "Batch · <title>" chip that sends batch_id.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { rememberProject } from "@/lib/takes";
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

const SESSION = "11111111-2222-4333-8444-555555555555";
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
  });
  return queries;
}

/** A button in the Filter popover (jsdom draws a popover as hidden: read by its id). */
const inFilter = (name: string) =>
  within(document.getElementById("gallery-filter")!).getByRole("button", { name, hidden: true });

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Gallery filters", () => {
  it("searches prompts, elements and models", () => {
    serve();
    render(<Gallery initial={page(take())} />);
    expect(screen.getByRole("searchbox").getAttribute("placeholder")).toBe(
      "Search prompts, elements, models",
    );
  });

  it("This project only waits for a session opened in Create", () => {
    serve();
    render(<Gallery initial={page(take())} />);
    expect((inFilter("This project") as HTMLButtonElement).disabled).toBe(true);
  });

  it("This project filters to the session Create opened last; on, it is a chip that clears it", async () => {
    rememberProject(SESSION);
    const queries = serve();
    render(<Gallery initial={page(take())} />);
    fireEvent.click(inFilter("This project"));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ session_id: SESSION }));
    expect(inFilter("This project").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /^Filter/ }).textContent).toBe("Filter1");
    // All is every kind: the project stays on until it is cleared
    fireEvent.click(screen.getByRole("button", { name: "Video" }));
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("kind"));
    expect(queries.at(-1)).toMatchObject({ session_id: SESSION });
    fireEvent.click(screen.getByRole("button", { name: "Clear This project" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("session_id"));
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
    const audio = screen.getByRole("group", { name: "Audio" });
    fireEvent.click(within(audio).getByRole("button", { name: "Music" }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "music" }));
    // Audio stays lit while one of its classes is picked
    expect(screen.getByRole("button", { name: "Audio" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(audio).getByRole("button", { name: "All audio" }));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "audio" }));
  });
});
