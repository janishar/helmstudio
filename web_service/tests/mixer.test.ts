// The Mixer (plan 64 phases 3 and 4): the document's readouts and scale, a drag's preview, the calls to studio, the
// engine's graph plan and the live ↔ render mapping.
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
  regenEstimate,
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
const doc = (tracks: Track[] = [track()]): MixDoc => ({
  reverb_kind: "hall",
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
      reverb: { on: true, send_db: -18 },
      delay: { on: true, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
      limiter: { on: true, ceiling_db: -1, release_ms: 50 },
    });
    expect(
      ["compressor", "reverb", "delay", "limiter", "eq"].map((f) => chipValue(t, f as never)),
    ).toEqual(["3:1", "−18", "1/8", "−1", ""]);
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
      { op: "eq", track: "t1", set: { high_db: 4 } },
      { op: "delay", track: "t1", set: { time_ms: 300 } },
      { op: "master", set: { limiter: { ceiling_db: -2 }, lufs: null } },
      { op: "automation", track: "t1", lane: "pan", points: [{ t: 1, v: 20 }] },
      { op: "mix", set: { bpm: 90 } },
    ]);
    const t = p.tracks[0];
    expect(t.gain_db).toBe(-6);
    expect(t.eq).toEqual({
      on: true,
      low_db: 0,
      mid_db: 0,
      high_db: 4,
      low_hz: 120,
      mid_hz: 1200,
      high_hz: 8000,
    });
    expect(t.delay).toEqual({ on: true, time_ms: 300, feedback: 35, mix: 20, ping_pong: false });
    expect(p.master).toEqual({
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
    const op = resetOp(d.tracks[0], "delay")!;
    expect(op).toEqual({
      op: "delay",
      track: "t1",
      set: { on: false, note: "1/8", feedback: 35, mix: 20, ping_pong: false },
    });
    const back = preview(d, [op]).tracks[0];
    expect(back.delay).toEqual({ on: false, note: "1/8", feedback: 35, mix: 20, ping_pong: false });
    expect(resetOp(back, "delay")).toBeNull();
    expect(resetOp(track(), "eq")).toBeNull();
    expect(resetOp(track({ eq: { ...DEFAULTS.eq, mid_db: 3 } }), "eq")).toEqual({
      op: "eq",
      track: "t1",
      set: DEFAULTS.eq,
    });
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
      .mockResolvedValueOnce(ok({ id: "j1", status: "running" }) as never)
      .mockResolvedValueOnce(ok({ id: "j1", status: "succeeded", take_id: "t9" }) as never);
    const job = await renderMix({ id: "m1", revision: 4 }, { mode: "master", lufs: -14 }, () =>
      Promise.resolve(),
    );
    expect(job.take_id).toBe("t9");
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
  it("builds each strip's inserts in order, bypassed ones left out, and the master", () => {
    const d = doc([
      track({
        pan: -50,
        eq: {
          on: true,
          low_db: 2,
          mid_db: 0,
          high_db: 0,
          low_hz: 120,
          mid_hz: 1200,
          high_hz: 8000,
        },
        compressor: { on: false, threshold_db: -18, ratio: 3, makeup_db: 0 },
        delay: { on: true, note: "1/4", feedback: 50, mix: 25, ping_pong: true },
        limiter: { on: true, ceiling_db: -1, release_ms: 50 },
        reverb: { on: true, send_db: -20 },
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
    expect(p.tracks[0].send).toBeCloseTo(0.1, 3);
    expect(p.tracks[1].on).toBe(false);
    expect(p.master).toMatchObject({ gain: 1, lufs: -14, reference: null });
    expect(p.end).toBe(12);
  });

  it("plays a soloed track that is muted as no solo (studio's Audible)", () => {
    const d = doc([track(), track({ id: "t2", solo: true, mute: true, clips: [] })]);
    expect(planOf(d).tracks[0].on).toBe(true);
  });

  it("builds again only when the shape changes, not a value", () => {
    const d = doc();
    const a = shapeOf(planOf(d));
    expect(
      shapeOf(planOf(preview(d, [{ op: "track", id: "t1", set: { gain_db: -9, pan: 30 } }]))),
    ).toBe(a);
    expect(
      shapeOf(planOf(preview(d, [{ op: "reverb", track: "t1", set: { send_db: -10 } }]))),
    ).not.toBe(a);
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
    expect(
      eqFilter({
        on: true,
        low_db: -2,
        mid_db: 1,
        high_db: 4,
        low_hz: 120,
        mid_hz: 1200,
        high_hz: 8000,
      }),
    ).toBe("lowshelf=f=120:t=s:w=1:g=-2,equalizer=f=1200:t=q:w=1:g=1,highshelf=f=8000:t=s:w=1:g=4");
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

  it("makes the same reverb impulse every time, energy 1 per channel", () => {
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
