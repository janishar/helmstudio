"use client";
// The screen-action registry (plan 18 §22.3, §22.5): a context in the app shell next to UserContext. Each screen
// registers its actions and its summary once it has loaded (useScreenTools), always calling its own entry points; the
// shell adds navigate and await. The drawer runs a turn's actions through it, in the tab that sent the message.
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api, message, ok, okOr, type S } from "@/lib/api";
import {
  SCREENS,
  deleteCard,
  argsError,
  asked,
  done,
  failed,
  fitScreen,
  onRoute,
  ordinal,
  readPart,
  routeUrl,
  screenLabel,
  type Action,
  type Asked,
  type Handler,
  type Outcome,
  type Screen,
  type ScreenError,
} from "@/lib/assistant";
import { clock, sleep } from "@/lib/format";
import { findItem, itemList, pick, pressItem, refusal } from "@/lib/menu-press";
import type { Item } from "@/components/context-menu";

/** What a screen registers: its actions (names from tools/actions.json), the "Sees" chips, the open ids, the
 * summary's fields (§22.4, built from values the screen already works out) and the empty drawer's examples. */
export type ScreenSpec = {
  screen: keyof typeof SCREENS;
  sees: string[];
  ids?: Record<string, string>;
  summary: () => Record<string, unknown>;
  /** the screen's own red lines (Create's per field and row, with `key`), before the ones read from the page */
  errors?: () => Omit<ScreenError, "where">[];
  /** plan 46 (API 1.118): the menu of a thing (its id, `selection`, …) as the user would see it, built now; `load`
   * gives the items again with what it reads first (a Timeline clip's offers) */
  menu?: (
    on: string,
  ) => { title: string; items: Item[]; load?: () => Promise<Item[]>; then?: () => void } | null;
  /** press an item of that menu under the screen's wrap (Magic: a card for edits and runs; Timeline: Undo); absent:
   * picked as is */
  press?: (on: string, id: string, value?: unknown) => Outcome | Asked | Promise<Outcome | Asked>;
  /** the thing whose menu the summary lists as `items` (the selection), null when nothing is selected */
  selected?: () => string | null;
  actions: Record<string, Handler>;
  examples?: { text: string; sub: string }[];
  /** the Assistant's runs still going on this screen (Magic: its runs on the board) and how to stop them: its Stop
   * offers "Stop its runs too" */
  runs?: () => Promise<{ going: number; stop: () => void }>;
  /** a picker stacked over its screen (useMenuTools): the screen under it keeps its selection's items and labels */
  over?: boolean;
};

type Entry = { key: number; get: () => ScreenSpec };
type AssistantCard = S<"AssistantCard">;
export type ServerCards = {
  cards: AssistantCard[];
  key: string;
  answer: (cardId: string, yes: boolean) => void;
};

/** The registry: screens in mount order (the newest is the screen now), the path, and listeners. */
export class Registry {
  private entries: Entry[] = [];
  private subs = new Set<() => void>();
  private seq = 0;
  path = "";
  roles: string[] = [];
  shell: Record<string, Handler> = {};
  /** API 1.87: the chat's server cards that wait (the Magic page draws a board_edit card on its board), a key that
   * moves with every change of the chat (a screen reads its data again) and how to answer a card */
  server: ServerCards = { cards: [], key: "", answer: () => undefined };

