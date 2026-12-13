// The Mixer (plan 64 phases 3 and 4, plan 68 phase 4): the document's readouts and scale, a drag's preview, the calls
// to studio, the engine's graph plan (buses, groups, sends, the 8-band EQ, effect lanes) and the live ↔ render
// mapping.
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import {
  addTakesOps,
  audible,
  chipValue,
  colourOf,
  dbText,
  editMix,
  renderMix,
  exportBody,
  splitStems,
  faderDb,
  faderTop,
  freshId,
  lengthOf,
  loopOps,
  loopRoom,
  magicSendOps,
  sendToMagic,
  mixZoom,
  NEW_BANDS,
  bandDb,
  busAudible,
  eqText,
  lanesOf,
  loops,
  rbj,
  rulerLabel,
  rulerStep,
  panText,
  preview,
  resetOp,
  DEFAULTS,
  sectionSpans,
  undoMix,
  snapTime,
  clockTenths,
  magnet,
  magnetSpan,
  snapTargets,
  regenEstimate,
  type Bus,
  clipVersions,
  type MixDoc,
  type Track,
} from "@/lib/mixer";
import {
  clipEnvelope,
  xfades,
  compressorFilter,
  dbToGain,
  delaySeconds,
  delayTaps,
  eqFilter,
  laneRamps,
  autoMakeupUndo,
  limiterParams,
  compressorParams,
  laneValueAt,
  limiterFilter,
  loudnessOffset,
  panFilter,
  panMatrix,
  planOf,
  reverbImpulse,
  shapeOf,
  bands,
  chorusAmp,
  chorusBase,
  chorusPhase,
  eqBands,
  motionOf,
} from "@/lib/mixer-engine";

const T = "11111111-1111-4111-8111-111111111111";
const track = (over: Partial<Track> = {}): Track => ({
  id: "t1",
  name: "Vocals",
  gain_db: -3,
  pan: 0,
  mute: false,
  solo: false,
  clips: [{ id: "c1", take_id: T, at: 2, in: 1, out: 11 }],
  ...over,
});
const hall: Bus = {
  id: "b1",
  kind: "fx",
  name: "Hall",
  gain_db: 0,
  mute: false,
  effect: { type: "reverb", room: "hall", size: 100, mix: 100 },
};
const doc = (tracks: Track[] = [track()], buses: Bus[] = [hall]): MixDoc => ({
  buses,
  sections: [
    { id: "s2", name: "Chorus", at: 8 },
    { id: "s1", name: "Intro", at: 0 },
  ],
  tracks,
  master: { gain_db: 0, lufs: -14, limiter: { on: true, ceiling_db: -1, release_ms: 50 } },
});

afterEach(() => vi.restoreAllMocks());

describe("readouts", () => {
  it("says levels and pan as the strip does", () => {
    expect(dbText(-3)).toBe("−3.0");
    expect(dbText(0)).toBe("0.0");
    expect(dbText(-12)).toBe("−12");
    expect(dbText(2, true)).toBe("+2.0");
    expect(dbText(-60)).toBe("−∞");
    expect(panText(0)).toBe("C");
    expect(panText(-12)).toBe("L12");
    expect(panText(18)).toBe("R18");
  });

  it("puts dB on the fader's scale and back", () => {
    expect(faderTop(0)).toBe(22);
    expect(faderTop(-12)).toBe(53);
    expect(faderTop(-60)).toBe(96);
    expect(faderTop(-100)).toBe(96);
    for (const db of [12, 4.5, 0, -3, -9.5, -18, -40])
      expect(faderDb(faderTop(db))).toBeCloseTo(db, 1);
  });

  it("colours a track by its own colour, its stem, else its place", () => {
    expect(colourOf({ colour: "rose", stem: "drums" }, 0)).toBe("rose");
    expect(colourOf({ stem: "drums" }, 0)).toBe("amber");
    expect(colourOf({}, 2)).toBe("sky");
  });

  it("gives each effect chip its short value", () => {
    const t = track({
      compressor: { on: true, threshold_db: -18, ratio: 3, makeup_db: 0 },
      delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
      limiter: { on: true, ceiling_db: -1, release_ms: 50 },
    });
    expect(["compressor", "delay", "limiter", "eq"].map((f) => chipValue(t, f as never))).toEqual([
      "3:1",
      "1/8",
      "−1",
      "",
    ]);
    // the EQ in words: its bands that change the sound
    const bands = NEW_BANDS.map((b, i) => (i === 4 ? { ...b, db: -3, on: true } : b));
    expect(eqText({ on: true, bands })).toBe("1 band");
    expect(eqText({ on: true, bands: NEW_BANDS })).toBe("Flat");
  });

  it("knows the length, the sections' spans and who plays", () => {
    const d = doc([track(), track({ id: "t2", solo: true, clips: [] })]);
    expect(lengthOf(d)).toBe(12);
    expect(sectionSpans(d, 12).map((s) => [s.s.name, s.from, s.to])).toEqual([
      ["Intro", 0, 8],
      ["Chorus", 8, 12],
    ]);
    expect(audible(d, d.tracks[0])).toBe(false);
    expect(audible(d, d.tracks[1])).toBe(true);
  });

  it("zooms from fit to a second in view, the ruler finer when zoomed", () => {
    expect(mixZoom(1000, 30)).toEqual([1000 / 30, 1000]);
    expect(mixZoom(1000, 4)).toEqual([100, 1000]); // at least 10 s
    expect(mixZoom(1000, 600)[1]).toBeCloseTo(50000 / 600); // lanes at most 50 000 px
    expect(rulerStep(33)).toBe(5);
    expect(rulerStep(1000)).toBe(0.1);
    expect(rulerLabel(65, 5)).toBe("1:05");
    expect(rulerLabel(0.1 * 15, 0.1)).toBe("0:01.5");
    expect(rulerLabel(59.95, 0.1)).toBe("1:00.0");
  });

  it("plays no off track, and an off track's solo is no solo", () => {
    const d = doc([track({ solo: true, off: true }), track({ id: "t2" })]);
    expect(audible(d, d.tracks[0])).toBe(false);
    expect(audible(d, d.tracks[1])).toBe(true);
  });
});

