// @vitest-environment jsdom
// The Mixer's Export while it renders (board MixerBoard MX6b, alpha.15 row 8): Export off and "Rendering… N%" from
// the job's progress; done → saved and closed; a failure → Export back with its detail.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ExportDialog, type RenderRequest } from "@/components/mixer/dialogs";
import type { Mix } from "@/lib/mixer";

const mix = {
  id: "m1",
  name: "Hill theme",
  revision: 4,
  duration_s: 60,
  takes: {},
  doc: { bpm: 120, sections: [], master: { gain_db: 0 }, tracks: [] },
} as unknown as Mix;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

function open(onRender: (r: RenderRequest, onStep: (f: number) => void) => Promise<void>) {
  const onClose = vi.fn();
  render(
    <ExportDialog open onClose={onClose} mix={mix} length={60} loop={null} onRender={onRender} />,
  );
  return onClose;
}

describe("Export rendering (MX6b)", () => {
  it("is off and shows the progress until done, then closes", async () => {
    let step!: (f: number) => void;
    let done!: () => void;
    const onRender = vi.fn((_r: RenderRequest, s: (f: number) => void) => {
      step = s;
      return new Promise<void>((res) => (done = res));
    });
    const onClose = open(onRender);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const b = screen.getByRole<HTMLButtonElement>("button", { name: "Rendering… 0%" });
    expect(b.disabled).toBe(true);
    fireEvent.click(b);
    expect(onRender).toHaveBeenCalledTimes(1);
    expect(onRender.mock.calls[0][0]).toMatchObject({ name: "Hill theme", format: "wav" });
    act(() => step(0.4));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Rendering… 40%" }).disabled).toBe(
      true,
    );
    await act(async () => done());
    expect(onClose).toHaveBeenCalled();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Export" }).disabled).toBe(false);
  });

  it("a failure brings Export back with its detail", async () => {
    const onClose = open(() => Promise.reject(new Error("ffmpeg broke")));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Export" })));
    expect(screen.getByText("ffmpeg broke")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Export" }).disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});
