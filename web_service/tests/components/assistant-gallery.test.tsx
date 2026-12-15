// @vitest-environment jsdom
// The Gallery's screen actions for the assistant (components/gallery/assistant.ts; plan 18 §22.5): search, filter
// and sort send the list's own query (sort is the API 1.44 `order`, shown as a clearable chip); select; star and
// rename with Undo; Save as pipeline opens it; delete is a card and deletes nothing until its Yes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { Registry, ToolsContext } from "@/components/assistant/tools";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import { api, type S } from "@/lib/api";
import { answer, take } from "./helpers";
import { coverage } from "./coverage";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  push.mockReset();
});

function start() {
  const a = take({ title: "Rain street" });
  const b = take({ title: "Bus stop", kind: "video" });
  const queries: Record<string, unknown>[] = [];
  const patches: unknown[] = [];
  const deletes: string[] = [];
  answer("GET", {
    "/v1/studio/takes": (init) => {
      queries.push((init.params as { query: Record<string, unknown> }).query);
      return { data: { takes: [a, b], next_cursor: null } };
    },
    "/v1/studio/takes/{take_id}": () => ({ data: a }),
    "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
  });
  answer("POST", {
    "/v1/studio/takes/{take_id}/pipeline": () => ({
      status: 201,
      data: { id: "p1", title: "From Rain street" },
    }),
  });
  vi.spyOn(api, "PATCH").mockImplementation(((
    _p: string,
    init: { body: object; params: { path: { take_id: string } } },
  ) => {
    patches.push(init.body);
    const t = [a, b].find((x) => x.id === init.params.path.take_id)!;
    return Promise.resolve({
      data: { ...t, ...init.body },
      error: undefined,
      response: new Response(null, { status: 200 }),
    });
  }) as never);
  vi.spyOn(api, "DELETE").mockImplementation(((
    _p: string,
    init: { params: { path: { take_id: string } } },
  ) => {
    deletes.push(init.params.path.take_id);
    return Promise.resolve({
      data: undefined,
      error: undefined,
      response: new Response(null, { status: 204 }),
    });
  }) as never);
  const reg = new Registry();
  reg.setPath("/gallery");
  render(
    <ToolsContext value={reg}>
      <Gallery initial={{ takes: [a, b], next_cursor: null } as S<"TakePage">} />
    </ToolsContext>,
  );
  let n = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await act(() =>
      reg
        .run(
          { id: `11111111-2222-4333-8444-555555555555:1:${n++}`, name, args: args as never },
          () => undefined,
        )
        .then((r) => r.out),
    )) as Outcome | Asked;
  return { a, b, reg, call, queries, patches, deletes };
}
/** the Sort ticked in View ▾ (RedesignCreate S7: its last five items) */
const sorted = () => {
  fireEvent.click(screen.getByRole("button", { name: /^View/ }));
  const on = screen
    .getAllByRole("menuitemcheckbox", { hidden: true })
    .slice(3)
    .find((m) => m.getAttribute("aria-checked") === "true");
  act(closeMenu);
  return on?.textContent!.replace("✓", "");
};

const out = (o: Outcome | Asked) => {
  if (asked(o)) throw new Error("a card");
  return o;
};

