// API 1.116 (plan 45, MagicReferences): a video block's references on MiniMax H3 References: kinds and tags per kind,
// the count line, the pack's limits said before Run, the prompt's tags renumbered, the menus' new rows.
import { describe, expect, it, vi } from "vitest";
import type { Item, MenuItem } from "@/components/context-menu";
import { assetMenu, blockMenu, turnMenu, type Act } from "@/components/magic/menus";
import { lineReferenceItem, pickItems } from "@/components/magic/references";
import { sampleBoard } from "@/lib/magic-fixture";
import {
  countLine,
  refKey,
  refLimit,
  refTags,
  refsAddon,
  retag,
  type Limits,
} from "@/lib/magic-refs";
import type { Kinds, Model } from "@/lib/magic-standard";
import type { Ref } from "@/lib/magic";

const LIM: Limits = {
  images: 9,
  videos: 3,
  audios: 3,
  total: 12,
  max_s: 15,
  mentions: { image: "<Picture {n}>", video: "<Video {n}>", audio: "<Audio {n}>" },
  audio_needs_picture: true,
  not_with: ["first", "last"],
};
const REFS: Model = {
  workflow_id: "minimax-h3-references",
  name: "MiniMax H3 References",
  title: "MiniMax H3 References",
  family: "minimax-h3",
  fields: ["prompt", "refs", "length", "size", "seed"],
  greyed: { first: "x", last: "x" },
  seconds: 30,
  advanced: [
    {
      path: "generate.lora",
      param: { name: "lora", type: "enum", default: "turbo", enum: ["none", "turbo"] },
    },
  ],
  refs: LIM,
};
const PLAIN: Model = {
  ...REFS,
  workflow_id: "minimax-h3-image-to-video",
  name: "MiniMax H3",
  refs: undefined,
};
const KINDS: Kinds = { kinds: [{ kind: "video", fields: [], models: [PLAIN, REFS] }] };

function board() {
  const { doc, takes } = sampleBoard();
  for (const id of doc.blocks.find((b) => b.id === "s3")!.takes) takes[id].duration = 9;
  for (const id of doc.blocks.find((b) => b.id === "x1")!.takes) {
    takes[id].kind = "audio";
    takes[id].duration = 4;
  }
  for (const id of doc.blocks.find((b) => b.id === "s2")!.takes)
    if (takes[id].status === "done") takes[id].kind = "video";
  for (const id of doc.blocks.find((b) => b.id === "s3")!.takes) takes[id].kind = "video";
  return { doc, takes };
}

const refs: Ref[] = [
  { asset: "mara" },
  { asset: "stop" },
  { block: "s3", part: "take" },
  { block: "x1", part: "take" },
];

