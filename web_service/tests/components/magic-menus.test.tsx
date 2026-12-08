// @vitest-environment jsdom
// Magic's right-click menus (MagicBoard frame 10): the items per thing, in the board's order, what is greyed and why,
// and the op each pick sends; one menu opened through the shared menu.
import { afterEach, describe, expect, it, vi } from "vitest";
import { why } from "./why";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { closeMenu, openMenu, type Item, type MenuItem } from "@/components/context-menu";
import {
  assetMenu,
  blockMenu,
  emptyMenu,
  joinMenu,
  laneMenu,
  panelMenu,
  multiMenu,
  sectionMenu,
  soundMenu,
  tieMenu,
  turnMenu,
  effectMenu,
  viewMenu,
  stageMenu,
  type Act,
} from "@/components/magic/menus";
import { joins, type Block, type Doc, type Lane } from "@/lib/magic";
import { sampleBoard } from "@/lib/magic-fixture";

afterEach(() => {
  act(closeMenu);
  cleanup();
});

function actOn(
  over: Partial<Act> = {},
): Act & { edit: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> } {
  const { doc, takes } = sampleBoard();
  return {
    doc,
    takes,
    mode: "insert",
    playhead: 10 * 24,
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
    ...over,
  } as Act & { edit: ReturnType<typeof vi.fn>; run: ReturnType<typeof vi.fn> };
}
const block = (d: Doc, id: string) => d.blocks.find((b) => b.id === id)!;
/** studio's models (API 1.85): music and sound, MMAudio takes a shot's video */
const MODELS: Act["models"] = (k) =>
  k === "music"
    ? [
        { id: "minimax-music3", name: "MiniMax Music 3", video: false },
        { id: "ace-step-music", name: "ACE-Step 1.5", video: false },
      ]
    : k === "sound"
      ? [
          { id: "sa3-sound", name: "Stable Audio 3 Small-SFX", video: false },
          { id: "mmaudio-sound", name: "MMAudio", video: true },
        ]
      : [];
/** the menu's labels, "-" for a separator */
const labels = (items: Item[]) =>
  items.filter((x): x is MenuItem | "-" => !!x).map((x) => (x === "-" ? "-" : x.label));
const item = (items: Item[], label: string) =>
  items.find((x): x is MenuItem => !!x && x !== "-" && x.label === label)!;

