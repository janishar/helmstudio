// Create's stage in a short window (alpha.12 rows 39, 43): a picture shrinks to 180 px, an audio take's player
// (sections, waveform, play row) keeps 300 px and the composer gives way instead.
import { describe, expect, it } from "vitest";
import { stageMin } from "@/components/create/create";

describe("stageMin", () => {
  it("300 px for an audio take, 180 for a picture", () => {
    expect(stageMin(true)).toBe("min-h-[300px]");
    expect(stageMin(false)).toBe("min-h-[180px]");
  });
});
