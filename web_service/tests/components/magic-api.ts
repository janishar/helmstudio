// A small studio for the Magic page's tests: the boards in memory behind a mock of lib/api, edits applied with
// lib/magic.ts as studio does, the sample board ("The Last Tide") as studio would keep it, runs that go when asked and
// finish on `finishRuns()` (their takes join their blocks, a session event says so). Each test file mocks with it:
//   vi.mock("@/lib/api", async (orig) => ({ ...(await orig()), api: (await import("./magic-api")).api }));
//   vi.mock("@/lib/runs", async (orig) => ({ ...(await orig()), followSession: (await import("./magic-api")).followSession }));
// Only lib/magic and the fixture are imported here (they import no lib/api), so the mock never waits on itself.
import { apply, EST_S, inputsOf, panelBlock, type Doc, type Kind } from "@/lib/magic";
import { emptyDoc, sampleBoard } from "@/lib/magic-fixture";

type Run = {
  block: string;
  run_id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress?: number;
  takes: string[];
  seed: number;
  current: boolean;
  by: "user" | "assistant";
  created_at: string;
  render_s: number | null;
  turn?: number;
  /** API 1.127: a frame's panel run and its look */
  panel?: string;
  style?: "film" | "sketch";
  /** API 1.138: a Code shot's held run (RunCode) */
  code?: unknown;
  status_error?: string;
};
type AssetRun = {
  asset: string;
  view: string;
  run_id: string;
  status: Run["status"];
  error: null;
  takes: string[];
  created_at: string;
};
type Take = {
  id: string;
  kind: "image" | "video" | "audio";
  url: string;
  thumb_url?: string;
  sound?: string;
};
type Snap = { id: string; name: string; revision: number; made_at: string; blocks: number };
export type Wire = {
  id: string;
  name: string;
  revision: number;
  /** the undo history: docs[at] is the board */
  docs: Doc[];
  at: number;
  runs: Run[];
  assetRuns: AssetRun[];
  takes: Record<string, Take>;
  snapshots: Snap[];
  /** API 1.112: blocks whose shown take was made at another canvas (studio's status made_at) */
  madeAt?: Record<string, { width: number; height: number; fps: number }>;
  /** API 1.138: Code shots out of date by options, texts, length or canvas alone (studio's status rerender) */
  rerender?: string[];
};

export const studio = {
  boards: [] as Wire[],
  calls: [] as { method: string; path: string; body?: unknown }[],
  onEvent: null as ((e: { type: string; data?: unknown }) => void) | null,
  /** the plan's ask rule answers yes (above the limit) */
  ask: false,
  /** API 1.129: the user's saved sheet layouts */
  layouts: [] as { id: string; name: string; kind: string; spec: unknown; made_at: string }[],
  /** API 1.138 (plan 60): GET /magic/kinds in place of FAKE_KINDS, the code styles (GET /code/styles), and the
   * plan's writers busy */
  kinds: null as unknown,
  codeStyles: null as unknown,
  writersBusy: 0,
};
let n = 0;
const AT = "2026-11-27T05:00:00Z";

export function reset() {
  studio.boards = [];
  studio.calls = [];
  studio.onEvent = null;
  studio.ask = false;
  studio.layouts = [];
  studio.kinds = null;
  studio.codeStyles = null;
  studio.writersBusy = 0;
  n = 0;
}

const takeKind = (k: Kind): Take["kind"] =>
  k === "video" ? "video" : k === "image" || k === "frame" ? "image" : "audio";
const takeOf = (id: string, k: Kind): Take => ({
  id,
  kind: takeKind(k),
  url: `https://x/${id}`,
  ...(takeKind(k) !== "audio" && { thumb_url: `https://x/${id}.webp` }),
  ...(k === "music" && { sound: "music" }),
});
const docOf = (b: Wire) => b.docs[b.at];

function add(name: string, doc: Doc): Wire {
  const b: Wire = {
    id: `b${studio.boards.length + 1}`,
    name,
    revision: 1,
    docs: [doc],
    at: 0,
    runs: [],
    assetRuns: [],
    takes: {},
    snapshots: [],
  };
  studio.boards.push(b);
  return b;
}

/** The sample board as studio keeps it (as the Sample board menu item makes it, with its takes): its takes as runs (Shot 3's made before Shot 2 changed: out of date; Shot
 * 2's third still running at 62%); `change` alters its document first. */
