"use client";
// Settings › Hosts (plan 62 P5; RedesignHubSystem S8, ModelsSystem M13, M14): each GPU host's card with its envs,
// the shared memory budget and what fills it, the current run, its resident components (Pin, Unload… from each row's
// ⋯), Settings… (a dialog: the memory budget, what stays loaded after a run, the idle timeout), Unload all… and
// Evict all…. No side panel. Refreshed every 3 s while the tab is visible. Plan 83 (Hosts A1-A10): Add a machine, the
// Link chip, a label beside the id, a waiting machine's card, Rename…, Copy command and Remove… (host-add.tsx).
import { useCallback, useEffect, useState } from "react";
import {
  Copy,
  Monitor,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Server,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { AddMachine, LinkChip, RemoveHost, RenameHost } from "@/components/admin/host-add";
import { openMenu } from "@/components/context-menu";
import { EmptyState, ErrorNote, Info, Modal, PageHeader } from "@/components/kit";
import { api, message, ok, type S } from "@/lib/api";
import { MAC_RUNTIMES } from "@/lib/models";
import {
  AFTER_RUN,
  afterRunTag,
  ago,
  autoBudget,
  componentText,
  deviceLine,
  duration,
  hostCards,
  isPinned,
  joinState,
  machineText,
  minutesLeft,
  pinRef,
  queuedCount,
  settingsOf,
  togglePin,
  type HostCard,
  type HostEntry,
} from "@/lib/hosts";
import { Range } from "@/components/range";

type Confirm = {
  host: string;
  title: string;
  text: string;
  body: S<"HostUnload">;
  /** the confirming button ("Unload all") */
  verb: string;
};
const unloadAll = (host: string): Confirm => ({
  host,
  title: `Unload all on ${host}?`,
  text: "Pinned too. A running run finishes first.",
  body: { all: true },
  verb: "Unload all",
});
const evictAll = (host: string): Confirm => ({
  host,
  title: `Evict all on ${host}?`,
  text: "Pinned too, and its cached handles. A running run finishes first. Pins stay set.",
  body: { all: true },
  verb: "Evict all",
});

/** The hosts, polled every 3 s while visible; `reload` reads them at once (after a change). */
function useAdminHosts() {
  const [hosts, setHosts] = useState<S<"Host">[] | null>(null);
  // API 1.173 (admins): the app-added machines and the stack's link; `link` undefined = an older studio (no chip)
  const [machines, setMachines] = useState<S<"HostMachine">[]>([]);
  const [link, setLink] = useState<string | null | undefined>(undefined);
  const [queued, setQueued] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    // the summary's "· N queued"; not needed to work
    ok(api.GET("/v1/studio/queue"))
      .then((q) => setQueued(queuedCount(q)))
      .catch(() => setQueued(null));
    ok(api.GET("/v1/studio/hosts"))
      .then((h) => {
        setHosts(h.hosts);
        setMachines(h.machines ?? []);
        setLink("link" in h ? (h.link ?? null) : undefined);
        setNow(Date.now());
        setError("");
      })
      .catch((e) => setError(message(e)));
  }, []);
  useEffect(() => {
    const tick = () => !document.hidden && reload();
    tick();
    const t = setInterval(tick, 3_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload]);
  return { hosts, machines, link, queued, now, error, reload };
}

