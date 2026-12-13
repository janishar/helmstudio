// @vitest-environment jsdom
// A test fails when something has no Assistant twin (plan 46 §4, phase 2: Magic and the Timeline): every menu builder,
// called over fixture boards in each item state (greyed, ticked, submenus, a block off, a shot with sound), returns
// items that all have a hand-written id, each id is listed under its screen in actions.json `items`, and each listed
// id is reachable from some builder (no stale ids). `press` on a greyed item answers its own reason; one that spends
// ends at a card and nothing runs before its Yes.
import { describe, expect, it, vi } from "vitest";
import { coverage } from "./coverage";
import type { Item } from "@/components/context-menu";
import {
  assetMenu,
  boxMenu,
  colourMenu,
  stageMenu,
  lookMenu,
  moodMenu,
  blockMenu,
  effectMenu,
  emptyMenu,
  historyMenu,
  joinMenu,
  laneMenu,
  layoutMenu,
  panelMenu,
  multiMenu,
  proposalMenu,
  runMenu,
  sectionMenu,
  sendMenu,
  snapshotMenu,
  soundMenu,
  takeMenu,
  tieMenu,
  turnMenu,
  viewMenu,
  type Act,
} from "@/components/magic/menus";
import { magicMenu, magicPress } from "@/components/magic/press";
import { asked, type Asked, type Outcome } from "@/lib/assistant";
import { joins, type Doc } from "@/lib/magic";
import { sampleBoard } from "@/lib/magic-fixture";
import { kindSpec } from "@/lib/magic-sheet";
import type { S } from "@/lib/api";

const MODELS: Act["models"] = (k) =>
  k === "music"
    ? [{ id: "minimax-music3", name: "MiniMax Music 3", video: false }]
    : k === "sound"
      ? [{ id: "mmaudio-sound", name: "MMAudio", video: true }]
      : [{ id: "ltx-2.5", name: "LTX-2.5", video: false }];

export function actOn(over: Partial<Act> = {}): Act {
  const { doc, takes } = sampleBoard();
  return {
    doc,
    takes,
    mode: "insert",
    playhead: 10 * 24,
    sel: [],
    edit: vi.fn(),
    run: vi.fn(),
    stop: vi.fn(),
    select: vi.fn(),
    open: vi.fn(),
    add: vi.fn(),
    play: vi.fn(),
    seek: vi.fn(),
    rename: vi.fn(),
    used: vi.fn(),
    paste: vi.fn(),
    copyText: vi.fn(),
    openAsset: vi.fn(),
    importTo: vi.fn(),
    fromBoard: vi.fn(),
    animatic: vi.fn(),
    draw: vi.fn(),
    openPanel: vi.fn(),
    gallery: vi.fn(),
    views: vi.fn(),
    compare: vi.fn(),
    openMorph: vi.fn(),
    models: MODELS,
    ...over,
  };
}

const LOOK_PIC = "11111111-1111-4111-8111-111111111111";

/** Every Magic menu over the sample board: each block (as is, off, its lane off, several), lane, empty lane, asset,
 * view, join, tie, effect, take, run, turn, section, snapshot, send, proposal, history. */
