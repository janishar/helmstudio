"use client";
// The Magic page (plan 39 phase B, MagicBoard frames 1, 2, 4, 5, 10, 11): the board name and its tools, the Assets
// row, the lanes, the floating player and the side panel. Boards live in studio (phase C, components/magic/use-board.ts).
// Every edit is a named op (lib/magic.ts).
import { useHostLabel } from "@/components/create/memory-chip";
import { turnModelOn, useOffWorkflows } from "@/components/models/off";
import { askName } from "@/components/name-dialog";
import { useBlockSlowmo } from "@/components/magic/slowmo";
import { useStoredFlag } from "@/lib/hydrated";
import { readView, saveView } from "@/lib/magic-view";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ChevronDown,
  FileText,
  Maximize,
  Minus,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send as SendIcon,
  SlidersHorizontal,
  Square,
  Clock3,
  TriangleAlert,
  Undo2,
  Redo2,
  ZoomIn,
} from "lucide-react";
import { key, mod, openMenu, type MenuItem } from "@/components/context-menu";
import { ItemButton, useItemKeys } from "@/components/item-button";
import { ErrorNote, Toast } from "@/components/kit";
import { MoreText } from "@/components/expand-text";
import { CodeStills, useCodeStyles } from "@/components/create/code";
import { safeUrl } from "@/lib/format";
import { CodeChangeDialog, type Changing } from "@/components/magic/code-change";
import { codeModel, codeRunOf, isCodeBlock, planCodeRows, withModel } from "@/lib/magic-code";
import { durText, fixGuess, styleId, tokensText } from "@/lib/code";
import { AddDialog, type AddAt } from "@/components/magic/add";
import { AssetDialog } from "@/components/magic/asset-dialog";
import { LookChip, LookPanel } from "@/components/magic/look-book";
import { BoardSwitcher, type BoardsMenu } from "@/components/magic/boards";
import { BlockDialog, CompareDialog } from "@/components/magic/block-dialog";
import { FrameDialog } from "@/components/magic/frame-dialog";
import { ImportDialog } from "@/components/magic/import";
import { Animatic, AnimaticDock } from "@/components/magic/animatic";
import { StagePage } from "@/components/magic/stage-page";
import { ImportScriptDialog, SceneDialog, ScenePanel } from "@/components/magic/scene-dialog";
import { breakDownText, scenesOf, type Stage } from "@/lib/magic-script";
import { askAssistant } from "@/lib/assistant";
import {
  MorphDialog,
  currentSend,
  SendToast,
  useSendFlows,
  useSends,
  type Send,
} from "@/components/magic/send";
import { StageChip, Versions, toggleVersions } from "@/components/magic/header";
import { ShortcutsSheet, MAGIC_SHORTCUTS } from "@/components/shortcuts";
import { GalleryPicker } from "@/components/gallery/picker";
import { useVoices } from "@/lib/library";
import { api, message, ok, type S } from "@/lib/api";
import { RevoiceDialog, useRevoiceFlows } from "@/components/gallery/revoice";
import { UpscaleDialog, useUpscaleFlows } from "@/components/gallery/upscale";
import { openTakeDialog } from "@/components/take/dialogs";
import { KIND_NAME, LinkGlyph } from "@/components/magic/icons";
import { DipWarn, DuckRow } from "@/components/fades";
import { SoundMark, soundLook } from "@/components/magic/sound-mark";
import { AssetsRow, Lanes, StatusChip, refText } from "@/components/magic/lanes";
import {
  EFFECTS,
  blockMenu,
  effectMenu,
  fromGallery,
  multiMenu,
  nextLaneName,
  proposalMenu,
  type Act,
} from "@/components/magic/menus";
import { Player, type PlayerApi } from "@/components/magic/player";
import {
  BOARD_DUCKING,
  xfadeMode,
  apply,
  clock,
  duration,
  end,
  freshId,
  inLane,
  inputsOf,
  overruns,
  secs,
  shown,
  panelTake,
  statusOf,
  type Block,
  type Doc,
  type Mode,
  type Op,
  type MadeAt,
  type Takes,
  estText,
  canvasLatest,
  rateOf,
  speedWarning,
  canvasSummary,
  canvasText,
  canvasShort,
  madeAtText,
  takeSizeText,
} from "@/lib/magic";
import { MagicCanvasDialog } from "@/components/magic/canvas";
import { FORM_KINDS, referencesModel, type Estimate } from "@/lib/magic-standard";
import { detachOps, isOff, offOps, onOnly } from "@/lib/magic-off";
import { LoadingBoard } from "@/components/magic/loading";
import { OUTAGE_TEXT, retryNow } from "@/lib/health";
import { useScreenTools } from "@/components/assistant/tools";
import { ProposalBar, magicTools, useProposal } from "@/components/magic/assistant";
import { useApiBoard, type Board } from "@/components/magic/use-board";
import "./magic.css";
import { Range } from "@/components/range";

const PANEL = "magic-side-panel";

/** API 1.124 (Upscale frame 4A): the board's video model's pack rate (GPU seconds per unit), its first shot's model
 * else the kind's first; null when it declares none. */
function videoRate(d: Doc, kinds: Board["kinds"]): number | null {
  const models = kinds?.kinds.find((k) => k.kind === "video")?.models ?? [];
  const id = d.blocks.find((b) => b.kind === "video")?.request.model;
  return (models.find((m) => m.workflow_id === id) ?? models[0])?.seconds ?? null;
}
/** What runs: image, video and voice blocks that are not dialogues (phase D), board frames (phase E), music and sound
 * (phase H). */
const runsHere = (b: Block) =>
  (FORM_KINDS.includes(b.kind) || b.kind === "frame") && !b.request.turns?.length;
/** a Gallery pick a menu asked for */
type Pick = Parameters<NonNullable<Act["gallery"]>>[0];

/** The board's phone layout (the dock's own breakpoint). */
const phoneQuery = "(max-width: 47.99rem)";
const subPhone = (cb: () => void) => {
  const m = matchMedia(phoneQuery);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};

// ------------------------------------------------------------------------------------------------ the page

/** The Magic page: the boards in studio. */
export function MagicBoard() {
  const board = useApiBoard();
  if (!board.ready)
    return board.error === OUTAGE_TEXT ? (
      // ErrorStates a3: over empty lanes, with Retry (the board loads by itself once the studio answers)
      <LoadingBoard
        failed={
          <>
            <p className="m-0">The board didn’t load: the studio isn’t answering.</p>
            <button
              type="button"
              className="chip h-8 bg-s4 text-t1"
              onClick={() => {
                retryNow();
                board.retry();
              }}
            >
              <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
              Retry
            </button>
          </>
        }
      />
    ) : board.error ? (
      <main id="main" className="mg flex-1 px-5 pt-4">
        <ErrorNote>{board.error}</ErrorNote>
      </main>
    ) : (
      <LoadingBoard />
    );
  return <Editor key={board.id} board={board} />;
}