describe("doc model", () => {
  it("makes fresh ids and a track per added take", () => {
    const d = doc();
    expect(freshId(d, "t")).toBe("t2");
    expect(freshId(d, "c")).toBe("c2");
    expect(addTakesOps(d, [{ id: T, title: "Rain", seconds: 12.34567 }])).toEqual([
      { op: "track_add", track: { id: "t2", name: "Rain" } },
      { op: "clip_add", track: "t2", clip: { id: "c2", take_id: T, at: 0, out: 12.346 } },
    ]);
  });

  it("loops a clip back to back up to the next clip or the mix's end", () => {
    // c1 plays 2-12 (10 s); the next clip on its track at 42; another track ends at 35
    const d = doc([
      track({
        clips: [
          { id: "c1", take_id: T, at: 2, in: 1, out: 11 },
          { id: "c9", take_id: T, at: 42, in: 0, out: 1 },
        ],
      }),
      track({ id: "t2", clips: [{ id: "c3", take_id: T, at: 0, in: 0, out: 35 }] }),
    ]);
    expect(loopRoom(d, "c1")).toBe(4); // 2-12 and three more to 42
    expect(loopRoom(d, "c1", 35)).toBe(3); // To end: whole repeats only
    expect(loopRoom(d, "c9", lengthOf(d))).toBe(1); // ends the mix: no room
    expect(loopOps(d, "c1", 3)).toEqual([
      { op: "clip_duplicate", id: "c1", new_id: "c2" },
      { op: "clip_duplicate", id: "c2", new_id: "c4" },
    ]);
  });

  it("lays a drag's value ops over the mix as studio will answer them", () => {
    const d = doc([
      track({ delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false } }),
    ]);
    const p = preview(d, [
      { op: "track", id: "t1", set: { gain_db: -6 } },
      { op: "eq", track: "t1", band: 3, band_set: { db: 4 } },
      { op: "send", from: "t1", bus: "b1", set: { pre: true } },
      { op: "bus", id: "b1", set: { gain_db: -4, effect: { type: "chorus" } } },
      { op: "eq", track: "master", band: 5, band_set: { on: true, db: -2 } },
      { op: "delay", track: "t1", set: { time_ms: 300 } },
      { op: "master", set: { limiter: { ceiling_db: -2 }, lufs: null } },
      { op: "automation", track: "t1", lane: "pan", points: [{ t: 1, v: 20 }] },
      { op: "mix", set: { bpm: 90 } },
    ]);
    const t = p.tracks[0];
    expect(t.gain_db).toBe(-6);
    expect(t.eq).toEqual({
      on: true,
      bands: NEW_BANDS.map((b, i) => (i === 2 ? { ...b, db: 4 } : b)),
    });
    expect(t.sends).toEqual({ b1: { on: true, send_db: -18, pre: true } });
    // another effect starts from its defaults
    expect(p.buses[0]).toMatchObject({
      gain_db: -4,
      effect: { type: "chorus", rate_hz: 0.8, depth: 40 },
    });
    expect(p.master.eq!.bands[4]).toEqual({ type: "bell", hz: 250, db: -2, q: 1, on: true });
    expect(t.delay).toEqual({ on: true, time_ms: 300, feedback: 35, mix: 20, ping_pong: false });
    expect(p.master).toMatchObject({
      gain_db: 0,
      lufs: null,
      limiter: { on: true, ceiling_db: -2, release_ms: 50 },
    });
    expect(t.automation).toEqual({ pan: [{ t: 1, v: 20 }] });
    expect(p.bpm).toBe(90);
    expect(d.tracks[0].gain_db).toBe(-3); // the mix itself is untouched
    expect(preview(p, [{ op: "eq", track: "t1", set: null }]).tracks[0].eq).toBeUndefined();
  });

  it("resets an effect to its defaults in one op, its switch kept; none when off or already there", () => {
    const d = doc([
      track({ delay: { on: false, time_ms: 300, feedback: 35, mix: 20, ping_pong: false } }),
    ]);
    const op = resetOp(d.tracks[0], "delay", "t1")!;
    expect(op).toEqual({
      op: "delay",
      track: "t1",
      set: { on: false, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
    });
    const back = preview(d, [op]).tracks[0];
    expect(back.delay).toEqual({ on: false, note: "1/8", feedback: 35, mix: 20, ping_pong: false });
    expect(resetOp(back, "delay", "t1")).toBeNull();
    expect(resetOp(track(), "eq", "t1")).toBeNull();
    expect(resetOp({ eq: DEFAULTS.eq }, "eq", "t1")).toBeNull();
    const eq = { on: false, bands: NEW_BANDS.map((b, i) => (i === 1 ? { ...b, db: 3 } : b)) };
    // an EQ resets its bands (a group's, an FX bus's or the master's: its owner), its switch kept
    expect(resetOp({ eq }, "eq", "master")).toEqual({ op: "eq", track: "master", reset: true });
    expect(
      preview(doc(), [
        { op: "eq", track: "t1", set: { on: false } },
        { op: "eq", track: "t1", reset: true },
      ]).tracks[0].eq,
    ).toEqual({ on: false, bands: NEW_BANDS });
  });
});

