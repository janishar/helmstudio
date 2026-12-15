// @vitest-environment jsdom
// Export's Upscale card (plan 82, API 1.171; docs/mock/RedesignTimelinePipelinesDeep.dc.html #t1c-a to #t1c-d): the
// pick and the shots below the output size, the popup's rows with their times (a greyed one its reason), Off sends no
// upscale, the last pick remembered, the job's upscaling line. Alpha.11 row 8 (plan 58): the shot numbers live in each
// line's popup (design system CountPopup), and the plan's reasons group by (code, shape) into one counted line.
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
  localStorage.clear();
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

type Row = { model: string; seconds: number; reason: string | null };
const ROWS: Row[] = [
  { model: "auto", seconds: 360, reason: null },
  { model: "anime", seconds: 300, reason: null },
  { model: "general", seconds: 480, reason: null },
  { model: "natural", seconds: 420, reason: null },
  { model: "3b", seconds: 2520, reason: null },
];

function open(
  reasons: unknown[] = [],
  {
    upscales = ROWS,
    below = true,
    job,
    done,
  }: { upscales?: Row[]; below?: boolean; job?: unknown; done?: unknown } = {},
) {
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
    below_canvas: (below ? [clips[0], clips[2]] : []).map((c) => ({
      clip: c.id,
      take_id: c.take_id,
      width: 128,
      height: 64,
      seconds: 180,
      model: "anime",
    })),
    upscales,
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
  vi.spyOn(api, "GET").mockImplementation(((
    path: string,
    init?: { params?: { path?: { run_id?: string } } },
  ) =>
    reply(
      path.endsWith("/exports")
        ? { jobs: job ? [job] : [] }
        : path.includes("/runs/")
          ? RUNS[init!.params!.path!.run_id!]
          : (done ?? job ?? { id: "j1", status: "queued", progress: null }),
    )) as never);
  render(<Export open tl={TL} onClose={() => undefined} />);
  return { bodies, clips };
}

const RUNS: Record<string, unknown> = {
  r1: { id: "r1", status: "succeeded", progress: null },
  r2: { id: "r2", status: "running", progress: { node: "up", step: 30, of: 120, eta_s: 170 } },
};
const card = () => screen.getByRole("button", { name: /^Upscale/ });
const foot = () => document.querySelector(".xct")!.textContent;
const row = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Upscale"] button.vr')].find((b) =>
    b.textContent?.includes(label),
  )!;

describe("Export: the Upscale card", () => {
  it("T1c-a: Auto by default, the shots below the output size, the time in the foot; sends auto", async () => {
    const { bodies } = open();
    expect(await screen.findByText("2 shots below 256×128")).toBeTruthy();
    expect(card().textContent).toContain("Auto · 2 shots");
    expect(foot()).toContain("≈ 6 min"); // Auto's row
    expect(row("Auto").getAttribute("aria-pressed")).toBe("true");
    expect(row("Auto").title).toBe("Per shot: Fast on LTX and Code, Natural elsewhere");
    expect(row("Fast").textContent).toContain("≈ 5 min");
    expect(row("Sharp").textContent).toContain("≈ 8 min");
    expect(row("Natural").title).toContain(
      "Powered by PiperSR from ModelPiper — https://modelpiper.com",
    );
    expect(row("Best").textContent).toContain("≈ 42 min");
    expect(row("Off").textContent).toBe("Off");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { revision: TL.revision, settings: MATCH, upscale: { model: "auto" } },
      ]),
    );
  });
  it("Best sends 3b; the pick is remembered", async () => {
    const { bodies } = open();
    await screen.findByText("2 shots below 256×128");
    fireEvent.click(row("Best"));
    expect(foot()).toContain("≈ 42 min");
    expect(card().textContent).toContain("Best · 2 shots");
    expect(localStorage.getItem("helm.export.upscale")).toBe("3b");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { revision: TL.revision, settings: MATCH, upscale: { model: "3b" } },
      ]),
    );
  });
  it("Off: no upscale in the request, no time in the foot", async () => {
    const { bodies } = open();
    await screen.findByText("2 shots below 256×128");
    fireEvent.click(row("Off"));
    expect(card().textContent).toContain("Off");
    expect(foot()).not.toContain("≈");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(bodies).toEqual([{ revision: TL.revision, settings: MATCH }]));
  });
  it("T1c-b: a greyed row shows its reason, can't be picked; Auto's rule says Sharp", async () => {
    open([], {
      upscales: ROWS.map((r) =>
        r.model === "natural"
          ? { ...r, reason: "Mac only" }
          : r.model === "3b"
            ? { ...r, reason: "Shot 3 over 20 s" }
            : r,
      ),
    });
    await screen.findByText("2 shots below 256×128");
    expect(row("Natural").textContent).toContain("Mac only");
    expect(row("Natural").getAttribute("aria-disabled")).toBe("true");
    expect(row("Best").textContent).toContain("Shot 3 over 20 s");
    expect(row("Auto").title).toBe("Per shot: Fast on LTX and Code, Sharp elsewhere");
    fireEvent.click(row("Best"));
    expect(card().textContent).toContain("Auto · 2 shots");
  });
  it("a remembered pick: kept, or back to Auto when it is greyed now", async () => {
    localStorage.setItem("helm.export.upscale", "general");
    const { bodies } = open();
    await screen.findByText("2 shots below 256×128");
    expect(card().textContent).toContain("Sharp · 2 shots");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([
        { revision: TL.revision, settings: MATCH, upscale: { model: "general" } },
      ]),
    );
    cleanup();
    localStorage.setItem("helm.export.upscale", "natural");
    open([], {
      upscales: ROWS.map((r) => (r.model === "natural" ? { ...r, reason: "Mac only" } : r)),
    });
    await screen.findByText("2 shots below 256×128");
    expect(card().textContent).toContain("Auto · 2 shots");
  });
  it("T1c-c: every shot at size: the card is off, no chip, a plain export", async () => {
    const { bodies } = open([], { below: false });
    await waitFor(() => expect(card().textContent).toContain("—"));
    expect(card().title).toBe("All shots at size");
    expect(screen.queryByText(/below 256×128/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(bodies).toEqual([{ revision: TL.revision, settings: MATCH }]));
  });
  it("T1c-d: upscaling first: which shot, its method and time left", async () => {
    const clips = TL.tracks[0].clips;
    open([], {
      job: {
        id: "j1",
        kind: "export",
        status: "queued",
        progress: null,
        upscale: {
          model: "auto",
          waiting: true,
          runs: [
            { clip: clips[0].id, run_id: "r1", model: "anime" },
            { clip: clips[2].id, run_id: "r2", model: "natural" },
          ],
        },
      },
    });
    expect(await screen.findByText("Upscaling 2 / 2 · Shot 3")).toBeTruthy();
    expect(screen.getByText("· Natural · ≈ 3 min")).toBeTruthy();
  });
});