describe("the Gallery's actions", () => {
  it("search, filter and sort send the list's query; Sort ▾ names it; Undo puts them back", async () => {
    const { call, queries, reg } = start();
    expect(reg.current()?.spec.sees).toEqual(["Gallery", "2 shown"]);
    const s = await call("search", { q: "rain" });
    expect(out(s)).toMatchObject({ text: "Searched: rain" });
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("rain");
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ q: "rain" }));
    await act(async () => void (await out(s).undo!.undo()));
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(out(await call("filter", { kind: "video", starred: true }))).toMatchObject({
      text: "Filtered: Video · Starred",
    });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "video", starred: true }));
    expect(out(await call("filter", { kind: "music" }))).toMatchObject({ text: "Filtered: Music" });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ kind: "music" }));
    // Audio ▾ holds the classes (TakeDialogs G3): it stays lit
    expect(screen.getByRole("button", { name: "Audio" }).getAttribute("aria-pressed")).toBe("true");
    expect(out(await call("filter", { kind: "video", starred: true }))).toMatchObject({
      text: "Filtered: Video · Starred",
    });
    expect(out(await call("filter", { source: "nowhere" }))).toMatchObject({ status: "failed" });
    // API 1.139: group is the Stack names switch (on by default), with Undo
    expect((reg.summary().fields as unknown as { group: string }).group).toBe("name");
    const g = await call("filter", { kind: "video", starred: true, group: "none" });
    expect(out(g)).toMatchObject({ text: "Filtered: Video · Starred · Names off" });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ stack: true }));
    expect(queries.at(-1)).not.toHaveProperty("group");
    await act(async () => void (await out(g).undo!.undo()));
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ group: "name" }));
    expect(out(await call("filter", { group: "x" }))).toMatchObject({ status: "failed" });
    const o = await call("sort", { order: "oldest" });
    expect(out(o)).toMatchObject({ text: "Sorted: Oldest" });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ order: "oldest", kind: "video" }));
    // View ▾ ticks the order (RedesignCreate S7)
    expect(sorted()).toBe("Oldest");
    expect(reg.current()?.spec.sees).toContain("Sort: Oldest");
    expect((reg.summary().fields as unknown as { sort: string }).sort).toBe("oldest");
    await act(async () => void (await out(o).undo!.undo()));
    expect(sorted()).toBe("Newest");
  });

  it("select, star and rename with Undo, Save as pipeline opens it", async () => {
    const { a, b, call, patches } = start();
    expect(out(await call("select", { take_ids: [a.id, b.id] }))).toMatchObject({
      text: "Selected 2 takes",
    });
    expect(screen.getByText("2 selected")).toBeTruthy();
    expect(
      out(await call("select", { take_ids: ["00000000-0000-4000-8000-999999999999"] })),
    ).toMatchObject({
      status: "failed",
    });
    const st = await call("star", { take_id: a.id, on: true });
    expect(out(st)).toMatchObject({ text: "Starred Rain street" });
    await act(async () => void (await out(st).undo!.undo()));
    const rn = await call("rename", { take_id: a.id, title: "Wet street" });
    expect(out(rn)).toMatchObject({ text: "Renamed: Wet street" });
    await act(async () => void (await out(rn).undo!.undo()));
    expect(patches).toEqual([
      { starred: true },
      { starred: false },
      { title: "Wet street" },
      { title: "Rain street" },
    ]);
    expect(out(await call("saveAsPipeline", { take_id: a.id }))).toMatchObject({
      text: "Saved as pipeline · From Rain street",
      result: { pipeline_id: "p1" },
    });
    expect(push).toHaveBeenCalledWith("/pipelines/p1");
  });

  it("delete is a card: nothing goes until Yes", async () => {
    const { a, b, call, deletes } = start();
    const o = await call("delete", { take_ids: [a.id, b.id] });
    if (!asked(o)) throw new Error("no card");
    expect(o.card).toMatchObject({
      kind: "delete",
      title: "Delete 2 takes?",
      go: "DELETE 2",
      danger: true,
      rows: [
        ["Goes", "Rain street, Bus stop"],
        ["Stays", "every other take in the Gallery"],
      ],
    });
    expect(o.card.thumbs).toHaveLength(2);
    expect(deletes).toEqual([]);
    expect(await act(() => o.yes())).toMatchObject({ status: "done", text: "Deleted 2 takes" });
    expect(deletes).toEqual([a.id, b.id]);
    await waitFor(() => expect(screen.queryByText("Rain street")).toBeNull());
  });

  it("filter kind audio lets go of a selected picture and its tile, as the Audio tab does (row 11)", async () => {
    const pic = take({ title: "vertical-9x16", width: 576, height: 1024 });
    const v = take({
      kind: "audio",
      sound: "voice",
      content_type: "audio/wav",
      title: "Old Tom line",
      audio: { duration_s: 3, sample_rate: 24000, channels: 1 } as S<"AudioInfo">,
    });
    answer("GET", {
      "/v1/studio/takes": (init) => {
        const q = (init.params as { query: { kind?: string } }).query;
        return { data: { takes: q.kind === "audio" ? [v] : [pic], next_cursor: null } };
      },
      "/v1/studio/takes/{take_id}": (init) => {
        const id = (init.params as { path: { take_id: string } }).path.take_id;
        return { data: { ...(id === pic.id ? pic : v), children: [] } };
      },
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
      "/v1/studio/tools": () => ({ data: { tools: [] } }),
    });
    const reg = new Registry();
    reg.setPath("/gallery");
    render(
      <ToolsContext value={reg}>
        <Gallery initial={{ takes: [pic], next_cursor: null } as S<"TakePage">} />
      </ToolsContext>,
    );
    act(() => screen.getByTitle("vertical-9x16").click());
    const aside = screen.getByRole("complementary", { name: "Selected take" });
    expect(aside.textContent).toContain("576 × 1024");
    const r = await act(() =>
      reg
        .run(
          {
            id: "11111111-2222-4333-8444-555555555555:9:0",
            name: "filter",
            args: { kind: "audio" } as never,
          },
          () => undefined,
        )
        .then((x) => x.out),
    );
    expect(out(r as Outcome | Asked)).toMatchObject({ text: "Filtered: Audio" });
    expect(screen.queryByTitle("vertical-9x16")).toBeNull();
    const list = screen.getByRole("list", { name: "Takes" });
    await within(list).findByRole("button", { name: "Play Old Tom line" });
    expect(aside.textContent).not.toContain("576 × 1024");
  });
});

