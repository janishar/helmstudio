"use client";
// Plan 62 P8 (RedesignPipelinesEntry P3, P4; PD3): the header is the breadcrumb (Pipelines › the title, its menu Rename
// and All pipelines), Saved, the facts, the problems as a chip (its menu selects each), Studio | Graph, the memory chip
// and Run ⌘↵; the canvas fills the page with the last batch as a drawer at its foot; the inspector's empty state is the
// title, Remote calls and the keys; a node's inspector is "Kind Title ⋯" (the canvas's node menu: Rename, Duplicate,
// Disconnect, Remove ⌫), its settings, Flow (Next) and its problem count.
// The pipeline editor (docs/mock/PipelineGraph.dc.html, plan 16.2): the pipeline's graph (components/pipelines/canvas,
// loaded only here), the selected node's settings in the side panel, and its last batch's run table. Edits are
// checked by lib/pipeline and POST /pipelines/validate, saved with debounce by PUT with the version (409 reloads),
// and undone with ⌘Z / ⇧⌘Z. Run opens New batch with the pipeline's inputs as columns. Agent nodes (M4b stage A):
// the Judge panel (checklist, keep, retry, mode, model, memory: PipelineGraph.dc.html's aside), Write and Decide
// (docs/mock/AgentNodes.dc.html), Memory (read or write) and the Memory dialog. Stage B (docs/mock/AgentSettings.dc.html,
// DirectorChat.dc.html): the Agent panel (instruction, reads, tools, how it ends, caps, model source, director), a
// step's fan-out, a custom node's fields, the pipeline's Remote calls, and Chat with director for the last batch. The
// memory chip is Create's, for the host of the first step's env; steps show the last batch's progress. The
// Studio | Graph switch (⌘\) opens the pipeline's Studio view (components/pipelines/studio, docs/mock/Pipeline.dc.html).
import { plural } from "@/lib/format";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp, MoreHorizontal, Plus, X } from "lucide-react";
import { ErrorNote, Info } from "@/components/kit";
import { Mod, mod, openMenu } from "@/components/context-menu";
import { RowsBar, StateDot } from "@/components/pipelines/batch-menu";
import { FullScreen } from "@/components/media";
import { Problems } from "@/components/graph/panel";
import { MemoryDialog, useMemory } from "@/components/pipelines/memory";
import { NewBatch } from "@/components/pipelines/new-batch";
import { JudgeTest } from "@/components/pipelines/judge-test";
import { followBatch } from "@/components/pipelines/pipelines";
import { ChatPanel, useChat } from "@/components/pipelines/chat";
import { rowMarks } from "@/lib/chat";
import { RunTable } from "@/components/pipelines/run-table";
import { TitleMenu } from "@/components/pipelines/title-menu";
import { HostControls, PipelineStudio, ViewSwitch } from "@/components/pipelines/studio";
import { Memory, useHosts } from "@/components/create/memory-chip";
import { hostMemory } from "@/lib/hosts";
import { stepProgress } from "@/lib/pipeline-run";
import type { CanvasMenus, CanvasProps } from "@/components/pipelines/canvas";
import { api, ApiError, errorText, message, ok, type S } from "@/lib/api";
import { applyBatchEvent, type BatchView } from "@/lib/batches";
import { docOf, mergeProblems, paletteOf, type Doc, type Palette, type Problem } from "@/lib/graph";
import { history, historyOf } from "@/lib/graph-edit";
import { until, useAssistantChanges, useScreenTools } from "@/components/assistant/tools";
import { editorTools } from "@/components/pipelines/assistant";
import { presetNames } from "@/lib/studio";
import { withThinking } from "@/lib/providers";
import { useUser } from "@/components/shell";
import {
  addRewrite,
  blankPipeline,
  AGENT_TOOLS,
  agentCaps,
  bindCandidates,
  customOutputs,
  directorOf,
  fanCandidates,
  fieldKind,
  chooseWorkflow,
  connectNodes,
  disconnectNodes,
  edgeOut,
  gateCandidates,
  KIND_NAMES,
  nodeLabel,
  order,
  outputCandidates,
  pipelineProblems,
  resolveModels,
  setCap,
  removePipelineNodes,
  setNode,
  setRoutes,
  setThen,
  settable,
  stepNumbers,
  stepTakes,
  textCandidates,
  WRITE_INSTRUCTION,
  type PDoc,
  type PProblem,
  type RuleEnv,
} from "@/lib/pipeline";
import { TextArea } from "@/components/expand-text";
import { useHydrated } from "@/lib/hydrated";

type Pipeline = S<"Pipeline">;
type Workflow = S<"Workflow">;
type View = "studio" | "graph";
type Edit = (f: (d: PDoc) => PDoc) => void;

const PipelineCanvas = dynamic<CanvasProps>(
  () => import("@/components/pipelines/canvas").then((m) => m.PipelineCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full items-center justify-center text-t2">Loading the graph…</div>
    ),
  },
);

const SAVE_MS = 700;
const docOfPipeline = (p: Pipeline): PDoc => ({
  title: p.title,
  nodes: p.nodes,
  edges: p.edges,
  ...(p.remote ? { remote: p.remote } : {}), // its Remote calls setting is part of the document
});
const asProblems = (ps: PProblem[]) => ps as unknown as Problem[];

/** The palette from the workflows' own node schemas, when GET /nodes can't answer. */
function paletteFromWorkflows(ws: Workflow[]): Palette {
  const out: Palette = {};
  for (const w of ws)
    for (const s of Object.values(w.node_schemas))
      out[s.kind] = { ...s, envs: [...new Set([...(out[s.kind]?.envs ?? []), w.env])] };
  return out;
}

/** A source as the panel offers it: "Input · prompt", "Step 1 · Qwen Image · takes", "Gate · picked". */
export function sourceLabel(doc: PDoc, src: string, titles: Record<string, string>) {
  if (src.startsWith("$")) {
    const name = src.slice(1);
    const i = Object.values(doc.nodes)
      .flatMap((n) => (n.kind === "inputs" ? n.inputs : []))
      .find((x) => x.name === name);
    return `Input · ${i?.label ?? name}`;
  }
  const [id, what] = src.split(".");
  const n = stepNumbers(doc)[id];
  return `${n ? `Step ${n} · ` : ""}${nodeLabel(doc, id, titles)} · ${what}`;
}

