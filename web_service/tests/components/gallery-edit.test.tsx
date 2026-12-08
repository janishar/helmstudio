// @vitest-environment jsdom
// The Gallery's Edit (components/gallery/edit.tsx; docs/mock/TakeActions.dc.html; alpha.2 item 11; plan 62 P3,
// RedesignTakeDialogs G8–G10: Edit takes the main column, its tools and changes at the side): shown only while Media
// tools runs; each kind's tools build its tool's input; Save as new runs it (POST /v1/studio/plugins/media-tools/tools/
// {tool}), selects the new take next to the original with the toast, whose Undo deletes it; a failure says Couldn't
// save in the footer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { closeMenu } from "@/components/context-menu";
import type { S } from "@/lib/api";
import { dragBox, editBox, fitBox } from "@/components/gallery/edit";
import { answer, audio, take, video } from "./helpers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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

afterEach(() => {
  act(closeMenu);
  cleanup();
  vi.restoreAllMocks();
});

const TOOLS = ["edit_image", "edit_video", "frame_image", "edit_audio", "join_audio", "frames"];
const page = (...takes: S<"Take">[]): S<"TakePage"> => ({ takes, next_cursor: null });
const made = take({ title: "Fox at the window · cropped", source: "tool" });

/** Media tools as GET /plugins/media-tools answers (`running` null: off, 404) and the new take's GET. */
function serve(running: boolean | null = true) {
  return answer("GET", {
    "/v1/studio/plugins/{plugin}": () =>
      running === null
        ? { status: 404, error: { detail: "not found" } }
        : { data: { name: "media-tools", title: "Media tools", running, tools: TOOLS } },
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      return id === made.id ? { data: made } : { status: 404, error: { detail: "not found" } };
    },
  });
}

/** POST …/tools/{tool}: what it got, answering `reply`. */
function tools(reply: { status?: number; data?: unknown; error?: unknown } = {}) {
  const got: { tool: string; input: unknown }[] = [];
  answer("POST", {
    "/v1/studio/plugins/{plugin}/tools/{tool}": (init) => {
      got.push({
        tool: (init.params as { path: { tool: string } }).path.tool,
        input: (init.body as { input: unknown }).input,
      });
      return reply.status ? reply : { data: { take_ids: [made.id], line: "Cropped · Fox" } };
    },
  });
  return got;
}

const aside = () => within(screen.getByRole("complementary", { name: "Selected take" }));
/** The panel's ⋯ once Media tools answered: Edit is there, or not. */
const more = async () => {
  await new Promise((r) => setTimeout(r, 0));
  fireEvent.click(aside().getByRole("button", { name: "More" }));
  await act(async () => undefined);
  return screen.queryByRole("menuitem", { name: /^Edit$/, hidden: true });
};
const edit = async () => fireEvent.click((await more())!);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const value = (name: string) => screen.getByLabelText(`${name} value`).textContent;
const save = () => aside().getByRole("button", { name: "Save as new" });

