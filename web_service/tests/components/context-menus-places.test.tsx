// @vitest-environment jsdom
// The places' right-click menus (alpha.5 item 17, docs/mock/ContextMenus.dc.html frames 1-5 and 7): each item calls
// the action its button or key does. Timeline: a clip, a selection, a gap (Close gap, one edit), a track header, the
// ruler; Gallery: a take, a selection; Create's session row; an @ chip in a prompt.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { why } from "./why";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fixture from "../../../contracts/fixtures/http/Timeline.valid.json";
import { api, type S } from "@/lib/api";
import { apply, factsOf, type Op } from "@/lib/timeline";
import { closeMenu } from "@/components/context-menu";
import { menuTarget } from "@/components/timeline/lanes";
import { reloadLibrary } from "@/lib/library";
import { openTakeDialog, TakeDialogs } from "@/components/take/dialogs";
import { answer, take } from "./helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/timeline",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/runs", async (orig) => ({
  ...(await orig<typeof import("@/lib/runs")>()),
  followSession: () => () => undefined,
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
  document.execCommand ??= () => false;
});
afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
  push.mockReset();
});

const { TimelineEditor } = await import("@/components/timeline/editor");
const { Gallery } = await import("@/components/gallery/gallery");
const { SessionMenu } = await import("@/components/create/sessions");
const { PromptArea } = await import("@/components/create/prompt");

const reply = (data: unknown, status = 200) =>
  Promise.resolve({
    data: status < 300 ? data : undefined,
    error: status < 300 ? undefined : { detail: "no" },
    response: new Response(null, { status }),
  });
const buttons = (lv: number) => [
  ...document.querySelectorAll<HTMLElement>(`.cm [data-lv="${lv}"]`),
];
const labels = () => buttons(0).map((b) => b.querySelector(".lb")!.textContent);
const item = (name: string) => {
  const b = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find((x) =>
    x.querySelector(".lb")!.textContent!.startsWith(name),
  );
  if (!b) throw new Error(`no menu item ${name}: ${labels().join(", ")}`);
  return b;
};
const header = () => document.querySelector(".cm .hd")?.textContent;
const rightClick = (el: Element, x = 100) =>
  fireEvent.contextMenu(el, { button: 2, clientX: x, clientY: 10 });

it("the lanes say what a right-click is on", () => {
  document.body.innerHTML = `<div data-clip="c"><b>x</b></div><div data-ruler></div><span data-head="A2"></span>
    <div data-track="A2"></div><button data-marker="m1"></button><p></p>`;
  const q = (s: string) => document.querySelector(s)!;
  expect(menuTarget(q("b"), 1)).toEqual({ kind: "clip", id: "c" });
  expect(menuTarget(q("[data-ruler]"), 2)).toEqual({ kind: "ruler", t: 2 });
  expect(menuTarget(q("[data-head]"), 2)).toEqual({ kind: "track", track: "A2" });
  expect(menuTarget(q("[data-track]"), 3)).toEqual({ kind: "gap", track: "A2", t: 3 });
  expect(menuTarget(q("[data-marker]"), 3)).toEqual({ kind: "marker", id: "m1" });
  expect(menuTarget(q("p"), 3)).toBeNull();
  document.body.innerHTML = "";
});