function magicMenus(): Item[][] {
  const a = actOn();
  const d: Doc = a.doc;
  const off = actOn({
    doc: { ...d, blocks: d.blocks.map((b) => ({ ...b, off: true })) },
  });
  const laneOff = actOn({ doc: { ...d, lanes: d.lanes.map((l) => ({ ...l, off: true })) } });
  const sounded = actOn({
    takes: Object.fromEntries(
      Object.entries(a.takes).map(([k, t]) => [k, { ...t, has_audio: true }]),
    ) as Act["takes"],
  });
  const looked = actOn({
    doc: { ...d, look_book: { words: "soft grain", palette: [], pictures: [LOOK_PIC] } },
    look: vi.fn(),
  });
  const send = {
    id: "x",
    name: "Rain · send 1",
    revision: 3,
    timeline_id: "t",
  } as unknown as S<"MagicSend">;
  const rev = { revision: 2, by: "user", via: "assistant" } as unknown as S<"MagicRevisionItem">;
  // API 1.127 (plan 51 phase 4): a Script lane with a scene
  const scriptLane = { id: "script", name: "Script", role: "script" as const };
  const scene = {
    id: "sc1",
    lane: "script",
    at: 0,
    length: 192,
    kind: "scene" as const,
    name: "Scene 1",
    request: { kind: "scene" as const, heading: "EXT. BUS STOP – NIGHT", text: "Rain." },
    takes: [],
    effects: [],
  };
  const scripted = actOn({
    doc: { ...d, lanes: [scriptLane, ...d.lanes], blocks: [scene, ...d.blocks] },
    breakDown: vi.fn(),
    importScript: vi.fn(),
  });
  const out: { title: string; items: Item[] }[] = [
    ...d.blocks.flatMap((b) => [
      blockMenu(a, b),
      blockMenu(
        off,
        off.doc.blocks.find((x) => x.id === b.id)!,
      ),
      blockMenu(laneOff, b),
      blockMenu(sounded, b),
      soundMenu(a, b),
      ...b.effects.map((_, i) => effectMenu(a, b, i)),
      ...b.takes.map((t, i) => takeMenu(a, b, t, i + 1, () => undefined)),
      ...b.takes.map((t, i) => takeMenu(a, { ...b, pinned: t }, t, i + 1, () => undefined)),
      runMenu(a, b, { run_id: "r1", seed: 7 }, 1),
      sectionMenu(a, b, "chorus", 48),
      // API 1.127: a frame's panels
      ...(b.request.panels ?? []).map((p) => panelMenu(a, b, p.id!)),
    ]),
    multiMenu(
      a,
      d.blocks.slice(0, 3).map((b) => b.id),
    ),
    blockMenu(scripted, scene),
    laneMenu(scripted, scriptLane),
    emptyMenu(scripted, scriptLane, 0),
    // plan 62 MD19: an empty lane offers its own kind (a free lane of stills)
    emptyMenu(a, { id: "stills", name: "Stills", role: "free", kind: "image" }, 0),
    ...d.lanes.flatMap((l) => [laneMenu(a, l), emptyMenu(a, l, 0)]),
    ...d.lanes.map((l) =>
      laneMenu(
        laneOff,
        laneOff.doc.lanes.find((x) => x.id === l.id)!,
      ),
    ),
    ...d.assets.flatMap((x) => [
      assetMenu(a, x),
      ...x.sheet.map((t) => viewMenu(a, x, t, () => undefined)),
      // API 1.127: a sheet take's own menu
      ...x.sheet.map((t) =>
        viewMenu(a, { ...x, views: { ...x.views, [t]: "Turnaround" } }, t, () => undefined),
      ),
      // API 1.128: a box of its next sheet
      ...(x.kind === "freeform" ? [] : [boxMenu(a, x, kindSpec(x.kind)!, 0, () => undefined)]),
    ]),
    // API 1.127: the Look chip and a mood picture
    lookMenu(looked),
    moodMenu(looked, LOOK_PIC),
    // plan 62 (MD1, MD6): a stage, a colour of the Look
    ...(["script", "breakdown", "look", "sheets", "storyboard", "animatic", "shots"] as const).map(
      (s) => stageMenu(a, s),
    ),
    colourMenu(
      actOn({
        doc: {
          ...d,
          look_book: { words: "", palette: [{ hex: "#808080", name: "grey" }], pictures: [] },
        },
      }),
      0,
    ),
    ...d.lanes.flatMap((l) => joins(d, l.id).map((j) => joinMenu(a, j))),
    ...d.links.map((l) => tieMenu(a, l)),
    turnMenu(0, 2, { up: vi.fn(), down: vi.fn(), remove: vi.fn() }),
    snapshotMenu("Before", { restore: vi.fn(), rename: vi.fn(), remove: vi.fn() }),
    // API 1.129: a saved layout's chip
    layoutMenu("Winged horse", { rename: vi.fn(), remove: vi.fn() }),
    sendMenu({ open: vi.fn(), restore: vi.fn(), remove: vi.fn() }, send),
    proposalMenu({ apply: vi.fn(), discard: vi.fn() }, "Assistant's change"),
    historyMenu({ restore: vi.fn() }, rev, 3),
  ];
  return out.map((m) => m.items);
}

