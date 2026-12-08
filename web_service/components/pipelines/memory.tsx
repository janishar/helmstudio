"use client";
// A pipeline's memory (plan 16.6; plan 62 PD2): its judge examples (your picks at a judge, with your note) and notes (a
// memory node's, or typed here), each with where it came from, Copy, Edit and Delete; Add a note. A batch reads the
// snapshot taken when it starts, so changes count from the next batch. Shown in a dialog (MemoryDialog) from the
// pipelines list, the editor and Pick.
import { useCallback, useEffect, useState } from "react";
import { Copy, MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { key, menuGroups, openMenu } from "@/components/context-menu";
import { EmptyState, ErrorNote, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl, shortWhen } from "@/lib/format";
import { useHydrated } from "@/lib/hydrated";
import { memorySource } from "@/lib/pipeline-run";
import { TextArea } from "@/components/expand-text";

type List = S<"MemoryList">;

/** The memory of one pipeline: loaded on mount (and after each change); `onCounts` hears the counts. */
export function useMemory(pipelineId: string | null) {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!pipelineId) return;
    try {
      setList(
        await ok(api.GET("/v1/studio/memory", { params: { query: { pipeline_id: pipelineId } } })),
      );
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }, [pipelineId]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read
    void load();
  }, [load]);
  return { list, error, load };
}

/** A pipeline's memory (plan 62 PD2): Examples | Notes as tabs with their counts, a line per item (its text, where it
 * came from and when; an example's takes), each with its right-click and ⋯ menu (Copy, Edit, Delete ⌫; Edit in
 * place: Enter saves, Esc leaves it), and Note [Add] at the foot. */