export function HostsAdmin({ host = "" }: { host?: string }) {
  const { hosts, machines, link, queued, now, error, reload } = useAdminHosts();
  // Add a machine: open (null = the form; a command = step 2 after Copy command); Rename…; Remove…
  const [adding, setAdding] = useState<S<"HostCommand"> | null | false>(false);
  const [renaming, setRenaming] = useState<{ host: string; label: string | null } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  // the host whose Settings dialog is open (?host= opens it: Upscale's "Memory budget" link)
  const [editing, setEditing] = useState(host);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    // model titles for the components, the users' names for the current run; neither is needed to work
    ok(api.GET("/v1/studio/models"))
      .then((l) => setTitles(Object.fromEntries(l.models.map((m) => [m.id, m.title]))))
      .catch(() => undefined);
    ok(api.GET("/auth/admin/users"))
      .then((l) => setNames(Object.fromEntries(l.users.map((u) => [u.id, u.name]))))
      .catch(() => undefined);
  }, []);
  const cards = hostCards(hosts ?? []);
  const card = cards.find((c) => c.host === editing);
  // an added machine with no live card yet: its own small card (A1)
  const waiting = machines.filter((m) => !cards.some((c) => c.host === m.host));

  async function newCommand(host: string) {
    const m = machines.find((x) => x.host === host);
    try {
      const r = await ok(
        api.POST("/v1/studio/admin/hosts/{host}/command", {
          params: { path: { host } },
          body: m ? { link: m.link, ...(m.ssh && { ssh: m.ssh }) } : {},
        }),
      );
      void navigator.clipboard?.writeText(r.command).catch(() => undefined);
      setActionError("");
      setAdding(r);
      reload();
    } catch (e) {
      setActionError(message(e));
    }
  }
  const acts: HostActs = {
    rename: (host, label) => setRenaming({ host, label }),
    command: (host) => void newCommand(host),
    remove: setRemoving,
  };

  async function unload(c: Confirm) {
    setConfirm(null);
    try {
      const r = await ok(
        api.POST("/v1/studio/admin/hosts/{host}/unload", {
          params: { path: { host: c.host } },
          body: c.body,
        }),
      );
      setNotice(
        `Unload on ${r.host}: ` +
          r.requests
            .map((q) => `env ${q.env} ${q.state === "asked" ? "asked now" : "after its run"}`)
            .join(", ") +
          ".",
      );
      setActionError("");
      reload();
    } catch (e) {
      setActionError(message(e));
    }
  }
  async function pin(c: HostCard, e: HostEntry) {
    try {
      await ok(
        api.PUT("/v1/studio/admin/hosts/{host}/pins", {
          params: { path: { host: c.host } },
          body: { pins: togglePin(c, e) },
        }),
      );
      setActionError("");
      reload();
    } catch (err) {
      setActionError(message(err));
    }
  }
  const entryName = (e: HostEntry) =>
    `${titles[e.r.model] ?? e.r.model} · ${componentText(e.r.component)}`;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title="Hosts"
        context={
          <>
            <span className="chip h-chip-sm">
              Running {cards.filter((c) => c.state === "running").length}
            </span>
            {queued !== null && <span className="chip h-chip-sm">Queued {queued}</span>}
            <Info>
              One run at a time per host, across its envs, because they share its memory. The
              dispatcher prefers a host that already has the run&apos;s components loaded, then the
              one idle longest. Only admins can pin or unload.
            </Info>
          </>
        }
      >
        {link !== undefined && <LinkChip key={link ?? ""} link={link} onSaved={reload} />}
        <button type="button" className="key h-key px-[18px]" onClick={() => setAdding(null)}>
          Add a machine
        </button>
      </PageHeader>
      {notice && (
        <p role="status" className="mono m-0 text-meta text-t2">
          {notice}
        </p>
      )}
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {actionError && <ErrorNote>{actionError}</ErrorNote>}
      {hosts && !cards.length && !waiting.length && (
        <EmptyState>No runner has reported a host yet.</EmptyState>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(380px,100%),1fr))] items-start gap-[18px]">
        {cards.map((c) => (
          <HostSection
            key={c.host}
            c={c}
            now={now}
            owner={c.run ? (names[c.run.owner_id] ?? "a user") : ""}
            entryName={entryName}
            onPin={(e) => void pin(c, e)}
            onConfirm={setConfirm}
            onSettings={() => setEditing(c.host)}
            acts={acts}
          />
        ))}
        {waiting.map((m) => (
          <WaitingCard key={m.host} m={m} hosts={hosts ?? []} now={now} acts={acts} />
        ))}
      </div>
      {adding !== false && (
        <AddMachine
          open
          onClose={() => setAdding(false)}
          start={adding}
          hosts={hosts ?? []}
          machines={machines}
          link={link ?? null}
          now={now}
          onChange={reload}
        />
      )}
      <RenameHost
        host={renaming?.host ?? null}
        label={renaming?.label ?? null}
        onClose={() => setRenaming(null)}
        onSaved={() => {
          setRenaming(null);
          reload();
        }}
      />
      <RemoveHost
        host={removing}
        onClose={() => setRemoving(null)}
        onRemoved={() => {
          setRemoving(null);
          reload();
        }}
      />
      <Modal
        open={!!card}
        onClose={() => setEditing("")}
        title={card ? `${card.host} · Settings` : "Settings"}
        aside={card?.state === "offline" ? "Offline" : undefined}
        width="w-[min(92vw,460px)]"
        foot={{
          actions: (
            <button type="submit" form="host-settings" className="key h-key px-[18px]">
              Save
            </button>
          ),
        }}
      >
        {card && (
          <SettingsForm
            key={card.host}
            c={card}
            onSaved={() => {
              setEditing("");
              reload();
            }}
          />
        )}
      </Modal>
      <Modal
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.title ?? ""}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              onClick={() => confirm && void unload(confirm)}
            >
              {confirm?.verb}
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">{confirm?.text}</p>
      </Modal>
    </div>
  );
}

