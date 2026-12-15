"use client";
// The Timeline screen (docs/mock/Timeline.dc.html, its dialogs in TimelineDialogs.dc.html; plan 11-timeline 15): the
// sequence bar (switcher, size · rate · length, cast and look defaults, undo / redo, New sequence, Export with its
// plan), the player (preview across cuts, nothing rendered), New shot docked, the lanes and the clip inspector.
// Every edit is lib/timeline's `apply` drawn at once, then its op saved through POST …/edits with the revision it
// was made on (plan 24 28.8 A; the server's answer replaces the draft); a 409 reloads, says so and re-applies the
// edit to the new revision once.
import { isCode, isCodeTake } from "@/lib/code";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStoredFlag } from "@/lib/hydrated";
import {
  ArrowRight,
  ArrowUpDown,
  AudioLines,
  Power,
  Undo2,
  Redo2,
  ChevronDown,
  Unlink,
  Brackets,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clapperboard,
  Film,
  Flag,
  FoldHorizontal,
  ListPlus,
  Magnet,
  Maximize2,
  Mic,
  MousePointer2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Scissors,
  Space,
  Sparkles,
  Trash2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
  MoreHorizontal,
  type LucideIcon,
  Download,
} from "lucide-react";
import {
  key,
  levelItem,
  menuGroups,
  mod,
  openMenu,
  type Item,
  type MenuItem,
} from "@/components/context-menu";
import { RevoiceDialog, RevoiceIcon, useRevoiceFlows } from "@/components/gallery/revoice";
import { clipRevoiceOff } from "@/lib/revoice";
import { UpscaleDialog, UpscaleIcon, useUpscaleFlows } from "@/components/gallery/upscale";
import { clipUpscaleOff } from "@/lib/upscale";
import { FullScreen } from "@/components/media";
import { DipWarn, DuckRow, clipFadeItems, sText } from "@/components/fades";
import { EditorSkeleton, ErrorNote, Modal, Toast } from "@/components/kit";
import { FIT_LABEL, OffBadge } from "@/components/fit";
import { ActionsNote, ClipActions } from "@/components/timeline/actions";
import { timelineTools } from "@/components/timeline/assistant";
import { useTimelineEdits } from "@/components/timeline/use-timeline-edits";
import { playingFills, useSlowmo } from "@/components/timeline/slowmo";
import { filling, useFillWatch } from "@/lib/slowmo";
import { until, useScreenTools } from "@/components/assistant/tools";
import { useLibraryDialog } from "@/components/assistant/library";
import { markRange, rangeInTake, removeTrack } from "@/lib/source";
import { ElementsPicker } from "@/components/create/elements";
import { LooksPicker } from "@/components/create/looks";
import { GalleryPicker } from "@/components/gallery/picker";
import { Lanes, MARKER_COLORS, clipText, shotName, type LaneAt } from "@/components/timeline/lanes";
import { ShortcutSheet, SlipSource, ToolRow, toolItems } from "@/components/timeline/tools";
import { ShotComposer, type ShotSlot } from "@/components/timeline/shot";
import { FitTime, SequenceSettings, fitSpeedRows } from "@/components/timeline/sequence";
import { FrameIn } from "@/components/create/frame-in";
import { LineComposer } from "@/components/timeline/line";
import { VoicePicker, type VoiceCtx } from "@/components/create/voices";
import { speakerOf } from "@/components/create/dialogue";
import { useTakes, useUses } from "@/lib/take-cache";
import { offerLabel } from "@/lib/source";
import Link from "next/link";
import { lastTimeline, rememberTimeline } from "@/components/timeline/add";
import { BatchLink, Export, NewSequence, Rerender, Sequences } from "@/components/timeline/dialogs";
import { api, editTimeline, getTimeline, message, ok, type S } from "@/lib/api";
import { audioDownloadItem } from "@/lib/audio-download";
import { safeUrl } from "@/lib/format";
import { lastPreset } from "@/lib/export-settings";
import { useLibrary, useLooks, useVoices } from "@/lib/library";
import { MAX_LOOKS, chosenFrom, type Chosen } from "@/lib/looks";
import { failWords, followSession, renderTime } from "@/lib/runs";
import { firstHint } from "@/components/create/sessions";
import { Preview } from "@/lib/timeline-preview";
import { objectFit } from "@/lib/magic";
import {
  DUCK_DB,
  FADE_MAX,
  Grid,
  apply,
  clipAt,
  cuts,
  detachedOf,
  factsOf,
  frameAt,
  kindOf,
  lenOf,
  madeAt,
  newId,
  sizeText,
  xfade,
  shortTime,
  span,
  timecode,
  type Clip,
  type MarkerColor,
  type Norm,
  type Op,
  type Track,
  retitled,
  say,
  sayProblems,
  shotBusy,
  type FormSlot,
  type Want,
} from "@/lib/timeline";
import {
  MERGE_MS,
  keyOf,
  merge,
  shuttle,
  signed,
  spanText,
  sticky,
  zoomBounds,
  type KeyId,
  type Tool,
} from "@/lib/timeline-tools";
import { takeActions, takeGroups, TakeButtons } from "@/components/take/dialogs";

type Timeline = S<"Timeline">;

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/** The V1 clip ids and the audio-track clips linked to each (plan 23 §27.5: selecting either selects both). */
function linkedTo(d: Norm, cid: string): string[] {
  const audio = d.tracks.slice(1).flatMap((t) => t.clips);
  const v1 = d.tracks[0].clips.some((c) => c.id === cid)
    ? cid
    : audio.find((c) => c.id === cid)?.link;
  if (!v1) return [cid];
  return [
    cid,
    ...[v1, ...audio.filter((c) => c.link === v1).map((c) => c.id)].filter((x) => x !== cid),
  ];
}

/** Whether the Timeline's side panel is closed ("0"), in this browser (alpha.5 item 11). */
const PANEL = "timeline-side-panel";
/** What a menu opened in the clip inspector: Make shot, Use in…, a frame's Use in (first, last), an offer's form
 * (`offer:<workflow> <param>`). */
type Opened = string | null;

/** The editor; `id` is the sequence to open (else the one opened last, else the newest). */