describe("a block's menu, by kind", () => {
  it("a shot: Open, Run with its estimate, … Delete last and red", () => {
    const a = actOn();
    const m = blockMenu(a, block(a.doc, "s2"));
    expect(m.title).toBe("Shot 2 · umbrella");
    // the shared group order (Menus 1.2): Open; Run; Take; Edit in time; Links; Turn off · Delete
    expect(labels(m.items)).toEqual([
      "Open",
      "-",
      "Run",
      "Run up to here",
      "-",
      "What went in",
      "Compare takes",
      "Upscale…",
      "Pin take",
      "-",
      "Split at playhead",
      "Duplicate",
      "Fit",
      "Time",
      "Add effect",
      "-",
      "Tie to",
      "Make sound from video",
      "Use as reference in",
      "Look",
      "Use last frame in a new shot",
      "-",
      "Turn off",
      "Delete",
    ]);
    expect(item(m.items, "Run").meta).toBe("≈ 1:50");
    expect(item(m.items, "Delete").danger).toBe(true);
    // plan 39 phase H: a sound under the shot, tied to it, made from its video on a model that takes one, then run
    expect(item(m.items, "Make sound from video").off).toBe("No sound model takes a video");
    const withModels = actOn({ models: MODELS, runWhenAdded: vi.fn() });
    const make = item(
      blockMenu(withModels, block(withModels.doc, "s2")).items,
      "Make sound from video",
    );
    expect(make.off).toBeUndefined();
    make.onPick!();
    const [add, link] = withModels.edit.mock.calls[0][0];
    expect(add).toMatchObject({
      op: "add",
      mode: "overwrite",
      block: {
        lane: "sound",
        kind: "sound",
        request: { kind: "sound", model: "mmaudio-sound", from: "s2" },
      },
    });
    expect(link).toEqual({ op: "link", block: add.block.id, to: ["s2"] });
    expect(withModels.runWhenAdded).toHaveBeenCalledWith(add.block.id);
    item(m.items, "Split at playhead").onPick!();
    expect(a.edit).toHaveBeenCalledWith({ op: "split", id: "s2", at: 240 });
    item(m.items, "Delete").onPick!();
    expect(a.edit).toHaveBeenLastCalledWith({ op: "delete", ids: ["s2"], mode: "insert" });
    // a pinned shot unpins
    expect(labels(blockMenu(a, block(a.doc, "s1")).items)).toContain("Unpin take");
  });

  it("a line: Play, Voice ›, Go to its shot, Fit to shot, Unlink, Move to lane ›", () => {
    const a = actOn();
    const m = blockMenu(a, block(a.doc, "v2"));
    expect(labels(m.items)).toEqual([
      "Open",
      "What went in",
      "Run",
      "Play",
      "Voice",
      "-",
      "Level",
      "Time",
      "-",
      "Fade in…",
      "Fade out…",
      "Remove fades",
      "-",
      "Go to Shot 2",
      "Fit to shot",
      "Unlink",
      "-",
      "Duplicate",
      "Move to lane",
      "Turn off",
      "-",
      "Delete",
    ]);
    expect(item(m.items, "Run").meta).toBe("≈ 12 s");
    item(m.items, "Unlink").onPick!();
    expect(a.edit).toHaveBeenCalledWith({ op: "unlink", block: "v2" });
    item(m.items, "Go to Shot 2").onPick!();
    expect(a.select).toHaveBeenCalledWith(["s2"]);
  });

  it("music and sound can't run before Create's Music and Sound", () => {
    const a = actOn();
    const music = blockMenu(a, block(a.doc, "m1"));
    expect(labels(music.items)).toEqual([
      "Open",
      "What went in",
      "Run",
      "Play",
      "Model",
      "Use as reference in",
      "-",
      "Level",
      "Time",
      "-",
      "Fade in…",
      "Fade out…",
      "Crossfade into next",
      "Remove fades",
      "-",
      "Tie to",
      "Fit to shots",
      "Unlink",
      "-",
      "Duplicate",
      "Move to lane",
      "Turn off",
      "-",
      "Delete",
    ]);
    expect(item(music.items, "Run").off).toBeUndefined();
    // Model ›: studio's music models, the default checked while the block names none
    expect(item(music.items, "Model").off).toBe("No music model on any host");
    const withModels = actOn({ models: MODELS });
    const models = item(blockMenu(withModels, block(withModels.doc, "m1")).items, "Model")
      .items as MenuItem[];
    expect(models.map((x) => x.label)).toEqual(["MiniMax Music 3", "ACE-Step 1.5"]);
    models[1].onPick!();
    expect(withModels.edit.mock.calls[0][0].set.request.model).toBe("ace-step-music");
    const tie = item(music.items, "Tie to").items as MenuItem[];
    expect(tie.at(-1)).toMatchObject({ label: "Shots 1–3", checked: true });
    const sound = blockMenu(a, block(a.doc, "x2"));
    expect(labels(sound.items)).toContain("Make from Shot 2 video");
    const sa = actOn({ models: MODELS });
    item(blockMenu(sa, block(sa.doc, "x2")).items, "Make from Shot 2 video").onPick!();
    expect(sa.edit.mock.calls[0][0].set.request).toMatchObject({
      from: "s2",
      model: "mmaudio-sound",
    });
    expect(sa.run).toHaveBeenCalledWith(["x2"]);
  });

  it("a storyboard frame: Draw panels, Animatic, Look ›, Generate from board (greyed once a shot is made from it)", () => {
    const a = actOn();
    const f1 = blockMenu(a, block(a.doc, "f1"));
    expect(labels(f1.items)).toEqual([
      "Open",
      "Draw panels",
      "Animatic",
      "Look",
      "Use as reference in",
      "Fit",
      "-",
      "Generate from board",
      "-",
      "Duplicate",
      "Turn off",
      "-",
      "Delete",
    ]);
    expect(item(f1.items, "Generate from board").off).toBe("Shot 1 · bus stop is made from it");
    // without the board's Generate from board (the fake mode's menus alone) it is greyed
    expect(item(blockMenu(a, block(a.doc, "f3")).items, "Generate from board").off).toBeTruthy();
    const fromBoard = vi.fn();
    const animatic = vi.fn();
    const draw = vi.fn();
    const b = actOn({ fromBoard, animatic, draw });
    const f3 = blockMenu(b, block(b.doc, "f3"));
    item(f3.items, "Generate from board").onPick!();
    expect(fromBoard).toHaveBeenCalledWith("f3");
    item(f3.items, "Animatic").onPick!();
    expect(animatic).toHaveBeenCalledWith("f3");
    item(f3.items, "Draw panels").onPick!();
    expect(draw).toHaveBeenCalledWith("f3");
    // Look › Sketch: the frame's look
    const look = item(f3.items, "Look").items!;
    // API 1.127 (Own Look): Film, Sketch, then Board / Own / Off after a divider
    expect(look.map((x) => (x as { checked?: boolean }).checked)).toEqual([
      true,
      false,
      undefined,
      true,
      false,
      false,
    ]);
    (look[1] as { onPick: () => void }).onPick();
    expect(b.edit).toHaveBeenCalledWith({
      op: "block",
      id: "f3",
      set: { request: { ...block(b.doc, "f3").request, look: "sketch" } },
    });
  });

  it("What went in on a shot and a panel (plan 54): its take's Made with, or what it would send", () => {
    const whatWentIn = vi.fn();
    const a = actOn({ whatWentIn });
    item(blockMenu(a, block(a.doc, "s2")).items, "What went in").onPick!();
    expect(whatWentIn).toHaveBeenLastCalledWith("s2");
    item(panelMenu(a, block(a.doc, "f1"), "p2").items, "What went in").onPick!();
    expect(whatWentIn).toHaveBeenLastCalledWith("f1", "p2");
    expect(item(blockMenu(a, block(a.doc, "s2")).items, "What went in").off).toBeUndefined();
    // a panel not drawn yet has none (it sends its frame's run, not its own)
    const f1 = block(a.doc, "f1");
    const undrawn = {
      ...f1,
      request: { ...f1.request, panels: f1.request.panels!.map((p) => ({ ...p, takes: {} })) },
    };
    expect(labels(panelMenu(a, undrawn, "p2").items)).not.toContain("What went in");
  });

  it("a panel: Open, Redraw, Move earlier / later, Use as first / last frame in ›, Delete (API 1.127)", () => {
    const draw = vi.fn();
    const a = actOn({ draw });
    const f1 = block(a.doc, "f1");
    const ps = f1.request.panels!;
    const first = panelMenu(a, f1, "p1");
    expect(first.title).toBe("Frame 1 · panel 1");
    expect(labels(first.items)).toEqual([
      "Open",
      "What went in",
      "Redraw",
      "Move earlier",
      "Move later",
      "-",
      "Use as first frame in",
      "Use as last frame in",
      "-",
      "Delete",
    ]);
    expect(item(first.items, "Move earlier").off).toBe("It is the first");
    expect(item(panelMenu(a, f1, "p6").items, "Move later").off).toBe("It is the last");
    item(first.items, "Redraw").onPick!();
    expect(draw).toHaveBeenCalledWith("f1", ["p1"]);
    item(first.items, "Move later").onPick!();
    expect(
      a.edit.mock.calls[0][0].set.request.panels.map((p: { id: string }) => p.id).slice(0, 2),
    ).toEqual(["p2", "p1"]);
    // Delete: the next panel takes its length; greyed on the only panel
    item(first.items, "Delete").onPick!();
    const after = a.edit.mock.calls[1][0].set.request.panels;
    expect(after).toHaveLength(5);
    expect(after[0]).toMatchObject({ id: "p2", length: ps[0].length + ps[1].length });
    const one = { ...f1, request: { ...f1.request, panels: [{ id: "p1", length: f1.length }] } };
    expect(item(panelMenu(a, one, "p1").items, "Delete").off).toBe("A frame keeps one panel");
    // Use as first frame in › a shot: its first is the panel (its Film take)
    const shots = item(first.items, "Use as first frame in").items!;
    (
      shots.find((x) => (x as { label?: string }).label === "Shot 2 · umbrella") as {
        onPick: () => void;
      }
    ).onPick();
    expect(a.edit.mock.calls[2][0]).toMatchObject({
      op: "block",
      id: "s2",
      set: { request: { first: { block: "f1", part: "panel", panel: "p1" } } },
    });
  });

  it("several selected blocks get the several menu", () => {
    const a = actOn({ sel: ["s1", "s2", "s3"] });
    const m = blockMenu(a, block(a.doc, "s2"));
    expect(m.title).toBe("3 blocks");
    expect(labels(m.items)).toEqual([
      "Run 3",
      "Move to lane",
      "Align",
      "Fit",
      "Time",
      "Add effect",
      "Duplicate",
      "Turn off",
      "-",
      "Delete 3",
    ]);
    expect(item(m.items, "Run 3").meta).toBe("≈ 6 min");
    expect(
      multiMenu(actOn(), ["s1", "v1"]).items.find(
        (x) => x && x !== "-" && x.label === "Move to lane",
      ),
    ).toMatchObject({
      off: "Pick blocks from one lane",
    });
    // plan 62 (MD12, open point 14): Align starts each block where the first selected one starts, one a lane
    expect(item(m.items, "Align").off).toBe("Pick one block a lane");
    const two = actOn({ sel: ["v1", "s1"] });
    const [v1, s1] = [block(two.doc, "v1"), block(two.doc, "s1")];
    const align = item(multiMenu(two, ["v1", "s1"]).items, "Align");
    if (v1.at === s1.at) expect(align.off).toBe("Already aligned");
    else {
      align.onPick!();
      expect(two.edit).toHaveBeenCalledWith([
        { op: "move", ids: ["s1"], dt: v1.at - s1.at, mode: "insert" },
      ]);
    }
  });
});

