"use client";
// Ideogram 4.6's caption editor (plan 77 W14, W15; docs/mock/IdeogramAdvanced.dc.html A1-A3, ContextMenus frame 34):
// the inspector's Caption card, the editor that takes the inspector's column (Fields · JSON, the text-to-image caption
// with its elements or the edit's four lists, the foot's Valid or first problem, tokens, Cancel and Run) and the box
// stage (each element's box over the canvas: drag to draw a new row, move, resize; right-click its menu).
import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, MoreHorizontal, Plus, X } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { TextArea } from "@/components/expand-text";
import { addColours, imageColours, nudge } from "@/lib/swatches";
import {
  ADD,
  LISTS,
  MAX_TOKENS,
  MEDIA,
  PALETTE_MAX,
  addElement,
  addEntry,
  blank,
  boxColour,
  boxMenu,
  boxOf,
  duplicateElement,
  duplicateEntry,
  entryMenu,
  isEdit,
  moveElement,
  moveEntry,
  moved,
  parse,
  pretty,
  problems,
  removeBox,
  removeElement,
  removeEntry,
  resized,
  rowMenu,
  setElement,
  setEntry,
  tokens,
  typeLabel,
  type Box,
  type Caption,
  type Element,
  type Instr,
  type ListKey,
  type Style,
  type T2I,
} from "@/lib/caption";

const IN =
  "w-full min-w-0 rounded-lg border-0 bg-s3 px-2.5 py-1.5 text-[13px] text-t1 placeholder:text-t2";
/** a text box that grows with its text (field-sizing), up to its max-h, then scrolls; Expand opens it big */
const GROW = `${IN} resize-none [field-sizing:content]`;

/** The inspector's Caption card ("Caption · Plain", "Caption · 4 elements"), Reset once one is set. */
export function CaptionCard({
  text,
  set,
  onOpen,
  onReset,
}: {
  text: string;
  set: boolean;
  onOpen: () => void;
  onReset: () => void;
}) {
  return (
    <div className="col-span-2 flex gap-2">
      <button
        type="button"
        className="set bevel flex grow flex-col gap-0.5 text-left"
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        <small className="text-[12px] text-t2">Caption</small>
        <b className="font-semibold">{text}</b>
      </button>
      {set && (
        <button type="button" className="chip bevel self-center" onClick={onReset}>
          Reset
        </button>
      )}
    </div>
  );
}

export type Draft = { c: Caption; tab: "fields" | "json"; json: string; sel: number | null };

/** A draft opened from the form's caption, else Enhance's, else the prompt as Summary. */
export function openDraft(
  raw: string,
  enhanced: string | undefined,
  prompt: string,
  edit: boolean,
  /** Settings' Colour list: one palette, so it is the caption's (text to image) when it has any */
  palette: string[] = [],
): Draft {
  const c = parse(raw) ?? (enhanced ? parse(enhanced) : null) ?? (blank(prompt, edit) as Caption);
  if (palette.length && !isEdit(c))
    c.style_description = {
      ...(c.style_description ?? { aesthetics: "", lighting: "", photo: "", medium: "photograph" }),
      color_palette: palette,
    };
  return { c, tab: "fields", json: pretty(c), sel: null };
}

/** The editor's text as Run would send it, and its problems. */
export function draftText(d: Draft) {
  const raw = d.tab === "json" ? d.json : pretty(d.c);
  let sent = raw;
  try {
    sent = JSON.stringify(JSON.parse(raw)); // compact, as Run sends it
  } catch {
    // not JSON: its problem is in the foot
  }
  return { raw, problems: problems(raw), tokens: tokens(sent) };
}

