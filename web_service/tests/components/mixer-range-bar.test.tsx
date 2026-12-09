// @vitest-environment jsdom
// The range bar's Regenerate (RG1, RG7): a range is ACE-Step's, so it greys with ACE-Step off (plan 70).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { RangeMark, type TracksAct } from "@/components/mixer/tracks";
import type { MixDoc, Track } from "@/lib/mixer";

afterEach(cleanup);

const t = {
  id: "t1",
  name: "Vocals",
  gain_db: 0,
  pan: 0,
  mute: false,
  solo: false,
  clips: [{ id: "c1", take_id: "x", at: 0, in: 0, out: 10 }],
} as Track;
const a = (over: Partial<TracksAct>) =>
  ({
    doc: { tracks: [t] } as unknown as MixDoc,
    pps: 10,
    range: { clips: ["c1"], from: 2, to: 8 },
    menu: () => [],
    ask: vi.fn(),
    ...over,
  }) as unknown as TracksAct;

describe("range bar Regenerate", () => {
  it("is on, and greys with ACE-Step off", () => {
    render(<RangeMark t={t} a={a({})} />);
    expect((screen.getByText("Regenerate") as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    render(<RangeMark t={t} a={a({ modelsOff: { ace: "ACE-Step is off" } })} />);
    const b = screen.getByText("Regenerate") as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.title).toBe("ACE-Step is off");
  });
});