describe("the other things on the board", () => {
  it("a lane header", () => {
    const a = actOn();
    const lines = a.doc.lanes.find((l) => l.id === "lines")!;
    const m = laneMenu(a, lines);
    expect(m.title).toBe("Lane · Mara's lines");
    expect(labels(m.items)).toEqual([
      "Rename",
      "Add here",
      "Run lane",
      "Default kind",
      "-",
      "Move up",
      "Move down",
      "Hide",
      "Turn off lane",
      "New lane below",
      "-",
      "Delete lane",
    ]);
    expect(item(m.items, "Delete lane").meta).toBe("2 blocks");
    item(m.items, "Hide").onPick!();
    expect(a.edit).toHaveBeenCalledWith({ op: "lane", id: "lines", set: { hidden: true } });
    expect(item(laneMenu(a, a.doc.lanes[0]).items, "Move up").off).toBe("It's the first lane");
  });

  it("the empty lane at a time: Add, its own kind, Paste, From Gallery, Playhead here (MD19)", () => {
    const a = actOn();
    const l7 = a.doc.lanes.find((l) => l.id === "l7")!;
    const m = emptyMenu(a, l7, 18 * 24);
    expect(m.title).toBe("Lane 7 · at 0:18");
    expect(labels(m.items)).toEqual([
      "Add",
      "Video",
      "-",
      "Paste",
      "From Gallery",
      "Playhead here",
    ]);
    expect(item(m.items, "Paste").off).toBe("Copy a block first");
    item(m.items, "Video").onPick!();
    expect(a.add).toHaveBeenCalledWith("l7", 432, "video");
    item(m.items, "Add").onPick!();
    expect(a.add).toHaveBeenCalledWith("l7", 432);
  });

  it("an asset, a join, a tie mark and an effect badge", () => {
    const a = actOn();
    const mara = assetMenu(a, a.doc.assets[0]);
    expect(mara.title).toBe("@mara");
    expect(item(mara.items, "Show where used").meta).toBe("7");
    expect(item(mara.items, "Delete").meta).toBe("used in 7");

    const [, dis] = joins(a.doc, "shots");
    const j = joinMenu(a, dis);
    expect(j.title).toBe("Join · Shot 1 → Shot 2");
    expect(labels(j.items)).toEqual([
      "Cut",
      "Dissolve",
      "Fade",
      "Wipe",
      "Morph",
      "-",
      "Length",
      "Remove",
    ]);
    expect(item(j.items, "Dissolve")).toMatchObject({ checked: true, meta: "0.5 s" });
    expect(item(j.items, "Morph").meta).toBe("generated");
    item(j.items, "Remove").onPick!();
    expect(a.edit).toHaveBeenCalledWith({ op: "transition", between: ["s1", "s2"], kind: "cut" });

    const t = tieMenu(a, a.doc.links[1]);
    expect(t.title).toBe("Tie · Line 2 → Shot 2");
    expect(labels(t.items)).toEqual(["Go to Shot 2", "Tie to", "Fit to shot", "-", "Unlink"]);

    const fx = effectMenu(a, block(a.doc, "s2"), 0);
    expect(fx.title).toBe("Grade · warm");
    expect(labels(fx.items)).toEqual(["Edit", "Turn off", "Copy to selected", "-", "Remove"]);
    item(fx.items, "Turn off").onPick!();
    expect(a.edit).toHaveBeenLastCalledWith({
      op: "effect_set",
      id: "s2",
      index: 0,
      effect: { name: "Grade · warm", params: { temperature: 12, contrast: 4 }, off: true },
    });
  });

  it("opens in the shared menu with its header, estimate and greyed reason", () => {
    const a = actOn({ runOff: "Runs come with the standard request" });
    const m = blockMenu(a, block(a.doc, "m1"));
    render(
      <button type="button" onContextMenu={(e) => openMenu(e, m)}>
        music
      </button>,
    );
    fireEvent.contextMenu(screen.getByText("music"), { button: 2, clientX: 10, clientY: 10 });
    const menu = screen.getByRole("menu", { name: "Soft rain theme" });
    expect(menu).toBeTruthy();
    const run = screen.getByRole("menuitem", { name: /Run/ });
    expect(run.getAttribute("aria-disabled")).toBe("true");
    expect(why(run)).toBe("Runs come with the standard request");
    expect(screen.getByRole("menuitem", { name: /Delete/ }).className).toContain("danger");
  });
});

