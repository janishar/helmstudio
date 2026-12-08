// @vitest-environment jsdom
// Plan 56, take dialogs everywhere: takeActions gives What went in (a made take) and Compare with original (an
// upscaled, revoiced or edited take, never audio); the host opens the shared dialogs; Gallery's Versions shows
// Compare; batch review's take menu opens What went in. Create, Magic and Timeline's rows: their menu tests.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import reviewFixture from "../../../contracts/fixtures/http/BatchReview.valid.2.json";
import batchFixture from "../../../contracts/fixtures/http/Batch.valid.3.json";
import type { S } from "@/lib/api";
import { closeMenu } from "@/components/context-menu";
import { Review } from "@/components/pipelines/review";
import {
  openTakeDialog,
  originalOf,
  svgDownload,
  takeActions,
  TakeDialogs,
} from "@/components/take/dialogs";
import { answer, take, video } from "./helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/pipelines/pipelines", () => ({
  followBatch: () => () => undefined,
  StateChip: () => null,
}));
vi.mock("@/components/pipelines/memory", () => ({
  useMemory: () => ({ list: null, error: "", load: () => undefined }),
  MemoryDialog: () => null,
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  act(() => {
    openTakeDialog(null);
    closeMenu();
  });
  cleanup();
  vi.restoreAllMocks();
});

type Take = S<"Take">;
const made = (workflow_id: string, over: Partial<Take> = {}) =>
  video(4, 24, {
    made_with: {
      workflow_id,
      workflow_title: workflow_id,
      inputs: {},
      prompt: "a fox runs",
      seed: 7,
      model: null,
    },
    ...over,
  });
const serve = (takes: Take[]) =>
  answer("GET", {
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      const t = takes.find((x) => x.id === id);
      return t ? { data: t } : { status: 404, error: { detail: "Not found." } };
    },
  });
const ids = (t: Parameters<typeof takeActions>[0]) => takeActions(t).map((x) => x.id);

describe("takeActions", () => {
  it("What went in on a made take; Compare only with an original", () => {
    const src = video(4);
    expect(ids(made("ltx-video"))).toEqual(["take.what_went_in"]);
    expect(ids(made("upscale", { parents: [src.id] }))).toEqual([
      "take.what_went_in",
      "take.compare_original",
    ]);
    // an image to video: made from a picture, not a version of it
    expect(originalOf(made("ltx-video", { parents: [src.id] }))).toBeUndefined();
    // an edit: no made_with, its source is the original
    expect(ids(take({ source: "tool", parents: [src.id] }))).toEqual(["take.compare_original"]);
    expect(ids(take({ kind: "audio", source: "tool", parents: [src.id] }))).toEqual([]);
    // a Timeline take
    expect(ids({ id: "t", kind: "video", workflow_id: "upscale", upscale_of: src.id })).toEqual([
      "take.what_went_in",
      "take.compare_original",
    ]);
    expect(ids({ id: "t", kind: "video", workflow_id: null })).toEqual([]);
    // a bare id (a batch candidate) is a made take
    expect(ids({ id: "t" })).toEqual(["take.what_went_in"]);
  });
});

describe("the dialog host", () => {
  it("What went in: the take's Made with; a Made from thumb opens its own", async () => {
    const src = take({ title: "Fox still" });
    const t = made("upscale", { title: "Fox run", parents: [src.id] });
    serve([src, t]);
    render(<TakeDialogs />);
    act(() => takeActions(t)[0].onPick!());
    const d = await screen.findByRole("dialog", { name: "Fox run" });
    expect(await within(d).findByText("a fox runs")).toBeTruthy();
    fireEvent.click(await within(d).findByRole("button", { name: "Reference 1: Fox still" }));
    expect(await screen.findByRole("dialog", { name: "Fox still" })).toBeTruthy();
  });

  it("Compare with original: the wipe, each side named with its size, one play for both", async () => {
    const src = video(4, 24, { width: 864, height: 480 });
    const t = made("upscale", { width: 1296, height: 720, parents: [src.id] });
    serve([src, t]);
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    render(<TakeDialogs />);
    act(() => takeActions(t)[1].onPick!());
    const d = screen.getByRole("dialog", { name: "Compare with original" });
    expect(await within(d).findByText("Original 864×480")).toBeTruthy();
    expect(within(d).getByText("Upscaled 1296×720")).toBeTruthy();
    expect(d.querySelectorAll("video[autoplay]").length).toBe(0);
    fireEvent.click(within(d).getByRole("button", { name: "Play" }));
    expect(play).toHaveBeenCalledTimes(2);
    fireEvent.click(within(d).getByRole("button", { name: "Pause" }));
    expect(pause).toHaveBeenCalledTimes(2);
    fireEvent.change(within(d).getByRole("slider", { name: "Wipe" }), { target: { value: 30 } });
    expect(d.querySelectorAll("video")[1].getAttribute("style")).toContain("inset(0 0 0 30%)");
    // TakeDialogs G13: Side by side drops the wipe; the time shows
    expect(within(d).getByLabelText("Time").textContent).toBe("0:00.00 / 0:04.00");
    fireEvent.click(within(d).getByRole("button", { name: "Side by side" }));
    expect(within(d).queryByRole("slider", { name: "Wipe" })).toBeNull();
    expect(d.querySelectorAll("video")[1].getAttribute("style")).toBeNull();
  });
});