const ROW = "flex justify-between gap-2.5 text-[13px]";

/** What a host's menu does beyond its card (plan 83). */
type HostActs = {
  rename: (host: string, label: string | null) => void;
  command: (host: string) => void;
  remove: (host: string) => void;
};

/** Rename…, Copy command (an added host) and Remove… (greyed on a make-secrets host), A6. */
const planItems = (host: string, label: string | null, app: boolean, acts: HostActs) => ({
  rename: {
    id: "host.rename",
    label: "Rename…",
    icon: Pencil,
    onPick: () => acts.rename(host, label),
  },
  command: app && {
    id: "host.command",
    label: "Copy command",
    icon: Copy,
    onPick: () => acts.command(host),
  },
  remove: {
    id: "host.remove",
    label: "Remove…",
    icon: Trash2,
    danger: true,
    off: app ? undefined : "Set in make-secrets",
    onPick: () => acts.remove(host),
  },
});

/** A card's title (A1): the label, the id small beside it; never cut at normal lengths (it wraps). */
function HostTitle({ host, label }: { host: string; label: string | null }) {
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <h2 className="m-0 font-display text-title [overflow-wrap:anywhere]">{label || host}</h2>
      {label && <span className="mono text-[12px] text-t2">{host}</span>}
    </span>
  );
}

const TILE = {
  mac: "linear-gradient(155deg,#c9ced9,#5b6478)",
  gpu: "linear-gradient(155deg,#7af5d6,#12967f)",
};

/** An added machine before its first runner reports (A1): label and id, its link, Waiting · Joining · Expired, the
 * clock and Copy command. */