describe("phase E: assets, views and the Gallery", () => {
  it("an asset: Open, Make sheet (no views, API 1.127), Import a view, Rename", () => {
    const openAsset = vi.fn();
    const views = vi.fn();
    const importTo = vi.fn();
    const a = actOn({ openAsset, views, importTo });
    const mara = assetMenu(a, a.doc.assets[0]);
    expect(labels(mara.items)).toEqual([
      "Open",
      "Use as reference in",
      "Use voice as reference in", // API 1.120: Mara has a voice
      "Show where used",
      "Copy @mara",
      "Make sheet",
      "Voice",
      "Import a view",
      "Rename",
      "-",
      "Delete",
    ]);
    item(mara.items, "Open").onPick!();
    expect(openAsset).toHaveBeenCalledWith("mara");
    expect(item(mara.items, "Make sheet").meta).toBeUndefined();
    item(mara.items, "Make sheet").onPick!();
    expect(views).toHaveBeenCalledWith("mara", []);
    item(mara.items, "Import a view").onPick!();
    expect(importTo).toHaveBeenCalledWith("mara");
    // without runs Make sheet is greyed with why
    expect(item(assetMenu(actOn(), a.doc.assets[0]).items, "Make sheet").off).toBe(
      "Runs come with the standard request",
    );
  });

  it("a view on the sheet: Rename view, Make it the first, Take off the sheet", () => {
    const a = actOn();
    const x = { ...a.doc.assets[0], views: { "mara-2": "Side" } };
    const m = viewMenu(a, x, "mara-2");
    expect(m.title).toBe("@mara · Side");
    expect(labels(m.items)).toEqual([
      "Rename view",
      "Make it the first",
      "-",
      "Take off the sheet",
    ]);
    item(m.items, "Make it the first").onPick!();
    expect(a.edit).toHaveBeenLastCalledWith({
      op: "asset",
      id: "mara",
      set: { sheet: ["mara-2", "mara-1", "mara-3", "mara-4", "mara-5", "mara-6"] },
    });
    expect(item(viewMenu(a, x, "mara-1").items, "Make it the first").off).toBe("It's the first");
    item(m.items, "Take off the sheet").onPick!();
    expect(a.edit.mock.lastCall![0].set.sheet).not.toContain("mara-2");
  });

  it("a sheet (API 1.127): Open, Make again, Make it the first, Take off; never renamed or a frame", () => {
    const views = vi.fn();
    const a = actOn({ views });
    const x = { ...a.doc.assets[0], views: { "mara-1": "Turnaround" } };
    const m = viewMenu(a, x, "mara-1", () => undefined);
    expect(labels(m.items)).toEqual([
      "Open full screen",
      "-",
      "Make again",
      "Make it the first",
      "-",
      "Take off the sheet",
    ]);
    expect(m.items.flatMap((i) => (i && typeof i === "object" ? [i.id] : []))).toEqual([
      "sheet.open",
      "sheet.remake",
      "sheet.first",
      "sheet.remove",
    ]);
    item(m.items, "Make again").onPick!();
    expect(views).toHaveBeenCalledWith("mara", [], { first: true });
  });

  it("the empty lane's From Gallery adds the take as a block at the point, pinned", () => {
    const gallery = vi.fn();
    const a = actOn({ gallery });
    const l7 = a.doc.lanes.find((l) => l.id === "l7")!;
    item(emptyMenu(a, l7, 18 * 24).items, "From Gallery").onPick!();
    expect(gallery.mock.calls[0][0]).toMatchObject({ kind: null, max: 1 });
    gallery.mock.calls[0][0].onPick([{ id: "t-v", kind: "video", duration: 2, title: "Rain" }]);
    expect(a.edit).toHaveBeenCalledWith({
      op: "add",
      mode: "insert",
      block: expect.objectContaining({
        lane: "l7",
        at: 432,
        length: 48,
        kind: "video",
        name: "Rain",
        takes: ["t-v"],
        pinned: "t-v",
      }),
    });
    // a voice lane asks for audio
    const lines = a.doc.lanes.find((l) => l.id === "lines")!;
    item(emptyMenu(a, lines, 0).items, "From Gallery").onPick!();
    expect(gallery.mock.calls[1][0].kind).toBe("audio");
    expect(item(emptyMenu(actOn(), l7, 0).items, "From Gallery").off).toBe(
      "The Gallery is in studio",
    );
  });
});

