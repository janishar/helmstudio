// Magic's script (API 1.127, plan 51 phase 4; contracts/README.md "Magic: script"; Preproduction frames 1, 6 and 7):
// a pasted or uploaded script as scene blocks, a scene's breakdown, Make frames (one frame over the scene, a panel per
// beat) and the pipeline strip's stages. Pure: no React.
import { sheetTake } from "@/lib/magic-assets";
import {
  end,
  freshId,
  type Asset,
  type AssetKind,
  type Block,
  type Doc,
  type Op,
  type Panel,
} from "@/lib/magic";

/** A heading line: INT. / EXT. / INT./EXT. / I/E. / EST., or Fountain's forced `.HEADING`. */
const HEADING = /^(?:(?:INT|EXT|EST|INT\.?\/EXT|I\/E)[.\s]|\.(?=[A-Za-z]))/i;
/** A character cue: capitals (an extension like (V.O.) allowed), no lowercase. */
const CUE = /^[A-Z][A-Z0-9 .'’-]*(?:\s*\([^)]*\))?$/;
/** About a minute a page of 55 lines (contracts/README.md), at least 2 s. */
export const sceneSeconds = (text: string) =>
  Math.max(2, Math.round((text.split("\n").length * 60) / 55));

export type Scene = { heading: string; text: string };

/** A script as scenes, one per heading (the lines before the first, if any, a scene with no heading); a Fountain cue
 * and its lines become `NAME: words` (a parenthetical dropped). */
export function parseScript(src: string): Scene[] {
  const out: Scene[] = [];
  let cur: { heading: string; lines: string[] } | null = null;
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    const t = line.trim();
    if (HEADING.test(t)) {
      if (cur) out.push(done(cur));
      cur = { heading: t.replace(/^\./, "").slice(0, 120), lines: [] };
      continue;
    }
    cur ??= { heading: "", lines: [] };
    const next = lines[i + 1]?.trim() ?? "";
    if (t && CUE.test(t) && /[A-Z]{2}/.test(t) && next && !(lines[i - 1] ?? "").trim()) {
      const name = t.replace(/\s*\([^)]*\)$/, "");
      const said: string[] = [];
      while (lines[i + 1]?.trim()) {
        const w = lines[++i].trim();
        if (!/^\(.*\)$/.test(w)) said.push(w);
      }
      cur.lines.push(`${name}: ${said.join(" ")}`);
      continue;
    }
    cur.lines.push(t);
  }
  if (cur) out.push(done(cur));
  return out.filter((s) => s.heading || s.text);
}
const done = (c: { heading: string; lines: string[] }): Scene => ({
  heading: c.heading,
  text: c.lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 8000),
});

/** The script lane, if the board has one. */
export const scriptLane = (d: Doc) => d.lanes.find((l) => l.role === "script");
/** The board's scenes in time. */
export const scenesOf = (d: Doc) =>
  d.blocks.filter((b) => b.kind === "scene").sort((a, b) => a.at - b.at);
/** A scene's number ("Scene 2"), 1-based in time. */
export const sceneNumber = (d: Doc, b: Block) => scenesOf(d).findIndex((x) => x.id === b.id) + 1;

/** The ops that put scenes on the board: the Script lane first when there is none, then the scenes one after
 * another after the last scene (from 0), each about a minute a page. */
export function importOps(d: Doc, scenes: Scene[]): Op[] {
  const ops: Op[] = [];
  let lane = scriptLane(d)?.id;
  if (!lane) {
    lane = freshId(d, "l");
    ops.push({ op: "lane_add", lane: { id: lane, name: "Script", role: "script" } });
  }
  let at = Math.max(0, ...scenesOf(d).map(end));
  let n = scenesOf(d).length;
  for (const s of scenes) {
    const length = sceneSeconds(`${s.heading}\n${s.text}`) * d.target.fps;
    ops.push({
      op: "add",
      mode: "overwrite",
      block: {
        lane,
        at,
        length,
        kind: "scene",
        name: `Scene ${++n}`,
        request: { kind: "scene", heading: s.heading, text: s.text },
        takes: [],
        effects: [],
      },
    });
    at += length;
  }
  return ops;
}

/** A scene's beats as panels: each action paragraph a panel, a `NAME: words` line the line of the panel it follows
 * (a second line opens a new panel); 9 at most (the rest join the last); equal lengths over `length`. */