export function PipelineEditor({
  pipeline,
  workflows,
  asks = [],
  nodes,
  sources = null,
  custom = [],
  view: initialView = "graph",
}: {
  pipeline: Pipeline;
  workflows: Workflow[];
  /** the ask workflows a judge, write or decide may run (never listed: read by id) */
  asks?: Workflow[];
  nodes: S<"NodePalette"> | null;
  /** the local servers and remote providers a model may name (GET /model-sources) */
  sources?: S<"ModelSourceList"> | null;
  /** the custom nodes pipelines_service registered (GET /custom-nodes) */
  custom?: S<"CustomNode">[];
  /** the view it opens in (`?view=studio`) */
  view?: View;
}) {
  const [view, setViewState] = useState<View>(initialView);
  // the key's glyph is the browser's (⌘ on a Mac): drawn once hydrated, so the server render matches
  const hydrated = useHydrated();
  const setView = useCallback((v: View) => {
    setViewState(v);
    // in the URL without a server round trip, so a reload stays in the view
    window.history.replaceState(null, "", v === "studio" ? `?view=studio` : location.pathname);
  }, []);
  // ⌘\ (Ctrl+\) switches Studio and Graph, as in Create (plan 05-ui.md 8.2)
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setView(viewRef.current === "graph" ? "studio" : "graph");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, setView]);
  const [h, dispatch] = useReducer(history<PDoc>, pipeline, (p) => historyOf(docOfPipeline(p)));
  const doc = h.present;
  const palette = useMemo(
    () => (nodes ? paletteOf(nodes) : paletteFromWorkflows(workflows)),
    [nodes, workflows],
  );
  const wfDocs = useMemo(
    () =>
      Object.fromEntries([...workflows, ...asks].map((w) => [w.id, docOf(w)])) as Record<
        string,
        Doc
      >,
    [workflows, asks],
  );
  const titles = useMemo(
    () => ({
      ...pipeline.workflow_titles,
      ...Object.fromEntries([...workflows, ...asks].map((w) => [w.id, w.title])),
      ...Object.fromEntries(custom.map((c) => [`custom:${c.name}`, c.title])),
    }),
    [pipeline.workflow_titles, workflows, asks, custom],
  );
  const env: RuleEnv = useMemo(
    () => ({
      providers: sources?.sources ?? [],
      remoteOn: sources?.remote_enabled ?? false,
      custom,
      auto: sources?.auto
        ? `${sources.auto.kind}:${sources.auto.provider}/${sources.auto.model}`
        : undefined,
    }),
    [sources, custom],
  );

  const [cur, setCur] = useState(pipeline);
  const base = useRef(pipeline);
  const saved = useRef(doc);
  const latest = useRef(doc);
  useEffect(() => {
    latest.current = doc;
  });
  const [server, setServer] = useState<{
    doc: PDoc;
    problems: PProblem[];
    models?: Record<string, string>;
  } | null>(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const memory = useMemory(pipeline.id);
  const [saving, setSaving] = useState<"" | "saving" | "failed">("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [flowKey, setFlowKey] = useState(0);
  const [running, setRunning] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const router = useRouter();
  // the assistant's edits: one "Undo assistant changes"; a hand edit or a reload ends them
  const ai = useAssistantChanges(latest, (d) => dispatch({ type: "edit", doc: d }));
  const clearAi = ai.clear;
  // Add note opened by the assistant, prefilled; open as a ref for its wait
  const [notePrefill, setNotePrefill] = useState("");
  const memoryOpenRef = useRef(false);
  useEffect(() => {
    memoryOpenRef.current = memoryOpen;
  });

  const client = useMemo(
    () => pipelineProblems(doc, wfDocs, palette, undefined, {}, undefined, env),
    [doc, wfDocs, palette, env],
  );
  const problems = useMemo(
    () =>
      (server?.doc === doc
        ? mergeProblems(asProblems(client), asProblems(server.problems))
        : asProblems(client)) as unknown as PProblem[],
    [client, server, doc],
  );

  const edit: Edit = useCallback(
    (f) => {
      const next = f(latest.current);
      if (next !== latest.current) {
        clearAi();
        dispatch({ type: "edit", doc: next });
      }
    },
    [clearAi],
  );

  // ---------------------------------------------------------------- check and save
  const save = useCallback(
    async (d: PDoc) => {
      let canSave = !pipelineProblems(d, wfDocs, palette, undefined, {}, undefined, env).some(
        (p) => p.blocks === "save",
      );
      try {
        const v = await ok(api.POST("/v1/studio/pipelines/validate", { body: d }));
        setServer({ doc: d, problems: v.problems, models: v.models });
        canSave = v.can_save;
      } catch {
        // studio can't check now: the client's check stands
      }
      if (d === saved.current || !canSave) return;
      setSaving("saving");
      try {
        const { data, error, response } = await api.PUT("/v1/studio/pipelines/{pipeline_id}", {
          params: { path: { pipeline_id: base.current.id } },
          body: { ...d, version: base.current.version },
        });
        if (response.status === 409) {
          const fresh = (await ok(
            api.GET("/v1/studio/pipelines/{pipeline_id}", {
              params: { path: { pipeline_id: base.current.id } },
            }),
          )) as Pipeline;
          base.current = fresh;
          setCur(fresh);
          saved.current = docOfPipeline(fresh);
          dispatch({ type: "reset", doc: saved.current });
          clearAi();
          setFlowKey((k) => k + 1);
          setNotice(
            `This pipeline was changed elsewhere; it is reloaded at version ${fresh.version}. Your last edits were not saved.`,
          );
        } else if (response.status === 422 && error && "problems" in error && error.problems) {
          setServer({ doc: d, problems: error.problems });
        } else if (!response.ok || !data) {
          throw new ApiError(response.status, errorText(response.status, error));
        } else {
          base.current = data as Pipeline;
          setCur(data as Pipeline);
          saved.current = d;
          if (data.problems) setServer({ doc: d, problems: data.problems });
        }
        setSaving("");
      } catch (e) {
        setSaving("failed");
        setError(message(e));
      }
    },
    [wfDocs, palette, env, clearAi],
  );
  const queue = useRef<Promise<void>>(Promise.resolve());
  const flush = useCallback(() => {
    const d = latest.current;
    queue.current = queue.current.then(() => save(d));
    return queue.current;
  }, [save]);
  const checked = useRef<PDoc | null>(null);
  useEffect(() => {
    if (checked.current === doc) return;
    const t = setTimeout(() => {
      checked.current = doc;
      void flush();
    }, SAVE_MS);
    return () => clearTimeout(t);
  }, [doc, flush]);
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(
    () => () => {
      if (latest.current !== saved.current) void flushRef.current();
    },
    [],
  );

  // undo / redo while focus is not in a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable], dialog")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------------------------------------------------------------- the last batch's run table, live
  const last = cur.last_batch;
  const lastId = last?.id ?? null;
  const [run, setRun] = useState<BatchView | null>(null);
  const [viewer, setViewer] = useState<{ takes: S<"Take">[]; i: number } | null>(null);
  useEffect(() => {
    if (!lastId) return;
    let stop = false;
    let unfollow: (() => void) | undefined;
    const path = { path: { batch_id: lastId } };
    Promise.all([
      ok(api.GET("/v1/studio/batches/{batch_id}", { params: path })),
      ok(
        api.GET("/v1/studio/batches/{batch_id}/rows", {
          params: { ...path, query: { limit: 100 } },
        }),
      ),
    ])
      .then(([batch, page]) => {
        if (stop) return;
        setRun({ batch, rows: page.rows });
        unfollow = followBatch(lastId, ["batch", "row"], (e) =>
          setRun((v) => v && applyBatchEvent(v, e)),
        );
      })
      .catch(() => undefined);
    return () => {
      stop = true;
      unfollow?.();
    };
  }, [lastId]);
  async function retryRow(r: S<"BatchRow">) {
    if (!lastId) return;
    try {
      const row = await ok(
        api.POST("/v1/studio/batches/{batch_id}/rows/{row}/retry", {
          params: { path: { batch_id: lastId, row: String(r.row) } },
        }),
      );
      setRun((v) => v && applyBatchEvent(v, { seq: 0, type: "row", ts: "", data: row }));
    } catch (e) {
      setError(message(e));
    }
  }
  async function openTakes(ids: string[]) {
    try {
      const takes = await Promise.all(
        ids.map((t) =>
          ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: t } } })),
        ),
      );
      if (takes.length) setViewer({ takes, i: 0 });
    } catch (e) {
      setError(message(e));
    }
  }

  const ns = Object.values(doc.nodes);
  const count = (k: string) => ns.filter((n) => n.kind === k).length;
  // the models as studio resolves them (the client's own until it has answered for this document)
  const models =
    server?.doc === doc && server.models ? server.models : resolveModels(doc, wfDocs, env);
  // the director's chat with the last batch (docs/mock/DirectorChat.dc.html)
  const director = directorOf(doc);
  const [chatOpen, setChatOpen] = useState(false);
  const chat = useChat(run?.batch.director ? (lastId ?? null) : null);
  const firstWorkflow = workflows.find((w) => !w.off)?.id; // plan 70: never one on an off model
  // ponytail: progress counts the rows loaded (the first 100); a bigger batch's bar stops short of its total
  const progress = useMemo(
    () => (run ? stepProgress(doc, run.rows, run.batch.counts.total) : undefined),
    [doc, run],
  );
  const media = useMemo(
    () => Object.fromEntries(workflows.map((w) => [w.id, w.media ?? "image"])),
    [workflows],
  );
  // the memory chip: the host of the first step's env; none before the pipeline has a step
  const hosts = useHosts();
  const firstStep = order(doc).find((x) => doc.nodes[x].kind === "step");
  const firstEnv = (() => {
    const n = firstStep ? doc.nodes[firstStep] : undefined;
    return n?.kind === "step" ? workflows.find((w) => w.id === n.workflow)?.env : undefined;
  })();
  const host = hostMemory(hosts, firstEnv);
  const sel = selected && doc.nodes[selected] ? selected : null;
  const blocked = problems.length > 0;
  // plan 46: the canvas's menus (a node's, the empty canvas's) for the Assistant's menu and press
  const canvasMenus = useRef<CanvasMenus | null>(null);

  // the assistant's editor actions (plan 18 §22.5): lib/pipeline edits on the freshest document, checked after each
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- the refs are read when an action runs, after render
    editorTools({
      menus: () => canvasMenus.current,
      pipeline: cur,
      doc: () => latest.current,
      edit: ai.edit,
      wfDocs,
      palette,
      env,
      titles,
      models,
      problems,
      selected: sel,
      select: setSelected,
      view,
      unsaved: () => latest.current !== saved.current,
      defaultWorkflow: firstWorkflow,
      custom,
      save: flush,
      newPipeline: async (title) => {
        const p = (await ok(
          api.POST("/v1/studio/pipelines", { body: blankPipeline(title) }),
        )) as Pipeline;
        router.push(`/pipelines/${p.id}`);
        return p;
      },
      deletePipeline: async () => {
        await ok(
          api.DELETE("/v1/studio/pipelines/{pipeline_id}", {
            params: { path: { pipeline_id: pipeline.id } },
          }),
        );
        router.push("/pipelines");
      },
      memory: memory.list?.items ?? null,
      reloadMemory: memory.load,
      addNote: async (text) => {
        const before = new Set((memory.list?.items ?? []).map((m) => m.id));
        setNotePrefill(text);
        setMemoryOpen(true);
        await until(() => memoryOpenRef.current, 2000);
        // ponytail: waits while the dialog is open (no cap), as the user's Save is the click
        await until(() => !memoryOpenRef.current, 24 * 3600_000);
        const now = await ok(
          api.GET("/v1/studio/memory", { params: { query: { pipeline_id: pipeline.id } } }),
        );
        return now.items.find((m) => !before.has(m.id))?.id ?? null;
      },
    }),
  );

  const facts = [
    run ? plural(run.batch.counts.total, "item") : "",
    plural(count("step"), "step"),
    count("gate") ? plural(count("gate"), "gate") : "",
    count("judge") ? plural(count("judge"), "judge") : "",
    count("agent") ? plural(count("agent"), "agent") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const runNow = () => void flush().then(() => setRunning(true));
  // ⌘↵ (Ctrl+Enter) is Run's key, unless a dialog is open or a problem blocks it
  const runKey = useRef<(() => void) | null>(null);
  useEffect(() => {
    runKey.current = blocked || running ? null : runNow;
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== "Enter" || document.querySelector("dialog[open]"))
        return;
      e.preventDefault();
      runKey.current?.();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  /** the problems chip's menu: each problem; one on a node selects it */
  const problemsMenu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: plural(problems.length, "problem"),
      items: problems.map((p) => ({
        label: p.node ? `${nodeLabel(doc, p.node, titles)}: ${p.message}` : p.message,
        onPick: () => {
          if (p.node) {
            setView("graph");
            setSelected(p.node);
          }
        },
      })),
    });
  const head = (
    <header className="flex h-header shrink-0 items-center gap-2.5">
      <nav aria-label="Breadcrumb" className="crumbs">
        <Link href="/pipelines">Pipelines</Link>
        <ChevronRight size={14} aria-hidden className="shrink-0" />
        <TitleMenu title={doc.title} onRename={(t) => edit((d) => ({ ...d, title: t }))} />
        <span className="mono text-micro text-t2">v{cur.version}</span>
      </nav>
      <span className="mono text-micro whitespace-nowrap text-t2" aria-live="polite">
        {saving === "saving" ? "Saving…" : saving === "failed" ? "Not saved" : "Saved"}
      </span>
      {view === "graph" && (
        <span className="mono truncate text-micro text-t2 max-xl:hidden">{facts}</span>
      )}
      {problems.length > 0 && (
        <button type="button" className="danger h-chip-sm px-3" onClick={problemsMenu}>
          {plural(problems.length, "problem")}
        </button>
      )}
      {director && run?.batch.director && (
        <button
          type="button"
          className="chip h-chip-sm"
          aria-pressed={chatOpen}
          onClick={() => setChatOpen((o) => !o)}
        >
          Director
        </button>
      )}
      <div className="grow" />
      {ai.changed && (
        <button type="button" className="chip" onClick={ai.undo}>
          Undo assistant changes
        </button>
      )}
      <ViewSwitch view={view} onView={setView} />
      {host && (
        <Memory memory={host}>
          <HostControls hosts={hosts} env={firstEnv ?? ""} />
        </Memory>
      )}
      <button
        type="button"
        className="key h-key px-[18px]"
        disabled={blocked}
        title={blocked ? plural(problems.length, "problem") : undefined}
        onClick={runNow}
      >
        Run <kbd className="ml-1.5 font-mono text-micro opacity-70">{hydrated ? mod("↵") : ""}</kbd>
      </button>
    </header>
  );

  if (view === "studio")
    return (
      <PipelineStudio
        pipelineId={pipeline.id}
        doc={doc}
        workflows={workflows}
        titles={titles}
        hosts={hosts}
        head={head}
        onAddStep={() => setView("graph")}
        onOpenGraph={(id) => {
          setView("graph");
          setSelected(id);
        }}
        onRename={(id, t) => edit((d) => setNode(d, id, { ...d.nodes[id], title: t } as PNodeOf))}
        onRemove={(id) => edit((d) => removePipelineNodes(d, [id]))}
      />
    );

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-5 pt-4 pb-5">
        {head}
        {notice && (
          <p role="status" className="rounded-xl bg-s2 px-3 py-2 text-[13px]">
            {notice}
            <button type="button" className="chip ml-3 h-7" onClick={() => setNotice("")}>
              OK
            </button>
          </p>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div
          className="panel relative min-h-[440px] flex-1 overflow-hidden"
          style={{ background: "var(--in)" }}
        >
          <PipelineCanvas
            menus={canvasMenus}
            doc={doc}
            titles={titles}
            problems={problems}
            selected={sel}
            onSelect={setSelected}
            edit={edit}
            defaultWorkflow={firstWorkflow}
            flowKey={String(flowKey)}
            custom={custom}
            models={models}
            progress={progress}
            added={ai.added}
            onOpenMemory={() => setMemoryOpen(true)}
            history={{
              undo: h.past.length ? () => dispatch({ type: "undo" }) : undefined,
              redo: h.future.length ? () => dispatch({ type: "redo" }) : undefined,
            }}
          />
          {last && run && (
            <section
              aria-label={`Last batch · ${run.batch.title}`}
              className="absolute right-0 bottom-0 left-0 flex flex-col rounded-[16px_16px_16px_8px] bg-s1 shadow-[0_-10px_30px_-12px_color-mix(in_srgb,var(--shd)_80%,transparent)]"
            >
              <div className="flex h-12 shrink-0 items-center gap-3 px-4">
                <b className="text-ui font-semibold">{run.batch.title}</b>
                <StateDot batch={run.batch} />
                <span className="w-48">
                  <RowsBar counts={run.batch.counts} />
                </span>
                <span className="grow" />
                <Link href={`/pipelines/batches/${run.batch.id}`} className="lk text-ui">
                  Last batch ›
                </Link>
                <button
                  type="button"
                  aria-expanded={drawer}
                  aria-label={drawer ? "Hide rows" : "Show rows"}
                  className="grid size-8 place-items-center rounded-full text-t2 hover:bg-s3"
                  onClick={() => setDrawer((o) => !o)}
                >
                  {drawer ? (
                    <ChevronDown size={16} aria-hidden />
                  ) : (
                    <ChevronUp size={16} aria-hidden />
                  )}
                </button>
              </div>
              {drawer && (
                <div className="max-h-[300px] overflow-auto px-2 pb-1.5">
                  <RunTable
                    batch={run.batch}
                    rows={run.rows}
                    doc={doc}
                    titles={titles}
                    busy=""
                    onRetry={(r) => void retryRow(r)}
                    onOpen={(ids) => void openTakes(ids)}
                    marks={chat.view ? rowMarks(chat.view.messages) : undefined}
                    media={media}
                  />
                </div>
              )}
            </section>
          )}
        </div>
      </main>
      <aside
        aria-label="Inspector"
        className="aside beside-drawer m-3.5 flex flex-[0_0_340px] flex-col gap-4 px-[18px] pt-4 pb-5 md:ml-0"
      >
        {chatOpen && run?.batch.director ? (
          <ChatPanel batch={run.batch} chat={chat} onClose={() => setChatOpen(false)} />
        ) : sel ? (
          <NodePanel
            key={sel}
            doc={doc}
            id={sel}
            problems={problems.filter((p) => p.node === sel)}
            workflows={workflows}
            wfDocs={wfDocs}
            palette={palette}
            titles={titles}
            edit={edit}
            onRemoved={() => setSelected(null)}
            asks={asks}
            models={models}
            memory={memory.list?.counts ?? null}
            onOpenMemory={() => setMemoryOpen(true)}
            sources={sources}
            custom={custom}
            pipelineId={pipeline.id}
            save={flush}
            onMenu={(e) => {
              const m = canvasMenus.current?.node(sel);
              if (m && openMenu(e, { title: m.title, items: m.items })) m.then();
            }}
          />
        ) : (
          <>
            <div className="flex items-baseline gap-2">
              <h2 className="m-0 min-w-0 truncate text-title">{doc.title}</h2>
              <span className="mono text-micro text-t2">v{cur.version}</span>
            </div>
            <span className="-mt-3 text-micro text-t2">Edits change new batches only</span>
            <div id="pipeline-problems">
              <Problems list={asProblems(problems.filter((p) => !p.node))} />
            </div>
            <RemotePanel doc={doc} sources={sources} edit={edit} />
            <div className="grow" />
            <p className="m-0 flex flex-wrap gap-x-3 gap-y-1 text-micro text-t2">
              <span>
                <kbd className="font-mono">A</kbd> Add
              </span>
              <span>
                <kbd className="font-mono">
                  <Mod k="Z" />
                </kbd>{" "}
                Undo
              </span>
              <span>
                <kbd className="font-mono">⌫</kbd> Delete
              </span>
            </p>
          </>
        )}
      </aside>
      {running && <NewBatch open onClose={() => setRunning(false)} pipeline={{ ...cur, ...doc }} />}
      <MemoryDialog
        key={notePrefill}
        text={notePrefill}
        open={memoryOpen}
        onClose={() => {
          setMemoryOpen(false);
          setNotePrefill("");
          void memory.load();
        }}
        pipelineId={pipeline.id}
        title={doc.title}
        name={(id) => nodeLabel(doc, id, titles)}
      />
      {viewer && (
        <FullScreen
          take={viewer.takes[viewer.i]}
          onClose={() => setViewer(null)}
          onStep={(d) =>
            setViewer((v) => v && { ...v, i: (v.i + d + v.takes.length) % v.takes.length })
          }
        />
      )}
    </>
  );
}