describe("every Magic menu item has an Assistant twin", () => {
  it("has a hand-written id, listed under magic in actions.json, and no listed id is stale", () => {
    const c = coverage("magic", magicMenus());
    if (process.env.DUMP_IDS) console.log(JSON.stringify({ noId: c.noId, ids: c.ids.sort() }));
    expect(c.noId).toEqual([]);
    expect(c.unlisted).toEqual([]);
    // ponytail: states the sample board has not (a References model, a detached sound, a morph); their own tests
    // (magic-refs, sound-and-off, magic-menus) cover the items, a fixture for each if one goes stale unseen
    const NOT_IN_SAMPLE = [
      // API 1.168: a slowed shot's Slow-mo › (the sample has none; slowmo.test.tsx)
      "block.slowmo",
      "block.slowmo.original",
      "block.slowmo.version",
      "block.slowmo.fill_again",
      "block.slowmo.delete",
      "block.slowmo.delete_unused",
      "block.slowmo.stop",
      "block.slowmo.try_again",
      "block.put_sound_back",
      "block.references",
      "block.references.*",
      "block.references.add",
      "block.references.clear",
      "join.generate_morph",
      "join.open_morph",
      "multi.detach_sound",
      "ref.*",
      "ref.insert_tag",
      "ref.move_earlier",
      "ref.move_later",
      "ref.remove",
      "ref.show",
      "take.compare_original", // plan 56, an upscale take: take-dialogs.test.tsx
      "view.remake", // a freeform asset's picture (plan 52): magic-assets.test
      // API 1.138 (plan 60): a Code shot's rows and its take's: magic-code.test
      "block.render",
      "block.fix",
      "block.retry",
      "block.rerender",
      "block.code_change",
      "block.code_style",
      "block.code_style.*",
      "block.code_style.all",
      "block.code_download",
      "take.code_edit",
      "take.code_rerender",
      "take.code_download",
    ];
    // the toolbar (board.*) and the name menu (boards.*) are built by the board itself: magic-assistant.test checks it against its buttons
    expect(c.stale.filter((k) => !NOT_IN_SAMPLE.includes(k) && !k.startsWith("board"))).toEqual([]);
  });
});

const outcome = (o: Outcome | Asked) => {
  if (asked(o)) throw new Error("a card");
  return o;
};