describe("calls to studio", () => {
  const ok = (data: unknown) => ({ data, response: { ok: true, status: 200 } as Response });

  it("sends ops on the mix's revision, from the web", async () => {
    const post = vi.spyOn(api, "POST").mockResolvedValue(ok({ revision: 4 }) as never);
    await editMix({ id: "m1", revision: 3 }, [{ op: "track", id: "t1", set: { mute: true } }]);
    expect(post).toHaveBeenCalledWith("/v1/studio/mixer/mixes/{mix_id}/edits", {
      params: { path: { mix_id: "m1" } },
      headers: { "X-Helm-Client": "web" },
      body: {
        base_revision: 3,
        ops: [{ op: "track", id: "t1", set: { mute: true } }],
        dry_run: false,
      },
    });
  });

  it("undoes and redoes on the revision it has", async () => {
    const post = vi.spyOn(api, "POST").mockResolvedValue(ok({}) as never);
    await undoMix({ id: "m1", revision: 5 });
    await undoMix({ id: "m1", revision: 5 }, true);
    expect(post.mock.calls.map((c) => c[0])).toEqual([
      "/v1/studio/mixer/mixes/{mix_id}/undo",
      "/v1/studio/mixer/mixes/{mix_id}/redo",
    ]);
    expect(post.mock.calls[0][1]).toMatchObject({ body: { revision: 5 } });
  });

  it("renders at the mix's revision and waits for the job; a failed one throws its detail", async () => {
    const post = vi
      .spyOn(api, "POST")
      .mockResolvedValue(ok({ id: "j1", status: "queued" }) as never);
    const get = vi
      .spyOn(api, "GET")
      .mockResolvedValueOnce(
        ok({ id: "j1", status: "running", progress: { frames: 3, total: 4 } }) as never,
      )
      .mockResolvedValueOnce(ok({ id: "j1", status: "succeeded", take_id: "t9" }) as never);
    const steps: number[] = [];
    const job = await renderMix(
      { id: "m1", revision: 4 },
      { mode: "master", lufs: -14 },
      () => Promise.resolve(),
      (f) => steps.push(f),
    );
    expect(job.take_id).toBe("t9");
    expect(steps.at(-1)).toBe(0.75); // MX6b: the job's progress
    expect(post.mock.calls[0][1]).toMatchObject({
      body: { mode: "master", lufs: -14, revision: 4 },
    });
    expect(get).toHaveBeenCalledTimes(2);
    get.mockResolvedValueOnce(
      ok({ id: "j1", status: "failed", failure: { detail: "ffmpeg broke" } }) as never,
    );
    await expect(
      renderMix({ id: "m1", revision: 4 }, { mode: "mix" }, () => Promise.resolve()),
    ).rejects.toThrow("ffmpeg broke");
  });

  it("Export's body: a master or mix take titled as the file saved; stems unnamed (alpha.15 row 8)", () => {
    const off = { reference: null, limiter: null } as never;
    const on = { reference: { take_id: "t1", strength: 70, match: true }, limiter: null } as never;
    expect(exportBody({ kind: "mix", lufs: -14, name: " Hill " }, off)).toEqual({
      mode: "master",
      lufs: -14,
      name: "Hill",
    });
    expect(exportBody({ kind: "mix", lufs: null, name: "Hill" }, off)).toEqual({
      mode: "mix",
      name: "Hill",
    });
    expect(exportBody({ kind: "mix", lufs: null, name: "" }, on)).toEqual({
      mode: "master",
      lufs: null,
      name: undefined,
    });
    expect(exportBody({ kind: "stems", lufs: null, name: "Hill" }, on)).toEqual({ mode: "stems" });
  });

  it("splits a take and answers its stems in order with their parts", async () => {
    vi.spyOn(api, "POST").mockResolvedValue(ok({ id: "r1", status: "queued" }) as never);
    vi.spyOn(api, "GET").mockResolvedValue(
      ok({
        id: "r1",
        status: "succeeded",
        outputs: [
          { take_id: "a", audio: { stem: "vocals", duration_s: 2 } },
          { take_id: "b", audio: { stem: "drums", duration_s: 2 } },
        ],
      }) as never,
    );
    expect(await splitStems("s1", "htdemucs", undefined, () => Promise.resolve())).toEqual([
      { id: "a", stem: "vocals", title: "Vocals", seconds: 2 },
      { id: "b", stem: "drums", title: "Drums", seconds: 2 },
    ]);
  });

  it("Send to Magic: a mix on a free music lane from 0:00, stems a new lane each", () => {
    const board = {
      target: { fps: 24 },
      lanes: [
        { id: "l1", name: "Music", role: "music" },
        { id: "l0", name: "Off", role: "music", off: true },
        { id: "l2", name: "Score", role: "music" },
      ],
      blocks: [{ id: "b1", lane: "l1", at: 48 }],
    } as never;
    const mix = magicSendOps(board, [{ take: "t", name: "Hill", seconds: 10 }], false, "Hill");
    expect(mix).toEqual([
      expect.objectContaining({
        op: "add",
        block: expect.objectContaining({ id: "b2", lane: "l2", at: 0, length: 240, kind: "music" }),
      }),
    ]);
    const short = magicSendOps(board, [{ take: "t", name: "Hill", seconds: 1 }], false, "Hill");
    expect(short[0]).toMatchObject({ block: { lane: "l1", length: 24 } });
    const stems = magicSendOps(
      board,
      [
        { take: "a", name: "Vocals", seconds: 2 },
        { take: "b", name: "Drums", seconds: 2 },
      ],
      true,
      "Hill",
    );
    expect(
      (stems as { op: string; lane?: { name: string }; block?: { name: string } }[]).map((o) => [
        o.op,
        (o.lane ?? o.block)?.name,
      ]),
    ).toEqual([
      ["lane_add", "Vocals"],
      ["add", "Vocals"],
      ["lane_add", "Drums"],
      ["add", "Drums"],
    ]);
    expect(stems[3]).toMatchObject({ block: { lane: "l4", takes: ["b"], pinned: "b" } });
  });

  it("Send to Magic renders takes, makes a board named as the mix and edits it once", async () => {
    const post = vi.spyOn(api, "POST").mockImplementation(((url: string) =>
      Promise.resolve(
        url.endsWith("/render")
          ? ok({ id: "j1", status: "succeeded", take_ids: ["a", "b"] })
          : url.endsWith("/edits")
            ? ok({ board: { id: "B", name: "Hill" } })
            : ok({
                id: "B",
                name: "Hill",
                revision: 1,
                doc: { target: { fps: 24 }, lanes: [], blocks: [] },
              }),
      )) as never);
    vi.spyOn(api, "GET").mockImplementation(((
      _: string,
      o: { params: { path: { take_id: string } } },
    ) =>
      Promise.resolve(
        ok({
          title: o.params.path.take_id === "a" ? "Hill · Keys" : "Hill · Bass",
          audio: { duration_s: 3 },
        }),
      )) as never);
    const m = {
      id: "m1",
      revision: 2,
      name: "Hill",
      doc: doc([track({ name: "Keys" }), track({ id: "t2", name: "Muted", mute: true })]),
    } as never;
    const b = await sendToMagic(m, { board: null, stems: true }, () => Promise.resolve());
    expect(b.id).toBe("B");
    expect(post.mock.calls.map((c) => c[0])).toEqual([
      "/v1/studio/mixer/mixes/{mix_id}/render",
      "/v1/studio/magic/boards",
      "/v1/studio/magic/boards/{board_id}/edits",
    ]);
    expect(post.mock.calls[0][1]).toMatchObject({ body: { mode: "takes", revision: 2 } });
    expect(post.mock.calls[1][1]).toMatchObject({ body: { name: "Hill" } });
    const ops = (post.mock.calls[2][1] as { body: { ops: { lane?: { name: string } }[] } }).body
      .ops;
    expect(ops[0].lane?.name).toBe("Keys");
    expect(ops[2].lane?.name).toBe("Bass");
  });
});

