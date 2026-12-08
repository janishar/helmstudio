// @vitest-environment jsdom
// Export settings (alpha.11 row 10, plan 61; docs/mock/ExportSettings.dc.html): the presets, the seven chips and their
// popups, the Settings facts line, what a change re-plans with and what Export sends; the sizes and rates the chips
// show (checked against the contract's fixture), the key's line and Magic's last preset.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import fixture from "../../../contracts/fixtures/http/Timeline.valid.json";
import cases from "../../../contracts/fixtures/timelines/plan.settings.json";
import { api, type S } from "@/lib/api";
import { Export } from "@/components/timeline/dialogs";
import {
  bytes,
  hostsFor,
  lastPreset,
  mbps,
  presetMeta,
  savePreset,
  sizeOf,
} from "@/lib/export-settings";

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
  localStorage.removeItem("helm.export.preset");
});

const TL = fixture as unknown as S<"Timeline">; // 256 × 128 at 24 fps
const reply = (data: unknown, status = 200) =>
  Promise.resolve({
    data: status < 300 ? data : undefined,
    error: status < 300 ? undefined : { detail: "Reel 9:16 needs a 9:16 sequence" },
    response: new Response(null, { status }),
  });

type Body = { settings?: Record<string, unknown>; host?: string; revision?: number };

/** The dialog over a fake studio: each plan answers the settings it was sent as studio would resolve the few used. */
function open({
  hosts = [{ host: "mac", env: "native", encoders: ["h264_videotoolbox", "prores_ks"] }],
  range = null as [number, number] | null,
  tl = TL,
} = {}) {
  const plans: Body[] = [];
  const exports: Body[] = [];
  vi.spyOn(api, "POST").mockImplementation(((path: string, init: { body: Body }) => {
    if (!path.endsWith("/plan")) {
      exports.push(init.body);
      return reply({ id: "j1", status: "queued", progress: null });
    }
    plans.push(init.body);
    const r = (init.body.settings ?? {}) as Record<string, unknown>;
    if (r.preset === "reel") return reply(null, 422);
    const prores = r.video === "prores" || (r.preset === "prores_master" && !r.video);
    const big = r.size === "4k" || (r.preset === "youtube_4k" && !r.size);
    const s = {
      preset: r.preset ?? "match",
      video: prores ? "prores" : (r.video ?? "h264"),
      container: r.container ?? (prores ? "mov" : "mp4"),
      size: big ? "4k" : (r.size ?? "sequence"),
      fps: r.fps ?? null,
      quality: prores ? null : (r.quality ?? "auto"),
      audio: (r.audio as object) ?? { sample_rate: 48000, kbps: 192 },
      range: r.range ?? null,
      name: null,
    };
    const reasons = [
      ...(big ? [{ code: "settings", clip: null, setting: "size", message: "3840 × 1920" }] : []),
      ...(s.video !== "h264"
        ? [
            {
              code: "settings",
              clip: null,
              setting: "video",
              message: s.video === "hevc" ? "HEVC" : "ProRes 422 HQ",
            },
          ]
        : []),
      { code: "transition", clip: "a", message: "Shot 1 dissolves" },
    ];
    return reply({
      revision: TL.revision,
      stream_copy: false,
      reasons,
      blocked: [],
      output: {
        width: big ? 3840 : 256,
        height: big ? 1920 : 128,
        fps: s.fps ?? 24,
        sample_rate: 48000,
        container: s.container,
        video_codec: s.video,
        audio_codec: "aac",
        audio_bitrate: 192000,
        video_bitrate: 5e6,
      },
      frames: 72,
      duration_s: s.range
        ? (s.range as { in: number; out: number }).out - (s.range as { in: number }).in
        : 3,
      estimated_bytes: 440e6,
      settings: s,
      encoder: "h264_videotoolbox",
      hosts,
      host: init.body.host ?? "mac",
      env: "native",
      hardware: true,
      below_canvas: [],
    });
  }) as never);
  vi.spyOn(api, "GET").mockImplementation(((path: string) =>
    reply(path.endsWith("/exports") ? { jobs: [] } : { id: "j1", status: "queued" })) as never);
  render(<Export open tl={tl} range={range} onClose={() => undefined} />);
  return { plans, exports };
}

const chip = (name: string) => screen.getByText(name, { selector: ".sc .l" }).closest("button")!;
/** a chip's popup (a native popover: hidden to jsdom) */
const popup = (name: string) => document.getElementById(chip(name).getAttribute("popovertarget")!)!;
const rows = (name: string) =>
  within(popup(name))
    .getAllByRole("button", { hidden: true })
    .map((b) => b.textContent);
const row = (name: string, text: string | RegExp) =>
  within(popup(name)).getByRole("button", { name: text, hidden: true });