function WaitingCard({
  m,
  hosts,
  now,
  acts,
}: {
  m: S<"HostMachine">;
  hosts: S<"Host">[];
  now: number;
  acts: HostActs;
}) {
  const state = joinState(m, hosts, now);
  const items = planItems(m.host, m.label, true, acts);
  const menu = (ev: React.MouseEvent) =>
    openMenu(ev, {
      title: `${m.label || m.host}${m.label ? ` · ${m.host}` : ""}`,
      items: [
        { id: "host.settings", label: "Settings…", icon: Settings2, off: "Offline" },
        items.rename,
        items.command,
        "-",
        { id: "host.unload_all", label: "Unload all…", icon: X, danger: true, off: "Offline" },
        { id: "host.evict_all", label: "Evict all…", icon: X, danger: true, off: "Offline" },
        items.remove,
      ],
    });
  const Icon = m.machine === "mac" ? Monitor : Server;
  const tag = { waiting: "Waiting", joining: "Joining", expired: "Expired", connected: "Offline" }[
    state
  ];
  return (
    <section
      aria-label={`${m.host} ${tag}`}
      onContextMenu={menu}
      className="panel flex min-w-0 flex-col gap-3.5 p-4"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="tile size-10 rounded-[13px] saturate-[.4]"
          style={{ "--tile": m.machine === "mac" ? TILE.mac : TILE.gpu } as React.CSSProperties}
        >
          <Icon size={20} strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-auto flex-col gap-0.5">
          <HostTitle host={m.host} label={m.label} />
          <span className="mono text-[12px] text-t2">
            {m.link === "tunnel" ? "Tunnel" : "Direct"}
          </span>
        </div>
        <span
          className={`tag inline-flex items-center gap-1.5 ${state === "expired" ? "text-bad" : ""}`}
        >
          <span
            className={`size-[7px] rounded-full ${state === "waiting" || state === "joining" ? "bg-warn" : state === "expired" ? "bg-bad" : "bg-t2"}`}
          />
          {tag}
        </span>
        <button type="button" className="mo" aria-label={`More for ${m.host}`} onClick={menu}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="flex items-center gap-2">
        {state === "waiting" && (
          <span className="mono text-[12px] text-t2">
            Expires in {minutesLeft(m.expires_at, now)} min
          </span>
        )}
        <span className="grow" />
        <button type="button" className="chip h-chip-sm" onClick={() => acts.command(m.host)}>
          Copy command
        </button>
      </div>
    </section>
  );
}
const VAL = "mono text-right text-[12px] text-t2";

/** A host's card (S8, M13): no side panel; Settings…, Unload all… and Evict all… from its ⋯ and right-click, each
 * resident component's Pin and Unload… from its own ⋯. */
