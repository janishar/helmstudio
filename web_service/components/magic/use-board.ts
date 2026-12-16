"use client";
// Where a Magic board lives (plan 39 phase C): in studio (`/v1/studio/magic/boards`, contracts/README.md "Magic").
// The page edits through one shape, `Board`:
// an edit is applied here first (lib/magic.ts, the same ops as studio's) and then sent with the revision it was made
// on, one call after another, so the board never waits for the network and never runs ahead of studio.
import { stored } from "@/lib/hydrated";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, ApiError, message, ok, okOr, type S } from "@/lib/api";
import { followSession } from "@/lib/runs";
import { useFillWatch } from "@/lib/slowmo";
import { isOutage, onBack, OUTAGE_TEXT, whenUp } from "@/lib/health";
import { firstHint } from "@/components/create/sessions";
import {
  takesOf,
  type AssetRun,
  type BlockRun,
  type Estimate,
  type Kinds,
  type Plan,
} from "@/lib/magic-standard";
import type { Doc, MadeAt, Op, Takes } from "@/lib/magic";
import { sampleBoard } from "@/lib/magic-fixture";
import { studioSends, type SendApi } from "@/components/magic/send";

/** A run still queued or running. */
export type Going = { run: string; block: string; by: "user" | "assistant" };
const isGoing = (s: string) => s === "queued" || s === "running";
/** a studio board's runs still going, Make views' too */
const goingOf = (w: S<"MagicBoard">): Going[] => [
  ...(w.runs ?? [])
    .filter((r) => isGoing(r.status))
    .map((r) => ({ run: r.run_id, block: r.block, by: r.by })),
  ...(w.asset_runs ?? [])
    .filter((r) => isGoing(r.status))
    .map((r) => ({ run: r.run_id, block: r.asset, by: "user" as const })),
  // API 1.168: a shot's Slow-mo fill while it waits or renders (the board is read again until it lands)
  ...Object.entries(w.fills ?? {}).flatMap(([block, l]) =>
    l
      .filter((f) => f.current && f.run_id && (f.state === "waiting" || f.state === "running"))
      .map((f) => ({ run: f.run_id!, block, by: "user" as const })),
  ),
];

export type BoardRow = {
  id: string;
  name: string;
  lanes?: number;
  updated_at?: string;
  /** its length (Cards 2.9) */
  frames?: number;
  fps?: number;
};
export type Snapshot = { id: string; name: string; at: string; rev?: number; doc?: Doc };

