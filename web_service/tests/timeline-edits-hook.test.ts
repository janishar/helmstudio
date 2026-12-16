// @vitest-environment jsdom
// Two commits in one event (a key's flush of the pending trim, then its move): the second builds on the first's draft
// (alpha.18 row 13: the moved clip showed untrimmed until the saves came back).
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import editsFx from "../../contracts/fixtures/timelines/edits.json";
import { apply, normalize, type Doc, type Norm, type Op, type Takes } from "@/lib/timeline";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/api")>()),
  // the saves stay in flight, so the draft is what shows
  editTimeline: () => new Promise(() => {}),
  editTimelineRetry: (f: (retried: boolean) => Promise<void>) => f(false),
}));

const { useTimelineEdits } = await import("@/components/timeline/use-timeline-edits");

describe("useTimelineEdits", () => {
  it("a second commit in the same event keeps the first's change", () => {
    const takes = editsFx.takes as unknown as Takes;
    const c = editsFx.cases.find((x) => x.op.op === "trim" && x.op.edge === "out")!;
    const n = normalize(c.document as unknown as Doc, takes);
    if (!("document" in n)) throw new Error("fixture");
    const doc = n.document;
    const tl = { ...doc, id: "t1", revision: 1, takes } as never;
    const setDraft = vi.fn();
    const { result } = renderHook(() =>
      useTimelineEdits({
        tlRef: { current: tl },
        setTl: vi.fn(),
        draft: null,
        setDraft,
        facts: takes as never,
        setNotice: vi.fn(),
        setError: vi.fn(),
        setSaid: vi.fn(),
      }),
    );
    const trim = c.op as Op;
    const move: Op = { op: "move", clip: "a", index: 1 } as Op;
    act(() => {
      result.current.commit(trim);
      result.current.commit(move);
    });
    const one = apply(tl as Norm, trim, takes as never);
    const both = "document" in one ? apply(one.document, move, takes as never) : one;
    expect("document" in both && setDraft.mock.calls.at(-1)?.[0]).toEqual(
      "document" in both && both.document,
    );
  });
});