describe("an SVG take (plan 65, SV2 and SV3)", () => {
  const src = take({ title: "North logo" });
  const svg = take({
    title: "North logo · SVG",
    format: "svg",
    svg: { url: "/files/u/x/0.svg?sig=1", bytes: 18_000 },
    parents: [src.id],
    made_with: {
      workflow_id: "to-svg",
      workflow_title: "Image → SVG",
      inputs: { "to_svg.source": { take_id: src.id }, "to_svg.detail": "exact" },
      prompt: "",
      seed: null,
      model: null,
    },
  });

  it("Copy SVG copies its text; Download › SVG · PNG; another take keeps its own Download", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<svg/>"));
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    const copy = takeActions(svg).find((x) => x.id === "take.copy_svg")!;
    await act(async () => copy.onPick!());
    expect(fetch).toHaveBeenCalledWith("/files/u/x/0.svg?sig=1");
    expect(write).toHaveBeenCalledWith("<svg/>");
    const base = { id: "take.export_file", label: "Download", onPick: () => {} };
    expect(svgDownload(svg, base).items?.map((x) => x && x !== "-" && x.label)).toEqual([
      "SVG",
      "PNG",
    ]);
    expect(svgDownload(src, base)).toBe(base);
    expect(takeActions(src).some((x) => x.id === "take.copy_svg")).toBe(false);
  });

  it("its view: Preview, the read-only Code, the Original; Exact and its size", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('<svg viewBox="0 0 8 8"/>'));
    serve([src, svg]);
    render(<TakeDialogs />);
    act(() => openTakeDialog({ svg: svg.id, title: svg.title }));
    const d = await screen.findByRole("dialog", { name: "North logo · SVG" });
    expect(await within(d).findByText("Exact · 18 KB")).toBeTruthy();
    expect(within(d).getByRole("img", { name: "North logo · SVG" }).getAttribute("src")).toBe(
      "/files/u/x/0.svg?sig=1",
    );
    fireEvent.click(within(d).getByRole("tab", { name: "Code" }));
    expect((await within(d).findByLabelText("SVG code")).textContent).toBe(
      '<svg viewBox="0 0 8 8"/>',
    );
    fireEvent.click(within(d).getByRole("tab", { name: "Original" }));
    expect(await within(d).findByRole("img", { name: "North logo, the original" })).toBeTruthy();
  });
});

describe("batch review", () => {
  it("a candidate's menu: What went in opens the shared dialog", async () => {
    const review = reviewFixture as unknown as S<"BatchReview">;
    const c = review.items[0].candidates[0];
    serve([take({ id: c.take_id, made_with: made("qwen-image").made_with })]);
    render(
      <>
        <Review
          id={review.batch_id}
          initial={{ batch: batchFixture as unknown as S<"Batch">, review }}
        />
        <TakeDialogs />
      </>,
    );
    const tile = screen.getAllByRole("button", { name: /^Take 1/ })[0];
    fireEvent.contextMenu(tile, { button: 2, clientX: 10, clientY: 10 });
    const row = [...document.querySelectorAll<HTMLElement>(".cm [data-lv]")].find(
      (x) => x.textContent === "What went in",
    );
    fireEvent.click(row!);
    expect(await screen.findByText("a fox runs")).toBeTruthy();
  });

  it("Enter on another button is that button's, never the page's Pick", () => {
    const review = reviewFixture as unknown as S<"BatchReview">;
    render(
      <Review
        id={review.batch_id}
        initial={{ batch: batchFixture as unknown as S<"Batch">, review }}
      />,
    );
    // not prevented: the browser clicks Reject itself
    expect(
      fireEvent.keyDown(screen.getByRole("button", { name: /^Reject/ }), { key: "Enter" }),
    ).toBe(true);
    expect(
      fireEvent.keyDown(screen.getAllByRole("button", { name: /^Take 1/ })[0], { key: "Enter" }),
    ).toBe(false);
  });
});
