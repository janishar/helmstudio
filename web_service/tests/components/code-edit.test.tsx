// @vitest-environment jsdom
// Plan 59 phase 4 (docs/mock/CodeShots.dc.html frames 4-5): a code take's menu rows (Edit code shot…, Re-render…,
// Download code; none on another take), the Edit dialog from the take's manifest (Change, options, text, size, fps,
// length; the cost on the key), a change sent as Edit, none as a re-render (0 tokens), then Create in its session;
// plan 59 phase 6: its Sound chip starts at the take's and is sent only when changed.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { codeActions, openTakeDialog, takeActions, TakeDialogs } from "@/components/take/dialogs";
import { answer, video } from "./helpers";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => "/gallery",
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
  act(() => openTakeDialog(null));
  cleanup();
  vi.restoreAllMocks();
  push.mockReset();
});

const OPTIONS = [
  { name: "mode", type: "enum", label: "Mode", default: "Opening", enum: ["Opening", "End roll"] },
  { name: "tempo", type: "int", label: "Tempo", default: 120, min: 96, max: 144 },
];
const MANIFEST = {
  width: 1920,
  height: 1080,
  fps: 24,
  duration_s: 12,
  dim: "2d",
  style: { pack: "code-styles", name: "cutline", version: "1.0.0" },
  options: { mode: "Opening", tempo: 120 },
  options_schema: OPTIONS,
  texts: { title: "North Pier", credits: ["Directed by: Mara Okafor"] },
};
const STYLE = {
  pack: "code-styles",
  name: "cutline",
  version: "1.0.0",
  title: "Cutline",
  dim: "2d",
  for: "Titles",
  thumb_url: "/files/t.webp",
  options: OPTIONS,
  inputs: [],
  sound: ["music", "effects"],
  texts: [
    { name: "title", label: "Title", max: 80 },
    { name: "credits", label: "Credits", max: 120, rows: 60, credits: true },
  ],
};

function serve(over: Record<string, unknown> = {}) {
  const t = video(12, 24, { title: "North Pier titles", session_id: "s1", ...over });
  answer("GET", {
    "/v1/studio/takes/{take_id}/code": () => ({
      data: { manifest: MANIFEST, url: "/files/b.zip" },
    }),
    "/v1/studio/takes/{take_id}": () => ({ data: t }),
    "/v1/studio/code/styles": () => ({ data: { styles: [STYLE] } }),
  });
  const sent: Record<string, unknown>[] = [];
  answer("POST", {
    "/v1/studio/takes/{take_id}/code-edit": (init) => {
      const body = init.body as Record<string, unknown>;
      if (body.plan)
        return {
          data: {
            host: "mac",
            reason: null,
            code: {
              write_s: body.change ? 90 : 15,
              render_s: 30,
              tokens: body.change ? 25000 : 0,
              budget: 300000,
              workers: 8,
              peak_gb: 5,
              fits: null,
            },
          },
        };
      sent.push(body);
      return { status: 202, data: { id: "r2", session_id: "s1", status: "queued" } };
    },
  });
  return { t, sent };
}

describe("a code take's menu", () => {
  it("Edit code shot…, Re-render… and Download code only on a code take", () => {
    const ids = (t: Parameters<typeof takeActions>[0]) => takeActions(t).map((x) => x.id);
    expect(ids({ id: "t", workflow_id: "code-shot" })).toEqual([
      "take.what_went_in",
      "take.code_edit",
      "take.code_rerender",
      "take.code_download",
    ]);
    expect(ids({ id: "t", workflow_id: "ltx-video" })).toEqual(["take.what_went_in"]);
    expect(takeActions({ id: "t", workflow_id: "code-shot" })[3].yours).toBe(true);
    // Create puts them after Star (frame 4): without them, then on their own
    expect(
      takeActions({ id: "t", workflow_id: "code-shot" }, { code: false }).map((x) => x.id),
    ).toEqual(["take.what_went_in"]);
    expect(codeActions({ id: "t", workflow_id: "code-shot" }).map((x) => x.id)).toEqual([
      "take.code_edit",
      "take.code_rerender",
      "take.code_download",
    ]);
    expect(codeActions({ id: "t", workflow_id: "ltx-video" })).toEqual([]);
  });
});