describe("engine graph", () => {
  const eq3 = { on: true, bands: NEW_BANDS.map((b, i) => (i === 0 ? { ...b, db: 2 } : b)) };
  it("builds each strip's inserts in order, bypassed ones left out, its sends and the master", () => {
    const d = doc([
      track({
        pan: -50,
        eq: eq3,
        compressor: { on: false, threshold_db: -18, ratio: 3, makeup_db: 0 },
        delay: { on: true, note: "1/4", feedback: 50, mix: 25, ping_pong: true },
        limiter: { on: true, ceiling_db: -1, release_ms: 50 },
        sends: {
          b1: { on: true, send_db: -20, pre: false },
          b9: { on: true, send_db: 0, pre: false },
        },
      }),
      track({ id: "t2", mute: true }),
    ]);
    d.bpm = 120;
    const p = planOf(d);
    expect(p.tracks[0].chain.map((f) => f.kind)).toEqual(["eq", "delay", "limiter"]);
    expect(p.tracks[0].chain[1]).toEqual({
      kind: "delay",
      seconds: 0.5,
      feedback: 0.5,
      mix: 0.25,
      pingPong: true,
    });
    expect(p.tracks[0].pan).toBe(-0.5);
    // a send to a bus that is gone is left out
    expect(p.tracks[0].sends).toEqual([{ bus: "b1", gain: expect.closeTo(0.1, 3), pre: false }]);
    expect(p.tracks[1].on).toBe(false);
    expect(p.fx[0]).toMatchObject({
      id: "b1",
      on: true,
      effect: { kind: "reverb", room: "hall", size: 100, mix: 1, sizes: null },
    });
    expect(p.master).toMatchObject({ gain: 1, lufs: -14, reference: null, eq: null });
    expect(p.end).toBe(12);
  });

  it("plays a soloed track that is muted as no solo (studio's Audible)", () => {
    const d = doc([track(), track({ id: "t2", solo: true, mute: true, clips: [] })]);
    expect(planOf(d).tracks[0].on).toBe(true);
  });

  it("routes tracks into groups and groups into groups; a muted group silences what is under it", () => {
    const g = (id: string, out?: string, over: Partial<Bus> = {}): Bus => ({
      id,
      kind: "group",
      name: id,
      gain_db: 0,
      mute: false,
      ...(out && { out }),
      ...over,
    });
    const d = doc(
      [track({ out: "b2" }), track({ id: "t2", out: "b4" })],
      [hall, g("b2", "b3"), g("b3"), g("b4")],
    );
    const p = planOf(d);
    expect(p.tracks.map((t) => t.out)).toEqual(["b2", "b4"]);
    expect(p.groups.map((x) => [x.id, x.out])).toEqual([
      ["b2", "b3"],
      ["b3", null],
      ["b4", null],
    ]);
    // b3 into b2 would loop (b2 feeds b3); b3 into b4 not
    expect(loops(d, d.buses[1], d.buses[2])).toBe(true);
    expect(loops(d, d.buses[3], d.buses[2])).toBe(false);
    const muted = doc(d.tracks, [hall, g("b2", "b3"), g("b3", undefined, { mute: true }), g("b4")]);
    expect(audible(muted, muted.tracks[0])).toBe(false);
    expect(busAudible(muted, muted.buses[1])).toBe(false);
    expect(planOf(muted).tracks.map((t) => t.on)).toEqual([false, true]);
    // a soloed group solos what is under it; FX returns stay (solo-safe)
    const solo = doc(d.tracks, [hall, g("b2", "b3"), g("b3", undefined, { solo: true }), g("b4")]);
    expect(planOf(solo).tracks.map((t) => t.on)).toEqual([true, false]);
    expect(planOf(solo).fx[0].on).toBe(true);
    // a solo under a muted group silences nothing else
    const both = doc(
      [track({ out: "b2", solo: true }), track({ id: "t2", out: "b4" })],
      muted.buses,
    );
    expect(planOf(both).tracks.map((t) => t.on)).toEqual([false, true]);
  });

  it("plans each FX effect as built: a Size lane two impulses, a Time lane a line a time, a Feedback lane taps", () => {
    const bus = (effect: Bus["effect"], automation?: Bus["automation"]): Bus => ({
      ...hall,
      effect,
      automation,
    });
    const fx = (b: Bus) => planOf(doc([track()], [b])).fx[0].effect;
    expect(
      fx(
        bus(hall.effect, {
          "fx:size": [
            { t: 0, v: 80 },
            { t: 4, v: 160 },
          ],
        }),
      ),
    ).toMatchObject({
      sizes: [80, 160],
    });
    const echo = { type: "delay" as const, note: "1/4" as const, feedback: 35, ping_pong: false };
    expect(fx(bus(echo))).toMatchObject({ kind: "delay", seconds: 0.5, times: null, taps: 0 });
    expect(
      fx(
        bus(echo, {
          "fx:time": [
            { t: 0, v: 250 },
            { t: 2, v: 500 },
            { t: 4, v: 250 },
          ],
          "fx:feedback": [{ t: 0, v: 50 }],
        }),
      ),
    ).toMatchObject({ times: [0.25, 0.5], taps: 10 });
    expect(fx(bus({ type: "chorus", rate_hz: 1.5, depth: 60 }))).toEqual({
      kind: "chorus",
      rate: 1.5,
      depth: 60,
    });
  });

  it("builds again only when the shape changes, not a value", () => {
    const d = doc();
    const a = shapeOf(planOf(d));
    expect(
      shapeOf(planOf(preview(d, [{ op: "track", id: "t1", set: { gain_db: -9, pan: 30 } }]))),
    ).toBe(a);
    // a send added, an EQ band turned on: built again; a send's level, a band's gain: not
    const sent = preview(d, [{ op: "send", from: "t1", bus: "b1", set: { send_db: -10 } }]);
    expect(shapeOf(planOf(sent))).not.toBe(a);
    expect(
      shapeOf(planOf(preview(sent, [{ op: "send", from: "t1", bus: "b1", set: { send_db: -3 } }]))),
    ).toBe(shapeOf(planOf(sent)));
    const eqd = preview(d, [{ op: "eq", track: "t1", set: { on: true } }]);
    expect(
      shapeOf(planOf(preview(eqd, [{ op: "eq", track: "t1", band: 2, band_set: { db: 5 } }]))),
    ).toBe(shapeOf(planOf(eqd)));
    expect(
      shapeOf(planOf(preview(eqd, [{ op: "eq", track: "t1", band: 5, band_set: { on: true } }]))),
    ).not.toBe(shapeOf(planOf(eqd)));
    // a bus's lanes restart the motion, not the graph
    const laned = preview(d, [
      { op: "automation", track: "b1", lane: "fx:mix", points: [{ t: 1, v: 50 }] },
    ]);
    expect(shapeOf(planOf(laned))).toBe(a);
    expect(motionOf(planOf(laned))).not.toBe(motionOf(planOf(d)));
  });

  it("lists each strip's lanes: a track's sends, a group's, an FX bus's effect params", () => {
    const d = doc(
      [track()],
      [hall, { id: "b2", kind: "group", name: "Drums", gain_db: 0, mute: false }],
    );
    expect(lanesOf(d, "t1").map(([l]) => l)).toEqual(["volume", "pan", "delay", "send:b1"]);
    expect(lanesOf(d, "b2").map(([l]) => l)).toEqual(["volume", "pan", "send:b1"]);
    expect(lanesOf(d, "b1")).toEqual([
      ["volume", "Volume"],
      ["fx:size", "Size"],
      ["fx:mix", "Mix"],
    ]);
  });
});