  register(get: () => ScreenSpec) {
    const key = ++this.seq;
    this.entries.push({ key, get });
    this.notify();
    return () => {
      this.entries = this.entries.filter((e) => e.key !== key);
      this.notify();
    };
  }
  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
  notify() {
    this.subs.forEach((f) => f());
  }
  /** The user's roles and the shell's actions (navigate, await). */
  configure(roles: string[], shell: Record<string, Handler>) {
    this.roles = roles;
    this.shell = shell;
  }
  /** The drawer's chat (API 1.87): its waiting server cards and its key; listeners hear only a change. */
  setServer(cards: AssistantCard[], key: string, answer: ServerCards["answer"]) {
    const same =
      key === this.server.key &&
      cards.map((c) => c.id).join() === this.server.cards.map((c) => c.id).join();
    this.server = { cards, key, answer };
    if (!same) this.notify();
  }
  setPath(p: string) {
    this.path = p;
    this.notify();
  }
  /** The screens on the path, newest first: a screen inside another on the same route (Graph in Create, the Studio
   * view in the pipeline editor) is on top, the one under it still answers its own actions. */
  private stack(): { key: number; spec: ScreenSpec }[] {
    const out = [];
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const spec = this.entries[i].get();
      if (onRoute(SCREENS[spec.screen]?.routes ?? [], this.path))
        out.push({ key: this.entries[i].key, spec });
    }
    return out;
  }
  /** The screen now: the newest registration whose routes hold the path. */
  current(): { key: number; spec: ScreenSpec } | null {
    return this.stack()[0] ?? null;
  }
  alive = (key: number) => this.entries.some((e) => e.key === key);

  /** The summary sent with a message (§22.4, API 1.118): short first, the left-out parts named in `more`. */
  summary(): Screen {
    return fitScreen(this.whole());
  }

  /** readScreen: a part of the summary's fields, whole, built again now. */
  read(part: string, from?: number): Outcome {
    return readPart(this.whole().fields as Record<string, unknown>, part, from);
  }

  /** The screen that has menus (the newest on the path, under any picker stacked on it). */
  private menus() {
    return this.stack().find((x) => x.spec.menu && !x.spec.over)?.spec;
  }

  /** The screen whose menu holds `on`, newest first: a picker open over Create (its elements, LoRAs, voices) answers
   * its own things, Create the rest. */
  private menuFor(on: string) {
    for (const x of this.stack()) {
      const m = x.spec.menu?.(on);
      if (m) return { s: x.spec, m };
    }
    return null;
  }

  /** The shell's `menu` (plan 46): a thing's menu by its items' ids, as the user would see it now. */
  async menu(on: string): Promise<Outcome> {
    const m = this.menuFor(on)?.m;
    if (!m) return failed(`Menu · nothing called ${on} on this screen`);
    const items = m.load ? await m.load() : m.items;
    return done(`Menu · ${m.title}`, { result: { on, title: m.title, items: itemList(items) } });
  }

  /** The shell's `press`: the item found again in the menu built now, refused with its own greyed reason. */
  async press(on: string, id: string, value?: unknown): Promise<Outcome | Asked> {
    const found = this.menuFor(on);
    if (found?.s.press) return found.s.press(on, id, value);
    const m = found?.m;
    if (!m) return failed(`Press · nothing called ${on} on this screen`);
    const items = m.load ? await m.load() : m.items;
    // what a right-click selects first (the take it acts on), as the user's own would
    if (findItem(items, id) && !refusal(findItem(items, id), id, value)) m.then?.();
    return pressItem(m.title, items, id, value);
  }

  /** The whole summary: route, open ids, roles, as of now, hidden or not, the actions, every red line, the fields. */
  private whole(): Screen {
    const all = this.stack();
    const c = all[0]?.spec;
    let fields: Record<string, unknown> = {};
    let own: ScreenError[] = [];
    try {
      fields = c
        ? Object.assign({}, ...[...all].reverse().map((x) => x.spec.summary()), {
            screen: c.screen,
          })
        : { screen: screenLabel(this.path) };
      own = all.flatMap((x) =>
        (x.spec.errors?.() ?? []).map((e) => ({ where: x.spec.sees[0] ?? x.spec.screen, ...e })),
      );
    } catch (e) {
      fields = { screen: c?.screen, error: message(e) };
    }
    // a line the screen named already is not repeated from the page
    const seen = new Set(own.map((e) => e.text));
    // the page's lines are the screen's, not a picker's open over it
    const base = all.find((x) => !x.spec.over)?.spec ?? c;
    const shown = shownErrors(base?.sees[0] ?? screenLabel(this.path)).filter(
      (e) => !seen.has(e.text) && !!seen.add(e.text),
    );
    const errors = [...own, ...shown]
      .slice(0, 100)
      .map((e) => ({ ...e, where: e.where.slice(0, 80), text: e.text.slice(0, 500) }));
    // what the selection can do (plan 46 §1): its menu's items, one level, so the model rarely calls menu first
    let items: Screen["items"];
    try {
      const ms = this.menus();
      const on = ms?.selected?.();
      const m = on ? ms?.menu?.(on) : null;
      if (on && m)
        items = {
          on: on.slice(0, 200),
          title: m.title.slice(0, 200),
          items: itemList(m.items, 0).slice(0, 64),
        };
    } catch {
      /* a menu that can't be built now: none */
    }
    const route = typeof location === "undefined" ? this.path : location.pathname + location.search;
    return {
      route: route.slice(0, 200) || "/",
      ids: Object.fromEntries(
        Object.entries(Object.assign({}, ...[...all].reverse().map((x) => x.spec.ids ?? {})))
          .filter(([, v]) => !!v)
          .slice(0, 16)
          .map(([k, v]) => [k, String(v).slice(0, 80)]),
      ),
      roles: this.roles.slice(0, 8),
      as_of: new Date().toISOString(),
      hidden: typeof document !== "undefined" && document.hidden,
      actions: [
        ...new Set([
          ...Object.keys(this.shell),
          ...all.flatMap((x) => Object.keys(x.spec.actions)),
        ]),
      ],
      ...(errors.length && { errors }),
      ...(items && { items }),
      fields: fields as Screen["fields"],
    };
  }

  /** Runs one action: the shell's or the screen's, its arguments checked first. `key` is the screen that owns it
   * (a card of it is cancelled once that screen is gone). */
  async run(
    a: Action,
    progress: (text: string) => void,
  ): Promise<{ out: Outcome | Asked; key: number | null }> {
    const shellOwn = a.name in this.shell;
    const c = shellOwn ? null : this.stack().find((x) => a.name in x.spec.actions);
    const h = shellOwn ? this.shell[a.name] : c?.spec.actions[a.name];
    if (!h) return { out: failed(`${a.name} · not on this screen`), key: null };
    const why = argsError(shellOwn ? "shell" : (c?.spec.screen ?? ""), a.name, a.args);
    if (why) return { out: failed(`${a.name} · ${why}`), key: null };
    try {
      const out = await h(a.args, { progress, auto: !!a.auto });
      return { out, key: shellOwn || !asked(out) ? null : (c?.key ?? null) };
    } catch (e) {
      return { out: failed(`${a.name} · ${message(e)}`), key: null };
    }
  }
}

