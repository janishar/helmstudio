// @vitest-environment jsdom
// Plan 49 phase 1 (docs/mock/Gallery2.dc.html frames 1-5): a tile's short name and place · time, its marks as icons,
// a voice take's words on its face, audio as rows with the row menu, the Versions strip, and the states (skeletons,
// Nothing yet + Upload, No match + Clear).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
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
  HTMLElement.prototype.hidePopover ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { Gallery } = await import("@/components/gallery/gallery");
type Take = S<"Take">;
const page = (...takes: Take[]): S<"TakePage"> => ({ takes, next_cursor: null });
const voice = (over: Partial<Take> = {}) =>
  take({
    kind: "audio",
    sound: "voice",
    content_type: "audio/wav",
    title: "Old Tom: hand me the small screwdriver",
    audio: { duration_s: 3, sample_rate: 24000, channels: 1 } as S<"AudioInfo">,
    made_with: { prompt: "Hand me the small screwdriver\nplease" } as S<"MadeWith">,
    ...over,
  });

/** Serves the list (every query gets `list`) and a take by id from `byId`. */
function serve(list: Take[], byId: Record<string, Take> = {}) {
  const queries: Record<string, unknown>[] = [];
  answer("GET", {
    "/v1/studio/takes": (init) => {
      queries.push((init.params as { query: Record<string, unknown> }).query);
      return { data: page(...list) };
    },
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      return byId[id] ? { data: byId[id] } : { status: 404, error: { detail: "Not found." } };
    },
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    "/v1/studio/tools": () => ({ data: { tools: [] } }),
  });
  return queries;
}

describe("Gallery tiles (plan 49)", () => {
  it("a tile shows the short name (whole title on hover), place · time and its marks as icons", () => {
    const t = take({ title: "Toy repair shop (The cozy to…", source: "tool" });
    serve([]);
    render(<Gallery initial={page(t)} />);
    const tile = screen.getByTitle("Toy repair shop (The cozy to…");
    expect(within(tile).getByText("Toy repair shop", { selector: "b" })).toBeTruthy();
    expect(tile.querySelector("small")!.textContent).toMatch(/^Tools · /);
    expect(within(tile).getByRole("img", { name: "Edited" })).toBeTruthy();
    expect(within(tile).queryByText("Edited")).toBeNull();
  });

  it("a voice take's face is its words with the mic", () => {
    serve([]);
    render(<Gallery initial={page(voice())} />);
    expect(screen.getByText("Hand me the small screwdriver", { selector: "span" })).toBeTruthy();
    expect(screen.getByLabelText("Voice")).toBeTruthy();
  });

  it("under Audio the takes are rows; the row's menu is Play, Revoice…, Star, Add to timeline, Delete", async () => {
    const v = voice();
    serve([v], { [v.id]: { ...v, children: [] } });
    render(<Gallery initial={page(take())} />);
    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    const list = screen.getByRole("list", { name: "Takes" });
    const play = await within(list).findByRole("button", { name: `Play ${v.title}` });
    const row = play.closest('[role="listitem"]')!;
    expect(row.textContent).toContain("voice");
    expect(row.textContent).toContain("0:03");
    fireEvent.contextMenu(row, { button: 2, clientX: 100, clientY: 10 });
    await waitFor(() => {
      const labels = [...document.querySelectorAll(".cm [data-lv] .lb")].map((x) => x.textContent);
      expect(labels).toEqual(["Play", "Revoice…", "Add to timeline", "Star", "Delete"]);
    });
  });

  it("the Versions strip: same-kind parents, the take, its same-kind children; a click shows one", async () => {
    const ref = take({ title: "Toy repair shop" });
    const up = take({ title: "Toy repair shop 4K", parents: [ref.id] });
    const clip = take({ kind: "video", title: "Push-in" });
    serve([], {
      [ref.id]: { ...ref, children: [] },
      [up.id]: {
        ...up,
        children: [
          { id: clip.id, kind: "video", title: clip.title, thumb_url: clip.thumb_url },
        ] as S<"TakeRef">[],
      },
      [clip.id]: clip,
    });
    render(<Gallery initial={page(up, ref)} />);
    const strip = await screen.findByRole("group", { name: "Versions" });
    await waitFor(() => expect(within(strip).getAllByRole("button")).toHaveLength(2));
    const [first, second] = within(strip).getAllByRole("button");
    expect(second.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(first);
    await waitFor(() =>
      expect(screen.getByTitle("Toy repair shop").getAttribute("aria-pressed")).toBe("true"),
    );
  });

  it("states: skeletons while loading; Nothing yet + Upload; No match + Clear", async () => {
    const queries = serve([]);
    const { unmount } = render(<Gallery />);
    expect(screen.getByRole("status", { name: "Loading" }).textContent).toBe("");
    expect(await screen.findByText("Nothing yet")).toBeTruthy();
    // the bar's Upload and the empty state's
    expect(screen.getAllByRole("button", { name: "Upload" })).toHaveLength(2);
    unmount();
    render(<Gallery initial={page()} />);
    fireEvent.click(screen.getByRole("button", { name: "Video" }));
    expect(await screen.findByText("No match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("kind"));
  });
});