/** The title in the top bar: edited in place, saved on Enter or when it loses focus (blank goes back). */
// ---------------------------------------------------------------- the side panel

type PanelProps = {
  doc: PDoc;
  id: string;
  problems: PProblem[];
  workflows: Workflow[];
  wfDocs: Record<string, Doc>;
  palette: Palette;
  titles: Record<string, string>;
  edit: Edit;
  onRemoved: () => void;
  asks: Workflow[];
  /** node id → the ask workflow it resolves to now */
  models: Record<string, string>;
  memory: S<"MemoryList">["counts"] | null;
  onOpenMemory: () => void;
  sources: S<"ModelSourceList"> | null;
  custom: S<"CustomNode">[];
  /** the pipeline, and its save (a judge test reads the saved judge) */
  pipelineId: string;
  save: () => Promise<void>;
  /** the node's ⋯: the canvas's node menu (Rename, Duplicate, Disconnect, Remove) */
  onMenu?: (e: React.MouseEvent) => void;
};

/** A labelled select, the panel's one control for a choice. */
function Choice({
  id,
  label,
  value,
  options,
  onChange,
  error,
  disabled,
  bad,
}: {
  id: string;
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
  error?: string;
  disabled?: boolean;
  /** the value in red ("Needed") */
  bad?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label className="irow">
        <span>{label}</span>
        <select
          id={id}
          value={value}
          disabled={disabled}
          aria-invalid={!!error || undefined}
          onChange={(e) => onChange(e.target.value)}
          className={bad ? "bad" : undefined}
        >
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {error && <span className="text-[12px] text-bad">{error}</span>}
    </div>
  );
}

/** A section's heading in the inspector (PD3: Columns, Inputs, Flow). */
const Heading = ({ id, children }: { id?: string; children: React.ReactNode }) => (
  <h3 id={id} className="heading pt-1 uppercase">
    {children}
  </h3>
);

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

function NodePanel(props: PanelProps) {
  const { doc, id, problems, titles, edit, onMenu } = props;
  const n = doc.nodes[id];
  const kindName = KIND_NAMES[n.kind];
  const nums = stepNumbers(doc);
  const targets: [string, string][] = order(doc)
    .filter((x) => x !== id && doc.nodes[x].kind !== "inputs")
    .map((x) => [x, `${nums[x] ? `${nums[x]} · ` : ""}${nodeLabel(doc, x, titles)}`]);
  const out = edgeOut(doc, id)?.[1];
  const next = typeof out === "string" ? out : out && "pass" in out ? out.pass : "";
  const general = problems.filter((p) => !p.port && !p.param);
  return (
    <>
      <div className="flex items-center gap-2">
        <span className="text-micro font-semibold tracking-[0.04em] text-t2 uppercase">
          {kindName}
        </span>
        <h2 className="m-0 min-w-0 flex-1 truncate text-title">
          {`${n.kind === "step" ? `${nums[id]} · ` : ""}${nodeLabel(doc, id, titles)}`}
        </h2>
        <button
          type="button"
          aria-label={`More for ${nodeLabel(doc, id, titles)}`}
          className="grid size-8 shrink-0 place-items-center rounded-full text-t2 hover:bg-s3"
          onClick={onMenu}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <Problems list={asProblems(general)} />
      {n.kind === "inputs" && <InputsPanel {...props} />}
      {n.kind === "step" && <StepPanel {...props} />}
      {n.kind === "gate" && <GatePanel {...props} targets={targets} />}
      {n.kind === "judge" && <JudgePanel {...props} targets={targets} />}
      {n.kind === "write" && <WritePanel {...props} />}
      {n.kind === "decide" && <DecidePanel {...props} targets={targets} />}
      {n.kind === "memory" && <MemoryNodePanel {...props} />}
      {n.kind === "agent" && <AgentPanel {...props} targets={targets} />}
      {n.kind === "custom" && <CustomPanel {...props} />}
      {n.kind === "output" && <OutputPanel {...props} />}
      {(n.kind === "inputs" ||
        n.kind === "step" ||
        n.kind === "write" ||
        n.kind === "memory" ||
        n.kind === "custom" ||
        (n.kind === "agent" && !n.routes)) && (
        <>
          <Heading>Flow</Heading>
          <Choice
            id="pp-next"
            label="Next"
            value={next}
            options={[["", "Nowhere yet"], ...targets]}
            onChange={(v) =>
              edit((d) => (v ? connectNodes(d, id, "next", v) : disconnectNodes(d, id, "next")))
            }
          />
        </>
      )}
      {n.kind === "output" && (
        <div className="irow">
          <span>Next</span>
          <span className="v text-t2">none</span>
        </div>
      )}
      <div className="grow" />
      {problems.length > 0 && (
        <span className="text-micro text-bad">{plural(problems.length, "problem")}</span>
      )}
    </>
  );
}