// API 1.89 (plan 39 gaps): Compare takes, a sound's Loop, a dialogue that runs, its lines' and a song's sections' menus.
describe("the gaps' menus", () => {
  it("Compare takes opens the compare; off with fewer than two takes", () => {
    const compare = vi.fn();
    const a = actOn({ compare });
    const s2 = block(a.doc, "s2");
    s2.takes = s2.takes.filter((id) => a.takes[id]?.status === "done").slice(0, 1);
    expect(item(blockMenu(a, s2).items, "Compare takes").off).toBe("Only one take yet");
    s2.takes = [...s2.takes, s2.takes[0] + "b"];
    a.takes[s2.takes[1]] = { ...a.takes[s2.takes[0]], id: s2.takes[1] };
    item(blockMenu(a, s2).items, "Compare takes").onPick!();
    expect(compare).toHaveBeenCalledWith("s2");
  });
  it("an audio block's level: one row, −60 to +12 dB, set with a value (Menus 1.8, API 1.101)", () => {
    const a = actOn();
    const x2 = block(a.doc, "x2");
    const level = () => item(blockMenu(a, x2).items, "Level");
    expect(level().meta).toBe("0 dB");
    expect(level().seconds).toMatchObject({ min: -60, max: 12, unit: "dB", slider: { reset: 0 } });
    level().seconds!.onSet(-3);
    expect(a.edit).toHaveBeenLastCalledWith({ op: "block", id: "x2", set: { gain_db: -3 } });
    x2.gain_db = 12;
    expect(level().meta).toBe("+12 dB");
    level().seconds!.onSet(0);
    expect(a.edit).toHaveBeenLastCalledWith({ op: "block", id: "x2", set: { gain_db: 0 } });
  });
  it("a sound's Loop toggles it; off for a sound from a shot's video", () => {
    const a = actOn();
    const x2 = block(a.doc, "x2");
    x2.request = { kind: "sound", prompt: "rain" };
    item(blockMenu(a, x2).items, "Loop").onPick!();
    expect(a.edit.mock.calls[0][0].set.request.loop).toBe(true);
    x2.request = { kind: "sound", from: "s2" };
    expect(item(blockMenu(a, x2).items, "Loop").off).toBe("Not with a shot's video");
  });
  it("a dialogue runs; its lines move and go; a section puts the playhead there", () => {
    const a = actOn();
    const v = a.doc.blocks.find((b) => b.kind === "voice")!;
    v.request = { kind: "voice", turns: [{ speaker: "mara", text: "Hi." }] };
    expect(item(blockMenu(a, v).items, "Run").off).toBeUndefined();
    expect(item(blockMenu(a, v).items, "Voice").off).toBe("Each line has its speaker: Open");
    const on = { up: vi.fn(), down: vi.fn(), remove: vi.fn() };
    const m = turnMenu(0, 2, on);
    expect(labels(m.items)).toEqual(["Move up", "Move down", "-", "Remove line"]);
    expect(item(m.items, "Move up").off).toBe("It's the first line");
    item(m.items, "Remove line").onPick!();
    expect(on.remove).toHaveBeenCalled();
    item(sectionMenu(a, v, "chorus", 48).items, "Playhead here").onPick!();
    expect(a.seek).toHaveBeenCalledWith(48);
  });
});

