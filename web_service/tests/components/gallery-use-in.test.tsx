// @vitest-environment jsdom
// The Gallery's side panel (components/gallery/gallery.tsx TakePanel; TakeDialogs G1, G3, G5, G6, RedesignCreate S9):
// the title and its line, Use in › (the offers of GET …/takes/{id}/uses as a menu that opens Create with the take in
// that workflow), Reuse settings, Add to timeline, Star · Rename · Download · ⋯ (the rest of the take's menu) and the
// folds.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { answer, take, video } from "./helpers";

const push = vi.hoisted(() => vi.fn());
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
const { metaLine } = await import("@/lib/takes");

afterEach(() => {
  act(closeMenu);
  cleanup();
  push.mockReset();
  vi.restoreAllMocks();
});

const offer = (over: Partial<S<"TakeOffer">>): S<"TakeOffer"> => ({
  workflow_id: "wf",
  title: "Image to video",
  family: "minimax-h3",
  media: "video",
  param: "first.image",
  inputs: {},
  ...over,
});

function serve(uses: Record<string, S<"TakeOffer">[]>) {
  return answer("GET", {
    "/v1/studio/takes/{take_id}/uses": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      return { data: { uses: uses[id] ?? [] } };
    },
  });
}

const page = (...takes: S<"Take">[]): S<"TakePage"> => ({ takes, next_cursor: null });
const panel = () => screen.getByRole("complementary", { name: "Selected take" });
/** The rows a panel button's menu shows once its offers are read. */
async function rows(name: string) {
  fireEvent.click(within(panel()).getByRole("button", { name }));
  await waitFor(() =>
    expect(document.querySelector('.cm [aria-label="Loading"], .cm .sk')).toBeNull(),
  );
  return screen
    .getAllByRole("menuitem", { hidden: true })
    .map((m) => m.textContent!.replace(/[⌫S]$|Del$/, ""));
}

