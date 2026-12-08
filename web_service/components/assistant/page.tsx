"use client";
// Hub › Assistant (plan 32, plan 33; docs/mock/Assistant.dc.html frames 19, 20 and 23): everything about the
// Assistant in one place, admins only: the on/off switch for everyone, Model (who answers, set up in one form),
// Tools and Skills (the plugins' on/off switches: their only home), Auto mode (the caps), Context (the chat window and
// the prompt cache), and their own Memory. Behind it are the admin routes as they are (providers, provider-keys, /admin/assistant, the plugins and their
// switches, Add as provider); keys are checked by KeyArea, never kept in React state.
// One editor at a time (alpha.9 row 18): Model, Auto mode and Context show their values with Change or Edit, which
// opens that card's editor as a dialog (owner, 2026-12-08: "make setting righ pannel ... as dialogs, the ui shifts a
// lot other wise"); Cancel, Save, × or Esc closes it, dropping what was not saved (as Cancel always has). Tools
// and Skills stay instant switches. Model also holds the caller's own two
// switches (API 1.119), offered only while the Assistant runs on their own Your Claude subscription.
import { sleep } from "@/lib/format";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Puzzle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { openMenu, type Item } from "@/components/context-menu";
import { ErrorNote, Info, LinkChip, Modal, PageHeader } from "@/components/kit";
import { StateChip, Switch, settingsHref } from "@/components/hub";
import { KeyArea, ReadFailed } from "@/components/admin/providers";
import { useAssistantApi, useUser } from "@/components/shell";
import { api, message, ok, type S } from "@/lib/api";
import { ASSISTANT_CHANGED } from "@/lib/assistant";
import { statusOf, unusable } from "@/lib/plugins";
import {
  MAX_MODELS,
  blankForm,
  formOf,
  pickable,
  presetForm,
  putOf,
  searchable,
  titleOf,
  type Preset,
  type ProviderForm,
} from "@/lib/providers";

type Settings = S<"AssistantSettings">;
type Put = S<"AssistantSettingsPut">;
type Limits = S<"AssistantLimits">;
type Provider = S<"Provider">;
type Plugin = S<"Plugin">;
type Cache = S<"AssistantCacheStats">;
type MemoryItem = S<"AssistantMemoryItem">;
type Editor = "model" | "auto" | "context";

const WINDOW = 60000; // only before settings load: studio answers the model's own window until set (API 1.127)
const BRIDGE = "claude-code-bridge";

/** The built-in plugins' lines, as short as the board's; anything else shows its own description. */
const SHORT: Record<string, string> = {
  "web-search": "Free · asks first",
  "media-tools": "Crop, resize, trim, join, frames",
  "cinematic-filmmaker": "Live-action film, script to MP4",
  animator: "Cartoon film, script to MP4",
  "code-shots": "Titles, credits, maps, moving text",
  "magic-director": "Always on for Magic",
  [BRIDGE]: "Your own Claude plan, through Claude Code on this Mac",
};

/** Each card's letter tile (board frame 20). */
const TILE: Record<string, string> = {
  [BRIDGE]: "linear-gradient(155deg,#ffb98a,#c8553d)",
  deepseek: "linear-gradient(155deg,#7aa8ff,#2f4fd0)",
  anthropic: "linear-gradient(155deg,#e9c9a0,#8a6440)",
  openai: "linear-gradient(155deg,#9fe3c8,#1f8a66)",
  local: "linear-gradient(155deg,#c9ced9,#5b6478)",
};
const REMOTE_PRESETS = ["deepseek", "anthropic", "openai"];
const LOCAL_PRESETS = ["ollama", "lmstudio"];

const tileOf = (id: string) => TILE[id] ?? TILE.local;
const Tile = ({ id, title }: { id: string; title: string }) => (
  <i className="lg" style={{ background: tileOf(id) }}>
    {id === BRIDGE ? "C" : title[0]?.toUpperCase()}
  </i>
);

const changed = () => window.dispatchEvent(new Event(ASSISTANT_CHANGED)); // the drawer follows at once

/** "12 chats · 9 likes · 2 projects", or "empty". */
export function countLine(items: MemoryItem[]) {
  const n = (k: MemoryItem["kind"]) => items.filter((x) => x.kind === k).length;
  return items.length
    ? `${n("summary")} chats · ${n("preference")} likes · ${n("project")} projects`
    : "empty";
}

/** A provider's model and its thinking, as Model providers set it: "deepseek-chat · thinking off". */
function modelLine(p: Provider, model: string) {
  const info = p.thinking_levels?.[model];
  if (info?.always) return `${model} · always thinks`;
  return `${model} · thinking ${p.thinking?.[model] ?? info?.default ?? "off"}`;
}

/** What the Assistant sends (H1): messages, the screen summary and tool results; never images. */
const sendsLine = (title: string) => `Sends to ${title} · no images`;

// the caps (API 1.68: an older studio leaves the Auto ones out)
const AUTO: [keyof Limits, string][] = [
  ["auto_takes_per_hour", "Takes"],
  ["auto_gpu_minutes_per_hour", "GPU min"],
];
const PER_USER: [keyof Limits, string][] = [
  ["model_calls_per_day", "Calls a day"],
  ["tokens_per_day", "Tokens a day"],
  ["look_at_per_hour", "Look at an hour"],
  ["messages_per_minute", "Messages a minute"],
];
const CAPS = [...AUTO, ...PER_USER];
const AUTO_CAPS: Partial<Record<keyof Limits, number>> = {
  auto_takes_per_hour: 40,
  auto_gpu_minutes_per_hour: 120,
};
const capOf = (l: Limits, k: keyof Limits) => l[k] ?? AUTO_CAPS[k];
const capsText = (l: Limits) =>
  Object.fromEntries(CAPS.map(([k]) => [k, String(capOf(l, k) ?? "")])) as Record<
    keyof Limits,
    string
  >;

/** Hub › Assistant (plan 33; frames 19, 20 and 23), admins only: the page. `setup`: open the setup form (the drawer's
 * Set up). */
