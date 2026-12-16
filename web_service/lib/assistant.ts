// The in-app assistant (plan 18 §22; docs/mock/Assistant.dc.html): what the drawer folds from a chat's events, the
// screen actions' outcomes and cards, navigate's route table (§22.4), the screen summary's size cap, and the words
// its lines use. Everything the model wrote or a tool returned is text: the drawer renders it as text, never HTML.
import { stored } from "@/lib/hydrated";
import actionsJson from "@/gen/actions.json";
import { api, ok, type S } from "@/lib/api";
import { refText, splitOptions } from "@/lib/answer-refs";
import {
  ADMIN_TABS,
  SETTINGS_TABS,
  settingsHref,
  tabLabel,
  type SettingsTab,
} from "@/lib/settings-tabs";

export type Entry = S<"AssistantEntry">;
export type Thread = S<"AssistantThread">;
export type Action = S<"AssistantAction">;
export type Result = S<"AssistantActionResult">;
export type Screen = S<"AssistantScreen">;
export type ThreadView = { thread: Thread; entries: Entry[] };

/** What one screen action did: its line, and how to take it back (a line with Undo). */
export type Outcome = {
  status: Result["status"];
  text: string;
  result?: Record<string, unknown>;
  error?: string;
  /** no redo: Undo only once (an Auto step's undo deletes what it made, API 1.68) */
  undo?: { undo: () => unknown; redo?: () => unknown };
};
/** A card the screen asks before its own button runs (§22.6): Yes is the user's click. */
export type ScreenCard = {
  kind: string;
  title: string;
  rows: [string, string][];
  tags: string[];
  /** the estimate line (machine, place in line, time, memory) */
  est?: string;
  /** the prompt, quoted */
  quote?: string;
  /** the takes it is about (thumb links) */
  thumbs?: string[];
  /** what leaves the machine, or what to do first */
  note?: string;
  go: string;
  fine: string;
  danger?: boolean;
  /** Yes is off, with why (a licence not ticked yet) */
  off?: string;
  /** an Undo-able change (plan 46, owner 2026-11-29): the card offers "Always allow" for this chat; never on a run or
   * a delete */
  always?: boolean;
};
/** `yes(true)`: Auto mode ran it without the card (API 1.68); its line says what it made, not "You clicked". */
export type Asked = { card: ScreenCard; yes: (auto?: boolean) => Promise<Outcome> };
/** A screen action's handler: an outcome now, or a card whose Yes makes it. `auto`: Auto mode lets it run by itself
 * (a dialog saves itself once ready). */
export type Handler = (
  args: Record<string, unknown>,
  ctx: { progress: (text: string) => void; auto?: boolean },
) => Outcome | Asked | Promise<Outcome | Asked>;

/** An Auto step's line (board frame 13): "Auto · " first, never "You clicked". */
export const autoText = (text: string) =>
  text.startsWith("Auto · ") ? text : `Auto · ${text.replace(/^You clicked /, "")}`;

export const asked = (o: Outcome | Asked): o is Asked => "card" in o;
/** The confirm card of a delete: what goes, what stays, the fine print; `go` is its button. */
export const deleteCard = (
  title: string,
  goes: string,
  stays: string,
  fine: string,
  yes: () => Promise<Outcome>,
  go = "DELETE",
): Asked => ({
  card: {
    kind: "delete",
    title,
    rows: [
      ["Goes", goes],
      ["Stays", stays],
    ],
    tags: [],
    go,
    danger: true,
    fine,
  },
  yes,
});

export const done = (text: string, more: Partial<Outcome> = {}): Outcome => ({
  status: "done",
  text,
  ...more,
});
export const failed = (text: string, error = text): Outcome => ({ status: "failed", text, error });

/** A result for the server: the line is at most 300 characters (assistant.schema.json). */
export function toResult(id: string, o: Outcome): Result {
  return {
    id,
    status: o.status,
    line: { text: o.text.slice(0, 300) || o.status, undo: !!o.undo },
    ...(o.result && { result: o.result as Result["result"] }),
    ...(o.error && { error: o.error.slice(0, 500) }),
  };
}

/** A fresh id. */
export const newClientId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(
    /[^A-Za-z0-9]/g,
    "",
  );

const CID_KEY = "hs.assistant.cid";
export const OPEN_KEY = "hs.assistant.open";

