// @vitest-environment jsdom
// Export's Upscale them first (API 1.124, plan 48 phase 3; docs/mock/Upscale.dc.html frame 5E): the shots below the
// canvas by number, the switch on by default with the upscales' time, and the export's upscale; off, a plain export.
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
const reply = (data: unknown) =>
  Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) });

function open() {
  const clips = TL.tracks[0].clips;
  const plan = {
    revision: TL.revision,
    stream_copy: true,
    reasons: [],
    blocked: [],
    output: { width: 256, height: 128, fps: 24, sample_rate: 48000, video_bitrate: null },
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
    const { bodies, clips } = open();
    const n = (i: number) => clips[i].number ?? i + 1;
    expect(await screen.findByText(`2 shots below canvas: ${n(0)}, ${n(2)}`)).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Upscale them first" }).getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByText("~16 min")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ revision: TL.revision, upscale: { model: "3b" } }]),
    );
    expect(await screen.findByText("upscaling 0 first")).toBeTruthy();
  });
  it("off: a plain export", async () => {
    const { bodies } = open();
    fireEvent.click(await screen.findByRole("switch", { name: "Upscale them first" }));
    expect(screen.queryByText("~16 min")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(bodies).toEqual([{ revision: TL.revision }]));
  });
});