describe('Stop runs (owner, 2026-11-27: "yes build it")', () => {
  it("a running block has Stop where Run was, its progress on the right; it stops that block", () => {
    const stop = vi.fn();
    const a = actOn({ stop });
    const m = blockMenu(a, block(a.doc, "s2"));
    expect(labels(m.items).slice(0, 4)).toEqual(["Open", "-", "Stop", "Run up to here"]);
    expect(item(m.items, "Stop").meta).toBe("62%");
    item(m.items, "Stop").onPick!();
    expect(stop).toHaveBeenCalledWith(["s2"]);
    // not running: Run as before
    expect(labels(blockMenu(a, block(a.doc, "s1")).items)[2]).toBe("Run");
  });
  it("a running frame has Stop where Draw panels was; with no way to stop, Run stays", () => {
    const a = actOn({ stop: vi.fn() });
    const f = a.doc.blocks.find((b) => b.kind === "frame")!;
    a.takes = {
      ...a.takes,
      fr: { id: "fr", block: f.id, status: "running", progress: 10, inputs: "" },
    };
    expect(labels(blockMenu(a, f).items)[1]).toBe("Stop");
    expect(labels(blockMenu({ ...a, stop: undefined }, f).items)[1]).toBe("Draw panels");
    expect(labels(blockMenu(actOn(), block(a.doc, "s2")).items)[2]).toBe("Run");
  });
});