export function beats(text: string, length: number): Panel[] {
  const out: { action: string; line: string }[] = [];
  for (const raw of text.split(/\n\s*\n|\n/)) {
    const t = raw.trim();
    if (!t) continue;
    const said = /^([A-Z][A-Z0-9 .'’-]*):\s*(.+)$/.exec(t);
    const last = out.at(-1);
    if (said) {
      const line = `${said[1][0]}${said[1].slice(1).toLowerCase()}: ${said[2]}`;
      if (last && !last.line) last.line = line;
      else out.push({ action: "", line });
    } else out.push({ action: t, line: "" });
  }
  while (out.length > 9) {
    const x = out.pop()!;
    const last = out.at(-1)!;
    last.action = [last.action, x.action].filter(Boolean).join(" ");
    last.line ||= x.line;
  }
  if (!out.length) return [];
  const each = Math.max(1, Math.floor(length / out.length));
  return out.map((p, i) => ({
    length: i === out.length - 1 ? length - each * (out.length - 1) : each,
    ...(p.action && { action: p.action.slice(0, 500) }),
    ...(p.line && { line: p.line.slice(0, 500) }),
  }));
}

/** Make frames: one frame on the Storyboard lane over the scene (the lane added after the script when there is
 * none), its refs the scene's, its panels its beats; or why not. */
export function makeFrameOps(d: Doc, scene: Block): Op[] | { error: string } {
  const ops: Op[] = [];
  let lane = d.lanes.find((l) => l.role === "storyboard")?.id;
  if (!lane) {
    lane = freshId(d, "l");
    ops.push({
      op: "lane_add",
      lane: { id: lane, name: "Storyboard", role: "storyboard" },
      ...(scriptLane(d) && { after: scriptLane(d)!.id }),
    });
  }
  if (d.blocks.some((b) => b.lane === lane && b.at < end(scene) && end(b) > scene.at))
    return { error: "It has frames already." };
  const panels = beats(scene.request.text ?? "", scene.length);
  const n = d.blocks.filter((b) => b.kind === "frame").length + 1;
  ops.push({
    op: "add",
    mode: "overwrite",
    block: {
      lane,
      at: scene.at,
      length: scene.length,
      kind: "frame",
      name: `Frame ${n}`,
      request: {
        kind: "frame",
        ...(scene.request.heading && { prompt: scene.request.heading }),
        ...(scene.request.refs?.length && { refs: structuredClone(scene.request.refs) }),
        ...(panels.length && { panels }),
      },
      takes: [],
      effects: [],
    },
  });
  return ops;
}

/** A scene's breakdown by kind: its cast, props and places (the assets its refs pick). */
export function breakdown(d: Doc, scene: Block): Record<AssetKind, Asset[]> {
  const out: Record<AssetKind, Asset[]> = { character: [], prop: [], place: [], freeform: [] };
  for (const r of scene.request.refs ?? []) {
    const a = "asset" in r ? d.assets.find((x) => x.id === r.asset) : undefined;
    if (a && !out[a.kind].includes(a)) out[a.kind].push(a);
  }
  return out;
}

/** What Break down asks the Assistant (Preproduction frame 7). */
export const breakDownText = (d: Doc, scene: Block) => `Break down scene ${sceneNumber(d, scene)}.`;

export type Stage = {
  id: "script" | "breakdown" | "look" | "sheets" | "storyboard" | "animatic" | "shots";
  name: string;
  count: string;
  done: boolean;
};

/** The pipeline strip (Preproduction frame 1): each stage with its counts and whether it is done; `shotDone` says
 * whether a shot has a take. */
export function stages(
  d: Doc,
  shotDone: (b: Block) => boolean,
  clock: (f: number) => string,
): Stage[] {
  const scenes = scenesOf(d);
  const frames = d.blocks.filter((b) => b.kind === "frame");
  const panels = frames.reduce((n, b) => n + (b.request.panels?.length ?? 0), 0);
  const shots = d.blocks.filter((b) => b.kind === "video");
  const sheets = d.assets.filter((a) => sheetTake(a)).length;
  const span = frames.length
    ? Math.max(...frames.map(end)) - Math.min(...frames.map((b) => b.at))
    : 0;
  const made = shots.filter(shotDone).length;
  return [
    {
      id: "script",
      name: "Script",
      count: `${scenes.length} scene${scenes.length === 1 ? "" : "s"}`,
      done: !!scenes.length,
    },
    {
      id: "breakdown",
      name: "Breakdown",
      count: `${d.assets.length} asset${d.assets.length === 1 ? "" : "s"}`,
      done: !!d.assets.length && scenes.every((s) => s.request.refs?.length),
    },
    { id: "look", name: "Look", count: d.look_book ? "✓" : "—", done: !!d.look_book },
    {
      id: "sheets",
      name: "Sheets",
      count: `${sheets} / ${d.assets.length}`,
      done: !!d.assets.length && sheets === d.assets.length,
    },
    {
      id: "storyboard",
      name: "Storyboard",
      count: `${frames.length} frame${frames.length === 1 ? "" : "s"} · ${panels}`,
      done:
        !!frames.length &&
        frames.every((b) => b.request.panels?.every((p) => p.takes?.film || p.takes?.sketch)),
    },
    { id: "animatic", name: "Animatic", count: span ? clock(span) : "—", done: !!shots.length },
    {
      id: "shots",
      name: "Shots",
      count: `${made} / ${shots.length}`,
      done: !!shots.length && made === shots.length,
    },
  ];
}
