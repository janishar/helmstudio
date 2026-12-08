"use client";
// Settings › In pipelines (plan 33 37.9; docs/mock/Assistant.dc.html frame 24): the silent assistant, AI work done without a
// chat. A table of each job and the model that does it; Edit opens that job's editor as a dialog, one at a time
// (opening one closes the other; Cancel, Save or Esc closes it, dropping what was not saved):
// - Default model: what a pipeline write, decide or agent step's Runs on · Auto runs on (API 1.74): Local LLM (as
//   before; a judge always keeps its family's vision model), a shared provider model, or Same as Assistant. An
//   Only-you provider (Your Claude subscription) is never offered: pipelines run for every account.
// - Session names (was Admin › AI agents): Off · Local LLM (greyed while no host has it) · a provider model.
// Edit marks its row and moves focus to its editor. Under each, a note: each user may name their own sessions, or run
// their own pipeline steps, with their own subscription (Settings › Assistant; API 1.119).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { ErrorNote, Info, Modal, ModelsLink, PageHeader } from "@/components/kit";
import { Switch, settingsHref } from "@/components/hub";
import { api, message, ok, type S } from "@/lib/api";
import { pickable, sendsTo, titleOf, withThinking } from "@/lib/providers";

type Names = S<"SessionNames">;
type Default = S<"PipelineDefaultModel">;
type Provider = S<"Provider">;

const LOCAL = "Qwen3.8 27B";
const WARN =
  "rounded-field bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-3 py-2 text-[12px] text-warn";
const MONO = "mono text-[12px] text-t2";

