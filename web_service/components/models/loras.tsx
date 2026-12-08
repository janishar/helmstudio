"use client";
// Models › LoRAs (docs/mock/ModelsLoras.dc.html; plan 62 P5 RedesignHubSystem S7, ModelsSystem M10): the library as
// rows under Yours · Shared with their counts. Yours: upload (the picker's signed-PUT upload with progress), the quota,
// rename and delete; shared: the files on the hosts' disks (the header's host filter), which an admin deletes from one
// host at a time. Each row's ⋯ and right-click hold its menu.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { EmptyState, Skeleton, ErrorNote, Info, Modal } from "@/components/kit";
import { UploadTile } from "@/components/create/loras";
import { api, message, ok, type S } from "@/lib/api";
import { when } from "@/lib/format";
import { useHydrated } from "@/lib/hydrated";
import {
  deleteLora,
  lorasError,
  lorasUsage,
  patchLoras,
  reloadLoras,
  renameLora,
  useLoras,
} from "@/lib/lora-library";
import { libraryLine, quotaText, sizeText, uploadLora, type UploadState } from "@/lib/loras";

type Lora = S<"Lora">;

export function LorasTab({
  header,
  admin,
  hosts,
  host,
}: {
  header: ReactNode;
  admin: boolean;
  hosts: S<"ModelHost">[];
  host: string;
}) {
  const library = useLoras();
  useEffect(() => void reloadLoras(), []);
  const usage = lorasUsage();
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState("");
  const [view, setView] = useState<"mine" | "shared">("mine");
  const [uploads, setUploads] = useState<{ key: number; state: UploadState }[]>([]);
  const [deleting, setDeleting] = useState<Lora | null>(null);
  // a shared tile's Delete from host… (right-click): the panel's own confirm
  const [hostAsk, setHostAsk] = useState(0);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = (l: Lora) => words.every((w) => l.name.toLowerCase().includes(w));
  const mine = (library ?? []).filter((l) => l.source === "mine" && match(l));
  const shared = (library ?? []).filter(
    (l) => l.source === "shared" && (!host || l.hosts.includes(host)) && match(l),
  );
  const lora = library?.find((l) => l.id === picked) ?? (view === "mine" ? mine[0] : shared[0]);

  function upload(files: File[]) {
    for (const file of files) {
      const key = ++seq.current;
      setUploads((u) => [...u, { key, state: { phase: "sending", name: file.name, progress: 0 } }]);
      void uploadLora(file, (state) => {
        if (state.phase === "done") {
          setUploads((u) => u.filter((x) => x.key !== key));
          patchLoras(state.lora);
          setPicked(state.lora.id);
          void reloadLoras();
        } else if (state.phase === "failed" && state.id) {
          setUploads((u) => u.filter((x) => x.key !== key));
          void reloadLoras();
        } else setUploads((u) => u.map((x) => (x.key === key ? { key, state } : x)));
      });
    }
  }
  async function remove(l: Lora) {
    try {
      await deleteLora(l);
      setDeleting(null);
      setError("");
      void reloadLoras();
    } catch (e) {
      setDeleting(null);
      setError(message(e));
    }
  }

  const rename = (l: Lora) => {
    setPicked(l.id);
    setTimeout(() => nameInput.current?.focus(), 0);
  };
  // ModelsSystem M10: yours Rename and Delete…; shared, an admin's Delete from host…, anyone's Copy name
  const menu = (l: Lora): Item[] =>
    l.source === "mine"
      ? [
          { id: "lora.rename", label: "Rename", icon: Pencil, onPick: () => rename(l) },
          "-",
          {
            id: "lora.delete",
            label: "Delete…",
            icon: Trash2,
            danger: true,
            onPick: () => setDeleting(l),
          },
        ]
      : admin && l.hosts.length
        ? [
            {
              id: "lora.delete_from_host",
              label: "Delete from host…",
              icon: Trash2,
              danger: true,
              off: l.prefused ? `Part of ${l.prefused} (pre-fused)` : undefined,
              onPick: () => {
                setPicked(l.id);
                setHostAsk((n) => n + 1);
              },
            },
          ]
        : [
            {
              id: "lora.copy_name",
              label: "Copy name",
              icon: Copy,
              onPick: () => void navigator.clipboard?.writeText(l.name),
            },
          ];
  // S7: a LoRA's row (name, its line, ⋯); the picked one on s3
  const row = (l: Lora) => {
    const open = (e: React.MouseEvent) => {
      const items = menu(l);
      if (items.length && openMenu(e, { title: l.name, items })) setPicked(l.id);
    };
    return (
      <li
        key={l.id}
        aria-current={l.id === lora?.id || undefined}
        onContextMenu={open}
        className={l.state === "ready" ? "" : "opacity-50"}
      >
        <button
          type="button"
          aria-pressed={l.id === lora?.id}
          className="flex min-w-0 flex-auto flex-col items-start gap-0.5 text-left"
          onClick={() => setPicked(l.id)}
        >
          <b className="truncate font-semibold">{l.name}</b>
          <span className="mono truncate text-meta text-t2">{libraryLine(l)}</span>
        </button>
        <button type="button" className="mo" aria-label={`More for ${l.name}`} onClick={open}>
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </li>
    );
  };
  const shown = view === "mine" ? mine : shared;
  return (
    <>
      <main id="main" className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pt-4 pb-6">
        {header}
        <div className="flex flex-wrap items-center gap-2.5">
          <div role="tablist" aria-label="LoRAs" className="seg">
            {(
              [
                ["mine", "Yours", mine.length],
                ["shared", "Shared", shared.length],
              ] as const
            ).map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={view === id}
                onClick={() => setView(id)}
              >
                {label} {library ? n : "–"}
              </button>
            ))}
          </div>
          {view === "mine" && usage && (
            <span className="mono text-meta text-t2">{quotaText(usage)}</span>
          )}
          <Info>
            {view === "mine"
              ? "Your uploads: only you can use them, and any host fetches one the first time it runs. At most 50 LoRAs and 20 GB per person, 2 GB each."
              : "Files under each host's models root, in loras/ or a model's loras/ folder, usable by everyone. A file copied in by hand appears within a minute. Only admins delete them, one host at a time."}
          </Info>
          <div className="grow" />
          <label htmlFor="l-q" className="sr-only">
            Search names
          </label>
          <input
            id="l-q"
            type="search"
            placeholder="Search names"
            className="in h-chip-sm w-[200px]"
            value={q}
            maxLength={80}
            onChange={(e) => setQ(e.target.value)}
          />
          <button
            type="button"
            className="key h-chip-sm px-4 text-ui"
            onClick={() => fileInput.current?.click()}
          >
            Upload .safetensors
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".safetensors"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files) upload(Array.from(e.target.files));
              e.target.value = "";
            }}
          />
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        {library === null &&
          (lorasError() ? (
            <ErrorNote onRetry={() => void reloadLoras()}>{lorasError()}</ErrorNote>
          ) : (
            <Skeleton />
          ))}
        {view === "mine" && uploads.length > 0 && (
          <ul
            aria-label="Uploads"
            className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-0"
          >
            {uploads.map(({ key, state }) => (
              <UploadTile
                key={`u${key}`}
                u={state}
                onDismiss={() => setUploads((x) => x.filter((y) => y.key !== key))}
              />
            ))}
          </ul>
        )}
        {library && !shown.length ? (
          <EmptyState>
            {q || (view === "shared" && host)
              ? "No match"
              : view === "mine"
                ? "No LoRAs yet"
                : "No shared LoRAs"}
          </EmptyState>
        ) : (
          <ul aria-label={view === "mine" ? "Your LoRAs" : "Shared LoRAs"} className="rows">
            {shown.map(row)}
          </ul>
        )}
      </main>
      {lora && (
        <LoraPanel
          key={lora.id}
          l={lora}
          admin={admin}
          hosts={hosts}
          nameInput={nameInput}
          onDelete={() => setDeleting(lora)}
          hostAsk={hostAsk}
        />
      )}
      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? ""}?`}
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
        <p className="m-0 text-ui text-t2">Takes keep it in their settings.</p>
      </Modal>
    </>
  );
}

const ROW = "flex justify-between gap-2.5 text-[13px]";
const VAL = "mono min-w-0 text-right text-[12px] break-all text-t2";

/** The selected LoRA: its details and hosts; yours: rename and delete; shared, for admins: delete from a host. */
function LoraPanel({
  l,
  admin,
  hosts,
  nameInput,
  onDelete,
  hostAsk = 0,
}: {
  l: Lora;
  admin: boolean;
  hosts: S<"ModelHost">[];
  nameInput: React.RefObject<HTMLInputElement | null>;
  onDelete: () => void;
  /** the tile's right-click Delete from host…: each new count opens the confirm */
  hostAsk?: number;
}) {
  const hydrated = useHydrated();
  const [name, setName] = useState(l.name);
  const [target, setTarget] = useState(l.hosts[0] ?? "");
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const mine = l.source === "mine";
  const [asked, setAsked] = useState(hostAsk);
  if (hostAsk !== asked) {
    setAsked(hostAsk);
    setConfirm(true);
  }
  async function rename() {
    try {
      await renameLora(l.id, name.trim());
      setError("");
      setNotice("Renamed.");
    } catch (e) {
      setError(message(e));
    }
  }
  async function removeFromHost() {
    setConfirm(false);
    try {
      const j = await ok(
        api.DELETE("/v1/studio/admin/loras/{lora_id}", {
          params: { path: { lora_id: l.id }, query: { host: target } },
        }),
      );
      setError("");
      setNotice(`Delete queued on ${j.host}; the library drops it within a minute.`);
    } catch (e) {
      setError(message(e));
    }
  }
  const details: [string, string][] = [
    ["Fits", l.family],
    ["Rank", l.rank ? String(l.rank) : "–"],
    ["Size", sizeText(l.size_bytes)],
    ["Key style", l.key_style ?? "–"],
    ["Licence", l.licence ?? "none named"],
    ["Added", hydrated ? when(l.created_at) : ""],
  ];
  return (
    <aside
      aria-label="Selected LoRA"
      className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-[18px] px-[18px] pt-4 pb-6 md:ml-0"
    >
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-base leading-5 font-bold break-words">{l.name}</h2>
        <span className="mono text-[12px] text-t2">
          {mine ? "yours" : "shared"} · {l.state}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="heading">Details</h3>
        {details.map(([k, v]) => (
          <div key={k} className={ROW}>
            <span>{k}</span>
            <span className={VAL}>{v}</span>
          </div>
        ))}
        {l.reason && <p className="m-0 text-[12px] text-bad">rejected: {l.reason}</p>}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="heading flex items-center">
          Hosts
          <Info>
            Shared: the hosts that have the file. Yours: none, any host fetches it the first time it
            runs.
          </Info>
        </h3>
        {mine ? (
          <div className={ROW}>
            <span>any host</span>
            <span className={VAL}>fetched on first use</span>
          </div>
        ) : (
          l.hosts.map((h) => (
            <div key={h} className={ROW}>
              <span>{h}</span>
              <span className={VAL}>has the file</span>
            </div>
          ))
        )}
      </div>
      {notice && (
        <p role="status" className="m-0 text-[12px] text-t2">
          {notice}
        </p>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {mine && (
        <div className="mt-auto flex flex-col gap-2">
          <label htmlFor="l-name" className="label">
            Name
          </label>
          <input
            id="l-name"
            ref={nameInput}
            className="in"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && name.trim() && void rename()}
          />
          <button
            type="button"
            className="act justify-center disabled:opacity-50"
            disabled={!name.trim() || name.trim() === l.name}
            onClick={() => void rename()}
          >
            Rename
          </button>
          <button
            type="button"
            className="act justify-center disabled:opacity-50 text-a2"
            onClick={onDelete}
          >
            Delete
          </button>
        </div>
      )}
      {!mine && admin && (
        <div className="mt-auto flex flex-col gap-2">
          <h3 className="heading flex items-center">
            Admin · shared LoRA
            <Info>
              Removes its file from one host&apos;s disk. Refused while it is baked into a loaded
              component, part of a model&apos;s weights, or named by a queued or running run there.
            </Info>
          </h3>
          <label htmlFor="l-target" className="label">
            Host
          </label>
          <select
            id="l-target"
            className="in"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            {l.hosts.map((h) => (
              <option key={h} value={h}>
                {h}
                {hosts.find((x) => x.host === h)?.live === false ? " (offline)" : ""}
              </option>
            ))}
          </select>
          {l.prefused ? (
            <p className="m-0 text-[12px] text-t2">
              Part of {l.prefused} (pre-fused): delete the model instead.
            </p>
          ) : (
            <button
              type="button"
              className="act justify-center disabled:opacity-50 text-a2"
              disabled={!target}
              onClick={() => setConfirm(true)}
            >
              Delete from host
            </button>
          )}
        </div>
      )}
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete ${l.name} from ${target}?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key px-[18px]"
              onClick={() => void removeFromHost()}
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">Removed for everyone on {target}.</p>
      </Modal>
    </aside>
  );
}