export function CaptionEditor({
  d,
  setD,
  refs,
  size,
  image,
  runText,
  onCancel,
  onRun,
}: {
  d: Draft;
  setD: (f: (d: Draft) => Draft) => void;
  /** an edit's references: "image 1" and its size */
  refs: { label: string; size: string }[];
  size: string;
  /** the image the palette's From image reads (the take on the stage); absent: From image is off */
  image?: string;
  runText: string;
  onCancel: () => void;
  onRun: (raw: string) => void;
}) {
  const { raw, problems: ps, tokens: n } = draftText(d);
  const ok = ps.length === 0 && n <= MAX_TOKENS;
  const setC = (f: (c: Caption) => Caption) => setD((x) => ({ ...x, c: f(x.c) }));
  const tab = (t: "fields" | "json") =>
    setD((x) => {
      if (t === x.tab) return x;
      if (t === "json") return { ...x, tab: t, json: pretty(x.c) };
      // back to Fields only from JSON that reads as a caption (else it stays, its problem in the foot)
      const c = problems(x.json).length ? null : parse(x.json);
      return c ? { ...x, tab: t, c } : x;
    });
  return (
    <section
      aria-label="Caption"
      className="flex min-h-0 grow flex-col gap-3"
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <header className="flex items-center gap-2">
        <h2 className="heading m-0 grow">Caption</h2>
        <div role="tablist" aria-label="View" className="seg">
          {(["fields", "json"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={d.tab === t}
              onClick={() => tab(t)}
            >
              {t === "fields" ? "Fields" : "JSON"}
            </button>
          ))}
        </div>
        <button type="button" className="ib sq" aria-label="Close" onClick={onCancel}>
          <X size={15} aria-hidden />
        </button>
      </header>
      <div className="flex min-h-0 grow flex-col gap-3 overflow-y-auto">
        {d.tab === "json" ? (
          <textarea
            aria-label="Caption JSON"
            spellCheck={false}
            className={`${IN} mono min-h-[360px] grow resize-none text-[12px] leading-[18px]`}
            value={d.json}
            onChange={(e) => {
              const json = e.target.value;
              setD((x) => ({ ...x, json }));
            }}
          />
        ) : isEdit(d.c) ? (
          <EditFields
            c={d.c}
            setC={setC as (f: (c: Instr) => Instr) => void}
            refs={refs}
            size={size}
          />
        ) : (
          <T2IFields d={d} setD={setD} size={size} image={image} />
        )}
      </div>
      <footer className="flex items-center gap-2 border-t border-s4 pt-3 text-[12px]">
        <span
          role="status"
          className={`flex min-w-0 grow items-center gap-1.5 ${ps.length ? "text-bad" : "text-t2"}`}
          title={ps[0]}
        >
          {!ps.length && <i className="size-2 rounded-full bg-a1" aria-hidden />}
          <span className="truncate">{ps[0] ?? "Valid"}</span>
        </span>
        <span className={`mono ${n > MAX_TOKENS ? "text-bad" : "text-t2"}`}>
          {n} / {MAX_TOKENS}
        </span>
        <button type="button" className="chip bevel" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="key h-chip px-4 text-ui"
          disabled={!ok}
          onClick={() => onRun(JSON.stringify(JSON.parse(raw)))}
        >
          {runText}
        </button>
      </footer>
    </section>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[12px] text-t2">
      {label}
      {children}
    </label>
  );
}