describe("the 8-band EQ (the render's biquads)", () => {
  it("is RBJ: a bell's gain at its frequency, a shelf's plateau, a cut's −3 dB at Q 0.707, a notch's null", () => {
    expect(bandDb({ type: "bell", hz: 1000, db: 6, q: 1, on: true }, 1000)).toBeCloseTo(6, 3);
    expect(bandDb({ type: "low_shelf", hz: 200, db: -6, q: 0.707, on: true }, 20)).toBeCloseTo(
      -6,
      1,
    );
    expect(bandDb({ type: "high_shelf", hz: 2000, db: 4, q: 0.707, on: true }, 18000)).toBeCloseTo(
      4,
      0,
    );
    expect(bandDb({ type: "low_cut", hz: 100, db: 0, q: 0.707, on: true }, 100)).toBeCloseTo(
      -3.01,
      1,
    );
    expect(bandDb({ type: "high_cut", hz: 5000, db: 0, q: 0.707, on: true }, 50)).toBeCloseTo(0, 2);
    expect(bandDb({ type: "notch", hz: 6000, db: 0, q: 4, on: true }, 6000)).toBeLessThan(-60);
    // a shelf at Q 0.707 is ffmpeg's slope 1 (Q 1/√2), as the 3-band EQ before API 1.158
    const s = rbj({ type: "low_shelf", hz: 120, db: -2, q: 0.707, on: true }, 48000);
    const q = rbj({ type: "low_shelf", hz: 120, db: -2, q: Math.SQRT1_2, on: true }, 48000);
    expect(s).toEqual(q);
  });

  it("builds bells, cuts and notches as BiquadFilterNodes (a cut's Q in dB), shelves as IIR", () => {
    const e = {
      on: true,
      bands: NEW_BANDS.map((b) => ({ ...b, on: true })),
    };
    const bs = eqBands(e);
    expect(bs.map((b) => b.type)).toEqual([
      "iir",
      "peaking",
      "iir",
      "highpass",
      "peaking",
      "peaking",
      "notch",
      "lowpass",
    ]);
    expect(bs[3]).toEqual({
      type: "highpass",
      hz: 30,
      db: 0,
      q: expect.closeTo(20 * Math.log10(0.707), 6),
    });
    expect(eqBands({ on: true, bands: NEW_BANDS })).toHaveLength(3); // off bands left out
  });

  it("a 48 dB/oct cut is four 12 dB biquads in series: three Butterworth, its Q on the last (live and render)", () => {
    const cut = { type: "low_cut" as const, hz: 100, db: 0, q: 2, on: true, slope: 48 as const };
    const bw = { ...cut, q: 0.707, slope: undefined };
    for (const hz of [25, 50, 100, 200, 1000])
      expect(bandDb(cut, hz)).toBeCloseTo(
        3 * bandDb(bw, hz) + bandDb({ ...cut, slope: undefined }, hz),
        9,
      );
    // 48 dB an octave well below the corner
    const flat = { ...cut, q: 0.707 };
    expect(bandDb(flat, 100)).toBeCloseTo(-12.04, 1);
    expect(bandDb(flat, 12.5) - bandDb(flat, 25)).toBeCloseTo(-48, 0);
    expect(bandDb({ ...cut, type: "high_cut", hz: 5000, q: 0.707 }, 10000)).toBeLessThan(-40);
    // a bell ignores a slope it kept from being a cut
    expect(bandDb({ ...cut, type: "bell", db: 3 }, 100)).toBeCloseTo(3, 3);
    const bs = eqBands({ on: true, bands: [cut, { ...cut, type: "high_cut", slope: undefined }] });
    expect(bs.map((b) => b.type)).toEqual([
      "highpass",
      "highpass",
      "highpass",
      "highpass",
      "lowpass",
    ]);
    expect(bs.map((b) => b.type !== "iir" && +b.q.toFixed(3))).toEqual([
      -3.012, -3.012, -3.012, 6.021, 6.021,
    ]);
    expect(eqFilter({ on: true, bands: [{ ...cut, type: "high_cut", hz: 14000 }] })).toBe(
      "lowpass=f=14000:p=2:t=q:w=0.707,lowpass=f=14000:p=2:t=q:w=0.707,lowpass=f=14000:p=2:t=q:w=0.707,lowpass=f=14000:p=2:t=q:w=2",
    );
  });
});

