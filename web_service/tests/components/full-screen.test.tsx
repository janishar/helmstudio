// @vitest-environment jsdom
// The full screen viewer (components/media.tsx): ← → step through its list; with no list (Magic's block dialog, the
// Assistant, the Timeline) they stay the video's own seek, never swallowed (alpha.11: the Magic dialog's seek).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { FullScreen } from "@/components/media";
import type { S } from "@/lib/api";

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
});
afterEach(cleanup);

const take = { id: "t1", kind: "video", url: "/files/u/a.mp4", title: "Take 1" } as S<"Take">;
const arrow = () => {
  const ev = createEvent.keyDown(screen.getByRole("dialog", { name: "Take 1" }), {
    key: "ArrowRight",
  });
  fireEvent(screen.getByRole("dialog", { name: "Take 1" }), ev);
  return ev.defaultPrevented;
};

describe("FullScreen's arrow keys", () => {
  it("step through a list", () => {
    const onStep = vi.fn();
    render(<FullScreen take={take} onClose={() => undefined} onStep={onStep} />);
    expect(arrow()).toBe(true);
    expect(onStep).toHaveBeenCalledWith(1);
  });

  it("seek the video when there is no list", () => {
    render(<FullScreen take={take} onClose={() => undefined} />);
    expect(arrow()).toBe(false);
  });

  it("its top: the name, its place in the list, a video's time, ⋯ for the take's menu (TakeDialogs G11)", () => {
    const onMenu = vi.fn();
    const v = { ...take, video: { duration_s: 5 } } as S<"Take">;
    render(<FullScreen take={v} pos="12 / 48" onMenu={onMenu} onClose={() => undefined} />);
    expect(screen.getByText("12 / 48")).toBeTruthy();
    expect(screen.getByLabelText("Time").textContent).toBe("0:00.00 / 0:05.00");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.contextMenu(screen.getByRole("dialog", { name: "Take 1" }));
    expect(onMenu).toHaveBeenCalledTimes(2);
  });

  it("a sound plays as Create's stage plays it: its cover, the waveform, play, Loop; no bare audio bar (row 43)", () => {
    const song = {
      id: "s1",
      kind: "audio",
      url: "/files/u/a.mp3",
      title: "Take 1",
      source: "generated",
      sound: "music",
      audio: { duration_s: 300 },
    } as unknown as S<"Take">;
    const onStep = vi.fn();
    const { container } = render(
      <FullScreen take={song} onClose={() => undefined} onStep={onStep} />,
    );
    expect(container.querySelector("audio[controls]")).toBeNull();
    expect(screen.getByRole("group", { name: "Waveform of the take" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Play" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Loop" })).toBeTruthy();
    expect(screen.getByText("0:00 / 5:00")).toBeTruthy();
    // ‹ ›, ★ and × kept
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onStep).toHaveBeenCalledWith(1);
    expect(screen.getByRole("button", { name: "Star" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close full screen" })).toBeTruthy();
  });
});