describe("Export settings dialog", () => {
  it("plans with the last preset, shows the chips, the facts and the Settings line", async () => {
    const { plans } = open();
    expect(await screen.findByText("Re-encode")).toBeTruthy();
    expect(plans[0]).toEqual({ settings: { preset: "match" } });
    expect(screen.getByRole("radio", { name: "Match sequence" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    // Reel greyed on a 2:1 sequence
    const reel = screen.getByRole("radio", { name: "Reel 9:16" });
    expect(reel.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(reel);
    expect(plans).toHaveLength(1);
    expect(chip("Video").textContent).toContain("H.264");
    expect(chip("Size").textContent).toContain("256 × 128");
    expect(chip("Frame rate").textContent).toContain("Sequence · 24");
    expect(chip("Quality").textContent).toContain("Auto · 5 Mb/s");
    expect(chip("Audio").textContent).toContain("AAC 192k · 48 kHz");
    expect(chip("Range").textContent).toContain("Whole · 0:03.00");
    expect(chip("Runs on").textContent).toContain("Auto · mac");
    // T1b A's preview strip: the first shot's picture with its length, then size, rate and ≈ file size as tiles
    const th = document.querySelector<HTMLElement>(".xth")!;
    expect(th.style.backgroundImage).toContain("0.poster.png");
    expect(within(th).getByText("0:03")).toBeTruthy();
    expect(screen.getByTitle("Size").textContent).toBe("256×128");
    expect(screen.getByTitle("Frame rate").textContent).toBe("24 fps");
    expect(screen.getByTitle("File size").textContent).toBe("≈ 440 MB");
    // the foot: the host it runs on
    expect(document.querySelector(".xct")?.textContent).toBe("mac");
    expect(screen.queryByText("Settings")).toBeNull();
    expect(screen.getByText("Shot 1 dissolves")).toBeTruthy();
    expect(screen.getByText(".mp4", { selector: ".ext" })).toBeTruthy();
  });

  it("no thumb on the first shot: a plain strip, the length still shown", async () => {
    const takes = Object.fromEntries(
      Object.entries(TL.takes).map(([k, v]) => [k, { ...v, thumb_url: "" }]),
    ) as typeof TL.takes;
    open({ tl: { ...TL, takes } });
    await screen.findByText("Re-encode");
    const th = document.querySelector<HTMLElement>(".xth")!;
    expect(th.style.backgroundImage).toBe("");
    expect(within(th).getByText("0:03")).toBeTruthy();
  });

  it("a preset sends the preset alone; ProRes: .mov, Quality off, the Settings line", async () => {
    const { plans } = open();
    await screen.findByText("Re-encode");
    fireEvent.click(screen.getByRole("radio", { name: "ProRes master" }));
    await waitFor(() => expect(screen.getByText(".mov", { selector: ".ext" })).toBeTruthy());
    expect(plans.at(-1)).toEqual({ settings: { preset: "prores_master", range: null } });
    expect(chip("Quality").className).toContain("off");
    expect(chip("Quality").textContent).toContain("—");
    expect(screen.getByText("Settings").textContent).toBe("SettingsProRes 422 HQ");
  });

  it("H.264 in a .mov: the Video popup's .mp4 · .mov, the chip and the file name follow (API 1.142)", async () => {
    const { plans } = open();
    await screen.findByText("Re-encode");
    const box = within(popup("Video")).getByRole("group", { name: "File", hidden: true });
    fireEvent.click(within(box).getByRole("button", { name: ".mov", hidden: true }));
    await waitFor(() => expect(plans.at(-1)?.settings?.container).toBe("mov"));
    await waitFor(() => expect(chip("Video").textContent).toContain("H.264 · .mov"));
    expect(screen.getByText(".mov", { selector: ".ext" })).toBeTruthy();
    // into ProRes the container goes back to the codec's (.mov); no choice shown
    fireEvent.click(row("Video", /ProRes/));
    await waitFor(() => expect(plans.at(-1)?.settings?.video).toBe("prores"));
    expect(plans.at(-1)?.settings).not.toHaveProperty("container");
    await waitFor(() => expect(chip("Video").textContent).toBe("Video ProRes 422 HQ"));
    expect(within(popup("Video")).queryByRole("group", { name: "File", hidden: true })).toBeNull();
  });

  it("a chip change sends the plan's settings with that one change; the popups' rows", async () => {
    const { plans } = open();
    await screen.findByText("Re-encode");
    // HEVC: no live host has an encoder
    const hevc = row("Video", /H\.265/);
    expect(hevc.getAttribute("aria-disabled")).toBe("true");
    expect(hevc.textContent).toContain("no host");
    fireEvent.click(hevc);
    expect(plans).toHaveLength(1);
    // Size: 1080p is 1920 × 960 in a 2:1 sequence; Sequence first
    expect(rows("Size")).toEqual([
      "✓Sequence256 × 128",
      "720p1280 × 640",
      "1080p1920 × 960",
      "4K3840 × 1920",
    ]);
    fireEvent.click(row("Size", /^4K/));
    await waitFor(() => expect(plans).toHaveLength(2));
    expect(plans[1]).toEqual({
      settings: {
        preset: "match",
        video: "h264",
        container: "mp4",
        size: "4k",
        fps: null,
        quality: "auto",
        audio: { sample_rate: 48000, kbps: 192 },
        range: null,
      },
    });
    await waitFor(() => expect(chip("Quality").textContent).toContain("Auto · 40 Mb/s"));
    expect(screen.getByText("Settings").textContent).toBe("Settings3840 × 1920");
    // Frame rate: the sequence's own rate is not offered twice
    expect(rows("Frame rate")).toEqual(["✓Sequence24", "25", "30", "60"]);
  });

  it("Range: In–out greyed without marks; with marks it sends them", async () => {
    open();
    await screen.findByText("Re-encode");
    expect(row("Range", "In–out").getAttribute("aria-disabled")).toBe("true");
    expect(within(popup("Range")).getByText("No in–out marks (I, O)")).toBeTruthy();
    cleanup();
    vi.restoreAllMocks();
    const { plans } = open({ range: [1, 2.5] });
    await screen.findByText("Re-encode");
    fireEvent.click(row("Range", "In–out"));
    await waitFor(() => expect(plans.at(-1)?.settings?.range).toEqual({ in: 1, out: 2.5 }));
    await waitFor(() => expect(chip("Range").textContent).toContain("In–out · 0:01.50"));
  });

  it("Runs on lists each host with its encoder for the codec; Export sends the settings, name and host", async () => {
    const { plans, exports } = open({
      hosts: [
        { host: "mac", env: "native", encoders: ["h264_videotoolbox", "prores_ks"] },
        { host: "gpu-1", env: "cuda", encoders: ["libx264"] },
      ],
    });
    await screen.findByText("Re-encode");
    expect(rows("Runs on")).toEqual(["✓Automac", "macVideoToolbox", "gpu-1libx264"]);
    fireEvent.click(row("Runs on", /^gpu-1/));
    await waitFor(() => expect(plans.at(-1)?.host).toBe("gpu-1"));
    fireEvent.change(screen.getByLabelText("File name"), { target: { value: " Cut A " } });
    fireEvent.click(screen.getByRole("radio", { name: "YouTube 4K" }));
    await waitFor(() => expect(chip("Size").textContent).toContain("3840 × 1920"));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(exports).toHaveLength(1));
    expect(exports[0]).toEqual({
      revision: TL.revision,
      host: "gpu-1",
      settings: {
        preset: "youtube_4k",
        video: "h264",
        container: "mp4",
        size: "4k",
        fps: null,
        quality: "auto",
        audio: { sample_rate: 48000, kbps: 192 },
        range: null,
        name: "Cut A",
      },
    });
    expect(lastPreset()).toBe("youtube_4k");
  });
});

describe("export settings maths", () => {
  it("TD1: what each preset makes, beside its row", () => {
    const t = { width: 1280, height: 720, fps: 24 };
    expect(presetMeta("match", t)).toBe("1280×720 · 24");
    expect(presetMeta("youtube_1080p", t)).toBe("1920×1080");
    expect(presetMeta("youtube_4k", t)).toBe("3840×2160");
    expect(presetMeta("reel", t)).toBe("9:16 only");
    expect(presetMeta("prores_master", t)).toBe(".mov");
  });

  type Case = {
    document: { target: { width: number; height: number; fps: number } };
    expect: {
      output?: { width: number; height: number; fps: number };
      video_bitrate: number | null;
      settings?: {
        size: "sequence" | "720p" | "1080p" | "4k";
        video: string;
        quality: string | null;
      };
    };
  };
  it("sizes and bit rates match the contract's fixture", () => {
    let n = 0;
    for (const c of (cases as unknown as { cases: Case[] }).cases) {
      const e = c.expect;
      if (!e.output || !e.settings) continue;
      expect(sizeOf(e.settings.size, c.document.target)).toEqual([e.output.width, e.output.height]);
      if (e.settings.quality && e.video_bitrate)
        expect(
          mbps(e.settings.quality as "auto", e.output.width, e.output.height, e.output.fps) * 1e6,
        ).toBe(e.video_bitrate);
      n++;
    }
    expect(n).toBeGreaterThan(5);
    expect(sizeOf("1080p", { width: 720, height: 1280 })).toEqual([1080, 1920]);
    expect(mbps("max", 3840, 2160, 60)).toBe(90);
  });
  it("sizes read as MB or GB", () => {
    expect(bytes(50_000)).toBe("0.05 MB");
    expect(bytes(440e6)).toBe("440 MB");
    expect(bytes(9.3e9)).toBe("9.3 GB");
    expect(bytes(37e9)).toBe("37 GB");
  });
  it("hosts: one row each, the codec's encoder or none", () => {
    expect(
      hostsFor(
        [
          { host: "mac", env: "a", encoders: ["libx264"] },
          { host: "mac", env: "b", encoders: ["hevc_videotoolbox"] },
          { host: "pc", env: "c", encoders: ["libx264"] },
        ],
        "hevc",
      ),
    ).toEqual([
      { host: "mac", encoder: "VideoToolbox" },
      { host: "pc", encoder: null },
    ]);
  });
  it("the last preset: Reel falls back to Match on a sequence that is not 9:16", () => {
    expect(lastPreset()).toBe("match");
    savePreset("reel");
    expect(lastPreset({ width: 1920, height: 1080 })).toBe("match");
    expect(lastPreset({ width: 1080, height: 1920 })).toBe("reel");
  });
});
