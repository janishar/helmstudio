// @vitest-environment jsdom
// RefThumbs (components/create/refs.tsx; the Gallery's Made from): a picture parent shows its thumbnail, a sound parent
// (Revoice's voice clips) its icon, never a broken image.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RefThumbs } from "@/components/create/refs";
import { remember } from "@/lib/take-cache";
import { audio, video } from "./helpers";

afterEach(cleanup);

describe("RefThumbs", () => {
  it("a sound parent shows its icon, a video parent its thumbnail", () => {
    const v = video(5, 24, { id: "v1", title: "Shot", thumb_url: "https://x.test/v.webp" });
    const a = audio(1, { id: "a1", title: "Hey now, little fella." });
    remember([v, a]);
    render(<RefThumbs ids={["v1", "a1"]} onPick={() => {}} />);
    const shot = screen.getByRole("button", { name: "Reference 1: Shot" });
    expect(shot.querySelector("img")).toBeTruthy();
    const voice = screen.getByRole("button", { name: "Reference 2: Hey now, little fella." });
    expect(voice.querySelector("img")).toBeNull();
    expect(voice.querySelector("svg")).toBeTruthy();
  });
});
