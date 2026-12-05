// The Export key's second line (planLine): trimmed clips read "trimmed", any other reason "other" (owner, Q11).
// And alpha.11 row 8 (plan 58): the plan's reasons group by (code, shape) into counted lines, their numbers for the
// line's popup (design system CountPopup; docs/mock/TimelineDialogs.dc.html, Export frame).
import { expect, it } from "vitest";
import { groupedReasons, planLine, reasonWord } from "@/components/timeline/dialogs";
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

it("groups reasons by code and shape; a reason that happens once stays a plain line", () => {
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
    (clip) => shapes[clip] ?? null,
    (clip) => ({ a: 1, b: 2, c: 3, d: 4 })[clip] ?? 0,
  );
  expect(lines).toEqual([
    { kind: "group", code: "size", count: 2, shape: "480 × 864", numbers: [1, 2] },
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
    () => "480 × 864",
    (clip) => Number(clip.slice(1)) + 1,
  );
  expect(lines).toEqual([
    { kind: "group", code: "size", count: 139, shape: "480 × 864", numbers: Array.from({ length: 139 }, (_, i) => i + 1) },
  ]);
  expect(reasonWord("size", 139)).toBe("139 shots");
  expect(reasonWord("transition", 3)).toBe("3 dissolves");
  expect(reasonWord("image", 1)).toBe("1 still");
});
