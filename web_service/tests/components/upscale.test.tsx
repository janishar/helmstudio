// @vitest-environment jsdom
// The Gallery's Upscale dialog (components/gallery/upscale.tsx; docs/mock/Upscale.dc.html frames 1-3, 6): the plan
// on open (1080p first, a size greyed with its reason, both models' time and peak, the memory line), Upscale posts the
// request and the steps follow the run, the result's line; the ask above the limit; a plan that does not fit.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import { UpscaleDialog } from "@/components/gallery/upscale";
import type { S } from "@/lib/api";
import { answer, video } from "./helpers";

let me: { roles: string[] } | null = null; // the signed-in user: an admin sees the Memory budget link
vi.mock("@/components/shell", () => ({ useUser: () => me }));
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
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const src = video(5.2, 24, { title: "Fox at dusk", width: 1280, height: 720 });
const made = video(5.2, 24, {
  title: "Fox at dusk · 1920×1080",
  width: 1920,
  height: 1080,
  made_with: { workflow_id: "echo-upscale", render_s: 282 } as S<"MadeWith">,
});
const plan = (over: Partial<S<"UpscalePlan">> = {}): S<"UpscalePlan"> => ({
  width: 1920,
  height: 1080,
  model: "3b",
  tiles: "on",
  seconds: 720,
  peak_gb: 33,
  budget_gb: 60,
  host: "mac-studio",
  fits: true,
  ask: false,
  reason: null,
  after: { run_id: "h3", title: "Shot 2" },
  frames: 124,
  chunks: 1,
  sizes: [
    { size: "720p", width: 1280, height: 720, reason: "Already 1280×720 or bigger" },
    { size: "1080p", width: 1920, height: 1080, reason: null },
    { size: "2x", width: 2560, height: 1440, reason: "Over 2048 a side" },
  ],
  models: [
    { model: "3b", seconds: 720, peak_gb: 33, tiles: "on", present: true },
    { model: "7b", seconds: 840, peak_gb: 42, tiles: "on", present: false },
  ],
  ...over,
});
const run = (over: Partial<S<"Run">> = {}): S<"Run"> =>
  ({
    id: "run1",
    session_id: "s1",
    workflow_id: "echo-upscale",
    inputs: {},
    status: "queued",
    progress: null,
    error: null,
    outputs: [],
    host: "mac-studio",
    lane: "interactive",
    attempt: 1,
    created_at: "",
    started_at: null,
    finished_at: null,
    ...over,
  }) as S<"Run">;

function serve(p: S<"UpscalePlan">) {
  const posts: unknown[] = [];
  answer("POST", {
    "/v1/studio/takes/{take_id}/upscale": (init) => {
      const body = init.body as { plan?: boolean };
      if (body.plan) return { data: p };
      posts.push(body);
      return { status: 202, data: run() };
    },
  });
  answer("GET", {
    "/v1/studio/runs/{run_id}": () => ({
      data: run({
        status: "succeeded",
        outputs: [
          {
            index: 0,
            key: "k",
            kind: "video",
            url: "/f",
            width: 1920,
            height: 1080,
            take_id: made.id,
          },
        ],
      }),
    }),
    "/v1/studio/takes/{take_id}": () => ({ data: made }),
  });
  return posts;
}

describe("UpscaleDialog", () => {
  it("plans on open, upscales and shows the result", async () => {
    const posts = serve(plan());
    const onMade = vi.fn();
    render(<UpscaleDialog take={src} onClose={() => {}} onMade={onMade} />);
    // TakeDialogs G17: each model's time and peak with Fits or Too big; not downloaded: Models
    await screen.findByText("~12 min · 33 GB");
    expect(screen.getByRole("button", { name: "720p" }).getAttribute("title")).toBe(
      "Already 1280×720 or bigger",
    );
    expect(screen.getByRole("button", { name: "1080p" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Fits")).toBeTruthy();
    // its peak against the budget as a bar: 33 of 60 GB
    const bar = document.querySelector<HTMLElement>(".upm .upbar i")!;
    expect([bar.style.width, bar.parentElement!.className]).toEqual(["55%", "upbar "]);
    expect(screen.getByRole("link", { name: /Models/ })).toBeTruthy();
    expect(screen.getByText(/after Shot 2/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Tiles/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /On/, hidden: true }));
    fireEvent.click(await screen.findByRole("button", { name: "Upscale · ~12 min" }));
    await waitFor(() => expect(onMade).toHaveBeenCalledWith(made), { timeout: 3000 });
    expect(posts).toEqual([{ size: "1080p", model: "3b", tiles: "on" }]);
    expect(await screen.findByText("1280×720 → 1920×1080 · 4.7 min")).toBeTruthy();
    // the result per G13, then Done
    expect(screen.getByRole("button", { name: "Side by side" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
  });
  it("never asks (open point 12 a), and greys a plan that does not fit", async () => {
    const posts = serve(plan({ ask: true }));
    render(<UpscaleDialog take={src} onClose={() => {}} onMade={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Upscale · ~12 min" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    cleanup();
    vi.restoreAllMocks();
    serve(
      plan({
        peak_gb: 41.2,
        budget_gb: 24,
        fits: false,
        reason: "Needs 42 GB · has 24: a smaller size or another host",
      }),
    );
    render(<UpscaleDialog take={src} onClose={() => {}} onMade={() => {}} />);
    await screen.findByText("Needs 42 GB · has 24");
    expect(screen.getAllByText("Too big")).toHaveLength(1);
    // past the budget: a full red bar
    const over = document.querySelector<HTMLElement>(".upbar.over i")!;
    expect(over.style.width).toBe("100%");
    expect((screen.getByRole("button", { name: "Upscale" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.queryByRole("link", { name: "Memory budget" })).toBeNull(); // not an admin
    cleanup();
    me = { roles: ["admin"] };
    render(<UpscaleDialog take={src} onClose={() => {}} onMade={() => {}} />);
    const link = await screen.findByRole("link", { name: "Memory budget" });
    expect(link.getAttribute("href")).toBe("/settings?tab=hosts&host=mac-studio");
    me = null;
  });
});