/** This tab's drawer id: kept in sessionStorage, so a reload (or a redeploy) stays the same tab and keeps its chat;
 * another tab gets its own. Without storage, a fresh id per load (Continue here moves the chat).
 * ponytail: a duplicated browser tab copies sessionStorage and so shares the id; add a BroadcastChannel check if
 * that ever matters. */
export function tabClientId(): string {
  try {
    const s = globalThis.sessionStorage;
    const had = s?.getItem(CID_KEY);
    if (had && /^[A-Za-z0-9]{8,64}$/.test(had)) return had;
    const id = newClientId();
    s?.setItem(CID_KEY, id);
    return id;
  } catch {
    return newClientId();
  }
}

/** Whether this tab had the drawer open before a reload. */
export function tabOpen(): boolean {
  try {
    return globalThis.sessionStorage?.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberOpen(open: boolean) {
  try {
    globalThis.sessionStorage?.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    /* no storage: the drawer starts closed after a reload */
  }
}

/** Where the drawer floats, as fractions of the window (so it survives a resize), or null when docked; kept per user
 * in this browser (plan 36 §40). */
export type Place = { x: number; y: number } | null;
const placeKey = (uid: string) => `helm-assistant-place:${uid}`;

export function storedPlace(uid: string): Place {
  const p = stored.json<{ x: number; y: number }>(placeKey(uid));
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
}

// no storage: it docks after a reload
export const rememberPlace = (uid: string, p: Place) =>
  stored.set(placeKey(uid), p ? JSON.stringify(p) : null);

/** A chat's events folded: an entry with a known id replaces it (a line going from running to done), a thread
 * event replaces the chat's state. */
export function applyEvent(v: ThreadView, e: S<"AssistantEvent">): ThreadView {
  // the log is replayed from its start when a tab opens the chat: an older snapshot never replaces a newer one (a
  // reload would run old parked turns again)
  if (e.type === "thread" && e.thread)
    return Date.parse(e.thread.updated_at) < Date.parse(v.thread.updated_at)
      ? v
      : { ...v, thread: e.thread };
  if (e.type !== "entry" || !e.entry) return v;
  const en = e.entry;
  const i = v.entries.findIndex((x) => x.id === en.id);
  const entries = i < 0 ? [...v.entries, en] : v.entries.map((x, j) => (j === i ? en : x));
  // a steer read or sent as the next message moves to where that happened (its `at`, API 1.59)
  if (i >= 0 && v.entries[i].at !== en.at)
    entries.sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
  return { ...v, entries };
}

/** The chat runs its actions in another tab: read-only here, with Continue here. */
export const elsewhere = (t: Thread | null | undefined, me: string) =>
  !!t && t.state !== "idle" && !!t.client_id && t.client_id !== me;

/** "1st", "2nd", "3rd", "4th" … */
export function ordinal(n: number) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

/** Where a new run on `host` would be in line (GET /queue): 1 + the caller's queued runs there + everyone else's. */
export function placeInLine(q: S<"Queue"> | null, host: string | null | undefined): number | null {
  if (!q || !host) return null;
  const mine = q.runs.filter((r) => r.status === "queued" && r.host === host).length;
  return 1 + mine + (q.hosts.find((h) => h.host === host)?.others_queued ?? 0);
}

const LOST = "Lost the connection to the studio for a moment; try again";
// raw error text → plain words (item 23, board frame 6): a provider's CallError ("<name>: …", pipelines
// providers.py), Kong's or the browser's lost connection, studio's bare HTTP statuses
const PLAIN: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(load failed|failed to fetch|networkerror[^]*)$/i, () => LOST], // the browser's fetch errors, whole text only
  [/name resolution failed|failure to get a peer|invalid response was received from the upstream/i, () => LOST], // prettier-ignore
  [/^(?:(.+?): )?the provider is busy or down \(HTTP \d+\)$/, (m) => `${m[1] ?? "The provider"} is busy. Try again in a minute.`], // prettier-ignore
  [/^(?:(.+?): |(.+?) )?(timed out|did not answer)$/, (m) => `${m[1] ?? m[2] ?? "It"} took too long to answer. Try again.`], // prettier-ignore
  [/^(?:(.+?): )?(could not connect|cannot resolve [\s\S]*)$/, (m) => `Could not reach ${m[1] ?? "it"}. Try again in a minute.`], // prettier-ignore
  [/^(?:(.+?): )?the key was refused$/, (m) => `${m[1] ?? "The provider"} refused its key. Ask your admin to check it.`], // prettier-ignore
  [/^(?:(.+?): )?HTTP \d+$/, (m) => `${m[1] ?? "The provider"} turned the request down. Try again or rephrase.`], // prettier-ignore
  [/^(?:(.+?): )?the answer is not a (chat completion|search result)/, (m) => `${m[1] ?? "The provider"} sent an answer the assistant can't read. Try again.`], // prettier-ignore
  [
    /^The server had a problem \(\d+\)\. Try again\.$/,
    () => "The studio had a problem. Try again.",
  ],
  [/^Request failed \(\d+\)\.$/, () => "The studio could not do that. Try again."],
];
const ACTION = /^[a-z]+([A-Z][A-Za-z]*)?$/; // an action's name ("switchTo"), not words

