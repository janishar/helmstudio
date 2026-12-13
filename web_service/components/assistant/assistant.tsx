"use client";
// The Assistant drawer (plan 18 §22.1, §22.6; docs/mock/Assistant.dc.html): over the right edge of every screen of
// the shell, from the dock item or ⌘J (Ctrl J); on a phone a bottom sheet that drops to one line while actions run.
// It shows the chat (your messages, its words, the action lines with Undo, the cards), runs a turn's actions in the
// tab that sent the message (others show it read-only with Continue here) and posts their results. Every text is
// rendered as text: React escapes it, nothing is parsed as HTML.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { EmptyState, ErrorNote, Modal, ModelsLink, Skeleton, Toast } from "@/components/kit";
import { askName } from "@/components/name-dialog";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUp,
  Power,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleMinus,
  Clock3,
  Copy,
  Ellipsis,
  Eye,
  EyeOff,
  BookText,
  TriangleAlert,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Minus,
  AArrowDown,
  AArrowUp,
  Monitor,
  PanelRight,
  Paperclip,
  PictureInPicture2,
  Settings,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Zap,
  X,
} from "lucide-react";
import { useStoredFlag } from "@/lib/hydrated";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { FullScreen } from "@/components/media";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { forget, useTakes } from "@/lib/take-cache";
import {
  ASSISTANT_CHANGED,
  putAssistantEnabled,
  MEMORY_TABS,
  ago,
  answerBlocks,
  applyEvent,
  asked,
  autoText,
  elsewhere,
  capNoticeId,
  ASSISTANT_ASK,
  inlineParts,
  limitOf,
  mentionParts,
  plainAnswer,
  modelName,
  noticeText,
  plainError,
  repeats,
  stepSummary,
  tabClientId,
  tabOpen,
  timecode,
  rememberOpen,
  rememberPlace,
  sourceText,
  storedPlace,
  toResult,
  undoName,
  waitingText,
  type Action,
  type Asked,
  type Entry,
  type Outcome,
  type Place,
  type ScreenCard,
  type Thread,
  type ThreadView,
} from "@/lib/assistant";
import { followEvents } from "@/lib/runs";
import {
  AWAIT_CAP_MS,
  IN_BACKGROUND,
  Registry,
  awaitIt,
  navigateTo,
  undoRuns,
} from "@/components/assistant/tools";
import {
  RunCardView,
  RunLine,
  RunsChip,
  StopRunDialog,
  useRunProbe,
  useRunRoutes,
  type RunActs,
  type RunCard,
} from "@/components/assistant/runs";
import { Options, Refs } from "@/components/assistant/answer";
import { atQuery, liveOptions, refText, splitOptions, withPicks } from "@/lib/answer-refs";
import { mod, openMenu, type Item } from "@/components/context-menu";
import {
  AtPicker,
  AttChip,
  SentAtt,
  SentFile,
  TakeMedia,
  type AtKey,
  type Pick,
} from "@/components/assistant/media";
import { AUDIO_ACCEPT, progressText, uploadFile, VIDEO_ACCEPT } from "@/lib/takes";
import {
  attachKind,
  clock,
  fileSub,
  MAX_FILES,
  MAX_MEDIA,
  overCap,
  readAttached,
} from "@/lib/attach";
import { TextArea } from "@/components/expand-text";
import { SkillLine } from "@/components/assistant/skills";
import { skillLines } from "@/lib/skills";

type Line = S<"AssistantLine">;
/** A line this tab ran (or is running): shown until the server's entry of the same id comes. */
type Local = { status: Line["status"]; text: string; bg?: boolean };
type Asking = { id: string; card: ScreenCard; busy?: boolean };

const page = (id: string) => (since: number) =>
  ok(
    api.GET("/v1/studio/assistant/threads/{thread_id}/events", {
      params: { path: { thread_id: id }, query: { since } },
    }),
  ) as Promise<S<"AssistantEventPage">>;

/** A moment for the screen to render what the last action changed and register its fresh actions and summary. */
/** a run card's end, as the toast and the pill say it */
const ENDED: Record<RunCard["state"], string> = {
  running: "running",
  done: "done",
  failed: "failed",
  cancelled: "stopped",
};
const settle = () => new Promise((r) => setTimeout(r, 150));
/** Phone width: the dock is the bar at the top and the drawer a bottom sheet. */
const PHONE = "(max-width: 767px)";
const usePhone = () =>
  useSyncExternalStore(
    (f) => {
      const m = matchMedia?.(PHONE);
      m?.addEventListener("change", f);
      return () => m?.removeEventListener("change", f);
    },
    () => typeof matchMedia === "function" && matchMedia(PHONE).matches,
    () => false,
  );

/** The window's size, again on every resize (the floating drawer is clamped to it). */
const useWin = () =>
  useSyncExternalStore(
    (f) => {
      addEventListener("resize", f);
      return () => removeEventListener("resize", f);
    },
    () => `${innerWidth} ${innerHeight}`,
    () => "0 0",
  );
/** The floating drawer (plan 36 §40): 340 wide, its height dragged at the bottom edge (320 up, 500 at first, kept in
 * this browser), capped to the window, 14 px from its edges; under 1024 px it docks. */
const FW = 340;
const EDGE = 14;
const WIDE = 1024;
const MIN_H = 320;
const H_KEY = "helm.assistant.height";
let FH = 500; // ponytail: one floating height per page, read by clampTo; the component re-renders on change
const clampTo = (w: number, h: number, left: number, top: number) => ({
  left: Math.round(Math.min(Math.max(left, EDGE), w - FW - EDGE)),
  top: Math.round(Math.min(Math.max(top, EDGE), h - Math.min(FH, h - 2 * EDGE) - EDGE)),
});