function Editor({ board }: { board: Board }) {
  const doc = board.doc;
  const takes = board.takes;
  const fps = doc.target.fps;

  const [sel, setSel] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>("insert");
  const [snapOn, setSnapOn] = useState(true);
  const [saved] = useState(() => readView(board.id, 240));
  const [pps, setPps] = useState(saved.pps ?? 26);
  useEffect(() => {
    saveView(board.id, { pps });
  }, [board.id, pps]);
  const [viewW, setViewW] = useState(0);
  const [frame, setFrame] = useState(0);
  const [adding, setAdding] = useState<AddAt | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  /** a block whose takes are compared side by side (API 1.89) */
  const [comparing, setComparing] = useState<string | null>(null);
  /** API 1.123: Sound › Revoice… on a shot: its shown take, in the Revoice dialog; whether Revoice is installed */
  const [revoicing, setRevoicing] = useState<{ block: Block; take: S<"Take"> } | null>(null);
  const revoiceFlows = useRevoiceFlows();
  /** API 1.124: Upscale… on a shot: its shown take, in the Upscale dialog; whether Upscale is installed */
  const [upscaling, setUpscaling] = useState<{ block: Block; take: S<"Take"> } | null>(null);
  const upscaleFlows = useUpscaleFlows();
  /** a block Generate made: it runs once the board has it */
  const toRun = useRef<string | null>(null);
  /** the ask card: a run of the board above the limit (plan 39 §45.8); API 1.138: its Code shots' line */
  const [asking, setAsking] = useState<{
    ids: string[] | "stale";
    n: number;
    rows: [string, string][];
    over: string;
  } | null>(null);
  const [askCode, setAskCode] = useState<ReturnType<typeof planCodeRows> | null>(null);
  /** API 1.138 (plan 60): Change… or Re-render… on a Code shot; the code styles once studio lists Code (a frame's
   * Generate may make a Code shot) or the board has one */
  const [changing, setChanging] = useState<Changing | null>(null);
  const codeStyles = useCodeStyles(!!codeModel(board.kinds) || doc.blocks.some(isCodeBlock)).list;
  /** Stop runs (N) asks first */
  const [stopAsk, setStopAsk] = useState(false);
  // API 1.112 (MagicCanvas): the Canvas dialog, the toast after Apply (its new canvas; Undo puts it back), and the ask
  // before running shots made at another canvas again above the limit; API 1.115: Detach sound's toast too
  const [canvasOpen, setCanvasOpen] = useState(false);
  // rev: the board's revision before the edit; the toast's Undo is the edit's only while that edit is still the latest
  // (rev + 1, or rev while it is on its way), else the toast goes; `back`: what the live line says after Undo
  const [undoToast, setUndoToast] = useState<{ text: string; back: string; rev: number } | null>(
    null,
  );
  const [againAsk, setAgainAsk] = useState<{ ids: string[]; text: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [usedAsset, setUsedAsset] = useState<string | null>(null);
  // phase E: an asset opened ("new" makes one), Import (into an asset, or a new one), the rough cut (from a frame;
  // null closed), a Gallery pick
  const [assetOpen, setAssetOpen] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ asset?: string } | null>(null);
  // API 1.127: the Look panel (and its From Looks)
  const [lookOpen, setLookOpen] = useState(false);
  const [lookImport, setLookImport] = useState(false);
  const [lookBlock, setLookBlock] = useState<string | undefined>(); // API 1.127: a block's own Look in the panel
  const [animatic, setAnimatic] = useState<string | null | undefined>(null);
  // API 1.127 (plan 51 phase 4): Import script
  const [importingScript, setImportingScript] = useState(false);
  // API 1.127: the frame dialog opened on a panel
  const [openedPanel, setOpenedPanel] = useState<string | undefined>();
  const [picking, setPicking] = useState<Pick | null>(null);
  // phase G: a morph opened, the board's sends, the toast of the newest one (it follows its send while it bakes)
  const [morph, setMorph] = useState<string | null>(null);
  const sendsList = useSends(board.sends);
  const [sent, setSent] = useState<Send | null>(null);
  const sentNow = sent && sendsList.list.find((s) => s.id === sent.id);
  const toast = sentNow ?? sent;
  const voices = useVoices();
  const [kept, setKept] = useState<string[]>([]);
  const [said, setSaid] = useState("");
  const [refused, setError] = useState("");
  const error = refused || board.error;
  const [clip, setClip] = useState<Block[] | null>(null);
  const player = useRef<PlayerApi | null>(null);
  const [playing, setPlaying] = useState(false);
  const phone = useSyncExternalStore(
    subPhone,
    () => matchMedia(phoneQuery).matches,
    () => false,
  );
  // the side panel: open by default, a closed one remembered in this browser ("0"), as on Create and the Timeline
  const [panel, setPanel] = useStoredFlag(PANEL);
  // the player docked at the panel's top (S5), or floating while the panel stays open (owner, 2026-12-08: "give
  // floating screen option even the menu is not closed"); remembered in this browser
  const [dockPlayer, setDockPlayer] = useStoredFlag("magic-player-docked");
  // plan 62 MD1: a stage's page in the side panel (a selection shows its block instead)
  const [stagePage, setStagePage] = useState<Stage["id"] | null>(null);
  // a block picked on the board leaves the stage's page
  const [selWas, setSelWas] = useState(0);
  if (selWas !== sel.length) {
    setSelWas(sel.length);
    if (sel.length) setStagePage(null);
  }
  const openStage = (id: Stage["id"]) => {
    setSel([]);
    setStagePage(id);
    setLookImport(false);
    setPanel(true);
    if (id === "script" && !scenesOf(doc).length) setImportingScript(true);
    if (id === "animatic") setAnimatic(doc.blocks.find((b) => b.kind === "frame")?.id);
  };
  const stageRef = useRef(openStage);
  useEffect(() => {
    stageRef.current = openStage;
  });
  // plan 62 (RedesignDialogs 4.7): the shortcuts sheet, on ?
  const [keysOpen, setKeysOpen] = useState(false);

  /** One edit (one op, or several in order): applied all or nothing, one step of undo; a refusal says why. */
  // the Assistant's change, drawn on the board until Apply or Discard (plan 39 phase F, frame 8)
  const proposed = useProposal(board);
  const waiting = !!proposed.card;
  // API 1.168 (Slow-mo): an edit that slows a video shot asks how to fill first; its answer edits without asking
  const editRef = useRef<(ops: Op[], noAsk?: boolean) => boolean>(() => false);
  const slow = useBlockSlowmo({
    doc,
    takes,
    fills: board.fills,
    board: board.id,
    edit: (ops) => editRef.current(ops, true),
    reload: board.reload,
    setError,
  });
  const slowRef = useRef(slow);
  useEffect(() => {
    slowRef.current = slow;
  });
  const edit = useCallback(
    (ops: Op | Op[], noAsk?: boolean) => {
      if (waiting) {
        setError("Apply or Discard the Assistant's change first.");
        return false;
      }
      const list = Array.isArray(ops) ? ops : [ops];
      let d = doc;
      for (const op of list) {
        const r = apply(d, op);
        if ("error" in r) {
          setError(r.error);
          return false;
        }
        d = r.doc;
      }
      if (!noAsk && slowRef.current.guard(list, d)) return true;
      setError("");
      board.edit(list, d);
      setSaid(describe(list[0], doc));
      // what the op removed leaves the selection
      setSel((s) => s.filter((id) => d.blocks.some((b) => b.id === id)));
      return true;
    },
    [doc, board, waiting],
  );
  useEffect(() => {
    editRef.current = edit;
  });

  /** Runs blocks: their standard requests, in studio. */
  const run = useCallback(
    (ids: string[] | "stale") => {
      const n = board.run(ids);
      if (n < 0) setSaid("Running every block that isn't done");
      else if (n) setSaid(`Running ${n} block${n > 1 ? "s" : ""}`);
    },
    [board],
  );
  useEffect(() => {
    const id = toRun.current;
    if (id && doc.blocks.some((b) => b.id === id)) {
      toRun.current = null;
      run([id]);
    }
  }, [doc, run]);
  // the runs a Stop asked to stop, until none of them is going
  const stopping = useRef<string[]>([]);
  /** Stops runs still going: of these blocks, or all the board's */
  const stop = useCallback(
    (ids?: string[]) => {
      const runs = board.going.filter((g) => !ids || ids.includes(g.block)).map((g) => g.run);
      if (!runs.length) return;
      board.stop(runs);
      stopping.current = runs;
      setSaid(`Stopping ${runs.length} run${runs.length > 1 ? "s" : ""}`);
    },
    [board],
  );
  // "Stopping n runs" turns "Stopped" once none of them is going (it stayed for good: nothing set the line again)
  useEffect(() => {
    const runs = stopping.current;
    if (!runs.length || board.going.some((g) => runs.includes(g.run))) return;
    stopping.current = [];
    setSaid((s) =>
      s.startsWith("Stopping") ? `Stopped ${runs.length} run${runs.length > 1 ? "s" : ""}` : s,
    );
  }, [board.going]);
  /** a block's estimate: studio's plan */
  const estOf = useCallback((b: Block): Estimate | undefined => board.estimate(b.id), [board]);

  const seek = useCallback((f: number) => {
    player.current?.seek(Math.max(0, f));
  }, []);
  const open = useCallback((id: string) => {
    setSel([id]);
    setOpened(id);
  }, []);
  // the Assistant's screen actions and summary (tools/actions.json `magic`); its menu and press act through `act`
  const actRef = useRef<Act | null>(null);
  const toolbarRef = useRef<MenuItem[]>([]);
  const boardsMenu = useRef<BoardsMenu | null>(null);
  useScreenTools({
    // eslint-disable-next-line react-hooks/refs -- the player is read when an action runs, after render
    ...magicTools({
      id: board.id,
      name: board.name,
      revision: board.revision,
      doc,
      sel,
      frame,
      select: setSel,
      open: (id) => {
        if (doc.blocks.some((b) => b.id === id)) open(id);
        else if (doc.transitions.some((t) => t.id === id && t.kind === "morph")) setMorph(id);
        else return false;
        return true;
      },
      play: (f) => player.current?.play(f),
      pause: () => player.current?.pause(),
      seek,
      act: () => actRef.current,
    }),
    // the Assistant's Stop offers to stop its runs on this board too
    // (read again: a run the Assistant started may not have reached the board yet)
    runs: async () => {
      const mine = (await board.fresh()).filter((g) => g.by === "assistant").map((g) => g.run);
      return { going: mine.length, stop: () => board.stop(mine) };
    },
  });

  // plan 70: blocks whose model the caller turned off (To fix's Off group, the greyed model)
  const offs = useOffWorkflows();
  const act: Act = useMemo(
    () => ({
      doc,
      takes,
      mode,
      playhead: frame,
      sel,
      edit,
      run,
      stop,
      madeAt: (id) => board.madeAt[id],
      step: (id) => board.steps[id],
      slowmo: (b) => slowRef.current.menuItem(b),
      fills: board.fills,
      // API 1.138 (plan 60): Code shots
      runs: board.runs,
      rerender: (id) => !!board.rerender[id],
      reasonOf: (id) => board.estimate(id)?.reason,
      codeCost: (id) => board.estimate(id)?.code,
      codeStyles,
      codeRender: (run_id) =>
        void ok(
          api.POST("/v1/studio/runs/{run_id}/code", {
            params: { path: { run_id } },
            body: { action: "render" },
          }),
        ).then(board.reload, (e) => setError(message(e))),
      codeChange: (block, take, rerender) => {
        const b = doc.blocks.find((x) => x.id === block);
        const t = take ?? (b && shown(b, takes)?.id);
        if (b && t) setChanging({ block, name: b.name, take: t, rerender });
      },
      runWhenAdded: (id) => (toRun.current = id),
      kinds: board.kinds, // API 1.116: which models take references
      // API 1.85: studio's models per kind (Music's Model ›, a sound from a shot's video) and their names
      models: (k) =>
        (board.kinds?.kinds.find((x) => x.kind === k)?.models ?? []).map((m) => ({
          id: m.workflow_id,
          name: m.name,
          video: m.fields.includes("from"),
        })),
      modelName: (k, id) =>
        board.kinds?.kinds
          .find((x) => x.kind === k)
          ?.models.find((m) => m.workflow_id === id || m.video?.workflow_id === id)?.name ??
        (id ? offs[id]?.title : undefined),
      offModel: (id) => (id ? offs[id] : undefined),
      turnOn: (model) =>
        void turnModelOn(model).then(board.reloadKinds, (e) => setError(message(e))),
      estimate: (id: string) => {
        const s = board.estimate(id)?.seconds;
        return s == null ? undefined : estText(s, true);
      },
      select: setSel,
      open,
      add: (lane, at, kind) => {
        // API 1.127: the Script lane takes a scene at once (8 s), its dialog open
        if (doc.lanes.find((l) => l.id === lane)?.role !== "script")
          return setAdding({ lane, at, kind });
        const id = freshId(doc, "b");
        const n = scenesOf(doc).length + 1;
        const block = {
          id,
          lane,
          at,
          length: 8 * fps,
          kind: "scene" as const,
          name: `Scene ${n}`,
          request: { kind: "scene" as const },
          takes: [],
          effects: [],
        };
        if (edit({ op: "add", block, mode })) open(id);
      },
      breakDown: (id) => {
        const b = doc.blocks.find((x) => x.id === id);
        if (b) askAssistant(breakDownText(doc, b));
      },
      importScript: () => setImportingScript(true),
      play: (from) => player.current?.play(from),
      seek,
      rename: setRenaming,
      used: setUsedAsset,
      paste: clip
        ? (lane, at) => {
            const lo = Math.min(...clip.map((b) => b.at));
            edit(
              clip.map((b) => ({
                op: "add",
                mode,
                block: { ...b, id: undefined, lane, at: at + b.at - lo },
              })),
            );
          }
        : null,
      copyText: (s) => void navigator.clipboard?.writeText(s).catch(() => undefined),
      fail: setError,
      openAsset: setAssetOpen,
      importTo: (asset) => setImporting({ asset }),
      look: (part, block) => {
        if (!block) {
          stageRef.current("look");
          return setLookImport(part === "import");
        }
        setLookImport(part === "import");
        setLookBlock(block);
        setLookOpen(true);
      },
      stage: (id) => stageRef.current(id),
      animatic: setAnimatic,
      draw: (frame, panels, look) => {
        board.draw(frame, panels, look);
        setSaid(panels?.length === 1 ? "Redrawing a panel" : "Drawing panels");
      },
      whatWentIn: (id, panel) => {
        const b = doc.blocks.find((x) => x.id === id);
        if (!b) return;
        const i = b.request.panels?.findIndex((x) => x.id === panel) ?? -1;
        const p = i >= 0 ? b.request.panels![i] : undefined;
        // plan 56: the shared dialog
        openTakeDialog({
          board: board.id,
          block: id,
          title: p ? `${b.name.split(" · ")[0]} · panel ${i + 1}` : b.name,
          went: (p ? panelTake(b, p, takes) : shown(b, takes))?.id,
          prompt: b.request.prompt,
        });
      },
      openPanel: (frame, panel) => {
        setOpenedPanel(panel);
        open(frame);
      },
      openMorph: setMorph,
      compare: setComparing,
      // API 1.123: Sound › Revoice… opens the dialog on the shot's shown take (read whole: its sound, length, title)
      revoiceFlows,
      revoice: (id) => {
        const b = doc.blocks.find((x) => x.id === id);
        const t = b && shown(b, takes);
        if (!b || !t) return;
        ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: t.id } } })).then(
          (take) => setRevoicing({ block: b, take }),
          (e) => setError(message(e)),
        );
      },
      // API 1.124: Upscale… opens the dialog on the shot's shown take (read whole: its size, frames, title)
      upscaleFlows,
      upscale: (id) => {
        const b = doc.blocks.find((x) => x.id === id);
        const t = b && shown(b, takes);
        if (!b || !t) return;
        ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: t.id } } })).then(
          (take) => setUpscaling({ block: b, take }),
          (e) => setError(message(e)),
        );
      },
      // API 1.115: Detach sound, one edit; the toast with Undo (SoundAndDisable frame 2)
      detach: (ids) => {
        const shots = doc.blocks.filter((b) => ids.includes(b.id));
        const rev = board.revision;
        if (!shots.length || !edit(detachOps(doc, shots))) return;
        setUndoToast({
          text:
            shots.length > 1
              ? `${shots.length} shots' sounds are on the Sound lane`
              : `${shots[0].name.split(" · ")[0]}'s sound is on the Sound lane`,
          back: "Sound put back",
          rev,
        });
      },
      gallery: setPicking,
      toolbar: () => toolbarRef.current,
      boards: () => boardsMenu.current,
      views: board.makeViews,
      board: board.id,
      fromBoard: (fid, before = []) => {
        // the frame's own changes, then its shot: made under it (the board's place mode) or run again
        let d = doc;
        for (const op of before) {
          const r = apply(d, op);
          if ("error" in r) return setError(r.error);
          d = r.doc;
        }
        const f = d.blocks.find((b) => b.id === fid);
        if (!f) return;
        // API 1.127: a frame's shot defaults to References (MiniMax H3 References) when a host has it
        const model = f.request.shot_model ?? referencesModel(board.kinds)?.workflow_id;
        const made = d.blocks.find((b) => b.from_frame === fid);
        const first = codeStyles?.styles[0] && styleId(codeStyles.styles[0]);
        if (made) {
          const ops = [
            ...before,
            ...(model && made.request.model !== model
              ? [
                  {
                    op: "block" as const,
                    id: made.id,
                    // API 1.138: to Code takes a style, from Code drops request.code (422)
                    set: { request: withModel(made.request, model, first) },
                  },
                ]
              : []),
          ];
          if (ops.length && !edit(ops)) return;
          return run([made.id]);
        }
        const shots = d.lanes.find((l) => l.role === "shots");
        if (!shots) return setError("Add a Shots lane first.");
        const add: Op = {
          op: "add",
          mode,
          block: {
            lane: shots.id,
            at: f.at,
            length: f.length,
            kind: "video",
            name: `Shot ${d.blocks.filter((b) => b.kind === "video").length + 1}`,
            from_frame: f.id,
            // API 1.138: a frame's Code shot starts with the picker's first style
            request: model ? withModel({ kind: "video" }, model, first) : { kind: "video" },
            takes: [],
            effects: [],
          },
        };
        const r = apply(d, add);
        if ("error" in r) return setError(r.error);
        if (!edit([...before, add])) return;
        const shot = r.doc.blocks.find((b) => b.from_frame === fid);
        if (shot) toRun.current = shot.id;
      },
    }),
    [
      doc,
      fps,
      takes,
      mode,
      frame,
      sel,
      edit,
      run,
      stop,
      board,
      open,
      seek,
      clip,
      revoiceFlows,
      upscaleFlows,
      codeStyles,
      offs,
    ],
  );
  useEffect(() => {
    actRef.current = act;
  });

  // zoom: fit (the whole board across) up to 240 px a second, ×1.25 a step
  const total = duration(doc);
  const fitPps = viewW ? Math.max(2, (viewW - 24) / Math.max(5, (total + fps) / fps)) : 26;
  const MAX_PPS = 240;
  const lo = Math.min(fitPps, 26);
  const clampZ = (p: number) => Math.min(MAX_PPS, Math.max(lo, p));
  const zoomIn = (p: number) => clampZ(p * 1.25);
  const zoomOut = (p: number) => clampZ(p * 0.8);
  const fit = () => setPps(clampZ(fitPps));

  const zPct = Math.round((Math.log(pps / lo) / Math.log(MAX_PPS / lo)) * 100) || 0;

  const runnable = onOnly(doc, doc.blocks.filter(runsHere));
  const todo = runnable.filter((b) => statusOf(doc, b, takes).s !== "done");
  const ests = (todo.length ? todo : runnable).map(estOf);
  const boardHost = ests.find((e) => e?.host)?.host ?? "";
  const boardTokens = ests.reduce((n, e) => n + (e?.code?.tokens ?? 0), 0); // API 1.138: Code shots'
  // plan 62 (S1, open point 24): Run N runs the selection's blocks that run when there are any, else every block
  // that isn't done; its estimate is theirs
  const selRuns = runnable.filter((b) => sel.includes(b.id));
  const runIds: string[] | "stale" = selRuns.length ? selRuns.map((b) => b.id) : "stale";
  const runN = selRuns.length || todo.length;
  const runEsts = selRuns.length ? selRuns.map(estOf) : ests;
  const runEst = runEsts.some((e) => e?.seconds == null)
    ? null
    : runEsts.reduce((n, e) => n + (e?.seconds ?? 0), 0);
  /** Run N: in studio, asking first above the limit (MD17: its blocks, GPU, Code, tokens, host) */
  const runBoard = async () => {
    const ids = runIds;
    const pick = ids === "stale" ? { stale: true as const } : { blocks: ids };
    try {
      const p = await board.plan(pick);
      const code = planCodeRows(p);
      setAskCode(code);
      if (p.ask)
        setAsking({
          ids,
          n: p.blocks.length || runN,
          rows: [
            ["Blocks", String(p.blocks.length || runN)],
            ...(code.rows.length
              ? code.rows
              : p.seconds != null
                ? [["GPU", `≈ ${estText(p.seconds)}`] as [string, string]]
                : []),
            ...(boardHost ? [["Host", boardHost] as [string, string]] : []),
          ],
          over: `Over your ${p.limit_minutes} min limit`,
        });
      else run(ids);
    } catch {
      run(ids);
    }
  };
  /** API 1.112: shots made at another canvas run again at the board's; in studio, asking first above the limit */
  const runAgain = async (ids: string[]) => {
    try {
      const p = await board.plan({ blocks: ids });
      if (p.ask)
        setAgainAsk({ ids, text: `${p.ask_text}, over your ${p.limit_minutes} min limit.` });
      else run(ids);
    } catch {
      run(ids);
    }
  };
  /** the Canvas dialog's Apply: one edit; the toast says the new canvas, with Undo */
  const applyCanvas = (op: Op) => {
    const r = apply(doc, op);
    if ("error" in r || !edit(op)) return false;
    setUndoToast({
      text: `Canvas · ${canvasText(r.doc.target)}`,
      back: `Back to ${canvasText(doc.target)}`,
      rev: board.revision,
    });
    return true;
  };
  const hiddenLanes = doc.lanes.filter((l) => l.hidden);
  // API 1.115: the fix list leaves off blocks out
  const offIds = new Set(doc.blocks.filter((b) => isOff(doc, b)).map((b) => b.id));
  const over = overruns(doc).filter((o) => !kept.includes(o.block) && !offIds.has(o.block));
  // API 1.106 (AudioFades frame 2): a crossfade whose outgoing take was made before it dips (Keep dip hides it)
  const dips = onOnly(doc, doc.blocks).filter(
    (b) => !kept.includes(`dip:${b.id}`) && xfadeMode(doc, b, takes) === "dip",
  );
  const one = sel.length === 1 ? doc.blocks.find((b) => b.id === sel[0]) : undefined;

  const snapshots = board.snapshots;

  const addLane = () =>
    edit({
      op: "lane_add",
      lane: {
        name: doc.lanes.length ? nextLaneName(doc) : "Shots",
        role: doc.lanes.length ? "free" : "shots",
      },
    });
  // plan 62 (S3, S10): Send ▾'s picks; Open in Timeline opens the board's own sequence, else the newest sent
  const current = currentSend(sendsList.list, board.revision);
  const latestSend =
    current ?? sendsList.list.find((s) => s.status === "done" && s.timeline_id && !s.timeline_gone);
  const flows = useSendFlows({
    doc,
    name: board.name,
    sends: board.sends,
    current,
    latest: latestSend,
    onSent: (s) => {
      setSent(s);
      sendsList.reload();
    },
    onExport: sendsList.reload,
  });
  // a run under way (S3): Stop and the runs' progress
  const runningPct = (() => {
    const p = doc.blocks.flatMap((b) => {
      const st = statusOf(doc, b, takes);
      return st.s === "running" ? [st.progress] : [];
    });
    return p.length ? Math.round(p.reduce((n, x) => n + x, 0) / p.length) : null;
  })();
  const allDone = runnable.length > 0 && !todo.length && !board.going.length;
  // plan 46 phase 4: the header's and the board tools' buttons as items, one id each (the Assistant's `toolbar`);
  // Undo, Redo, Lane and Side panel render from them (ItemButton)
  /* eslint-disable react-hooks/refs -- the player is read when an item is picked, after render */
  const toolbar = (
    [
      {
        id: "board.undo",
        label: "Undo",
        icon: Undo2,
        keys: mod("Z"),
        off: board.canUndo ? undefined : "Nothing to undo",
        onPick: board.undo,
      },
      {
        id: "board.redo",
        label: "Redo",
        icon: Redo2,
        keys: `⇧${mod("Z")}`,
        off: board.canRedo ? undefined : "Nothing to redo",
        onPick: board.redo,
      },
      { id: "board.snap", label: "Snap", checked: snapOn, onPick: () => setSnapOn((x) => !x) },
      {
        id: "board.mode.insert",
        label: "Insert",
        checked: mode === "insert",
        onPick: () => setMode("insert"),
      },
      {
        id: "board.mode.overwrite",
        label: "Overwrite",
        checked: mode === "overwrite",
        onPick: () => setMode("overwrite"),
      },
      { id: "board.add_lane", label: "Lane", icon: Plus, onPick: addLane },
      {
        id: "board.side_panel",
        label: "Side panel",
        icon: SlidersHorizontal,
        checked: panel,
        onPick: () => setPanel(!panel),
      },
      // API 1.127: the Look chip opens the Look (its right-click: the Look menu)
      {
        id: "board.look",
        label: "Look",
        onPick: () => openStage("look"),
      },
      {
        id: "board.play",
        label: playing ? "Pause" : "Play",
        keys: "Space",
        onPick: () => (playing ? player.current?.pause() : player.current?.play()),
      },
      {
        id: "board.run",
        label: runN ? `Run ${runN}` : "Run",
        meta: runN && runEst != null ? `≈ ${clockEst(runEst)}` : undefined,
        off: !runnable.length ? "Nothing to run" : runN ? undefined : "All done",
        onPick: () => void runBoard(),
      },
      board.going.length > 0 && {
        id: "board.stop_runs",
        label: "Stop",
        meta: `${board.going.length} run${board.going.length > 1 ? "s" : ""}`,
        onPick: () => setStopAsk(true),
      },
      // the header (S2, S3, S10): Versions, and Send ▾'s three
      { id: "board.versions", label: "Versions", onPick: toggleVersions },
      {
        id: "board.send",
        label: "Send to Timeline",
        off: board.sends ? undefined : "Sends need a board in studio",
        onPick: flows.send,
      },
      {
        id: "board.open_timeline",
        label: latestSend ? `Open in Timeline · ${latestSend.name}` : "Open in Timeline",
        off: !board.sends
          ? "Sends need a board in studio"
          : latestSend
            ? undefined
            : "Nothing sent",
        onPick: () => void flows.openTimeline(),
      },
      {
        id: "board.export",
        label: "Export",
        meta: flows.line ?? undefined,
        off: !board.sends
          ? "Exports need a board in studio"
          : flows.line !== null
            ? "Exporting"
            : undefined,
        onPick: () => void flows.exportBoard(),
      },
      {
        id: "board.shortcuts",
        label: "Shortcuts",
        keys: "?",
        onPick: () => setKeysOpen((x) => !x),
      },
    ] as (MenuItem | false)[]
  ).filter((x): x is MenuItem => !!x);
  /* eslint-enable react-hooks/refs */
  // the keys (frame 1; the Timeline's where they mean the same), as items (plan 46): the toolbar's Undo, Redo and
  // Play with their keys, and the board's shortcuts, bound once by useItemKeys
  const one1 = sel.length === 1 ? sel[0] : null;
  const keyItems: MenuItem[] = [
    toolbar[0],
    toolbar[1],
    { id: "key.redo", label: "Redo", keys: mod("Y"), onPick: board.redo },
    {
      id: "key.duplicate",
      label: "Duplicate",
      keys: mod("D"),
      off: sel.length ? undefined : "Nothing selected",
      onPick: () => edit({ op: "duplicate", ids: sel }),
    },
    { id: "key.zoom_in", label: "Zoom in", keys: mod("="), onPick: () => setPps((x) => zoomIn(x)) },
    {
      id: "key.zoom_in_plus",
      label: "Zoom in",
      keys: `⇧${mod("=")}`,
      onPick: () => setPps((x) => zoomIn(x)),
    },
    {
      id: "key.zoom_out",
      label: "Zoom out",
      keys: mod("−"),
      onPick: () => setPps((x) => zoomOut(x)),
    },
    {
      id: "key.copy",
      label: "Copy",
      keys: mod("C"),
      off: sel.length ? undefined : "Nothing selected",
      // text selected on the page: the browser's own copy
      onPick: () =>
        getSelection()?.toString()
          ? false
          : void setClip(doc.blocks.filter((b) => sel.includes(b.id))),
    },
    {
      id: "key.paste",
      label: "Paste",
      keys: mod("V"),
      off: clip ? undefined : "Nothing copied",
      onPick: () =>
        act.paste?.(doc.blocks.find((b) => b.id === sel[0])?.lane ?? clip![0].lane, frame),
    },
    { id: "key.fit", label: "Fit", keys: "⇧Z", onPick: fit },
    // plan 62 (4.7): the sheet's keys the board had no binding for
    {
      id: "key.select_all",
      label: "Select all",
      keys: mod("A"),
      off: doc.blocks.length ? undefined : "Nothing on the board",
      onPick: () => setSel(doc.blocks.map((b) => b.id)),
    },
    { id: "key.snap", label: "Snapping", keys: "N", onPick: () => setSnapOn((x) => !x) },
    toolbar.find((x) => x.id === "board.shortcuts")!,
    {
      id: "key.turn_off",
      label: "Turn off",
      keys: "⇧E",
      off: sel.length ? undefined : "Nothing selected",
      onPick: () => edit(offOps(doc, sel)),
    },
    {
      id: "key.delete",
      label: "Delete",
      keys: key("Delete"),
      off: sel.length ? undefined : "Nothing selected",
      onPick: () => edit({ op: "delete", ids: sel, mode }),
    },
    {
      id: "key.split",
      label: "Split at playhead",
      keys: "S",
      off: one1 ? undefined : "Select one block",
      onPick: () => edit({ op: "split", id: one1!, at: frame }),
    },
    toolbar.find((x) => x.id === "board.play")!,
    {
      id: "key.escape",
      label: "Clear the selection",
      keys: key("Escape"),
      // Esc closes the boards popover, not the selection
      onPick: () => (openPopover() ? false : void (setSel([]), setUsedAsset(null))),
    },
  ];
  useItemKeys(
    keyItems,
    true,
    "input, textarea, select, [contenteditable], dialog[open], [popover]",
  );
  const [undoItem, redoItem, , , , laneItem] = toolbar;
  const tool = (id: string) => toolbar.find((x) => x.id === id)!;
  useEffect(() => {
    toolbarRef.current = toolbar;
  });

  return (
    <>
      <main
        id="main"
        className="mg relative flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-3.5 pt-4 pb-5 md:px-5"
      >
        <h1 className="sr-only">Magic: {board.name}</h1>
        {/* plan 62 (S1, S3, S10): the compact header: name ▾, the canvas chip, the length; the stage chip; Versions,
            Undo, Redo and Send ▾ (the primary once every block is done). A long name cuts short before the bar wraps */}
        <header className="mgh flex min-h-header flex-wrap items-center gap-2.5 md:flex-nowrap md:[&>*:not(:first-child)]:shrink-0">
          <BoardSwitcher board={board} menus={boardsMenu} />
          {board.namedBy && (
            <span
              role="status"
              className="fade-late -ml-2 rounded-full bg-s2 px-2 py-0.5 text-micro text-t2"
            >
              named by {board.namedBy}
            </span>
          )}
          {/* API 1.112 (MagicCanvas frame 1a): the size chip opens Canvas */}
          <button
            type="button"
            className="cvchip max-md:hidden"
            title={`Canvas · ${canvasText(doc.target)}`}
            aria-label={`Canvas ${canvasText(doc.target)}`}
            aria-haspopup="dialog"
            aria-expanded={canvasOpen}
            onClick={() => setCanvasOpen(true)}
          >
            {canvasShort(doc.target)}
          </button>
          <span className="mono text-meta text-t2 max-md:hidden">{clock(total, fps, true)}</span>
          <span className="grow" />
          <StageChip
            act={act}
            shotDone={(b) => statusOf(doc, b, takes).s === "done"}
            onStage={openStage}
          />
          <span className="grow" />
          <Versions
            item={tool("board.versions")}
            snapshots={snapshots}
            onSave={() => {
              const name = `Snapshot ${snapshots.length + 1}`;
              board.saveSnapshot(name);
              setSaid(`Saved ${name}`);
            }}
            onRestore={(s) => {
              board.restoreSnapshot(s);
              setSaid(`Restored ${s.name}`);
            }}
            onRename={(s) => {
              void askName("Snapshot name", s.name).then(
                (name) => name && board.renameSnapshot(s, name),
              );
            }}
            onDelete={board.deleteSnapshot}
            revisions={board.revisions}
            revision={board.revision}
            onRestoreRev={(rev) => board.restoreSnapshot({ id: "", name: "", at: "", rev })}
            sends={sendsList.list}
            sendsApi={board.sends}
            onSendsChanged={sendsList.reload}
          />
          <ItemButton
            item={undoItem}
            iconOnly
            className="chip bevel h-9 w-9 justify-center rounded-full px-0 max-md:hidden"
          />
          <ItemButton
            item={redoItem}
            iconOnly
            className="chip bevel h-9 w-9 justify-center rounded-full px-0 max-md:hidden"
          />
          <button
            type="button"
            className={
              allDone
                ? "key flex h-9 items-center gap-1.5 rounded-field px-4 text-ui"
                : "chip bevel h-9 rounded-field"
            }
            aria-haspopup="menu"
            disabled={!board.sends}
            title={board.sends ? undefined : "Sends need a board in studio"}
            onClick={(e) =>
              openMenu(e, {
                title: "Send",
                items: [tool("board.send"), tool("board.open_timeline"), "-", tool("board.export")],
              })
            }
          >
            <SendIcon size={14} aria-hidden />
            Send
            {flows.line !== null && (
              <small className="mono text-meta font-medium" aria-live="polite">
                {flows.line}
              </small>
            )}
            <ChevronDown size={14} aria-hidden />
          </button>
          {flows.ui}
        </header>
        <div className="mb">
          {/* plan 62 (S1, S3): the tool row: snap, Insert | Overwrite, Lane, Look, the side panel; the transport; one
              main button by state (Run N while there is something to run, Stop and the runs' progress while they
              go); then To fix and Zoom at the right */}
          <div className="btools" role="toolbar" aria-label="Board tools">
            <ItemButton
              item={tool("board.snap")}
              className={`chip bevel w-[30px] justify-center px-0 ${snapOn ? "on" : ""}`}
              title="Snap to edges, the playhead and the ruler (N)"
              glyph={<MagnetGlyph />}
              iconOnly
            />
            <div className="seg" role="group" aria-label="Place">
              {(["insert", "overwrite"] as const).map((m) => (
                <ItemButton
                  key={m}
                  item={tool(`board.mode.${m}`)}
                  title={
                    m === "insert"
                      ? "Insert pushes what's after along"
                      : "Overwrite covers what's there (or hold Alt while dragging)"
                  }
                />
              ))}
            </div>
            <ItemButton item={laneItem} size={13} className="chip bevel" />
            <LookChip act={act} item={tool("board.look")} />
            {hiddenLanes.length > 0 && (
              <button
                type="button"
                className="chip bevel"
                onClick={(e) =>
                  openMenu(e, {
                    title: "Hidden lanes",
                    items: hiddenLanes.map((l) => ({
                      label: `Show ${l.name}`,
                      onPick: () => edit({ op: "lane", id: l.id, set: { hidden: false } }),
                    })),
                  })
                }
              >
                {hiddenLanes.length} hidden
              </button>
            )}
            <button
              type="button"
              className="chip bevel w-[30px] justify-center px-0"
              aria-label="Side panel"
              title="Side panel"
              aria-expanded={panel}
              aria-controls="magic-side"
              onClick={() => setPanel(!panel)}
            >
              <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />
            </button>
            {/* Play the board from the playhead, its time beside (S1; owner, 2026-11-27: "keep it run add play
                button") */}
            <ItemButton
              item={tool("board.play")}
              className="chip bevel max-md:hidden"
              name={playing ? "Pause the board" : "Play the board"}
              title={playing ? "Pause (Space)" : "Play the board from the playhead (Space)"}
              glyph={playing ? <Pause10 /> : <Play10 />}
              after={
                <span className="mono">
                  {clock(frame, fps, true)} / {clock(total, fps, true)}
                </span>
              }
              iconOnly
            />
            {board.going.length > 0 ? (
              <>
                <ItemButton
                  item={tool("board.stop_runs")}
                  className="danger h-[30px] rounded-[10px] px-2.5 text-meta"
                  title="Stops the board's queued and running runs (asks first)"
                  style={{ anchorName: "--magic-stopruns" } as React.CSSProperties}
                  glyph={<Square size={13} aria-hidden />}
                />
                {runningPct !== null && (
                  <span className="mono text-meta text-t2" aria-label="Runs' progress">
                    {runningPct}%
                  </span>
                )}
              </>
            ) : (
              // the estimate is the key's value (Menus 1.4), its words in the tooltip (owner, 2026-11-28)
              <ItemButton
                item={tool("board.run")}
                className={
                  runN
                    ? "key flex h-[30px] items-center gap-1.5 rounded-[10px] px-3 text-meta"
                    : "chip bevel"
                }
                style={{ anchorName: "--magic-runboard" } as React.CSSProperties}
                title={
                  runEst != null && runN
                    ? `About ${estText(runEst)}${boardHost ? ` on ${boardHost}` : ""}${boardTokens && !selRuns.length ? ` and ${tokensText(boardTokens)} tokens` : ""}, from your own recent runs of these models`
                    : selRuns.length
                      ? "Runs the selected blocks"
                      : "Runs every block that isn't done"
                }
                glyph={<Play10 />}
                after={
                  tool("board.run").meta && (
                    <span className="mono font-medium opacity-80">{tool("board.run").meta}</span>
                  )
                }
              />
            )}
            {asking && (
              <AskPop
                anchor="--magic-runboard"
                label={`Run ${asking.n}?`}
                onClose={() => setAsking(null)}
              >
                <b className="text-ui">Run {asking.n}?</b>
                <span className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  {asking.rows.map(([k, v]) => (
                    <Fragment key={k}>
                      <span className="text-t2">{k}</span>
                      <b className="mono font-medium">{v}</b>
                    </Fragment>
                  ))}
                </span>
                <span className="text-warn">{asking.over}</span>
                {askCode?.wait && <span className="text-warn">{askCode.wait}</span>}
                <span className="flex justify-end gap-2">
                  <button type="button" className="ghost h-8" onClick={() => setAsking(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="chip on h-8"
                    onClick={() => {
                      const ids = asking.ids;
                      setAsking(null);
                      run(ids);
                    }}
                  >
                    Run
                  </button>
                </span>
              </AskPop>
            )}
            {stopAsk && board.going.length > 0 && (
              <AskPop
                anchor="--magic-stopruns"
                label="Stop runs?"
                onClose={() => setStopAsk(false)}
              >
                <b className="text-ui">
                  Stop {board.going.length} run{board.going.length > 1 ? "s" : ""}?
                </b>
                <span className="text-t2">Takes made stay.</span>
                <span className="flex justify-end gap-2">
                  <button type="button" className="ghost h-8" onClick={() => setStopAsk(false)}>
                    Not now
                  </button>
                  <button
                    type="button"
                    className="chip on h-8"
                    onClick={() => {
                      setStopAsk(false);
                      stop();
                    }}
                  >
                    Stop
                  </button>
                </span>
              </AskPop>
            )}
            <span className="grow" />
            {/* MD16: what to fix, as a ⚠ N chip */}
            <span className="flex">
              <FixButton
                doc={doc}
                takes={takes}
                act={act}
                over={over}
                dips={dips}
                onKeep={(id) => setKept((k) => [...k, id])}
                madeAt={board.madeAt}
                onRunAgain={(ids) => void runAgain(ids)}
                ask={againAsk}
                onAsk={(yes) => {
                  if (yes && againAsk) run(againAsk.ids);
                  setAgainAsk(null);
                }}
              />
            </span>
            {/* Zoom (S1): an icon; its popover holds −, the slider, +, what is in view and Fit */}
            <span className="flex">
              <button
                type="button"
                className="chip bevel w-[30px] justify-center px-0"
                aria-label="Zoom"
                title="Zoom: ⌘ + wheel or pinch at the pointer · ⇧Z fits"
                popoverTarget="magic-zoom"
                style={{ anchorName: "--magic-zoom" } as React.CSSProperties}
              >
                <ZoomIn size={15} aria-hidden />
              </button>
              <div
                id="magic-zoom"
                popover="auto"
                role="group"
                aria-label="Zoom"
                className="pop p-1.5"
                style={
                  {
                    positionAnchor: "--magic-zoom",
                    positionArea: "bottom span-left",
                    marginTop: 6,
                  } as React.CSSProperties
                }
              >
                <div className="tl-zf h-[34px]">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out (⌘−)"
                    onClick={() => setPps(zoomOut)}
                  >
                    <Minus size={15} aria-hidden />
                  </button>
                  <Range
                    className="zr"
                    aria-label="Zoom"
                    min={0}
                    max={100}
                    value={zPct}
                    onChange={(e) => setPps(clampZ(lo * (MAX_PPS / lo) ** (+e.target.value / 100)))}
                  />
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in (⌘=)"
                    onClick={() => setPps(zoomIn)}
                  >
                    <Plus size={15} aria-hidden />
                  </button>
                  <span className="zv" aria-live="polite">
                    {clock(Math.round((viewW / pps) * fps), fps, true)} in view
                  </span>
                  <button
                    type="button"
                    className="fit"
                    aria-label="Zoom to fit"
                    title="Fit the whole board (⇧Z)"
                    onClick={fit}
                  >
                    <Maximize size={15} aria-hidden />
                    Fit
                  </button>
                </div>
              </div>
            </span>
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
          {!doc.lanes.length ? (
            <EmptyBoard
              onScript={() => setImportingScript(true)}
              onLane={addLane}
              onAsset={() => setAssetOpen("new")}
            />
          ) : (
            <>
              <AssetsRow
                doc={doc}
                act={act}
                usedAsset={usedAsset}
                voiceName={(id) => voices?.find((v) => v.id === id)?.name}
              />
              <Lanes
                doc={doc}
                takes={takes}
                act={act}
                pps={pps}
                startLeft={saved.left}
                onLeft={(left) => saveView(board.id, { left })}
                frame={frame}
                sel={sel}
                snapOn={snapOn}
                phone={phone}
                renaming={renaming}
                usedAsset={usedAsset}
                onSelect={(id, addTo) =>
                  setSel((s) =>
                    !id
                      ? []
                      : addTo
                        ? s.includes(id)
                          ? s.filter((x) => x !== id)
                          : [...s, id]
                        : [id],
                  )
                }
                onCommit={edit}
                onSeek={seek}
                onZoom={(p) => setPps(clampZ(p))}
                onView={setViewW}
                onRename={(lane, name) => {
                  setRenaming(null);
                  if (
                    name !== null &&
                    name.trim() &&
                    name !== doc.lanes.find((l) => l.id === lane)?.name
                  )
                    edit({ op: "lane", id: lane, set: { name: name.trim() } });
                }}
                onLaneClick={(lane, at) => {
                  setSel([]);
                  setAdding({ lane, at });
                }}
                proposal={proposed.proposal}
                onProposalMenu={(e) =>
                  proposed.card &&
                  openMenu(
                    e,
                    proposalMenu(
                      { apply: () => proposed.answer(true), discard: () => proposed.answer(false) },
                      proposed.card.title,
                    ),
                  )
                }
              />
              {proposed.card && (
                <ProposalBar card={proposed.card} why={proposed.why} onAnswer={proposed.answer} />
              )}
              <DipBars
                dips={dips.filter((b) => sel.includes(b.id))}
                act={act}
                onKeep={(id) => setKept((k) => [...k, `dip:${id}`])}
              />
              {/* S5 (open point 2): the player docks at the side panel's top while it is open, else it floats */}
              {(!panel || phone || !dockPlayer) && (
                <Player
                  onPlace={panel && !phone ? () => setDockPlayer(true) : undefined}
                  doc={doc}
                  takes={takes}
                  fills={board.fills}
                  fillUrls={board.fillUrls}
                  frame={frame}
                  onFrame={setFrame}
                  onPlaying={setPlaying}
                  apiRef={player}
                />
              )}
              <div className="flex items-center gap-2 md:hidden" style={{ order: -1 }}>
                <button
                  type="button"
                  className="chip bevel rounded-field bg-s4"
                  aria-label={playing ? "Pause" : "Play"}
                  onClick={() => (playing ? player.current?.pause() : player.current?.play())}
                >
                  <Play10 />
                  {playing ? "Pause" : "Play"}
                </button>
                <span className="mono text-[12px]">
                  {clock(frame, fps)}
                  <span className="text-t2"> / {clock(total, fps)}</span>
                </span>
                <span className="grow" />
                <button
                  type="button"
                  className="chip bevel rounded-field bg-s4"
                  onClick={() =>
                    setAdding({ lane: (one ?? doc.blocks[0])?.lane ?? doc.lanes[0].id, at: frame })
                  }
                >
                  <Plus size={13} aria-hidden />
                  Add
                </button>
              </div>
              {one && phone && (
                <div className="flex items-center gap-2 rounded-xl bg-s2 px-3 py-2.5 text-[13px]">
                  <span className={`kb k-${one.kind}`}>{KIND_NAME[one.kind]}</span>
                  <b className="min-w-0 truncate">{one.name}</b>
                  <StatusChip d={doc} b={one} takes={takes} />
                  <span className="grow" />
                  <button
                    type="button"
                    className="text-[12px] text-t2"
                    onClick={() => act.open(one.id)}
                  >
                    Open
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        <p role="status" className="sr-only">
          {said}
        </p>
        <FrameDialog
          act={act}
          block={doc.blocks.find((b) => b.id === opened && b.kind === "frame") ?? null}
          panel={openedPanel}
          kinds={board.kinds}
          runs={board.runs}
          estimate={opened ? board.estimate(opened) : undefined}
          shotEstimate={board.estimate}
          gallery
          onClose={() => {
            setOpened(null);
            setOpenedPanel(undefined);
          }}
        />
        <AssetDialog
          act={act}
          id={assetOpen}
          kinds={board.kinds}
          runs={board.assetRuns}
          gallery
          onImport={(asset) => setImporting({ asset })}
          onOpen={(id) => {
            setSel([id]);
            setUsedAsset(null);
          }}
          onClose={() => setAssetOpen(null)}
        />
        <LookPanel
          act={act}
          open={lookOpen}
          block={lookBlock}
          importing={lookImport}
          onImporting={setLookImport}
          onClose={() => setLookOpen(false)}
        />
        <ImportDialog
          act={act}
          into={importing?.asset}
          open={!!importing}
          onClose={() => setImporting(null)}
          onMade={setAssetOpen}
        />
        <Animatic
          doc={doc}
          takes={takes}
          from={panel && !phone ? null : animatic}
          onClose={() => setAnimatic(null)}
        />
        <SceneDialog
          act={act}
          block={doc.blocks.find((b) => b.id === opened && b.kind === "scene") ?? null}
          onClose={() => setOpened(null)}
        />
        <ImportScriptDialog
          act={act}
          open={importingScript}
          onClose={() => setImportingScript(false)}
        />
        <MorphDialog
          act={act}
          id={morph}
          kinds={board.kinds}
          estimate={morph ? board.estimate(morph) : undefined}
          onClose={() => setMorph(null)}
        />
        <SendToast send={toast} onClose={() => setSent(null)} />
        <MagicCanvasDialog
          open={canvasOpen}
          doc={doc}
          takes={takes}
          onClose={() => setCanvasOpen(false)}
          onApply={applyCanvas}
          onTry={(op) => board.tryEdit([op])}
          rate={videoRate(doc, board.kinds)}
        />
        {undoToast && !toast && canvasLatest(undoToast.rev, board.revision) && (
          <Toast
            key={undoToast.rev}
            tone="ok"
            undo
            onClose={() => setUndoToast(null)}
            actions={
              <button
                type="button"
                className="chip"
                onClick={() => {
                  if (canvasLatest(undoToast.rev, board.revision)) {
                    board.undo();
                    setSaid(undoToast.back);
                  }
                  setUndoToast(null);
                }}
              >
                Undo
              </button>
            }
          >
            {undoToast.text}
          </Toast>
        )}
        <GalleryPicker
          open={!!picking}
          onClose={() => setPicking(null)}
          max={picking?.max ?? 1}
          kind={picking?.kind ?? null}
          title={picking?.title}
          onPick={(ts) =>
            picking?.onPick(
              ts.map((t) => ({
                id: t.id,
                kind: t.kind,
                title: t.title,
                duration: t.video?.duration_s ?? t.audio?.duration_s ?? undefined,
              })),
            )
          }
        />
        {revoicing && (
          <RevoiceDialog
            key={revoicing.take.id}
            take={revoicing.take}
            at={{
              board: { board_id: board.id, block: revoicing.block.id },
              place: `${board.name} · ${revoicing.block.name.split(" · ")[0]}`,
              // the board's characters' voices, listed first
              characters: doc.assets.flatMap((x) =>
                x.kind === "character" && x.voice_id ? [x.voice_id] : [],
              ),
              start: (body) => board.revoice(revoicing.block.id, body),
            }}
            onClose={() => setRevoicing(null)}
            // the take joins the block as any run's: the board read again
            onMade={() => board.reload()}
          />
        )}
        {upscaling && (
          <UpscaleDialog
            key={upscaling.take.id}
            take={upscaling.take}
            at={{
              place: `${board.name} · ${upscaling.block.name.split(" · ")[0]}`,
              plan: (body) => board.upscale(upscaling.block.id, body) as Promise<S<"UpscalePlan">>,
              start: (body) => board.upscale(upscaling.block.id, body) as Promise<string>,
            }}
            onClose={() => setUpscaling(null)}
            // the take joins the block as any run's: the board read again
            onMade={() => board.reload()}
          />
        )}
        <CompareDialog
          act={act}
          block={doc.blocks.find((b) => b.id === comparing) ?? null}
          onClose={() => setComparing(null)}
        />
        <BlockDialog
          act={act}
          block={
            doc.blocks.find((b) => b.id === opened && b.kind !== "frame" && b.kind !== "scene") ??
            null
          }
          kinds={board.kinds}
          runs={board.runs}
          estimate={opened ? board.estimate(opened) : undefined}
          onClose={() => setOpened(null)}
        />
        <AddDialog
          doc={doc}
          kinds={board.kinds}
          where={adding}
          mode={mode}
          onGenerate={(block, m, tie) => {
            // a line or cue tied in step 2 is added with its tie, in one edit
            const id = freshId(doc, "b");
            const ops: Op[] = [
              { op: "add", block: { ...block, id }, mode: m },
              ...(tie ? [{ op: "link" as const, block: id, to: tie }] : []),
            ];
            if (!edit(ops)) return;
            setSel([id]);
            toRun.current = id;
          }}
          onGallery={(w, m) => {
            const lane = doc.lanes.find((l) => l.id === w.lane);
            if (lane) fromGallery(act, lane, w.at, m);
          }}
          onClose={() => setAdding(null)}
          onAdd={(block, m) => {
            const before = new Set(doc.blocks.map((b) => b.id));
            const r = apply(doc, { op: "add", block, mode: m });
            if ("doc" in r) {
              edit({ op: "add", block, mode: m });
              const made = r.doc.blocks.filter((b) => !before.has(b.id)).map((b) => b.id);
              setSel(made);
              // a board frame, and a Code shot (API 1.138: set up in its dialog before its run)
              if ((block.kind === "frame" || isCodeBlock(block)) && made.length === 1)
                setOpened(made[0]);
            } else setError(r.error);
            setAdding(null);
          }}
        />
        <CodeChangeDialog
          changing={changing}
          onEdit={board.codeEdit}
          onClose={() => setChanging(null)}
        />
        <ShortcutsSheet
          open={keysOpen}
          onClose={() => setKeysOpen(false)}
          groups={MAGIC_SHORTCUTS}
        />
      </main>

      {panel && (
        <aside
          id="magic-side"
          aria-label="Block details"
          className="mg-side aside m-3.5 flex flex-[1_1_320px] flex-col gap-3.5 px-[18px] pt-4 pb-6 max-md:hidden md:ml-0"
        >
          {/* S5 (open point 2): the player docked at the panel's top; MD8: the Animatic in its place */}
          {!phone && animatic !== null && (
            <AnimaticDock
              doc={doc}
              takes={takes}
              from={animatic}
              onClose={() => setAnimatic(null)}
            />
          )}
          {!phone && animatic === null && dockPlayer && (
            <Player
              docked
              onPlace={() => setDockPlayer(false)}
              doc={doc}
              takes={takes}
              fills={board.fills}
              fillUrls={board.fillUrls}
              frame={frame}
              onFrame={setFrame}
              onPlaying={setPlaying}
              apiRef={player}
            />
          )}
          {one ? (
            one.kind === "scene" ? (
              <ScenePanel key={one.id} act={act} block={one} />
            ) : (
              <BlockPanel
                key={one.id}
                d={doc}
                b={one}
                takes={takes}
                act={act}
                est={estOf(one)}
                docked={!phone}
              />
            )
          ) : sel.length > 1 ? (
            <MultiPanel d={doc} takes={takes} act={act} ids={sel} />
          ) : stagePage ? (
            <StagePage
              act={act}
              id={stagePage}
              importing={lookImport}
              onImporting={setLookImport}
              onClose={() => setStagePage(null)}
            />
          ) : (
            <BoardPanel
              d={doc}
              takes={takes}
              askAbove={board.askAbove}
              onAskAbove={board.setAskAbove}
              onDuck={(x) => edit({ op: "ducking", ...x })}
            />
          )}
        </aside>
      )}
    </>
  );
}

/** The live region's line for an edit. */
function describe(op: Op, d: Doc): string {
  const name = (id: string) => d.blocks.find((b) => b.id === id)?.name ?? "block";
  switch (op.op) {
    case "add":
      return `Added ${op.block.name}`;
    case "move":
      return `Moved ${op.ids.length > 1 ? `${op.ids.length} blocks` : name(op.ids[0])}`;
    case "trim":
      return `Trimmed ${name(op.id)}`;
    case "delete":
      return `Deleted ${op.ids.length > 1 ? `${op.ids.length} blocks` : name(op.ids[0])}`;
    case "duplicate":
      return "Duplicated";
    case "split":
      return `Split ${name(op.id)}`;
    case "link":
      return `Tied ${name(op.block)} to ${op.to.map(name).join(", ")}`;
    case "unlink":
      return `Unlinked ${name(op.block)}`;
    case "transition":
      return op.kind === "cut" ? "Made a cut" : `Set a ${op.kind}`;
    case "canvas": {
      const r = apply(d, op);
      return "doc" in r ? canvasSummary(d.target, r.doc.target) : "Changed the canvas";
    }
    default:
      return "Changed the board";
  }
}

const MagnetGlyph = () => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    aria-hidden
  >
    <path d="M6 4v8a6 6 0 0 0 12 0V4" />
    <path d="M6 8h4M14 8h4" />
  </svg>
);
const Pause10 = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z" />
  </svg>
);

const Play10 = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M7 4v16l13-8z" />
  </svg>
);

/** A new board (S4): the tools and ruler stay; in the middle Import script (the first stage), Lane, Asset and Build
 * from a brief (with the Assistant on boards, later). */
function EmptyBoard({
  onScript,
  onLane,
  onAsset,
}: {
  onScript: () => void;
  onLane: () => void;
  onAsset: () => void;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16">
      <h2 className="sr-only">A new board</h2>
      <span
        className="mb-2 grid h-12 w-12 place-items-center rounded-2xl bg-s3 text-t2"
        aria-hidden
      >
        <FileText size={20} />
      </span>
      <button
        type="button"
        className="key flex h-10 items-center gap-1.5 rounded-field px-4 text-ui"
        onClick={onScript}
      >
        <FileText size={15} aria-hidden />
        Import script
      </button>
      <button type="button" className="ghost" aria-label="Add a lane" onClick={onLane}>
        <Plus size={14} aria-hidden />
        Lane
      </button>
      <button type="button" className="ghost" aria-label="Add an asset" onClick={onAsset}>
        <Plus size={14} aria-hidden />
        Asset
      </button>
      <button
        type="button"
        className="ghost h-8 text-meta"
        disabled
        title="Comes with the Assistant on boards"
      >
        Build from a brief
      </button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the side panel

/** A confirm the user just asked for (Run the board?, Stop runs?): a small popover on its own button, so no bar
 * pushes the board. Escape or a press outside is Cancel. */
function AskPop({
  anchor,
  area = "bottom span-left",
  label,
  onClose,
  children,
}: {
  anchor: string;
  /** where it opens from the anchor (CSS position-area) */
  area?: string;
  label: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const el = ref.current;
    try {
      el?.showPopover?.();
    } catch {
      /* already open */
    }
    el?.querySelector<HTMLButtonElement>(".chip.on")?.focus();
    const onToggle = (e: Event) => (e as ToggleEvent).newState === "closed" && close.current();
    el?.addEventListener("toggle", onToggle);
    return () => el?.removeEventListener("toggle", onToggle);
  }, []);
  return (
    <div
      ref={ref}
      popover="auto"
      role="alertdialog"
      aria-label={label}
      className="pop w-[min(320px,calc(100vw-32px))] flex-col gap-2 text-[12px] open:flex"
      style={
        {
          positionAnchor: anchor,
          positionArea: area,
          marginTop: 6,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

/** API 1.106 (AudioFades frame 2): a selected block's crossfade that dips, with Run again (the longer take) and Keep
 * dip. */
function DipBars({ dips, act, onKeep }: { dips: Block[]; act: Act; onKeep: (id: string) => void }) {
  return dips.map((b) => (
    <DipWarn key={b.id} text={`${b.name.split(" · ")[0]} dips`}>
      <button
        type="button"
        className="chip"
        disabled={!!act.runOff}
        title={act.runOff}
        onClick={() => act.run([b.id])}
      >
        Run again
      </button>
      <button type="button" className="ghost h-[30px]" onClick={() => onKeep(b.id)}>
        Keep
      </button>
    </DipWarn>
  ));
}

/** What to fix on the board (frame 11): one warning icon at the board's bottom left with a count (amber; red once
 * any failed), hidden when there is none. It opens the list upward: every failed, out-of-date or overrunning block
 * with its fix, and Run all. A row's name selects the block; a right-click gives the block's menu. */
function FixButton({
  doc,
  takes,
  act,
  over,
  dips = [],
  onKeep,
  madeAt = {},
  onRunAgain,
  ask,
  onAsk,
}: {
  doc: Doc;
  takes: Takes;
  act: Act;
  over: ReturnType<typeof overruns>;
  /** API 1.106: blocks whose crossfade dips (an older take) */
  dips?: Block[];
  onKeep: (id: string) => void;
  /** API 1.112: blocks whose take was made at another canvas: neutral rows, not counted in the warning */
  madeAt?: Record<string, MadeAt>;
  /** runs them again at the board's canvas (asking first above the limit) */
  onRunAgain?: (ids: string[]) => void;
  /** the ask before that run, and its answer */
  ask?: { ids: string[]; text: string } | null;
  onAsk?: (yes: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pop.current;
    const onToggle = (e: Event) => setOpen((e as ToggleEvent).newState === "open");
    el?.addEventListener("toggle", onToggle);
    return () => el?.removeEventListener("toggle", onToggle);
  }, []);
  const fps = doc.target.fps;
  const live = onOnly(doc, doc.blocks); // API 1.115: off blocks are left out
  // plan 70 (MD16): a block on a model the caller turned off: its own group, never in Run all
  const offRows = live.flatMap((b) => {
    const o = act.offModel?.(b.request.model);
    return o ? [{ b, o }] : [];
  });
  const rows = live
    .filter((b) => !offRows.some((x) => x.b === b))
    .map((b) => ({ b, st: statusOf(doc, b, takes) }))
    .filter((x) => x.st.s === "failed" || x.st.s === "old")
    .sort((x, y) => Number(y.st.s === "failed") - Number(x.st.s === "failed"));
  const failed = rows.filter((x) => x.st.s === "failed").length;
  // API 1.113: a fill block whose take needs more than 4× or less than 0.25×: it plays at the bound and stops
  const speeds = live.flatMap((b) => {
    const r = rateOf(b, shown(b, takes), fps);
    const w = r === null ? null : speedWarning(b, r);
    return w ? [{ b, w }] : [];
  });
  const n = rows.length + offRows.length + over.length + dips.length + speeds.length;
  // made at another canvas: shown fitted, so not a warning (a block already listed, or running, is left out)
  const listed = new Set(rows.map((x) => x.b.id));
  const elsewhere = live.filter(
    (b) => madeAt[b.id] && !listed.has(b.id) && statusOf(doc, b, takes).s !== "running",
  );
  const visible = n || elsewhere.length;
  const why = [
    failed && `${failed} failed`,
    rows.length - failed && `${rows.length - failed} out of date`,
    offRows.length && `${offRows.length} off`,
    over.length && `${over.length} doesn't fit`,
    dips.length && `${dips.length} dip${dips.length > 1 ? "s" : ""}`,
    speeds.length && `${speeds.length} outside 0.25-4×`,
    elsewhere.length && `${elsewhere.length} at another size`,
  ]
    .filter(Boolean)
    .join(" · ");
  const hide = () => document.getElementById("magic-fix")?.hidePopover?.();
  const go = (id: string) => {
    act.select([id]);
    document.querySelector(`[data-block="${id}"]`)?.scrollIntoView?.({
      block: "nearest",
      inline: "center",
    });
  };
  const chip = (
    label: string,
    onClick: () => void,
    extra?: Partial<React.ComponentProps<"button">>,
  ) => (
    <button type="button" className="chip" onClick={onClick} {...extra}>
      {label}
    </button>
  );
  const row = (b: Block, text: string, bad: boolean, acts: React.ReactNode, tone?: "neutral") => {
    const take = shown(b, takes);
    return (
      <div
        key={b.id}
        role="listitem"
        tabIndex={0}
        className="fixr"
        onContextMenu={(e) => {
          act.select([b.id]);
          openMenu(e, blockMenu({ ...act, sel: [b.id] }, b));
        }}
      >
        <span className="fixt" style={{ backgroundImage: take?.art }}>
          {!take?.art && <span className={`kb k-${b.kind}`}>{KIND_NAME[b.kind]}</span>}
        </span>
        <button
          type="button"
          className="fixn"
          title="Show it on the board"
          onClick={() => go(b.id)}
        >
          <b>{b.name.split(" · ")[0]}</b>
          <span className={bad ? "text-bad" : tone ? "text-t2" : "fixo"}>{text}</span>
        </button>
        <span className="flex flex-wrap justify-end gap-1">{acts}</span>
      </div>
    );
  };
  return (
    <>
      {visible > 0 && (
        <button
          type="button"
          className={`fixb ${failed ? "bad" : n ? "" : "neu"}`}
          aria-label={n ? `${n} block${n > 1 ? "s" : ""} to fix: ${why}` : `Blocks to fix: ${why}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={why}
          popoverTarget="magic-fix"
          style={{ anchorName: "--magic-fix" } as React.CSSProperties}
        >
          <TriangleAlert size={16} strokeWidth={2} aria-hidden />
          <span className="fixc">{n || elsewhere.length}</span>
        </button>
      )}
      <div
        ref={pop}
        id="magic-fix"
        popover="auto"
        role="dialog"
        aria-label="Blocks to fix"
        className="pop w-[min(400px,calc(100vw-32px))] p-2"
        style={
          {
            positionAnchor: "--magic-fix",
            positionArea: "bottom span-left",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        {visible > 0 && (
          <>
            <div className="flex items-center gap-2 px-1.5 pt-0.5 pb-1.5">
              <b className="text-ui">To fix</b>
              <span className="mono text-meta text-t2">{n || elsewhere.length}</span>
            </div>
            <div
              role="list"
              className="flex max-h-[min(60vh,400px)] flex-col gap-0.5 overflow-y-auto"
            >
              {/* MD16: Failed and Out of date, each a group; a row's Run, the rest in its ⋯ */}
              {(["failed", "old"] as const).map((s) => {
                const group = rows.filter((x) => x.st.s === s);
                if (!group.length) return null;
                return (
                  <Fragment key={s}>
                    <span className="px-1.5 pt-1 text-micro text-t2" role="presentation">
                      {s === "failed" ? "Failed" : "Out of date"} · {group.length}
                    </span>
                    {group.map(({ b, st }) => {
                      const take = shown(b, takes);
                      const isFailed = st.s === "failed";
                      // a pin keeps an old take showing: pin the newest take made from the block's current inputs,
                      // else unpin
                      const fresh =
                        b.pinned &&
                        [...b.takes]
                          .reverse()
                          .map((id) => takes[id])
                          .find(
                            (t) => t?.status === "done" && t.inputs === inputsOf(doc, b, takes),
                          );
                      const more: MenuItem[] = [
                        {
                          label: isFailed ? "Retry" : "Run",
                          off: act.runOff,
                          onPick: () => act.run([b.id]),
                        },
                        ...(isFailed
                          ? []
                          : b.pinned
                            ? fresh && fresh.id !== b.pinned
                              ? [
                                  {
                                    label: "Pin newest",
                                    onPick: () =>
                                      act.edit({
                                        op: "block",
                                        id: b.id,
                                        set: { pinned: fresh.id },
                                      }),
                                  },
                                ]
                              : [
                                  {
                                    label: "Unpin",
                                    onPick: () =>
                                      act.edit({ op: "block", id: b.id, set: { pinned: null } }),
                                  },
                                ]
                            : take
                              ? [
                                  {
                                    label: "Pin take",
                                    onPick: () =>
                                      act.edit({
                                        op: "block",
                                        id: b.id,
                                        set: { pinned: take.id },
                                      }),
                                  },
                                ]
                              : []),
                        { label: "Open", onPick: () => (hide(), act.open(b.id)) },
                      ];
                      return row(
                        b,
                        isFailed ? (st.s === "failed" ? st.error : "") : "",
                        isFailed,
                        <>
                          {chip(isFailed ? "Retry" : "Run", () => act.run([b.id]), {
                            disabled: !!act.runOff,
                            title: act.runOff,
                          })}
                          <button
                            type="button"
                            className="chip w-8 justify-center px-0"
                            aria-label={`${b.name.split(" · ")[0]}: more`}
                            onClick={(e) => openMenu(e, { title: b.name, items: more })}
                          >
                            <MoreHorizontal size={14} aria-hidden />
                          </button>
                        </>,
                      );
                    })}
                  </Fragment>
                );
              })}
              {offRows.length > 0 && (
                <span className="px-1.5 pt-1 text-micro text-t2" role="presentation">
                  Off · {offRows.length}
                </span>
              )}
              {offRows.map(({ b, o }) =>
                row(
                  b,
                  `${o.title} off`,
                  false,
                  <>
                    {chip("Turn on", () => act.turnOn?.(o.model))}
                    <button
                      type="button"
                      className="chip w-8 justify-center px-0"
                      aria-label={`${b.name.split(" · ")[0]}: more`}
                      onClick={(e) =>
                        openMenu(e, {
                          title: b.name,
                          items: [{ label: "Open", onPick: () => (hide(), act.open(b.id)) }],
                        })
                      }
                    >
                      <MoreHorizontal size={14} aria-hidden />
                    </button>
                  </>,
                  "neutral",
                ),
              )}
              {over.map((o) => {
                const b = doc.blocks.find((x) => x.id === o.block)!;
                const shot = doc.blocks.find((x) => x.id === o.shot)!;
                const fitLen = end(shot) - b.at;
                const rate = +(b.length / fitLen).toFixed(2);
                return row(
                  b,
                  `doesn't fit: runs ${secs(o.by, fps)} past ${shot.name.split(" · ")[0]}`,
                  false,
                  <>
                    {chip(
                      "Speed up",
                      () =>
                        act.edit([
                          { op: "trim", id: b.id, length: fitLen },
                          {
                            op: "effect",
                            ids: [b.id],
                            effect: { name: `Speed · ${rate}×`, params: { rate } },
                          },
                        ]),
                      { disabled: fitLen < 1 },
                    )}
                    {chip("Trim", () => act.edit({ op: "trim", id: b.id, length: fitLen }), {
                      disabled: fitLen < 1,
                    })}
                    {chip("Unlink", () => act.edit({ op: "unlink", block: b.id }))}
                    {chip("Keep", () => onKeep(b.id))}
                  </>,
                );
              })}
              {speeds.map(({ b, w }) =>
                row(
                  b,
                  w.split(`${b.name} `)[1] ?? w,
                  false,
                  <>
                    {chip("Trim / hold", () =>
                      act.edit({ op: "block", id: b.id, set: { speed: null } }),
                    )}
                    {chip("Open", () => (hide(), act.open(b.id)))}
                  </>,
                ),
              )}
              {dips.map((b) =>
                row(
                  b,
                  "made before the crossfade: it dips instead",
                  false,
                  <>
                    {chip("Run again", () => act.run([b.id]), { disabled: !!act.runOff })}
                    {chip("Keep dip", () => onKeep(`dip:${b.id}`))}
                  </>,
                ),
              )}
              {elsewhere.map((b) =>
                row(
                  b,
                  madeAtText(madeAt[b.id], doc.target),
                  false,
                  chip("Run", () => onRunAgain?.([b.id]), {
                    disabled: !!act.runOff,
                    title: act.runOff,
                  }),
                  "neutral",
                ),
              )}
            </div>
            {(rows.length > 0 || elsewhere.length > 0) && (
              <div className="mt-1 flex items-center justify-end gap-1 border-t border-s4 px-1.5 pt-1.5">
                {rows.length > 0 && (
                  <button
                    type="button"
                    className="key h-8 rounded-[10px] px-3 text-meta"
                    disabled={!!act.runOff}
                    title={act.runOff}
                    onClick={() => act.run(rows.map((x) => x.b.id))}
                  >
                    Run all {rows.length}
                  </button>
                )}
                {elsewhere.length > 0 && (
                  <button
                    type="button"
                    className={rows.length ? "chip" : "chip on"}
                    disabled={!!act.runOff}
                    title={act.runOff}
                    aria-expanded={!!ask}
                    style={{ anchorName: "--magic-fixagain" } as React.CSSProperties}
                    onClick={() => onRunAgain?.(elsewhere.map((b) => b.id))}
                  >
                    Run again at the new size
                  </button>
                )}
              </div>
            )}
            {ask && (
              <AskPop
                anchor="--magic-fixagain"
                area="top span-left"
                label="Run again?"
                onClose={() => onAsk?.(false)}
              >
                <b>
                  Run {ask.ids.length} shot{ask.ids.length > 1 ? "s" : ""} again?
                </b>
                <span>{ask.text}</span>
                <span className="flex justify-end gap-2">
                  <button type="button" className="chip" onClick={() => onAsk?.(false)}>
                    Cancel
                  </button>
                  <button type="button" className="chip on" onClick={() => onAsk?.(true)}>
                    Run {ask.ids.length}
                  </button>
                </span>
              </AskPop>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** One block's details (S1's side panel): its name, span and ⋯ (its menu), its picture unless the player sits above
 * (S5: docked; a Code shot's stills and a running take still show), what went in, facts, Effects, Open, Run. */
function BlockPanel({
  d,
  b,
  takes,
  act,
  est,
  docked = false,
}: {
  d: Doc;
  b: Block;
  takes: Takes;
  act: Act;
  est?: Estimate;
  docked?: boolean;
}) {
  const hostLabel = useHostLabel();
  const fps = d.target.fps;
  const take = shown(b, takes);
  const lane = d.lanes.find((l) => l.id === b.lane);
  const nth = (id?: string) => (id ? b.takes.indexOf(id) + 1 : 0);
  const runningTake = Object.values(takes).findLast(
    (t) => t.block === b.id && t.status === "running",
  );
  const tied = d.links.filter((l) => l.block === b.id || l.to.includes(b.id));
  const into =
    d.transitions.find((t) => t.between?.[1] === b.id) ??
    d.transitions.find((t) => t.start === b.lane && inLane(d, b.lane)[0]?.id === b.id);
  const out = d.transitions.find((t) => t.between?.[0] === b.id);
  const jn = (t?: { kind: string; length: number }) =>
    t ? `${t.kind[0].toUpperCase()}${t.kind.slice(1)} ${secs(t.length, fps)}` : "Cut";
  const look = soundLook(b, take);
  const short = (id: string) => d.blocks.find((x) => x.id === id)?.name ?? "";
  // API 1.138: a Code shot's held run (its step, stills, tokens)
  const code = isCodeBlock(b);
  const held = code && act.runs ? codeRunOf(act.runs, b.id) : undefined;
  const wait = held?.code?.step === "wait" ? held : undefined;
  // at the wait (frame 1): a still as its picture, the stills under it
  const stills = wait?.code?.stills ?? [];
  const [pick, setPick] = useState(0);
  const still = safeUrl(stills[Math.min(pick, stills.length - 1)]?.url);
  const art = still ? `url("${still}")` : take?.art;
  const menu = (e: React.MouseEvent) => openMenu(e, blockMenu({ ...act, sel: [b.id] }, b));
  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          {code && <span className={`kb k-${b.kind} cs-kb`}>{"</>"}</span>}
          <h2 className="min-w-0 truncate" title={`${KIND_NAME[b.kind]} · ${b.name}`}>
            {b.name}
          </h2>
          <span className="grow" />
          <button
            type="button"
            className="chip h-7 w-7 shrink-0 justify-center p-0"
            aria-label={`${b.name}: menu`}
            onClick={menu}
          >
            <MoreHorizontal size={15} aria-hidden />
          </button>
        </div>
        <span className="text-meta text-t2">
          {lane?.name} ·{" "}
          <span className="mono">
            {clock(b.at, fps)} – {clock(end(b), fps)}
          </span>
        </span>
      </div>
      {(!docked || wait || runningTake || look) && (
        <div
          className="pic isolate"
          style={{ backgroundColor: "var(--s2)", backgroundImage: look ? undefined : art }}
        >
          {look && (
            <span className="absolute inset-0 -z-10 grid place-items-center">
              <SoundMark look={look} art={take?.art} large />
            </span>
          )}
          {wait ? (
            <span className="mst wait">Stills · waiting</span>
          ) : runningTake ? (
            <span className="mst run rounded-full bg-black/60 px-2 py-0.5">
              {nth(runningTake.id) ? `Take ${nth(runningTake.id)}` : "Running"} ·{" "}
              {Math.round(runningTake.progress ?? 0)}%
            </span>
          ) : take ? (
            <span className="rounded-full bg-black/60 px-2 py-0.5 text-micro text-white">
              Take {nth(take.id)}
              {b.pinned === take.id ? " · pinned" : ""}
              {takeSizeText(take) && ` · ${takeSizeText(take)}`}
            </span>
          ) : (
            <span className="text-meta text-t2">No take yet</span>
          )}
        </div>
      )}
      {stills.length > 0 && <CodeStills stills={stills} current={pick} onPick={setPick} />}
      {(b.request.refs?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3>Inputs</h3>
          <div className="wrap">
            {b.request.refs!.map((r, i) => (
              <span
                key={i}
                className={`rc big ${"block" in r ? "lk" : r.asset === "mara" ? "ch" : ""}`}
              >
                {refText(d, r)}
              </span>
            ))}
          </div>
        </div>
      )}
      {(b.request.prompt || b.request.line) && (
        // 4 lines then More (owner, 2026-12-08)
        <MoreText
          key={b.id}
          text={b.request.line ? `"${b.request.line}"` : b.request.prompt!}
          className="text-[13px] leading-[18px] text-t1b"
        />
      )}
      <div className="kv">
        <div>
          <span>Model</span>
          <b>{act.modelName?.(b.kind, b.request.model) ?? b.request.model ?? "Not picked"}</b>
        </div>
        <div>
          <span>Length</span>
          <b className="mono">{secs(b.length, fps)}</b>
        </div>
        {lane?.role === "shots" && (
          <>
            <div>
              <span>In</span>
              <b>{jn(into)}</b>
            </div>
            <div>
              <span>Out</span>
              <b>{jn(out)}</b>
            </div>
          </>
        )}
        {/* at the wait its picture says it */}
        {!wait && (
          <div>
            <span>Status</span>
            <b>
              <StatusChip
                d={d}
                b={b}
                takes={takes}
                code={held?.code}
                rerender={code && act.rerender?.(b.id)}
              />
            </b>
          </div>
        )}
        {/* API 1.138 (MagicCodeShots frame 1): a Code shot's style and tokens */}
        {code && (
          <>
            <div>
              <span>Style</span>
              <b>
                {act.codeStyles?.styles.find((x) => styleId(x) === b.request.code?.style)?.title ??
                  b.request.code?.style?.split("/")[1] ??
                  "Pick one"}
              </b>
            </div>
            <div>
              <span>Size</span>
              <b className="mono">
                {b.request.width ?? d.target.width} × {b.request.height ?? d.target.height}
              </b>
            </div>
            {(held?.code || est?.code) && (
              <div>
                <span>Tokens</span>
                <b className="mono">
                  {held?.code
                    ? tokensText(held.code.tokens_in + held.code.tokens_out)
                    : `≈ ${tokensText(est!.code!.tokens)}`}
                </b>
              </div>
            )}
          </>
        )}
      </div>
      {tied.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3>Tied</h3>
          {tied.map((l) => {
            const other = l.block === b.id ? l.to[0] : l.block;
            const x = d.blocks.find((y) => y.id === other)!;
            return (
              <div key={l.block} className="nr">
                <span className="lkm" aria-hidden>
                  <LinkGlyph />
                </span>
                <span className={`kb k-${x.kind}`}>{KIND_NAME[x.kind]}</span>
                {l.block === b.id
                  ? `${x.name}${l.to.length > 1 ? ` +${l.to.length - 1}` : ""}`
                  : x.name}
                <span className="mono">
                  {l.block === b.id
                    ? "moves with it"
                    : l.to.length > 1
                      ? `${short(l.to[0]).split(" · ")[0]}–${short(l.to.at(-1)!).split(" ")[1]}`
                      : "moves with it"}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <h3>Effects</h3>
        <div className="wrap">
          {b.effects.map((e, i) => (
            <button
              key={i}
              type="button"
              className={`fx ${e.off ? "off" : ""}`}
              style={{ fontSize: 11, lineHeight: "22px", padding: "0 9px" }}
              onClick={(ev) => openMenu(ev, effectMenu(act, b, i))}
              onContextMenu={(ev) => openMenu(ev, effectMenu(act, b, i))}
            >
              {e.name}
            </button>
          ))}
          <button
            type="button"
            className="chip bevel h-[30px] rounded-field bg-s4 px-2.5 text-[12px]"
            onClick={(e) =>
              openMenu(e, {
                title: "Add effect",
                items: EFFECTS.map((x) => ({
                  label: x.name,
                  onPick: () => act.edit({ op: "effect", ids: [b.id], effect: x }),
                })),
              })
            }
          >
            <Plus size={13} aria-hidden />
            Effect
          </button>
        </div>
      </div>
      <button type="button" className="act" onClick={() => act.open(b.id)}>
        Open
      </button>
      {/* API 1.138 (MagicCodeShots frame 1): at the wait, Fix… (the dialog's change line), Stop and Render */}
      {wait && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="chip bevel flex-1 justify-center rounded-field bg-s4"
            onClick={() => act.open(b.id)}
          >
            Fix…
            <span className="mono text-t2">≈ {tokensText(fixGuess(wait.code!))}</span>
          </button>
          <button
            type="button"
            className="chip bevel justify-center rounded-field bg-s4"
            onClick={() => act.stop?.([b.id])}
          >
            Stop
          </button>
          <button
            type="button"
            className="key flex h-10 flex-1 flex-col items-center justify-center rounded-xl px-3 text-[13px] leading-4"
            onClick={() => act.codeRender?.(wait.run_id)}
          >
            Render
            {est?.code && (
              <small className="font-normal opacity-75">
                ≈ {durText(est.code.render_s)} · 0 tokens
              </small>
            )}
          </button>
        </div>
      )}
      {/* at the wait Render runs it (frame 1) */}
      {!wait && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="chip bevel flex-1 justify-center rounded-field bg-s4"
            disabled={!!act.runOff || isOff(d, b) || (code && !!est?.reason)}
            title={act.runOff ?? (isOff(d, b) ? "Turned off" : code ? est?.reason : undefined)}
            onClick={() => act.run([b.id])}
          >
            {isOff(d, b) ? "Turned off" : "Run"}
          </button>
          <button
            type="button"
            className="chip bevel flex-1 justify-center rounded-field bg-s4"
            disabled={!!act.runOff}
            title={act.runOff}
            onClick={() =>
              act.run(
                onOnly(d, inLane(d, b.lane))
                  .filter((x) => x.at <= b.at)
                  .map((x) => x.id),
              )
            }
          >
            Run up to here
          </button>
        </div>
      )}
      {!wait && code && est?.reason && <span className="text-[12px] text-t2">{est.reason}</span>}
      {!wait && !act.runOff && est && !est.reason && (
        <span className="est" title="From your own recent runs of this model">
          <Clock3 size={13} aria-hidden />
          <b>{est.seconds == null ? "Time unknown" : estText(est.seconds)}</b>
          {est.host && ` · ${hostLabel(est.host)}`}
        </span>
      )}
    </>
  );
}

/** Whether a popover is open (jsdom knows no :popover-open). */
function openPopover() {
  try {
    return !!document.querySelector("[popover]:popover-open");
  } catch {
    return false;
  }
}

/** Nothing selected (MD12): the board in numbers, the ask limit and Duck music; its versions are in Versions. */
function BoardPanel({
  d,
  takes,
  askAbove,
  onAskAbove,
  onDuck,
}: {
  /** API 1.106: Duck music changed */
  onDuck: (d: { on?: boolean; db?: number }) => void;
  d: Doc;
  takes: Takes;
  /** Magic settings: ask before runs above this many GPU minutes (null: no setting) */
  askAbove: number | null;
  onAskAbove: (minutes: number) => void;
}) {
  const fps = d.target.fps;
  const by = (s: string) => d.blocks.filter((b) => statusOf(d, b, takes).s === s).length;
  return (
    <>
      <h2>Board</h2>
      <div className="kv">
        <div>
          <span>Lanes</span>
          <b>{d.lanes.length}</b>
        </div>
        <div>
          <span>Blocks</span>
          <b>{d.blocks.length}</b>
        </div>
        <div>
          <span>Length</span>
          <b className="mono">{clock(duration(d), fps, true)}</b>
        </div>
        <div>
          <span>Out of date</span>
          <b>{by("old")}</b>
        </div>
      </div>
      {askAbove != null && (
        <label className="flex items-center gap-2 text-meta text-t2">
          Ask above
          <input
            type="number"
            aria-label="Ask above GPU minutes"
            className="in h-7 w-16 px-2"
            min={0}
            max={600}
            step={0.5}
            defaultValue={askAbove}
            onBlur={(e) => {
              const v = Math.min(600, Math.max(0, +e.target.value));
              if (!Number.isNaN(v) && v !== askAbove) onAskAbove(v);
            }}
          />
          GPU min
        </label>
      )}
      {/* API 1.106 (AudioFades frame 3): on for a board until set */}
      <DuckRow
        on={(d.ducking ?? BOARD_DUCKING).on}
        db={(d.ducking ?? BOARD_DUCKING).db}
        onSet={onDuck}
      />
    </>
  );
}

/** Several blocks selected (MD12): their span and ⋯ (the selection's menu), counts, then Align, Turn off and Run N. */
function MultiPanel({ d, takes, act, ids }: { d: Doc; takes: Takes; act: Act; ids: string[] }) {
  const fps = d.target.fps;
  const bs = d.blocks.filter((b) => ids.includes(b.id));
  const m = multiMenu(act, ids);
  const item = (id: string) => m.items.find((x): x is MenuItem => !!x && x !== "-" && x.id === id);
  const align = item("multi.align");
  const off = m.items.find((x): x is MenuItem => !!x && x !== "-" && x.id === "block.turn_off");
  const runIt = item("multi.run");
  const kinds = new Set(bs.map((b) => b.kind));
  const noun =
    kinds.size === 1
      ? `${KIND_NAME[bs[0].kind].toLowerCase()}${bs.length > 1 ? "s" : ""}`
      : "blocks";
  const todo = bs.filter((b) => statusOf(d, b, takes).s !== "done").length;
  const lo = Math.min(...bs.map((b) => b.at));
  const hi = Math.max(...bs.map(end));
  return (
    <>
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 truncate">
          {bs.length} {noun}
        </h2>
        <span className="mono text-meta text-t2">
          {clock(lo, fps, true)}–{clock(hi, fps, true)}
        </span>
        <span className="grow" />
        <button
          type="button"
          className="chip h-7 w-7 justify-center p-0"
          aria-label="Selection menu"
          onClick={(e) => openMenu(e, m)}
        >
          <MoreHorizontal size={15} aria-hidden />
        </button>
      </div>
      <div className="kv">
        <div>
          <span>Lanes</span>
          <b>{new Set(bs.map((b) => b.lane)).size}</b>
        </div>
        <div>
          <span>Status</span>
          <b>{todo ? `${todo} to do` : "Done"}</b>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {align && <ItemButton item={align} className="chip bevel h-8" toggle="none" />}
        {off && <ItemButton item={off} className="chip bevel h-8" toggle="none" />}
        {runIt && (
          <ItemButton
            item={runIt}
            className="key flex h-8 items-center gap-1.5 rounded-[10px] px-3 text-meta"
            toggle="none"
            after={runIt.meta && <span className="mono opacity-80">{runIt.meta}</span>}
          />
        )}
      </div>
    </>
  );
}

/** A board estimate as a short clock: 95 s is "1:35", under a minute "40 s". */
const clockEst = (sec: number) => {
  const s = Math.round(sec);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