function plainWords(t: string): string {
  const i = t.indexOf(" · ");
  if (i > 0) {
    const head = t.slice(0, i);
    const tail = t.slice(i + 3);
    const p = plainWords(tail);
    if (!ACTION.test(head)) return `${head} · ${p}`;
    return p !== tail ? p : `Failed · ${p}`;
  }
  for (const [re, say] of PLAIN) {
    const m = re.exec(t);
    if (m) return say(m);
  }
  return t;
}

/** A failed line's or a provider error's text in plain words, and the raw text (for Details) when it differs. */
export function plainError(text: string): { plain: string; raw?: string } {
  const plain = plainWords(text);
  return plain === text ? { plain } : { plain, raw: text };
}

/** "about 1 min 20 s" from seconds. */
export function about(s: number) {
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return `about ${m ? `${m} min${r ? ` ${r} s` : ""}` : `${r} s`}`;
}

/** The screen of a path: actions.json's screens (one route list each; graph shares Create's). */
type Screens = Record<
  string,
  { routes: string[]; roles?: string[]; actions: Record<string, Spec> }
>;
type Spec = { description: string; effect: string; card?: string; input: Schema };
type Schema = {
  properties?: Record<string, { enum?: unknown[]; type?: string }>;
  required?: string[];
};
export const SCREENS = (actionsJson as unknown as { screens: Screens }).screens;

const routeRe = (r: string) =>
  new RegExp(`^${r.replace(/\{[a-z]+\}/g, "[^/]+").replace(/\//g, "\\/")}$`);
/** Whether `path` (no query) is one of `routes` ("*" = any). */
export const onRoute = (routes: string[], path: string) =>
  routes.some((r) => r === "*" || routeRe(r).test(path));

/** The arguments' check against the action's input: required keys, enums, and no unknown key. */
export function argsError(screen: string, name: string, args: Record<string, unknown>) {
  const input = SCREENS[screen]?.actions[name]?.input;
  if (!input) return null;
  for (const k of input.required ?? []) if (args[k] === undefined) return `${k} is required`;
  for (const [k, v] of Object.entries(args)) {
    const p = input.properties?.[k];
    if (!p) return `${k} is not an argument`;
    if (p.enum && !p.enum.includes(v)) return `${k} must be one of ${p.enum.join(", ")}`;
  }
  return null;
}

/** navigate's targets (§22.4) and the query each one takes, with its allowed values (null: any text). */
const QUERY: Record<string, Record<string, string[] | null>> = {
  "/": { s: null, reuse: null, use: null, w: null },
  "/gallery": { batch: null, group: ["session"] },
  "/timeline": { t: null },
  "/magic": { b: null },
  "/mixer": { m: null },
  "/pipelines": {},
  "/pipelines/{id}": { view: ["studio"] },
  "/pipelines/batches/{id}": {},
  "/pipelines/batches/{id}/review": {},
  "/pipelines/batches/{id}/rows/{row}": { attempt: null },
  "/models": { tab: ["loras"] },
  "/admin": { tab: ["hosts", "keys", "providers"] },
  // plan 63 F: any Settings section by its id (lib/settings-tabs.ts)
  "/settings": { tab: SETTINGS_TABS },
};
const LABEL: [string, string][] = [
  ["/pipelines/batches/{id}/review", "Review"],
  ["/pipelines/batches/{id}/rows/{row}", "Row"],
  ["/pipelines/batches/{id}", "Batch"],
  ["/pipelines/{id}", "Pipeline"],
  ["/pipelines", "Pipelines"],
  ["/gallery", "Gallery"],
  ["/timeline", "Timeline"],
  ["/magic", "Magic"],
  ["/mixer", "Mixer"],
  ["/models", "Models"],
  ["/admin", "Settings"],
  ["/settings", "Settings"],
  ["/", "Create"],
];
/** A screen's name for a line ("Gallery", "Batch"). */
export const screenLabel = (path: string) =>
  LABEL.find(([r]) => routeRe(r).test(path))?.[1] ?? path;