export function seedSample(change?: (d: Doc) => void): Wire {
  const s = sampleBoard();
  const doc = s.doc;
  change?.(doc);
  const b = add(s.name, doc);
  for (const t of Object.values(s.takes)) {
    const block = doc.blocks.find((x) => x.id === t.block)!;
    const run: Run = {
      block: t.block,
      run_id: `r-${t.id}`,
      status: t.status === "running" ? "running" : "succeeded",
      takes: [],
      seed: t.seed ?? 7,
      current: true,
      by: "user",
      created_at: AT,
      render_s: null,
      ...(t.panel ? { panel: t.panel, style: t.look ?? "film" } : {}),
    };
    const p = t.panel ? block.request.panels?.find((x) => x.id === t.panel) : undefined;
    if (t.status === "running") {
      run.progress = t.progress;
      block.takes = block.takes.filter((x) => x !== t.id);
    } else {
      run.takes = [t.id];
      run.current =
        t.inputs === inputsOf(doc, p ? panelBlock(block, p, t.look ?? "film") : block, s.takes);
      b.takes[t.id] = takeOf(t.id, block.kind);
    }
    b.runs.push(run);
  }
  // its models are names (lib/magic-fixture's); studio keeps workflow ids, so each kind's first model runs
  for (const x of doc.blocks) delete x.request.model;
  return b;
}

/** Every running run succeeds with a take on its block (a studio write: every document in the history), and the
 * session says so. */
export function finishRuns() {
  for (const b of studio.boards) {
    for (const r of b.runs.filter((x) => x.status === "running" || x.status === "queued")) {
      const kind = docOf(b).blocks.find((x) => x.id === r.block)?.kind ?? "video";
      const id = `${r.block}-t${++n}`;
      r.status = "succeeded";
      r.progress = 100;
      r.takes = [id];
      b.takes[id] = takeOf(id, kind);
      // API 1.127: a panel's run's take becomes its look's take
      b.docs = b.docs.map((d) => ({
        ...d,
        blocks: d.blocks.map((x) =>
          x.id !== r.block
            ? x
            : {
                ...x,
                takes: [...x.takes, id],
                ...(r.panel && x.request.panels
                  ? {
                      request: {
                        ...x.request,
                        panels: x.request.panels.map((p) =>
                          p.id === r.panel
                            ? { ...p, takes: { ...p.takes, [r.style ?? "film"]: id } }
                            : p,
                        ),
                      },
                    }
                  : {}),
              },
        ),
      }));
      b.revision++;
    }
    for (const r of b.assetRuns.filter((x) => x.status === "running")) {
      const id = `${r.asset}-v${++n}`;
      r.status = "succeeded";
      r.takes = [id];
      b.takes[id] = takeOf(id, "image");
      b.docs = b.docs.map((d) => ({
        ...d,
        assets: d.assets.map((a) =>
          a.id === r.asset
            ? {
                ...a,
                sheet: / sheet$|^Turnaround$/.test(r.view) ? [id, ...a.sheet] : [...a.sheet, id],
                views: { ...a.views, [id]: r.view },
              }
            : a,
        ),
      }));
      b.revision++;
    }
  }
  studio.onEvent?.({ type: "run" });
}

export const followSession = (_: string, f: (e: { type: string }) => void) => {
  studio.onEvent = f;
  return () => void (studio.onEvent = null);
};

const answer = (b: Wire) => ({
  id: b.id,
  name: b.name,
  revision: b.revision,
  doc: docOf(b),
  can_undo: b.at > 0,
  can_redo: b.at < b.docs.length - 1,
  created_at: AT,
  updated_at: AT,
  title_source: "user",
  session_id: b.runs.length || b.assetRuns.length ? `sess-${b.id}` : null,
  runs: b.runs,
  asset_runs: b.assetRuns,
  takes: b.takes,
  status: {
    ...Object.fromEntries(
      Object.entries(b.madeAt ?? {}).map(([id, m]) => [id, { status: "done", made_at: m }]),
    ),
    ...Object.fromEntries((b.rerender ?? []).map((id) => [id, { status: "old", rerender: true }])),
  },
});
const res = (status: number, data?: unknown) => ({
  data: status < 300 ? data : undefined,
  error: status >= 300 ? data : undefined,
  response: new Response(null, { status: status === 204 ? 204 : status }),
});
type Opts = {
  params?: { path?: Record<string, string>; query?: unknown };
  body?: Record<string, unknown>;
};
const find = (o?: Opts) => studio.boards.find((b) => b.id === o?.params?.path?.board_id);
/** an edit, an undo step: what was undone goes */
const write = (b: Wire, doc: Doc) => {
  b.docs = [...b.docs.slice(0, b.at + 1), doc];
  b.at = b.docs.length - 1;
  b.revision++;
};
const stale = (b: Wire, rev: unknown) =>
  rev !== b.revision
    ? res(409, { detail: `board changed since you opened it (now revision ${b.revision})` })
    : null;

