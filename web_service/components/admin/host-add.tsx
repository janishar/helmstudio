"use client";
// Plan 83 · Add a machine (docs/mock/Hosts.dc.html A2-A10): the dialog (name, label, Link and Machine chips, SSH for
// a tunnel; then the one-time command, its status and clock), Rename host, Remove confirm and the header's Link chip.
// The status follows the Hosts screen's own poll (HostList.machines and the hosts keys).
import { useState } from "react";
import { Check, Clock } from "lucide-react";
import { ErrorNote, Modal } from "@/components/kit";
import { ChipPop } from "@/components/magic/request";
import { api, message, ok, okOr, type S } from "@/lib/api";
import { desktop } from "@/lib/desktop";
import { gpuLine, joinState, minutesLeft, nameError } from "@/lib/hosts";

type Machine = S<"HostMachine">;
type Command = S<"HostCommand">;

const copy = (text: string) => void navigator.clipboard?.writeText(text).catch(() => undefined);

/** Closes the popover a choice sits in. */
const closePop = (e: React.MouseEvent) =>
  (e.currentTarget.closest("[popover]") as HTMLElement | null)?.hidePopover?.();

/** A command to paste (design system `cmd`): its label line with a tag, the text, Copy; expired: struck, no Copy. */
export function CommandBlock({
  label,
  tag,
  text,
  off,
}: {
  label?: string;
  tag?: string;
  text: string;
  off?: boolean;
}) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <span className="flex items-center gap-2 text-[12px] text-t2">
          {label}
          {tag && <span className="tag">{tag}</span>}
        </span>
      )}
      <div className={`hcmd ${off ? "off" : ""}`}>
        <code>{text}</code>
        {!off && (
          <button
            type="button"
            className="chip h-chip-sm"
            onClick={() => {
              copy(text);
              setDone(true);
              setTimeout(() => setDone(false), 1500);
            }}
          >
            {done ? "Copied" : "Copy"}
          </button>
        )}
      </div>
    </div>
  );
}

/** One choice in a chip's popup: a tick, its name, a mono line under it, or greyed with its reason. */
function Opt({
  on,
  name,
  sub,
  why,
  pick,
}: {
  on: boolean;
  name: string;
  sub?: string;
  why?: string;
  pick: () => void;
}) {
  return (
    <button
      type="button"
      className="hopt"
      aria-pressed={on}
      aria-disabled={why ? true : undefined}
      title={why}
      onClick={(e) => {
        if (why) return;
        pick();
        closePop(e);
      }}
    >
      <span className="w-3.5 text-a1">{on ? "✓" : ""}</span>
      <span className="flex min-w-0 flex-auto flex-col">
        {name}
        {sub && <span className="mono truncate text-[11px] text-t2">{sub}</span>}
      </span>
      {why && <span className="text-[11px] text-t2">{why}</span>}
    </button>
  );
}

const MACHINE = { nvidia: "NVIDIA", mac: "Mac" } as const;
const TAG = { nvidia: "Linux · WSL2", mac: "Mac" } as const;

/** The Add a machine dialog. `start`: a command just made from a host's Copy command (opens at step 2). */
export function AddMachine({
  open,
  onClose,
  start,
  hosts,
  machines,
  link,
  now,
  onChange,
}: {
  open: boolean;
  onClose: () => void;
  start: Command | null;
  hosts: S<"Host">[];
  machines: Machine[];
  link: string | null;
  now: number;
  /** a host was added or a command made: read the hosts now */
  onChange: () => void;
}) {
  const [cmd, setCmd] = useState<Command | null>(start);
  const [was, setWas] = useState(start);
  if (was !== start) {
    setWas(start);
    setCmd(start);
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a machine"
      heading={
        <>
          Add a machine
          {cmd && (
            <span className="mono ml-2 text-[12px] font-normal text-t2">{cmd.host.host}</span>
          )}
        </>
      }
      width="w-[min(92vw,520px)]"
    >
      <div className="hadd">
        <AddBody {...{ cmd, setCmd, hosts, machines, link, now, onChange, onClose }} />
      </div>
    </Modal>
  );
}

