// @vitest-environment jsdom
// Slow-mo (API 1.168, plan 79; docs/mock/SlowmoFill.dc.html): the popup (SF1: RIFE preselected with its estimate;
// SF2: a model not downloaded greyed, the pick falling to the next; SF9/SF10: the plain drag's group, Done when the
// other is picked; Cancel commits nothing), a clip's badge from its fills (SF3, SF4, SF7), Magic's slowedBy (a fill
// shot trimmed longer, a plain shot dragged past its take) and the Timeline's playing fill.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { SlowmoDialog } from "@/components/slowmo";
import { slowedBy } from "@/components/magic/slowmo";
import { playingFills } from "@/components/timeline/slowmo";
import { fillState, filling, useFillWatch, type Fill, type FillPlan } from "@/lib/slowmo";
import type { Doc, Op, Takes } from "@/lib/magic";
import { answer } from "./helpers";

vi.mock("next/link", () => ({
  default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...p}>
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
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const plan = (gimm: string | null = null): FillPlan => ({
  frames: 240,
  models: [
    { model: "rife", seconds: 20, peak_gb: 1.8, present: true, reason: null },
    { model: "gimm", seconds: 180, peak_gb: 4, present: !gimm, reason: gimm },
  ],
});
const ask = (other?: string) => ({
  shot: "Shot 2",
  rate: 0.5,
  takeId: "t1",
  span: { in: 0, out: 5, frames: 240, fps: 24 },
  other,
});
const radios = () => screen.getAllByRole("radio");

describe("the popup", () => {
  it("preselects RIFE with its estimate and fills with it", async () => {
    answer("POST", { "/v1/studio/takes/{take_id}/fill": () => ({ data: plan() }) });
    const done = vi.fn();
    render(<SlowmoDialog ask={ask()} onCancel={() => undefined} onDone={done} />);
    expect(screen.getByText("Shot 2 · 0.5×")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("~20 s")).toBeTruthy());
    expect(radios().map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(screen.getByText("~3 min")).toBeTruthy();
    fireEvent.click(radios()[2]);
    fireEvent.click(screen.getByRole("button", { name: "Fill" }));
    expect(done).toHaveBeenCalledWith({ group: "slowmo", pick: "gimm" });
    expect(localStorage.getItem("helm.slowmo.last")).toBe("gimm"); // the device remembers it
  });

  it("greys a model that cannot run and falls to the next (SF2)", async () => {
    localStorage.setItem("helm.slowmo.last", "gimm");
    answer("POST", { "/v1/studio/takes/{take_id}/fill": () => ({ data: plan("Not downloaded") }) });
    render(<SlowmoDialog ask={ask()} onCancel={() => undefined} onDone={() => undefined} />);
    await waitFor(() => expect(screen.getByText(/Not downloaded/)).toBeTruthy());
    expect(radios()[2].getAttribute("aria-disabled")).toBe("true");
    expect(radios()[1].getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("link", { name: "Models" })).toBeTruthy();
  });

  it("greys both models with the plan's refusal and starts on Repeat frames", async () => {
    answer("POST", {
      "/v1/studio/takes/{take_id}/fill": () => ({ status: 422, error: { detail: "Over 20 s" } }),
    });
    const done = vi.fn();
    render(<SlowmoDialog ask={ask()} onCancel={() => undefined} onDone={done} />);
    await waitFor(() => expect(screen.getAllByText("Over 20 s")).toHaveLength(2));
    expect(radios().map((r) => r.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    fireEvent.click(radios()[1]);
    fireEvent.click(screen.getByRole("button", { name: "Fill" }));
    expect(done).toHaveBeenCalledWith({ group: "slowmo", pick: "repeat" });
  });

  it("asks Slow-mo or Keep on a plain drag: the other is Done, nothing filled (SF10)", async () => {
    answer("POST", { "/v1/studio/takes/{take_id}/fill": () => ({ data: plan() }) });
    const done = vi.fn();
    render(<SlowmoDialog ask={ask("Keep 5.0 s")} onCancel={() => undefined} onDone={done} />);
    await waitFor(() => expect(screen.getByText("~20 s")).toBeTruthy());
    act(() => fireEvent.click(screen.getByRole("button", { name: "Keep 5.0 s" })));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(done).toHaveBeenCalledWith({ group: "other", pick: "rife" });
  });
});

const fill = (over: Partial<Fill>): Fill => ({
  take_id: null,
  run_id: "r1",
  model: "rife",
  rate: 0.5,
  in: 0,
  out: 5,
  frames: 240,
  fps: 24,
  state: "running",
  progress: 0.42,
  error: null,
  current: true,
  used: false,
  uses: 0,
  bytes: 0,
  ...over,
});

describe("a clip's fill", () => {
  it("shows its run, its model once ready, and Fill failed with the reason", () => {
    expect(fillState([fill({})]).badge).toMatchObject({ text: "RIFE 42%", look: "run", pct: 42 });
    expect(fillState([fill({ state: "waiting", progress: null })]).badge?.text).toBe("Waiting");
    expect(fillState([fill({ state: "ready", take_id: "f1" })]).badge).toMatchObject({
      text: "RIFE",
      look: "ok",
    });
    expect(fillState([fill({ state: "failed", error: "Out of memory" })]).badge).toMatchObject({
      text: "! Fill failed",
      title: "Out of memory",
    });
    expect(fillState([fill({ current: false })]).badge).toBeUndefined();
  });

  it("plays the ready version only while the clip's key holds", () => {
    const tl = {
      fills: { a: [fill({ state: "ready", take_id: "f1", progress: null })] },
    } as never;
    const doc = {
      target: { width: 64, height: 64, fps: 24, sample_rate: 48000 },
      tracks: [
        {
          kind: "video",
          clips: [
            { id: "a", take_id: "o", in: 0, out: 5, hold: 10, speed: "fill", frames: "rife" },
          ],
        },
      ],
    } as never;
    expect(playingFills(doc, tl)).toEqual({ a: { take: "f1", from: 0 } });
    const longer = {
      ...(doc as object),
      tracks: [
        {
          kind: "video",
          clips: [
            { id: "a", take_id: "o", in: 0, out: 5, hold: 12, speed: "fill", frames: "rife" },
          ],
        },
      ],
    } as never;
    expect(playingFills(longer, tl)).toEqual({});
  });

  it("shows a new version rendering over a ready one while the ready one plays (alpha.18 row 8)", () => {
    const list = [
      fill({ state: "waiting", progress: null, run_id: "r2" }),
      fill({ state: "ready", take_id: "f1", progress: null }),
    ];
    expect(fillState(list).badge?.text).toBe("Waiting");
    expect(filling({ a: list })).toBe(true);
    const doc = {
      target: { width: 64, height: 64, fps: 24, sample_rate: 48000 },
      tracks: [
        {
          kind: "video",
          clips: [
            { id: "a", take_id: "o", in: 0, out: 5, hold: 10, speed: "fill", frames: "rife" },
          ],
        },
      ],
    } as never;
    expect(playingFills(doc, { fills: { a: list } } as never)).toEqual({ a: { take: "f1", from: 0 } });
  });
});

describe("Magic", () => {
  const takes: Takes = {
    o: { id: "o", block: "s", status: "done", inputs: "", duration: 5, kind: "video" },
  };
  const shot = (over: object) =>
    ({
      id: "s",
      lane: "shots",
      at: 0,
      length: 120,
      kind: "video",
      name: "Shot 2 · fox trots in",
      request: { kind: "video" },
      takes: ["o"],
      effects: [],
      ...over,
    }) as Doc["blocks"][number];
  const board = (b: object): Doc =>
    ({
      target: { width: 64, height: 64, fps: 24, sample_rate: 48000 },
      blocks: [shot(b)],
      lanes: [],
    }) as unknown as Doc;
  const trim: Op[] = [{ op: "trim", id: "s", length: 240 }];

  it("asks for a fill shot trimmed longer and for a plain shot dragged past its take", () => {
    expect(
      slowedBy(board({ speed: "fill" }), board({ speed: "fill", length: 240 }), trim, takes),
    ).toMatchObject({
      plain: false,
      dur: 5,
    });
    expect(slowedBy(board({}), board({ length: 240 }), trim, takes)).toMatchObject({ plain: true });
    // within its take, a frames answer, or faster: never
    expect(slowedBy(board({}), board({ length: 100 }), trim, takes)).toBeNull();
    const answered: Op[] = [
      ...trim,
      { op: "block", id: "s", set: { speed: "fill", frames: "rife" } },
    ];
    expect(slowedBy(board({}), board({ length: 240, speed: "fill" }), answered, takes)).toBeNull();
  });
});

describe("a fill started elsewhere", () => {
  it("reads the clip again once its take's open fill runs change, in any session (alpha.18 row 8)", async () => {
    vi.useFakeTimers();
    let runs: unknown[] = [];
    const run = (id: string, take: string, workflow_id = "fill") => ({
      id,
      workflow_id,
      status: "queued",
      inputs: { "fill.source": { take_id: take, in: 0, out: 2 } },
    });
    answer("GET", { "/v1/studio/queue": () => ({ data: { runs, hosts: [] } }) });
    const reload = vi.fn();
    renderHook(() => useFillWatch(["o"], reload));
    await act(() => vi.advanceTimersByTimeAsync(0));
    runs = [run("x", "other"), run("y", "o", "upscale")]; // another take's fill, a run that is no fill
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(reload).not.toHaveBeenCalled();
    runs = [run("r", "o")]; // started
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(reload).toHaveBeenCalledTimes(1);
    runs = []; // landed or failed
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(reload).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
