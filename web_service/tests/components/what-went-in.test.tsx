// @vitest-environment jsdom
// Plan 54, What went in (docs/mock/Gallery2.dc.html frame 8, StoryboardPanels.dc.html frame 7): Made with's Inputs row
// (tags in the order sent, a sheet cell cut and named, video and audio lengths, First / Last), a cut input opened as
// its whole sheet with the cell boxed, and the Magic dialog: a take's Made with, or with no take Model reads.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { answer, audio, take, video } from "./helpers";
import { cutStyle, Inputs } from "@/components/gallery/inputs";
import { WhatWentIn } from "@/components/take/what-went-in";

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
  cleanup();
  vi.restoreAllMocks();
});

type Take = S<"Take">;
const serve = (takes: Take[], agent?: unknown) =>
  answer("GET", {
    "/v1/studio/takes/{take_id}": (init) => {
      const id = (init.params as { path: { take_id: string } }).path.take_id;
      const t = takes.find((x) => x.id === id);
      return t ? { data: t } : { status: 404, error: { detail: "Not found." } };
    },
    "/v1/studio/magic/boards/{board_id}": () => ({ data: agent }),
  });

const back = { x: 0.75, y: 0, w: 0.25, h: 0.5 };

describe("Inputs", () => {
  it("shows each input in the order sent with its tag, a cut cell named, lengths", async () => {
    const sheet = take({ title: "Mara sheet", width: 1000, height: 1000 });
    const clip = video(5);
    const sound = audio(3);
    serve([sheet, clip, sound]);
    render(
      <Inputs
        sent={[
          { take_id: sheet.id, tag: "<Picture 1>", crop: back, cell: "Mara · back view" },
          { take_id: clip.id, tag: "<Video 1>" },
          { take_id: sound.id, tag: "<Audio 1>" },
        ]}
      />,
    );
    const list = screen.getByRole("list", { name: "Inputs" });
    await waitFor(() => expect(within(list).getByText("0:05")).toBeTruthy());
    const items = within(list).getAllByRole("listitem");
    expect(items.map((b) => b.getAttribute("aria-label"))).toEqual([
      "<Picture 1> · Mara · back view",
      "<Video 1>",
      "<Audio 1>",
    ]);
    expect(within(items[0]).getByText("Mara · back view")).toBeTruthy();
    expect(within(items[2]).getByText("0:03")).toBeTruthy();
    // the cut: the cell covers the thumb (the board's 400% at 100% 0 on a square sheet)
    const pic = items[0].firstElementChild as HTMLElement;
    expect(pic.style.backgroundSize).toBe("336px 336px");
    expect(pic.style.backgroundPosition).toBe("-252px 0px");
  });

  it("opens a cut input as its whole sheet, the cell boxed and named", async () => {
    const sheet = take();
    serve([sheet]);
    render(
      <Inputs
        sent={[{ take_id: sheet.id, tag: "<image2>", crop: back, cell: "Mara · back view" }]}
      />,
    );
    const b = await screen.findByRole("listitem");
    await waitFor(() => expect((b as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(b);
    const dialog = screen.getByRole("dialog", { name: "Mara · back view" });
    const box = within(dialog).getByTestId("cut-box");
    expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual([
      "75%",
      "0%",
      "25%",
      "50%",
    ]);
    expect(within(box).getByText("Mara · back view")).toBeTruthy();
  });

  it("labels first and last frames; no inputs, no row", () => {
    serve([]);
    const { container } = render(<Inputs sent={[]} />);
    expect(container.textContent).toBe("");
    render(
      <Inputs
        sent={[
          { take_id: "00000000-0000-4000-8000-0000000000f1", tag: "First" },
          { take_id: "00000000-0000-4000-8000-0000000000f2", tag: "Last" },
        ]}
      />,
    );
    expect(screen.getByText("First")).toBeTruthy();
    expect(screen.getByText("Last")).toBeTruthy();
  });

  it("cuts any cell", () => {
    // a square 1000 sheet, a bottom-row back view (25% × 48%): 250 × 480 → scale 84/250, top of the cell at the top
    expect(cutStyle({ x: 0.75, y: 0.52, w: 0.25, h: 0.48 }, 1000, 1000)).toEqual({
      backgroundSize: "336px 336px",
      backgroundPosition: "-252px -174.72px",
    });
    // a wide cell on a 16:9 sheet: 960 × 270 → its height covers (52/270), centred across
    expect(cutStyle({ x: 0.5, y: 0.5, w: 0.5, h: 0.25 }, 1920, 1080)).toEqual({
      backgroundSize: "369.78px 208px",
      backgroundPosition: "-235.33px -104px",
    });
  });
});

describe("What went in on a board", () => {
  it("a take: its Made with with the inputs", async () => {
    const sheet = take();
    const shot = take({
      width: 1280,
      height: 720,
      made_with: {
        workflow_id: "minimax-h3-references",
        workflow_title: "MiniMax H3 References",
        inputs: {},
        prompt: "[Shot 1] Wide. <Picture 1> waits.",
        seed: 42,
        model: null,
        render_s: 151,
        sent: [{ path: "generate.refs[1].image", take_id: sheet.id, tag: "<Picture 1>" }],
      },
    });
    serve([sheet, shot]);
    render(
      <WhatWentIn board="b1" block="s1" title="Shot 1 · waits" take={shot.id} onClose={() => {}} />,
    );
    expect(await screen.findByText("[Shot 1] Wide. <Picture 1> waits.")).toBeTruthy();
    // G12: the name and line, Prompt, the inputs, LoRAs — when none; Copy all and Reuse settings at the foot
    expect(screen.getByText("Prompt")).toBeTruthy();
    expect(screen.getByText("Image · 1280 × 720")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy all" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Reuse settings" }).getAttribute("href")).toBe(
      `/?reuse=${shot.id}`,
    );
    expect(screen.getByRole("listitem", { name: "<Picture 1>" })).toBeTruthy();
    expect(screen.getByText("1280 × 720 · 42")).toBeTruthy();
  });

  it("no take: Model reads, the prompt and pictures it would send", async () => {
    const panel = take();
    serve([panel], {
      blocks: [
        {
          id: "s4",
          reads: {
            prompt: "[Shot 4] Medium, push in.",
            refs: [
              { tag: "<Picture 1>", what: "Panel 1 · Film", take_id: panel.id },
              { tag: "<Picture 2>", what: "Panel 2 · Film" },
            ],
          },
        },
      ],
    });
    render(<WhatWentIn board="b1" block="s4" title="Shot 4 · bus" onClose={() => {}} />);
    expect(await screen.findByText("[Shot 4] Medium, push in.")).toBeTruthy();
    expect(screen.getByText("Model reads")).toBeTruthy();
    expect(screen.getAllByRole("listitem").map((b) => b.getAttribute("aria-label"))).toEqual([
      "<Picture 1>",
    ]);
  });
});

describe("What went in: lyrics", () => {
  it("shows a song's lyrics and copies them", async () => {
    const song = audio(130, {
      made_with: { prompt: "folk rock", inputs: { "song.lyrics": "[Verse]\nline one" } },
    } as unknown as Partial<Take>);
    serve([song]);
    const write = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(<WhatWentIn title="Song" take={song.id} onClose={() => undefined} />);
    expect(await screen.findByText("Lyrics")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy lyrics" }));
    expect(write).toHaveBeenCalledWith("[Verse]\nline one");
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt" }));
    expect(write).toHaveBeenLastCalledWith("folk rock");
  });
});