describe("the Edit dialog", () => {
  it("opens on the take as made; a change is sent as Edit with its cost", async () => {
    const { t, sent } = serve();
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: true }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    expect(await within(dlg).findByRole("textbox", { name: "Title" })).toHaveProperty(
      "value",
      "North Pier",
    );
    expect(within(dlg).getByRole("textbox", { name: "Credits 1, name" })).toHaveProperty(
      "value",
      "Mara Okafor",
    );
    // TakeDialogs G18: Size and fps as chips with their menus
    expect(within(dlg).getByRole("button", { name: /^Size/ }).textContent).toBe("Size1080p ▾");
    // no change: a re-render, 0 tokens
    await waitFor(() =>
      expect(within(dlg).getByRole("button", { name: /Re-render/ }).textContent).toContain(
        "0 tokens",
      ),
    );
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Change" }), {
      target: { value: "end on the logo" },
    });
    fireEvent.click(within(dlg).getByRole("button", { name: /^fps/ }));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /60/, hidden: true }));
    const key = await within(dlg).findByRole("button", { name: /^Edit/ });
    await waitFor(() => expect(key.textContent).toContain("25k tokens"));
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      change: "end on the logo",
      fps: 60,
      width: 1920,
      length_s: 12,
      options: { mode: "Opening", tempo: 120 },
      texts: { title: "North Pier", credits: ["Directed by: Mara Okafor"] },
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith("/?s=s1"));
  });

  it("with a change, options are the style on now (one it dropped is not sent)", async () => {
    const { t, sent } = serve();
    // the style's new version has no tempo
    answer("GET", {
      "/v1/studio/takes/{take_id}/code": () => ({
        data: { manifest: MANIFEST, url: "/files/b.zip" },
      }),
      "/v1/studio/takes/{take_id}": () => ({ data: t }),
      "/v1/studio/code/styles": () => ({ data: { styles: [{ ...STYLE, options: [OPTIONS[0]] }] } }),
    });
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: true }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    await within(dlg).findByRole("textbox", { name: "Title" });
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Change" }), {
      target: { value: "end on the logo" },
    });
    const key = await within(dlg).findByRole("button", { name: /^Edit/ });
    await waitFor(() => expect(key).toHaveProperty("disabled", false));
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].options).toEqual({ mode: "Opening" });
  });

  it("a styles list that fails says why", async () => {
    const { t } = serve();
    answer("GET", {
      "/v1/studio/takes/{take_id}/code": () => ({
        data: { manifest: MANIFEST, url: "/files/b.zip" },
      }),
      "/v1/studio/takes/{take_id}": () => ({ data: t }),
      "/v1/studio/code/styles": () => ({
        status: 503,
        error: { detail: "studio is starting; try again" },
      }),
    });
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: true }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    expect((await within(dlg).findByRole("alert")).textContent).toBe(
      "studio is starting; try again",
    );
  });

  it("Re-render… has no Change and sends none", async () => {
    const { t, sent } = serve();
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: false }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    await within(dlg).findByRole("textbox", { name: "Title" });
    expect(within(dlg).queryByRole("textbox", { name: "Change" })).toBeNull();
    const key = within(dlg).getByRole("button", { name: /Re-render/ });
    await waitFor(() => expect(key).toHaveProperty("disabled", false));
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toHaveProperty("change");
  });

  it("a take made on a board: only the change line, and only the change is sent", async () => {
    const { t, sent } = serve({ place: { kind: "magic", id: "b1", title: "The Last Tide" } });
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: true }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    expect(await within(dlg).findByText("On its board")).toBeTruthy();
    expect(within(dlg).queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(within(dlg).queryByRole("button", { name: "60 fps" })).toBeNull();
    fireEvent.change(within(dlg).getByRole("textbox", { name: "Change" }), {
      target: { value: "end on the logo" },
    });
    const key = await within(dlg).findByRole("button", { name: /^Edit/ });
    await waitFor(() => expect(key.textContent).toContain("25k tokens"));
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ change: "end on the logo" });
  });

  it("one popup at a time: an option tile closes when Length opens", async () => {
    const { t } = serve();
    render(<TakeDialogs />);
    act(() => openTakeDialog({ code: t.id, title: t.title, change: false }));
    const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
    const mode = await within(dlg).findByRole("button", { name: /^Mode/ });
    fireEvent.click(mode);
    expect(mode.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(dlg).getByRole("button", { name: "12 s" }));
    expect(mode.getAttribute("aria-expanded")).toBe("false");
  });

  it("starts its Sound at the take's and sends it only when changed", async () => {
    const { t, sent } = serve();
    const made = { ...t, code: { ...(t as { code?: object }).code, sound: "music" } };
    answer("GET", {
      "/v1/studio/takes/{take_id}/code": () => ({
        data: { manifest: MANIFEST, url: "/files/b.zip" },
      }),
      "/v1/studio/takes/{take_id}": () => ({ data: made }),
      "/v1/studio/code/styles": () => ({ data: { styles: [STYLE] } }),
    });
    render(<TakeDialogs />);
    const open = async () => {
      act(() => openTakeDialog({ code: t.id, title: t.title, change: false }));
      const dlg = await screen.findByRole("dialog", { name: "North Pier titles" });
      const chip = await within(dlg).findByRole("button", { name: "Music" });
      const key = within(dlg).getByRole("button", { name: /Re-render/ });
      await waitFor(() => expect(key).toHaveProperty("disabled", false));
      return { chip, key };
    };
    let { chip, key } = await open();
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).not.toHaveProperty("sound");
    ({ chip, key } = await open());
    fireEvent.click(chip);
    const pop = document.getElementById("edit-sound")!; // a popover: hidden to roles in jsdom
    fireEvent.click(within(pop).getByRole("button", { name: "Music + effects", hidden: true }));
    await waitFor(() => expect(key).toHaveProperty("disabled", false));
    fireEvent.click(key);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].sound).toBe("music_effects");
  });
});
