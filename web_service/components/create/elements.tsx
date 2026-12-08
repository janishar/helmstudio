"use client";
// Elements (docs/mock/Elements.dc.html): the composer's Elements button, the picker (a grid by group with search,
// insert at the caret, New element, edit, delete with Undo) and the editor (name, handle, group, text, 1-4
// images from the gallery picker). Saved through /v1/studio/library.
import { useEffect, useRef, useState } from "react";
import { AtSign, ChevronDown, Mic, Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import { key, openMenu, type Item as Entry } from "@/components/context-menu";
import { useMenuTools } from "@/components/assistant/tools";
import { Skeleton, EmptyState, ErrorNote, Info, Modal } from "@/components/kit";
import {
  Pic,
  Tile,
  TileMore,
  useUndoDelete,
  VisualPicker,
  pickerWords,
} from "@/components/create/visual-picker";
import { matches } from "@/components/search";
import { GalleryPicker } from "@/components/gallery/picker";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import {
  GROUPS,
  groupLabel,
  libraryError,
  reloadLibrary,
  useLibrary,
  useLooks,
  useVoices,
} from "@/lib/library";
import { HANDLE, handleFrom } from "@/lib/mentions";
import { VoicePicker, type VoiceCtx } from "@/components/create/voices";
import { voiceLine } from "@/lib/voices";
import { TextArea } from "@/components/expand-text";

type Item = S<"LibraryItem">;
type Img = { take_id: string; thumb_url: string };

/** The one rule for a card composer's options, every kind (owner, 2026-12-08: "these options are contained and same
 * size"): one wrapping row of same-size cells, 150-200 px each, never stretched across the composer. */
export const composerRow = "grid grid-cols-[repeat(auto-fill,minmax(150px,200px))] gap-2 [&>*]:min-w-0";
/** A seg in that row (Voice-over | Dialogue): two cells wide, its buttons the tile's height. */
export const composerSeg = "seg col-span-2 [&>button]:h-auto [&>button]:flex-1 [&>button]:justify-center";

/** A composer tile: compact (h-8; the empty Create screen too, RedesignCreate S1) or a
 * card (a video workflow, docs/mock/TextToVideo.dc.html: the label over the value, no picture). */
export type TileSize = false | "card";
export const tileClass = (big: TileSize) =>
  big === "card"
    ? "bevel flex min-h-12 flex-[1_1_130px] items-center gap-2 rounded-xl bg-s3 px-3 py-1.5 text-left"
    : "bevel flex h-8 items-center gap-2 rounded-lg bg-s3 pr-2.5 pl-1 text-[12px]";
export const picClass = (big: TileSize) =>
  big === "card" ? "h-7 w-11 shrink-0 rounded-md" : "size-6 rounded-md";
export function TileWords({ big, label, value }: { big: TileSize; label: string; value: string }) {
  return (
    <span className={big ? "flex min-w-0 flex-col" : "contents"}>
      <span className="mono text-[11px] text-t2">{label}</span>
      <b className={`font-semibold ${big === "card" ? "truncate text-[13px]" : ""}`}>{value}</b>
    </span>
  );
}

/** The composer's Elements button: how many distinct elements the prompt mentions. A card (the video boards) reads "None" without any, and has no picture. */
export function ElementsButton({
  count,
  onClick,
  big = false,
}: {
  count: number;
  onClick: () => void;
  big?: TileSize;
}) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={onClick} className={tileClass(big)}>
      {big !== "card" && (
        <span aria-hidden className={`${picClass(big)} grid place-items-center bg-line text-t2`}>
          <UsersRound size={13} strokeWidth={1.75} />
        </span>
      )}
      <TileWords big={big} label="Elements" value={count ? `${count} in prompt` : "Add"} />
    </button>
  );
}

