// Revoice's logic (lib/revoice.ts; plan 47, API 1.122): the menu row's reasons, the request built from the picks,
// Nothing to change, the clone tick, Give to ›, the steps from the run's phases and the sync line.
import { describe, expect, it } from "vitest";
import type { S } from "@/lib/api";
import {
  clipRevoiceOff,
  drawSpan,
  guessPicks,
  moveEdge,
  noClip,
  pickText,
  shotRevoiceOff,
  spanSeconds,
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
import { sampleBoard } from "@/lib/magic-fixture";
import { takesOf } from "@/lib/magic-standard";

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

describe("phase 2 (API 1.123)", () => {
  it("a Magic block's take from a revoice run is Revoiced (its revoice_of, or a revoice workflow)", () => {
    const { doc } = sampleBoard();
    const run = (run_id: string, more: object) =>
      ({
        block: "s1",
        run_id,
        status: "succeeded",
        takes: [run_id],
        current: true,
        ...more,
      }) as never;
    const t = takesOf(
      doc,
      [run("a", { revoice_of: "old" }), run("b", { workflow_id: "echo-revoice" }), run("c", {})],
      {},
    );
    expect([t.a.revoiced, t.b.revoiced, t.c.revoiced]).toEqual([true, true, undefined]);
  });

  it("a Magic shot's and a Timeline clip's greyed reasons, in order", () => {
    const on = { sound: true, off: false, detached: false };
    expect(shotRevoiceOff(on, ["echo-revoice"])).toBe("");
    expect(shotRevoiceOff(on, null)).toBe("");
    expect(shotRevoiceOff(on, ["ltx-video"])).toBe("No Revoice model: Models");
    expect(shotRevoiceOff({ ...on, sound: false }, ["revoice"])).toBe("No sound in this take");
    expect(shotRevoiceOff({ ...on, sound: false, detached: true }, [])).toBe(
      "Put sound back first",
    );
    expect(shotRevoiceOff({ ...on, off: true, detached: true }, [])).toBe("Turned off");
    expect(clipRevoiceOff({ sound: true, detached: false }, ["revoice"])).toBe("");
    expect(clipRevoiceOff({ sound: true, detached: true }, ["revoice"])).toBe(
      "Put sound back first",
    );
    expect(clipRevoiceOff({ sound: false, detached: false }, ["revoice"])).toBe(
      "No sound in this take",
    );
  });

  it("the guesses' voices as picks: a character's, one with no clip bad, none without a voice", () => {
    const g = (id: string, voice_id: string | null) => ({
      id,
      label: id,
      spans: [],
      seconds: 1,
      guess: { asset: `a${id}`, name: `N${id}`, voice_id },
    });
    const picks = guessPicks({ speakers: [g("S1", "v1"), g("S2", "v2"), g("S3", null)] }, [
      { id: "v1", name: "Tom's voice", voice: { clip: { take_id: "c", in: 0, out: 5 } } },
      { id: "v2", name: "Pip's voice", voice: {} },
    ]);
    expect(picks).toEqual({
      S1: { voice_id: "v1", name: "Tom's voice", character: true },
      S2: { voice_id: "v2", name: "Pip's voice", character: true, bad: noClip("Pip's voice") },
    });
    expect(pickText(picks.S1)).toEqual(["Tom's voice", "character"]);
    expect(
      runOff(
        { ...scan, speakers: [{ ...scan.speakers[0], label: "Pip" }] },
        { S1: picks.S2 },
        0,
        false,
      ),
    ).toBe("Pip needs a voice with a clip");
  });

  it("spans by hand: drawn (held to the take, joined with those it touches), an edge moved between its neighbours", () => {
    const sp = [
      { start: 1, end: 2 },
      { start: 3, end: 4 },
    ];
    expect(drawSpan(sp, 4.6, 4.2, 5)).toEqual([...sp, { start: 4.2, end: 4.6 }]);
    expect(drawSpan(sp, 1.5, 3.2, 5)).toEqual([{ start: 1, end: 4 }]);
    expect(drawSpan(sp, 4.5, 9, 5)).toEqual([...sp, { start: 4.5, end: 5 }]);
    // too short: nothing drawn
    expect(drawSpan(sp, 0.2, 0.25, 5)).toBe(sp);
    expect(moveEdge(sp, 0, "end", 3.5, 5)).toEqual([{ start: 1, end: 3 }, sp[1]]);
    expect(moveEdge(sp, 1, "start", 3.99, 5)).toEqual([sp[0], { start: 3.9, end: 4 }]);
    expect(moveEdge(sp, 0, "start", -1, 5)).toEqual([{ start: 0, end: 2 }, sp[1]]);
    expect(spanSeconds(sp)).toBe(2);
    // a speaker's own spans are sent; the others keep the scan's
    expect(
      revoiceRequest(scan, { S1: voice }, {}, 0, false, { S1: [{ start: 0.2, end: 1.5 }] })
        .speakers,
    ).toEqual([
      { id: "S1", target: { voice_id: "v1" }, spans: [{ start: 0.2, end: 1.5 }] },
      { id: "S2", target: { keep: true } },
    ]);
  });
});
