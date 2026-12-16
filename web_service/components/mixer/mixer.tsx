"use client";
// The Mixer page (plan 64 phases 3 and 4; board docs/mock/MixerBoard.dc.html MX1-MX9): the mix's name and Versions,
// Undo, Redo, Export ▾; the tracks with their stem pills, sections and playhead; the console of card strips and the
// master; the transport; the Inspector. Mixes live in studio (lib/mixer.ts): every change is a named op, shown at once
// while a control is dragged and saved when it is let go. The sound is the live engine (lib/mixer-engine.ts).
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AudioLines,
  ChevronDown,
  Library,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Sparkles,
  Undo2,
} from "lucide-react";
import { openMenu, type Item, type MenuItem } from "@/components/context-menu";
import { askName } from "@/components/name-dialog";
import { ErrorNote, Modal } from "@/components/kit";
import { GalleryPicker } from "@/components/gallery/picker";
import { useRegistry, useScreenTools, type ServerCards } from "@/components/assistant/tools";
import { noSubscribe, stored, useStoredFlag } from "@/lib/hydrated";
import { api, message, ok } from "@/lib/api";
import { clock, safeUrl } from "@/lib/format";
import { done, failed } from "@/lib/assistant";
import {
  CHIPS,
  COLOURS,
  addTakesOps,
  busColours,
  busTag,
  busVars,
  chipValue,
  clipEnd,
  colourOf,
  createMix,
  dbText,
  deleteMix,
  editMix,
  eqText,
  find,
  getMix,
  lanesOf,
  lengthOf,
  mixZoom,
  listMixes,
  preview,
  renameMix,
  restoreMix,
  sectionSpans,
  stale,
  stemVars,
  stripOf,
  undoMix,
  type Bus,
  type Effect,
  type Lane,
  type Mix,
  type MixDoc,
  type Op,
  type Range,
  regensOn,
  renderMix,
  exportBody,
  sendToMagic,
  snapTime,
  splitStems,
  stopRegen,
  clipVersions,
  versionsOf,
  mixerOff,
  type MixerOff,
  cancelJob,
  deleteUnusedStretches,
  retryStretch,
  stretchOf,
  stretchOp,
} from "@/lib/mixer";
import { MixEngine, planOf, type Levels } from "@/lib/mixer-engine";
import {
  addMenu,
  masterMenu,
  mixMenu,
  mixerMenu,
  mixerPress,
  panelItems,
  snapItem,
  regenItem,
  type Act,
  type Panels,
} from "@/components/mixer/menus";
import {
  RangeRows,
  RegenPopover,
  RegenRows,
  VersionRows,
  type Asking,
  type Snap,
} from "@/components/mixer/regen";
import { ItemButton, useItemKeys } from "@/components/item-button";
import { MagnetIcon, ZoomGroup, zoomItems } from "@/components/timeline/tools";
import { spanText } from "@/lib/timeline-tools";
import {
  EffectPopup,
  FxStrip,
  LevelsContext,
  MasterStrip,
  MixerDefs,
  ReferencePopup,
  Strip,
  type LevelBus,
  type StripAct,
} from "@/components/mixer/strips";
import { FxRows, StripRows, UngroupBtn } from "@/components/mixer/inspector";
import { HEAD, MiniWave, Tracks, type TracksAct } from "@/components/mixer/tracks";
import {
  ExportDialog,
  MagicDialog,
  SendDialog,
  SplitDialog,
  Versions,
} from "@/components/mixer/dialogs";
import { addToTimeline } from "@/components/timeline/add";
import {
  InputRows,
  RecLane,
  RecNote,
  RecordButton,
  armItem,
  useRecorder,
  type Recorder,
} from "@/components/mixer/record";
import { StretchPopup, StretchRows } from "@/components/mixer/stretch";
import { audioFile } from "@/lib/audio-download";
import "./mixer.css";

const OPEN_KEY = "mixer-open";
const NONE: ServerCards = { cards: [], key: "", answer: () => undefined };

// ------------------------------------------------------------------ the mix from studio

