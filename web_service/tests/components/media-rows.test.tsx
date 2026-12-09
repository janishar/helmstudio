// @vitest-environment jsdom
// MediaRows (components/create/source.tsx): MiniMax H3's video and audio references in the inspector and the
// composer: add, remove, trim by keyboard, Sound, the total and the errors (docs/mock/CreateMediaRefs.dc.html).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MediaRows, mediaMenus } from "@/components/create/source";
import { remember } from "@/lib/take-cache";
import type { S } from "@/lib/api";
import type { Raw } from "@/lib/workflow";
import { answer, audio, field, Host, video } from "./helpers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// as runner_service/packs/minimax_h3/model.yaml declares them
const videos = field("generate", {
  name: "videos",
  type: "rows",
  label: "Videos",
  default: [],
  max: 3,
  mention: "<Video {n}>",
  max_total_s: 15,
  item: {
    video: {
      type: "media",
      label: "Video",
      default: null,
      accepts: ["video"],
      trim: true,
      min_s: 2,
      max_s: 15,
    },
    sound: { type: "enum", label: "Sound", default: "keep", enum: ["keep", "silent"] },
  } as unknown as S<"ParamSchema">["item"],
});
const audios = field("generate", {
  name: "audios",
  type: "rows",
  label: "Audios",
  default: [],
  max: 3,
  mention: "<Audio {n}>",
  max_total_s: 15,
  item: {
    audio: {
      type: "media",
      label: "Audio",
      default: null,
      accepts: ["audio"],
      trim: true,
      min_s: 2,
      max_s: 15,
    },
  } as unknown as S<"ParamSchema">["item"],
});

const rowsOf = (...vs: S<"MediaRef">[]) => vs.map((v) => ({ video: v })) as S<"RowItem">[];

function mount(f = videos, initial?: Raw, compact = false) {
  const seen: Raw[] = [];
  render(
    <Host
      initial={initial}
      seen={seen}
      render={(raw, onChange) => (
        <MediaRows f={f} raw={raw} onChange={onChange} compact={compact} />
      )}
    />,
  );
  return seen;
}