/** The red lines the page shows (API 1.118; plan 46 §2): every `role="alert"` note and `text-bad` line, as the user
 * sees it, outside buttons, links, menu items and the drawer; one inside another is read once. `where` is the open
 * dialog's title, else the screen. Read from the page, not registered: the app draws its red lines by hand (about
 * 48 of them), so a new form's errors reach the Assistant with no code of its own. */
export function shownErrors(where: string, root: ParentNode | undefined = globalThis.document) {
  const out: ScreenError[] = [];
  const LINE = '[role="alert"], .text-bad';
  for (const el of root?.querySelectorAll<HTMLElement>(LINE) ?? []) {
    if (el.closest('button, a, [role="menuitem"], .ast') || el.parentElement?.closest(LINE))
      continue;
    if (el.checkVisibility && !el.checkVisibility()) continue;
    const copy = el.cloneNode(true) as HTMLElement;
    // ErrorNote's Retry, a toast's ×, and its "!" glyph (aria-hidden)
    copy.querySelectorAll('button, [aria-hidden="true"]').forEach((b) => b.remove());
    const text = copy.textContent?.replace(/\s+/g, " ").trim();
    if (!text) continue;
    out.push({ where: el.closest("dialog[open]")?.getAttribute("aria-label") || where, text });
  }
  return out;
}

/** An Auto generation's Undo (API 1.68): its runs still going stop, the takes they made are deleted. */
export async function undoRuns(ids: string[], wait = 1000) {
  for (const id of ids) {
    const path = { params: { path: { run_id: id } } };
    // cancel is async and keeps what is already stored (409: it already ended); wait for the end, then delete all
    await okOr(api.POST("/v1/studio/runs/{run_id}/cancel", path), 409);
    let r = await ok(api.GET("/v1/studio/runs/{run_id}", path));
    while (r.status === "queued" || r.status === "running") {
      await new Promise((go) => setTimeout(go, wait));
      r = await ok(api.GET("/v1/studio/runs/{run_id}", path));
    }
    for (const o of r.outputs)
      if (o.take_id)
        await api.DELETE("/v1/studio/takes/{take_id}", {
          params: { path: { take_id: o.take_id } },
        });
  }
}

/** An Auto library save's Undo (API 1.68): the new item is deleted. */
export const undoItem = (id: string) =>
  ok(api.DELETE("/v1/studio/library/{item_id}", { params: { path: { item_id: id } } }));

export const ToolsContext = createContext<Registry | null>(null);
export const useRegistry = () => use(ToolsContext);

