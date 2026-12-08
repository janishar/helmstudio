// @vitest-environment jsdom
// The Timeline's rows 12 and 13 (docs/mock/ClipFit.dc.html, API 1.113) on the shared fixture's sequence: Sequence
// settings (a preset, any fps, the Fit; the refusal and the dissolve warning), the clip inspector's Fit and Time
// (the rate line, amber past 4×) and the clip menu's Fit › and Speed › rows.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import fx from "../../../contracts/fixtures/timelines/edits.canvas.json";
import { FitTime, SequenceSettings, fitSpeedRows } from "@/components/timeline/sequence";
import type { MenuItem } from "@/components/context-menu";
import { madeAt, madeAtText, type Norm, type Takes } from "@/lib/timeline";

const takes = fx.takes as unknown as Takes;
const doc = fx.cases[0].document as unknown as Norm;
const tlTakes = {
  "aaaaaaaa-0000-4000-8000-000000000003": { kind: "video", workflow_id: "ltx" },
} as never;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

const settings = (onApply = vi.fn()) => {
  render(
    <SequenceSettings
      open
      doc={doc}
      facts={takes}
      takes={tlTakes}
      onClose={() => undefined}
      onApply={onApply}
    />,
  );
  return within(screen.getByRole("dialog", { name: "Sequence settings" }));
};