describe("sound and Turn off (API 1.115, SoundAndDisable frame 6)", () => {
  it("a shot with sound: Sound › with Mute, the level and Detach sound", () => {
    const a = actOn();
    const s1 = block(a.doc, "s1");
    (a.takes[s1.pinned!] as { has_audio?: boolean }).has_audio = true;
    const m = blockMenu(a, s1);
    const sound = item(m.items, "Sound");
    expect(labels(sound.items!)).toEqual(["Mute sound", "Level", "-", "Detach sound", "Revoice…"]);
    item(sound.items!, "Mute sound").onPick!();
    expect(a.edit).toHaveBeenCalledWith({ op: "block", id: "s1", set: { mute: true } });
    item(sound.items!, "Detach sound").onPick!();
    expect(a.edit).toHaveBeenCalledWith([{ op: "detach", id: "s1" }]);
    // a take without sound has no Sound ›
    expect(labels(blockMenu(a, block(a.doc, "s3")).items)).not.toContain("Sound");
  });
  it("Sound › Revoice… (API 1.123): opens the dialog; greyed No sound, Turned off, Put sound back first, No Revoice model", () => {
    const revoice = vi.fn();
    const a = actOn({ revoice, revoiceFlows: ["echo-revoice"] });
    const s1 = block(a.doc, "s1") as Block & { off?: boolean };
    const t = a.takes[s1.pinned!] as { has_audio?: boolean };
    t.has_audio = true;
    const row = () => item(soundMenu(a, s1).items, "Revoice…");
    expect(row().off).toBeUndefined();
    row().onPick!();
    expect(revoice).toHaveBeenCalledWith("s1");
    // the strip's own menu has the same row
    expect(labels(soundMenu(a, s1).items)).toContain("Revoice…");
    expect(item(soundMenu({ ...a, revoiceFlows: ["ltx-video"] }, s1).items, "Revoice…").off).toBe(
      "No Revoice model: Models",
    );
    // unknown yet: not greyed (the scan's 409 says why)
    expect(item(soundMenu({ ...a, revoiceFlows: null }, s1).items, "Revoice…").off).toBeUndefined();
    t.has_audio = false;
    expect(row().off).toBe("No sound in this take");
    t.has_audio = true;
    // detached: muted, a sound block tied to it shows its take
    a.doc.blocks.push({
      ...s1,
      id: "snd",
      kind: "sound",
      lane: s1.lane,
      name: "Shot 1 · sound",
      takes: [s1.pinned!],
      pinned: s1.pinned,
      mute: undefined,
    } as Block);
    a.doc.links.push({ block: "snd", to: ["s1"] } as Doc["links"][number]);
    const muted = { ...s1, mute: true } as Block;
    expect(item(soundMenu(a, muted).items, "Revoice…").off).toBe("Put sound back first");
    s1.off = true;
    expect(row().off).toBe("Turned off");
    expect(row().onPick).toBeUndefined();
  });
  it("an off shot: Run greyed Turned off, Turn on; an off lane's block turns its lane on", () => {
    const a = actOn();
    const s2 = block(a.doc, "s2") as Block & { off?: boolean };
    s2.off = true;
    const m = blockMenu(a, s2);
    expect(labels(m.items)).toEqual([
      "Open",
      "What went in",
      "Run",
      "Play",
      "Turn on",
      "-",
      "Delete",
    ]);
    expect(item(m.items, "Run").off).toBe("Turned off");
    item(m.items, "Turn on").onPick!();
    expect(a.edit).toHaveBeenCalledWith([{ op: "block", id: "s2", set: { off: null } }]);
    const lines = a.doc.lanes.find((l) => l.id === "lines") as Lane & { off?: boolean };
    lines.off = true;
    expect(labels(blockMenu(a, block(a.doc, "v1")).items)).toContain("Turn on lane");
    expect(item(laneMenu(a, lines).items, "Run lane").off).toBe("Turned off");
    expect(labels(laneMenu(a, lines).items)).toContain("Turn on lane");
  });
});