describe("mapping (the render's twin)", () => {
  it("turns dB into amplitude, −60 into silence", () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(-60)).toBe(0);
  });

  it("pans like the StereoPannerNode, as an ffmpeg pan matrix", () => {
    expect(panMatrix(0)).toEqual({ ll: 1, rl: expect.closeTo(0, 6), lr: 0, rr: 1 });
    const l = panMatrix(-100);
    expect([l.ll, l.rl, l.lr, l.rr].map((x) => +x.toFixed(6))).toEqual([1, 1, 0, 0]);
    expect(panFilter(100)).toBe("pan=stereo|c0=0*c0+0*c1|c1=1*c0+1*c1");
  });

  it("writes the effects' ffmpeg filters", () => {
    // a migrated 3-band EQ: the old filters exactly; a 0 dB bell none; cuts and notch
    const bands = NEW_BANDS.map((b, i) =>
      i === 0 ? { ...b, db: -2 } : i === 1 ? { ...b, db: 1 } : i === 2 ? { ...b, db: 4 } : b,
    );
    expect(eqFilter({ on: true, bands })).toBe(
      "lowshelf=f=120:t=s:w=1:g=-2,equalizer=f=1200:t=q:w=1:g=1,highshelf=f=8000:t=s:w=1:g=4",
    );
    expect(
      eqFilter({
        on: true,
        bands: NEW_BANDS.map((b, i) => (i === 4 ? b : { ...b, on: i > 2, q: i === 3 ? 2 : b.q })),
      }),
    ).toBe("highpass=f=30:p=2:t=q:w=2,bandreject=f=6000:t=q:w=4,lowpass=f=18000:p=2:t=q:w=0.707");
    expect(compressorFilter({ on: true, threshold_db: -20, ratio: 4, makeup_db: 6 })).toBe(
      "acompressor=threshold=0.1:ratio=4:attack=3:release=250:makeup=1.995262:knee=8:link=maximum:detection=peak",
    );
    expect(limiterFilter({ ceiling_db: -1, release_ms: 50 })).toBe(
      "alimiter=limit=0.891251:attack=5:release=50:level=false:latency=true",
    );
  });

  it("times a delay by note and tempo, and its echoes down to −60 dB", () => {
    const d = { on: true, note: "1/8." as const, feedback: 50, mix: 20, ping_pong: true };
    expect(delaySeconds(d, 100)).toBeCloseTo(0.45, 6);
    expect(delaySeconds({ ...d, note: undefined, time_ms: 250 })).toBe(0.25);
    const taps = delayTaps(d, 120);
    expect(taps.slice(0, 3)).toEqual([
      { at: 0.375, gain: 1, side: "left" },
      { at: 0.75, gain: 0.5, side: "right" },
      { at: 1.125, gain: 0.25, side: "left" },
    ]);
    expect(taps.at(-1)!.gain).toBeGreaterThanOrEqual(0.001);
    expect(taps).toHaveLength(10);
    // none past aecho's 90 s
    const slow = delayTaps({ ...d, note: "1/4", feedback: 90 }, 20);
    expect(slow.at(-1)!.at).toBeLessThanOrEqual(90);
  });

  it("takes Web Audio's own make-up gain back out", () => {
    // the limiter at −12 dB: 0 dBFS comes out at −11.4 dB, so Web Audio adds 0.6 × 11.4 dB
    expect(20 * Math.log10(limiterParams({ ceiling_db: -12, release_ms: 50 }).undo)).toBeCloseTo(
      -6.84,
      2,
    );
    expect(autoMakeupUndo(0, 20, 0)).toBeCloseTo(1, 6);
    // the compressor's knee centred on its threshold, as the render's
    const c = compressorParams({ on: true, threshold_db: -18, ratio: 3, makeup_db: 0 });
    expect(c.threshold).toBeCloseTo(-27.03, 2);
    expect(20 * Math.log10(c.makeup)).toBeLessThan(-6);
  });

  it("runs the chorus as vibrato does: 20 ms + 5 ms less depth × the LFO, its phase from the mix's start", () => {
    // depth 0: a still 25 ms; depth 100: 25 ms − 119.5 samples (at 48 kHz) ± 119.5 samples
    expect(chorusBase(0)).toBeCloseTo(0.025, 9);
    expect(chorusAmp(0)).toBe(0);
    expect(chorusBase(100) - chorusAmp(100)).toBeCloseTo(0.02 + 1 / 48000, 9);
    expect(chorusBase(100) + chorusAmp(100)).toBeCloseTo(0.025, 9);
    // the LFO's phase: rate × time, a Rate lane's steps summed (carried across them, as the render's cuts)
    expect(chorusPhase(0.5, undefined, 3)).toBeCloseTo(3 * Math.PI, 9);
    const lane = [
      { t: 0, v: 1 },
      { t: 2, v: 2 },
    ];
    expect(chorusPhase(9, lane, 1)).toBeCloseTo(2 * Math.PI, 9);
    expect(chorusPhase(9, lane, 3)).toBeCloseTo(2 * Math.PI * (2 + 2), 9);
  });

  it("follows a stepped lane (Time, Rate) as steps, a Mix lane as ramps", () => {
    const pts = [
      { t: 1, v: 250 },
      { t: 3, v: 500 },
    ];
    expect(laneValueAt(pts, 2, true)).toBe(250);
    expect(laneValueAt(pts, 3, true)).toBe(500);
    expect(laneRamps(pts, "fx:time", 0, 5)).toEqual([
      [0, 250],
      [1, 250],
      [3, 500],
      [5, 500],
    ]);
    expect(laneRamps([{ t: 0, v: 50 }], "fx:mix", 0, 1)).toEqual([
      [0, 0.5],
      [1, 0.5],
    ]);
  });

  it("makes the same reverb impulse every time, energy 1 per channel; Size scales its decay", () => {
    expect(reverbImpulse("hall", 8000, 50)[0].length).toBe(Math.round((0.02 + 1.25) * 8000));
    const [l, r] = reverbImpulse("room", 8000);
    expect(l.length).toBe(Math.round(0.805 * 8000));
    expect(Array.from(l.slice(0, 40)).every((x) => x === 0)).toBe(true); // the pre-delay
    expect(l.reduce((a, x) => a + x * x, 0)).toBeCloseTo(1, 4);
    expect(l).not.toEqual(r);
    expect(reverbImpulse("room", 8000)[0]).toEqual(l);
  });

  it("follows a lane between its points and maps it", () => {
    const pts = [
      { t: 1, v: -6 },
      { t: 3, v: 0 },
    ];
    expect(laneValueAt(pts, 0)).toBe(-6);
    expect(laneValueAt(pts, 2)).toBe(-3);
    expect(laneValueAt(pts, 9)).toBe(0);
    const c = laneRamps(pts, "volume", 0, 5, 2);
    expect(c.map(([t, v]) => [t, +v.toFixed(3)])).toEqual([
      [0, 0.501],
      [0.5, 0.501],
      [1, 0.501],
      [2, 0.708],
      [3, 1],
      [4, 1],
      [5, 1],
    ]);
    // pan: one corner per point, linear in its own units
    expect(
      laneRamps(
        pts.map((p) => ({ ...p, v: p.v * 10 })),
        "pan",
        2,
        5,
      ),
    ).toEqual([
      [0, -0.3],
      [1, 0],
      [5, 0],
    ]);
    expect(laneRamps([{ t: 0, v: -100 }], "pan", 0, 1)).toEqual([
      [0, -1],
      [1, -1],
    ]);
  });

  it("shapes a clip's fades from where play starts", () => {
    const c = { id: "c", take_id: T, at: 2, in: 0, out: 10, fade_in: 2, fade_out: 4 };
    expect(clipEnvelope(c, 0)).toEqual([
      [2, 0],
      [4, 1],
      [8, 1],
      [12, 0],
    ]);
    expect(clipEnvelope(c, 3)).toEqual([
      [0, 0.5],
      [1, 1],
      [5, 1],
      [9, 0],
    ]);
  });

  it("crossfades equal power, centred on the cut, over the clip's own fades (API 1.155)", () => {
    const a = { id: "a", take_id: T, at: 0, in: 0, out: 4, fade_out: 1, crossfade: 0.4 };
    const b = { id: "b", take_id: T, at: 4, in: 4, out: 8, fade_in: 1 };
    const far = { id: "f", take_id: T, at: 9, in: 0, out: 1 };
    expect(xfades([a, b, far], 0)).toEqual([0, 0.4]);
    expect(xfades([a, b, far], 1)).toEqual([0.4, 0]);
    expect(xfades([b, far], 0)).toEqual([0, 0]); // nothing starts at its end
    const out = clipEnvelope(a, 0, 0, 0.4);
    expect(out[0]).toEqual([0, 1]);
    expect(out.at(-1)).toEqual([4.2, expect.closeTo(0, 9)]); // half of it past the cut
    expect(out.find(([t]) => Math.abs(t - 4) < 1e-9)?.[1]).toBeCloseTo(Math.SQRT1_2); // its own fade out does not play
    const inn = clipEnvelope(b, 0, 0.4, 0);
    expect(inn[0]).toEqual([3.8, 0]);
    expect(inn.find(([t]) => Math.abs(t - 4) < 1e-9)?.[1]).toBeCloseTo(Math.SQRT1_2);
    expect(inn.at(-1)).toEqual([8, 1]);
  });

  it("brings the measured loudness to the target, within ±24 dB", () => {
    expect(loudnessOffset(-14, -20)).toBe(6);
    expect(loudnessOffset(-14, -60)).toBe(24);
    expect(loudnessOffset(null, -20)).toBe(0);
    expect(loudnessOffset(-14, null)).toBe(0);
  });
});