describe("references (MagicReferences 1 and 2)", () => {
  it("numbers each kind on its own and counts them", () => {
    const { doc, takes } = board();
    expect(refTags(doc, takes, refs, LIM).map((t) => t.label)).toEqual([
      "Picture 1",
      "Picture 2",
      "Video 1",
      "Audio 1",
    ]);
    // without the model's video and audio rows a take is a picture
    expect(refTags(doc, takes, refs).map((t) => t.kind)).toEqual([
      "image",
      "image",
      "image",
      "image",
    ]);
    expect(countLine(doc, takes, refs, LIM)).toBe(
      "4 of 12 · 2 pictures (of 9), 1 video, 1 sound · 9.0 s of 15 s video · 4.0 s of 15 s sound",
    );
  });

  it("counts a short sound padded to audio_pad_s, as studio reads it (review of alpha.9)", () => {
    const { doc, takes } = board();
    for (const id of doc.blocks.find((b) => b.id === "x1")!.takes) takes[id].duration = 0.9;
    const lim = { ...LIM, audio_pad_s: 2 };
    expect(countLine(doc, takes, refs, lim)).toMatch(/ · 2\.0 s of 15 s sound$/);
    expect(countLine(doc, takes, refs, LIM)).toMatch(/ · 0\.9 s of 15 s sound$/); // a model with no pad
    // 14 s and a 0.9 s line read 16 s padded: over the 15 s
    const two = [...refs, { block: "s3", part: "take" } as Ref];
    for (const id of doc.blocks.find((b) => b.id === "s3")!.takes) {
      takes[id].kind = "audio";
      takes[id].duration = 14;
    }
    expect(refLimit(doc, takes, two.slice(3), { ...lim, audio_needs_picture: false })).toMatch(
      /^Sound references read 16\.0 s: at most 15 s in all\./,
    );
  });

  it("says the first limit broken in the pack's words", () => {
    const { doc, takes } = board();
    expect(refLimit(doc, takes, refs, LIM)).toBeUndefined();
    expect(refLimit(doc, takes, [{ block: "x1", part: "take" }], LIM)).toBe(
      "A sound needs a picture or a video reference too.",
    );
    expect(refLimit(doc, takes, Array(10).fill({ asset: "mara" }), LIM)).toBe(
      "10 pictures: at most 9. Take one off to run.",
    );
    const twice = [refs[2], { block: "s2", part: "take" } as Ref];
    for (const id of doc.blocks.find((b) => b.id === "s2")!.takes) takes[id].duration = 12;
    expect(refLimit(doc, takes, twice, LIM)).toBe(
      "Video references read 21.0 s: at most 15 s in all. Shot 2 is read from its first 12.0 s.",
    );
    // a take pinned from another block's run (not in the board's takes) is a take to use, as studio's pickRefs reads it
    const s3 = doc.blocks.find((b) => b.id === "s3")!;
    s3.takes = ["4d0707bc-df62-4076-b8e4-bf5c98cb87dd"];
    s3.pinned = s3.takes[0];
    expect(refLimit(doc, takes, refs, LIM)).toBeUndefined();
    s3.takes = [];
    s3.pinned = undefined;
    expect(refLimit(doc, takes, refs, LIM)).toBe(
      "Shot 3 has no take to use yet: run it first, or take it off.",
    );
  });

  it("renumbers the prompt's tags and drops a removed one's", () => {
    const { doc, takes } = board();
    const before = refTags(doc, takes, refs, LIM);
    const after = refTags(doc, takes, [refs[1], refs[0], refs[3]], LIM);
    expect(
      retag(
        "Mara <Picture 1> by <Picture 2>, turns as in <Video 1>. Rain <Audio 1>.",
        before,
        after,
      ),
    ).toBe("Mara <Picture 2> by <Picture 1>, turns as in. Rain <Audio 1>.");
    expect(refsAddon(REFS, { kind: "video", refs })).toBe("Turbo Ref LoRA");
    expect(
      refsAddon(REFS, {
        kind: "video",
        refs,
        advanced: { [REFS.advanced.find((p) => p.path.endsWith(".lora"))!.path]: "turbo4" },
      }),
    ).toBe("Turbo 4 Ref LoRA");
    expect(refsAddon(PLAIN, { kind: "video", refs })).toBeUndefined();
  });
});

const items = (xs: Item[]) => xs.filter((x): x is MenuItem => !!x && x !== "-");
const find = (xs: Item[], label: string) => items(xs).find((x) => x.label === label)!;

function act(): Act & { edit: ReturnType<typeof vi.fn> } {
  const { doc, takes } = board();
  doc.blocks.find((b) => b.id === "s2")!.request.model = REFS.workflow_id;
  return {
    doc,
    takes,
    kinds: KINDS,
    mode: "insert",
    playhead: 0,
    sel: [],
    edit: vi.fn(),
    run: vi.fn(),
    select: vi.fn(),
    open: vi.fn(),
    add: vi.fn(),
    play: vi.fn(),
    seek: vi.fn(),
    rename: vi.fn(),
    used: vi.fn(),
    paste: null,
    copyText: vi.fn(),
  } as unknown as Act & { edit: ReturnType<typeof vi.fn> };
}

describe("menus (MagicReferences 3)", () => {
  // a shot on a model not in the kinds (LTX here) is greyed with "Its model"
  it("a shot on References lists them; another block and an asset are used in it", () => {
    const a = act();
    const s2 = a.doc.blocks.find((b) => b.id === "s2")!;
    const refsItem = find(blockMenu(a, s2).items, "References");
    expect(items(refsItem.items!).map((x) => x.label)).toEqual([
      "Picture 1 · @mara",
      "Picture 2 · Shot 1 last frame",
      "Picture 3 · @bus-stop",
      "Picture 4 · @red-umbrella",
      "Add…",
      "Clear references",
    ]);
    const s3 = a.doc.blocks.find((b) => b.id === "s3")!;
    const use = find(blockMenu(a, s3).items, "Use as reference in");
    const shots = items(use.items!);
    expect(shots.map((x) => [x.label, x.checked, x.off])).toEqual(
      a.doc.blocks
        .filter((b) => b.kind === "video" && b.id !== "s3")
        .map((b) =>
          b.id === "s2"
            ? [b.name, false, undefined]
            : [b.name, false, "Its model can't take references"],
        ),
    );
    shots.find((x) => x.label === s2.name)!.onPick!();
    expect(a.edit.mock.calls[0][0].set.request.refs.at(-1)).toEqual({ block: "s3", part: "take" });
    const mara = find(assetMenu(a, a.doc.assets[0]).items, "Use as reference in");
    expect(items(mara.items!).find((x) => x.label === s2.name)!.checked).toBe(true);
  });
});