describe("Timeline", () => {
  const TL = fixture as unknown as S<"Timeline">;
  type Route = (init: { params?: unknown; body?: unknown }) => { data?: unknown; status?: number };
  function start(
    more: { get?: Record<string, Route>; post?: Record<string, Route>; tl?: S<"Timeline"> } = {},
  ) {
    let cur: S<"Timeline"> = structuredClone(more.tl ?? TL);
    const edits: Op[][] = [];
    answer("GET", {
      // API 1.122: the revoice workflows asked for one by one (Revoice… greyed without one)
      "/v1/studio/workflows/{workflow_id}": ({ params }) =>
        // API 1.124: and the upscale ones
        ["echo-revoice", "echo-upscale"].includes(
          (params as { path: { workflow_id: string } }).path.workflow_id,
        )
          ? { data: { id: "echo-revoice" } }
          : { status: 404 },
      "/v1/studio/timelines": () => ({ data: { timelines: [cur] } }),
      "/v1/studio/timelines/{timeline_id}": () => ({ data: cur }),
      "/v1/studio/timelines/{timeline_id}/exports": () => ({ data: { jobs: [] } }),
      "/v1/studio/workflows": () => ({ data: { workflows: [] } }),
      "/v1/studio/takes": () => ({ data: { takes: [], next_cursor: null } }),
      "/v1/studio/library": () => ({ data: { items: [] } }),
      "/v1/studio/hosts": () => ({ data: { hosts: [] } }),
      "/v1/studio/models": () => ({ data: { hosts: [], licences: [], models: [] } }),
      "/v1/studio/queue": () => ({ data: { runs: [], hosts: [] } }),
      "/v1/studio/takes/{take_id}/uses": () => ({ data: { uses: [] } }),
      "/v1/studio/timelines/{timeline_id}/clips/{clip_id}/actions": () => ({
        data: { actions: [] },
      }),
      ...more.get,
    });
    vi.spyOn(api, "POST").mockImplementation(((path: string, init: { body?: unknown }) => {
      const own = more.post?.[path]?.(init);
      if (own) return reply(own.data, own.status ?? 200);
      if (!path.endsWith("/edits")) return reply(undefined, 404);
      const body = init.body as S<"TimelineEdits">;
      edits.push(body.ops as Op[]);
      let d: S<"Timeline"> = cur;
      for (const o of body.ops) {
        const r = apply(d, o as Op, factsOf(cur.takes));
        if (!("document" in r)) return reply(undefined, 422);
        d = { ...d, ...r.document } as S<"Timeline">;
      }
      cur = { ...d, revision: cur.revision + 1 };
      return reply({
        revision: cur.revision,
        dry_run: false,
        timeline: cur,
        diff: {},
        warnings: [],
      });
    }) as never);
    render(<TimelineEditor id={TL.id} />);
    return { edits };
  }
  const clip = (id: string) => document.querySelector(`button[data-clip="${id}"]`)!;

  it("a V1 clip: selects it, the inspector's actions; Replace with › ticks the current take; Remove clip", async () => {
    const { edits } = start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    // the offers come in once read (none for this clip)
    expect(labels()[0]).toBe("Reading the clip's actions…");
    await waitFor(() => expect(labels()).not.toContain("Reading the clip's actions…"));
    // the shared group order (Menus 1.2): run, take, edit in time, links, turn off · remove
    expect(labels()).toEqual([
      "Redo this shot",
      "Re-render…",
      "What went in", // plan 56
      "Replace with another take",
      "Upscale…", // API 1.124
      "Revoice…",
      "Mute sound",
      "Detach sound",
      "Fit",
      "Speed",
      "Slow-mo", // API 1.168
      "Split at playhead",
      "Mark clip as range",
      "Leave a gap",
      "Use in",
      "Star", // alpha.12 row 5 (ContextMenus frame 29): no key, S is Split
      "Turn off",
      "Remove clip",
    ]);
    expect(item("Star").querySelector("kbd")).toBeNull();
    expect(why(item("Split at playhead"))).toBe("The playhead is not on this clip");
    expect(clip("c").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(item("Replace with another take"));
    expect(buttons(1).map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "true"]);
    fireEvent.click(buttons(1)[0]);
    await waitFor(() =>
      expect(edits.at(-1)).toEqual([
        { op: "replace", clip: "c", take_id: "aaaaaaaa-0000-4000-8000-000000000003" },
      ]),
    );
    rightClick(clip("c"));
    fireEvent.click(item("Remove clip"));
    await waitFor(() => expect(edits.at(-1)).toEqual([{ op: "remove", clip: "c" }]));
  });

  it("plan 56: an upscaled clip: What went in from its menu, Compare with original in the inspector", async () => {
    const tl = structuredClone(TL);
    const [src, up] = [
      "aaaaaaaa-0000-4000-8000-000000000001",
      "aaaaaaaa-0000-4000-8000-000000000002",
    ];
    tl.takes[up] = { ...tl.takes[up], upscale_of: src };
    start({
      tl,
      get: {
        "/v1/studio/takes/{take_id}": ({ params }) => ({
          data: tl.takes[(params as { path: { take_id: string } }).path.take_id],
        }),
      },
    });
    render(<TakeDialogs />);
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(labels()).toContain("What went in"));
    expect(labels()).toContain("Compare with original");
    fireEvent.click(item("What went in"));
    expect(await screen.findByRole("button", { name: "Copy all" })).toBeTruthy();
    act(() => openTakeDialog(null));
    fireEvent.click(await screen.findByRole("button", { name: "Compare with original" }));
    expect(await screen.findByRole("dialog", { name: "Compare with original" })).toBeTruthy();
    act(() => openTakeDialog(null));
  });

  it("alpha.12 row 17: a code-shot clip's menu and inspector show Re-render… once (the code one)", async () => {
    const tl = structuredClone(TL);
    const id = "aaaaaaaa-0000-4000-8000-000000000002";
    tl.takes[id] = { ...tl.takes[id], workflow_id: "code-shot" };
    start({ tl });
    render(<TakeDialogs />);
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(labels()).toContain("Edit code shot…"));
    expect(labels().filter((l) => l === "Re-render…")).toHaveLength(1);
    act(closeMenu);
    fireEvent.click(clip("c"));
    const side = await screen.findByRole("complementary", { name: "Clip inspector" });
    expect(within(side).getAllByRole("button", { name: "Re-render…" })).toHaveLength(1);
  });

  it("Revoice… (API 1.123) on a V1 clip with sound: the dialog on its take; the toast's Use on clip is the replace edit", async () => {
    const made = "aaaaaaaa-0000-4000-8000-000000000003";
    const src = take({
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      kind: "video",
      title: "Fox",
      video: { duration_s: 2, fps: 24, frames: 48, has_audio: true, poster_url: "/p.png" },
    });
    const scan = {
      state: "ready",
      take_id: src.id,
      separator: "htdemucs",
      max_speakers: 0,
      duration_s: 2,
      speakers: [{ id: "S1", label: "Speaker 1", spans: [{ start: 0, end: 1 }], seconds: 1 }],
      others: [],
      overlaps: [],
      background_db: -40,
    };
    const run = {
      id: "r1",
      status: "succeeded",
      outputs: [{ index: 0, take_id: made }],
      progress: null,
    };
    const { edits } = start({
      get: {
        "/v1/studio/takes/{take_id}": ({ params }) => {
          const id = (params as { path: { take_id: string } }).path.take_id;
          return { data: id === made ? { ...src, id: made, title: "Fox · revoiced" } : src };
        },
        "/v1/studio/takes/{take_id}/speakers": () => ({ data: scan }),
        "/v1/studio/runs/{run_id}": () => ({ data: run }),
      },
      post: {
        "/v1/studio/takes/{take_id}/speakers": () => ({ data: scan, status: 202 }),
        "/v1/studio/takes/{take_id}/revoice": () => ({
          data: { ...run, status: "queued" },
          status: 202,
        }),
      },
    });
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(labels()).not.toContain("Reading the clip's actions…"));
    expect(item("Revoice…").getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(item("Revoice…"));
    await screen.findByLabelText("Speaker 1");
    fireEvent.change(screen.getByLabelText("Background level"), { target: { value: "-6" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }, { timeout: 3000 }));
    // never a silent replace: the toast asks
    expect(edits.flat().some((o) => o.op === "replace")).toBe(false);
    expect(await screen.findByText(/Revoiced · /)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use on clip" }));
    await waitFor(() =>
      expect(edits.at(-1)).toEqual([{ op: "replace", clip: "c", take_id: made }]),
    );
  });

  it("Upscale… (API 1.124) on a V1 clip: greyed At canvas size; else the dialog with Canvas first; the toast's Use on clip is the replace edit", async () => {
    start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(item("Upscale…").getAttribute("aria-disabled")).toBe("true"));
    expect(why(item("Upscale…"))).toBe("At canvas size");
    act(closeMenu);
    cleanup();

    const made = "aaaaaaaa-0000-4000-8000-000000000003";
    const src = take({
      id: "aaaaaaaa-0000-4000-8000-000000000002",
      kind: "video",
      title: "Fox",
      width: 256,
      height: 128,
      video: { duration_s: 2, fps: 24, frames: 48, has_audio: true, poster_url: "/p.png" },
    });
    const plan = {
      width: 512,
      height: 256,
      model: "3b",
      tiles: "off",
      seconds: 40,
      peak_gb: 30,
      budget_gb: 60,
      host: "fake",
      fits: true,
      reason: null,
      ask: false,
      frames: 48,
      chunks: 1,
      sizes: [
        { size: "canvas", width: 512, height: 256, reason: null },
        { size: "1080p", width: 2160, height: 1080, reason: "Over 2048 a side" },
        { size: "2x", width: 512, height: 256, reason: null },
      ],
      models: [
        { model: "3b", seconds: 40, peak_gb: 30, tiles: "off", present: true },
        { model: "7b", seconds: 50, peak_gb: 39, tiles: "off", present: true },
      ],
    };
    const run = {
      id: "r1",
      status: "succeeded",
      outputs: [{ index: 0, take_id: made }],
      progress: null,
    };
    const bodies: unknown[] = [];
    const { edits } = start({
      tl: { ...TL, target: { ...TL.target, width: 512, height: 256 } } as S<"Timeline">,
      get: {
        "/v1/studio/takes/{take_id}": ({ params }) => {
          const id = (params as { path: { take_id: string } }).path.take_id;
          return { data: id === made ? { ...src, id: made, width: 512, height: 256 } : src };
        },
        "/v1/studio/runs/{run_id}": () => ({ data: run }),
      },
      post: {
        "/v1/studio/takes/{take_id}/upscale": ({ body }) => {
          bodies.push(body);
          return (body as { plan?: boolean }).plan
            ? { data: plan }
            : { data: { ...run, status: "queued" }, status: 202 };
        },
      },
    });
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(item("Upscale…").getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(item("Upscale…"));
    await waitFor(() => expect(bodies.length).toBeGreaterThan(0));
    expect(bodies[0]).toMatchObject({
      size: "canvas",
      plan: true,
      timeline: { timeline_id: TL.id },
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Upscale · / }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }, { timeout: 3000 }));
    expect(edits.flat().some((o) => o.op === "replace")).toBe(false);
    expect(await screen.findByText(/Upscaled · /)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use on clip" }));
    await waitFor(() =>
      expect(edits.at(-1)).toEqual([{ op: "replace", clip: "c", take_id: made }]),
    );
  });

  it("Revoice… greyed Put sound back first on a clip whose sound is detached", async () => {
    start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(clip("c"));
    await waitFor(() => expect(labels()).not.toContain("Reading the clip's actions…"));
    fireEvent.click(item("Detach sound"));
    await waitFor(() => expect(document.querySelectorAll(".cm").length).toBe(0));
    rightClick(clip("c"));
    await waitFor(() => expect(labels()).toContain("Revoice…"));
    expect(why(item("Revoice…"))).toBe("Put sound back first");
  });

  it("several clips: the selection's menu; Remove 2 clips removes both", async () => {
    const { edits } = start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    fireEvent.click(clip("a"));
    fireEvent.click(clip("c"), { shiftKey: true });
    rightClick(clip("c"));
    expect(header()).toBe("2 clips");
    expect(why(item("Replace with another take"))).toBe("One clip at a time");
    fireEvent.click(item("Remove 2 clips"));
    await waitFor(() => expect(edits.flat().filter((o) => o.op === "remove")).toHaveLength(2));
  });

  it("a gap on an audio track: Close gap moves what is after it, as one edit", async () => {
    const { edits } = start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    // 0.5 s into A2, before its clip at 1.0 s (40 px a second after the 72 px names)
    rightClick(document.querySelector('[data-track="A2"]')!, 72 + 20);
    expect(header()).toMatch(/^A2 at /);
    expect(labels()).toEqual([
      "New shot",
      "New line",
      "Add clips to A2",
      "Add marker",
      "Close gap",
    ]);
    fireEvent.click(item("Close gap"));
    await waitFor(() => expect(edits.at(-1)).toEqual([{ op: "move", clip: "m", at: 0 }]));
  });

  it("Browse gallery (row 11): nothing selected lists every kind, each to its own track; A2's lists sound", async () => {
    const pic = take({ title: "Lighthouse" });
    const waves = take({
      kind: "audio",
      sound: "sound",
      title: "Small waves",
      audio: { duration_s: 2 } as S<"AudioInfo">,
    });
    const adds: unknown[] = [];
    start({
      get: { "/v1/studio/takes": () => ({ data: { takes: [pic, waves], next_cursor: null } }) },
      post: {
        "/v1/studio/timelines/{timeline_id}/clips": ({ body }) => {
          adds.push(body);
          return { data: TL };
        },
      },
    });
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    const pick = async (...titles: string[]) => {
      const dialog = await screen.findByRole("dialog", { name: "Add from gallery" });
      for (const t of titles)
        fireEvent.click(
          await waitFor(() => {
            const b = dialog.querySelector(`button[title="${t}"]`);
            if (!b) throw new Error(`no tile ${t}`);
            return b;
          }),
        );
      return dialog;
    };
    fireEvent.click(screen.getByRole("tab", { name: "Add" })); // plan 62 S9
    fireEvent.click(screen.getByRole("button", { name: "Browse gallery" }));
    fireEvent.click(
      within(await pick("Lighthouse", "Small waves")).getByRole("button", { name: "Add" }),
    );
    await waitFor(() =>
      expect(adds).toEqual([{ take_ids: [pic.id] }, { take_ids: [waves.id], track: "A2" }]),
    );
    // a track's own picker: A2 lists the sound, never the picture
    rightClick(document.querySelector('[data-head="A2"]')!);
    fireEvent.click(item("Add clips to A2"));
    const dialog = await pick("Small waves");
    expect(dialog.querySelector('button[title="Lighthouse"]')).toBeNull();
  });

  it("a track header: Mute; the ruler: Add marker at the pointer, Clear range greyed", async () => {
    const { edits } = start();
    await screen.findByRole("heading", { name: `Timeline: ${TL.name}` });
    rightClick(document.querySelector('[data-head="A2"]')!);
    expect(labels()).toEqual([
      "Mute",
      "Add clips to A2",
      "New line",
      "Add audio track",
      "Remove track…",
    ]);
    fireEvent.click(item("Mute"));
    await waitFor(() => expect(edits.at(-1)).toEqual([{ op: "track", track: "A2", mute: true }]));
    rightClick(document.querySelector("[data-ruler]")!, 72 + 80);
    expect(why(item("Clear range"))).toBe("No range set");
    expect(item("Snapping").getAttribute("aria-checked")).toBe("true");
    fireEvent.click(item("Add marker"));
    await waitFor(() => expect(edits.at(-1)).toMatchObject([{ op: "marker", at: 2 }]));
  });
});