const words = (name: string) =>
  name.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`).replace(/^./, (c) => c.toUpperCase());

/** The assistant of the signed-in user: status, the chat, the screen registry, and the tab's runner. Nothing is asked
 * until the user is known. Plan 32: the dock item (Chat) shows once the status is read, in every state; off or not set
 * up, the drawer shows a setup message; an admin's first sign-in to a deployment never set up opens it by itself once. */
export function useAssistant(me: S<"User"> | null) {
  const router = useRouter();
  const [reg] = useState(() => new Registry());
  const [cid] = useState(tabClientId);
  const [status, setStatus] = useState<S<"AssistantStatus"> | null>(null);
  const [view, setView] = useState<ThreadView | null>(null);
  const [capRead, setCapRead] = useState<string | undefined>(); // the cap notice the status was read after
  // reopen after a reload of this tab (false on the server; the drawer only renders once the status has loaded)
  const [open, setOpenState] = useState(tabOpen);
  // opened by itself on first launch (plan 32): its message says so until it is closed
  const [first, setFirst] = useState(false);
  const [shrunk, setShrunk] = useState(false);
  const [local, setLocalState] = useState<Record<string, Local>>({});
  const [undone, setUndone] = useState<Record<string, boolean>>({});
  const [asking, setAsking] = useState<Asking | null>(null);
  const [running, setRunning] = useState<{ n: number; of: number; text: string } | null>(null);
  // Stop pressed while a turn works: "Stopping…" until the chat is idle (board frame 15; item 27)
  const [stopFor, setStopFor] = useState<string | null>(null); // the thread it stops
  // the runs it started on this screen still going when Stop was pressed (Magic): "Stop its runs too"
  const [runsLeft, setRunsLeft] = useState<{ going: number; stop: () => void } | null>(null);
  const [error, setError] = useState("");
  const undoFns = useRef<Record<string, NonNullable<Outcome["undo"]>>>({});
  const answerRef = useRef<((a: "yes" | "no" | "gone" | "always") => void) | null>(null);
  // plan 46: the kinds of Undo-able change "Always allow" was said for, per chat ("<thread>:<card kind>")
  const allowed = useRef(new Set<string>());
  const threadRef = useRef<string | undefined>(undefined);
  const handled = useRef(new Set<string>());
  const stop = useRef(false);
  // Stop pressed while the turn works: its next park, if it parks before ending, runs nothing
  const stopNext = useRef(false);
  // the await in flight (plan 80): Stop drops it at once, the run goes on; Background or a message moves it
  const awaiting = useRef<AbortController | null>(null);
  const awaitingRun = useRef(false); // a message moves only a run's wait; a job's or download's takes it as a steer
  const batching = useRef<Promise<void> | null>(null); // this tab's batch, until its results posted
  const threadId = view?.thread.id;
  useEffect(() => {
    threadRef.current = threadId;
  });

  useEffect(() => {
    reg.configure(me?.roles ?? [], {
      navigate: (a) =>
        navigateTo(reg, a as Parameters<typeof navigateTo>[1], (url) => router.push(url)),
      await: async (a, { progress }) => {
        const c = new AbortController();
        awaiting.current = c;
        awaitingRun.current = a.what === "run";
        try {
          return await awaitIt(
            a as { what: string; id: string; background?: boolean },
            progress,
            AWAIT_CAP_MS,
            c.signal,
          );
        } finally {
          if (awaiting.current === c) awaiting.current = null;
        }
      },
      readScreen: (a) => reg.read(String(a.part), a.from as number | undefined),
      menu: (a) => reg.menu(String(a.on)),
      press: (a) => reg.press(String(a.on), String(a.id), a.value),
    });
  }, [reg, me, router]);

  const setOpen = useCallback((o: boolean | ((x: boolean) => boolean)) => {
    setOpenState((x) => {
      const next = typeof o === "function" ? o(x) : o;
      rememberOpen(next);
      return next;
    });
    setShrunk(false);
    setFirst(false);
  }, []);
  const setLocal = (id: string, l: Local) => setLocalState((m) => ({ ...m, [id]: l }));
  // size (alpha.2 item 4, board frame 9): full screen, and minimized to the small bar; Close ends both, ⌘J and Esc
  // go back to the bar when it was minimized
  const [full, setFull] = useState(false);
  const [min, setMin] = useState(false);
  const close = useCallback(() => {
    setOpen(false);
    setMin(false);
  }, [setOpen]);
  const minimize = useCallback(() => {
    setOpen(false);
    setMin(true);
  }, [setOpen]);

  // the status and the newest chat, once the user is known, and again when the Assistant page saves (no reload)
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const bump = () => setRev((n) => n + 1);
    window.addEventListener(ASSISTANT_CHANGED, bump);
    return () => window.removeEventListener(ASSISTANT_CHANGED, bump);
  }, []);
  useEffect(() => {
    if (!me) return;
    let stop = false;
    ok(api.GET("/v1/studio/assistant/threads"))
      .then(async (l) => {
        if (stop) return;
        setStatus(l.status);
        if (l.status.first_launch) {
          // once: the mark is the user's own, server side (the Mac app and a browser agree)
          void api.POST("/v1/studio/assistant/first-launch").catch(() => undefined);
          setOpen(true);
          setFirst(true);
        }
        const t = l.status.enabled ? l.threads[0] : undefined;
        if (!t) return;
        const d = await ok(
          api.GET("/v1/studio/assistant/threads/{thread_id}", {
            params: { path: { thread_id: t.id } },
          }),
        );
        if (stop) return;
        setView({ thread: d, entries: d.entries });
        setCapRead(capNoticeId(d.entries));
      })
      .catch(() => undefined); // no assistant: no dock item
    return () => {
      stop = true;
    };
  }, [me, rev, setOpen]);

  // the chip's Cache: the model's 30-day rate from the admin cache endpoint (an admin only; anyone else, or no
  // row for it, falls back to the turn's rate). Read with the status and again when the Assistant page saves;
  // keyed by provider and model, so a switch shows the fallback until its own row lands.
  const provider = status?.provider;
  const [cache, setCache] = useState<{ key: string; rate: number | null } | null>(null);
  useEffect(() => {
    if (!status?.can_set_up || !provider?.name || !provider.model) return;
    const key = `${provider.name}/${provider.model}`;
    let stop = false;
    ok(api.GET("/v1/studio/admin/assistant/cache"))
      .then((c) => {
        if (!stop)
          setCache({
            key,
            rate: c.models.find((m) => `${m.provider}/${m.model}` === key)?.hit_rate ?? null,
          });
      })
      .catch(() => {
        if (!stop) setCache({ key, rate: null });
      });
    return () => {
      stop = true;
    };
  }, [status, provider, rev]);
  const modelKey = provider?.name && provider.model ? `${provider.name}/${provider.model}` : null;
  const cacheRate = cache && modelKey === cache.key ? cache.rate : null;

  // a cap notice is checked against the caps read after it (the admin may have raised or lowered them since the
  // status was read): until that read, the notice alone decides
  const capId = capNoticeId(view?.entries);
  useEffect(() => {
    if (!capId || capId === capRead) return;
    let stop = false;
    ok(api.GET("/v1/studio/assistant/threads"))
      .then((l) => {
        if (stop) return;
        setStatus(l.status);
        setCapRead(capId);
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [capId, capRead]);

  // the chat's events, live
  useEffect(() => {
    if (!threadId) return;
    return followEvents<S<"AssistantEvent">>(
      `/api/v1/studio/assistant/threads/${encodeURIComponent(threadId)}/events`,
      ["entry", "thread"],
      (e) => setView((v) => (v && v.thread.id === threadId ? applyEvent(v, e) : v)),
      page(threadId),
    );
  }, [threadId]);

  const post = useCallback(async (id: string, body: S<"AssistantPost">) => {
    try {
      const r = await ok(
        api.POST("/v1/studio/assistant/threads/{thread_id}/messages", {
          params: { path: { thread_id: id } },
          body,
        }),
      );
      setError("");
      setView((v) =>
        v && v.thread.id === id
          ? {
              // a steer or Stop leaves the running turn as the events have it (the reply's snapshot may be older)
              thread: r.steer || body.kind === "stop" ? v.thread : r.thread,
              entries:
                r.entry && !v.entries.some((x) => x.id === r.entry!.id)
                  ? [...v.entries, r.entry]
                  : v.entries,
            }
          : v,
      );
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    }
  }, []);

  /** A screen card: the drawer opens on it; Yes calls the screen's own function, Not now cancels, and leaving the
   * screen cancels it too. */
  const ask = useCallback(
    (id: string, a: Asked, key: number | null, asks?: string) =>
      new Promise<Outcome>((resolve) => {
        // "Always allow" said in this chat for this kind of Undo-able change (plan 46): its Yes without the card
        const allowKey = `${threadRef.current}:${a.card.kind}`;
        if (a.card.always && !a.card.danger && allowed.current.has(allowKey)) {
          a.yes()
            .catch((e: unknown) => ({ status: "failed" as const, text: message(e) }))
            .then(resolve);
          return;
        }
        setOpenState(true);
        setShrunk(false);
        setAsking({ id, card: a.card });
        // Auto on but this one still asks (API 1.68): its line says why, above the card
        setLocal(id, { status: "waiting", text: asks ?? waitingText(a.card) });
        const off = reg.subscribe(() => key !== null && !reg.alive(key) && answer("gone"));
        function answer(how: "yes" | "no" | "gone" | "always") {
          off();
          answerRef.current = null;
          if (how === "always") allowed.current.add(allowKey);
          if (how === "no" || how === "gone") {
            setAsking(null);
            return resolve({
              status: "cancelled",
              text:
                how === "gone"
                  ? "Cancelled: you left the screen"
                  : `Not now · ${a.card.go[0]}${a.card.go.slice(1).toLowerCase()}`,
            });
          }
          setAsking({ id, card: a.card, busy: true });
          a.yes()
            .catch((e: unknown) => ({ status: "failed" as const, text: message(e) }))
            .then((o) => {
              setAsking(null);
              resolve(o);
            });
        }
        answerRef.current = answer;
      }),
    [reg],
  );

  /** The parked turn's actions, in order, in this tab; then their results with the screen now (after a navigate,
   * whose later actions are dropped, the new screen). */
  const runBatch = useCallback(
    async (t: Thread, p: S<"AssistantPending">) => {
      stop.current = stopNext.current;
      stopNext.current = false;
      const results = [];
      let moved = false;
      if (typeof matchMedia === "function" && matchMedia(PHONE).matches) setShrunk(true);
      for (const [i, a] of p.actions.entries()) {
        if (moved || stop.current) {
          const text = moved
            ? "Did not run · went to another screen"
            : "Did not run · you stopped it";
          setLocal(a.id, { status: "did_not_run", text });
          results.push(toResult(a.id, { status: "did_not_run", text }));
          continue;
        }
        // each action acts on the screen as the ones before it left it (Create's actions read the last render)
        if (i > 0) await settle();
        const first = `${words(a.name)}…`;
        // plan 80 (BG1): a wait on a run has Background on its line
        const bg = a.name === "await" && (a.args as { what?: string }).what === "run";
        setRunning({ n: i + 1, of: p.actions.length, text: first });
        setLocal(a.id, { status: "running", text: first, bg });
        const progress = (text: string) => {
          setLocal(a.id, { status: "running", text, bg });
          setRunning({ n: i + 1, of: p.actions.length, text });
        };
        const { out, key } = await reg.run(a as Action, progress);
        // Auto (API 1.68, board frame 13): pipelines let it run by itself: its Yes without the card, "Auto · " first,
        // and a generation's Undo stops its runs and deletes their takes
        let o = !asked(out)
          ? out
          : a.auto
            ? await out
                .yes(true)
                .catch((e: unknown): Outcome => ({ status: "failed", text: message(e) }))
            : await ask(a.id, out, key, a.asks);
        if (a.auto && o.status === "done") {
          const runs = (o.result as { run_ids?: unknown } | undefined)?.run_ids;
          o = {
            ...o,
            text: autoText(o.text),
            undo:
              o.undo ??
              (Array.isArray(runs) && runs.length
                ? { undo: () => undoRuns(runs as string[]) }
                : undefined),
          };
        }
        if (o.undo) undoFns.current[a.id] = o.undo;
        setLocal(a.id, {
          status:
            o.status === "still_running"
              ? (o.result as { background?: boolean } | undefined)?.background
                ? "done"
                : "running"
              : (o.status as Line["status"]),
          text: o.text,
        });
        results.push(toResult(a.id, o));
        if (a.name === "navigate" && o.status === "done") moved = true;
      }
      setRunning(null);
      // the screen as the actions left it, after their renders (a switchTo's new form): without it the model reads
      // the summary sent with the message, sees the old workflow and switches again (the switch loop)
      await settle();
      await post(t.id, {
        kind: "results",
        client_id: cid,
        turn: p.turn,
        results,
        screen: reg.summary(),
      });
    },
    [ask, cid, post, reg],
  );

  // a parked turn whose actions this tab runs
  const thread = view?.thread;
  useEffect(() => {
    const p = thread?.pending;
    if (!thread || thread.state !== "waiting" || thread.client_id !== cid || !p?.actions.length)
      return;
    const k = `${thread.id}:${p.turn}:${p.actions.map((a) => a.id).join()}`;
    if (handled.current.has(k)) return;
    handled.current.add(k);
    const b = runBatch(thread, p).finally(() => {
      if (batching.current === b) batching.current = null;
    });
    batching.current = b;
  }, [thread, cid, runBatch]);
  // the stopped turn ended without parking: a later turn's batch runs as usual
  useEffect(() => {
    if (thread?.state === "idle") stopNext.current = false;
  }, [thread?.state]);
  // it ends once the chat is idle, or another chat opens
  if (
    stopFor &&
    (stopFor !== thread?.id || (thread.state !== "working" && thread.state !== "waiting"))
  )
    setStopFor(null);

  const send = useCallback(
    async (text: string, takes: string[] = [], files: S<"AssistantFile">[] = []) => {
      const t = text.trim();
      if (!t) return false;
      setRunsLeft(null); // a new message: the offer goes
      // plan 80: a message while it waits on a run moves the wait to the background first, so the turn reads it now
      if (awaiting.current && awaitingRun.current) {
        awaiting.current.abort("message");
        await batching.current;
      }
      let id = view?.thread.id;
      if (!id) {
        try {
          const n = await ok(
            api.POST("/v1/studio/assistant/threads", { body: { client_id: cid } }),
          );
          setView({ thread: n, entries: [] });
          id = n.id;
        } catch (e) {
          setError(message(e));
          return false;
        }
      }
      return post(id, {
        kind: "message",
        client_id: cid,
        text: t,
        screen: reg.summary(),
        ...(takes.length > 0 && { takes }),
        ...(files.length > 0 && { files }),
      });
    },
    [cid, post, reg, view?.thread.id],
  );

  // plan 51 phase 4: a screen's ask (askAssistant) opens the drawer and sends it as the user's message
  useEffect(() => {
    const onAsk = (e: Event) => {
      setOpen(true);
      void send(String((e as CustomEvent).detail ?? ""));
    };
    window.addEventListener(ASSISTANT_ASK, onAsk);
    return () => window.removeEventListener(ASSISTANT_ASK, onAsk);
  }, [send, setOpen]);

  /** Leaves the chat on screen: a card it waits on is cancelled ("you left the screen"), the rest of its batch stops. */
  const leave = useCallback(() => {
    answerRef.current?.("gone");
    stop.current = true;
    stopNext.current = false;
    setLocalState({});
    setError("");
  }, []);

  const newChat = useCallback(async () => {
    try {
      const n = await ok(api.POST("/v1/studio/assistant/threads", { body: { client_id: cid } }));
      leave();
      setView({ thread: n, entries: [] });
    } catch (e) {
      setError(message(e));
    }
  }, [cid, leave]);

  /** Auto mode's switch (API 1.68, board frame 13): per chat, starts off; a chat is made first when there is none. */
  const setAuto = useCallback(
    async (on: boolean) => {
      try {
        const id =
          threadId ??
          (await ok(api.POST("/v1/studio/assistant/threads", { body: { client_id: cid } }))).id;
        const t = await ok(
          api.PATCH("/v1/studio/assistant/threads/{thread_id}", {
            params: { path: { thread_id: id } },
            body: { auto: on },
          }),
        );
        setView((v) =>
          v && v.thread.id === t.id ? { ...v, thread: t } : { thread: t, entries: [] },
        );
      } catch (e) {
        setError(message(e));
      }
    },
    [cid, threadId],
  );

  // the Chats list (board frame 7): the chats newest first, read when the list opens
  const [chats, setChats] = useState<Thread[] | null>(null);
  const loadChats = useCallback(() => {
    ok(api.GET("/v1/studio/assistant/threads"))
      .then((l) => setChats(l.threads))
      .catch((e) => setError(message(e)));
  }, []);
  /** Rename a chat (G7): its title from now on; the list reads again. */
  const renameChat = useCallback(
    async (id: string, title: string) => {
      try {
        await ok(
          api.PATCH("/v1/studio/assistant/threads/{thread_id}", {
            params: { path: { thread_id: id } },
            body: { title },
          }),
        );
        setView((v) => (v?.thread.id === id ? { ...v, thread: { ...v.thread, title } } : v));
        loadChats();
      } catch (e) {
        setError(message(e));
      }
    },
    [loadChats],
  );
  /** Delete a chat (G7, after its confirm): the open one leaves the drawer empty. */
  const deleteChat = useCallback(
    async (id: string) => {
      try {
        await ok(
          api.DELETE("/v1/studio/assistant/threads/{thread_id}", {
            params: { path: { thread_id: id } },
          }),
        );
        if (view?.thread.id === id) {
          leave();
          setView(null);
        }
        loadChats();
      } catch (e) {
        setError(message(e));
      }
    },
    [loadChats, leave, view],
  );
  /** An older chat picked: its whole thread comes back; writing in it works as in the newest one. */
  const openChat = useCallback(
    async (id: string) => {
      try {
        const d = await ok(
          api.GET("/v1/studio/assistant/threads/{thread_id}", {
            params: { path: { thread_id: id } },
          }),
        );
        leave();
        setView({ thread: d, entries: d.entries });
        setCapRead(capNoticeId(d.entries));
      } catch (e) {
        setError(message(e));
      }
    },
    [leave],
  );

  const answerCard = (cardId: string, yes: boolean) =>
    threadId &&
    void post(threadId, {
      kind: "answer",
      client_id: cid,
      card_id: cardId,
      answer: yes ? "yes" : "not_now",
    });
  // API 1.87: the waiting server cards go to the screens (the Magic page draws a board_edit card on its board, its
  // Apply and Discard answer it) with a key that moves as the chat does (the page reads its board again)
  const cardAnswer = useRef(answerCard);
  useEffect(() => {
    cardAnswer.current = answerCard;
  });
  const entries = view?.entries;
  const chatState = view?.thread.state;
  useEffect(() => {
    const cards = (entries ?? []).flatMap((e) =>
      e.kind === "card" && e.card?.state === "waiting" ? [e.card] : [],
    );
    reg.setServer(
      cards,
      `${threadId ?? ""}:${entries?.length ?? 0}:${chatState ?? ""}`,
      (id, yes) => cardAnswer.current(id, yes),
    );
  }, [reg, entries, chatState, threadId]);
  const continueHere = () => threadId && void post(threadId, { kind: "continue", client_id: cid });
  // plan 80: a run card's Continue, the wait's Background chip, the take a card opens, Stop run…'s confirm
  const continueRun = (runId: string) =>
    threadId && void post(threadId, { kind: "continue", client_id: cid, run_id: runId });
  const toBackground = () => awaiting.current?.abort("bg");
  const [viewing, setViewing] = useState<string | null>(null);
  const [stopping2, setStopping2] = useState<RunCard | null>(null);
  // the running turn takes a message as a steer (board frame 8): while it works, or runs this tab's actions
  const t = view?.thread;
  const steering =
    !!t &&
    !elsewhere(t, cid) &&
    (t.state === "working" || (t.state === "waiting" && !!t.pending?.actions.length));
  /** Stop: this tab's actions stop, a screen card is cancelled, and the turn ends at its next step. */
  const stopAll = () => {
    stop.current = true;
    awaiting.current?.abort("stop"); // plan 80: the wait ends now, the run goes on
    reg
      .current()
      ?.spec.runs?.()
      .then(
        (r) => setRunsLeft(r.going ? r : null),
        () => undefined,
      );
    answerRef.current?.("no");
    if (threadId && steering) {
      setStopFor(threadId);
      stopNext.current = true;
      void post(threadId, { kind: "stop", client_id: cid });
    }
  };
  const toggleUndo = async (l: Line) => {
    const was = !!undone[l.id];
    try {
      if (l.memory_id && !was)
        await ok(
          api.DELETE("/v1/studio/assistant/memory/{item_id}", {
            params: { path: { item_id: l.memory_id } },
          }),
        );
      else if (l.take_ids && !was)
        // API 1.70: a plugin tool's new takes; Undo deletes them (no Redo)
        for (const take_id of l.take_ids) {
          await ok(api.DELETE("/v1/studio/takes/{take_id}", { params: { path: { take_id } } }));
          forget([take_id]); // the answer's [[take:<id>]] shows it gone
        }
      else {
        const f = undoFns.current[l.id];
        if (!f || (was && !f.redo)) return;
        await (was ? f.redo?.() : f.undo());
      }
      setUndone((u) => ({ ...u, [l.id]: !was }));
    } catch (e) {
      setError(message(e));
    }
  };

  const enabled = !!status?.enabled;
  const ready = !!status;
  // ⌘J (Ctrl J) opens and closes it on any screen, in every state (plan 32); ⇧⌘J toggles full screen (opening it
  // full when closed)
  useEffect(() => {
    if (!ready) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (e.shiftKey) {
          setFull(!(open && full));
          setOpen(true);
        } else setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready, setOpen, open, full]);

  // a new answer is one that came while the drawer was not open (the minimized bar's green dot)
  // plan 80: a background run's end counts as news too (the pill's dot)
  const lastAnswer = view?.entries.findLast(
    (e) => e.kind === "assistant" || (e.kind === "run" && e.run?.state !== "running"),
  );
  const lastId = lastAnswer?.id ?? null;
  const [seen, setSeen] = useState<string | null | undefined>(undefined);
  if (view && (seen === undefined || (open && seen !== lastId))) setSeen(lastId);

  /** Retry on a broken answer (item 24): your last message again, the one that started the turn (a steer read
   * while it worked is not it); steers sent as the next message are that message together. */
  const retry = useCallback(() => {
    const mine = (view?.entries ?? []).filter(
      (e) => e.kind === "user" && (!e.steer || e.steer === "next"),
    );
    let i = mine.length - 1;
    if (mine[i]?.steer === "next") while (i > 0 && mine[i - 1].steer === "next") i--;
    const text = mine
      .slice(Math.max(0, i))
      .map((e) => e.text ?? "")
      .join("\n\n");
    if (text.trim()) void send(text);
  }, [view, send]);

  // docked or floating, remembered per user in this browser (plan 36 §40); read again when the user changes
  const [ww, wh] = useWin().split(" ").map(Number);
  const uid = me?.id;
  const [placed, setPlaced] = useState<{ uid?: string; p: Place }>({ p: null });
  if (placed.uid !== uid) setPlaced({ uid, p: uid ? storedPlace(uid) : null });
  const setPlace = useCallback(
    (p: Place) => {
      setPlaced({ uid, p });
      if (uid) rememberPlace(uid, p);
    },
    [uid],
  );
  const wide = ww >= WIDE;
  const floating = !!placed.p && wide && enabled && !full;
  const pos = floating ? clampTo(ww, wh, placed.p!.x * ww, placed.p!.y * wh) : null;

  // plan 80: the chat's background runs, the running ones read every 5 s while the drawer is open
  const routes = useRunRoutes();
  const runCards = (view?.entries ?? []).flatMap((e) => (e.kind === "run" && e.run ? [e.run] : []));
  const going = runCards.filter((c) => c.state === "running");
  const probe = useRunProbe(
    going.map((c) => c.run_id),
    open,
  );
  const vt = view?.thread;
  const runActs: RunActs = {
    continueRun,
    retry: (c) => void send(`Retry ${c.title}`),
    open: (c) => (c.take_ids[0] ? setViewing(c.take_ids[0]) : routes.openRun(c.run_id)),
    openRun: routes.openRun,
    gallery: routes.gallery,
    stop: setStopping2,
    busy: vt && vt.state !== "idle" ? (vt.auto ? "Auto goes on" : "Working") : undefined,
  };

  const readOnly = elsewhere(view?.thread, cid);
  const serverCardWaits =
    !readOnly && !!view?.entries.some((e) => e.kind === "card" && e.card?.state === "waiting");
  return {
    reg,
    cid,
    status,
    /** the model's 30-day cache rate (an admin's; null: no row for it or not an admin — the chip falls back to the turn's rate) */
    cacheRate,
    capLimits: capId === capRead ? status?.limits : undefined,
    enabled,
    ready,
    first,
    /** read the status again (after the Assistant page saves, Turn on) */
    refresh: () => setRev((n) => n + 1),
    view,
    open,
    setOpen,
    close,
    full,
    setFull,
    /** the window, whether it is wide enough to float in, and where it floats (px, clamped) or null docked */
    win: { w: ww, h: wh },
    wide,
    floating,
    pos,
    setPlace,
    min,
    minimize,
    newAnswer:
      !open && !!lastId && lastId !== seen
        ? lastAnswer?.run
          ? `${lastAnswer.run.title} ${ENDED[lastAnswer.run.state]}`
          : (lastAnswer?.text ?? "")
        : null,
    retry,
    shrunk,
    setShrunk,
    local,
    undone,
    // an Auto step's Undo deletes what it made: no Redo after it
    canUndo: (l: Line) =>
      !!l.memory_id ||
      !!l.take_ids ||
      (!!undoFns.current[l.id] && (!undone[l.id] || !!undoFns.current[l.id].redo)),
    asking,
    answerAsk: (yes: boolean | "always") =>
      answerRef.current?.(yes === "always" ? "always" : yes ? "yes" : "no"),
    running,
    error,
    setError,
    send,
    newChat,
    setAuto,
    chats,
    loadChats,
    openChat,
    renameChat,
    deleteChat,
    answerCard,
    continueHere,
    continueRun,
    toBackground,
    going,
    runningN: vt?.running ?? going.length,
    probe,
    runActs,
    viewing,
    setViewing,
    stopRun: stopping2,
    setStopRun: setStopping2,
    stopAll,
    stopping: !!stopFor,
    runsLeft,
    /** Stop its runs too, or leave them going */
    stopRuns: (yes: boolean) => {
      if (yes) runsLeft?.stop();
      setRunsLeft(null);
    },
    steering,
    toggleUndo,
    readOnly,
    cardWaits: !!asking || serverCardWaits,
  };
}
export type AssistantApi = ReturnType<typeof useAssistant>;

/** "Thinking… N s" (plan 29, 33.7), "Working… N s" for a model that does not think (owner, 2026-11-25): a quiet reply
 * bubble under the last message, whole seconds since this tab saw the model call start; the reply replaces it. */
/** 1000000 → "1M", 157000 → "157k", 1500 → "1.5k", 900 → "900": the model chip's Context. */
export function kTokens(n: number): string {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M`;
  return n < 1000 ? String(n) : `${+(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
}

function Thinking({ since, thinks }: { since: number; thinks: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="msg think" role="status" aria-live="off">
      <LoaderCircle size={12} strokeWidth={3} aria-hidden className="run" />
      {thinks ? "Thinking…" : "Working…"} {Math.max(0, Math.floor((now - since) / 1000))} s
    </div>
  );
}

const TONE: Record<Line["status"], string> = {
  running: "run",
  waiting: "wait",
  done: "ok",
  undone: "skip",
  did_not_run: "skip",
  failed: "bad",
  cancelled: "skip",
};
function LineIcon({ status, text }: { status: Line["status"]; text: string }) {
  const p = { size: 14, strokeWidth: 2.5, "aria-hidden": true, className: TONE[status] } as const;
  if (status === "running")
    return /^Look/.test(text) ? (
      <Eye {...p} strokeWidth={2} />
    ) : /^Waiting for you/.test(text) ? (
      <Clock3 {...p} strokeWidth={2} className={TONE.waiting} />
    ) : (
      <LoaderCircle {...p} />
    );
  if (status === "waiting") return <Clock3 {...p} strokeWidth={2} />;
  if (status === "failed") return <X {...p} />;
  if (status === "did_not_run" || status === "cancelled")
    return <CircleMinus {...p} strokeWidth={2} />;
  if (/^(Opened|Went to)/.test(text)) return <ArrowRight {...p} strokeWidth={2} />;
  if (/^Remembered/.test(text)) return <Brain {...p} strokeWidth={2} />;
  if (text === "Stopped") return <CircleMinus {...p} strokeWidth={2} className="skip" />; // plan 80 (BG6)
  if (/^Read more · /.test(text)) return <BookText {...p} strokeWidth={2} className="skip" />; // plan 46: readScreen
  if (/^Auto · /.test(text)) return <Zap {...p} strokeWidth={2} />; // ran by itself (board frame 13)
  return <Check {...p} />;
}

// Models answer in light markdown despite the prompt: show **bold** as bold and drop `code` ticks.
function Text({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(\*\*[^*\n]+\*\*)/)
        .map((s, j) =>
          j % 2 ? (
            <b key={j}>{s.slice(2, -2)}</b>
          ) : (
            <Mentions key={j} text={s.replace(/`([^`\n]+)`/g, "$1")} />
          ),
        )}
    </>
  );
}