describe("press on Magic", () => {
  it("lists a thing's menu by id and refuses a greyed item with its own reason", async () => {
    const a = actOn({ playhead: 0 });
    const m = magicMenu(a, "s2")!;
    expect(m.kind).toBe("block");
    expect(outcome(await magicPress(a, "s2", "block.split"))).toEqual({
      status: "failed",
      text: "Shot 2 › Split at playhead · greyed: Put the playhead on it",
      error: "Shot 2 › Split at playhead · greyed: Put the playhead on it",
    });
    expect(a.edit).not.toHaveBeenCalled();
  });

  it("an edit is the board_edit card; Apply makes it, nothing before", async () => {
    const a = actOn();
    const r = (await magicPress(a, "s2", "block.duplicate")) as Asked;
    expect(r.card).toMatchObject({
      kind: "board_edit",
      rows: [["Change", "Shot 2 › Duplicate"]],
      go: "APPLY",
    });
    expect(a.edit).not.toHaveBeenCalled();
    expect(await r.yes()).toMatchObject({ status: "done", text: "Applied · Shot 2 › Duplicate" });
    expect(a.edit).toHaveBeenCalledWith([{ op: "duplicate", ids: ["s2"] }]);
  });

  it("a run ends at the magic_run card and runs only on its Yes", async () => {
    const a = actOn();
    const r = (await magicPress(a, "s1", "block.run")) as Asked;
    expect(r.card).toMatchObject({ kind: "magic_run", tags: ["uses the GPU"], go: "RUN" });
    expect(a.run).not.toHaveBeenCalled();
    await r.yes();
    expect(a.run).toHaveBeenCalledWith(["s1"]);
  });

  it("a length is set with value; a submenu item by its own id; a select is done at once", async () => {
    const a = actOn();
    const v = a.doc.blocks.find((b) => b.kind === "voice")!;
    const fade = (await magicPress(a, v.id, "block.fade_in", 2)) as Asked;
    await fade.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "block", id: v.id, set: { fade_in: 2 } }]);
    expect(outcome(await magicPress(a, v.id, "block.fade_in", 99)).text).toMatch(
      /value: a number from 0 to 10/,
    );
    const lane = a.doc.lanes.find((l) => l.id !== "shots")!;
    const move = (await magicPress(actOn(), "s2", `block.add_effect.grade`)) as Asked;
    expect(move.card.kind).toBe("board_edit");
    expect(outcome(await magicPress(a, lane.id, "lane.move_up")).status).toBeDefined();
    expect(outcome(await magicPress(a, "s2", "block.open"))).toMatchObject({
      status: "done",
      text: "Shot 2 › Open",
    });
    expect(a.open).toHaveBeenCalledWith("s2");
  });

  it("a rename with value is the lane's own op on its card", async () => {
    const a = actOn();
    const r = (await magicPress(a, "shots", "lane.rename", "Takes")) as Asked;
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "lane", id: "shots", set: { name: "Takes" } }]);
    expect(a.rename).not.toHaveBeenCalled();
  });

  it("a delete is the delete card, never Always allow; a block, a lane, an asset or several", async () => {
    // review of alpha.9: a delete under board_edit's Always allow applied with no card
    const a = actOn({ sel: ["s1", "s3"] });
    for (const [on, id] of [
      ["s1", "block.delete"],
      ["shots", "lane.delete"],
      [a.doc.assets[0].id, "asset.delete"],
      ["selection", "multi.delete"],
    ]) {
      const r = (await magicPress(a, on, id)) as Asked;
      expect(r.card).toMatchObject({ kind: "delete", danger: true });
      expect(r.card.always).toBeUndefined();
    }
    expect(a.edit).not.toHaveBeenCalled();
  });

  it("an asset's or a view's rename with value is recorded on its card, not made at once", async () => {
    const a = actOn();
    const x = a.doc.assets[0];
    const r = (await magicPress(a, x.id, "asset.rename", "Mara Two")) as Asked;
    expect(a.edit).not.toHaveBeenCalled();
    expect(r.card.kind).toBe("board_edit");
    await r.yes();
    expect(a.edit).toHaveBeenCalledWith([{ op: "asset", id: x.id, set: { name: "Mara Two" } }]);
    const v = (await magicPress(actOn(), `${x.id}/${x.sheet[0]}`, "view.rename", "Front")) as Asked;
    expect(v.card.kind).toBe("board_edit");
  });

  it("the board name's Delete board is the delete card; Rename with a value saves the name", async () => {
    const remove = vi.fn();
    const rename = vi.fn();
    const a = actOn({
      boards: () => ({
        menu: () => ({
          title: "Fox",
          items: [
            { id: "boards.rename", label: "Rename", onPick: vi.fn() },
            { id: "boards.delete", label: "Delete board", danger: true, onPick: remove },
          ],
        }),
        rename,
      }),
    });
    const r = (await magicPress(a, "board", "boards.delete")) as Asked;
    expect(r.card).toMatchObject({ kind: "delete", danger: true });
    expect(remove).not.toHaveBeenCalled();
    await r.yes();
    expect(remove).toHaveBeenCalled();
    expect(outcome(await magicPress(a, "board", "boards.rename", "Rain")).text).toBe(
      "Fox › Rename · Rain",
    );
    expect(rename).toHaveBeenCalledWith("Rain");
  });

  it("Stop asks on its card: a stop loses the work in flight", async () => {
    const a = actOn();
    const r = (await magicPress(a, "s2", "block.stop")) as Asked;
    expect(r.card).toMatchObject({ kind: "stop", go: "STOP" });
    expect(a.stop).not.toHaveBeenCalled();
    await r.yes();
    expect(a.stop).toHaveBeenCalledWith(["s2"]);
  });
});
