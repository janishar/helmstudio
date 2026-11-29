// @vitest-environment jsdom
// The play mark on a Gallery card plays its take in place (owner 2026-11-29: "play button on hover is misleading as
// cliking on it doe snot play"; "add thi splay on hover to video as well"), and never picks the card itself.
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Thumb } from "@/components/media";
import { video } from "./helpers";

describe("a card's play mark", () => {
  it("plays a video over its poster and pauses it again, without clicking the card", () => {
    const t = video(5.2, 24, { title: "Shot 1", url: "/files/u/x/shot.mp4" });
    const pick = vi.fn();
    const { container } = render(
      <button type="button" className="group" onClick={pick}>
        <Thumb take={t} />
      </button>,
    );
    expect(container.querySelector("video")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Play Shot 1" }));
    expect(container.querySelector("video")?.getAttribute("src")).toContain("shot.mp4");
    fireEvent.click(screen.getByRole("button", { name: "Pause Shot 1" }));
    expect(container.querySelector("video")).toBeNull();
    expect(pick).not.toHaveBeenCalled();
  });
});
