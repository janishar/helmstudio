// @vitest-environment jsdom
// Send to Timeline (MagicBoard frame 9, plan 39 phase G): the dialog's rows from studio's plan, the sends list's
// right-click menu, a morph's items in its join's menu, its block over the join and its status.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { closeMenu, type Item, type MenuItem } from "@/components/context-menu";
import { joinMenu, sendMenu, type Act } from "@/components/magic/menus";
import {
  MorphBlocks,
  goesRows,
  joinRows,
  morphStatus,
  morphTake,
  when,
  boardSequence,
  currentSend,
  useSendFlows,
  sendSummary,
  type SendApi,
  type Send,
  type SendPlan,
} from "@/components/magic/send";
import { joins, type Doc } from "@/lib/magic";
import { sampleBoard } from "@/lib/magic-fixture";

afterEach(() => {
  act(closeMenu);
  cleanup();
});
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

const labels = (items: Item[]) =>
  items.filter((x): x is MenuItem | "-" => !!x).map((x) => (x === "-" ? "-" : x.label));
const item = (items: Item[], label: string) =>
  items.find((x): x is MenuItem => !!x && x !== "-" && x.label === label)!;

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

/** the sample board with Shot 1 → Shot 2 a morph that has two takes */
function morphBoard(): Doc {
  const { doc } = sampleBoard();
  const shots = doc.lanes.find((l) => l.role === "shots")!;
  const j = joins(doc, shots.id).find((x) => x.between)!;
  return {
    ...doc,
    transitions: [
      ...doc.transitions.filter((t) => t.between?.join() !== j.between!.join()),
      { id: "tm", between: j.between, kind: "morph", length: 24, takes: [T1, T2] },
    ],
  };
}

function actOn(doc: Doc, over: Partial<Act> = {}) {
  const { takes } = sampleBoard();
  return {
    doc,
    takes,
    mode: "insert",
    playhead: 0,
    sel: [],
    edit: vi.fn(),
    run: vi.fn(),
    select: vi.fn(),
    open: vi.fn(),
    add: vi.fn(),
    play: vi.fn(),
    seek: vi.fn(),
    rename: vi.fn(),
    used: vi.fn(),
    paste: null,
    copyText: vi.fn(),
    openMorph: vi.fn(),
    ...over,
  } as Act & { run: ReturnType<typeof vi.fn>; openMorph: ReturnType<typeof vi.fn> };
}

const plan: SendPlan = {
  name: "The Last Tide · send 3",
  revision: 41,
  goes: [
    { lane: "shots", name: "Shots", kind: "video", blocks: 3, track: "V1", linked: 0 },
    { lane: "lines", name: "Mara's lines", kind: "voice", blocks: 2, track: "A2", linked: 2 },
    { lane: "music", name: "Music", kind: "music", blocks: 1, track: "A3", linked: 0 },
  ],
  joins: [
    { transition: "t1", kind: "fade_in", how: "baked" },
    { transition: "t2", kind: "dissolve", how: "kept" },
    { transition: "t3", kind: "wipe", how: "baked" },
    { transition: "t4", kind: "morph", how: "clip" },
  ],
  effects: [{ block: "s2", name: "Grade · warm", how: "baked" }],
  warnings: ["Shot 3 is out of date: sends take 2 as it is"],
  bakes: 3,
  bake_seconds: 20,
  host: "mac-studio",
};

describe("the send dialog's rows", () => {
  it("what goes: each lane on its track, the shots' picked takes, the lines linked", () => {
    expect(goesRows(plan)).toEqual([
      { kind: "video", text: "3 shots on V1", note: "picked takes" },
      { kind: "voice", text: "2 lines on A2", note: "linked to their shots" },
      { kind: "music", text: "1 cue on A3", note: "" },
    ]);
  });
  it("MD14: one line of what goes", () => {
    expect(sendSummary(plan)).toBe("3 shots · 2 lines · 1 cue · 4 joins");
    expect(sendSummary({ ...plan, goes: [], joins: [] })).toBe("Nothing has a take yet");
  });
  it("the joins by what happens to them, the board's cuts kept with the dissolves", () => {
    expect(joinRows(plan, 1)).toEqual([
      { how: "kept", names: "Dissolve, Cut", note: "kept as they are" },
      { how: "baked", names: "Fade in, Wipe", note: "baked into a short clip" },
      { how: "clip", names: "Morph", note: "its own clip" },
    ]);
  });
  it("when a send was made", () => {
    const now = new Date(2026, 10, 27, 12, 0);
    expect(when(new Date(2026, 10, 27, 11, 59, 30).toISOString(), now)).toBe("now");
    expect(when(new Date(2026, 10, 26, 9, 0).toISOString(), now)).toBe("yesterday");
  });
});