/** The open mix: listed, read, edited one call after another (each on the revision the last one answered). */
function useMix() {
  const params = useSearchParams();
  const want = params.get("m");
  const [mixes, setMixes] = useState<Awaited<ReturnType<typeof listMixes>> | null>(null);
  const [mix, setMix] = useState<Mix | null>(null);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const cur = useRef<Mix | null>(null);
  useLayoutEffect(() => {
    cur.current = mix;
  });
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const open = useCallback(async (id: string | null) => {
    try {
      const list = await listMixes();
      setMixes(list);
      const pick =
        id ?? (typeof localStorage !== "undefined" ? localStorage.getItem(OPEN_KEY) : null);
      const target = list.find((m) => m.id === pick) ?? list[0];
      const m = target ? await getMix(target.id) : null;
      setMix(m);
      if (m) localStorage.setItem(OPEN_KEY, m.id);
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    // after the effect: open sets state once studio answers
    const t = setTimeout(() => void open(want));
    return () => clearTimeout(t);
  }, [open, want]);

  const reload = useCallback(async () => {
    const m = cur.current;
    if (!m) return;
    try {
      setMix(await getMix(m.id));
    } catch (e) {
      setError(message(e));
    }
  }, []);

  /** Sends ops after the calls before it; a 409 reads the mix again and tries once more. The mix studio answers.
   * Ops as a function are built from the mix as it is when they are sent (ids picked then). */
  const edit = useCallback((ops: Op[] | ((m: Mix) => Op[])) => {
    const of = (m: Mix) => (typeof ops === "function" ? ops(m) : ops);
    const run = queue.current.then(async () => {
      const m = cur.current;
      if (!m) return null;
      try {
        const r = await editMix(m, of(m)).catch(async (e) => {
          if (!stale(e)) throw e;
          const fresh = await getMix(m.id);
          cur.current = fresh;
          return editMix(fresh, of(fresh));
        });
        cur.current = r.mix;
        setMix(r.mix);
        setError("");
        return r.summary;
      } catch (e) {
        setError(message(e));
        return null;
      }
    });
    queue.current = run;
    return run;
  }, []);
  const step = useCallback(
    (redo: boolean) =>
      (queue.current = queue.current.then(async () => {
        const m = cur.current;
        if (!m) return;
        try {
          const r = await undoMix(m, redo);
          cur.current = r;
          setMix(r);
        } catch (e) {
          setError(message(e));
        }
      })),
    [],
  );
  const restore = useCallback(
    (to: number) =>
      void (queue.current = queue.current.then(async () => {
        const m = cur.current;
        if (!m) return;
        try {
          const r = await restoreMix(m, to);
          cur.current = r;
          setMix(r);
        } catch (e) {
          setError(message(e));
        }
      })),
    [],
  );
  const create = useCallback(async (takes?: string[]) => {
    try {
      const m = await createMix(takes ? { takes } : {});
      localStorage.setItem(OPEN_KEY, m.id);
      setMix(m);
      setMixes(await listMixes());
    } catch (e) {
      setError(message(e));
    }
  }, []);
  const rename = useCallback(async (name: string) => {
    const m = cur.current;
    if (!m) return;
    try {
      const r = await renameMix(m.id, name);
      setMix(r);
      setMixes(await listMixes());
    } catch (e) {
      setError(message(e));
    }
  }, []);
  const remove = useCallback(async () => {
    const m = cur.current;
    if (!m) return;
    try {
      await deleteMix(m.id);
      localStorage.removeItem(OPEN_KEY);
      setMix(null);
      await open(null);
    } catch (e) {
      setError(message(e));
    }
  }, [open]);
  return {
    mixes,
    mix,
    error,
    setError,
    loaded,
    open,
    reload,
    edit,
    step,
    restore,
    create,
    rename,
    remove,
  };
}

// ------------------------------------------------------------------ the page

export function MixerPage() {
  const m = useMix();
  if (!m.loaded)
    return (
      <main id="main" className="mx flex-1 px-5 pt-4" aria-busy>
        <div className="mx-tr mx-skl-page" />
      </main>
    );
  if (m.error && !m.mix && m.mixes === null)
    return (
      <main id="main" className="mx flex-1 px-5 pt-4">
        <ErrorNote onRetry={() => void m.open(null)}>{m.error}</ErrorNote>
      </main>
    );
  return <Mixer key={m.mix?.id ?? "new"} m={m} />;
}

type Popup = { track: string; fx: Effect | "reference" | "stretch" } | null;

function Mixer({ m }: { m: ReturnType<typeof useMix> }) {
  const router = useRouter();
  const mix = m.mix;
  // a drag's values over the mix until studio answers
  const [draft, setDraft] = useState<Op[] | null>(null);
  // a studio before API 1.158 answers no buses: none (the page still opens)
  const raw = mix?.doc;
  const base = useMemo(() => raw && (raw.buses ? raw : { ...raw, buses: [] }), [raw]);
  const mixId = mix?.id;
  const doc: MixDoc = useMemo(
    () =>
      base && draft
        ? preview(base, draft)
        : (base ?? {
            tracks: [],
            sections: [],
            buses: [],
            master: { gain_db: 0, lufs: -14 },
          }),
    [base, draft],
  );
  const length = Math.max(lengthOf(doc), 10);
  const [sel, setSel] = useState<string[]>([]);
  const [popup, setPopup] = useState<Popup>(null);
  const [popAt, setPopAt] = useState<DOMRect | null>(null);
  // the open automation lanes, by strip (a track's under it, a bus's under the tracks)
  const [lanes, setLanes] = useState<Record<string, Lane>>({});
  const [loop, setLoop] = useState<string | null>(null);
  const [ab, setAB] = useState<"mix" | "master">("mix");
  const [hear, setHear] = useState(false);
  const [copied, setCopied] = useState<{ fx: Effect; value: unknown } | null>(null);
  // the tracks' zoom (px a second; null: Fit), kept per mix in this browser
  const [zoomed, setZoomed] = useState<{ id?: string; pps: number | null }>({ pps: null });
  const [tab, setTab] = useState<"track" | "clip">("track");
  const [dialog, setDialog] = useState<
    null | "export" | "send" | "stems" | "magic" | "versions" | "delete" | "split"
  >(null);
  const [picking, setPicking] = useState<null | "add" | "reference" | "upload" | "split">(null);
  // Split stems' source take (MX2)
  const [splitOf, setSplitOf] = useState<{ id: string; title: string; seconds: number } | null>(
    null,
  );
  const [playing, setPlaying] = useState(false);
  // the console's strips scrolled: the fade at its left edge (BU1)
  const [scrolled, setScrolled] = useState(false);
  const [said, setSaid] = useState<React.ReactNode>("");
  // plan 66: the range on a lane (RG1), Regenerate open on clips (RG2), the snap, a version heard not saved (RG4) and
  // each clip's B (the newest, or the last version heard that is not the original)
  const [rangeSet, setRange] = useState<Range | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [snap, setSnap] = useState<Snap>("beat");
  const [heard, setHeard] = useState<{ clip: string; take: string } | null>(null);
  const [bOf, setBOf] = useState<Record<string, string>>({});
  // the Inspector and the console, shown or hidden, remembered (board MX9); the Inspector shows only once a track
  // or clip is selected (owner, 2026-12-08: "its shoudl come later after selection")
  const [inspector, setInspector] = useStoredFlag("mixer-inspector");
  const [consoleOn, setConsole] = useStoredFlag("mixer-console");
  // Snapping (alpha.16 row 3, board MX11): on by default, remembered in this browser as the panels are
  const [snapOn, setSnapOn] = useStoredFlag("mixer-snap");
  const snapping = snapItem(snapOn, () => setSnapOn(!snapOn));
  // shown only with a selection; turning it on with nothing selected selects the first track so it opens
  const inspectorShown = inspector && sel.length > 0;
  const panels: Panels = {
    inspector: inspectorShown,
    console: consoleOn,
    toggle: (p) => {
      if (p === "console") return setConsole(!consoleOn);
      if (inspectorShown) return setInspector(false);
      if (!sel.length && doc.tracks[0]) setSel([doc.tracks[0].id]);
      setInspector(true);
    },
  };

  // ---------------------------------------------------------------- the engine and the frame loop
  const engine = useRef<MixEngine | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void MixEngine.create().then((e) => {
      if (!live) return e.dispose();
      engine.current = e;
      setReady(true);
    });
    return () => {
      live = false;
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);
  useEffect(() => {
    if (ready) engine.current?.set(planOf(doc, mix?.stretches));
  }, [ready, doc, mix?.stretches]);
  useEffect(() => {
    if (ready && mix) void engine.current?.load(mix.takes);
  }, [ready, mix]);
  // a regenerate running (RG3): the mix read again every 2 s until it is placed or fails
  // ponytail: polling, the run events' SSE if 2 s feels slow
  // plan 85: a stretch version rendering too (its band's % and, once ready, the version to play)
  const running =
    !!mix?.regens?.some((g) => g.state === "running") ||
    !!mix?.stretches?.some((g) => g.state === "running");
  const reloadMix = m.reload;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reloadMix(), 2000);
    return () => clearInterval(t);
  }, [running, reloadMix]);
  // the header's "Regenerating" ends with the run (owner's user test, 2026-12-09: it stayed after the part landed)
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running)
      setSaid((s) =>
        s === "Regenerating"
          ? mix?.regens?.some((g) => g.state === "failed")
            ? "Regenerate failed"
            : "Regenerated"
          : s,
      );
    wasRunning.current = running;
  }, [running, mix]);
  const bus = useMemo<LevelBus>(() => new Map(), []);
  const ph = useRef<HTMLDivElement>(null);
  const timeText = useRef<HTMLSpanElement>(null);
  const timeNow = useRef(0);
  const [wrapW, setWrapW] = useState(900);
  const tracksBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = tracksBox.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // zoom (the Timeline's, alpha.13): fit up to a second filling the view, ×1.25 a step, ⌘ + wheel or a pinch at the
  // pointer; the span in view in the group
  const view = Math.max(200, wrapW - HEAD - 40);
  const [zLo, zHi] = mixZoom(view, length);
  const kept =
    mix && zoomed.id !== mix.id ? stored.json<number>(`mixer-zoom:${mix.id}`) : zoomed.pps;
  const pps = Math.min(zHi, Math.max(zLo, typeof kept === "number" && kept > 0 ? kept : zLo));
  const atFit = pps / zLo < 1.005;
  const zoomTo = useCallback(
    (v: number) => {
      if (!mixId) return;
      const p = Math.min(zHi, Math.max(zLo, v));
      const next = p / zLo < 1.005 ? null : p;
      setZoomed({ id: mixId, pps: next });
      stored.set(`mixer-zoom:${mixId}`, next === null ? null : String(next));
    },
    [mixId, zLo, zHi],
  );
  const zoom = zoomItems({
    onZoomOut: () => zoomTo(pps * 0.8),
    onZoomIn: () => zoomTo(pps * 1.25),
    onFit: () => zoomTo(0),
    fitted: atFit,
  });
  const loopSpan = useMemo(
    () => sectionSpans(doc, length).find((s) => s.s.id === loop) ?? null,
    [doc, length, loop],
  );
  const frame = useRef<{ pps: number; loopSpan: typeof loopSpan; length: number } | null>(null);
  useLayoutEffect(() => {
    frame.current = { pps, loopSpan, length };
  });
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const e = engine.current;
      if (!e) return;
      const l: Levels = e.read();
      const f = frame.current;
      if (!f) return;
      if (e.isPlaying && f.loopSpan && l.time >= f.loopSpan.to) e.seek(f.loopSpan.from);
      else if (e.isPlaying && l.time >= f.length + 0.5) {
        e.pause();
        e.seek(0);
        setPlaying(false);
      }
      timeNow.current = l.time;
      ph.current?.style.setProperty("--ph", `${l.time * f.pps}px`);
      // playing past the view's edge pages it so the playhead sits a tenth in (the Timeline's)
      const sc = ph.current?.parentElement;
      // the playhead hides once it reaches the track names (owner, 2026-12-09: "i want red line to not show
      // once it goes behind the track names")
      if (sc) ph.current?.classList.toggle("phu", l.time * f.pps - sc.scrollLeft < -1);
      if (e.isPlaying && sc) {
        const x = HEAD + l.time * f.pps - sc.scrollLeft;
        if (x < HEAD || x > sc.clientWidth - 2)
          sc.scrollLeft = Math.max(0, l.time * f.pps - (sc.clientWidth - HEAD) / 10);
      }
      if (timeText.current) timeText.current.textContent = clock(l.time);
      bus.get("all")?.forEach((fn) => fn(l));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [bus]);
  const play = useCallback(async (at?: number) => {
    const e = engine.current;
    if (!e) return;
    await e.play(at ?? e.time);
    setPlaying(true);
  }, []);
  const pause = useCallback(() => {
    engine.current?.pause();
    setPlaying(false);
  }, []);
  const seek = useCallback((t: number) => engine.current?.seek(t), []);
  // A/B and Hear the reference follow their state (the engine made later picks them up too)
  useEffect(() => {
    engine.current?.setAB(ab);
    engine.current?.setRef(hear);
  }, [ab, hear, ready]);

  // ---------------------------------------------------------------- edits
  const onDrag = useCallback((ops: Op[]) => setDraft(ops), []);
  const onSet = useCallback(
    (ops: Op[]) => {
      setDraft(ops);
      void m.edit(ops).then((s) => {
        setDraft(null);
        if (s) setSaid(s);
      });
    },
    [m],
  );
  const edit = useCallback(
    (ops: Op[] | ((m: Mix) => Op[])) => void m.edit(ops).then((s) => s && setSaid(s)),
    [m],
  );

  // plan 85: record from a mic (XR1-XR5)
  const rec = useRecorder({
    mix,
    doc,
    engine,
    edit: (ops) => m.edit(ops).then((s) => (s && setSaid(s), s ?? null)),
  });
  const recRef = useRef<Recorder>(rec);
  useLayoutEffect(() => {
    recRef.current = rec;
  });
  // Delete unused… asks first (XR11)
  const [unusedOf, setUnusedOf] = useState<string | null>(null);

  // the Assistant's changes: read the mix again whenever the chat moves on
  const reg = useRegistry();
  const server = useSyncExternalStore(
    reg ? (f: () => void) => reg.subscribe(f) : noSubscribe,
    () => reg?.server ?? NONE,
    () => NONE,
  );
  const reload = useRef<(() => Promise<void>) | null>(null);
  useLayoutEffect(() => {
    reload.current = m.reload;
  });
  useEffect(() => {
    if (server.key) void reload.current?.();
  }, [server.key]);
  // plan 85 §6: the Assistant's mix_edit card waiting on this mix: its stretches drawn at the clips' new lengths with
  // their badges, its keys on the strips ("Comp ← Kick"), until it is answered
  const proposed = useMemo(
    () =>
      (
        (server.cards.find((c) => c.kind === "mix_edit" && c.mix?.mix_id === mixId)?.mix?.ops ??
          []) as Op[]
      ).filter(
        (o) =>
          (o.op === "clip" && o.set.stretch !== undefined) ||
          (o.op === "compressor" && !!o.set && "key" in o.set),
      ),
    [server.cards, mixId],
  );
  const shown = useMemo(() => (proposed.length ? preview(doc, proposed) : doc), [doc, proposed]);

  const openLane = useCallback(
    (strip: string, l: Lane | null) =>
      setLanes((was) => {
        const next = { ...was };
        if (l) next[strip] = l;
        else delete next[strip];
        return next;
      }),
    [],
  );
  type Named = "mix" | "track" | "section" | "bus";
  const rename = (what: Named, id: string, name: string) =>
    what === "mix"
      ? void m.rename(name)
      : edit([
          what === "track"
            ? { op: "track", id, set: { name } }
            : what === "bus"
              ? { op: "bus", id, set: { name } }
              : { op: "section", id, set: { name } },
        ]);
  const askRename = (what: Named, id: string) => {
    const was =
      what === "mix"
        ? (mix?.name ?? "")
        : what === "track"
          ? (find(doc, id).track?.name ?? "")
          : what === "bus"
            ? (find(doc, id).bus?.name ?? "")
            : (doc.sections.find((s) => s.id === id)?.name ?? "");
    const title = {
      mix: "Mix name",
      track: "Track name",
      bus: "Bus name",
      section: "Section name",
    }[what];
    void askName(title, was, { max: what === "section" ? 40 : 80 }).then(
      (n) => n && rename(what, id, n),
    );
  };

  // the range while its clips are still there
  const range = rangeSet && rangeSet.clips.every((id) => find(doc, id).clip) ? rangeSet : null;
  const snapT = useCallback(
    (t: number) => snapTime(t, snap === "beat" ? doc.bpm : undefined),
    [snap, doc.bpm],
  );
  // the picked clip's versions (RG4): the one heard (a preview, not saved), A the original, B the newest or the last
  // heard that is not the original
  const selClip = sel.length === 1 ? find(doc, sel[0]).clip : undefined;
  const vs = useMemo(
    () => (selClip && mix ? clipVersions(mix, doc, selClip) : []),
    [mix, doc, selClip],
  );
  const heardTake = (selClip && heard?.clip === selClip.id && heard.take) || selClip?.take_id;
  const bTake =
    selClip && vs.length > 1
      ? (bOf[selClip.id] ?? (selClip.take_id !== vs[0] ? selClip.take_id : vs[vs.length - 1]))
      : "";
  const hearVersion = useCallback(
    (clip: string, take: string) => {
      setHeard({ clip, take });
      if (mix && take !== versionsOf(mix, find(doc, clip).clip?.take_id ?? "")[0])
        setBOf((b) => ({ ...b, [clip]: take }));
    },
    [mix, doc],
  );
  useEffect(() => {
    const e = engine.current;
    if (!e || !selClip || !heardTake) return;
    const take = heardTake === selClip.take_id ? null : heardTake;
    e.preview(selClip.id, take);
    return () => e.preview(selClip.id, null);
  }, [ready, selClip?.id, selClip?.take_id, heardTake]); // eslint-disable-line react-hooks/exhaustive-deps

  // plan 70: ACE-Step, YuE2 or Stems turned off by the caller (GET /models, once): their items greyed (mixerOff)
  const [modelsOff, setModelsOff] = useState<MixerOff>({});
  useEffect(() => {
    ok(api.GET("/v1/studio/models")).then(
      (l) => setModelsOff(mixerOff(l.models)),
      () => undefined,
    );
  }, []);
  const act: Act | null = useMemo(
    () =>
      mix
        ? {
            mix,
            modelsOff,
            doc,
            // read when a menu is built (menu, press): the frame loop's time
            playhead: 0,
            sel,
            edit,
            select: setSel,
            rename,
            askRename,
            remove: (now) => (now ? void m.remove() : setDialog("delete")),
            gallery: () => setPicking("add"),
            create: () => router.push("/"),
            exportOpen: () => setDialog("export"),
            sendOpen: (stems) => setDialog(stems ? "stems" : "send"),
            magicOpen: () => setDialog("magic"),
            versions: () => setDialog("versions"),
            showTake: (take) => router.push(`/gallery?take=${encodeURIComponent(take)}`),
            lanes,
            openLane,
            loop,
            setLoop,
            ab,
            setAB,
            copied,
            copy: (fx, value) => setCopied({ fx, value }),
            zoom,
            snapping,
            split: (take) => {
              const tk = take ? mix.takes[take] : undefined;
              setSplitOf(tk ? { id: take!, title: tk.title, seconds: tk.duration_s } : null);
              setDialog("split");
            },
            panels,
            range,
            setRange,
            regen: (mode, clips, span) => {
              setRange(span && { clips, ...span });
              setAsking({ mode, clips });
            },
            stretch: {
              open: (clip) => {
                setSel([clip]);
                setTab("clip");
                setPopup({ track: clip, fx: "stretch" });
                setPopAt(
                  document.querySelector(`[data-clip="${clip}"]`)?.getBoundingClientRect() ?? null,
                );
              },
              stop: (clip) => {
                const c = find(doc, clip).clip;
                const job = c && stretchOf(mix, c)?.job_id;
                void (job ? cancelJob(job).catch(() => undefined) : Promise.resolve()).then(() =>
                  edit([stretchOp(clip, null)]),
                );
              },
              retry: (clip) =>
                void retryStretch(mix.id, clip)
                  .then(() => m.reload())
                  .catch((e) => m.setError(message(e))),
              deleteUnused: (take) => setUnusedOf(take),
            },
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      mix,
      doc,
      sel,
      lanes,
      loop,
      ab,
      copied,
      inspector,
      consoleOn,
      pps,
      atFit,
      zoomTo,
      range,
      modelsOff,
      snapOn,
    ],
  );
  const actRef = useRef<Act | null>(null);
  useLayoutEffect(() => {
    actRef.current = act;
  });
  /** A thing's menu, built now (the shared ContextMenu; the Assistant's `menu` too). */
  const menu = useCallback((on: string): Item[] => {
    const a = actRef.current;
    if (!a) return [];
    const items = mixerMenu({ ...a, playhead: timeNow.current }, on)?.items ?? [];
    // plan 85: a track's own menu gains Arm to record (the user's: not in the Assistant's menu)
    const f = find(a.doc, on);
    if (f.track && !f.clip) {
      const i = items.findIndex((x) => x && x !== "-" && x.id === "strip.colour");
      items.splice(i + 1, 0, armItem(recRef.current, on));
    }
    return items;
  }, []);

  // ---------------------------------------------------------------- the Assistant (tools/actions.json `mixer`)
  useScreenTools({
    screen: "mixer",
    sees: ["Mixer", mix?.name ?? "New mix"],
    ids: mix ? { mix: mix.id } : {},
    summary: () => ({
      mix: mix
        ? {
            id: mix.id,
            name: mix.name,
            revision: mix.revision,
            seconds: Math.round(lengthOf(doc) * 10) / 10,
          }
        : null,
      tracks: doc.tracks.map((t, i) => ({
        id: t.id,
        name: t.name,
        colour: colourOf(t, i),
        gain_db: t.gain_db,
        pan: t.pan,
        ...(t.mute && { mute: true }),
        ...(t.off && { off: true }),
        ...(t.solo && { solo: true }),
        effects: CHIPS.filter(([fx]) => t[fx]).map(([fx, l]) =>
          `${l}${t[fx]!.on ? "" : " (bypassed)"} ${chipValue(t, fx)}`.trim(),
        ),
        ...(t.out && { out: t.out }),
        ...(t.compressor?.key && { key: t.compressor.key }),
        ...(t.sends && Object.keys(t.sends).length > 0 && { sends: t.sends }),
        clips: t.clips.map((c) => {
          const v = mix ? clipVersions(mix, doc, c) : [];
          return {
            id: c.id,
            at: c.at,
            end: clipEnd(c),
            take: mix?.takes[c.take_id]?.title,
            ...(v.length > 1 && { version: `${v.indexOf(c.take_id) + 1}/${v.length}` }),
            // plan 85: its stretch and how its version goes
            ...(c.stretch && {
              stretch: { ...c.stretch, state: mix && stretchOf(mix, c)?.state },
            }),
          };
        }),
        ...(t.automation && { automation: Object.keys(t.automation) }),
      })),
      buses: doc.buses.map((b) => ({
        id: b.id,
        kind: b.kind,
        name: b.name,
        gain_db: b.gain_db,
        ...(b.effect && { effect: b.effect }),
        ...(b.out && { out: b.out }),
        ...(b.compressor?.key && { key: b.compressor.key }),
        ...(b.pan && { pan: b.pan }),
        ...(b.mute && { mute: true }),
        ...(b.solo && { solo: true }),
        ...(b.off && { off: true }),
        ...(b.sends && Object.keys(b.sends).length > 0 && { sends: b.sends }),
        ...(b.automation && { automation: Object.keys(b.automation) }),
      })),
      sections: doc.sections.map((s) => ({ on: `section:${s.id}`, name: s.name, at: s.at })),
      master: {
        eq: doc.master.eq?.on ? eqText(doc.master.eq) : "off",
        gain_db: doc.master.gain_db,
        lufs: doc.master.lufs ?? "as mixed",
        limiter: !!doc.master.limiter?.on,
        reference: !!doc.master.reference,
      },
      selection: sel,
      ...(range && { range: { on: "range", ...range } }),
      ...(mix?.regens?.length && {
        regens: mix.regens.map((g) => ({
          id: g.id,
          state: g.state,
          step: g.step,
          progress: g.progress,
          mode: g.mode,
          clips: g.clips,
          from: g.from,
          to: g.to,
          ...(g.error && { error: g.error }),
        })),
      }),
      playhead_s: Math.round(timeNow.current * 100) / 100,
      ab,
      ...(Object.keys(lanes).length > 0 && { lanes }),
      ...(loop && { loop }),
    }),
    menu: (on) => {
      const a = actRef.current;
      return a ? mixerMenu({ ...a, playhead: timeNow.current }, on) : null;
    },
    press: (on, id, value) => {
      const a = actRef.current;
      return a
        ? mixerPress({ ...a, playhead: timeNow.current }, on, id, value)
        : failed("Press · no mix open: create one first");
    },
    selected: () => (sel.length > 1 ? "selection" : (sel[0] ?? null)),
    actions: {
      selectStrip: (x) => {
        const ids = x.ids as string[];
        if (ids.some((id) => !find(doc, id).track && !find(doc, id).bus))
          return failed("Select · no such track, clip or bus");
        setSel(ids);
        if (ids.length) setTab(find(doc, ids[0]).clip ? "clip" : "track");
        return done(ids.length ? `Selected ${ids.join(", ")}` : "Cleared the selection");
      },
      playMix: async (x) => {
        if (x.ab) setAB(x.ab as "mix" | "master");
        if (x.pause) {
          pause();
          return done("Paused");
        }
        await play(x.at_s === undefined ? undefined : Number(x.at_s));
        return done(x.at_s === undefined ? "Playing" : `Playing from ${clock(Number(x.at_s))}`);
      },
      scrubMix: (x) => {
        seek(Number(x.at_s));
        return done(`Playhead at ${clock(Number(x.at_s))}`);
      },
      openLane: (x) => {
        const f = find(doc, String(x.track));
        const t = f.clip ? undefined : (f.track ?? f.bus);
        if (!t) return failed("Lane · no such track or bus");
        if (x.lane !== "none" && !lanesOf(doc, t.id).some(([l]) => l === x.lane))
          return failed(`Lane · ${t.name} has no ${x.lane} lane`);
        openLane(t.id, x.lane === "none" ? null : (x.lane as Lane));
        return done(
          x.lane === "none" ? `Closed ${t.name}'s lane` : `Opened ${t.name}'s ${x.lane} lane`,
        );
      },
    },
    examples: [
      { text: "Lower the drums 3 dB", sub: "a card, then Apply" },
      { text: "Master to −14", sub: "the master's target" },
    ],
  });

  // ---------------------------------------------------------------- keys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable], dialog")) return;
      const mod = e.metaKey || e.ctrlKey;
      const r = recRef.current;
      // plan 85: R records (and stops); Space stops a recording, Space or Esc cancels a count-in
      if (!mod && !e.altKey && e.key.toLowerCase() === "r" && mix) {
        e.preventDefault();
        void r.record();
      } else if (r.busy && (e.key === " " || e.key === "Escape")) {
        e.preventDefault();
        if (r.phase.k === "rec" && e.key === "Escape") return;
        r.stop();
      } else if (e.key === " ") {
        e.preventDefault();
        if (engine.current?.isPlaying) pause();
        else void play();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey ? mix?.can_redo : mix?.can_undo) void m.step(e.shiftKey);
      } else if (mod && e.key.toLowerCase() === "g") {
        // ⌘G: a new group (BU3's Add › Group)
        e.preventDefault();
        if (mix && doc.buses.filter((b) => b.kind === "group").length < 4)
          edit([{ op: "bus_add", bus: { kind: "group" } }]);
      } else if (
        !mod &&
        e.key.toLowerCase() === "s" &&
        sel.length === 1 &&
        find(doc, sel[0]).clip
      ) {
        const c = find(doc, sel[0]).clip!;
        const at = timeNow.current;
        if (at > c.at && at < clipEnd(c))
          edit([{ op: "clip_split", id: c.id, at: Math.round(at * 1000) / 1000 }]);
      } else if (e.key === "Escape" && range && !asking) {
        setRange(null);
      } else if (!mod && e.key.toLowerCase() === "b" && selClip && vs.length > 1) {
        // A/B (RG4): B plays the pick, again the original
        hearVersion(selClip.id, heardTake === vs[0] ? bTake : vs[0]);
      } else if ((e.key === "Backspace" || e.key === "Delete") && sel.length) {
        const clips = sel.filter((id) => find(doc, id).clip);
        if (clips.length) edit([{ op: "clip_delete", ids: clips }]);
        else if (find(doc, sel[0]).track) edit([{ op: "track_delete", id: sel[0] }]);
        else if (find(doc, sel[0]).bus) edit([{ op: "bus_delete", id: sel[0] }]);
        setSel([]);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [
    doc,
    sel,
    mix,
    m,
    edit,
    play,
    pause,
    range,
    asking,
    selClip,
    vs,
    heardTake,
    bTake,
    hearVersion,
  ]);
  // I and C: the panel toggles' keys
  useItemKeys(panelItems(panels), true, "input, textarea, select, [contenteditable], dialog");
  // ⌘− ⌘= ⇧Z: the zoom's keys
  useItemKeys(zoom, !!mix, "input, textarea, select, [contenteditable], dialog");
  // N: Snapping
  useItemKeys([snapping], !!mix, "input, textarea, select, [contenteditable], dialog");

  // ---------------------------------------------------------------- pieces
  const stripAct: StripAct = {
    doc: shown,
    sel,
    popup,
    openPopup: (p, at) => {
      setPopup(p);
      setPopAt(at ?? null);
    },
    lanes: Object.keys(lanes),
    onDrag,
    onSet,
    select: (id) => {
      setSel([id]);
      setTab("track");
    },
    // A: the strip's first lane with points, else Volume
    toggleLane: (strip) =>
      openLane(
        strip,
        lanes[strip] ? null : (Object.keys(stripOf(doc, strip)?.automation ?? {})[0] ?? "volume"),
      ),
    menu,
  };
  const tracksAct: TracksAct | null = useMemo(
    () =>
      mix
        ? {
            mix,
            doc: shown,
            pps,
            length,
            sel,
            select: (ids) => {
              setSel(ids);
              if (ids.length) setTab(find(doc, ids[0]).clip ? "clip" : "track");
            },
            seek,
            loop,
            lanes,
            openLane,
            onSet,
            onDrag,
            menu,
            zoom: zoomTo,
            time: () => timeNow.current,
            range,
            setRange,
            snap: snapT,
            magnet: snapOn,
            ask: (mode, clips) => setAsking({ mode, clips }),
            modelsOff,
            regens: mix.regens ?? [],
            stopRegen: (id) =>
              void stopRegen(mix.id, id)
                .then(() => m.reload())
                .catch((e) => m.setError(message(e))),
            armed: rec.armed,
            arm: (t) => rec.toggleArm(t),
            recLane: (track) => (
              <RecLane
                rec={recRef.current}
                track={track}
                pps={pps}
                time={() => timeNow.current}
                bpm={doc.bpm}
              />
            ),
            stopStretch: (clip) => act?.stretch?.stop(clip),
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      rec.armed,
      rec.phase,
      act,
      mix,
      shown,
      pps,
      length,
      sel,
      seek,
      loop,
      lanes,
      openLane,
      onSet,
      onDrag,
      menu,
      zoomTo,
      range,
      snapT,
      snapOn,
      modelsOff,
    ],
  );
  const picked = sel[0] ? find(doc, sel[0]) : {};
  const empty = !doc.tracks.length;
  const name = mix?.name ?? "New mix";

  return (
    <LevelsContext value={bus}>
      <MixerDefs />
      <main
        id="main"
        className="mx relative flex min-w-0 flex-[999_1_560px] flex-col gap-3.5 px-3.5 pt-4 pb-5 md:px-5"
      >
        <h1 className="sr-only">Mixer: {name}</h1>
        <header className="flex min-h-header items-center gap-2.5">
          <button
            type="button"
            className="flex h-10 min-w-0 items-center gap-2 rounded-field px-3 font-display text-lg font-bold"
            aria-haspopup="menu"
            onClick={(e) =>
              openMenu(e, {
                title: "Mixes",
                items: [
                  { id: "mixes.new", label: "New mix", icon: Plus, onPick: () => void m.create() },
                  "-",
                  ...(m.mixes ?? []).map((x) => ({
                    id: `mixes.open.${x.id}`,
                    label: x.name,
                    meta: clock(x.duration_s),
                    checked: x.id === mix?.id,
                    onPick: () => router.push(`/mixer?m=${x.id}`),
                  })),
                ],
              })
            }
            onContextMenu={(e) => act && openMenu(e, { title: name, items: mixMenu(act) })}
          >
            <span className="truncate">{name}</span>
            <ChevronDown size={16} aria-hidden />
          </button>
          <span className="mono text-meta text-t2">{clock(lengthOf(doc))}</span>
          {said && (
            <span role="status" className="truncate text-meta text-t2">
              {said}
            </span>
          )}
          <span className="grow" />
          {/* Timeline's side panel toggle (its icon and pressed look), one per panel (board MX9) */}
          {(panelItems(panels) as MenuItem[]).map((it) => (
            <ItemButton
              key={it.id}
              item={it}
              iconOnly
              toggle="expanded"
              aria-controls={it.id === "mix.inspector" ? "mixer-inspector" : "mixer-console"}
              className="chip bevel grid w-9 place-items-center rounded-field bg-s4 px-0 aria-expanded:bg-s5 aria-expanded:shadow-[inset_0_0_0_1px_var(--a2)]"
            />
          ))}
          <button
            type="button"
            className="chip bevel"
            disabled={!mix}
            onClick={() => setDialog("versions")}
          >
            Versions
          </button>
          <button
            type="button"
            className="chip bevel h-9 w-9 justify-center rounded-full px-0"
            aria-label="Undo"
            disabled={!mix?.can_undo}
            onClick={() => void m.step(false)}
          >
            <Undo2 size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="chip bevel h-9 w-9 justify-center rounded-full px-0"
            aria-label="Redo"
            disabled={!mix?.can_redo}
            onClick={() => void m.step(true)}
          >
            <Redo2 size={16} aria-hidden />
          </button>
          {/* one key as the board's (MX1 "Export ▾"): the word opens Export, the ▾ past its divider the menu */}
          <span
            className="key mx-split flex h-9 shrink-0 items-center p-0 text-ui"
            data-off={empty || undefined}
          >
            <button type="button" disabled={empty} onClick={() => setDialog("export")}>
              Export
            </button>
            <button
              type="button"
              aria-label="Export and send"
              disabled={empty || !act}
              onClick={(e) =>
                act &&
                openMenu(e, {
                  title: "Export",
                  items: mixMenu(act).filter(
                    (i) => i && i !== "-" && /^mix\.(export|send)/.test(i.id ?? ""),
                  ),
                })
              }
            >
              <ChevronDown size={14} aria-hidden />
            </button>
          </span>
        </header>
        {m.error && <ErrorNote onRetry={() => void m.reload()}>{m.error}</ErrorNote>}

        <div ref={tracksBox} className="flex min-h-0 flex-1 flex-col">
          {empty || !mix ? (
            <div className="mx-tr mx-emp">
              <h2 className="m-0 font-display text-2xl font-bold">Add sound</h2>
              <div className="mx-tiles">
                <button type="button" className="mx-tile" onClick={() => setPicking("add")}>
                  <span className="mx-orb" style={{ "--k": "#ff9a6e" } as React.CSSProperties}>
                    <Library size={18} aria-hidden />
                  </span>
                  Add from Gallery
                </button>
                <button type="button" className="mx-tile" onClick={() => router.push("/")}>
                  <span className="mx-orb" style={{ "--k": "#b8abff" } as React.CSSProperties}>
                    <Sparkles size={18} aria-hidden />
                  </span>
                  From Create
                </button>
                <button
                  type="button"
                  className="mx-tile"
                  disabled={!!modelsOff.split}
                  title={modelsOff.split}
                  onClick={() => (setSplitOf(null), setDialog("split"))}
                >
                  <span className="mx-orb" style={{ "--k": "#d59bf6" } as React.CSSProperties}>
                    <AudioLines size={18} aria-hidden />
                  </span>
                  Split stems
                  <small>vocals · drums · bass · other</small>
                </button>
              </div>
            </div>
          ) : (
            <Tracks a={tracksAct!} phRef={ph} />
          )}
        </div>

        {!empty && act && consoleOn && (
          <div id="mixer-console" className="mx-con bu-con">
            {scrolled && <span className="bu-fade" aria-hidden />}
            {/* tracks, a divider, the groups, then the FX buses; they scroll, the master stays (BU1) */}
            <div
              className="mx-strips"
              onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 4)}
            >
              {doc.tracks.map((t, i) => (
                <Strip
                  key={t.id}
                  s={t}
                  colours={COLOURS[colourOf(t, i)]}
                  source={t.stem ? `♪ ${t.stem}` : (mix?.takes[t.clips[0]?.take_id]?.title ?? "")}
                  a={stripAct}
                />
              ))}
              {doc.buses.length > 0 && <span className="bu-sep" aria-hidden />}
              {doc.buses
                .filter((b) => b.kind === "group")
                .map((b) => (
                  <Strip
                    key={b.id}
                    s={b}
                    colours={busColours(doc, b)}
                    source="Group"
                    a={stripAct}
                  />
                ))}
              {doc.buses
                .filter((b) => b.kind === "fx")
                .map((b) => (
                  <FxStrip key={b.id} b={b} a={stripAct} />
                ))}
              <button
                type="button"
                className="mx-add"
                aria-label="Add"
                onClick={(e) => openMenu(e, { title: "Add", items: addMenu(act) })}
              >
                +
              </button>
            </div>
            <MasterStrip
              doc={doc}
              ab={ab}
              setAB={setAB}
              a={stripAct}
              targetMenu={() => (masterMenu(act)[1] as { items: Item[] }).items}
            />
          </div>
        )}

        <div className="mx-pl">
          <button
            type="button"
            className="mx-pb"
            aria-label={playing ? "Pause" : "Play"}
            disabled={empty}
            onClick={() => (playing ? pause() : void play())}
          >
            {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
          </button>
          {mix && (
            <RecordButton
              rec={rec}
              onMenu={(e) => openMenu(e, { title: "Record", items: rec.menu() })}
            />
          )}
          <button
            type="button"
            className="chip h-8 w-8 justify-center rounded-full px-0"
            aria-label="To the start"
            onClick={() => seek(loopSpan?.from ?? 0)}
          >
            <RefreshCw size={14} aria-hidden />
          </button>
          <span className={`mx-tm${rec.phase.k === "rec" ? " rec" : ""}`}>
            <span ref={timeText} className="cur">
              0:00
            </span>{" "}
            <span>/ {clock(lengthOf(doc))}</span>
          </span>
          <RecNote rec={rec} />
          <span className="grow" />
          {!empty && (
            <>
              <ItemButton item={snapping} iconOnly className="tl-tg" glyph={<MagnetIcon />} />
              <ZoomGroup
                items={zoom}
                text={spanText(view / pps, 30, atFit ? lengthOf(doc) : null)}
              />
            </>
          )}
        </div>
      </main>

      <aside
        id="mixer-inspector"
        aria-label="Inspector"
        className={`mx mx-side aside m-3.5 ${inspector && act && (picked.track || picked.bus) ? "flex" : "hidden"} flex-[1_1_320px] flex-col gap-3.5 px-[18px] pt-4 pb-6 max-md:hidden md:ml-0`}
      >
        {act && picked.track ? (
          <Inspector
            a={act}
            now={() => timeNow.current}
            versions={vs}
            heard={heardTake ?? ""}
            b={bTake}
            hear={hearVersion}
            stop={(id) =>
              void stopRegen(act.mix.id, id)
                .then(() => m.reload())
                .catch((e) => m.setError(message(e)))
            }
            menu={menu}
            rec={rec}
            trackId={picked.track.id}
            clipId={picked.clip?.id}
            tab={tab}
            setTab={setTab}
            openPopup={stripAct.openPopup}
            onDrag={onDrag}
            onSet={onSet}
          />
        ) : act && picked.bus ? (
          <BusInspector
            a={act}
            b={picked.bus}
            menu={menu}
            openPopup={stripAct.openPopup}
            onDrag={onDrag}
            onSet={onSet}
          />
        ) : null}
      </aside>

      {popup && act && (
        <PopupBox at={popAt} onClose={() => setPopup(null)}>
          {popup.fx === "stretch" ? (
            (() => {
              const f = find(doc, popup.track);
              if (!f.clip || !mix) return null;
              return (
                <StretchPopup
                  key={f.clip.id}
                  c={f.clip}
                  t={f.track}
                  mix={mix}
                  name={mix.takes[f.clip.take_id]?.title ?? f.track?.name ?? ""}
                  onSet={(ops) => (setPopup(null), edit(ops))}
                />
              );
            })()
          ) : popup.fx === "reference" ? (
            <ReferencePopup
              doc={doc}
              title={
                doc.master.reference ? mix?.takes[doc.master.reference.take_id]?.title : undefined
              }
              hear={hear}
              setHear={setHear}
              pick={(upload) => setPicking(upload ? "upload" : "reference")}
              onDrag={onDrag}
              onSet={onSet}
            />
          ) : (
            (() => {
              const fx = popup.fx as Effect;
              if (popup.track === "master")
                return (
                  <EffectPopup
                    s={{ eq: doc.master.eq }}
                    owner="master"
                    name="Master"
                    fx={fx}
                    doc={doc}
                    onDrag={onDrag}
                    onSet={onSet}
                    menu={menu}
                  />
                );
              const s = stripOf(doc, popup.track);
              if (!s) return null;
              const bus = "kind" in s ? (s as Bus) : null;
              return (
                <EffectPopup
                  key={s.id}
                  s={s}
                  owner={s.id}
                  name={s.name}
                  tag={bus ? busTag(doc, bus) : undefined}
                  fx={fx}
                  doc={doc}
                  onDrag={onDrag}
                  onSet={onSet}
                  menu={menu}
                />
              );
            })()
          )}
        </PopupBox>
      )}

      {asking && mix && (
        <RegenPopover
          key={asking.clips.join()}
          mix={mix}
          doc={doc}
          off={modelsOff}
          ask={asking}
          range={range}
          snap={snap}
          setSnap={setSnap}
          onMode={(mode) => setAsking({ ...asking, mode })}
          onClose={() => setAsking(null)}
          onDone={() => {
            setAsking(null);
            setRange(null);
            setSaid("Regenerating");
            void m.reload();
          }}
        />
      )}
      <GalleryPicker
        open={!!picking}
        onClose={() => setPicking(null)}
        kind="audio"
        max={picking === "add" ? Math.max(1, 16 - doc.tracks.length) : 1}
        audioUpload={picking === "upload"}
        title={
          picking === "add" ? "Add from Gallery" : picking === "split" ? "Split stems" : "Reference"
        }
        onPick={(ts) => {
          const kind = picking;
          setPicking(null);
          if (!ts.length) return;
          if (kind === "split")
            return void setSplitOf({
              id: ts[0].id,
              title: ts[0].title ?? "Take",
              seconds: ts[0].audio?.duration_s ?? 0,
            });
          if (kind === "add") {
            if (!mix) return void m.create(ts.map((t) => t.id));
            edit(
              addTakesOps(
                doc,
                ts.map((t) => ({
                  id: t.id,
                  title: t.title ?? "Track",
                  seconds: t.audio?.duration_s ?? 0,
                })),
              ),
            );
          } else
            onSet([
              {
                op: "master",
                set: { reference: { take_id: ts[0].id, strength: 70, match: true } },
              },
            ]);
        }}
      />
      <SplitDialog
        open={dialog === "split"}
        onClose={() => setDialog(null)}
        source={splitOf}
        change={() => setPicking("split")}
        onSplit={async (model, keep, onStep) => {
          const stems = (await splitStems(splitOf!.id, model, onStep)).filter(
            (t) => !t.stem || keep.includes(t.stem),
          );
          if (!mix) return void (await m.create(stems.map((t) => t.id)));
          // the mix as it is when the split ends (it can take minutes; ids picked then)
          edit((now) => addTakesOps(now.doc, stems));
        }}
      />
      {mix && (
        <>
          <ExportDialog
            key={`${mix.id}:${mix.doc.master.lufs ?? ""}`}
            open={dialog === "export"}
            onClose={() => setDialog(null)}
            mix={mix}
            length={lengthOf(doc)}
            loop={null}
            onRender={async (r, onStep) => {
              const job = await renderMix(mix, exportBody(r, mix.doc.master), undefined, onStep);
              const f = job.take_id
                ? await audioFile(job.take_id, r.format)
                : { url: safeUrl(job.url) ?? "" };
              const a = document.createElement("a");
              a.href = f.url;
              a.download = `${r.name}.${r.kind === "stems" ? "zip" : r.format}`;
              a.click();
            }}
            wave={(() => {
              const c = doc.tracks
                .flatMap((t) => t.clips)
                .sort((x, y) => y.out - y.in - (x.out - x.in))[0];
              const tk = c && mix.takes[c.take_id];
              return tk ? (
                <MiniWave
                  take={c.take_id}
                  url={tk.url}
                  seconds={tk.duration_s}
                  from={c.in}
                  to={c.out}
                />
              ) : null;
            })()}
          />
          <SendDialog
            open={dialog === "send" || dialog === "stems"}
            stems={dialog === "stems"}
            onClose={() => setDialog(null)}
            onSend={async ({ stems, timeline }) => {
              if (stems) {
                await renderMix(mix, { mode: "send", name: mix.name });
                setSaid("Sent");
                return;
              }
              const job = await renderMix(mix, { mode: "mix" });
              const t = await addToTimeline([job.take_id!], true, timeline ?? "new");
              setSaid(`Sent to ${t.name}`);
            }}
          />
          <MagicDialog
            open={dialog === "magic"}
            onClose={() => setDialog(null)}
            onSend={async (to) => {
              const b = await sendToMagic(mix, to);
              setSaid(
                <>
                  Sent to {b.name} ·{" "}
                  <Link href={`/magic?b=${encodeURIComponent(b.id)}`} className="text-t1 underline">
                    Open board
                  </Link>
                </>,
              );
            }}
          />
          <Versions
            open={dialog === "versions"}
            onClose={() => setDialog(null)}
            mix={mix}
            onRestore={m.restore}
          />
          <Modal
            open={dialog === "delete"}
            onClose={() => setDialog(null)}
            title={`Delete ${mix.name}?`}
            foot={{
              actions: (
                <button
                  type="button"
                  className="key danger"
                  onClick={() => (setDialog(null), void m.remove())}
                >
                  Delete
                </button>
              ),
            }}
          >
            <p className="m-0 text-meta text-t2">Its takes stay.</p>
          </Modal>
          <Modal
            open={!!unusedOf}
            onClose={() => setUnusedOf(null)}
            title="Delete unused versions?"
            foot={{
              actions: (
                <button
                  type="button"
                  className="key danger"
                  onClick={() => {
                    const take = unusedOf!;
                    setUnusedOf(null);
                    void deleteUnusedStretches(take)
                      .then((r) => (setSaid(`Deleted ${r.deleted}`), m.reload()))
                      .catch((e) => m.setError(message(e)));
                  }}
                >
                  Delete
                </button>
              ),
            }}
          >
            <p className="m-0 text-meta text-t2">Keeps Original</p>
          </Modal>
        </>
      )}
    </LevelsContext>
  );
}