export function AssistantScreen({ setup }: { setup: boolean }) {
  const me = useUser();
  if (!me) return <div className="apage flex-1" aria-busy />;
  return <AdminPage setup={setup} />;
}

function Row({
  title,
  sub,
  on,
  readOnly,
  onToggle,
  onMenu,
  children,
}: {
  title: string;
  sub?: string;
  on: boolean;
  readOnly?: boolean;
  onToggle?: () => void;
  /** its right-click menu (the shared menu, H4) */
  onMenu?: (e: React.MouseEvent) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="trow" onContextMenu={onMenu}>
      <div>
        <b>{title}</b>
        {sub && <small>{sub}</small>}
        {children}
      </div>
      <Switch on={on} label={`${title} on`} disabled={readOnly} onClick={onToggle} />
    </div>
  );
}

// ------------------------------------------------------------------ the admin's page (frames 19 and 20)

function AdminPage({ setup }: { setup: boolean }) {
  const a = useAssistantApi();
  const router = useRouter();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [list, setList] = useState<S<"ProviderList"> | null>(null);
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [cache, setCache] = useState<Cache | null>(null);
  const [error, setError] = useState("");
  // the one editor open (setup: the drawer's Set up opens Model's)
  const [editing, setEditing] = useState<Editor | null>(setup ? "model" : null);
  const loadPlugins = useCallback(
    () =>
      ok(api.GET("/v1/studio/admin/plugins"))
        .then((l) => {
          setPlugins(l.plugins);
          return l.plugins;
        })
        .catch((e) => {
          setError(message(e));
          return null;
        }),
    [],
  );
  const load = useCallback(() => {
    Promise.all([
      ok(api.GET("/v1/studio/admin/assistant")),
      ok(api.GET("/v1/studio/admin/providers")),
    ])
      .then(([s, l]) => {
        setSettings(s);
        setList(l);
        setError("");
      })
      .catch((e) => setError(message(e)));
    // after the rest: the plugins list health-checks each plugin (up to 2 s each)
    void loadPlugins();
    ok(api.GET("/v1/studio/admin/provider-presets"))
      .then((l) => setPresets(l.presets))
      .catch(() => setPresets([]));
    ok(api.GET("/v1/studio/admin/assistant/cache"))
      .then(setCache)
      .catch(() => setCache(null));
  }, [loadPlugins]);
  useEffect(() => {
    load();
  }, [load]);
  // the drawer's Turn on: the switch follows
  useEffect(() => {
    const again = () =>
      void ok(api.GET("/v1/studio/admin/assistant"))
        .then(setSettings)
        .catch(() => undefined);
    window.addEventListener(ASSISTANT_CHANGED, again);
    return () => window.removeEventListener(ASSISTANT_CHANGED, again);
  }, []);
  // the drawer's Set up while this page is open: the form opens
  const [asked, setAsked] = useState(setup);
  const [dismissed, setDismissed] = useState(false);
  if (asked !== setup) {
    setAsked(setup);
    if (setup) setEditing("model");
  }

  if (!settings || !list)
    return (
      <div className="apage flex min-w-0 flex-1 flex-col gap-4" aria-busy>
        <PageHeader title="Assistant" />
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
      </div>
    );
  const remoteOn = settings.remote_enabled;
  const providers = list.providers;
  // a plugin-made provider (Your Claude subscription) counts only while its plugin is on, as the server reads it
  const live = pickable(providers, remoteOn).find(
    (p) =>
      p.name === settings.provider &&
      (!p.plugin || !plugins || plugins.some((g) => g.name === p.plugin && g.enabled)),
  );
  const model = live && (settings.model ?? live.default_model);
  const setUp = !!live && live.models.includes(model!);
  const on = setUp && settings.enabled;

  /** PUT /admin/assistant with the saved settings and `over`. */
  async function put(over: Partial<Put>) {
    // web search only while remote is on: the server refuses (409) a saved one after REMOTE_MODELS went off
    const web = settings!.web_search && remoteOn;
    const s = await ok(
      api.PUT("/v1/studio/admin/assistant", {
        body: {
          enabled: settings!.enabled,
          provider: settings!.provider,
          model: settings!.model,
          web_search: web,
          search_provider: web ? settings!.search_provider : null,
          ...over,
        },
      }),
    );
    setSettings(s);
    changed();
    return s;
  }
  const tryPut = (over: Partial<Put>) =>
    put(over).then(
      () => setError(""),
      (e) => setError(message(e)),
    );
  async function togglePlugin(p: Plugin) {
    try {
      const x = await ok(
        api.PUT("/v1/studio/admin/plugins/{plugin}", {
          params: { path: { plugin: p.name } },
          body: { enabled: !p.enabled },
        }),
      );
      setPlugins((l) => l && l.map((y) => (y.name === x.name ? x : y)));
      setError("");
      changed();
    } catch (e) {
      setError(message(e));
    }
  }
  /** A tool's or skill's row menu (H4): Turn off or on, Open in Plugins. */
  const pluginMenu = (p: Plugin) => ({
    title: p.title,
    items: [
      p.name !== "magic-director" && {
        id: "assistant.plugin.toggle",
        label: p.enabled ? "Turn off" : "Turn on",
        onPick: () => void togglePlugin(p),
      },
      {
        id: "assistant.plugin.open",
        label: "Open in Plugins",
        onPick: () => router.push(settingsHref("plugins")),
      },
    ] as Item[],
  });
  const tools = (plugins ?? []).filter((p) => p.kind === "assistant-tools" && !unusable(p));
  const skills = (plugins ?? []).filter((p) => p.kind === "skill" && !unusable(p));
  const close = () => {
    setEditing(null);
    setDismissed(true);
  };
  // not set up: the Model dialog opens by itself until closed (H5 "panel opens")
  const panel = editing ?? (setUp || dismissed ? null : "model");
  const setupForm = (
    <SetupForm
      settings={settings}
      providers={providers}
      presets={presets}
      plugins={plugins}
      reloadPlugins={loadPlugins}
      onCancel={setUp ? close : undefined}
      onSaved={(s) => {
        setSettings(s);
        close();
        load();
        changed();
        router.replace(settingsHref("assistant"));
        a?.setOpen(true); // done: the drawer opens
      }}
    />
  );
  const edit = (name: string, e: Editor) => (
    <button
      type="button"
      className="chip h-chip-sm"
      aria-label={e === "model" ? undefined : `Edit ${name}`}
      aria-expanded={panel === e}
      onClick={() => setEditing(e)}
    >
      {e === "model" ? (setUp ? "Change" : "Set up") : "Edit"}
    </button>
  );

  return (
    <>
      <div className="apage @container flex min-w-0 flex-col gap-4 pb-16">
        <PageHeader
          title="Assistant"
          context={<StateChip chip={on ? "On" : setUp ? "Off" : "Not set up"} />}
        >
          <Switch
            on={on}
            label="Assistant on"
            disabled={!setUp}
            onClick={() => void tryPut({ enabled: !on })}
          />
        </PageHeader>
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        <div className="pgg">
          <div className="pgc">
            <section
              aria-label="Model"
              className="panel sec"
              onContextMenu={(e) =>
                openMenu(e, {
                  title: "Model",
                  items: [
                    {
                      id: "assistant.model.change",
                      label: setUp ? "Change…" : "Set up…",
                      onPick: () => setEditing("model"),
                    },
                    {
                      id: "assistant.model.providers",
                      label: "Open in Providers",
                      onPick: () => router.push(settingsHref("providers")),
                    },
                  ],
                })
              }
            >
              <div className="pgh">
                <h2>Model</h2>
                {edit("Model", "model")}
              </div>
              {live ? (
                <>
                  <div className="who">
                    <Tile id={live.preset ?? live.plugin ?? live.name} title={titleOf(live)} />
                    <div>
                      <b>{titleOf(live)}</b>
                      <small>{modelLine(live, model!)}</small>
                    </div>
                    <span className={`tag ${live.kind === "remote" ? "tag-accent" : ""}`}>
                      {live.kind === "remote" ? "remote" : "on this network"}
                    </span>
                  </div>
                  <div className="sr">
                    <span>Thinking</span>
                    <LinkChip href={settingsHref("providers")}>Set in Providers</LinkChip>
                  </div>
                  <span className={live.kind === "remote" ? "warn" : "line"}>
                    {sendsLine(titleOf(live))}
                  </span>
                </>
              ) : (
                <span className="line">—</span>
              )}
            </section>
            <section aria-label="Tools" className="panel sec">
              <div className="pgh">
                <h2>Tools</h2>
                <LinkChip href={settingsHref("plugins")} icon={Puzzle}>
                  Plugins
                </LinkChip>
              </div>
              {plugins && !tools.length && <span className="line">None in Plugins</span>}
              {tools.map((p) => (
                <Row
                  key={p.name}
                  title={p.title}
                  sub={SHORT[p.name] ?? p.description}
                  on={p.enabled}
                  onToggle={() => void togglePlugin(p)}
                  onMenu={(e) => openMenu(e, pluginMenu(p))}
                >
                  {p.name === "web-search" && (
                    <SearchWith settings={settings} providers={providers} put={tryPut} />
                  )}
                </Row>
              ))}
            </section>
            <section aria-label="Skills" className="panel sec">
              <div className="pgh">
                <h2>Skills</h2>
                <LinkChip href={settingsHref("plugins")} icon={Puzzle}>
                  Plugins
                </LinkChip>
              </div>
              {plugins && !skills.length && <span className="line">None in Plugins</span>}
              {skills.map((p) => (
                <Row
                  key={p.name}
                  title={p.title}
                  sub={SHORT[p.name] ?? p.when ?? p.description}
                  on={p.enabled}
                  readOnly={p.name === "magic-director"} // API 1.96: built in, always on for Magic
                  onToggle={() => void togglePlugin(p)}
                  onMenu={(e) => openMenu(e, pluginMenu(p))}
                />
              ))}
            </section>
          </div>
          <div className="pgc">
            <section aria-label="Auto mode" className="panel sec">
              <div className="pgh">
                <h2>Auto mode</h2>
                {edit("Auto mode", "auto")}
              </div>
              <AutoLines l={settings.limits} />
            </section>
            <section aria-label="Context" className="panel sec">
              <div className="pgh">
                <h2>Context</h2>
                {edit("Context", "context")}
              </div>
              <div className="sr">
                <span>Chat window</span>
                <span className="mono line">
                  {short(settings.window_tokens ?? WINDOW)} · {model ?? "—"}
                </span>
              </div>
              {cache && <CacheTable cache={cache} providers={providers} />}
            </section>
          </div>
        </div>
      </div>
      <Modal
        open={!!panel}
        onClose={close}
        title={panel ? PANEL_NAME[panel] : ""}
        heading={panel && HEADING[panel]}
        width="w-[min(94vw,560px)]"
      >
        <div
          className="ed apage flex flex-col gap-3.5"
          onKeyDown={(e) =>
            // not an Escape from a dialog inside this one (KeyArea's "Remove … key?")
            e.key === "Escape" &&
            (e.target as Element).closest("dialog") === e.currentTarget.closest("dialog") &&
            close()
          }
        >
          {panel === "model" ? (
            setupForm
          ) : panel === "auto" ? (
            <AutoEditor
              key={`a${settings.updated_at}`}
              settings={settings}
              put={put}
              onClose={close}
            />
          ) : (
            <ContextEditor
              key={`c${settings.updated_at}`}
              settings={settings}
              model={model ?? "—"}
              put={put}
              onClose={close}
            />
          )}
        </div>
      </Modal>
    </>
  );
}