// plan 46 phase 4 (owner, 2026-11-29: Create and the Gallery first): a take's menu is the Gallery's action list
describe("menu and press in the Gallery", () => {
  it("every take menu item has an id listed under gallery in actions.json", async () => {
    const { a, b, reg } = start();
    await screen.findAllByText("Rain street");
    const spec = reg.current()!.spec;
    const menus = await Promise.all(
      [a.id, b.id].map(async (id) => {
        const m = spec.menu!(id)!;
        return [...m.items, ...(m.load ? await m.load() : [])];
      }),
    );
    const c = coverage("gallery", menus);
    if (process.env.DUMP_IDS) console.log(JSON.stringify({ noId: c.noId, ids: c.ids.sort() }));
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    // the selection bar's (Select several on), a made take's and its edits and offers are not in this fixture
    expect(
      c.stale.filter(
        (k) =>
          !k.startsWith("takes.") &&
          !/\*/.test(k) &&
          !k.startsWith("stack.") && // a stack's and a version's: gallery-stacks.test.tsx
          !k.startsWith("place.") && // a place's (in Filter): gallery-filters.test.tsx
          !k.startsWith("session.") && // a session heading's: gallery-sessions.test.tsx
          ![
            "take.make_cover",
            "take.show_in_stack",
            "take.edit",
            "take.sound_only",
            "take.reuse_settings",
            "take.what_went_in",
            "take.compare_original", // plan 56: take-dialogs.test.tsx
            "take.code_edit", // plan 59 phase 4, a code take's: code-edit.test.tsx
            "take.code_rerender",
            "take.code_download",
            "take.edit_score", // plan 69, a YuE2 take's: score-editor.test.tsx
            "take.save_as_look",
            "take.save_as_pipeline",
          ].includes(k),
      ),
    ).toEqual([]);
  });

  it("Rename with a value fills and saves the name with Undo (owner pick 5); without one it opens the dialog", async () => {
    const { a, reg, patches } = start();
    await screen.findAllByText("Rain street");
    const r = out(await act(() => reg.press(a.id, "take.rename", "Wet street")));
    expect(r.text).toBe("Rain street › Rename · Wet street");
    expect(patches).toEqual([{ title: "Wet street" }]);
    await act(async () => void (await r.undo!.undo()));
    expect(patches).toEqual([{ title: "Wet street" }, { title: "Rain street" }]);
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    out(await act(() => reg.press(a.id, "take.rename")));
    expect(document.querySelector("dialog[open]")).toBeTruthy();
  });

  it("press stars a take as its menu does; Download is yours", async () => {
    const { a, reg, patches } = start();
    await screen.findAllByText("Rain street");
    reg.configure(["user"], {
      press: (x) => reg.press(String(x.on), String(x.id), x.value),
    });
    const r = await act(() => reg.press(a.id, "take.star"));
    expect(out(r)).toMatchObject({ status: "done", text: "Rain street › Star" });
    await waitFor(() => expect(patches).toEqual([{ starred: true }]));
    const mine = out(await act(() => reg.press(a.id, "take.export_file")));
    expect(mine).toMatchObject({
      status: "failed",
      text: "Rain street › Download · this one is yours: Download",
    });
  });
});