/** An effect popup at its chip, closed by Esc or a press outside it. */
function PopupBox({
  at,
  onClose,
  children,
}: {
  at: DOMRect | null;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !at) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = at.right + 8 + w > innerWidth ? Math.max(8, at.left - w - 8) : at.right + 8;
    setPos({ left, top: Math.max(8, Math.min(innerHeight - h - 8, at.top - 40)) });
  }, [at]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (
        !ref.current?.contains(t) &&
        !t.closest(".mx-fx, .mx-ms .st, .mx-eqk, dialog, [role=menu]")
      )
        onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("pointerdown", down);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointerdown", down);
      removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="mx mx-pop" role="dialog" style={pos ?? { visibility: "hidden" }}>
      {children}
    </div>
  );
}

/** The Inspector (MX1): the track's colour and name, Track | Clip, the clip's waveform, the source take, the track's
 * rows (StripRows) or the clip's, Regenerate part and Show in Gallery. */
function Inspector({
  a,
  now,
  versions,
  heard,
  b,
  hear,
  stop,
  menu,
  rec,
  trackId,
  clipId,
  tab,
  setTab,
  openPopup,
  onDrag,
  onSet,
}: {
  a: Act;
  rec: Recorder;
  /** the playhead now (Regenerate part's menu) */
  now: () => number;
  /** the picked clip's versions (RG4), the one heard, B */
  versions: string[];
  heard: string;
  b: string;
  hear: (clip: string, take: string) => void;
  /** stops or clears a regenerate */
  stop: (id: string) => void;
  menu: (on: string) => Item[];
  trackId: string;
  clipId?: string;
  tab: "track" | "clip";
  setTab: (t: "track" | "clip") => void;
  openPopup: StripAct["openPopup"];
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
}) {
  const i = a.doc.tracks.findIndex((t) => t.id === trackId);
  const t = a.doc.tracks[i];
  if (!t) return null;
  const c = (clipId && t.clips.find((x) => x.id === clipId)) || t.clips[0];
  const take = c && a.mix.takes[c.take_id];
  const showClip = tab === "clip" && c;
  const g = c ? regensOn(a.mix, c.id)[0] : undefined;
  const rng = c && a.range?.clips.includes(c.id) ? a.range : null;
  // two values a row (Start · Length, Fade in · out): the clip tab fits the panel (user test 2026-12-09)
  const row = (label: string, value: string, label2?: string, value2?: string) => (
    <div key={label} className="zrw">
      <span>{label}</span>
      <span className="mono">{value}</span>
      <span className="grow" />
      {label2 && <span>{label2}</span>}
      {label2 && <span className="mono">{value2}</span>}
    </div>
  );
  return (
    <>
      <div className="zsh">
        <span className="mx-bar sq" style={stemVars(colourOf(t, i))} />
        <h2 className="ttl m-0 truncate">{t.name}</h2>
        <span className="grow" />
        <button
          type="button"
          className="chip h-8 w-8 justify-center px-0"
          aria-label="More"
          onClick={(e) => openMenu(e, { title: t.name, items: menu(t.id) })}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="seg" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "track"}
          onClick={() => setTab("track")}
        >
          Track
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "clip"}
          disabled={!c}
          onClick={() => setTab("clip")}
        >
          Clip
        </button>
      </div>
      {/* the name and tabs stay; the rest scrolls inside the panel, never the page (user test 2026-12-09) */}
      <div className="mx-isc">
        {c && take && (
          <MiniWave
            take={c.take_id}
            url={take.url}
            seconds={take.duration_s}
            from={c.in}
            to={c.out}
          />
        )}
        {take && (
          <div className="zrw">
            <span className="col">
              <b className="font-medium">{take.title}</b>
              <small>{t.stem ? `Stem · ${t.stem}` : clock(take.duration_s)}</small>
            </span>
          </div>
        )}
        {showClip ? (
          <div className="col g8">
            {row("Start", clock(c.at), "Length", clock(clipEnd(c) - c.at))}
            {row("Level", `${dbText(c.gain_db ?? 0)} dB`)}
            <StretchRows
              c={c}
              mix={a.mix}
              open={() => a.stretch?.open(c.id)}
              stop={() => a.stretch?.stop(c.id)}
            />
            {row(
              "Fade in",
              c.fade_in ? `${c.fade_in} s` : "Off",
              "Out",
              c.fade_out ? `${c.fade_out} s` : "Off",
            )}
            <button
              type="button"
              className="chip justify-center"
              onClick={(e) => openMenu(e, { title: take?.title ?? c.id, items: menu(c.id) })}
            >
              Clip ›
            </button>
            {rng && <RangeRows range={rng} />}
            {g && <RegenRows g={g} stop={() => stop(g.id)} />}
            {versions.length > 1 && c.id === clipId && (
              <VersionRows
                versions={versions}
                saved={c.take_id}
                heard={heard}
                b={b}
                hear={(take) => hear(c.id, take)}
                use={(take) => onSet([{ op: "clip", id: c.id, set: { take_id: take } }])}
              />
            )}
          </div>
        ) : (
          <>
            <StripRows s={t} r={{ doc: a.doc, openPopup, onDrag, onSet, menu }} />
            {rec.armed === t.id && (
              <InputRows
                rec={rec}
                onInputs={(e) => {
                  const it = rec.menu()[0];
                  if (it && it !== "-") openMenu(e, { title: "Input", items: it.items ?? [] });
                }}
              />
            )}
          </>
        )}
        <span className="grow" />
        <div className="col g8">
          {c &&
            (() => {
              const it = regenItem({ ...a, playhead: now() }, "clip", c) as MenuItem;
              return (
                <button
                  type="button"
                  className="chip justify-center"
                  aria-haspopup="menu"
                  aria-disabled={!!it.off || undefined}
                  title={it.off}
                  onClick={(e) =>
                    !it.off && openMenu(e, { title: "Regenerate part", items: it.items ?? [] })
                  }
                >
                  Regenerate part ›
                </button>
              );
            })()}
          {take && (
            <button
              type="button"
              className="chip justify-center"
              onClick={() => a.showTake(c.take_id)}
            >
              Show in Gallery
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** The Inspector of a bus (BU2): its colour, name and tag (`FX 1`, `Group`), More; an FX bus's Effect, Return and
 * Sources; a group's Level with Output, Effects, Sends, Tracks and Ungroup. */
function BusInspector({
  a,
  b,
  menu,
  openPopup,
  onDrag,
  onSet,
}: {
  a: Act;
  b: Bus;
  menu: (on: string) => Item[];
  openPopup: StripAct["openPopup"];
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
}) {
  const r = { doc: a.doc, openPopup, onDrag, onSet, menu };
  return (
    <>
      <div className="zsh">
        <span className="mx-bar sq" style={busVars(a.doc, b)} />
        <h2 className="ttl m-0 truncate">{b.name}</h2>
        <span className="bu-tag">{busTag(a.doc, b)}</span>
        <span className="grow" />
        <button
          type="button"
          className="chip h-8 w-8 justify-center px-0"
          aria-label="More"
          onClick={(e) => openMenu(e, { title: b.name, items: menu(b.id) })}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      {b.kind === "fx" ? <FxRows b={b} r={r} /> : <StripRows s={b} r={r} />}
      <span className="grow" />
      {b.kind === "group" && <UngroupBtn b={b} r={r} />}
    </>
  );
}
