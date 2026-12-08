// @vitest-environment jsdom
// Export's Upscale them first (API 1.124, plan 48 phase 3; docs/mock/Upscale.dc.html frame 5E): the shots below the
// canvas and the upscales' time, and the export's upscale; off, a plain export. Alpha.11 row 8 (plan 58): the shot
// numbers live in each line's popup (design system CountPopup; docs/mock/TimelineDialogs.dc.html, Export frame), and
// the plan's reasons group by (code, shape) into one counted line.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import fixture from "../../../contracts/fixtures/http/Timeline.valid.json";
import { api, type S } from "@/lib/api";
import { Export } from "@/components/timeline/dialogs";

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
});

const TL = fixture as unknown as S<"Timeline">;
// what the dialog sends back (alpha.11 row 10): the plan's resolved settings
const MATCH = {
  preset: "match",
  video: "h264",
  size: "sequence",
  fps: null,
  quality: "auto",
  audio: { sample_rate: 48000, kbps: 192 },
  range: null,
};
const reply = (data: unknown) =>
  Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) });

function open(reasons: unknown[] = []) {
  const clips = TL.tracks[0].clips;
  const plan = {
    revision: TL.revision,
    stream_copy: true,
    reasons,
    blocked: [],
    output: {
      width: 256,
      height: 128,
      fps: 24,
      sample_rate: 48000,
      container: "mp4",
      video_codec: "h264",
      audio_bitrate: 192000,
      video_bitrate: null,
    },
    settings: { ...MATCH, name: null },
    encoder: "libx264",
    hosts: [{ host: "fake", env: "fake", encoders: ["libx264"] }],
    frames: 72,
    duration_s: 3,
    estimated_bytes: 1000,
    host: "fake",
    env: "fake",
    hardware: false,
    below_canvas: [clips[0], clips[2]].map((c) => ({
      clip: c.id,
      take_id: c.take_id,
      width: 128,
      height: 64,
      seconds: 480,
    })),
  };
  const bodies: unknown[] = [];
  vi.spyOn(api, "POST").mockImplementation(((path: string, init: { body: unknown }) => {
    if (path.endsWith("/plan")) return reply(plan);
    bodies.push(init.body);
    return reply({
      id: "j1",
      status: "queued",
      progress: null,
      upscale: { model: "3b", waiting: true, runs: [] },
    });
  }) as never);
  vi.spyOn(api, "GET").mockImplementation(((path: string) =>
    reply(
      path.endsWith("/exports") ? { jobs: [] } : { id: "j1", status: "queued", progress: null },
    )) as never);
  render(<Export open tl={TL} onClose={() => undefined} />);
  return { bodies, clips };
}

describe("Export: Upscale them first", () => {
  it("lists the shots below the canvas and upscales them first by default", async () => {
    const { bodies } = open();
    expect(await screen.findByText("2 shots below canvas")).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Upscale them first" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByText("~16 min")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { revision: TL.revision, settings: MATCH, upscale: { model: "3b" } },
      ]),
    );
    expect(await screen.findByText(/· Upscaling 0 first/)).toBeTruthy(); // plan 62 TD1
  });
  it("off: a plain export", async () => {
    const { bodies } = open();
    fireEvent.click(await screen.findByRole("switch", { name: "Upscale them first" }));
    expect(screen.queryByText("~16 min")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(bodies).toEqual([{ revision: TL.revision, settings: MATCH }]));
  });
  it("row 8: the below-canvas numbers open from the line's popup", async () => {
    open();
    const line = await screen.findByRole("button", { name: /2 shots below canvas/ });
    expect(screen.queryByText("1, 3")).toBeNull();
    fireEvent.click(line);
    expect(await screen.findByText("1, 3")).toBeTruthy();
    fireEvent.click(line);
    await waitFor(() => expect(screen.queryByText("1, 3")).toBeNull());
  });
  it("row 8: the plan's reasons group by code and shape, the numbers in the popup", async () => {
    // clips a and c share their take's shape (256 × 128): one counted line; b's image reason happens once
    open([
      { code: "size", clip: "a", message: "Shot 1 is 256 × 128; the sequence is 256 × 128" },
      { code: "image", clip: "b", message: "Shot 2 is an image" },
      { code: "size", clip: "c", message: "Shot 3 is 256 × 128; the sequence is 256 × 128" },
    ]);
    const mono = await screen.findByText("256 × 128 · canvas 256 × 128");
    const line = mono.closest("button")!;
    expect(line.textContent).toContain("2 shots");
    expect(screen.getByText("Shot 2 is an image")).toBeTruthy();
    fireEvent.click(line);
    expect(await screen.findByText("1, 3")).toBeTruthy();
  });
});