export function MemoryPanel({
  pipelineId,
  name = (x) => x,
  text: prefill = "",
  onCount,
}: {
  pipelineId: string;
  /** the pipeline's title (the dialog's) */
  title: string;
  /** a node id as the panel names it */
  name?: (node: string) => string;
  /** Add a note prefilled (the assistant's addMemory) */
  text?: string;
  /** the total, for the dialog's title line */
  onCount?: (n: number) => void;
}) {
  const { list, error, load } = useMemory(pipelineId);
  const hydrated = useHydrated();
  const [text, setText] = useState(prefill);
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState("");
  const [tab, setTab] = useState<S<"MemoryItem">["kind"]>(prefill ? "note" : "judge_example");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const total = (list?.counts.judge_example ?? 0) + (list?.counts.note ?? 0);
  useEffect(() => {
    onCount?.(total);
  }, [onCount, total]);

  async function run(key: string, f: () => Promise<unknown>) {
    setBusy(key);
    setFailed("");
    try {
      await f();
      await load();
    } catch (e) {
      setFailed(message(e));
    } finally {
      setBusy("");
    }
  }
  const remove = (id: string) =>
    run(id, () =>
      ok(api.DELETE("/v1/studio/memory/{item_id}", { params: { path: { item_id: id } } })),
    );
  const save = (id: string, t: string) =>
    run(id, async () => {
      await ok(
        api.PATCH("/v1/studio/memory/{item_id}", {
          params: { path: { item_id: id } },
          body: { text: t },
        }),
      );
      setEditing(null);
    });
  const add = () =>
    text.trim() &&
    run("add", async () => {
      await ok(
        api.POST("/v1/studio/memory", { body: { pipeline_id: pipelineId, text: text.trim() } }),
      );
      setText("");
      setTab("note");
    });

  // past 8 items, the browser searches the note and example text (all loaded)
  const search = useSearch({
    items: list?.items.filter((m) => m.kind === tab),
    text: (m) => [m.text, m.key],
    id: (m) => m.id,
  });
  const menu = (m: S<"MemoryItem">) => ({
    title: m.text.slice(0, 40),
    items: menuGroups({
      take: [
        {
          id: "memory.edit",
          label: "Edit",
          icon: Pencil,
          onPick: () => setEditing({ id: m.id, text: m.text }),
        },
      ],
      organise: [
        {
          id: "memory.copy",
          label: "Copy",
          icon: Copy,
          onPick: () => void navigator.clipboard?.writeText(m.text),
        },
      ],
      end: [
        {
          id: "memory.delete",
          label: "Delete",
          icon: Trash2,
          keys: key("Delete"),
          danger: true,
          off: busy === m.id ? "Working" : undefined,
          onPick: () => void remove(m.id),
        },
      ],
    }),
  });

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div role="tablist" aria-label="Memory" className="seg self-start">
        {(
          [
            ["judge_example", "Examples"],
            ["note", "Notes"],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {l} {list?.counts[k] ?? 0}
          </button>
        ))}
      </div>
      {(error || failed) && (
        <ErrorNote onRetry={error ? load : undefined}>{error || failed}</ErrorNote>
      )}
      {search.show && <SearchField {...search.field} label="Search memory" />}
      {search.q && !search.shown.length && <NoMatch what="items" onClear={() => search.setQ("")} />}
      <ul className="m-0 flex max-h-[50dvh] min-h-24 list-none flex-col gap-1 overflow-y-auto p-0">
        {list && !search.q && !search.shown.length && (
          <li>
            <EmptyState>{tab === "note" ? "No notes" : "No examples"}</EmptyState>
          </li>
        )}
        {search.shown.map((m) => (
          <li
            key={m.id}
            className="group flex items-start gap-2 rounded-field px-2.5 py-2 hover:bg-s2"
            onContextMenu={(e) => openMenu(e, menu(m))}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1 text-ui">
              {editing?.id === m.id ? (
                <input
                  autoFocus
                  aria-label="Edit"
                  className="in"
                  maxLength={2000}
                  value={editing.text}
                  disabled={busy === m.id}
                  onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditing(null);
                    } else if (e.key === "Enter" && editing.text.trim()) {
                      e.preventDefault();
                      void save(m.id, editing.text.trim());
                    }
                  }}
                />
              ) : (
                <span>
                  “<Marked text={m.text} q={search.q} />”
                </span>
              )}
              {(m.kept.length > 0 || m.rejected.length > 0) && (
                <span
                  className="flex flex-wrap gap-1"
                  aria-label={`${m.kept.length} kept, ${m.rejected.length} passed over`}
                >
                  {[
                    ...m.kept.map((t) => [t, true] as const),
                    ...m.rejected.map((t) => [t, false] as const),
                  ].map(([t, kept]) => (
                    <img
                      loading="lazy"
                      decoding="async"
                      key={t.id}
                      src={safeUrl(t.thumb_url)}
                      alt=""
                      className="h-6 w-9 rounded-[5px] bg-s4 object-cover"
                      style={kept ? undefined : { opacity: 0.45 }}
                    />
                  ))}
                </span>
              )}
              <small className="text-micro text-t2">
                {m.kind === "note" && m.key ? `${m.key} · ` : ""}
                {memorySource(m, name)}
                {hydrated && ` · ${shortWhen(m.updated_at, false)}`}
              </small>
            </div>
            <button
              type="button"
              aria-label={`More for “${m.text.slice(0, 40)}”`}
              className="grid size-7 shrink-0 place-items-center rounded-full text-t2 opacity-0 group-hover:opacity-100 hover:bg-s3 focus-visible:opacity-100"
              onClick={(e) => openMenu(e, menu(m))}
            >
              <MoreHorizontal size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex items-end gap-2">
        <TextArea
          id={`mem-note-${pipelineId}`}
          aria-label="Add a note"
          expand="Note"
          className="in h-auto flex-1 py-2"
          rows={1}
          maxLength={2000}
          placeholder="Note"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="button"
          className="chip h-key"
          disabled={busy === "add" || !text.trim()}
          onClick={() => void add()}
        >
          Add
        </button>
      </div>
    </div>
  );
}

/** The Memory dialog (Open memory; PD2): "Memory · title  5/500", the panel. */
export function MemoryDialog({
  open,
  onClose,
  ...props
}: Parameters<typeof MemoryPanel>[0] & { open: boolean; onClose: () => void }) {
  const [n, setN] = useState<number | null>(null);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Memory · ${props.title}`}
      aside={n === null ? undefined : `${n}/500`}
      width="w-[min(92vw,520px)]"
    >
      <MemoryPanel {...props} onCount={setN} />
    </Modal>
  );
}
