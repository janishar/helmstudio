// @vitest-environment jsdom
// The player sends only same-origin media through Web Audio: another origin plays silent there (no CORS), as the app
// at 127.0.0.1 with file links signed for localhost did (owner 2026-11-29: "the play not playing audio").
import { describe, expect, it } from "vitest";
import { sameOrigin } from "@/lib/timeline-preview";

describe("sameOrigin", () => {
  it("is true for a relative link or the page's own origin, false for another host", () => {
    expect(sameOrigin("/files/u/x/a.mp4")).toBe(true);
    expect(sameOrigin(`${location.origin}/files/a.mp4`)).toBe(true);
    expect(sameOrigin("http://another.test:8300/files/a.mp4")).toBe(false);
  });
});