// API 1.120 (MagicReferences 4): an asset's voice and a dialogue's line as sounds
describe("voices as references (MagicReferences 4)", () => {
  /** Line 1 as the dialogue "Good morning": two lines by Mara, the first with a 3 s take, the second with none. */
  function talk() {
    const { doc, takes } = board();
    const v1 = doc.blocks.find((b) => b.id === "v1")!;
    v1.name = "Good morning";
    v1.request = {
      kind: "voice",
      turns: [
        { speaker: "mara", text: "Good morning, everyone at the stop" },
        { speaker: "mara", text: "Bye" },
      ],
    };
    for (const id of v1.takes) Object.assign(takes[id], { turn: 0, kind: "audio", duration: 3 });
    return { doc, takes, v1 };
  }
  const voice: Ref = { asset: "mara", part: "voice" };
  const line = (turn: number): Ref => ({ block: "v1", part: "turn", turn });

  it("tags them as sounds on a model that takes sounds, and counts them as sounds", () => {
    const { doc, takes } = talk();
    const picks = [{ asset: "mara" }, voice, line(0)];
    expect(refTags(doc, takes, picks, LIM).map((t) => t.label)).toEqual([
      "Picture 1",
      "Audio 1",
      "Audio 2",
    ]);
    expect(refTags(doc, takes, picks).map((t) => t.kind)).toEqual(["image", "image", "image"]);
    expect(countLine(doc, takes, picks, LIM)).toBe(
      "3 of 12 · 1 picture (of 9), 2 sounds · 3.0 s of 15 s sound",
    );
    expect(new Set([{ asset: "mara" }, voice, line(0), line(1)].map(refKey)).size).toBe(4);
  });

  it("says a line with no take and an asset with no voice", () => {
    const { doc, takes } = talk();
    expect(refLimit(doc, takes, [{ asset: "mara" }, voice, line(0)], LIM)).toBeUndefined();
    expect(refLimit(doc, takes, [{ asset: "mara" }, line(1)], LIM)).toBe(
      "Good morning's line 2 has no take to use yet: run it first, or take it off.",
    );
    expect(refLimit(doc, takes, [{ asset: "umbrella", part: "voice" }], LIM)).toBe(
      "Red umbrella has no voice: design one first, or pick one of Red umbrella's lines.",
    );
  });

  it("+ offers each voice and each line; the menus add them to a shot", () => {
    const { doc, takes, v1 } = talk();
    const picker = items(pickItems(doc, takes, "s2", [], vi.fn()));
    expect(picker.find((x) => x.label === "Mara · voice")).toBeTruthy();
    expect(picker.some((x) => x.label === "Red umbrella · voice")).toBe(false);
    expect(picker.find((x) => x.label === "Good morning, everyone… · Mara")?.off).toBeUndefined();
    expect(picker.find((x) => x.label === "Bye · Mara")?.off).toBe("No take yet");

    const a = { ...act(), doc, takes };
    const s2 = doc.blocks.find((b) => b.id === "s2")!;
    const use = find(assetMenu(a, doc.assets[0]).items, "Use voice as reference in");
    const row = items(use.items!).find((x) => x.label === s2.name)!;
    expect(row.id).toBe("block.use_as_reference.voice.s2");
    row.onPick!();
    expect(a.edit.mock.calls[0][0].set.request.refs.at(-1)).toEqual(voice);
    const umbrella = doc.assets.find((x) => x.id === "umbrella")!;
    expect(items(assetMenu(a, umbrella).items).some((x) => x.label.startsWith("Use voice"))).toBe(
      false,
    );

    const on = { up: vi.fn(), down: vi.fn(), remove: vi.fn() };
    const m = turnMenu(0, 2, on, lineReferenceItem(a, v1, 0));
    items(find(m.items, "Use as reference in").items!).find((x) => x.label === s2.name)!.onPick!();
    expect(a.edit.mock.calls[1][0].set.request.refs.at(-1)).toEqual(line(0));
    expect(lineReferenceItem(a, v1, 1)).toBeNull(); // no take yet
  });
});

// A frame's panel as a reference shows that panel's own picture, not the frame's shown take (owner, 2026-12-13:
// "fix the thumbnail strip": Pictures 5-9 all showed panel 1).
describe("artOf: panel references", () => {
  it("shows each panel's own take", async () => {
    const { artOf } = await import("@/components/magic/references");
    const d = sampleBoard().doc;
    const f = d.blocks[0];
    f.request = {
      ...f.request,
      panels: [
        { id: "p1", action: "a", length: 24, takes: { film: "t1" } },
        { id: "p2", action: "b", length: 24, takes: { film: "t2" } },
      ],
    } as typeof f.request;
    const takes = {
      t1: { status: "done", art: "url(one)" },
      t2: { status: "done", art: "url(two)" },
    } as never;
    const art = (panel: string) => artOf(d, takes, { block: f.id, part: "panel", panel } as Ref);
    expect(art("p1")).not.toBe(art("p2"));
  });
});