describe("Sequence settings (frame 1, TD4)", () => {
  it("a 9:16 chip at 30 fps with Fill is one canvas op", () => {
    const onApply = vi.fn();
    const dlg = settings(onApply);
    expect(dlg.getByText("704×448 · 24 · Fit")).toBeTruthy();
    // 704 × 448 is no chip: Custom is on with its sides
    expect(dlg.getByRole("button", { name: "Custom" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(dlg.getByRole("button", { name: "9:16 1080×1920" }));
    expect(dlg.queryByRole("textbox", { name: "Width" })).toBeNull();
    fireEvent.click(dlg.getByRole("button", { name: "30" }));
    expect(dlg.getByRole("radio", { name: "Fit" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(dlg.getByRole("radio", { name: "Fill" }));
    expect(dlg.getByText("2 clips fitted · 0 re-rendered")).toBeTruthy();
    fireEvent.click(dlg.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(
      { op: "canvas", width: 1080, height: 1920, fps: 30, fit: "crop" },
      [],
    );
  });

  it("12 fps: a clip too short is refused; 23.976 under More is kept exact", () => {
    const dlg = settings();
    fireEvent.click(dlg.getByRole("button", { name: "More" }));
    fireEvent.click(dlg.getByRole("button", { name: "23.976" }));
    expect((dlg.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(dlg.getByRole("textbox", { name: "Frame rate" }), {
      target: { value: "12.5" },
    });
    expect((dlg.getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Re-render N at W×H… applies the size, then opens Re-render on the clips made at another size", () => {
    const onApply = vi.fn();
    const onRerender = vi.fn();
    render(
      <SequenceSettings
        open
        doc={doc}
        facts={takes}
        takes={
          {
            "aaaaaaaa-0000-4000-8000-000000000003": {
              kind: "video",
              workflow_id: "ltx",
              width: 704,
              height: 448,
              video: { fps: 24 },
            },
          } as never
        }
        onClose={() => undefined}
        onApply={onApply}
        onRerender={onRerender}
      />,
    );
    const dlg = within(screen.getByRole("dialog", { name: "Sequence settings" }));
    expect(dlg.queryByRole("button", { name: /^Re-render/ })).toBeNull();
    fireEvent.click(dlg.getByRole("button", { name: "16:9 1280×720" }));
    fireEvent.click(dlg.getByRole("button", { name: "Re-render 2 at 1280×720…" }));
    expect(onApply).toHaveBeenCalledWith({ op: "canvas", width: 1280, height: 720 }, []);
    expect(onRerender.mock.calls[0][0]).toHaveLength(2);
  });

  it("the fit back to the default goes as null", () => {
    const onApply = vi.fn();
    cleanup();
    render(
      <SequenceSettings
        open
        doc={{ ...doc, target: { ...doc.target, fit: "crop" } }}
        facts={takes}
        takes={tlTakes}
        onClose={() => undefined}
        onApply={onApply}
      />,
    );
    const dlg = within(screen.getByRole("dialog", { name: "Sequence settings" }));
    fireEvent.click(dlg.getByRole("radio", { name: "Fit" }));
    fireEvent.click(dlg.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({ op: "canvas", fit: null }, []);
  });
});

describe("a clip's Fit and Time (frames 3, 4)", () => {
  it("Fit tiles set the clip's own fit; Sequence takes it off", () => {
    const commit = vi.fn();
    const c = doc.tracks[0].clips[0];
    render(<FitTime doc={doc} c={c} ti={0} facts={takes} commit={commit} />);
    fireEvent.click(screen.getByRole("radio", { name: "Fill" }));
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", fit: "crop" });
    fireEvent.click(screen.getByRole("radio", { name: "Sequence" }));
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", fit: null });
    fireEvent.click(screen.getByRole("button", { name: "Slow or fast to fill" }));
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", speed: "fill" });
  });

  it("a fill clip: its rate line; a length past 4× is amber and not saved", () => {
    const commit = vi.fn();
    const c = { ...doc.tracks[0].clips[0], speed: "fill" as const, hold: 3.75 };
    render(<FitTime doc={doc} c={c} ti={0} facts={takes} commit={commit} />);
    expect(screen.getByText("0.8×").parentElement!.textContent).toContain(
      "to fill 3.8 s · the take plays 3.0 s",
    );
    const len = screen.getByRole("textbox", { name: "Length, s" });
    fireEvent.change(len, { target: { value: "0.5" } });
    fireEvent.blur(len);
    expect(commit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("is past 4×: make it 0.8 s or longer");
    fireEvent.change(len, { target: { value: "5" } });
    fireEvent.blur(len);
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", hold: 5 });
  });

  it("lengthOnly (plan 62 S9, Fit and Speed as chips): a fill clip's Length and rate alone", () => {
    const c = { ...doc.tracks[0].clips[0], speed: "fill" as const, hold: 3.75 };
    render(<FitTime doc={doc} c={c} ti={0} facts={takes} commit={vi.fn()} lengthOnly />);
    expect(screen.queryByRole("radio", { name: "Fill" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Time" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Length, s" })).toBeTruthy();
  });

  it("the menu: Fit › on a V1 picture, Speed › on video and audio; Fill to the next clip", () => {
    const commit = vi.fn();
    const inspect = vi.fn();
    const v = fitSpeedRows(doc, doc.tracks[0].clips[0], 0, takes, commit, inspect) as MenuItem[];
    expect(v.map((x) => x.label)).toEqual(["Fit", "Speed"]);
    (v[0].items as MenuItem[]).find((x) => x.label === "Fill")!.onPick!();
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", fit: "crop" });
    (v[1].items as MenuItem[]).find((x) => x.label === "Slow or fast to fill")!.onPick!();
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "a", speed: "fill" });
    expect(inspect).toHaveBeenCalled();
    const img = fitSpeedRows(doc, doc.tracks[0].clips[2], 0, takes, commit, inspect).filter(
      Boolean,
    );
    expect((img as MenuItem[]).map((x) => x.label)).toEqual(["Fit"]);
    const a = fitSpeedRows(doc, doc.tracks[1].clips[0], 1, takes, commit, inspect) as MenuItem[];
    expect(a.filter(Boolean).map((x) => x.label)).toEqual(["Speed"]);
    const next = (a[1].items as MenuItem[]).find((x) => x?.label === "Fill to the next clip")!;
    expect(next.meta).toBe("1×");
    next.onPick!();
    expect(commit).toHaveBeenLastCalledWith({ op: "set", clip: "m", speed: "fill", hold: 3 });
  });

  it("made at: a workflow's take at another size or fps; an upload never", () => {
    const t = doc.target;
    const take = {
      kind: "video",
      workflow_id: "ltx",
      width: 1280,
      height: 720,
      video: { fps: 24 },
    };
    const m = madeAt(take as never, t)!;
    expect(madeAtText(m, t)).toBe("made at 1280 × 720");
    expect(madeAtText(m, { ...t, width: 1280, height: 720, fps: 30 })).toBe("made at 24 fps");
    expect(madeAt({ ...take, workflow_id: null } as never, t)).toBeNull();
    expect(madeAt({ ...take, width: 704, height: 448 } as never, t)).toBeNull();
  });
});