/** Registers the screen's actions while it is mounted; `spec` is read fresh at every use. */
export function useScreenTools(spec: ScreenSpec) {
  const reg = use(ToolsContext);
  const ref = useRef(spec);
  // layout effects: the spec is current once the screen it describes is committed, so an action that runs right
  // after a render (an assistant turn, a test's findBy) never reads the one before (plan 55)
  useLayoutEffect(() => {
    ref.current = spec;
  });
  useLayoutEffect(() => {
    if (!reg) return;
    const off = reg.register(() => ref.current);
    return () => off();
  }, [reg]);
}

/** A picker's menus as actions while it is open over its screen (plan 46: Create's elements, LoRAs and voices): its
 * own things answer menu and press, the screen's own the rest. `rename(on, id, name)` saves a rename pressed with a
 * value (owner pick 5: fill and save), returning null for an item it does not save; anything else is the user's own
 * pick (a Delete opens the picker's inline confirm). */
export function useMenuTools(
  sees: string,
  menu: (on: string) => { title: string; items: Item[] } | null,
  rename?: (on: string, id: string, name: string) => Promise<string | null>,
  /** `confirms`: the danger items that open their own confirm (an inline Delete?); any other danger item asks on the
   * delete card first. `screen`: the screen it sits on (Create's by default) */
  {
    confirms = [],
    undoable = [],
    undo,
    screen = "create",
    shown,
  }: {
    confirms?: string[];
    /** danger items that delete with Undo (RedesignCards 2.11): pressed at once, the line's Undo calls `undo` */
    undoable?: string[];
    undo?: () => void;
    screen?: keyof typeof SCREENS;
    /** the ids of the things it shows, for its menu in the summary */
    shown?: () => string[];
  } = {},
) {
  useScreenTools({
    screen,
    sees: [sees],
    over: true,
    // the picker's own menu beside the screen's selection items: its things, and the first one's items
    summary: () => {
      const ids = shown?.() ?? [];
      const first = ids.length ? menu(ids[0]) : null;
      return {
        picker: {
          title: sees,
          things: ids.slice(0, 40).map((on) => ({ on, title: menu(on)?.title ?? on })),
          ...(first && { items: itemList(first.items, 0) }),
        },
      };
    },
    actions: {},
    menu,
    press: async (on, id, value) => {
      const m = menu(on);
      if (!m) return failed(`Press · nothing called ${on} here`);
      const f = findItem(m.items, id, [m.title]);
      const no = refusal(f, id, value);
      if (no) return no;
      const line = f!.path.join(" › ");
      const name = typeof value === "string" ? value.trim() : "";
      // a fill-and-save says done only once saved: the names' own limit first, a refused save says why
      if (name && rename) {
        if (name.length > 80) return failed(`${line} · A name is at most 80 characters`);
        let saved: string | null;
        try {
          saved = await rename(on, id, name);
        } catch (e) {
          return failed(`${line} · ${message(e)}`);
        }
        if (saved) return done(`${line} · ${saved}`);
      }
      // Delete with Undo (RedesignCards 2.11): hidden at once, the line's Undo brings it back
      if (f!.item.danger && undoable.includes(id)) {
        pick(f!.item, value);
        return done(`Deleted · ${line}`, undo ? { undo: { undo } } : {});
      }
      if (f!.item.danger && !confirms.includes(id))
        return deleteCard(
          `Delete · ${line}`,
          m.title,
          "Everything else",
          "This can't be undone. The same as the menu item.",
          async () => (pick(f!.item, value), done(`Deleted · ${line}`)),
        );
      pick(f!.item, value);
      return done(line);
    },
  });
}

/** The assistant's edits of a document (Graph, the pipeline editor; plan 18 §22.5): each is an edit of the screen's
 * own history made on the freshest document (several in one batch run before a render), the document before the
 * first one kept for one "Undo assistant changes", and the nodes it added (ringed on the canvas). The screen calls
 * `clear` on a hand edit or a reload: from then on ⌘Z is the undo. */
export function useAssistantChanges<D extends { nodes: object }>(
  latestRef: React.RefObject<D>,
  apply: (d: D) => void,
) {
  const base = useRef<D | null>(null);
  const [state, setState] = useState<{ base: D | null; added: string[] }>({
    base: null,
    added: [],
  });
  const clear = useCallback(() => {
    base.current = null;
    setState((s) => (s.base ? { base: null, added: [] } : s));
  }, []);
  return {
    changed: !!state.base,
    added: state.added,
    clear,
    /** `f` on the freshest document; the result (unchanged when `f` changed nothing) */
    edit(f: (d: D) => D): D {
      const before = latestRef.current;
      const next = f(before);
      if (next === before) return next;
      base.current ??= before;
      const fresh = Object.keys(next.nodes).filter((k) => !(k in before.nodes));
      const b = base.current;
      setState((s) => ({ base: b, added: [...s.added, ...fresh] }));
      latestRef.current = next;
      apply(next);
      return next;
    },
    /** "Undo assistant changes": back to the document before its first edit, as one more step of the history */
    undo() {
      const b = base.current;
      if (!b) return;
      latestRef.current = b;
      apply(b);
      clear();
    },
  };
}

