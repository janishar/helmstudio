// @vitest-environment jsdom
// Regenerate part on the Mixer page (plan 66 phase 5, board MixerRegenerateBoard RG2-RG4): the popover's head, its
// range check and the body it sends; the Inspector's Regenerating steps and Versions with A/B.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const regenerate = vi.fn();
vi.mock("@/lib/mixer", async (orig) => ({
  ...(await orig<typeof import("@/lib/mixer")>()),
  regenerate: (...a: unknown[]) => regenerate(...a),
}));

import { RegenPopover, RegenRows, VersionRows } from "@/components/mixer/regen";
import type { Mix, Regen } from "@/lib/mixer";

const T = "11111111-1111-4111-8111-111111111111";
const S = "33333333-3333-4333-8333-333333333333";
const mix = {
  id: "m1",
  name: "Hill theme mix",
  revision: 4,
  duration_s: 192,
  takes: {
    [T]: {
      id: T,
      title: "Hill theme · drums",
      url: "",
      duration_s: 192,
      sound: "music",
      stem: "drums",
      stem_of: S,
    },
  },
  doc: {
    bpm: 120,
    reverb_kind: "hall",
    sections: [],
    master: { gain_db: 0, lufs: -14 },
    tracks: [
      {
        id: "t1",
        name: "Drums",
        stem: "drums",
        gain_db: 0,
        pan: 0,
        mute: false,
        solo: false,
        clips: [{ id: "c1", take_id: T, at: 0, in: 0, out: 178 }],
      },
    ],
  },
  can_undo: false,
  can_redo: false,
  created_at: "",
  updated_at: "",
} as unknown as Mix;

afterEach(cleanup);

function pop(
  range: { from: number; to: number } | null,
  mode: "repaint" | "cover" | "new_part" = "repaint",
) {
  const fns = { setSnap: vi.fn(), onMode: vi.fn(), onClose: vi.fn(), onDone: vi.fn() };
  render(
    <RegenPopover
      mix={mix}
      doc={mix.doc}
      ask={{ mode, clips: ["c1"] }}
      range={range && { clips: ["c1"], ...range }}
      snap="beat"
      {...fns}
    />,
  );
  return fns;
}

describe("Regenerate popover", () => {
  it("names the part and range, and sends Repaint Via song on XL turbo with the style", async () => {
    regenerate.mockResolvedValue({ id: "g" });
    const f = pop({ from: 48, to: 80 });
    expect(screen.getByText("0:48 – 1:20 · 32 s")).toBeTruthy();
    expect(screen.getByText("Snap: beat ▾")).toBeTruthy();
    expect(screen.getByText("Via song ▾")).toBeTruthy();
    expect(screen.getByText("≈ 0:20")).toBeTruthy(); // 0.14 × 92 s heard + htdemucs 0.037 × the whole 192 s, as studio
    fireEvent.change(screen.getByLabelText("Style"), { target: { value: "tom fill" } });
    fireEvent.click(screen.getByRole("button", { name: "Repaint" }));
    await vi.waitFor(() => expect(f.onDone).toHaveBeenCalled());
    expect(regenerate).toHaveBeenCalledWith(mix, {
      clips: ["c1"],
      mode: "repaint",
      from: 48,
      to: 80,
      text: "tom fill",
      via: "song",
      variant: "xl-turbo",
      takes: 1,
    });
  });

  it("refuses a range outside 3-90 s, and a Cover with no range takes the whole clip at Keep", () => {
    pop({ from: 10, to: 11 });
    expect(screen.getByText("Range 3-90 s")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Repaint" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    cleanup();
    pop(null, "cover");
    expect(screen.getByText("Whole clip · 2:58")).toBeTruthy();
    expect(screen.getByText("Keep")).toBeTruthy();
    expect((screen.getByRole("tab", { name: "Repaint" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("New part (Lego, board RG6)", () => {
  it("names the part, runs on the 2B base and sends the track, no variant", async () => {
    regenerate.mockReset().mockResolvedValue({ id: "g" });
    const f = pop({ from: 48, to: 80 }, "new_part");
    expect(screen.getByText("Strings")).toBeTruthy();
    expect(screen.getByText("Part: Strings ▾")).toBeTruthy();
    expect(screen.getByText("2B base ▾")).toBeTruthy();
    expect(screen.queryByText("Via song ▾")).toBeNull();
    expect(screen.getByText("≈ 1:10")).toBeTruthy(); // 0.76 × 92 s heard, as studio
    fireEvent.change(screen.getByLabelText("Style"), { target: { value: "warm legato strings" } });
    fireEvent.click(screen.getByRole("button", { name: "New part" }));
    await vi.waitFor(() => expect(f.onDone).toHaveBeenCalled());
    expect(regenerate).toHaveBeenCalledWith(mix, {
      clips: ["c1"],
      mode: "new_part",
      from: 48,
      to: 80,
      text: "warm legato strings",
      track: "strings",
      takes: 1,
    });
  });

  it("needs a range", () => {
    pop(null, "new_part");
    expect(screen.getByText("⌥ drag a range")).toBeTruthy();
    expect((screen.getByRole("tab", { name: "New part" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe("Inspector: Regenerating and Versions", () => {
  it("shows the steps with the current one's %, and Stop", () => {
    const stop = vi.fn();
    const g = {
      id: "g",
      state: "running",
      step: "split",
      progress: 0.42,
      mode: "repaint",
      via: "song",
      clips: ["c1"],
      from: 48,
      to: 80,
      run_ids: [],
      estimate_s: 20,
      created_at: "",
    } as Regen;
    render(<RegenRows g={g} stop={stop} />);
    expect(screen.getByText("42%")).toBeTruthy();
    expect(screen.getAllByText(/Repaint|Split|Place/).map((e) => e.textContent)).toEqual([
      "Repaint",
      "Split",
      "Place",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalled();
  });

  it("A plays the original, B the pick; a heard row's ✓ uses it", () => {
    const hear = vi.fn();
    const use = vi.fn();
    render(
      <VersionRows versions={["a", "b", "c"]} saved="c" heard="b" b="b" hear={hear} use={use} />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "A · Original" }));
    expect(hear).toHaveBeenCalledWith("a");
    expect(screen.getByRole("tab", { name: "B · Take 2" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Use" }));
    expect(use).toHaveBeenCalledWith("b");
  });
});
