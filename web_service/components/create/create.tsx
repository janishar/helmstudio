"use client";
// Create: one session's runs of one workflow (docs/mock/Main.dc.html). The form comes from the workflow's node
// schemas; progress comes live from the session's event stream (SSE through the BFF, ?since= polling when the stream
// can't be held).
import { stored, useStoredFlag } from "@/lib/hydrated";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import {
  ArrowRight,
  AtSign,
  AudioLines,
  Clapperboard,
  Image as ImageIcon,
  Check,
  Clock3,
  Download,
  Film,
  Columns2,
  Copy,
  Eye,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
  WifiOff,
  Info as InfoIcon,
  Maximize,
  MessageCircleQuestion,
  Trash2,
  StepForward,
  Minus,
  Mic,
  Music,
  Pencil,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Star,
  Wand2,
  X,
  RotateCcw,
} from "lucide-react";
import { FullScreen, Media, Thumb, useFullScreenKey } from "@/components/media";
import { ErrorNote, Info, Modal, ModelsLink } from "@/components/kit";
import {
  Chips,
  Inspector,
  RefChips,
  SamplingTile,
  TextFields,
  canvasOf,
  useAutoRef,
  choiceBypass,
  idOf,
  type KindModel,
} from "@/components/create/form";
import { TileWords, composerRow, composerSeg, tileClass } from "@/components/create/elements";
import { FirstFrameTile, takeDrop, useRefUploads } from "@/components/create/refs";
import {
  BoxStage,
  CaptionCard,
  CaptionEditor,
  draftText,
  openDraft,
  type Draft,
} from "@/components/create/caption";
import { cardText, isEdit, type Caption } from "@/lib/caption";
import { swatchKey } from "@/lib/swatches";
import { swatchHexes } from "@/components/create/swatches";
import {
  MediaRows,
  mediaMenus,
  MediaTile,
  OfferPop,
  SoundStage,
  SourceStage,
  SpanTile,
  extensionOf,
  muxTake,
  spanSource,
  useFrameGrid,
} from "@/components/create/source";
import {
  ACE_MUSIC_CAP,
  ACE_MUSIC_COVER,
  ACE_MUSIC_RETAKE,
  actionOffers,
  isAceMusic,
  coversHere,
  macCoverWhy,
  mediaItem,
  offerLabel,
  partOf,
  soundActions,
  videoOf,
  YUE2_COVER,
} from "@/lib/source";
import { useTakes, useUses } from "@/lib/take-cache";
import { clipOf, placeRows, positionOf } from "@/lib/video";
import { WorkflowPicker } from "@/components/create/workflows";
import { useOffToast } from "@/components/models/off";
import {
  CodeComposer,
  CodeInspector,
  CodeMark,
  CodeStills,
  CodeWait,
  StillStage,
  StyleSample,
  codeRunLine,
  CodeFix,
  useCodePlan,
  useCodeStyles,
} from "@/components/create/code";
import {
  NEW_FORM,
  chainedRuns,
  codeStepText,
  isCode,
  lengthText,
  shotBody,
  styleOf,
  withStyle,
  styleId,
  type CodeForm,
} from "@/lib/code";
import { DeleteCard, SessionMenu, TileMenu, firstHint } from "@/components/create/sessions";
import { menuGroups, openMenu, type Item, type MenuItem } from "@/components/context-menu";
import { PANEL, RenameForm, TakePanel } from "@/components/gallery/gallery";
import { FrameIn } from "@/components/create/frame-in";
import { Compare, ExplainDrawer } from "@/components/create/compare";
import { openTakeDialog, scoreItem, svgDownload, takeGroups } from "@/components/take/dialogs";
import { KeepChip, RetakeStage } from "@/components/create/retake";
import { ElementEditor, ElementsPicker } from "@/components/create/elements";
import {
  AddToTimeline,
  AddedNote,
  addToTimeline,
  addToTimelineItem,
  sequencesForMenu,
  type Seq,
} from "@/components/timeline/add";
import { LooksPicker, LooksSection, QuickTiles } from "@/components/create/looks";
import { LyricsBox, MentionChips, insertAtCaret } from "@/components/create/prompt";
import { VariationCard, WavePlayer, usePlayer } from "@/components/create/audio";
import {
  CastInputs,
  CastTile,
  ElementVoicePicker,
  ScriptEditor,
  SpeakerChips,
  withoutSpeaker,
  type Speaker,
  linesKeyOf,
  scriptFieldOf,
  speakerOf,
  speechModes,
  useCast,
  useLocalErrors,
} from "@/components/create/dialogue";
import { scriptErrors, scriptLines } from "@/lib/voices";
import {
  SaveAsVoice,
  VoiceTile,
  cloneWorkflow,
  designWorkflow,
  designedOf,
  type VoiceCtx,
} from "@/components/create/voices";
import { useLibrary, useLooks } from "@/lib/library";
import {
  chosenFrom,
  chosenIds,
  liveChosen,
  looksReuseNote,
  reasonOf,
  tileGroup,
  tilesOf,
  type Chosen,
} from "@/lib/looks";
import { useLoras } from "@/lib/lora-library";
import { lorasNote, usable } from "@/lib/loras";
import {
  fieldErrors,
  mentioned,
  mentionNote,
  referenceRows,
  looksNote,
  resolvable,
  resolvableLooks,
  resolveMentions,
  withInputs,
} from "@/lib/mentions";
import { docOf, graphProblems, paletteOf, type Palette, type Problem } from "@/lib/graph";
import { presetNames, studioView } from "@/lib/studio";
import { ApiError, api, message, ok, okOr, type S } from "@/lib/api";
import { downloaded, precisionPins } from "@/lib/models";
import { audioDownloadItem } from "@/lib/audio-download";
import { clock, safeUrl } from "@/lib/format";
import { desktop } from "@/lib/desktop";
import {
  FIRST,
  KIND_LABEL,
  audioFormat,
  createKinds,
  kindOf,
  kindTemplates,
  mediaOf,
  secondsText,
  sideOf,
  soundText,
  workflowFor,
  type Kind,
} from "@/lib/media";
import {
  applyEvent,
  deleteRuns,
  etaText,
  GENERIC_FAIL,
  failDetails,
  failWords,
  failedCount,
  followSession,
  fraction,
  progressText,
  isActive,
  incompleteSvg,
  lastDuration,
  pinnedNote,
  mergeRuns,
  nodeLabel,
  removable,
  renderTime,
  seedOf,
  segments,
  SAVING,
  track,
  waitText,
  type RunTrack,
} from "@/lib/runs";
import { isDown, onBack, OUTAGE_TEXT, useHealth } from "@/lib/health";
import { isSvg, kindFits, soundOf, soundTakeOf, splitOffers, stripItems } from "@/lib/takes";
import { hostMemory } from "@/lib/hosts";
import { estimateText, Memory, useHosts, usePlan } from "@/components/create/memory-chip";
import { RunOnChip } from "@/components/create/run-on";
import { useAddonGates } from "@/components/create/use-addon-gates";
import { useDrafts } from "@/components/create/use-drafts";
import {
  chosenVariants,
  clashNote,
  machines,
  pinnedMachine,
  planWhy,
  runnerWhy,
  unpluggedDrive,
  versionRow,
} from "@/lib/run-on";
import {
  TAKE_MIME,
  capacity,
  carriesImage,
  editLabel,
  refUnit,
  imageInputs,
  refCount,
  refIds,
} from "@/lib/refs";
import type { GraphProps } from "@/components/graph/graph";
import { GraphLoading } from "@/components/graph/loading";
import { useScreenTools } from "@/components/assistant/tools";
import { useLibraryDialog } from "@/components/assistant/library";
import { createTools } from "@/components/create/assistant";
import {
  buildInputs,
  carryKind,
  chipText,
  display,
  fields as fieldsOf,
  isVoice,
  leftForm,
  queueInputs,
  rawsFrom,
  presetHelp,
  pretty,
  ruleErrors,
  optionRuleBlocks,
  toRaw,
  visible,
  type Field,
  type Raw,
  type Update,
} from "@/lib/workflow";

type Run = S<"Run">;
type Take = S<"Take">;
type SessionEvent = S<"SessionEvent">;

/** The most runs one Generate queues (consecutive seeds). */
const MAX_QUEUE = 4;

/** Graph view: @xyflow/react and elkjs load only when it is opened. */
const GraphView = dynamic<GraphProps>(
  () => import("@/components/graph/graph").then((m) => m.GraphView),
  {
    ssr: false,
    loading: () => <GraphLoading />,
  },
);

/** The node palette (GET /v1/studio/nodes), read once Create has a workflow; null until then or when studio can't
 * answer (an older studio: the graph then shows a workflow's own kinds). */