describe("Gallery: the take panel", () => {
  it("Use in › lists an image take's offers; a row opens Create with it", async () => {
    const t = take({ session_id: "11111111-2222-4333-8444-555555555555" });
    serve({
      [t.id]: [
        offer({ workflow_id: "minimax-h3-i2v", action: "Animate" }),
        offer({
          workflow_id: "minimax-h3-refs",
          title: "References to video",
          param: "generate.refs",
        }),
      ],
    });
    render(<Gallery initial={page(t)} />);
    expect(await rows("Use in ›")).toEqual(["Animate · Image to video", "References to video"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "References to video", hidden: true }));
    expect(push).toHaveBeenCalledWith(`/?s=${t.session_id}&use=${t.id}&w=minimax-h3-refs`);
  });

  it("an upload: no session in the link, its file and length shown as they are, no Reuse settings", async () => {
    const v = video(3, 24, { source: "upload", title: "beach.mp4" });
    serve({
      [v.id]: [offer({ workflow_id: "ltx-retake", action: "Retake a section", title: "LTX" })],
    });
    render(<Gallery initial={page(v)} />);
    expect(within(panel()).getByText("Video · 3 s · Uploaded")).toBeTruthy();
    expect(within(panel()).getByText(/^video\/mp4 · /)).toBeTruthy();
    expect(within(panel()).getByText("3.0 s · 24 fps")).toBeTruthy();
    expect(within(panel()).queryByRole("link", { name: "Reuse settings" })).toBeNull();
    // an upload's ⋯: Last / First frame in… come out of Use in
    expect(await rows("More")).toEqual(
      expect.arrayContaining(["Last frame in…", "First frame in…"]),
    );
    act(closeMenu);
    await rows("Use in ›");
    fireEvent.click(screen.getByRole("menuitem", { name: /Retake a section/, hidden: true }));
    expect(push).toHaveBeenCalledWith(`/?use=${v.id}&w=ltx-retake`);
  });

  it("Use in ›: Nothing fits when no workflow takes it; another take's offers after a switch", async () => {
    const [a, b] = [take(), take()];
    serve({ [b.id]: [offer({ workflow_id: "qwen-edit", title: "Qwen Image Edit" })] });
    render(<Gallery initial={page(a, b)} />);
    expect(await rows("Use in ›")).toEqual(["Nothing fits"]);
    act(closeMenu);
    fireEvent.click(screen.getByText(b.title, { selector: "b" }).closest("button")!);
    expect(await rows("Use in ›")).toEqual(["Qwen Image Edit"]);
  });

  it("the panel's own: Star, Rename, Download and ⋯ with the rest; the menu's star and rename are not in ⋯", async () => {
    const t = take({
      title: "Fox at dusk",
      made_with: {
        workflow_id: "qwen-image",
        workflow_title: "Qwen Image",
        prompt: "a fox",
        seed: 1,
        model: null,
        inputs: {},
      },
    });
    serve({});
    render(<Gallery initial={page(t)} />);
    expect(within(panel()).getByText("Image · 512 × 512 · Qwen Image")).toBeTruthy();
    for (const name of ["Star", "Rename", "Download", "More"])
      expect(within(panel()).getAllByRole(name === "Download" ? "link" : "button", { name }));
    expect(within(panel()).getByRole("link", { name: "Reuse settings" })).toBeTruthy();
    const more = await rows("More");
    expect(more).toEqual(["Save as…›", "Delete"]);
    expect(more).not.toContain("Rename");
  });

  it("a music take: its cover, the Song row, Lyrics fold with Copy; the edits in ⋯, the rest in Use in ›", async () => {
    const t = take({
      title: "Rain on the window",
      kind: "audio",
      sound: "music",
      content_type: "audio/wav",
      width: null,
      height: null,
      audio: { duration_s: 130 },
      made_with: {
        workflow_id: "ace",
        workflow_title: "ACE-Step 1.5",
        prompt: "warm lo-fi",
        seed: 31,
        model: null,
        inputs: { "music.bpm": 90, "music.key": "A minor", "music.lyrics": "[verse]\nla la" },
      },
    });
    serve({
      [t.id]: [
        offer({ workflow_id: "ace-repaint", action: "Repaint", title: "ACE-Step", media: "audio" }),
        offer({ workflow_id: "ace-cover", action: "Cover", title: "ACE-Step", media: "audio" }),
        offer({ workflow_id: "ace-extend", action: "Extend", title: "ACE-Step", media: "audio" }),
        offer({ workflow_id: "ltx-a2v", action: "Audio to video", title: "LTX" }),
      ],
    });
    render(<Gallery initial={page(t)} />);
    expect(panel().querySelector('[data-sound="music"]')).toBeTruthy();
    expect(within(panel()).getByText("Music · 2:10 · ACE-Step 1.5")).toBeTruthy();
    expect(within(panel()).getByText("2:10 · 90 BPM · A minor")).toBeTruthy();
    expect(within(panel()).getByText("Lyrics")).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "Copy lyrics" })).toBeTruthy();
    expect(await rows("Use in ›")).toEqual(["Audio to video · LTX"]);
    act(closeMenu);
    const more = await rows("More");
    expect(more).toEqual(expect.arrayContaining(["Repaint…", "Cover…", "Extend…"]));
    expect(more.join()).not.toContain("Look");
    fireEvent.click(screen.getByRole("menuitem", { name: "Cover…", hidden: true }));
    expect(push).toHaveBeenCalledWith(`/?use=${t.id}&w=ace-cover`);
  });

  it("metaLine: kind · length · model, or Uploaded and Edited", () => {
    expect(metaLine(video(5, 24, { source: "upload" }))).toBe("Video · 5 s · Uploaded");
    expect(metaLine(take({ source: "tool" }))).toBe("Image · 512 × 512 · Edited");
  });
});