/** Each editor dialog's visible title (PANEL_NAME is its accessible name). */
const HEADING: Record<Editor, string> = { model: "Model", auto: "Auto mode", context: "Context" };
const PANEL_NAME: Record<Editor, string> = {
  model: "Model setup",
  auto: "Auto mode editor",
  context: "Context editor",
};

/** 1000000 → "1M", 60000000 → "60M", 128000 → "128k". */
const short = (n: number) =>
  n >= 1e6 && n % 1e5 === 0
    ? `${n / 1e6}M`
    : n >= 1000 && n % 100 === 0
      ? `${n / 1000}k`
      : String(n);

/** Auto mode's caps in two lines (H1): per hour, per user. */
function AutoLines({ l }: { l: Limits }) {
  return (
    <>
      <div className="sr">
        <span>Per hour</span>
        <span className="mono line">
          {capOf(l, "auto_takes_per_hour")} takes · {capOf(l, "auto_gpu_minutes_per_hour")} GPU min
        </span>
      </div>
      <div className="sr">
        <span>Per user</span>
        <span className="mono line">
          {capOf(l, "model_calls_per_day")} calls · {short(capOf(l, "tokens_per_day") ?? 0)} tokens
          / day
        </span>
      </div>
    </>
  );
}

/** Web search's "Search with": the plugin's free search, or a search provider of Model providers (remote on). */
function SearchWith({
  settings,
  providers,
  put,
}: {
  settings: Settings;
  providers: Provider[];
  put: (over: Partial<Put>) => Promise<void>;
}) {
  const search = searchable(providers, settings.remote_enabled);
  if (!search.length) return null;
  return (
    <div className="fl mt-2">
      <label htmlFor="t-search">Search with</label>
      <select
        id="t-search"
        className="in"
        value={settings.web_search ? (settings.search_provider ?? "") : ""}
        onChange={(e) =>
          void put({ web_search: !!e.target.value, search_provider: e.target.value || null })
        }
      >
        <option value="">DuckDuckGo, then Bing, Google or Yahoo</option>
        {search.map((p) => (
          <option key={p.name} value={p.name}>
            {titleOf(p)} (key in Providers)
          </option>
        ))}
      </select>
    </div>
  );
}