function T2IFields({
  d,
  setD,
  size,
  image,
}: {
  d: Draft;
  setD: (f: (d: Draft) => Draft) => void;
  size: string;
  image?: string;
}) {
  const c = d.c as T2I;
  const setC = (f: (c: T2I) => T2I) => setD((x) => ({ ...x, c: f(x.c as T2I) }));
  const sd: Style = c.style_description ?? {
    aesthetics: "",
    lighting: "",
    photo: "",
    medium: "photograph",
  };
  const setStyle = (s: Partial<Style>) =>
    setC((x) => ({ ...x, style_description: { ...sd, ...s } }));
  const photo = sd.medium === "photograph";
  const els = c.compositional_deconstruction.elements;
  const sel = d.sel;
  const select = (i: number | null) => setD((x) => ({ ...x, sel: i }));
  const palette = sd.color_palette ?? [];
  const picker = useRef<HTMLInputElement>(null);
  // the picker's `change` (its window closed on a colour), not `input` (every move of the wheel), as Create's swatches
  const add = useRef((_: string) => {});
  useEffect(() => {
    add.current = (h) => setStyle({ color_palette: addColours(palette, [h], PALETTE_MAX) });
  });
  useEffect(() => {
    const el = picker.current;
    const pick = () => {
      if (!el) return;
      add.current(el.value);
      el.value = nudge(el.value);
    };
    el?.addEventListener("change", pick);
    return () => el?.removeEventListener("change", pick);
  }, []);
  return (
    <>
      <span className="mono text-[12px] text-t2">{size}</span>
      <Labeled label="Background">
        <input
          className={IN}
          value={c.compositional_deconstruction.background}
          onChange={(e) =>
            setC((x) => ({
              ...x,
              compositional_deconstruction: {
                ...x.compositional_deconstruction,
                background: e.target.value,
              },
            }))
          }
        />
      </Labeled>
      <Labeled label="Summary">
        <TextArea
          expand="Summary"
          className={`${GROW} min-h-14 max-h-60`}
          value={c.high_level_description}
          onChange={(e) => setC((x) => ({ ...x, high_level_description: e.target.value }))}
        />
      </Labeled>
      <div role="group" aria-label="Style" className="flex flex-col gap-1.5">
        <span className="heading">Style</span>
        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="Medium"
            className={IN}
            value={sd.medium}
            onChange={(e) => {
              const m = e.target.value;
              // Camera ↔ Art style by medium (the verifier: photo or art_style, one of them)
              const { photo: p, art_style: a, ...rest } = sd;
              setStyle(
                m === "photograph"
                  ? { ...rest, medium: m, photo: p ?? a ?? "", art_style: undefined }
                  : { ...rest, medium: m, art_style: a ?? p ?? "", photo: undefined },
              );
            }}
          >
            {[...new Set([...MEDIA, sd.medium])].map((m) => (
              <option key={m} value={m}>
                {m === "3d_render"
                  ? "3D render"
                  : (m[0].toUpperCase() + m.slice(1)).replace(/_/g, " ")}
              </option>
            ))}
          </select>
          <input
            aria-label="Look"
            placeholder="Look"
            className={IN}
            value={sd.aesthetics}
            onChange={(e) => setStyle({ aesthetics: e.target.value })}
          />
          <input
            aria-label="Light"
            placeholder="Light"
            className={IN}
            value={sd.lighting}
            onChange={(e) => setStyle({ lighting: e.target.value })}
          />
          <input
            aria-label={photo ? "Camera" : "Art style"}
            placeholder={photo ? "Camera" : "Art style"}
            className={IN}
            value={(photo ? sd.photo : sd.art_style) ?? ""}
            onChange={(e) =>
              setStyle(photo ? { photo: e.target.value } : { art_style: e.target.value })
            }
          />
        </div>
        <div role="list" aria-label="Palette" className="flex flex-wrap items-center gap-1.5">
          {palette.map((h, i) => (
            <button
              key={`${h}-${i}`}
              type="button"
              role="listitem"
              title={`${h} · remove`}
              aria-label={`Remove ${h}`}
              className="size-[22px] rounded-full shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t1)_28%,transparent)]"
              style={{ background: h }}
              onClick={() => setStyle({ color_palette: palette.filter((_, j) => j !== i) })}
            />
          ))}
          <button
            type="button"
            aria-label="Add colour"
            disabled={palette.length >= PALETTE_MAX}
            className="grid size-[22px] place-items-center rounded-full border-[1.5px] border-dashed border-dash text-t2 disabled:opacity-40"
            onClick={() => picker.current?.showPicker?.() ?? picker.current?.click()}
          >
            <Plus size={12} aria-hidden />
          </button>
          <input
            ref={picker}
            type="color"
            tabIndex={-1}
            aria-hidden
            className="sr-only"
            defaultValue="#808080"
          />
          <button
            type="button"
            className="chip sm bevel"
            disabled={!image || palette.length >= PALETTE_MAX}
            onClick={async () => {
              const add = image ? await imageColours(image) : [];
              setD((x) => {
                const s = (x.c as T2I).style_description ?? sd;
                return {
                  ...x,
                  c: {
                    ...(x.c as T2I),
                    style_description: {
                      ...s,
                      color_palette: addColours(s.color_palette ?? [], add, PALETTE_MAX),
                    },
                  },
                };
              });
            }}
          >
            <ImageIcon size={12} aria-hidden /> From image
          </button>
          <span className="mono ml-auto text-[12px] text-t2">
            {palette.length} / {PALETTE_MAX}
          </span>
        </div>
      </div>
      <div role="group" aria-label="Elements" className="flex flex-col gap-1.5">
        <span className="heading flex items-center gap-2">
          Elements <span className="mono text-t2">{els.length}</span>
          <span className="grow" />
          <button
            type="button"
            className="chip sm bevel"
            onClick={() => {
              setC((x) => addElement(x, "obj"));
              select(els.length); // the new row opens
            }}
          >
            + Object
          </button>
          <button
            type="button"
            className="chip sm bevel"
            onClick={() => {
              setC((x) => addElement(x, "text"));
              select(els.length); // the new row opens
            }}
          >
            + Text
          </button>
        </span>
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {els.map((e, i) => (
            <ElementRow
              key={i}
              i={i}
              e={e}
              open={sel === i}
              onSelect={() => select(sel === i ? null : i)}
              set={(p) => setC((x) => setElement(x, i, p))}
              menu={(ev) =>
                openMenu(
                  ev,
                  rowMenu(i, els.length, e, {
                    edit: () => select(i),
                    duplicate: () => setC((x) => duplicateElement(x, i)),
                    // a box drawn on the stage while this row is selected becomes its box
                    draw: () => select(i),
                    unbox: () => setC((x) => removeBox(x, i)),
                    move: (by) => {
                      setC((x) => moveElement(x, i, by));
                      select(i + by);
                    },
                    remove: () => {
                      setC((x) => removeElement(x, i));
                      select(null);
                    },
                  }),
                )
              }
            />
          ))}
        </ol>
      </div>
    </>
  );
}

