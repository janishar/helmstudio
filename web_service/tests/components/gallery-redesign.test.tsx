// @vitest-environment jsdom
// Plan 49 phase 1 (docs/mock/Gallery2.dc.html frames 1-5): a tile's short name and place · time, its marks as icons,
// a voice take's words on its face, audio as rows with the row menu, and the states (skeletons,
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

describe("Gallery hydration (React #418)", () => {
  it("draws a tile's local time only after hydration, so the server's text matches", async () => {
    const { renderToString } = await import("react-dom/server");
    const { TakeCard } = await import("@/components/gallery/gallery");
    const { shortTime } = await import("@/lib/takes");
    const t = take({ created_at: new Date().toISOString() });
    const card = <TakeCard take={t} on={false} selecting={false} onClick={() => undefined} />;
    const time = shortTime(t.created_at);
    expect(renderToString(card)).not.toContain(time);
    render(card);
    expect(screen.getByText(new RegExp(time))).toBeTruthy();
  });
});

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
    // the play disc is light: its icon is the dark ground colour, as every play disc (owner, 2026-11-30: "icon missing")
    expect(play.className).toContain("text-ground");
    expect(play.querySelector("svg")).toBeTruthy();
    const row = play.closest('[role="listitem"]')!;
    expect(row.textContent).toContain("voice");
    expect(row.textContent).toContain("0:03");
    fireEvent.contextMenu(row, { button: 2, clientX: 100, clientY: 10 });
    await waitFor(() => {
      const labels = [...document.querySelectorAll(".cm [data-lv] .lb")].map((x) => x.textContent);
      expect(labels).toEqual(["Play", "Revoice…", "Add to timeline", "Star", "Delete"]);
    });
  });

  it("Audio (row 11): a selected picture is let go, never drawn as a row's tile or in the aside", async () => {
    const v = voice();
    const tall = take({ title: "vertical-9x16", width: 576, height: 1024 });
    answer("GET", {
      "/v1/studio/takes": (init) => {
        const q = (init.params as { query: { kind?: string } }).query;
        return { data: page(...(q.kind === "audio" ? [v] : [tall])) };
      },
      "/v1/studio/takes/{take_id}": (init) => {
        const id = (init.params as { path: { take_id: string } }).path.take_id;
        return { data: { ...(id === tall.id ? tall : v), children: [] } };
      },
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
      "/v1/studio/tools": () => ({ data: { tools: [] } }),
    });
    render(<Gallery initial={page(tall)} />);
    fireEvent.click(screen.getByTitle("vertical-9x16"));
    const aside = screen.getByRole("complementary", { name: "Selected take" });
    expect(aside.textContent).toContain("576 × 1024");
    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    // the picture's tile goes at once (no full-width 16:10 tile while the audio page comes)
    expect(screen.queryByTitle("vertical-9x16")).toBeNull();
    const list = screen.getByRole("list", { name: "Takes" });
    await within(list).findByRole("button", { name: `Play ${v.title}` });
    expect(aside.textContent).not.toContain("576 × 1024");
    expect(aside.querySelector("audio")).toBeTruthy();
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

  it("?take= (Show in Gallery, G3): that take selected, also one not in the page", async () => {
    const a = take({ title: "First" });
    const b = take({ title: "Far back" });
    serve([a], { [b.id]: { ...b, children: [] } as Take });
    render(<Gallery initial={page(a)} take={b.id} />);
    const aside = screen.getByRole("complementary", { name: "Selected take" });
    await waitFor(() => expect(aside.textContent).toContain("Far back"));
  });
});