describe("bands (strip and master spectrum)", () => {
  it("skips the DC bin and gives each bar its own bins", () => {
    // bin 1 loud (bass), every other bin silent: only bar 0 lights
    const bins = new Float32Array(128).fill(-120);
    bins[1] = 0;
    const b = bands(bins, 14);
    expect(b).toHaveLength(14);
    expect(b[0]).toBe(1);
    expect(b.slice(1).every((x) => x === 0)).toBe(true);
    // DC alone shows nothing
    const dc = new Float32Array(128).fill(-120);
    dc[0] = 0;
    expect(bands(dc, 14).every((x) => x === 0)).toBe(true);
  });
});

describe("regenerate (plan 66 phase 5)", () => {
  it("snaps a range edge to the beat with a bpm, else to 0.1 s", () => {
    expect(snapTime(48.2, 120)).toBe(48);
    expect(snapTime(48.3, 120)).toBe(48.5);
    expect(snapTime(48.26)).toBe(48.3);
    expect(clockTenths(48)).toBe("0:48.0");
    expect(clockTenths(80.04)).toBe("1:20.0");
  });

  it("estimates as studio does: a 30 s window each side for a repaint, the whole song for a cover", () => {
    expect(regenEstimate("repaint", "xl-turbo", "htdemucs", 210, 32)).toBe(21); // the split on all 210 s
    expect(regenEstimate("cover", "xl-sft", "", 210, 210)).toBe(210);
    expect(regenEstimate("new_take", "xl-turbo", "bs-roformer-sw", 100, 100)).toBe(61);
  });
});