/** A dialog of the screen the assistant opened prefilled (plan 18 §22.5, "dialog"): `wait` resolves once it closes,
 * with what its Save made (the last one), else null: cancelled. A screen that unmounts cancels it. */
export function useDialogWait<T>() {
  const cur = useRef<{ saved: T | null; done: (v: T | null) => void } | null>(null);
  useEffect(() => () => cur.current?.done(null), []);
  return useMemo(
    () => ({
      wait: () =>
        new Promise<T | null>((done) => {
          cur.current?.done(null);
          cur.current = { saved: null, done };
        }),
      saved: (v: T) => {
        if (cur.current) cur.current.saved = v;
      },
      closed: () => {
        const c = cur.current;
        cur.current = null;
        c?.done(c.saved);
      },
    }),
    [],
  );
}

/** Resolves once `cond` holds (checked every 100 ms), false after `ms`. */
export async function until(cond: () => boolean, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (cond()) return true;
  return cond();
}
const visible = (signal?: AbortSignal) =>
  new Promise<void>((r) => {
    const on = () => {
      if (document.hidden && !signal?.aborted) return;
      document.removeEventListener("visibilitychange", on);
      r();
    };
    document.addEventListener("visibilitychange", on);
    signal?.addEventListener("abort", on, { once: true });
  });
/** sleep, cut short by the signal */
const nap = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((r) => {
    const t = setTimeout(r, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        r();
      },
      { once: true },
    );
  });

/** await's cap (§22.3): 10 minutes of the tab shown, then "still running". */
export const AWAIT_CAP_MS = 10 * 60_000;
export const POLL_MS = 2000;
/** plan 80: a run's wait moves to the background past this (shown) */
export const BG_MS = 20_000;
/** the line of a wait moved to the background (the run's own line shows instead) */
export const IN_BACKGROUND = "In the background";

type Ended = { end: "done" | "failed"; text: string; result?: Record<string, unknown> };
type Waiting = { text: string; pct?: number };
/** One read of what await waits on. */
type Probe = () => Promise<Ended | Waiting>;

const what = {
  run:
    (id: string): Probe =>
    async () => {
      const r = await ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: id } } }));
      const n = r.outputs.length;
      // an ask run (look_at, listen) answers in text, never a take: the answer comes back for the model to read,
      // with a listen run's transcript (API 1.107: resolved.texts["listen.transcript"])
      if (r.status === "succeeded" && r.answer) {
        const a = r.answer.text.trim();
        const transcript = Object.entries(r.resolved?.texts ?? {}).find(([k]) =>
          k.endsWith(".transcript"),
        )?.[1];
        return {
          end: "done",
          text: `Answered · ${a.length > 120 ? `${a.slice(0, 120)}…` : a}`,
          result: {
            status: r.status,
            answer: a.slice(0, 4000),
            ...(transcript ? { transcript: transcript.slice(0, 4000) } : {}),
          },
        };
      }
      if (r.status === "succeeded")
        return {
          end: "done",
          text: `Run done · ${n} take${n === 1 ? "" : "s"}`,
          result: { status: r.status, take_ids: r.outputs.flatMap((o) => o.take_id ?? []) },
        };
      if (r.status === "failed" || r.status === "cancelled")
        return {
          end: "failed",
          text: r.status === "cancelled" ? "Run stopped" : `Run failed · ${r.error ?? "no reason"}`,
          result: { status: r.status },
        };
      const pct = r.progress ? Math.round((100 * r.progress.step) / r.progress.of) : undefined;
      return {
        text:
          r.status === "queued" && r.position
            ? `${ordinal(r.position)} in line`
            : pct !== undefined
              ? `${pct}%`
              : "running",
        pct,
      };
    },
  job:
    (id: string): Probe =>
    async () => {
      const j = await ok(
        api.GET("/v1/studio/admin/model-jobs/{job_id}", { params: { path: { job_id: id } } }),
      );
      if (j.state === "succeeded")
        return { end: "done", text: `Done · ${j.title}`, result: { state: j.state } };
      if (j.state === "failed" || j.state === "cancelled")
        return { end: "failed", text: `${j.title} · ${j.state}`, result: { state: j.state } };
      return { text: j.state };
    },
  export:
    (id: string): Probe =>
    async () => {
      const j = await ok(
        api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: id } } }),
      );
      if (j.status === "succeeded")
        return {
          end: "done",
          text: "Done",
          result: { status: j.status, take_id: j.take_id },
        };
      if (j.status === "failed" || j.status === "cancelled")
        return { end: "failed", text: `Export ${j.status}`, result: { status: j.status } };
      return { text: j.status };
    },
};