/** navigate's URL, or why it can't go there. */
export function routeUrl(
  a: { to: string; id?: string; row?: number; query?: Record<string, string> },
  roles: string[],
): { url: string; path: string } | { error: string } {
  const allowed = QUERY[a.to];
  if (!allowed) return { error: `${a.to} is not a screen` };
  if (a.to === "/admin" && !roles.includes("admin"))
    return { error: "Settings › Studio is for admins only" };
  const tab = a.query?.tab as SettingsTab | undefined;
  if (a.to === "/settings" && tab && ADMIN_TABS.has(tab) && !roles.includes("admin"))
    return { error: `Settings › ${tabLabel(tab)} is for admins only` };
  if (a.to.includes("{id}") && !a.id) return { error: "id is required" };
  if (a.to.includes("{row}") && !a.row) return { error: "row is required" };
  const path = a.to
    .replace("{id}", encodeURIComponent(a.id ?? ""))
    .replace("{row}", String(a.row ?? ""));
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(a.query ?? {})) {
    if (!(k in allowed)) return { error: `${a.to} takes no ${k}` };
    const vs = allowed[k];
    if (vs && !vs.includes(v)) return { error: `${k} must be ${vs.join(", ")}` };
    q.set(k, v);
  }
  if (q.has("w") && !q.has("use"))
    return { error: "w goes with use (a take); to pick a workflow, go to / and switchTo it" };
  if (q.has("use") && !q.has("w")) return { error: "use and w go together" };
  const qs = q.toString();
  // plan 62 P5: /admin (the tools catalog's name) is Settings; no tab is its Users
  if (a.to === "/admin")
    return { url: `/settings?tab=${q.get("tab") ?? "users"}`, path: "/settings" };
  if (a.to === "/settings") return { url: settingsHref(tab ?? "account"), path: "/settings" };
  return { url: qs ? `${path}?${qs}` : path, path };
}

export type ScreenError = NonNullable<Screen["errors"]>[number];
/** The summary aims at this many characters of JSON (plan 46 §2); studio refuses one over 16 000. */
export const SCREEN_AIM = 6000;
const SCREEN_MAX = 15000;
/** readScreen's page (plan 46 §2). */
export const PAGE = 24000;
const PART = /^[A-Za-z0-9_]{1,64}$/;
const size = (x: unknown) => JSON.stringify(x).length;
/** What a left-out part holds, for `more`: "42 items", "6 fields", "1 200 characters". */
const what = (v: unknown) =>
  Array.isArray(v)
    ? `${v.length} item${v.length === 1 ? "" : "s"}`
    : v && typeof v === "object"
      ? `${Object.keys(v).length} fields`
      : typeof v === "string"
        ? `${v.length} characters of text`
        : "a value";

/** The summary short first, nothing cut silently (API 1.118): past `aim` characters the biggest parts of `fields`
 * are left out whole and named in `more` (readScreen reads one); `screen` and the errors are never left out. Still
 * over studio's cap with every part out, only the errors that fit stay (each line whole). */
export function fitScreen(s: Screen, aim = SCREEN_AIM): Screen {
  if (size(s) <= aim) return s;
  const fields = { ...(s.fields as Record<string, unknown>) };
  const more = [...(s.more ?? [])];
  const parts = Object.keys(fields)
    .filter((k) => k !== "screen" && PART.test(k))
    .sort((a, b) => size(fields[b]) - size(fields[a]));
  for (const k of parts) {
    if (size({ ...s, fields, more }) <= aim || more.length >= 32) break;
    more.push({ part: k, what: what(fields[k]), chars: size(fields[k]) });
    delete fields[k];
  }
  let out: Screen = { ...s, fields: fields as Screen["fields"], ...(more.length && { more }) };
  while (out.errors?.length && size(out) > SCREEN_MAX)
    out = { ...out, errors: out.errors.slice(0, -1) };
  return out;
}