describe("a send's menu (frame 10)", () => {
  const send = (over: Partial<Send> = {}): Send => ({
    id: "s",
    name: "The Last Tide · send 3",
    revision: 41,
    status: "done",
    timeline_id: "c3a1f2e4-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    bakes: 0,
    baked: 0,
    failure: null,
    made_at: "2026-11-27T10:48:00Z",
    ...over,
  });
  it("Open in Timeline, Restore board to its revision, Remove from list", () => {
    const on = { open: vi.fn(), restore: vi.fn(), remove: vi.fn() };
    const m = sendMenu(on, send());
    expect(m.title).toBe("The Last Tide · send 3");
    expect(labels(m.items)).toEqual([
      "Open in Timeline",
      "Restore board to rev 41",
      "-",
      "Remove from list",
    ]);
    item(m.items, "Restore board to rev 41").onPick?.();
    expect(on.restore).toHaveBeenCalled();
  });
  it("Open is greyed while it bakes, once it failed, and once its sequence is deleted", () => {
    const on = { open: vi.fn(), restore: vi.fn(), remove: vi.fn() };
    expect(item(sendMenu(on, send({ status: "baking" })).items, "Open in Timeline").off).toBe(
      "Still baking",
    );
    expect(
      item(
        sendMenu(on, send({ status: "failed", failure: "a bake failed: boom" })).items,
        "Open in Timeline",
      ).off,
    ).toBe("a bake failed: boom");
    expect(item(sendMenu(on, send({ timeline_gone: true })).items, "Open in Timeline").off).toBe(
      "Its sequence was deleted",
    );
  });
});

describe("a morph", () => {
  it("its join's menu opens it and generates its take", () => {
    const d = morphBoard();
    const a = actOn(d);
    const shots = d.lanes.find((l) => l.role === "shots")!;
    const j = joins(d, shots.id).find((x) => x.kind === "morph")!;
    const m = joinMenu(a, j);
    expect(labels(m.items)).toContain("Open");
    expect(labels(m.items)).toContain("Generate again");
    item(m.items, "Open").onPick?.();
    expect(a.openMorph).toHaveBeenCalledWith("tm");
    item(m.items, "Generate again").onPick?.();
    expect(a.run).toHaveBeenCalledWith(["tm"]);
  });
  it("its status and shown take: the pinned one, else its latest", () => {
    const t = morphBoard().transitions.find((x) => x.id === "tm")!;
    expect(morphTake(t)).toBe(T2);
    expect(morphTake({ ...t, pinned: T1 })).toBe(T1);
    expect(morphStatus(t, {}).s).toBe("done");
    expect(
      morphStatus(
        { ...t, takes: [] },
        { "run:x": { id: "run:x", block: "tm", status: "running", progress: 40, inputs: "" } },
      ),
    ).toEqual({ s: "running", progress: 40 });
  });
  it("is drawn as its own block over its join; a click opens it", () => {
    const d = morphBoard();
    const a = actOn(d);
    const shots = d.lanes.find((l) => l.role === "shots")!;
    render(<MorphBlocks act={a} lane={shots} pf={10} />);
    fireEvent.click(screen.getByRole("button", { name: /^Morph 1 s, Done/ }));
    expect(a.openMorph).toHaveBeenCalledWith("tm");
  });
});

describe("Export: the board's sequence", () => {
  it("sends with studio's name and waits out the bakes", async () => {
    const base = { id: "s1", name: "Board · send 1", revision: 3, bakes: 1, failure: null };
    const sent: (string | undefined)[] = [];
    const sends = {
      key: "b1",
      send: async (name?: string) => (
        sent.push(name),
        { ...base, status: "baking", baked: 0, timeline_id: null }
      ),
      list: async () => [{ ...base, status: "done", baked: 1, timeline_id: T1 }],
    } as unknown as SendApi;
    const lines: string[] = [];
    const s = await boardSequence(sends, (l) => lines.push(l));
    expect(sent).toEqual([undefined]);
    expect(s.timeline_id).toBe(T1);
    expect(lines).toEqual(["sending", "baking 0/1"]);
  }, 10_000);
  it("a failed send says why", async () => {
    const sends = {
      key: "b1",
      send: async () => ({ id: "s1", status: "failed", failure: "a bake failed: boom" }),
    } as unknown as SendApi;
    await expect(boardSequence(sends, () => undefined)).rejects.toThrow(
      "Not sent: a bake failed: boom",
    );
  });
});