/** The Elements picker; `onInsert` puts a handle in the prompt (the dialog closes); `inPrompt` marks the cards. */
export function ElementsPicker({
  open,
  onClose,
  onInsert,
  inPrompt,
}: {
  open: boolean;
  onClose: () => void;
  onInsert: (handle: string) => void;
  inPrompt: string[];
}) {
  // RedesignCreateDeep CD8: New element and Edit element are the dialog's step 2, Back to the list
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const close = () => {
    setEditing(null);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      title={editing === "new" ? "New element" : editing ? "Edit element" : "Elements"}
      back={editing ? () => setEditing(null) : undefined}
      width="w-[min(94vw,700px)]"
    >
      <div hidden={!!editing}>
        <Picker onClose={close} onInsert={onInsert} inPrompt={inPrompt} onEdit={setEditing} />
      </div>
      {editing && (
        <Editor
          key={editing === "new" ? "new" : editing.id}
          item={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Modal>
  );
}

function Picker({
  onClose,
  onInsert,
  inPrompt,
  onEdit,
}: {
  onClose: () => void;
  onInsert: (handle: string) => void;
  inPrompt: string[];
  /** New element and Edit… open as the dialog's step 2 */
  onEdit: (x: Item | "new") => void;
}) {
  const lib = useLibrary();
  // elements and own looks share the 200 library items
  const ownLooks = useLooks()?.filter((x) => x.source === "mine").length ?? 0;
  // the list may be stale (another tab): read it again on each opening
  useEffect(() => void reloadLibrary(), []);
  const [group, setGroup] = useState<S<"LibraryGroup"> | "">("");
  const [q, setQ] = useState("");
  const setEditing = onEdit;
  const [error, setError] = useState("");
  async function remove(e: Item) {
    try {
      await ok(api.DELETE("/v1/studio/library/{item_id}", { params: { path: { item_id: e.id } } }));
      await reloadLibrary();
    } catch (err) {
      setError(message(err));
    }
  }
  // Delete with Undo (RedesignCards 2.11): hidden now, deleted when the toast ends
  const del = useUndoDelete<Item>((e) => remove(e));
  // every word, in the name, the @handle or the text (Search.dc.html frame 6): the whole library is loaded
  const shown = (lib ?? []).filter(
    (e) =>
      e.id !== del.hidden &&
      (!group || e.group === group) &&
      matches(pickerWords(q), [e.name, e.handle, e.text]),
  );
  /** An element's menu (ContextMenus frame 11, RedesignCreateDeep CD9; plan 46: the Assistant's too): the click,
   * Edit… (its dialog), Delete (with Undo). */
  const elementMenu = (e: Item): { title: string; items: Entry[] } => ({
    title: `@${e.handle} · ${e.name}`,
    items: [
      {
        id: "element.insert",
        label: "Put in prompt",
        icon: AtSign,
        onPick: () => {
          if (e.handle) onInsert(e.handle);
          onClose();
        },
      },
      { id: "element.edit", label: "Edit…", icon: Pencil, onPick: () => setEditing(e) },
      "-",
      {
        id: "element.delete",
        label: "Delete",
        icon: Trash2,
        keys: key("Delete"),
        danger: true,
        onPick: () => del.remove(e),
      },
    ],
  });
  useMenuTools(
    "Create · Elements",
    (on) => {
      const e = shown.find((x) => x.id === on);
      return e ? elementMenu(e) : null;
    },
    undefined,
    { undoable: ["element.delete"], undo: del.undo, shown: () => shown.map((x) => x.id) },
  );
  const info = (
    <>
      An element is a name, 1 to 4 images from your gallery and optional text. Type @ in any prompt
      to use it: it adds its images as references where the workflow takes them, and its text after
      the prompt.
    </>
  );
  return (
    <VisualPicker
      info={info}
      action={
        <button type="button" className="ghost" onClick={() => setEditing("new")}>
          <Plus size={14} aria-hidden />
          New
        </button>
      }
      search={{
        id: "el-q",
        label: "Search elements",
        value: q,
        onChange: setQ,
        count: shown.length,
        className: "flex-[1_1_220px]",
      }}
      filters={[
        {
          label: "Group",
          kind: "press",
          options: [["", "All"], ...GROUPS.map(([g, , plural]) => [g, plural] as const)],
          value: group,
          onChange: setGroup,
        },
      ]}
      error={error}
      status={
        <>
          {lib === null &&
            (libraryError() ? (
              <ErrorNote onRetry={() => void reloadLibrary()}>{libraryError()}</ErrorNote>
            ) : (
              <Skeleton />
            ))}
          {lib?.length === 0 && <EmptyState>No elements</EmptyState>}
          {!!lib?.length && !shown.length && <EmptyState>No match</EmptyState>}
        </>
      }
      listLabel="Elements"
      grid="grid-cols-[repeat(auto-fill,minmax(130px,1fr))] gap-3"
      footer={
        <>
          {/* PickerShell's footer (RedesignCreateDeep CD9): the library's count of 200, Cancel */}
          <div className="mfoot">
            <span className="mfoot-st">{lib ? `${lib.length + ownLooks} / 200` : ""}</span>
            <span className="grow" />
            <button type="button" className="ghost h-key" onClick={onClose}>
              Cancel
            </button>
          </div>
          {del.toast}
        </>
      }
    >
      {shown.map((e) => {
        const on = !!e.handle && inPrompt.includes(e.handle);
        // one PickerTile for elements too (RedesignCards 2.7, open point 3 (a)): the @handle, its group
        return (
          <li
            key={e.id}
            onContextMenu={(ev) => openMenu(ev, elementMenu(e))}
            className="relative flex min-w-0 flex-col gap-1.5"
          >
            <Tile
              pic={<Pic thumb={e.thumb_url} empty="no image" n={on ? 0 : -1} />}
              name={`@${e.handle ?? ""}`}
              line={`${groupLabel(e.group)}${e.images.length ? "" : " · images deleted"}`}
              pressed={on}
              onClick={() => {
                if (e.handle) onInsert(e.handle);
                onClose();
              }}
            />
            <TileMore name={`@${e.handle}`} onMenu={(ev) => openMenu(ev, elementMenu(e))} />
          </li>
        );
      })}
    </VisualPicker>
  );
}

/** The element editor: a new element (from `takes` when the gallery's Save as element opened it) or `item`. */
export function ElementEditor({
  open,
  onClose,
  item,
  takes,
  handle,
  auto,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  item?: Item;
  takes?: S<"Take">[];
  /** the handle to start from (the assistant's Save as element, prefilled) */
  handle?: string;
  /** Auto mode: a new element saves itself and closes */
  auto?: boolean;
  /** the element its Save made or changed */
  onSaved?: (x: Item) => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      // TakeDialogs G15: from takes it is Save as element
      title={item ? "Edit element" : takes?.length ? "Save as element" : "New element"}
      width="w-[min(94vw,600px)]"
    >
      <Editor
        key={item?.id ?? "new"}
        item={item}
        takes={takes}
        handle={handle}
        auto={auto && !item}
        onSaved={onSaved}
        onClose={onClose}
      />
    </Modal>
  );
}

const MAX_IMAGES = 4;
const fromTakes = (ts: S<"Take">[]): Img[] =>
  ts.map((t) => ({ take_id: t.id, thumb_url: t.thumb_url }));

function Editor({
  item,
  takes,
  handle: h0,
  auto,
  onSaved,
  onClose,
}: {
  item?: Item;
  takes?: S<"Take">[];
  handle?: string;
  auto?: boolean;
  onSaved?: (x: Item) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(item?.name ?? h0 ?? "");
  const [handle, setHandle] = useState(item?.handle ?? h0 ?? "");
  const [touched, setTouched] = useState(!!item || !!h0);
  const [group, setGroup] = useState<S<"LibraryGroup">>(item?.group ?? "character");
  const [text, setText] = useState(item?.text ?? "");
  const [images, setImages] = useState<Img[]>(
    item?.images ?? fromTakes((takes ?? []).filter((t) => t.kind === "image").slice(0, MAX_IMAGES)),
  );
  const [picking, setPicking] = useState(false);
  // a character's voice (API 1.32): who speaks its script lines
  const [voiceId, setVoiceId] = useState<string | null>(item?.voice_id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const h = touched ? handle : handleFrom(name);
  const problem = !name.trim()
    ? "Give it a name."
    : !HANDLE.test(h)
      ? "The handle is a-z, 0-9, - and _, starting with a letter, ending with a letter or digit, at most 40 characters."
      : !images.length
        ? "Add 1 to 4 images from the gallery."
        : "";
  async function save(e?: React.FormEvent) {
    e?.preventDefault();
    if (problem || busy) return;
    setBusy(true);
    setError("");
    const body = {
      group,
      name: name.trim(),
      handle: h,
      text: text.trim(),
      images: images.map((i) => ({ take_id: i.take_id })),
      // PUT replaces it: only a character has one
      voice_id: group === "character" ? voiceId : null,
    };
    try {
      const x = await ok(
        item
          ? api.PUT("/v1/studio/library/{item_id}", {
              params: { path: { item_id: item.id } },
              body: { ...body, version: item.version },
            })
          : api.POST("/v1/studio/library", { body: { ...body, kind: "element" } }),
      );
      await reloadLibrary();
      onSaved?.(x);
      onClose();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }
  // Auto mode (API 1.68): saves itself once, as soon as it opens; a problem leaves it open for you
  const ran = useRef(false);
  useEffect(() => {
    if (!auto || ran.current) return;
    ran.current = true;
    void save();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  const box = "h-[38px] w-full rounded-field bg-s4 px-3 text-[13px] text-t1";
  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-3.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label className="label flex flex-col gap-1.5">
          Name
          <input
            className={box}
            value={name}
            maxLength={80}
            placeholder="Name"
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="label flex flex-col gap-1.5">
          Handle
          <span className="relative">
            <span aria-hidden className="mono absolute top-[9px] left-3 text-[13px] text-t2">
              @
            </span>
            <input
              className={`${box} mono pl-7`}
              value={h}
              maxLength={40}
              spellCheck={false}
              onChange={(e) => {
                setTouched(true);
                setHandle(e.target.value.toLowerCase());
              }}
            />
          </span>
        </label>
      </div>
      <div className="label flex flex-col gap-1.5">
        Group
        <div role="group" aria-label="Group" className="flex gap-1.5">
          {GROUPS.map(([g, label]) => (
            <button
              key={g}
              type="button"
              className="opt bevel px-3 text-t1"
              aria-pressed={group === g}
              onClick={() => setGroup(g)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* RedesignCreateDeep CD8: Images | Voice side by side, then Text (i) */}
      <div className="grid grid-cols-2 gap-3">
        <div className="label flex flex-col gap-1.5">
          <span className="flex items-center gap-2">
            Images
            <span className="mono">
              {images.length} / {MAX_IMAGES}
            </span>
            <span className="grow" />
            {images.length < MAX_IMAGES && (
              <button
                type="button"
                aria-label="Add from gallery"
                title="Add from gallery"
                onClick={() => setPicking(true)}
                className="grid size-7 place-items-center rounded-lg bg-s4 text-t1"
              >
                <Plus size={14} aria-hidden />
              </button>
            )}
          </span>
          {images.length > 0 && (
            <ol
              aria-label="Images, in order"
              className="m-0 grid list-none grid-cols-4 gap-1.5 p-0"
            >
              {images.map((im, i) => (
                <li
                  key={im.take_id}
                  className="relative aspect-square overflow-hidden rounded-lg bg-s1"
                >
                  <img
                    loading="lazy"
                    decoding="async"
                    src={safeUrl(im.thumb_url)}
                    alt=""
                    className="size-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label={`Remove image ${i + 1}`}
                    className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-s4 text-[12px] text-t1"
                    onClick={() => setImages(images.filter((x) => x.take_id !== im.take_id))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
        {group === "character" && <ElementVoice value={voiceId} onChange={setVoiceId} handle={h} />}
      </div>
      <label className="label flex flex-col gap-1.5">
        <span className="flex items-center">
          Text
          <Info>
            Words after the prompt, as &quot;Name, …&quot;: how it looks, what it wears. Takes
            already made keep the version they used. {[...text.trim()].length} / 2000
          </Info>
        </span>
        <TextArea
          expand="Text"
          aria-label="Text"
          rows={3}
          maxLength={2000}
          value={text}
          placeholder="Words"
          onChange={(e) => setText(e.target.value)}
          className="resize-none rounded-field bg-s4 px-3 py-2 text-[13px] text-t1"
        />
      </label>
      {/* G15: the shared footer, a problem or error at its left */}
      <div className="mfoot">
        {(error || (problem && (name || touched || item))) && (
          <span
            role={error ? "alert" : undefined}
            className={`mfoot-st truncate ${error ? "text-bad" : ""}`}
          >
            {error || problem}
          </span>
        )}
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="key" disabled={!!problem || busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      <GalleryPicker
        open={picking}
        onClose={() => setPicking(false)}
        max={MAX_IMAGES - images.length}
        onPick={(ts) =>
          setImages((old) =>
            [
              ...old,
              ...fromTakes(ts).filter((t) => !old.some((o) => o.take_id === t.take_id)),
            ].slice(0, MAX_IMAGES),
          )
        }
      />
    </form>
  );
}

/** The voice picker outside a workflow: every voice, none greyed (no fit to read). */
const ANY: VoiceCtx = {
  workflow: { id: "", title: "", family: "", nodes: {}, node_schemas: {} },
  familyTitle: (f) => f,
};

/** A character's Voice tile (docs/mock/VoicePicker.dc.html, Edit element): its voice with Change and remove, else
 * Pick a voice; in a dialogue script its @handle speaks in it. */
function ElementVoice({
  value,
  onChange,
  handle,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  handle: string;
}) {
  const [open, setOpen] = useState(false);
  const voices = useVoices();
  const v = value ? voices?.find((x) => x.id === value) : undefined;
  const fam = v?.voice?.family ?? v?.family;
  const sub = [fam && `${fam} ${v?.group}`, v && v.voice?.source !== "designed" && voiceLine(v)]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="label flex flex-col gap-1.5">
      <span className="flex items-center">
        Voice
        <Info>
          Characters only. In a dialogue script, @{handle} speaks in this voice. A deleted voice
          leaves the element with none.
        </Info>
      </span>
      <span className="flex items-center gap-1.5">
        <button
          type="button"
          aria-haspopup="dialog"
          title={sub || undefined}
          onClick={() => setOpen(true)}
          className="chip min-w-0 grow justify-between"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Mic size={14} aria-hidden className="shrink-0" />
            <span className="truncate">
              {value ? (v ? v.name : voices ? "gone" : "…") : "Pick"}
            </span>
          </span>
          <ChevronDown size={12} aria-hidden className="shrink-0" />
        </button>
        {value && (
          <button
            type="button"
            aria-label="Remove the voice"
            className="grid size-7 shrink-0 place-items-center rounded-lg text-t2"
            onClick={() => onChange(null)}
          >
            <X size={14} aria-hidden />
          </button>
        )}
      </span>
      <VoicePicker
        open={open}
        onClose={() => setOpen(false)}
        value={value ?? ""}
        onPick={(id) => onChange(id)}
        ctx={ANY}
      />
    </div>
  );
}