/** await (§22.3): reads what it waits on every 2 s from the tab, the line saying where it is; a hidden tab waits
 * until it shows ("Waiting for the tab"), and after 10 minutes shown it answers still_running. Plan 80: `signal`
 * (Stop) drops the wait at once with still_running; what it waits on goes on.
 * ponytail: polls the run, job or media job; the session SSE in lib/runs.ts if a tab ever awaits many at once */
export async function awaitIt(
  args: { what: string; id: string; background?: boolean },
  progress: (text: string) => void,
  cap = AWAIT_CAP_MS,
  signal?: AbortSignal,
  bg = BG_MS,
): Promise<Outcome> {
  const make =
    args.what === "run"
      ? what.run
      : args.what === "job" || args.what === "download"
        ? what.job
        : args.what === "export" || args.what === "media"
          ? what.export
          : null;
  if (!make) return failed(`Nothing to wait on · ${args.what} is not on this screen`);
  const probe = make(args.id);
  const label = args.what === "run" ? "run" : args.what;
  let shown = 0;
  const run = args.what === "run";
  let pct: number | undefined;
  // plan 80: a run goes on in the background (past bg, background asked, Stop or a message): its end comes back
  const away = (text: string): Outcome => ({
    status: "still_running",
    text,
    result: {
      run_id: args.id,
      background: true,
      ...(pct !== undefined && { progress: pct / 100 }),
      ...(signal?.reason === "stop" && { stopped: true }), // its watch never continues by itself
    },
  });
  const dropped = (): Outcome =>
    !run
      ? { status: "still_running", text: "Stopped · it runs on" }
      : away(signal?.reason === "stop" ? "Stopped" : IN_BACKGROUND);
  if (run && args.background) return away(IN_BACKGROUND);
  for (;;) {
    if (signal?.aborted) return dropped();
    if (document.hidden) {
      progress("Waiting for the tab · it is hidden");
      await visible(signal);
      if (signal?.aborted) return dropped();
    }
    const p = await probe().catch((e: unknown) => ({ end: "failed" as const, text: message(e) }));
    if ("end" in p) {
      const result = "result" in p ? p.result : undefined;
      return p.end === "done" ? done(p.text, { result }) : { ...failed(p.text), result };
    }
    pct = p.pct;
    if (run && shown >= bg) return away(IN_BACKGROUND);
    if (shown >= cap)
      return {
        status: "still_running",
        text: "Still running · 10 min passed. Say go on when it is done",
      };
    if (signal?.aborted) return dropped();
    progress(`Waiting for ${label} · ${p.text} · ${clock(shown / 1000)}`);
    await nap(POLL_MS, signal);
    shown += POLL_MS;
  }
}

/** navigate (§22.4): to a route of the table with its params; done once the URL is the new screen's and it had a
 * moment to register, else "screen did not load" after about 10 s. */
export async function navigateTo(
  reg: Registry,
  args: { to: string; id?: string; row?: number; query?: Record<string, string> },
  push: (url: string) => void,
): Promise<Outcome> {
  const r = routeUrl(args, reg.roles);
  if ("error" in r) return failed(`Can't go there · ${r.error}`);
  push(r.url);
  // the asked params are in the URL (Create then puts its open session there too)
  const want = [...new URLSearchParams(r.url.split("?")[1] ?? "")];
  const there = await until(() => {
    const q = new URLSearchParams(location.search);
    return (
      reg.path === r.path && location.pathname === r.path && want.every(([k, v]) => q.get(k) === v)
    );
  }, 10_000);
  if (!there) return failed("Did not open · the screen did not load");
  await sleep(150); // the new screen's effects register its actions
  const c = reg.current()?.spec;
  return done(`Opened ${c?.sees[0] ?? screenLabel(r.path)}`, { result: { route: r.url } });
}