/** starts runs of these blocks: a dialogue's one per line, a frame's one per panel (API 1.127: `only` those, in `look`) */
function start(b: Wire, ids: string[], only?: string[], look?: "film" | "sketch") {
  for (const id of ids) {
    const x = docOf(b).blocks.find((y) => y.id === id);
    if (!x) continue;
    if (x.kind === "frame" && x.request.panels) {
      const l = look ?? x.request.look ?? "film";
      for (const p of x.request.panels.filter((q) => (only ? only.includes(q.id!) : !q.takes?.[l])))
        b.runs.push({
          block: id,
          run_id: `r${++n}`,
          status: "running",
          progress: 40,
          takes: [],
          seed: 7,
          current: true,
          by: "user",
          created_at: AT,
          render_s: null,
          panel: p.id,
          style: l,
        });
      continue;
    }
    const turns = x.request.turns?.map((_, i) => i) ?? [undefined];
    for (const turn of turns)
      b.runs.push({
        block: id,
        run_id: `r${++n}`,
        status: "running",
        progress: 40,
        takes: [],
        seed: 7,
        current: true,
        by: "user",
        created_at: AT,
        render_s: null,
        ...(turn != null && { turn }),
      });
  }
}

export const api = {
  GET: async (path: string, o?: Opts) => {
    studio.calls.push({ method: "GET", path });
    const b = find(o);
    switch (path) {
      case "/v1/studio/magic/boards":
        return res(200, {
          boards: [...studio.boards].reverse().map((x) => ({ id: x.id, name: x.name })),
        });
      case "/v1/studio/magic/kinds":
        return res(200, studio.kinds ?? (await import("@/lib/magic-standard")).FAKE_KINDS);
      case "/v1/studio/code/styles":
        return studio.codeStyles ? res(200, studio.codeStyles) : res(404, { detail: "Not found." });
      case "/v1/studio/runs/{run_id}": {
        const r = studio.boards
          .flatMap((x) => x.runs)
          .find((x) => x.run_id === o?.params?.path?.run_id);
        return r
          ? res(200, {
              id: r.run_id,
              status: r.status,
              inputs: {
                "code.width": 1280,
                "code.height": 720,
                "code.fps": 24,
                "code.frames": 120,
              },
              code: r.code,
            })
          : res(404, { detail: "Not found." });
      }
      case "/v1/studio/magic/settings":
        return res(200, { ask_above_gpu_minutes: 5 });
      case "/v1/studio/magic/boards/{board_id}":
        return b ? res(200, answer(b)) : res(404, { detail: "Not found." });
      case "/v1/studio/magic/boards/{board_id}/snapshots":
        return res(200, { snapshots: b?.snapshots ?? [] });
      case "/v1/studio/magic/boards/{board_id}/sends":
        return res(200, { sends: [] });
      case "/v1/studio/magic/boards/{board_id}/revisions":
        return res(200, { revisions: [] });
      case "/v1/studio/hosts":
        return res(200, { hosts: [] });
      case "/v1/studio/magic/sheet-layouts":
        return res(200, { layouts: studio.layouts });
      // API 1.128: a prop drafted from its scenes (a box tagged with its scene); anything else its default
      case "/v1/studio/magic/boards/{board_id}/assets/{asset_id}/sheet-draft": {
        const x = b && docOf(b).assets.find((y) => y.id === o?.params?.path?.asset_id);
        if (!x) return res(404, { detail: "unknown asset" });
        const { kindSpec } = await import("@/lib/magic-sheet");
        const s = kindSpec(x.kind)!;
        if (x.kind !== "prop") return res(200, s);
        s.boxes[5] = { ...s.boxes[5], name: "In a hand", scene: "Scene 2", tags: ["hand"] };
        return res(200, s);
      }
    }
    return res(404, { detail: "Not found." });
  },
  POST: async (path: string, o: Opts = {}) => {
    studio.calls.push({ method: "POST", path, body: o.body });
    const body = o.body ?? {};
    if (path === "/v1/studio/magic/boards") {
      const d = (body.doc as Doc | undefined) ?? emptyDoc();
      const nb = add((body.name as string) || "Untitled board", {
        ...d,
        ...(body.target ? { target: body.target as Doc["target"] } : {}),
      });
      return res(201, answer(nb));
    }
    // API 1.129: Save as layout (a character's here; a name taken in any case is 409)
    if (path === "/v1/studio/magic/sheet-layouts") {
      const name = body.name as string;
      if (studio.layouts.some((l) => l.name.toLowerCase() === name.toLowerCase()))
        return res(409, { detail: "Name taken" });
      const l = { id: `l${++n}`, name, kind: "character", spec: body.spec, made_at: AT };
      studio.layouts.push(l);
      return res(201, l);
    }
    if (path === "/v1/studio/runs/{run_id}/code") return res(200, { id: o.params?.path?.run_id });
    if (path === "/v1/studio/takes/{take_id}/code-edit") return res(202, { id: "r-edit" });
    if (path === "/v1/studio/runs/{run_id}/cancel") {
      for (const x of studio.boards)
        for (const r of x.runs)
          if (r.run_id === o.params?.path?.run_id && r.status === "running") r.status = "cancelled";
      return res(202, {});
    }
    const b = find(o);
    if (!b) return res(404, { detail: "Not found." });
    switch (path) {
      case "/v1/studio/magic/boards/{board_id}/edits": {
        const refused = stale(b, body.base_revision);
        if (refused) return refused;
        let d = docOf(b);
        for (const [i, op] of (body.ops as never[]).entries()) {
          const r = apply(d, op);
          if ("error" in r) return res(422, { detail: r.error, op_index: i });
          d = r.doc;
        }
        // API 1.112: the canvas op's memory check (here: above 2 megapixels on mac-studio)
        const warnings =
          d.target.width * d.target.height > 2e6
            ? ["Big for mac-studio: shots may run out of memory."]
            : [];
        if (body.dry_run)
          return res(200, { revision: b.revision, dry_run: true, board: answer(b), warnings });
        write(b, d);
        return res(200, { revision: b.revision, board: answer(b), warnings });
      }
      case "/v1/studio/magic/boards/{board_id}/undo":
      case "/v1/studio/magic/boards/{board_id}/redo":
        b.at += path.endsWith("/undo") ? -1 : 1;
        b.revision++;
        return res(200, answer(b));
      case "/v1/studio/magic/boards/{board_id}/run": {
        const refused = stale(b, body.revision);
        if (refused) return refused;
        const picks = body.panels as { block: string; panel?: string }[] | undefined;
        const ids = picks
          ? [...new Set(picks.map((p) => p.block))]
          : body.stale
            ? docOf(b)
                .blocks.filter((x) => !b.runs.some((r) => r.block === x.id && r.current))
                .map((x) => x.id)
            : (body.blocks as string[]);
        const only = picks?.some((p) => p.panel)
          ? picks.flatMap((p) => (p.panel ? [p.panel] : []))
          : undefined;
        start(b, ids, only, body.look as "film" | "sketch" | undefined);
        b.revision++;
        return res(202, {
          board: answer(b),
          started: ids.map((block) => ({ block })),
          skipped: [],
        });
      }
      // API 1.123: Sound › Revoice… as a board run of the shot
      case "/v1/studio/magic/boards/{board_id}/blocks/{block}/revoice": {
        const refused = stale(b, body.revision);
        if (refused) return refused;
        const block = o.params!.path!.block;
        start(b, [block]);
        b.revision++;
        return res(202, {
          board: answer(b),
          started: [{ block, run_id: b.runs.at(-1)!.run_id }],
          skipped: [],
        });
      }
      case "/v1/studio/magic/boards/{board_id}/assets/{asset_id}/views": {
        const refused = stale(b, body.revision);
        if (refused) return refused;
        // API 1.127: no views is the kind's sheet (a sheet goes first on the sheet)
        const kind = docOf(b).assets.find((a) => a.id === o.params!.path!.asset_id)?.kind;
        const sheet = {
          character: "Turnaround",
          prop: "Prop sheet",
          place: "Place sheet",
          freeform: "Main",
        }[kind ?? "character"];
        const names = (body.views as string[] | undefined)?.length
          ? (body.views as string[])
          : [sheet];
        for (const view of names)
          b.assetRuns.push({
            asset: o.params!.path!.asset_id,
            view,
            run_id: `r${++n}`,
            status: "running",
            error: null,
            takes: [],
            created_at: AT,
          });
        b.revision++;
        return res(202, { board: answer(b) });
      }
      case "/v1/studio/magic/boards/{board_id}/blocks/{block}/code-edit": {
        if (body.plan)
          return res(200, {
            code: {
              write_s: 30,
              render_s: 60,
              tokens: 20000,
              budget: 300000,
              workers: 4,
              peak_gb: 1,
              fits: null,
            },
          });
        const block = o.params?.path?.block as string;
        start(b, [block]);
        b.revision++;
        return res(202, { board: answer(b), started: [{ block, run_id: `r${n}` }], skipped: [] });
      }
      case "/v1/studio/magic/boards/{board_id}/plan": {
        const ids = (body.blocks as string[] | undefined) ?? docOf(b).blocks.map((x) => x.id);
        // studio: a scene named in blocks refuses the whole plan (API 1.127)
        if (docOf(b).blocks.some((x) => x.kind === "scene" && ids.includes(x.id)))
          return res(422, { detail: "A scene doesn't run: break it down into frames." });
        // API 1.138: a Code shot (echo-code) has its cost, or why it can't run with no style
        const code = (x: Doc["blocks"][number]) => x.request.model === "echo-code";
        const blocks = docOf(b)
          .blocks.filter((x) => ids.includes(x.id))
          .map((x) =>
            code(x) && !x.request.code?.style
              ? {
                  block: x.id,
                  seconds: null,
                  source: "unknown",
                  host: null,
                  peak_gb: null,
                  reason: "Pick a style",
                }
              : {
                  block: x.id,
                  seconds: code(x) ? 180 : EST_S[x.kind],
                  source: code(x) ? "style" : "yours",
                  host: "mac-studio",
                  peak_gb: null,
                  reason: null,
                  ...(code(x) && {
                    code: {
                      write_s: 60,
                      render_s: 120,
                      tokens: 90000,
                      budget: 300000,
                      workers: 4,
                      peak_gb: 1,
                      fits: null,
                    },
                  }),
                },
          );
        const seconds = blocks.reduce((s, x) => s + (x.seconds ?? 0), 0);
        const tokens = blocks.reduce((s, x) => s + (("code" in x && x.code?.tokens) || 0), 0);
        return res(200, {
          blocks,
          ...(tokens && { tokens }),
          ...(studio.writersBusy && { writers_busy: studio.writersBusy }),
          lanes: [],
          seconds,
          order: [],
          ask: studio.ask,
          ask_text: studio.ask ? `${blocks.length} shots, about 14 min` : "",
          limit_minutes: 5,
        });
      }
      case "/v1/studio/magic/boards/{board_id}/snapshots": {
        const s = {
          id: `snap${++n}`,
          name: body.name as string,
          revision: b.revision,
          made_at: AT,
          blocks: docOf(b).blocks.length,
        };
        b.snapshots.unshift(s);
        return res(201, s);
      }
    }
    return res(404, { detail: "Not found." });
  },
  PATCH: async (path: string, o: Opts = {}) => {
    studio.calls.push({ method: "PATCH", path, body: o.body });
    const sl = studio.layouts.find((l) => l.id === o.params?.path?.layout_id);
    if (sl && path === "/v1/studio/magic/sheet-layouts/{layout_id}") {
      sl.name = o.body!.name as string;
      return res(200, sl);
    }
    const b = find(o);
    if (b && path === "/v1/studio/magic/boards/{board_id}") {
      b.name = o.body!.name as string;
      return res(200, answer(b));
    }
    return res(404, { detail: "Not found." });
  },
  PUT: async (path: string, o: Opts = {}) => {
    studio.calls.push({ method: "PUT", path, body: o.body });
    return res(200, o.body);
  },
  DELETE: async (path: string, o: Opts = {}) => {
    studio.calls.push({ method: "DELETE", path });
    if (path === "/v1/studio/magic/boards/{board_id}")
      studio.boards = studio.boards.filter((b) => b.id !== o.params?.path?.board_id);
    if (path === "/v1/studio/magic/sheet-layouts/{layout_id}")
      studio.layouts = studio.layouts.filter((l) => l.id !== o.params?.path?.layout_id);
    return res(204);
  },
};
