"use client";
// Settings › Providers (was Admin › Model providers; docs/mock/Providers.dc.html, Assistant.dc.html frame 25): local
// servers (any OpenAI-compatible endpoint on a loopback or private address, with the memory their GPU host keeps
// reserved) and remote providers (https, only while the deployment's remote switch is on). Plan 62 P5 (S4, H10): one row
// each, Test, Edit…, Enable/Disable, Copy URL, Delete… in its ⋯ and right-click menu; the form adds or replaces one. A
// provider names the key file pipelines_service reads. API 1.51 (plan 25): a Preset fills the form, Fetch lists the
// provider's models (asked by pipelines, from the preset's or the saved URL only) as a tick list, and the key file's
// status line says Found or Missing with Recheck. API 1.52 (plan 27): the key area takes a key (a password field, its
// value in its own state, never in the form, a URL or storage), checked with the provider, then saved to the file and
// never shown again; Replace key and Remove key once Found. The editor is a dialog (alpha.12 row 29; owner, 2026-12-08:
// "in poupup"): a row's click, its Edit… and Add provider open it; the page never shifts.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, MoreHorizontal, Pencil, Power, RefreshCw, Star, Trash2, X, Zap } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { matches, SearchField } from "@/components/search";
import { EmptyState, ErrorNote, Info, Modal, PageHeader } from "@/components/kit";
import { settingsHref } from "@/components/hub";
import { useUser } from "@/components/shell";
import { api, message, ok, type S } from "@/lib/api";
import {
  blankForm,
  compatLine,
  fetchFrom,
  formOf,
  addModel,
  KEY,
  levelOf,
  presetForm,
  putOf,
  testLine,
  tickModel,
  toggled,
  type Level,
  type Preset,
  type ProviderForm,
} from "@/lib/providers";

type Provider = S<"Provider">;
const path = (name: string) => ({ params: { path: { name } } });