describe("the script (API 1.127, plan 51 phase 4, Preproduction frame 8)", () => {
  const scriptLane: Lane = { id: "script", name: "Script", role: "script" };
  const scene: Block = {
    id: "sc1",
    lane: "script",
    at: 0,
    length: 96,
    kind: "scene",
    name: "Scene 1",
    request: {
      kind: "scene",
      heading: "EXT. BUS STOP – NIGHT",
      text: "Rain.",
      refs: [{ asset: "mara" }],
    },
    takes: [],
    effects: [],
  };
  const scripted = (over: Partial<Act> = {}) => {
    const a = actOn();
    return actOn({
      doc: { ...a.doc, lanes: [scriptLane, ...a.doc.lanes], blocks: [scene, ...a.doc.blocks] },
      ...over,
    });
  };

  it("a scene: Break down (the Assistant), Make frames, Edit script, Delete", () => {
    const breakDown = vi.fn();
    const a = scripted({ breakDown });
    const m = blockMenu(a, scene);
    expect(labels(m.items)).toEqual([
      "Break down",
      "Make frames",
      "Edit script",
      "Look",
      "-",
      "Delete",
    ]);
    item(m.items, "Break down").onPick!();
    expect(breakDown).toHaveBeenCalledWith("sc1");
    expect(item(blockMenu(scripted(), scene).items, "Break down").off).toBe("Needs the Assistant");
    // the sample's frames lie under it: Make frames says so
    expect(item(m.items, "Make frames").off).toBe("It has frames already.");
    item(m.items, "Edit script").onPick!();
    expect(a.open).toHaveBeenCalledWith("sc1");
  });

  it("the Script lane: Rename, Import script, Hide, Delete; its empty space adds a scene", () => {
    const importScript = vi.fn();
    const a = scripted({ importScript });
    expect(labels(laneMenu(a, scriptLane).items)).toEqual([
      "Rename",
      "Import script…",
      "Hide",
      "-",
      "Delete lane",
    ]);
    const e = emptyMenu(a, scriptLane, 48);
    expect(labels(e.items)).toEqual(["Add scene", "Import script…", "-", "Playhead here"]);
    item(e.items, "Add scene").onPick!();
    expect(a.add).toHaveBeenCalledWith("script", 48, "scene");
    item(e.items, "Import script…").onPick!();
    expect(importScript).toHaveBeenCalled();
  });
});

describe("a stage's menu (plan 62 MD1)", () => {
  it("Open goes to its page; Run this stage makes the sheets left, and says why when there is nothing", () => {
    const a = actOn({ stage: vi.fn(), views: vi.fn() });
    a.doc.assets = a.doc.assets.map((x, i) => (i ? x : { ...x, sheet: [], views: {} }));
    const m = stageMenu(a, "sheets");
    expect(m.title).toBe("Sheets");
    item(m.items, "Open").onPick!();
    expect(a.stage).toHaveBeenCalledWith("sheets");
    const run = item(m.items, "Run this stage");
    expect(run.off).toBeUndefined();
    run.onPick!();
    expect(a.views).toHaveBeenCalledWith(a.doc.assets[0].id, []);
    expect(item(stageMenu(a, "look").items, "Run this stage").off).toBe("Nothing to run");
    expect(
      item(stageMenu(actOn({ views: null }), "sheets").items, "Run this stage").off,
    ).toBeTruthy();
  });
});