function HostSection({
  c,
  now,
  owner,
  entryName,
  onPin,
  onConfirm,
  onSettings,
  acts,
}: {
  c: HostCard;
  onSettings: () => void;
  acts: HostActs;
  now: number;
  owner: string;
  entryName: (e: HostEntry) => string;
  onPin: (e: HostEntry) => void;
  onConfirm: (c: Confirm) => void;
}) {
  const mac =
    c.machine?.os === "macos" || (!c.machine && c.envs.some((e) => MAC_RUNTIMES.includes(e.env)));
  const Icon = mac ? Monitor : Server;
  const pct = (gb: number) => (c.budget_gb ? `${Math.min(100, (gb / c.budget_gb) * 100)}%` : "0%");
  const cachedEnvs = c.envs.filter((e) => (e.cached_gb ?? 0) > 0);
  const pending = c.envs.some((e) => e.admin?.unload_pending);
  const off = c.state === "offline" ? "Offline" : undefined;
  const items = planItems(c.host, c.label, c.added === "app", acts);
  const menu = (ev: React.MouseEvent) =>
    openMenu(ev, {
      title: c.label ? `${c.label} · ${c.host}` : c.host,
      items: [
        { id: "host.settings", label: "Settings…", icon: Settings2, onPick: onSettings },
        items.rename,
        items.command,
        "-",
        {
          id: "host.unload_all",
          label: "Unload all…",
          icon: X,
          danger: true,
          off,
          onPick: () => onConfirm(unloadAll(c.host)),
        },
        {
          id: "host.evict_all",
          label: "Evict all…",
          icon: X,
          danger: true,
          off,
          onPick: () => onConfirm(evictAll(c.host)),
        },
        items.remove,
      ],
    });
  return (
    <section
      aria-label={`${c.host} ${machineText(c.machine)}`}
      onContextMenu={menu}
      className="panel flex min-w-0 flex-col gap-3.5 p-4"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="tile size-10 rounded-[13px]"
          style={
            {
              "--tile": mac ? TILE.mac : TILE.gpu,
            } as React.CSSProperties
          }
        >
          <Icon size={20} strokeWidth={1.75} />
        </span>
        <div className="flex min-w-0 flex-auto flex-col gap-0.5">
          <HostTitle host={c.host} label={c.label} />
          <span className="mono text-[12px] text-t2">{machineText(c.machine)}</span>
        </div>
        {c.state === "running" ? (
          <span className="tag inline-flex items-center gap-1.5 bg-[color-mix(in_srgb,var(--a1)_22%,var(--s3))]">
            <span className="size-[7px] rounded-full bg-a1 shadow-[0_0_8px_var(--a1)]" />
            Running
          </span>
        ) : (
          <span className="tag inline-flex items-center gap-1.5">
            <span className="size-[7px] rounded-full bg-t2" />
            {c.state === "idle" ? "Idle" : "Offline"}
          </span>
        )}
        <button type="button" className="mo" aria-label={`More for ${c.host}`} onClick={menu}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {c.envs.map((e) => (
          <span key={e.env} className="tag">
            env {e.env}
          </span>
        ))}
        {c.policy && <span className="tag">{afterRunTag(c.policy.after_run)}</span>}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className={ROW}>
          <span>Memory</span>
          <span className={VAL}>
            {c.used_gb} of {c.budget_gb} GB
          </span>
        </div>
        <div
          role="meter"
          aria-label="Memory used"
          aria-valuemin={0}
          aria-valuemax={c.budget_gb}
          aria-valuenow={c.used_gb}
          className="flex h-3 overflow-hidden rounded-full bg-inset shadow-[inset_0_2px_3px_color-mix(in_srgb,var(--shd)_60%,transparent)]"
        >
          <span className="block h-full bg-a1" style={{ width: pct(c.components_gb) }} />
          <span className="block h-full bg-a2" style={{ width: pct(c.cached_gb) }} />
        </div>
        <div className="flex flex-wrap gap-3 text-[11px] text-t2">
          <span>
            <span className="mr-[5px] inline-block size-2 rounded-[3px] bg-a1" />
            components
          </span>
          {c.cached_gb > 0 && (
            <span>
              <span className="mr-[5px] inline-block size-2 rounded-[3px] bg-a2" />
              cached handles
            </span>
          )}
          {c.policy && (
            <span className="mono">
              reserve {c.policy.reserve_mode === "auto" ? "auto" : `${c.policy.reserve_gb} GB`}
            </span>
          )}
        </div>
      </div>
      {c.run ? (
        <div className="flex flex-col gap-2 rounded-[18px_18px_18px_8px] bg-s2 p-3">
          <div className={ROW}>
            <span className="font-semibold">Current run</span>
            <span className={VAL}>{c.run.run_id.slice(0, 8)}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="tag">env {c.run.env}</span>
            <span className="tag">{c.run.lane}</span>
            <span className="tag">{owner}</span>
            {pending && <span className="tag">unload after this run</span>}
          </div>
          <div className={ROW}>
            <span>
              {c.run.phase ?? c.run.node ?? "Starting"}
              {c.run.step && c.run.of ? ` · step ${c.run.step} of ${c.run.of}` : ""}
            </span>
            <span className={VAL}>
              {c.run.eta_s != null ? `≈ ${duration(c.run.eta_s * 1000)} left` : ""}
            </span>
          </div>
          {c.run.step && c.run.of ? (
            <div
              role="progressbar"
              aria-label="Run progress"
              aria-valuemin={0}
              aria-valuemax={c.run.of}
              aria-valuenow={c.run.step}
              className="flex h-1.5 overflow-hidden rounded-full bg-inset"
            >
              <span
                className="block h-full bg-t1"
                style={{ width: `${(c.run.step / c.run.of) * 100}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-[18px_18px_18px_8px] border border-dashed border-line p-3">
          <div className={ROW}>
            <span className="font-semibold">Current run</span>
            <span className={VAL}>none</span>
          </div>
          <div className={ROW}>
            <span className="text-t2">Idle for</span>
            <span className={VAL}>
              {c.admin?.idle_since ? duration(now - Date.parse(c.admin.idle_since)) : "–"}
            </span>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <h3 className="heading">Resident components</h3>
        {c.entries.map((e, i) => {
          const name = entryName(e);
          const pinned = isPinned(c, e);
          const ref = pinRef(e);
          const baked = e.r.loras?.length ?? 0;
          const why = ref ? undefined : "This baked set cannot be named";
          const unload = () =>
            ref &&
            onConfirm({
              host: c.host,
              title: `Unload ${name}?`,
              text: `${e.env} unloads it${pinned ? " even though it is pinned; the pin stays set" : ""}. A running run finishes first.`,
              body: { entries: [ref] },
              verb: "Unload",
            });
          const rowMenu = (ev: React.MouseEvent) => {
            ev.stopPropagation(); // not the card's menu
            openMenu(ev, {
              title: name,
              items: [
                {
                  id: "host.component.pin",
                  label: pinned ? "Unpin" : "Pin",
                  icon: pinned ? PinOff : Pin,
                  off: why,
                  onPick: () => onPin(e),
                },
                "-",
                {
                  id: "host.component.unload",
                  label: "Unload…",
                  icon: X,
                  danger: true,
                  off: why,
                  onPick: unload,
                },
              ],
            });
          };
          return (
            <div
              key={i}
              onContextMenu={rowMenu}
              className="flex min-h-11 items-center gap-2.5 rounded-[14px_14px_14px_6px] bg-s2 py-1.5 pr-2 pl-3"
            >
              <div className="flex min-w-0 flex-auto flex-col">
                <b className="truncate text-[13px] font-semibold">{name}</b>
                <small className="mono truncate text-[11px] text-t2">
                  {e.env} · {e.r.precision}
                  {e.r.compute && e.r.compute !== "float32" && ` · ${e.r.compute}`}
                  {e.r.device === "cpu" ? " · host RAM" : ""}
                  {baked ? ` · ${baked} LoRA${baked === 1 ? "" : "s"} baked` : ""}
                  {e.r.pinned_why === "in_use" ? " · in use" : ""}
                  {e.r.last_used ? ` · used ${ago(e.r.last_used, now)}` : ""}
                </small>
              </div>
              {pinned && <span className="tag">pinned</span>}
              <span className="mono w-16 shrink-0 text-right text-meta text-t2">
                {e.r.gb.toFixed(1)} GB
              </span>
              <button
                type="button"
                className="mo"
                aria-label={`More for ${name}`}
                onClick={rowMenu}
              >
                <MoreHorizontal size={16} aria-hidden />
              </button>
            </div>
          );
        })}
        {cachedEnvs.map((e) => (
          <div
            key={`cached-${e.env}`}
            className="flex min-h-11 items-center gap-2.5 rounded-[14px_14px_14px_6px] bg-s2 py-1.5 pr-2 pl-3"
          >
            <div className="flex min-w-0 flex-auto flex-col">
              <b className="truncate text-[13px] font-semibold">Cached handles</b>
              <small className="mono truncate text-[11px] text-t2">{e.env} · evicted first</small>
            </div>
            <span className="mono w-16 shrink-0 text-right text-meta text-t2">
              {e.cached_gb!.toFixed(1)} GB
            </span>
            <button
              type="button"
              className="mo"
              aria-label={`Unload cached handles of ${e.env}`}
              onClick={() =>
                onConfirm({
                  host: c.host,
                  title: `Unload cached handles of ${e.env}?`,
                  text: "Components stay.",
                  body: { cached_env: e.env },
                  verb: "Unload",
                })
              }
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
        {!c.entries.length && !cachedEnvs.length && (
          <p className="m-0 text-[13px] text-t2">Nothing loaded.</p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button type="button" className="chip h-chip-sm" onClick={onSettings}>
          Settings…
        </button>
        <button
          type="button"
          className="chip h-chip-sm"
          disabled={c.state === "offline"}
          onClick={() => onConfirm(unloadAll(c.host))}
        >
          Unload all…
        </button>
        <span className="grow" />
        <span className={VAL} title="Heartbeat">
          {ago(c.heartbeat, now)}
        </span>
      </div>
    </section>
  );
}

/** A host's settings (M14): the memory budget, what stays loaded after a run, the idle timeout and its envs;
 * Save applies them, its runners pick them up between runs. */
function SettingsForm({ c, onSaved }: { c: HostCard; onSaved: () => void }) {
  const [draft, setDraft] = useState(() => settingsOf(c));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (p: Partial<S<"HostSettingsPut">>) => setDraft((d) => ({ ...d, ...p }));
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await ok(
        api.PUT("/v1/studio/admin/hosts/{host}/settings", {
          params: { path: { host: c.host } },
          body: draft,
        }),
      );
      setError("");
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  const reserveMax = Math.max(32, draft.reserve_gb);
  return (
    <form id="host-settings" onSubmit={save} className="flex flex-col gap-4" aria-busy={busy}>
      <span className="mono -mt-2 text-meta text-t2">{deviceLine(c)}</span>
      <div className="flex flex-col gap-1.5">
        <span className="label flex items-center">
          Memory budget
          <Info>
            Automatic uses the macOS GPU memory limit when one is set, else RAM minus the default
            reserve. On an NVIDIA host it is VRAM minus the default reserve. Custom is physical
            memory minus the reserve you set. Both are also checked against live system memory
            pressure.
          </Info>
        </span>
        <div className="seg self-start" role="group" aria-label="Memory budget">
          {(["auto", "custom"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={draft.reserve_mode === m}
              onClick={() => change({ reserve_mode: m })}
            >
              {m === "auto" ? "Automatic" : "Custom"}
            </button>
          ))}
        </div>
        {draft.reserve_mode === "auto" ? (
          <div className={ROW}>
            <span className="text-t2">Budget</span>
            <span className={VAL}>{autoBudget(c)}</span>
          </div>
        ) : (
          <>
            <label htmlFor="h-reserve" className="label pt-1.5">
              Memory reserve, GB
            </label>
            <div className="flex items-center gap-2.5">
              <Range
                id="h-reserve"
                min={0}
                max={reserveMax}
                step={0.5}
                value={draft.reserve_gb}
                onChange={(e) => change({ reserve_gb: +e.target.value })}
                className="min-w-0 flex-auto accent-[var(--a1)]"
              />
              <span className="mono shrink-0 text-meta">{draft.reserve_gb} GB</span>
            </div>
            <div className={ROW}>
              <span className="text-t2">Budget</span>
              <span className={VAL}>{c.budget_gb} GB</span>
            </div>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="label flex items-center">
          After run
          <Info>
            Unload stops the worker processes, the only way to guarantee memory goes back to the
            system. Keep warm leaves components loaded until memory is needed or the idle timeout
            passes. Pinned only keeps pinned components and unloads the rest.
          </Info>
        </span>
        <div className="seg self-start" role="group" aria-label="After run">
          {AFTER_RUN.map(([v]) => (
            <button
              key={v}
              type="button"
              aria-pressed={draft.after_run === v}
              onClick={() => change({ after_run: v })}
            >
              {AFTER_SHORT[v]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 pt-1">
          <label htmlFor="h-idle" className="label">
            Idle
          </label>
          <input
            id="h-idle"
            className="in mono w-[90px]"
            type="number"
            min={0}
            max={1440}
            value={draft.idle_unload_min}
            onChange={(e) =>
              change({
                idle_unload_min: Math.min(1440, Math.max(0, Math.round(+e.target.value || 0))),
              })
            }
          />
          <span className="text-ui text-t2">min (0 = never)</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="label">Envs</span>
        {c.envs.map((e) => (
          <div key={e.env} className={ROW}>
            <span>{e.env}</span>
            <span className={VAL}>
              {e.state === "offline" ? "offline" : "worker up"}
              {e.memory ? ` · ${e.memory.used_gb} GB` : ""}
            </span>
          </div>
        ))}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
    </form>
  );
}

const AFTER_SHORT: Record<string, string> = {
  unload: "Unload",
  keep_warm: "Keep warm",
  keep_pinned: "Pinned only",
};