describe("clipVersions (user test 2026-12-09)", () => {
  const clip = (id: string, take_id: string, at: number) =>
    ({ id, take_id, at, in: at, out: at + 16 }) as never;
  const m = { versions: { o: ["o", "n"], n: ["o", "n"] } };
  it("shows on the regenerated section, not on the untouched rest of its clip", () => {
    const doc = { tracks: [{ id: "t", clips: [clip("a", "n", 0), clip("b", "o", 16)] }] } as never;
    expect(clipVersions(m, doc, clip("a", "n", 0))).toEqual(["o", "n"]);
    expect(clipVersions(m, doc, clip("b", "o", 16))).toEqual([]);
  });
  it("shows on a whole clip back on its original", () => {
    const doc = { tracks: [{ id: "t", clips: [clip("a", "o", 0)] }] } as never;
    expect(clipVersions(m, doc, clip("a", "o", 0))).toEqual(["o", "n"]);
  });
});

describe("snap (alpha.16 row 3, board MX11-MX11c)", () => {
  const pps = 10; // 8 px = 0.8 s
  it("holds on the nearest target within 8 px, else nothing", () => {
    expect(magnet(10.5, [10, 11], pps, true)).toBe(10); // a tie: the earlier
    expect(magnet(10.7, [10, 11], pps, true)).toBe(11);
    expect(magnet(10.79, [10], pps, true)).toBe(10); // 7.9 px
    expect(magnet(10.81, [10], pps, true)).toBeNull(); // 8.1 px
  });

  it("off holds on nothing; ⌘ inverts the toggle (the caller passes on = toggle !== ⌘)", () => {
    expect(magnet(10.1, [10], pps, false)).toBeNull();
    const on = (toggle: boolean, cmd: boolean) => toggle !== cmd;
    expect(magnet(10.1, [10], pps, on(true, true))).toBeNull();
    expect(magnet(10.1, [10], pps, on(false, true))).toBe(10);
  });

  it("counts the playhead, section markers and other clips' edges (not the dragged one's), and beats with a bpm", () => {
    const d = {
      sections: [{ id: "s1", name: "Chorus", at: 48 }],
      tracks: [
        { clips: [{ id: "a", at: 0, in: 0, out: 20 }] },
        { clips: [{ id: "b", at: 30, in: 5, out: 15 }] },
      ],
    } as unknown as MixDoc;
    expect(snapTargets(d, 12.3, "a").sort((x, y) => x - y)).toEqual([12.3, 30, 40, 48]);
    expect(magnet(47.5, snapTargets(d, 0), pps, true)).toBe(48);
    // 120 bpm: a beat each 0.5 s; the nearest target wins (a beat over a farther section)
    expect(magnet(47.3, [48], pps, true, 120)).toBe(47.5);
    expect(magnet(47.3, [48], pps, true)).toBe(48);
  });

  it("a moved clip snaps by its start or its end, whichever is nearer", () => {
    expect(magnetSpan(9.6, 5, [10, 20], pps, true)).toEqual({ at: 10, line: 10 });
    expect(magnetSpan(14.9, 5, [10, 20], pps, true)).toEqual({ at: 15, line: 20 });
    expect(magnetSpan(12, 5, [10, 20], pps, true)).toBeNull();
  });
});