const INPUT_TYPES = ["Text", "Image", "Int", "Float", "Seed"] as const;

/** PD3.1: each column on one line (its name, its Type ⌄ opening a picker with ✓, its label), + Column. */
function InputsPanel({ doc, id, problems, edit }: PanelProps) {
  const n = doc.nodes[id] as S<"PipelineInputsNode">;
  const set = (inputs: S<"PipelineInput">[]) => edit((d) => setNode(d, id, { ...n, inputs }));
  const at = (i: number, v: Partial<S<"PipelineInput">>) =>
    set(n.inputs.map((x, j) => (j === i ? { ...x, ...v } : x)));
  return (
    <section aria-labelledby="pp-inputs" className="flex flex-col gap-2">
      <Heading id="pp-inputs">Columns</Heading>
      {n.inputs.map((x, i) => {
        const bad = problems.find((p) => p.param === x.name);
        return (
          <div key={i} className="flex flex-col gap-1">
            <div className="irow">
              <input
                aria-label={`Input ${i + 1} name`}
                className="nm"
                value={x.name}
                pattern="[a-z][a-z0-9_]*"
                onChange={(e) =>
                  at(i, {
                    name:
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9_]/g, "_")
                        .slice(0, 64) || "x",
                  })
                }
              />
              <button
                type="button"
                aria-label={`Input ${i + 1} type: ${x.type}`}
                className="chip h-[26px] gap-1 px-2 text-[12px]"
                onClick={(e) =>
                  openMenu(e, {
                    title: "Type",
                    items: INPUT_TYPES.map((t) => ({
                      label: t,
                      checked: x.type === t,
                      onPick: () => at(i, { type: t }),
                    })),
                  })
                }
              >
                {x.type}
                <ChevronDown size={12} aria-hidden />
              </button>
              <input
                aria-label={`Input ${i + 1} label`}
                className="w-20"
                placeholder="Label"
                maxLength={60}
                value={x.label ?? ""}
                onChange={(e) => {
                  const { label: _drop, ...rest } = x; // eslint-disable-line @typescript-eslint/no-unused-vars
                  set(
                    n.inputs.map((y, j) =>
                      j === i ? (e.target.value ? { ...rest, label: e.target.value } : rest) : y,
                    ),
                  );
                }}
              />
              {n.inputs.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove input ${x.name}`}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-t2 hover:bg-s4"
                  onClick={() => set(n.inputs.filter((_, j) => j !== i))}
                >
                  <X size={12} aria-hidden />
                </button>
              )}
            </div>
            {bad && <span className="text-[12px] text-bad">{bad.message}</span>}
          </div>
        );
      })}
      {n.inputs.length < 16 && (
        <button
          type="button"
          className="ghost h-chip-sm self-start"
          onClick={() => {
            let k = n.inputs.length + 1;
            while (n.inputs.some((x) => x.name === `input_${k}`)) k++;
            set([...n.inputs, { name: `input_${k}`, type: "Text" }]);
          }}
        >
          <Plus size={14} aria-hidden /> Column
        </button>
      )}
    </section>
  );
}

function StepPanel({
  doc,
  id,
  problems,
  workflows,
  wfDocs,
  palette,
  titles,
  edit,
  custom,
}: PanelProps) {
  const n = doc.nodes[id] as S<"PipelineStepNode">;
  const wf = workflows.find((w) => w.id === n.workflow);
  const wd = wfDocs[n.workflow];
  const params = wd ? settable(wd, palette) : {};
  const presets = presetNames(wf?.studio);
  const bind = n.bind ?? {};
  const rows = Object.entries(params)
    .map(([k, p]) => ({ k, p, c: bindCandidates(doc, id, p, custom) }))
    .filter((r) => r.c.length || r.k in bind);
  const set = (v: Partial<S<"PipelineStepNode">>) => edit((d) => setNode(d, id, { ...n, ...v }));
  const nodeTitle = (k: string) =>
    palette[wd?.nodes[k.split(".")[0]]?.kind ?? ""]?.title ?? k.split(".")[0];
  const unknown = !wf && n.workflow;
  // a setting's name shown twice (two nodes' Prompt) gets its node's title
  const names = rows.map((r) => r.p.label ?? r.p.name);
  const twice = new Set(names.filter((x, i) => names.indexOf(x) !== i));
  return (
    <>
      <label className="irow">
        <span>Workflow</span>
        <select
          id="pp-wf"
          value={wf ? n.workflow : ""}
          onChange={(e) =>
            edit((d) => chooseWorkflow(d, id, e.target.value, wfDocs[e.target.value], palette))
          }
        >
          {!wf && (
            <option value="">{unknown ? `${n.workflow} (gone)` : "Choose a workflow"}</option>
          )}
          {(["template", "mine"] as const).map((src) => (
            <optgroup key={src} label={src === "template" ? "Templates" : "Mine"}>
              {workflows
                // plan 70: an off model's workflows are not offered; the step's own stays shown
                .filter((w) => w.source === src && (!w.off || w.id === n.workflow))
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.title}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="flex flex-col gap-2">
        <label className="irow">
          <small>Seeds</small>
          <select value={n.seeds ?? 1} onChange={(e) => set({ seeds: Number(e.target.value) })}>
            {range(8).map((i) => (
              <option key={i} value={i}>
                {i}
              </option>
            ))}
          </select>
        </label>
        {presets.length > 0 && (
          <label className="irow">
            <small>Preset</small>
            <select
              value={n.preset ?? ""}
              onChange={(e) => {
                const { preset: _drop, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
                edit((d) =>
                  setNode(d, id, e.target.value ? { ...rest, preset: e.target.value } : rest),
                );
              }}
            >
              <option value="">None</option>
              {presets.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <FanOut {...{ doc, id, problems, titles, edit }} />
      {Object.keys(n.inputs ?? {}).length > 0 && (
        <p className="m-0 text-[12px] text-t2">
          Fixed settings:{" "}
          {Object.entries(n.inputs ?? {})
            .map(([k, v]) => `${k} ${JSON.stringify(v)}`)
            .join(", ")}
        </p>
      )}
      {problems
        .filter((p) => p.param)
        .map((p) => (
          <span key={p.param} className="text-[12px] text-bad">
            {p.message}
          </span>
        ))}
      {wd && (
        <section aria-labelledby="pp-bind" className="flex flex-col gap-3">
          <Heading id="pp-bind">Inputs</Heading>
          {rows.length === 0 && <p className="m-0 text-[12px] text-t2">None</p>}
          {rows.map(({ k, p, c }) => {
            const now = bind[k] ?? "";
            const opts = now && !c.includes(now) ? [now, ...c] : c;
            const needed = p.type === "image" || (p.type === "rows" && (p.min ?? 0) >= 1);
            return (
              <Choice
                key={k}
                id={`pp-b-${k}`}
                label={`${twice.has(p.label ?? p.name) ? `${nodeTitle(k)} · ` : ""}${p.label ?? p.name} ←`}
                value={now}
                bad={needed && !now}
                error={problems.find((x) => x.port === k)?.message}
                options={[
                  ["", needed ? "Needed" : "Workflow's value"],
                  ...opts.map((s) => [s, sourceLabel(doc, s, titles)] as [string, string]),
                ]}
                onChange={(v) => {
                  const b = { ...bind };
                  if (v) b[k] = v;
                  else delete b[k];
                  set({ bind: b });
                }}
              />
            );
          })}
          {Object.keys(bind)
            .filter((k) => !(k in params))
            .map((k) => (
              <div key={k} className="flex items-center justify-between gap-2 text-[12px] text-bad">
                {k} ← {bind[k]}: not a setting of this workflow
                <button
                  type="button"
                  className="rounded-md px-1.5 py-0.5 text-t2 hover:bg-s3 hover:text-t1"
                  onClick={() => {
                    const b = { ...bind };
                    delete b[k];
                    set({ bind: b });
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
        </section>
      )}
    </>
  );
}

/** A step's fan-out (docs/mock/AgentSettings.dc.html "Runs once per"): once per row, or once per item of a Write's or
 * Agent's list (one branch per item, at most its declared max; binds read the branch's `<producer>.item`). */
function FanOut({
  doc,
  id,
  problems,
  titles,
  edit,
}: Pick<PanelProps, "doc" | "id" | "problems" | "titles" | "edit">) {
  const n = doc.nodes[id] as S<"PipelineStepNode">;
  const c = fanCandidates(doc, id);
  const each = n.each?.split(".")[0];
  if (!c.length && !each) return null;
  const p = each ? doc.nodes[each] : undefined;
  const max = p && (p.kind === "write" || p.kind === "agent") ? (p.list?.max ?? 0) : 0;
  const seeds = n.seeds ?? 1;
  return (
    <>
      <Choice
        id="pp-each"
        label="Runs once per"
        value={n.each ?? ""}
        error={problems.find((x) => x.port === "each")?.message}
        options={[
          ["", "row"],
          ...[...new Set([...c, ...(each ? [each] : [])])].map(
            (x) => [`${x}.items`, `${nodeLabel(doc, x, titles)} · items`] as [string, string],
          ),
        ]}
        onChange={(v) => {
          const { each: _drop, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
          // binds of the old producer's item go with it
          const bind = Object.fromEntries(
            Object.entries(n.bind ?? {}).filter(([, s]) => !s.endsWith(".item")),
          );
          edit((d) => setNode(d, id, v ? { ...rest, bind, each: v } : { ...rest, bind }));
        }}
      />
      {each && max > 0 && (
        <div className="set flex items-center justify-between gap-2 py-2 text-[13px]">
          at most {max} branches × {seeds} seed{seeds === 1 ? "" : "s"}
          <span className="text-[11px] text-t2">{max * seeds} runs a row</span>
        </div>
      )}
    </>
  );
}

function GatePanel({
  doc,
  id,
  titles,
  edit,
  targets,
}: PanelProps & { targets: [string, string][] }) {
  const n = doc.nodes[id] as S<"PipelineGateNode">;
  const steps = gateCandidates(doc, id);
  const opts = n.takes && !steps.includes(n.takes) ? [n.takes, ...steps] : steps;
  const made = doc.nodes[n.takes]?.kind === "step" ? stepTakes(doc)[n.takes] : 8; // seeds × fan-out
  const out = edgeOut(doc, id)?.[1];
  const branch = typeof out === "object" && "pass" in out ? out : null;
  const pass = typeof out === "string" ? out : (branch?.pass ?? "");
  return (
    <>
      <Choice
        id="pp-takes"
        label="Pick from"
        value={n.takes}
        options={[
          ...(n.takes ? [] : ([["", "Choose a step"]] as [string, string][])),
          ...opts.map((s) => [s, sourceLabel(doc, `${s}.takes`, titles)] as [string, string]),
        ]}
        onChange={(v) => edit((d) => setNode(d, id, { ...n, takes: v }))}
      />
      <div className="flex flex-col gap-2">
        <label className="irow">
          <small>Keep</small>
          <select
            value={n.keep ?? 1}
            onChange={(e) => edit((d) => setNode(d, id, { ...n, keep: Number(e.target.value) }))}
          >
            {range(Math.max(made, n.keep ?? 1)).map((i) => (
              <option key={i} value={i}>
                {i === 1 ? `best ${i} of ${made}` : `up to ${i} of ${made}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Heading>Flow</Heading>
      <div className="flex flex-col gap-2">
        <label className="irow">
          <small>Picked →</small>
          <select
            value={pass}
            onChange={(e) =>
              edit((d) =>
                e.target.value
                  ? connectNodes(d, id, "next", e.target.value)
                  : disconnectNodes(d, id, "next"),
              )
            }
          >
            <option value="">Nowhere yet</option>
            {targets.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="irow">
          <small>None →</small>
          <select
            value={branch?.fail ?? ""}
            disabled={!pass}
            onChange={(e) =>
              edit((d) =>
                e.target.value
                  ? connectNodes(d, id, "fail", e.target.value)
                  : disconnectNodes(d, id, "fail"),
              )
            }
          >
            <option value="">Fail the row</option>
            {targets.map(([v, l]) => (
              <option key={v} value={v}>
                {`Retry ×${branch?.max ?? 1} → ${l}`}
              </option>
            ))}
          </select>
        </label>
        {branch && (
          <>
            <label className="irow">
              <small>Retries</small>
              <select
                value={branch.max}
                onChange={(e) => edit((d) => setCap(d, id, Number(e.target.value)))}
              >
                {range(10).map((i) => (
                  <option key={i} value={i}>
                    ×{i}
                  </option>
                ))}
              </select>
            </label>
            <label className="irow">
              <small>Then →</small>
              <select
                value={branch.then}
                onChange={(e) => edit((d) => connectNodes(d, id, "then", e.target.value))}
              >
                {targets.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
    </>
  );
}

/** The model a judge, write, decide or agent runs on (docs/mock/AgentSettings.dc.html "Runs on"; Assistant.dc.html
 * frame 27 b, c): Auto (a write, decide or agent: the default set in Settings › In pipelines, API 1.74; a judge, and every
 * step while that is the local LLM: the step's family's own vision model, else the llm pack's), a named ask workflow, and (not for a judge, which sends
 * thumbnails) a local server's or, when this deployment allows them, a remote provider's models. */
function ModelChoice({
  doc,
  id,
  asks,
  models,
  titles,
  edit,
  label,
  sources,
}: PanelProps & { label: string }) {
  const n = doc.nodes[id] as
    | S<"PipelineJudgeNode">
    | S<"PipelineWriteNode">
    | S<"PipelineDecideNode">
    | S<"PipelineAgentNode">;
  const m = n.model ?? "auto";
  const now = models[id];
  const title = (w: string) => titles[w] ?? w;
  const admin = !!useUser()?.roles.includes("admin");
  // Auto on the pipelines default (null: the local LLM); a judge keeps its family's vision model
  const auto = n.kind === "judge" ? null : (sources?.auto ?? null);
  const others = n.kind === "judge" ? [] : (sources?.sources ?? []);
  const group = (kind: "server" | "remote") =>
    others
      .filter((p) => p.kind === kind)
      .flatMap((p) =>
        p.models.map((x) => ({
          v: `${kind}:${p.name}/${x}`,
          label: withThinking(x, p.thinking?.[x]),
          meta: p.title || p.name,
        })),
      );
  const servers = group("server");
  const remotes = group("remote");
  // PD3.12: each choice with its second line at the right (where it runs)
  const choices = [
    {
      v: "auto",
      label: "Auto",
      meta: auto ? `${auto.title} · ${auto.model}` : now ? title(now) : "",
    },
    ...asks.filter((w) => !w.off).map((w) => ({ v: w.id, label: w.title, meta: "local" })),
  ];
  const all = [...choices, ...servers, ...remotes];
  const cur = all.find((c) => c.v === m) ?? { v: m, label: title(m), meta: "" };
  const choose = (v: string) => {
    const { model: _drop, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
    edit((d) => setNode(d, id, (v === "auto" ? rest : { ...rest, model: v }) as PNodeOf));
  };
  const items = (xs: typeof all) =>
    xs.map((c) => ({
      label: c.label,
      meta: c.meta,
      checked: c.v === m,
      onPick: () => choose(c.v),
    }));
  const where = admin ? (
    <Link href="/settings?tab=pipelines" className="lk">
      Settings › In pipelines
    </Link>
  ) : (
    "Settings › In pipelines"
  );
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        aria-haspopup="menu"
        aria-label={`${label}: ${cur.label}`}
        className="irow w-full text-left"
        onClick={(e) =>
          openMenu(e, {
            title: label,
            items: [
              { label: "Local", heading: true },
              ...items(choices),
              ...(servers.length
                ? ["-" as const, { label: "Local server", heading: true }, ...items(servers)]
                : []),
              ...(remotes.length
                ? ["-" as const, { label: "Remote", heading: true }, ...items(remotes)]
                : []),
            ],
          })
        }
      >
        <span>{label}</span>
        <span className="v truncate">
          {cur.meta && cur.v === "auto" ? `Auto · ${cur.meta}` : cur.label}
        </span>
        <ChevronRight size={14} aria-hidden />
      </button>
      {m === "auto" && n.kind !== "judge" && (
        <>
          <span className="self-end text-[11px] text-t2">Auto · set in {where}</span>
          {auto?.kind === "remote" && (
            <span className="text-[12px] text-warn">Sends text to {auto.title} · no images</span>
          )}
        </>
      )}
    </div>
  );
}
type PNodeOf = S<"PipelineNode">;

/** A write's, decide's, agent's or memory write's sources (`from`): a list with remove, and Add a source. */
function TextSources(props: PanelProps) {
  const { doc, id, titles, edit, problems, custom } = props;
  const n0 = doc.nodes[id] as { from?: string[] } & PNodeOf;
  const n = { ...n0, from: n0.from ?? [] };
  const c = textCandidates(doc, id, custom).filter((x) => !n.from.includes(x));
  const set = (from: string[]) => edit((d) => setNode(d, id, { ...n, from } as PNodeOf));
  return (
    <section aria-labelledby={`pp-reads-${id}`} className="flex flex-col gap-1.5">
      <h3 id={`pp-reads-${id}`} className="heading">
        Reads
      </h3>
      {n.from.map((src) => (
        <div key={src} className="set flex items-center justify-between gap-2 text-[13px]">
          {sourceLabel(doc, src, titles)}
          <button
            type="button"
            className="rounded-md px-1.5 py-0.5 text-[11px] text-t2 hover:bg-s3 hover:text-t1"
            aria-label={`Remove ${sourceLabel(doc, src, titles)}`}
            onClick={() => set(n.from.filter((x) => x !== src))}
          >
            remove
          </button>
        </div>
      ))}
      {problems.find((p) => p.port === "from") && (
        <span className="text-[12px] text-bad">
          {problems.find((p) => p.port === "from")!.message}
        </span>
      )}
      {n.from.length < 4 && c.length > 0 && (
        <select
          aria-label="Add a source"
          className="h-9 rounded-field border border-dashed border-dash bg-transparent px-2 text-[13px] text-t1"
          value=""
          onChange={(e) => e.target.value && set([...n.from, e.target.value])}
        >
          <option value="">Add a source</option>
          {c.map((x) => (
            <option key={x} value={x}>
              {sourceLabel(doc, x, titles)}
            </option>
          ))}
        </select>
      )}
    </section>
  );
}

/** The Judge panel (docs/mock/PipelineGraph.dc.html's aside; owner's Q5-Q7): the checklist (emptying a check removes
 * it), the four tiles Keep / If none pass / On retry / Then, Trust, the model, and memory with Open memory and Test on
 * takes. What it judges, where a pick goes and the memory it learns from are wires on the canvas; its title is
 * edited on the card and Backspace removes it. */
function JudgePanel(props: PanelProps & { targets: [string, string][] }) {
  const { doc, id, problems, edit, titles, memory, onOpenMemory, targets } = props;
  const [tab, setTab] = useState<"checks" | "outcome" | "model">("checks");
  const n = doc.nodes[id] as S<"PipelineJudgeNode">;
  const set = (v: Partial<S<"PipelineJudgeNode">>) => edit((d) => setNode(d, id, { ...n, ...v }));
  const lines = [
    ...(n.criteria.must ?? []).map((t) => ({ t, must: true })),
    ...(n.criteria.nice ?? []).map((t) => ({ t, must: false })),
  ];
  const setLines = (ls: { t: string; must: boolean }[]) =>
    set({
      criteria: {
        must: ls.filter((l) => l.must).map((l) => l.t),
        nice: ls.filter((l) => !l.must).map((l) => l.t),
      },
    });
  const made = doc.nodes[n.takes]?.kind === "step" ? stepTakes(doc)[n.takes] : 8;
  const out = edgeOut(doc, id)?.[1];
  const branch = typeof out === "object" && "pass" in out ? out : null;
  const suggest = (n.mode ?? "suggest") === "suggest";
  const label = (x: string) => nodeLabel(doc, x, titles);
  // On retry: run the judged step again, or a write that rewrites the prompt (a new one when there is none)
  const steps = gateCandidates(doc, id);
  const writes = order(doc).filter((x) => doc.nodes[x].kind === "write");
  const retry: [string, string][] = [
    ...steps.map((x) => [x, `Rerun ${label(x)}`] as [string, string]),
    ...writes.map((x) => [x, label(x)] as [string, string]),
    ...(writes.length ? [] : ([["new:rewrite", "Rewrite prompt"]] as [string, string][])),
    ...(branch && ![...steps, ...writes].includes(branch.fail)
      ? ([[branch.fail, label(branch.fail)]] as [string, string][])
      : []),
  ];
  const memoryProblem = problems.find((p) => p.port === "memory")?.message;
  return (
    <>
      <div role="tablist" aria-label="Judge" className="seg self-start">
        {(
          [
            ["checks", "Checks"],
            ["outcome", "Outcome"],
            ["model", "Model"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "checks" && (
        <>
          <section aria-labelledby="pp-checks" className="flex flex-col gap-1.5">
            <h3 id="pp-checks" className="heading">
              Checklist
            </h3>
            {lines.map((l, i) => (
              <div key={i} className="set flex items-center gap-2 py-1.5">
                <input
                  aria-label={`Check ${i + 1}`}
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-t1"
                  maxLength={200}
                  value={l.t}
                  onChange={(e) =>
                    setLines(lines.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)))
                  }
                  onBlur={(e) =>
                    !e.target.value.trim() && setLines(lines.filter((_, j) => j !== i))
                  }
                />
                <button
                  type="button"
                  className="rounded-md px-1.5 py-0.5 text-[11px] whitespace-nowrap text-t2 hover:bg-s3"
                  aria-label={`Check ${i + 1}: ${l.must ? "must" : "nice to have"}; switch`}
                  onClick={() =>
                    setLines(lines.map((x, j) => (j === i ? { ...x, must: !x.must } : x)))
                  }
                >
                  {l.must ? "must" : "nice to have"}
                </button>
              </div>
            ))}
            {problems
              .filter((p) => p.code === "judge_criteria")
              .map((p) => (
                <span key={p.code} className="text-[12px] text-bad">
                  {p.message}
                </span>
              ))}
            {lines.length < 12 && (
              <button
                type="button"
                className="h-9 rounded-field border border-dashed border-dash bg-transparent text-[13px]"
                onClick={() => setLines([...lines, { t: `Check ${lines.length + 1}`, must: true }])}
              >
                + Check
              </button>
            )}
          </section>
        </>
      )}
      {tab === "checks" && (
        <label className="irow">
          <small>Keep</small>
          <select value={n.keep ?? 1} onChange={(e) => set({ keep: Number(e.target.value) })}>
            {range(Math.max(made, n.keep ?? 1)).map((i) => (
              <option key={i} value={i}>
                Best {i} of {made}
              </option>
            ))}
          </select>
        </label>
      )}
      {tab === "outcome" && (
        <div className="flex flex-col gap-2">
          <label
            className="irow"
            title={out ? undefined : "Wire its picked port to the next node first"}
          >
            <small>If none pass</small>
            <select
              value={branch ? String(branch.max) : ""}
              disabled={!out}
              onChange={(e) => {
                const max = Number(e.target.value);
                edit((d) => {
                  if (!max) return disconnectNodes(d, id, "fail");
                  if (branch) return setCap(d, id, max);
                  const first = retry[0]?.[0];
                  const wired =
                    first === "new:rewrite" || !first
                      ? addRewrite(d, id).doc
                      : connectNodes(d, id, "fail", first);
                  return setCap(wired, id, max);
                });
              }}
            >
              <option value="">{suggest ? "Ask me" : "Fail the row"}</option>
              {range(10).map((i) => (
                <option key={i} value={i}>
                  Retry, max {i}
                </option>
              ))}
            </select>
          </label>
          <label className="irow">
            <small>On retry</small>
            <select
              value={branch?.fail ?? ""}
              disabled={!branch}
              onChange={(e) => {
                const v = e.target.value;
                edit((d) =>
                  v === "new:rewrite" ? addRewrite(d, id).doc : connectNodes(d, id, "fail", v),
                );
              }}
            >
              {!branch && <option value="">—</option>}
              {retry.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="irow">
            <small>Then</small>
            <select
              value={branch?.then ?? ""}
              disabled={!branch}
              onChange={(e) =>
                edit((d) =>
                  e.target.value
                    ? connectNodes(d, id, "then", e.target.value)
                    : disconnectNodes(d, id, "then"),
                )
              }
            >
              <option value="">{branch ? "Ask me" : "—"}</option>
              {targets.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {tab === "outcome" && (
        <>
          <section aria-labelledby="pp-trust" className="flex flex-col gap-2">
            <h3 id="pp-trust" className="heading flex items-center">
              Trust
              <Info>
                Suggest: the judge pre-selects and says why; you confirm each pick. Switch to Auto
                once it agrees with you often enough.
              </Info>
            </h3>
            <div
              role="group"
              aria-label="Judge mode"
              className="flex rounded-field border border-s3 bg-s1 p-[3px]"
            >
              {(["suggest", "auto"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={(n.mode ?? "suggest") === m}
                  className="h-[34px] flex-1 rounded-lg border-0 font-medium text-t2 aria-pressed:bg-s5 aria-pressed:text-t1"
                  onClick={() => set({ mode: m })}
                >
                  {m === "suggest" ? "Suggest" : "Auto"}
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      {tab === "model" && (
        <>
          <section aria-labelledby="pp-model" className="flex flex-col gap-2">
            <h3 id="pp-model" className="heading">
              Model
            </h3>
            <div className="flex flex-col gap-2">
              <ModelChoice {...props} label="Judge runs on" />
              <div className="irow">
                <small>Remote agents</small>
                <b className="font-semibold">{doc.remote?.enabled ? "On" : "Off"}</b>
              </div>
            </div>
            {problems
              .filter((p) => p.code === "unknown_model")
              .map((p) => (
                <span key={p.code} className="text-[12px] text-bad">
                  {p.message}
                </span>
              ))}
          </section>
          <section aria-labelledby="pp-memory" className="flex flex-col gap-2">
            <h3 id="pp-memory" className="heading flex items-center">
              Memory
              <Info>
                Read once when the batch starts, so every row is judged the same way. What it learns
                tonight is used next time. Wire a Memory node&apos;s examples into the judge to use
                it.
              </Info>
            </h3>
            {memoryProblem && <span className="text-[12px] text-bad">{memoryProblem}</span>}
            <div className="set flex items-center justify-between text-[13px]">
              Examples from your picks
              <span className="text-[11px] text-t2">
                {n.memory ? (memory ? `${memory.judge_example} takes` : "—") : "off"}
              </span>
            </div>
            <div className="set flex items-center justify-between text-[13px]">
              Notes
              <span className="text-[11px] text-t2">
                {n.memory ? (memory ? `${memory.note} notes` : "—") : "off"}
              </span>
            </div>
            <JudgeTest pipelineId={props.pipelineId} node={id} save={props.save}>
              <button type="button" className="chip bevel" onClick={onOpenMemory}>
                Open memory
              </button>
            </JudgeTest>
          </section>
        </>
      )}
    </>
  );
}

/** The Write panel (docs/mock/AgentNodes.dc.html): what it reads, the Text input it writes, the instruction, the
 * model. */
function WritePanel(props: PanelProps) {
  const { doc, id, problems, edit } = props;
  const n = doc.nodes[id] as S<"PipelineWriteNode">;
  const a = Object.values(doc.nodes).flatMap((x) => (x.kind === "inputs" ? x.inputs : []));
  const texts = a.filter((i) => i.type === "Text").map((i) => `$${i.name}`);
  return (
    <>
      <p className="m-0 flex items-center text-[12px] text-t2">
        Writes text into a Text input for the rest of the row.
        <Info>
          Later steps that bind the input read the new text. @ mentions in the answer are expanded
          like any prompt; looks are never added.
        </Info>
      </p>
      <TextSources {...props} />
      <Choice
        id="pp-to"
        label="Writes to"
        value={n.list ? "list" : (n.to ?? "")}
        error={problems.find((p) => p.code === "write_target")?.message}
        options={[
          ...(n.to === undefined || texts.includes(n.to)
            ? []
            : ([[n.to, n.to]] as [string, string][])),
          ...texts.map((t) => [t, sourceLabel(doc, t, {})] as [string, string]),
          ["list", "a list (a step fans out over it)"],
        ]}
        onChange={(v) => {
          const { to: _t, list: _l, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
          edit((d) =>
            setNode(
              d,
              id,
              v === "list" ? { ...rest, list: n.list ?? { max: 12 } } : { ...rest, to: v },
            ),
          );
        }}
      />
      {n.list && (
        <Choice
          id="pp-wlist"
          label="Items at most"
          value={String(n.list.max)}
          options={range(24).map((i) => [String(i), String(i)])}
          onChange={(v) => edit((d) => setNode(d, id, { ...n, list: { max: Number(v) } }))}
        />
      )}
      <label className="flex flex-col gap-1.5">
        <span className="heading">Instruction</span>
        <TextArea
          expand="Instruction"
          aria-label="Instruction"
          className="in h-auto py-2"
          rows={3}
          maxLength={2000}
          value={n.instruction ?? WRITE_INSTRUCTION}
          onChange={(e) => edit((d) => setNode(d, id, { ...n, instruction: e.target.value }))}
        />
      </label>
      <ModelChoice {...props} label="Runs on" />
    </>
  );
}

/** The Decide panel (docs/mock/AgentNodes.dc.html): the question, what it reads, its routes (label, meaning, where
 * each goes), the cap and the route the cap forces. */
function DecidePanel(props: PanelProps & { targets: [string, string][] }) {
  const { doc, id, edit } = props;
  const n = doc.nodes[id] as S<"PipelineDecideNode">;
  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="heading">Question</span>
        <TextArea
          expand="Question"
          aria-label="Question"
          className="in h-auto py-2"
          rows={2}
          maxLength={1000}
          value={n.question}
          onChange={(e) => edit((d) => setNode(d, id, { ...n, question: e.target.value }))}
        />
      </label>
      <TextSources {...props} />
      <RoutesEditor {...props} />
      <ModelChoice {...props} label="Runs on" />
    </>
  );
}

/** A decide's or an agent's routes: label, meaning and where each goes, the cap and the route the cap forces. */
function RoutesEditor({
  doc,
  id,
  edit,
  targets,
  problems,
}: PanelProps & { targets: [string, string][] }) {
  const n = doc.nodes[id] as S<"PipelineDecideNode"> | S<"PipelineAgentNode">;
  const out = edgeOut(doc, id)?.[1];
  const edge = typeof out === "object" && "routes" in out ? out : null;
  const routes = Object.entries(n.routes ?? {});
  const relabel = (i: number, label: string, meaning: string) => {
    const next = Object.fromEntries(
      routes.map(([l, m], j) => (j === i ? [label, meaning] : [l, m])),
    );
    if (Object.keys(next).length === routes.length) edit((d) => setRoutes(d, id, next));
  };
  return (
    <>
      <section aria-labelledby={`pp-routes-${id}`} className="flex flex-col gap-1.5">
        <h3 id={`pp-routes-${id}`} className="heading">
          Routes
        </h3>
        {routes.map(([label, meaning], i) => (
          <div key={i} className="set flex flex-col gap-1.5">
            <div className="flex gap-1.5">
              <input
                aria-label={`Route ${i + 1} label`}
                className="in mono h-[34px] w-24"
                value={label}
                onChange={(e) =>
                  relabel(
                    i,
                    e.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9_]/g, "_")
                      .replace(/^[^a-z]+/, "")
                      .slice(0, 32) || "x",
                    meaning,
                  )
                }
              />
              <input
                aria-label={`Route ${i + 1}: what it means`}
                className="in h-[34px]"
                maxLength={200}
                value={meaning}
                onChange={(e) => relabel(i, label, e.target.value)}
              />
              {routes.length > 2 && (
                <button
                  type="button"
                  aria-label={`Remove route ${label}`}
                  className="grid size-[34px] shrink-0 place-items-center rounded-lg bg-s3"
                  onClick={() =>
                    edit((d) =>
                      setRoutes(d, id, Object.fromEntries(routes.filter((_, j) => j !== i))),
                    )
                  }
                >
                  <X size={14} aria-hidden />
                </button>
              )}
            </div>
            <Choice
              id={`pp-r-${i}`}
              label="goes to"
              value={edge?.routes[label] ?? ""}
              options={[["", "Nowhere yet"], ...targets]}
              onChange={(v) => v && edit((d) => connectNodes(d, id, `r:${label}`, v))}
            />
          </div>
        ))}
        {problems
          .filter((p) => p.code === "decide_routes")
          .map((p) => (
            <span key={p.code} className="text-[12px] text-bad">
              {p.message}
            </span>
          ))}
        {routes.length < 6 && (
          <button
            type="button"
            className="h-9 rounded-field border border-dashed border-dash bg-transparent text-[13px]"
            onClick={() => {
              let k = routes.length + 1;
              while (`route_${k}` in (n.routes ?? {})) k++;
              edit((d) => setRoutes(d, id, { ...n.routes, [`route_${k}`]: "" }));
            }}
          >
            + Route
          </button>
        )}
      </section>
      {edge && (
        <div className="flex flex-col gap-2">
          <label className="irow">
            <small>Max</small>
            <select
              value={edge.max}
              onChange={(e) => edit((d) => setCap(d, id, Number(e.target.value)))}
            >
              {range(10).map((i) => (
                <option key={i} value={i}>
                  {i} time{i === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </label>
          <label className="irow">
            <small>Then</small>
            <select value={edge.then} onChange={(e) => edit((d) => setThen(d, id, e.target.value))}>
              {routes.map(([l]) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </>
  );
}

const TOKEN_CAPS = [4000, 8000, 16000, 32000, 64000, 100000, 200000];
const WAKES = [10, 25, 50, 100, 200, 500];
type AgentEnd = "next" | "routes" | "list" | "both";

/** The Agent panel (docs/mock/AgentSettings.dc.html): instruction, what it reads, its tools, how a visit ends (the
 * next node, a route, a list for a fan-out), its caps per visit, the model, and whether it is the director. */
function AgentPanel(props: PanelProps & { targets: [string, string][] }) {
  const { doc, id, edit, problems } = props;
  const [tab, setTab] = useState<"task" | "tools" | "limits">("task");
  const n = doc.nodes[id] as S<"PipelineAgentNode">;
  const set = (v: Partial<S<"PipelineAgentNode">>) => edit((d) => setNode(d, id, { ...n, ...v }));
  const caps = agentCaps(n);
  const tools = n.tools ?? [];
  const end: AgentEnd = n.routes ? (n.list ? "both" : "routes") : n.list ? "list" : "next";
  const setEnd = (e: AgentEnd) =>
    edit((d) => {
      const { routes: _r, list: _l, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
      const withRoutes = e === "routes" || e === "both";
      const next: S<"PipelineAgentNode"> = {
        ...rest,
        ...(withRoutes && { routes: n.routes ?? { again: "one more try", done: "finish" } }),
        ...((e === "list" || e === "both") && { list: n.list ?? { max: 12 } }),
      };
      // a routes edge needs routes and a plain edge needs none: the old edge goes when that changes
      const old = edgeOut(d, id)?.[1];
      const isRoutes = typeof old === "object" && "routes" in old;
      const keep = old === undefined || isRoutes === withRoutes;
      const d2 = setNode(d, id, next);
      return keep ? d2 : { ...d2, edges: d2.edges.filter((x) => x[0] !== id) };
    });
  const setCaps = (v: Partial<typeof caps>) => set({ caps: { ...caps, ...v } });
  return (
    <>
      <div role="tablist" aria-label="Agent" className="seg self-start">
        {(
          [
            ["task", "Task"],
            ["tools", "Tools"],
            ["limits", "Limits"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {l}
          </button>
        ))}
      </div>
      {tab === "task" && (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="heading">Instruction</span>
            <TextArea
              expand="Instruction"
              aria-label="Instruction"
              className="in h-auto py-2"
              rows={3}
              maxLength={4000}
              value={n.instruction}
              onChange={(e) => set({ instruction: e.target.value })}
            />
          </label>
          <TextSources {...props} />
        </>
      )}
      {tab === "tools" && (
        <>
          <section aria-labelledby={`pp-tools-${id}`} className="flex flex-col gap-1">
            <h3 id={`pp-tools-${id}`} className="heading">
              Tools
            </h3>
            {AGENT_TOOLS.map(([t, label]) => {
              const off = t === "rows.edit" && !n.director && !tools.includes(t);
              return (
                <label key={t} className="flex min-h-[30px] items-center gap-2.5 text-[13px]">
                  <input
                    type="checkbox"
                    className="accent-[var(--a2)]"
                    checked={tools.includes(t)}
                    disabled={off}
                    onChange={(e) =>
                      set({
                        tools: e.target.checked
                          ? AGENT_TOOLS.map(([x]) => x).filter((x) => x === t || tools.includes(x))
                          : tools.filter((x) => x !== t),
                      })
                    }
                  />
                  {label}
                </label>
              );
            })}
            {problems
              .filter((p) => p.code === "agent_tools")
              .map((p) => (
                <span key={p.code} className="text-[12px] text-bad">
                  {p.message}
                </span>
              ))}
          </section>
        </>
      )}
      {tab === "task" && (
        <>
          <Choice
            id="pp-end"
            label="Ends with"
            value={end}
            options={[
              ["next", "one next node"],
              ["routes", "a route"],
              ["list", `a list · at most ${n.list?.max ?? 12}`],
              ...(end === "both" ? ([["both", "a list, then a route"]] as [string, string][]) : []),
            ]}
            onChange={(v) => setEnd(v as AgentEnd)}
          />
          {n.list && (
            <Choice
              id="pp-list"
              label="Items at most"
              value={String(n.list.max)}
              options={range(24).map((i) => [String(i), String(i)])}
              onChange={(v) => set({ list: { max: Number(v) } })}
            />
          )}
          {n.routes && <RoutesEditor {...props} />}
        </>
      )}
      {tab === "limits" && (
        <>
          <section aria-labelledby={`pp-caps-${id}`} className="flex flex-col gap-2">
            <h3 id={`pp-caps-${id}`} className="heading flex items-center">
              Caps per visit
              <Info>
                Hard limits; reaching one ends the visit and fails the row. Submit&apos;s worst case
                counts them.
              </Info>
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <label className="irow">
                <small>Turns</small>
                <select
                  value={caps.max_turns}
                  onChange={(e) => setCaps({ max_turns: Number(e.target.value) })}
                >
                  {range(16).map((i) => (
                    <option key={i}>{i}</option>
                  ))}
                </select>
              </label>
              <label className="irow">
                <small>Tool calls</small>
                <select
                  value={caps.max_tool_calls}
                  onChange={(e) => setCaps({ max_tool_calls: Number(e.target.value) })}
                >
                  {[0, ...range(32)].map((i) => (
                    <option key={i}>{i}</option>
                  ))}
                </select>
              </label>
              <label className="irow">
                <small>Tokens</small>
                <select
                  value={caps.max_tokens}
                  onChange={(e) => setCaps({ max_tokens: Number(e.target.value) })}
                >
                  {[...new Set([...TOKEN_CAPS, caps.max_tokens])]
                    .sort((a, b) => a - b)
                    .map((i) => (
                      <option key={i} value={i}>
                        {i.toLocaleString("en-US")}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          </section>
          <ModelChoice {...props} label="Runs on" />
          {problems
            .filter((p) => p.code === "unknown_model" || p.code.startsWith("remote_"))
            .map((p) => (
              <span key={p.code} className="text-[12px] text-bad">
                {p.message}
              </span>
            ))}
          <label className="flex min-h-[30px] items-center gap-2.5 text-[13px] font-semibold">
            <input
              type="checkbox"
              className="accent-[var(--a2)]"
              checked={!!n.director}
              onChange={(e) => {
                const {
                  director: _d, // eslint-disable-line @typescript-eslint/no-unused-vars
                  wake_on_rows: _w, // eslint-disable-line @typescript-eslint/no-unused-vars
                  max_wakes: _m, // eslint-disable-line @typescript-eslint/no-unused-vars
                  ...rest
                } = n;
                edit((d) =>
                  setNode(
                    d,
                    id,
                    e.target.checked
                      ? { ...rest, director: true }
                      : { ...rest, tools: tools.filter((t) => t !== "rows.edit") },
                  ),
                );
              }}
            />
            Director: its batches get a chat
          </label>
          {problems
            .filter((p) => p.code === "director_count")
            .map((p) => (
              <span key={p.code} className="text-[12px] text-bad">
                {p.message}
              </span>
            ))}
          {n.director && (
            <div className="flex flex-col gap-2">
              <label className="irow">
                <small>Rows that wake it</small>
                <select
                  value={n.wake_on_rows ?? "all"}
                  onChange={(e) =>
                    set({ wake_on_rows: e.target.value as S<"PipelineAgentNode">["wake_on_rows"] })
                  }
                >
                  <option value="all">Every row</option>
                  <option value="failed">Failed rows</option>
                  <option value="none">None (messages only)</option>
                </select>
              </label>
              <label className="irow">
                <small>Wakes at most</small>
                <select
                  value={n.max_wakes ?? 100}
                  onChange={(e) => set({ max_wakes: Number(e.target.value) })}
                >
                  {[...new Set([...WAKES, n.max_wakes ?? 100])]
                    .sort((a, b) => a - b)
                    .map((i) => (
                      <option key={i}>{i}</option>
                    ))}
                </select>
              </label>
            </div>
          )}
        </>
      )}
    </>
  );
}

/** A custom node (docs/mock/AgentSettings.dc.html "Prefix text"): its registered fields, each from a source or a
 * fixed value, and the fields it gives. */
function CustomPanel({ doc, id, problems, titles, edit, custom }: PanelProps) {
  const n = doc.nodes[id] as S<"PipelineCustomNode">;
  const reg = custom.find((c) => c.name === n.node);
  type F = { type?: string; maxItems?: number; maxLength?: number };
  const fields = Object.entries(
    ((reg?.input as { properties?: Record<string, F> } | undefined)?.properties ?? {}) as Record<
      string,
      F
    >,
  );
  const required = new Set((reg?.input as { required?: string[] } | undefined)?.required ?? []);
  const text = textCandidates(doc, id, custom);
  const setField = (f: string, v: { bind: string } | { value: unknown } | null) =>
    edit((d) => {
      const bind = { ...(n.bind ?? {}) };
      const inputs: Record<string, unknown> = { ...(n.inputs ?? {}) };
      delete bind[f];
      delete inputs[f];
      if (v && "bind" in v) bind[f] = v.bind;
      if (v && "value" in v) inputs[f] = v.value;
      return setNode(d, id, { ...n, bind, inputs } as S<"PipelineCustomNode">);
    });
  if (!reg) return <p className="m-0 text-[13px] text-t2">{n.node} · not on this server</p>;
  return (
    <>
      <section aria-labelledby={`pp-fields-${id}`} className="flex flex-col gap-2">
        <Heading id={`pp-fields-${id}`}>Fields</Heading>
        {fields.map(([f, schema]) => {
          const k = fieldKind(schema as Parameters<typeof fieldKind>[0]);
          const bound = n.bind?.[f];
          const fixed = n.inputs?.[f];
          const err = problems.find((p) => p.port === f)?.message;
          const takes =
            k === "takes"
              ? order(doc).flatMap((x) => {
                  const m = doc.nodes[x];
                  if (x === id) return [];
                  if (m.kind === "step") return [`${x}.takes`];
                  if (m.kind === "gate" || m.kind === "judge") return [`${x}.picked`];
                  return [];
                })
              : [];
          const opts = k === "text" ? text : takes;
          return (
            <div key={f} className="flex flex-col gap-1">
              <label className="irow">
                <span>{f} ←</span>
                <select
                  aria-label={`${f} comes from`}
                  className={
                    required.has(f) && bound === undefined && fixed === undefined
                      ? "bad"
                      : undefined
                  }
                  value={bound ?? (fixed !== undefined ? "=" : "")}
                  onChange={(e) => {
                    const v = e.target.value;
                    setField(
                      f,
                      v === ""
                        ? null
                        : v === "="
                          ? { value: schema.type === "string" ? "" : 0 }
                          : { bind: v },
                    );
                  }}
                >
                  <option value="">{required.has(f) ? "Needed" : "Not set"}</option>
                  {k !== "takes" && <option value="=">A fixed value</option>}
                  {[...new Set([...opts, ...(bound ? [bound] : [])])].map((s) => (
                    <option key={s} value={s}>
                      {sourceLabel(doc, s, titles)}
                    </option>
                  ))}
                </select>
              </label>
              {fixed !== undefined && bound === undefined && (
                <input
                  aria-label={f}
                  className="in h-[34px]"
                  maxLength={schema.maxLength}
                  value={typeof fixed === "string" ? fixed : JSON.stringify(fixed)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    let value: unknown = raw;
                    if (schema.type !== "string")
                      try {
                        value = JSON.parse(raw);
                      } catch {
                        value = raw;
                      }
                    setField(f, { value });
                  }}
                />
              )}
              {err && <span className="text-[12px] text-bad">{err}</span>}
            </div>
          );
        })}
      </section>
      {reg.network && (
        <span className="tag self-start" title="Needs the pipeline's remote calls">
          Network
        </span>
      )}
      <section aria-labelledby={`pp-gives-${id}`} className="flex flex-col gap-1.5">
        <Heading id={`pp-gives-${id}`}>Gives</Heading>
        {customOutputs(reg).map((f) => (
          <div key={f} className="irow">
            <span>{f}</span>
            <span className="v text-t2">
              {fieldKind(
                (
                  reg.output as unknown as {
                    properties: Record<string, Parameters<typeof fieldKind>[0]>;
                  }
                ).properties[f],
              ) === "text"
                ? "a text source"
                : "takes"}
            </span>
          </div>
        ))}
      </section>
    </>
  );
}

const CALL_CAPS = [50, 100, 200, 500, 1000, 5000, 10000];
/** 400000 → "400k", 1000000 → "1M" */
const compact = (i: number) =>
  i >= 1e6 ? `${+(i / 1e6).toFixed(1)}M` : i >= 1e4 ? `${+(i / 1e3).toFixed(1)}k` : String(i);
const BATCH_TOKENS = [100000, 200000, 400000, 1000000, 4000000, 10000000];

/** The pipeline's Remote calls (docs/mock/AgentSettings.dc.html): off by default; on, its nodes may call the remote
 * providers allowed here, within the batch's caps. Disabled while the deployment's remote switch is off. */
function RemotePanel({
  doc,
  sources,
  edit,
}: {
  doc: PDoc;
  sources: S<"ModelSourceList"> | null;
  edit: Edit;
}) {
  const r = doc.remote ?? {};
  const on = !!r.enabled;
  const allowed = sources?.remote_enabled ?? false;
  const remotes = (sources?.sources ?? []).filter((p) => p.kind === "remote");
  const set = (v: Partial<S<"PipelineRemote">>) =>
    edit((d) => ({ ...d, remote: { ...(d.remote ?? {}), ...v } }));
  const calls = r.max_calls ?? 200;
  const tokens = r.max_tokens ?? 400000;
  const admin = !!useUser()?.roles.includes("admin");
  if (!allowed && !on) return null;
  return (
    <section aria-labelledby="pp-remote" className="flex flex-col gap-2.5">
      <Heading id="pp-remote">Remote calls</Heading>
      {!allowed && <p className="m-0 text-[12px] text-bad">Remote off on this deployment</p>}
      <div role="group" aria-label="Remote calls" className="seg self-start">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={on === v}
            disabled={!allowed && v}
            onClick={() => on !== v && set({ enabled: v })}
          >
            {v ? "On" : "Off"}
          </button>
        ))}
      </div>
      {on && (
        <>
          {remotes.length === 0 && (
            <p className="m-0 text-[12px] text-t2">
              No providers ·{" "}
              {admin ? (
                <Link href="/settings?tab=providers" className="lk">
                  Settings › Providers
                </Link>
              ) : (
                "Settings › Providers"
              )}
            </p>
          )}
          {remotes.map((p) => (
            <label key={p.name} className="irow justify-start">
              <input
                type="checkbox"
                className="accent-[var(--a2)]"
                checked={(r.providers ?? []).includes(p.name)}
                onChange={(e) =>
                  set({
                    providers: e.target.checked
                      ? [...(r.providers ?? []), p.name]
                      : (r.providers ?? []).filter((x) => x !== p.name),
                  })
                }
              />
              <span>{p.title || p.name}</span>
            </label>
          ))}
          <div className="flex flex-col gap-2">
            <label className="irow">
              <small>Calls</small>
              <select value={calls} onChange={(e) => set({ max_calls: Number(e.target.value) })}>
                {[...new Set([...CALL_CAPS, calls])]
                  .sort((a, b) => a - b)
                  .map((i) => (
                    <option key={i} value={i}>
                      {i.toLocaleString("en-US")}
                    </option>
                  ))}
              </select>
            </label>
            <label className="irow">
              <small>Tokens</small>
              <select value={tokens} onChange={(e) => set({ max_tokens: Number(e.target.value) })}>
                {[...new Set([...BATCH_TOKENS, tokens])]
                  .sort((a, b) => a - b)
                  .map((i) => (
                    <option key={i} value={i}>
                      {compact(i)}
                    </option>
                  ))}
              </select>
            </label>
          </div>
        </>
      )}
    </section>
  );
}

/** A Memory node: read (the batch's snapshot: notes by key, the newest few) or write (a note for the next batches),
 * the same controls as the Write panel's. */
function MemoryNodePanel(props: PanelProps) {
  const { doc, id, edit, onOpenMemory } = props;
  const n = doc.nodes[id] as S<"PipelineMemoryNode">;
  const base = {
    kind: "memory" as const,
    ...(n.title && { title: n.title }),
    ...(n.position && { position: n.position }),
  };
  return (
    <>
      <div role="group" aria-label="Memory node" className="seg self-start">
        {(["read", "write"] as const).map((op) => (
          <button
            key={op}
            type="button"
            aria-pressed={n.op === op}
            onClick={() =>
              op !== n.op &&
              edit((d) =>
                setNode(
                  d,
                  id,
                  op === "read"
                    ? { ...base, op, limit: 8 }
                    : { ...base, op, key: "notes", from: textCandidates(d, id).slice(0, 1) },
                ),
              )
            }
          >
            {op === "read" ? "Read" : "Write"}
          </button>
        ))}
      </div>
      <label className="irow">
        <span>Key</span>
        <input
          className="w-28"
          maxLength={40}
          placeholder={n.op === "read" ? "any" : "notes"}
          value={n.key ?? ""}
          onChange={(e) => {
            const key = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
            if (n.op === "write") edit((d) => setNode(d, id, { ...n, key: key || "notes" }));
            else {
              const { key: _drop, ...rest } = n; // eslint-disable-line @typescript-eslint/no-unused-vars
              edit((d) => setNode(d, id, key ? { ...rest, key } : rest));
            }
          }}
        />
      </label>
      {n.op === "read" ? (
        <Choice
          id="pp-limit"
          label="Newest"
          value={String(n.limit ?? 8)}
          options={range(16).map((i) => [String(i), `${i}`])}
          onChange={(v) => edit((d) => setNode(d, id, { ...n, limit: Number(v) }))}
        />
      ) : (
        <TextSources {...props} />
      )}
      <button type="button" className="chip h-chip-sm self-start" onClick={onOpenMemory}>
        Open memory
      </button>
    </>
  );
}

function OutputPanel({ doc, id, problems, titles, edit }: PanelProps) {
  const n = doc.nodes[id] as S<"PipelineOutputNode">;
  const c = outputCandidates(doc, id);
  const opts = c.includes(n.from) ? c : [n.from, ...c];
  const err = problems.find((p) => p.port === "from")?.message;
  return (
    <>
      {/* PD3.11: the collection; what it ends with only when there is a choice (or a problem) */}
      {(opts.length > 1 || err) && (
        <Choice
          id="pp-from"
          label="Ends with"
          value={n.from}
          error={err}
          options={opts.map((s) => [s, sourceLabel(doc, s, titles)])}
          onChange={(v) => edit((d) => setNode(d, id, { ...n, from: v }))}
        />
      )}
      <Heading id="pp-coll">Collection</Heading>
      <label className="irow">
        <input
          aria-labelledby="pp-coll"
          className="nm plain"
          maxLength={80}
          value={n.collection}
          onChange={(e) =>
            e.target.value && edit((d) => setNode(d, id, { ...n, collection: e.target.value }))
          }
        />
      </label>
    </>
  );
}
