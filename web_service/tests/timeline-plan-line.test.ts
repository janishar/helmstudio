// The Export key's second line (planLine): trimmed clips read "trimmed", any other reason "other" (owner, Q11).
// And alpha.11 row 8 (plan 58): the plan's reasons group by (code, its detail) into counted lines, their numbers for the
// line's popup (design system CountPopup; docs/mock/TimelineDialogs.dc.html, Export frame).
import { expect, it } from "vitest";
import { groupedReasons, planLine, reasonDetail, reasonWord } from "@/components/timeline/dialogs";
import type { S } from "@/lib/api";

const plan = (codes: string[]) =>
  ({
    blocked: [],
    stream_copy: false,
    reasons: codes.map((code) => ({ code, clip: null, message: "" })),
  }) as unknown as S<"ExportPlan">;

it("names trims as trimmed and keeps the rest as other", () => {
  expect(planLine(plan(["trimmed", "trimmed", "trimmed"]))).toBe("re-encode · 3 trimmed");
  expect(planLine(plan(["image", "trimmed", "codec", "size"]))).toBe(
    "re-encode · 1 still, 1 trimmed, 2 other",
  );
});

const canvas = { width: 1280, height: 720, fps: 24 };

it("groups reasons by code and its detail; a reason that happens once stays a plain line", () => {
  const reason = (code: string, clip: string | null) => ({ code, clip, message: `m ${clip}` });
  const shapes: Record<string, string | null> = {
    a: "480 × 864",
    b: "480 × 864",
    c: "704 × 448",
    d: null,
  };
  const lines = groupedReasons(
    [
      reason("size", "a"),
      reason("image", "b"),
      reason("size", "c"),
      reason("size", "d"),
      reason("gap", "b"),
      reason("size", "b"),
    ],
    (r) => reasonDetail(r, (clip) => shapes[clip] ?? null, canvas),
    (clip) => ({ a: 1, b: 2, c: 3, d: 4 })[clip] ?? 0,
  );
  expect(lines).toEqual([
    { kind: "group", code: "size", count: 2, detail: "480 × 864 · canvas 1280 × 720", numbers: [1, 2] },
    { kind: "line", message: "m b" },
    { kind: "line", message: "m c" },
    { kind: "line", message: "m d" },
    { kind: "line", message: "m b" },
  ]);
});

it("one shape's reasons are one line whatever the count; the word follows the code", () => {
  const lines = groupedReasons(
    Array.from({ length: 139 }, (_, i) => ({
      code: "size",
      clip: `c${i}`,
      message: "m",
    })),
    (r) => reasonDetail(r, () => "480 × 864", canvas),
    (clip) => Number(clip.slice(1)) + 1,
  );
  expect(lines).toEqual([
    {
      kind: "group",
      code: "size",
      count: 139,
      detail: "480 × 864 · canvas 1280 × 720",
      numbers: Array.from({ length: 139 }, (_, i) => i + 1),
    },
  ]);
  expect(reasonWord("size", 139)).toBe("139 shots");
  expect(reasonWord("transition", 3)).toBe("3 dissolves");
  expect(reasonWord("image", 1)).toBe("1 still");
});

it("a clip with several reasons counts in each, each line in its code's own words (review of row 8)", () => {
  const both = (clip: string, n: number) => [
    { code: "size", clip, message: `Shot ${n} is 480 × 864; the sequence is 1280 × 720` },
    { code: "frame_rate", clip, message: `Shot ${n} runs at 30/1 fps; the sequence at 24` },
    { code: "codec", clip, message: `Shot ${n} is not H.264 yuv420p … (codec)` },
  ];
  const lines = groupedReasons(
    [...both("a", 1), ...both("b", 2)],
    (r) => reasonDetail(r, () => "480 × 864", canvas),
    (clip) => ({ a: 1, b: 2 })[clip] ?? 0,
  );
  expect(lines).toEqual([
    { kind: "group", code: "size", count: 2, detail: "480 × 864 · canvas 1280 × 720", numbers: [1, 2] },
    { kind: "group", code: "frame_rate", count: 2, detail: "30 fps, sequence 24", numbers: [1, 2] },
    { kind: "group", code: "codec", count: 2, detail: "not H.264", numbers: [1, 2] },
  ]);
  // a code whose count says it all has no detail; size keys by shape, frame rate by rate
  expect(reasonDetail({ code: "image", clip: "a", message: "" }, () => null, canvas)).toBe("");
  expect(
    groupedReasons(
      [
        { code: "frame_rate", clip: "a", message: "Shot 1 runs at 30/1 fps; the sequence at 24" },
        { code: "frame_rate", clip: "b", message: "Shot 2 runs at 25/1 fps; the sequence at 24" },
      ],
      (r) => reasonDetail(r, () => null, canvas),
      () => 0,
    ).map((l) => l.kind),
  ).toEqual(["line", "line"]);
});