/** One open board and what the page does to it. */
export type Board = {
  /** the boards, newest first; studio's carry when each was last edited and its lanes */
  boards: BoardRow[];
  id: string;
  name: string;
  doc: Doc;
  takes: Takes;
  canUndo: boolean;
  canRedo: boolean;
  snapshots: Snapshot[];
  /** what studio refused or failed (the board is read again) */
  error: string;
  /** an edit already applied here (`next`): kept and sent */
  edit: (ops: Op[], next: Doc) => void;
  /** studio's dry run of an edit: its warnings (API 1.112: the canvas op's memory check) */
  tryEdit: (ops: Op[]) => Promise<string[]>;
  /** API 1.112: the canvas each block's shown take was made for, when it is not the board's (studio's status) */
  madeAt: Record<string, MadeAt>;
  /** API 1.168: each slowed shot's fill versions and own run (Slow-mo), and the ready ones' signed links */
  fills: Record<string, S<"SlowmoFill">[]>;
  fillUrls: Record<string, string | undefined>;
  /** API 1.124: the running step of each Draft, then upscale pair (studio's status) */
  steps: Record<string, "draft" | "upscale">;
  /** API 1.138: Code shots out of date by options, texts, length or canvas alone: Run re-renders (0 tokens) */
  rerender: Record<string, true>;
  /** API 1.138: Change… on a Code shot (MagicCodeEdit): its plan (plan: true), else the new run's id */
  codeEdit: (block: string, body: S<"MagicCodeEdit">) => Promise<S<"RunPlan"> | string>;
  undo: () => void;
  redo: () => void;
  /** runs blocks (or `stale`: every block not done): how many asked for (-1: stale) */
  run: (ids: string[] | "stale") => number;
  /** API 1.127: draws a frame's panels (none named: those with no current take in the look), in a look */
  draw: (frame: string, panels?: string[], look?: "film" | "sketch") => void;
  /** the kinds studio serves (null until read) */
  kinds: Kinds | null;
  /** reads the kinds again (plan 70: a model turned on) */
  reloadKinds: () => void;
  /** every block's runs, oldest first (the run history) */
  runs: BlockRun[];
  /** the Make views runs, oldest first (phase E) */
  assetRuns: AssetRun[];
  /** the board's runs still queued or running (Stop, Stop runs (N)): each one's block (an asset's id for Make views)
   * and who ran it */
  going: Going[];
  /** stops runs: a queued one drops at once, a running one at its next safe point; the takes made stay */
  stop: (runs: string[]) => void;
  /** the board read again now (runs started elsewhere, the Assistant's, show) and its runs still going */
  fresh: () => Promise<Going[]>;
  /** Make views: one image per view of an asset, onto its sheet, on an image model (absent: the first) */
  makeViews: (
    asset: string,
    views: string[],
    more?: Omit<S<"MagicViewsCreate">, "revision" | "views">,
  ) => void;
  /** API 1.123: Sound › Revoice… on a shot: the board run (the take route's body and the board's revision), its id */
  revoice: (block: string, body: S<"RevoiceRequest">) => Promise<string>;
  /** API 1.124: Upscale… on a shot: its plan (plan: true), else the board run's id ("" when a match was reused) */
  upscale: (
    block: string,
    body: Omit<S<"MagicUpscale">, "revision">,
  ) => Promise<S<"UpscalePlan"> | string>;
  /** a block's GPU-time estimate (studio's plan), undefined while unknown here */
  estimate: (id: string) => Estimate | undefined;
  /** studio's plan of a pick (the ask rule) */
  plan: (pick: { stale: true } | { blocks: string[] }) => Promise<Plan>;
  /** ask before runs above this many GPU minutes (Magic settings) */
  askAbove: number;
  setAskAbove: (minutes: number) => void;
  saveSnapshot: (name: string) => void;
  restoreSnapshot: (s: Snapshot) => void;
  renameSnapshot: (s: Snapshot, name: string) => void;
  deleteSnapshot: (s: Snapshot) => void;
  switchTo: (id: string) => void;
  /** a new board at `target` (absent: 1280 × 720 · 24 fps); the Canvas dialog changes it later (API 1.112) */
  newBoard: (target?: S<"MagicTarget">, name?: string) => void;
  sampleBoard: () => void;
  /** renames a board (absent: the open one) */
  rename: (name: string, id?: string) => Promise<string>;
  /** deletes a board (absent: the open one; then the next opens) */
  remove: (id?: string) => void;
  /** Send to Timeline (phase G): studio's sends of this board */
  sends: SendApi;
  /** studio's revision of the board */
  revision: number;
  /** read studio's board again (the Assistant changed or ran it, API 1.87) */
  reload: () => void;
  /** the kept revisions, newest first (History, MagicBoard frame 8) */
  revisions: () => Promise<S<"MagicRevisionItem">[]>;
  /** the model that just named the board (API 1.91): "named by Qwen3.8" under its name, once per browser; "" none */
  namedBy?: string;
};

// ------------------------------------------------------------------------------------------------ in studio

