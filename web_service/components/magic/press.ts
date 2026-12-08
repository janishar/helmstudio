// Magic's menus as the Assistant's actions (plan 46 §1, API 1.118; board docs/mock/AssistantControl.dc.html): `menu`
// builds a thing's menu with the board's own builders, `press` builds it again at press time and picks the item with
// a wrapped Act. The wrap is where safety sits, not the items: an edit becomes the board_edit card (Apply), a run or
// anything that spends the magic_run card (Run), so an item that forgets to say it spends still cannot spend.
import {
  assetMenu,
  blockMenu,
  effectMenu,
  emptyMenu,
  joinMenu,
  laneMenu,
  lookMenu,
  moodMenu,
  multiMenu,
  panelMenu,
  tieMenu,
  viewMenu,
  boxMenu,
  colourMenu,
  stageMenu,
  type Act,
} from "@/components/magic/menus";
import type { Item } from "@/components/context-menu";
import { deleteCard, done, failed, type Asked, type Outcome } from "@/lib/assistant";
import { findItem, pick, refusal } from "@/lib/menu-press";
import { joins, type Op } from "@/lib/magic";
import { kindSpec } from "@/lib/magic-sheet";
import type { Stage } from "@/lib/magic-script";

const STAGES: string[] = [
  "script",
  "breakdown",
  "look",
  "sheets",
  "storyboard",
  "animatic",
  "shots",
];

/** The thing kinds `menu` and `press` take on Magic (actions.json magic `items`' `on`). */
export type MagicOn =
  | "block"
  | "selection"
  | "lane"
  | "empty"
  | "asset"
  | "join"
  | "tie"
  | "effect"
  | "view"
  | "box"
  | "look"
  | "mood"
  | "panel"
  | "toolbar"
  | "board"
  | "stage"
  | "colour";

/** The menu of a thing on the board: a block id, `selection`, a lane id, `<lane>@<seconds>` (the empty lane there),
 * an asset id, a join's key, `tie:<block>`, `look` and `look/<take>`, a frame's panel `<block>/<panel id>` (API 1.127),
 * `box:<asset>/<n>` a box of its next sheet (API 1.128), `stage:<id>` a stage (script … shots) and `look:colour/<n>`
 * the Look's nth colour (plan 62);
 * null when there is none. */
export function magicMenu(
  a: Act,
  on: string,
): { title: string; items: Item[]; kind: MagicOn } | null {
  const d = a.doc;
  if (on === "toolbar")
    return a.toolbar ? { title: "Board", items: a.toolbar(), kind: "toolbar" } : null;
  if (on === "board") {
    const b = a.boards?.();
    return b ? { ...b.menu(), kind: "board" } : null;
  }
  // API 1.127: the Look chip, `look/<take>` one of its mood pictures
  if (on === "look") return { ...lookMenu(a), kind: "look" };
  if (on.startsWith("look/") && d.look_book?.pictures.includes(on.slice(5)))
    return { ...moodMenu(a, on.slice(5)), kind: "mood" };
  // plan 62 (MD1, MD6): a stage, the Look's nth colour (from 1)
  if (on.startsWith("stage:") && STAGES.includes(on.slice(6)))
    return { ...stageMenu(a, on.slice(6) as Stage["id"]), kind: "stage" };
  const col = /^look:colour\/(\d+)$/.exec(on);
  if (col && d.look_book?.palette[Number(col[1]) - 1])
    return { ...colourMenu(a, Number(col[1]) - 1), kind: "colour" };
  let id = on;
  if (on === "selection") {
    if (a.sel.length > 1) return { ...multiMenu(a, a.sel), kind: "selection" };
    id = a.sel[0] ?? "";
  }
  const b = d.blocks.find((x) => x.id === id);
  if (b) return { ...blockMenu({ ...a, sel: [b.id] }, b), kind: "block" };
  // `<block>#<n>`: its nth effect badge (from 1); `<asset>/<take>`: a view on its sheet
  const [bid, nth] = id.split("#");
  const fx = nth && d.blocks.find((x) => x.id === bid);
  if (fx && fx.effects[Number(nth) - 1])
    return { ...effectMenu(a, fx, Number(nth) - 1), kind: "effect" };
  // API 1.127: `<frame>/<panel id>` a frame's panel
  const [fid, pid] = id.split("/");
  const frame = pid && d.blocks.find((x) => x.id === fid && x.kind === "frame");
  if (frame && frame.request.panels?.some((p) => p.id === pid))
    return { ...panelMenu({ ...a, sel: [frame.id] }, frame, pid), kind: "panel" };
  const [aid, take] = id.split("/");
  const sheet = take && d.assets.find((x) => x.id === aid);
  if (sheet && sheet.sheet.includes(take)) return { ...viewMenu(a, sheet, take), kind: "view" };
  const [lid, at] = id.split("@");
  const lane = d.lanes.find((l) => l.id === lid);
  if (lane && at !== undefined && Number.isFinite(Number(at)))
    return {
      ...emptyMenu(a, lane, Math.max(0, Math.round(Number(at) * d.target.fps))),
      kind: "empty",
    };
  if (lane) return { ...laneMenu(a, lane), kind: "lane" };
  const x = d.assets.find((y) => y.id === id);
  if (x) return { ...assetMenu(a, x), kind: "asset" };
  // API 1.128: `box:<asset>/<n>` the nth box (from 1) of its next sheet: its stored spec, else its kind's default
  // (never studio's unsaved draft, which only the asset dialog fetches)
  if (id.startsWith("box:")) {
    const [bx, n] = id.slice(4).split("/");
    const y = d.assets.find((z) => z.id === bx);
    const spec = y && (y.spec ?? kindSpec(y.kind));
    const i = Number(n) - 1;
    if (y && spec?.boxes[i]) return { ...boxMenu(a, y, spec, i), kind: "box" };
  }
  if (id.startsWith("tie:")) {
    const l = d.links.find((y) => y.block === id.slice(4));
    if (l) return { ...tieMenu(a, l), kind: "tie" };
  }
  for (const l of d.lanes) {
    const j = joins(d, l.id).find((y) => y.key === id);
    if (j) return { ...joinMenu(a, j), kind: "join" };
  }
  return null;
}