describe("Gallery", () => {
  const a = take({ title: "Fox at dusk", made_with: { seed: 43, prompt: "fox" } as S<"MadeWith"> });
  const b = take({ title: "Snow owl" });
  function start() {
    const patches: unknown[] = [];
    answer("GET", {
      "/v1/studio/takes/{take_id}": () => ({ data: { ...a, children: [] } }),
      "/v1/studio/takes/{take_id}/uses": () => ({
        data: {
          uses: [
            { workflow_id: "ltx-i2v", param: "image", title: "LTX Image to video", inputs: {} },
          ],
        },
      }),
      "/v1/studio/tools": () => ({ data: { tools: [] } }),
      "/v1/studio/library": () => ({ data: { items: [] } }),
      "/v1/studio/looks": () => ({ data: { looks: [] } }),
      "/v1/studio/loras": () => ({ data: { loras: [] } }),
    });
    vi.spyOn(api, "PATCH").mockImplementation(((_: string, init: { body: unknown }) => {
      patches.push(init.body);
      return reply({ ...a, starred: true });
    }) as never);
    render(<Gallery initial={{ takes: [a, b], next_cursor: null }} />);
    return { patches };
  }
  const card = (title: string) =>
    screen.getByText(title, { selector: "b" }).closest('[role="listitem"]')!;

  it("a take: the side panel's actions in its order; Use in › lists its offers; Star patches it", async () => {
    const { patches } = start();
    rightClick(card("Fox at dusk"));
    await waitFor(() => expect(item("Use in").getAttribute("aria-haspopup")).toBe("menu"));
    // the shared group order (Menus 1.2): open, run, take, links, organise, delete
    expect(labels()).toEqual([
      "Full screen",
      "Reuse settings",
      "What went in", // plan 54
      "Use in",
      "Add to timeline",
      "Star",
      "Rename",
      "Save as…",
      "Download",
      "Delete",
    ]);
    fireEvent.click(item("Save as…"));
    expect(buttons(1).map((b) => b.textContent)).toEqual(["Element", "Look", "Pipeline"]);
    rightClick(card("Fox at dusk"));
    fireEvent.click(item("Use in"));
    fireEvent.click(await waitFor(() => item("LTX Image to video")));
    expect(push).toHaveBeenCalledWith(`/?use=${a.id}&w=ltx-i2v`);
    rightClick(card("Fox at dusk"));
    fireEvent.click(item("Star"));
    await waitFor(() => expect(patches).toEqual([{ starred: true }]));
    rightClick(card("Fox at dusk"));
    fireEvent.click(item("Delete"));
    // Delete with Undo (plan 62 P3): no confirm; it hides, the toast holds Undo
    expect((await screen.findByRole("status", { name: "" })).textContent).toContain("Deleted");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(card("Fox at dusk")).toBeTruthy();
  });

  it("Select several: a card outside the picked ones is picked alone; the selection bar's actions", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    rightClick(card("Snow owl"));
    expect(header()).toBe("1 take");
    expect(labels()).toEqual([
      "Star",
      "Add to timeline",
      "Save as element",
      "Done",
      "Delete 1 take",
    ]);
    await waitFor(() => expect(screen.getByText("1 selected")).toBeTruthy());
    fireEvent.click(item("Delete 1 take"));
    await waitFor(() => expect(screen.queryByText("Snow owl", { selector: "b" })).toBeNull());
    expect(screen.getByText("Deleted")).toBeTruthy();
  });
});