/** readScreen {part, from?}: that part of the whole summary's fields as JSON text, a page of 24 000 characters from
 * `from`, with `next` while there is more. */
export function readPart(fields: Record<string, unknown>, part: string, from = 0): Outcome {
  if (!Object.hasOwn(fields, part))
    return failed(`Read more · no part ${part}: the parts are ${Object.keys(fields).join(", ")}`);
  const text = JSON.stringify(fields[part]);
  // the page as the transcript keeps it (JSON again: every " and \ escaped) stays within PAGE, so the result never
  // reaches pipelines' cut and `next` always arrives
  let end = Math.min(text.length, from + PAGE);
  for (let over = JSON.stringify(text.slice(from, end)).length - PAGE; over > 0;) {
    end -= Math.ceil(over / 2);
    over = JSON.stringify(text.slice(from, end)).length - PAGE;
  }
  const next = end < text.length ? end : undefined;
  return done(`Read more · ${part}`, {
    result: {
      part,
      text: text.slice(from, end),
      chars: text.length,
      ...(next && { next }),
    },
  });
}

/** The line of a card the user was asked, as it waits. */
export const waitingText = (c: ScreenCard) =>
  `Waiting for your OK · ${c.go[0]}${c.go.slice(1).toLowerCase()}`;

/** The newest daily cap notice of the chat, else undefined. */
export const capNoticeId = (entries: Entry[] | undefined) =>
  entries?.findLast(
    (e) => e.kind === "notice" && ["cap_day", "cap_tokens"].includes(e.error?.code ?? ""),
  )?.id;

const LOCKS = ["cap_day", "cap_tokens", "provider_limit"];

/** A limit that turns the composer off (G6): a daily cap, or the provider's own usage limit with its reset time.
 * Its bar's title and sub ("Claude limit reached", "resets 4:30"), the box's placeholder, the notice's id; else
 * null. A cap lifts at once when the cap now (`limits`, the status) is above the one it hit: the admin raised it. */
export function limitOf(
  entries: Entry[],
  limits?: S<"AssistantLimits">,
  now = Date.now(),
): { id: string; title: string; sub: string; until: string } | null {
  const last = [...entries].reverse().find((e) => e.kind === "notice" || e.kind === "user");
  const err = last?.kind === "notice" ? last.error : undefined;
  if (!last || !err || !LOCKS.includes(err.code)) return null;
  if (err.code === "provider_limit" && !err.resets_at) return null; // no time: a notice, the box stays on
  if (err.resets_at && Date.parse(err.resets_at) <= now) return null;
  const cap = err.code === "cap_day" ? limits?.model_calls_per_day : limits?.tokens_per_day;
  if (err.limit !== undefined && cap !== undefined && cap > err.limit) return null;
  const at = err.resets_at ? new Date(err.resets_at) : null;
  const time =
    at &&
    (at.getHours() === 0 && at.getMinutes() === 0
      ? "midnight"
      : at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
  if (err.code === "provider_limit")
    return { id: last.id, title: err.text, sub: `resets ${time}`, until: `Back at ${time}` };
  return {
    id: last.id,
    title: "Daily limit",
    sub: time ? `back at ${time}` : "back later",
    until: time ? `Back at ${time}` : "Back later",
  };
}

/** A model id as the footer's chip says it (G10, S6): "claude-sonnet-4-6" → "Claude Sonnet 4.6", "qwen4-35b-a3b" →
 * "Qwen4 35B A3B"; a date or "latest" at the end is dropped. */
export function modelName(id: string): string {
  const parts = (id.split("/").pop() ?? id)
    .replace(/[-_](\d{8}|latest)$/i, "")
    .split(/[-_\s:]+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    if (/^\d+$/.test(p) && out.length && /^\d+(\.\d+)*$/.test(out.at(-1)!))
      out[out.length - 1] += `.${p}`;
    else out.push(/^[a-z]?\d+[bkm]$/i.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1));
  }
  return out.join(" ") || id;
}

/** A provider's error as its notice says it (G6): "deepseek busy", else the plain words; the raw text for Details. */
export function noticeText(text: string): { plain: string; raw?: string } {
  const busy = /^(?:(.+?): )?the provider is busy or down \(HTTP \d+\)$/.exec(text);
  return busy ? { plain: `${busy[1] ?? "The provider"} busy`, raw: text } : plainError(text);
}