describe("MediaRows: the inspector's cards", () => {
  it("shows each take with its mention, facts, part and the total", () => {
    const a = video(8);
    const b = video(4, 30);
    remember([a, b]);
    mount(videos, rowsOf({ take_id: a.id, in: 0, out: 8 }, { take_id: b.id, in: 1, out: 3 }));
    expect(screen.queryByText(/In the prompt/)).toBeNull(); // the (i) help says it
    expect(screen.getByLabelText("2 of 3").textContent).toBe("2 / 3");
    const list = screen.getByRole("list", { name: "Videos, in order" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(within(items[0]).getByText(a.title)).toBeTruthy();
    expect(within(items[0]).getByText("448 × 256 · 192 f · 8.00 s")).toBeTruthy();
    expect(within(items[1]).getByText("0:01.000 – 0:03.000")).toBeTruthy();
    expect(within(items[1]).getByText("2.0 s · 2 to 15 s")).toBeTruthy();
    // 8 + 2 seconds of 15
    expect(screen.getByText("10.0 / 15.0 s").className).toContain("text-t2");
    expect(screen.getByRole("button", { name: "Add video" })).toBeTruthy();
  });

  it("marks the total and says why when the parts pass max_total_s", () => {
    const a = video(10);
    const b = video(10);
    remember([a, b]);
    mount(videos, rowsOf({ take_id: a.id, in: 0, out: 10 }, { take_id: b.id, in: 0, out: 10 }));
    expect(screen.getByText("20.0 / 15.0 s").className).toContain("text-bad");
    expect(screen.getByText("the takes last 20.0 s in all; at most 15.0 s")).toBeTruthy();
  });

  it("says on the row why a take does not fit (too short), not under the list", () => {
    const short = video(1.5);
    remember([short]);
    mount(videos, rowsOf({ take_id: short.id, in: 0, out: 1.5 }));
    // API 1.117: named by its title, not its id
    expect(screen.getByRole("alert").textContent).toBe(
      `take “${short.title}” lasts 1.5 s; this input takes at least 2.0 s`,
    );
    // the row's own error is not repeated as the field's
    expect(screen.queryByText(/^row 1:/)).toBeNull();
  });

  it("pads a short audio part (API 1.117): a neutral note, no error, counted padded in the total", () => {
    const padded = field("generate", {
      ...audios.param,
      item: {
        audio: { ...(audios.param.item as Record<string, object>).audio, pad: true },
      } as unknown as S<"ParamSchema">["item"],
    });
    const line = audio(0.9);
    const long = audio(14);
    remember([line, long]);
    mount(padded, [
      { audio: { take_id: long.id, in: 0, out: 12.5 } },
      { audio: { take_id: line.id, in: 0, out: 0.9 } },
    ] as S<"RowItem">[]);
    expect(screen.getByText("0.9 s · padded to 2.0 s")).toBeTruthy();
    expect(screen.getByText("12.5 s · up to 15 s")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // 12.5 + 2.0 (padded), not 13.4
    expect(screen.getByText("14.5 / 15.0 s").className).toContain("text-t2");
  });

  it("shows a deleted take as gone, with studio's not-found text", async () => {
    answer("GET", {});
    const id = "00000000-0000-4000-8000-00000000dead";
    mount(videos, rowsOf({ take_id: id }));
    expect(screen.getByText("Loading…")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("The take was deleted.")).toBeTruthy());
    expect(screen.getByRole("alert").textContent).toBe(`take ${id} not found`);
  });

  it("removes a row; Add hides once the rows are at max", () => {
    const [a, b, c] = [video(3), video(3), video(3)];
    remember([a, b, c]);
    const seen = mount(
      videos,
      rowsOf(
        { take_id: a.id, in: 0, out: 3 },
        { take_id: b.id, in: 0, out: 3 },
        { take_id: c.id, in: 0, out: 3 },
      ),
    );
    expect(screen.queryByRole("button", { name: "Add video" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove <Video 2>" }));
    const last = seen.at(-1) as S<"RowItem">[];
    expect(last.map((r) => (r.video as S<"MediaRef">).take_id)).toEqual([a.id, c.id]);
    expect(screen.getByRole("button", { name: "Add video" })).toBeTruthy();
  });

  it("trims by keyboard on the take's frames, never past its end", () => {
    const a = video(4); // 96 frames at 24 fps
    remember([a]);
    const seen = mount(videos, rowsOf({ take_id: a.id, in: 0, out: 4 }));
    const out = screen.getByRole("slider", { name: "Out" });
    fireEvent.keyDown(out, { key: "ArrowLeft" });
    let v = (seen.at(-1) as S<"RowItem">[])[0].video as S<"MediaRef">;
    expect(v.out).toBeCloseTo(4 - 1 / 24, 9);
    fireEvent.keyDown(screen.getByRole("slider", { name: "Out" }), { key: "ArrowRight" });
    fireEvent.keyDown(screen.getByRole("slider", { name: "Out" }), { key: "ArrowRight" });
    v = (seen.at(-1) as S<"RowItem">[])[0].video as S<"MediaRef">;
    expect(v.out).toBe(4);
    fireEvent.keyDown(screen.getByRole("slider", { name: "In" }), {
      key: "ArrowRight",
      shiftKey: true,
    });
    v = (seen.at(-1) as S<"RowItem">[])[0].video as S<"MediaRef">;
    expect(v.in).toBeCloseTo(10 / 24, 9);
  });

  it("keeps a trimmed part within max_s when Out moves (lib/source trimmed's contract)", () => {
    const a = video(20); // longer than max_s 15: the pick starts as 0 – 15
    remember([a]);
    const seen = mount(videos, rowsOf({ take_id: a.id, in: 0, out: 15 }));
    fireEvent.keyDown(screen.getByRole("slider", { name: "Out" }), {
      key: "ArrowRight",
      shiftKey: true,
    });
    const v = (seen.at(-1) as S<"RowItem">[])[0].video as S<"MediaRef">;
    // "out within the take … and at most `max_s` past in"
    expect(v.out! - (v.in ?? 0)).toBeLessThanOrEqual(15 + 1e-9);
  });

  it("sets Sound per row", () => {
    const a = video(3);
    remember([a]);
    const seen = mount(videos, rowsOf({ take_id: a.id, in: 0, out: 3 }));
    const group = screen.getByRole("group", { name: "Sound" });
    expect(within(group).getByRole("button", { name: "Keep" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(within(group).getByRole("button", { name: "Silent" }));
    expect((seen.at(-1) as S<"RowItem">[])[0].sound).toBe("silent");
    expect(within(group).getByRole("button", { name: "Silent" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  it("trims audio to the millisecond and says where to get it", () => {
    const s = audio(6);
    remember([s]);
    const seen = mount(audios, [{ audio: { take_id: s.id, in: 0, out: 6 } }]);
    expect(screen.getByText("wav · 6.0 s")).toBeTruthy();
    // the uploads line is the add button's tooltip (RedesignCreateDeep CD5: fewer words)
    expect(screen.getByRole("button", { name: "Add audio" }).title).toMatch(
      /upload wav, mp3, m4a or flac/,
    );
    // CD5: the header line's upload button takes an audio file
    expect(screen.getByRole("button", { name: "Upload" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("slider", { name: "In" }), { key: "ArrowRight" });
    const v = (seen.at(-1) as S<"RowItem">[])[0].audio as S<"MediaRef">;
    expect(v.in).toBeCloseTo(0.01, 9);
  });

  it("opens the picker of the kind the rows take", () => {
    answer("GET", {
      "/v1/studio/takes": () => ({ data: { takes: [], next_cursor: null } }),
    });
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    mount(audios, []);
    fireEvent.click(screen.getByRole("button", { name: "Add audio" }));
    expect(screen.getByRole("dialog", { name: "Add audio", hidden: true })).toBeTruthy();
  });
});

describe("MediaRows: the composer's chips", () => {
  it("draws a chip per row with its mention and Remove", () => {
    const a = video(3);
    remember([a]);
    const seen = mount(videos, rowsOf({ take_id: a.id, in: 0, out: 3 }), true);
    const chip = screen.getByRole("listitem", { name: `<Video 1>: ${a.title}` });
    // RedesignCreateDeep CD5: the name and the part's length; its menu Play, Replace…, Show in Gallery, Remove
    expect(within(chip).getByRole("button", { name: "<Video 1> menu" }).textContent).toBe(
      "<Video 1> · 3.0 s",
    );
    fireEvent.click(within(chip).getByRole("button", { name: "Remove <Video 1>" }));
    expect(seen.at(-1)).toEqual([]);
    expect(screen.getByRole("button", { name: "Video" })).toBeTruthy();
  });

  it("gives the Assistant each chip's menu by id; Show in Gallery selects the take", () => {
    const a = video(3);
    remember([a]);
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    mount(videos, rowsOf({ take_id: a.id, in: 0, out: 3 }), true);
    const id = `media:${videos.key}:1`;
    const m = mediaMenus.get(id)!();
    expect(m.title).toBe("<Video 1>");
    const show = m.items.find(
      (x) => !!x && typeof x === "object" && x.id === "media.show_in_gallery",
    );
    (show as { onPick: () => void }).onPick();
    expect(open).toHaveBeenCalledWith(`/gallery?take=${a.id}`, "_self");
    cleanup();
    expect(mediaMenus.has(id)).toBe(false);
    open.mockRestore();
  });
});

// API 1.37 (docs/mock/H3Options.dc.html frames 5-6): Sound Replace and the optional soundtrack field
const replaceable = field("generate", {
  ...videos.param,
  item: {
    ...(videos.param.item as object),
    sound: {
      type: "enum",
      label: "Sound",
      default: "keep",
      enum: ["keep", "silent", "replace"],
    },
    soundtrack: {
      type: "media",
      label: "Soundtrack",
      default: null,
      optional: true,
      accepts: ["audio"],
      trim: true,
      min_s: 2.34,
      max_s: 15,
      // API 1.47: the soundtrack's rules, as model.yaml has them
      rules: [
        { when: "sound == 'replace' && soundtrack == null", error: "Replace needs a soundtrack" },
        {
          when: "sound != 'replace' && soundtrack != null",
          error: "a soundtrack is read only with Sound: Replace",
        },
      ],
    },
  } as unknown as S<"ParamSchema">["item"],
});

describe("MediaRows: a replaced sound (API 1.37; its texts the 1.47 rules)", () => {
  it("asks for a soundtrack only with Replace, and shows a picked one with its part", () => {
    const a = video(3);
    const s = audio(12);
    remember([a, s]);
    mount(replaceable, [{ video: { take_id: a.id, in: 0, out: 3 } }] as S<"RowItem">[]);
    expect(screen.queryByRole("button", { name: "Pick soundtrack" })).toBeNull();
    cleanup();
    mount(replaceable, [
      { video: { take_id: a.id, in: 0, out: 3 }, sound: "replace" },
    ] as S<"RowItem">[]);
    expect(screen.getByRole("button", { name: "Pick soundtrack" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe(
      "generate.videos[1].soundtrack: Replace needs a soundtrack",
    );
    cleanup();
    mount(replaceable, [
      {
        video: { take_id: a.id, in: 0, out: 3 },
        sound: "replace",
        soundtrack: { take_id: s.id, in: 0, out: 3 },
      },
    ] as S<"RowItem">[]);
    expect(screen.getByText("3.0 s · cut to the video's 3.0 s")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // the total counts the video parts only
    expect(screen.getByText("3.0 / 15.0 s")).toBeTruthy();
  });

  it("says a soundtrack is read only with Replace, and clears it", () => {
    const a = video(3);
    const s = audio(12);
    remember([a, s]);
    const seen = mount(replaceable, [
      {
        video: { take_id: a.id, in: 0, out: 3 },
        sound: "keep",
        soundtrack: { take_id: s.id, in: 0, out: 3 },
      },
    ] as S<"RowItem">[]);
    expect(screen.getByRole("alert").textContent).toBe(
      "generate.videos[1].soundtrack: a soundtrack is read only with Sound: Replace",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear soundtrack" }));
    expect((seen.at(-1) as S<"RowItem">[])[0].soundtrack).toBeNull();
  });
});

// API 1.47 (docs/mock/H3Options.dc.html frame 5): with the node's sound limits the card counts the sound across rows
describe("MediaRows: the sound count", () => {
  it("counts a replaced video's soundtrack and the audio rows: 3.0 + 2.5 s, 2 of 3 inputs", () => {
    const a = video(3);
    const s = audio(12);
    remember([a, s]);
    const f = { ...replaceable, sounds: { max_s: 15, max_inputs: 3 } };
    const rows = [
      {
        video: { take_id: a.id, in: 0, out: 3 },
        sound: "replace",
        soundtrack: { take_id: s.id, in: 4, out: 7 },
      },
    ] as S<"RowItem">[];
    render(
      <MediaRows
        f={f}
        raw={rows}
        onChange={() => undefined}
        sound={{
          limits: f.sounds,
          clipS: 124 / 24,
          rows: [
            { p: f.param, items: rows },
            { p: audios.param, items: [{ audio: { take_id: s.id, in: 0, out: 2.5 } }] },
          ],
        }}
      />,
    );
    expect(screen.getByText("5.5 s of 15.0 s sound · 2 of 3 sound inputs").className).toContain(
      "text-t2",
    );
    expect(screen.queryByText(/in all$/)).toBeNull();
  });
});
