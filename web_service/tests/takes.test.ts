import { describe, expect, it, vi } from "vitest";
import qwenNodes from "../../contracts/fixtures/registry/qwen-image.nodes.valid.json";
import qwenWorkflows from "../../contracts/fixtures/registry/qwen-image.workflows.valid.json";
import type { S } from "@/lib/api";
import {
  appendPage,
  checkFile,
  checkSize,
  coverOf,
  fits,
  lyricsOf,
  progressText,
  sizeSeed,
  songLine,
  soundOf,
  soundTakeOf,
  splitOffers,
  stripItems,
  placeLine,
  placeHref,
  placeOf,
  joinStack,
  mergeFresh,
  placeTile,
  shortName,
  stackCount,
  shortTime,
  wordsOf,
  takeQuery,
  templateLine,
  uploadFile,
  mp4Duration,
  type UploadIO,
} from "@/lib/takes";
import { buildInputs, fields, rawsFrom } from "@/lib/workflow";

const madeWith: S<"MadeWith"> = {
  workflow_id: "qwen-image",
  workflow_title: "Qwen Image",
  inputs: {},
  prompt: "a fox at dusk",
  seed: 43,
  model: { id: "qwen-image", variant: "base", precision: "int8" },
};

const take = (over: Partial<S<"Take">> = {}): S<"Take"> => ({
  id: "t1",
  kind: "image",
  source: "create",
  title: "a fox at dusk",
  url: "/files/a?exp=1&sig=x",
  thumb_url: "/files/a?exp=1&sig=x",
  content_type: "image/png",
  width: 2752,
  height: 1536,
  bytes: 10,
  created_at: "2026-11-14T10:00:00Z",
  starred: false,
  session_id: "s1",
  run_id: "r1",
  made_with: madeWith,
  parents: [],
  stack_id: over.id ?? "t1",
  ...over,
});

const run = (over: Partial<S<"Run">> = {}): S<"Run"> => ({
  id: "r1",
  session_id: "s1",
  workflow_id: "qwen-image",
  inputs: {},
  status: "succeeded",
  progress: null,
  error: null,
  outputs: [],
  host: "mac",
  lane: "interactive",
  attempt: 1,
  created_at: "2026-11-14T09:59:00Z",
  started_at: null,
  finished_at: null,
  ...over,
});

describe("takeQuery", () => {
  it("sends only what is set, the search trimmed", () => {
    expect(takeQuery({}, "  ")).toEqual({});
    expect(takeQuery({ kind: "image", starred: true, source: "upload" }, " fox ", "c2")).toEqual({
      kind: "image",
      starred: true,
      source: "upload",
      q: "fox",
      cursor: "c2",
    });
    expect(takeQuery({ starred: false }, "", null)).toEqual({});
    expect(takeQuery({}, "x".repeat(300)).q).toHaveLength(200);
    expect(takeQuery({ session_id: "s1", batch_id: "b1" }, "")).toEqual({
      session_id: "s1",
      batch_id: "b1",
    });
  });
});

describe("fits", () => {
  it("ANDs the filters", () => {
    const up = take({ source: "upload", made_with: null });
    expect(fits(up, {})).toBe(true);
    expect(fits(up, { kind: "image", source: "upload" })).toBe(true);
    expect(fits(up, { source: "create" })).toBe(false);
    expect(fits(up, { starred: true })).toBe(false);
    expect(fits(up, { kind: "video" })).toBe(false);
    // another project, or a batch it is not of
    expect(fits(up, { session_id: "s2" })).toBe(false);
    expect(fits(up, { batch_id: "b1" })).toBe(false);
  });
});

