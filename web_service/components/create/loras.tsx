"use client";
// The LoRA stack's rows editor (docs/mock/Main.dc.html, the inspector's LoRA section; docs/mock/LoraPicker.dc.html):
// one card per row (name, strength slider over the schema's range, the mode as a toggle), remove, reorder by drag or
// Alt + arrows, the problem of each row; "Add LoRA" opens the picker: shared and own LoRAs, those that do not fit the
// family greyed with the reason, upload of an own .safetensors with progress, rename and delete with confirm.
// Generic: it reads the rows param's item schema (a `Lora` field, a float, an enum), nothing of one family.
import { useEffect, useRef, useState } from "react";
import { Pencil, Plus, Trash2, Upload as UploadIcon, X } from "lucide-react";
import { key, openMenu, type Item } from "@/components/context-menu";
import { useMenuTools } from "@/components/assistant/tools";
import { Skeleton, ErrorNote, Modal } from "@/components/kit";
import {
  Pic,
  Tile,
  TileMore,
  useUndoDelete,
  VisualPicker,
} from "@/components/create/visual-picker";
import { message, type S } from "@/lib/api";
import {
  deleteLora,
  lorasError,
  patchLoras,
  reloadLoras,
  renameLora,
  useLoras,
} from "@/lib/lora-library";
import {
  addRows,
  clampStrength,
  fitReason,
  modeOf,
  rowIds,
  rowIssues,
  strengthCaption,
  strengthOf,
  tileLine,
  uploadLora,
  type UploadState,
} from "@/lib/loras";
import { move } from "@/lib/refs";
import { choosable } from "@/lib/video";
import { Range } from "@/components/range";

type Row = S<"RowItem">;