function ElementRow({
  i,
  e,
  open,
  onSelect,
  set,
  menu,
}: {
  i: number;
  e: Element;
  open: boolean;
  onSelect: () => void;
  set: (p: Partial<Element>) => void;
  menu: (ev: React.MouseEvent) => void;
}) {
  const text = e.type === "text";
  return (
    <li
      className={`flex flex-col gap-1.5 rounded-[14px_14px_14px_6px] p-2 text-[13px] ${open ? "bg-s4" : "bg-s3"}`}
      onContextMenu={menu}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`Element ${i + 1}`}
          className="flex min-w-0 grow items-center gap-2 text-left"
          onClick={onSelect}
        >
          <span
            className="mono grid size-5 shrink-0 place-items-center rounded-full text-[11px]"
            style={{ boxShadow: `0 0 0 1.5px ${boxColour(i)}` }}
          >
            {i + 1}
          </span>
          <span className="tag">{text ? "Text" : "Object"}</span>
          <span className="truncate">
            {text && e.text ? `“${e.text}” ` : ""}
            <span className="text-t2">{e.desc || "Description"}</span>
          </span>
          {!e.bbox && <span className="shrink-0 text-[11px] text-t2">No box</span>}
        </button>
        <button type="button" className="ib sq" aria-label="More" onClick={menu}>
          <MoreHorizontal size={15} aria-hidden />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-1.5">
          <div role="tablist" aria-label="Type" className="seg self-start">
            {(["obj", "text"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={e.type === t}
                onClick={() =>
                  set(t === "text" ? { type: t, text: e.text ?? "" } : { type: t, text: undefined })
                }
              >
                {t === "text" ? "Text" : "Object"}
              </button>
            ))}
          </div>
          {text && (
            <TextArea
              expand="Text"
              aria-label="Text"
              placeholder="The words, exactly"
              rows={1}
              className={`${GROW} max-h-32`}
              value={e.text ?? ""}
              onChange={(x) => set({ text: x.target.value })}
            />
          )}
          <TextArea
            expand="Description"
            aria-label="Description"
            placeholder="Description"
            rows={1}
            className={`${GROW} max-h-32`}
            value={e.desc}
            onChange={(x) => set({ desc: x.target.value })}
          />
        </div>
      )}
    </li>
  );
}