describe("Gallery: Edit", () => {
  it("is hidden while Media tools is off or not running", async () => {
    serve(null);
    render(<Gallery initial={page(take())} />);
    expect(await more()).toBeNull();
    act(closeMenu);
    cleanup();
    serve(false);
    render(<Gallery initial={page(take())} />);
    expect(await more()).toBeNull();
  });

  it("an image: crop by ratio, rotate, convert; Save as new selects the new take with the toast, Undo deletes it", async () => {
    serve();
    const got = tools();
    const t = take({ title: "Fox at the window" });
    render(<Gallery initial={page(t, take())} />);
    await edit();
    expect(aside().getByRole("heading", { name: "Edit" })).toBeTruthy();
    // the main column: back, the take's name and the crop's ratios
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Fox at the window");
    for (const name of ["Crop", "Resize", "Rotate", "Flip", "Extend", "Convert"])
      expect(aside().getByRole("button", { name })).toBeTruthy();
    expect(value("Crop")).toBe("Off");
    expect((save() as HTMLButtonElement).disabled).toBe(true); // nothing to do yet
    press("16:9");
    expect(value("Crop")).toBe("16:9 · 512 × 288");
    expect(screen.getByLabelText("Crop box")).toBeTruthy();
    press("Rotate");
    press("90°");
    expect(value("Rotate")).toBe("90°");
    press("Convert");
    press("WebP");
    // the changes, each with ×
    expect(
      within(aside().getByRole("list", { name: "Changes" }))
        .getAllByRole("listitem")
        .map((x) => x.textContent),
    ).toEqual(["Crop 16:9 · 512×288", "Rotate 90°", "Convert WebP"]);
    press("Undo Convert WebP");
    press("WebP");
    fireEvent.click(save());
    await screen.findByText(/^Saved ·/);
    expect(got).toEqual([
      {
        tool: "edit_image",
        input: {
          take_id: t.id,
          crop: { x: 0, y: 112, width: 512, height: 288 },
          rotate: 90,
          format: "webp",
        },
      },
    ]);
    // the new take is selected, next to the original
    await aside().findByRole("button", { name: "Rename" });
    const del = answer("DELETE", { "/v1/studio/takes/{take_id}": () => ({ status: 204 }) });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(del).toHaveBeenCalledWith("/v1/studio/takes/{take_id}", {
        params: { path: { take_id: made.id } },
      }),
    );
    await waitFor(() => expect(screen.queryByText(/^Saved ·/)).toBeNull());
  });

  it("says Saving… while it works, then Couldn't save in plain words", async () => {
    serve();
    let fail: (v: unknown) => void = () => undefined;
    vi.spyOn((await import("@/lib/api")).api, "POST").mockImplementation(
      () => new Promise((r) => (fail = r)) as never,
    );
    render(<Gallery initial={page(take())} />);
    await edit();
    press("Flip");
    press("Across");
    fireEvent.click(save());
    expect(await screen.findByText("Saving…")).toBeTruthy();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    fail({
      data: undefined,
      error: { detail: "it took too long; try a shorter part" },
      response: new Response(null, { status: 502 }),
    });
    // TakeDialogs G10: in the footer
    expect((await aside().findByRole("alert")).textContent).toBe(
      "Couldn't save · it took too long; try a shorter part",
    );
    expect(screen.queryByText("Saving…")).toBeNull();
    fireEvent.click(aside().getByRole("button", { name: "Cancel" }));
    expect(aside().queryByRole("button", { name: "Save as new" })).toBeNull();
    expect(screen.getByRole("list", { name: "Takes" })).toBeTruthy();
  });

  it("a video (a Timeline export too): trim bar, speed, sound off", async () => {
    serve();
    const got = tools();
    const v = video(4, 24, { source: "export", title: "Shot 3" });
    render(<Gallery initial={page(v)} />);
    await edit();
    expect(screen.getByLabelText("Trim", { selector: "div" })).toBeTruthy(); // the bar
    for (const name of ["Trim", "Speed", "Sound"])
      expect(aside().getByRole("button", { name })).toBeTruthy();
    expect(aside().getByText("0:00.00 – 0:04.00 · 4.00 s")).toBeTruthy();
    press("Speed");
    press("2×");
    expect(value("Speed")).toBe("2×");
    press("Sound");
    press("Off");
    expect(value("Sound")).toBe("Off");
    fireEvent.click(save());
    await waitFor(() => expect(got).toHaveLength(1));
    expect(got[0]).toEqual({ tool: "edit_video", input: { take_id: v.id, speed: 2, mute: true } });
  });

  it("a video's Save frame saves the frame under the playhead (G9)", async () => {
    serve();
    const got = tools();
    const v = video(4);
    render(<Gallery initial={page(v)} />);
    await edit();
    expect(screen.getByLabelText("Playhead").textContent).toBe("0:00.00 / 0:04.00");
    press("Save frame");
    await waitFor(() =>
      expect(got).toEqual([{ tool: "frame_image", input: { take_id: v.id, at: 0 } }]),
    );
  });

  it("an audio take: volume; Join needs 2–8 takes", async () => {
    serve();
    const got = tools();
    const a = audio(16, { title: "Rain" });
    render(<Gallery initial={page(a)} />);
    await edit();
    expect([value("Trim"), value("Volume"), value("Join")]).toEqual(["Off", "0 dB", "Off"]);
    press("Volume");
    fireEvent.change(aside().getByRole("slider"), { target: { value: "-6" } });
    expect(value("Volume")).toBe("−6 dB");
    press("Join");
    expect(aside().getByRole("list", { name: "Join in order" }).textContent).toContain("Rain");
    expect(aside().getByRole("button", { name: "Add…" })).toBeTruthy();
    fireEvent.click(save()); // one take is no join: the volume saves
    await waitFor(() =>
      expect(got).toEqual([{ tool: "edit_audio", input: { take_id: a.id, volume_db: -6 } }]),
    );
  });
});

describe("crop boxes", () => {
  it("G8: a handle moves its side, the box moves whole, a ratio keeps its shape, all inside the picture", () => {
    const b = { x: 100, y: 100, width: 400, height: 200 };
    // the right edge, free
    expect(editBox(b, [100, 50], 50, 30, 1000, 1000, 0)).toEqual({ ...b, width: 450 });
    // the top-left corner past the picture's edge stops at it
    expect(editBox(b, [0, 0], -500, -50, 1000, 1000, 0)).toEqual({
      x: 0,
      y: 50,
      width: 500,
      height: 250,
    });
    // the box itself, kept inside
    expect(editBox(b, [50, 50], 900, -500, 1000, 1000, 0)).toEqual({ ...b, x: 600, y: 0 });
    // 2:1 from the bottom-right corner: width leads, the top-left stays
    expect(editBox(b, [100, 100], 100, 0, 1000, 1000, 2)).toEqual({
      x: 100,
      y: 100,
      width: 500,
      height: 250,
    });
    // 2:1 from the bottom edge: the width grows both ways from the middle, shrunk to fit
    expect(editBox(b, [50, 100], 0, 300, 1000, 1000, 2)).toEqual({
      x: 0,
      y: 100,
      width: 600,
      height: 300,
    });
  });

  it("fits the largest box of a ratio, centred", () => {
    expect(fitBox(1920, 1080, 0)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(fitBox(1920, 1080, 1)).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
    expect(fitBox(1000, 1000, 16 / 9)).toEqual({ x: 0, y: 219, width: 1000, height: 563 });
  });

  it("a drag keeps the ratio and stays inside the picture", () => {
    expect(dragBox([100, 100], [300, 150], 1000, 1000, 0)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 50,
    });
    expect(dragBox([300, 150], [100, 100], 1000, 1000, 0)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 50,
    });
    expect(dragBox([100, 100], [300, 150], 1000, 1000, 1)).toEqual({
      x: 100,
      y: 100,
      width: 200,
      height: 200,
    });
    expect(dragBox([900, 900], [2000, 2000], 1000, 1000, 1)).toEqual({
      x: 900,
      y: 900,
      width: 100,
      height: 100,
    });
  });
});