/** The rows of one stack param: cards, Add LoRA and the picker. `pick` opens the picker (the graph card's Add LoRA). */
export function LoraRows({
  param,
  family,
  rows,
  onRows,
  error,
  pick = false,
  onPickClosed,
}: {
  param: S<"ParamSchema">;
  family: string | null;
  rows: Row[];
  onRows: (rows: Row[]) => void;
  error?: string;
  pick?: boolean;
  onPickClosed?: () => void;
}) {
  const library = useLoras();
  const [picking, setPicking] = useState(false);
  const open = picking || pick;
  const ids = rowIds(param, rows);
  const issues = rowIssues(param, rows, library, family);
  const strength = strengthOf(param);
  // a one-value mode (a stack that only bakes) is not a choice: not drawn
  const mode = choosable(modeOf(param)?.[1]) ? modeOf(param) : undefined;
  const max = param.max ?? 8;
  const list = useRef<HTMLOListElement>(null);
  const dragFrom = useRef<number | null>(null);
  const focusRow = (i: number) =>
    requestAnimationFrame(() =>
      list.current?.querySelectorAll<HTMLElement>(":scope > li")[i]?.focus(),
    );
  const setRow = (i: number, patch: Row) =>
    onRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onRows(rows.filter((_, j) => j !== i));

  return (
    <>
      {rows.length > 0 && (
        <ol
          ref={list}
          aria-label="LoRAs, in order"
          className="m-0 grid list-none grid-cols-2 gap-2 p-0"
        >
          {rows.map((r, i) => {
            const l = library?.find((x) => x.id === ids[i]);
            const name = l?.name ?? (ids[i] ? `LoRA ${ids[i].slice(0, 8)}` : "no LoRA");
            const s = strength ? clampStrength(Number(r[strength[0]]), strength[1]) : null;
            const m = mode && String(r[mode[0]] ?? mode[1].default);
            const issue = issues[i];
            const sid = `lora-${param.name}-${i}`;
            return (
              <li
                key={ids[i] || i}
                tabIndex={0}
                draggable
                aria-label={`${i + 1}: ${name}`}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Delete"
                onDragStart={(e) => {
                  dragFrom.current = i;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", name);
                }}
                onDragEnd={() => (dragFrom.current = null)}
                onDragOver={(e) => dragFrom.current !== null && e.preventDefault()}
                onDrop={(e) => {
                  if (dragFrom.current === null) return;
                  e.preventDefault();
                  onRows(move(rows, dragFrom.current, i));
                  dragFrom.current = null;
                }}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  const d =
                    e.altKey && e.key === "ArrowUp"
                      ? -1
                      : e.altKey && e.key === "ArrowDown"
                        ? 1
                        : 0;
                  if (d) {
                    e.preventDefault();
                    onRows(move(rows, i, i + d));
                    focusRow(Math.max(0, Math.min(rows.length - 1, i + d)));
                  } else if (e.key === "Delete" || e.key === "Backspace") {
                    e.preventDefault();
                    remove(i);
                    focusRow(Math.min(i, rows.length - 2));
                  }
                }}
                // RedesignCards 2.7, open point 3: a picker tile (picture, name); its line is the strength, which
                // opens a small slider popover (the mode in it)
                className={`relative flex min-w-0 flex-col gap-1 rounded-field p-1 ${issue ? "outline-1 outline-bad" : ""}`}
              >
                <Pic thumb={l?.thumb_url ?? null} empty="no take yet" />
                <span className="truncate text-[12px] font-semibold" title={name}>
                  {name}
                </span>
                {strength && s !== null && (
                  <>
                    <button
                      type="button"
                      popoverTarget={`${sid}-pop`}
                      aria-label={`Strength ${s.toFixed(2)}${m ? ` · ${m}` : ""}, change`}
                      className="mono self-start text-[11px] text-t2 underline decoration-dotted underline-offset-2 hover:text-t1"
                      style={{ anchorName: `--${sid}` } as React.CSSProperties}
                    >
                      {s.toFixed(2)}
                      {m ? ` · ${m}` : ""}
                    </button>
                    <div
                      id={`${sid}-pop`}
                      popover="auto"
                      role="dialog"
                      aria-label={`${name} strength`}
                      className="pop w-60"
                      style={
                        {
                          positionAnchor: `--${sid}`,
                          positionArea: "bottom span-right",
                          marginTop: 6,
                        } as React.CSSProperties
                      }
                    >
                      <div className="flex flex-col gap-2">
                        <span className="flex justify-between text-[12px] text-t2">
                          <label htmlFor={sid}>{strengthCaption(l).replace(/ · $/, "")}</label>
                          <span className="mono text-t1">{s.toFixed(2)}</span>
                        </span>
                        <Range
                          id={sid}
                          min={strength[1].min}
                          max={strength[1].max}
                          step={strength[1].step ?? "any"}
                          value={s}
                          aria-valuetext={s.toFixed(2)}
                          onChange={(e) =>
                            setRow(i, {
                              [strength[0]]: clampStrength(Number(e.target.value), strength[1]),
                            })
                          }
                          className="w-full accent-a1"
                        />
                        {mode && m && (
                          <div
                            role="group"
                            aria-label="Mode"
                            className="seg self-start"
                            title={mode[1].help}
                          >
                            {(mode[1].enum ?? []).map((o) => (
                              <button
                                key={o}
                                type="button"
                                aria-pressed={o === m}
                                onClick={() => setRow(i, { [mode[0]]: o })}
                              >
                                {o}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  onClick={() => remove(i)}
                  className="tmore absolute top-2 right-2 grid size-6 place-items-center rounded-lg bg-s2/90 text-t1"
                >
                  <X size={12} aria-hidden />
                </button>
                {issue && (
                  <span role="alert" className="text-[11px] text-bad">
                    {issue}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {rows.length < max && (
        <button
          type="button"
          onClick={() => setPicking(true)}
          className="h-10 rounded-field border border-dashed border-dash bg-transparent text-[13px] text-t1"
        >
          Add LoRA
        </button>
      )}
      {error && <span className="text-[12px] text-bad">{error}</span>}
      <LoraPicker
        open={open}
        onClose={() => {
          setPicking(false);
          onPickClosed?.();
        }}
        family={family}
        max={Math.max(0, max - rows.length)}
        taken={ids}
        onPick={(more) => onRows(addRows(param, rows, more))}
      />
    </>
  );
}

/** The picker dialog: `onPick` gets the LoRA ids in the order picked. */
export function LoraPicker(props: {
  open: boolean;
  onClose: () => void;
  family: string | null;
  max: number;
  taken: string[];
  onPick: (ids: string[]) => void;
}) {
  return (
    <Modal open={props.open} onClose={props.onClose} title="LoRAs" width="w-[min(94vw,880px)]">
      <Picker {...props} />
    </Modal>
  );
}

type Upload = { key: number; state: UploadState; file: File };

/** The dialog's content, mounted while it is open (each opening starts with nothing picked). */
function Picker({
  onClose,
  family,
  max,
  taken,
  onPick,
}: {
  onClose: () => void;
  family: string | null;
  max: number;
  taken: string[];
  onPick: (ids: string[]) => void;
}) {
  const library = useLoras();
  // the list may be stale (another tab, a host came or went): read it again on each opening
  useEffect(() => void reloadLoras(), []);
  const [source, setSource] = useState<S<"LoraSource"> | "">("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Delete with Undo (RedesignCards 2.11): hidden now, deleted when the toast ends
  const del = useUndoDelete<NonNullable<typeof library>[number]>((l) =>
    deleteLora(l)
      .then(() => setPicked((p) => p.filter((x) => x !== l.id)))
      .catch((e) => setError(message(e))),
  );
  const shown = (library ?? []).filter(
    (l) =>
      l.id !== del.hidden &&
      !taken.includes(l.id) &&
      (!source || l.source === source) &&
      words.every((w) => l.name.toLowerCase().includes(w)),
  );
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(0, max)));

  function upload(files: File[], again?: number) {
    for (const file of files) {
      const key = again ?? ++seq.current;
      const first = {
        key,
        file,
        state: { phase: "sending", name: file.name, progress: 0 } as const,
      };
      setUploads((u) => (again ? u.map((x) => (x.key === key ? first : x)) : [...u, first]));
      void uploadLora(file, (state) => {
        if (state.phase === "done") {
          setUploads((u) => u.filter((x) => x.key !== key));
          patchLoras(state.lora);
          if (!fitReason(state.lora, family)) setPicked((p) => [...p, state.lora.id].slice(0, max));
          void reloadLoras();
        } else if (state.phase === "failed" && state.id) {
          // it was created: the library lists it, rejected with the reason (or still pending)
          setUploads((u) => u.filter((x) => x.key !== key));
          void reloadLoras();
        } else setUploads((u) => u.map((x) => (x.key === key ? { ...x, state } : x)));
      });
    }
  }
  async function act(f: () => Promise<unknown>) {
    try {
      setError("");
      await f();
    } catch (e) {
      setError(message(e));
    }
  }
  /** A LoRA's menu (ContextMenus frame 11, RedesignCreateDeep CD11; plan 46: the Assistant's too): Add onto the
   * stack; yours Rename (inline) and Delete (with Undo). */
  const loraMenu = (l: (typeof shown)[number]): { title: string; items: Item[] } => {
    const why = fitReason(l, family);
    return {
      title: l.name,
      items: [
        {
          id: "lora.add",
          label: "Use",
          icon: Plus,
          off: why ?? undefined,
          onPick: () => {
            onPick([l.id]);
            onClose();
          },
        },
        l.source === "mine" && "-",
        l.source === "mine" && {
          id: "lora.rename",
          label: "Rename…",
          icon: Pencil,
          onPick: () => setRenaming({ id: l.id, name: l.name }),
        },
        l.source === "mine" && {
          id: "lora.delete",
          label: "Delete",
          icon: Trash2,
          keys: key("Delete"),
          danger: true,
          onPick: () => del.remove(l),
        },
      ],
    };
  };
  // the picker's LoRAs are actions while it is open; Rename with a value saves the name (owner pick 5), Delete
  // opens its inline confirm
  useMenuTools(
    "Create · Add LoRA",
    (on) => {
      const l = shown.find((x) => x.id === on);
      return l ? loraMenu(l) : null;
    },
    async (on, id, name) => {
      if (id !== "lora.rename") return null;
      await renameLora(on, name);
      return name;
    },
    { undoable: ["lora.delete"], undo: del.undo, shown: () => shown.map((l) => l.id) },
  );

  const small = "chip h-6 px-2 text-[11px]";
  return (
    <VisualPicker
      info={
        <>
          Shared LoRAs are files on the GPU hosts, for everyone. Yours are your uploads: only you
          can use them, and any host fetches one the first time it runs. A LoRA&apos;s picture is
          the first take you made with it.
        </>
      }
      action={
        <>
          <button type="button" className="ghost" onClick={() => fileInput.current?.click()}>
            <Plus size={14} aria-hidden />
            New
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
        </>
      }
      search={{
        id: "lora-q",
        label: "Search LoRAs",
        value: q,
        onChange: setQ,
        count: shown.length,
        className: "flex-[1_1_260px]",
      }}
      filters={[
        {
          label: "Source",
          kind: "tab",
          options: [
            ["", "All"],
            ["shared", "Shared"],
            ["mine", "Mine"],
          ] as const,
          value: source,
          onChange: setSource,
        },
      ]}
      error={error}
      status={
        <>
          {library === null &&
            (lorasError() ? (
              <ErrorNote onRetry={() => void reloadLoras()}>{lorasError()}</ErrorNote>
            ) : (
              <Skeleton />
            ))}
          {/* RedesignCreateDeep CD11: an empty list says so with ↑ Upload; a search with no match, No match */}
          {library && !shown.length && !uploads.length && (
            <div
              className="flex min-h-25 flex-col items-center justify-center gap-2 text-t2"
              title="Upload a .safetensors file, or ask an admin to put shared ones on a host"
            >
              {q.trim() ? (
                "No match"
              ) : (
                <>
                  No LoRAs
                  <button type="button" className="chip" onClick={() => fileInput.current?.click()}>
                    <UploadIcon size={14} aria-hidden />
                    Upload
                  </button>
                </>
              )}
            </div>
          )}
        </>
      }
      listLabel="LoRAs"
      grid="grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3"
      footer={
        <>
          {/* PickerShell's footer (RedesignCreateDeep CD11): picked / limit, Cancel, Add */}
          <div className="mfoot">
            <span className="mfoot-st" aria-live="polite">
              {picked.length} / {max}
            </span>
            <span className="grow" />
            <button type="button" className="ghost h-key" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="key"
              disabled={!picked.length}
              onClick={() => {
                onPick(picked);
                onClose();
              }}
            >
              Use
            </button>
          </div>
          {del.toast}
        </>
      }
    >
      {library && (shown.length > 0 || uploads.length > 0) && (
        <li className="flex min-w-0 flex-col gap-1.5">
          <button
            type="button"
            data-pick
            onClick={() => fileInput.current?.click()}
            className="flex w-full flex-col gap-1.5 text-left"
          >
            <i className="flex aspect-[16/10] items-center justify-center rounded-field border border-dashed border-dash bg-s1 text-t2 not-italic">
              <UploadIcon size={18} aria-hidden />
            </i>
            <b className="text-[12px] font-semibold">Upload</b>
            <small className="mono text-[11px] text-t2">.safetensors</small>
          </button>
        </li>
      )}
      {uploads.map(({ key, state: u, file }) => (
        <UploadTile
          key={`u${key}`}
          u={u}
          onRetry={() => upload([file], key)}
          onDismiss={() => setUploads((x) => x.filter((y) => y.key !== key))}
        />
      ))}
      {shown.map((l) => {
        const why = fitReason(l, family);
        const n = picked.indexOf(l.id);
        const pic = <Pic thumb={l.thumb_url} empty="no take yet" n={n} />;
        const save = () => {
          const name = renaming?.name.trim();
          if (name)
            void act(async () => {
              await renameLora(l.id, name);
              setRenaming(null);
            });
        };
        return (
          <li
            key={l.id}
            className="relative flex min-w-0 flex-col gap-1.5"
            onContextMenu={(e) =>
              renaming?.id !== l.id &&
              // docs/mock/ContextMenus.dc.html frame 11: Add onto the stack; yours Rename and Delete (its inline confirm)
              openMenu(e, loraMenu(l))
            }
          >
            {renaming?.id === l.id ? (
              <div
                className="flex flex-col gap-1.5"
                onKeyDown={(e) => {
                  // a div, not a form: the picker may sit inside the composer's form
                  if (e.key === "Enter") {
                    e.preventDefault();
                    save();
                  } else if (e.key === "Escape") {
                    e.stopPropagation();
                    setRenaming(null);
                  }
                }}
              >
                {pic}
                <input
                  aria-label="New name"
                  value={renaming.name}
                  maxLength={80}
                  autoFocus
                  onChange={(e) => setRenaming({ id: l.id, name: e.target.value })}
                  className="h-[26px] min-w-0 rounded-lg border border-a1 bg-s1 px-2 text-[12px] text-t1"
                />
                <small className="flex gap-1">
                  <button type="button" className={small} onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`${small} bg-a1 text-on1`}
                    disabled={!renaming.name.trim()}
                    onClick={save}
                  >
                    Save
                  </button>
                </small>
              </div>
            ) : (
              <Tile
                pic={pic}
                name={l.name}
                line={tileLine(l, family)}
                reason={why}
                pressed={n >= 0}
                disabled={n < 0 && picked.length >= max}
                onClick={() => toggle(l.id)}
              />
            )}
            {l.source === "mine" && renaming?.id !== l.id && (
              <TileMore name={l.name} onMenu={(e) => openMenu(e, loraMenu(l))} />
            )}
          </li>
        );
      })}
    </VisualPicker>
  );
}

/** An upload in flight in a LoRA grid (RedesignCreateDeep CD11): its percent in the picture and on its line,
 * "checking…", or failed with Retry in the picture (why on hover) and its ×. */
export function UploadTile({
  u,
  onRetry,
  onDismiss,
}: {
  u: UploadState;
  onRetry?: () => void;
  onDismiss: () => void;
}) {
  const pct = u.phase === "sending" ? `${Math.round(u.progress * 100)}%` : "";
  return (
    <li
      className="relative flex min-w-0 flex-col gap-1.5"
      title={u.phase === "failed" ? u.error : u.name}
    >
      <i className="flex aspect-[16/10] flex-col items-center justify-center gap-1.5 rounded-field border border-dashed border-dash bg-s1 px-2 text-center text-[12px] text-t2 not-italic">
        {u.phase === "sending" ? (
          <>
            <span className="mono">{pct}</span>
            <span
              role="progressbar"
              aria-label={`Uploading ${u.name}`}
              aria-valuenow={Math.round(u.progress * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="block h-1 w-3/4 overflow-hidden rounded-[2px] bg-in"
            >
              <span className="block h-full bg-a2" style={{ width: `${u.progress * 100}%` }} />
            </span>
          </>
        ) : u.phase === "failed" ? (
          onRetry && (
            <button type="button" className="chip h-chip-sm" onClick={onRetry}>
              Retry
            </button>
          )
        ) : (
          <span aria-live="polite">checking…</span>
        )}
      </i>
      <b className="truncate text-[12px] font-semibold">{u.name.replace(/\.safetensors$/i, "")}</b>
      <small
        role={u.phase === "failed" ? "alert" : undefined}
        aria-live="polite"
        className={`mono text-[11px] ${u.phase === "failed" ? "text-bad" : "text-t2"}`}
      >
        {u.phase === "sending" ? pct : u.phase === "failed" ? "failed" : "checking"}
        {u.phase === "failed" && <span className="sr-only"> · {u.error}</span>}
      </small>
      {u.phase === "failed" && (
        <button
          type="button"
          aria-label={`Dismiss ${u.name}`}
          onClick={onDismiss}
          className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-lg bg-s2/90 text-t1"
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </li>
  );
}
