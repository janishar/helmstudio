// @vitest-environment jsdom
// Group by session (API 1.172; docs/mock/GallerySessions.dc.html frames 1-5, ContextMenus frame 37): View ▾ › Group:
// Session sends group=session and is remembered; a heading per session (title, place pill, count), No session last,
// the takes with their time only; a click collapses (kept on the device), paging goes on; the heading menus (Create,
// Magic, No session), Rename…, Delete session…, Select all N; ?group=session; the Assistant's navigate and filter.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { COLLAPSED_KEY, NAMES_KEY, SESSIONS_KEY, mergeGroups, sessionSections } from "@/lib/takes";
import { routeUrl } from "@/lib/assistant";
import { galleryTools, type GalleryCtx } from "@/components/gallery/assistant";
import { answer, take } from "./helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/gallery",
  useSearchParams: () => new URLSearchParams(location.search),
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
  push.mockClear();
});
afterEach(() => {
  history.replaceState(null, "", "/gallery");
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const { Gallery } = await import("@/components/gallery/gallery");
type Take = S<"Take">;
type Group = S<"TakeGroup">;

const narr = "00000000-0000-4000-8000-0000000000a1";
const fly = "00000000-0000-4000-8000-0000000000a2";
const board = "00000000-0000-4000-8000-0000000000b1";
const n1 = take({ title: "Every frame here started as a sentence", session_id: narr });
const n2 = take({ title: "Then we cut it to the beat", session_id: narr });
const f1 = take({ title: "Owl takes off", session_id: fly });
const u1 = take({ title: "mara reference", source: "upload" });
const groups: Group[] = [
  {
    session_id: narr,
    title: "Making-of narration",
    place: { kind: "create", id: narr, title: "Making-of narration" },
    count: 40,
  },
  {
    session_id: fly,
    title: "I Learned to Fly",
    place: { kind: "magic", id: board, title: "I Learned to Fly" },
    count: 86,
  },
  { session_id: null, title: "", place: null, count: 9 },
];

/** Serves the list (group=session: the page with its groups; session_id: that session's), PATCH and DELETE of a
 * session; returns every list query and what was sent. */
function serve(more: { takes: Take[]; groups: Group[] } = { takes: [], groups: [] }) {
  const queries: Record<string, unknown>[] = [];
  const sent: { method: string; id: string; body?: unknown }[] = [];
  answer("GET", {
    "/v1/studio/takes": (init) => {
      const q = (init.params as { query: Record<string, unknown> }).query;
      queries.push(q);
      if (q.session_id) return { data: { takes: [n1, n2], next_cursor: null } };
      return q.group === "session"
        ? {
            data: {
              takes: [n1, n2, f1, ...more.takes, u1],
              next_cursor: null,
              groups: [...groups.slice(0, 2), ...more.groups, groups[2]],
            },
          }
        : { data: { takes: [u1, n1, f1, n2], next_cursor: null } };
    },
    "/v1/studio/takes/{take_id}": () => ({ data: { ...n1, children: [] } }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
    "/v1/studio/tools": () => ({ data: { tools: [] } }),
  });
  answer("PATCH", {
    "/v1/studio/sessions/{session_id}": (init) => {
      const id = (init.params as { path: { session_id: string } }).path.session_id;
      sent.push({ method: "PATCH", id, body: init.body });
      return { data: { id, title: (init.body as { title: string }).title } };
    },
  });
  answer("DELETE", {
    "/v1/studio/sessions/{session_id}": (init) => {
      sent.push({
        method: "DELETE",
        id: (init.params as { path: { session_id: string } }).path.session_id,
      });
      return { status: 204 };
    },
  });
  return { queries, sent };
}

const pickSession = () => {
  fireEvent.click(screen.getByRole("button", { name: /^View/ }));
  fireEvent.click(
    screen
      .getAllByRole("menuitemcheckbox", { hidden: true })
      .find((m) => m.textContent!.replace("✓", "") === "Session")!,
  );
};
const heading = (name: RegExp) => screen.getByRole("button", { name, expanded: true });
const labels = () =>
  [...document.querySelectorAll(".cm [data-lv] .lb")].map((x) => x.textContent ?? "");
const menuOf = async (name: RegExp) => {
  fireEvent.contextMenu(screen.getByRole("button", { name }), {
    button: 2,
    clientX: 10,
    clientY: 10,
  });
  await waitFor(() => expect(labels().length).toBeGreaterThan(0));
  return labels();
};

describe("Group by session (API 1.172)", () => {
  it("View ▾ › Session sends group=session, is remembered, and draws a heading per session", async () => {
    const { queries } = serve();
    const { unmount } = render(<Gallery />);
    await waitFor(() => expect(queries.length).toBeGreaterThan(0));
    pickSession();
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "session" }));
    expect(queries.at(-1)).not.toHaveProperty("stack");
    expect(localStorage.getItem(SESSIONS_KEY)).toBe("1");
    expect(localStorage.getItem(NAMES_KEY)).toBe("0");
    const sections = await screen.findAllByRole("region");
    expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Making-of narration",
      "I Learned to Fly",
      "No session",
    ]);
    // the heading: title, place pill, count; the takes under it show their time only
    expect(heading(/Making-of narration/).textContent).toBe("Making-of narrationCreate40");
    expect(heading(/I Learned to Fly/).textContent).toBe("I Learned to FlyMagic86");
    expect(heading(/No session/).textContent).toBe("No session9");
    const narration = within(screen.getByRole("list", { name: "Making-of narration" }));
    expect(narration.getAllByRole("listitem")).toHaveLength(2);
    expect(narration.getByTitle(n1.title).querySelector("small")!.textContent).not.toMatch(/·/);
    unmount();
    render(<Gallery />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "session" }));
  });

  it("a click collapses a session (kept on this device) and expands it again", async () => {
    serve();
    localStorage.setItem(SESSIONS_KEY, "1");
    render(<Gallery />);
    fireEvent.click(await screen.findByRole("button", { name: /I Learned to Fly/ }));
    expect(
      screen.getByRole("button", { name: /I Learned to Fly/ }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByRole("list", { name: "I Learned to Fly" })).toBeNull();
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY)!)).toEqual([fly]);
    fireEvent.click(screen.getByRole("button", { name: /I Learned to Fly/ }));
    expect(screen.getByRole("list", { name: "I Learned to Fly" })).toBeTruthy();
    expect(localStorage.getItem(COLLAPSED_KEY)).toBeNull();
  });

  it("the menus: Create's, Magic's and No session's (ContextMenus frame 37)", async () => {
    serve();
    localStorage.setItem(SESSIONS_KEY, "1");
    render(<Gallery />);
    await screen.findByRole("button", { name: /Making-of narration/ });
    expect(await menuOf(/Making-of narration/)).toEqual([
      "Open project",
      "Rename…",
      "Collapse",
      "Collapse all",
      "Select all 40",
      "Delete session…",
    ]);
    act(closeMenu);
    expect(await menuOf(/I Learned to Fly/)).toEqual([
      "Open board",
      "Collapse",
      "Collapse all",
      "Select all 86",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Open board/ }));
    expect(push).toHaveBeenCalledWith(`/magic?b=${board}`);
    act(closeMenu);
    // No session can't be asked for alone: its loaded takes (1 of 9) are what Select all picks
    expect(await menuOf(/No session/)).toEqual(["Collapse", "Collapse all", "Select all 1"]);
    fireEvent.click(screen.getByRole("menuitem", { name: /Collapse all/ }));
    await waitFor(() =>
      expect(screen.queryAllByRole("button", { expanded: true })).toHaveLength(0),
    );
    expect(await menuOf(/No session/)).toContain("Expand");
  });

  it("Rename… renames the session, Delete session… deletes it and reads the list again", async () => {
    const { queries, sent } = serve();
    localStorage.setItem(SESSIONS_KEY, "1");
    render(<Gallery />);
    await screen.findByRole("button", { name: /Making-of narration/ });
    await menuOf(/Making-of narration/);
    fireEvent.click(screen.getByRole("menuitem", { name: /Rename/ }));
    const dialog = await screen.findByRole("dialog", { name: "Rename session" });
    fireEvent.change(within(dialog).getByLabelText("Title"), { target: { value: "Narration" } });
    fireEvent.submit(within(dialog).getByLabelText("Title").closest("form")!);
    await waitFor(() => expect(heading(/^Narration/)).toBeTruthy());
    expect(sent).toEqual([{ method: "PATCH", id: narr, body: { title: "Narration" } }]);

    const before = queries.length;
    await menuOf(/^Narration/);
    fireEvent.click(screen.getByRole("menuitem", { name: /Delete session/ }));
    const ask = await screen.findByRole("dialog", { name: "Delete Narration?" });
    expect(ask.textContent).toContain("Its takes stay, under No session.");
    fireEvent.click(within(ask).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ method: "DELETE", id: narr }));
    await waitFor(() => expect(queries.length).toBeGreaterThan(before));
  });

  it("Select all N picks the session's matching takes", async () => {
    const { queries } = serve();
    localStorage.setItem(SESSIONS_KEY, "1");
    render(<Gallery />);
    await screen.findByRole("button", { name: /Making-of narration/ });
    await menuOf(/Making-of narration/);
    fireEvent.click(screen.getByRole("menuitem", { name: /Select all 40/ }));
    await waitFor(() => expect(screen.getByText("2 selected")).toBeTruthy());
    expect(queries.at(-1)).toMatchObject({ session_id: narr, limit: 200 });
    expect(queries.at(-1)).not.toHaveProperty("group");
  });

  it("?group=session opens it grouped, again after another pick (each navigate)", async () => {
    const { queries } = serve();
    history.replaceState(null, "", "/gallery?group=session");
    const { rerender } = render(<Gallery group="session" />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "session" }));
    expect(localStorage.getItem(SESSIONS_KEY)).toBe("1");
    expect(await screen.findByRole("button", { name: /No session/ })).toBeTruthy();
    // None takes ?group out of the URL; the Assistant's next navigate puts it back and Session again
    fireEvent.click(screen.getByRole("button", { name: /^View/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "None", hidden: true }));
    await waitFor(() => expect(queries.at(-1)).not.toHaveProperty("group"));
    expect(location.search).toBe("");
    rerender(<Gallery group="session" />);
    history.pushState(null, "", "/gallery?group=session");
    rerender(<Gallery group="session" />);
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "session" }));
  });

  it("Select all N says what it picks: a session's up to 200", async () => {
    serve({
      takes: [take({ title: "Big", session_id: board })],
      groups: [{ session_id: board, title: "Big", place: null, count: 250 }],
    });
    localStorage.setItem(SESSIONS_KEY, "1");
    render(<Gallery />);
    await screen.findByRole("button", { name: /^Big\s*250$/ });
    expect(await menuOf(/^Big\s*250$/)).toContain("Select all 200");
  });

  it("Collapse all also collapses sessions read later, until an Expand", async () => {
    serve();
    localStorage.setItem(SESSIONS_KEY, "1");
    const { unmount } = render(<Gallery />);
    await screen.findByRole("button", { name: /Making-of narration/ });
    await menuOf(/Making-of narration/);
    fireEvent.click(screen.getByRole("menuitem", { name: /Collapse all/ }));
    unmount();
    // a session not read before comes collapsed
    serve({
      takes: [take({ title: "Later", session_id: board })],
      groups: [{ session_id: board, title: "Later", place: null, count: 1 }],
    });
    render(<Gallery />);
    const later = await screen.findByRole("button", { name: /^Later\s*1$/ });
    expect(later.getAttribute("aria-expanded")).toBe("false");
    // an Expand ends it: the others stay collapsed, the opened one only opens
    fireEvent.click(later);
    expect(later.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("button", { name: /Making-of narration/ }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY)!)).not.toContain("*");
  });
});