type Wire = S<"MagicBoard">;
const CURRENT = "helm.magic.board";
const remember = (id: string) => stored.set(CURRENT, id);
const remembered = () => stored.get(CURRENT);
const board = (id: string) => ({ params: { path: { board_id: id } } });
const web = { "X-Helm-Client": "web" };
const toSnapshot = (s: S<"MagicSnapshot">): Snapshot => ({
  id: s.id,
  name: s.name,
  at: s.made_at,
  rev: s.revision,
});
/** The sample board as studio can keep it: its blocks and panels are drafts (its takes are pictures in this browser,
 * not take ids studio accepts). */
export function sampleDoc(): Doc {
  const d = sampleBoard().doc;
  return {
    ...d,
    // its models are names (lib/magic-fixture's); studio runs each kind's own first model
    blocks: d.blocks.map((b) => ({
      ...b,
      takes: [],
      pinned: undefined,
      request: {
        ...b.request,
        model: undefined,
        panels: b.request.panels?.map((p) => ({ ...p, takes: {} })),
      },
    })),
    assets: d.assets.map((a) => ({ ...a, sheet: [] })),
  };
}

/** The boards in studio: null until the first one is open. */
export function useApiBoard():
  (Board & { ready: true }) | { ready: false; error: string; retry: () => void } {
  const [boards, setBoards] = useState<BoardRow[]>([]);
  const [wire, setWire] = useState<Wire | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [error, setError] = useState("");
  const [kinds, setKinds] = useState<Kinds | null>(null);
  const [estimates, setEstimates] = useState<Record<string, Estimate>>({});
  const [askAbove, setAskAboveState] = useState(10);
  const rev = useRef(0);
  const pending = useRef(0);
  const current = useRef("");
  const chain = useRef<Promise<void>>(Promise.resolve());
  /** a call waits for the studio to answer (it is made again then) */
  const holding = useRef(false);

  /** studio's board: the revision always, the document once no edit of ours is still on its way */
  const show = useCallback((w: Wire) => {
    rev.current = w.revision;
    setWire(w);
    if (!pending.current) setDoc(w.doc as Doc);
  }, []);
  const open = useCallback(
    async (id: string) => {
      const [w, s] = await Promise.all([
        ok(api.GET("/v1/studio/magic/boards/{board_id}", board(id))) as Promise<Wire>,
        ok(api.GET("/v1/studio/magic/boards/{board_id}/snapshots", board(id))),
      ]);
      current.current = id;
      remember(id);
      pending.current = 0;
      show(w);
      setSnapshots(s.snapshots.map(toSnapshot));
    },
    [show],
  );
  const create = useCallback(
    async (body: S<"MagicBoardCreate">) => {
      const w = await ok(api.POST("/v1/studio/magic/boards", { headers: web, body }));
      setBoards((bs) => [{ id: w.id, name: w.name }, ...bs]);
      await open(w.id);
    },
    [open],
  );
  /** one call after another; a failure says why and reads the board again. The studio not answering (docs/mock/
   * ErrorStates.dc.html a3) holds the call instead: the banner says it (a board not loaded yet says it didn't load),
   * and the call is made again once the studio answers, so an edit is not lost (at most 5 times) */
  const queue = useCallback(
    (f: () => Promise<void>) => {
      const held = async (n = 0): Promise<void> => {
        try {
          await f();
        } catch (e) {
          if (!isOutage(e) || n >= 5) throw e;
          if (!current.current) setError(OUTAGE_TEXT);
          holding.current = true;
          await whenUp().finally(() => (holding.current = false));
          return held(n + 1);
        }
      };
      // its outcome: "" saved, else the refusal (what a press reports in place of done)
      const p = chain.current
        .then(() => held())
        .then(
          () => (setError(""), ""),
          async (e) => {
            setError(message(e));
            pending.current = 0;
            if (current.current) await open(current.current).catch(() => undefined);
            return message(e);
          },
        );
      chain.current = p.then(() => undefined);
      return p;
    },
    [open],
  );

  const reloadKinds = useCallback(
    () => void ok(api.GET("/v1/studio/magic/kinds")).then(setKinds, () => undefined),
    [],
  );
  // the kinds and the settings, once
  useEffect(() => {
    reloadKinds();
    ok(api.GET("/v1/studio/magic/settings")).then(
      (s) => setAskAboveState(s.ask_above_gpu_minutes),
      () => undefined,
    );
  }, [reloadKinds]);

  /** the board again (a run moved on): only while no edit of ours is on its way, which brings it anyway */
  const refresh = useCallback(async () => {
    const id = current.current;
    if (!id || pending.current) return;
    const w = (await ok(api.GET("/v1/studio/magic/boards/{board_id}", board(id)))) as Wire;
    if (current.current === id && !pending.current) {
      show(w);
      setBoards((bs) => bs.map((b) => (b.id === id ? { id, name: w.name } : b)));
    }
  }, [show]);
  // the studio is back (ErrorStates a2): the board as it is now
  useEffect(() => {
    const off = onBack(() => void refresh().catch(() => undefined));
    return () => off();
  }, [refresh]);
  // API 1.91: an untitled board is named from its first prompt, then perhaps by the namer: its session says so
  const [namedBy, setNamedBy] = useState("");
  useEffect(() => {
    if (!namedBy) return;
    const t = setTimeout(() => setNamedBy(""), 6000);
    return () => clearTimeout(t);
  }, [namedBy]);
  const naming = useRef(false);
  const untitled = wire?.title_source === "default" || wire?.title_source === "prompt";
  useEffect(() => {
    naming.current = untitled;
  }, [untitled]);
  // alpha.18 row 8: a fill of a slowed shot's take started from another session (a sequence's, the fill route's)
  useFillWatch(
    (wire?.doc.blocks ?? []).flatMap((b) => (b.kind === "video" && b.frames ? b.takes : [])),
    refresh,
  );
  // the board's runs move through its session's events (status, progress, outputs): read it again on them
  const session = wire?.session_id ?? null;
  useEffect(() => {
    if (!session) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const stop = followSession(session, (e) => {
      if (e.type === "session") {
        // the namer's answer for a name nobody typed (a replay of an old one finds the board named already)
        if (!naming.current || e.data.title_source !== "model") return;
        naming.current = false;
        void refresh().catch(() => undefined);
        if (e.data.named_by && firstHint()) setNamedBy(e.data.named_by);
        return;
      }
      clearTimeout(t);
      t = setTimeout(() => void refresh().catch(() => undefined), 250);
    });
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [session, refresh]);
  // every block's estimate at this revision (studio's plan)
  const planKey = wire ? `${wire.id}:${wire.revision}:${wire.runs?.length ?? 0}` : "";
  useEffect(() => {
    if (!wire || !wire.doc.blocks.length) return;
    let gone = false;
    // the blocks and (API 1.82) the morphs; never a scene (API 1.127: one named refuses the whole plan)
    const ids = [
      ...wire.doc.blocks.filter((b) => b.kind !== "scene").map((b) => b.id),
      ...wire.doc.transitions.filter((t) => t.kind === "morph" && t.between).map((t) => t.id),
    ].slice(0, 200);
    ok(
      api.POST("/v1/studio/magic/boards/{board_id}/plan", {
        ...board(wire.id),
        body: { blocks: ids },
      }),
    ).then(
      (p) => {
        if (gone) return;
        const m: Record<string, Estimate> = {};
        for (const b of p.blocks)
          m[b.block] = b.reason
            ? { seconds: null, host: null, source: "unknown", reason: b.reason }
            : {
                seconds: b.seconds,
                host: b.host,
                source: b.source,
                ...(b.code && { code: b.code }),
              };
        setEstimates(m);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
    // the plan follows the revision and the runs, not every render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey]);

  // a board the address names later (navigate to /magic?b= while the page is open)
  const named = useSearchParams()?.get("b") ?? null;
  useEffect(() => {
    if (named && current.current && named !== current.current)
      queue(async () => {
        if (named !== current.current) await open(named);
      });
  }, [named, queue, open]);

  /** the boards, then the one to show (a first visit makes one); again from Retry (ErrorStates a3) */
  const start = useCallback(
    () =>
      queue(async () => {
        const { boards: list } = await ok(api.GET("/v1/studio/magic/boards"));
        setBoards(
          list.map(({ id, name, lanes, updated_at, frames, fps }) => ({
            id,
            name,
            lanes,
            updated_at,
            frames,
            fps,
          })),
        );
        // the board the address names (the Assistant's navigate, API 1.87), else the one open last
        const asked = new URLSearchParams(location.search).get("b");
        const want =
          list.find((b) => b.id === asked) ?? list.find((b) => b.id === remembered()) ?? list[0];
        if (want) await open(want.id);
        else await create({});
      }),
    [queue, open, create],
  );
  useEffect(() => void start(), [start]);

  const takes = useMemo(
    () => (wire ? takesOf(wire.doc as Doc, wire.runs ?? [], wire.takes ?? {}) : {}),
    [wire],
  );
  // Retry (ErrorStates a3): a load already waiting for the studio goes on by itself once it answers, no second one
  if (!wire || !doc) return { ready: false, error, retry: () => !holding.current && start() };
  const id = wire.id;
  /** a call made on a revision studio has written past since (a run's take joined its block): made again, once, on
   * the revision as it is now */
  const fresh = <T>(send: () => Promise<T>): Promise<T> =>
    send().catch(async (e) => {
      if (
        !(e instanceof ApiError) ||
        e.status !== 409 ||
        !/changed since you opened it/.test(e.message)
      )
        throw e;
      rev.current = (
        (await ok(api.GET("/v1/studio/magic/boards/{board_id}", board(id)))) as Wire
      ).revision;
      return send();
    });
  return {
    ready: true,
    boards,
    id,
    name: wire.name,
    namedBy,
    doc,
    takes,
    canUndo: wire.can_undo,
    canRedo: wire.can_redo,
    snapshots,
    error,
    edit: (ops, next) => {
      setDoc(next);
      pending.current++;
      queue(async () => {
        // made on a board being left: dropped (the one opening is shown)
        if (current.current !== id)
          return void (pending.current = Math.max(0, pending.current - 1));
        const send = () =>
          ok(
            api.POST("/v1/studio/magic/boards/{board_id}/edits", {
              ...board(id),
              headers: web,
              body: { base_revision: rev.current, ops: ops as unknown as S<"MagicOp">[] },
            }),
          );
        // a studio write since (a run's take joined its block): the same ops on the board as it is now, once
        const r = await fresh(send);
        // a failure before it zeroed the count
        pending.current = Math.max(0, pending.current - 1);
        if (current.current === id) show(r.board);
      });
    },
    tryEdit: (ops) =>
      ok(
        api.POST("/v1/studio/magic/boards/{board_id}/edits", {
          ...board(id),
          headers: web,
          body: {
            base_revision: rev.current,
            ops: ops as unknown as S<"MagicOp">[],
            dry_run: true,
          },
        }),
      ).then((r) => r.warnings),
    madeAt: Object.fromEntries(
      Object.entries(wire.status ?? {}).flatMap(([b, st]) => (st.made_at ? [[b, st.made_at]] : [])),
    ),
    fills: wire.fills ?? {},
    fillUrls: Object.fromEntries(
      Object.values(wire.fills ?? {})
        .flat()
        .flatMap((f) => (f.take_id ? [[f.take_id, wire.takes?.[f.take_id]?.url]] : [])),
    ),
    steps: Object.fromEntries(
      Object.entries(wire.status ?? {}).flatMap(([b, st]) => (st.step ? [[b, st.step]] : [])),
    ),
    rerender: Object.fromEntries(
      Object.entries(wire.status ?? {}).flatMap(([b, st]) => (st.rerender ? [[b, true]] : [])),
    ),
    codeEdit: async (block, body) => {
      const r = await ok(
        api.POST("/v1/studio/magic/boards/{board_id}/blocks/{block}/code-edit", {
          params: { path: { board_id: id, block } },
          headers: web,
          body,
        }),
      );
      if (body.plan) return r as S<"RunPlan">;
      const st = r as S<"MagicRunStarted">;
      if (current.current === id) show(st.board);
      const s = st.started.find((x) => x.block === block);
      if (!s) throw new Error(st.skipped[0]?.reason ?? "Change… did not start.");
      return s.run_id;
    },
    // nothing to go to is nothing to do (a key press)
    undo: () =>
      (wire.can_undo || pending.current > 0) &&
      queue(async () =>
        show(
          await fresh(() =>
            ok(
              api.POST("/v1/studio/magic/boards/{board_id}/undo", {
                ...board(id),
                headers: web,
                body: { revision: rev.current },
              }),
            ),
          ),
        ),
      ),
    redo: () =>
      wire.can_redo &&
      queue(async () =>
        show(
          await fresh(() =>
            ok(
              api.POST("/v1/studio/magic/boards/{board_id}/redo", {
                ...board(id),
                headers: web,
                body: { revision: rev.current },
              }),
            ),
          ),
        ),
      ),
    run: (ids) => {
      queue(async () => {
        const r = await fresh(() =>
          ok(
            api.POST("/v1/studio/magic/boards/{board_id}/run", {
              ...board(id),
              headers: web,
              body:
                ids === "stale"
                  ? { revision: rev.current, stale: true }
                  : { revision: rev.current, blocks: ids },
            }),
          ),
        );
        if (current.current === id) show(r.board);
      });
      return ids === "stale" ? -1 : ids.length;
    },
    draw: (frame, panels, look) =>
      queue(async () => {
        const r = await fresh(() =>
          ok(
            api.POST("/v1/studio/magic/boards/{board_id}/run", {
              ...board(id),
              headers: web,
              body: {
                revision: rev.current,
                panels: panels?.length
                  ? panels.map((panel) => ({ block: frame, panel }))
                  : [{ block: frame }],
                ...(look ? { look } : {}),
              },
            }),
          ),
        );
        if (current.current === id) show(r.board);
      }),
    revoice: async (block, body) => {
      const r = await fresh(() =>
        ok(
          api.POST("/v1/studio/magic/boards/{board_id}/blocks/{block}/revoice", {
            params: { path: { board_id: id, block } },
            headers: web,
            body: { ...body, revision: rev.current },
          }),
        ),
      );
      if (current.current === id) show(r.board);
      const s = r.started.find((x) => x.block === block);
      if (!s) throw new Error(r.skipped[0]?.reason ?? "The revoice run did not start.");
      return s.run_id;
    },
    upscale: async (block, body) => {
      const path = { params: { path: { board_id: id, block } }, headers: web };
      if (body.plan)
        return (await ok(
          api.POST("/v1/studio/magic/boards/{board_id}/blocks/{block}/upscale", {
            ...path,
            body: { ...body, revision: rev.current },
          }),
        )) as S<"UpscalePlan">;
      const r = (await fresh(() =>
        ok(
          api.POST("/v1/studio/magic/boards/{board_id}/blocks/{block}/upscale", {
            ...path,
            body: { ...body, revision: rev.current },
          }),
        ),
      )) as S<"MagicRunStarted">;
      if (current.current === id) show(r.board);
      return r.started.find((x) => x.block === block)?.run_id ?? "";
    },
    kinds,
    reloadKinds,
    runs: wire.runs ?? [],
    assetRuns: wire.asset_runs ?? [],
    going: goingOf(wire),
    fresh: async () => {
      const w = (await ok(api.GET("/v1/studio/magic/boards/{board_id}", board(id)))) as Wire;
      if (current.current === id && !pending.current) show(w);
      return goingOf(w);
    },
    // each run's own cancel (409: it ended meanwhile); the board is read again after
    stop: (runs) =>
      queue(async () => {
        await Promise.all(
          runs.map((run_id) =>
            okOr(
              api.POST("/v1/studio/runs/{run_id}/cancel", { params: { path: { run_id } } }),
              409,
            ),
          ),
        );
        await refresh();
      }),
    makeViews: (asset, views, more) =>
      queue(async () => {
        const r = await fresh(() =>
          ok(
            api.POST("/v1/studio/magic/boards/{board_id}/assets/{asset_id}/views", {
              params: { path: { board_id: id, asset_id: asset } },
              headers: web,
              body: { revision: rev.current, views, ...more },
            }),
          ),
        );
        if (current.current === id) show(r.board);
      }),
    // the revision studio last answered (an edit still on its way is a 409, said in the dialog)
    sends: studioSends(id, wire.revision),
    revision: wire.revision,
    reload: () => void refresh().catch(() => undefined),
    revisions: () =>
      ok(
        api.GET("/v1/studio/magic/boards/{board_id}/revisions", {
          params: { path: { board_id: id }, query: { limit: 30 } },
        }),
      ).then((r) => r.revisions),
    estimate: (b) => estimates[b],
    plan: (pick) =>
      ok(api.POST("/v1/studio/magic/boards/{board_id}/plan", { ...board(id), body: pick })),
    askAbove,
    setAskAbove: (m) => {
      setAskAboveState(m);
      void ok(api.PUT("/v1/studio/magic/settings", { body: { ask_above_gpu_minutes: m } })).catch(
        (e) => setError(message(e)),
      );
    },
    saveSnapshot: (name) =>
      queue(async () => {
        const s = await ok(
          api.POST("/v1/studio/magic/boards/{board_id}/snapshots", {
            ...board(id),
            body: { name },
          }),
        );
        setSnapshots((all) => [toSnapshot(s), ...all]);
      }),
    restoreSnapshot: (s) =>
      queue(async () =>
        show(
          await ok(
            api.POST("/v1/studio/magic/boards/{board_id}/restore", {
              ...board(id),
              headers: web,
              body: { revision: rev.current, to: s.rev! },
            }),
          ),
        ),
      ),
    renameSnapshot: (s, name) =>
      queue(async () => {
        const n = await ok(
          api.PATCH("/v1/studio/magic/boards/{board_id}/snapshots/{snapshot_id}", {
            params: { path: { board_id: id, snapshot_id: s.id } },
            body: { name },
          }),
        );
        setSnapshots((all) => all.map((x) => (x.id === s.id ? toSnapshot(n) : x)));
      }),
    deleteSnapshot: (s) =>
      queue(async () => {
        await ok(
          api.DELETE("/v1/studio/magic/boards/{board_id}/snapshots/{snapshot_id}", {
            params: { path: { board_id: id, snapshot_id: s.id } },
          }),
        );
        setSnapshots((all) => all.filter((x) => x.id !== s.id));
      }),
    switchTo: (to) => queue(() => open(to)),
    newBoard: (target, name) =>
      queue(() => create({ ...(target && { target }), ...(name && { name }) })),
    sampleBoard: () => queue(() => create({ name: sampleBoard().name, doc: sampleDoc() as never })),
    rename: (name, which = id) =>
      queue(async () => {
        const w = await ok(
          api.PATCH("/v1/studio/magic/boards/{board_id}", { ...board(which), body: { name } }),
        );
        setBoards((bs) => bs.map((b) => (b.id === which ? { ...b, name: w.name } : b)));
        if (which === current.current) show(w);
      }),
    remove: (which = id) =>
      queue(async () => {
        await ok(api.DELETE("/v1/studio/magic/boards/{board_id}", board(which)));
        const rest = boards.filter((b) => b.id !== which);
        setBoards(rest);
        if (which !== current.current) return;
        if (rest.length) await open(rest[0].id);
        else await create({});
      }),
  };
}