function Mentions({ text }: { text: string }) {
  return (
    <>
      {mentionParts(text).map((p, i) =>
        p.at ? (
          <span key={i} className="mn">
            {p.t}
          </span>
        ) : (
          p.t
        ),
      )}
    </>
  );
}

/** Moves the Timeline's playhead; `max` is the open sequence's length (s). */
type Seek = ((s: number) => void) & { max: number };

/** Renders a run of plain answer text: refs as chips (items 17, 19); never given code. */
type RefsHook = (t: string, key: number) => React.ReactNode;

/** An answer's line (item 22): bold, italic, inline code, @handles; a timecode is a chip that jumps the Timeline's
 * playhead when `seek` is given (on the Timeline) and the time is within the sequence, else text. Plain, bold and
 * italic text goes through `refs` when given. */
function Inlines({ text, seek, refs }: { text: string; seek?: Seek; refs?: RefsHook }) {
  const t = (x: string, k: number) => (refs ? refs(x, k) : x);
  return (
    <>
      {inlineParts(text).map((p, i) =>
        p.k === "b" ? (
          <b key={i}>{t(p.t, 0)}</b>
        ) : p.k === "i" ? (
          <i key={i}>{t(p.t, 0)}</i>
        ) : p.k === "code" ? (
          <code key={i}>{p.t}</code>
        ) : p.k === "at" ? (
          <span key={i} className="mn">
            {p.t}
          </span>
        ) : p.k === "tc" && seek && timecode(p.t) <= seek.max ? (
          <button
            key={i}
            type="button"
            className="tc"
            aria-label={`Jump the Timeline to ${p.t}`}
            title={`Jump the Timeline to ${p.t}`}
            onClick={() => seek(timecode(p.t))}
          >
            {p.t}
          </button>
        ) : p.k ? (
          p.t
        ) : (
          t(p.t, i)
        ),
      )}
    </>
  );
}

const copyText = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

function CopyButton({
  text,
  label,
  children,
}: {
  text: string | (() => string);
  label?: string;
  children: string;
}) {
  const [did, setDid] = useState(false);
  return (
    <button
      type="button"
      className="un"
      aria-label={label}
      onClick={() =>
        void navigator.clipboard?.writeText(typeof text === "function" ? text() : text).then(
          () => {
            setDid(true);
            setTimeout(() => setDid(false), 1500);
          },
          () => undefined,
        )
      }
    >
      <Copy size={12} aria-hidden />
      {did ? "Copied" : children}
    </button>
  );
}

/** Text clamped to 3 lines with a chevron to show all when it is longer (items 5, 24; board frame 17): measured, so
 * short text has none. A reply clamps once, as a whole bubble, never per paragraph (owner, 2026-11-25). */
function Clamp({
  children,
  k,
  whole = false,
}: {
  children: React.ReactNode;
  k: string;
  /** shown in full (a plan or a code block: board frames 10a, 10f) */
  whole?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [open, setMore] = useState(false);
  const more = open || whole;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || more) return;
    const measure = () => setOver(el.scrollHeight > el.clientHeight + 1);
    measure();
    // measured again when its width changes (the drawer opening, full screen)
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [k, more]);
  return (
    <>
      <div ref={ref} className={more ? "unclamp" : over ? "clamp over" : "clamp"}>
        {children}
      </div>
      {!whole && (over || more) && (
        <button
          type="button"
          className="mmore"
          aria-expanded={more}
          aria-label={more ? "Show less" : "Show all"}
          title={more ? "Show less" : "Show all"}
          onClick={() => setMore(!more)}
        >
          {more ? (
            <ChevronUp size={14} strokeWidth={2.25} aria-hidden />
          ) : (
            <ChevronDown size={14} strokeWidth={2.25} aria-hidden />
          )}
        </button>
      )}
    </>
  );
}

/** One answer (item 22, board frame 10a): its blocks as plain elements, never HTML; no headings or tables. */
function Answer({ text, seek, refs }: { text: string; seek?: Seek; refs?: RefsHook }) {
  const blocks = answerBlocks(text);
  return (
    <>
      {blocks.map((b, i) =>
        b.k === "p" ? (
          <p key={i}>
            <Inlines text={b.text} seek={seek} refs={refs} />
          </p>
        ) : b.k === "take" ? (
          <TakeMedia key={i} id={b.id} />
        ) : b.k === "code" ? (
          <div key={i} className="cb">
            <div>
              {b.lang || "code"}
              <CopyButton text={b.text} label={`Copy the ${b.lang || "code"}`}>
                Copy
              </CopyButton>
            </div>
            <pre>{b.text}</pre>
          </div>
        ) : b.k === "plan" ? (
          <ul key={i} className="plan" aria-label="Plan">
            {b.items.map((x, j) => (
              <li key={j} className={x.done ? undefined : "todo"}>
                {x.done ? (
                  <Check size={14} strokeWidth={2.5} aria-hidden className="ok" />
                ) : (
                  <Clock3 size={14} strokeWidth={2} aria-hidden />
                )}
                <span>
                  <span className="sr-only">{x.done ? "Done: " : "To do: "}</span>
                  <Inlines text={x.text} seek={seek} refs={refs} />
                </span>
              </li>
            ))}
          </ul>
        ) : b.k === "ol" ? (
          <ol key={i}>
            {b.items.map((x, j) => (
              <li key={j}>
                <Inlines text={x} seek={seek} refs={refs} />
              </li>
            ))}
          </ol>
        ) : (
          <ul key={i} className="md">
            {b.items.map((x, j) => (
              <li key={j}>
                <Inlines text={x} seek={seek} refs={refs} />
              </li>
            ))}
          </ul>
        ),
      )}
    </>
  );
}

const CHECKED = { matched: "Checked", differs: "Doesn't match", not_checked: "Not checked" };