/** Saves a section: the error under it; `done` (closing the editor) only once saved. */
function useSave(put: (over: Partial<Put>) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async (over: Partial<Put>, done: () => void) => {
    setBusy(true);
    setError("");
    try {
      await put(over);
      done();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

/** Cancel and Save at an editor's foot. */
function SaveRow({ fine, busy, onCancel }: { fine?: string; busy: boolean; onCancel: () => void }) {
  return (
    <div className="sv">
      {fine ? <p className="fine flex-auto">{fine}</p> : <span className="flex-auto" />}
      <button type="button" className="ghost h-key" onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" className="key h-key px-[18px]" disabled={busy}>
        Save
      </button>
    </div>
  );
}

/** An editor dialog's form (H4): the fields, Cancel and Save; focus moves into it, Esc closes it. */
function EditorForm({
  name,
  onClose,
  onSubmit,
  children,
}: {
  name: string;
  onClose: () => void;
  onSubmit: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // after the dialog's showModal (its effect runs after this one)
    queueMicrotask(() => ref.current?.querySelector<HTMLElement>("input, select")?.focus());
  }, []);
  return (
    <form
      ref={ref}
      aria-label={name}
      className="flex flex-col gap-3.5"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

const AUTO_FINE = "Auto still asks for deletes, overwrites and anything sent off the machine.";

/** Auto mode's editor (H4): per hour, per user; it opens on what is saved. */
function AutoEditor({
  settings,
  put,
  onClose,
}: {
  settings: Settings;
  put: (over: Partial<Put>) => Promise<unknown>;
  onClose: () => void;
}) {
  const [caps, setCaps] = useState(() => capsText(settings.limits));
  const { busy, error, save } = useSave(put);
  const field = ([k, label]: [keyof Limits, string]) => (
    <div key={k} className="fl">
      <label htmlFor={`c-${k}`}>{label}</label>
      <input
        id={`c-${k}`}
        className="in"
        type="number"
        min={k.startsWith("auto_") ? 0 : 1}
        required
        value={caps[k]}
        onChange={(e) => setCaps({ ...caps, [k]: e.target.value })}
      />
    </div>
  );
  return (
    <EditorForm
      name="Auto mode"
      onClose={onClose}
      onSubmit={() =>
        void save(
          {
            limits: Object.fromEntries(
              CAPS.map(([k]) => [k, Number(caps[k])]),
            ) as unknown as Limits,
          },
          onClose,
        )
      }
    >
      <span className="sub">Per hour</span>
      <div className="g2">{AUTO.map(field)}</div>
      <span className="sub">Per user</span>
      <div className="g2">{PER_USER.map(field)}</div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <SaveRow fine={AUTO_FINE} busy={busy} onCancel={onClose} />
    </EditorForm>
  );
}

/** Context's editor (H4): the chat window for the model that answers. */
function ContextEditor({
  settings,
  model,
  put,
  onClose,
}: {
  settings: Settings;
  model: string;
  put: (over: Partial<Put>) => Promise<unknown>;
  onClose: () => void;
}) {
  const [win, setWin] = useState(String(settings.window_tokens ?? WINDOW));
  const { busy, error, save } = useSave(put);
  return (
    <EditorForm
      name="Context"
      onClose={onClose}
      onSubmit={() => void save({ window_tokens: Number(win) }, onClose)}
    >
      <div className="fl">
        <label htmlFor="c-win" className="flex items-center">
          Chat window
          <Info>
            Tokens; the model&apos;s real limit. Each model keeps its own. Past 90% the oldest half
            of a chat folds once into a short summary, so plans and decisions stay.
          </Info>
        </label>
        <input
          id="c-win"
          className="in"
          type="number"
          min={8000}
          max={1000000}
          required
          value={win}
          onChange={(e) => setWin(e.target.value)}
        />
        <span className="line">tokens · {model}</span>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <SaveRow busy={busy} onCancel={onClose} />
    </EditorForm>
  );
}

/** The prompt cache hits per model over the last 30 days (a model with no prompt tokens is not listed). */
function CacheTable({ cache, providers }: { cache: Cache; providers: Provider[] }) {
  const rows = cache.models.filter((m) => m.prompt_tokens > 0);
  const cell = "border-b border-s3 px-2.5 py-2 align-middle";
  return (
    <>
      <span className="sub">Cache hits · {cache.days} d</span>
      {rows.length ? (
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-[11px] tracking-[0.04em] text-t2">
              <th scope="col" className={`${cell} font-semibold`}>
                Model
              </th>
              <th scope="col" className={`${cell} font-semibold`}>
                Calls
              </th>
              <th scope="col" className={`${cell} font-semibold`}>
                <span className="flex items-center">
                  Cache hits
                  <Info>
                    The share of prompt tokens the provider read from its cache, as each reply
                    reported. Hits cost less. A model whose replies report none is not listed.
                  </Info>
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => {
              const pr = providers.find((x) => x.name === m.provider);
              const pct = Math.round((m.hit_rate ?? m.hit_tokens / m.prompt_tokens) * 100);
              return (
                <tr key={`${m.provider}/${m.model}`} className="[&:last-child>td]:border-b-0">
                  <td
                    className={`${cell} mono max-w-[150px] truncate text-meta text-t2`}
                    title={`${pr ? titleOf(pr) : m.provider} · ${m.model}`}
                  >
                    {m.model}
                  </td>
                  <td className={`${cell} mono text-[12px] text-t2`}>
                    {m.calls.toLocaleString("en-US")}
                  </td>
                  <td className={cell}>
                    <span className="flex items-center gap-2">
                      <span
                        className="h-1.5 max-w-24 min-w-8 flex-1 overflow-hidden rounded-full bg-s4"
                        role="meter"
                        aria-label={`Cache hits, ${m.model}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct}
                      >
                        <span className="block h-full bg-a1" style={{ width: `${pct}%` }} />
                      </span>
                      <b className="font-semibold">{pct}%</b>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="m-0 text-[13px] text-t2">
          No cache hits reported yet. They show here once the assistant&apos;s replies report them.
        </p>
      )}
    </>
  );
}

type Card =
  | { id: string; kind: "plugin"; title: string; plugin: Plugin }
  | { id: string; kind: "preset"; title: string; preset: Preset; saved?: Provider }
  | { id: "local"; kind: "local"; title: string }
  | { id: string; kind: "saved"; title: string; saved: Provider };

const isRemote = (c: Card) =>
  c.kind === "preset" || (c.kind === "saved" && c.saved.kind === "remote");

function cardsOf(providers: Provider[], presets: Preset[], plugins: Plugin[] | null): Card[] {
  const out: Card[] = [];
  for (const p of plugins ?? [])
    if (p.kind === "model-provider" && !unusable(p))
      out.push({ id: p.name, kind: "plugin", title: p.title, plugin: p });
  for (const id of REMOTE_PRESETS) {
    const preset = presets.find((x) => x.id === id);
    if (preset)
      out.push({
        id,
        kind: "preset",
        title: preset.title,
        preset,
        saved: providers.find((x) => x.name === id),
      });
  }
  out.push({ id: "local", kind: "local", title: "Local server" });
  // an existing remote provider is a pick too (plan 32 36.2)
  for (const p of providers)
    if (p.kind === "remote" && !p.plugin && !REMOTE_PRESETS.includes(p.name))
      out.push({ id: p.name, kind: "saved", title: titleOf(p), saved: p });
  return out;
}

/** The card the saved settings point at. */
function cardOfProvider(cards: Card[], p: Provider | undefined) {
  if (!p) return undefined;
  if (p.plugin) return cards.find((c) => c.id === p.plugin);
  if (p.kind === "server") return cards.find((c) => c.id === "local");
  return cards.find((c) => c.id === p.name);
}

function SetupForm({
  settings,
  providers,
  presets,
  plugins,
  reloadPlugins,
  onCancel,
  onSaved,
}: {
  settings: Settings;
  providers: Provider[];
  presets: Preset[];
  plugins: Plugin[] | null;
  reloadPlugins: () => Promise<Plugin[] | null>;
  onCancel?: () => void;
  onSaved: (s: Settings) => void;
}) {
  const remoteOn = settings.remote_enabled;
  const cards = cardsOf(providers, presets, plugins);
  const usable = (c: Card) => !isRemote(c) || remoteOn;
  const [pick, setPick] = useState<string | null>(null);
  const saved = providers.find((p) => p.name === settings.provider);
  const card =
    cards.find((c) => c.id === pick) ??
    [cardOfProvider(cards, saved)].find((c) => c && usable(c)) ??
    cards.find((c) => c.kind === "preset" && usable(c)) ??
    cards.find((c) => c.kind === "local")!;
  const radios = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // the checked Who pick takes focus after the dialog's showModal (as EditorForm's first field)
    queueMicrotask(() =>
      radios.current?.querySelector<HTMLElement>('[role=radio][tabindex="0"]')?.focus(),
    );
  }, []);

  /** Save's last step: the Assistant on with this provider and model (web search kept while the switch is on). */
  async function saveWith(provider: string, model: string) {
    const web = settings.web_search && remoteOn;
    onSaved(
      await ok(
        api.PUT("/v1/studio/admin/assistant", {
          body: {
            enabled: true,
            provider,
            model,
            web_search: web,
            search_provider: web ? settings.search_provider : null,
          },
        }),
      ),
    );
  }
  const step = { onCancel, saveWith, providers, settings };
  return (
    <section aria-label="Set up the Model" className="sec p-0!">
      <span className="sl">Who</span>
      <div
        ref={radios}
        role="radiogroup"
        aria-label="Who answers"
        className="pks"
        onKeyDown={(e) => {
          // arrow keys move the pick among the usable cards
          const open = cards.filter(usable);
          const i = open.findIndex((c) => c.id === card.id);
          const d =
            e.key === "ArrowRight" || e.key === "ArrowDown"
              ? 1
              : e.key === "ArrowLeft" || e.key === "ArrowUp"
                ? -1
                : 0;
          if (!d || i < 0) return;
          e.preventDefault();
          const next = open[(i + d + open.length) % open.length];
          setPick(next.id);
          radios.current?.querySelector<HTMLElement>(`[data-card="${next.id}"]`)?.focus();
        }}
      >
        {cards.map((c) => {
          const off = !usable(c);
          const st = c.kind === "plugin" ? statusOf(c.plugin) : null;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              data-card={c.id}
              aria-checked={c.id === card.id}
              aria-disabled={off || undefined}
              tabIndex={c.id === card.id ? 0 : -1}
              title={off ? "remote models are off on this deployment" : undefined}
              className="pk"
              onClick={() => !off && setPick(c.id)}
            >
              <Tile
                id={c.kind === "local" ? "local" : c.id}
                title={c.kind === "local" ? "L" : c.title}
              />
              <b className="min-w-0 flex-auto truncate">{c.title}</b>
              {/* HubFull H1–H3: what it is in one word; a plugin's state is under Key */}
              <span className="tg" title={st?.text}>
                {c.kind === "plugin"
                  ? c.plugin.personal
                    ? "Personal"
                    : "plugin"
                  : c.kind === "local"
                    ? "local"
                    : "remote"}
              </span>
            </button>
          );
        })}
      </div>
      {!remoteOn && <span className="line">Remote off on this deployment</span>}
      {card.kind === "plugin" ? (
        <PluginStep key={card.id} plugin={card.plugin} reload={reloadPlugins} {...step} />
      ) : card.kind === "preset" ? (
        <RemoteStep key={card.id} preset={card.preset} saved={card.saved} {...step} />
      ) : card.kind === "saved" ? (
        <SavedStep key={card.id} saved={card.saved} {...step} />
      ) : (
        <LocalStep key="local" presets={presets} {...step} />
      )}
    </section>
  );
}

type Step = {
  onCancel?: () => void;
  saveWith: (provider: string, model: string) => Promise<void>;
  providers: Provider[];
  settings: Settings;
};

/** The model select: the saved model when it is this provider's, else the default (the preset's first). */
function ModelPick({
  id,
  n,
  models,
  def,
  value,
  onChange,
  disabled,
}: {
  id: string;
  n: number;
  models: string[];
  def: string | undefined;
  value: string;
  onChange: (m: string) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <label htmlFor={id} className="sl" data-step={n}>
        Model
      </label>
      <div className="fl">
        <select
          id={id}
          className="in"
          value={value}
          disabled={disabled || !models.length}
          onChange={(e) => onChange(e.target.value)}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
              {m === def ? " (default)" : ""}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

/** ":8420" from a plugin's URL. */
const portOf = (u: string) => {
  try {
    return new URL(u).port;
  } catch {
    return "";
  }
};

/** The model chosen: `model` when listed, else the default when listed, else the first. */
const chosenOf = (models: string[], model: string, def?: string) =>
  models.includes(model) ? model : def && models.includes(def) ? def : (models[0] ?? "");

/** Save, Cancel and the error, at the form's foot. */
function Foot({
  fine,
  error,
  busy,
  disabled,
  onCancel,
  onSave,
}: {
  fine?: string;
  error: string;
  busy: boolean;
  disabled: boolean;
  onCancel?: () => void;
  onSave: () => void;
}) {
  return (
    <>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="sv mt-auto border-t border-s5 pt-3">
        {fine ? <p className="fine flex-auto">{fine}</p> : <span className="flex-auto" />}
        {onCancel && (
          <button type="button" className="ghost h-key" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="key h-key px-[18px] text-[13px]"
          disabled={busy || disabled}
          onClick={onSave}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await f();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** Creates or replaces a provider from the form (enabled), unless it is saved, on and has the model already. */
async function ensureProvider(f: ProviderForm, saved: Provider | undefined, model: string) {
  if (saved?.enabled && saved.models.includes(model)) return;
  const models = f.models.includes(model) ? f.models : [model, ...f.models].slice(0, MAX_MODELS);
  const r = putOf({ ...f, models, enabled: true });
  if ("error" in r) throw new Error(r.error);
  await ok(
    api.PUT("/v1/studio/admin/providers/{name}", {
      params: { path: { name: f.name } },
      body: r.body,
    }),
  );
}

/** A remote preset (DeepSeek, Anthropic, OpenAI): the key, checked with the provider before it is saved (KeyArea), the
 * models fetched by themselves once it is found, then the model. */
function RemoteStep({
  preset,
  saved,
  settings,
  onCancel,
  saveWith,
}: Step & { preset: Preset; saved?: Provider }) {
  const keyName = saved?.key_secret ?? preset.key_secret ?? preset.id;
  const [key, setKey] = useState<S<"ProviderKey"> | null>(null);
  const [keyFailed, setKeyFailed] = useState(false);
  const [recheck, setRecheck] = useState(0);
  const [fetched, setFetched] = useState<{ models?: string[]; error?: string } | null>(null);
  const [again, setAgain] = useState(0);
  const [model, setModel] = useState(settings.provider === preset.id ? (settings.model ?? "") : "");
  const { busy, error, run } = useBusy();
  useEffect(() => {
    let live = true;
    ok(
      api.GET("/v1/studio/admin/provider-keys/{key_secret}", {
        params: { path: { key_secret: keyName } },
      }),
    )
      .then((k) => {
        if (!live) return;
        setKey(k);
        setKeyFailed(false);
      })
      .catch(() => {
        if (!live) return;
        setKey(null);
        setKeyFailed(true);
      });
    return () => {
      live = false;
    };
  }, [keyName, recheck]);
  const found = !!key?.found;
  useEffect(() => {
    if (!found) return;
    let live = true;
    ok(
      api.POST("/v1/studio/admin/provider-presets/{id}/models", {
        params: { path: { id: preset.id } },
        body: { key_secret: keyName },
      }),
    )
      .then(
        (r) =>
          live &&
          setFetched(
            r.ok ? { models: r.models } : { error: r.error ?? r.failure ?? "Fetch failed" },
          ),
      )
      .catch((e) => live && setFetched({ error: message(e) }));
    return () => {
      live = false;
    };
  }, [found, preset.id, keyName, again]);
  const models = fetched?.models ?? saved?.models ?? preset.models;
  const def = preset.models[0];
  const chosen = chosenOf(models, model, saved?.default_model ?? def);
  return (
    <>
      <span className="sl">Key</span>
      {keyFailed && <ReadFailed onRetry={() => setRecheck((n) => n + 1)} />}
      {key && (
        <KeyArea
          status={key}
          source={saved ? { saved } : { preset }}
          title={preset.title}
          label={`${preset.title} API key`}
          onStatus={setKey}
          onRecheck={() => setRecheck((n) => n + 1)}
        />
      )}
      {fetched?.models && (
        <span className="mono text-[12px] text-a1">✓ {fetched.models.length} models</span>
      )}
      {fetched?.error && (
        <div role="alert" className="flex items-center gap-2 text-[12px] text-bad">
          <span className="flex-auto" title={fetched.error}>
            Couldn&apos;t load models
          </span>
          <button
            type="button"
            className="chip h-[26px] text-[12px] text-t1"
            onClick={() => setAgain((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      )}
      <ModelPick id="f-model" n={3} models={models} def={def} value={chosen} onChange={setModel} />
      <span className="warn">{sendsLine(preset.title)}</span>
      <Foot
        error={error}
        busy={busy}
        disabled={!found || !chosen}
        onCancel={onCancel}
        onSave={() =>
          void run(async () => {
            const base = saved
              ? formOf(saved)
              : { ...presetForm(preset, blankForm("remote")), default_model: chosen };
            await ensureProvider({ ...base, key_secret: keyName }, saved, chosen);
            await saveWith(preset.id, chosen);
          })
        }
      />
    </>
  );
}

/** An existing remote provider of Model providers: only its model. */
function SavedStep({ saved, settings, onCancel, saveWith }: Step & { saved: Provider }) {
  const [model, setModel] = useState(
    settings.provider === saved.name ? (settings.model ?? "") : "",
  );
  const { busy, error, run } = useBusy();
  const chosen = chosenOf(saved.models, model, saved.default_model);
  return (
    <>
      <span className="line">
        Found in{" "}
        <Link href={settingsHref("providers")} className="lk">
          Providers
        </Link>
      </span>
      <ModelPick
        id="f-saved"
        n={2}
        models={saved.models}
        def={saved.default_model}
        value={chosen}
        onChange={setModel}
      />
      <span className="warn">{sendsLine(titleOf(saved))}</span>
      <Foot
        error={error}
        busy={busy}
        disabled={!chosen}
        onCancel={onCancel}
        onSave={() =>
          void run(async () => {
            await ensureProvider(formOf(saved), saved, chosen);
            await saveWith(saved.name, chosen);
          })
        }
      />
    </>
  );
}

/** A model-provider plugin (Your Claude subscription): no API key, its state and disclaimer; Save turns the plugin on,
 * waits for it to run, adds it as the caller's own provider once (Add as provider; its token from its host, API 1.73) and
 * saves the Assistant with it. */
function PluginStep({
  plugin: p,
  reload,
  settings,
  providers,
  onCancel,
  saveWith,
}: Step & { plugin: Plugin; reload: () => Promise<Plugin[] | null> }) {
  const st = statusOf(p);
  const running = p.status === "running";
  const mine = providers.find((x) => x.name === p.provider);
  const models = p.models ?? [];
  const [model, setModel] = useState(
    mine && settings.provider === mine.name ? (settings.model ?? "") : "",
  );
  const chosen = chosenOf(models, model, mine?.default_model);
  // the plugin's token (its key_hint), only in the field itself
  const token = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(false);
  const needsKey = !p.provider && !p.key_from_host; // API 1.73: studio gets its key from its host
  const { busy, error, setError, run } = useBusy();
  const [rest, link] = [p.disclaimer?.text ?? "", p.disclaimer?.link];
  return (
    <>
      <span className="sl">Key</span>
      <span className="sr">
        None needed<span className="text-t2">your Claude login</span>
      </span>
      {p.enabled && (
        <div className="flex items-center gap-2 text-[12px]" role="status">
          <span
            className="dt"
            style={{
              background: running ? "var(--ok)" : st.tone === "red" ? "var(--bad)" : "var(--warn)",
            }}
          />
          <b className="font-semibold">{st.text}</b>
          {running && p.url && <span className="mono text-t2">:{portOf(p.url)}</span>}
          <span className="flex-auto" />
          {!running && (
            <button
              type="button"
              className="chip h-chip-sm"
              onClick={() =>
                void (p.status === "failed"
                  ? // on while on: its runner starts it again at once (API 1.67 retry)
                    api
                      .PUT("/v1/studio/admin/plugins/{plugin}", {
                        params: { path: { plugin: p.name } },
                        body: { enabled: true },
                      })
                      .finally(reload)
                  : reload())
              }
            >
              Try again
            </button>
          )}
        </div>
      )}
      {needsKey && (
        <div className="fl">
          <label htmlFor="f-token" className="flex items-center">
            Bridge token{p.key_hint && <Info>{p.key_hint}. Never your Claude login.</Info>}
          </label>
          <input
            id="f-token"
            ref={token}
            className="in"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the token"
            onChange={(e) => setTyped(e.target.value.trim() !== "")}
          />
        </div>
      )}
      <ModelPick
        id="f-plugin"
        n={2}
        models={models}
        def={models[0]}
        value={chosen}
        onChange={setModel}
        disabled={!running}
      />
      {p.disclaimer && (
        <span className="warn flex items-center gap-1">
          {p.personal ? (
            <>
              Personal use only<Info>{rest}</Info>
            </>
          ) : (
            rest
          )}{" "}
          {link && (
            <LinkChip href={link} external inline>
              Terms
            </LinkChip>
          )}
        </span>
      )}
      <Foot
        error={error}
        busy={busy}
        disabled={(p.enabled && !running) || !chosen || (needsKey && !typed)}
        onCancel={onCancel}
        onSave={() =>
          void run(async () => {
            let cur = p;
            if (!cur.enabled)
              cur = await ok(
                api.PUT("/v1/studio/admin/plugins/{plugin}", {
                  params: { path: { plugin: p.name } },
                  body: { enabled: true },
                }),
              );
            // it starts itself: wait up to about 20 s for it to answer
            for (let i = 0; cur.status !== "running" && i < 10; i++) {
              await sleep(2000);
              cur = (await reload())?.find((x) => x.name === p.name) ?? cur;
            }
            if (cur.status !== "running") {
              await reload();
              return setError(
                `${p.title} is not running yet. Install Claude Code and sign in, then Try again.`,
              );
            }
            const provider =
              cur.provider ??
              (
                await ok(
                  api.POST("/v1/studio/admin/plugins/{plugin}/provider", {
                    params: { path: { plugin: p.name } },
                    body: {
                      key: needsKey ? token.current?.value : undefined,
                      default_model: chosen,
                    },
                  }),
                )
              ).name;
            if (token.current) token.current.value = "";
            await saveWith(provider, chosen);
          })
        }
      />
    </>
  );
}

/** A local server: a saved one (Model providers), else the Ollama or LM Studio preset, its models fetched by
 * themselves; a new one shares the first GPU host's memory. */
function LocalStep({
  presets,
  providers,
  settings,
  onCancel,
  saveWith,
}: Step & { presets: Preset[] }) {
  type Choice = { saved: Provider } | { preset: Preset };
  const choices: Choice[] = [
    ...providers.filter((p) => p.kind === "server" && !p.plugin).map((saved) => ({ saved })),
    ...LOCAL_PRESETS.flatMap((id) => {
      const preset = presets.find((x) => x.id === id);
      return preset && !providers.some((p) => p.name === id) ? [{ preset }] : [];
    }),
  ];
  const nameOf = (c: Choice) => ("saved" in c ? c.saved.name : c.preset.id);
  const [which, setWhich] = useState(
    choices.some((c) => nameOf(c) === settings.provider) ? settings.provider! : "",
  );
  const c = choices.find((x) => nameOf(x) === which) ?? choices[0];
  const [fetched, setFetched] = useState<{ id: string; models?: string[]; error?: string } | null>(
    null,
  );
  const [again, setAgain] = useState(0);
  const [host, setHost] = useState("");
  const [model, setModel] = useState(settings.model ?? "");
  const { busy, error, run } = useBusy();
  const presetId = c && "preset" in c ? c.preset.id : null;
  useEffect(() => {
    if (!presetId) return;
    let live = true;
    ok(
      api.POST("/v1/studio/admin/provider-presets/{id}/models", {
        params: { path: { id: presetId } },
        body: {},
      }),
    )
      .then(
        (r) =>
          live &&
          setFetched(
            r.ok
              ? { id: presetId, models: r.models }
              : { id: presetId, error: r.error ?? r.failure ?? "Fetch failed" },
          ),
      )
      .catch((e) => live && setFetched({ id: presetId, error: message(e) }));
    ok(api.GET("/v1/studio/hosts"))
      .then((h) => live && setHost(h.hosts[0]?.host ?? ""))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [presetId, again]);
  if (!c)
    return (
      <span className="line">
        No local server ·{" "}
        <Link href={settingsHref("providers")} className="lk">
          Add provider ›
        </Link>
      </span>
    );
  const title = "saved" in c ? titleOf(c.saved) : c.preset.title;
  const url = "saved" in c ? c.saved.base_url : c.preset.base_url;
  const got = fetched?.id === presetId ? fetched : null;
  const models = ("saved" in c ? c.saved.models : got?.models) ?? [];
  const def = "saved" in c ? c.saved.default_model : models[0];
  const chosen = chosenOf(models, model, def);
  return (
    <>
      {choices.length > 1 ? (
        <div className="fl max-w-[420px]">
          <label htmlFor="f-server">Server</label>
          <select
            id="f-server"
            className="in"
            value={nameOf(c)}
            onChange={(e) => setWhich(e.target.value)}
          >
            {choices.map((x) => (
              <option key={nameOf(x)} value={nameOf(x)}>
                {"saved" in x ? titleOf(x.saved) : x.preset.title} ·{" "}
                {"saved" in x ? x.saved.base_url : x.preset.base_url}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <span className="sr">
          Server
          <span className="mono text-t2" title={url}>
            {title}
            {"saved" in c && c.saved.host ? ` · ${c.saved.host}` : ""}
          </span>
        </span>
      )}
      <span className="sl">Key</span>
      <span className="sr">
        None needed<span className="text-t2">local</span>
      </span>
      {presetId && !got && <span className="line">Loading models…</span>}
      {got?.error && (
        <div role="alert" className="flex items-center gap-2 text-[12px] text-bad">
          <span className="flex-auto" title={got.error}>
            Couldn&apos;t load models
          </span>
          <button
            type="button"
            className="chip h-[26px] text-[12px] text-t1"
            onClick={() => setAgain((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      )}
      <ModelPick id="f-local" n={2} models={models} def={def} value={chosen} onChange={setModel} />
      <Foot
        error={error}
        busy={busy}
        disabled={!chosen || (!!presetId && !host)}
        onCancel={onCancel}
        onSave={() =>
          void run(async () => {
            const f =
              "saved" in c
                ? formOf(c.saved)
                : {
                    // ponytail: a new local server reserves 8 GB on the first host; Model providers edits it
                    ...presetForm(c.preset, { ...blankForm("server"), host, memory_gb: "8" }),
                    models: [chosen, ...models.filter((m) => m !== chosen)].slice(0, MAX_MODELS),
                    default_model: chosen,
                  };
            await ensureProvider(f, "saved" in c ? c.saved : undefined, chosen);
            await saveWith(nameOf(c), chosen);
          })
        }
      />
    </>
  );
}
