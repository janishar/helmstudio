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
});