/** The frame a check looked at, 56 × 32; a tap opens it full screen. */
function CheckFrame({ id }: { id: string }) {
  const take = useTakes([id])(id);
  const [open, setOpen] = useState(false);
  const src = safeUrl(take?.thumb_url);
  if (!take || !src) return null;
  return (
    <>
      <button
        type="button"
        className="fr"
        aria-label={`Open ${take.title}`}
        style={{ backgroundImage: `url("${src}")` }}
        onClick={() => setOpen(true)}
      />
      {open && <FullScreen take={take} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The check line (plan 46 §3, docs/mock/AssistantControl.dc.html): green "Checked", amber "Doesn't match" with
 * the frame it looked at (owner, 2026-11-29: the frame only on a mismatch), grey "Not checked by eye" and why. */
function CheckRow({ c }: { c: NonNullable<Line["check"]> }) {
  const Icon = c.state === "matched" ? Check : c.state === "differs" ? TriangleAlert : EyeOff;
  const tone = c.state === "matched" ? "ok" : c.state === "differs" ? "wait" : "skip";
  return (
    <li className={`chk${c.state === "differs" ? " dif" : c.state === "not_checked" ? " nc" : ""}`}>
      <Icon size={14} strokeWidth={2} aria-hidden className={tone} />
      <span className={c.state === "not_checked" ? "text-t2" : ""}>
        {c.state === "not_checked" ? CHECKED[c.state] : <b>{CHECKED[c.state]}</b>} · {c.text}
      </span>
      {c.state === "differs" && c.frame && "take_id" in c.frame && (
        <CheckFrame id={c.frame.take_id} />
      )}
    </li>
  );
}

function LineRow({ l, a, n = 1 }: { l: Line; a: AssistantApi; n?: number }) {
  const [wide, setWide] = useState(false);
  if (l.check) return <CheckRow c={l.check} />;
  const off = !!a.undone[l.id];
  const status = off ? "undone" : l.status;
  // a failed line in plain words, its raw text under Details (item 23, board frame 6)
  const { plain, raw } = l.status === "failed" ? plainError(l.text) : { plain: l.text, raw: "" };
  const text = / in Models\.$/.test(plain) ? (
    <>
      <Text text={plain.slice(0, -"Models.".length)} />
      <ModelsLink arrow={false} />.
    </>
  ) : (
    <Text text={plain} />
  );
  // one line with "…", tap opens it in full, hover shows it (item 21, board frame 10c); a memory line wraps in full
  const long = plain.length > 36 && !/^Remembered\b/.test(plain) && !raw;
  const verb = off ? "Redo" : "Undo";
  const canToggle =
    l.undo && (l.status === "done" || off) && a.canUndo(l) && !(off && (l.memory_id || l.take_ids));
  return (
    <li
      onContextMenu={(e) => {
        if (getSelection()?.toString().trim()) return;
        e.stopPropagation(); // the step's own menu, not the answer's
        openMenu(e, {
          title: "Step",
          items: [
            {
              label: verb,
              icon: off ? Redo2 : Undo2,
              off: canToggle ? undefined : "Nothing to undo",
              onPick: () => void a.toggleUndo(l),
            },
            { label: "Copy as text", icon: Copy, onPick: () => copyText(plain) },
          ],
        });
      }}
    >
      <LineIcon status={status} text={l.text} />
      <span
        className={
          off
            ? "text-t2 line-through"
            : status === "did_not_run" || status === "cancelled" || l.text === "Stopped"
              ? "text-t2"
              : ""
        }
      >
        {long ? (
          <span
            className={wide ? "wide" : "one"}
            role="button"
            tabIndex={0}
            aria-expanded={wide}
            title={l.text}
            onClick={() => setWide(!wide)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setWide(!wide);
              }
            }}
          >
            {text}
          </span>
        ) : (
          text
        )}
        {raw && <RawDetails raw={raw} />}
        {n > 1 && <span className="text-t2"> ×{n}</span>}
      </span>
      {off && l.take_ids && (
        <span className="text-t2" style={{ flex: "none" }}>
          Undone
        </span>
      )}
      {(l as { bg?: boolean }).bg && l.status === "running" && (
        // plan 80 (BG1): the wait on a run moves to the background now
        <button type="button" className="chip bgc" onClick={a.toBackground}>
          <ArrowDownToLine size={12} strokeWidth={2} aria-hidden />
          Background
        </button>
      )}
      {canToggle && (
        <button
          type="button"
          className="un"
          aria-label={`${verb}: ${undoName(l.text)}`}
          title={`${verb}: ${undoName(l.text)}`}
          onClick={() => void a.toggleUndo(l)}
        >
          {off ? <Redo2 size={12} aria-hidden /> : <Undo2 size={12} aria-hidden />}
          {verb}
        </button>
      )}
    </li>
  );
}

function Lines({
  lines,
  a,
  more = 0,
  onMore,
}: {
  lines: Line[];
  a: AssistantApi;
  more?: number;
  onMore?: () => void;
}) {
  return (
    <ul className="al" aria-label="What it did">
      {repeats(lines).map(({ l, n }) => (
        <LineRow key={l.id} l={l} a={a} n={n} />
      ))}
      {more > 0 && (
        <li>
          <button type="button" className="un" onClick={onMore}>
            + {more} more step{more === 1 ? "" : "s"}
          </button>
        </li>
      )}
    </ul>
  );
}

const FOLD_SHOWN = 4; // a folded turn opened shows its last steps, then "+ N more steps"

/** An earlier turn's steps folded into one line (item 25, board frame 10h–i); tap opens them again. */
function Folded({ lines, a }: { lines: Line[]; a: AssistantApi }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const more = all ? 0 : Math.max(0, lines.length - FOLD_SHOWN);
  return (
    <>
      <button type="button" className="sum" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Check size={14} strokeWidth={2.5} aria-hidden className="ok" />
        <span>{stepSummary(lines)}</span>
        {open ? (
          <ChevronDown size={14} strokeWidth={2} aria-hidden />
        ) : (
          <ChevronRight size={14} strokeWidth={2} aria-hidden />
        )}
      </button>
      {open && (
        <Lines
          lines={more ? lines.slice(-FOLD_SHOWN) : lines}
          a={a}
          more={more}
          onMore={() => setAll(true)}
        />
      )}
    </>
  );
}

/** The takes a look-at card is about (item 23), from the tab's take cache. */
function TakeThumbs({ ids }: { ids: string[] }) {
  const take = useTakes(ids);
  return (
    <div className="thumbs" aria-label="The takes it is about">
      {ids.map((id) => {
        const t = take(id);
        const src = safeUrl(t?.thumb_url);
        return src ? (
          <img loading="lazy" decoding="async" key={id} src={src} alt={t?.title ?? ""} />
        ) : (
          <span key={id} aria-hidden />
        );
      })}
    </div>
  );
}

const GO: Record<S<"AssistantCard">["kind"], string> = {
  look: "LOOK",
  web_search: "SEARCH",
  delete: "DELETE",
  plugin: "PLUGIN",
  // API 1.87: Magic (board MagicBoard frame 8)
  board_edit: "Apply",
  // API 1.148: the Mixer
  mix_edit: "Apply",
  magic_run: "Yes, run",
  send: "Send",
  // alpha.13: run_workflow's generate card, add_to_library's library card (a cloned voice)
  generate: "GENERATE",
  library: "Save",
};
/** A card once answered (G4): one quiet line, "✓ Yes · Generate Mara on the bus". */
const CARD_STATE: Record<S<"AssistantCard">["state"], string> = {
  waiting: "",
  yes: "✓ Yes",
  not_now: "Not now",
  cancelled: "Cancelled",
};
/** Each card's one tag when it brings none (G4) */
const KIND_TAG: Record<string, string> = {
  delete: "Delete",
  web_search: "Web",
  plugin: "Plugin",
  board_edit: "Board",
  mix_edit: "Mixer",
  generate: "GPU",
  magic_run: "GPU",
  library: "Rights",
};
/** "GENERATE" → "Generate": a card's Yes in sentence case (G4) */
const goWord = (go: string) => go[0] + go.slice(1).toLowerCase();

/** One card (G4): the question and one tag, its rows, the takes, the estimate, then Yes · Not now · Always allow; a
 * delete says it can't be undone, a web search that it leaves this machine. The screen's (Yes runs its own button)
 * or the server's (Yes is an answer). The waiting one pins above the box; answered, it is one line. */
function Card({
  card,
  waiting,
  busy,
  onYes,
  onNo,
  onAlways,
  after,
  takeIds,
}: {
  card: ScreenCard;
  waiting: boolean;
  busy?: boolean;
  onYes: () => void;
  onNo: () => void;
  /** a screen card's "Always allow" for this chat (an Undo-able change, plan 46) */
  onAlways?: () => void;
  after?: string;
  takeIds?: string[];
}) {
  const what = card.title.replace(/\?$/, "");
  if (!waiting && after)
    return (
      <p className="cf done" aria-label={`Answered: ${card.title}`}>
        {after} · {what}
      </p>
    );
  const always = card.always && !card.danger && onAlways;
  const tags = card.tags.length ? card.tags : KIND_TAG[card.kind] ? [KIND_TAG[card.kind]] : [];
  const fine =
    card.danger || card.kind === "delete"
      ? card.fine
      : card.kind === "web_search"
        ? (card.note ?? "Leaves this machine")
        : "";
  const menu = (e: React.MouseEvent) =>
    !getSelection()?.toString().trim() &&
    openMenu(e, {
      title: "Card",
      items: [
        waiting && {
          label: "Yes",
          keys: "↵",
          off: busy || card.off ? (card.off ?? "Working") : undefined,
          onPick: onYes,
        },
        waiting && {
          label: "Not now",
          keys: "esc",
          off: busy ? "Working" : undefined,
          onPick: onNo,
        },
        waiting && always && { label: "Always allow", onPick: onAlways },
        waiting && "-",
        {
          label: "Copy",
          icon: Copy,
          onPick: () =>
            copyText([card.title, ...card.rows.map(([k, v]) => `${k}: ${v}`)].join("\n")),
        },
      ],
    });
  return (
    <section
      className={`cf ${card.danger ? "danger" : ""} ${waiting ? "pin" : ""}`}
      aria-label={`Confirm: ${card.title}`}
      onContextMenu={menu}
    >
      <h3>
        <b>{card.title}</b>
        {tags.map((t) => (
          <span
            key={t}
            className={`gpu ${card.danger ? "bad" : card.kind === "web_search" ? "web" : ""}`}
          >
            {t}
          </span>
        ))}
      </h3>
      {card.rows.length > 0 && (
        <dl>
          {card.rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {card.thumbs && card.thumbs.length > 0 && (
        <div className="thumbs" aria-label="The takes it is about">
          {card.thumbs.map((u, i) => (
            <img loading="lazy" decoding="async" key={i} src={u} alt="" />
          ))}
        </div>
      )}
      {!!takeIds?.length && <TakeThumbs ids={takeIds} />}
      {card.quote && (
        <p className="qt">
          <Text text={card.quote} />
        </p>
      )}
      {card.est && <span className="cmeta">{card.est}</span>}
      {(card.off ?? (card.kind === "web_search" ? null : card.note)) && (
        <p className="fine">{card.off ?? card.note}</p>
      )}
      {fine && <p className={`fine ${card.kind === "web_search" ? "web" : ""}`}>{fine}</p>}
      {waiting && (
        <div className="cfb">
          <button type="button" className="go" disabled={busy || !!card.off} onClick={onYes}>
            {goWord(card.go)}
          </button>
          <button type="button" className="no" disabled={busy} onClick={onNo}>
            Not now
          </button>
          {always && (
            <button
              type="button"
              className="ghost"
              disabled={busy || !!card.off}
              onClick={onAlways}
            >
              Always allow
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const serverCard = (c: S<"AssistantCard">): ScreenCard => ({
  kind: c.kind,
  title: c.title,
  rows: c.rows.map((r) => [r.label, r.value]),
  tags: c.tags,
  note: c.note,
  go: GO[c.kind],
  fine: c.kind === "delete" ? "Can't be undone" : "",
  danger: c.kind === "delete",
});

/** Details under a failed line or a provider's error: the raw text, closed by default. */
function RawDetails({ raw }: { raw: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="un det" aria-expanded={open} onClick={() => setOpen(!open)}>
        Details
        {open ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
      </button>
      {open && <span className="raw mono block">{raw}</span>}
    </>
  );
}

/** Retry: your last message again (item 24, G6), once: a second click would send it twice. */
function RetryButton({ retry }: { retry: () => void }) {
  const [done, setDone] = useState(false);
  if (done) return null;
  return (
    <button type="button" className="un det" onClick={() => (setDone(true), retry())}>
      <RotateCcw size={12} aria-hidden />
      Retry
    </button>
  );
}

/** The model answered wrongly twice (board frame 7): the plain line, and the checker's own words behind Details,
 * closed by default and after a reload. */
function Broken({ raw, retry }: { raw: string; retry?: () => void }) {
  const [open, setOpen] = useState(false);
  const [retried, setRetried] = useState(false);
  const rawRef = useRef<HTMLParagraphElement>(null);
  // opened on the last message, its words come into view, not under the composer
  useEffect(() => {
    if (open) rawRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const again = () => {
    setRetried(true); // once: a second click would send it again
    retry?.();
  };
  const items: Item[] = [
    {
      label: "Retry",
      icon: RotateCcw,
      off: retry && !retried ? undefined : "Only after a broken answer",
      onPick: again,
    },
  ];
  return (
    <div
      role="note"
      className="msg note"
      onContextMenu={(e) =>
        !getSelection()?.toString().trim() && openMenu(e, { title: "Assistant's answer", items })
      }
    >
      <p>Broken answer</p>
      <div className="ma">
        {/* Retry (item 24, board frame 10d): your last message again; nothing ran the first time */}
        {retry && !retried && <RetryButton retry={again} />}
        <button
          type="button"
          className="un det"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          Details
          {open ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
        </button>
      </div>
      {open && (
        <p className="raw mono" ref={rawRef}>
          {raw}
        </p>
      )}
    </div>
  );
}

const SHOWN = 5; // chats before Older

/** A chat's time in the list (G7): "14:02" today, the weekday this week, else "21 Nov". */
function chatWhen(iso: string, now = Date.now()) {
  const d = new Date(iso);
  const days = (now - d.getTime()) / 86_400_000;
  const today = new Date(now).toDateString() === d.toDateString();
  return today
    ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    : days < 6
      ? d.toLocaleString("en-GB", { weekday: "short" })
      : `${d.getDate()} ${d.toLocaleString("en-GB", { month: "short" })}`;
}

/** The Chats list (G7): Chats and New chat, Search, the chats newest first (title, when), the open one ticked, one
 * waiting on you Waiting, Older ›. A row's right-click: Open, Rename, Delete chat…. Esc or a click outside closes it. */
function ChatsList({
  a,
  btn,
  close,
  pick,
  remove,
}: {
  a: AssistantApi;
  btn: React.RefObject<HTMLButtonElement | null>;
  close: () => void;
  pick: (id: string | null) => void;
  remove: (t: S<"AssistantThread">) => void;
}) {
  const [older, setOlder] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // the whole list is loaded (at most 200 chats a user): the browser searches it
  const search = useSearch({
    items: a.chats,
    text: (t) => [t.title],
    id: (t) => t.id,
    onPick: (t) => pick(t.id),
  });
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input[type=search], button")?.focus();
    const out = (e: PointerEvent) => {
      const t = e.target as Node;
      // the row's own menu and the dialogs it opens are not outside
      if ((t as Element).closest?.(".cm, .cm-in, dialog")) return;
      if (!ref.current?.contains(t) && !btn.current?.contains(t)) close();
    };
    document.addEventListener("pointerdown", out);
    return () => document.removeEventListener("pointerdown", out);
  }, [btn, close]);
  const list = search.shown;
  const cur = a.view?.thread.id;
  const rowMenu = (e: React.MouseEvent, t: S<"AssistantThread">) =>
    openMenu(e, {
      title: "Chat",
      items: [
        { id: "chat.open", label: "Open", keys: "↵", onPick: () => pick(t.id) },
        {
          id: "chat.rename",
          label: "Rename",
          icon: Pencil,
          onPick: () =>
            void askName("Rename chat", t.title, { max: 120 }).then(
              (n) => n && void a.renameChat(t.id, n),
            ),
        },
        "-",
        {
          id: "chat.delete",
          label: "Delete chat…",
          icon: Trash2,
          danger: true,
          onPick: () => remove(t),
        },
      ],
    });
  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Chats"
      className="chats"
      onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement && e.key !== "Escape") return; // the field's own keys (Home, End)
        const all = [...(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
        const at = all.indexOf(document.activeElement as HTMLElement);
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
        if (e.key === "Escape") {
          e.preventDefault();
          close();
          btn.current?.focus();
        } else if (to !== undefined) {
          e.preventDefault();
          all[(to + all.length) % all.length]?.focus();
        }
      }}
    >
      <div className="chh">
        <span>Chats</span>
        <button type="button" role="menuitem" className="new" onClick={() => pick(null)}>
          <Plus size={14} strokeWidth={2} aria-hidden />
          New chat
        </button>
      </div>
      {search.show && (
        <SearchField
          {...search.field}
          label="Search chats"
          onClose={() => (close(), btn.current?.focus())}
        />
      )}
      {a.chats?.length === 0 && <p className="fine py-2">No chats</p>}
      {search.q && !list.length && <NoMatch what="chats" onClear={() => search.setQ("")} />}
      {(older || search.q ? list : list.slice(0, SHOWN)).map((t) => (
        <button
          key={t.id}
          type="button"
          role="menuitemradio"
          id={search.rowId(t)}
          aria-checked={t.id === cur}
          className={search.rows[search.active] === t ? "sf-on" : undefined}
          onClick={() => pick(t.id)}
          onContextMenu={(e) => rowMenu(e, t)}
        >
          {t.id === cur && <Check size={14} strokeWidth={2.5} aria-hidden className="cho" />}
          <span className="cht">
            <Marked text={t.title} q={search.q} />
          </span>
          {t.id !== cur && t.state === "waiting" && <span className="chw">Waiting</span>}
          <small className="mono">{chatWhen(t.updated_at)}</small>
        </button>
      ))}
      {!older && !search.q && list.length > SHOWN && (
        <button type="button" role="menuitem" className="un" onClick={() => setOlder(true)}>
          Older ›
        </button>
      )}
    </div>
  );
}

/** The chat as the board lays it out: your messages, its words with their lines under them, cards, notices. */
function Thread({ a, entries }: { a: AssistantApi; entries: Entry[] }) {
  const limit = limitOf(entries, a.capLimits); // the limit the bar shows is not a notice too
  const known = new Set(entries.map((e) => e.id));
  const out: React.ReactNode[] = [];
  let words: Entry[] = [];
  let lines: Line[] = [];
  let fold: number | null = null;
  const steers: React.ReactNode[] = []; // sent while it works: at the bottom, dimmed, until the turn reads them
  // a workflow chip switches to it where the screen can (Create)
  const switchTo = a.reg.current()?.spec.actions.switchTo;
  const pickWorkflow = switchTo
    ? async (id: string) => {
        // not installed or not downloaded: say so (the drawer's error line), never a silent click
        const r = await switchTo({ workflow: id }, { progress: () => undefined });
        a.setError(!asked(r) && r.status === "failed" ? r.text : "");
      }
    : undefined;
  // refs in an answer's text as chips (item 19), inline wherever the text is formatted (not in code)
  const refs = (t: string, k: number) => (
    <Refs key={k} text={t} onWorkflow={pickWorkflow} plain={(x) => x} />
  );
  // an earlier turn's steps fold into one line once a newer turn starts (item 25); the newest turn stays open. A turn
  // is what one message of yours started (an entry's `turn` counts inputs, results too, so it is not this); a steer
  // read while it worked stays in its turn
  const turnOf = new Map<string, number>();
  let last = 0;
  for (const e of entries) {
    if (e.kind === "user" && (!e.steer || e.steer === "next")) last++;
    turnOf.set(e.id, last);
  }
  const older = new Map<number, Line[]>();
  for (const e of entries)
    if (e.kind === "line" && e.line && turnOf.get(e.id)! < last)
      older.set(turnOf.get(e.id)!, [...(older.get(turnOf.get(e.id)!) ?? []), e.line]);
  const folded = new Set<number>();
  // timecodes jump the playhead on the Timeline (item 24), plain text elsewhere
  const tl = a.reg.current()?.spec;
  const setPlayhead = tl?.screen === "timeline" ? tl.actions.setPlayhead : undefined;
  // a time past the open sequence's end stays text (setPlayhead would refuse it)
  let max = NaN;
  try {
    max = Number(tl?.summary().length_s);
  } catch {
    /* no sequence open */
  }
  const seek: Seek | undefined =
    setPlayhead && max >= 0
      ? Object.assign((s: number) => void setPlayhead({ at_s: s }, { progress: () => undefined }), {
          max,
        })
      : undefined;
  const latestReply = entries.findLast((e) => e.kind === "assistant")?.id;
  // plan 80 (BG2): a run in the background shows after the reply of its turn, its card where it ended
  let live: React.ReactNode[] = [];
  const flush = (key: string) => {
    if (!words.length && !lines.length && fold === null) {
      out.push(...live);
      live = [];
      return;
    }
    const said = words;
    // read on click: by then the chips have their titles (Copy says titles, never [[…]])
    const copy = said.length > 0 && (() => said.map((w) => plainAnswer(w.text ?? "")).join("\n\n"));
    // a Using skill line leads the reply, the files it read in its box (board frame 16)
    const { used, rest } = skillLines(lines);
    const parts = said.map((w) => ({ w, ...splitOptions(w.text ?? "") }));
    // its right-click menu (alpha.5 item 17, board frame 9): Copy, Retry (only on a broken answer), Undo what it did
    const undoable = rest.filter(
      (l) => l.undo && l.status === "done" && !a.undone[l.id] && a.canUndo(l),
    );
    const menu = (e: React.MouseEvent) =>
      !e.defaultPrevented &&
      !getSelection()?.toString().trim() &&
      openMenu(e, {
        title: "Assistant's answer",
        items: [
          copy && { label: "Copy", icon: Copy, keys: mod("C"), onPick: () => copyText(copy()) },
          // G3: greyed with why; its runs still going say so first
          {
            label: "Retry",
            icon: RotateCcw,
            off: rest.some((l) => l.status === "running")
              ? "Runs going"
              : "Only after a broken answer",
          },
          undoable.length > 0 && "-",
          undoable.length > 0 && {
            label: "Undo what it did",
            icon: Undo2,
            danger: true,
            onPick: async () => {
              for (const l of undoable.toReversed()) await a.toggleUndo(l);
            },
          },
        ],
      });
    out.push(
      <div key={`b${key}`} className="msg" onContextMenu={menu}>
        {used.map((u) => (
          <SkillLine key={u.line.id} line={u.line} reads={u.reads} />
        ))}
        {/* the steps it took, then its answer, then the choices (owner, 2026-11-28: "why the action comes before the
            steps") */}
        {fold !== null && <Folded key={`f${fold}`} lines={older.get(fold) ?? []} a={a} />}
        {rest.length > 0 && <Lines lines={rest} a={a} />}
        {parts.some((x) => x.text) && (
          // one clamp for the whole reply (board frame 17): every note of the turn and the answer, never per paragraph
          <Clamp
            k={parts.map((x) => x.text).join("\n\n")}
            whole={
              // the latest reply always shows in full; older ones collapse (owner, 2026-11-25)
              parts.some((x) => x.w.id === latestReply) ||
              parts.some((x) => answerBlocks(x.text).some((b) => b.k === "code" || b.k === "plan"))
            }
          >
            {parts.map(
              (x) => x.text && <Answer key={x.w.id} text={x.text} seek={seek} refs={refs} />,
            )}
          </Clamp>
        )}
        {(() => {
          // alpha.2 items 17, 19: one set of cards per reply, the newest (a reply that repeats its choices after a
          // step shows them once), outside the clamp so they always show
          const x = parts.findLast((y) => y.options);
          return (
            x?.options && (
              <Options
                key={`o${x.w.id}`}
                entry={x.w}
                entries={entries}
                options={x.options}
                readOnly={a.readOnly}
                send={a.send}
              />
            )
          );
        })()}
        {lines
          .filter((l) => l.sources?.length)
          .map((l) => (
            // three sources as small text, the rest counted (board frame 6): never links, nothing in them acts
            <ol key={`s${l.id}`} className="src">
              {l.sources!.slice(0, 3).map((s) => (
                <li key={s.url} title={sourceText(s)}>
                  {sourceText(s)}
                </li>
              ))}
              {l.sources!.length > 3 && (
                <li className="list-none">+ {l.sources!.length - 3} more</li>
              )}
            </ol>
          ))}
        {copy && (
          <div className="ma hv">
            <CopyButton text={copy} label="Copy the answer">
              Copy
            </CopyButton>
          </div>
        )}
      </div>,
    );
    out.push(...live);
    live = [];
    words = [];
    lines = [];
    fold = null;
  };
  const lastEntry = entries.at(-1)?.id;
  for (const e of entries) {
    if (e.kind === "assistant") words.push(e);
    else if (e.kind === "line" && e.line && turnOf.get(e.id)! < last) {
      const n = turnOf.get(e.id)!;
      if (!folded.has(n) && fold === null) {
        folded.add(n);
        fold = n;
      }
    } else if (e.kind === "line" && e.line) {
      if (e.line.text !== IN_BACKGROUND) lines.push(e.line); // the run's own line says it
    } else if (e.kind === "run" && e.run?.state === "running")
      live.push(<RunLine key={e.id} c={e.run} p={a.probe[e.run.run_id]} x={a.runActs} />);
    else {
      flush(e.id);
      if (e.kind === "user" && e.steer === "waiting")
        steers.push(
          <div key={e.id} className="msg me steer" aria-label="Waiting for the next step">
            <Said e={e} />
            <small>
              <Clock3 size={11} strokeWidth={2} aria-hidden />
              Next step
            </small>
          </div>,
        );
      else if (e.kind === "user")
        out.push(
          <div
            key={e.id}
            className="msg me"
            onContextMenu={(ev) =>
              !getSelection()?.toString().trim() &&
              openMenu(ev, {
                title: "Your message",
                items: [
                  {
                    label: "Copy",
                    icon: Copy,
                    keys: mod("C"),
                    onPick: () => copyText(refText(e.text ?? "")),
                  },
                ],
              })
            }
          >
            <Said e={e} />
            {e.steer === "next" && (
              <small>
                <ChevronRight size={11} strokeWidth={2} aria-hidden />
                sent as the next message
              </small>
            )}
          </div>,
        );
      else if (e.kind === "run" && e.run)
        out.push(<RunCardView key={e.id} c={e.run} x={a.runActs} />);
      else if (e.kind === "card" && e.card) {
        const c = e.card;
        out.push(
          <Card
            key={e.id}
            card={serverCard(c)}
            waiting={c.state === "waiting" && !a.readOnly}
            after={CARD_STATE[c.state]}
            takeIds={c.take_ids}
            onYes={() => a.answerCard(c.id, true)}
            onNo={() => a.answerCard(c.id, false)}
          />,
        );
      } else if (e.kind === "notice" && e.error?.code === "answer")
        out.push(
          <Broken
            key={e.id}
            raw={e.text ?? e.error.text}
            retry={e.id === lastEntry && !a.readOnly && !a.steering ? a.retry : undefined}
          />,
        );
      else if (
        e.kind === "notice" &&
        !["cap_day", "cap_tokens"].includes(e.error?.code ?? "") &&
        e.id !== limit?.id
      ) {
        // a provider's error in one line (G6: "deepseek busy", "Claude limit reached · resets 4:30"), Retry on the
        // last one, its raw text under Details
        const { plain, raw } = noticeText(e.text ?? "");
        const at = e.error?.code === "provider_limit" && e.error.resets_at;
        out.push(
          <div key={e.id} role="note" className="msg note">
            <p>
              <Text text={plain} />
              {at && (
                <span className="text-t2">
                  {" · resets "}
                  {new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </span>
              )}
            </p>
            {(raw || (e.id === lastEntry && e.error?.code === "provider")) && (
              <div className="ma">
                {e.id === lastEntry &&
                  e.error?.code === "provider" &&
                  !a.readOnly &&
                  !a.steering && <RetryButton retry={a.retry} />}
                {raw && <RawDetails raw={raw} />}
              </div>
            )}
          </div>,
        );
      }
    }
  }
  // what this tab runs now, until the server's lines come
  const pending = a.view?.thread.pending?.actions ?? [];
  for (const act of pending)
    if (!known.has(act.id) && a.local[act.id] && a.local[act.id].text !== IN_BACKGROUND)
      lines.push({ id: act.id, undo: true, ...a.local[act.id] });
  flush("end");
  if (a.asking)
    out.push(
      <Card
        key={`ask${a.asking.id}`}
        card={a.asking.card}
        waiting
        busy={a.asking.busy}
        onYes={() => a.answerAsk(true)}
        onNo={() => a.answerAsk(false)}
        onAlways={() => a.answerAsk("always")}
      />,
    );
  return (
    <>
      {out}
      {steers}
    </>
  );
}

/** Your message: its attached images and audio (item 8) and files (API 1.146, frame 12g), then your words with the
 * takes you picked with @ as chips (item 7). */
function Said({ e }: { e: Entry }) {
  return (
    <>
      {!!(e.takes?.length || e.files?.length) && (
        <div className="att-row">
          {e.takes?.map((id) => (
            <SentAtt key={id} id={id} />
          ))}
          {e.files?.map((f, i) => (
            <SentFile key={i} f={f} />
          ))}
        </div>
      )}
      <Refs text={e.text ?? ""} plain={(x, k) => <Text key={k} text={x} />} />
    </>
  );
}

/** A memory item's menu (G8 Row menu): Edit and Delete, on its ⋯ and its right-click (Delete is two taps). */
const rowItems = (busy: boolean, edit: () => void, remove: () => void): Item[] => [
  { id: "memory.edit", label: "Edit", icon: Pencil, onPick: edit },
  "-",
  {
    id: "memory.delete",
    label: "Delete",
    icon: Trash2,
    danger: true,
    off: busy ? "Working" : undefined,
    onPick: remove,
  },
];
function RowMenu({ busy, edit, remove }: { busy: boolean; edit: () => void; remove: () => void }) {
  return (
    <button
      type="button"
      className="ib shrink-0"
      aria-label="More for this item"
      title="More for this item"
      aria-haspopup="menu"
      aria-expanded={false}
      onClick={(e) =>
        openMenu(e, { title: "More for this item", items: rowItems(busy, edit, remove) })
      }
    >
      <Ellipsis size={15} strokeWidth={2} aria-hidden />
    </button>
  );
}

type MemoryItem = S<"AssistantMemoryItem">;
type MemoryKind = S<"AssistantMemoryKind">;

/** A list of more shots than this shows its first SHOTS_SHOWN, then the round chevron (board frame 18b). */
const SHOTS_FOLD = 6;
const SHOTS_SHOWN = 3;

/** A film's shot list in Memory › Projects (items 28, 29; board frame 18a, b): the film and its counts, then one
 * line per shot (number, what, the line spoken, length, the take or a dashed box); the first without a take is Next. */
function ShotListRow({
  item,
  list,
  menu,
}: {
  item: MemoryItem;
  list: S<"AssistantShotList">;
  menu: React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<S<"Take"> | null>(null);
  const take = useTakes(list.shots.flatMap((s) => (s.take_id ? [s.take_id] : [])));
  const { film, shots } = list;
  const took = shots.filter((s) => s.take_id).length;
  const secs = Math.round(shots.reduce((a, s) => a + (s.seconds ?? 0), 0));
  const next = shots.find((s) => !s.take_id)?.n;
  const fold = shots.length > SHOTS_FOLD;
  const shown = fold && !all ? shots.slice(0, SHOTS_SHOWN) : shots;
  const box = "h-6 w-10 flex-none rounded-md";
  return (
    <li className="mrow flex-col items-stretch! gap-1">
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-auto">
          <p className="m-0 font-semibold text-t1">{film} · shot list</p>
          <small>
            {[
              `${shots.length} shot${shots.length === 1 ? "" : "s"}`,
              `${took} with a take`,
              secs ? `${secs} s planned` : "",
              item.thread?.title || "deleted",
              ago(item.updated_at),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
        {menu}
      </div>
      <ol aria-label={`Shots of ${film}`} className="m-0 list-none rounded-field bg-s1 px-2 py-0.5">
        {shown.map((s) => {
          const t = s.take_id ? take(s.take_id) : null;
          const src = safeUrl(t?.thumb_url);
          return (
            <li key={s.n} className="flex items-center gap-2 px-0.5 py-[5px]">
              <span className="kbd mt-0! min-w-3 flex-none text-center">{s.n}</span>
              <span className="min-w-0 flex-auto">
                <span className="block truncate">
                  <Mentions text={s.what} />
                </span>
                {s.line && (
                  <small className="m-0! mt-px! block truncate text-[11px]! italic">
                    &quot;{s.line}&quot;
                  </small>
                )}
              </span>
              {s.n === next && (
                <span className="tag bg-[color-mix(in_srgb,var(--a1)_18%,transparent)] text-a1">
                  Next
                </span>
              )}
              {s.seconds != null && (
                <small className="m-0! flex-none font-mono">
                  {Math.round(s.seconds * 10) / 10} s
                </small>
              )}
              {t && src ? (
                <button
                  type="button"
                  className={`pic ${box} border-0 bg-cover bg-center shadow-none!`}
                  aria-label={`Open the take of shot ${s.n}`}
                  title={t.title}
                  style={{ backgroundImage: `url("${src}")` }}
                  onClick={() => setOpen(t)}
                />
              ) : (
                <span
                  className={`${box} box-border border border-dashed border-line`}
                  aria-label={s.take_id ? (t === null ? "Take deleted" : "Take") : "No take yet"}
                  title={s.take_id ? (t === null ? "Take deleted" : "Take") : "No take yet"}
                />
              )}
            </li>
          );
        })}
      </ol>
      {fold && (
        <button
          type="button"
          className="mmore mt-0.5! mb-0!"
          aria-expanded={all}
          aria-label={all ? "Show less" : `Show all ${shots.length} shots`}
          title={all ? "Show less" : `Show all ${shots.length} shots`}
          onClick={() => setAll(!all)}
        >
          {all ? (
            <ChevronUp size={14} strokeWidth={2.25} aria-hidden />
          ) : (
            <ChevronDown size={14} strokeWidth={2.25} aria-hidden />
          )}
        </button>
      )}
      {open && <FullScreen take={open} onClose={() => setOpen(null)} />}
    </li>
  );
}

/** The Memory list (§22.8, board frame 6): the four kinds as tabs, each item with its chat, Edit and Delete (your
 * clicks), and Clear all behind a card. Items are text, never orders. */
export function MemoryList({ onItems }: { onItems?: (items: MemoryItem[]) => void } = {}) {
  const [kind, setKind] = useState<MemoryKind>("preference");
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [clearing, setClearing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      ok(api.GET("/v1/studio/assistant/memory"))
        .then((l) => {
          setItems(l.items);
          setError("");
        })
        .catch((e) => setError(message(e))),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (items) onItems?.(items);
  }, [items, onItems]);
  const act = async (f: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await f();
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const save = (id: string, text: string) =>
    act(async () => {
      const x = await ok(
        api.PATCH("/v1/studio/assistant/memory/{item_id}", {
          params: { path: { item_id: id } },
          body: { text: text.trim() },
        }),
      );
      setItems((l) => l?.map((y) => (y.id === id ? x : y)) ?? null);
      setEditing(null);
    });
  const remove = (id: string) =>
    act(async () => {
      await ok(
        api.DELETE("/v1/studio/assistant/memory/{item_id}", { params: { path: { item_id: id } } }),
      );
      setItems((l) => l?.filter((y) => y.id !== id) ?? null);
    });
  // past 8 items of a kind, the browser searches their text (all loaded)
  const search = useSearch({
    items: items?.filter((x) => x.kind === kind),
    text: (x) => [x.text],
    id: (x) => x.id,
  });
  const shown = search.shown;
  const rowMenu = (x: MemoryItem) => (e: React.MouseEvent) => {
    if (getSelection()?.toString().trim() || (e.target as Element).closest("input, textarea"))
      return;
    openMenu(e, {
      title: "More for this item",
      items: rowItems(
        busy,
        () => setEditing({ id: x.id, text: x.text }),
        () => void remove(x.id),
      ),
    });
  };
  return (
    <div className="thr justify-start! overflow-y-auto [mask-image:none]!">
      {/* G8: the kinds as tabs with their counts */}
      <div role="tablist" aria-label="Memory" className="seg w-full">
        {MEMORY_TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            onClick={() => setKind(k)}
            className="flex-1 justify-center gap-1.5"
          >
            {label}
            {items && (
              <span className="mono text-t2" aria-hidden>
                {items.filter((x) => x.kind === k).length}
              </span>
            )}
          </button>
        ))}
      </div>
      {search.show && <SearchField {...search.field} label="Search memory" />}
      {items === null && !error ? (
        <Skeleton rows={4} label="Reading memory" />
      ) : items === null ? (
        <ErrorNote onRetry={() => void load()}>Memory didn&apos;t load</ErrorNote>
      ) : search.q && !shown.length ? (
        <NoMatch what="items" onClear={() => search.setQ("")} />
      ) : shown.length === 0 ? (
        <EmptyState>Nothing yet</EmptyState>
      ) : (
        <ul className="mem" aria-label={MEMORY_TABS.find(([k]) => k === kind)![1]}>
          {shown.map((x) =>
            editing?.id === x.id ? (
              // G8: edited in place, Cancel and Save under it
              <li key={x.id} className="mrow flex-col items-stretch! gap-1.5">
                <label htmlFor={`mem-${x.id}`} className="sr-only">
                  Edit
                </label>
                <textarea
                  id={`mem-${x.id}`}
                  className="in min-h-14 w-full resize-y text-[13px]"
                  maxLength={500}
                  rows={2}
                  value={editing.text}
                  autoFocus
                  onChange={(e) => setEditing({ id: x.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void save(x.id, editing.text);
                    }
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setEditing(null);
                    }
                  }}
                />
                <span className="flex justify-end gap-1.5">
                  <button type="button" className="ghost h-chip" onClick={() => setEditing(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="key h-chip"
                    disabled={busy || !editing.text.trim()}
                    onClick={() => void save(x.id, editing.text)}
                  >
                    Save
                  </button>
                </span>
              </li>
            ) : x.shots ? (
              <ShotListRow
                key={x.id}
                item={x}
                list={x.shots}
                menu={
                  <RowMenu
                    busy={busy}
                    edit={() => setEditing({ id: x.id, text: x.text })}
                    remove={() => void remove(x.id)}
                  />
                }
              />
            ) : (
              // the text takes the full width, 3 lines then More; Edit and Delete in ⋯ (item 5, board frame 14a)
              <li key={x.id} className="mrow" onContextMenu={rowMenu(x)}>
                <div>
                  <Clamp k={x.text}>
                    <Marked text={x.text} q={search.q} />
                  </Clamp>
                  <small>
                    chat · {x.thread?.title || "deleted"} · {ago(x.updated_at)}
                  </small>
                </div>
                <RowMenu
                  busy={busy}
                  edit={() => setEditing({ id: x.id, text: x.text })}
                  remove={() => void remove(x.id)}
                />
              </li>
            ),
          )}
        </ul>
      )}
      {error && items !== null && (
        <p role="alert" className="fine text-bad">
          {error}
        </p>
      )}
      {clearing ? (
        <Card
          card={{
            kind: "delete",
            title: "Clear all memory?",
            rows: [
              ["Goes", "Likes, projects, summaries"],
              ["Stays", "Chats"],
            ],
            tags: [],
            go: "CLEAR ALL",
            danger: true,
            fine: "Can't be undone",
          }}
          waiting
          busy={busy}
          onYes={() =>
            void act(async () => {
              await ok(api.DELETE("/v1/studio/assistant/memory"));
              setItems([]);
              setClearing(false);
            })
          }
          onNo={() => setClearing(false)}
        />
      ) : (
        <div className="flex items-center justify-between">
          <span className="fine">Only you</span>
          <button
            type="button"
            className="danger h-chip"
            disabled={!items?.length}
            onClick={() => setClearing(true)}
          >
            Clear all
          </button>
        </div>
      )}
    </div>
  );
}

const onApple = () =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
export const shortcut = () => (onApple() ? "⌘J" : "Ctrl J");
const fullKey = () => (onApple() ? "⇧⌘J" : "Ctrl Shift J");

/** A dialog or menu is open (Esc is its own then): a screen's closed popover (Run on, Memory) does not count. */
const overlayOpen = () =>
  [...document.querySelectorAll('dialog[open], [role="dialog"], [role="menu"]')].some((el) => {
    if (!el.hasAttribute("popover")) return true;
    try {
      return el.matches(":popover-open");
    } catch {
      return false;
    }
  });

/** The minimized pill (G9): bottom right, 44 px; Working · 2 of 5 · Stop, Waiting · what · Review, New answer ·
 * its first line; idle, none. A click opens the drawer as it was left; its right-click Open, Stop, Close. It moves up
 * rather than cover a Generate button (the screens' primary `.key` buttons). */
function MinBar({ a }: { a: AssistantApi }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lift, setLift] = useState(0);
  const liftRef = useRef(0);
  // it shows only after Minimize (or Esc, ⌘J back to it) in the drawer: the focus moves to it, not to the page
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
  }, []);
  useEffect(() => {
    // ponytail: checked every 400 ms and on scroll/resize; a ResizeObserver on the keys if that ever costs
    const check = () => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const top = r.top + liftRef.current;
      const bottom = r.bottom + liftRef.current;
      let up = 0;
      for (const k of document.querySelectorAll<HTMLElement>("button.key")) {
        const b = k.getBoundingClientRect();
        if (b.width && b.right > r.left && b.left < r.right && b.bottom > top && b.top < bottom)
          up = Math.max(up, bottom - b.top + 8);
      }
      if (up !== liftRef.current) setLift((liftRef.current = up));
    };
    const id = setInterval(check, 400);
    const first = setTimeout(check);
    addEventListener("resize", check);
    addEventListener("scroll", check, true);
    return () => {
      clearInterval(id);
      clearTimeout(first);
      removeEventListener("resize", check);
      removeEventListener("scroll", check, true);
    };
  }, []);
  const t = a.view?.thread;
  const card =
    a.asking?.card.title ??
    a.view?.entries.findLast((e) => e.kind === "card" && e.card?.state === "waiting")?.card?.title;
  const working = !a.readOnly && (!!a.running || t?.state === "working" || t?.state === "waiting");
  // G9: the pill says the state in a word, what in a few, and its one action; idle, no pill
  const [state, word, sub, dot] = a.cardWaits
    ? ["Waiting for you", "Waiting", card ? `${card.replace(/\?$/, "")}?` : "", "ask"]
    : working && a.stopping
      ? ["Stopping", "Stopping…", "", ""]
      : working
        ? [
            "Working",
            "Working",
            a.running ? `${a.running.n} of ${a.running.of}` : a.status?.thinks ? "Thinking…" : "",
            "go",
          ]
        : a.newAnswer !== null
          ? ["new answer", "New answer", plainAnswer(a.newAnswer).split("\n")[0], "new"]
          : ["", "", "", ""];
  const stop = working && a.steering && !a.cardWaits;
  if (!state) return null;
  return (
    <div
      ref={ref}
      className="ast-min"
      style={lift ? { marginBottom: lift } : undefined}
      onContextMenu={(e) =>
        openMenu(e, {
          title: "Assistant",
          items: [
            { label: "Open", keys: shortcut(), onPick: () => a.setOpen(true) },
            stop && { label: "Stop", off: a.stopping ? "Stopping" : undefined, onPick: a.stopAll },
            "-",
            { label: "Close", icon: X, onPick: a.close },
          ],
        })
      }
    >
      <button
        type="button"
        aria-label={`Open the Assistant · ${state}`}
        onClick={() => a.setOpen(true)}
      >
        <span className={`dot ${dot}`} aria-hidden />
        <b>{word}</b>
        {sub && <span className="truncate text-t2">{sub}</span>}
      </button>
      {a.cardWaits && (
        <button type="button" className="chip" onClick={() => a.setOpen(true)}>
          Review
        </button>
      )}
      {stop && (
        <button type="button" className="no" disabled={a.stopping} onClick={a.stopAll}>
          {a.stopping ? "Stopping…" : "Stop"}
        </button>
      )}
    </div>
  );
}

/** Screen readers hear only what is new (item 23): the newest words or card since the chat was first shown, in a
 * region of their own outside the drawer (open, minimized or closed), never the whole thread. */
function Announce({ a }: { a: AssistantApi }) {
  const said = a.view?.entries.findLast((e) => e.kind === "assistant" || e.kind === "card");
  const [heard, setHeard] = useState<{ t: string; id: string | null } | null>(null);
  const tid = a.view?.thread.id;
  if (tid && heard?.t !== tid) setHeard({ t: tid, id: said?.id ?? null });
  return (
    <div className="sr-only" aria-live="polite">
      {said && heard && heard.t === tid && said.id !== heard.id
        ? said.kind === "card"
          ? `Asks: ${said.card?.title ?? ""}`
          : plainAnswer(said.text ?? "")
        : ""}
    </div>
  );
}

/** The drawer (or, on a phone, the bottom sheet), and what screen readers hear. */
export function AssistantDrawer({ a }: { a: AssistantApi }) {
  return (
    <>
      <Announce a={a} />
      <Drawer a={a} />
      <RunToast a={a} />
      <StopRunDialog c={a.stopRun} onClose={() => a.setStopRun(null)} />
      {a.viewing && <Viewing id={a.viewing} onClose={() => a.setViewing(null)} />}
    </>
  );
}

/** A background run's take, full screen (its card's Open). */
function Viewing({ id, onClose }: { id: string; onClose: () => void }) {
  const take = useTakes([id])(id);
  return take ? <FullScreen take={take} onClose={onClose} /> : null;
}

/** plan 80 (BG4): a background run that ends while the drawer is closed or minimized: "Shot 2 done · Open". */
function RunToast({ a }: { a: AssistantApi }) {
  const ended = (a.view?.entries ?? []).flatMap((e) =>
    e.kind === "run" && e.run && e.run.state !== "running" ? [e.run] : [],
  );
  const [seen, setSeen] = useState<Set<string> | null>(null);
  const [shown, setShown] = useState<RunCard | null>(null);
  const tid = a.view?.thread.id;
  const [forThread, setForThread] = useState(tid);
  // what had ended when the chat was first read is not news
  if (seen === null || forThread !== tid) {
    setSeen(new Set(ended.map((c) => c.run_id)));
    setForThread(tid);
  } else {
    const fresh = ended.find((c) => !seen.has(c.run_id));
    if (fresh) {
      setSeen(new Set([...seen, fresh.run_id]));
      if (!a.open) setShown(fresh);
    }
  }
  if (!shown || a.open) return null;
  const done = shown.state === "done";
  return (
    <Toast
      tone={done ? "ok" : shown.state === "failed" ? "bad" : undefined}
      onClose={() => setShown(null)}
      actions={
        <button
          type="button"
          className="chip"
          onClick={() => {
            if (done) a.runActs.open(shown);
            else a.setOpen(true);
            setShown(null);
          }}
        >
          Open
        </button>
      }
    >
      {shown.title} {ENDED[shown.state]}
    </Toast>
  );
}

/** What an admin sees it can do before setting it up (G2). */
const SETUP_EXAMPLES = [
  "Make a portrait at golden hour",
  "Turn my last take into a clip",
  "Why did my last run fail?",
];

/** The drawer while the Assistant is not set up or off (board frame 21, redesigned; plan 33 37.9): a message, not a
 * chat. An admin gets Set up (Hub's setup form) or Turn on (for everyone, the saved settings as they are); anyone else
 * is told who can, with no button. Opened by itself on first launch, it says it opens only once. */
function SetupDrawer({ a, phone }: { a: AssistantApi; phone: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const st = a.status;
  const admin = !!st?.can_set_up;
  const off = !!st?.set_up;
  async function turnOn() {
    setBusy(true);
    setError("");
    try {
      await putAssistantEnabled(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div
      className={`ast ${phone ? "sheet" : "drw"}`}
      role="complementary"
      aria-label="Assistant"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) a.close();
      }}
    >
      <div className="dh">
        <h2>
          <span className="truncate">Assistant</span>
        </h2>
        <span className="flex-1" />
        <button
          type="button"
          className="x"
          aria-label={`Close (${shortcut()})`}
          title={`Close (${shortcut()})`}
          onClick={a.close}
        >
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </div>
      {/* G2: the mark, one word, one action; an admin's first sight shows what it does and where it runs */}
      <div className="su">
        <span className={`sk ${off ? "off" : ""}`} aria-hidden>
          <Sparkles size={30} strokeWidth={1.75} />
        </span>
        {off ? (
          <>
            <p className="sut">Off</p>
            {admin ? (
              <button type="button" className="key" disabled={busy} onClick={() => void turnOn()}>
                <Power size={15} strokeWidth={2.25} aria-hidden />
                Turn on
              </button>
            ) : (
              <p className="sd">Ask your admin</p>
            )}
          </>
        ) : admin ? (
          <>
            <p className="sut">Assistant</p>
            <ul className="sl">
              {SETUP_EXAMPLES.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="sc" aria-label="Runs on">
              <span>Claude</span>
              <span>DeepSeek</span>
              <span>Local</span>
            </div>
            {error && (
              <p role="alert" className="err">
                {error}
              </p>
            )}
            <button
              type="button"
              className="key"
              onClick={() => {
                a.close();
                router.push("/settings?tab=assistant&setup=1");
              }}
            >
              Set up
            </button>
            <p className="fine">
              Later: <span className="kbd">{shortcut()}</span>
            </p>
          </>
        ) : (
          <>
            <p className="sut">Not set up</p>
            <p className="sd">Ask your admin</p>
          </>
        )}
        {error && off && (
          <p role="alert" className="err">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** An attachment in the box: an image, audio or (API 1.152) video uploading until it has its take's id (`url` an
 * image's picture or a video's poster, `sub` audio's or video's length, while uploading its step); a text file or PDF
 * reading until it has its text (API 1.146), or `error` when it can't go; a scanned PDF's page pictures uploading
 * until it has their takes' `ids` (alpha.13 row 53). `stop` ends a video's conversion. */
type Att = {
  key: string;
  name: string;
  kind: "image" | "audio" | "video" | "file";
  stop?: AbortController;
  url?: string;
  sub?: string;
  id?: string;
  text?: string;
  pages?: number;
  ids?: string[];
  error?: string;
};

/** The paperclip's file types (frames 12g, 12h): images, audio, video, text files and PDFs. */
const ATTACH_ACCEPT = `image/png,image/jpeg,image/webp,${AUDIO_ACCEPT},${VIDEO_ACCEPT},text/*,application/json,application/pdf,.md,.csv,.json,.srt,.vtt,.fountain,.fdx,.yaml,.yml,.pdf`;

/** A ⋯ that owns its shared menu (Menus 1.9): aria-expanded while open, a second press closes it. */
function MoreButton({ label, items }: { label: string; items: () => Item[] }) {
  return (
    <button
      type="button"
      className="ib"
      aria-label={label}
      title={label}
      aria-haspopup="menu"
      aria-expanded={false}
      onClick={(e) => openMenu(e, { title: label, items: items() })}
    >
      <Ellipsis size={15} strokeWidth={2} aria-hidden />
    </button>
  );
}

function Drawer({ a }: { a: AssistantApi }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // media in the box (board frame 12): images attached (uploaded at once, sent as takes) and takes picked with @ (the
  // box shows their titles in brackets; sent as refs)
  const [atts, setAtts] = useState<Att[]>([]);
  const [chosen, setChosen] = useState<{ label: string; id: string }[]>([]);
  const [caret, setCaret] = useState(0);
  const [atOff, setAtOff] = useState<number | null>(null); // Escape closed the picker of the @ at this place
  const atKeys = useRef<((k: AtKey) => void) | null>(null);
  const [atCur, setAtCur] = useState(""); // the @ picker's highlighted option, for aria-activedescendant
  const [dropping, setDropping] = useState(false);
  const [told, setTold] = useState(false); // "This model can't see images" shows once
  const [modelTip, setModelTip] = useState(false); // the model chip's card: Model and Thinking (owner, 2026-12-01)
  const modelChip = useRef<HTMLButtonElement>(null);
  const modelCard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!modelTip) return;
    const out = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!modelChip.current?.contains(n) && !modelCard.current?.contains(n)) setModelTip(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setModelTip(false);
        modelChip.current?.focus();
      }
    };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", out);
      document.removeEventListener("keydown", esc, true);
    };
  }, [modelTip]);
  const [autoTip, setAutoTip] = useState(false); // the Auto switch's line (board frame 13a): hover, focus or hold
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const [moving, setMoving] = useState<{ left: number; top: number; near: boolean } | null>(null);
  // read on the client only: the floating drawer never renders on the server (its window size is 0 there)
  const [fh, setFhState] = useState(() => {
    const h = typeof window === "undefined" ? 0 : Number(localStorage.getItem(H_KEY));
    return (FH = h >= MIN_H ? h : FH);
  });
  const setFh = (h: number) => setFhState((FH = h));
  const [memory, setMemory] = useState(false);
  // full screen's size (owner, 2026-11-30): Relaxed (bigger text and controls), the default, or Compact, remembered in
  // this browser; only full screen shows it, the drawer is always Compact
  const [relaxedOn, setRelaxed] = useStoredFlag("helm.assistant.relaxed");
  const [chats, setChats] = useState(false);
  const chatsBtn = useRef<HTMLButtonElement>(null);
  // a page's side form (Edit, Add, a take's details) opening under the drawer minimizes it (owner, 2026-11-26); the
  // forms drawn beside the drawer (.beside-drawer), one already open when the drawer opened and a page's own side
  // panel arriving with a route change (Create's Inspector, the Gallery's Selected take) leave it be: a layout effect
  // per path, so the change's records are dropped (disconnect) before its observer sees them. A floating drawer does
  // not cover the side panel, so it stays (alpha.5 item 3 review)
  const { minimize, floating } = a;
  const pathname = usePathname();
  useLayoutEffect(() => {
    if (floating) return;
    const SIDE = "aside.aside:not(.beside-drawer)";
    let had = !!document.querySelector(SIDE);
    // a panel that loads after the route change (the Timeline's) arrives before any click or key on the page; a side
    // form is opened by one (alpha.5 item 11 review)
    let acted = false;
    const act = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest(".ast"))) acted = true;
    };
    const mo = new MutationObserver(() => {
      const has = !!document.querySelector(SIDE);
      if (has && !had && acted) minimize();
      had = has;
    });
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("pointerdown", act, true);
    document.addEventListener("keydown", act, true);
    return () => {
      mo.disconnect();
      document.removeEventListener("pointerdown", act, true);
      document.removeEventListener("keydown", act, true);
    };
  }, [minimize, pathname, floating]);
  const closeChats = useCallback(() => setChats(false), []);
  // the chat a Delete chat… asks about (G7, the modal foot of RD 4.1)
  const [dropChat, setDropping2] = useState<S<"AssistantThread"> | null>(null);
  const openChats = () => {
    a.loadChats();
    setChats(true);
  };
  const phone = usePhone();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // the screen's Sees chips follow the screen as it changes
  const seen = useSyncExternalStore(
    (f) => a.reg.subscribe(f),
    () => (a.reg.current()?.spec.sees ?? []).join("\u0000"),
    () => "",
  );
  const sees = seen ? seen.split("\u0000") : [];
  const screen = a.reg.current()?.spec;
  const entries = a.view?.entries ?? [];
  const count = entries.length + Object.keys(a.local).length + (a.asking ? 1 : 0);
  // the Thinking start, kept here (above the closed-drawer return) so closing and reopening keeps the count; a new
  // thread, actions running, the state leaving working or a new step (API 1.97: a line starting or ending) start it
  // again; under a running line it hides (the line's own spinner shows the step)
  const lastLine = entries.at(-1)?.line;
  const thinkId =
    a.view?.thread.state === "working" && !a.running && lastLine?.status !== "running"
      ? `${a.view.thread.id}:${entries.length}:${lastLine?.status ?? ""}`
      : null;
  const [since, setSince] = useState<{ id: string; at: number } | null>(null);
  if ((since?.id ?? null) !== thinkId)
    setSince(() => (thinkId ? { id: thinkId, at: Date.now() } : null));
  const thinking = !!since && !a.readOnly && !a.cardWaits;
  // the thread opens at its end and stays pinned there while it grows (new entries, pictures and videos loading),
  // unless you scrolled up to read (owner, 2026-11-25: "on launch should start with scroll to the end")
  const thr = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const toEnd = useCallback(() => {
    const el = thr.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    if (!a.open) return;
    atEnd.current = true; // opening (or another chat) starts at the end
    toEnd();
    const id = requestAnimationFrame(toEnd);
    const el = thr.current;
    // media load after the first paint and make the thread taller: follow them while pinned
    el?.addEventListener("load", toEnd, true);
    el?.addEventListener("loadedmetadata", toEnd, true);
    return () => {
      cancelAnimationFrame(id);
      el?.removeEventListener("load", toEnd, true);
      el?.removeEventListener("loadedmetadata", toEnd, true);
    };
  }, [a.open, a.full, a.view?.thread.id, toEnd]);
  useEffect(() => {
    toEnd();
    if (!thr.current) end.current?.scrollIntoView({ block: "nearest" });
  }, [count, thinking, toEnd]);
  useEffect(() => {
    if (a.open) input.current?.focus();
  }, [a.open]);
  // Stop greys out: focus goes to the message box (board frame 15)
  useEffect(() => {
    if (a.stopping) input.current?.focus();
  }, [a.stopping]);
  const dropDialog = (
    <Modal
      open={!!dropChat}
      onClose={() => setDropping2(null)}
      title="Delete chat?"
      foot={{
        status: "Can't be undone",
        actions: (
          <button
            type="button"
            className="key danger"
            onClick={() => {
              if (dropChat) void a.deleteChat(dropChat.id);
              setDropping2(null);
            }}
          >
            Delete
          </button>
        ),
      }}
    >
      <p className="m-0 truncate text-sm">{dropChat?.title}</p>
    </Modal>
  );
  if (!a.open) {
    if (chats) setChats(false); // the list never comes back open with the drawer
    return a.min ? <MinBar a={a} /> : null;
  }
  if (!a.enabled) return <SetupDrawer a={a} phone={phone} />;
  const full = a.full && !phone;
  const relaxed = full && relaxedOn;
  const limit = limitOf(entries, a.capLimits);
  const st = a.status;
  const t = a.view?.thread;
  const chip = a.readOnly ? (
    <span className="st ro-chip">Read-only</span>
  ) : a.stopping ? (
    <span className="st st-go">Stopping…</span>
  ) : a.cardWaits ? (
    <span className="st st-ask">Waiting</span>
  ) : a.running || t?.state === "working" || t?.state === "waiting" ? (
    <span className="st st-go">Working</span>
  ) : null;
  // the files' text in all is capped (API 1.146): the file that passes 60k characters and those after it are red
  const docs = atts.filter((x) => x.kind === "file");
  const over = overCap(docs.map((x) => x.text?.length ?? 0));
  // a scanned PDF's page pictures count with images, audio and video (alpha.13 row 53)
  const nTakes = atts.reduce((n, x) => n + (x.kind === "file" ? (x.ids?.length ?? 0) : 1), 0);
  const badOf = (x: Att) =>
    x.error ??
    (over[docs.indexOf(x)]
      ? "Files over 60k characters"
      : x.ids?.length && nTakes > MAX_MEDIA
        ? `At most ${MAX_MEDIA} images, audio and video`
        : undefined);
  const attErr = atts.map(badOf).find(Boolean);
  const uploading = atts.some((x) => (x.kind === "file" ? x.text === undefined : !x.id));
  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!text.trim() || sending || uploading || attErr) return;
    const said = withPicks(text, chosen); // each picked title becomes a 45-character ref
    if (said.length > 4000) {
      a.setError("Too long with its picked takes: shorten the message.");
      return;
    }
    setSending(true);
    if (
      await a.send(
        said,
        atts.flatMap((x) => (x.kind === "file" ? (x.ids ?? []) : [x.id!])),
        docs.map((x) => ({ name: x.name, text: x.text!, ...(x.pages && { pages: x.pages }) })),
      )
    ) {
      setText("");
      setChosen([]);
      if (atts.some((x) => x.kind === "image" || x.ids?.length)) setTold(true);
      atts.forEach((x) => x.kind === "image" && x.url && URL.revokeObjectURL(x.url));
      setAtts([]);
    }
    setSending(false);
  }
  /** Paperclip, paste or drop (frames 12g, 12h): an image, audio or video uploads at once (to Uploads; a video
   * converted first when it is not an H.264 MP4), the message names it once it has; a text file or PDF is read here
   * and goes in as text (API 1.146). */
  const attach = (files: File[]) => {
    let media = atts.length - docs.length;
    let nDocs = docs.length;
    const refused = new Set<string>();
    for (const f of files) {
      const kind = attachKind(f);
      const doc = kind === "text" || kind === "pdf";
      const why = !kind
        ? "Attach images, audio, video, text or PDF"
        : doc
          ? nDocs >= MAX_FILES && `At most ${MAX_FILES} files`
          : media >= MAX_MEDIA && `At most ${MAX_MEDIA} images, audio and video`;
      if (why || !kind) {
        if (why) refused.add(why);
        continue;
      }
      const key = `${Date.now()}-${Math.random()}`;
      const set = (p: Partial<Att>) =>
        setAtts((l) => l.map((x) => (x.key === key ? { ...x, ...p } : x)));
      if (kind === "text" || kind === "pdf") {
        nDocs++;
        // the server takes names of 1-200 characters; macOS allows 255
        const name = [...(f.name || "Pasted text")].slice(0, 200).join("");
        const stop = new AbortController();
        setAtts((l) => [...l, { key, name, kind: "file", stop }]);
        // a scanned PDF's first pages upload as pictures (to Uploads) before it can go (alpha.13 row 53); removing the
        // chip or one failed upload stops the rest
        readAttached(f, kind)
          .then(async ({ pics, read, ...got }) => {
            const sub = fileSub(got.text.length || f.size, got.pages, read);
            if (!pics?.length) return set({ ...got, sub });
            set({ sub: "uploading…" });
            const base = name.replace(/\.pdf$/i, "");
            const takes = await Promise.all(
              pics.map((b, i) =>
                uploadFile(
                  new File([b], `${base} p${i + 1}.jpg`, { type: "image/jpeg" }),
                  () => undefined,
                  undefined,
                  { signal: stop.signal },
                ),
              ),
            ).catch((err) => {
              stop.abort();
              throw Object.assign(err, { upload: true });
            });
            set({ ...got, sub, ids: takes.map((t) => t.id) });
          })
          // a removed chip's key is gone, so this sets nothing
          .catch((err) =>
            set({ text: "", error: err?.upload ? "Can't upload" : "Can't read this file" }),
          );
        continue;
      }
      media++;
      // a pasted screenshot has no name of its own
      const name = f.name && f.name !== "image.png" ? f.name : "Pasted image";
      const audio = kind === "audio";
      const video = kind === "video";
      const stop = new AbortController();
      setAtts((l) => [
        ...l,
        { key, name, kind, stop, ...(kind === "image" && { url: URL.createObjectURL(f) }) },
      ]);
      uploadFile(f, video ? (p) => set({ sub: progressText(p) }) : () => undefined, undefined, {
        audio,
        video,
        signal: stop.signal,
      })
        .then((t) =>
          set({
            id: t.id,
            ...(t.audio && { sub: clock(t.audio.duration_s) }),
            ...(t.video && { sub: clock(t.video.duration_s), url: safeUrl(t.thumb_url) }),
          }),
        )
        .catch((err) => {
          setAtts((l) => l.filter((x) => x.key !== key));
          if (!stop.signal.aborted) a.setError(message(err));
        });
    }
    if (refused.size) a.setError([...refused].join(" · "));
  };
  // the @ picker (item 7, board frames 12c and 16c: skills, elements, takes, uploads): open while the caret ends an @word, until Escape closes that one
  const at = a.readOnly ? null : atQuery(text, caret);
  const atOpen = !!at && at.start !== atOff;
  const pick = (p: Pick) => {
    if (!at) return;
    const ins =
      p.kind === "skill"
        ? `@${p.skill.name} `
        : p.kind === "element"
          ? `@${p.handle} `
          : `[${p.take.title}] `;
    if (p.kind === "take") setChosen((l) => [...l, { label: p.take.title, id: p.take.id }]);
    setText(text.slice(0, at.start) + ins + text.slice(caret));
    const c = at.start + ins.length;
    setCaret(c);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(c, c);
    });
  };
  const sendExample = async (x: string) => {
    setSending(true);
    await a.send(x);
    setSending(false);
  };
  const onMachine = st?.provider && !st.provider.remote;
  const picks = a.readOnly ? null : liveOptions(entries); // keys 1–4 send one (board frame 11)

  if (phone && a.shrunk)
    return (
      <div className="ast sheet" role="complementary" aria-label="Assistant">
        <span className="grab" aria-hidden />
        <div role="status" className="flex min-h-10 items-center gap-2.5">
          {a.running ? (
            <LoaderCircle size={18} strokeWidth={2.5} aria-hidden className="run" />
          ) : (
            <Sparkles size={18} aria-hidden className="ok" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {a.running?.text ?? "Assistant"}
          </span>
          {a.running && (
            <span className="mono text-[11px] text-t2">
              {a.running.n} of {a.running.of}
            </span>
          )}
          {a.running && (
            <button
              type="button"
              className="no h-8 px-3 text-xs"
              disabled={a.stopping}
              onClick={a.stopAll}
            >
              {a.stopping ? "Stopping…" : "Stop"}
            </button>
          )}
          <button
            type="button"
            className="ib"
            aria-label="Open the chat"
            onClick={() => a.setShrunk(false)}
          >
            <ChevronUp size={15} strokeWidth={2} aria-hidden />
          </button>
        </div>
      </div>
    );

  const drag = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) =>
      setTop(Math.min(innerHeight * 0.85, Math.max(innerHeight * 0.08, m.clientY)));
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  // moving it (plan 36 §40, board frames 29 and 30): the pill and the header's empty parts drag it; within 48 px of
  // the right edge the docked place lights up and letting go docks; a double-click, Dock or Enter on the pill dock it
  const movable = a.wide && !phone && !full;
  const spot = () => a.pos ?? { left: a.win.w - FW - EDGE, top: EDGE };
  const floatAt = (left: number, top: number) => {
    const r = clampTo(a.win.w, a.win.h, left, top);
    a.setPlace({ x: r.left / a.win.w, y: r.top / a.win.h });
  };
  const dock = () => a.setPlace(null);
  const grab = (e: React.PointerEvent) => {
    if (!movable || e.button !== 0 || (e.target as Element).closest("button")) return;
    e.preventDefault(); // no text selection while dragging
    const s = spot();
    const dx = e.clientX - s.left;
    const dy = e.clientY - s.top;
    let last: { left: number; top: number; near: boolean } | null = null;
    const move = (m: PointerEvent) => {
      if (!last && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 4) return;
      const r = clampTo(innerWidth, innerHeight, m.clientX - dx, m.clientY - dy);
      last = { ...r, near: innerWidth - (r.left + FW) <= 48 };
      setMoving(last);
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      setMoving(null);
      if (last?.near) dock();
      else if (last) floatAt(last.left, last.top);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
  };
  const handle = movable
    ? {
        onPointerDown: grab,
        onDoubleClick: (e: React.MouseEvent) => {
          if (!(e.target as Element).closest("button")) dock();
        },
      }
    : {};
  const keyMove = (e: React.KeyboardEvent) => {
    const d = (
      { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] } as Record<
        string,
        number[]
      >
    )[e.key];
    if (e.key !== "Enter" && !d) return;
    e.preventDefault();
    if (!d) return dock();
    const s = spot();
    floatAt(s.left + d[0], s.top + d[1]);
  };
  const box = moving ?? a.pos;
  // the floating drawer's height: its bottom edge drags it (MIN_H to the window's bottom), kept in this browser
  const resize = (e: React.PointerEvent) => {
    if (!box || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const h0 = Math.min(fh, innerHeight - 2 * EDGE);
    const move = (m: PointerEvent) =>
      setFh(
        Math.round(Math.max(MIN_H, Math.min(innerHeight - box.top - EDGE, h0 + m.clientY - y0))),
      );
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      try {
        localStorage.setItem(H_KEY, String(FH));
      } catch {}
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };
  /** the header's ⋯ and its right-click (G1, S5): Settings, Full screen, Float or Dock, Minimize */
  const headItems = (): Item[] => [
    a.status?.can_set_up && {
      id: "assistant.settings",
      label: "Settings",
      icon: Settings,
      onPick: () => (a.close(), router.push("/settings?tab=assistant")),
    },
    "-",
    !phone && {
      id: "assistant.full",
      label: full ? "Back to the drawer" : "Full screen",
      icon: full ? Minimize2 : Maximize2,
      keys: fullKey(),
      onPick: () => a.setFull(!full),
    },
    full && {
      id: "assistant.relaxed",
      label: "Relaxed",
      icon: relaxed ? AArrowDown : AArrowUp,
      checked: relaxed,
      onPick: () => setRelaxed(!relaxed),
    },
    movable &&
      (a.floating
        ? { id: "assistant.dock", label: "Dock", icon: PanelRight, onPick: dock }
        : {
            id: "assistant.float",
            label: "Float",
            icon: PictureInPicture2,
            onPick: () => floatAt(a.win.w - FW - EDGE - 48, EDGE + 48),
          }),
    { id: "assistant.minimize", label: "Minimize", icon: Minus, onPick: a.minimize },
  ];

  return (
    <>
      {moving?.near && (
        <span className="ast-ghost" aria-hidden>
          Dock
        </span>
      )}
      {dropDialog}
      <div
        className={`ast ${phone ? "sheet" : "drw"} ${full ? "full" : ""} ${relaxed ? "relaxed" : ""} ${box ? "float" : ""} ${movable ? "mv" : ""}`}
        role="complementary"
        aria-label="Assistant"
        style={
          phone && top !== null
            ? { top }
            : box
              ? { left: box.left, top: box.top, height: `min(${fh}px, calc(100dvh - 28px))` }
              : undefined
        }
        // Escape closes it (owner, 2026-11-25) unless a dialog, menu or card is open; the work keeps going. Full screen
        // goes back to the drawer; opened from the minimized bar, it goes back to the bar
        onKeyDown={(e) => {
          if (
            e.key === "Escape" &&
            !e.defaultPrevented &&
            !memory &&
            !a.cardWaits &&
            !overlayOpen()
          ) {
            if (full) a.setFull(false);
            else a.setOpen(false);
          }
        }}
      >
        {phone && <span className="grab" aria-hidden onPointerDown={drag} />}
        {movable && (
          <div className="gr" title="Drag to move · double-click to dock" {...handle}>
            <span
              className="grab"
              role="button"
              tabIndex={0}
              aria-label="Move the Assistant (arrow keys; Enter docks)"
              onKeyDown={keyMove}
            />
            {a.floating && (
              <button
                type="button"
                className="dock"
                aria-label="Dock"
                title="Dock (or double-click the header)"
                onClick={dock}
              >
                <PanelRight size={12} strokeWidth={2} aria-hidden />
                Dock
              </button>
            )}
          </div>
        )}
        {memory ? (
          <>
            <div className="dh" {...handle}>
              <h2>
                <Sparkles aria-hidden strokeWidth={2} />
                Memory
              </h2>
              <button
                type="button"
                className="x"
                aria-label="Close Memory"
                title="Close Memory"
                onClick={() => setMemory(false)}
              >
                <X size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            <MemoryList />
          </>
        ) : (
          <>
            <div
              className="dh"
              {...handle}
              onContextMenu={(e) => {
                if ((e.target as Element).closest("button")) return;
                openMenu(e, { title: "Assistant menu", items: headItems() });
              }}
            >
              {/* G1, S5: the word, the state chip, Chats, Memory, ⋯ (Settings, Full screen, Float, Minimize), Close */}
              <h2 aria-label="Assistant" className={chip && !full && !phone ? "sr-only" : ""}>
                {!(chip && !full && !phone) && <span className="truncate">Assistant</span>}
              </h2>
              {chip}
              <RunsChip runs={a.going} count={a.runningN} probe={a.probe} x={a.runActs} />
              <span className="flex-1" />
              <button
                ref={chatsBtn}
                type="button"
                className="ib"
                aria-label="Chats"
                title="Chats"
                aria-haspopup="menu"
                aria-expanded={chats}
                onClick={() => (chats ? setChats(false) : openChats())}
              >
                <MessagesSquare size={15} strokeWidth={1.75} aria-hidden />
              </button>
              <button
                type="button"
                className="ib"
                aria-label="Memory"
                title="Memory"
                onClick={() => setMemory(true)}
              >
                <Brain size={15} strokeWidth={1.75} aria-hidden />
              </button>
              <MoreButton label="Assistant menu" items={headItems} />
              {phone && (
                // a phone keeps Shrink and Minimize at hand (44 px targets)
                <>
                  <button
                    type="button"
                    className="ib"
                    aria-label="Shrink"
                    onClick={() => a.setShrunk(true)}
                  >
                    <ChevronDown size={15} strokeWidth={2} aria-hidden />
                  </button>
                  <button type="button" className="ib" aria-label="Minimize" onClick={a.minimize}>
                    <Minus size={15} strokeWidth={2} aria-hidden />
                  </button>
                </>
              )}
              <button
                type="button"
                className="x"
                aria-label={`Close (${shortcut()})`}
                title={`Close (${shortcut()})`}
                onClick={a.close}
              >
                <X size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
            {chats && (
              <ChatsList
                a={a}
                btn={chatsBtn}
                close={closeChats}
                remove={setDropping2}
                pick={(id) => {
                  setChats(false);
                  if (id === null) void a.newChat();
                  else if (id !== a.view?.thread.id) void a.openChat(id);
                }}
              />
            )}
            {/* G1: one quiet line, the screen it sees and where it runs ("Gallery · this machine") */}
            {((!phone && sees.length > 0) || onMachine) && (
              <p
                className="where"
                aria-label={!phone && sees.length ? `Sees: ${sees.join(", ")}` : undefined}
              >
                {[!phone && sees[0], onMachine && "this machine"].filter(Boolean).join(" · ")}
              </p>
            )}

            <div
              ref={thr}
              className={`thr ${a.readOnly ? "ro" : ""}`}
              onScroll={(e) => {
                const el = e.currentTarget;
                atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
              }}
            >
              {entries.length === 0 && !a.asking ? (
                <div className="flex flex-col gap-2.5">
                  <p className="m-0 font-display text-lg font-bold">Hi. What should we make?</p>
                  <p className="note">
                    I can fill this screen for you. Anything that uses the GPU waits for your OK.
                  </p>
                  {(screen?.examples ?? EXAMPLES).map((x) => (
                    <button
                      key={x.text}
                      type="button"
                      className="ex"
                      disabled={sending || !!limit}
                      onClick={() => void sendExample(x.text)}
                    >
                      <Text text={x.text} />
                      <small>{x.sub}</small>
                    </button>
                  ))}
                </div>
              ) : (
                <Thread a={a} entries={entries} />
              )}
              {a.stopping ? (
                <div className="msg think" role="status">
                  <LoaderCircle size={12} strokeWidth={3} aria-hidden className="run" />
                  Stopping…
                </div>
              ) : (
                since && thinking && <Thinking since={since.at} thinks={!!a.status?.thinks} />
              )}
              {a.runsLeft && (
                <div className="msg think flex-wrap" role="status">
                  {a.runsLeft.going} run{a.runsLeft.going > 1 ? "s" : ""} going
                  <button type="button" className="chip" onClick={() => a.stopRuns(true)}>
                    Stop runs
                  </button>
                  <button type="button" className="chip" onClick={() => a.stopRuns(false)}>
                    Leave
                  </button>
                </div>
              )}
              <div ref={end} />
            </div>

            {a.readOnly && (
              <>
                <div className="bar2 bg-s2">
                  <Monitor size={18} strokeWidth={1.75} aria-hidden className="shrink-0 text-t2" />
                  <span className="flex-1">
                    This chat is working in another tab. Its actions run there.
                  </span>
                </div>
                <button
                  type="button"
                  className="go normal-case tracking-normal"
                  onClick={a.continueHere}
                >
                  Continue here
                </button>
                <p className="fine">
                  Continue here moves the chat to this tab. The other tab turns read-only.
                </p>
              </>
            )}
            {limit && (
              // the notice bar (G6): one line, the composer off until it lifts
              <div role="alert" className="bar2 limit">
                <CircleAlert size={18} strokeWidth={1.75} aria-hidden className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  <b>{limit.title}</b>
                  <span className="text-t2"> · {limit.sub}</span>
                </span>
              </div>
            )}
            {a.error && (
              <p role="alert" className="fine text-bad">
                {a.error}
              </p>
            )}
            {!a.readOnly && atts.some((x) => x.kind === "image") && !told && st && !st.sees && (
              <div className="bar2 bg-s2">
                <EyeOff size={18} strokeWidth={1.75} aria-hidden className="shrink-0 text-t2" />
                <span className="flex-1">
                  This model can&apos;t see images; it will use Look at.
                </span>
              </div>
            )}
            {!a.readOnly && t?.auto && a.steering && typeof t.caps.auto_takes_hour === "number" && (
              <div className="est">
                <Zap size={12} strokeWidth={2} aria-hidden />
                <span>
                  {t.caps.auto_takes_hour} of {st?.limits.auto_takes_per_hour ?? 40} takes this hour
                </span>
              </div>
            )}
            {!a.readOnly && autoTip && (
              <div className="tip" role="tooltip" id="auto-tip">
                <b>Auto</b>
                Safe steps run without asking. Deletes, off-machine and big runs still ask.
              </div>
            )}
            {!a.readOnly && modelTip && a.status?.provider?.model && (
              <div
                className="tip mdl-tip"
                role="dialog"
                aria-label="Model"
                id="model-tip"
                ref={modelCard}
              >
                <b className="col-span-2">{modelName(a.status.provider.model)}</b>
                <code className="col-span-2 -mt-1.5 truncate text-t2">
                  {a.status.provider.model}
                </code>
                <span>Thinking</span>
                <code>{a.status.provider.thinking ?? "off"}</code>
                <span>Context</span>
                <span className="ctx">
                  <code>
                    {t?.usage
                      ? `${kTokens(t.usage.prompt_tokens)} / ${kTokens(a.status.provider.window ?? 0)}`
                      : "–"}
                  </code>
                  {t?.usage && !!a.status.provider.window && (
                    <span className="bar" aria-hidden>
                      <i
                        style={{
                          width: `${Math.min(100, (100 * t.usage.prompt_tokens) / a.status.provider.window)}%`,
                        }}
                      />
                    </span>
                  )}
                </span>
                <span>{a.cacheRate != null ? "Cache 30d" : "Cache"}</span>
                <code>
                  {a.cacheRate != null
                    ? `${Math.round(100 * a.cacheRate)}%` // alpha.11 row 6: the model's 30-day rate, not the cache-heavy turn's
                    : t?.usage?.hit_tokens != null && t.usage.prompt_tokens > 0
                      ? `${Math.round((100 * t.usage.hit_tokens) / t.usage.prompt_tokens)}%`
                      : "–"}
                </code>
              </div>
            )}
            {!a.readOnly && dropping && (
              <div className="drop" aria-hidden>
                <ImagePlus size={18} strokeWidth={1.75} />
                Drop to attach
              </div>
            )}
            {!a.readOnly && (
              <form
                className={`cmp relative ${limit ? "opacity-50" : ""}`}
                onSubmit={(e) => void submit(e)}
                onDragOver={(e) => {
                  if (!limit && e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    setDropping(true);
                  }
                }}
                onDragLeave={() => setDropping(false)}
                onDrop={(e) => {
                  setDropping(false);
                  if (limit || !e.dataTransfer.files.length) return;
                  e.preventDefault();
                  attach([...e.dataTransfer.files]);
                }}
              >
                {atOpen && <AtPicker q={at.q} keysRef={atKeys} onPick={pick} onActive={setAtCur} />}
                {atts.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {atts.map((x) => (
                      <AttChip
                        key={x.key}
                        name={x.name}
                        url={x.url}
                        icon={x.kind === "image" || x.kind === "video" ? undefined : x.kind}
                        video={x.kind === "video"}
                        sub={x.sub}
                        busy={x.kind !== "file" && !x.id}
                        bad={!!badOf(x)}
                        onRemove={() => {
                          x.stop?.abort();
                          if (x.kind === "image" && x.url) URL.revokeObjectURL(x.url);
                          setAtts((l) => l.filter((y) => y.key !== x.key));
                        }}
                      />
                    ))}
                  </div>
                )}
                {attErr && (
                  <span role="alert" className="att-err">
                    {attErr}
                  </span>
                )}
                <label htmlFor="assistant-in" className="sr-only">
                  Message the assistant
                </label>
                <TextArea
                  id="assistant-in"
                  expand="Message"
                  ref={input}
                  rows={phone ? 1 : 2}
                  maxLength={4000}
                  disabled={!!limit}
                  placeholder={limit ? limit.until : a.steering ? "Steer…" : "Ask · @ for takes"}
                  value={text}
                  aria-autocomplete="list"
                  aria-expanded={atOpen}
                  aria-haspopup="listbox"
                  aria-controls={atOpen ? "at-list" : undefined}
                  aria-activedescendant={atOpen && atCur ? atCur : undefined}
                  onChange={(e) => {
                    setText(e.target.value);
                    setCaret(e.target.selectionStart);
                  }}
                  onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
                  onPaste={(e) => {
                    const files = [...e.clipboardData.files];
                    if (files.length && !limit) {
                      e.preventDefault();
                      attach(files);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (atOpen && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                      e.preventDefault();
                      atKeys.current?.(e.key === "ArrowDown" ? "down" : "up");
                      return;
                    }
                    if (atOpen && ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab")) {
                      e.preventDefault();
                      atKeys.current?.("enter");
                      return;
                    }
                    if (atOpen && e.key === "Escape") {
                      e.preventDefault(); // the drawer stays open
                      setAtOff(at.start);
                      return;
                    }
                    const n = Number(e.key);
                    if (
                      picks &&
                      !text &&
                      n >= 1 &&
                      n <= picks.length &&
                      !e.metaKey &&
                      !e.ctrlKey &&
                      !e.altKey
                    ) {
                      e.preventDefault();
                      void sendExample(picks[n - 1].title);
                    } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                />
                <div className="cmpb">
                  <button
                    type="button"
                    className="att"
                    aria-label="Attach a file"
                    title="Attach a file"
                    disabled={!!limit}
                    style={
                      atts.length ? { background: "var(--s4)", color: "var(--t1)" } : undefined
                    }
                    onClick={() => file.current?.click()}
                  >
                    <Paperclip size={16} strokeWidth={1.75} aria-hidden />
                  </button>
                  <input
                    ref={file}
                    type="file"
                    accept={ATTACH_ACCEPT}
                    multiple
                    hidden
                    onChange={(e) => {
                      attach([...(e.target.files ?? [])]);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    className="aut"
                    role="switch"
                    aria-checked={!!t?.auto}
                    aria-describedby={autoTip ? "auto-tip" : undefined}
                    title="Auto: safe steps run without asking"
                    onClick={() => void a.setAuto(!t?.auto)}
                    onContextMenu={(e) =>
                      openMenu(e, {
                        title: "Auto",
                        items: [
                          {
                            id: "auto.on",
                            label: "On",
                            checked: !!t?.auto,
                            onPick: () => void a.setAuto(true),
                          },
                          {
                            id: "auto.off",
                            label: "Off",
                            checked: !t?.auto,
                            onPick: () => void a.setAuto(false),
                          },
                          a.status?.can_set_up && "-",
                          a.status?.can_set_up && {
                            id: "auto.settings",
                            label: "Settings › Auto mode",
                            icon: Settings,
                            onPick: () => (a.close(), router.push("/settings?tab=assistant")),
                          },
                        ],
                      })
                    }
                    onMouseEnter={() => setAutoTip(true)}
                    onMouseLeave={() => setAutoTip(false)}
                    onFocus={() => setAutoTip(true)}
                    onBlur={() => setAutoTip(false)}
                    onPointerDown={(e) => {
                      if (e.pointerType === "touch")
                        hold.current = setTimeout(() => setAutoTip(true), 500);
                    }}
                    onPointerUp={() => {
                      if (hold.current) clearTimeout(hold.current);
                    }}
                  >
                    <Zap size={11} strokeWidth={2} aria-hidden />
                    Auto
                  </button>
                  {a.status?.provider?.model && !phone && (
                    <button
                      ref={modelChip}
                      type="button"
                      className="aut mdl"
                      aria-expanded={modelTip}
                      aria-controls="model-tip"
                      aria-label={`Model: ${a.status.provider.model}`}
                      onClick={() => setModelTip((v) => !v)}
                      onContextMenu={(e) => {
                        const id = a.status?.provider?.model ?? "";
                        openMenu(e, {
                          title: "Model",
                          items: [
                            {
                              id: "model.change",
                              label: "Change in Settings",
                              icon: Settings,
                              off: a.status?.can_set_up ? undefined : "Your admin picks it",
                              onPick: () => (a.close(), router.push("/settings?tab=assistant")),
                            },
                            {
                              id: "model.copy_id",
                              label: "Copy model id",
                              icon: Copy,
                              onPick: () => copyText(id),
                            },
                          ],
                        });
                      }}
                    >
                      <span className="min-w-0 truncate">{modelName(a.status.provider.model)}</span>
                      <ChevronDown size={12} strokeWidth={2} aria-hidden className="shrink-0" />
                    </button>
                  )}
                  <small>
                    {a.stopping ? null : atOpen ? (
                      <>
                        <span className="kbd">↑↓</span> <span className="kbd">↵</span>
                      </>
                    ) : a.steering ? null : picks ? (
                      !phone && (
                        <>
                          <span className="kbd">1</span>–<span className="kbd">{picks.length}</span>{" "}
                          picks
                        </>
                      )
                    ) : null}
                  </small>
                  {a.steering && (
                    <button
                      type="button"
                      className="no h-[34px] px-3 text-xs"
                      disabled={a.stopping}
                      onClick={a.stopAll}
                    >
                      {a.stopping ? "Stopping…" : "Stop"}
                    </button>
                  )}
                  <button
                    type="submit"
                    className="snd"
                    aria-label="Send"
                    disabled={!!limit || sending || uploading || !text.trim()}
                  >
                    <ArrowUp size={16} strokeWidth={2} aria-hidden />
                  </button>
                </div>
              </form>
            )}
          </>
        )}
        {box && !moving && (
          <span
            className="ast-rz"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Height"
            title="Drag to resize"
            onPointerDown={resize}
          />
        )}
      </div>
    </>
  );
}

const EXAMPLES = [
  { text: "Take me to my newest batch", sub: "opens it" },
  { text: "What is on this screen?", sub: "reads it and explains" },
  { text: "Why did my last run fail?", sub: "reads the run and explains" },
];