function EditFields({
  c,
  setC,
  refs,
  size,
}: {
  c: Instr;
  setC: (f: (c: Instr) => Instr) => void;
  refs: { label: string; size: string }[];
  size: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  // `@` typed in a row: its references to pick, the "@" at `at` replaced by "image n"
  const [mention, setMention] = useState<{ id: string; at: number } | null>(null);
  const addMenu = (k: ListKey) => (ev: React.MouseEvent) =>
    openMenu(ev, {
      title: "Add",
      items: ADD[k].map(([label, t]) =>
        typeof t === "string"
          ? { id: `caption.entry.add.${t}`, label, onPick: () => setC((x) => addEntry(x, k, t)) }
          : {
              id: `caption.entry.add.${label.toLowerCase()}`,
              label,
              items: t.map(([sub, type]) => ({
                id: `caption.entry.add.${type}`,
                label: sub,
                onPick: () => setC((x) => addEntry(x, k, type)),
              })),
            },
      ),
    });
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        {refs.map((r) => (
          <span key={r.label} className="chip sm">
            {r.label}
          </span>
        ))}
        <span className="mono ml-auto text-t2">{size}</span>
      </div>
      <Labeled label="Summary">
        <TextArea
          expand="Summary"
          className={`${GROW} min-h-14 max-h-60`}
          value={c.instruction_caption.high_level_instruction}
          onChange={(e) =>
            setC((x) => ({
              instruction_caption: {
                ...x.instruction_caption,
                high_level_instruction: e.target.value,
              },
            }))
          }
        />
      </Labeled>
      {LISTS.map(([k, title]) => {
        const list = c.instruction_caption[k];
        return (
          <div key={k} role="group" aria-label={title} className="flex flex-col gap-1">
            <span className="heading flex items-center gap-2">
              {title} <span className="mono text-t2">{list.length}</span>
              <span className="grow" />
              <button
                type="button"
                className="chip sm bevel"
                aria-haspopup="menu"
                onClick={addMenu(k)}
              >
                + Add
              </button>
            </span>
            <ol className="m-0 flex list-none flex-col gap-1 p-0">
              {list.map((e, i) => {
                const id = `${k}.${i}`;
                const menu = (ev: React.MouseEvent) =>
                  openMenu(
                    ev,
                    entryMenu(k, i, e, {
                      edit: () => setOpen(id),
                      duplicate: () => setC((x) => duplicateEntry(x, k, i)),
                      move: (to) => setC((x) => moveEntry(x, k, i, to)),
                      remove: () => setC((x) => removeEntry(x, k, i)),
                    }),
                  );
                return (
                  <li
                    key={id}
                    className={`flex flex-col gap-1.5 rounded-[14px_14px_14px_6px] p-2 text-[13px] ${open === id ? "bg-s4" : "bg-s3"}`}
                    onContextMenu={menu}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-expanded={open === id}
                        className="flex min-w-0 grow items-center gap-2 text-left"
                        onClick={() => setOpen(open === id ? null : id)}
                      >
                        <span className="tag">{typeLabel(e.type)}</span>
                        <span className="truncate text-t2">{e.desc || "Description"}</span>
                      </button>
                      <button type="button" className="ib sq" aria-label="More" onClick={menu}>
                        <MoreHorizontal size={15} aria-hidden />
                      </button>
                    </div>
                    {open === id && (
                      <textarea
                        aria-label="Description"
                        placeholder="Name its image: the woman from image 1, …"
                        className={`${IN} min-h-12 resize-none`}
                        value={e.desc}
                        onKeyDown={(x) => {
                          if (x.key === "Escape" && mention) {
                            x.stopPropagation();
                            setMention(null);
                          }
                        }}
                        onChange={(x) => {
                          const v = x.target.value;
                          const at = x.target.selectionStart - 1;
                          setMention(refs.length && v[at] === "@" ? { id, at } : null);
                          setC((c) => setEntry(c, k, i, { desc: v }));
                        }}
                      />
                    )}
                    {open === id && mention?.id === id && (
                      <div role="listbox" aria-label="Images" className="flex gap-1.5">
                        {refs.map((r) => (
                          <button
                            key={r.label}
                            type="button"
                            role="option"
                            aria-selected={false}
                            className="chip sm bevel"
                            onClick={() => {
                              const { at } = mention;
                              setC((c) =>
                                setEntry(c, k, i, {
                                  desc: e.desc.slice(0, at) + r.label + e.desc.slice(at + 1),
                                }),
                              );
                              setMention(null);
                            }}
                          >
                            {r.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        );
      })}
    </>
  );
}

/** The canvas with each element's box (A2): drag on empty space to draw (the selected row's box when it has none,
 * else a new Object row), drag a box to move it, a corner to resize; right-click a box for its menu. */
export function BoxStage({
  d,
  setD,
  w,
  h,
  image,
}: {
  d: Draft;
  setD: (f: (d: Draft) => Draft) => void;
  w: number;
  h: number;
  image?: string;
}) {
  const c = d.c as T2I;
  const els = c.compositional_deconstruction.elements;
  const [drag, setDrag] = useState<
    | { kind: "draw"; ax: number; ay: number; bx: number; by: number }
    | { kind: "move"; i: number; x: number; y: number; from: Box }
    | { kind: "size"; i: number; corner: number }
    | null
  >(null);
  const setC = (f: (c: T2I) => T2I) => setD((x) => ({ ...x, c: f(x.c as T2I) }));
  // the frame, from any part of it (no ref read while rendering)
  const frameOf = (e: React.PointerEvent) =>
    (e.currentTarget as HTMLElement).closest<HTMLElement>("[data-boxframe]")!;
  const at = (e: React.PointerEvent) => {
    const r = frameOf(e).getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const shown: { b: Box; i: number }[] = els.flatMap((e, i) => (e.bbox ? [{ b: e.bbox, i }] : []));
  const draft = drag?.kind === "draw" ? boxOf(drag.ax, drag.ay, drag.bx, drag.by) : null;
  const pct = (b: Box) => ({
    top: `${b[0] / 10}%`,
    left: `${b[1] / 10}%`,
    height: `${(b[2] - b[0]) / 10}%`,
    width: `${(b[3] - b[1]) / 10}%`,
  });
  return (
    // the frame as large as fits at the canvas's aspect (container units: the stage's own size)
    <div
      className="flex min-h-0 grow items-center justify-center"
      style={{ containerType: "size" }}
    >
      <div
        data-boxframe
        role="application"
        aria-label="Layout boxes"
        className="relative max-h-full max-w-full touch-none overflow-hidden rounded-[24px_24px_24px_10px] bg-s1 bg-cover bg-center select-none"
        style={{
          aspectRatio: `${w} / ${h}`,
          width: `min(100cqw, calc(100cqh * ${w / h}))`,
          backgroundImage: image ? `url(${image})` : undefined,
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.target !== e.currentTarget) return;
          const p = at(e);
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag({ kind: "draw", ax: p.x, ay: p.y, bx: p.x, by: p.y });
        }}
        onPointerMove={(e) => {
          if (!drag) return;
          const p = at(e);
          if (drag.kind === "draw") setDrag({ ...drag, bx: p.x, by: p.y });
          else if (drag.kind === "move")
            setC((x) =>
              setElement(x, drag.i, {
                bbox: moved(drag.from, (p.x - drag.x) * 1000, (p.y - drag.y) * 1000),
              }),
            );
          else {
            const b = els[drag.i].bbox;
            if (b)
              setC((x) =>
                setElement(x, drag.i, { bbox: resized(b, drag.corner, p.x * 1000, p.y * 1000) }),
              );
          }
        }}
        onPointerUp={() => {
          if (
            drag?.kind === "draw" &&
            draft &&
            draft[2] - draft[0] > 10 &&
            draft[3] - draft[1] > 10
          ) {
            const s = d.sel;
            if (s != null && els[s] && !els[s].bbox) setC((x) => setElement(x, s, { bbox: draft }));
            else {
              setC((x) => addElement(x, "obj", draft));
              setD((x) => ({
                ...x,
                sel: (x.c as T2I).compositional_deconstruction.elements.length - 1,
              }));
            }
          }
          setDrag(null);
        }}
      >
        {shown.map(({ b, i }) => {
          const on = d.sel === i;
          const e = els[i];
          return (
            <div
              key={i}
              role="button"
              tabIndex={0}
              aria-label={`Box ${i + 1}`}
              aria-pressed={on}
              className={`absolute cursor-move ${on ? "" : "opacity-70"}`}
              style={{ ...pct(b), boxShadow: `inset 0 0 0 2px ${boxColour(i)}` }}
              onPointerDown={(ev) => {
                if (ev.button !== 0) return;
                ev.stopPropagation();
                const p = at(ev);
                frameOf(ev).setPointerCapture(ev.pointerId);
                setD((x) => ({ ...x, sel: i }));
                setDrag({ kind: "move", i, x: p.x, y: p.y, from: b });
              }}
              onKeyDown={(ev) => {
                if (ev.key === "Delete" || ev.key === "Backspace") setC((x) => removeElement(x, i));
              }}
              onContextMenu={(ev) =>
                openMenu(
                  ev,
                  boxMenu(i, e, {
                    edit: () => setD((x) => ({ ...x, sel: i, tab: "fields" })),
                    duplicate: () => setC((x) => duplicateElement(x, i)),
                    remove: () => {
                      setC((x) => removeElement(x, i));
                      setD((x) => ({ ...x, sel: null }));
                    },
                  }),
                )
              }
            >
              <span
                className="mono absolute top-1 left-1 rounded-md px-1.5 text-[11px] text-black"
                style={{ background: boxColour(i) }}
              >
                {i + 1} · {e.type === "text" ? "Text" : "Object"}
              </span>
              {on &&
                [0, 1, 2, 3].map((k) => (
                  <span
                    key={k}
                    aria-hidden
                    className="absolute size-2 rounded-[2px] bg-t1"
                    style={{
                      top: k < 2 ? -4 : undefined,
                      bottom: k >= 2 ? -4 : undefined,
                      left: k === 0 || k === 3 ? -4 : undefined,
                      right: k === 1 || k === 2 ? -4 : undefined,
                      cursor: k === 0 || k === 2 ? "nwse-resize" : "nesw-resize",
                    }}
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      frameOf(ev).setPointerCapture(ev.pointerId);
                      setDrag({ kind: "size", i, corner: k });
                    }}
                  />
                ))}
            </div>
          );
        })}
        {draft && (
          <div className="absolute border-2 border-dashed border-t1" style={pct(draft)}>
            <span className="mono absolute right-1 bottom-1 text-[11px]">
              {Math.round(((draft[3] - draft[1]) / 1000) * w)} ×{" "}
              {Math.round(((draft[2] - draft[0]) / 1000) * h)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