describe("Gallery: music and sound (docs/mock/CreateMusicSound.dc.html 6a-6c)", () => {
  const made = (title: string) =>
    ({ workflow_id: "w", workflow_title: title, prompt: "p", seed: 31, inputs: {} }) as never;
  const song = take({
    title: "Rain on the window",
    kind: "audio",
    sound: "music",
    run_id: "r1",
    audio: { duration_s: 130 },
    made_with: made("ACE-Step 1.5"),
  });
  const fx = take({
    title: "Door creak",
    kind: "audio",
    sound: "sound",
    run_id: "r2",
    audio: { duration_s: 6 },
    made_with: made("Stable Audio 3"),
  });
  const withSound = take({
    title: "Fox trots in",
    kind: "video",
    run_id: "r2",
    made_with: made("MMAudio"),
  });
  const offer = (workflow_id: string, action: string) => ({
    workflow_id,
    action,
    title: workflow_id,
    param: "source.source",
    inputs: {},
  });
  function start() {
    answer("GET", {
      "/v1/studio/takes/{take_id}": () => ({ data: { ...song, children: [] } }),
      "/v1/studio/takes/{take_id}/uses": (init) => {
        const id = (init.params as { path: { take_id: string } }).path.take_id;
        return {
          data: {
            uses:
              id === song.id
                ? [
                    offer("ace-extend", "Extend"),
                    offer("ace-repaint", "Repaint"),
                    offer("ace-cover", "Cover"),
                    { ...offer("ltx-a2v", "Audio to video"), title: "LTX" },
                  ]
                : id === fx.id
                  ? [
                      offer("sa-repaint", "Repaint"),
                      offer("sa-vary", "Vary"),
                      offer("sa-extend", "Extend"),
                    ]
                  : [],
          },
        };
      },
      "/v1/studio/tools": () => ({ data: { tools: [] } }),
      "/v1/studio/library": () => ({ data: { items: [] } }),
      "/v1/studio/looks": () => ({ data: { looks: [] } }),
      "/v1/studio/loras": () => ({ data: { loras: [] } }),
    });
    render(<Gallery initial={{ takes: [song, fx, withSound], next_cursor: null }} />);
  }
  const card = (title: string) =>
    screen.getByText(title, { selector: "b" }).closest('[role="listitem"]')!;

  it("a music card: Play, Use in, the edits Repaint… Cover… Extend…; no looks or pipelines", async () => {
    start();
    rightClick(card("Rain on the window"));
    await waitFor(() => expect(labels()).toContain("Repaint…"));
    expect(labels()).toEqual([
      "Play",
      "Reuse settings",
      "What went in", // plan 54
      "Repaint…",
      "Cover…",
      "Extend…",
      "Use in",
      "Add to timeline",
      "Star",
      "Rename",
      "Download",
      "Delete",
    ]);
    fireEvent.click(item("Use in"));
    expect(item("Audio to video · LTX")).toBeTruthy();
    fireEvent.click(item("Cover…"));
    expect(push).toHaveBeenCalledWith(`/?use=${song.id}&w=ace-cover`);
  });

  it("a sound card: Vary in place of Cover", async () => {
    start();
    rightClick(card("Door creak"));
    await waitFor(() => expect(labels()).toContain("Vary…"));
    expect(labels().filter((l) => l!.endsWith("…"))).toEqual(["Repaint…", "Vary…", "Extend…"]);
    // Menus 1.3: Use in › stays, greyed Nothing fits inside
    fireEvent.click(item("Use in"));
    expect(buttons(1).map((b) => b.textContent)).toEqual(["Nothing fits"]);
    expect(buttons(1)[0].getAttribute("aria-disabled")).toBe("true");
  });

  it("a video with its sound: Play, Full screen, Sound only opens the sound take of its run", async () => {
    start();
    rightClick(card("Fox trots in"));
    expect(labels().slice(0, 3)).toEqual(["Play", "Full screen", "Reuse settings"]);
    fireEvent.click(item("Sound only"));
    await waitFor(() =>
      expect(
        screen.getByRole("complementary", { name: "Selected take" }).querySelector("audio"),
      ).toBeTruthy(),
    );
  });
});