/** A lane thing's menu (menuFor): what openMenu shows, what runs once it is open, the items with offers. */
type LaneMenu = { title: string; items: Item[]; then?: () => void; load?: () => Promise<Item[]> };
export function TimelineEditor({ id }: { id?: string }) {
  const router = useRouter();
  const [tl, setTl] = useState<Timeline | null>(null);
  const [none, setNone] = useState(false);
  const [draft, setDraft] = useState<Norm | null>(null);
  const [dragOp, setDragOp] = useState<Op | null>(null);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [unplayable, setUnplayable] = useState<string[]>([]);
  const [sel, setSel] = useState<string[]>([]);
  const [track, setTrack] = useState<string | null>(null);
  const [ppsRaw, setPpsRaw] = useState(40);
  // the tools (plan 23): the active tool, snapping (N), hover scrub (⇧S, on by default: owner point 7), the sheet
  const [tool, setTool] = useState<Tool>("select");
  const [snap, setSnap] = useState(true);
  const [scrub, setScrub] = useState(true);
  const [sheet, setSheet] = useState(false);
  // the side panel on the right (alpha.5 item 11): open by default, a closed one remembered in this browser ("0");
  // selecting a clip or a track while it is closed opens it
  const [panel, setPanel, setPanelState] = useStoredFlag(PANEL);
  const [picked, setPicked] = useState({ sel, track });
  if (picked.sel !== sel || picked.track !== track) {
    setPicked({ sel, track });
    if (!panel && (sel.length || track)) setPanelState(true);
  }
  // the visible track width (px), the live region's last edit, the selected marker
  const [viewW, setViewW] = useState(0);
  const [said, setSaid] = useState("");
  const [marker, setMarker] = useState<string | null>(null);
  const [notice, setNotice] = useState<React.ReactNode>("");
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<
    "list" | "new" | "export" | "rerender" | "cast" | "look" | "settings" | null
  >(null);
  // 1.113 (ClipFit frame 2b): the toast after Sequence settings' Apply; its Undo is the canvas edit's only while that
  // edit is still the latest (rev: the revision it was made on)
  const [setToast, setSetToast] = useState<{ now: string; rev: number } | null>(null);
  // API 1.123 (Revoice frame 3d): Revoice… on a V1 clip opens the dialog on its take; the new take's toast offers
  // Use on clip (the replace edit, never a silent one)
  const revoiceFlows = useRevoiceFlows();
  const [revoicing, setRevoicing] = useState<{
    clip: string;
    shot: string;
    take: S<"Take">;
  } | null>(null);
  const [rvToast, setRvToast] = useState<{ clip: string; shot: string; take_id: string } | null>(
    null,
  );
  // API 1.124 (Upscale frame 3C): Upscale… on a V1 clip (the sequence's canvas first); the toast's Use on clip and Show
  const upscaleFlows = useUpscaleFlows();
  const [upscaling, setUpscaling] = useState<{
    clip: string;
    shot: string;
    take: S<"Take">;
  } | null>(null);
  const [upToast, setUpToast] = useState<{ clip: string; shot: string; take: S<"Take"> } | null>(
    null,
  );
  const [upShown, setUpShown] = useState<S<"Take"> | null>(null);
  // Re-render at W × H: the clips made at another size (1.113, `size`)
  const [sizeClips, setSizeClips] = useState<string[] | null>(null);
  // the gallery picker: for a track (V1 pictures, an audio track sound), or null: every kind, each to its own track
  const [picker, setPicker] = useState<{ track: string | null } | null>(null);
  const [shot, setShot] = useState<ShotSlot | null>(null);
  // New line docked at the playhead (API 1.32); what a clip's menu opened in the inspector
  const [line, setLine] = useState(false);
  const [opened, setOpened] = useState<Opened>(null);
  // plan 62 S9: the side panel's tab (a pick shows Inspect)
  const [side, setSide] = useState<"inspect" | "add">("inspect");
  const [prevPick, setPrevPick] = useState("");
  const pick = `${sel.join()}|${track ?? ""}|${marker ?? ""}`;
  if (pick !== prevPick) {
    setPrevPick(pick);
    if (pick !== "||") setSide("inspect");
  }
  // New line opened from a menu: at the pointer's time, on its track (null: the playhead, lineTrack)
  const [lineAt, setLineAt] = useState<{ at: number; track: string } | null>(null);
  const [voiceTake, setVoiceTake] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [workflows, setWorkflows] = useState<S<"Workflow">[]>([]);
  const [runProgress, setRunProgress] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<S<"ExportPlan"> | null>(null);
  const [recent, setRecent] = useState<S<"Take">[]>([]);
  // the range marked on the sequence (Mark in / Mark out, sequence seconds): what a take action works on
  const [range, setRange] = useState<[number, number] | null>(null);
  // the audio track whose removal waits for the confirm (it has clips)
  const [removing, setRemoving] = useState<string | null>(null);
  const library = useLibrary();
  const looks = useLooks();
  // what the assistant asked of a docked form (New shot, a take action, New line), and that form once open
  const [ask, setAsk] = useState<Want | null>(null);
  const form = useRef<FormSlot>(null);
  const setForm = useCallback((f: FormSlot) => {
    form.current = f;
  }, []);
  const lib = useLibraryDialog();

  const tlRef = useRef<Timeline | null>(null);
  useLayoutEffect(() => {
    tlRef.current = tl;
  }, [tl]);
  const pv = useRef<Preview | null>(null);

  // ------------------------------------------------------------------ loading
  const open = useCallback(async (want?: string) => {
    try {
      let tid = want;
      if (!tid) {
        const { timelines } = await ok(api.GET("/v1/studio/timelines"));
        tid = (timelines.find((t) => t.id === lastTimeline()) ?? timelines[0])?.id;
      }
      if (!tid) {
        setTl(null);
        setNone(true);
        return;
      }
      const t = await getTimeline(tid);
      rememberTimeline(t.id);
      tlRef.current = t;
      setError("");
      setNone(false);
      setTl(t);
      setDraft(null);
      setSel([]);
      setTrack(null);
      setShot(null);
      pv.current?.seek(0);
    } catch (e) {
      setError(message(e));
    }
  }, []);
  // every state change of `open` comes after an await: a then keeps the effect itself free of them
  useEffect(() => void Promise.resolve(id).then(open), [id, open]);
  const goTo = (tid: string) => {
    router.replace(`/timeline?t=${encodeURIComponent(tid)}`);
    void open(tid);
  };

  useEffect(() => {
    // plan 70: with those on an off model (`off`: a clip's own workflow is still found); pickers leave them out
    ok(api.GET("/v1/studio/workflows", { params: { query: { off: "include" } } }))
      .then((r) => setWorkflows(r.workflows.filter((x) => !isCode(x))))
      .catch(() => undefined);
    ok(api.GET("/v1/studio/takes", { params: { query: { limit: 3 } } }))
      .then((r) => setRecent(r.takes.filter((x) => x.kind !== "audio")))
      .catch(() => undefined);
  }, []);

  // ------------------------------------------------------------------ the document shown
  const facts = useMemo(() => (tl ? factsOf(tl.takes) : {}), [tl]);
  const base: Norm | null = draft ?? tl;
  const doc: Norm | null = useMemo(() => {
    if (!base || !dragOp) return base;
    const r = apply(base, dragOp, facts);
    return "document" in r ? r.document : base;
  }, [base, dragOp, facts]);
  const g = doc ? new Grid(doc.target) : null;
  const urls = useMemo(
    () => Object.fromEntries(Object.entries(tl?.takes ?? {}).map(([k, t]) => [k, safeUrl(t.url)])),
    [tl],
  );
  useEffect(() => {
    // 1.113: each picture fits the frame by its own fit, else the sequence's (absent: contain)
    if (pv.current && doc)
      pv.current.fitOf = (id, own) =>
        objectFit(
          { ...doc.target, fit: own ?? doc.target.fit ?? "contain" },
          tlRef.current?.takes[id]?.width,
          tlRef.current?.takes[id]?.height,
        );
    if (pv.current) pv.current.fills = playingFills(doc, tl); // 1.168: Slow-mo
    if (doc) pv.current?.setDoc(doc, facts, urls);
  }, [doc, facts, urls, tl]);
  const stage = useCallback((el: HTMLDivElement | null) => {
    if (el && !pv.current)
      pv.current = new Preview(el, setFrame, (s) => {
        setPlaying(s.playing);
        setUnplayable(s.unplayable);
      });
    if (!el) {
      pv.current?.destroy();
      pv.current = null;
    }
  }, []);

  // ------------------------------------------------------------------ edits
  // the last notice an edit set (a refusal: "The clip would overlap…"), read by the Assistant's press (plan 46)
  const noticeRef = useRef("");
  const editNotice = useCallback((n: React.SetStateAction<React.ReactNode>) => {
    noticeRef.current = typeof n === "string" ? n : "";
    setNotice(n);
  }, []);
  const { queueRef, reload, commit, server } = useTimelineEdits({
    tlRef,
    setTl,
    draft,
    setDraft,
    facts,
    setNotice: editNotice,
    setError,
    setSaid,
  });
  // API 1.168 (Slow-mo): an edit that slows a V1 video clip asks how to fill first
  const slow = useSlowmo({ tl, base, facts, commit, reload, setError });
  // alpha.18 row 8: a fill of a slowed clip's take started from another session (a board's, the fill route's)
  useFillWatch(
    (tl?.tracks[0]?.clips ?? []).flatMap((c) => (c.frames && c.take_id ? [c.take_id] : [])),
    reload,
  );
  const commitSlow = (op: Op) => {
    if (!slow.guard(op)) commit(op);
  };

  const undo = (redo = false) =>
    server((t) =>
      ok(
        api.POST(
          redo
            ? "/v1/studio/timelines/{timeline_id}/redo"
            : "/v1/studio/timelines/{timeline_id}/undo",
          {
            params: { path: { timeline_id: t.id } },
            body: { revision: t.revision },
          },
        ),
      ),
    );
  const addClips = (takeIds: string[], to = "V1") =>
    takeIds.length &&
    server((t) =>
      ok(
        api.POST("/v1/studio/timelines/{timeline_id}/clips", {
          params: { path: { timeline_id: t.id } },
          body: { take_ids: takeIds, ...(to !== "V1" && { track: to }) },
        }),
      ),
    );
  const patch = (body: S<"TimelinePatch">) =>
    tl &&
    ok(
      api.PATCH("/v1/studio/timelines/{timeline_id}", {
        params: { path: { timeline_id: tl.id } },
        body,
      }),
    )
      .then((t) => setTl((cur) => (cur ? { ...cur, name: t.name, defaults: t.defaults } : t)))
      .catch((e) => setError(message(e)));

  // ------------------------------------------------------------------ shots: progress and fills
  // V1's shots and (1.32) the audio tracks' lines
  const shots = (tl?.tracks ?? []).flatMap((t) => t.clips).filter(shotBusy);
  const live = shots.length > 0 || filling(tl?.fills); // 1.168: a fill renders
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => void reload().catch(() => undefined), 3000);
    return () => clearInterval(t);
  }, [live, reload]);
  // the model that just named the sequence: "named by Qwen3.8" under the name, once per browser (as Create)
  const [hint, setHint] = useState("");
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(""), 6000);
    return () => clearTimeout(t);
  }, [hint]);
  const session = tl?.session_id;
  // API 1.76: an untitled sequence is named from its first prompt (then perhaps by the namer): its session says so.
  // ponytail: a prompt-named sequence with naming off keeps this stream open; close it on a timer if that ever costs
  const naming = tl?.title_source === "default" || tl?.title_source === "prompt";
  useEffect(() => {
    if (!session || (!live && !naming)) return;
    return followSession(session, (e) => {
      if (e.type === "session") {
        const cur = tlRef.current;
        const next = cur && retitled(cur, e.data);
        if (!next) return;
        tlRef.current = next;
        setTl((t) =>
          t && t.id === next.id
            ? { ...t, name: next.name, title_source: next.title_source, named_by: next.named_by }
            : t,
        );
        if (next.title_source === "model" && next.named_by && firstHint()) setHint(next.named_by);
        return;
      }
      if (e.type === "progress")
        setRunProgress((p) => ({
          ...p,
          [e.run_id]: `${e.data.phase ?? "Sample"} ${e.data.step} / ${e.data.of}`,
        }));
      if (e.type === "status" && ["succeeded", "failed", "cancelled"].includes(e.data.status))
        void reload().catch(() => undefined);
    });
  }, [session, live, naming, reload]);
  const progress = useMemo(
    () =>
      Object.fromEntries(
        shots.flatMap((c) =>
          c.shot?.run_id && runProgress[c.shot.run_id] ? [[c.id, runProgress[c.shot.run_id]]] : [],
        ),
      ),
    [shots, runProgress],
  );

  // ------------------------------------------------------------------ the export plan (the Assistant reads it)
  const rev = tl?.revision;
  const tid = tl?.id;
  const w = tl?.target.width;
  const h = tl?.target.height;
  const shape = useMemo(() => (w && h ? { width: w, height: h } : undefined), [w, h]);
  const exporting = dialog === "export";
  useEffect(() => {
    if (!tid) return;
    const t = setTimeout(() => {
      ok(
        api.POST("/v1/studio/timelines/{timeline_id}/export/plan", {
          params: { path: { timeline_id: tid } },
          // the last preset (alpha.11 row 10); the Assistant reads this plan
          body: { revision: rev, settings: { preset: lastPreset(shape) } },
        }),
      )
        .then(setPlan)
        .catch(() => undefined);
    }, 400);
    return () => clearTimeout(t);
    // exporting: the dialog may have saved another preset; plan again when it closes
  }, [tid, rev, shape, exporting]);

  // ------------------------------------------------------------------ selection and helpers
  const all = doc?.tracks.flatMap((t, ti) => t.clips.map((c) => ({ c, ti, t }))) ?? [];
  const selected = all.filter((x) => sel.includes(x.c.id));
  // one clip, or one clip and its linked ones (selected together, plan 23 §27.5): the first is the one clicked
  const linkedSel =
    !!doc && sel.length > 1 && sameSet(sel, linkedTo(doc, sel[0]))
      ? selected.find((x) => x.c.id === sel[0])
      : undefined;
  const one = selected.length === 1 ? selected[0] : (linkedSel ?? null);
  const v1 = doc?.tracks[0].clips ?? [];
  const at = g ? g.s(frame) : 0;
  // New line's track: the selected audio track, else the first with nothing under the playhead
  const lineTrack = (() => {
    if (!doc || !g) return null;
    const free = (t: Track) =>
      t.clips.every((c) => {
        const [a, b] = span(c, 1, facts, g);
        return at < a || at >= b;
      });
    const audio = doc.tracks.slice(1);
    const picked = audio.find((t) => t.name === track);
    return (picked && free(picked) ? picked : audio.find(free))?.name ?? null;
  })();

  function splitHere() {
    if (!doc || !g) return;
    const onAudio =
      one &&
      one.ti > 0 &&
      span(one.c, one.ti, facts, g)[0] <= at &&
      at < span(one.c, one.ti, facts, g)[1];
    commit({ op: "split", track: onAudio ? one.t.name! : "V1", at, id: newId(doc) });
  }
  function nudge(dir: -1 | 1) {
    if (!one || !g || shotBusy(one.c)) return;
    if (one.ti === 0) {
      const i = v1.findIndex((c) => c.id === one.c.id);
      const index = Math.max(0, Math.min(v1.length - 1, i + dir));
      if (index !== i) commit({ op: "move", clip: one.c.id, index });
    } else commit({ op: "move", clip: one.c.id, at: Math.max(0, g.s(g.f(one.c.at!) + dir)) });
  }
  /** Several ops as one edit (one revision, one ⌘Z): Close gap, a move onto a new track. */
  const edits = (ops: Op[]) => server((t) => editTimeline(t, ops));
  /** 1.115 Turn off / on (⇧E): every clip in the list off when any is on, else all on; one edit. */
  function toggleOff(list = selected) {
    if (!list.length) return;
    const on = list.some((x) => !x.c.off);
    edits(list.map((x) => ({ op: "set", clip: x.c.id, off: on ? true : null })));
  }
  /** 1.115: the muted V1 clip a detached sound clip can go back to (linked, the same take), else undefined. */
  const backTo = (c: Clip) => {
    const v = c.link ? v1.find((x) => x.id === c.link) : undefined;
    return v && v.mute && detachedOf(doc!, v) === c ? v : undefined;
  };
  /** Put sound back: remove the detached clip, then the V1 clip's sound on with its level and fades; one edit. */
  function putBack(c: Clip, v: Clip) {
    edits([
      { op: "remove", clip: c.id },
      {
        op: "set",
        clip: v.id,
        mute: null,
        gain_db: c.gain_db || null,
        fade_in: c.fade_in ?? null,
        fade_out: c.fade_out ?? null,
      },
    ]);
  }
  /** Delete: ripple delete (V1 closes the gap; an audio track's later clips move left); `lift`: ⇧Delete, V1 leaves
   * an empty slot, an audio clip a gap. A linked sound clip goes with its V1 clip. */
  function remove(lift = false, list = selected) {
    const v1Ids = new Set(list.filter((x) => x.ti === 0).map((x) => x.c.id));
    for (const x of list) {
      if (shotBusy(x.c) || (x.ti > 0 && x.c.link && v1Ids.has(x.c.link))) continue;
      if (x.ti === 0) commit({ op: lift ? "lift" : "remove", clip: x.c.id });
      else commit({ op: "remove", clip: x.c.id, ...(!lift && { ripple: true }) });
    }
    setSel([]);
  }
  /** Removes an audio track: an empty one at once, one with clips after the confirm. */
  function askRemove(name: string) {
    const r = doc && removeTrack(doc.tracks, name);
    if (!r) return;
    if (r.confirm) return setRemoving(name);
    commit({ op: "remove_track", track: name });
    setTrack(null);
  }
  const mark = (edge: "in" | "out") =>
    doc && setRange((r) => markRange(r, edge, at, doc.duration_s));

  // zoom (plan 23 §27.4): a log scale (each step ×1.25; a pinch by its delta) from fit to 64 px per frame; the lanes
  // keep the time under the pointer, else the playhead, still. Not laid out yet (no width): only the top bound.
  const [zLo, zHi] = doc ? zoomBounds(viewW, doc.duration_s, doc.target.fps) : [5, Infinity];
  const inZoom = (v: number) => Math.min(zHi, Math.max(viewW ? zLo : 5, v));
  const pps = inZoom(ppsRaw);
  const fitPps = doc && viewW ? zLo : 0;
  const zoomTo = (v: number) => doc && setPpsRaw(inZoom(v));
  const fit = () => fitPps && setPpsRaw(fitPps);
  const atFit = !!fitPps && Math.abs(pps - fitPps) / fitPps < 0.005;

  // hover scrub: the viewer shows the frame under the pointer, one seek per animation frame (plan 23 §27.3)
  const hoverAt = useRef<number | null>(null);
  const peekRaf = useRef(0);
  const onHover = useCallback((f: number | null) => {
    hoverAt.current = f;
    if (peekRaf.current) return;
    peekRaf.current = requestAnimationFrame(() => {
      peekRaf.current = 0;
      pv.current?.peek(hoverAt.current);
    });
  }, []);
  useEffect(() => {
    if (!scrub) pv.current?.peek(null);
  }, [scrub]);

  // K held: J / L step a frame (plan 23 §27.3)
  const kDown = useRef(false);

  // key repeats (holding [) merge into one op sent after MERGE_MS; the draft shows each press (plan 23 §27.7)
  const pend = useRef<{ op: Op; timer: number } | null>(null);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });
  const flush = () => {
    const p = pend.current;
    if (!p) return;
    clearTimeout(p.timer);
    pend.current = null;
    setDragOp(null);
    commitRef.current(p.op);
  };
  function press(op: Op) {
    if (!g) return;
    const p = pend.current;
    const m = merge(p?.op ?? null, op, g);
    if (p && !m) flush();
    const next = m ?? op;
    const b = draft ?? tl;
    const r = b && apply(b, next, facts);
    if (!r || !("document" in r)) {
      // past a bound: this press is refused, the presses before it stay
      if (r) setNotice("error" in r ? say(r.error) : sayProblems(r.problems));
      return;
    }
    if (pend.current) clearTimeout(pend.current.timer);
    pend.current = { op: next, timer: window.setTimeout(flush, MERGE_MS) };
    setDragOp(next);
  }

  // a tool key held past HOLD_MS is temporary: back to the tool before on release (plan 23 §27.2)
  const held = useRef<{ code: string; at: number; prev: Tool } | null>(null);

  // keys (plan 23's key map, lib/timeline-tools KEYMAP, on e.code): never while typing or in a dialog
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    // a modal open (focus can fall to the body, as after Rename's Save): its Esc must reach the dialog
    if (!doc || !g || el.closest("input, textarea, select, dialog, [contenteditable]")) return;
    if (document.querySelector("dialog[open]")) return;
    const id: KeyId | null = keyOf(e);
    if (!id) return;
    if (id === "play" && el.closest("button, a")) return;
    e.preventDefault(); // ⌘= / ⌘− (page zoom), ⇧⌘B (the bookmarks bar), Space (the page's scroll)
    if (!/^(trim_(in|out)(_back)?|(roll|slip|slide)_(back|fwd))$/.test(id)) flush();
    // the clip a key edit works on: the selected one, else V1's under the playhead
    const here = v1[clipAt(doc, frame, facts)];
    const target = one ?? (here ? { c: here, ti: 0, t: doc.tracks[0] } : null);
    const editable = target && !shotBusy(target.c) ? target : null;
    const f1 = g.s(1);
    const cutList = (withMarkers: boolean) =>
      [
        ...new Set([
          ...cuts(doc, facts),
          doc.duration_s,
          ...(withMarkers ? (doc.markers ?? []).map((m) => m.at) : []),
        ]),
      ]
        .map((t) => g.f(t))
        .sort((a, b) => a - b);
    if (id.startsWith("tool:")) {
      if (e.repeat) return;
      held.current = { code: e.code, at: e.timeStamp, prev: tool };
      setTool(id.slice(5) as Tool);
      return;
    }
    switch (id) {
      case "escape":
        if (tool !== "select") return setTool("select");
        setSel([]);
        setTrack(null);
        setRange(null);
        setMarker(null);
        return;
      case "undo":
      case "redo":
        if (id === "redo" ? tl?.can_redo : tl?.can_undo) undo(id === "redo");
        return;
      case "play":
        if (playing) pv.current?.pause();
        else pv.current?.play(1);
        return;
      case "stop":
        kDown.current = true;
        pv.current?.pause();
        return;
      case "back":
      case "fwd": {
        const p = pv.current;
        if (!p) return;
        // K+J / K+L: a frame; else the shuttle: again ×2, ×4, ×8 (J backward)
        if (kDown.current) return p.seek(frame + (id === "back" ? -1 : 1));
        const rate = shuttle(p.playing ? p.rate : 0, id);
        return p.play(rate);
      }
      case "frame_back":
      case "frame_fwd":
      case "second_back":
      case "second_fwd": {
        const n = id.startsWith("second") ? g.f(1) : 1;
        return pv.current?.seek(frame + (id.endsWith("back") ? -n : n));
      }
      case "move_back":
      case "move_fwd":
        return nudge(id === "move_back" ? -1 : 1);
      case "cut_prev":
      case "mark_prev":
        return pv.current?.seek(
          cutList(id === "mark_prev")
            .filter((x) => x < frame)
            .pop() ?? 0,
        );
      case "cut_next":
      case "mark_next":
        return pv.current?.seek(cutList(id === "mark_next").find((x) => x > frame) ?? doc.frames);
      case "start":
        return pv.current?.seek(0);
      case "end":
        return pv.current?.seek(doc.frames);
      case "trim_in":
      case "trim_out":
      case "trim_in_back":
      case "trim_out_back": {
        if (!editable) return;
        const edge = id.startsWith("trim_in") ? "in" : "out";
        const rev = id.endsWith("back") ? -1 : 1;
        return press({
          op: "trim",
          clip: editable.c.id,
          edge,
          delta: g.s(edge === "in" ? rev : -rev),
        });
      }
      case "trim_in_here":
      case "trim_out_here": {
        if (!editable) return;
        const [a, b] = span(editable.c, editable.ti, facts, g);
        const edge = id === "trim_in_here" ? "in" : "out";
        const delta = g.s(g.f(at) - g.f(edge === "in" ? a : b));
        if (g.f(delta)) commit({ op: "trim", clip: editable.c.id, edge, delta });
        return;
      }
      case "roll_back":
      case "roll_fwd":
      case "slip_back":
      case "slip_fwd":
      case "slide_back":
      case "slide_fwd": {
        if (!editable) return;
        const op = id.split("_")[0] as "roll" | "slip" | "slide";
        return press({ op, clip: editable.c.id, delta: id.endsWith("back") ? -f1 : f1 });
      }
      case "delete":
      case "lift":
        if (selected.length) return remove(id === "lift");
        if (range)
          return commit({
            op: id === "lift" ? "lift_range" : "remove_range",
            from: range[0],
            to: range[1],
          });
        if (marker && id === "delete") {
          commit({ op: "remove_marker", id: marker });
          setMarker(null);
        }
        return;
      case "split":
        return splitHere();
      case "blade":
      case "blade_all": {
        if (id === "blade_all") return commit({ op: "split_all", at });
        const name = one && one.ti > 0 ? one.t.name! : (track ?? "V1");
        return commit({ op: "split", track: name, at, id: "" });
      }
      case "mark_in":
      case "mark_out":
        return mark(id === "mark_in" ? "in" : "out");
      case "mark_clip":
        if (here) setRange(span(here, 0, facts, g));
        return;
      case "clear_range":
        return setRange(null);
      case "zoom_in":
      case "zoom_out":
        return zoomTo(pps * (id === "zoom_out" ? 0.8 : 1.25));
      case "fit":
        return void fit();
      case "snap":
        return setSnap((x) => !x);
      case "scrub":
        return setScrub((x) => !x);
      case "marker": {
        const f = scrub && hoverAt.current !== null ? hoverAt.current : frame;
        return commit({ op: "marker", id: "", at: g.s(Math.min(f, doc.frames)) });
      }
      case "sheet":
        return setSheet(true);
      case "off":
        return toggleOff();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === "KeyK") kDown.current = false;
    const h = held.current;
    if (!h || h.code !== e.code) return;
    held.current = null;
    if (!sticky(h.at, e.timeStamp)) setTool(h.prev);
  };
  const keysUp = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keys.current = onKey;
    keysUp.current = onKeyUp;
  });
  useEffect(() => {
    const f = (e: KeyboardEvent) => keys.current(e);
    const u = (e: KeyboardEvent) => keysUp.current(e);
    window.addEventListener("keydown", f);
    window.addEventListener("keyup", u);
    return () => {
      window.removeEventListener("keydown", f);
      window.removeEventListener("keyup", u);
    };
  }, []);

  // ------------------------------------------------------------------ right-click menus (alpha.5 item 17, ContextMenus frames 1-3)
  /** The menu of a thing on the lanes, as its right-click opens it; `alt`: ⌥ (the one clip, not its linked ones).
   * `then` runs once it is open (it selects what it acts on), `load` gives the items again with the clip's offers. */
  function menuFor(on: LaneAt, alt = false): LaneMenu | undefined {
    if (!doc || !g || !tl) return;
    const busyWhy = "The shot is still running";
    const audioTracks = doc.tracks.slice(1);
    const zoomItems: Item[] = [
      {
        id: "zoom.in",
        label: "Zoom in",
        icon: ZoomIn,
        keys: mod("="),
        onPick: () => zoomTo(pps * 1.25),
      },
      {
        id: "zoom.out",
        label: "Zoom out",
        icon: ZoomOut,
        keys: mod("−"),
        onPick: () => zoomTo(pps * 0.8),
      },
      {
        id: "zoom.fit",
        label: "Fit",
        icon: Maximize2,
        keys: "⇧Z",
        checked: atFit,
        onPick: () => void fit(),
      },
    ];
    const markerAt = (t: number) =>
      commit({ op: "marker", id: "", at: Math.min(t, doc.duration_s) });
    if (on.kind === "ruler")
      return {
        title: `Ruler at ${shortTime(on.t)}`,
        items: [
          {
            id: "ruler.add_marker",
            label: "Add marker",
            icon: Flag,
            keys: "M",
            onPick: () => markerAt(on.t),
          },
          {
            id: "ruler.mark_in",
            label: "Mark in",
            icon: ChevronsRight,
            keys: "I",
            onPick: () => setRange((r) => markRange(r, "in", on.t, doc.duration_s)),
          },
          {
            id: "ruler.mark_out",
            label: "Mark out",
            icon: ChevronsLeft,
            keys: "O",
            onPick: () => setRange((r) => markRange(r, "out", on.t, doc.duration_s)),
          },
          {
            id: "ruler.clear_range",
            label: "Clear range",
            icon: X,
            keys: key("X", "Option"),
            off: range ? undefined : "No range set",
            onPick: () => setRange(null),
          },
          "-",
          ...zoomItems,
          "-",
          {
            id: "ruler.snapping",
            label: "Snapping",
            icon: Magnet,
            keys: "N",
            checked: snap,
            onPick: () => setSnap((x) => !x),
          },
          {
            id: "ruler.hover_scrub",
            label: "Hover scrub",
            icon: MousePointer2,
            keys: "⇧S",
            checked: scrub,
            onPick: () => setScrub((x) => !x),
          },
        ],
      };
    if (on.kind === "marker") {
      const m = doc.markers?.find((x) => x.id === on.id);
      return {
        title: m?.name || `Marker at ${shortTime(m?.at ?? 0)}`,
        items: [
          // plan 62 TD8: the playhead to it
          {
            id: "marker.go_to",
            label: "Go to",
            icon: ArrowRight,
            onPick: () => void (g && pv.current?.seek(g.f(m?.at ?? 0))),
          },
          {
            id: "marker.rename",
            label: "Rename",
            icon: Pencil,
            onPick: () => (setSel([]), setTrack(null), setMarker(on.id)),
          },
          "-",
          {
            id: "marker.remove",
            label: "Remove",
            icon: Trash2,
            keys: key("Delete"),
            danger: true,
            onPick: () => commit({ op: "remove_marker", id: on.id }),
          },
        ],
      };
    }
    if (on.kind === "track") {
      const t = audioTracks.find((x) => x.name === on.track);
      if (!t) return;
      return {
        title: on.track,
        items: [
          {
            id: "track.mute",
            label: "Mute",
            icon: VolumeX,
            checked: !!t.mute,
            onPick: () => commit({ op: "track", track: on.track, mute: !t.mute }),
          },
          {
            id: "track.add_clips",
            label: `Add clips to ${on.track}`,
            icon: ListPlus,
            onPick: () => setPicker({ track: on.track }),
          },
          {
            id: "track.new_line",
            label: "New line",
            icon: Mic,
            onPick: () => openLine(at, on.track),
          },
          {
            id: "track.add_track",
            label: "Add audio track",
            icon: Plus,
            off: doc.tracks.length >= 9 ? "Eight audio tracks at most" : undefined,
            onPick: () => commit({ op: "add_track" }),
          },
          "-",
          {
            id: "track.remove",
            label: "Remove track…",
            icon: Trash2,
            keys: key("Delete"),
            danger: true,
            onPick: () => askRemove(on.track),
          },
        ],
      };
    }
    if (on.kind === "gap") {
      const t = audioTracks.find((x) => x.name === on.track);
      if (!t) return;
      const spans = t.clips.map((c) => ({ c, s: span(c, 1, facts, g) }));
      const before = Math.max(0, ...spans.filter((x) => x.s[1] <= on.t).map((x) => x.s[1]));
      const after = spans.filter((x) => x.s[0] >= on.t).sort((a, b) => a.s[0] - b.s[0]);
      const gap = after.length ? after[0].s[0] - before : 0;
      return {
        title: `${on.track} at ${shortTime(on.t)}`,
        items: [
          {
            id: "gap.new_shot",
            label: "New shot",
            icon: Clapperboard,
            onPick: () => (setLine(false), setShot({ at: on.t })),
          },
          {
            id: "gap.new_line",
            label: "New line",
            icon: Mic,
            onPick: () => openLine(on.t, on.track),
          },
          {
            id: "gap.add_clips",
            label: `Add clips to ${on.track}`,
            icon: ListPlus,
            onPick: () => setPicker({ track: on.track }),
          },
          {
            id: "gap.add_marker",
            label: "Add marker",
            icon: Flag,
            keys: "M",
            onPick: () => markerAt(on.t),
          },
          "-",
          {
            id: "gap.close",
            label: "Close gap",
            icon: FoldHorizontal,
            off: gap > 0 ? undefined : "Nothing after it to move",
            onPick: () =>
              edits(after.map((x) => ({ op: "move", clip: x.c.id, at: x.c.at! - gap }))),
          },
        ],
      };
    }
    if (on.kind === "a1") {
      // 1.115 (SoundAndDisable frame 6): a V1 clip's own sound: its level, fades and Detach sound
      const c = v1.find((x) => x.id === on.id);
      if (!c) return;
      const db = c.gain_db ?? 0;
      const off = shotBusy(c) ? busyWhy : undefined;
      const level = (by: number) =>
        commit({ op: "set", clip: c.id, gain_db: Math.max(-60, Math.min(12, db + by)) || null });
      const items: Item[] = [
        {
          id: "sound.mute",
          label: "Mute",
          icon: VolumeX,
          checked: !!c.mute,
          onPick: () => commit({ op: "set", clip: c.id, mute: !c.mute }),
        },
        levelItem("sound.level", db, (v) => level(v - db), off),
        // Fade in… and Fade out… only (A1 has no crossfade)
        ...clipFadeItems(doc, 0, c, commit, off).slice(0, 3),
        "-",
        {
          id: "sound.detach",
          label: "Detach sound",
          icon: AudioLines,
          off,
          onPick: () => commit({ op: "detach", clip: c.id, id: "" }),
        },
      ];
      const title = `${shotName(c, c.take_id ? tl.takes[c.take_id]?.title : undefined)} sound`;
      return {
        title,
        items,
        then: () => {
          setTrack(null);
          setMarker(null);
          setSel([c.id]);
        },
      };
    }
    // a clip: on the selection it acts on all of it, else it selects that clip (and its linked one; ⌥ the one) first
    const hit = all.find((x) => x.c.id === on.id);
    if (!hit) return;
    const ids = alt ? [on.id] : linkedTo(doc, on.id);
    const inSel = sel.includes(on.id);
    const group = inSel ? selected : all.filter((x) => ids.includes(x.c.id));
    const many = inSel && !sameSet(sel, linkedTo(doc, sel[0])) && selected.length > 1;
    const choose = () => {
      setAsk(null);
      setTrack(null);
      setMarker(null);
      setReplacing(false);
      if (!inSel) setSel(ids);
    };
    if (many) {
      const shots = selected.every((x) => x.ti === 0);
      return {
        title: `${selected.length} clips`,
        items: [
          {
            id: "clips.replace",
            label: "Replace with another take",
            icon: Repeat,
            off: "One clip at a time",
          },
          {
            id: "clips.rerender",
            label: "Re-render…",
            icon: RotateCcw,
            off: shots ? undefined : "Shots on V1 only",
            onPick: () => setDialog("rerender"),
          },
          // 1.113: those made at another size or fps, at the sequence's
          (() => {
            const at = selected.filter(
              (x) => x.ti === 0 && !x.c.offline && madeAt(tl.takes[x.c.take_id ?? ""], doc.target),
            );
            return (
              at.length > 0 && {
                id: "clips.rerender_at_size",
                label: `Re-render ${at.length} at ${doc.target.width} × ${doc.target.height}`,
                icon: RefreshCw,
                onPick: () => (setSizeClips(at.map((x) => x.c.id)), setDialog("rerender")),
              }
            );
          })(),
          {
            id: "clips.leave_gaps",
            label: "Leave gaps",
            icon: Space,
            keys: key("Delete", "Shift"),
            onPick: () => remove(true, selected),
          },
          {
            id: "clips.deselect",
            label: "Deselect",
            icon: X,
            keys: key("Escape"),
            onPick: () => setSel([]),
          },
          {
            id: "clips.turn_off",
            label: selected.every((x) => x.c.off) ? "Turn on" : "Turn off",
            icon: Power,
            keys: "⇧E",
            onPick: () => toggleOff(selected),
          },
          "-",
          {
            id: "clips.remove",
            label: `Remove ${selected.length} clips`,
            icon: Trash2,
            keys: key("Delete"),
            danger: true,
            onPick: () => remove(false, selected),
          },
        ],
      };
    }
    const { c, ti } = hit;
    const busy = shotBusy(c);
    const off = busy ? busyWhy : undefined;
    const take = c.take_id ? tl.takes[c.take_id] : undefined;
    const kind = kindOf(c, facts);
    const alts = (c.alternatives ?? []).filter((a) => tl.takes[a]);
    const [a, b] = span(c, ti, facts, g);
    const title = clipText(c, ti > 0, tl.takes, facts, g).title;
    const replaceItem: Item = alts.some((x) => x !== c.take_id) && {
      id: "clip.replace",
      label: "Replace with another take",
      icon: Repeat,
      off,
      items: alts.map((x) => {
        const t = tl.takes[x];
        return {
          id: `clip.replace.${x}`,
          label: t.seed != null ? `seed ${t.seed}` : t.title,
          checked: x === c.take_id,
          onPick: () => x !== c.take_id && commit({ op: "replace", clip: c.id, take_id: x }),
        };
      }),
    };
    const inspect = (o: Opened) => () => (choose(), setOpened(o));
    // 1.115: Turn off / on the clip with its linked ones (⌥: this one), as the menu's selection
    const offItem: Item = {
      id: "clip.turn_off",
      label: c.off ? "Turn on" : "Turn off",
      icon: Power,
      keys: "⇧E",
      onPick: () => toggleOff(group),
    };
    const sounded = ti === 0 && kind === "video" && !c.offline && !!take?.video?.has_audio;
    const back = ti > 0 ? backTo(c) : undefined;
    const edit: Item[] = [
      {
        id: "clip.split",
        label: "Split at playhead",
        icon: Scissors,
        keys: "S",
        off: off ?? (at > a && at < b ? undefined : "The playhead is not on this clip"),
        onPick: () =>
          commit({ op: "split", track: ti ? doc.tracks[ti].name! : "V1", at, id: newId(doc) }),
      },
      ti === 0 && {
        id: "clip.mark_range",
        label: "Mark clip as range",
        icon: Brackets,
        keys: "X",
        onPick: () => setRange([a, b]),
      },
      {
        id: "clip.leave_gap",
        label: "Leave a gap",
        icon: Space,
        keys: key("Delete", "Shift"),
        off,
        onPick: () => remove(true, group),
      },
      "-",
      {
        id: "clip.remove",
        label: "Remove clip",
        icon: Trash2,
        keys: key("Delete"),
        danger: true,
        off,
        onPick: () => remove(false, group),
      },
    ];
    let items: Item[];
    if (c.off) {
      // SoundAndDisable frame 6: an off clip's menu
      items = [offItem, "-", edit[0], "-", edit[edit.length - 1]];
    } else if (ti > 0) {
      const others = audioTracks.filter((t) => t.name !== doc.tracks[ti].name);
      const newName = `A${doc.tracks.length + 1}`;
      const g =
        take && !c.offline
          ? takeGroups(take, { onError: setError })
          : { run: [], take: [], organise: [] }; // plan 56; alpha.12 row 5: Star
      // the shared group order (Menus 1.2)
      items = menuGroups({
        run: [
          take &&
            !c.offline && {
              id: "clip.make_shot",
              label: "Make shot",
              icon: Clapperboard,
              off,
              onPick: inspect("make"),
            },
          ...g.run,
        ],
        take: [
          ...g.take,
          replaceItem,
          take?.kind === "audio" && {
            id: "clip.save_as_voice",
            label: "Save as voice…",
            icon: Mic,
            onPick: () => setVoiceTake(c.take_id!),
          },
          take?.kind === "audio" &&
            !c.offline &&
            audioDownloadItem(
              { id: "clip.download", label: "Download", icon: Download },
              take.id,
              setError,
            ),
          {
            id: "clip.mute",
            label: "Mute",
            icon: VolumeX,
            checked: !!c.mute,
            onPick: () => commit({ op: "set", clip: c.id, mute: !c.mute }),
          },
          back && {
            id: "clip.put_sound_back",
            label: "Put sound back",
            icon: Undo2,
            off,
            onPick: () => putBack(c, back),
          },
          c.link !== undefined && {
            id: "clip.unlink",
            label: "Unlink",
            icon: Unlink,
            off,
            onPick: () => commit({ op: "set", clip: c.id, link: null }),
          },
        ],
        time: [
          ...(take && !c.offline
            ? fitSpeedRows(doc, c, ti, facts, commit, inspect(null), off)
            : []),
          ...(take && !c.offline ? clipFadeItems(doc, ti, c, commit, off) : []),
          {
            id: "clip.move_to_track",
            label: "Move to track",
            icon: ArrowUpDown,
            off,
            items: [
              ...others.map((t) => ({
                id: `clip.move_to_track.${t.name}`,
                label: t.name!,
                onPick: () => commit({ op: "move", clip: c.id, at: c.at!, track: t.name! }),
              })),
              doc.tracks.length < 9 && {
                id: "clip.move_to_track.new",
                label: "New audio track",
                icon: Plus,
                onPick: () =>
                  edits([
                    { op: "add_track" },
                    { op: "move", clip: c.id, at: c.at!, track: newName },
                  ]),
              },
            ],
          },
          ...edit.slice(0, -2),
        ],
        links: [
          take &&
            !c.offline && {
              id: "clip.use_in_audio",
              label: "Use in…",
              icon: ArrowRight,
              off,
              onPick: inspect("use"),
            },
        ],
        organise: g.organise,
        end: [offItem, ...edit.slice(-1)],
      });
    } else if (!c.take_id) {
      items = [
        {
          id: "clip.new_shot",
          label: c.shot?.status === "failed" ? "Try this shot again" : "New shot here",
          icon: Clapperboard,
          off,
          onPick: () => setShot({ clip: c.id }),
        },
        "-",
        {
          id: "clip.remove",
          label: "Remove clip",
          icon: Trash2,
          keys: key("Delete"),
          danger: true,
          off,
          onPick: () => remove(false, group),
        },
      ];
    } else {
      const made = !!take?.workflow_id && !c.offline;
      const offerKey = (o: S<"TakeOffer">) => `${o.workflow_id} ${o.param}`;
      const g =
        take && !c.offline
          ? takeGroups(take, { onError: setError })
          : { run: [], take: [], organise: [] }; // plan 56; alpha.12 row 5: Star
      // the shared group order (Menus 1.2)
      const build = (offers: S<"TakeOffer">[] | null): Item[] =>
        menuGroups({
          run: [
            ...(c.offline
              ? []
              : offers === null
                ? [
                    {
                      id: "clip.offers_loading",
                      label: "Reading the clip's actions…",
                      off: "Reading the clip's actions",
                    },
                  ]
                : offers.map((o) => ({
                    id: `clip.offer.${offerKey(o).replace(" ", ".")}`,
                    label: o.action ?? o.title,
                    icon: Sparkles,
                    off,
                    onPick: inspect(`offer:${offerKey(o)}`),
                  }))),
            made && {
              id: "clip.redo_shot",
              label: "Redo this shot",
              icon: RotateCcw,
              off,
              onPick: () => setShot({ clip: c.id, redo: true }),
            },
            // 1.113 (ClipFit frame 2): made at another size or fps: Re-render with the sequence's size
            made &&
              madeAt(take, doc.target) && {
                id: "clip.rerender_at_size",
                label: `Re-render at ${doc.target.width} × ${doc.target.height}`,
                icon: RefreshCw,
                off,
                onPick: () => (choose(), setSizeClips([c.id]), setDialog("rerender")),
              },
            // row 17: a code shot's one Re-render… is its own (take.code_rerender, in g.run)
            made &&
              !isCodeTake(take!) && {
                id: "clip.rerender",
                label: "Re-render…",
                icon: RotateCcw,
                off,
                onPick: () => (choose(), setDialog("rerender")),
              },
            ...g.run,
          ],
          take: [
            ...g.take,
            replaceItem,
            ti === 0 &&
              kind === "video" &&
              !c.offline &&
              !!take && {
                id: "clip.upscale",
                label: "Upscale…",
                icon: UpscaleIcon as unknown as LucideIcon,
                off:
                  off ??
                  (clipUpscaleOff(
                    { video: true, off: !!c.off, take, canvas: doc.target },
                    upscaleFlows,
                  ) ||
                    undefined),
                onPick: () =>
                  void ok(
                    api.GET("/v1/studio/takes/{take_id}", {
                      params: { path: { take_id: take.id } },
                    }),
                  )
                    .then((t) =>
                      setUpscaling({ clip: c.id, shot: shotName(c, take.title), take: t }),
                    )
                    .catch((e) => setError(message(e))),
              },
            ti === 0 &&
              kind === "video" &&
              !c.offline &&
              !!take && {
                id: "clip.revoice",
                label: "Revoice…",
                icon: RevoiceIcon as unknown as LucideIcon,
                off:
                  off ??
                  (clipRevoiceOff(
                    { sound: !!take.video?.has_audio, detached: !!detachedOf(doc, c) },
                    revoiceFlows,
                  ) ||
                    undefined),
                onPick: () =>
                  void ok(
                    api.GET("/v1/studio/takes/{take_id}", {
                      params: { path: { take_id: take.id } },
                    }),
                  )
                    .then((t) =>
                      setRevoicing({ clip: c.id, shot: shotName(c, take.title), take: t }),
                    )
                    .catch((e) => setError(message(e))),
              },
            sounded && {
              id: "clip.mute_sound",
              label: "Mute sound",
              icon: VolumeX,
              checked: !!c.mute,
              onPick: () => commit({ op: "set", clip: c.id, mute: !c.mute }),
            },
            sounded && {
              id: "clip.detach_sound",
              label: "Detach sound",
              icon: AudioLines,
              off,
              onPick: () => commit({ op: "detach", clip: c.id, id: "" }),
            },
          ],
          time: [
            ...(c.offline ? [] : fitSpeedRows(doc, c, ti, facts, commit, inspect(null), off)),
            ti === 0 && slow.menuItem(c, off), // 1.168: Slow-mo ›
            ...edit.slice(0, -2),
          ],
          links: [
            kind === "video" &&
              !c.offline && {
                id: "clip.use_in",
                label: "Use in",
                icon: ArrowRight,
                items: [
                  {
                    id: "clip.use_in.last_frame",
                    label: "Last frame in…",
                    icon: Film,
                    onPick: inspect("last"),
                  },
                  {
                    id: "clip.use_in.first_frame",
                    label: "First frame in…",
                    icon: Film,
                    onPick: inspect("first"),
                  },
                ],
              },
          ],
          organise: g.organise,
          end: [offItem, ...edit.slice(-1)],
        });
      return {
        title,
        items: build(null),
        then: choose,
        load: c.offline
          ? undefined
          : () =>
              ok(
                api.GET("/v1/studio/timelines/{timeline_id}/clips/{clip_id}/actions", {
                  params: { path: { timeline_id: tl.id, clip_id: c.id } },
                }),
              )
                .then((r) => build(r.actions.filter((o) => !o.slot)))
                .catch(() => build([])),
      };
    }
    return { title, items, then: choose };
  }
  /** plan 46 phase 4: the tool row as items, with the same callbacks and keys as its buttons (ToolRow): the tools,
   * Snapping, Hover scrub, zoom, the side panel and the shortcut sheet */
  // the tool row's buttons and the Assistant's toolbar: one builder (toolItems), these callbacks
  const rowProps = {
    tool,
    onTool: setTool,
    snap,
    onSnap: () => setSnap((x) => !x),
    scrub,
    onScrub: () => setScrub((x) => !x),
    zoom: doc ? spanText(viewW / pps, doc.target.fps, atFit ? doc.duration_s : null) : "",
    onZoomOut: () => zoomTo(pps * 0.8),
    onZoomIn: () => zoomTo(pps * 1.25),
    onFit: () => void fit(),
    fitted: atFit,
    onSheet: () => setSheet(true),
    panel,
    onPanel: () => setPanel(!panel),
    onSplit: splitHere,
    splitOff: doc?.tracks[0].clips.length ? undefined : "No clips yet",
    onShot: () => {
      setReplacing(false);
      setLine(false);
      setShot({ at });
    },
    onLine: () => {
      setShot(null);
      setLineAt(null);
      setLine(true);
    },
  };
  function toolbarMenu(): LaneMenu {
    return { title: "Tools", items: toolItems(rowProps) };
  }
  /** plan 46: the Assistant's `on`: a clip id, `selection`, `sound:<clip>` (its A1 strip), a marker id, an audio
   * track's name, `ruler` or `gap:<track>` (both at the playhead) */
  function menuOf(on: string): LaneMenu | undefined {
    if (!doc) return;
    if (on === "toolbar") return toolbarMenu();
    if (on === "selection") return sel[0] ? menuFor({ kind: "clip", id: sel[0] }) : undefined;
    if (on === "ruler") return menuFor({ kind: "ruler", t: at });
    if (on.startsWith("gap:")) return menuFor({ kind: "gap", track: on.slice(4), t: at });
    if (on.startsWith("sound:")) return menuFor({ kind: "a1", id: on.slice(6) });
    if (doc.markers?.some((m) => m.id === on)) return menuFor({ kind: "marker", id: on });
    if (doc.tracks.slice(1).some((t) => t.name === on))
      return menuFor({ kind: "track", track: on });
    return menuFor({ kind: "clip", id: on });
  }
  function laneMenu(e: React.MouseEvent, on: LaneAt) {
    const m = menuFor(on, e.altKey);
    const h = m && openMenu(e, { title: m.title, items: m.items });
    if (!m || !h) return;
    m.then?.();
    void m.load?.().then((items) => h.update({ title: m.title, items }));
  }
  const openLine = (t: number, name: string) => {
    setShot(null);
    setLineAt({ at: t, track: name });
    setLine(true);
  };

  // ------------------------------------------------------------------ the assistant (plan 18 §22.5)
  const stored = useCallback((t: Timeline) => {
    tlRef.current = t;
    setTl(t);
    setDraft(null);
  }, []);
  useScreenTools(
    // eslint-disable-next-line react-hooks/refs -- the refs are read when an action runs, after render
    timelineTools({
      tl,
      doc,
      frame,
      range,
      sel,
      plan: plan?.revision === tl?.revision ? plan : null,
      open: shot ? "shot" : line ? "line" : null,
      get: () => tlRef.current,
      set: stored,
      inQueue: (f) => {
        const p = queueRef.current.then(f);
        queueRef.current = p.then(
          () => undefined,
          () => undefined,
        );
        return p;
      },
      seek: (f) => pv.current?.seek(f),
      setRange,
      select: (ids) => {
        setTrack(null);
        setSel(ids);
      },
      goTo,
      reopen: () => {
        router.replace("/timeline");
        void open();
      },
      notice: setNotice,
      lineTrack,
      dock: async (to, want) => {
        form.current = null;
        setAsk(want);
        if ("shot" in to) {
          setLine(false);
          setReplacing(false);
          setShot(to.shot);
        } else if ("line" in to) {
          setShot(null);
          setLine(true);
        } else {
          setShot(null);
          setLine(false);
          setTrack(null);
          setSel([to.clip]);
        }
        await until(() => form.current !== null, 8000);
        return form.current;
      },
      dialog: lib.ask,
      voiceCtx: ANY,
      menu: (on) => menuOf(on) ?? null,
      renameMarker: (id, name) => {
        const m = doc?.markers?.find((x) => x.id === id);
        if (!m) return "No such marker";
        commit({ op: "marker", ...m, name }); // the op replaces the marker whole: keep its colour
      },
      notices: noticeRef,
    }),
  );

  // ------------------------------------------------------------------ empty states
  if (error && !tl && !none)
    return (
      <main id="main" className="flex flex-1 items-center justify-center p-6">
        <ErrorNote onRetry={() => void open(id)}>{error}</ErrorNote>
      </main>
    );
  if (none)
    return (
      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <h1 className="m-0 font-display text-[22px] font-bold">Timeline</h1>
        <p className="m-0 text-t2">
          No sequence yet. Make one, or use &quot;Add to timeline&quot; on a take in the gallery.
        </p>
        <button type="button" className="chip bevel rounded-field" onClick={() => setDialog("new")}>
          New sequence
        </button>
        <NewSequence
          open={dialog === "new"}
          onClose={() => setDialog(null)}
          onMade={(t) => {
            setDialog(null);
            goTo(t.id);
          }}
        />
      </main>
    );
  if (!tl || !doc || !g) return <EditorSkeleton label="Loading the timeline" />;

  // ------------------------------------------------------------------ the screen
  const t = doc.target;
  const cast = (library ?? []).filter((x) => tl.defaults.cast.includes(x.id));
  const lookItems = (looks ?? []).filter((x) => tl.defaults.looks.includes(x.id));
  const fa = frameAt(doc, Math.min(frame, Math.max(0, doc.frames - 1)), facts);
  const offlineHere = fa.pictures.some((p) => p.offline);
  const under = v1[clipAt(doc, frame, facts)];
  // Slip's drag: the clip as slipped so far, for the source window
  const slipping =
    dragOp?.op === "slip" ? all.find((x) => x.c.id === dragOp.clip && x.c.take_id)?.c : undefined;
  const stageNote = !v1.length
    ? "Sequence preview · plays across cuts without rendering"
    : offlineHere
      ? "Offline: this clip's take was deleted"
      : under && !under.take_id
        ? under.shot
          ? "Generating this shot…"
          : "Empty slot: black and silence"
        : under?.take_id && unplayable.includes(under.take_id)
          ? "This browser cannot play this clip"
          : "";
  // the sequence's render time: its clips' takes, each once, that have one (API 1.60; docs/mock/Timeline.dc.html)
  const renders = [...new Set(doc.tracks.flatMap((tr) => tr.clips.map((c) => c.take_id)))]
    .map((id) => (id ? tl.takes[id]?.render_s : undefined))
    .filter((s) => s != null);
  const renderTotal = renders.length ? renderTime(renders.reduce((a, b) => a + b, 0)) : "";

  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-5 pt-4 pb-5">
        <h1 className="sr-only">Timeline: {tl.name}</h1>
        {/* plan 62 S6, TD1: the name (Sequences), its size · fps · length (Sequence settings), ↶ ↷, Sequences, New
            sequence and Export */}
        {/* one line: the name and the board shrink first; too narrow for the keys, they go to a line of their own,
            never under the player's panel (a fixed height clipped Export: alpha.12 row 43) */}
        <div className="flex min-h-header shrink-0 flex-wrap items-center gap-2">
          <div className="flex min-w-[200px] flex-[1_1_0%] items-center gap-2">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setDialog("list")}
              className="flex h-10 min-w-0 items-center gap-1.5 rounded-field bg-transparent px-2 font-display text-lg font-bold tracking-[0.02em] hover:bg-s3"
            >
              <span className="truncate">{tl.name}</span>
              <ChevronDown size={16} aria-hidden />
            </button>
            {hint && (
              <span
                role="status"
                className="fade-late shrink-0 text-[12px] whitespace-nowrap text-t2"
              >
                named by {hint}
              </span>
            )}
            {tl.from_board && (
              // plan 62 S6: the board it was sent from (Magic ⇄ Timeline, S10)
              <Link
                href={`/magic?b=${encodeURIComponent(tl.from_board.board_id)}`}
                className="min-w-0 truncate text-ui text-t2 hover:text-t1"
              >
                from {tl.from_board.name}
              </Link>
            )}
            <button
              type="button"
              className="chip h-chip-sm mono shrink-0 text-[12px] text-t2"
              title="Sequence settings"
              aria-haspopup="dialog"
              onClick={() => setDialog("settings")}
            >
              {t.width}×{t.height} · {t.fps} · {shortTime(doc.duration_s)}
            </button>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              className="ghost size-9 shrink-0 px-0"
              aria-label="Undo"
              title={`Undo (${mod("Z")})`}
              disabled={!tl.can_undo}
              aria-keyshortcuts="Meta+Z Control+Z"
              onClick={() => undo()}
            >
              <Undo2 size={16} aria-hidden />
            </button>
            <button
              type="button"
              className="ghost size-9 shrink-0 px-0"
              aria-label="Redo"
              title={`Redo (${mod("⇧Z")})`}
              disabled={!tl.can_redo}
              aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z"
              onClick={() => undo(true)}
            >
              <Redo2 size={16} aria-hidden />
            </button>
            <button
              type="button"
              className="chip shrink-0"
              aria-haspopup="dialog"
              onClick={() => setDialog("list")}
            >
              Sequences
            </button>
            <button type="button" className="chip shrink-0" onClick={() => setDialog("new")}>
              New sequence
            </button>
            <button
              type="button"
              onClick={() => setDialog("export")}
              className="key flex h-key shrink-0 items-center gap-1.5 px-4 text-sm"
            >
              <Download size={14} aria-hidden />
              Export
            </button>
          </div>
        </div>
        {(notice || error) && (
          <div className="flex flex-wrap gap-2">
            {notice && (
              <p role="status" className="m-0 rounded-xl bg-s2 px-3 py-2 text-[13px]">
                {notice}
              </p>
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
          </div>
        )}

        <div className="panel flex min-h-[230px] grow flex-col items-center justify-center gap-3 rounded-[28px_28px_28px_12px] bg-inset! p-[18px]">
          <div
            className="relative w-full max-w-[720px] overflow-hidden rounded-field bg-black"
            style={{ aspectRatio: `${t.width} / ${t.height}` }}
          >
            <div
              ref={stage}
              className="absolute inset-0"
              aria-label="Sequence preview"
              role="img"
            />
            {stageNote && (
              <span
                className={`absolute inset-0 flex items-center justify-center p-3 text-center text-[13px] ${offlineHere ? "text-bad" : "text-t2"} ${!v1.length ? "rounded-field border border-dashed border-dash bg-inset" : ""}`}
              >
                {stageNote}
              </span>
            )}
          </div>
          {/* plan 62 S7: the transport, I and O, the range as a chip (Split, New shot and New line are in the tool row) */}
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <button
              type="button"
              className="ghost size-9 px-0"
              aria-label="Previous frame"
              onClick={() => pv.current?.seek(frame - 1)}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <button
              type="button"
              aria-label={playing ? "Pause" : "Play"}
              aria-keyshortcuts="Space"
              onClick={() => (playing ? pv.current?.pause() : pv.current?.play())}
              className="flex size-11 items-center justify-center rounded-full bg-t1 text-ground"
            >
              {playing ? (
                <Pause size={16} aria-hidden fill="currentColor" />
              ) : (
                <Play size={16} aria-hidden fill="currentColor" />
              )}
            </button>
            <button
              type="button"
              className="ghost size-9 px-0"
              aria-label="Next frame"
              onClick={() => pv.current?.seek(frame + 1)}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
            <span className="mono px-2 text-[13px]" aria-live="off">
              {timecode(at)} <span className="text-t2">/ {timecode(doc.duration_s)}</span>
            </span>
            <button
              type="button"
              className="ghost mono size-9 px-0"
              aria-label="Mark in"
              title="Mark in (I)"
              aria-keyshortcuts="I"
              onClick={() => mark("in")}
            >
              I
            </button>
            <button
              type="button"
              className="ghost mono size-9 px-0"
              aria-label="Mark out"
              title="Mark out (O)"
              aria-keyshortcuts="O"
              onClick={() => mark("out")}
            >
              O
            </button>
            {range && (
              <span className="chip h-chip-sm mono gap-1 pr-1 text-[12px]">
                <span aria-live="polite">
                  {timecode(range[0])}–{timecode(range[1])} · {(range[1] - range[0]).toFixed(1)} s
                </span>
                <button
                  type="button"
                  aria-label="Clear range"
                  title={`Clear range (${key("X", "Option")})`}
                  className="grid size-6 place-items-center rounded-full hover:bg-s5"
                  onClick={() => setRange(null)}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            )}
          </div>
        </div>

        {line && (
          <LineComposer
            key={JSON.stringify(ask)}
            tl={tl}
            doc={doc}
            at={lineAt?.at ?? at}
            track={lineAt?.track ?? lineTrack}
            workflows={workflows}
            ask={ask ?? undefined}
            onForm={ask ? setForm : undefined}
            onClose={() => {
              setLine(false);
              setLineAt(null);
              setAsk(null);
            }}
            onDone={(nt) => {
              tlRef.current = nt;
              setTl(nt);
              setDraft(null);
              setLine(false);
              setAsk(null);
            }}
          />
        )}
        {shot && (
          <ShotComposer
            key={JSON.stringify([shot, ask])}
            tl={tl}
            doc={doc}
            facts={facts}
            slot={shot}
            workflows={workflows}
            defaults={{
              cast: cast.map((x) => `@${x.handle}`).join(" "),
              look: lookItems.length
                ? `${lookItems[0].name}${lookItems.length > 1 ? ` +${lookItems.length - 1}` : ""}`
                : "",
              onCast: () => setDialog("cast"),
              onLook: () => setDialog("look"),
            }}
            ask={ask ?? undefined}
            onForm={ask ? setForm : undefined}
            onClose={() => {
              setShot(null);
              setAsk(null);
            }}
            onDone={(nt, note) => {
              tlRef.current = nt;
              setTl(nt);
              setDraft(null);
              setShot(null);
              setAsk(null);
              if (note) setNotice(note);
            }}
          />
        )}

        {slipping && (
          <SlipSource
            url={slipping.take_id ? urls[slipping.take_id] : undefined}
            clip={{ in: slipping.in ?? 0, out: slipping.out ?? 0 }}
            take={facts[slipping.take_id!]?.duration_s ?? slipping.out ?? 1}
            delta={dragOp?.op === "slip" ? signed(dragOp.delta, g) : ""}
          />
        )}
        <Lanes
          doc={doc}
          takes={tl.takes}
          facts={facts}
          pps={pps}
          frame={frame}
          sel={sel}
          track={track}
          progress={progress}
          onSelect={(cid, add, alone) => {
            setAsk(null);
            setOpened(null);
            setTrack(null);
            setMarker(null);
            setReplacing(false);
            // a linked pair selects together; ⌥ picks the one clip
            const ids = alone ? [cid] : linkedTo(doc, cid);
            setSel((s) =>
              add
                ? s.includes(cid)
                  ? s.filter((x) => !ids.includes(x))
                  : [...s, ...ids.filter((x) => !s.includes(x))]
                : ids,
            );
          }}
          onTrack={(name) => {
            setSel([]);
            setMarker(null);
            setTrack((x) => (x === name ? null : name));
          }}
          onSeek={(f) => pv.current?.seek(f)}
          onPreview={setDragOp}
          onCommit={commitSlow}
          onPastEnd={slow.pastEnd}
          fills={tl.fills}
          runProgress={runProgress}
          onZoom={zoomTo}
          onAddTrack={() => commit({ op: "add_track" })}
          onRemoveTrack={askRemove}
          range={range}
          onContext={laneMenu}
          nameOf={(v) => speakerOf(library, v)}
          tool={tool}
          snap={snap}
          scrub={scrub}
          onHover={onHover}
          onRange={setRange}
          marker={marker}
          onMarker={(mid) => {
            setSel([]);
            setTrack(null);
            setMarker(mid);
          }}
          onView={setViewW}
          toolbar={<ToolRow {...rowProps} />}
        />
        {/* the live region: each edit said (plan 23 §27.9) */}
        <p role="status" className="m-0 -mt-2 min-h-4 px-1 text-[12px] text-t2">
          {said}
        </p>
        <ShortcutSheet open={sheet} onClose={() => setSheet(false)} tools={toolbarMenu().items} />
      </main>

      {panel && (
        <aside
          id="timeline-side"
          aria-label="Clip inspector"
          className="aside m-3.5 flex flex-[1_1_320px] flex-col gap-5 px-[18px] pt-4 pb-6 md:ml-0"
        >
          {/* plan 62 S9: Inspect and Add */}
          <div className="seg w-fit" role="tablist" aria-label="Side panel">
            {(["inspect", "add"] as const).map((x) => (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={side === x}
                onClick={() => setSide(x)}
              >
                {x === "inspect" ? "Inspect" : "Add"}
              </button>
            ))}
          </div>
          {side === "add" ? null : one ? (
            <ClipPanel
              key={`${one.c.id}:${JSON.stringify(ask?.kind ? ask : null)}`}
              ask={ask?.kind ? ask : undefined}
              onForm={ask?.kind ? setForm : undefined}
              tl={tl}
              doc={doc}
              clip={one.c}
              ti={one.ti}
              progress={progress[one.c.id]}
              replacing={replacing}
              onReplacing={setReplacing}
              range={range}
              workflows={workflows}
              onShotStarted={(nt) => {
                tlRef.current = nt;
                setTl(nt);
                setDraft(null);
              }}
              onCommit={commitSlow}
              onShot={(s) => setShot(s)}
              onRerender={() => setDialog("rerender")}
              onDeselect={() => setSel([])}
              opened={opened}
              onOpened={setOpened}
              onSaveVoice={setVoiceTake}
              onPutBack={(() => {
                const v = one.ti > 0 ? backTo(one.c) : undefined;
                return v && (() => putBack(one.c, v));
              })()}
              onMenu={(e) => laneMenu(e, { kind: "clip", id: one.c.id })}
              slip={
                dragOp?.op === "slip" && dragOp.clip === one.c.id
                  ? signed(dragOp.delta, g)
                  : undefined
              }
            />
          ) : selected.length > 1 ? (
            <div className="flex flex-col gap-2">
              <h2 className="m-0 font-display text-base font-bold tracking-[0.03em]">
                {selected.length} clips
              </h2>
              {selected.every((x) => x.ti === 0) && (
                <button type="button" className="act" onClick={() => setDialog("rerender")}>
                  Re-render…
                </button>
              )}
              <button type="button" className="act text-bad" onClick={() => remove()}>
                Remove clips
              </button>
            </div>
          ) : marker && doc.markers?.some((m) => m.id === marker) ? (
            <MarkerPanel
              marker={doc.markers.find((m) => m.id === marker)!}
              onCommit={commit}
              onGo={() => pv.current?.seek(g.f(doc.markers!.find((m) => m.id === marker)?.at ?? 0))}
              onMenu={(e) => laneMenu(e, { kind: "marker", id: marker })}
            />
          ) : track ? (
            (() => {
              const tr = doc.tracks.find((x) => x.name === track)!;
              const sounds = tr.clips.map((c) => tl.takes[c.take_id ?? ""]?.sound);
              const music = sounds.includes("music");
              return (
                <TrackPanel
                  track={tr}
                  kind={
                    music
                      ? "Music"
                      : sounds.length && sounds.every((s) => s === "voice")
                        ? "Voice"
                        : "Sound"
                  }
                  onCommit={commit}
                  onMenu={(e) => laneMenu(e, { kind: "track", track })}
                  duck={
                    music && (
                      <DuckRow
                        on={!!doc.ducking?.on}
                        db={doc.ducking?.db ?? DUCK_DB}
                        onSet={(d) => commit({ op: "ducking", ...d })}
                      />
                    )
                  }
                />
              );
            })()
          ) : (
            // plan 62 Dialogs 4.6: the sequence's facts
            <div className="flex flex-col gap-3">
              <h2 className="m-0 font-display text-base font-bold tracking-[0.03em]">{tl.name}</h2>
              <dl className="m-0 grid grid-cols-2 gap-2">
                {[
                  ["Length", `${shortTime(doc.duration_s)}`],
                  ["fps", `${t.fps}`],
                  ["Size", `${t.width} × ${t.height}`],
                  ["Clips", `${v1.length}`],
                  ...(renderTotal ? [["Render", renderTotal]] : []),
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-s2 px-3 py-2">
                    <dt className="text-[12px] text-t2">{k}</dt>
                    <dd className="mono m-0 text-[13px] font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="chip h-chip-sm"
                  aria-haspopup="dialog"
                  onClick={() => setDialog("settings")}
                >
                  Size and fps…
                </button>
                <button
                  type="button"
                  className="chip h-chip-sm"
                  aria-haspopup="dialog"
                  aria-keyshortcuts="Shift+?"
                  onClick={() => setSheet(true)}
                >
                  Keys <kbd className="mono">?</kbd>
                </button>
              </div>
              {/* 1.106 (AudioFades frame 3): off for a sequence until set */}
              <DuckRow
                on={!!doc.ducking?.on}
                db={doc.ducking?.db ?? DUCK_DB}
                onSet={(d) => commit({ op: "ducking", ...d })}
              />
              {v1.some((c) => c.take_id && !c.offline) && (
                <button type="button" className="act" onClick={() => setDialog("rerender")}>
                  Re-render the sequence…
                </button>
              )}
            </div>
          )}

          {side === "add" && (
            <div className="flex flex-col gap-2.5">
              {track && <h3 className="heading">Add clips to {track}</h3>}
              {!track && recent.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {recent.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      aria-label={`Add take ${r.title}`}
                      onClick={() => addClips([r.id])}
                      className="mono aspect-[16/10] overflow-hidden rounded-lg border border-dashed border-dash bg-s1 bg-cover bg-center text-[11px] text-t2"
                      style={{
                        backgroundImage: safeUrl(r.thumb_url)
                          ? `url("${safeUrl(r.thumb_url)}")`
                          : undefined,
                      }}
                    >
                      <span className="rounded bg-s1/80 px-1">{r.title}</span>
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                className="chip bevel w-fit rounded-field"
                onClick={() => setPicker({ track: track ?? one?.t.name ?? null })}
              >
                Browse gallery
              </button>
            </div>
          )}
        </aside>
      )}

      <SaveVoice takeId={voiceTake} onClose={() => setVoiceTake(null)} />
      {lib.node}
      <GalleryPicker
        open={!!picker}
        onClose={() => setPicker(null)}
        max={50}
        kind={null}
        // V1 takes pictures; an audio track a video's sound or (API 1.32) an audio take; no track: every kind
        only={(x) =>
          !picker?.track ||
          (picker.track === "V1" ? x.kind !== "audio" : x.kind === "audio" || !!x.video?.has_audio)
        }
        onPick={(ts) => {
          const to = picker?.track;
          setPicker(null);
          if (to)
            return void addClips(
              ts.map((x) => x.id),
              to,
            );
          // no track: pictures on V1, audio takes on the first audio track (one is added if there is none)
          addClips(ts.filter((x) => x.kind !== "audio").map((x) => x.id));
          const sounds = ts.filter((x) => x.kind === "audio").map((x) => x.id);
          if (sounds.length)
            server(async (t) => {
              const a = t.tracks.find((x) => x.kind === "audio")
                ? t
                : await editTimeline(t, [{ op: "add_track" }]);
              return ok(
                api.POST("/v1/studio/timelines/{timeline_id}/clips", {
                  params: { path: { timeline_id: a.id } },
                  body: { take_ids: sounds, track: a.tracks.find((x) => x.kind === "audio")!.name },
                }),
              );
            });
        }}
      />
      <Sequences
        open={dialog === "list"}
        onClose={() => setDialog(null)}
        current={tl}
        onOpen={goTo}
        onNew={() => setDialog("new")}
        onRenamed={(nt) =>
          setTl((cur) =>
            cur
              ? { ...cur, name: nt.name, title_source: nt.title_source, named_by: nt.named_by }
              : nt,
          )
        }
        onDeleted={() => {
          router.replace("/timeline");
          void open();
        }}
        onExport={() => setDialog("export")}
      />
      <NewSequence
        open={dialog === "new"}
        onClose={() => setDialog(null)}
        onMade={(nt) => {
          setDialog(null);
          goTo(nt.id);
        }}
      />
      <Export open={dialog === "export"} onClose={() => setDialog(null)} tl={tl} range={range} />
      <Modal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing ?? "the track"}?`}
        // plan 62 TD7 (RD 4.1): the count, Cancel and Remove
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key"
              onClick={() => {
                if (removing) commit({ op: "remove_track", track: removing });
                setRemoving(null);
                setTrack(null);
              }}
            >
              Remove
            </button>
          ),
        }}
      >
        <p className="mono m-0 text-[13px] text-t2">
          {(() => {
            const n = doc.tracks.find((x) => x.name === removing)?.clips.length ?? 0;
            return n === 1 ? "1 clip" : `${n} clips`;
          })()}
        </p>
      </Modal>
      <SequenceSettings
        open={dialog === "settings"}
        doc={doc}
        facts={facts}
        takes={tl.takes}
        onClose={() => setDialog(null)}
        onApply={(op, warnings) => {
          const r = apply(doc, op, facts);
          commit(op);
          if ("document" in r) setSetToast({ now: sizeText(r.document.target), rev: tl.revision });
          if (warnings.length) setNotice(warnings.join(" "));
        }}
        onRerender={(ids) => (setSizeClips(ids), setDialog("rerender"))}
      />
      {revoicing && (
        <RevoiceDialog
          key={revoicing.take.id}
          take={revoicing.take}
          at={{ place: `Timeline · ${revoicing.shot}` }}
          onClose={() => setRevoicing(null)}
          onMade={(made) =>
            setRvToast({ clip: revoicing.clip, shot: revoicing.shot, take_id: made.id })
          }
        />
      )}
      {slow.dialogs}
      {upscaling && (
        <UpscaleDialog
          key={upscaling.take.id}
          take={upscaling.take}
          at={{
            place: `${tl.name} · ${upscaling.shot}`,
            plan: (body) =>
              ok(
                api.POST("/v1/studio/takes/{take_id}/upscale", {
                  params: { path: { take_id: upscaling.take.id } },
                  body: { ...body, plan: true, timeline: { timeline_id: tl.id } },
                }),
              ) as Promise<S<"UpscalePlan">>,
            start: (body) =>
              ok(
                api.POST("/v1/studio/takes/{take_id}/upscale", {
                  params: { path: { take_id: upscaling.take.id } },
                  body: { ...body, plan: false, timeline: { timeline_id: tl.id } },
                }),
              ).then((r) => (r as S<"Run">).id),
          }}
          onClose={() => setUpscaling(null)}
          onMade={(made) => setUpToast({ clip: upscaling.clip, shot: upscaling.shot, take: made })}
        />
      )}
      {upToast && !upscaling && (
        <Toast
          key={upToast.take.id}
          onClose={() => setUpToast(null)}
          actions={
            <>
              <button
                type="button"
                className="chip"
                onClick={() => {
                  // the replace edit on the clip, in and out kept; Undo puts the old take back (API 1.124: replace
                  // takes an upscale of the clip's take)
                  edits([{ op: "replace", clip: upToast.clip, take_id: upToast.take.id }]);
                  setUpToast(null);
                }}
              >
                Use on clip
              </button>
              <button type="button" className="chip" onClick={() => setUpShown(upToast.take)}>
                Show
              </button>
            </>
          }
        >
          <span className="uptag mr-2 align-middle">
            <UpscaleIcon size={11} />
          </span>
          Upscaled · {upToast.shot}
        </Toast>
      )}
      {upShown && <FullScreen take={upShown} onClose={() => setUpShown(null)} />}
      {rvToast && !revoicing && (
        <Toast
          key={rvToast.take_id}
          onClose={() => setRvToast(null)}
          actions={
            <button
              type="button"
              className="chip"
              onClick={() => {
                // the replace edit on the clip, in and out kept; Undo puts the old take back. Studio applies it: the
                // new take is not among the sequence's takes yet (API 1.123: replace takes a revoice of the clip's take)
                edits([{ op: "replace", clip: rvToast.clip, take_id: rvToast.take_id }]);
                setRvToast(null);
              }}
            >
              Use on clip
            </button>
          }
        >
          <span className="rvtag mr-2 align-middle">
            <RevoiceIcon size={11} />
          </span>
          Revoiced · {rvToast.shot}
        </Toast>
      )}
      {setToast && setToast.rev + 1 >= tl.revision && (
        <Toast
          key={setToast.rev}
          tone="ok"
          undo
          onClose={() => setSetToast(null)}
          actions={
            <button
              type="button"
              className="chip"
              onClick={() => {
                // only the canvas edit itself: a later edit landed, the toast just goes
                if (tl.revision <= setToast.rev + 1) undo();
                setSetToast(null);
              }}
            >
              Undo
            </button>
          }
        >
          Sequence is {setToast.now}
        </Toast>
      )}
      <Rerender
        open={dialog === "rerender"}
        onClose={() => (setDialog(null), setSizeClips(null))}
        tl={tl}
        clips={sizeClips ?? selected.filter((x) => x.ti === 0).map((x) => x.c.id)}
        size={!!sizeClips}
        workflows={workflows}
        onDone={(r) => {
          tlRef.current = r.timeline;
          setTl(r.timeline);
          setDraft(null);
          setDialog(null);
          setSizeClips(null);
          setNotice(
            <>
              Re-rendering as a batch: each result becomes its slot&apos;s take.{" "}
              <BatchLink id={r.batch.id} />
            </>,
          );
        }}
      />
      <ElementsPicker
        open={dialog === "cast"}
        onClose={() => setDialog(null)}
        inPrompt={cast.flatMap((x) => (x.handle ? [x.handle] : []))}
        onInsert={(handle) => {
          const x = library?.find((i) => i.handle === handle);
          if (!x) return;
          const ids = tl.defaults.cast.includes(x.id)
            ? tl.defaults.cast.filter((c) => c !== x.id)
            : [...tl.defaults.cast, x.id].slice(0, 16);
          void patch({ defaults: { cast: ids, looks: tl.defaults.looks } });
        }}
      />
      <LooksPicker
        group={dialog === "look" ? (lookItems[0]?.group ?? "film") : null}
        onClose={() => setDialog(null)}
        chosen={looks ? chosenFrom(tl.defaults.looks, looks) : ({} as Chosen)}
        reason={() => null}
        onChosen={(c) => {
          setDialog(null);
          const ids = [...new Set(Object.values(c).flat())].slice(0, MAX_LOOKS);
          void patch({ defaults: { cast: tl.defaults.cast, looks: ids } });
        }}
      />
    </>
  );
}

/** A labelled value in the inspector's grid (the board's In / Out / Transition in / Gain tiles). */
function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-s2 px-3 py-2.5">
      <span className="block text-[12px] text-t2">{label}</span>
      {children}
    </div>
  );
}

const DISSOLVES = [0, 6, 12, 24, 48];
const num = "mono min-w-0 bg-transparent text-t1 outline-0";

/** The inspector for one clip: its trims, dissolve, gain and mute, Replace, Redo, Re-render, gap and remove. */
function ClipPanel({
  tl,
  doc,
  clip: c,
  ti,
  progress,
  replacing,
  onReplacing,
  range,
  workflows,
  onShotStarted,
  onCommit,
  onShot,
  onRerender,
  onDeselect,
  opened,
  onOpened,
  onSaveVoice,
  ask,
  onForm,
  onPutBack,
  onMenu,
  slip,
}: {
  /** plan 62 TD10: the slip under way ("+12 f"), while the clip's source is dragged */
  slip?: string;
  /** plan 62 S9: opens the clip's menu from its ⋯ */
  onMenu: (e: React.MouseEvent) => void;
  /** 1.115: a detached sound clip's Put sound back (absent: it cannot go back) */
  onPutBack?: () => void;
  ask?: Want;
  onForm?: (f: FormSlot) => void;
  tl: Timeline;
  doc: Norm;
  clip: Clip;
  ti: number;
  progress?: string;
  replacing: boolean;
  onReplacing: (on: boolean) => void;
  /** the sequence's marked range (sequence seconds) */
  range: [number, number] | null;
  workflows: S<"Workflow">[];
  /** a take action's shot started: the sequence with its placeholder */
  onShotStarted: (t: Timeline) => void;
  onCommit: (op: Op) => void;
  onShot: (s: ShotSlot) => void;
  onRerender: () => void;
  onDeselect: () => void;
  /** what an audio clip's menu opened: its Make shot form, or Use in… */
  opened: Opened;
  onOpened: (o: Opened) => void;
  onSaveVoice: (takeId: string) => void;
}) {
  const facts = factsOf(tl.takes);
  const g = new Grid(doc.target);
  const kind = kindOf(c, facts);
  const take = c.take_id ? tl.takes[c.take_id] : undefined;
  const { title, line } = clipText(c, ti > 0, tl.takes, facts, g, progress);
  const first = ti === 0 && doc.tracks[0].clips[0]?.id === c.id;
  const alts = (c.alternatives ?? []).filter((a) => tl.takes[a]);
  const busy = shotBusy(c);
  const others = alts.some((a) => a !== c.take_id); // Replace needs a take besides the current one
  const [gain, setGain] = useDraft(String(c.gain_db ?? 0));
  const [hold, setHold] = useDraft(c.hold !== undefined ? c.hold.toFixed(2) : "");
  const sub = take
    ? [
        `From take ${take.seed != null ? `seed ${take.seed}` : take.title}`,
        take.workflow_title,
        take.video && `${take.video.frames} frames`, // docs/mock/TakeActions.dc.html
        take.audio?.cues?.length && `${take.audio.cues.length} lines`, // docs/mock/TimelineAudio.dc.html
        renderTime(take.render_s), // API 1.60: "⏱ 3:12" (docs/mock/Timeline.dc.html)
      ]
        .filter(Boolean)
        .join(" · ")
    : line;
  // the marked range on this clip, in its take's time and frames (the take actions work on it)
  const fps = take?.video?.fps ?? 0;
  const inTake =
    range && kind === "video" && fps
      ? rangeInTake(range, { at: c.at ?? 0, in: c.in ?? 0, out: c.out ?? 0 }, fps)
      : null;
  const clipRange = inTake && range ? range : null;
  // S9: the clip's Fit › and Speed › rows (the menu's), opened from their chips
  const [fit, speed] = (() => {
    if (!c.take_id || c.offline) return [null, null];
    const rows = fitSpeedRows(doc, c, ti, facts, onCommit, () => undefined).filter(
      (x): x is MenuItem => !!x && x !== "-",
    );
    return [rows.find((x) => x.id === "fit") ?? null, rows.find((x) => x.id === "speed") ?? null];
  })();
  const setGainDb = () => {
    const v = Math.max(-60, Math.min(12, Number(gain)));
    if (Number.isFinite(v) && v !== (c.gain_db ?? 0))
      onCommit({ op: "set", clip: c.id, gain_db: v });
    setGain(String(Number.isFinite(v) ? v : (c.gain_db ?? 0)));
  };
  return (
    <>
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <h2 className="m-0 min-w-0 grow truncate font-display text-base font-bold tracking-[0.03em]">
            {title}
          </h2>
          {/* TD6 (a): a code shot says so */}
          {take && isCodeTake(take) && <span className="tag">Code</span>}
          {c.off && <OffBadge />}
          {/* plan 62 S9: the clip's menu */}
          <button
            type="button"
            aria-label="Clip menu"
            aria-haspopup="menu"
            className="ghost size-8 shrink-0 px-0"
            onClick={onMenu}
          >
            <MoreHorizontal size={16} aria-hidden />
          </button>
        </div>
        {/* S9: a picture's thumb (its facts on hover); a sound's line */}
        {ti === 0 && safeUrl(take?.thumb_url) ? (
          <span
            role="img"
            aria-label={sub}
            title={sub}
            className="mt-2 block h-[162px] rounded-[14px] bg-s2 bg-cover bg-center"
            style={{ backgroundImage: `url("${safeUrl(take?.thumb_url)}")` }}
          />
        ) : (
          <span className="text-[12px] text-t2">{sub}</span>
        )}
      </div>
      {/* plan 62 S9, TD6: the clip's facts as one key and value list (the numbers stay typed in place) */}
      <dl className="ikv">
        {kind === "audio" ? (
          // an audio take (API 1.32, docs/mock/TimelineAudio.dc.html): in / out to the ms (the sample on hover); its
          // model and sound first (TimelineAudioZonos3.dc.html)
          <>
            {take?.workflow_title && (
              <>
                <dt>Model</dt>
                <dd>{take.workflow_title}</dd>
              </>
            )}
            {take?.audio?.sample_rate && (
              <>
                <dt>Sound</dt>
                <dd>{+(take.audio.sample_rate / 1000).toFixed(1)} kHz mono</dd>
              </>
            )}
            <dt>In</dt>
            <dd className="mono" title={`sample ${samples(g.smp(c.in ?? 0))}`}>
              {ms(c.in ?? 0)}
            </dd>
            <dt>Out</dt>
            <dd className="mono" title={`sample ${samples(g.smp(c.out ?? 0))}`}>
              {ms(c.out ?? 0)}
            </dd>
            <dt>At</dt>
            <dd className="mono">{timecode(c.at ?? 0)}</dd>
          </>
        ) : kind === "video" ? (
          <>
            <dt>In</dt>
            <dd className="mono">
              {timecode(c.in ?? 0)}
              {/* plan 62 TD10: the slip so far, while slipping */}
              {slip && (
                <span className="ml-2 text-a1" aria-live="polite">
                  {slip}
                </span>
              )}
            </dd>
            <dt>Out</dt>
            <dd className="mono">{timecode(c.out ?? 0)}</dd>
          </>
        ) : (
          <>
            <dt>{kind === "image" ? "Duration" : "Length"}</dt>
            <dd className="mono">
              <input
                aria-label="Duration in seconds"
                className={num}
                size={Math.max(2, hold.length)}
                inputMode="decimal"
                value={hold}
                disabled={busy}
                onChange={(e) => setHold(e.target.value)}
                onBlur={() => {
                  const v = Number(hold);
                  if (Number.isFinite(v) && v > 0 && g.f(v) !== g.f(c.hold ?? 0))
                    onCommit({ op: "set", clip: c.id, hold: g.snap(v) });
                  else setHold((c.hold ?? 0).toFixed(2));
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />{" "}
              s
            </dd>
          </>
        )}
        {ti === 0 && (
          <>
            <dt>Transition</dt>
            <dd>
              <select
                aria-label="Transition in"
                className="w-full bg-transparent text-t1 outline-0"
                disabled={first || busy}
                value={c.transition_in?.frames ?? 0}
                onChange={(e) => {
                  const f = Number(e.target.value);
                  onCommit({
                    op: "set",
                    clip: c.id,
                    transition_in: f ? { type: "dissolve", frames: f } : null,
                  });
                }}
              >
                {[...new Set([...DISSOLVES, c.transition_in?.frames ?? 0])].map((f) => (
                  <option key={f} value={f} className="bg-s2">
                    {f ? `Dissolve · ${f} f` : first ? "None" : "Cut"}
                  </option>
                ))}
              </select>
            </dd>
          </>
        )}
        {inTake && (
          <>
            <dt>Range</dt>
            <dd
              className="mono"
              title={`frames ${Math.round(inTake[0] * fps)} – ${Math.round(inTake[1] * fps)}`}
            >
              {timecode(inTake[0])}–{timecode(inTake[1])}
            </dd>
          </>
        )}
        {(kind === "video" || ti > 0) && (
          <>
            <dt>Gain</dt>
            <dd className="mono">
              <input
                aria-label="Gain in decibels"
                className={num}
                size={Math.max(1, gain.length)}
                inputMode="decimal"
                value={gain}
                onChange={(e) => setGain(e.target.value)}
                onBlur={setGainDb}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />{" "}
              dB
            </dd>
          </>
        )}
        {(kind === "video" || kind === "audio") && !!c.take_id && !c.offline && (
          // 1.106 (AudioFades frame 1): the clip's sound fades, typed in seconds (0 to 10 each)
          <>
            <dt>Fades</dt>
            <dd className="mono" title="0–10 s each">
              <FadeInput label="Fade in" clip={c} k="fade_in" onCommit={onCommit} disabled={busy} />
              {" s · "}
              <FadeInput
                label="Fade out"
                clip={c}
                k="fade_out"
                onCommit={onCommit}
                disabled={busy}
              />
              {" s"}
            </dd>
          </>
        )}
        {fit && (
          <>
            <dt>Fit</dt>
            <dd>{c.fit ? FIT_LABEL[c.fit] : "Sequence"}</dd>
          </>
        )}
        {speed && (
          <>
            <dt>Time</dt>
            <dd>{c.speed === "fill" ? "Fill" : "Trim"}</dd>
          </>
        )}
        {ti > 0 && (
          // 1.50, linked sound (plan 23 §27.5): a sound clip that follows a V1 clip's edits
          <>
            <dt>Linked to</dt>
            <dd>
              <select
                aria-label="Linked to"
                className="w-full bg-transparent text-t1 outline-0"
                disabled={busy}
                value={c.link ?? ""}
                onChange={(e) => onCommit({ op: "set", clip: c.id, link: e.target.value || null })}
              >
                <option value="" className="bg-s2">
                  None
                </option>
                {doc.tracks[0].clips.map((v) => (
                  <option key={v.id} value={v.id} className="bg-s2">
                    {shotName(v, v.take_id ? tl.takes[v.take_id]?.title : "Empty slot")}
                  </option>
                ))}
              </select>
            </dd>
          </>
        )}
      </dl>
      {c.speed === "fill" && !!c.take_id && !c.offline && (
        // 1.113: a fill clip's length and its rate (ClipFit frame 3)
        <FitTime
          key={`${c.id}:${c.hold ?? ""}`}
          doc={doc}
          c={c}
          ti={ti}
          facts={facts}
          commit={onCommit}
          disabled={busy}
          lengthOnly
        />
      )}
      {/* S9: Fit, Speed, Mute, Off as chips (Fit and Speed open their menus) */}
      <div className="flex flex-wrap gap-2">
        {fit && (
          <button
            type="button"
            className="chip h-chip-sm"
            aria-haspopup="menu"
            disabled={busy}
            onClick={(e) => openMenu(e, { title: "Fit", items: fit.items ?? [] })}
          >
            Fit
          </button>
        )}
        {speed && (
          <button
            type="button"
            className="chip h-chip-sm"
            aria-haspopup="menu"
            disabled={busy}
            onClick={(e) => openMenu(e, { title: "Speed", items: speed.items ?? [] })}
          >
            Speed
          </button>
        )}
        {(kind === "video" || ti > 0) && (
          <button
            type="button"
            aria-pressed={!!c.mute}
            className="chip h-chip-sm aria-pressed:bg-a2 aria-pressed:text-[var(--on2)]"
            onClick={() => onCommit({ op: "set", clip: c.id, mute: !c.mute })}
          >
            Mute
          </button>
        )}
        <button
          type="button"
          aria-pressed={!!c.off}
          title={
            c.off
              ? `Plays black and silence for ${g.s(lenOf(c, kind, g, ti > 0)).toFixed(1)} s`
              : undefined
          }
          className="chip h-chip-sm aria-pressed:bg-a2 aria-pressed:text-[var(--on2)]"
          onClick={() => onCommit({ op: "set", clip: c.id, off: c.off ? null : true })}
        >
          Off
        </button>
      </div>

      {take && !c.offline && (
        // row 17: a code shot's Re-render… is the Clip row's one
        <TakeButtons items={takeActions(take).filter((x) => x.id !== "take.code_rerender")} />
      )}

      {ti > 0 && c.link !== undefined && (
        // 1.115 (SoundAndDisable frame 4b): a detached sound goes back, or is unlinked
        <div className="flex gap-2">
          {onPutBack && (
            <button
              type="button"
              className="chip h-8 rounded-lg px-3 text-[12px]"
              onClick={onPutBack}
            >
              Put sound back
            </button>
          )}
          <button
            type="button"
            className="chip h-8 rounded-lg px-3 text-[12px]"
            disabled={busy}
            onClick={() => onCommit({ op: "set", clip: c.id, link: null })}
          >
            Unlink
          </button>
        </div>
      )}

      {(() => {
        // 1.106 (AudioFades frame 2): a crossfade with no sound past the cut dips
        const x = ti > 0 ? xfade(doc, c, facts) : null;
        if (x?.mode !== "dip") return null;
        const dur = take?.audio?.duration_s ?? take?.video?.duration_s;
        const short = dur !== undefined ? (c.out ?? 0) + g.s(x.frames) - dur : 0;
        return (
          <DipWarn
            text={`${title} has no sound past its cut: it dips instead.${short > 0 ? ` Trim it ${sText(short)} shorter for a blend.` : ""}`}
          >
            <button
              type="button"
              className="chip danger h-7 px-2 text-[12px]"
              onClick={() => onCommit({ op: "set", clip: c.id, crossfade: null })}
            >
              Remove
            </button>
          </DipWarn>
        );
      })()}

      {ti > 0 && (
        <AudioClip
          tl={tl}
          doc={doc}
          clip={c}
          kind={kind}
          busy={busy}
          others={others}
          replacing={replacing}
          onReplacing={onReplacing}
          workflows={workflows}
          opened={opened}
          onOpened={onOpened}
          onShotStarted={onShotStarted}
          onSaveVoice={onSaveVoice}
          onCommit={onCommit}
          onDeselect={onDeselect}
        />
      )}

      {ti === 0 && (
        <div className="acts">
          <h3 className="heading">Generate from this clip</h3>
          {c.take_id && !c.offline && (
            <ClipActions
              tl={tl}
              doc={doc}
              clip={c}
              range={clipRange}
              workflows={workflows}
              disabled={busy}
              onDone={onShotStarted}
              openId={opened?.startsWith("offer:") ? opened.slice(6) : undefined}
              ask={ask}
              onForm={onForm}
            />
          )}
          {!c.take_id && (
            <button
              type="button"
              className="act"
              disabled={busy}
              onClick={() => onShot({ clip: c.id })}
            >
              {c.shot?.status === "failed" ? "Try this shot again" : "New shot here"}
            </button>
          )}
          {others && (
            <button
              type="button"
              className="act"
              aria-expanded={replacing}
              disabled={busy}
              onClick={() => onReplacing(!replacing)}
            >
              Replace
            </button>
          )}
          {take?.workflow_id && !c.offline && (
            <button
              type="button"
              className="act"
              disabled={busy}
              onClick={() => onShot({ clip: c.id, redo: true })}
            >
              Redo this shot
            </button>
          )}
          {kind === "video" && c.take_id && !c.offline && (
            // API 1.37 (docs/mock/H3Options.dc.html frame 7): the clip's frame as another workflow's input
            <FrameIn
              takeId={c.take_id}
              start={opened === "first" || opened === "last" ? opened : undefined}
              href={(id, o) =>
                `/?${tl.session_id ? `s=${encodeURIComponent(tl.session_id)}&` : ""}use=${encodeURIComponent(id)}&w=${encodeURIComponent(o.workflow_id)}`
              }
            />
          )}
          {clipRange && <ActionsNote />}
        </div>
      )}

      {replacing && others && (
        <div className="flex flex-col gap-2">
          <h3 className="heading">Replace with another take</h3>
          <div className="grid grid-cols-3 gap-2">
            {alts.map((a) => {
              const x = tl.takes[a];
              const now = a === c.take_id;
              const name = x.seed != null ? `seed ${x.seed}` : x.title;
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={now}
                  aria-label={now ? `Current take ${name}` : `Use take ${name}`}
                  onClick={() => !now && onCommit({ op: "replace", clip: c.id, take_id: a })}
                  className={`mono aspect-[16/10] overflow-hidden rounded-lg bg-s1 bg-cover bg-center text-[11px] ${now ? "border-2 border-a1 text-t1" : "border border-dashed border-dash text-t2"}`}
                  style={{
                    backgroundImage: safeUrl(x.thumb_url)
                      ? `url("${safeUrl(x.thumb_url)}")`
                      : undefined,
                  }}
                >
                  <span className="rounded bg-s1/80 px-1">{now ? `${name} · now` : name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="acts">
        <h3 className="heading">Clip</h3>
        <div className="contents">
          {ti === 0 && take?.workflow_id && !c.offline && (
            <button
              type="button"
              className="act"
              disabled={busy}
              onClick={
                isCodeTake(take)
                  ? takeActions(take).find((x) => x.id === "take.code_rerender")?.onPick
                  : onRerender
              }
            >
              Re-render…
            </button>
          )}
          {ti === 0 && c.take_id && (
            <button
              type="button"
              className="act"
              disabled={busy}
              onClick={() => onCommit({ op: "lift", clip: c.id })}
            >
              Leave a gap
            </button>
          )}
          <button
            type="button"
            className="act text-bad"
            onClick={() => {
              onCommit({ op: "remove", clip: c.id });
              onDeselect();
            }}
          >
            Remove clip
          </button>
        </div>
      </div>
    </>
  );
}

/** "0:05.200": seconds to the ms (an audio clip's in and out). */
const ms = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, "0")}`;
/** "432 000": a sample index, grouped. */
const samples = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** The voice picker outside a workflow (Save as voice on a timeline clip): every voice, none greyed. */
const ANY: VoiceCtx = {
  workflow: { id: "", title: "", family: "", nodes: {}, node_schemas: {} },
  familyTitle: (f) => f,
};

/** Save as voice… on an audio clip (docs/mock/TimelineAudio.dc.html): Clone from a clip with its take. */
function SaveVoice({ takeId, onClose }: { takeId: string | null; onClose: () => void }) {
  const take = useTakes(takeId ? [takeId] : [])(takeId ?? "");
  return (
    <VoicePicker
      open={!!takeId && !!take}
      onClose={onClose}
      value=""
      onPick={() => undefined}
      ctx={ANY}
      take={take ?? undefined}
    />
  );
}

/** An audio-track clip's own parts of the inspector (API 1.32): a dialogue's lines on the sequence, a line's
 * placeholder (Retry, Remove), and Generate from this clip (Make shot, Replace, Use in…, Save as voice…). */
function AudioClip({
  tl,
  doc,
  clip: c,
  kind,
  busy,
  others,
  replacing,
  onReplacing,
  workflows,
  opened,
  onOpened,
  onShotStarted,
  onSaveVoice,
  onCommit,
  onDeselect,
}: {
  tl: Timeline;
  doc: Norm;
  clip: Clip;
  kind: string;
  busy: boolean;
  others: boolean;
  replacing: boolean;
  onReplacing: (on: boolean) => void;
  workflows: S<"Workflow">[];
  opened: Opened;
  onOpened: (o: Opened) => void;
  onShotStarted: (t: Timeline) => void;
  onSaveVoice: (takeId: string) => void;
  onCommit: (op: Op) => void;
  onDeselect: () => void;
}) {
  const library = useLibrary();
  const voices = useVoices();
  const take = c.take_id ? tl.takes[c.take_id] : undefined;
  const offers = useUses(c.take_id && !c.offline ? c.take_id : undefined);
  const [error, setError] = useState("");
  const cues = (take?.audio?.cues ?? []).filter(
    (q) => q.start_s >= (c.in ?? 0) && q.start_s < (c.out ?? 0),
  );
  const onSeq = (t: number) => timecode((c.at ?? 0) + t - (c.in ?? 0));
  const who = (v: string) => {
    const el = library?.find((e) => e.voice_id === v);
    const vo = voices?.find((x) => x.id === v);
    return [el ? `@${el.handle}` : "", vo ? (vo.group === "preset" ? vo.name : vo.group) : ""]
      .filter(Boolean)
      .join(" · ");
  };
  async function retry() {
    setError("");
    try {
      const run = await ok(
        api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: c.shot!.run_id! } } }),
      );
      const r = await ok(
        api.POST("/v1/studio/timelines/{timeline_id}/lines", {
          params: { path: { timeline_id: tl.id } },
          body: { slot: { clip: c.id }, run: { workflow_id: run.workflow_id, inputs: run.inputs } },
        }),
      );
      onShotStarted(r.timeline);
    } catch (e) {
      setError(message(e));
    }
  }
  if (!c.take_id)
    return (
      c.shot?.status === "failed" && (
        <div className="flex flex-col gap-2">
          {/* plan 62 TD6 (c): ! Line failed, the raw text, Retry · Remove · Copy */}
          <ErrorNote>
            Line failed
            <span className="block text-[12px] text-t2">{failWords(c.shot.error)}</span>
          </ErrorNote>
          <span className="mono text-[11px] break-words text-t2 select-text">
            {c.shot.error ?? "The run failed."}
          </span>
          <div className="flex gap-2">
            {c.shot.run_id && (
              <button type="button" className="chip h-chip-sm" onClick={() => void retry()}>
                Retry
              </button>
            )}
            <button
              type="button"
              className="chip h-chip-sm"
              onClick={() => {
                onCommit({ op: "remove", clip: c.id });
                onDeselect();
              }}
            >
              Remove
            </button>
            <button
              type="button"
              className="ghost h-chip-sm"
              onClick={() => void navigator.clipboard?.writeText(c.shot?.error ?? "")}
            >
              Copy
            </button>
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      )
    );
  return (
    <>
      {kind === "audio" && cues.length > 0 && (
        // TD6 (b): each line's number, who, its time on the sequence and its words
        <ol className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Lines">
          {cues.map((q) => (
            <li key={q.line} className="flex flex-col gap-0.5 rounded-xl bg-s2 px-3 py-2">
              <div className="flex items-baseline gap-2 text-[13px]">
                <b>{q.line}</b>
                <span className="min-w-0 grow truncate">{who(q.voice_id)}</span>
                <span className="mono text-[12px] text-t2">
                  {onSeq(q.start_s)}–{onSeq(Math.min(q.end_s, c.out ?? q.end_s))}
                </span>
              </div>
              <span className="text-[12px] text-t2">{q.text}</span>
            </li>
          ))}
        </ol>
      )}
      {!c.offline && (
        // TD6 (b): Make shot, Replace, Use in ›, Save as voice… as chips
        <div className="acts">
          <ClipActions
            key={opened ?? ""}
            tl={tl}
            doc={doc}
            clip={c}
            range={null}
            workflows={workflows}
            disabled={busy}
            onDone={onShotStarted}
            openFirst={opened === "make"}
          />
          {others && (
            <button
              type="button"
              className="act"
              aria-expanded={replacing}
              disabled={busy}
              onClick={() => onReplacing(!replacing)}
            >
              Replace
            </button>
          )}
          {!!offers?.length && (
            <button
              type="button"
              className="act"
              aria-expanded={opened === "use"}
              onClick={() => onOpened(opened === "use" ? null : "use")}
            >
              Use in ›
            </button>
          )}
          {opened === "use" && (
            <div role="menu" aria-label="Use in" className="flex flex-col gap-1 pl-3">
              {offers?.map((o) => (
                <Link
                  key={`${o.workflow_id} ${o.param}`}
                  role="menuitem"
                  href={`/?${tl.session_id ? `s=${encodeURIComponent(tl.session_id)}&` : ""}use=${encodeURIComponent(c.take_id!)}&w=${encodeURIComponent(o.workflow_id)}`}
                  className="act"
                >
                  {offerLabel(o)}
                </Link>
              ))}
            </div>
          )}
          <button
            type="button"
            className="act"
            title="Clone from a clip (3 – 30 s)"
            onClick={() => onSaveVoice(c.take_id!)}
          >
            Save as voice…
          </button>
        </div>
      )}
    </>
  );
}

/** An audio track selected by its lane name: gain, mute, Add clips (below) and Remove track. */
function TrackPanel({
  track: t,
  kind,
  onCommit,
  onMenu,
  duck,
}: {
  track: Track;
  /** what the track holds: Voice, Music or Sound */
  kind: string;
  onCommit: (op: Op) => void;
  /** plan 62 TD7: the track's menu (as its header's right-click: Add clips, Remove track…) */
  onMenu: (e: React.MouseEvent) => void;
  /** the sequence's Duck music row, on a track that holds music */
  duck?: React.ReactNode;
}) {
  const [gain, setGain] = useDraft(String(t.gain_db ?? 0));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="m-0 font-display text-base font-bold tracking-[0.03em]">{t.name}</h2>
        <span className="text-[13px]">{kind}</span>
        <span className="mono text-[12px] text-t2">
          {t.clips.length === 1 ? "1 clip" : `${t.clips.length} clips`}
        </span>
        <span className="grow" />
        <button
          type="button"
          aria-label={`${t.name}: menu`}
          aria-haspopup="menu"
          className="ghost size-8 px-0"
          onClick={onMenu}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="flex items-center gap-2 rounded-xl bg-s2 px-3 py-2">
        <span className="text-[12px] text-t2">Gain</span>
        <span className="mono flex grow items-baseline gap-1 text-[13px] font-medium">
          <input
            aria-label={`Track ${t.name} gain in decibels`}
            className="mono w-12 min-w-0 bg-transparent font-medium text-t1 outline-0"
            inputMode="decimal"
            value={gain}
            onChange={(e) => setGain(e.target.value)}
            onBlur={() => {
              const v = Math.max(-60, Math.min(12, Number(gain)));
              if (Number.isFinite(v) && v !== (t.gain_db ?? 0))
                onCommit({ op: "track", track: t.name!, gain_db: v });
              else setGain(String(t.gain_db ?? 0));
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          dB
        </span>
        <button
          type="button"
          aria-pressed={!!t.mute}
          aria-label={`Mute ${t.name}`}
          title="Mute"
          className="chip mono h-7 w-7 justify-center rounded-lg px-0 text-[12px] aria-pressed:bg-a2 aria-pressed:text-[var(--on2)]"
          onClick={() => onCommit({ op: "track", track: t.name!, mute: !t.mute })}
        >
          M
        </button>
      </div>
      {duck}
    </div>
  );
}

/** A marker (1.50, plan 23 §27.5; plan 62 TD8): its time, Go to, its ⋯ (Rename, Remove); its name and colour in
 * place; edits replace it whole (`marker` with its id). */
function MarkerPanel({
  marker: m,
  onCommit,
  onGo,
  onMenu,
}: {
  marker: { id: string; at: number; name?: string; color?: MarkerColor };
  onCommit: (op: Op) => void;
  onGo: () => void;
  onMenu: (e: React.MouseEvent) => void;
}) {
  const [name, setName] = useDraft(m.name ?? "");
  const save = (patch: { name?: string; color?: MarkerColor | "" }) => {
    const next = { ...m, ...patch };
    onCommit({
      op: "marker",
      id: m.id,
      at: m.at,
      ...(next.name && { name: next.name }),
      ...(next.color && { color: next.color }),
    });
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 truncate font-display text-base font-bold tracking-[0.03em]">
          {m.name || "Marker"}
        </h2>
        <span className="mono text-[12px] text-t2">{timecode(m.at)}</span>
        <span className="grow" />
        <button type="button" className="chip h-chip-sm" onClick={onGo}>
          Go to
        </button>
        <button
          type="button"
          aria-label="Marker menu"
          aria-haspopup="menu"
          className="ghost size-8 px-0"
          onClick={onMenu}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Cell label="Name">
          <input
            aria-label="Marker name"
            className={num}
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name !== (m.name ?? "") && save({ name: name.trim() })}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </Cell>
        <Cell label="Colour">
          <select
            aria-label="Marker colour"
            className="w-full bg-transparent font-semibold text-t1 outline-0"
            value={m.color ?? ""}
            onChange={(e) => save({ color: e.target.value as MarkerColor | "" })}
          >
            <option value="" className="bg-s2">
              Accent
            </option>
            {Object.keys(MARKER_COLORS).map((k) => (
              <option key={k} value={k} className="bg-s2">
                {k[0].toUpperCase() + k.slice(1)}
              </option>
            ))}
          </select>
        </Cell>
      </div>
    </div>
  );
}

/** 1.106: a Fade in or Fade out value, typed in seconds (0 to 10; 0 removes). */
function FadeInput({
  label,
  clip: c,
  k,
  onCommit,
  disabled,
}: {
  label: string;
  clip: Clip;
  k: "fade_in" | "fade_out";
  onCommit: (op: Op) => void;
  disabled?: boolean;
}) {
  const [v, setV] = useDraft(String(+(c[k] ?? 0).toFixed(2)));
  const set = () => {
    const n = Math.max(0, Math.min(FADE_MAX, Number(v)));
    if (Number.isFinite(n) && Math.abs(n - (c[k] ?? 0)) > 1e-6)
      onCommit({ op: "set", clip: c.id, [k]: n || null });
    else setV(String(+(c[k] ?? 0).toFixed(2)));
  };
  return (
    <input
      aria-label={`${label} in seconds`}
      className={num}
      size={Math.max(1, v.length)}
      inputMode="decimal"
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={set}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

function useDraft(value: string): [string, (v: string) => void] {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }
  return [draft, setDraft];
}