describe("Export: counted lines", () => {
  it("row 8: the below-canvas numbers open from the line's popup", async () => {
    open();
    const line = await screen.findByRole("button", { name: /2 shots below 256×128/ });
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

describe("Export: Save to (T1c-e)", () => {
  const save = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('[aria-label="Save to"] button')].find(
      (b) => b.textContent === label,
    )!;
  it("first time Gallery, nothing sent; Download is remembered and sent", async () => {
    const { bodies } = open([], { below: false });
    await waitFor(() => expect(save("Gallery").getAttribute("aria-pressed")).toBe("true"));
    expect(document.querySelector('[aria-label="Save to"]')!.getAttribute("title")).toBe("Save to");
    fireEvent.click(save("Download"));
    expect(localStorage.getItem("helm.export.save")).toBe("download");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() =>
      expect(bodies).toEqual([{ revision: TL.revision, settings: MATCH, save: "download" }]),
    );
    cleanup();
    open([], { below: false });
    await waitFor(() => expect(save("Download").getAttribute("aria-pressed")).toBe("true"));
  });
  it("T1c-f: Download + an Upscale says its upscales are cleared; Gallery or Off says nothing", async () => {
    const line = () => screen.queryByText("Upscales cleared after download");
    open();
    await screen.findByText("2 shots below 256×128");
    expect(line()).toBeNull(); // Gallery
    fireEvent.click(save("Download"));
    expect(line()).toBeTruthy();
    fireEvent.click(row("Off"));
    expect(line()).toBeNull();
  });
  it("done, Download: the browser saves the url as the file name; Downloaded, size · mode, Again, Close", async () => {
    const clicks: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push(`${this.download} ${this.href}`);
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { headers: { "content-length": "88000000" } }),
    );
    const url = `${location.origin}/files/u/x/exports/j1/export.mp4?exp=1&sig=a`;
    const job = {
      id: "j1",
      kind: "export",
      status: "running",
      save: "download",
      mode: "conform",
      progress: null,
    };
    open([], { below: false, job, done: { ...job, status: "succeeded", url, take_id: null } });
    expect(await screen.findByText("Downloaded", undefined, { timeout: 3000 })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("88 MB · re-encode")).toBeTruthy());
    expect(clicks).toEqual([`${TL.name}.mp4 ${url}`]);
    expect(screen.queryByText("Show in Gallery")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Again" }));
    expect(clicks).toHaveLength(2);
    expect(screen.getByText("Close", { selector: "button.key" })).toBeTruthy();
  });
});