/** `press` on Magic: the item picked with an Act that records edits and runs instead of doing them, then a card for
 * them (nothing recorded: a select, a seek, a dialog opened, done at once). A dialog the pick opened is the user's
 * from then on: what it does later goes to the board as the user's own. */
/** The ops that delete something (a block or several, a lane, an asset): always their own delete card. */
const DELETES = new Set<string>(["delete", "lane_delete", "asset_delete"]);

export async function magicPress(
  real: Act,
  on: string,
  id: string,
  value?: unknown,
): Promise<Outcome | Asked> {
  const ops: Op[] = [];
  const stops: string[] = [];
  const runs: string[] = [];
  const spends: (() => void)[] = [];
  const edits: (() => void)[] = [];
  let live = false; // after the press: the user's dialog acts as the user
  const rec: Act = {
    ...real,
    edit: (op) => (live ? real.edit(op) : void ops.push(...(Array.isArray(op) ? op : [op]))),
    run: (ids) => (live ? real.run(ids) : void runs.push(...ids)),
    // a stop loses the GPU work in flight: it asks on its card too
    stop: real.stop && ((ids) => (live ? real.stop!(ids) : void stops.push(...ids))),
    runWhenAdded: undefined,
    detach: undefined, // its edit (detachOps) is recorded as one
    views:
      real.views &&
      ((...x) => (live ? real.views!(...x) : void spends.push(() => real.views!(...x)))),
    fromBoard:
      real.fromBoard &&
      ((...x) => (live ? real.fromBoard!(...x) : void spends.push(() => real.fromBoard!(...x)))),
    // API 1.127: drawing panels spends
    draw:
      real.draw && ((...x) => (live ? real.draw!(...x) : void spends.push(() => real.draw!(...x)))),
    paste:
      real.paste &&
      ((...x) => (live ? real.paste!(...x) : void edits.push(() => real.paste!(...x)))),
    // a lane is renamed inline: with a value it is the lane op the inline edit makes
    rename: (lane) =>
      typeof value === "string" && value.trim()
        ? void ops.push({ op: "lane", id: lane, set: { name: value.trim() } })
        : real.rename(lane),
  };
  const m = magicMenu(rec, on);
  if (!m) return failed(`Press · nothing called ${on} on the board: read the board for its ids`);
  const f = findItem(m.items, id, [m.title.split(" · ")[0]]);
  const no = refusal(f, id, value);
  if (no) return no;
  // the board name's menu (plan 46): Rename with a value saves the name (owner pick 5), Delete board asks first
  if (m.kind === "board") {
    const line = f!.path.join(" › ");
    const name = typeof value === "string" ? value.trim() : "";
    if (id === "boards.rename" && name) {
      // done only once saved: the name's limit first, a refusal says why
      if (name.length > 80) return failed(`${line} · A board's name is at most 80 characters`);
      const save = real.boards?.()?.rename;
      if (!save) return failed(`${line} · The board can't be renamed here`);
      const no = await save(name);
      return no ? failed(`${line} · ${no}`) : done(`${line} · ${name}`);
    }
    if (id === "boards.delete")
      return deleteCard(
        `Delete the board ${m.title}?`,
        m.title,
        "Your other boards, and the takes in the Gallery",
        "The same as Delete board.",
        async () => (pick(f!.item), done(`Deleted · ${line}`)),
      );
    pick(f!.item, value);
    return done(line);
  }
  // the toolbar's buttons act through the board itself, not the Act: what spends or stops asks on its card here
  if (m.kind === "toolbar") {
    const line = f!.path.join(" › ");
    if (id === "board.run")
      return {
        card: {
          kind: "magic_run",
          title: `${f!.item.label}?`,
          rows: [["Runs", real.sel.length ? "the selected blocks" : "every block that isn't done"]],
          tags: ["uses the GPU"],
          go: "RUN",
          fine: "The same as Run on the board. Above your limit the board asks again.",
        },
        yes: async () => (pick(f!.item), done(`You clicked RUN · ${line}`)),
      };
    if (id === "board.stop_runs")
      return {
        card: {
          kind: "stop",
          title: `Stop the board's runs?`,
          rows: [["Stops", f!.item.label]],
          tags: ["can't be undone"],
          go: "STOP",
          fine: "The same as Stop on the board: it asks there once more. What they made so far stays.",
        },
        yes: async () => (pick(f!.item), done(`You clicked STOP · ${line}`)),
      };
    pick(f!.item, value);
    return done(line);
  }
  try {
    pick(f!.item, value);
    // a name askName asks (an asset's, a view's) is answered with `value` in a microtask: its edit is recorded
    // too, not made after the press as the user's own
    await new Promise((r) => setTimeout(r, 0));
  } finally {
    live = true;
  }
  const line = f!.path.join(" › ");
  const added = new Set(ops.flatMap((o) => (o.op === "add" && o.block.id ? [o.block.id] : [])));
  const apply = () => {
    if (stops.length) real.stop?.(stops);
    if (ops.length) real.edit(ops);
    edits.forEach((g) => g());
    const now = runs.filter((r) => !added.has(r) || !real.runWhenAdded);
    if (now.length) real.run(now);
    runs.filter((r) => added.has(r) && real.runWhenAdded).forEach((r) => real.runWhenAdded!(r));
    spends.forEach((g) => g());
  };
  const name = (b: string) =>
    real.doc.blocks.find((x) => x.id === b)?.name.split(" · ")[0] ?? "the new block";
  if (stops.length)
    return {
      card: {
        kind: "stop",
        title: `Stop · ${line}`,
        rows: [["Stops", stops.map(name).join(", ")]],
        tags: ["can't be undone"],
        go: "STOP",
        fine: "What it made so far stays; the rest of the run is lost.",
      },
      yes: async () => (apply(), done(`You clicked STOP · ${line}`)),
    };
  // plan 46: nothing that deletes goes without its card, and Always allow never covers one
  if (ops.some((o) => DELETES.has(o.op)))
    return deleteCard(
      `Delete · ${line}`,
      line,
      "Everything else on the board",
      "The same as the menu item on the board. ⌘Z on the board takes it back.",
      async () => (apply(), done(`Deleted · ${line}`)),
    );
  if (runs.length || spends.length)
    return {
      card: {
        kind: "magic_run",
        title: `Run · ${line}`,
        rows: [
          ["Item", line],
          ...(runs.length ? [["Runs", runs.map(name).join(", ")] as [string, string]] : []),
          ...(ops.length
            ? [
                ["Changes", `${ops.length} change${ops.length === 1 ? "" : "s"} first`] as [
                  string,
                  string,
                ],
              ]
            : []),
        ],
        tags: ["uses the GPU"],
        go: "RUN",
        fine: "The same as the menu item on the board. Nothing runs before your Yes.",
      },
      yes: async () => (apply(), done(`You clicked RUN · ${line}`)),
    };
  if (ops.length || edits.length)
    return {
      card: {
        kind: "board_edit",
        title: "Assistant's change",
        rows: [["Change", line]],
        tags: ["changes the board"],
        go: "APPLY",
        fine: "The same as the menu item on the board. ⌘Z on the board takes it back.",
        always: true,
      },
      yes: async () => (apply(), done(`Applied · ${line}`)),
    };
  return done(line);
}