describe("Create", () => {
  it("a session row: Open, Rename, Delete greyed while a run is going", async () => {
    answer("GET", {
      "/v1/studio/queue": () => ({
        data: { runs: [{ session_id: "s2", purpose: "run" }], hosts: [] },
      }),
    });
    const onOpen = vi.fn();
    const s = (id: string, title: string) => ({ id, title }) as S<"StudioSession">;
    render(
      <SessionMenu
        sessions={[s("s1", "Snow owl"), s("s2", "Fox at dusk")]}
        current="s1"
        hint=""
        onOpen={onOpen}
        onNew={vi.fn()}
        onRenamed={vi.fn()}
        onDeleted={vi.fn()}
        onError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Change session/ }));
    const row = await screen.findByText("Fox at dusk", { selector: "button" });
    await waitFor(() => expect(row.parentElement!.textContent).toContain("running"));
    rightClick(row);
    expect(labels()).toEqual(["Open", "Rename", "Delete"]);
    expect(why(item("Delete"))).toBe("Stop its runs first");
    fireEvent.click(item("Open"));
    expect(onOpen).toHaveBeenCalledWith("s2");
  });

  it("an @ chip: Edit for a known one, New element for an unknown; Write as text, Remove from prompt", async () => {
    answer("GET", {
      "/v1/studio/library": () => ({
        data: {
          items: [
            {
              id: "e1",
              kind: "element",
              handle: "fox",
              name: "Fox",
              group: "character",
              images: [],
            },
            {
              id: "e2",
              kind: "element",
              handle: "snowfield",
              name: "Snowfield",
              group: "location",
              images: [],
            },
          ],
        },
      }),
    });
    // the library is this tab's module state: read it again with these elements
    await act(() => reloadLibrary());
    const change = vi.fn();
    const Host = () => {
      const [v, setV] = React.useState("a @fox at dusk, @owl overhead");
      return (
        <PromptArea
          aria-label="Prompt"
          value={v}
          onChange={(x) => {
            change(x);
            setV(x);
          }}
        />
      );
    };
    const React = await import("react");
    render(<Host />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("Prompt");
    // a chip is the highlight layer's span under the textarea: the pointer over it
    const chipAt = async (handle: string) => {
      const span = await waitFor(() => {
        const el = [...document.querySelectorAll<HTMLElement>("[data-start]")].find(
          (x) => x.textContent === `@${handle}`,
        );
        if (!el) throw new Error("no chip");
        return el;
      });
      span.getClientRects = () =>
        [{ left: 0, right: 50, top: 0, bottom: 20 }] as unknown as DOMRectList;
      for (const o of document.querySelectorAll<HTMLElement>("[data-start]"))
        if (o !== span) o.getClientRects = () => [] as unknown as DOMRectList;
      fireEvent.contextMenu(box, { button: 2, clientX: 10, clientY: 10 });
    };
    await waitFor(() => expect(document.querySelector(".mention-unknown")).toBeTruthy());
    await chipAt("fox");
    expect(header()).toBe("@fox · Fox");
    expect(labels()).toEqual(["Edit @fox", "Replace with", "Write as text", "Remove from prompt"]);
    fireEvent.click(item("Replace with"));
    fireEvent.click(item("@snowfield"));
    expect(change).toHaveBeenLastCalledWith("a @snowfield at dusk, @owl overhead");
    await chipAt("owl");
    expect(header()).toBe("@owl · no element");
    expect(labels()[0]).toBe("New element @owl");
    fireEvent.click(item("Write as text"));
    expect(change).toHaveBeenLastCalledWith("a @snowfield at dusk, @@owl overhead");
    await chipAt("snowfield");
    fireEvent.click(item("Remove from prompt"));
    expect(change).toHaveBeenLastCalledWith("a  at dusk, @@owl overhead");
  });
});