function AddBody({
  cmd,
  setCmd,
  hosts,
  machines,
  link,
  now,
  onChange,
  onClose,
}: {
  cmd: Command | null;
  setCmd: (c: Command) => void;
  hosts: S<"Host">[];
  machines: Machine[];
  link: string | null;
  now: number;
  onChange: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"tunnel" | "direct">("tunnel");
  const [machine, setMachine] = useState<"nvidia" | "mac">("nvidia");
  const [ssh, setSsh] = useState("");
  const [port, setPort] = useState("22");
  const [taken, setTaken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ids = [...hosts.map((h) => h.host), ...machines.map((m) => m.host)];
  const bad = taken === name && name ? "Name taken" : nameError(name, ids);
  const sshOk = /^[A-Za-z0-9._-]+@[A-Za-z0-9.:_-]+$/.test(ssh) && +port >= 1 && +port <= 65535;
  const can = !!name && !bad && (kind === "direct" || sshOk) && !busy;

  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (!can) return;
    setBusy(true);
    try {
      const r = await okOr(
        api.POST("/v1/studio/admin/hosts", {
          body: {
            name,
            label: label.trim() || null,
            machine,
            link: kind,
            ...(kind === "tunnel" && { ssh: { target: ssh, port: +port } }),
          },
        }),
        409,
      );
      setError("");
      if (!r) return setTaken(name);
      setCmd(r);
      onChange();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  async function again(m: Machine) {
    try {
      setCmd(
        await ok(
          api.POST("/v1/studio/admin/hosts/{host}/command", {
            params: { path: { host: m.host } },
            body: { link: m.link, ...(m.ssh && { ssh: m.ssh }) },
          }),
        ),
      );
      setError("");
      onChange();
    } catch (err) {
      setError(message(err));
    }
  }

  if (cmd) {
    const m = machines.find((x) => x.host === cmd.host.host) ?? cmd.host;
    // the clock is this command's own (a newer poll may still hold the old token's)
    const live = { ...m, expires_at: cmd.expires_at };
    const state = joinState(live, hosts, now);
    const left = minutesLeft(cmd.expires_at, now);
    return (
      <form
        className="flex flex-col gap-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (state === "expired") void again(m);
          else onClose();
        }}
      >
        <CommandBlock
          label={`On ${cmd.host.host}`}
          tag={TAG[cmd.host.machine]}
          text={cmd.command}
          off={state === "expired"}
        />
        {cmd.stack_command && state !== "expired" && (
          <CommandBlock label="On this machine" text={cmd.stack_command} />
        )}
        <div role="status" className={`hjs ${state}`}>
          {state === "connected" ? (
            <>
              <span className="hck" aria-hidden>
                <Check size={12} strokeWidth={3} />
              </span>
              <b>Connected</b>
              <span className="mono text-[12px] text-t2">{gpuLine(hosts, cmd.host.host)}</span>
            </>
          ) : state === "expired" ? (
            <>
              <Clock size={16} aria-hidden />
              Command expired
            </>
          ) : (
            <>
              <i
                aria-hidden
                className="spin size-3.5 rounded-full border-2 border-s5 border-t-a1"
              />
              {state === "joining" ? "Joining…" : "Waiting for the machine…"}
            </>
          )}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="mfoot">
          {(state === "waiting" || state === "joining") && (
            <span className="mfoot-st">Expires in {left} min</span>
          )}
          <span className="grow" />
          {state === "expired" && (
            <button type="button" className="ghost h-key" onClick={onClose}>
              Close
            </button>
          )}
          <button type="submit" className="key h-key px-[18px]">
            {state === "expired" ? "New command" : "Done"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className="flex flex-col gap-3.5" onSubmit={make} aria-busy={busy}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="am-name" className="label">
          Name
        </label>
        <input
          id="am-name"
          className={`in mono ${bad ? "shadow-[inset_0_0_0_1px_var(--bad)]" : ""}`}
          value={name}
          maxLength={16}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!bad}
          aria-describedby={bad ? "am-name-e" : undefined}
          onChange={(e) => setName(e.target.value.toLowerCase())}
        />
        {bad && (
          <span id="am-name-e" className="text-[12px] text-bad">
            {bad}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="am-label" className="label">
          Label
        </label>
        <input
          id="am-label"
          className="in"
          value={label}
          maxLength={40}
          placeholder="Optional"
          onChange={(e) => setLabel(e.target.value)}
        />
      </div>
      {kind === "tunnel" && (
        <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2.5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="am-ssh" className="label">
              SSH
            </label>
            <input
              id="am-ssh"
              className="in mono"
              value={ssh}
              placeholder="user@address"
              spellCheck={false}
              onChange={(e) => setSsh(e.target.value.trim())}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="am-port" className="label">
              Port
            </label>
            <input
              id="am-port"
              className="in mono"
              inputMode="numeric"
              value={port}
              onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))}
            />
          </div>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        {/* the popups open under the foot, outside the dialog: they never cover a field (owner, A2) */}
        <ChipPop label="Link" value={kind === "tunnel" ? "Tunnel" : "Direct"} width={250} below>
          <Opt on={kind === "tunnel"} name="Tunnel" pick={() => setKind("tunnel")} />
          <Opt
            on={kind === "direct"}
            name="Direct"
            sub={link ?? undefined}
            why={link ? undefined : "No link set"}
            pick={() => setKind("direct")}
          />
        </ChipPop>
        <ChipPop label="Machine" value={MACHINE[machine]} width={220} below>
          <Opt
            on={machine === "nvidia"}
            name="NVIDIA · Linux/WSL2"
            pick={() => setMachine("nvidia")}
          />
          <Opt on={machine === "mac"} name="Mac" pick={() => setMachine("mac")} />
        </ChipPop>
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="key h-key px-[18px]" disabled={!can}>
          Make command
        </button>
      </div>
    </form>
  );
}

/** Rename host (A7): the label only, the id read-only beside it. Blank = no label. */
export function RenameHost({
  host,
  label,
  onClose,
  onSaved,
}: {
  host: string | null;
  label: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Modal open={!!host} onClose={onClose} title="Rename host" width="w-[min(92vw,400px)]">
      {host && (
        <RenameForm key={host} host={host} label={label} onClose={onClose} onSaved={onSaved} />
      )}
    </Modal>
  );
}

function RenameForm({
  host,
  label,
  onClose,
  onSaved,
}: {
  host: string;
  label: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [text, setText] = useState(label ?? "");
  const [error, setError] = useState("");
  async function save(e: React.FormEvent) {
    e.preventDefault();
    try {
      await ok(
        api.PATCH("/v1/studio/admin/hosts/{host}", {
          params: { path: { host } },
          body: { label: text.trim() || null },
        }),
      );
      onSaved();
    } catch (err) {
      setError(message(err));
    }
  }
  return (
    <form onSubmit={save} className="flex flex-col gap-3.5">
      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-2.5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rh-id" className="label">
            Id
          </label>
          <input id="rh-id" className="in mono text-t2" value={host} readOnly />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="rh-label" className="label">
            Label
          </label>
          <input
            id="rh-label"
            className="in"
            value={text}
            maxLength={40}
            autoFocus
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="key h-key px-[18px]">
          Save
        </button>
      </div>
    </form>
  );
}

/** Remove lab? (A8): immediate; its login and storage key stop. */
export function RemoveHost({
  host,
  onClose,
  onRemoved,
}: {
  host: string | null;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const [error, setError] = useState("");
  async function remove() {
    try {
      await ok(api.DELETE("/v1/studio/admin/hosts/{host}", { params: { path: { host: host! } } }));
      setError("");
      onRemoved();
    } catch (err) {
      setError(message(err));
    }
  }
  return (
    <Modal
      open={!!host}
      onClose={() => {
        setError("");
        onClose();
      }}
      title={`Remove ${host}?`}
      width="w-[min(92vw,420px)]"
      foot={{
        actions: (
          <button type="button" className="danger h-key px-[18px]" onClick={() => void remove()}>
            Remove
          </button>
        ),
      }}
    >
      <p className="m-0 text-ui">Its login and storage key stop now.</p>
      {error && <ErrorNote>{error}</ErrorNote>}
    </Modal>
  );
}

/** The Hosts header's Link chip (A10): the address a Direct machine dials. The Mac app saves it (and restarts Kong and
 * storage); a compose stack shows its make line. */
export function LinkChip({ link, onSaved }: { link: string | null; onSaved: () => void }) {
  const [addr, setAddr] = useState(link ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const app = desktop()?.setLink;
  async function set(a: string | null) {
    setBusy(true);
    try {
      await app!(a);
      setError("");
      onSaved();
    } catch {
      setError("Didn't save");
    } finally {
      setBusy(false);
    }
  }
  const a = addr.trim();
  return (
    <ChipPop
      label="Link"
      value=""
      width={340}
      area="bottom span-left"
      className="hlink"
      chip={{ className: "chip h-chip-sm", body: `Link: ${link ?? "off"}` }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="hl-addr" className="label">
          Address
        </label>
        <input
          id="hl-addr"
          className="in mono"
          value={addr}
          placeholder="tailnet name or LAN IP"
          spellCheck={false}
          onChange={(e) => setAddr(e.target.value)}
        />
      </div>
      <span className="mono text-[12px] text-t2">4443 NATS · TLS</span>
      <span className="mono text-[12px] text-t2">8334 Storage · TLS</span>
      {app ? (
        <span className="text-[12px] text-warn">Restarts Kong and storage</span>
      ) : (
        <CommandBlock text={`make up STACK_LINK=${a}`} />
      )}
      {error && <span className="text-[12px] text-bad">{error}</span>}
      <div className="flex items-center justify-end gap-2">
        {(link || !app) && (
          <button
            type="button"
            className="ghost h-9"
            disabled={busy}
            onClick={() => (app ? void set(null) : setAddr(""))}
          >
            Turn off
          </button>
        )}
        {app && (
          <button
            type="button"
            className="key h-9 px-4"
            disabled={busy || !a || a === link}
            onClick={() => void set(a)}
          >
            Save
          </button>
        )}
      </div>
    </ChipPop>
  );
}