/** The text with each @handle marked (rendered as text: the parts, never HTML). */
export const mentionParts = (text: string) =>
  text.split(/(@[a-z][a-z0-9_-]*)/g).map((t) => ({ t, at: /^@[a-z]/.test(t) }));

/** A web source as its line lists it: "example-forum.org · LTX camera prompts" (text, never a link). */
export function sourceText(s: { title: string; url: string }) {
  let host = "";
  try {
    host = new URL(s.url).hostname.replace(/^www\./, "");
  } catch {
    /* not a URL: the title alone */
  }
  return [host, s.title.trim()].filter(Boolean).join(" · ") || s.url;
}

/** When a memory item was saved, as the Memory list says it: "today", "yesterday", "3 days ago". */
export function ago(iso: string, now = Date.now()) {
  const day = (t: number) =>
    Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / 86_400_000);
  const n = day(now) - day(Date.parse(iso));
  return n <= 0 ? "today" : n === 1 ? "yesterday" : `${n} days ago`;
}

/** A chat's time in the Chats list: the day of its last message, then the time ("today · 14:02", "21 Nov · 09:03"). */
export function chatTime(iso: string, now = Date.now()) {
  const d = new Date(iso);
  const day = ago(iso, now);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const on =
    day === "today" || day === "yesterday"
      ? day
      : `${d.getDate()} ${d.toLocaleString("en-GB", { month: "short" })}`;
  return `${on} · ${hm}`;
}

/** The Memory list's tabs (§22.8): the kinds as the board names them. */
export const MEMORY_TABS = [
  ["preference", "Likes"],
  ["project", "Projects"],
  ["worked", "Worked"],
  ["summary", "Summaries"],
] as const;

/** Sent by the Assistant page (and Turn on) after a save, so the drawer follows without a reload. */
export const ASSISTANT_CHANGED = "hs.assistant.changed";
/** plan 51 phase 4: a screen asks the Assistant in the user's words (Magic's Break down): the drawer opens and sends it. */
export const ASSISTANT_ASK = "hs.assistant.ask";
export const askAssistant = (text: string) =>
  window.dispatchEvent(new CustomEvent(ASSISTANT_ASK, { detail: text }));

/** Turns the Assistant on or off for everyone with its saved settings as they are (Hub's switch, the drawer's Turn on);
 * web search only while remote is on (the server refuses a saved one after REMOTE_MODELS went off). Admin only. */
export async function putAssistantEnabled(enabled: boolean) {
  const s = await ok(api.GET("/v1/studio/admin/assistant"));
  const web = s.web_search && s.remote_enabled;
  const out = await ok(
    api.PUT("/v1/studio/admin/assistant", {
      body: {
        enabled,
        provider: s.provider,
        model: s.model,
        web_search: web,
        search_provider: web ? s.search_provider : null,
      },
    }),
  );
  window.dispatchEvent(new Event(ASSISTANT_CHANGED));
  return out;
}

/** An answer's blocks (alpha.2 item 22, board frame 10a): paragraphs, bullet and numbered lists, a plan checklist
 * ("- [ ]" / "- [x]", item 24) and code blocks. Headings and table rows stay plain lines. Text only: the drawer builds
 * React elements from them, never HTML. */
export type Block =
  | { k: "p"; text: string }
  | { k: "ul" | "ol"; items: string[] }
  | { k: "plan"; items: { done: boolean; text: string }[] }
  | { k: "code"; lang: string; text: string }
  | { k: "take"; id: string };