export function InPipelines() {
  const [names, setNames] = useState<Names | null>(null);
  const [pick, setPick] = useState<Default | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [assistant, setAssistant] = useState<S<"AssistantSettings"> | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<"steps" | "names" | null>(null);
  const router = useRouter();
  const stepsPanel = useRef<HTMLElement>(null);
  const namesPanel = useRef<HTMLElement>(null);
  const load = useCallback(() => {
    Promise.all([
      ok(api.GET("/v1/studio/admin/pipeline-model")),
      ok(api.GET("/v1/studio/admin/session-names")),
      ok(api.GET("/v1/studio/admin/providers")),
      ok(api.GET("/v1/studio/admin/assistant")),
    ])
      .then(([d, n, p, a]) => {
        setPick(d);
        setNames(n);
        setProviders(p.providers);
        setAssistant(a);
        setError("");
      })
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const remoteOn = !!names?.remote_enabled;
  // shared ones only: pipelines and session names run for every account
  const shared = pickable(providers, remoteOn).filter((p) => !p.owner_id);
  const live = (name: string | null | undefined) => shared.find((p) => p.name === name);
  const offNote = (title: string) => (
    <span className="text-warn">{title} is off · Edit to pick another</span>
  );
  // the editor dialog opens after Edit's render: then focus moves into it
  useEffect(() => {
    const panel = (editing === "steps" ? stepsPanel : editing === "names" ? namesPanel : null)
      ?.current;
    // a selector list matches in page order, so the checked option is asked first
    (
      panel?.querySelector<HTMLElement>("input[type=radio]:checked") ??
      panel?.querySelector<HTMLElement>("input, select")
    )?.focus();
  }, [editing]);
  const close = () => setEditing(null);
  // the Assistant's provider as Same as Assistant follows it (the deployment's, never an admin's Only-you one)
  const asst = assistant && !assistant.personal ? live(assistant.provider) : undefined;
  const asstModel = asst && (assistant?.model ?? asst.default_model);
  const dp =
    pick?.mode === "remote" ? live(pick.provider) : pick?.mode === "assistant" ? asst : undefined;
  const dModel = pick?.mode === "remote" ? pick.model : asstModel;
  const np = names?.mode === "remote" ? live(names.provider) : undefined;
  // what a job's model sends, as a tag: remote, on this network or local
  const where = (p: Provider | undefined, local: boolean) =>
    p ? (
      <span className={`tag ${p.kind === "remote" ? "tag-accent" : ""}`}>
        {p.kind === "remote" ? "remote" : "on this network"}
      </span>
    ) : local ? (
      <span className="tag">local</span>
    ) : null;
  const sendsLine = (p: Provider | undefined) =>
    p ? (
      <span className={`text-meta ${p.kind === "remote" ? "text-warn" : "text-t2"}`}>
        Sends {sendsTo(p)}
      </span>
    ) : (
      <span className="text-meta text-t2">Sends nothing out</span>
    );
  const menu = (job: "steps" | "names"): Item[] => [
    { id: "pipelines.job.edit", label: "Edit…", onPick: () => setEditing(job) },
    job === "names" &&
      names?.mode !== "off" && {
        id: "pipelines.job.turn_off",
        label: "Turn off",
        onPick: () =>
          void ok(api.PUT("/v1/studio/admin/session-names", { body: { mode: "off" } })).then(
            setNames,
            (e) => setError(message(e)),
          ),
      },
    "-",
    {
      id: "pipelines.job.providers",
      label: "Open in Providers",
      onPick: () => router.push(settingsHref("providers")),
    },
  ];
  /** A job's card (S3): its name and what it is for, the model, Edit, and the shared menu (⋯ and right-click). */
  const job = (
    id: "steps" | "names",
    title: string,
    sub: string,
    model: React.ReactNode,
    tag: React.ReactNode,
    line: React.ReactNode,
  ) => (
    <section
      aria-labelledby={`job-${id}`}
      className="panel sec"
      aria-current={editing === id || undefined}
      onContextMenu={(e) => openMenu(e, { title, items: menu(id) })}
    >
      <div className="pgh">
        <h2 id={`job-${id}`}>
          {title} <span className="line font-normal">{sub}</span>
        </h2>
        <button
          type="button"
          className="chip h-chip-sm"
          aria-controls={id === "steps" ? "default-model" : "session-names"}
          aria-expanded={editing === id}
          onClick={() => setEditing(id)}
        >
          Edit
        </button>
        <button
          type="button"
          className="mo"
          aria-label={`More for ${title}`}
          onClick={(e) => openMenu(e, { title, items: menu(id) })}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="sr">
        <span className="mono">{model}</span>
        {tag}
      </div>
      {line}
    </section>
  );
  const mine = !!assistant?.personal; // the caller's own Only-you provider answers the Assistant
  /** PUT /admin/assistant with the saved settings and one of the caller's own switches. */
  const putMine = (over: { name_sessions?: boolean; run_pipelines?: boolean }) => {
    const a = assistant!;
    const web = a.web_search && a.remote_enabled;
    void ok(
      api.PUT("/v1/studio/admin/assistant", {
        body: {
          enabled: a.enabled,
          provider: a.provider,
          model: a.model,
          web_search: web,
          search_provider: web ? a.search_provider : null,
          ...over,
        },
      }),
    ).then(setAssistant, (e) => setError(message(e)));
  };
  return (
    <>
      <div className="apage flex min-w-0 flex-col gap-4 pb-16">
        <PageHeader title="In pipelines">
          <Info>
            AI work done without a chat. Local runs on your own GPU hosts in the shared queue and
            sends nothing out. A provider model sends what the card says to that provider, and only
            while the deployment&apos;s remote switch (REMOTE_MODELS) is on.
          </Info>
        </PageHeader>
        {error && <ErrorNote onRetry={load}>{error}</ErrorNote>}
        <div className="pgg" aria-busy={!names && !error}>
          <div className="pgc">
            {pick &&
              job(
                "steps",
                "Pipeline steps",
                "write, decide, agent",
                pick.mode === "local"
                  ? `Local LLM · ${LOCAL}`
                  : dp
                    ? `${pick.mode === "assistant" ? "Same as Assistant · " : ""}${titleOf(dp)} · ${dModel}`
                    : offNote(
                        pick.mode === "assistant"
                          ? "The Assistant's model"
                          : (pick.provider ?? "Provider"),
                      ),
                where(dp, pick.mode === "local" || !dp),
                <>
                  {sendsLine(dp)}
                  <span className="fine">
                    Judge: its family&apos;s vision model. A step that names a model keeps it.
                  </span>
                </>,
              )}
            {names &&
              job(
                "names",
                "Session names",
                "untitled sessions",
                names.mode === "off"
                  ? "Off"
                  : names.mode === "local"
                    ? `Local LLM · ${LOCAL}`
                    : np
                      ? `${titleOf(np)} · ${names.model}`
                      : offNote(names.provider ?? "Provider"),
                where(np, names.mode === "local"),
                <>
                  {names.mode !== "off" && sendsLine(np)}
                  <span className="fine">
                    {names.mode === "off" ? "Titles stay as they are." : "Never over your titles."}
                  </span>
                </>,
              )}
          </div>
          <div className="pgc">
            {assistant && (
              <section aria-label="With your Claude subscription" className="panel sec">
                <div className="pgh">
                  <h2>With your Claude subscription</h2>
                  <span className="tag">Yours</span>
                </div>
                <Mine
                  title="Name my sessions"
                  sub="Your new sessions, from their first prompt"
                  on={mine && !!assistant.name_sessions}
                  readOnly={!mine}
                  onToggle={() => putMine({ name_sessions: !assistant.name_sessions })}
                />
                <Mine
                  title="Run my pipeline steps"
                  sub="Write, decide and agent steps on Auto"
                  on={mine && !!assistant.run_pipelines}
                  readOnly={!mine}
                  onToggle={() => putMine({ run_pipelines: !assistant.run_pipelines })}
                />
                <p className="fine">
                  {mine ? (
                    "Only yours. Off by default."
                  ) : (
                    <>
                      Pick Your Claude subscription in{" "}
                      <Link href={settingsHref("assistant")} className="lk">Assistant</Link> to use these.
                    </>
                  )}
                </p>
              </section>
            )}
          </div>
        </div>
      </div>
      {/* a dialog, not a side panel: the page never shifts (owner, 2026-12-08: "make setting righ pannel ... as
          dialogs, the ui shifts a lot other wise") */}
      <Modal
        open={!!editing}
        onClose={close}
        title="Job editor"
        heading={
          editing === "names" ? (
            <span className="flex items-center">
              Session names
              <Info>
                When a session nobody titled finishes its first run, this model writes a 2-5 word
                title from that run&apos;s prompt. A title you typed is never replaced. Off until
                you turn it on.
              </Info>
            </span>
          ) : (
            "Default model"
          )
        }
        width="w-[min(94vw,560px)]"
      >
        <div className="ed apage flex flex-col gap-3.5">
          {pick && editing === "steps" && (
            <DefaultPanel
              ref={stepsPanel}
              key={pick.updated_at ?? "unset"}
              saved={pick}
              providers={shared}
              assistant={asst && { p: asst, model: asstModel! }}
              assistantWhy={
                !assistant?.provider
                  ? "the Assistant is not set up"
                  : assistant.personal
                    ? "the Assistant answers only for you"
                    : !asst
                      ? "the Assistant is remote; remote models are off"
                      : ""
              }
              remoteOn={remoteOn}
              onSaved={(d) => {
                setPick(d);
                setEditing(null);
              }}
              onClose={close}
            />
          )}
          {names && editing === "names" && (
            <NamesPanel
              ref={namesPanel}
              key={names.updated_at ?? "unset"}
              names={names}
              providers={shared}
              onSaved={(n) => {
                setNames(n);
                setEditing(null);
              }}
              onClose={close}
            />
          )}
        </div>
      </Modal>
    </>
  );
}

/** One of the caller's own switches (S3): a title, its line and the switch. */
function Mine({
  title,
  sub,
  on,
  readOnly,
  onToggle,
}: {
  title: string;
  sub: string;
  on: boolean;
  readOnly: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="trow">
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      <Switch on={on} label={`${title} on`} disabled={readOnly} onClick={onToggle} />
    </div>
  );
}

/** One choice of a radio group, as the board draws it: a tile, ringed while checked. */
function Option({
  name,
  checked,
  disabled,
  title,
  lines,
  onPick,
}: {
  name: string;
  checked: boolean;
  disabled?: boolean;
  title: string;
  /** [text, mono] */
  lines: [React.ReactNode, boolean?][];
  onPick: () => void;
}) {
  return (
    <label
      aria-disabled={disabled || undefined}
      className="flex items-start gap-2.5 rounded-xl bg-s2 px-3 py-2.5 text-[13px] has-[:checked]:shadow-[inset_0_0_0_2px_var(--a1)] aria-disabled:text-t2"
    >
      <input
        type="radio"
        name={name}
        className="mt-[3px] accent-[var(--a1)]"
        checked={checked}
        disabled={disabled && !checked}
        onChange={onPick}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <b className={`font-semibold ${disabled ? "opacity-55" : ""}`}>{title}</b>
        {lines.map(([l, mono], i) => (
          <span key={i} className={mono ? MONO : "text-[12px] text-t2"}>
            {l}
          </span>
        ))}
      </span>
    </label>
  );
}

/** Provider and Model pickers (greyed unless a provider model is picked). */
function ProviderModel({
  id,
  providers,
  p,
  model,
  disabled,
  setName,
  setModel,
}: {
  id: string;
  providers: Provider[];
  p: Provider | undefined;
  model: string | undefined;
  disabled: boolean;
  setName: (n: string) => void;
  setModel: (m: string) => void;
}) {
  return (
    <div className="g2">
      <div className="fl">
        <label htmlFor={`${id}-prov`}>Provider</label>
        <select
          id={`${id}-prov`}
          className="in"
          disabled={disabled || !p}
          value={p?.name ?? ""}
          onChange={(e) => {
            setName(e.target.value);
            setModel("");
          }}
        >
          {providers.map((x) => (
            <option key={x.name} value={x.name}>
              {titleOf(x)}
              {x.kind === "server" ? " (on this network)" : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="fl">
        <label htmlFor={`${id}-model`}>Model</label>
        <select
          id={`${id}-model`}
          className="in"
          disabled={disabled || !p}
          value={model ?? ""}
          onChange={(e) => setModel(e.target.value)}
        >
          {p?.models.map((m) => (
            <option key={m} value={m}>
              {withThinking(m, p.thinking?.[m])}
              {m === p.default_model ? " (default)" : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Cancel (closes the editor, dropping what was not saved) and Save. */
function Foot({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return (
    <div className="sv">
      <span className="flex-auto" />
      <button type="button" className="chip bevel h-[34px]" onClick={onCancel}>
        Cancel
      </button>
      <button type="submit" className="key h-[34px] px-[18px] text-[13px]" disabled={busy}>
        Save
      </button>
    </div>
  );
}

function useSaving<T>(save: () => Promise<T>, onSaved: (t: T) => void) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onSaved(await save());
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, submit };
}

/** The Default model editor (frame 24): Local LLM · Provider model · Same as Assistant, then Save. */
function DefaultPanel({
  ref,
  saved,
  providers,
  assistant,
  assistantWhy,
  remoteOn,
  onSaved,
  onClose,
}: {
  ref: React.Ref<HTMLElement>;
  saved: Default;
  providers: Provider[];
  assistant: { p: Provider; model: string } | undefined;
  /** why Same as Assistant is greyed */
  assistantWhy: string;
  /** an Only-you provider exists (Your Claude subscription): say why it is not offered */
  remoteOn: boolean;
  onSaved: (d: Default) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState(saved.mode);
  const [name, setName] = useState(saved.provider ?? providers[0]?.name ?? "");
  const [model, setModel] = useState(saved.model ?? "");
  const p = providers.find((x) => x.name === name) ?? providers[0];
  const chosen = p?.models.includes(model) ? model : p?.default_model;
  const { error, busy, submit } = useSaving(
    () =>
      ok(
        api.PUT("/v1/studio/admin/pipeline-model", {
          body:
            mode === "remote" && p
              ? { mode, provider: p.name, ...(chosen && { model: chosen }) }
              : { mode },
        }),
      ),
    onSaved,
  );
  const goes = mode === "remote" ? p : mode === "assistant" ? assistant?.p : undefined;
  return (
    <section
      ref={ref}
      id="default-model"
      aria-label="Default model"
      className="sec p-0!"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <span className="line">
          What Runs on · Auto means for write, decide and agent steps; a judge keeps its
          family&apos;s vision model.
        </span>
        <div role="radiogroup" aria-label="Default model" className="flex flex-col gap-2">
          <Option
            name="pd"
            checked={mode === "local"}
            title="Local LLM"
            lines={[
              [LOCAL, true],
              ["A judge uses its family's own vision model"],
              ["Uses the GPU queue · sends nothing out"],
            ]}
            onPick={() => setMode("local")}
          />
          <Option
            name="pd"
            checked={mode === "remote"}
            disabled={!providers.length}
            title="Provider model"
            lines={[
              mode === "remote" && p
                ? [`${titleOf(p)} · ${chosen}`, true]
                : [
                    !providers.length
                      ? "No shared provider: add one in Providers"
                      : remoteOn
                        ? "Pick one from Providers"
                        : "local servers only",
                  ],
            ]}
            onPick={() => setMode("remote")}
          />
          <Option
            name="pd"
            checked={mode === "assistant"}
            disabled={!assistant}
            title="Same as Assistant"
            lines={
              assistant
                ? [
                    [`${titleOf(assistant.p)} · ${assistant.model}`, true],
                    ["Follows the Assistant tab when it changes"],
                  ]
                : [[assistantWhy]]
            }
            onPick={() => setMode("assistant")}
          />
        </div>
        <ProviderModel
          id="pd"
          providers={providers}
          p={p}
          model={chosen}
          // a pick here is a pick of Provider model (owner 2026-11-29: "deepseek drop down is not working?")
          disabled={!providers.length}
          setName={(n) => (setMode("remote"), setName(n))}
          setModel={(m) => (setMode("remote"), setModel(m))}
        />
        {goes?.kind === "remote" ? (
          <span className={WARN}>
            Sends the step&apos;s prompt and text to {titleOf(goes)}. Never images.
          </span>
        ) : (
          <span className="line">{goes ? `Sends ${sendsTo(goes)}.` : "Sends nothing out."}</span>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <Foot busy={busy} onCancel={onClose} />
      </form>
    </section>
  );
}

/** The Session names editor: Off · Local LLM · Provider model, then Save. */
function NamesPanel({
  ref,
  names,
  providers,
  onSaved,
  onClose,
}: {
  ref: React.Ref<HTMLElement>;
  names: Names;
  /** the ones a provider model may pick */
  providers: Provider[];
  onSaved: (n: Names) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState(names.mode);
  const [name, setName] = useState(names.provider ?? providers[0]?.name ?? "");
  const [model, setModel] = useState(names.model ?? "");
  const p = providers.find((x) => x.name === name) ?? providers[0];
  const chosen = p?.models.includes(model) ? model : p?.default_model;
  const { error, busy, submit } = useSaving(
    () =>
      ok(
        api.PUT("/v1/studio/admin/session-names", {
          body:
            mode === "remote" && p
              ? { mode, provider: p.name, ...(chosen && { model: chosen }) }
              : { mode },
        }),
      ),
    onSaved,
  );
  const noRemote = !providers.length;
  return (
    <section
      ref={ref}
      id="session-names"
      aria-label="Session names"
      className="sec p-0!"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <span className="line">Names an untitled session from its first prompt.</span>
        <div role="radiogroup" aria-label="Session names" className="flex flex-col gap-2">
          <Option
            name="sn"
            checked={mode === "off"}
            title="Off"
            lines={[["Titles stay as they are"]]}
            onPick={() => setMode("off")}
          />
          <Option
            name="sn"
            checked={mode === "local"}
            disabled={!names.local_available}
            title="Local LLM"
            lines={
              names.local_available
                ? [[`${LOCAL} · uses the GPU queue · sends nothing out`]]
                : [
                    [
                      <>
                        {LOCAL} not downloaded · <ModelsLink />
                      </>,
                    ],
                    ["Uses the GPU queue · sends nothing out"],
                  ]
            }
            onPick={() => setMode("local")}
          />
          <Option
            name="sn"
            checked={mode === "remote"}
            disabled={noRemote}
            title="Provider model"
            lines={[
              noRemote
                ? [
                    names.remote_enabled
                      ? "No enabled provider: add one in Providers"
                      : "remote models are off on this deployment",
                  ]
                : [p && `${titleOf(p)} · ${chosen}`, true],
            ]}
            onPick={() => setMode("remote")}
          />
        </div>
        {mode === "remote" && p && (
          <>
            <ProviderModel
              id="sn"
              providers={providers}
              p={p}
              model={chosen}
              disabled={false}
              setName={setName}
              setModel={setModel}
            />
            {p.thinking_levels && (
              <span className="line">
                Set per model in{" "}
                <Link href={settingsHref("providers")} className="lk">
                  Providers
                </Link>
                .
              </span>
            )}
            <span className={p.kind === "remote" ? WARN : "line"}>
              Sends {sendsTo(p)}. Never images or references.
            </span>
            <span className="line">
              Users see &quot;named by {titleOf(p)}&quot; once
              {p.kind === "remote" ? ", and a line in the session menu" : ""}.
            </span>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        <Foot busy={busy} onCancel={onClose} />
      </form>
    </section>
  );
}