export function ProvidersAdmin() {
  const me = useUser();
  const [list, setList] = useState<S<"ProviderList"> | null>(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState<ProviderForm>(blankForm());
  const [editing, setEditing] = useState(false);
  const edit = (f: ProviderForm) => {
    setForm(f);
    setEditing(true);
  };
  const [tests, setTests] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState<Provider | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [used, setUsed] = useState<string | null>(null); // the Assistant's provider (plan 32)
  const load = useCallback(() => {
    ok(api.GET("/v1/studio/admin/assistant"))
      .then((a) => setUsed(a.provider))
      .catch(() => setUsed(null));
    ok(api.GET("/v1/studio/admin/providers"))
      .then((l) => {
        setList(l);
        setError("");
      })
      .catch((e) => setError(message(e)));
    ok(api.GET("/v1/studio/admin/provider-presets"))
      .then((l) => setPresets(l.presets))
      .catch(() => setPresets([])); // the form still works by hand
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const upsert = (p: Provider) =>
    setList(
      (l) =>
        l && {
          ...l,
          providers: l.providers.some((x) => x.name === p.name)
            ? l.providers.map((x) => (x.name === p.name ? p : x))
            : [...l.providers, p],
        },
    );
  async function test(p: Provider) {
    setTests((t) => ({ ...t, [p.name]: "testing…" }));
    try {
      const r = await ok(
        api.POST("/v1/studio/admin/providers/{name}/test", {
          params: { path: { name: p.name }, query: { model: p.default_model } },
        }),
      );
      setTests((t) => ({ ...t, [p.name]: testLine(r) }));
    } catch (e) {
      setTests((t) => ({ ...t, [p.name]: message(e) }));
    }
  }
  async function toggle(p: Provider) {
    try {
      upsert(
        await ok(
          api.PUT("/v1/studio/admin/providers/{name}", { ...path(p.name), body: toggled(p) }),
        ),
      );
    } catch (e) {
      setError(message(e));
    }
  }
  /** A row's menu (HubFull H10), its ⋯ and a right-click: Test, Edit…, Enable or Disable, Copy URL, Delete…; the
   * shared menu (Menus 1.11), so the ⋯ owns it. */
  const menuOf = (p: Provider) => ({
    title: p.title || p.name,
    items: [
      { id: "provider.test", label: "Test", icon: Zap, onPick: () => void test(p) },
      { id: "provider.edit", label: "Edit…", icon: Pencil, onPick: () => edit(formOf(p)) },
      "-" as const,
      {
        id: "provider.toggle",
        label: p.enabled ? "Disable" : "Enable",
        icon: Power,
        onPick: () => void toggle(p),
      },
      {
        id: "provider.copy_url",
        label: "Copy URL",
        icon: Copy,
        onPick: () => void navigator.clipboard?.writeText(p.base_url),
      },
      "-" as const,
      {
        id: "provider.delete",
        label: "Delete…",
        icon: Trash2,
        danger: true,
        onPick: () => setDeleting(p),
      },
    ],
  });
  async function remove(p: Provider) {
    try {
      await ok(api.DELETE("/v1/studio/admin/providers/{name}", path(p.name)));
      setList((l) => l && { ...l, providers: l.providers.filter((x) => x.name !== p.name) });
      setDeleting(null);
    } catch (e) {
      setError(message(e));
      setDeleting(null);
    }
  }

  if (me && !me.roles.includes("admin")) return <p className="m-0 p-6 text-t2">Admins only.</p>;
  return (
    <>
      <div className="apage flex min-w-0 flex-col gap-4">
        <PageHeader title="Providers">
          <button
            type="button"
            className="key h-chip px-4 text-ui"
            onClick={() => edit(blankForm())}
          >
            Add provider
          </button>
          <Info>
            Every AI job picks from here: the Assistant, pipeline steps and session names. A local
            server runs on your own network; a remote provider gets what each job sends, and only
            while the deployment&apos;s remote switch (REMOTE_MODELS) is on.
          </Info>
        </PageHeader>
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        {list?.providers.length === 0 ? (
          <EmptyState
            action={
              <button type="button" className="chip" onClick={() => edit(blankForm())}>
                Add provider
              </button>
            }
          >
            No providers
          </EmptyState>
        ) : (
          <ul aria-label="Providers" aria-busy={!list && !error} className="rows">
            {list?.providers.map((p) => {
              const offRemote = p.kind === "remote" && !list.remote_enabled;
              const t = tests[p.name];
              return (
                <li
                  key={p.name}
                  className="cursor-pointer"
                  onContextMenu={(e) => openMenu(e, menuOf(p))}
                  // a click on the row edits it; its ⋯ and the Assistant tag do their own
                  onClick={(e) => !(e.target as Element).closest("button, a") && edit(formOf(p))}
                >
                  <div className="flex min-w-0 flex-auto flex-col gap-0.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <b className="font-semibold">{p.title || p.name}</b>
                      <span className={`tag ${p.kind === "remote" ? "tag-accent" : ""}`}>
                        {p.kind === "server" ? "local server" : "remote"}
                      </span>
                      {p.name === used && (
                        <Link href={settingsHref("assistant")} className="tag tag-accent">
                          Assistant
                        </Link>
                      )}
                      {!p.enabled && <span className="tag">disabled</span>}
                      {offRemote && (
                        <span className="tag inline-flex items-center text-warn">
                          off
                          <Info>
                            Remote models are off on this deployment (REMOTE_MODELS in deploy/.env).
                            Local servers still work.
                          </Info>
                        </span>
                      )}
                    </span>
                    <span className="mono truncate text-meta text-t2" title={p.base_url}>
                      {p.base_url} · {p.models.length} model{p.models.length === 1 ? "" : "s"}
                      {p.kind === "server"
                        ? ` · ${p.host} · ${p.memory_gb} GB`
                        : ` · key file ${p.key_secret} · ${p.max_in_flight ?? 2} in flight`}
                      {` · ${p.timeout_s} s`}
                    </span>
                  </div>
                  {t && (
                    <span
                      className="mono max-w-[200px] shrink-0 truncate text-meta text-t2"
                      title={t}
                    >
                      {t}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label="Actions for this provider"
                    aria-haspopup="menu"
                    className="mo"
                    onClick={(e) => openMenu(e, menuOf(p))}
                  >
                    <MoreHorizontal size={16} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <ProviderPanel
        open={editing}
        onClose={() => setEditing(false)}
        form={form}
        setForm={setForm}
        remoteOn={list?.remote_enabled ?? false}
        exists={!!list?.providers.some((p) => p.name === form.name)}
        presets={presets}
        saved={list?.providers ?? []}
        onSaved={(p) => {
          upsert(p);
          setEditing(false);
        }}
      />
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.title || deleting?.name || ""}?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              onClick={() => deleting && void remove(deleting)}
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">Pipelines that use it stop.</p>
      </Modal>
    </>
  );
}

/** Fetch's answer for one provider in the form: its models, or the error; the tick note and the filter. */
type Fetched = {
  tag: string;
  models?: string[];
  error?: string;
  tickError?: string;
  filter: string;
};

type FieldsProps = Omit<Parameters<typeof ProviderFields>[0], "onCancel">;

/** Add a model provider (or edit one: same name replaces it), as a dialog (HubFull H8): the provider's title, its on
 * switch and × in the head; the fields; Cancel and Save at the foot. */
function ProviderPanel({
  open,
  onClose,
  ...rest
}: FieldsProps & { open: boolean; onClose: () => void }) {
  const f = rest.form;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Provider"
      heading={
        <span className="block truncate">
          {rest.exists ? f.title.trim() || f.name : "Add provider"}
        </span>
      }
      end={
        <button
          type="button"
          role="switch"
          aria-checked={f.enabled}
          aria-label="Enabled"
          className="dk-tog"
          onClick={() => rest.setForm({ ...f, enabled: !f.enabled })}
        />
      }
      width="w-[min(94vw,560px)]"
    >
      <div
        className="ed apage flex flex-col"
        onKeyDown={(e) =>
          // not an Escape from a dialog inside this one (KeyArea's "Remove … key?")
          e.key === "Escape" &&
          (e.target as Element).closest("dialog") === e.currentTarget.closest("dialog") &&
          onClose()
        }
      >
        <ProviderFields {...rest} onCancel={onClose} />
      </div>
    </Modal>
  );
}

/** The provider dialog's form; mounted while the dialog is open, so each opening starts fresh. */
function ProviderFields({
  form: f,
  setForm,
  remoteOn,
  exists,
  presets,
  saved,
  onSaved,
  onCancel,
}: {
  onCancel: () => void;
  form: ProviderForm;
  setForm: React.Dispatch<React.SetStateAction<ProviderForm>>;
  remoteOn: boolean;
  exists: boolean;
  presets: Preset[];
  saved: Provider[];
  onSaved: (p: Provider) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Fetch's answer belongs to the provider in the form (kind, preset, name): another one shows none
  const tag = `${f.kind}|${f.preset}|${f.name}`;
  const [fx, setFx] = useState<Fetched>({ tag: "", filter: "" });
  const cur: Fetched = fx.tag === tag ? fx : { tag, filter: "" };
  const { models: fetched, error: fetchError, tickError, filter } = cur;
  const [fetching, setFetching] = useState(false);
  const [key, setKey] = useState<S<"ProviderKey"> | null>(null);
  // the key's lookup failed (H8 "Couldn't read key", Retry): the name it failed for
  const [keyFailed, setKeyFailed] = useState("");
  const [recheck, setRecheck] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    // the first field takes focus after the dialog's showModal (its effect runs after this one)
    queueMicrotask(() => formRef.current?.querySelector<HTMLElement>("select, input")?.focus());
  }, []);
  const set = (k: keyof ProviderForm) => (v: string | boolean) => setForm({ ...f, [k]: v });
  const preset = presets.find((p) => p.id === f.preset);
  const from = fetchFrom(f, presets, saved);
  const keyName = f.key_secret.trim();
  const showKey = f.kind === "remote" || keyName !== "";
  // the key line: asked when the Key file field settles (500 ms), on Recheck and after Save; a malformed name: nothing
  useEffect(() => {
    if (!showKey || !KEY.test(keyName)) return;
    let live = true;
    const t = setTimeout(() => {
      ok(
        api.GET("/v1/studio/admin/provider-keys/{key_secret}", {
          params: { path: { key_secret: keyName } },
        }),
      )
        .then((k) => {
          if (!live) return;
          setKey(k);
          setKeyFailed("");
        })
        .catch(() => {
          if (!live) return;
          setKey(null);
          setKeyFailed(keyName);
        });
    }, 500);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [keyName, showKey, recheck]);
  async function fetchModels() {
    if (!from) return;
    setFetching(true);
    setFx({ ...cur, error: "", tickError: "" });
    try {
      const r =
        "preset" in from
          ? await ok(
              api.POST("/v1/studio/admin/provider-presets/{id}/models", {
                params: { path: { id: from.preset.id } },
                body: KEY.test(keyName) ? { key_secret: keyName } : {},
              }),
            )
          : await ok(api.POST("/v1/studio/admin/providers/{name}/test", path(from.saved.name)));
      if (r.ok && r.thinking) {
        const known = r.thinking;
        setForm((g) => ({ ...g, levels: { ...g.levels, ...known } }));
      }
      setFx(
        r.ok
          ? { ...cur, models: r.models, error: "" }
          : {
              ...cur,
              error:
                r.failure === "off"
                  ? "remote models are off on this deployment"
                  : (r.error ?? r.failure ?? "Fetch failed"),
            },
      );
    } catch (err) {
      setFx({ ...cur, error: message(err) });
    } finally {
      setFetching(false);
    }
  }
  // plan 28: Fetch by itself once the provider can be asked: a preset or saved provider whose key is Found (after Save
  // key or Recheck too), a local one on pick, a saved one on opening; Refresh asks again
  const ask = from
    ? "preset" in from
      ? `preset:${from.preset.id}`
      : `saved:${from.saved.name}`
    : "";
  const keyReady = f.kind !== "remote" || (key?.key_secret === keyName && key.found);
  const autoKey = ask && keyReady ? `${ask}|${keyName}` : "";
  const asked = useRef("");
  useEffect(() => {
    if (!autoKey || asked.current === autoKey) return;
    asked.current = autoKey;
    void fetchModels();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per provider and key
  }, [autoKey]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = putOf(f);
    if ("error" in r) return setError(r.error);
    setBusy(true);
    setError("");
    try {
      onSaved(
        await ok(api.PUT("/v1/studio/admin/providers/{name}", { ...path(f.name), body: r.body })),
      );
      setRecheck((n) => n + 1);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  const field = (k: keyof ProviderForm, label: string, placeholder: string, extra = {}) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`p-${k}`} className="label">
        {label}
      </label>
      <input
        id={`p-${k}`}
        className="in"
        autoComplete="off"
        placeholder={placeholder}
        value={String(f[k] ?? "")}
        onChange={(e) => set(k)(e.target.value)}
        {...extra}
      />
    </div>
  );
  const group = (kind: Preset["kind"]) => presets.filter((p) => p.kind === kind);
  const keyArea =
    showKey && keyName !== "" && keyFailed === keyName ? (
      <div className="flex flex-col gap-1.5">
        <span className="label">Key</span>
        <ReadFailed onRetry={() => setRecheck((n) => n + 1)} />
      </div>
    ) : (
      showKey &&
      key?.key_secret === keyName && (
        <div className="flex flex-col gap-1.5">
          <span className="label">Key</span>
          <KeyArea
            key={keyName}
            status={key}
            source={from}
            title={f.title.trim() || f.name.trim() || keyName}
            onStatus={setKey}
            onRecheck={() => setRecheck((n) => n + 1)}
          />
        </div>
      )
    );
  return (
    <form ref={formRef} onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <select
          id="p-preset"
          aria-label="Preset"
          className="in min-w-0 flex-auto"
          value={f.preset}
          onChange={(e) => {
            const p = presets.find((x) => x.id === e.target.value);
            setForm(p ? presetForm(p, f) : { ...f, preset: "", thinking: {}, levels: {} }); // no preset: no rules
          }}
        >
          <option value="">None</option>
          {(["server", "remote"] as const).map(
            (kind) =>
              group(kind).length > 0 && (
                <optgroup
                  key={kind}
                  label={kind === "server" ? "Local" : remoteOn ? "Remote" : "Remote · off"}
                >
                  {group(kind).map((p) => (
                    <option key={p.id} value={p.id} disabled={kind === "remote" && !remoteOn}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              ),
          )}
        </select>
        {preset && (
          <>
            {preset.note && <Info>{preset.note}</Info>}
            <a
              href={preset.docs}
              target="_blank"
              rel="noreferrer"
              className="lk text-[12px] whitespace-nowrap"
            >
              Docs
            </a>
          </>
        )}
      </div>
      <div role="group" aria-label="Kind" className="seg self-start">
        {(["server", "remote"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={f.kind === k}
            disabled={k === "remote" && !remoteOn && f.kind !== "remote"}
            onClick={() => setForm({ ...f, kind: k })}
          >
            {k === "server" ? "Local server" : "Remote"}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {field("name", "Name", "ollama", { maxLength: 32, readOnly: exists })}
        {field("title", "Title", "Ollama on the Mac", { maxLength: 60 })}
      </div>
      {field(
        "base_url",
        "Base URL",
        f.kind === "server" ? "http://host.docker.internal:11434/v1" : "https://api.example.com/v1",
        { maxLength: 300 },
      )}
      {keyArea}
      <ModelsArea
        form={f}
        setForm={setForm}
        preset={preset}
        fetched={fetched}
        fetchError={fetchError}
        note={tickError}
        setNote={(n) => setFx({ ...cur, tickError: n })}
        filter={filter}
        setFilter={(v) => setFx({ ...cur, filter: v })}
        fetching={fetching}
        canFetch={!!from}
        noKey={f.kind === "remote" && key?.key_secret === keyName && !key.found}
        onFetch={() => void fetchModels()}
      />
      {!from && f.base_url.trim() && (
        <span className="text-[12px] text-t2">Save first to refresh</span>
      )}
      {compatLine(f.compat) && <span className="text-[12px] text-t2">{compatLine(f.compat)}</span>}
      {f.kind === "server" ? (
        <div className="grid grid-cols-4 gap-2">
          {field("host", "GPU host", "mac", { maxLength: 32 })}
          {field("memory_gb", "Memory, GB", "6.5", { inputMode: "decimal" })}
          {field("timeout_s", "Timeout, s", "120", { inputMode: "numeric" })}
          {field("key_secret", "Key file", "none", { maxLength: 64 })}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {field("key_secret", "Key file", "provider-name", { maxLength: 64 })}
          {field("max_in_flight", "In flight", "2", { inputMode: "numeric" })}
          {field("timeout_s", "Timeout, s", "120", { inputMode: "numeric" })}
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex items-center justify-end gap-2 border-t border-s5 pt-3">
        <button type="button" className="ghost h-key" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="key h-key px-[18px]" disabled={busy}>
          Save
        </button>
      </div>
    </form>
  );
}

/** H1, H8 "Lookup failed": the key file could not be read. */
export function ReadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-2 text-[12px]">
      <span className="size-2 rounded-full bg-bad" />
      <span className="flex-auto font-semibold text-bad">Couldn&apos;t read key</span>
      <button type="button" className="chip h-chip-sm" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

/** A key is printable ASCII without spaces (0x21-0x7E): anything else (a "…" from a cut copy, a curly quote, a
 * non-breaking or zero-width space) gets this note at once and no Save key; studio's 422 says the same. */
export const KEY_CHARS_TEXT = "Line breaks, spaces or odd characters · copy it again";
const badKey = (v: string) => /[^!-~]/.test(v.trim());

/** The key area (plan 27, the Providers board; plan 62 HubFull H1, H8): one status line (a dot, its word, the path, ⟳):
 * Found, Missing, Checking…, Refused (red, the provider's words under it), Couldn't check (amber, Save anyway), Not
 * writable (where to put it); while Missing an API key field with Save key; once Found, Replace key and Remove key
 * (a dialog: "Remove X key? X stops working."). */
export function KeyArea({
  status,
  source,
  title,
  label,
  onStatus,
  onRecheck,
}: {
  status: S<"ProviderKey">;
  source: ReturnType<typeof fetchFrom>;
  title: string;
  /** the field's label while no key is found (the Assistant page: "DeepSeek API key") */
  label?: string;
  onStatus: (k: S<"ProviderKey">) => void;
  onRecheck: () => void;
}) {
  // the key: only in the field itself (uncontrolled: React would mirror a controlled value into the value attribute,
  // putting the key in the page's markup), cleared after every answer but Could not check
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(false);
  const [bad, setBad] = useState(false); // a character keys never have: the note, never the key or the character
  const clear = () => {
    if (input.current) input.current.value = "";
    setTyped(false);
    setBad(false);
  };
  const [mode, setMode] = useState<"" | "replace" | "remove">("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{
    kind: "refused" | "unreachable" | "error";
    text: string;
  } | null>(null);
  const [skipped, setSkipped] = useState(false);
  const keyPath = { params: { path: { key_secret: status.key_secret } } };
  async function save(force: boolean) {
    if (!source) return;
    setBusy(true);
    setNote(null);
    const from =
      "preset" in source ? { preset: source.preset.id } : { provider: source.saved.name };
    try {
      const r = await ok(
        api.PUT("/v1/studio/admin/provider-keys/{key_secret}", {
          ...keyPath,
          body: { key: input.current?.value ?? "", ...from, ...(force ? { force } : {}) },
        }),
      );
      onStatus({ key_secret: r.key_secret, path: r.path, found: r.found, writable: true });
      if (r.check === "unreachable") return setNote({ kind: "unreachable", text: r.detail ?? "" });
      clear();
      if (r.check === "refused")
        return setNote({
          kind: "refused",
          text: r.detail ?? "the provider refused this key; not saved",
        });
      setMode("");
      setSkipped(r.check === "skipped");
    } catch (err) {
      clear();
      setNote({ kind: "error", text: message(err) });
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    setNote(null);
    try {
      onStatus(await ok(api.DELETE("/v1/studio/admin/provider-keys/{key_secret}", keyPath)));
      setMode("");
      setSkipped(false);
    } catch (err) {
      setNote({ kind: "error", text: message(err) });
    } finally {
      setBusy(false);
    }
  }
  const cancel = () => {
    setMode("");
    clear();
    setNote(null);
  };
  const field = status.writable && (!status.found || mode === "replace");
  // the Assistant page's form (board frame 20): only the field until a key is found
  const bare = !!label;
  const [word, colour] = busy
    ? ["Checking…", "var(--t2)"]
    : note?.kind === "refused"
      ? ["Refused", "var(--bad)"]
      : note?.kind === "unreachable"
        ? ["Couldn't check", "var(--warn)"]
        : !status.writable && !status.found
          ? ["Not writable", "var(--warn)"]
          : status.found
            ? ["Found", "var(--a1)"]
            : ["Missing", "var(--warn)"];
  return (
    <div className="flex flex-col gap-2">
      <div
        className={`flex items-center gap-2 text-[12px] ${bare && !status.found && status.writable && !busy && !note ? "hidden" : ""}`}
      >
        <span className="size-2 rounded-full" style={{ background: colour }} />
        <span className="font-semibold" style={{ color: colour }}>
          {word}
        </span>
        <span className="mono min-w-0 truncate text-t2">{status.path}</span>
        <div className="grow" />
        <button
          type="button"
          aria-label="Recheck"
          title="Recheck"
          className="mo size-6"
          onClick={onRecheck}
        >
          <RefreshCw size={13} aria-hidden />
        </button>
      </div>
      {!status.writable && !status.found && (
        <span className="text-[12px] text-t2">
          Put the key in <span className="mono">{status.path}</span> ·{" "}
          <button type="button" className="lk" onClick={onRecheck}>
            Recheck
          </button>
        </span>
      )}
      {status.writable && status.found && mode !== "replace" && (
        <>
          {skipped && <span className="text-[12px] text-t2">Saved · not checked</span>}
          <div className="flex gap-2">
            <button type="button" className="chip h-chip-sm" onClick={() => setMode("replace")}>
              Replace key
            </button>
            <button type="button" className="chip h-chip-sm" onClick={() => setMode("remove")}>
              Remove key
            </button>
          </div>
        </>
      )}
      <Modal
        open={status.writable && status.found && mode === "remove"}
        onClose={cancel}
        title={`Remove ${title} key?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              disabled={busy}
              onClick={() => void remove()}
            >
              Remove
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">{title} stops working.</p>
      </Modal>
      {field && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="p-api-key" className="label">
            {status.found ? "New API key" : (label ?? "API key")}
          </label>
          <div className="flex gap-2">
            <input
              id="p-api-key"
              className="in min-w-0 flex-auto disabled:opacity-60"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder="Paste the key"
              ref={input}
              disabled={busy}
              onChange={(e) => {
                setTyped(e.target.value.trim() !== "");
                setBad(badKey(e.target.value));
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault(); // Enter saves the key, never the provider form
                if (typed && !bad && source) void save(false);
              }}
            />
            <button
              type="button"
              className="chip h-[38px] flex-none text-[12px]"
              disabled={busy || !typed || bad || !source}
              onClick={() => void save(false)}
            >
              {busy ? "Checking…" : "Save key"}
            </button>
            {status.found && (
              <button
                type="button"
                className="chip h-[38px] flex-none text-[12px]"
                onClick={cancel}
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}
      {note?.kind === "refused" && (
        <span role="alert" className="text-[12px] text-bad">
          {note.text}
        </span>
      )}
      {note?.kind === "unreachable" && (
        <div role="alert" className="flex items-center gap-2 text-[12px] text-warn">
          <span className="flex-auto">{note.text}</span>
          <button
            type="button"
            className="chip h-[26px] text-[12px] text-t1"
            disabled={busy || !typed || bad || !source}
            onClick={() => void save(true)}
          >
            Save anyway
          </button>
        </div>
      )}
      {note?.kind === "error" && <ErrorNote>{note.text}</ErrorNote>}
      {field && bad && <ErrorNote>{KEY_CHARS_TEXT}</ErrorNote>}
    </div>
  );
}

/** The Models area, layout A · Rows (docs/mock/ProvidersModels.dc.html; plan 28): one row per model, chosen first: a
 * tick to use it, the id, a Default radio; under a chosen model its thinking (that model's levels only), Always thinks,
 * or No thinking setting; a custom one carries a tag and ×. A filter past 12 rows, Model id + Add for a custom name,
 * Refresh; Loading models…, Fetch failed (Retry, the list keeps what it had) and No key yet. */
function ModelsArea({
  form: f,
  setForm,
  preset,
  fetched,
  fetchError,
  note,
  setNote,
  filter,
  setFilter,
  fetching,
  canFetch,
  noKey,
  onFetch,
}: {
  form: ProviderForm;
  setForm: (f: ProviderForm) => void;
  preset: Preset | undefined;
  fetched: string[] | undefined;
  fetchError: string | undefined;
  note: string | undefined;
  setNote: (n: string) => void;
  filter: string;
  setFilter: (v: string) => void;
  fetching: boolean;
  canFetch: boolean;
  noKey: boolean;
  onFetch: () => void;
}) {
  const [typed, setTyped] = useState("");
  const offered = fetched ?? preset?.models ?? [];
  const rows = [...f.models, ...offered.filter((m) => !f.models.includes(m))];
  const q = filter.trim();
  const shown = rows.filter((m) => matches(q, [m]));
  const apply = (r: { form: ProviderForm } | { error: string }) => {
    if ("error" in r) return setNote(r.error);
    setNote("");
    setForm(r.form);
  };
  const add = () => {
    const r = addModel(f, typed, preset);
    apply(r);
    if ("form" in r) setTyped("");
  };
  const status = fetching
    ? "Loading models…"
    : fetched
      ? `${fetched.length} found${q ? ` · ${shown.length} match · chosen first` : ""}`
      : "";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span id="p-models" className="label flex-auto">
          Models
        </span>
        {status && <span className="mono text-[12px] text-t2">{status}</span>}
        <button
          type="button"
          aria-label="Refresh"
          title="Refresh"
          className="mo size-6 disabled:opacity-50"
          disabled={!canFetch || fetching}
          onClick={onFetch}
        >
          <RefreshCw size={13} aria-hidden />
        </button>
      </div>
      {fetchError && (
        <div role="alert" className="flex items-center gap-2 text-[12px] text-bad">
          <span className="flex-auto" title={fetchError}>
            Couldn&apos;t load models
          </span>
          <button type="button" className="chip h-chip-sm text-t1" onClick={onFetch}>
            Retry
          </button>
        </div>
      )}
      {noKey && !fetched && <span className="text-[12px] text-warn">Add the key to load all</span>}
      {(rows.length > 8 || !!filter) && (
        <SearchField value={filter} onChange={setFilter} label="Search models" />
      )}
      {note && <span className="text-[12px] text-bad">{note}</span>}
      {(shown.length > 0 || fetching) && (
        <div
          role="group"
          aria-labelledby="p-models"
          aria-busy={fetching}
          className="flex max-h-[200px] flex-col gap-0.5 overflow-auto rounded-xl bg-s1 p-1.5"
        >
          {shown.map((m) => (
            <ModelRow
              key={m}
              form={f}
              id={m}
              custom={!offered.includes(m)}
              onTick={(on) => apply(on ? addModel(f, m, preset) : tickModel(f, m, false))}
              onDefault={() => setForm({ ...f, default_model: m })}
              onLevel={(l) => setForm({ ...f, thinking: { ...f.thinking, [m]: l } })}
            />
          ))}
          {fetching && (
            <div aria-hidden className="flex flex-col gap-1.5 px-2 py-1.5">
              <div className="h-2.5 w-[70%] rounded-md bg-s3" />
              <div className="h-2.5 w-1/2 rounded-md bg-s3" />
            </div>
          )}
        </div>
      )}
      <div className="flex gap-2">
        <input
          className="in h-8 min-w-0 flex-auto text-[12px]"
          aria-label="Model id"
          placeholder="Model id"
          maxLength={128}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault(); // Enter adds the model, never saves the provider
            if (typed.trim()) add();
          }}
        />
        <button
          type="button"
          className="chip h-8 text-[12px]"
          disabled={!typed.trim()}
          onClick={add}
        >
          Add
        </button>
      </div>
    </div>
  );
}

const LEVEL_WORD: Record<Level, string> = {
  off: "Off",
  on: "On",
  low: "Low",
  medium: "Medium",
  high: "High",
};

/** One model's row on one line (HubFull H8): tick, id, custom tag, its thinking (the levels as a seg, Always, or —),
 * ☆ for the default; its right-click Make default, Copy id, Remove. */
function ModelRow({
  form: f,
  id,
  custom,
  onTick,
  onDefault,
  onLevel,
}: {
  form: ProviderForm;
  id: string;
  custom: boolean;
  onTick: (on: boolean) => void;
  onDefault: () => void;
  onLevel: (l: Level) => void;
}) {
  const chosen = f.models.includes(id);
  const isDefault = chosen && f.default_model === id;
  const info = f.levels[id];
  const level = levelOf(f, id);
  return (
    <div
      className={`flex min-h-8 items-center gap-2 rounded-lg px-2 text-[12px] ${isDefault ? "bg-s2" : ""}`}
      onContextMenu={(e) =>
        openMenu(e, {
          title: id,
          items: [
            {
              id: "provider_model.default",
              label: "Make default",
              off: !chosen ? "Not ticked" : isDefault ? "The default" : undefined,
              onPick: onDefault,
            },
            {
              id: "provider_model.copy_id",
              label: "Copy id",
              icon: Copy,
              onPick: () => void navigator.clipboard?.writeText(id),
            },
            "-",
            {
              id: "provider_model.remove",
              label: "Remove",
              icon: Trash2,
              danger: true,
              off: chosen ? undefined : "Not ticked",
              onPick: () => onTick(false),
            },
          ],
        })
      }
    >
      <input
        type="checkbox"
        className="accent-[var(--a1)]"
        aria-label={`Use ${id}`}
        checked={chosen}
        onChange={(e) => onTick(e.target.checked)}
      />
      <span className="mono min-w-0 flex-auto truncate" title={id}>
        {id}
      </span>
      {custom && <span className="tag shrink-0">custom</span>}
      {chosen &&
        (info?.always ? (
          <span className="text-t2">Always</span>
        ) : info && info.levels.length > 0 ? (
          <div
            role="radiogroup"
            aria-label={`Thinking for ${id}`}
            title={level && level === info.default ? "Provider default" : undefined}
            className="flex shrink-0 rounded-lg bg-s3 p-0.5"
          >
            {info.levels.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={level === l}
                className="h-5 rounded-md border-0 px-1.5 text-[11px] text-t2 aria-checked:bg-s5 aria-checked:text-t1"
                onClick={() => onLevel(l)}
              >
                {LEVEL_WORD[l]}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-t2" title="No thinking setting">
            —
          </span>
        ))}
      {chosen && (
        <button
          type="button"
          role="radio"
          aria-checked={isDefault}
          aria-label={`Default for ${id}`}
          title={isDefault ? "Default" : "Make default"}
          className={`grid size-6 shrink-0 place-items-center rounded-full ${isDefault ? "text-a1" : "text-t2 hover:text-t1"}`}
          onClick={onDefault}
        >
          <Star size={13} fill={isDefault ? "currentColor" : "none"} aria-hidden />
        </button>
      )}
      {custom && (
        <button
          type="button"
          aria-label={`Remove ${id}`}
          className="grid size-6 shrink-0 place-items-center rounded-full text-t2 hover:bg-s4"
          onClick={() => onTick(false)}
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </div>
  );
}