/** Send ▾'s picks (plan 62 S3, S10) as two buttons. */
function Flows(p: Parameters<typeof useSendFlows>[0]) {
  const f = useSendFlows(p);
  return (
    <>
      <button type="button" onClick={f.send}>
        Send to Timeline
      </button>
      <button type="button" onClick={() => void f.openTimeline()}>
        Open in Timeline
      </button>
      <button type="button" onClick={() => void f.exportBoard()}>
        Export
      </button>
      {f.ui}
    </>
  );
}

describe("Export from Magic (plan 62 MD15)", () => {
  it("opens the Export dialog at once: Sending the board, then a failed send inline with Retry", async () => {
    let fail: (s: unknown) => void = () => undefined;
    const sends = {
      key: "b1",
      send: () => new Promise((r) => (fail = r)),
    } as unknown as SendApi;
    render(
      <Flows doc={sampleBoard().doc} name="Rainy bus" sends={sends} onSent={() => undefined} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const dlg = await screen.findByRole("dialog", { name: "Export" });
    expect(within(dlg).getByText("Sending the board · sending")).toBeTruthy();
    expect(
      (within(dlg).getByRole("textbox", { name: "File name" }) as HTMLInputElement).value,
    ).toBe("Rainy bus");
    // alpha.12 row 42: the preview strip's tiles wait for the plan
    expect(within(dlg).getByTitle("File size").textContent).toBe("—");
    await act(async () => fail({ id: "s1", status: "failed", failure: "Shot 2 has no take" }));
    expect(await within(dlg).findByText("Not sent: Shot 2 has no take")).toBeTruthy();
    expect(within(dlg).getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});

describe("Send to Timeline: the board's current send", () => {
  const s = (over: Partial<Send>) =>
    ({
      id: "s",
      name: "B · send 1",
      revision: 3,
      status: "done",
      timeline_id: T1,
      timeline_gone: false,
      ...over,
    }) as Send;
  it("is a done send of this revision with its sequence", () => {
    expect(currentSend([s({ revision: 2, id: "old" }), s({})], 3)?.id).toBe("s");
    expect(currentSend([s({})], 4)).toBeUndefined();
    expect(currentSend([s({ status: "baking", timeline_id: null })], 3)).toBeUndefined();
    expect(currentSend([s({ timeline_gone: true })], 3)).toBeUndefined();
  });
  it("opens it instead of the dialog once studio still has it", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(
      <Flows
        doc={sampleBoard().doc}
        sends={{ key: "b1", plan: async () => ({ plan, send: s({}), reused: true }) } as SendApi}
        current={s({})}
        onSent={() => undefined}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Open in Timeline" })),
    );
    expect(assign).toHaveBeenCalledWith(`/timeline?t=${T1}`);
    vi.unstubAllGlobals();
  });
  it("its sequence deleted in another tab: the dialog, not the gone sequence", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(
      <Flows
        doc={sampleBoard().doc}
        sends={{ key: "b1", plan: async () => ({ plan }) } as SendApi}
        current={s({})}
        onSent={() => undefined}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Open in Timeline" })),
    );
    expect(assign).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Send" })).toBeTruthy();
    vi.unstubAllGlobals();
  });
  it("a send still baking at this revision: the dialog's Send gets it, no 409", async () => {
    const baking = s({ status: "baking", timeline_id: null });
    const send = vi.fn(async () => baking);
    const onSent = vi.fn();
    render(
      <Flows
        doc={sampleBoard().doc}
        sends={
          {
            key: "b1",
            plan: async () => ({ plan, send: baking, reused: true }),
            send,
          } as unknown as SendApi
        }
        onSent={onSent}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Send to Timeline" }));
    const go = await screen.findByRole("button", { name: "Send" });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => fireEvent.click(go));
    expect(onSent).toHaveBeenCalledWith(baking);
  });
});