describe("appendPage", () => {
  it("does not repeat a take", () => {
    const a = take({ id: "a" });
    const b = take({ id: "b" });
    expect(appendPage([a], [a, b]).map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("plan 49 tile lines", () => {
  it("a short name cuts at ( : , and keeps 6 words", () => {
    expect(shortName("Toy repair shop (The cozy to…")).toBe("Toy repair shop");
    expect(shortName("Mara: in the alley")).toBe("Mara");
    expect(shortName("Hand me the small screwdriver, please")).toBe(
      "Hand me the small screwdriver",
    );
    expect(shortName("one two three four five six seven eight")).toBe(
      "one two three four five six",
    );
    expect(shortName("(only brackets)")).toBe("(only brackets)");
  });
  it("a joined title keeps 30 characters, as studio's refusals name the take (row 11)", () => {
    // was "The Keeper and the Seal ·": every take of the board read the same, the toast said another name
    expect(shortName("The Keeper and the Seal · Cove at dusk")).toBe(
      "The Keeper and the Seal · Cove…",
    );
    expect(shortName("Board · Wind")).toBe("Board · Wind");
  });
  it("place · time: the time today, the weekday this week, else the date", () => {
    const now = new Date(2026, 10, 30, 15, 0);
    const at = (d: Date) => take({ created_at: d.toISOString() });
    expect(placeLine(at(new Date(2026, 10, 30, 14, 2)), now)).toBe("Create · 14:02");
    expect(shortTime(new Date(2026, 10, 27, 9, 0).toISOString(), now)).toBe("Fri");
    expect(shortTime(new Date(2026, 10, 3, 9, 0).toISOString(), now)).toBe("3 Nov");
    expect(shortTime(new Date(2025, 10, 3, 9, 0).toISOString(), now)).toBe("3 Nov 2025");
    expect(shortTime("nope", now)).toBe("");
    expect(placeLine(take({ source: "upload", created_at: "nope" }))).toBe("Upload");
  });
  it("an audio face's words: the prompt's first line, else the title", () => {
    expect(wordsOf(take({ made_with: { ...madeWith, prompt: "Hand me\nthat" } }))).toBe("Hand me");
    expect(wordsOf(take({ title: "Bell", made_with: null }))).toBe("Bell");
  });
});

describe("labels", () => {
  it("names the source and the template", () => {
    expect(templateLine(madeWith)).toBe("Qwen Image · Base · int8");
    expect(templateLine({ ...madeWith, workflow_title: "Echo", model: null })).toBe("Echo");
    const fp8 = {
      ...madeWith,
      model: { ...madeWith.model!, variant: "base-fp8", precision: "fp8" },
    };
    expect(templateLine(fp8)).toBe("Qwen Image · Base · fp8");
  });
  it("shows size and seed when known", () => {
    expect(sizeSeed(take())).toBe("2752 × 1536 · 43");
    expect(sizeSeed(take({ made_with: { ...madeWith, seed: 0 } }))).toBe("2752 × 1536 · 0");
    expect(sizeSeed(take({ made_with: null }))).toBe("2752 × 1536");
    expect(sizeSeed(take({ width: null, height: null, made_with: null }))).toBe("");
  });
});

describe("stripItems", () => {
  const output: S<"RunOutput"> = {
    index: 0,
    key: "k",
    kind: "image",
    url: "/files/k",
    width: 1,
    height: 1,
  };
  it("shows takes and the runs without takes, newest first", () => {
    const items = stripItems(
      [
        run({ id: "done" }),
        run({ id: "busy", status: "running", created_at: "2026-11-14T10:01:00Z" }),
        run({ id: "bad", status: "failed", created_at: "2026-11-14T09:00:00Z" }),
        // finished, its take not loaded yet: shown by itself; finished with every take deleted: gone
        run({ id: "fresh", outputs: [output], created_at: "2026-11-14T08:00:00Z" }),
        run({ id: "emptied", created_at: "2026-11-14T07:00:00Z" }),
      ],
      [take({ id: "t1" })],
    );
    expect(items.map((i) => i.take?.id ?? i.run?.id)).toEqual(["busy", "t1", "bad", "fresh"]);
  });
});

describe("checkFile", () => {
  it("takes png, jpeg and webp; the 50 MB cap is the optimised file's", () => {
    expect(checkFile({ type: "image/png", size: 1 })).toBeNull();
    expect(checkFile({ type: "image/webp", size: 70_000_000 })).toBeNull();
    expect(checkSize(new Blob([new Uint8Array(52_428_800)]))).toBeNull();
    expect(checkSize(new Blob([new Uint8Array(52_428_801)]))).toMatch(/larger than 50 MB/);
    expect(checkFile({ type: "image/gif", size: 1 })).toMatch(/only png, jpeg and webp/);
    expect(checkFile({ type: "image/jpeg", size: 0 })).toMatch(/empty/);
    expect(checkFile({ type: "audio/wav", size: 1 }, true)).toBeNull();
    expect(checkFile({ type: "audio/x-m4a", size: 1 }, true)).toBeNull();
    expect(checkFile({ type: "", size: 1, name: "v.M4A" }, true)).toBeNull();
    expect(checkFile({ type: "audio/x-flac", size: 1 }, true)).toBeNull();
    expect(checkFile({ type: "", size: 1, name: "v.FLAC" }, true)).toBeNull();
    expect(checkSize({ size: 314_572_801 } as Blob, "audio/flac")).toBe("audio is larger than 300 MB");
    expect(checkFile({ type: "video/mp4", size: 1 }, true)).toBe(
      "only png, jpeg and webp images or wav, mp3, m4a and flac audio can be uploaded",
    );
  });
  it("takes mp4, mov and webm where video is on (API 1.152); 2 GB on the MP4 that uploads", () => {
    expect(checkFile({ type: "video/quicktime", size: 1 }, true, true)).toBeNull();
    expect(checkFile({ type: "", size: 1, name: "clip.MOV" }, true, true)).toBeNull();
    expect(checkFile({ type: "video/webm", size: 1 }, true, true)).toBeNull();
    expect(checkFile({ type: "video/x-matroska", size: 1 }, true, true)).toMatch(
      /mp4, mov and webm/,
    );
    expect(checkSize({ size: 2_147_483_648 } as Blob, "video/mp4")).toBeNull();
    expect(checkSize({ size: 2_147_483_649 } as Blob, "video/mp4")).toBe(
      "file is larger than 2 GB",
    );
    expect(checkSize({ size: 52_428_801 } as Blob, "video/mp4")).toBeNull();
    // API 1.159: audio up to 300 MB
    expect(checkSize({ size: 314_572_800 } as Blob, "audio/wav")).toBeNull();
    expect(checkSize({ size: 314_572_801 } as Blob, "audio/wav")).toBe(
      "audio is larger than 300 MB",
    );
  });
});

describe("uploadFile", () => {
  const io = (over: Partial<UploadIO> = {}): UploadIO => ({
    create: vi.fn(async (b) => ({
      take_id: "u1",
      upload_url:
        "http://localhost:8300/files/u/o/uploads/u1.png?exp=1&bytes=3&ct=image%2Fpng&sig=s",
      content_type: b.content_type,
      bytes: b.bytes,
      expires_at: "2026-11-14T10:15:00Z",
    })),
    put: vi.fn(async (_u, _f, _ct, p) => p(1)),
    complete: vi.fn(async () => take({ id: "u1", source: "upload", made_with: null })),
    duration: vi.fn(async () => 20),
    // as is, unless a test says what it makes
    optimise: vi.fn(async (f, type) => ({ blob: f, type, line: "as is" })),
    ...over,
  });
  const file = (type = "image/png", body = "abc") => new File([body], "fox.png", { type });

  it("creates, PUTs to the same-origin link with the signed type, completes", async () => {
    const x = io();
    const progress = vi.fn();
    const t = await uploadFile(file(), progress, x);
    expect(t.id).toBe("u1");
    expect(x.create).toHaveBeenCalledWith({
      filename: "fox.png",
      content_type: "image/png",
      bytes: 3,
    });
    expect(x.put).toHaveBeenCalledWith(
      "/files/u/o/uploads/u1.png?exp=1&bytes=3&ct=image%2Fpng&sig=s",
      expect.any(File),
      "image/png",
      expect.any(Function),
      undefined,
    );
    expect(progress).toHaveBeenLastCalledWith({ step: "uploading", f: 1, line: "as is" });
    expect(x.complete).toHaveBeenCalledWith("u1");
  });

  it("uploads what the optimiser made: its type and size, the cap on it, its line on the tile", async () => {
    const made = new Blob(["ab"], { type: "image/webp" });
    const x = io({
      optimise: vi.fn(async (_f, _t, step) => {
        step({ line: "6000 × 4000" });
        return { blob: made, type: "image/webp", line: "0.07 → 0.01 MB · WebP" };
      }),
    });
    const seen: unknown[] = [];
    await uploadFile(file("image/png", "a".repeat(70)), (p) => seen.push(p), x);
    expect(x.create).toHaveBeenCalledWith({
      filename: "fox.png",
      content_type: "image/webp",
      bytes: 2,
    });
    expect((x.put as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe(made);
    expect(seen[0]).toEqual({ step: "optimising", line: "6000 × 4000" });
    expect(seen.at(-1)).toEqual({ step: "uploading", f: 1, line: "0.07 → 0.01 MB · WebP" });
    const big = io({
      optimise: vi.fn(async () => ({
        blob: new Blob([new Uint8Array(52_428_801)]),
        type: "image/png",
        line: "",
      })),
    });
    await expect(uploadFile(file(), () => {}, big)).rejects.toThrow("file is larger than 50 MB");
    expect(big.create).not.toHaveBeenCalled();
  });

  it("keeps a voice clip as it is (asIs): a wav never reaches the optimiser", async () => {
    const x = io();
    const seen: unknown[] = [];
    await uploadFile(new File(["abc"], "me.wav", { type: "audio/wav" }), (p) => seen.push(p), x, {
      audio: true,
      asIs: true,
    });
    expect(x.optimise).not.toHaveBeenCalled();
    expect(x.create).toHaveBeenCalledWith(expect.objectContaining({ content_type: "audio/wav" }));
    expect(seen.at(-1)).toEqual({ step: "uploading", f: 1, line: "voice clip · kept as WAV" });
  });

  it("stops on the signal: before the API, or the PUT it is given", async () => {
    const stop = new AbortController();
    const x = io({
      optimise: vi.fn(async (f, type) => (stop.abort(), { blob: f, type, line: "" })),
    });
    await expect(uploadFile(file(), () => {}, x, { signal: stop.signal })).rejects.toThrow();
    expect(x.create).not.toHaveBeenCalled();
    const later = new AbortController();
    const y = io();
    await uploadFile(file(), () => {}, y, { signal: later.signal });
    expect((y.put as ReturnType<typeof vi.fn>).mock.calls[0][4]).toBe(later.signal);
  });

  it("says the tile's state", () => {
    expect(progressText({ step: "optimising" })).toBe("Optimising…");
    expect(progressText({ step: "optimising", f: 0.62 })).toBe("Optimising 62%");
    expect(progressText({ step: "uploading", f: 0.481 })).toBe("Uploading 48%");
  });

  it("sends an audio file's type and length (audio pickers only)", async () => {
    const x = io();
    await uploadFile(new File(["abc"], "song.mp3", { type: "audio/mp3" }), () => {}, x, {
      audio: true,
    });
    expect(x.create).toHaveBeenCalledWith({
      filename: "song.mp3",
      content_type: "audio/mpeg",
      bytes: 3,
      duration_s: 20,
    });
    await expect(
      uploadFile(new File(["abc"], "a.wav", { type: "audio/wav" }), () => {}, x),
    ).rejects.toThrow(/only png, jpeg and webp images can/);
  });

  it("refuses audio over 600 s or that the browser cannot read", async () => {
    const wav = new File(["abc"], "a.wav", { type: "audio/x-wav" });
    const long = io({ duration: vi.fn(async () => 601) });
    await expect(uploadFile(wav, () => {}, long, { audio: true })).rejects.toThrow(
      "audio is longer than 600 s",
    );
    const bad = io({ duration: vi.fn(async () => Promise.reject(new Error("x"))) });
    await expect(uploadFile(wav, () => {}, bad, { audio: true })).rejects.toThrow(
      "not a valid wav file",
    );
    expect(long.create).not.toHaveBeenCalled();
  });

  it("sends a video's facts and poster and PUTs the poster first to its own link (API 1.152)", async () => {
    const poster = new Blob(["poster"], { type: "image/webp" });
    const mp4 = new Blob(["mp4 bytes"], { type: "video/mp4" });
    const x = io({
      create: vi.fn(async (b) => ({
        take_id: "u1",
        upload_url: "/files/u/o/uploads/u1.mp4?exp=1&bytes=9&ct=video%2Fmp4&sig=s",
        poster_upload_url: "/files/u/o/uploads/u1.poster.webp?exp=1&bytes=6&ct=image%2Fwebp&sig=p",
        content_type: b.content_type,
        bytes: b.bytes,
        expires_at: "2026-11-14T10:15:00Z",
      })),
      optimise: vi.fn(async () => ({
        blob: mp4,
        type: "video/mp4",
        line: "as is",
        video: {
          width: 1920,
          height: 1080,
          duration_s: 2,
          fps: 24,
          frames: 48,
          has_audio: true,
          poster,
          poster_width: 1920,
          poster_height: 1080,
        },
      })),
    });
    const clip = new File(["mov"], "street.mov", { type: "video/quicktime" });
    await uploadFile(clip, () => {}, x, { audio: true, video: true });
    expect(x.duration).not.toHaveBeenCalled();
    expect(x.create).toHaveBeenCalledWith({
      filename: "street.mov",
      content_type: "video/mp4",
      bytes: 9,
      width: 1920,
      height: 1080,
      video: {
        duration_s: 2,
        fps: 24,
        frames: 48,
        has_audio: true,
        poster: { content_type: "image/webp", bytes: 6, width: 1920, height: 1080 },
      },
    });
    expect(vi.mocked(x.put).mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ["/files/u/o/uploads/u1.poster.webp?exp=1&bytes=6&ct=image%2Fwebp&sig=p", "image/webp"],
      ["/files/u/o/uploads/u1.mp4?exp=1&bytes=9&ct=video%2Fmp4&sig=s", "video/mp4"],
    ]);
    expect(x.complete).toHaveBeenCalledWith("u1");
    // video off (Create's references): refused before anything runs
    const y = io();
    await expect(uploadFile(clip, () => {}, y)).rejects.toThrow(/only png/);
    expect(y.optimise).not.toHaveBeenCalled();
  });

  it("refuses a wrong type before calling the API", async () => {
    const x = io();
    await expect(uploadFile(file("image/gif"), () => {}, x)).rejects.toThrow(/only png/);
    expect(x.create).not.toHaveBeenCalled();
  });

  it("does not complete when the PUT fails", async () => {
    const x = io({ put: vi.fn(async () => Promise.reject(new Error("bad signature"))) });
    await expect(uploadFile(file(), () => {}, x)).rejects.toThrow("bad signature");
    expect(x.complete).not.toHaveBeenCalled();
  });

  it("refuses a link that is not http(s)", async () => {
    const x = io({
      create: vi.fn(async () => ({
        take_id: "u1",
        upload_url: "javascript:alert(1)",
        content_type: "image/png",
        bytes: 3,
        expires_at: "",
      })),
    });
    await expect(uploadFile(file(), () => {}, x)).rejects.toThrow(/unusable/);
    expect(x.put).not.toHaveBeenCalled();
  });
});

describe("rawsFrom", () => {
  const qwen = {
    ...qwenWorkflows.workflows[0],
    node_schemas: Object.fromEntries(qwenNodes.nodes.map((n) => [n.kind, n])),
  } as unknown as S<"Workflow">;
  const fs = fields(qwen);

  it("fills the form from a reused take, and sending it back gives the same settings", () => {
    const seed = fs.find((f) => f.param.type === "seed")!;
    const prompt = fs.find((f) => f.param.type === "text")!;
    const inputs = Object.fromEntries(fs.map((f) => [f.key, f.initial]));
    inputs[seed.key] = 43;
    inputs[prompt.key] = "a fox";
    inputs["gone.param"] = 1;
    const raws = rawsFrom(fs, inputs);
    expect(raws[seed.key]).toBe("43");
    expect(raws[prompt.key]).toBe("a fox");
    expect("gone.param" in raws).toBe(false);
    expect(buildInputs(fs, raws)).toEqual({
      inputs: { [seed.key]: 43, [prompt.key]: "a fox" },
      errors: {},
    });
  });
});

describe("music and sound (API 1.79, docs/mock/CreateMusicSound.dc.html frames 6-7)", () => {
  const song = take({
    kind: "audio",
    sound: "music",
    run_id: "r1",
    audio: { duration_s: 130 },
    made_with: {
      ...madeWith,
      workflow_title: "ACE-Step 1.5",
      prompt: "warm lo-fi",
      inputs: { "music.bpm": 90, "music.key": "A minor", "music.lyrics": " [verse]\nla la \n" },
    },
  });

  it("classes audio takes (voice when none is sent) and filters by class", () => {
    expect(soundOf(song)).toBe("music");
    expect(soundOf(take({ kind: "audio" }))).toBe("voice");
    expect(soundOf(take())).toBeUndefined();
    expect(fits(song, { kind: "music" })).toBe(true);
    expect(fits(song, { kind: "audio" })).toBe(true);
    expect(fits(song, { kind: "sound" })).toBe(false);
    expect(fits(take(), { kind: "music" })).toBe(false);
    expect(takeQuery({ kind: "sound" }, "")).toEqual({ kind: "sound" });
  });

  it("a run's audio take says what made it and its length; the Song row and the lyrics", () => {
    expect(songLine(song)).toBe("2:10 · 90 BPM · A minor");
    const auto = {
      ...song,
      made_with: { ...song.made_with!, inputs: { "music.bpm": 0, "music.key": "auto" } },
    };
    expect(songLine(auto)).toBe("2:10");
    expect(lyricsOf(song)).toBe("[verse]\nla la");
    const inst = {
      ...song,
      made_with: {
        ...song.made_with!,
        inputs: { "music.lyrics": "x", "music.instrumental": true },
      },
    };
    expect(lyricsOf(inst)).toBe("");
  });

  it("the cover's gradient comes from the prompt: the same song, the same cover", () => {
    expect(coverOf(song)).toBe(coverOf({ ...song, id: "other" }));
    expect(coverOf(song)).toMatch(
      /^linear-gradient\(150deg, #[0-9a-f]{6}, #[0-9a-f]{6} 55%, #[0-9a-f]{6}\)$/,
    );
    const many = new Set(
      ["rain", "sun", "fire", "snow", "city", "sea"].map((p) =>
        coverOf({ ...song, made_with: { ...song.made_with!, prompt: p } }),
      ),
    );
    expect(many.size).toBeGreaterThan(1);
  });

  it("splits an audio take's edits from its other offers; a video keeps them all under Use in", () => {
    const o = (action: string) =>
      ({ workflow_id: action, action, title: "x", param: "a.b", inputs: {} }) as S<"TakeOffer">;
    const offers = [o("Extend"), o("Audio to video"), o("Repaint"), o("Cover")];
    const { edits, rest } = splitOffers(song, offers);
    expect(edits.map((x) => x.action)).toEqual(["Repaint", "Cover", "Extend"]);
    expect(rest.map((x) => x.action)).toEqual(["Audio to video"]);
    expect(splitOffers(take({ kind: "video" }), offers).rest).toEqual(offers);
    // a second family's Repaint is not put under Use in either
    const two = splitOffers(song, [...offers, { ...o("Repaint"), workflow_id: "other" }]);
    expect(two.rest.map((x) => x.action)).toEqual(["Audio to video"]);
  });

  it("picks the take's own family's Cover, else YuE2's (plan 69)", () => {
    const o = (workflow_id: string, family: string) =>
      ({
        workflow_id,
        family,
        action: "Cover",
        title: "x",
        param: "a.b",
        inputs: {},
      }) as S<"TakeOffer">;
    const offers = [o("ace-step-cover", "ace-step"), o("yue2-cover", "yue2")];
    expect(splitOffers(song, offers).edits.map((x) => x.workflow_id)).toEqual(["yue2-cover"]);
    const ace = { ...song, made_with: { ...song.made_with!, workflow_id: "ace-step-cover" } };
    expect(splitOffers(ace, offers).edits.map((x) => x.workflow_id)).toEqual(["ace-step-cover"]);
  });

  it("lifts an image's To SVG out of Use in (plan 65, SV3); an SVG take is never offered it", () => {
    const o = (action: string) =>
      ({ workflow_id: action, action, title: "x", param: "a.b", inputs: {} }) as S<"TakeOffer">;
    const offers = [o("Animate"), o("To SVG"), { ...o("To SVG"), workflow_id: "fake" }];
    const pic = take({ kind: "image" });
    const { edits, rest } = splitOffers(pic, offers);
    expect(edits.map((x) => x.workflow_id)).toEqual(["To SVG"]);
    expect(rest.map((x) => x.action)).toEqual(["Animate"]);
    const svg = splitOffers({ ...pic, format: "svg" }, offers);
    expect(svg.edits).toEqual([]);
    expect(svg.rest.map((x) => x.action)).toEqual(["Animate"]);
    // studio lists by id (echo-to-svg first): the real pack's wins over the echo fake
    const both = [
      { ...o("To SVG"), workflow_id: "echo-to-svg", family: "echo" },
      { ...o("To SVG"), workflow_id: "to-svg", family: "unlimited-svg" },
    ];
    expect(splitOffers(pic, both).edits.map((x) => x.workflow_id)).toEqual(["to-svg"]);
    expect(splitOffers(pic, both.slice(0, 1)).edits.map((x) => x.workflow_id)).toEqual([
      "echo-to-svg",
    ]);
  });

  it("finds the sound a video was made with: its run's audio take, or its audio parent", () => {
    const fx = take({ id: "fx", kind: "audio", sound: "sound", run_id: "r2" });
    const vid = take({ id: "v", kind: "video", run_id: "r2" });
    expect(soundTakeOf(vid, [vid, fx, song])).toBe(fx);
    expect(
      soundTakeOf(take({ id: "v2", kind: "video", run_id: null, parents: [song.id] }), [song]),
    ).toBe(song);
    expect(soundTakeOf(take({ kind: "video", run_id: "r9" }), [fx])).toBeUndefined();
    expect(soundTakeOf(fx, [fx])).toBeUndefined();
  });

  it("an audio upload carries the class of its filter; an image never does", async () => {
    const io: UploadIO = {
      create: vi.fn(async () => ({
        take_id: "t",
        upload_url: "/files/up",
        content_type: "audio/mpeg",
        expires_at: "",
      })) as never,
      put: vi.fn(async () => undefined),
      complete: vi.fn(async () => take()),
      duration: vi.fn(async () => 4),
      optimise: vi.fn(async (f: Blob, type: string) => ({ blob: f, type, line: "" })),
    };
    await uploadFile(new File(["abc"], "s.mp3", { type: "audio/mpeg" }), () => {}, io, {
      audio: true,
      sound: "sound",
    });
    expect(io.create).toHaveBeenLastCalledWith(expect.objectContaining({ sound: "sound" }));
    await uploadFile(new File(["abc"], "a.png", { type: "image/png" }), () => {}, io, {
      audio: true,
      sound: "sound",
    });
    expect(io.create).toHaveBeenLastCalledWith(expect.not.objectContaining({ sound: "sound" }));
  });
});

describe("stacks (API 1.126)", () => {
  const a = take({ id: "a", stack_id: "s", stack: { count: 2 } });
  const b = take({ id: "b", stack_id: "b", stack: { count: 1 } });
  it("the query sends stack and stack_id; a tile counts only above one", () => {
    expect(takeQuery({ stack: true, stack_id: "s" }, "")).toEqual({ stack: true, stack_id: "s" });
    expect([stackCount(a), stackCount(b), stackCount(take())]).toEqual([2, 0, 0]);
  });
  it("the query sends group=name instead of stack (API 1.139)", () => {
    expect(takeQuery({ group: "name", stack: true }, "")).toEqual({ group: "name" });
    expect(takeQuery({ group: "none", stack: true }, "")).toEqual({ stack: true });
    expect(takeQuery({ name_key: "shot_01", kind: "image" }, "")).toEqual({
      kind: "image",
      name_key: "shot_01",
    });
  });
  it("a new version leaves its stack's tile to be read again, else goes after its original", () => {
    const made = take({ id: "m", stack_id: "s" });
    expect(joinStack([b, a], made, "a")).toEqual([b, a]);
    const plain = take({ id: "p", stack_id: "p" });
    expect(joinStack([plain, b], take({ id: "n", stack_id: "p" }), "p").map((t) => t.id)).toEqual([
      "p",
      "n",
      "b",
    ]);
  });
  it("the live page: new and grown stacks on top, a stack whose cover changed shows once", () => {
    const old = [a, b];
    expect(mergeFresh(old, [a, b])).toBe(old);
    const cover = take({ id: "c", stack_id: "s", stack: { count: 3 } });
    expect(mergeFresh(old, [cover, b]).map((t) => t.id)).toEqual(["c", "b"]);
    // a stack that grew under the same (starred) cover moves to the top
    const grown = { ...b, stack: { count: 2 } };
    expect(mergeFresh(old, [grown, a])).toEqual([grown, a]);
    // a count that fell redraws in place
    const fell = { ...a, stack: { count: 1 } };
    expect(mergeFresh([b, a], [b, fell])).toEqual([b, fell]);
    // an unstacked list keeps every take
    const x = take({ id: "x", stack_id: "s" });
    expect(mergeFresh([take({ id: "y", stack_id: "s" })], [x]).map((t) => t.id)).toEqual([
      "x",
      "y",
    ]);
  });
});

describe("name stacks (API 1.139)", () => {
  // name tiles: each its own stack_id (different lineages), matched by kind and name
  const shot = take({
    id: "s1",
    kind: "image",
    stack_id: "s1",
    stack: { count: 2, name: "shot_01" },
  });
  const toy = take({ id: "t1", kind: "image", stack_id: "t1", stack: { count: 1, name: "Toy" } });
  const clip = take({
    id: "v1",
    kind: "video",
    stack_id: "v1",
    stack: { count: 1, name: "shot_01" },
  });
  it("a new take while names are on: its group shows once, on top, with the new count", () => {
    const grown = take({
      id: "s3",
      kind: "image",
      stack_id: "s3",
      stack: { count: 3, name: "Shot_01" },
    });
    expect(
      mergeFresh([toy, shot, clip], [grown, toy, clip]).map((t) => [t.id, t.stack?.count]),
    ).toEqual([
      ["s3", 3],
      ["t1", 1],
      ["v1", 1],
    ]);
    // a lineage tile with the same stack_id as a new name tile stays
    const lineage = take({ id: "x", stack_id: "s3", stack: { count: 2 } });
    expect(mergeFresh([lineage], [grown]).map((t) => t.id)).toEqual(["s3", "x"]);
  });
  it("a deleted cover: the group's next cover takes the tile's place with its count, else the tile goes", () => {
    const next = take({
      id: "s0",
      kind: "image",
      stack_id: "s0",
      stack: { count: 1, name: "shot_01" },
    });
    expect(placeTile([toy, shot, clip], next, ["s1"]).map((t) => [t.id, t.stack?.count])).toEqual([
      ["t1", 1],
      ["s0", 1],
      ["v1", 1],
    ]);
    expect(placeTile([toy, shot, clip], undefined, ["s1"]).map((t) => t.id)).toEqual(["t1", "v1"]);
  });
  it("an edited cover: a made take that joins its group redraws the tile; else it goes after its original", () => {
    const made = take({ id: "m", kind: "image", stack_id: "s1" });
    const tile = { ...made, stack: { count: 3, name: "shot_01" } };
    expect(
      placeTile([toy, shot, clip], tile, ["m"], "s1").map((t) => [t.id, t.stack?.count]),
    ).toEqual([
      ["t1", 1],
      ["m", 3],
      ["v1", 1],
    ]);
    const own = { ...made, stack: { count: 1, name: "shot_01 upscaled" } };
    expect(placeTile([toy, shot, clip], own, ["m"], "s1").map((t) => t.id)).toEqual([
      "t1",
      "s1",
      "m",
      "v1",
    ]);
    // joinStack never takes a name tile for a lineage stack's tile
    expect(joinStack([toy, shot], made, "s1").map((t) => t.id)).toEqual(["t1", "s1", "m"]);
  });
});

describe("places (API 1.126)", () => {
  const board = { kind: "magic" as const, id: "b1", title: "Toy shop board" };
  const shot = take({ title: "Toy shop · Shot 3", place: board });
  const made = take({ place: { kind: "create", id: "s1", title: "Lost Lamb" } });
  const baked = take({ source: "bake" });
  it("place · time names the place, else what made it; a place opens its board, project or batch", () => {
    expect([placeOf(shot), placeOf(made), placeOf(baked)]).toEqual([
      "Toy shop board",
      "Lost Lamb",
      "Magic",
    ]);
    expect([
      placeHref(board),
      placeHref({ kind: "create", id: "s1", title: "" }),
      placeHref({ kind: "batch", id: "x", title: "" }),
    ]).toEqual(["/magic?b=b1", "/?s=s1", "/pipelines/batches/x"]);
  });
  it("the query sends place; a take fits its place and source magic, and Create leaves a board's out", () => {
    expect(takeQuery({ place: "b1", source: "magic" }, "")).toEqual({
      place: "b1",
      source: "magic",
    });
    expect([shot, made, baked].map((t) => fits(t, { source: "magic" }))).toEqual([
      true,
      false,
      true,
    ]);
    expect([shot, made].map((t) => fits(t, { source: "create" }))).toEqual([false, true]);
    expect([shot, made].map((t) => fits(t, { place: "b1" }))).toEqual([true, false]);
  });
});

describe("mp4Duration", () => {
  const box = (type: string, ...parts: Uint8Array[]) => {
    const n = parts.reduce((a, p) => a + p.length, 8);
    const out = new Uint8Array(n);
    new DataView(out.buffer).setUint32(0, n);
    out.set([...type].map((c) => c.charCodeAt(0)), 4);
    let o = 8;
    for (const p of parts) (out.set(p, o), (o += p.length));
    return out;
  };
  const mvhd0 = (scale: number, dur: number) => {
    const b = new Uint8Array(100);
    const v = new DataView(b.buffer);
    v.setUint32(12, scale);
    v.setUint32(16, dur);
    return box("mvhd", b);
  };
  const mvhd1 = (scale: number, dur: number) => {
    const b = new Uint8Array(112);
    const v = new DataView(b.buffer);
    b[0] = 1;
    v.setUint32(20, scale);
    v.setBigUint64(24, BigInt(dur));
    return box("mvhd", b);
  };
  it("reads v0 and v1, with mdat before a trailing moov", async () => {
    const ftyp = box("ftyp", new Uint8Array([77, 52, 65, 32]));
    const mdat = box("mdat", new Uint8Array(1000));
    expect(await mp4Duration(new Blob([ftyp, mdat, box("moov", mvhd0(44100, 88200))]))).toBe(2);
    expect(await mp4Duration(new Blob([ftyp, box("moov", mvhd1(1000, 5500)), mdat]))).toBe(5.5);
  });
  it("rejects a file without moov", async () => {
    await expect(mp4Duration(new Blob([box("ftyp", new Uint8Array(4))]))).rejects.toThrow();
  });
});