describe("Session sections and the Assistant (API 1.172)", () => {
  it("sections follow the takes' order, No session last; groups merge by session", () => {
    const fresh = take({ title: "new", session_id: fly });
    const s = sessionSections([u1, fresh, n1, f1, n2], groups);
    expect(s.map((x) => [x.key, x.takes.length])).toEqual([
      [fly, 2],
      [narr, 2],
      ["none", 1],
    ]);
    const merged = mergeGroups(groups, [{ ...groups[0], count: 41 }]);
    expect(merged.map((g) => g.count)).toEqual([41, 86, 9]);
  });

  it("navigate takes /gallery group=session; filter switches Session on and off", async () => {
    expect(routeUrl({ to: "/gallery", query: { group: "session" } }, [])).toEqual({
      url: "/gallery?group=session",
      path: "/gallery",
    });
    expect(routeUrl({ to: "/gallery", query: { group: "name" } }, [])).toEqual({
      error: "group must be session",
    });
    const c = {
      q: "",
      setQ: vi.fn(),
      filter: {},
      setFilter: vi.fn(),
      setByName: vi.fn(),
      setBySession: vi.fn(),
      takes: [],
      setCurrent: vi.fn(),
      selecting: false,
      picked: new Set<string>(),
      pick: vi.fn(),
      replace: vi.fn(),
      remove: vi.fn(),
      push: vi.fn(),
      dialog: vi.fn(),
      menu: vi.fn(),
    } as unknown as GalleryCtx;
    const out = await galleryTools(c).actions.filter(
      { group: "session" },
      { progress: () => undefined },
    );
    expect("text" in out && out.text).toBe("Filtered: By session");
    expect(c.setBySession).toHaveBeenCalledWith(true);
    expect(galleryTools({ ...c, bySession: true }).summary().group).toBe("session");
  });
});
