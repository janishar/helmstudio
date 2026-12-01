// @vitest-environment jsdom
// Plan 54, What went in (docs/mock/Gallery2.dc.html frame 8, StoryboardPanels.dc.html frame 7): Made with's Inputs row
// (tags in the order sent, a sheet cell cut and named, video and audio lengths, First / Last), a cut input opened as
// its whole sheet with the cell boxed, and the Magic dialog: a take's Made with, or with no take Model reads.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { S } from "@/lib/api";
import { answer, audio, take, video } from "./helpers";
import { cutStyle, Inputs } from "@/components/gallery/inputs";
import { WhatWentIn } from "@/components/magic/what-went-in";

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
    const sheet = take({ title: "Mara sheet" });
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
    // the cut: the cell fills the thumb
    const pic = items[0].firstElementChild as HTMLElement;
    expect(pic.style.backgroundSize).toMatch(/^400%( auto)?$/);
    expect(pic.style.backgroundPosition).toBe("100% 0%");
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
    expect(cutStyle({ x: 0, y: 0.5, w: 0.5, h: 0.5 })).toEqual({
      backgroundSize: "200% auto",
      backgroundPosition: "0% 100%",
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
    expect(screen.getByText("Made with")).toBeTruthy();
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