export function answerBlocks(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let blank = true;
  const add = (k: "ul" | "ol" | "plan", item: string | { done: boolean; text: string }) => {
    const last = out.at(-1);
    if (last?.k === k) (last.items as unknown[]).push(item);
    else out.push({ k, items: [item] } as Block);
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^\s*```\s*([\w-]*)/.exec(l);
    let m: RegExpExecArray | null;
    if (fence) {
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) body.push(lines[i]);
      out.push({ k: "code", lang: fence[1], text: body.join("\n") });
    } else if (!l.trim()) {
      blank = true;
      continue;
    } else if ((m = /^\s*\[\[take:([^\]\s|]{1,128})\]\]\s*$/.exec(l)) && m[1] !== "?") {
      out.push({ k: "take", id: m[1] }); // alone on its line: the take itself (item 10, board frame 12)
      blank = true;
      continue;
    } else if ((m = /^\s*[-*+]\s+\[( |x|X)\]\s+(.*)$/.exec(l)))
      add("plan", { done: m[1] !== " ", text: m[2] });
    else if ((m = /^\s*[-*+•]\s+(.*)$/.exec(l))) add("ul", m[1]);
    else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) add("ol", m[1]);
    else if ((m = /^\s*#{1,6}\s+(.*)$/.exec(l))) {
      out.push({ k: "p", text: m[1].trim() }); // a heading: a line of its own, plain
      blank = true;
      continue;
    } else {
      const last = out.at(-1);
      if (last?.k === "p" && !blank) last.text += `\n${l.trim()}`;
      else out.push({ k: "p", text: l.trim() });
    }
    blank = false;
  }
  return out;
}

/** A piece of an answer's line: bold, italic, inline code, a timecode ("0:12"), an @handle, else text. A link
 * [text](url) is its text only. */
export type Inline = { t: string; k?: "b" | "i" | "code" | "tc" | "at" };
const INLINE =
  /(\[\[(?:take|element|voice|workflow):[^\]\s|]{1,128}\]\]|\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|(?<![\w*])\*[^*\s][^*\n]*?\*(?![\w*])|(?<!\w)_[^_\s][^_\n]*?_(?!\w)|(?<![\d:])\d{1,2}:[0-5]\d(?![\d:]))/;
export function inlineParts(text: string): Inline[] {
  return text.split(INLINE).flatMap((s, j): Inline[] => {
    if (!s) return [];
    if (j % 2 === 0) return mentionParts(s).map((p) => (p.at ? { t: p.t, k: "at" } : { t: p.t }));
    if (s.startsWith("**")) return [{ t: s.slice(2, -2), k: "b" }];
    if (s.startsWith("`")) return [{ t: s.slice(1, -1), k: "code" }];
    if (s.startsWith("[[")) return [{ t: s }]; // a ref, kept whole for its chip (no italics inside an id)
    if (s.startsWith("[")) return [{ t: s.slice(1, s.indexOf("](")) }];
    if (/^\d/.test(s)) return [{ t: s, k: "tc" }];
    return [{ t: s.slice(1, -1), k: "i" }];
  });
}

/** "1:05" → 65 (seconds). */
export const timecode = (t: string) => {
  const [m, s] = t.split(":").map(Number);
  return m * 60 + s;
};

/** An answer as Copy puts it on the clipboard: the text without its markers, refs as their titles, options as a
 * numbered list. */
export const plainAnswer = (answer: string) => {
  const { text, options } = splitOptions(answer);
  const opts = (options ?? []).map((o, i) => `${i + 1}. ${o.title}${o.line ? ` — ${o.line}` : ""}`);
  return refText([text, ...opts].join("\n"))
    .replace(/^\s*```[\w-]*\s*$/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, "$1")
    .trim();
};

/** A folded turn's line (item 25, board frame 10h): "14 steps · 2 takes · 1 memory". */
export function stepSummary(lines: { text: string; memory_id?: string }[]) {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const takes = lines.reduce(
    (s, l) => s + Number(/^(?:Run done ·|Generated) (\d+) takes?\b/.exec(l.text)?.[1] ?? 0),
    0,
  );
  const memories = lines.filter((l) => l.memory_id || /^Remembered\b/.test(l.text)).length;
  return [
    plural(lines.length, "step", "steps"),
    takes && plural(takes, "take", "takes"),
    memories && plural(memories, "memory", "memories"),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Steps as shown: the same done read (no Undo, no check, no takes) right after itself is one line with its count
 * ("Reading the board ×2", owner 2026-12-08); each call keeps its own line in the data. */
export function repeats<
  L extends { text: string; status: string; undo?: boolean; check?: unknown; take_ids?: unknown },
>(lines: L[]) {
  const out: { l: L; n: number }[] = [];
  for (const l of lines) {
    const p = out.at(-1);
    const plain = (x: L) => x.status === "done" && !x.undo && !x.check && !x.take_ids;
    if (p && plain(l) && plain(p.l) && p.l.text === l.text) p.n++;
    else out.push({ l, n: 1 });
  }
  return out;
}

/** What a line's Undo names (board frame 14c): its text up to the first " · ". */
export const undoName = (text: string) => text.replace(/^Auto · /, "").split(" · ")[0];