function usePalette(when: string | null) {
  const [p, setP] = useState<{ map: Palette; groups: S<"NodePalette">["groups"] } | null>(null);
  // read again each time `when` changes (Graph opened on a workflow): runners come and go
  useEffect(() => {
    if (!when) return;
    let stop = false;
    ok(api.GET("/v1/studio/nodes"))
      .then((r) => !stop && setP({ map: paletteOf(r), groups: r.groups }))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [when]);
  return p;
}

/** Calls `onEvent` for each new event of the session (see followSession); returns "Live updates paused" (its
 * polling failed for 5 s, docs/mock/ErrorStates.dc.html d) with the call that tries the stream now. */
function useSessionEvents(sessionId: string | null, onEvent: (e: SessionEvent) => void) {
  const handler = useRef(onEvent);
  const [paused, setPaused] = useState<(() => void) | null>(null);
  useEffect(() => {
    handler.current = onEvent;
  });
  useEffect(() => {
    if (!sessionId) return;
    const stop = followSession(
      sessionId,
      (e) => handler.current(e),
      undefined,
      (on, now) => setPaused(on ? () => now : null),
    );
    return () => {
      stop();
      setPaused(null);
    };
  }, [sessionId]);
  return paused;
}

/** What the page read on the server: the sessions and workflows, the open session (null: none yet) and its runs and
 * takes, as Create's own first load would leave them. */
export type CreateInitial = {
  sessions: S<"StudioSession">[];
  workflows: S<"Workflow">[];
  sessionId: string | null;
  runs: Run[];
  takes: Take[];
  /** how new sessions get their title (API 1.43): the session menu's remote-naming line */
  naming?: S<"SessionList">["naming"];
  /** the session list's next page (API 1.92): the session menu's Load older */
  sessionsNext?: string | null;
};

/** Whether the settings drawer is open, in this browser (alpha.5 item 10). */
const DRAWER = "create-settings-drawer";

/** The Create screen; `initialSession` comes from `?s=`, `reuse` (a take id whose settings fill the form) from
 * `?reuse=`, `use` (a take to use in a workflow: the gallery's "Use in…") from `?use=&w=`, `initial` from the server
 * (without it, Create loads everything itself). */

/** A take's menu (takeMenuOf): what openMenu shows, the items again with the take's offers. */
type TakeMenu = { title: string; items: Item[]; load?: () => Promise<Item[]> };
export function Create({
  initialSession,
  reuse,
  use,
  styleName,
  initial,
}: {
  initialSession?: string;
  reuse?: string;
  use?: { take: string; workflow: string };
  /** `?style=`: a code style's Use in Create (HubFull H11): Code with that style, by `pack/name` or its name */
  styleName?: string;
  initial?: CreateInitial;
}) {
  const [sessions, setSessions] = useState<S<"StudioSession">[] | null>(initial?.sessions ?? null);
  const [naming, setNaming] = useState(initial?.naming);
  const [sessionsNext, setSessionsNext] = useState(initial?.sessionsNext ?? null);
  // the model that just named the open session: "named by Qwen3.8" under the title, once per browser
  const [hint, setHint] = useState("");
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(""), 6000);
    return () => clearTimeout(t);
  }, [hint]);
  // the delete card open for a strip tile: a take, or a text answer (a succeeded run with no take)
  const [deleting, setDeleting] = useState<{ take: Take } | { run: Run } | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(initial?.sessionId ?? null);
  // plan 70: every workflow, those on a model the caller turned off too (`off`: old takes' and runs' lookups); the
  // pickers, the kind row and the default use `workflows`, without them
  const [allWorkflows, setWorkflows] = useState<S<"Workflow">[] | null>(initial?.workflows ?? null);
  const workflows = useMemo(() => allWorkflows?.filter((w) => !w.off) ?? null, [allWorkflows]);
  // the workflow picked here or by a reuse; "" follows the session's newest run
  // the form as Create was left on this session (lib/workflow.ts leftForm), unless a take is being reused or used
  const [back] = useState(() =>
    !reuse && !use && leftForm.current?.session === (initial?.sessionId ?? "")
      ? leftForm.current
      : null,
  );
  const [chosen, setChosen] = useState(back?.chosen ?? "");
  const [held, setRaws] = useState<Record<string, Raw>>(back?.held ?? {});
  // which variants are on a host and what each loads at: the precision pins and "Not downloaded" (GET models)
  const [modelList, setModelList] = useState<S<"ModelList"> | null>(null);
  const [sentErrors, setErrors] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Run[] | null>(initial?.runs ?? null);
  const [takes, setTakes] = useState<Take[]>(initial?.takes ?? []);
  const [tracks, setTracks] = useState<Record<string, RunTrack>>({});
  // Reuse settings shows the reused take on the stage, so the form and the picture match (owner, 2026-11-25)
  const [selected, setSelected] = useState<string | null>(reuse ?? null);
  const [lastRun, setLastRun] = useState<string | null>(null); // the newest run Generate queued here
  const [full, setFull] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(1);
  // Sound's variations (docs/mock/CreateMusicSound.dc.html frame 4): the runs of the last Generate of a workflow with
  // a `studio.count`, a grid on the stage, and the takes kept from them for the strip; held in this browser per
  // session until the next Generate (plan 38 44.10.6: an unkept one stays an ordinary take in the Gallery)
  const [variations, setVariationsState] = useState<{ runs: string[]; kept: string[] } | null>(
    null,
  );
  // the take the menu's Play started: its stage player plays once shown
  const [autoplay, setAutoplay] = useState<string | null>(null);
  // Repaint on the stage (3a): the workflow its Cancel goes back to
  const backTo = useRef<string | null>(null);
  // Match a video (4, 5a): the video workflow's picker opens once it is open
  const pickOnOpen = useRef(false);
  const player = usePlayer();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [elementsOpen, setElementsOpen] = useState(false);
  // studio's 422 on a dialogue script (API 1.32): its lines' errors, for the script they were about
  const [scriptErrs, setScriptErrs] = useState<{
    script: string;
    lines: Record<number, string>;
  } | null>(null);
  // the element whose voice the picker sets (a script line's chip, the cast, a line's fix)
  const [voiceFor, setVoiceFor] = useState<S<"LibraryItem"> | null>(null);
  // a speaker's Edit element (RedesignCreateDeep CD4)
  const [editEl, setEditEl] = useState<S<"LibraryItem"> | null>(null);
  // the Inspector's Settings | Take (RedesignCreate S9: the Gallery's take panel) and its Rename
  const [asideView, setAsideView] = useState<"settings" | "take">("settings");
  const [renamingTake, setRenamingTake] = useState<Take | null>(null);
  // the chosen looks per group (the composer's look tiles), and the group whose picker is open
  const [looksPicked, setLooksChosen] = useState<Chosen>((back?.looks as Chosen) ?? {});
  const [lookGroup, setLookGroup] = useState<S<"LibraryGroup"> | null>(null);
  // the empty screen (no run, no take: docs/mock/Direct.dc.html): the look group shown under the composer
  const [inlineGroup, setInlineGroup] = useState<S<"LibraryGroup"> | null>(null);
  // the settings drawer (alpha.5 item 10, docs/mock/TextToVideo.dc.html): open by default (owner, 2026-11-26:
  // "keep the setting open by default"), a closed one remembered in this browser ("0")
  const [drawer, setDrawer] = useStoredFlag(DRAWER);
  // a reused take's look ids, put under their groups once the looks are known
  const [reusedLooks, setReusedLooks] = useState<string[] | null>(null);
  // what Reuse said about the elements the take was made with (changed, deleted, renamed since)
  const [reuseNote, setReuseNote] = useState("");
  const [view, setView] = useState<"studio" | "graph">("studio");
  // a workflow with a range on a source shows the source on the stage until a take is picked in the strip
  const [sourceView, setSourceView] = useState(true);
  // the graph's problems for the document it holds (its own check merged with studio's)
  const [lifted, setLifted] = useState<{ id: string; problems: Problem[] } | null>(null);
  const hosts = useHosts();
  // read again whenever a host comes up or goes (the hosts poll, 10 s): a list read while a runner was down would
  // say "not downloaded" until Create was opened again
  const liveHosts = [...new Set(hosts?.filter((h) => h.state !== "offline").map((h) => h.host))]
    .sort()
    .join();
  useEffect(() => {
    ok(api.GET("/v1/studio/models")).then(setModelList, () => undefined);
  }, [liveHosts]);
  // Run on (docs/mock/RunOn.dc.html): the host every run is set to, "" = Auto; kept across workflows like the form
  const [runOnHost, setRunOnHost] = useState("");
  // why a version pick set Run on back to Auto ("Run on set to Auto: Base fp8 is NVIDIA only")
  const [runNote, setRunNote] = useState("");
  // the run list as the event handler last left it, so an event and a fetch never fold onto a stale copy, and the
  // open session, so a late answer about another one is dropped
  const runsRef = useRef<Run[]>(initial?.runs ?? []);
  const sessionRef = useRef<string | null>(initial?.sessionId ?? null);
  // the session whose runs and takes came from the server: not fetched again until another one is opened
  const seeded = useRef(initial?.sessionId ?? null);
  const put = useCallback((next: Run[]) => {
    runsRef.current = next;
    setRuns(next);
  }, []);
  /** Opens a session (null: none yet); its runs and takes load in the effect below. The workflow follows the
   * session's newest run unless `keep` (a new session keeps the one picked). */
  // what the form held in each workflow when it was left (in this session): a value that did not suit the next one comes back
  const left = useRef<Record<string, Record<string, Raw>>>({});
  // the last prompt or script of each side, picture and sound (carryKind)
  const keptTexts = useRef<Record<string, Record<string, Raw>>>({});
  const open = useCallback((id: string | null, keep = false) => {
    seeded.current = null;
    sessionRef.current = id;
    setSessionId(id);
    setSelected(null);
    setTracks({});
    setTakes([]);
    setComparing(false);
    setInlineGroup(null);
    if (!keep) setChosen("");
    // another session's form and texts never carry over (item 14)
    left.current = {};
    keptTexts.current = {};
    runsRef.current = [];
    setRuns(id ? null : []);
  }, []);

  const load = useCallback(() => {
    Promise.all([
      ok(api.GET("/v1/studio/sessions")),
      ok(api.GET("/v1/studio/workflows", { params: { query: { off: "include" } } })),
    ])
      .then(([s, w]) => {
        setError("");
        setSessions(s.sessions);
        setSessionsNext(s.next_cursor ?? null);
        setNaming(s.naming);
        open(s.sessions.find((x) => x.id === initialSession)?.id ?? s.sessions[0]?.id ?? null);
        setWorkflows(w.workflows);
      })
      .catch((e) => setError(message(e)));
  }, [initialSession, open]);
  // the server's read stands for the first load; a later `?s=` (a new `load`) loads again
  const serverLoad = useRef(initial ? load : null);
  useEffect(() => {
    if (load !== serverLoad.current) load();
  }, [load]);

  // ⌘\ (Ctrl+\) switches Studio and Graph (plan 05-ui.md 8.2)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        setView((v) => (v === "graph" ? "studio" : "graph"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const varKey = (id: string | null) => `create-variations:${id ?? ""}`;
  const setVariations = (v: { runs: string[]; kept: string[] } | null) => {
    setVariationsState(v); // no storage here: kept for this page only
    stored.set(varKey(sessionRef.current), v ? JSON.stringify(v) : null);
  };
  useEffect(() => {
    const v = stored.json<{ runs: string[]; kept: string[] }>(varKey(sessionId));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser store is only read in the browser
    setVariationsState(v && Array.isArray(v.runs) && Array.isArray(v.kept) ? v : null);
  }, [sessionId]);

  // the open session is in the URL, without a server round trip
  useEffect(() => {
    if (!sessionId) return;
    history.replaceState(null, "", `/?s=${encodeURIComponent(sessionId)}`);
  }, [sessionId]);

  const loadRuns = useCallback(
    (id: string) =>
      ok(api.GET("/v1/studio/sessions/{session_id}/runs", { params: { path: { session_id: id } } }))
        .then((r) => id === sessionRef.current && put(mergeRuns(runsRef.current, r.runs)))
        .catch((e) => setError(message(e))),
    [put],
  );
  const loadTakes = useCallback(
    (id: string) =>
      ok(
        api.GET("/v1/studio/sessions/{session_id}/takes", {
          // ponytail: the newest 200; page with next_cursor if a session's strip ever needs more
          params: { path: { session_id: id }, query: { limit: 200 } },
        }),
      )
        .then((p) => id === sessionRef.current && setTakes(p.takes))
        .catch((e) => setError(message(e))),
    [],
  );
  useEffect(() => {
    if (sessionId && sessionId !== seeded.current) {
      void loadRuns(sessionId);
      void loadTakes(sessionId);
    }
  }, [sessionId, loadRuns, loadTakes]);

  // a reused take's settings, once the workflows are known: `?reuse=` on arrival, or a take menu's Reuse settings
  // (each pick a new `n`, so the same take can be reused again)
  const [reuseReq, setReuseReq] = useState(reuse ? { id: reuse, n: 0 } : null);
  // plan 70 CD17: Retry or Reuse settings on a take whose model is off: the toast with Turn on
  const offToast = useOffToast(setError);
  const offRef = useRef(offToast);
  useEffect(() => {
    offRef.current = offToast;
  });
  /** A model turned on: the workflows read again, then the reuse it was refused (a new `n`) again. */
  const reloadWorkflows = useCallback(
    (reuse?: string) =>
      ok(api.GET("/v1/studio/workflows", { params: { query: { off: "include" } } }))
        .then((w) => {
          setWorkflows(w.workflows);
          if (reuse) setReuseReq((r) => ({ id: reuse, n: (r?.n ?? 0) + 1 }));
        })
        .catch((e) => setError(message(e))),
    [],
  );
  const reused = useRef<typeof reuseReq>(null);
  useEffect(() => {
    if (!reuseReq || !allWorkflows || reused.current === reuseReq) return;
    reused.current = reuseReq;
    const reuse = reuseReq.id;
    ok(api.POST("/v1/studio/takes/{take_id}/reuse", { params: { path: { take_id: reuse } } }))
      .then(async (r) => {
        const w = allWorkflows.find((x) => x.id === r.workflow_id);
        if (!w) return setError(`The workflow ${r.workflow_id} is not available any more.`);
        // CD17: its model is off: the toast; Turn on reads the list again and reuses it again
        if (w.off && (await offRef.current.forWorkflow(w, () => void reloadWorkflows(reuse))))
          return;
        setChosen(w.id);
        setRaws(rawsFrom(fieldsOf(w), r.inputs));
        setErrors({});
        setOpenKey(null);
        setReuseNote(elementsNote(r.elements_status ?? []));
        setReusedLooks(r.looks ?? []);
        if (
          [...(r.loras_status ?? []), ...(r.looks_status ?? [])].some((x) => x.status !== "current")
        )
          void ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: reuse } } }))
            .then((t) =>
              setReuseNote((n) =>
                [
                  n,
                  lorasNote(r.loras_status ?? [], t.made_with?.loras ?? []),
                  looksReuseNote(r.looks_status ?? [], t.made_with?.looks ?? []),
                ]
                  .filter(Boolean)
                  .join(" "),
              ),
            )
            .catch(() => undefined);
      })
      .catch((e) => setError(message(e)));
  }, [reuseReq, allWorkflows, reloadWorkflows]);

  const switchRef = useRef<(id: string) => void>(() => undefined);
  /** "Use in…": the workflow, with the take as its image input (merged over the form). */
  const applyUse = useCallback(
    (takeId: string, workflowId: string) =>
      ok(
        api.POST("/v1/studio/takes/{take_id}/use", {
          params: { path: { take_id: takeId } },
          body: { workflow_id: workflowId },
        }),
      )
        .then((r) => {
          const w = workflows?.find((x) => x.id === r.workflow_id);
          if (!w) return setError(`The workflow ${r.workflow_id} is not available any more.`);
          switchRef.current(w.id); // carries over only what suits w (a Qwen variant is no LTX variant)
          setRaws((old) => ({ ...old, ...rawsFrom(fieldsOf(w), r.inputs) }));
          setErrors({});
        })
        .catch((e) => setError(message(e))),
    [workflows],
  );
  /** YuE2 Cover (plan 69, CreateMusicSound 8f): its form with the take in Source and, from a song run, its lyrics (POST
   * …/use fills both). */
  const openCover = (takeId: string, wid = YUE2_COVER) =>
    void applyUse(takeId, wid).then(() => setSourceView(true));
  /** A "Use in…" offer: its workflow, with the inputs it prefills merged over the form. */
  const applyOffer = (o: S<"TakeOffer">) => {
    const w = workflows?.find((x) => x.id === o.workflow_id);
    if (!w) return setError(`The workflow ${o.workflow_id} is not available any more.`);
    switchRef.current(w.id);
    setRaws((old) => ({ ...old, ...rawsFrom(fieldsOf(w), o.inputs) }));
    setErrors({});
    setSourceView(true);
  };
  const used = useRef(false);
  useEffect(() => {
    if (!use || !workflows || used.current) return;
    used.current = true;
    void applyUse(use.take, use.workflow);
  }, [use, workflows, applyUse]);

  async function star(t: Take, on = !t.starred) {
    try {
      const n = await ok(
        api.PATCH("/v1/studio/takes/{take_id}", {
          params: { path: { take_id: t.id } },
          body: { starred: on },
        }),
      );
      setTakes((list) => list.map((x) => (x.id === n.id ? n : x)));
    } catch (err) {
      setError(message(err));
    }
  }

  const refetchRun = useCallback(
    (id: string) =>
      ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: id } } }))
        .then((r) => put(runsRef.current.map((x) => (x.id === r.id ? r : x))))
        .catch(() => undefined),
    [put],
  );
  const listTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(listTimer.current), []);
  const livePaused = useSessionEvents(runs === null ? null : sessionId, (e) => {
    if (e.type === "session") {
      // the namer's title (API 1.43); the replay brings it again on open, so the hint shows the first time only
      setSessions((l) => l && l.map((x) => (x.id === sessionId ? { ...x, ...e.data } : x)));
      if (e.data.title_source === "model" && e.data.named_by && firstHint())
        setHint(e.data.named_by);
      return;
    }
    setTracks((t) => track(t, e));
    const r = applyEvent(runsRef.current, e);
    put(r.runs);
    // a code shot's step (writing, stills, a wait) is on Run.code, which no event carries: read the run
    if (
      e.type === "progress" &&
      e.data.phase_id !== "render" &&
      runsRef.current.some((x) => x.id === e.run_id && x.code)
    )
      void refetchRun(e.run_id);
    if (r.ended && sessionId) {
      void refetchRun(e.run_id);
      void loadTakes(sessionId);
    }
    if (!r.known && sessionId) {
      clearTimeout(listTimer.current);
      listTimer.current = setTimeout(() => void loadRuns(sessionId), 300);
    }
  });

  // plan 70 (CD13b): a remembered workflow whose model is off falls back to the first one left of its kind
  const known = (id?: string) => {
    if (workflows?.some((w) => w.id === id)) return id;
    const off = allWorkflows?.find((w) => w.id === id && w.off);
    const k = off && kindOf(off);
    return k ? workflows?.find((w) => kindOf(w) === k && !isCode(w))?.id : undefined;
  };
  // a code shot's music and effects runs are parts of it (plan 59 phase 6): never followed, not in the strip
  const chained = useMemo(() => chainedRuns(runs), [runs]);
  // until the session's runs are in, its workflow isn't known: no form rather than a flash of the first one
  const workflowId =
    known(chosen) ??
    (runs === null && sessionId
      ? ""
      : (known(runs?.find((r) => !chained.has(r.id))?.workflow_id) ??
        // never Code by default: it sorts first by title ("Code") and is picked under Video
        workflows?.find((w) => !isCode(w))?.id ??
        workflows?.[0]?.id ??
        ""));
  const workflow = workflows?.find((w) => w.id === workflowId);
  // a code shot (plan 59 phase 3, docs/mock/CodeShots.dc.html): its own form, sent to POST /code/shots
  const code = isCode(workflow);
  // asked again as a code run ends: its style joins Recent (alpha.11 row 18)
  const {
    list: codeList,
    styles: codeStyles,
    error: codeStylesError,
    reload: reloadStyles,
  } = useCodeStyles(code, runs?.filter((r) => r.code && !isActive(r.status)).length);
  // kept with the left form: a code run's style, texts and settings survive going to another page (alpha.11)
  const [codeForm, setCodeForm] = useState<CodeForm>((back?.code as CodeForm) ?? NEW_FORM);
  useEffect(() => {
    if (sessionId)
      leftForm.current = { session: sessionId, chosen, held, looks: looksPicked, code: codeForm };
  }, [sessionId, chosen, held, looksPicked, codeForm]);
  if (withStyle(codeStyles, codeForm) !== codeForm) setCodeForm(withStyle(codeStyles, codeForm));
  const codeStyle = styleOf(codeStyles, codeForm);
  // the chosen style as last seen, while its pack is off (alpha.11 row 18, CodeShotStyles frame 5)
  const [seenStyles, setSeenStyles] = useState<S<"CodeStyle">[]>([]);
  if (codeStyles && codeStyles.some((s) => !seenStyles.includes(s)))
    setSeenStyles([
      ...seenStyles.filter((s) => !codeStyles.some((x) => styleId(x) === styleId(s))),
      ...codeStyles,
    ]);
  const codeOff = codeStyle ? undefined : seenStyles.find((s) => styleId(s) === codeForm.style);
  const codePlan = useCodePlan(
    code && codeStyle ? shotBody(codeStyle, codeForm, null, true) : null,
  );
  // the still on the stage while a code run shows its stills
  const [still, setStill] = useState(0);
  const unpinned = useMemo(() => (workflow ? fieldsOf(workflow) : []), [workflow]);
  // a variant that loads at one precision (fp8) fixes the Precision tile to it, and the run sends it
  // and a variant that loads at some precisions offers only those (Base: bf16 or int8, never Base fp8's fp8)
  const { enums, pins } = useMemo(
    () => precisionPins(unpinned, held, modelList),
    [unpinned, held, modelList],
  );
  const all = useMemo(
    () =>
      unpinned.map((f) =>
        enums[f.key]
          ? {
              ...f,
              param: { ...f.param, enum: enums[f.key] },
              ...(f.param.name === "variant" && { present: true }),
            }
          : f,
      ),
    [unpinned, enums],
  );
  const machineList = useMemo(() => machines(hosts), [hosts]);
  const runOn = pinnedMachine(machineList, runOnHost);
  const capKey = all.find((f) => f.param.type === "text" && f.param.name === "caption")?.key;
  const { allNeeds, needs, blocks, formBlocks, raws, valueBlocks, heldNeeds, heldBlock } =
    useAddonGates(
      workflow,
      modelList,
      all,
      held,
      pins,
      machineList,
      runOn,
      !!capKey && String(held[capKey] ?? "").trim() !== "",
    );
  // a workflow with a Studio block shows exactly what it places (lib/studio.ts)
  const layout = useMemo(() => (workflow ? studioView(workflow, all) : null), [workflow, all]);
  // the params whose `when` holds now: the others are neither shown nor sent
  const fields = visible(layout ? layout.shown : all, raws, all);
  const draftSent = useDrafts({
    sessionId,
    workflows,
    workflow,
    all,
    held,
    setRaws,
    keptRef: keptTexts,
    restored: !!(back || reuse || use),
  });
  // API 1.47 (contracts/README.md, Param rules): what studio would refuse, in red under its param before Generate,
  // which they block ("fix 2 problems"); an item field's line is its row's (MediaRows), studio's 422s after a send
  const rules = ruleErrors(workflow, all, raws, fields);
  // an enum value its own rules refuse is greyed with why in its menu (Decode Full · too big), beside add-on blocks
  const optionBlocks = optionRuleBlocks(workflow, all, raws, fields);
  const errors: Record<string, string> = { ...sentErrors };
  for (const r of rules) if (!r.text.startsWith(`${r.key}[`)) errors[r.key] ??= r.text;
  // a dialogue's script (API 1.32) and the rows it writes, which no editor of their own shows
  const scriptField = scriptFieldOf(fields);
  const linesKey = linesKeyOf(fields);
  const script = scriptField
    ? String(raws[scriptField.key] ?? toRaw(scriptField.initial, scriptField.param))
    : "";
  const cast = useCast(script, workflow);
  // Voice-over / Dialogue: a voice family's switch, never Music's or Sound's
  const modes = workflows && kindOf(workflow) === "voice" ? speechModes(workflows, workflow) : null;
  // an audio workflow reads it too: the voice picker names each family's starter voices by its title
  const palette = usePalette(
    view === "graph"
      ? `graph ${workflowId}`
      : workflow?.source === "mine"
        ? "mine"
        : workflow?.media === "audio"
          ? "audio"
          : null,
  );
  const loras = useLoras();
  const own = useMemo(
    () =>
      workflow?.source === "mine" && palette
        ? graphProblems(docOf(workflow), palette.map, loras ? usable(loras) : undefined)
        : [],
    [workflow, palette, loras],
  );
  // a workflow of one's own runs only without problems (studio refuses it with 422); templates are not checked
  const problems = lifted && lifted.id === workflow?.id ? lifted.problems : own;
  const blocked = workflow?.source === "mine" ? problems.length : 0;
  // no variant of its model on a live host: nothing can run it (the picker says "Not downloaded · Models")
  const notDownloaded = !!workflow && !downloaded(modelList, workflow.family, workflow.nodes);
  const onProblems = useCallback(
    (id: string, ps: Problem[]) => setLifted({ id, problems: ps }),
    [],
  );
  /** A workflow saved, copied, renamed or reloaded: into the list (new ones first among one's own) and open. */
  const onWorkflow = useCallback((w: S<"Workflow">, open: boolean) => {
    setWorkflows((list) =>
      list?.some((x) => x.id === w.id)
        ? list.map((x) => (x.id === w.id ? w : x))
        : [
            ...(list ?? []).filter((x) => x.source !== "mine"),
            w,
            ...(list ?? []).filter((x) => x.source === "mine"),
          ],
    );
    if (open) setChosen(w.id);
  }, []);
  // the upscale node of a two-stage workflow (its own bypass in the graph means it never runs)
  const upscale = Object.entries(workflow?.nodes ?? {}).find(
    ([, n]) => n.kind.endsWith("/upscale") && !n.bypass,
  )?.[0];
  // the Seeds stepper whenever the workflow has a seed, placed or not (docs/mock/TextToVideo.dc.html)
  const seedField = all.find((f) => f.param.type === "seed");
  // the chosen host is gone: nothing is queued (Generate says so), the chip warns
  const runOnOffline = !!runOn && !runOn.live;
  const change = (key: string, u: Update) => {
    // a version Run on's host cannot run is still picked: Run on goes back to Auto and says why, never the version
    const vf = all.find((x) => x.key === key && x.model && x.param.name === "variant");
    const clash =
      runOn && vf && typeof u === "string"
        ? chosenVariants([vf], { [key]: u }, modelList).map(({ m, v }) => clashNote(runOn, m, v))[0]
        : null;
    if (clash) {
      setRunOnHost("");
      setRunNote(clash);
    }
    setRaws((r) => {
      const v = typeof u === "function" ? u(r[key]) : u;
      // an image added to rows with a time on the clip (keyframes) goes on a free frame
      const f = fields.find((x) => x.key === key);
      const placed =
        f && Array.isArray(v) && positionOf(f.param)
          ? placeRows(f.param, v, r[key] ?? f.initial ?? [], clipOf(fields, r))
          : v;
      // rows whose node's bypass is placed too (LTX Audio to video's Frames · No keyframes): a frame picked
      // switches the node on, the last one cleared switches it off
      const off = f && Array.isArray(v) && fields.find((x) => x.key === `${f.node}.bypass`);
      // a setting of a bypassed node switched on (Think) switches the node back on, and says so
      // (docs/mock/CreateEnhance.dc.html: "No enhance turned off: Think needs the enhancer")
      const by =
        f?.param.type === "bool" &&
        f.param.name !== "bypass" &&
        v === true &&
        fields.find((x) => x.key === `${f.node}.bypass`);
      if (by && (r[by.key] ?? toRaw(by.initial, by.param)) === true) {
        const n = needs.filter((x) => x.node === f.node);
        const what =
          n.length === 1
            ? `the ${n[0].title.toLowerCase()}`
            : workflow?.node_schemas[workflow.nodes[f.node].kind]?.component
              ? `the ${workflow.node_schemas[workflow.nodes[f.node].kind].component}`
              : f.nodeTitle;
        const label = (x: Field) => x.param.label ?? x.param.name;
        queueMicrotask(() => setRunNote(`${label(by)} turned off: ${label(f)} needs ${what}`));
        return { ...r, [key]: placed, [by.key]: false };
      }
      return { ...r, [key]: placed, ...(off && { [off.key]: v.length === 0 }) };
    });
    setErrors((errs) => {
      const next = { ...errs };
      delete next[key];
      return next;
    });
    const t = fields.find((x) => x.key === key)?.param.type;
    if (t === "media" || t === "span") setSourceView(true);
  };
  const uploads = useRefUploads(change);
  /** Opens another workflow of the session (the picker, the Image / Video switch): what the form holds carries over
   * where the paths match (the session rule, lib/workflow.ts carry); a prompt or script never crosses between picture
   * and sound workflows, each keeps its own (carryKind). */
  const switchTo = (id: string) => {
    const w = workflows?.find((x) => x.id === id);
    if (w)
      setRaws((r) => {
        if (workflow) left.current[workflow.id] = r;
        const sides = { from: sideOf(workflow), to: sideOf(w) };
        return carryKind(r, fieldsOf(w), all, left.current[id], sides, keptTexts.current);
      });
    setChosen(id);
    setOpenKey(null);
  };
  useEffect(() => {
    switchRef.current = switchTo;
  });
  // `?style=` on arrival: the code workflow first, then its style once the styles are read
  const [styled, setStyled] = useState(!styleName);
  useEffect(() => {
    const w = !styled && !code ? workflows?.find((x) => isCode(x)) : undefined;
    if (w) switchRef.current(w.id);
  }, [styled, code, workflows]);
  if (!styled && code && codeStyles) {
    setStyled(true);
    const st = codeStyles.find((x) => styleId(x) === styleName || x.name === styleName);
    if (st) setCodeForm({ ...codeForm, style: styleId(st), options: {}, texts: {}, inputs: {} });
  }
  // how many one Generate makes (API 1.79 `studio.count`: Sound starts at 4, at most 8); a workflow without one
  // has Create's own 1 to 4. A new count resets it to its default (the React "adjust state on prop change" pattern)
  const countCfg = workflow?.studio?.count;
  const maxCount = countCfg?.max ?? MAX_QUEUE;
  // a workflow that starts at several takes makes variations (Sound: 4 of 8, a grid on the stage); MiniMax's 1 of 4
  // is Create's usual queue of seeds
  const several = (countCfg?.default ?? 1) > 1;
  const [countFor, setCountFor] = useState<number | undefined>(undefined);
  if (countCfg?.default !== countFor) {
    setCountFor(countCfg?.default);
    setCount(countCfg?.default ?? 1);
  }
  const media = workflow ? mediaOf(workflow) : "image";
  const kinds = workflows ? createKinds(workflows) : [];
  // the open tab (plan 38): Voice, Music and Sound are classes of audio
  const kind = kindOf(workflow) ?? "image";
  const video = media === "video";
  // speech (API 1.30, docs/mock/CreateAudio.dc.html): the prompt is spoken, no elements or looks
  const audio = media === "audio";
  // a drop or paste on the stage or the composer goes to the first image input
  const refField = imageInputs(fields)[0];
  // plan 77 W14 (IdeogramAdvanced A1-A3): Ideogram's caption editor takes the inspector's column; Run sends the
  // caption (Enhance off: the caption is the prompt) and the take keeps the typed prompt
  const captionField = fields.find((f) => f.param.type === "text" && f.param.name === "caption");
  // Settings' Colour and the caption's palette are one list (the runner puts Settings' over the caption's)
  const swatchField = fields.find((f) => swatchKey(f.param));
  const capPalette = swatchField ? swatchHexes(swatchField, raws[swatchField.key]) : [];
  const [cap, setCap] = useState<Draft | null>(null);
  const capIds = refField ? refIds(refField, raws[refField.key]) : [];
  const capTake = useTakes(capIds);
  const capRefs = capIds.map((id, i) => {
    const t = capTake(id);
    return {
      label: `image ${i + 1}`,
      size: t?.width && t.height ? `${t.width} × ${t.height}` : "",
    };
  });
  const capCanvas = canvasOf(fields, raws, useAutoRef(fields, raws));
  const capSize = capCanvas ? `${capCanvas.w} × ${capCanvas.h}` : "";
  const intoRefs = (dt: DataTransfer) =>
    !!refField &&
    takeDrop(
      dt,
      refField,
      capacity(refField) - refIds(refField, raws[refField.key]).length,
      change,
      uploads,
    );
  const refs = refCount(fields, raws);
  // a workflow without image inputs whose family has a template with a first frame (text to video → image to
  // video): the composer's First frame tile opens that one with the image picked
  // a workflow with a media source (retake, extend, audio to video) is not text to video: no first frame offer
  const sourced = fields.some((f) => f.param.type === "media");
  const firstFrameIn =
    !refField && workflow && !sourced
      ? workflows?.find(
          (w) =>
            w.source === "template" &&
            w.family === workflow.family &&
            mediaOf(w) === media &&
            imageInputs(fieldsOf(w)).some((f) => positionOf(f.param)),
        )
      : undefined;
  // video and audio references (API 1.22) counted after the images: "1 video · 2 audio"
  const mediaCounts = fields.flatMap((f) => {
    const m = mediaItem(f.param);
    const n = Array.isArray(raws[f.key]) ? (raws[f.key] as unknown[]).length : 0;
    if (!m || !n) return [];
    const audio = !m[1].accepts?.includes("video");
    return [`${n} ${audio ? "audio" : `video${n === 1 ? "" : "s"}`}`];
  });
  // the family's title ("LTX-2.5": the palette's, else its model node's): the top bar's label and the model chip's
  // tooltip lead with it
  const familyName =
    palette?.groups.find((g) => g.family === workflow?.family)?.title ??
    all.find((f) => f.model)?.nodeTitle;
  // the top bar's label: an edit counts its references; a clip its frames, or offers a first frame
  const workflowLabel = !workflow
    ? ""
    : audio
      ? [
          videoTitle(workflow, familyName),
          scriptField && cast.length && `${cast.length} speaker${cast.length === 1 ? "" : "s"}`,
        ]
          .filter(Boolean)
          .join(" · ")
      : !video
        ? editLabel(workflow.title, refs)
        : [
            videoTitle(workflow, familyName),
            refs
              ? [`${refs} ${refUnit(refField)}${refs === 1 ? "" : "s"}`, ...mediaCounts].join(" · ")
              : mediaCounts.length
                ? mediaCounts.join(" · ")
                : fields.some((f) => f.param.type === "span")
                  ? "the rest of the clip is kept as context" // docs/mock/VideoSource.dc.html
                  : firstFrameIn && "add a first frame to animate it",
          ]
            .filter(Boolean)
            .join(" · ");
  // the workflow's model choices: the model chip names them ("Base · int8"), its menu picks a placed variant; a load
  // option beside them (API 1.39 `compute`) is a Quality tile only (docs/mock/LtxFeatures.dc.html: "Distilled · int8")
  const chipModels = all.filter(
    (f) => f.model && f.param.type === "enum" && ["variant", "precision"].includes(f.param.name),
  );
  // the composer holds the quick switches and one-value choices; a quick rows editor is its own inspector section
  const quick =
    layout?.groups.find((g) => g.title === "Quick")?.fields.filter((f) => fields.includes(f)) ?? [];
  // music and sound (docs/mock/CreateMusicSound.dc.html): the lyrics box with its tag chips and Instrumental, the
  // composer's short texts (Avoid), the quick settings as chips with popups, a `studio.groups` group as one chip
  const musical = kind === "music" || kind === "sound";
  const quickAll = (musical && layout?.groups.find((g) => g.title === "Quick")?.fields) || [];
  const lyricsAll = musical
    ? all.find((f) => f.param.type === "text" && !!f.param.tags?.length)
    : undefined;
  const instrumental =
    lyricsAll &&
    all.find(
      (f) =>
        f.param.type === "bool" &&
        f.node === lyricsAll.node &&
        !!lyricsAll.param.when?.includes(f.param.name),
    );
  const instrumentalOn =
    !!instrumental &&
    (raws[instrumental.key] ?? toRaw(instrumental.initial, instrumental.param)) === true;
  // a rule that would refuse Instrumental on (Plan off: "Needs a plan") greys the switch, the rule's text on hover
  const instrumentalWhy =
    instrumental && !instrumentalOn
      ? ruleErrors(workflow, all, { ...raws, [instrumental.key]: true }, fields)
          .find((r) => r.key === instrumental.key)
          ?.text.replace(/^[^:]*: /, "")
      : undefined;
  const shortTexts = musical ? quick.filter((f) => f.param.type === "string") : [];
  const chipGroups = musical
    ? (workflow?.studio?.groups ?? []).flatMap((g) => {
        const fs = g.items.flatMap((p) => quickAll.filter((f) => f.key === p));
        return fs.length ? [{ label: g.label, fields: fs }] : [];
      })
    : [];
  const grouped = new Set(chipGroups.flatMap((g) => g.fields.map((f) => f.key)));
  const valueChips = quickAll.filter(
    (f) =>
      ["int", "float", "enum"].includes(f.param.type) &&
      // plan 81 (AceMusic AM1f): Retake's Keep up to is its own chip (Time | Bars)
      !(workflow?.id === ACE_MUSIC_RETAKE && f.node === "retake") &&
      !f.model &&
      !grouped.has(f.key) &&
      !(f.param.type === "enum" && (f.param.enum?.length ?? 0) < 2),
  );
  // Instrumental greys the vocal settings (2e), and one its `when` hides now
  const offChips = Object.fromEntries(
    valueChips.flatMap((f) =>
      instrumentalOn && (/language/.test(f.param.name) || !fields.includes(f))
        ? [[f.key, "Off while Instrumental is on"]]
        : !fields.includes(f)
          ? [[f.key, "Not used with these settings"]]
          : [],
    ),
  );
  // a node's bypass placed with its rows is the rows tile's "No keyframes", not a switch of its own
  const toggles = quick.filter(
    (f) =>
      f.param.type === "bool" &&
      f !== instrumental &&
      !(
        f.param.name === "bypass" &&
        fields.some((x) => x.node === f.node && x.param.type === "rows")
      ),
  );
  const placed = layout?.groups.flatMap((g) => {
    const fs = g.fields.filter((f) => fields.includes(f));
    if (g.title !== "Quick") return [{ ...g, fields: fs }];
    // a quick model choice is picked from the model chip's menu (docs/mock/TextToVideo.dc.html has no Model tile)
    const rest = fs.filter(
      (f) =>
        f.param.type !== "bool" &&
        f.param.type !== "voice" &&
        f.key !== linesKey &&
        !(f.param.type === "enum" && (f.param.enum?.length ?? 0) < 2) &&
        !(f.model && f.param.type === "enum"),
    );
    const own = rest.filter((f) => ["rows", "image", "media", "span"].includes(f.param.type));
    // an extension's seconds and direction: a section named by its node ("Extend")
    const ext = extensionOf(rest);
    const extFields = ext ? [ext.seconds, ext.direction] : [];
    const left = rest.filter((f) => !own.includes(f) && !extFields.includes(f));
    return [
      ...(left.length ? [{ title: g.title, fields: left }] : []),
      ...own.map((f) => ({ title: f.param.label ?? f.param.name, fields: [f] })),
      ...(ext ? [{ title: ext.seconds.nodeTitle, fields: extFields }] : []),
    ];
  });
  // an audio workflow (docs/mock/CreateAudio.dc.html): the voice heads the Voice section (also a composer tile),
  // the first section (before Delivery, CreateAudioZonos3.dc.html)
  const spokenVoices = fields.filter((f) => f.param.type === "voice");
  // a dialogue (API 1.32): its Cast section lists the speakers, its Voice section each line's style
  const castHead = scriptField && (
    <CastInputs
      cast={cast}
      onVoice={setVoiceFor}
      script={script}
      onScript={(v) => change(scriptField.key, v)}
    />
  );
  const castAt = placed?.find((g) => g.title === "Cast" || g.title === "Voice")?.title;
  // speech's seed is the Inspector's Shape (RedesignCreateDeep CD2, CD4), not a composer tile
  const speechSeed =
    audio && !musical && seedField && fields.includes(seedField) ? seedField : undefined;
  // a speech workflow without a studio block: Inputs (the voice, the cast), Shape (the pause, the seed), Quality
  const speechFallback =
    audio && !musical && !placed && (spokenVoices.length || scriptField)
      ? (() => {
          const used = new Set<string>([
            ...spokenVoices.map((f) => f.key),
            ...(linesKey ? [linesKey] : []),
          ]);
          const shape = fields.filter(
            (f) =>
              f === seedField ||
              (f.param.name === "pause" && (f.param.type === "float" || f.param.type === "int")),
          );
          shape.forEach((f) => used.add(f.key));
          const rest = fields.filter(
            (f) => !used.has(f.key) && f.param.type !== "text" && f.param.type !== "rows",
          );
          const gs: { title: string; fields: Field[]; head?: React.ReactNode; choices?: never }[] =
            [
              {
                title: "Inputs",
                fields: spokenVoices,
                head: (cast.length && castHead) || undefined,
              },
              { title: "Shape", fields: shape },
              { title: "Quality", fields: rest },
            ];
          return gs.filter((g) => g.fields.length || g.head);
        })()
      : null;
  const groups = speechFallback
    ? speechFallback
    : audio && placed && (spokenVoices.length || scriptField)
      ? [
          ...(spokenVoices.length
            ? [
                {
                  title: "Voice",
                  fields: [
                    ...spokenVoices,
                    ...(placed.find((g) => g.title === "Voice")?.fields ?? []),
                  ],
                },
              ]
            : []),
          // Quick's Language and Seed are composer tiles: no Quick section (CreateAudio.dc.html); a tile opened
          // shows its one editor, under its own name
          ...placed.flatMap((g) =>
            g.title === "Voice" && spokenVoices.length
              ? []
              : g.title === "Quick"
                ? g.fields
                    .filter((f) => f.key === openKey)
                    .map((f) => ({ title: f.param.label ?? f.param.name, fields: [f] }))
                : [
                    {
                      ...g,
                      head: g.title === castAt ? castHead : undefined,
                    },
                  ],
          ),
          ...(speechSeed ? [{ title: "Shape", fields: [speechSeed] }] : []),
        ]
      : placed;
  // media inputs (API 1.19): composer tiles, the source on the stage, the family's frame grid for the readouts
  const mediaFields = fields.filter((f) => f.param.type === "media");
  // rows of video or audio takes (API 1.22, MiniMax H3 references): their chips in the composer
  const mediaRowFields = fields.filter((f) => mediaItem(f.param));
  const spanField = fields.find((f) => f.param.type === "span");
  const grid = useFrameGrid(mediaFields.length ? workflow?.family : undefined);
  // the media a span is a range on: the video source, else (API 1.79) the one audio input (a song's Repaint)
  const source = spanSource(fields);
  const sourceSet = !!source && typeof (raws[source.key] ?? "") === "object";
  const sourceId = sourceSet ? (raws[source.key] as { take_id: string }).take_id : undefined;
  const sourceTake = useTakes(sourceId ? [sourceId] : [])(sourceId ?? "");
  const wholeClip =
    spanField && sourceTake?.video ? `whole clip · ${sourceTake.video.frames} frames` : "";
  // a Length on Auto beside a video source follows the clip (MMAudio, board CreateMusicSound 5): "0:05 · video"
  const clipS =
    source && sourceTake?.video
      ? (([a, b]) => b - a)(
          partOf(raws[source.key] as S<"MediaRef">, sourceTake.video.duration_s, source.param),
        )
      : 0;
  const autoTexts = Object.fromEntries(
    clipS > 0
      ? valueChips
          .filter(
            (f) => f.param.auto === true && f.param.name === "seconds" && f.node === source?.node,
          )
          .map((f) => [
            f.key,
            { text: `${chipText(f, String(clipS))} · video`, title: "From the video" },
          ])
      : [],
  );
  // the mentions: what they add for this workflow (the line under the prompt), checked as studio checks them
  const library = useLibrary();
  const looks = useLooks();
  // a chosen look deleted or gone from every live host since is dropped, never sent
  const looksChosen = liveChosen(looksPicked, looks);
  const lookList = useMemo(() => resolvableLooks(looks ?? []), [looks]);
  const loraFamilies = useMemo(() => usable(loras), [loras]);
  // Reuse's looks, once the looks are known (one gone since is left out; the note says so)
  if (reusedLooks && looks) {
    setLooksChosen(chosenFrom(reusedLooks, looks));
    setReusedLooks(null);
  }
  /** The run's looks for `w`: the chosen looks of its tiles, in tile order. */
  const lookIdsOf = (w: S<"Workflow">) =>
    chosenIds(tilesOf(w, looks ?? [], loraFamilies, looksChosen), looksChosen);
  const mentionsOf = (w: S<"Workflow">, inputs: S<"RunInputs">) =>
    library &&
    resolveMentions(
      withInputs(w.nodes, inputs),
      w.node_schemas,
      resolvable(library),
      {},
      lookList,
      looks ? lookIdsOf(w) : [],
      loraFamilies,
    );
  // a script is not a prompt: its own editor, no mentions scanned (contracts/README.md, Dialogue: scripts)
  const textFields = (layout ? fields.filter((f) => layout.text.includes(f)) : fields).filter(
    (f) => f.param.type === "text" && !f.param.script,
  );
  const texts = textFields.map((f) => String(raws[f.key] ?? toRaw(f.initial, f.param)));
  // an empty prompt is never sent: the model would refuse it (SGLang: "prompt must be a non-empty string")
  // (a sound matched to a video needs no words: MMAudio's prompt is optional, frame 5)
  const noPrompt =
    textFields.length > 0 &&
    texts[0].trim() === "" &&
    !(
      kindOf(workflow) === "sound" &&
      fields.some(
        (f) =>
          f.param.type === "media" && f.param.accepts?.includes("video") && isRefRaw(raws[f.key]),
      )
    );
  // plan 81 (AceMusic AM1d, AM1f, AM1e): ACE Music's own holds on Generate (an outside song's Cover needs SheetSage2,
  // the Covers add-on: greyed before Generate where no live host has it, as 8f), each its reason: Description and Lyrics
  // over 4,096 together, a Retake of another model's take or by Bars without a score, a Mac app Cover of an outside song
  const aceMusic = workflow?.family === "ace-music";
  const aceSource = aceMusic ? fields.find((f) => f.param.type === "media") : undefined;
  const aceSourceId =
    aceSource && isRefRaw(raws[aceSource.key])
      ? (raws[aceSource.key] as { take_id: string }).take_id
      : "";
  const aceTake = useTakes(aceSourceId ? [aceSourceId] : [])(aceSourceId);
  const aceBars = workflow?.id === ACE_MUSIC_RETAKE && Number(raws["retake.keep_bars"] ?? 0) > 0;
  const aceWhy = !aceMusic
    ? ""
    : (lyricsAll && fields.includes(lyricsAll)
          ? [...String(raws[lyricsAll.key] ?? "")].length
          : 0) +
          [...(texts[0] ?? "")].length >
        ACE_MUSIC_CAP
      ? "Description + lyrics over 4,096"
      : workflow?.id === ACE_MUSIC_RETAKE && aceTake && !isAceMusic(aceTake)
        ? "ACE Music takes only"
        : aceBars && aceTake && !aceTake.score
          ? "No score"
          : workflow?.id === ACE_MUSIC_COVER
            ? macCoverWhy(aceTake) ||
              (aceTake && !(isAceMusic(aceTake) && aceTake.score) && !coversHere(modelList)
                ? "Covers not downloaded"
                : "")
            : "";
  const handles = [...new Set(texts.flatMap(mentioned))];
  const formInputs = buildInputs(fields, raws).inputs;
  // the graph as the form sets it: what the picker's fit reasons are about
  const current = workflow && { ...workflow, nodes: withInputs(workflow.nodes, formInputs) };
  // an audio workflow's composer has neither tile (contracts/README.md, Voices: speech and the library)
  const tiles = (
    workflow && !audio ? tilesOf(workflow, looks ?? [], loraFamilies, looksChosen) : []
  ).filter((t) => t !== "elements" || textFields.length > 0);
  const lookIds = workflow ? lookIdsOf(workflow) : [];
  const preview =
    workflow && (handles.length || lookIds.length) ? mentionsOf(workflow, formInputs) : null;
  const note =
    preview && workflow
      ? preview.errors.length
        ? preview.errors.join("; ")
        : [
            mentionNote(
              preview,
              resolvable(library ?? []),
              !referenceRows(workflow.nodes, workflow.node_schemas),
            ),
            looksNote(preview, lookList),
          ]
            .filter(Boolean)
            .join("\n") || null
      : null;
  /** Puts an edited caption in its field (and bypasses Enhance) and closes the editor; the overrides, for a run. */
  const keepCap = (raw: string) => {
    const over: Record<string, Raw> = captionField ? { [captionField.key]: raw } : {};
    const k = swatchField && swatchKey(swatchField.param);
    const c = JSON.parse(raw) as Caption;
    if (swatchField && k && !isEdit(c))
      over[swatchField.key] = (c.style_description?.color_palette ?? []).map((h) => ({ [k]: h }));
    if (all.some((f) => f.key === "enhance.bypass")) over["enhance.bypass"] = true;
    Object.entries(over).forEach(([k, v]) => change(k, v));
    setCap(null);
    return over;
  };
  /** The Caption editor covers the Inspector: leaving it (a tab, All settings) keeps a valid caption in its field,
   * not run; an invalid one stays open (false). */
  const leaveCap = () => {
    if (!cap || !captionField) return true;
    const { raw, problems } = draftText(cap);
    if (problems.length) return false;
    keepCap(JSON.stringify(JSON.parse(raw)));
    return true;
  };
  /** Opens a field's inspector control (or the canvas picker) and moves focus to it. */
  const show = (key: string) => {
    if (!leaveCap()) return;
    setAsideView("settings");
    setDrawer(true);
    if (key !== "canvas") setOpenKey(key);
    requestAnimationFrame(() => {
      // a size no aspect chip matches leaves none pressed: then the first one
      const q = (s: string) => document.querySelector<HTMLElement>(s);
      const el =
        key === "canvas"
          ? (q("#canvas-pick:not([hidden]) [aria-pressed=true]") ??
            q("#canvas-pick:not([hidden]) button") ??
            q("section:has(#canvas-pick) .set"))
          : q(`#${idOf(key)}-ed :is(input, .opt)`);
      el?.scrollIntoView({ block: "nearest" });
      el?.focus();
    });
  };

  // voice params (API 1.30): a composer tile each that opens the voice picker; an audio workflow's quick params and
  // its seed are composer tiles too (docs/mock/CreateAudio.dc.html: Voice, Language, Seed)
  const voiceFields = fields.filter((f) => f.param.type === "voice");
  // a run needs a voice (studio's `a voice is required`): Generate waits for one and says so, as the tile does
  const noVoice = voiceFields.some((f) => !isVoice(raws[f.key]));
  // a dialogue's line errors: studio's for this script, else the same check here (check.py expand_script)
  const localLines = useLocalErrors(scriptField ? workflow : undefined, formInputs);
  const lineErrors =
    scriptErrs && scriptErrs.script === script
      ? { ...localLines, ...scriptErrs.lines }
      : localLines;
  // "Fix line 4 first": the first wrong line, counted as the script's spoken lines are
  const badLine = (() => {
    const first = Math.min(...Object.keys(lineErrors).map(Number));
    if (!Number.isFinite(first)) return 0;
    return script
      .split("\n")
      .slice(0, first)
      .filter((l) => l.trim()).length;
  })();
  const familyTitle = (f: string) => palette?.groups.find((g) => g.family === f)?.title ?? f;
  // the model chip of Music and Sound (ModelPopup; 2a, 4a): the kind's models, the default first (MiniMax Music 3 for
  // Music), a model with several versions one row each ("ACE-Step 1.5 · 2B", "· XL"), each with its line
  const modelOf = (w: S<"Workflow">) => modelList?.models.find((m) => m.family === w.family);
  const variantOf = (w: S<"Workflow">) =>
    fieldsOf(w).find((f) => f.model && f.param.name === "variant" && f.param.type === "enum");
  const modelName = (w: S<"Workflow">, v?: string | null) => {
    const m = modelOf(w);
    const base = m?.title ?? (w.family === workflow?.family ? familyName : undefined) ?? w.title;
    const vf = variantOf(w);
    if (!m || !vf || m.variants.length < 2) return base;
    const id = v ?? String((w.id === workflow?.id && raws[vf.key]) || vf.initial);
    return `${base} · ${m.variants.find((x) => x.id === id)?.title ?? pretty(id)}`;
  };
  // plan 81 (AceMusic AM1b, AM1e, AM1f): the default model's line says so; ACE Music Cover and Retake, and YuE2 Cover
  // (not in the Mac app), are rows after their model, a workflow each
  const coverRows = (w: S<"Workflow">): KindModel[] =>
    workflows
      ?.filter(
        (c) =>
          c.family === w.family &&
          (c.id === ACE_MUSIC_COVER ||
            c.id === ACE_MUSIC_RETAKE ||
            (c.id === YUE2_COVER && !desktop())),
      )
      .map((c) => ({
        key: c.id,
        title: c.title,
        checked: c.id === workflow?.id,
        onPick: () => switchTo(c.id),
      })) ?? [];
  const kindModels =
    musical && workflow && workflows
      ? {
          title: workflow.action ? workflow.title : modelName(workflow),
          rows: kindTemplates(workflows, kind).flatMap((w): KindModel[] => {
            const m = modelOf(w);
            const vf = variantOf(w);
            const vs = vf && m && m.variants.length > 1 ? (vf.param.enum ?? []) : [null];
            const held = vf && String((w.id === workflow.id && raws[vf.key]) || vf.initial);
            const here = downloaded(modelList, w.family, w.nodes);
            return vs
              .map((v): KindModel => ({
                key: `${w.id} ${v ?? ""}`,
                title: modelName(w, v),
                sub: [
                  kind === "music" && w.family === FIRST.music
                    ? "Default"
                    : (v ? m?.variants.find((x) => x.id === v) : m?.variants[0])?.help,
                  !here && "Not downloaded",
                ]
                  .filter(Boolean)
                  .join(" · "),
                checked: w.id === workflow.id && (!v || held === v),
                onPick: () => {
                  if (w.id !== workflow.id) switchTo(w.id);
                  if (v && vf) setRaws((r) => ({ ...r, [vf.key]: v }));
                },
              }))
              .concat(coverRows(w));
          }),
        }
      : undefined;
  // what the kind's other models have that this one lacks stays in place, greyed with why (2b: "Not on MiniMax
  // Music 3"): their quick settings (a group by its name) and their composer tiles (Reference)
  const lacks = (() => {
    if (!musical || !workflow || !workflows) return { chips: [], tiles: [] };
    const why = `Not on ${modelName(workflow)}`;
    const label = (f: Field) => f.param.label ?? f.param.name;
    const mine = new Set([
      ...quickAll.map(label),
      ...chipGroups.map((g) => g.label),
      ...fields.filter((f) => f.param.type === "media").map(label),
    ]);
    const chips = new Map<string, string>();
    const tiles = new Map<string, string>();
    for (const o of kindTemplates(workflows, kind)) {
      if (o.family === workflow.family) continue;
      const v = studioView(o, fieldsOf(o));
      const q = v?.groups.find((g) => g.title === "Quick")?.fields ?? [];
      const inGroup = new Map(
        (o.studio?.groups ?? []).flatMap((g) => g.items.map((p) => [p, g.label] as const)),
      );
      for (const f of q) {
        const name = inGroup.get(f.key) ?? label(f);
        if (mine.has(name) || f.model || f.param.type === "seed" || f.param.type === "bool")
          continue;
        if (f.param.type === "media") tiles.set(name, why);
        else if (["int", "float", "enum"].includes(f.param.type)) chips.set(name, why);
      }
    }
    const list = (m: Map<string, string>) => [...m].map(([l, w]) => ({ label: l, why: w }));
    return { chips: list(chips), tiles: list(tiles) };
  })();
  // Match a video (4): Sound's workflow that takes a video (MMAudio's), when this one takes none
  const matchVideo =
    kind === "sound" &&
    !fields.some((f) => f.param.type === "media" && f.param.accepts?.includes("video"))
      ? workflows?.find(
          (w) =>
            kindOf(w) === "sound" &&
            fieldsOf(w).some((f) => f.param.type === "media" && f.param.accepts?.includes("video")),
        )
      : undefined;
  const designSession = useRef<string | null>(null);
  const designWf = audio && workflows ? designWorkflow(workflows, workflow?.family) : undefined;
  // Clone from a clip's Hear it (API 1.31): the template that clones a clip (ZONOS3's voice-over)
  const cloneWf = audio && workflows ? cloneWorkflow(workflows, workflow?.family) : undefined;
  const tries = (w: S<"Workflow">) =>
    workflow && {
      workflow: w,
      label: videoTitle(w, familyTitle(w.family)),
      // the tries of both go to the open session, else one "Voice design" session made once
      session: async () =>
        sessionId ??
        (designSession.current ??= (
          await ok(api.POST("/v1/studio/sessions", { body: { title: "Voice design" } }))
        ).id),
      stay: () => setChosen(workflow.id),
    };
  const voiceCtx: VoiceCtx | undefined = workflow && {
    workflow,
    familyTitle,
    design: designWf && tries(designWf),
    clone: cloneWf && tries(cloneWf),
  };
  const paramCards = musical
    ? // plan 81 (AceMusic AM1): ACE Music's song keeps its Seed in the inspector (its Cover and Retake: a tile)
      seedField && fields.includes(seedField) && !(aceMusic && !quickAll.includes(seedField))
      ? [seedField]
      : []
    : audio
      ? [
          ...quick.filter(
            (f) =>
              !["voice", "bool", "text", "rows", "image", "media", "span"].includes(f.param.type) &&
              !(f.model && f.param.type === "enum"),
          ),
        ].filter((f) => f !== seedField)
      : [];

  async function newSession(title?: string, fromPrompt = true) {
    // Generate's slice of the prompt is not the user's title: the namer may replace it (API 1.43 from_prompt);
    // the Assistant's newSession title is a chosen name, kept
    const s = await ok(
      api.POST("/v1/studio/sessions", {
        body: title ? (fromPrompt ? { title, from_prompt: true } : { title }) : {},
      }),
    );
    setSessions((list) => [s, ...(list ?? [])]);
    open(s.id, true);
    return s.id;
  }

  // set at once (state lags a render), so a second ⌘Enter while a queue is being sent does nothing
  const sending = useRef(false);
  /** Makes the code shot the form holds (POST /v1/studio/code/shots) in the open session, else a new one. */
  async function sendCode() {
    if (!codeStyle || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const sid = sessionId ?? (await newSession(codeForm.prompt.trim().slice(0, 60) || undefined));
      const run = await ok(
        api.POST("/v1/studio/code/shots", { body: shotBody(codeStyle, codeForm, sid) }),
      );
      if (sid === sessionRef.current) put(mergeRuns(runsRef.current, [run as Run]));
      setSelected((run as Run).id);
      setLastRun((run as Run).id);
      setStill(0);
    } catch (err) {
      setError(message(err));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function generate(e: React.FormEvent) {
    e.preventDefault();
    if (
      workflow &&
      !blocked &&
      !notDownloaded &&
      !runOnOffline &&
      !heldBlock &&
      !noRunner &&
      !down &&
      !aceWhy
    )
      await send(workflow, fields);
  }
  /** Queues runs of `w` (Graph view passes the version it just saved) with the form's settings for it. */
  async function send(
    w: S<"Workflow">,
    fields: Field[],
    /** values set in the same click, ahead of the form's state (the caption editor's Run) */
    over: Record<string, Raw> = {},
  ): Promise<{ ids: string[]; error: string }> {
    const queuedIds: string[] = [];
    if (sending.current) return { ids: queuedIds, error: "Generate is already sending" };
    const rs = { ...raws, ...over };
    const built = buildInputs(fields, rs);
    // an unplaced seed still steps from the workflow's own value
    const seed = fieldsOf(w).find((f) => f.param.type === "seed");
    const queued = queueInputs(
      seed && !fields.some((f) => f.key === seed.key) ? [...fields, seed] : fields,
      built.inputs,
      seed ? count : 1,
    );
    // the mention preview (the note under the prompt) is advisory: this tab's element list may be stale, so studio
    // decides and its 422 lands on the fields
    const errs = { ...built.errors, ...queued.errors };
    setErrors(errs);
    if (Object.keys(errs).length) {
      if (view === "graph")
        setError("Some Studio settings are not valid: open Studio to fix them.");
      return {
        ids: queuedIds,
        error: Object.entries(errs)
          .map(([k, v]) => `${k}: ${v}`)
          .join("; "),
      };
    }
    sending.current = true;
    setBusy(true);
    setError("");
    const ids = lookIdsOf(w);
    try {
      // the prompt (the `text` param: a song's style, never its lyrics)
      const prompt =
        fields.find((f) => f.param.type === "text" && f.param.name === "text") ??
        fields.find((f) => f.param.type === "text");
      const title = prompt
        ? String(rs[prompt.key] ?? "")
            .trim()
            .slice(0, 60)
        : "";
      const sid = sessionId ?? (await newSession(title || undefined));
      for (const each of queued.runs) {
        const run = await ok(
          api.POST("/v1/studio/sessions/{session_id}/runs", {
            params: { path: { session_id: sid } },
            body: {
              workflow_id: w.id,
              inputs: each,
              ...(ids.length && { looks: ids }),
              ...(runOn && { host: runOn.host }),
            },
          }),
        );
        if (sid === sessionRef.current) put(mergeRuns(runsRef.current, [run]));
        setSelected(run.id);
        setLastRun(run.id);
        queuedIds.push(run.id);
      }
      // several takes of a workflow with a count are its variations (frame 4); the next Generate starts afresh
      if ((w.studio?.count?.default ?? 1) > 1 && queuedIds.length > 1)
        setVariations({ runs: queuedIds, kept: [] });
      setReuseNote("");
      draftSent(prompt ? rs[prompt.key] : undefined, sid, sideOf(workflow));
      return { ids: queuedIds, error: "" };
    } catch (err) {
      // CD17: a stale pick on an off model (409 `<Title> is off`): Turn on, then this Generate again
      if (offToast.forError(err, () => void reloadWorkflows().then(() => send(w, fields))))
        return { ids: queuedIds, error: message(err) };
      // a dialogue's line errors go on its lines (API 1.32), the rest as before
      const sc =
        scriptField && err instanceof ApiError && err.status === 422
          ? scriptErrors(err.message)
          : null;
      if (sc && Object.keys(sc.lines).length) setScriptErrs({ script, lines: sc.lines });
      const detail = sc ? sc.other.join("; ") : err instanceof Error ? err.message : "";
      // a 422 naming the form's fields (an unknown @handle, the references cap) goes on them
      const on =
        err instanceof ApiError &&
        err.status === 422 &&
        !!detail &&
        fieldErrors(
          detail,
          fields.map((f) => f.key),
        );
      if (on) setErrors(on);
      else if (!sc || detail) setError(sc ? detail : message(err));
      return { ids: queuedIds, error: detail || message(err) };
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    try {
      const r = await okOr(
        api.POST("/v1/studio/runs/{run_id}/cancel", { params: { path: { run_id: id } } }),
        409,
      );
      // only into the open session: Stop may answer after another one was opened
      if (r) {
        if (r.session_id === sessionRef.current) put(mergeRuns(runsRef.current, [r]));
      } else await refetchRun(id); // it had already ended
    } catch (err) {
      setError(message(err));
    }
  }

  // the strip: takes, and the runs without one; a selected run that finished shows its take. A variation not kept
  // stays out of it while its grid is the last Generate's (frame 4: "a click keeps one in the strip")
  const unkept = (t?: Take) =>
    !!t?.run_id && !!variations?.runs.includes(t.run_id) && !variations.kept.includes(t.id);
  const items = runs
    ? stripItems(runs, takes).filter(
        (i) =>
          !chained.has(i.take?.run_id ?? i.run?.id ?? "") &&
          !unkept(i.take) &&
          !(!i.take && variations?.runs.includes(i.run.id) && i.run.status === "succeeded"),
      )
    : [];
  // the grid of variations is on the stage while one of them is picked (its run, or a take of it)
  const gridRuns =
    variations && variations.runs.length > 1
      ? (runs ?? []).filter((r) => variations.runs.includes(r.id))
      : [];
  // a tile of the open kind (owner, 2026-12-08: a kind switch shows its own last take, never the kind left's); before
  // the workflows are read every tile fits
  const ofKind = (i: { take?: Take; run?: Run }) =>
    !workflow ||
    (i.take
      ? kindFits(i.take, kind)
      : kindOf(allWorkflows?.find((w) => w.id === i.run?.workflow_id)) === kind);
  // nothing picked yet (a reload): the grid while it is the session's newest Generate (of the open kind)
  const sel =
    selected ??
    (runs?.[0] && variations?.runs.includes(runs[0].id) && ofKind({ run: runs[0] })
      ? runs[0].id
      : null);
  const inGrid =
    gridRuns.length > 0 &&
    (gridRuns.some((r) => r.id === sel) ||
      takes.some((t) => t.id === sel && !!t.run_id && variations!.runs.includes(t.run_id)));
  const picked =
    items.find((i) => (i.take ?? i.run).id === selected) ??
    items.find((i) => i.take?.run_id === selected) ??
    items.find(ofKind);
  /** A tile is going: when it is the picked one, the next tile is picked (else the one before). */
  const pickNext = (id: string) => {
    if ((picked?.take ?? picked?.run)?.id !== id) return;
    const i = items.findIndex((it) => (it.take ?? it.run).id === id);
    const next = items[i + 1] ?? items[i - 1];
    setSelected(next ? (next.take ?? next.run).id : null);
  };
  const dropRun = (id: string) => {
    pickNext(id);
    put(runsRef.current.filter((r) => r.id !== id));
  };
  /** ✕, Clear and a text answer's Delete (API 1.43 DELETE /runs/{id}; plan 21 25.3). */
  const removeRuns = (ids: string[]) => deleteRuns(ids, dropRun).catch((e) => setError(message(e)));
  /** A host as Run on names it ("Mac"). */
  const hostLabel = (h: string) => machineList.find((x) => x.host === h)?.label ?? h;
  /** Retry a failed run (docs/mock/ErrorStates.dc.html c2): a new run with the same request and seed (Run on as
   * the chip is now), whose tile takes the failed one's place; the failed run is deleted. */
  // the failed runs a Retry is on its way for: a second click (card, menu) makes no second run
  const retrying = useRef(new Set<string>());
  async function retryRun(r: Run) {
    if (retrying.current.has(r.id)) return;
    retrying.current.add(r.id);
    // a code shot that failed while it rendered goes back in line as the same run (POST …/code retry)
    if (r.code) {
      try {
        const n = await ok(
          api.POST("/v1/studio/runs/{run_id}/code", {
            params: { path: { run_id: r.id } },
            body: { action: "retry" },
          }),
        );
        if (r.session_id === sessionRef.current)
          put(runsRef.current.map((x) => (x.id === n.id ? n : x)));
        setSelected(n.id);
      } catch (err) {
        setError(message(err));
      } finally {
        retrying.current.delete(r.id);
      }
      return;
    }
    const w = allWorkflows?.find((x) => x.id === r.workflow_id);
    const key = seedKeyOf(w);
    const seed = r.resolved?.seed;
    // Run on as the chip is now, when that machine has a runner of this run's env (the chip may be another workflow's)
    const pin = runOn && hosts?.some((h) => h.host === runOn.host && h.env === w?.env);
    try {
      const n = await ok(
        api.POST("/v1/studio/sessions/{session_id}/runs", {
          params: { path: { session_id: r.session_id } },
          body: {
            workflow_id: r.workflow_id,
            inputs: { ...r.inputs, ...(key && seed != null && { [key]: seed }) },
            ...(r.looks?.length && { looks: r.looks }),
            ...(pin && { host: runOn.host }),
          },
        }),
      );
      // in the failed one's place (once: the session's events may have brought it already)
      if (r.session_id === sessionRef.current) {
        const list = runsRef.current.filter((x) => x.id !== n.id);
        put(
          list.some((x) => x.id === r.id)
            ? list.map((x) => (x.id === r.id ? n : x))
            : mergeRuns(list, [n]),
        );
      }
      setSelected(n.id);
      setLastRun(n.id);
      // a list read meanwhile may bring the failed run back: it goes as its delete lands
      await deleteRuns([r.id], () => put(runsRef.current.filter((x) => x.id !== r.id)));
    } catch (err) {
      // CD17: its model is off (409 `<Title> is off`): Turn on, then this Retry again
      if (!offToast.forError(err, () => void reloadWorkflows().then(() => retryRun(r))))
        setError(message(err));
    } finally {
      retrying.current.delete(r.id);
    }
  }
  /** A failed run's right-click menu (ErrorStates c2): Retry, Show details, Copy error, then Delete. */
  const failMenuOf = (r: Run, title: string): TakeMenu => ({
    title,
    items: [
      { id: "run.retry", label: "Retry", icon: RefreshCw, onPick: () => void retryRun(r) },
      {
        id: "run.show_details",
        label: "Show details",
        icon: Eye,
        onPick: () => {
          setSelected(r.id);
          setSourceView(false);
          showDetails(r.id);
        },
      },
      {
        id: "run.copy_error",
        label: "Copy error",
        icon: Copy,
        onPick: () => void navigator.clipboard?.writeText(failDetails(r)),
      },
      "-",
      {
        id: "run.delete",
        label: "Delete",
        icon: Trash2,
        danger: true,
        onPick: () => void removeRuns([r.id]),
      },
    ],
  });
  const failMenu = (e: React.MouseEvent, r: Run, title: string) =>
    openMenu(e, failMenuOf(r, title));
  // the studio is back (lib/health.ts, ErrorStates a2): read again what the page shows
  const reload = useRef<() => void>(() => undefined);
  useEffect(() => {
    reload.current = () => {
      if (!sessions || !workflows) return load();
      if (error === OUTAGE_TEXT) setError("");
      const id = sessionRef.current;
      if (id) {
        void loadRuns(id);
        void loadTakes(id);
      }
    };
  });
  useEffect(() => {
    const off = onBack(() => reload.current());
    return () => off();
  }, []);
  /** A take's Delete: the Gallery's call; its run keeps no output for it, so no run tile takes its place. */
  async function removeTake(t: Take) {
    try {
      await okOr(
        api.DELETE("/v1/studio/takes/{take_id}", { params: { path: { take_id: t.id } } }),
        404,
      );
      pickNext(t.id);
      setTakes((l) => l.filter((x) => x.id !== t.id));
      put(
        runsRef.current.map((r) =>
          r.outputs.some((o) => o.take_id === t.id)
            ? { ...r, outputs: r.outputs.filter((o) => o.take_id !== t.id) }
            : r,
        ),
      );
    } catch (e) {
      setError(message(e));
    }
  }
  const failed = failedCount(runs ?? []);
  // in the grid, the variation picked (its run, or its take) is the shown take: the strip's actions and menus act on it
  const gridTake = inGrid
    ? takes.find(
        (t) =>
          (t.id === sel || t.run_id === sel) && !!t.run_id && variations!.runs.includes(t.run_id),
      )
    : undefined;
  const shownTake = gridTake ?? (inGrid ? undefined : picked?.take);
  // plan 65 (SV2): an SVG take's full view is its Preview · Code · Original
  const openFull = () =>
    shownTake && isSvg(shownTake)
      ? openTakeDialog({ svg: shownTake.id, title: shownTake.title })
      : setFull(true);
  useFullScreenKey(!!shownTake && !full, openFull);
  const offers = useUses(shownTake?.id);
  const takeFamily =
    allWorkflows?.find((w) => w.id === shownTake?.made_with?.workflow_id)?.family ??
    workflow?.family;
  // a video take's Extend beside Add to timeline (docs/mock/TextToVideo.dc.html): its family's, else the first
  const extendOffer =
    shownTake?.kind === "video"
      ? (offers ?? [])
          .filter((o) => o.action === "Extend")
          .sort((a, b) => +(b.family === takeFamily) - +(a.family === takeFamily))[0]
      : undefined;
  const shown = inGrid
    ? gridRuns.find((r) => r.id === (gridTake?.run_id ?? sel))
    : (picked?.run ?? runs?.find((r) => r.id === shownTake?.run_id));
  // a queued run's place in line is read on each fetch (Run.position, ErrorStates e): read it again every 5 s
  const queuedId = shown?.status === "queued" ? shown.id : null;
  useEffect(() => {
    if (!queuedId) return;
    // while the banner shows, the studio's checks say when it is back (no read every 5 s into nothing)
    const t = setInterval(() => !isDown() && void refetchRun(queuedId), 5000);
    return () => clearInterval(t);
  }, [queuedId, refetchRun]);
  // music and sound takes (docs/mock/CreateMusicSound.dc.html): the strip's Repaint, Cover or Vary, Extend from the
  // take's offers (by `action`), greyed with why where none is offered; a sound from a video beside the video made
  // with it (5b: one run, two takes)
  const classOf = (t?: Take) => {
    const c = t && soundOf(t);
    return c === "music" || c === "sound" ? c : null;
  };
  const shownClass = classOf(shownTake);
  const stripActions = shownClass ? soundActions(shownClass) : [];
  const actOffers = actionOffers(offers ?? [], stripActions, takeFamily, !!shownTake?.score);
  const takeWorkflow = (t: Take) => allWorkflows?.find((w) => w.id === t.made_with?.workflow_id);
  const takeModel = (t: Take) => {
    const w = takeWorkflow(t);
    return w
      ? modelName(w, t.made_with?.model?.variant)
      : (t.made_with?.workflow_title ?? "this model");
  };
  /** The other take of the same run (5b): a video's sound, or a sound's video with it. */
  const siblingOf = (t: Take) =>
    t.run_id
      ? takes.find((x) => x.run_id === t.run_id && x.id !== t.id && x.kind !== t.kind)
      : undefined;
  /** Cover, Extend, Vary from a popup (3b, 3c): a run of the offer's workflow, beside the take in the strip. */
  async function queueRun(w: S<"Workflow">, inputs: S<"RunInputs">) {
    const sid = sessionId ?? (await newSession());
    const run = await ok(
      api.POST("/v1/studio/sessions/{session_id}/runs", {
        params: { path: { session_id: sid } },
        body: { workflow_id: w.id, inputs, ...(runOn && { host: runOn.host }) },
      }),
    );
    if (sid === sessionRef.current) put(mergeRuns(runsRef.current, [run]));
    setSelected(run.id);
    setLastRun(run.id);
    setSourceView(false);
  }
  const estimateFor = (wid: string) => {
    const t = runs ? lastDuration(runs, wid) : null;
    return t != null ? `≈ ${t >= 60 ? clock(t) : `${Math.round(t)} s`}` : null;
  };
  /** Repaint (3a): its workflow with the take and the whole song as the range; the range is picked on the stage. */
  const startRepaint = (o: S<"TakeOffer">) => {
    backTo.current = workflow?.id ?? null;
    applyOffer(o);
  };
  /** Save with the video (5c, API 1.79): the new video take of the video the sound was made from. */
  const [muxing, setMuxing] = useState<string | null>(null);
  async function saveWithVideo(t: Take, videoId: string) {
    setMuxing(t.id);
    try {
      const id = await muxTake(t.id, videoId);
      const n = await ok(
        api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } }),
      );
      setTakes((l) => (l.some((x) => x.id === n.id) ? l : [n, ...l]));
      setSelected(n.id);
    } catch (e) {
      setError(message(e));
    } finally {
      setMuxing(null);
    }
  }
  const downloadItem = (t: Take): Item => {
    const base = { id: "take.download", yours: true, label: "Download", icon: Download };
    // an audio take: MP3 or WAV each time (API 1.131)
    if (t.kind === "audio") return audioDownloadItem(base, t.id, setError);
    return svgDownload(t, {
      ...base, // a file saved to your machine (plan 18 decision 6)
      onPick: () => {
        const a = document.createElement("a");
        a.href = safeUrl(t.url) ?? "";
        a.download = t.title || t.id;
        a.click();
      },
    });
  };
  /** The right-click menu of a music or sound take, a variation, and a video made with its sound (3d, 4b, 5c, 5d):
   * Play, Use in › (Timeline and the offers that are not the strip's), Repaint…, Cover… or Vary…, Extend…, Save
   * with the video or Sound only, Download, Delete. */
  /** Reuse settings (as the Gallery's): the take's settings, lyrics included, fill the form; it shows on the stage. */
  const reuseItem = (t: Take): Item | false =>
    !!t.made_with && {
      id: "take.reuse_settings",
      label: "Reuse settings",
      icon: RotateCcw,
      onPick: () => {
        setSelected(t.id);
        setSourceView(false);
        setReuseReq((r) => ({ id: t.id, n: (r?.n ?? 0) + 1 }));
      },
    };
  function soundMenuOf(t: Take, title: string): TakeMenu {
    const cls = classOf(t);
    // a video made with a sound (its run's other take, or Save with the video's audio parent): Sound only opens it
    const sib = soundTakeOf(t, takes);
    const video = cls === "sound" ? videoOf(t, takeWorkflow(t)) : undefined;
    const del: Item = {
      id: "take.delete",
      label: "Delete",
      icon: Trash2,
      danger: true,
      onPick: () => setDeleting({ take: t }),
    };
    const build = (uses: S<"TakeOffer">[] | null): Item[] => {
      // a sound matched to a video (5c) lists only the edits it is offered; the others grey with why (3d, 4b)
      const acts = (cls ? soundActions(cls) : []).filter(
        (a) => !video || !!uses?.some((o) => o.action === a),
      );
      const by = actionOffers(uses ?? [], acts, takeWorkflow(t)?.family, !!t.score);
      const g = takeGroups(t, { onError: setError }); // plan 56; plan 59 phase 4: a code take's rows
      // the shared group order (Menus 1.2)
      return menuGroups({
        open: [
          {
            id: "take.play",
            label: "Play",
            icon: Play,
            keys: "Space",
            onPick: () => {
              setSelected(t.id);
              setSourceView(false);
              setAutoplay(t.id);
            },
          },
          t.kind === "video" && {
            id: "take.full_screen",
            label: "Full screen",
            icon: Maximize,
            keys: "F",
            onPick: () => (setSelected(t.id), setFull(true)),
          },
          t.kind === "video" &&
            pictures.length > 1 && {
              id: "take.compare",
              label: "Compare",
              icon: Columns2,
              onPick: () => (setSelected(t.id), setComparing(true)),
            },
        ],
        run: [...g.run, reuseItem(t)],
        take: [
          ...g.take,
          ...acts.map((a): Item => {
            const o = by[a];
            return o
              ? {
                  id: `take.${a.toLowerCase()}`,
                  label: `${a}…`,
                  onPick: () => {
                    if (a === "Repaint") return startRepaint(o);
                    // plan 69 8f: the form (plan 81: ACE Music Cover's in the Mac app)
                    if (o.workflow_id === YUE2_COVER || o.workflow_id === ACE_MUSIC_COVER)
                      return openCover(t.id, o.workflow_id);
                    setSelected(t.id);
                    // the popup over its strip button, once the take is the shown one and its offers are read (a
                    // strip tile's take is not shown yet: its button comes with them; given up after about 2 s)
                    const open = (n: number) => {
                      const el = document.getElementById(`offer-${a.toLowerCase()}`);
                      if (el?.showPopover) el.showPopover();
                      else if (n > 0) requestAnimationFrame(() => open(n - 1));
                    };
                    requestAnimationFrame(() => open(120));
                  },
                }
              : {
                  id: `take.${a.toLowerCase()}`,
                  label: `${a}…`,
                  off: uses === null ? "Reading what it fits" : `Not on ${takeModel(t)}`,
                };
          }),
          // plan 81 (ContextMenus 36): an ACE Music take's Retake… and Edit score…, in Create only
          isAceMusic(t) &&
            !!workflows?.some((w) => w.id === ACE_MUSIC_RETAKE) && {
              id: "take.retake",
              label: "Retake…",
              icon: RotateCcw,
              onPick: () => openCover(t.id, ACE_MUSIC_RETAKE),
            },
          scoreItem(t, true), // plan 69 phase 5: after Extend…
          cls === "sound" &&
            !!video && {
              id: "take.save_with_video",
              label: muxing === t.id ? "Saving with the video…" : "Save with the video",
              icon: Film,
              off: muxing === t.id ? "Saving" : undefined,
              onPick: () => void saveWithVideo(t, video),
            },
          t.kind === "video" &&
            !!sib && {
              id: "take.sound_only",
              label: "Sound only",
              icon: AudioLines,
              onPick: () => (setSelected(sib.id), setSourceView(false)),
            },
        ],
        links: [
          {
            id: "take.use_in",
            label: "Use in",
            icon: ArrowRight,
            items: [
              {
                id: "take.use_in.timeline",
                label: "Timeline",
                onPick: () =>
                  void addToTimeline([t.id], t.kind === "audio")
                    .then((r) => setAdded({ ...r, n: 1 }))
                    .catch((err) => setError(message(err))),
              },
              ...(uses === null
                ? [{ label: "", loading: true }]
                : uses
                    .filter((o) => !o.action || !acts.includes(o.action))
                    .map((o) => ({
                      id: `take.use_in.${o.workflow_id}.${o.param}`,
                      label: offerLabel(o),
                      onPick: () => applyOffer(o),
                    }))),
            ],
          },
        ],
        organise: [downloadItem(t)],
        end: [del],
      });
    };
    return {
      title,
      items: build(null),
      load: () =>
        ok(api.GET("/v1/studio/takes/{take_id}/uses", { params: { path: { take_id: t.id } } }))
          .then((r) => build(r.uses))
          .catch(() => build([])),
    };
  }
  /** A take of music or sound, or a video with a sound sibling: the sound menu; the others keep theirs. */
  const soundy = (t?: Take) => !!t && (!!classOf(t) || !!classOf(soundTakeOf(t, takes)));
  // the session's pictures Compare offers: image and video takes, newest first
  const pictures = takes.filter((t) => t.kind === "image" || t.kind === "video");
  // Add to timeline from a menu: its note under the strip
  const [added, setAdded] = useState<{ id: string; name: string; n: number } | null>(null);
  /** A take's right-click menu (ContextMenus frame 5): on the stage, its buttons and the row under it; on a strip
   * tile (`tile`), Show first and the take's actions for that tile's take. A text answer's tile: Show, Delete. */
  function takeMenuOf(it: { take?: Take; run?: Run }, title: string, tile: boolean): TakeMenu {
    const t = it.take;
    if (t && soundy(t))
      return soundMenuOf(
        t,
        [
          t.made_with?.seed != null ? `Seed ${t.made_with.seed}` : t.title,
          (t.audio ?? t.video) && clock((t.audio ?? t.video)!.duration_s),
        ]
          .filter(Boolean)
          .join(" · "),
      );
    const id = (t ?? it.run)!.id;
    const del: Item = {
      id: "take.delete",
      label: "Delete",
      icon: Trash2,
      danger: true,
      onPick: () => setDeleting(t ? { take: t } : { run: it.run! }),
    };
    const stage = !tile && t?.id === shownTake?.id;
    const g = t ? takeGroups(t, { onError: setError }) : { run: [], take: [] }; // plan 56, plan 59 phase 4
    const add = (to: string) =>
      t &&
      void addToTimeline([t.id], t.kind === "audio", to)
        .then((r) => setAdded({ ...r, n: 1 }))
        .catch((err) => setError(message(err)));
    // the shared group order (Menus 1.2)
    const items = (uses: S<"TakeOffer">[] | null, seqs: Seq[] | null): Item[] =>
      menuGroups({
        open: [
          tile && {
            id: "take.show",
            label: "Show",
            icon: Eye,
            onPick: () => (setSelected(id), setSourceView(false)),
          },
          t && {
            id: "take.full_screen",
            label: "Full screen",
            icon: Maximize,
            keys: "F",
            // plan 65 (SV2): an SVG take opens its view (Preview · Code · Original)
            onPick: () =>
              isSvg(t)
                ? openTakeDialog({ svg: t.id, title: t.title })
                : (setSelected(t.id), setFull(true)),
          },
          stage &&
            pictures.length > 1 &&
            pictures.includes(t!) && {
              id: "take.compare",
              label: "Compare",
              icon: Columns2,
              onPick: () => setComparing((c) => !c),
            },
        ],
        run: [
          ...g.run,
          t && reuseItem(t),
          stage &&
            extendOffer && {
              id: "take.extend",
              label: "Extend",
              icon: StepForward,
              onPick: () => applyOffer(extendOffer),
            },
        ],
        take: [
          ...g.take,
          // plan 65 (SV3): an image's To SVG… (its offer, as the Gallery's), into the form
          ...(t ? splitOffers(t, uses ?? []).edits : []).map((o) => ({
            id: `take.offer.${o.workflow_id}.${o.param}`,
            label: `${o.action}…`,
            icon: Wand2,
            onPick: () => applyOffer(o),
          })),
          stage &&
            shownWorkflow &&
            (t?.made_with || shown) && {
              id: "take.explain_run",
              label: "Explain run",
              icon: MessageCircleQuestion,
              onPick: () => setExplaining(true),
            },
        ],
        links: t
          ? [
              // Menus 1.3: always a submenu (skeleton rows while read, greyed Nothing fits)
              {
                id: "take.use_in",
                label: "Use in",
                icon: ArrowRight,
                items:
                  uses === null
                    ? [
                        { label: "", loading: true },
                        { label: "", loading: true },
                      ]
                    : splitOffers(t, uses).rest.length
                      ? splitOffers(t, uses).rest.map((o) => ({
                          id: `take.use_in.${o.workflow_id}.${o.param}`,
                          label: offerLabel(o),
                          onPick: () => applyOffer(o),
                        }))
                      : [
                          {
                            id: "take.use_in.none",
                            label: "Nothing fits",
                            off: "No workflow takes it",
                          },
                        ],
              },
              addToTimelineItem(seqs, add),
            ]
          : [],
        organise: [
          t &&
            t.kind !== "audio" && {
              id: "take.star",
              label: t.starred ? "Starred" : "Star",
              icon: Star,
              checked: t.starred,
              onPick: () => void star(t),
            },
          // plan 65 (SV3): an SVG take's Download › SVG · PNG
          t && isSvg(t) && downloadItem(t),
        ],
        end: [del],
      });
    const known = t ? (stage ? offers : null) : [];
    return {
      title,
      items: items(known, null),
      load: !t
        ? undefined
        : () =>
            Promise.all([
              known
                ? Promise.resolve(known)
                : ok(
                    api.GET("/v1/studio/takes/{take_id}/uses", {
                      params: { path: { take_id: t.id } },
                    }),
                  )
                    .then((r) => r.uses)
                    .catch(() => []),
              sequencesForMenu().catch(() => []),
            ]).then(([u, q]) => items(u, q)),
    };
  }
  /** The take panel's ⋯ (the take's menu without what the panel shows) or its Use in › (that submenu alone), as the
   * Gallery's (RedesignCreate S9). */
  function panelMenu(e: React.MouseEvent, t: Take, which: "more" | "use") {
    const m = takeMenuOf({ take: t }, t.title, false);
    const shape = (items: Item[]): Item[] => {
      const use = items.find((x): x is MenuItem => !!x && x !== "-" && x.id === "take.use_in");
      if (which === "use") return use?.items ?? [];
      const out = items.filter((x) => !(x && x !== "-" && PANEL.includes(x.id ?? "")));
      return out.filter((x, i) => x !== "-" || (i > 0 && i < out.length - 1 && out[i - 1] !== "-"));
    };
    const h = openMenu(e, { title: m.title, items: shape(m.items) });
    if (h) void m.load?.().then((items) => h.update({ title: m.title, items: shape(items) }));
  }
  /** Opens a take's menu (as takeMenuOf builds it), then its offers once read. */
  function takeMenu(
    e: React.MouseEvent,
    it: { take?: Take; run?: Run },
    title: string,
    tile: boolean,
  ) {
    const m = takeMenuOf(it, title, tile);
    const h = openMenu(e, { title: m.title, items: m.items });
    if (h) void m.load?.().then((items) => h.update({ title: m.title, items }));
  }
  // no run and no take yet: the title and the composer under it with the open look group's looks
  // (docs/mock/Direct.dc.html); the first run brings the Stage
  const empty = !runs?.length && !takes.length;
  // a song (instrumental too: its style box shrinks) or lyrics showing: in a short window the composer gives way to the
  // stage (alpha.12 row 43, alpha.14 row 9)
  const giveWay = !empty && (kind === "music" || (!!lyricsAll && fields.includes(lyricsAll)));
  const lookTiles = tiles.flatMap((t) => tileGroup(t) ?? []);
  // the tile opened last, else the first look tile
  const openGroup =
    inlineGroup && lookTiles.includes(inlineGroup) ? inlineGroup : (lookTiles[0] ?? null);
  // ponytail: by kind (LTX's upscaler doubles the stage-1 latent); a schema hint would make it generic.
  // Bypassed (the Recipe's one-stage) the clip itself is stage 1's size
  const stage1 =
    video && upscale ? { by: 2, clip: (raws[`${upscale}.bypass`] ?? false) === true } : undefined;
  const settingErrors = fields.some((f) => f.param.type !== "text" && errors[f.key]);
  // the Inspector shows while the drawer is open (a setting's error opens it too), the empty screen too; else the
  // stage and composer take the page width (owner, 2026-11-26). Elements open from Insert element, as elsewhere
  const inspector = drawer || settingErrors;
  /** A script speaker's menu (RedesignCreateDeep CD4): Pick voice…, Edit element, Remove lines (its every line). */
  const speakerMenu = (sp: Speaker): { title: string; items: Item[] } => ({
    title: `@${sp.handle}${sp.el ? ` · ${sp.el.name}` : ""}`,
    items: [
      {
        id: "speaker.pick_voice",
        label: "Pick voice…",
        icon: Mic,
        off: sp.el ? undefined : "No element with this handle",
        onPick: () => sp.el && setVoiceFor(sp.el),
      },
      {
        id: "speaker.edit",
        label: "Edit element",
        icon: Pencil,
        off: !sp.el
          ? "No element with this handle"
          : sp.el.source === "starter"
            ? "A starter element is read-only"
            : undefined,
        onPick: () => sp.el && setEditEl(sp.el),
      },
      "-",
      {
        id: "speaker.remove_lines",
        label: "Remove lines",
        icon: Trash2,
        danger: true,
        onPick: () => scriptField && change(scriptField.key, withoutSpeaker(script, sp.handle)),
      },
    ],
  });
  const insert = (h: string) =>
    scriptField
      ? // a new line for the element at the script's end (the board's @ chip by the model chip)
        change(scriptField.key, `${script.trimEnd()}${script.trim() ? "\n" : ""}@${h}: `)
      : textFields[0] &&
        insertAtCaret(idOf(textFields[0].key), texts[0], h, (v) => change(textFields[0].key, v));
  // the reference control and the prompt's @mentions: first in the tiles row (RedesignCreate S1, S2)
  // a video or audio workflow's composer tiles are cards, label over value (docs/mock/TextToVideo.dc.html), the empty
  // screen too: every option one same-size cell of the composer row (owner, 2026-12-08: "same size if possible")
  const card = video || audio;
  // what opens the first tile's picker (the + chip)
  const firstPicker = useRef<(() => void) | null>(null);
  // Match a video opened the video workflow: its picker opens (the tile's opener is set by then)
  useEffect(() => {
    if (!pickOnOpen.current || !workflow) return;
    pickOnOpen.current = false;
    firstPicker.current?.();
  }, [workflow]);
  // its + and @ chips (docs/mock/TextToVideo.dc.html, VideoSource.dc.html); a workflow with its own add controls
  // (reference rows, image params, video or audio rows: docs/mock/CreateMediaRefs.dc.html) has none
  const plusAt =
    video &&
    !mediaRowFields.length &&
    !imageInputs(fields).some((f) => f.param.type === "image" || !positionOf(f.param));
  const refsAndMentions = (
    <>
      {refField ? (
        <RefChips
          fields={fields}
          raws={raws}
          errors={errors}
          onChange={change}
          uploads={uploads}
          extra={<MentionChips texts={texts} />}
          card={card}
          frames={video}
          openerRef={mediaFields.length ? undefined : firstPicker}
        />
      ) : (
        <>
          {firstFrameIn && (
            <FirstFrameTile
              onPick={(id) => void applyUse(id, firstFrameIn.id)}
              card={card}
              openerRef={mediaFields.length ? undefined : firstPicker}
            />
          )}
          <MentionChips texts={texts} />
        </>
      )}
    </>
  );
  // a code shot being written: its latest stills (the strip, one on the stage) and, with Stills first, its wait
  const shownStills =
    shown?.code && isActive(shown.status) && shown.code.stills?.length ? shown.code.stills : null;
  const codeWaiting = !!shown?.code && isActive(shown.status) && shown.code.step === "wait";
  const settingsButton = (
    <button
      type="button"
      className="chip bevel grid w-9 place-items-center rounded-field bg-s4 px-0 aria-expanded:bg-s5 aria-expanded:shadow-[inset_0_0_0_1px_var(--a2)]"
      aria-label="All settings"
      title="All settings"
      aria-expanded={inspector}
      aria-controls="create-settings"
      onClick={() => setDrawer(!inspector)}
    >
      <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden />
    </button>
  );
  const shownWorkflow =
    allWorkflows?.find((w) => w.id === (shown?.workflow_id ?? shownTake?.made_with?.workflow_id)) ??
    workflow;
  // the shown take's sample rate is the model's only while that take is this family's (another model's take stays
  // on the stage after a switch: Qwen3-TTS speaks 24 kHz, ZONOS3 44.1 kHz)
  const rateTake =
    shownTake?.kind === "audio" &&
    shownWorkflow?.family === workflow?.family &&
    // music and sound: a take of the open kind only (a song's facts never under Sound)
    (!musical || soundOf(shownTake) === kind)
      ? shownTake
      : undefined;
  const anyActive = !!runs?.some((r) => isActive(r.status));
  const bypass = choiceBypass(groups, fields, raws);
  // the estimate follows Run on: the plan there and the last run on that host (under Auto, the host the plan picks)
  const plan = usePlan(
    workflow && !code && !blocked && !runOnOffline
      ? {
          workflow_id: workflow.id,
          inputs: formInputs,
          ...(lookIds.length && { looks: lookIds }),
          ...(runOn && { host: runOn.host }),
        }
      : null,
    liveHosts,
  );
  const took =
    workflow && runs
      ? lastDuration(runs, workflow.id, bypass, runOn?.host ?? plan.host ?? undefined)
      : null;
  // docs/mock/ErrorStates.dc.html: the studio down (a1), no runner for the workflow's env (b1: the hosts now, else
  // the plan's reason), its model only on a drive not connected (f)
  const down = useHealth().down;
  const noRunner =
    runOnOffline || code ? null : (runnerWhy(hosts, workflow?.env, runOn) ?? planWhy(plan.reason));
  const drive = notDownloaded ? unpluggedDrive(modelList, workflow?.family) : null;
  // a song's time is per 30 s of it (2b: "≈ 2:30 per 30 s · 26.6 GB"), from this workflow's last take; music and
  // sound show the planned peak to one decimal, as the drawer's Memory
  const perSong = (() => {
    if (kind !== "music") return null;
    const t = takes.find(
      (x) =>
        x.made_with?.workflow_id === workflow?.id && x.made_with?.render_s && x.audio?.duration_s,
    );
    return t ? (t.made_with!.render_s! / t.audio!.duration_s) * 30 : null;
  })();
  const estimated = musical
    ? [
        perSong != null
          ? `≈ ${clock(perSong)} per 30 s`
          : took != null && `≈ ${took >= 60 ? clock(took) : `${Math.round(took)} s`}`,
        plan.gb != null && `${+plan.gb.toFixed(1)} GB`,
      ]
        .filter(Boolean)
        .join(" · ") || null
    : estimateText(took != null ? clock(took) : null, plan.gb, Object.values(bypass).some(Boolean));
  // ErrorStates e: the machine it would go to is busy with runs of this session ahead: "≈ 2:40 · after 2"
  const lineHost = runOn?.host ?? plan.host;
  const ahead = machineList.find((m) => m.host === lineHost)?.busy
    ? (runs ?? []).filter((r) => isActive(r.status) && r.host === lineHost).length
    : 0;
  const estimate = estimated && ahead ? `${estimated} · after ${ahead}` : estimated;
  const pinned = pinnedNote(runs?.find((r) => r.id === lastRun));
  // with several hosts of the env: the host an active run is lined up on, else the shown run's (contracts "Several hosts")
  const host = hostMemory(
    hosts,
    workflow?.env,
    runOn?.host ?? (runs?.find((r) => isActive(r.status) && r.host) ?? shown)?.host,
  );
  const session = sessions?.find((s) => s.id === sessionId);

  // why Generate is greyed, in its slot (RedesignCreate S3; ErrorStates a1, b1, f): the first that holds
  const why = notDownloaded
    ? drive
      ? `On ${drive} · not connected`
      : "Not downloaded"
    : blocked
      ? `${blocked} problem${blocked === 1 ? "" : "s"}`
      : noVoice
        ? "Pick a voice"
        : aceWhy
          ? aceWhy
          : badLine > 0
            ? `Fix line ${badLine} first`
            : rules.length > 0
              ? `Fix ${rules.length} problem${rules.length === 1 ? "" : "s"}`
              : heldBlock && !runOnOffline
                ? heldBlock
                : down
                  ? "Studio isn’t answering"
                  : noRunner
                    ? noRunner.key
                    : runOnOffline
                      ? `${runOn.label} is offline`
                      : noPrompt
                        ? "Write a prompt"
                        : "";
  // RedesignCreate S1 (Shell 3.5's header line): session ▾ | kinds ▸ workflow ▾ … Studio/Graph, memory
  // `meta`: the Graph view's counts and save state, after its workflow ▾ (CD16)
  const topBar = (badge?: string, extra?: React.ReactNode, meta?: React.ReactNode) => (
    <header className="flex min-h-header flex-wrap items-center gap-2 xl:flex-nowrap">
      <SessionMenu
        sessions={sessions}
        next={sessionsNext}
        onFound={(f) => setSessions((l) => [...(l ?? []), f])}
        onOlder={(more, next) => {
          setSessions((l) => [...(l ?? []), ...more.filter((m) => !l?.some((x) => x.id === m.id))]);
          setSessionsNext(next);
        }}
        current={sessionId}
        naming={naming}
        hint={hint}
        onOpen={(id) => open(id)}
        onNew={() => void newSession().catch((e) => setError(message(e)))}
        onRenamed={(n) => setSessions((l) => l && l.map((x) => (x.id === n.id ? n : x)))}
        onDeleted={(id) => {
          const rest = (sessions ?? []).filter((x) => x.id !== id);
          setSessions(rest);
          // the newest other session, else the empty state
          if (id === sessionId) open(rest[0]?.id ?? null);
        }}
        onError={setError}
      />
      {/* RedesignCreate S1: the kind tabs and the workflow ▾ on the header line (not in the Graph view's) */}
      {!badge && kinds.length > 1 && (
        <>
          <span className="h-5 w-px bg-s5" aria-hidden />
          <MediaSwitch
            kinds={kinds}
            kind={kind}
            onPick={(m) => {
              const id = workflows && workflowFor(workflows, runs ?? [], m, workflow?.id);
              if (!id) return;
              // the stage shows the new kind's own last take (or its empty stage)
              if (m !== kind) setSelected(null);
              switchTo(id);
            }}
          />
          <span className="text-[12px] text-t2" aria-hidden>
            ▸
          </span>
        </>
      )}
      {workflows && workflows.length > 0 && (
        <WorkflowPicker
          // the kind tabs are a filter on what the chip offers
          workflows={workflows.filter((w) => kindOf(w) === kind)}
          current={workflow}
          label={
            badge ??
            (code
              ? // CD14: the workflow's name; the style is the Inspector's
                (workflow?.title ?? "Code")
              : workflow
                ? workflowLabel
                : "Workflow")
          }
          onPick={switchTo}
          onChanged={(w) => onWorkflow(w, false)}
          onDeleted={(id) => {
            setWorkflows((list) => list?.filter((x) => x.id !== id) ?? null);
            if (chosen === id) setChosen("");
          }}
          onError={setError}
          available={(w) => downloaded(modelList, w.family, w.nodes)}
          // a code shot renders only on a code runner (owner, point 15): none up, greyed with why
          why={(w) =>
            isCode(w) && hosts && !hosts.some((h) => h.env === w.env && h.state !== "offline")
              ? "No render runner"
              : null
          }
          onGraph={code ? undefined : () => setView("graph")}
        />
      )}
      {meta}
      <div className="grow" />
      {extra}
      {workflow && (
        <div role="group" aria-label="View" className="seg">
          {(["studio", "graph"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={code ? v === "studio" : view === v}
              // CD14: a code shot has no graph to edit (studio fills its render node): Graph greyed, why on hover
              disabled={code && v === "graph"}
              className="disabled:opacity-40"
              title={
                code && v === "graph"
                  ? "Code has no graph"
                  : `${v === "studio" ? "Studio" : "Graph"} (⌘ or Ctrl + \\)`
              }
              onClick={() => setView(v)}
            >
              {v === "studio" ? "Studio" : "Graph"}
            </button>
          ))}
        </div>
      )}
      {/* RedesignCreate S1: the Inspector's toggle on the header line (a code shot keeps it in its composer) */}
      {!badge && !code && settingsButton}
      {host && <Memory memory={host} />}
    </header>
  );

  // the assistant's Create actions (plan 18 §22.5): the screen's own entry points; a card's Yes reads the form as
  // it is at the click
  const cannot = (): string | null =>
    !workflow
      ? "no workflow"
      : code
        ? "a code shot: use make_code_shot"
        : busy
          ? "Generate is already sending"
          : blocked
            ? `${blocked} problem${blocked === 1 ? "" : "s"} in the graph`
            : rules.length
              ? `fix ${rules.length} problem${rules.length === 1 ? "" : "s"}`
              : noVoice
                ? "pick a voice first"
                : badLine
                  ? `fix line ${badLine} first`
                  : down
                    ? "Studio isn’t answering"
                    : notDownloaded
                      ? drive
                        ? `On ${drive} · not connected · Models`
                        : "not downloaded · Models"
                      : runOnOffline
                        ? `${runOn.label} is offline`
                        : noRunner
                          ? noRunner.key
                          : null;
  // what Run on's rows are greyed by: the chosen variants and the add-ons of the nodes that run
  const runOnPicks = chosenVariants(all, raws, modelList);
  const runOnNeeds = [
    ...needs.filter((n) => (raws[`${n.node}.bypass`] ?? workflow?.nodes[n.node]?.bypass) !== true),
    ...heldNeeds,
  ];
  const live = useRef({
    cannot,
    generate: async (): Promise<{ ids: string[]; error: string }> => ({ ids: [], error: "" }),
  });
  useEffect(() => {
    live.current = {
      cannot,
      generate: () =>
        workflow ? send(workflow, fields) : Promise.resolve({ ids: [], error: "no workflow" }),
    };
  });
  const lib = useLibraryDialog();
  // the media rows' takes (the Inspector's MediaRows reads the same cache): the summary says each row's red line
  const rowTake = useTakes(
    fields.flatMap((f) => {
      const k = mediaItem(f.param)?.[0];
      const v = raws[f.key] ?? f.initial;
      return k && Array.isArray(v)
        ? (v as S<"RowItem">[]).flatMap((r) => {
            const ref = r[k] as { take_id?: unknown } | undefined;
            return typeof ref?.take_id === "string" ? [ref.take_id] : [];
          })
        : [];
    }),
  );
  const tools = createTools({
    menu: (on) => {
      const sp = on.startsWith("@") ? cast.find((c) => `@${c.handle}` === on) : undefined;
      if (sp && scriptField) return speakerMenu(sp);
      const mm = mediaMenus.get(on);
      if (mm) return mm();
      const t = takes.find((x) => x.id === on);
      if (t) return takeMenuOf({ take: t }, t.title, t.id !== shownTake?.id);
      const r = runs?.find((x) => x.id === on && x.status === "failed");
      return r ? failMenuOf(r, "Run") : null;
    },
    workflow,
    workflows,
    all,
    fields,
    raws,
    held,
    errors,
    rules,
    // the Generate slot's graph problems (RedesignCreate S3) read as a line the model fixes first
    formLines: [
      error,
      settingErrors && "Some settings are not valid: see the Inspector.",
      blocked > 0 && `${blocked} problem${blocked === 1 ? "" : "s"} in the graph: open Graph`,
    ].filter((x): x is string => !!x),
    take: rowTake,
    valueBlocks,
    change: (k, raw) => change(k, raw),
    restore: (k, old) =>
      setRaws((r) => {
        const next = { ...r };
        if (old === undefined) delete next[k];
        else next[k] = old;
        return next;
      }),
    switchTo,
    media,
    family: familyName,
    count,
    setCount,
    seedField,
    machines: machineList,
    runOn,
    setRunOn: (h) => {
      setRunOnHost(h);
      setRunNote("");
    },
    picks: runOnPicks,
    needs: runOnNeeds,
    blocks,
    modelList,
    hosts,
    view,
    setView,
    newSession: (title) => newSession(title, false),
    session,
    takes,
    shownTake,
    selected,
    select: setSelected,
    runs,
    star,
    stop: cancel,
    generate: () => live.current.generate(),
    cannot: () => live.current.cannot(),
    plan,
    took,
    budgetGb: host?.budget_gb ?? null,
    looks,
    chosenLooks: looksChosen,
    setLooks: setLooksChosen,
    tiles,
    loras,
    loraFamilies,
    library,
    onWorkflow,
    onDeleted: (id) => {
      setWorkflows((list) => list?.filter((x) => x.id !== id) ?? null);
      if (chosen === id) setChosen("");
    },
    applyOffer,
    handles,
    prompt: texts[0] ?? "",
    dialog: lib.ask,
    voiceCtx,
  });
  useScreenTools(tools);

  if (view === "graph" && workflow && !code)
    return (
      <>
        <GraphView
          workflow={workflow}
          palette={palette}
          topBar={(badge, extra, meta) => (
            <>
              {topBar(badge, extra, meta)}
              {error && <ErrorNote>{error}</ErrorNote>}
            </>
          )}
          overrides={buildInputs(fields, raws).inputs}
          onParamSet={(key) =>
            setRaws((r) => {
              const next = { ...r };
              delete next[key];
              return next;
            })
          }
          onWorkflow={onWorkflow}
          onProblems={onProblems}
          onError={setError}
          run={shown}
          track={shown && tracks[shown.id]}
          take={shownTake}
          hosts={hosts}
          generate={(w) => {
            const fs = fieldsOf(w);
            return send(w, visible(studioView(w, fs)?.shown ?? fs, raws, fs));
          }}
          askGenerate={async () => tools.actions.generate({}, { progress: () => undefined })}
          busy={busy}
          anyActive={anyActive}
        />
        {lib.node}
      </>
    );

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-5 pt-4 pb-5">
        {topBar()}

        {error && (
          <ErrorNote
            onRetry={
              !sessions
                ? load
                : runs === null && sessionId
                  ? () => {
                      setError("");
                      void loadRuns(sessionId);
                    }
                  : undefined
            }
          >
            {error}
          </ErrorNote>
        )}
        {workflows?.length === 0 && (
          <ErrorNote onRetry={load}>
            No workflows yet: no runner is on. Start helmstudio on your Mac, then Retry.
          </ErrorNote>
        )}
        {added && <AddedNote {...added} />}
        {offToast.node}

        {cap && !isEdit(cap.c) && capCanvas ? (
          <BoxStage
            d={cap}
            setD={(f) => setCap((d) => d && f(d))}
            w={capCanvas.w}
            h={capCanvas.h}
            image={
              shownTake?.kind === "image"
                ? safeUrl(shownTake.thumb_url ?? shownTake.url)
                : undefined
            }
          />
        ) : workflow?.id === ACE_MUSIC_RETAKE && aceTake?.audio && sourceView ? (
          <RetakeStage
            take={aceTake}
            raws={raws}
            onChange={change}
            busy={busy}
            estimate={estimate}
            why={aceWhy}
            onCancel={() => setSourceView(false)}
            onRun={() =>
              void send(workflow, fields).then((r) => r.ids.length && setSourceView(false))
            }
          />
        ) : spanField && sourceSet && sourceView ? (
          source?.param.accepts?.includes("video") ? (
            <SourceStage
              span={spanField}
              fields={fields}
              raws={raws}
              onChange={change}
              grid={grid}
            />
          ) : (
            <SoundStage
              span={spanField}
              fields={fields}
              raws={raws}
              onChange={change}
              busy={busy}
              estimate={estimate}
              onCancel={() => {
                const back = backTo.current;
                backTo.current = null;
                setSourceView(false);
                if (back && back !== workflow?.id) switchTo(back);
              }}
              onRun={() => {
                if (!workflow) return;
                void send(workflow, fields).then((r) => {
                  if (!r.ids.length) return;
                  setSourceView(false);
                  // back to the song's own workflow: the new take is in the strip beside the old (3a)
                  const back = backTo.current;
                  backTo.current = null;
                  if (back && back !== workflow.id) switchTo(back);
                });
              }}
            />
          )
        ) : inGrid ? (
          <div
            className={`panel relative flex ${stageMin(true)} grow flex-col bg-inset px-6 pt-[68px] pb-6`}
          >
            <div className="absolute inset-x-4 top-4 flex flex-wrap items-center justify-between gap-2">
              <span className="mono rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px]">
                {[
                  `${gridRuns.length} variations`,
                  ...(() => {
                    const t = takes.find((x) => x.run_id === gridRuns[0]?.id);
                    return t?.audio ? [clock(t.audio.duration_s), soundText(t.audio)] : [];
                  })(),
                ].join(" · ")}
              </span>
              <span className="flex items-center gap-2">
                <button
                  type="button"
                  className="bevel h-9 rounded-lg border border-s5 bg-s2/90 px-3 text-[13px]"
                  onClick={() =>
                    setVariations({
                      runs: variations!.runs,
                      kept: takes
                        .filter((t) => t.run_id && variations!.runs.includes(t.run_id))
                        .map((t) => t.id),
                    })
                  }
                >
                  Keep all
                </button>
                {shownWorkflow && (
                  <button
                    type="button"
                    onClick={() => setExplaining(true)}
                    className="bevel h-9 rounded-lg border border-s5 bg-s2/90 px-3 text-[13px]"
                  >
                    Explain run
                  </button>
                )}
              </span>
            </div>
            <div
              role="group"
              aria-label="Variations"
              // more than fit: they scroll in the stage (alpha.12 row 43)
              className="mx-auto grid min-h-0 w-full max-w-[860px] grid-cols-2 gap-3 overflow-y-auto p-0.5"
            >
              {[...gridRuns]
                .sort((a, b) => variations!.runs.indexOf(a.id) - variations!.runs.indexOf(b.id))
                .map((r) => {
                  const t = takes.find((x) => x.run_id === r.id);
                  const seed = t?.made_with?.seed ?? seedOf(r);
                  const label = [
                    seed != null ? `seed ${seed}` : "take",
                    t?.audio && clock(t.audio.duration_s),
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  if (!t)
                    return (
                      <div
                        key={r.id}
                        className="mono flex min-h-[132px] items-center justify-center border-2 border-dashed border-dash bg-s1 p-3 text-[12px] text-t2"
                        style={{ borderRadius: "14px 14px 14px 6px" }}
                      >
                        {label} ·{" "}
                        {isActive(r.status)
                          ? progressText(r)
                          : r.status === "failed"
                            ? "failed"
                            : "…"}
                      </div>
                    );
                  const kept = variations!.kept.includes(t.id);
                  return (
                    <VariationCard
                      key={r.id}
                      url={safeUrl(t.url)}
                      label={label}
                      kept={kept}
                      playing={player.playing === t.id}
                      onPlay={() => player.toggle(t.id, safeUrl(t.url) ?? "")}
                      onKeep={() => {
                        setSelected(t.id);
                        setVariations({
                          runs: variations!.runs,
                          kept: kept
                            ? variations!.kept.filter((x) => x !== t.id)
                            : [...variations!.kept, t.id],
                        });
                      }}
                      onMenu={(e) => takeMenu(e, { take: t }, label, false)}
                    />
                  );
                })}
            </div>
          </div>
        ) : shownStills ? (
          <StillStage still={shownStills[Math.min(still, shownStills.length - 1)]} />
        ) : empty && code ? (
          codeStyle ? (
            <StyleSample style={codeStyle} />
          ) : (
            <div className="grow" />
          )
        ) : empty ? (
          <div className="flex flex-col items-center gap-2 pt-7 pb-1 text-center">
            <h1 className="m-0 font-display text-[40px] leading-[44px] font-bold">
              What will you <span className="text-a1">make?</span>
            </h1>
          </div>
        ) : (
          <Stage
            run={shown}
            take={shownTake}
            workflow={shownWorkflow}
            autoPlay={!!shownTake && autoplay === shownTake.id}
            tabs={(() => {
              const sib = shownTake && siblingOf(shownTake);
              if (!shownTake || !sib || !soundy(shownTake)) return undefined;
              const [snd, vid] = shownTake.kind === "audio" ? [shownTake, sib] : [sib, shownTake];
              return [
                { label: "Sound", on: shownTake === snd, onPick: () => setSelected(snd.id) },
                {
                  label: "Video with sound",
                  on: shownTake === vid,
                  onPick: () => setSelected(vid.id),
                },
              ];
            })()}
            onStar={shownTake && (() => void star(shownTake))}
            onFull={openFull}
            onMenu={
              shownTake &&
              ((e) => {
                const seed = shownTake.made_with?.seed;
                takeMenu(
                  e,
                  { take: shownTake },
                  seed != null ? `Seed ${seed}` : shownTake.title,
                  false,
                );
              })
            }
            onDrop={refField && intoRefs}
            onRetry={
              // a code shot retries only a failed render (its stored chunks kept); one that failed while written is
              // made again from Create
              shown?.status === "failed" &&
              !shown.batch_id &&
              (!shown.code || shown.code.step === "render")
                ? () => void retryRun(shown)
                : undefined
            }
            hostLabel={hostLabel}
            compare={
              comparing &&
              shownTake &&
              pictures.length > 1 && (
                <Compare
                  a={shownTake}
                  takes={pictures}
                  onPick={(id) => {
                    setSelected(id);
                    setComparing(false);
                  }}
                />
              )
            }
            onCompare={
              shownTake && pictures.length > 1 && pictures.includes(shownTake)
                ? () => setComparing((c) => !c)
                : undefined
            }
            onExplain={
              shownWorkflow && (shownTake?.made_with || shown)
                ? () => setExplaining(true)
                : undefined
            }
          />
        )}
        {explaining && shownWorkflow && (
          <ExplainDrawer
            workflow={shownWorkflow}
            take={shownTake}
            run={shown}
            onClose={() => setExplaining(false)}
          />
        )}
        {full && shownTake && (
          <FullScreen
            take={shownTake}
            onClose={() => setFull(false)}
            onStep={(d) => {
              const list = items.flatMap((i) => (i.take ? [i.take] : []));
              const next = list[list.findIndex((t) => t.id === shownTake.id) + d];
              if (next) setSelected(next.id);
            }}
          />
        )}

        {shown && shownWorkflow && (
          <RunStrip
            run={shown}
            workflow={shownWorkflow}
            track={tracks[shown.id]}
            onCancel={() => void cancel(shown.id)}
            paused={livePaused}
          />
        )}
        {shownStills && (
          <CodeStills
            stills={shownStills}
            current={Math.min(still, shownStills.length - 1)}
            onPick={setStill}
          />
        )}
        {/* music and sound show the plan in the drawer (docs/mock/CreateMusicSound.dc.html frame 1) */}
        {shown && shownWorkflow && !["music", "sound"].includes(kindOf(shownWorkflow) ?? "") && (
          <ResolvedTexts
            run={shown}
            workflow={shownWorkflow}
            // A1: the take's Magic prompt opens the caption editor with what Enhance wrote
            onEdit={
              captionField && shown.workflow_id === workflow?.id
                ? (text) =>
                    setCap(openDraft("", text, texts[0] ?? "", capRefs.length > 0, capPalette))
                : undefined
            }
          />
        )}

        {!!items.length && !(shownStills && items.length === 1) && (
          <div role="group" aria-label="Takes" className="flex shrink-0 flex-col gap-2">
            {/* RedesignCreate S2: the shown take's actions first (Use in leads), the count at the right; then
                the failed chip and the tiles */}
            <div className="flex flex-wrap items-center gap-2">
              {offers && (
                <UseIn
                  offers={offers}
                  onUse={applyOffer}
                  video={shownTake?.kind === "video" ? shownTake.id : undefined}
                  seed={shownTake?.made_with?.seed}
                  familyTitle={(f) => palette?.groups.find((g) => g.family === f)?.title ?? f}
                />
              )}
              {/* S2: Use in ›, Add to timeline, then Extend and the sound actions */}
              {shownTake && (
                <AddToTimeline
                  key={`add-${shownTake.id}`}
                  takeIds={[shownTake.id]}
                  audio={shownTake.kind === "audio"}
                  className="chip shrink-0"
                />
              )}
              {extendOffer && (
                <button
                  type="button"
                  className="chip shrink-0"
                  title={offerLabel(extendOffer)}
                  onClick={() => applyOffer(extendOffer)}
                >
                  Extend
                </button>
              )}
              {/* a music or sound take's actions (docs/mock/CreateMusicSound.dc.html frames 1, 3, 4): Repaint picks
                  its range on the stage, Cover, Vary and Extend open their popup; none offered: greyed with why */}
              {shownTake &&
                stripActions.map((a) => {
                  const o = actOffers[a];
                  const id = `offer-${a.toLowerCase()}`;
                  const w = o && workflows?.find((x) => x.id === o.workflow_id);
                  if (!o || !w)
                    return (
                      <button
                        key={a}
                        type="button"
                        aria-disabled
                        title={
                          offers === null
                            ? "Reading what it fits"
                            : `Not on ${takeModel(shownTake)}`
                        }
                        className="chip shrink-0 cursor-not-allowed text-t2 opacity-45"
                      >
                        {a}
                      </button>
                    );
                  return a === "Repaint" ||
                    o.workflow_id === YUE2_COVER ||
                    o.workflow_id === ACE_MUSIC_COVER ? (
                    <button
                      key={a}
                      type="button"
                      className="chip shrink-0"
                      title={offerLabel(o)}
                      onClick={() =>
                        a === "Repaint" ? startRepaint(o) : openCover(shownTake.id, o.workflow_id)
                      }
                    >
                      {a}
                    </button>
                  ) : (
                    <span key={`${a} ${shownTake.id}`} className="contents">
                      <button
                        type="button"
                        popoverTarget={id}
                        className="chip shrink-0"
                        title={offerLabel(o)}
                        style={{ anchorName: `--${id}` } as React.CSSProperties}
                      >
                        {a}
                      </button>
                      <OfferPop
                        id={id}
                        offer={o}
                        workflow={w}
                        take={shownTake}
                        estimate={estimateFor(w.id)}
                        onRun={queueRun}
                      />
                    </span>
                  );
                })}
              {/* plan 81 (AceMusic AM1): an ACE Music take's score, after Extend */}
              {shownTake && isAceMusic(shownTake) && !!shownTake.score && (
                <button
                  type="button"
                  className="chip shrink-0"
                  onClick={() => openTakeDialog({ score: shownTake.id, title: shownTake.title })}
                >
                  Edit score
                </button>
              )}
              {/* Save as voice (API 1.31): a cloned voice where a workflow clones, or the designed voice the take was
                  made with, kept with its clip */}
              {shownTake?.kind === "audio" &&
                soundOf(shownTake) === "voice" &&
                voiceCtx &&
                (voiceCtx.clone || designedOf(shownTake)) && (
                  <SaveAsVoice
                    key={`voice-${shownTake.id}`}
                    take={shownTake}
                    ctx={voiceCtx}
                    onPick={
                      voiceFields[0] && ((voice_id) => change(voiceFields[0].key, { voice_id }))
                    }
                  />
                )}
              <span className="grow" />
              {picked && (
                <span className="mono text-[12px] text-t2">
                  {items.length - items.indexOf(picked)} / {items.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5 overflow-x-auto p-0.5">
              {/* one failed run is its tile alone; from two, one chip clears them (docs/mock/ErrorStates.dc.html c3) */}
              {failed.count > 1 && (
                <button
                  type="button"
                  className="chip danger h-chip-sm shrink-0"
                  title={failed.title}
                  onClick={() => void removeRuns((runs ?? []).filter(removable).map((r) => r.id))}
                >
                  {failed.count} failed · Clear
                </button>
              )}
              {items.map((it, i) => {
                const id = (it.take ?? it.run).id;
                const seed = it.take ? it.take.made_with?.seed : seedOf(it.run);
                const name = seed != null ? `seed ${seed}` : `take ${items.length - i}`;
                const menu = it.take || (it.run.status === "succeeded" && !it.run.batch_id); // a batch's run goes with its batch
                // a failed run of Create's own (ErrorStates c2): Retry, Show details, Copy error, Delete
                const failed = !it.take && it.run.status === "failed" && !it.run.batch_id;
                return (
                  <div
                    key={id}
                    className="group relative shrink-0"
                    onContextMenu={
                      menu
                        ? (e) =>
                            takeMenu(
                              e,
                              it,
                              `${it.take ? "Take" : "Answer"} ${seed != null ? name : items.length - i}`,
                              true,
                            )
                        : failed
                          ? (e) => failMenu(e, it.run, `Run · ${name}`)
                          : undefined
                    }
                  >
                    {it.take ? (
                      <TakeTile
                        take={it.take}
                        pair={it.take.kind === "video" && !!classOf(siblingOf(it.take))}
                        current={it === picked}
                        onPick={() => {
                          setSelected(it.take.id);
                          setSourceView(false);
                        }}
                      />
                    ) : (
                      <RunTile
                        run={it.run}
                        thumb={takes.find((t) => t.id === it.run.outputs[0]?.take_id)?.thumb_url}
                        n={items.length - i}
                        seedKey={seedKeyOf(allWorkflows?.find((w) => w.id === it.run.workflow_id))}
                        current={it === picked}
                        onPick={() => {
                          setSelected(it.run.id);
                          setSourceView(false);
                        }}
                      />
                    )}
                    {(menu || failed) && (
                      <TileMenu
                        label={
                          failed
                            ? `Run · ${name}`
                            : `${it.take ? "Take" : "Answer"} ${seed != null ? name : items.length - i}`
                        }
                        current={it === picked}
                        onMenu={(e) =>
                          failed
                            ? failMenu(e, it.run, `Run · ${name}`)
                            : takeMenu(
                                e,
                                it,
                                `${it.take ? "Take" : "Answer"} ${seed != null ? name : items.length - i}`,
                                true,
                              )
                        }
                      />
                    )}
                    {!it.take && removable(it.run) && (
                      <button
                        type="button"
                        aria-label={`Remove ${it.run.status === "failed" ? "failed" : "stopped"} run, ${name}`}
                        className="absolute top-[3px] right-[3px] grid size-[18px] place-items-center rounded-md bg-s3 p-0 text-[11px] text-t1"
                        onClick={() => void removeRuns([it.run.id])}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <DeleteCard
              title={deleting && ("take" in deleting ? "Delete this take?" : "Delete this answer?")}
              text={
                deleting && "take" in deleting
                  ? "It leaves the gallery and Create. This can't be undone."
                  : "This can't be undone."
              }
              onCancel={() => setDeleting(null)}
              onDelete={() => {
                setDeleting(null);
                if (deleting && "take" in deleting) void removeTake(deleting.take);
                else if (deleting) void removeRuns([deleting.run.id]);
              }}
            />
          </div>
        )}

        {code && shown?.code?.kept && shown.status === "failed" ? (
          // plan 59 phase 4: a shot that ran out of tokens kept its page: Fix makes a new shot from it (in the
          // composer's place, as the wait at the stills)
          <CodeFix
            run={shown}
            onDone={(r) => {
              if (r.session_id === sessionRef.current) put(mergeRuns(runsRef.current, [r]));
              setSelected(r.id);
            }}
            onError={setError}
          />
        ) : codeWaiting && shown ? (
          <CodeWait
            run={shown}
            style={codeStyles?.find(
              (x) => x.pack === shown.code!.style.pack && x.name === shown.code!.style.name,
            )}
            onDone={(r) => put(runsRef.current.map((x) => (x.id === r.id ? r : x)))}
            onError={setError}
            stop={() => void cancel(shown.id)}
          />
        ) : code ? (
          <div className="flex shrink-0 flex-wrap items-stretch gap-2.5">
            <CodeComposer
              style={codeStyle}
              form={codeForm}
              setForm={setCodeForm}
              plan={codePlan}
              host={codePlan?.plan?.host ? hostLabel(codePlan.plan.host) : undefined}
              busy={busy}
              queue={anyActive}
              blocked={
                down
                  ? "Studio isn’t answering"
                  : codeStylesError ||
                    (codeOff
                      ? "Style is off"
                      : codeStyles?.length === 0
                        ? "No styles: Plugins"
                        : null)
              }
              settings={settingsButton}
              onSend={() => void sendCode()}
            />
          </div>
        ) : (
          <div
            // a short window: a song's composer gives way to the stage (its lyrics shrink to 2 lines, then the form
            // scrolls in itself); any other composer keeps its height (alpha.12 row 43)
            className={`flex items-stretch gap-2.5 ${giveWay ? "min-h-0" : "shrink-0 flex-wrap"} ${empty ? "w-full max-w-[860px] self-center" : ""}`}
          >
            <form
              onSubmit={generate}
              onPaste={(e) => {
                if (!e.defaultPrevented && intoRefs(e.clipboardData)) e.preventDefault();
              }}
              noValidate
              aria-label="Composer"
              className={`panel flex min-w-0 flex-[1_1_520px] flex-col gap-3 bg-s2 px-4 py-3.5 ${giveWay ? "min-h-0 overflow-y-auto" : ""} [box-shadow:0_16px_40px_color-mix(in_srgb,var(--shd)_45%,transparent)]`}
            >
              {(refField ||
                textFields.length > 0 ||
                tiles.length > 0 ||
                mediaFields.length > 0 ||
                mediaRowFields.length > 0 ||
                voiceFields.length > 0 ||
                !!scriptField ||
                paramCards.length > 0) && (
                // RedesignCreate S1: an image workflow's row is compact chips, Add from gallery first; a video or audio
                // workflow's options are cards in the one composer row (composerRow: same-size cells, wrapping)
                <div
                  // empty:hidden: a row whose tiles all render nothing (a song's, until the prompt has an @mention) takes
                  // no place and no gap (owner, 2026-11-27: "switch between audio, video etc make blank spaces")
                  className={`empty:hidden ${
                    card ? composerRow : "flex flex-wrap items-center gap-2"
                  }`}
                >
                  {/* a family with a voice-over and a dialogue template: the switch between them, first in the
                      composer (RedesignCreateDeep CD4) */}
                  {(() => {
                    const first = (
                      <>
                        {scriptField && linesKey && (
                          <CastTile
                            cast={cast}
                            label={fields.find((f) => f.key === linesKey)?.param.label ?? "Cast"}
                            lines={scriptLines(script).filter((l) => "handle" in l).length}
                            help={scriptField.param.help}
                            onVoice={setVoiceFor}
                          />
                        )}
                        {voiceCtx &&
                          voiceFields.map((f) => (
                            <VoiceTile
                              key={f.key}
                              f={f}
                              raws={raws}
                              onChange={(k, v) => change(k, v)}
                              ctx={voiceCtx}
                            />
                          ))}
                      </>
                    );
                    // a family with a voice-over and a dialogue template: the switch between them leads the
                    // composer, its Lines or Voice tile beside it (RedesignCreateDeep CD4)
                    return modes ? (
                      <>
                        <div role="group" aria-label="Template" className={composerSeg}>
                          {(
                            [
                              ["Voice-over", modes.voice],
                              ["Dialogue", modes.dialogue],
                            ] as const
                          ).map(([label, w]) => (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={workflow?.id === w.id}
                              onClick={() => workflow?.id !== w.id && switchTo(w.id)}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        {first}
                      </>
                    ) : (
                      first
                    );
                  })()}
                  {paramCards.map((f) => {
                    const raw = raws[f.key] ?? toRaw(f.initial, f.param);
                    const d = display(f, raw);
                    return (
                      <button
                        key={f.key}
                        type="button"
                        className={tileClass("card")}
                        onClick={() => show(f.key)}
                      >
                        <TileWords
                          big="card"
                          label={d.label}
                          value={f.param.type === "seed" && raw === "" ? "Random" : d.value || "—"}
                        />
                      </button>
                    );
                  })}
                  {mediaFields.map((f, i) => (
                    <MediaTile
                      key={f.key}
                      f={f}
                      fields={fields}
                      raws={raws}
                      onChange={change}
                      openerRef={i === 0 ? firstPicker : undefined}
                      clearable={musical}
                    />
                  ))}
                  {/* another model's tiles this one lacks, greyed in place (2b: Reference on MiniMax Music 3) */}
                  {lacks.tiles.map((t) => (
                    <span
                      key={t.label}
                      aria-disabled
                      title={t.why}
                      className="bevel flex min-h-12 cursor-not-allowed flex-col justify-center rounded-xl bg-s3 px-3 py-1.5 opacity-45"
                    >
                      <small className="mono text-[11px] text-t2">{t.label}</small>
                      <b className="text-[13px] font-semibold text-t2">Drop one</b>
                    </span>
                  ))}
                  {/* Match a video (frame 4): Sound's video workflow (MMAudio) with its video picker open */}
                  {matchVideo && (
                    <button
                      type="button"
                      onClick={() => {
                        pickOnOpen.current = true;
                        switchTo(matchVideo.id);
                      }}
                      className="bevel flex min-h-12 flex-col justify-center rounded-xl bg-s3 px-3 py-1.5 text-left"
                    >
                      <small className="mono text-[11px] text-t2">Match a video</small>
                      <b className="text-[13px] font-semibold">Pick a take</b>
                    </button>
                  )}
                  {spanField && (
                    <SpanTile
                      f={spanField}
                      raws={raws}
                      onOpen={() => {
                        setSourceView(true);
                        document
                          .querySelector(
                            `[aria-labelledby="sec-g${groups?.findIndex((g) => g.fields.includes(spanField)) ?? -1}"]`,
                          )
                          ?.scrollIntoView({ block: "nearest" });
                      }}
                    />
                  )}
                  {refsAndMentions}
                  {mediaRowFields.map((f) => (
                    <MediaRows
                      key={f.key}
                      f={f}
                      raw={raws[f.key]}
                      error={errors[f.key]}
                      onChange={change}
                      compact
                      onPart={() => show(f.key)}
                    />
                  ))}
                  <QuickTiles
                    tiles={tiles}
                    chosen={looksChosen}
                    mentioned={handles.length}
                    onElements={() => setElementsOpen(true)}
                    onLook={empty ? setInlineGroup : setLookGroup}
                    open={empty ? openGroup : undefined}
                    card={card}
                  />
                </div>
              )}
              {scriptField && (
                <ScriptEditor
                  f={scriptField}
                  value={script}
                  onChange={(v) => change(scriptField.key, v)}
                  errors={lineErrors}
                  cast={cast}
                  onVoice={setVoiceFor}
                />
              )}
              {scriptField && (
                <SpeakerChips cast={cast} onMenu={(e, sp) => openMenu(e, speakerMenu(sp))} />
              )}
              <TextFields
                fields={(layout ? fields.filter((f) => layout.text.includes(f)) : fields).filter(
                  (f) => !f.param.script && f !== lyricsAll,
                )}
                raws={raws}
                errors={errors}
                onChange={change}
                spoken={audio && !musical}
                kind={musical ? (kind as "music" | "sound") : undefined}
              />
              {lyricsAll && (
                <LyricsBox
                  id={idOf(lyricsAll.key)}
                  label={lyricsAll.param.label ?? lyricsAll.param.name}
                  tags={lyricsAll.param.tags ?? []}
                  max={aceMusic ? ACE_MUSIC_CAP : lyricsAll.param.max}
                  also={aceMusic ? [...(texts[0] ?? "")].length : 0}
                  value={String(raws[lyricsAll.key] ?? toRaw(lyricsAll.initial, lyricsAll.param))}
                  onChange={(v) => change(lyricsAll.key, v)}
                  hidden={!fields.includes(lyricsAll)}
                  error={errors[lyricsAll.key] ?? (instrumental && errors[instrumental.key])}
                  instrumental={
                    instrumental && {
                      on: instrumentalOn,
                      why: instrumentalWhy,
                      set: (on) => change(instrumental.key, on),
                    }
                  }
                />
              )}
              {/* a short text on the composer (Avoid, frame 4), as a field with its − (RedesignCreateDeep CD5) */}
              {shortTexts.map((f) => (
                <span
                  key={f.key}
                  className="flex h-9 items-center gap-2 rounded-field bg-s1 px-3 text-[13px]"
                >
                  {/avoid|negative/i.test(f.param.name) && (
                    <span aria-hidden className="text-t2">
                      −
                    </span>
                  )}
                  <input
                    id={idOf(f.key)}
                    aria-label={f.param.label ?? f.param.name}
                    placeholder={f.param.label ?? f.param.name}
                    maxLength={f.param.max}
                    value={String(raws[f.key] ?? toRaw(f.initial, f.param))}
                    onChange={(e) => change(f.key, e.target.value)}
                    className="min-w-0 grow border-0 bg-transparent text-t1 outline-0 placeholder:text-t2"
                  />
                </span>
              ))}
              {note && (
                <p
                  role={preview?.errors.length ? "alert" : "status"}
                  className={`mono m-0 text-[12px] whitespace-pre-line ${preview?.errors.length ? "text-bad" : "text-t2"}`}
                >
                  {note}
                </p>
              )}
              {reuseNote && (
                <p role="status" className="m-0 text-[12px] text-t2">
                  {reuseNote}
                </p>
              )}
              {runNote && (
                <p
                  role="status"
                  className="m-0 flex items-center gap-2 self-start rounded-field bg-s4 px-2.5 py-1.5 text-[12px]"
                >
                  <InfoIcon size={14} aria-hidden />
                  {runNote}
                </p>
              )}
              {fields.some((f) => f.param.type !== "text" && errors[f.key]) && (
                <ErrorNote>Some settings are not valid: see the Inspector.</ErrorNote>
              )}
              {/* why Generate is greyed, as a line (ErrorStates b1, f); the banner says the studio's own */}
              {!down && drive ? (
                <p role="status" className="why">
                  <TriangleAlert size={14} aria-hidden />
                  <span>
                    On {drive} · not connected · <ModelsLink />
                  </span>
                </p>
              ) : (
                !down &&
                !notDownloaded &&
                noRunner && (
                  <p role="status" className="why">
                    <TriangleAlert size={14} aria-hidden />
                    {noRunner.line}
                  </p>
                )
              )}
              <div className="flex flex-wrap items-center gap-2">
                {plusAt && (
                  <>
                    {/* RedesignCreate S1: @, then + (the first tile that opens a picker: the first frame, the
                        source video or the audio) */}
                    {textFields[0] && (
                      <button
                        type="button"
                        className="chip bevel rounded-field bg-s4"
                        aria-label="Insert element"
                        onClick={() => setElementsOpen(true)}
                      >
                        <AtSign size={14} aria-hidden />
                      </button>
                    )}
                    {(refField || firstFrameIn || mediaFields.length > 0) && (
                      <button
                        type="button"
                        className="chip bevel rounded-field bg-s4"
                        aria-label="Add image, video or audio"
                        onClick={() => firstPicker.current?.()}
                      >
                        <Plus size={14} aria-hidden />
                      </button>
                    )}
                  </>
                )}
                {scriptField && (
                  <button
                    type="button"
                    className="chip bevel rounded-field bg-s4"
                    aria-label="Insert element"
                    onClick={() => setElementsOpen(true)}
                  >
                    <AtSign size={14} aria-hidden />
                  </button>
                )}
                <Chips
                  fields={fields}
                  raws={raws}
                  onChange={change}
                  show={show}
                  compact={video || audio}
                  toggles={toggles}
                  models={chipModels}
                  family={familyName}
                  spoken={audio}
                  kindModels={kindModels}
                  values={valueChips}
                  labeled={musical}
                  autoTexts={autoTexts}
                  groups={chipGroups}
                  greyed={lacks.chips}
                  off={offChips}
                  versions={(f, o) => versionRow(modelList, runOn, f, o, allNeeds)}
                  blocks={formBlocks}
                  valueBlocks={valueBlocks}
                  stage1={stage1}
                  runOn={
                    <RunOnChip
                      list={machineList}
                      chosen={runOn}
                      env={workflow?.env}
                      picks={runOnPicks}
                      needs={runOnNeeds}
                      why={noRunner?.line}
                      onPick={(h) => {
                        setRunOnHost(h);
                        setRunNote("");
                      }}
                    />
                  }
                />
                {workflow?.id === ACE_MUSIC_RETAKE && (
                  <KeepChip take={aceTake} raws={raws} onChange={change} />
                )}
                {/* the shown take's sample rate (docs/mock/CreateAudio.dc.html: "24 kHz"; none before a take) */}
                {audio && !musical && rateTake?.audio?.sample_rate && (
                  <span className="chip bevel rounded-field bg-s4">
                    {+(rateTake.audio.sample_rate / 1000).toFixed(1)} kHz
                  </span>
                )}
                {seedField && (
                  <div
                    role="group"
                    aria-label={several ? "How many variations" : "Seeds to queue"}
                    title={`Up to ${maxCount}`}
                    className="bevel flex h-9 items-center rounded-field bg-s4 text-[13px] font-medium"
                  >
                    {/* RedesignCreateDeep CD3–CD5: "– ×4 +", the limit on hover */}
                    <button
                      type="button"
                      aria-label="Fewer seeds"
                      disabled={count <= 1}
                      onClick={() => setCount((n) => n - 1)}
                      className="grid size-9 place-items-center rounded-field disabled:text-t2 disabled:opacity-60"
                    >
                      <Minus size={14} aria-hidden />
                    </button>
                    <span className="mono" aria-live="polite">
                      ×{count}
                    </span>
                    <button
                      type="button"
                      aria-label="More seeds"
                      disabled={count >= maxCount}
                      onClick={() => setCount((n) => n + 1)}
                      className="grid size-9 place-items-center rounded-field disabled:text-t2 disabled:opacity-60"
                    >
                      <Plus size={14} aria-hidden />
                    </button>
                  </div>
                )}
                {/* RedesignCreate S3: why Generate is greyed sits in one slot before it ("2 problems · Graph ›");
                    the key always reads Generate (Sending…, Add to queue while it sends or queues) */}
                <span className="grow" />
                {!busy && why && (
                  <span id="gen-why" className="gen-why">
                    {why}
                    {blocked > 0 && (
                      <button type="button" className="lk" onClick={() => setView("graph")}>
                        Graph ›
                      </button>
                    )}
                  </span>
                )}
                <button
                  type="submit"
                  title="Generate (⌘ or Ctrl + Enter)"
                  aria-describedby={!busy && why ? "gen-why" : undefined}
                  // a video workflow's key is the second accent (docs/mock/TextToVideo.dc.html)
                  className={`key flex h-14 flex-col items-center justify-center gap-px px-6 ${video || audio ? "bg-a2 text-[var(--on2)]" : ""}`}
                  disabled={
                    !workflow ||
                    busy ||
                    blocked > 0 ||
                    // a broken rule: its line says why (docs/mock/H3Options.dc.html frames 4 and 6)
                    rules.length > 0 ||
                    noVoice ||
                    !!aceWhy ||
                    badLine > 0 ||
                    notDownloaded ||
                    runOnOffline ||
                    !!noRunner ||
                    down ||
                    noPrompt ||
                    !!heldBlock
                  }
                >
                  <span className="text-sm">
                    {busy ? "Sending…" : anyActive && !why ? "Add to queue" : "Generate"}
                  </span>
                  {pinned && !busy && !why ? (
                    <span
                      className="mono text-[11px] font-medium"
                      title={`The queued run ${pinned}`}
                    >
                      {pinned}
                    </span>
                  ) : wholeClip && !busy && !why ? (
                    // a retake runs over the whole source clip, whatever the span (docs/mock/VideoSource.dc.html)
                    <span className="mono text-[11px] font-medium">{wholeClip}</span>
                  ) : (
                    estimate &&
                    !busy && (
                      <span
                        className="mono text-[11px] font-medium"
                        title={[
                          took != null && `The last run of this workflow took ${clock(took)}`,
                          plan.gb != null && `Planned peak ${plan.gb} GB`,
                        ]
                          .filter(Boolean)
                          .join("; ")}
                      >
                        {estimate}
                      </span>
                    )
                  )}
                </button>
              </div>
            </form>
          </div>
        )}
        {empty && openGroup && current && (
          <LooksSection
            group={openGroup}
            chosen={looksChosen}
            onChosen={setLooksChosen}
            reason={(x) => reasonOf(current, x, loraFamilies)}
            prompt={texts[0] ?? ""}
          />
        )}
        {(textFields[0] || scriptField) && (
          <ElementsPicker
            open={elementsOpen}
            onClose={() => setElementsOpen(false)}
            inPrompt={scriptField ? cast.map((c) => c.handle) : handles}
            onInsert={insert}
          />
        )}
        <ElementEditor open={!!editEl} onClose={() => setEditEl(null)} item={editEl ?? undefined} />
        {voiceCtx && (
          <ElementVoicePicker
            el={voiceFor}
            ctx={voiceCtx}
            onClose={() => setVoiceFor(null)}
            onError={setError}
          />
        )}
        {current && (
          <LooksPicker
            group={lookGroup}
            onClose={() => setLookGroup(null)}
            chosen={looksChosen}
            onChosen={setLooksChosen}
            reason={(x) => reasonOf(current, x, loraFamilies)}
          />
        )}
      </main>

      {inspector && (
        <aside
          id="create-settings"
          aria-label="Inspector"
          // a code shot's Inspector (Made with, Style, Options, Text, Advanced) scrolls in itself past the window
          className={`aside m-3.5 flex flex-[1_1_320px] flex-col gap-[22px] px-[18px] pt-4 pb-6 md:ml-0 ${code ? "min-h-0 overflow-y-auto" : ""}`}
        >
          {/* RedesignCreate S9: a take shown, the Inspector is Settings | Take; Take is the Gallery's take panel */}
          {shownTake && !code && (
            <div role="tablist" aria-label="Inspector view" className="seg self-start">
              {(["settings", "take"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={asideView === v}
                  onClick={() => leaveCap() && setAsideView(v)}
                >
                  {v === "settings" ? "Settings" : "Take"}
                </button>
              ))}
            </div>
          )}
          {cap && captionField ? (
            <CaptionEditor
              d={cap}
              setD={(f) => setCap((d) => d && f(d))}
              refs={capRefs}
              size={capSize}
              image={
                shownTake?.kind === "image"
                  ? safeUrl(shownTake.thumb_url ?? shownTake.url)
                  : undefined
              }
              runText="Run"
              onCancel={() => setCap(null)}
              onRun={(raw) => {
                const over = keepCap(raw);
                if (
                  workflow &&
                  !blocked &&
                  !notDownloaded &&
                  !runOnOffline &&
                  !heldBlock &&
                  !noRunner &&
                  !down
                )
                  void send(workflow, fields, over);
              }}
            />
          ) : shownTake && !code && asideView === "take" ? (
            <TakePanel
              take={shownTake}
              onStar={() => void star(shownTake)}
              onRename={() => setRenamingTake(shownTake)}
              onFull={openFull}
              onMore={(e) => panelMenu(e, shownTake, "more")}
              onUseIn={(e) => panelMenu(e, shownTake, "use")}
              onError={setError}
              onPick={(x) => takes.some((t) => t.id === x.id) && setSelected(x.id)}
            />
          ) : code ? (
            <CodeInspector
              list={codeList}
              stylesError={codeStylesError}
              reload={reloadStyles}
              style={codeStyle}
              offStyle={codeOff}
              form={codeForm}
              setForm={setCodeForm}
              take={shownTake}
              hostLabel={hostLabel}
            />
          ) : (
            <Inspector
              groups={
                musical
                  ? // what the composer already holds (the lyrics, Instrumental, Avoid) is not repeated here
                    groups
                      ?.map((g) => ({
                        ...g,
                        fields: g.fields.filter(
                          (f) => !shortTexts.includes(f) && f !== instrumental && f !== lyricsAll,
                        ),
                      }))
                      .map((g) => {
                        // plan 81 (AceMusic AM1h): ACE Music's stage temperatures are one Sampling tile
                        const temps = g.fields.filter((f) => f.param.name.endsWith("_temperature"));
                        return aceMusic && temps.length
                          ? {
                              ...g,
                              fields: g.fields.filter((f) => !temps.includes(f)),
                              head: (
                                <SamplingTile
                                  fields={temps}
                                  raws={raws}
                                  onChange={change}
                                  off={
                                    raws["song.score_first"] === false
                                      ? { "song.score_temperature": "Score first off" }
                                      : {}
                                  }
                                />
                              ),
                            }
                          : g;
                      })
                      .filter(
                        (g) => g.fields.length || g.choices?.length || ("head" in g && g.head),
                      )
                  : groups
              }
              resolved={shown?.workflow_id === workflow?.id ? shown?.resolved?.params : undefined}
              presets={workflow?.studio?.presets}
              presetOrder={presetNames(workflow?.studio)}
              presetHelp={presetHelp(workflow?.studio, all, raws)}
              presetScope={all}
              fields={fields}
              raws={raws}
              errors={errors}
              onChange={change}
              open={openKey}
              setOpen={setOpenKey}
              uploads={uploads}
              compact={video}
              grid={grid}
              stage1={stage1}
              familyTitle={
                palette?.groups.find((g) => g.family === workflow?.family)?.title ??
                (workflow?.source === "mine" ? undefined : workflow?.title)
              }
              voice={audio ? voiceCtx : undefined}
              blocks={formBlocks}
              valueBlocks={{ ...optionBlocks, ...valueBlocks }}
              addonOwner={modelList?.models.find((m) => m.family === workflow?.family)?.title}
              addonModel={workflow?.family}
              stageImage={
                shownTake?.kind === "image"
                  ? safeUrl(shownTake.thumb_url ?? shownTake.url)
                  : undefined
              }
              captionCard={(f) => {
                const raw = String(raws[f.key] ?? "");
                return (
                  <CaptionCard
                    key={f.key}
                    text={cardText(raw)}
                    set={!!raw.trim()}
                    onOpen={() =>
                      setCap(
                        openDraft(
                          raw,
                          shown?.workflow_id === workflow?.id
                            ? shown?.resolved?.texts?.["enhance.text"]
                            : undefined,
                          texts[0] ?? "",
                          capRefs.length > 0,
                          capPalette,
                        ),
                      )
                    }
                    onReset={() => change(f.key, "")}
                  />
                );
              }}
            />
          )}
          {asideView === "take" && shownTake && !code ? null : (
            <>
              {audio && !musical && <SpeechOutput take={rateTake} text={texts[0] ?? ""} />}
              {musical && (
                <SoundOutput
                  take={rateTake}
                  run={shown?.workflow_id === workflow?.id ? shown : undefined}
                  workflow={workflow}
                  gb={plan.gb}
                  video={
                    kind === "sound" && sourceSet && !!source?.param.accepts?.includes("video")
                  }
                />
              )}
            </>
          )}
        </aside>
      )}
      <Modal open={!!renamingTake} onClose={() => setRenamingTake(null)} title="Rename">
        {renamingTake && (
          <RenameForm
            title={renamingTake.title}
            onCancel={() => setRenamingTake(null)}
            onSave={async (title) => {
              const n = await ok(
                api.PATCH("/v1/studio/takes/{take_id}", {
                  params: { path: { take_id: renamingTake.id } },
                  body: { title },
                }),
              );
              setTakes((list) => list.map((x) => (x.id === n.id ? n : x)));
              setRenamingTake(null);
            }}
          />
        )}
      </Modal>
      {lib.node}
    </>
  );
}

/** A media param's raw holds a take. */
const isRefRaw = (v: Raw | undefined) => !!v && typeof v === "object" && "take_id" in v;

/** A video workflow's name in the top bar: "LTX-2.5 · Text to video", the family then the rest of the title, or the
 * action when it says more ("LTX-2.5 · Retake a section", docs/mock/VideoSource.dc.html); else the title. */
export function videoTitle(w: Pick<S<"Workflow">, "title" | "action">, family?: string) {
  if (!family || !w.title.startsWith(family + " ")) return w.title;
  const rest = w.title.slice(family.length + 1);
  return `${family} · ${w.action?.startsWith(rest) ? w.action : rest}`;
}

/** The key of a workflow's seed param, if it has one. */
const seedKeyOf = (w?: S<"Workflow">) => w && fieldsOf(w).find((f) => f.param.type === "seed")?.key;

/** The run's size: its first output's, else what it asked of the canvas, else the workflow's. */
function sizeOf(run: Run, workflow?: S<"Workflow">) {
  const out = run.outputs[0];
  if (out?.width && out.height) return { w: out.width, h: out.height };
  const c = workflow && canvasOf(fieldsOf(workflow), {});
  if (!c) return null;
  const v = (f: Field, d: number) => Number(run.inputs[f.key] ?? d);
  return { w: v(c.width, c.w), h: v(c.height, c.h) };
}

/** The least a stage shrinks to in a short window (alpha.12 rows 39, 43): an audio take's player (sections, the
 * waveform at 56 px or more, the play row) under its top line needs 300 px; a picture scales to 180. */
export const stageMin = (audio: boolean) => (audio ? "min-h-[300px]" : "min-h-[180px]");

/** The stage: the take as large as fits (with its star), the run's state, or the empty-state headline. */
function Stage({
  run,
  take,
  workflow,
  onStar,
  onFull,
  onDrop,
  compare,
  onCompare,
  onExplain,
  onMenu,
  tabs,
  autoPlay,
  onRetry,
  hostLabel,
}: {
  /** a right-click on the take: its menu */
  onMenu?: (e: React.MouseEvent) => void;
  /** a failed run's Retry (docs/mock/ErrorStates.dc.html c2): a new run, same request and seed, in its place */
  onRetry?: () => void;
  /** a host as Run on names it ("Mac"), for a failure's plain words */
  hostLabel?: (host: string) => string;
  /** a run that gave a sound and the video with it (docs/mock/CreateMusicSound.dc.html 5b): Sound / Video with sound */
  tabs?: { label: string; on: boolean; onPick: () => void }[];
  /** the take menu's Play: the sound starts once shown */
  autoPlay?: boolean;
  run?: Run;
  take?: Take;
  workflow?: S<"Workflow">;
  onStar?: () => void;
  onFull: () => void;
  /** Compare's view, shown in place of the take while it is open */
  compare?: React.ReactNode;
  /** Compare and Explain run (docs/mock/Main.dc.html); absent: not offered for what is shown */
  onCompare?: () => void;
  onExplain?: () => void;
  /** takes a drop of images or dragged takes as references; absent: the workflow takes none */
  onDrop?: (dt: DataTransfer) => boolean;
}) {
  const [over, setOver] = useState(false);
  const library = useLibrary();
  const out = take ?? run?.outputs[0];
  // the prompt the run was made with: its input, else the workflow's (inputs hold only what differs)
  const text = workflow && fieldsOf(workflow).find((f) => f.param.type === "text");
  const prompt = take?.made_with?.prompt ?? (text && (run?.inputs[text.key] ?? text.initial));
  const size =
    take?.width && take.height ? { w: take.width, h: take.height } : run && sizeOf(run, workflow);
  const p = run?.progress;
  const node = run?.status === "running" && p ? nodeLabel(workflow, p.node) : "";
  // which output's video is playing (a new take shown starts paused)
  const outKey = out && ("key" in out ? out.key : out.id);
  const [playingKey, setPlayingKey] = useState<string | undefined>();
  const playing = !!outKey && playingKey === outKey;
  const videoRef = useRef<HTMLVideoElement>(null);
  // an audio take's badge: "seed 12 · 24 kHz mono" (docs/mock/CreateAudio.dc.html); music and sound with their
  // length and channels: "seed 31 · 2:10 · 44.1 kHz stereo" (CreateMusicSound.dc.html)
  const sound = out?.kind === "audio";
  const cls = take && soundOf(take);
  const musical = cls === "music" || cls === "sound";
  const outSeed = take?.made_with?.seed ?? (out && "seed" in out ? out.seed : undefined);
  const audioBadge =
    sound && (!run || run.status === "succeeded")
      ? [
          outSeed != null && `seed ${outSeed}`,
          // a dialogue's length and lines (docs/mock/CreateAudio.dc.html: "seed 7 · 0:09 · 3 lines")
          (out.audio?.cues?.length || musical) && out.audio && clock(out.audio.duration_s),
          out.audio?.cues?.length && `${out.audio.cues.length} lines`,
          soundText(out.audio),
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  const label = audioBadge
    ? audioBadge
    : !run
      ? take
        ? "Take"
        : ""
      : node && p
        ? [`${node} · step ${p.step} of ${p.of}`, p.phase].filter(Boolean).join(" · ")
        : run.status === "queued" && waitText(run)
          ? waitText(run)!.retry
            ? "Waiting for a runner…"
            : waitText(run)!.line
          : {
              queued: "Queued",
              running: "Starting",
              succeeded: "Take",
              failed: "Failed",
              cancelled: "Stopped",
            }[run.status];
  // a finished take's render time, low text (API 1.60; docs/mock/Main.dc.html "A finished take"): its own only, none
  // until the take is in (a run of several outputs has one per take)
  const took = label === "Take" || audioBadge ? renderTime(take?.made_with?.render_s) : "";
  // what a screen reader hears: the state and the node, not every step
  const said = node ? `Running ${node}` : label;
  return (
    <div
      // a picture's stage shrinks to 180 px (alpha.12 row 39); an audio take's to what its player needs (row 43)
      className={`panel relative ${stageMin(sound)} grow bg-inset ${over ? "outline-2 -outline-offset-4 outline-a1 outline-dashed" : ""}`}
      onContextMenu={onMenu}
      onDragOver={(e) => {
        if (!onDrop || !carriesImage(e.dataTransfer)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        setOver(false);
        if (onDrop?.(e.dataTransfer)) e.preventDefault();
      }}
    >
      {over && (
        <span className="absolute inset-x-0 bottom-4 z-10 text-center text-[13px] font-medium">
          Drop to add as a reference
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
      {(run || take) && (
        <div className="absolute inset-x-4 top-4 flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2">
            {tabs && (
              <span role="group" aria-label="Show" className="seg">
                {tabs.map((t) => (
                  <button
                    key={t.label}
                    type="button"

                    aria-pressed={t.on}
                    onClick={() => !t.on && t.onPick()}
                  >
                    {t.label}
                  </button>
                ))}
              </span>
            )}
            <span
              className={`mono flex items-center gap-2 rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px] ${run?.status === "failed" ? "text-bad" : ""}`}
            >
              {take?.code && <CodeMark />}
              {label}
              {took && (
                <span className="text-t2" title="Render time (start to file)">
                  {" "}
                  · {took}
                </span>
              )}
            </span>
          </span>
          <span className="flex items-center gap-2">
            {out?.kind === "video" && (
              <button
                type="button"
                aria-label={playing ? "Pause" : "Play"}
                title={playing ? "Pause" : "Play"}
                onClick={() => {
                  const v = videoRef.current;
                  if (v) void (v.paused ? v.play() : v.pause());
                }}
                className="bevel grid size-9 place-items-center rounded-lg border border-s5 bg-s2/90"
              >
                {playing ? (
                  <Pause size={16} aria-hidden className="fill-current" />
                ) : (
                  <Play size={16} aria-hidden className="fill-current" />
                )}
              </button>
            )}
            {take && !sound && (
              <button
                type="button"
                aria-label="Full screen"
                title="Full screen (F)"
                onClick={onFull}
                className="bevel grid size-9 place-items-center rounded-lg border border-s5 bg-s2/90"
              >
                <Maximize size={16} strokeWidth={1.75} aria-hidden />
              </button>
            )}
            {onCompare && (
              <button
                type="button"
                aria-pressed={!!compare}
                onClick={onCompare}
                className="bevel h-9 rounded-lg border border-s5 bg-s2/90 px-3 text-[13px] aria-pressed:bg-s5"
              >
                Compare
              </button>
            )}
            {onExplain && (
              <button
                type="button"
                onClick={onExplain}
                className="bevel h-9 rounded-lg border border-s5 bg-s2/90 px-3 text-[13px]"
              >
                Explain run
              </button>
            )}
            {size && (
              <span className="mono rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px] text-t2">
                {size.w} × {size.h}
              </span>
            )}
            {take && onStar && !sound && (
              <button
                type="button"
                aria-pressed={take.starred}
                onClick={onStar}
                className="bevel flex h-9 items-center gap-1.5 rounded-lg border border-s5 bg-s2/90 px-3 text-[13px]"
              >
                <Star
                  size={14}
                  aria-hidden
                  className={take.starred ? "fill-a1 text-a1" : undefined}
                />
                {take.starred ? "Starred" : "Star"}
              </button>
            )}
          </span>
        </div>
      )}
      <div
        className="absolute inset-x-6 top-[68px] bottom-6 flex items-center justify-center"
        style={{ containerType: "size" }}
      >
        {/* with neither, Create shows its empty screen, not the Stage */}
        {!run && !take ? null : compare ? (
          compare
        ) : out?.kind === "audio" ? (
          <WavePlayer
            key={outKey}
            url={safeUrl(out.url)}
            duration={out.audio?.duration_s}
            cues={out.audio?.cues}
            nameOf={(v) => speakerOf(library, v)}
            sections={out.audio?.sections}
            space={musical}
            autoPlay={autoPlay}
          />
        ) : out?.kind === "image" || out?.kind === "video" ? (
          <Media
            key={outKey}
            take={out}
            url={safeUrl(out.url)}
            alt={take?.title || (prompt ? String(prompt) : "The take")}
            videoRef={videoRef}
            onPlaying={(on) => setPlayingKey(on ? outKey : undefined)}
            className={`rounded-field object-contain ${out.kind === "video" ? "bg-black" : ""}`}
            // as large as fits the stage, keeping its aspect, so the corners round the picture itself
            style={
              size
                ? {
                    width: `min(100cqw, 100cqh * ${size.w / size.h})`,
                    aspectRatio: `${size.w} / ${size.h}`,
                  }
                : { maxWidth: "100%", maxHeight: "100%" }
            }
          />
        ) : !run ? (
          <span className="text-t2">{take?.kind}</span>
        ) : (
          <div
            className="flex max-h-full w-full max-w-[760px] flex-col items-center justify-center gap-1.5 rounded-field border border-dashed border-dash p-4 text-center text-t2"
            style={{ aspectRatio: size ? `${size.w} / ${size.h}` : "16 / 9" }}
          >
            {run.status === "failed" ? (
              <FailCard run={run} onRetry={onRetry} hostLabel={hostLabel} />
            ) : (
              <span className="text-[15px] font-medium text-t1">
                {isActive(run.status)
                  ? progressText(run)
                  : run.status === "cancelled"
                    ? "Stopped"
                    : "No output"}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Show details of the failed run whose card or menu asked for it (one at a time). */
const detailsStore = { id: "", subs: new Set<() => void>() };
const showDetails = (id: string) => {
  detailsStore.id = detailsStore.id === id ? "" : id;
  detailsStore.subs.forEach((f) => f());
};
const useDetails = () =>
  useSyncExternalStore(
    (f) => (detailsStore.subs.add(f), () => detailsStore.subs.delete(f)),
    () => detailsStore.id,
    () => "",
  );

/** A failed run on the stage (docs/mock/ErrorStates.dc.html c2): "This run stopped", one plain sentence from the raw
 * error, Show details (the raw text, mono, selectable, Copy) and Retry. A code shot's (docs/mock/CodeShots.dc.html
 * frame 7): its error as is ("Token budget spent", "Page error: …"), and Retry. */
function FailCard({
  run,
  onRetry,
  hostLabel,
}: {
  run: Run;
  onRetry?: () => void;
  hostLabel?: (host: string) => string;
}) {
  const open = useDetails() === run.id;
  const raw = failDetails(run);
  const code = !!run.code && !!run.error;
  return (
    <div className="fpanel" role="alert">
      <b className="ft">{code ? run.error : "This run stopped"}</b>
      {!code && <p>{failWords(run.error, hostLabel)}</p>}
      <div className="flex justify-end gap-2">
        {!code && (
          <button
            type="button"
            className="chip h-8 border border-s5 bg-transparent"
            aria-expanded={open}
            onClick={() => showDetails(run.id)}
          >
            Show details
          </button>
        )}
        {onRetry && (
          <button type="button" className="chip h-8 bg-a1 text-[var(--on1)]" onClick={onRetry}>
            <RefreshCw size={14} strokeWidth={1.75} aria-hidden />
            Retry
          </button>
        )}
      </div>
      {open && !code && (
        <div className="raw">
          <pre className="mono">{raw}</pre>
          <button
            type="button"
            className="chip h-7 bg-s4"
            onClick={() => void navigator.clipboard?.writeText(raw)}
          >
            <Copy size={14} strokeWidth={1.75} aria-hidden />
            Copy
          </button>
        </div>
      )}
    </div>
  );
}

/** The run's progress: one piece per working node (done with its time, active with its bar, pending), the time
 * left and Stop. */
function RunStrip({
  run,
  workflow,
  track,
  onCancel,
  paused,
}: {
  run: Run;
  workflow: S<"Workflow">;
  track?: RunTrack;
  onCancel: () => void;
  /** live updates paused (ErrorStates d): the chip, a click tries the stream now; hidden while the banner shows */
  paused?: (() => void) | null;
}) {
  const p = run.progress;
  const wait = waitText(run);
  const down = useHealth().down;
  return (
    <div
      role="group"
      aria-label="Run progress"
      className="flex shrink-0 flex-wrap items-center gap-2 text-[13px]"
    >
      {/* c1, e: the run waits (its runner stopped and it tries again, or others are ahead of it) */}
      {wait && (
        <span className="step wait" role="status">
          {wait.retry ? (
            <LoaderCircle size={14} className="spin" aria-hidden />
          ) : (
            <Clock3 size={14} aria-hidden />
          )}
          {wait.line}
        </span>
      )}
      {segments(workflow, run, track)
        // a code shot's steps are its phases (docs/mock/CodeShots.dc.html frames 2-4): no Saving, and Sound only
        // when it has sound (plan 59 phase 6)
        .filter(
          (s) => !run.code || (s.key !== SAVING && (!!run.code.sound || !s.key.endsWith(":sound"))),
        )
        .map((s) =>
          run.code && s.state === "active" && run.code.step === "wait" ? (
            <span key={s.key} className="step wait" aria-current="step">
              {codeStepText(run, s.title, "")}
            </span>
          ) : run.code && s.state === "done" && s.key.endsWith(":fix") && run.code.round > 0 ? (
            <span key={s.key} className="step">
              <Check size={14} strokeWidth={2.5} className="text-a1" aria-label="done" />
              {s.title}
              <span className="mono text-t2">{run.code.round} / 3</span>
            </span>
          ) : s.state === "done" ? (
            <span key={s.key} className="step">
              <Check size={14} strokeWidth={2.5} className="text-a1" aria-label="done" />
              {s.title}
              {s.seconds != null && (
                <span className="mono text-t2">
                  {s.seconds >= 60 ? clock(s.seconds) : `${s.seconds.toFixed(1)} s`}
                </span>
              )}
            </span>
          ) : s.state === "active" && p ? (
            <span
              key={s.key}
              className="step gap-2.5 border border-s5 bg-s2 font-medium"
              aria-current="step"
            >
              {run.code
                ? codeStepText(run, s.title, s.key.split(":")[1] ?? "")
                : s.bar
                  ? s.title
                  : `${s.title}…`}
              {s.bar && (
                <>
                  <span
                    role="progressbar"
                    aria-label={`${s.title} progress`}
                    aria-valuemin={0}
                    aria-valuemax={p.of}
                    aria-valuenow={p.step}
                    className="block h-1 w-[120px] rounded-[2px] bg-s5"
                  >
                    <span
                      className="block h-1 rounded-[2px] bg-a1 transition-[width]"
                      style={{ width: `${fraction(run) * 100}%` }}
                    />
                  </span>
                  <span className="mono font-normal">
                    {p.step} / {p.of}
                  </span>
                </>
              )}
            </span>
          ) : (
            <span
              key={s.key}
              className={`step text-t2 ${s.state === "stopped" || s.state === "bypassed" ? "line-through" : ""}`}
            >
              {s.title}
              {s.state === "pending" && s.steps != null && (
                <span className="mono">{s.steps} steps</span>
              )}
            </span>
          ),
        )}
      <div className="grow" />
      {paused && !down && isActive(run.status) && (
        <button
          type="button"
          className="live"
          role="status"
          title="Progress may be behind. It catches up when the connection is back."
          onClick={paused}
        >
          <WifiOff size={14} aria-hidden />
          Live updates paused · retrying
        </button>
      )}
      {run.code
        ? codeRunLine(run) && <span className="mono text-t2">{codeRunLine(run)}</span>
        : etaText(run) && <span className="mono text-t2">{etaText(run)}</span>}
      {isActive(run.status) && (
        <button
          type="button"
          className="bevel h-9 rounded-lg border border-s5 px-3 text-[13px]"
          onClick={onCancel}
        >
          Stop
        </button>
      )}
    </div>
  );
}

/** A step's run report (a JSON object with total_s or peak_gb, e.g. LTX's upscale): its stats, not raw JSON
 * (owner, 2026-12-08: "what is this", "yes do that"); null for any other text. */
export function stepReport(text: string): { line: string; rows: [string, string][] } | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(text);
  } catch {
    return null;
  }
  if (!r || typeof r !== "object" || Array.isArray(r) || (r.total_s == null && r.peak_gb == null))
    return null;
  const t = (v: unknown) => {
    const n = Math.round(Number(v));
    return n >= 60 ? `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}` : `${n} s`;
  };
  const gb = (v: unknown) => `${Number(v).toFixed(1)} GB`;
  const line = [
    r.total_s != null && t(r.total_s),
    r.peak_gb != null && `peak ${gb(r.peak_gb)}`,
    typeof r.device === "string" && r.device,
  ]
    .filter(Boolean)
    .join(" · ");
  const pairs = (o: unknown, f: (v: unknown) => string) =>
    o && typeof o === "object"
      ? Object.entries(o)
          .map(([k, v]) => `${k} ${f(v)}`)
          .join(" · ")
      : "";
  const rows: [string, string][] = [];
  const time = pairs(r.seconds, t);
  if (time) rows.push(["Time", time]);
  const mem = pairs(r.peaks_gb, gb);
  if (mem) rows.push(["Memory", mem]);
  const size = Array.isArray(r.size) ? r.size.join("×") : "";
  const shape = [size, r.frames != null && `${r.frames} frames`].filter(Boolean).join(" · ");
  if (shape) rows.push(["Made", shape]);
  return { line, rows };
}

/** The texts the runner wrote that the user did not (`Run.resolved.texts`: an enhancer's prompt), each under its
 * node's title, one line until opened (docs/mock/CreateEnhance.dc.html); a step's run report as its stats. */
function ResolvedTexts({
  run,
  workflow,
  onEdit,
}: {
  run: Run;
  workflow: S<"Workflow">;
  /** an Enhance caption's Edit (Ideogram, IdeogramAdvanced A1): opens the caption editor with it */
  onEdit?: (text: string) => void;
}) {
  return Object.entries(run.resolved?.texts ?? {}).map(([path, text]) => {
    const node = path.split(".")[0];
    const title = workflow.node_schemas[workflow.nodes[node]?.kind]?.title ?? node;
    const rep = stepReport(text);
    if (rep)
      return (
        <details
          key={path}
          aria-label={title}
          className="shrink-0 rounded-xl border border-s3 bg-s1 px-3.5 py-2.5 text-[13px]"
        >
          <summary className="flex cursor-pointer list-none items-baseline gap-2">
            <span className="heading shrink-0">{title}</span>
            <span className="mono min-w-0 truncate text-[var(--t1b)]">{rep.line}</span>
          </summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {rep.rows.map(([k, v]) => (
              <Fragment key={k}>
                <dt className="text-t2">{k}</dt>
                <dd className="mono m-0 text-[var(--t1b)]">{v}</dd>
              </Fragment>
            ))}
          </dl>
        </details>
      );
    return (
      <details
        key={path}
        aria-label={title}
        className="shrink-0 rounded-xl border border-s3 bg-s1 px-3.5 py-2.5 text-[13px]"
      >
        <summary className="flex cursor-pointer list-none items-baseline gap-2">
          <span className="heading flex shrink-0 items-center">
            {title}
            <Info>What it wrote and the model drew from; the take keeps your prompt.</Info>
          </span>
          <span className="min-w-0 grow truncate text-[var(--t1b)]">{text}</span>
          {onEdit && path === "enhance.text" && (
            <button
              type="button"
              className="chip sm bevel shrink-0"
              onClick={(e) => {
                e.preventDefault();
                onEdit(text);
              }}
            >
              Edit
            </button>
          )}
        </summary>
        <p className="mt-2 whitespace-pre-wrap text-[var(--t1b)]">{text}</p>
      </details>
    );
  });
}

/** The strip's label for a seed: a random seed is 16 digits, so the middle goes (the title keeps the whole). */
const seedLabel = (seed: number) => {
  const digits = String(seed);
  return `seed ${digits.length > 8 ? `${digits.slice(0, 4)}…${digits.slice(-3)}` : digits}`;
};

/** One take in the strip: its picture labelled by seed (or title), a star when starred. */
function TakeTile({
  take,
  current,
  onPick,
  pair,
}: {
  take: Take;
  current: boolean;
  onPick: () => void;
  /** a video made with its sound (docs/mock/CreateMusicSound.dc.html 5b): "▶ with sound" */
  pair?: boolean;
}) {
  const seed = take.made_with?.seed;
  const label = seed != null ? seedLabel(seed) : take.title;
  // music as a small album cover with its disc, sound and voice as an orb (frame 7, TakeTile in the Design System:
  // components/media.tsx Thumb's look, no badge), "seed 31 · 2:10" over it
  if (take.kind === "audio")
    return (
      <button
        type="button"
        aria-label={[
          seed != null ? `Take, seed ${seed}` : `Take, ${take.title}`,
          take.audio && clock(take.audio.duration_s),
          take.starred && "starred",
        ]
          .filter(Boolean)
          .join(", ")}
        aria-pressed={current}
        title={label}
        onClick={onPick}
        className={`ctile bevel mono relative grid h-[72px] w-28 shrink-0 overflow-hidden rounded-lg text-[11px] ${"border border-s5"}`}
      >
        <Thumb take={take} badge={false} className="absolute inset-0 size-full" />
        <span className="absolute bottom-1 left-1 max-w-[calc(100%-8px)] truncate rounded bg-s2/90 px-1 text-t1">
          {take.audio ? `${label} · ${clock(take.audio.duration_s)}` : label}
        </span>
        {take.starred && (
          <Star size={12} aria-hidden className="absolute top-1 right-1 fill-a1 text-a1" />
        )}
      </button>
    );
  if (pair)
    return (
      <button
        type="button"
        aria-label={`Take, ${label}, with sound${take.video ? `, ${secondsText(take.video.duration_s)}` : ""}`}
        aria-pressed={current}
        title={take.title}
        onClick={onPick}
        className={`ctile bevel mono relative flex h-[72px] w-28 shrink-0 flex-col justify-end overflow-hidden rounded-lg px-2 py-1.5 text-left text-[11px] text-t1 ${"border border-s5"}`}
        style={{ background: "linear-gradient(160deg, var(--s4), var(--s2))" }}
      >
        <Thumb
          take={take}
          badge={false}
          className="absolute inset-0 size-full opacity-60"
          imgClassName="size-full object-contain"
        />
        <span className="relative">▶ with sound</span>
      </button>
    );
  return (
    <button
      type="button"
      aria-label={[
        seed != null ? `Take, seed ${seed}` : `Take, ${take.title}`,
        take.video && secondsText(take.video.duration_s),
        take.starred && "starred",
      ]
        .filter(Boolean)
        .join(", ")}
      aria-pressed={current}
      title={label}
      onClick={onPick}
      draggable={take.kind === "image"}
      onDragStart={(e) => e.dataTransfer.setData(TAKE_MIME, take.id)}
      className={`ctile bevel mono relative grid h-[63px] w-28 shrink-0 place-items-center overflow-hidden rounded-lg bg-s1 text-[11px] text-t2 ${"border border-s5"}`}
    >
      <Thumb
        take={take}
        badge={false}
        className="size-full"
        imgClassName="size-full object-contain"
      />
      {take.code && take.video ? (
        // a code shot: the Code mark with its length (docs/mock/CodeShots.dc.html frame 4)
        <span className="absolute bottom-1 left-1">
          <CodeMark>{lengthText(Math.round(take.video.duration_s))}</CodeMark>
        </span>
      ) : (
        <span className="absolute bottom-1 left-1 max-w-[calc(100%-8px)] truncate rounded bg-s2/90 px-1 text-t1">
          {take.video ? `${label} · ${secondsText(take.video.duration_s)}` : label}
        </span>
      )}
      {take.starred && (
        <Star size={12} aria-hidden className="absolute top-1 right-1 fill-a1 text-a1" />
      )}
      {/* plan 65 (SV4): an SVG take's badge */}
      {isSvg(take) && <span className="svg-badge sm">SVG</span>}
    </button>
  );
}

/** A run in the strip that has no take to show: its picture labelled by seed, else its state. */
function RunTile({
  run,
  thumb,
  n,
  seedKey,
  current,
  onPick,
}: {
  run: Run;
  /** its output's take thumbnail, once that take is loaded; else the output itself */
  thumb?: string;
  n: number;
  seedKey?: string;
  current: boolean;
  onPick: () => void;
}) {
  const out = run.outputs[0];
  const asked = seedKey ? run.inputs[seedKey] : undefined;
  const seed = seedOf(run) ?? (typeof asked === "number" && asked >= 0 ? asked : undefined);
  const label = seed == null ? `take ${n}` : seedLabel(seed);
  const wait = waitText(run);
  const state =
    run.status === "running"
      ? progressText(run)
      : run.status === "succeeded"
        ? ""
        : run.status === "cancelled"
          ? "stopped"
          : run.status;
  // ErrorStates c1, c2, e: "Trying again · 2 of 2", "Waiting · 2 ahead", "Failed · seed 44"
  const look = wait ? "rtile wait" : run.status === "failed" ? "rtile failed" : "";
  return (
    <button
      type="button"
      aria-label={[seed != null ? `Take, seed ${seed}` : `Take ${n}`, state]
        .filter(Boolean)
        .join(", ")}
      aria-pressed={current}
      // a failed tile's title is its error; a going one has no ✕ (plan 21 25.3)
      title={
        run.status === "failed"
          ? failWords(run.error) === GENERIC_FAIL
            ? `This run stopped: ${run.error ?? "no error text"}`
            : `This run stopped. ${failWords(run.error)}`
          : wait
            ? wait.line
            : isActive(run.status)
              ? "Stop it first"
              : seed != null
                ? `seed ${seed}`
                : undefined
      }
      onClick={onPick}
      className={`bevel mono relative grid h-[63px] w-28 shrink-0 place-items-center overflow-hidden rounded-lg bg-s1 text-[11px] ${
        current ? "border-2 border-a1" : "border border-s5"
      } ${run.status === "failed" ? "text-bad" : "text-t2"} ${look}`}
    >
      {out ? (
        <>
          {thumb ? (
            <img
              src={safeUrl(thumb)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-contain"
            />
          ) : (
            <Thumb
              take={out}
              badge={false}
              className="size-full"
              imgClassName="size-full object-contain"
            />
          )}
          <span className="absolute bottom-1 left-1 rounded bg-s2/90 px-1 text-t1">
            {out.video ? `${label} · ${secondsText(out.video.duration_s)}` : label}
          </span>
        </>
      ) : (
        <span className="flex flex-col items-center">
          {wait ? (
            <>
              <span>{wait.tile[0]}</span>
              {wait.tile[1] && <span className="mono font-normal">{wait.tile[1]}</span>}
            </>
          ) : run.status === "failed" ? (
            <>
              <span>{incompleteSvg(run.error) ? "Incomplete SVG" : "Failed"}</span>
              <span className="mono font-normal">{label}</span>
            </>
          ) : (
            <>
              <span>{label}</span>
              {state && <span>{state}</span>}
            </>
          )}
        </span>
      )}
    </button>
  );
}

/** A kind's glowing orb (docs/mock/Magic.dc.html Add dialog, CSS .ki in globals.css; KindTabs in the Design
 * System): Image a picture, Video a clapperboard, Voice a mic, Music a small black record, Sound wave bars. */
const KIND_ORB: Record<Kind, [string, typeof Mic | null]> = {
  image: ["k-image", ImageIcon],
  video: ["k-video", Clapperboard],
  voice: ["k-voice", Mic],
  music: ["", Music],
  sound: ["", AudioLines],
};
// the classes' orbs are not in globals.css (P0 put only their tokens in tokens.css): their colours inline
const ORB_STYLE: Partial<Record<Kind, React.CSSProperties>> = {
  // a note on the kind's colour, like the others (owner, 2026-12-08: "music is muted right now ... better icon")
  music: { ["--k" as string]: "var(--kind-music)" },
  sound: { ["--k" as string]: "var(--kind-sound)" },
};

function KindOrb({ kind }: { kind: Kind }) {
  const [cls, Icon] = KIND_ORB[kind];
  return (
    <i className={`ki ${cls}`} aria-hidden="true" style={ORB_STYLE[kind]}>
      {Icon && <Icon size={12} stroke="#14201a" strokeWidth={2} />}
    </i>
  );
}

/** The kind tabs (Image, Video, Voice, Music, Sound): which kind's workflows the workflow chip offers. A `.seg` on
 * the header line, each tab its kind's orb alone, the name as its tooltip (owner, 2026-12-08: "use icons and tool tip
 * for name the icons we had before"; `.ks` in globals.css). */
function MediaSwitch({
  kinds,
  kind,
  onPick,
}: {
  kinds: Kind[];
  kind: Kind;
  onPick: (k: Kind) => void;
}) {
  return (
    <div role="tablist" aria-label="Output kind" className="seg ks shrink-0">
      {kinds.map((m) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={m === kind}
          aria-label={KIND_LABEL[m]}
          title={KIND_LABEL[m]}
          onClick={() => m !== kind && onPick(m)}
        >
          <KindOrb kind={m} />
        </button>
      ))}
    </div>
  );
}

/** The strip's "Use in…": a menu of the take's offers (GET …/takes/{id}/uses); choosing one opens its workflow
 * with the take in it. */
function UseIn({
  offers,
  onUse,
  video,
  seed,
  familyTitle,
}: {
  offers: S<"TakeOffer">[];
  onUse: (o: S<"TakeOffer">) => void;
  /** a video take's id: the menu also offers its Last / First frame in… (API 1.37, docs/mock/H3Options.dc.html) */
  video?: string;
  /** the take's seed: the header "Use seed 12 in…" (docs/mock/CreateAudio.dc.html, TakeActions.dc.html) */
  seed?: number | null;
  familyTitle: (family: string) => string;
}) {
  if (!offers.length && !video) return null;
  return (
    <>
      <button
        type="button"
        popoverTarget="use-in"
        // RedesignCreate S2: the take bar's lead action
        className="chip shrink-0 bg-a1 font-semibold text-on1 hover:bg-a1!"
        style={{ anchorName: "--use-in" } as React.CSSProperties}
      >
        Use in ›
      </button>
      <div
        id="use-in"
        popover="auto"
        role="menu"
        aria-label="Use in"
        className="pop w-64"
        style={
          {
            positionAnchor: "--use-in",
            positionArea: "bottom span-right",
            marginTop: 6,
          } as React.CSSProperties
        }
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between px-1 pb-1 text-[12px] text-t2">
            <span>{seed != null ? `Use ${seedLabel(seed)} in…` : "Use in…"}</span>
            <button
              type="button"
              aria-label="Close"
              className="grid size-6 place-items-center rounded-md"
              onClick={() => document.getElementById("use-in")?.hidePopover()}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          {offers.map((o) => (
            <button
              key={`${o.workflow_id} ${o.param}`}
              type="button"
              role="menuitem"
              aria-label={offerLabel(o)}
              className="flex items-center justify-between gap-3 rounded-field bg-s3 px-3 py-2 text-left text-[13px] hover:bg-s4"
              onClick={() => {
                document.getElementById("use-in")?.hidePopover();
                onUse(o);
              }}
            >
              <span className="font-semibold">{o.action ?? o.title}</span>
              <span className="mono text-[11px] text-t2">{familyTitle(o.family)}</span>
            </button>
          ))}
          {video && (
            <FrameIn
              key={video}
              takeId={video}
              className="rounded-field bg-s3 px-3 py-2 text-left text-[13px] hover:bg-s4"
              onUse={(o) => {
                document.getElementById("use-in")?.hidePopover();
                onUse(o);
              }}
            />
          )}
        </div>
      </div>
    </>
  );
}

/** Reuse's word on the take's elements: which changed, were renamed or deleted since (empty when all are current). */
function elementsNote(st: S<"ElementStatus">[]) {
  const said = st.flatMap((e) =>
    e.status === "deleted"
      ? [`@${e.handle} was deleted (the prompt's @${e.handle} is unknown now)`]
      : e.current_handle && e.current_handle !== e.handle
        ? [
            `@${e.handle} is @${e.current_handle} now (the prompt's @${e.handle} no longer names it)`,
          ]
        : e.status === "changed"
          ? [`@${e.handle} was edited: a new run uses it as it is now`]
          : [],
  );
  return said.length ? `Since this take: ${said.join("; ")}.` : "";
}

/** An audio workflow's Output section (docs/mock/CreateAudio.dc.html): the shown take's sound, and the length the
 * text comes to at 15 characters a second (contracts/README.md, Voices: `speech_seconds`). */
function SpeechOutput({ take, text }: { take?: Take; text: string }) {
  const rate = take?.kind === "audio" ? take.audio?.sample_rate : undefined;
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const chars = [...text].length;
  if (!rate && !words) return null;
  return (
    <section aria-labelledby="sec-output" className="flex flex-col gap-2">
      <h2 id="sec-output" className="heading">
        Output
      </h2>
      {rate && (
        <div className="flex justify-between gap-2.5 text-[13px]">
          <span>Sound</span>
          <span className="mono text-[12px] text-t2">
            {+(rate / 1000).toFixed(1)} kHz · mono · wav
          </span>
        </div>
      )}
      {words > 0 && (
        <div className="flex justify-between gap-2.5 text-[13px]">
          <span>Length</span>
          <span className="mono text-[12px] text-t2">
            ≈ {clock(chars / 15)} from {words} word{words === 1 ? "" : "s"}
          </span>
        </div>
      )}
    </section>
  );
}

/** Music's and Sound's last blocks in the drawer (docs/mock/CreateMusicSound.dc.html frames 1, 4, 5): the plan the
 * run's planner wrote (`resolved.texts`, the line "90 BPM · A minor · 4/4 · 2:10 · en"), then Output: the sound
 * ("44.1 kHz · stereo · wav"), a video take when it is matched to one, the planned memory and the speed of the last
 * take ("30 s of song in ≈ 2:30"). */
function SoundOutput({
  take,
  run,
  workflow,
  gb,
  video,
}: {
  take?: Take;
  run?: Run;
  workflow?: S<"Workflow">;
  gb: number | null;
  video: boolean;
}) {
  const texts = Object.entries(run?.resolved?.texts ?? {});
  const a = take?.audio;
  const song = take?.sound === "music";
  const speed =
    a && take.made_with?.render_s
      ? song
        ? `30 s of song in ≈ ${clock((take.made_with.render_s / a.duration_s) * 30)}`
        : `${Math.round(a.duration_s)} s of sound in ≈ ${take.made_with.render_s < 60 ? `${take.made_with.render_s} s` : clock(take.made_with.render_s)}`
      : "";
  const row = (label: string, value: string) => (
    <div className="flex justify-between gap-2.5 text-[13px]">
      <span>{label}</span>
      <span className="mono text-right text-[12px] text-t2">{value}</span>
    </div>
  );
  return (
    <>
      {texts.length > 0 && workflow && (
        <section aria-labelledby="sec-plan" className="flex flex-col gap-2">
          <h2 id="sec-plan" className="heading">
            Plan
          </h2>
          {texts.map(([path, text]) => (
            <p
              key={path}
              className="m-0 rounded-xl bg-s1 px-3 py-2.5 text-[13px] whitespace-pre-wrap text-[var(--t1b)]"
            >
              {text}
            </p>
          ))}
        </section>
      )}
      {(a || gb != null || video) && (
        <section aria-labelledby="sec-output" className="flex flex-col gap-2">
          <h2 id="sec-output" className="heading">
            Output
          </h2>
          {a?.sample_rate &&
            row(
              "Sound",
              `${soundText(a).replace(" kHz ", " kHz · ")} · ${audioFormat(take!.content_type)}`,
            )}
          {video && row("Video", "a new take")}
          {gb != null && row("Memory", `≈ ${+gb.toFixed(1)} GB`)}
          {speed && row("Speed", speed)}
        </section>
      )}
    </>
  );
}
