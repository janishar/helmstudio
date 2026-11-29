// Revoice's logic (lib/revoice.ts; plan 47, API 1.122): the menu row's reasons, the request built from the picks,
// Nothing to change, the clone tick, Give to ›, the steps from the run's phases and the sync line.
import { describe, expect, it } from "vitest";
import type { S } from "@/lib/api";
import {
  estimate,
  isRevoiced,
  levelText,
  phaseStates,
  reportOf,
  revoiceOff,
  revoiceRequest,
  runOff,
  syncLine,
  type VoicePick,
} from "@/lib/revoice";
import { audio, take, video } from "./components/helpers";

const scan: S<"SpeakerScan"> = {
  state: "ready",
  take_id: "t",
  separator: "htdemucs",
  max_speakers: 0,
  run_id: "r",
  duration_s: 5.2,
  speakers: [
    { id: "S1", label: "Speaker 1", spans: [{ start: 0, end: 1.7 }], seconds: 1.7 },
    { id: "S2", label: "Speaker 2", spans: [{ start: 2.3, end: 4.8 }], seconds: 2.5 },
  ],
  others: [{ start: 1.8, end: 2.3 }],
  overlaps: [],
  background_db: -62,
};
const voice: VoicePick = { voice_id: "v1", name: "Narrator" };
const part: VoicePick = { take_id: "t2", in: 0.4, out: 3.1, title: "Hello there" };

describe("the menu row", () => {
  it("is absent on an image, greyed with its reason, else on", () => {
    expect(revoiceOff(take(), ["revoice"])).toBeNull();
    expect(revoiceOff(audio(3, { sound: "music" }), ["revoice"])).toBeNull();
    expect(
      revoiceOff(
        video(5, 24, {
          video: { duration_s: 5, fps: 24, frames: 120, has_audio: false, poster_url: "/p.png" },
        }),
        ["revoice"],
      ),
    ).toBe("No sound in this take");
    expect(revoiceOff(video(5), ["ltx-video"])).toBe("No Revoice model: Models");
    expect(revoiceOff(audio(3), ["echo-revoice-audio"])).toBe("");
    expect(revoiceOff(video(5), null)).toBe(""); // not known yet: the scan says why
  });

  it("the Revoiced mark: a take made by a revoice workflow", () => {
    expect(isRevoiced(take({ made_with: { workflow_id: "echo-revoice" } as S<"MadeWith"> }))).toBe(
      true,
    );
    expect(isRevoiced(take())).toBe(false);
  });
});

describe("the request and Run", () => {
  it("every speaker with its target; an other sound given to a speaker that changes; the background; consent", () => {
    expect(revoiceRequest(scan, { S1: voice, S2: part }, { 0: "S2" }, -6, true)).toEqual({
      speakers: [
        { id: "S1", target: { voice_id: "v1" } },
        { id: "S2", target: { take_id: "t2", in: 0.4, out: 3.1 } },
      ],
      others: [{ start: 1.8, end: 2.3, to: "S2" }],
      background_db: -6,
      separator: "htdemucs",
      consent: true,
    });
    // Keep as is is the default; a sound given to a kept speaker is nothing to convert
    expect(revoiceRequest(scan, { S1: voice }, { 0: "S2" }, 0, false)).toMatchObject({
      speakers: [
        { id: "S1", target: { voice_id: "v1" } },
        { id: "S2", target: { keep: true } },
      ],
      others: [],
    });
  });

  it("is greyed: waiting, Nothing to change, Tick the voice right first", () => {
    expect(runOff(null, {}, 0, false)).toBe("Waiting for the speakers");
    expect(runOff({ ...scan, state: "scanning" }, {}, 0, false)).toBe("Waiting for the speakers");
    expect(runOff(scan, {}, 0, false)).toBe("Nothing to change");
    expect(runOff(scan, { S1: { keep: true } }, 0, false)).toBe("Nothing to change");
    expect(runOff(scan, {}, -6, false)).toBe(""); // the background alone is a change
    expect(runOff(scan, { S1: voice }, 0, false)).toBe("");
    expect(runOff(scan, { S2: part }, 0, false)).toBe("Tick the voice right first");
    expect(runOff(scan, { S2: part }, 0, true)).toBe("");
  });

  it("the estimate and the background level", () => {
    expect(estimate(4)).toBe("about 20 s");
    expect(levelText(-62)).toBe("−62 dB · almost none");
  });
});

describe("running and the result", () => {
  it("ticks the phases in order", () => {
    expect(phaseStates({ status: "queued", progress: null })).toEqual({
      separate: "run",
      convert: "wait",
      mix: "wait",
    });
    const at = (phase_id: string) =>
      phaseStates({ status: "running", progress: { node: "revoice", step: 4, of: 30, phase_id } });
    expect(at("convert")).toEqual({ separate: "done", convert: "run", mix: "wait" });
    expect(at("mix")).toEqual({ separate: "done", convert: "done", mix: "run" });
    expect(phaseStates({ status: "succeeded", progress: null })).toEqual({
      separate: "done",
      convert: "done",
      mix: "done",
    });
  });

  it("the sync line: the mean match, two decimals", () => {
    const rep = reportOf({
      resolved: {
        texts: {
          "revoice.report": JSON.stringify({
            notes: ["1 piece ran on CPU"],
            timing: "exact",
            speakers: [
              { speaker: "S1", match: 0.74 },
              { speaker: "S2", match: 0.68 },
            ],
          }),
        },
      } as S<"Resolved">,
    });
    expect(syncLine(rep)).toBe("Timing exact · voice match 0.71");
    expect(rep?.notes).toEqual(["1 piece ran on CPU"]);
    expect(
      syncLine(
        reportOf({ resolved: { texts: { "revoice.report": "not json" } } as S<"Resolved"> }),
      ),
    ).toBe("Timing exact");
  });
});
