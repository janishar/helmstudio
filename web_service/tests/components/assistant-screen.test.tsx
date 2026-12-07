// @vitest-environment jsdom
// The screen summary sees every red line and reads more (API 1.118; plan 46 phase 1, docs/mock/AssistantControl.dc.html
// frame 3): the lines the page shows reach `errors` with no code per form, the screen's own first; and the replay of
// 2026-11-29's "check the error" in Create, whose audio reference under 2 s had a red line the Assistant never saw.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Registry, shownErrors } from "@/components/assistant/tools";
import { MediaRows } from "@/components/create/source";
import { ErrorNote, Toast } from "@/components/kit";
import { remember } from "@/lib/take-cache";
import type { S } from "@/lib/api";
import { audio, field, Host } from "./helpers";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const reg = (errors?: () => { text: string; key?: string }[]) => {
  const r = new Registry();
  r.setPath("/");
  r.register(() => ({
    screen: "create",
    sees: ["Create"],
    summary: () => ({}),
    actions: {},
    errors,
  }));
  return r;
};

describe("the red lines the page shows", () => {
  it("reads alerts and text-bad lines as shown, not buttons, links, menu items or the drawer", () => {
    render(
      <div>
        <ErrorNote onRetry={() => undefined}>Could not load the takes</ErrorNote>
        <span className="text-[12px] text-bad">needs a picture</span>
        <p role="alert">
          The takes last <span className="text-bad">20.0 s</span> in all
        </p>
        <button type="button" className="act text-bad">
          Delete
        </button>
        <a className="text-bad" href="https://example.com/x">
          gone
        </a>
        <div className="ast drw" role="complementary" aria-label="Assistant">
          <p role="alert" className="fine text-bad">
            The provider is busy
          </p>
        </div>
        <dialog open aria-label="New sequence">
          <span className="text-bad">a name is required</span>
        </dialog>
        <Toast tone="bad" ms={null} onClose={() => undefined}>
          Not sent
        </Toast>
      </div>,
    );
    expect(shownErrors("Gallery")).toEqual([
      { where: "Gallery", text: "Could not load the takes" }, // Retry is the note's button, not its words
      { where: "Gallery", text: "needs a picture" },
      { where: "Gallery", text: "The takes last 20.0 s in all" }, // the line inside it is read once
      { where: "New sequence", text: "a name is required" },
      { where: "Gallery", text: "Not sent" }, // the toast's line, not its "!" glyph or ×
    ]);
  });

  it("are the summary's errors after the screen's own, a line it named already not repeated", () => {
    render(
      <div>
        <span className="text-bad">needs a picture</span>
        <span className="text-bad">Could not save</span>
      </div>,
    );
    const s = reg(() => [{ key: "generate.image", text: "needs a picture" }]).summary();
    expect(s.errors).toEqual([
      { where: "Create", key: "generate.image", text: "needs a picture" },
      { where: "Create", text: "Could not save" },
    ]);
  });

  it("the shell's readScreen reads a part the summary left out, whole", () => {
    const r = new Registry();
    r.setPath("/");
    const workflows = Array.from({ length: 300 }, (_, i) => ({
      id: `w${i}`,
      title: `Workflow ${i}`,
    }));
    r.register(() => ({
      screen: "create",
      sees: ["Create"],
      summary: () => ({ workflows }),
      actions: {},
    }));
    const s = r.summary();
    expect(s.more).toEqual([
      { part: "workflows", what: "300 items", chars: JSON.stringify(workflows).length },
    ]);
    expect(r.read("workflows").result).toMatchObject({
      part: "workflows",
      chars: JSON.stringify(workflows).length,
    });
    expect(JSON.parse((r.read("workflows").result as { text: string }).text)).toEqual(workflows);
  });
});

// as runner_service/packs/minimax_h3/model.yaml declares generate.audios (min_s 2; pad from API 1.117)
const audios = (pad: boolean) =>
  field("generate", {
    name: "audios",
    type: "rows",
    label: "Audio",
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
        pad,
      },
    } as unknown as S<"ParamSchema">["item"],
  });

describe("replay: 'check the error' in Create (2026-11-29)", () => {
  const mount = (pad: boolean) => {
    const line = audio(0.9, { title: "Good morning, everyone" });
    remember([line]);
    render(
      <Host
        initial={[{ audio: { take_id: line.id, in: 0, out: 0.9 } }] as S<"RowItem">[]}
        render={(raw, onChange) => <MediaRows f={audios(pad)} raw={raw} onChange={onChange} />}
      />,
    );
  };

  it("the short audio's red line is in the summary's errors, whole", () => {
    mount(false);
    expect(reg().summary().errors).toEqual([
      {
        where: "Create",
        text: "take “Good morning, everyone” lasts 0.9 s; this input takes at least 2.0 s",
      },
    ]);
  });

  it("with the H3 pad (API 1.117) the row reads padded, and there is no error", () => {
    mount(true);
    expect(screen.getByText("0.9 s · padded to 2.0 s")).toBeTruthy();
    expect(reg().summary().errors).toBeUndefined();
  });
});
