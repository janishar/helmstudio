// Ideogram 4.6's JSON caption (plan 77 W14, W15; docs/mock/IdeogramAdvanced.dc.html A1-A3): the text-to-image caption
// (summary, style, background, elements with boxes) and the edit's instruction caption (summary and four lists), as
// the caption editor holds them; written in the model's key orders, checked by the official verifier's rules
// (runner_service/packs/ideogram/vendor/ideogram4/caption_verifier.py) before Run, so the foot says Valid or the
// first problem with its line.
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CopyPlus,
  Pencil,
  SquareDashed,
  SquareX,
  Trash2,
} from "lucide-react";
import type { Item } from "@/components/context-menu";

/** Enhance's block while a caption is set: the caption is the prompt (docs/mock/CreateEnhance.dc.html) */
export const CAPTION_SET = "Caption set";

export type Box = [number, number, number, number]; // [y0, x0, y1, x1], 0-1000 from the top left
export type Element = {
  type: "obj" | "text";
  bbox?: Box;
  text?: string;
  desc: string;
  color_palette?: string[];
};
export type Style = {
  aesthetics: string;
  lighting: string;
  /** a photograph's camera; any other medium has art_style instead */
  photo?: string;
  medium: string;
  art_style?: string;
  color_palette?: string[];
};
export type T2I = {
  high_level_description: string;
  style_description?: Style;
  compositional_deconstruction: { background: string; elements: Element[] };
};
export type Entry = { type: string; desc: string };
export const LISTS = [
  ["content_change_instructions", "Change"],
  ["content_that_stay_the_same", "Keep"],
  ["style_change_instructions", "Style change"],
  ["style_that_stay_the_same", "Style keep"],
] as const;
export type ListKey = (typeof LISTS)[number][0];
export type Instr = {
  instruction_caption: { high_level_instruction: string } & Record<ListKey, Entry[]>;
};
export type Caption = T2I | Instr;

export const MEDIA = ["photograph", "illustration", "painting", "3d_render", "graphic_design"];
export const MAX_TOKENS = 2048;
export const PALETTE_MAX = 16;
export const ELEMENT_PALETTE_MAX = 5;

export const isEdit = (c: Caption): c is Instr => "instruction_caption" in c;

/** A new caption: the prompt as its summary (A1: "or the prompt as Summary"), an edit's with empty lists. */
export function blank(prompt: string, edit: boolean): Caption {
  if (edit)
    return {
      instruction_caption: {
        high_level_instruction: prompt,
        content_change_instructions: [],
        content_that_stay_the_same: [],
        style_change_instructions: [],
        style_that_stay_the_same: [],
      },
    };
  return {
    high_level_description: prompt,
    style_description: { aesthetics: "", lighting: "", photo: "", medium: "photograph" },
    compositional_deconstruction: { background: "", elements: [] },
  };
}

/** The caption in the model's key orders (whatever order an edit left them in): what Run sends. */
export function ordered(c: Caption): Caption {
  if (isEdit(c)) {
    const ic = c.instruction_caption;
    const out = {
      high_level_instruction: ic.high_level_instruction,
    } as Instr["instruction_caption"];
    for (const [k] of LISTS) out[k] = (ic[k] ?? []).map((e) => ({ type: e.type, desc: e.desc }));
    return { instruction_caption: out };
  }
  const sd = c.style_description;
  const style = sd && {
    aesthetics: sd.aesthetics,
    lighting: sd.lighting,
    ...(sd.medium === "photograph"
      ? { photo: sd.photo ?? "", medium: sd.medium }
      : { medium: sd.medium, art_style: sd.art_style ?? "" }),
    ...(sd.color_palette?.length && { color_palette: sd.color_palette }),
  };
  const el = (e: Element): Element => ({
    type: e.type,
    ...(e.bbox && { bbox: e.bbox }),
    ...(e.type === "text" && { text: e.text ?? "" }),
    desc: e.desc,
    ...(e.color_palette?.length && { color_palette: e.color_palette }),
  });
  return {
    high_level_description: c.high_level_description,
    ...(style && { style_description: style as Style }),
    compositional_deconstruction: {
      background: c.compositional_deconstruction.background,
      elements: c.compositional_deconstruction.elements.map(el),
    },
  };
}

/** What Run sends: compact, non-ASCII as is (assistant.md: `separators=(",", ":")`, `ensure_ascii=False`). */
export const compact = (c: Caption) => JSON.stringify(ordered(c));
/** The JSON view's text. */
export const pretty = (c: Caption) => JSON.stringify(ordered(c), null, 2);

/** A caption's tokens, roughly (Qwen3's tokenizer reads JSON at about 3.5 characters a token); the runner counts
 * exactly and refuses past 2048. ponytail: an estimate, the real tokenizer is ~11 MB */
export const tokens = (raw: string) => Math.ceil(raw.length / 3.5);

type Json = unknown;
const isObj = (x: Json): x is Record<string, Json> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const HEX = /^#[0-9A-F]{6}$/;

/** The verifier's problems with a caption (the same checks, the same order), each with the line of the key it is
 * about in `raw` when it can be found: "Line 7: unknown key "medim"". Empty = valid. */
export function problems(raw: string): string[] {
  let c: Json;
  try {
    c = JSON.parse(raw);
  } catch (e) {
    return [`Line ${errorLine(raw, e)}: not JSON`];
  }
  const out: string[] = [];
  const at = (key: string, msg: string) => {
    const i = raw.indexOf(`"${key}"`);
    out.push(i < 0 ? msg : `Line ${raw.slice(0, i).split("\n").length}: ${msg}`);
  };
  const order = (o: Record<string, Json>, want: string[], where: string) => {
    const extra = Object.keys(o).filter((k) => !want.includes(k));
    extra.forEach((k) => at(k, `unknown key "${k}"${where ? ` in ${where}` : ""}`));
    const got = Object.keys(o).filter((k) => want.includes(k));
    if (!extra.length && got.join() !== want.join())
      at(got[0] ?? "", `${where || "keys"}: order ${want.join(", ")}`);
  };
  const palette = (p: Json, max: number, where: string) => {
    if (!Array.isArray(p)) return at(where, `${where}: a list`);
    if (p.length > max) return at(where, `${where}: at most ${max} colours`);
    p.forEach((h) =>
      typeof h === "string" && HEX.test(h) ? null : at(String(h), `"${h}" is not #RRGGBB`),
    );
  };
  if (!isObj(c)) return ["A JSON object"];
  if ("instruction_caption" in c) {
    Object.keys(c)
      .filter((k) => k !== "instruction_caption")
      .forEach((k) => at(k, `unknown key "${k}"`));
    const ic = c.instruction_caption;
    if (!isObj(ic)) return [...out, "instruction_caption: an object"];
    const keys = ["high_level_instruction", ...LISTS.map(([k]) => k)];
    const missing = keys.filter((k) => !(k in ic));
    if (missing.length) return [...out, `instruction_caption: missing ${missing.join(", ")}`];
    order(ic, keys, "instruction_caption");
    if (typeof ic.high_level_instruction !== "string")
      at("high_level_instruction", "summary: text");
    for (const [k, title] of LISTS) {
      const list = ic[k];
      if (!Array.isArray(list)) {
        at(k, `${title}: a list`);
        continue;
      }
      list.forEach((e, i) => {
        if (!isObj(e) || typeof e.type !== "string" || typeof e.desc !== "string")
          return at(k, `${title} ${i + 1}: type and desc, text`);
        order(e, ["type", "desc"], `${title} ${i + 1}`);
      });
    }
    return out;
  }
  order(
    c,
    ["high_level_description", "style_description", "compositional_deconstruction"].filter(
      (k) => k in c,
    ),
    "",
  );
  if ("high_level_description" in c && typeof c.high_level_description !== "string")
    at("high_level_description", "summary: text");
  const sd = c.style_description;
  if (sd !== undefined) {
    if (!isObj(sd)) at("style_description", "style: an object");
    else if ("photo" in sd === "art_style" in sd)
      at("style_description", "style: photo or art_style, one of them");
    else {
      const want =
        "photo" in sd
          ? ["aesthetics", "lighting", "photo", "medium", "color_palette"]
          : ["aesthetics", "lighting", "medium", "art_style", "color_palette"];
      order(
        sd,
        want.filter((k) => k !== "color_palette" || "color_palette" in sd),
        "style",
      );
      if ("color_palette" in sd) palette(sd.color_palette, PALETTE_MAX, "color_palette");
    }
  }
  const cd = c.compositional_deconstruction;
  if (cd === undefined) out.push("compositional_deconstruction: missing");
  else if (!isObj(cd)) at("compositional_deconstruction", "an object");
  else if (typeof cd.background !== "string")
    at("compositional_deconstruction", "background: text");
  else if (!Array.isArray(cd.elements)) at("compositional_deconstruction", "elements: a list");
  else
    cd.elements.forEach((e, i) => {
      const n = `element ${i + 1}`;
      if (!isObj(e) || (e.type !== "obj" && e.type !== "text"))
        return out.push(`${n}: type obj or text`);
      const want = [
        "type",
        "bbox",
        ...(e.type === "text" ? ["text"] : []),
        "desc",
        "color_palette",
      ];
      order(
        e,
        want.filter((k) => (k !== "bbox" && k !== "color_palette") || k in e),
        n,
      );
      if ("bbox" in e) {
        const b = e.bbox;
        if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isInteger(v)))
          out.push(`${n}: box [y0, x0, y1, x1], whole numbers`);
        else if (b.some((v) => v < 0 || v > 1000)) out.push(`${n}: box 0–1000`);
        else if (b[0] > b[2] || b[1] > b[3]) out.push(`${n}: box start past its end`);
      }
      if ("color_palette" in e) palette(e.color_palette, ELEMENT_PALETTE_MAX, `${n} colours`);
    });
  return out;
}

/** The line a JSON.parse error points at (engines say "position N" or "line N"), else 1. */
function errorLine(raw: string, e: unknown) {
  const m = String((e as Error)?.message ?? "");
  const line = /line (\d+)/.exec(m);
  if (line) return Number(line[1]);
  const pos = /position (\d+)/.exec(m);
  return pos ? raw.slice(0, Number(pos[1])).split("\n").length : 1;
}

/** A caption read from text (Enhance's, a saved one), or null when it is not a caption object. */
export function parse(raw: string): Caption | null {
  try {
    const c = JSON.parse(raw) as Json;
    if (!isObj(c)) return null;
    if (isObj(c.instruction_caption)) {
      const b = blank("", true) as Instr;
      const ic = c.instruction_caption;
      b.instruction_caption.high_level_instruction = String(ic.high_level_instruction ?? "");
      for (const [k] of LISTS)
        b.instruction_caption[k] = Array.isArray(ic[k])
          ? (ic[k] as Entry[]).map((e) => ({
              type: String(e?.type ?? ""),
              desc: String(e?.desc ?? ""),
            }))
          : [];
      return b;
    }
    if (!isObj(c.compositional_deconstruction)) return null;
    return c as T2I;
  } catch {
    return null;
  }
}

// --- elements (A1, A2)

const els = (c: T2I) => c.compositional_deconstruction.elements;
const withEls = (c: T2I, elements: Element[]): T2I => ({
  ...c,
  compositional_deconstruction: { ...c.compositional_deconstruction, elements },
});

export const addElement = (c: T2I, type: "obj" | "text", bbox?: Box): T2I =>
  withEls(c, [
    ...els(c),
    { type, ...(bbox && { bbox }), ...(type === "text" && { text: "" }), desc: "" },
  ]);
export const setElement = (c: T2I, i: number, e: Partial<Element>): T2I =>
  withEls(
    c,
    els(c).map((x, j) => (j === i ? { ...x, ...e } : x)),
  );
export const removeElement = (c: T2I, i: number): T2I =>
  withEls(
    c,
    els(c).filter((_, j) => j !== i),
  );
export const duplicateElement = (c: T2I, i: number): T2I => {
  const list = [...els(c)];
  const e = list[i];
  // a copy's box sits 20 below and right of its source, kept inside the frame
  const b = e.bbox && (e.bbox.map((v) => Math.min(1000, v + 20)) as Box);
  list.splice(i + 1, 0, { ...e, ...(b && { bbox: b }) });
  return withEls(c, list);
};
export const moveElement = (c: T2I, i: number, by: -1 | 1): T2I => {
  const list = [...els(c)];
  const j = i + by;
  if (j < 0 || j >= list.length) return c;
  [list[i], list[j]] = [list[j], list[i]];
  return withEls(c, list);
};
export const removeBox = (c: T2I, i: number): T2I =>
  withEls(
    c,
    els(c).map((x, j) => {
      if (j !== i) return x;
      const { bbox: _, ...rest } = x;
      return rest;
    }),
  );

/** A box from two corners in 0-1 of the frame, in the caption's [y0, x0, y1, x1] 0-1000, whole numbers. */
export function boxOf(ax: number, ay: number, bx: number, by: number): Box {
  const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000);
  return [c(Math.min(ay, by)), c(Math.min(ax, bx)), c(Math.max(ay, by)), c(Math.max(ax, bx))];
}

/** A box moved by (dx, dy) in 0-1000, kept inside the frame. */
export function moved(b: Box, dx: number, dy: number): Box {
  const x = Math.round(Math.min(1000 - b[3], Math.max(-b[1], dx)));
  const y = Math.round(Math.min(1000 - b[2], Math.max(-b[0], dy)));
  return [b[0] + y, b[1] + x, b[2] + y, b[3] + x];
}

/** A box with one corner (0 top left, 1 top right, 2 bottom right, 3 bottom left) at (x, y) in 0-1000. */
export function resized(b: Box, corner: number, x: number, y: number): Box {
  const [y0, x0, y1, x1] = b;
  const ys = corner < 2 ? [y, y1] : [y0, y];
  const xs = corner === 0 || corner === 3 ? [x, x1] : [x0, x];
  const cl = (v: number) => Math.round(Math.min(1000, Math.max(0, v)));
  return [cl(Math.min(...ys)), cl(Math.min(...xs)), cl(Math.max(...ys)), cl(Math.max(...xs))];
}

/** The box colours (8 accents, repeated): each element's number ring and its box. */
export const BOX_COLOURS = [
  "#FF8552",
  "#7CC7F2",
  "#B9E37A",
  "#F2B84B",
  "#D59BF6",
  "#FF7FA8",
  "#5FD3C4",
  "#FFC145",
];
export const boxColour = (i: number) => BOX_COLOURS[i % BOX_COLOURS.length];

/** A box's right-click menu (ContextMenus frame 34): Edit, Duplicate, Delete. */
export const boxMenu = (
  i: number,
  e: Element,
  act: { edit: () => void; duplicate: () => void; remove: () => void },
) => ({
  title: `${i + 1} · ${e.type === "text" ? "Text" : "Object"}`,
  items: [
    { id: "caption.box.edit", label: "Edit", icon: Pencil, keys: "↵", onPick: act.edit },
    {
      id: "caption.box.duplicate",
      label: "Duplicate",
      icon: CopyPlus,
      keys: "⌘D",
      onPick: act.duplicate,
    },
    "-",
    {
      id: "caption.box.delete",
      label: "Delete",
      icon: Trash2,
      keys: "⌫",
      danger: true,
      onPick: act.remove,
    },
  ] as Item[],
});

/** An element row's menu (ContextMenus frame 34). */
export const rowMenu = (
  i: number,
  n: number,
  e: Element,
  act: {
    edit: () => void;
    duplicate: () => void;
    draw: () => void;
    unbox: () => void;
    move: (by: -1 | 1) => void;
    remove: () => void;
  },
) => ({
  title: `${i + 1} · ${e.type === "text" ? "Text" : "Object"}`,
  items: [
    { id: "caption.row.edit", label: "Edit", icon: Pencil, keys: "↵", onPick: act.edit },
    {
      id: "caption.row.duplicate",
      label: "Duplicate",
      icon: CopyPlus,
      keys: "⌘D",
      onPick: act.duplicate,
    },
    "-",
    {
      id: "caption.row.draw_box",
      label: "Draw box",
      icon: SquareDashed,
      off: e.bbox ? "Has a box" : undefined,
      onPick: act.draw,
    },
    {
      id: "caption.row.remove_box",
      label: "Remove box",
      icon: SquareX,
      off: e.bbox ? undefined : "No box",
      onPick: act.unbox,
    },
    "-",
    {
      id: "caption.row.move_up",
      label: "Move up",
      icon: ArrowUp,
      off: i === 0 ? "First" : undefined,
      onPick: () => act.move(-1),
    },
    {
      id: "caption.row.move_down",
      label: "Move down",
      icon: ArrowDown,
      off: i === n - 1 ? "Last" : undefined,
      onPick: () => act.move(1),
    },
    "-",
    {
      id: "caption.row.delete",
      label: "Delete",
      icon: Trash2,
      keys: "⌫",
      danger: true,
      onPick: act.remove,
    },
  ] as Item[],
});

// --- instruction lists (A3)

/** The `+ Add` menu's types by list: [label, type] or [label, [[sub label, type], …]] (Add › Object, …). */
type Pick = [string, string | [string, string][]];
const who = (verb: (k: string) => string): [string, string][] => [
  ["Object", verb("object")],
  ["Character", verb("character")],
  ["Text", verb("text")],
];
export const ADD: Record<ListKey, Pick[]> = {
  content_change_instructions: [
    ["Add", who((k) => `${k}_add`)],
    ["Change", who((k) => `${k}_reference:${k}_modify`)],
    ["Remove", who((k) => `${k}_remove`)],
    ["Move", who((k) => `${k}_reference:${k}_move`)],
    ["Background", "background_variation"],
    ["Spot", "spot_change"],
    ["Layout", "layout_reference"],
    ["Style", "style_reference"],
    ["Colour", "color_palette"],
  ],
  content_that_stay_the_same: [
    ["Same", who((k) => `${k}_reference:${k}_same`)],
    ["Background", "background_reference"],
    ["Layout", "layout_reference"],
    ["Style", "style_reference"],
  ],
  style_change_instructions: [
    ["Style", "style_reference"],
    ["Transfer", "style_transfer"],
    ["Colour", "color_palette"],
  ],
  style_that_stay_the_same: [
    ["Style", "style_reference"],
    ["Colour", "color_palette"],
  ],
};

/** An entry's type as its row's tag ("object_reference:object_move" → "Object"). */
export function typeLabel(t: string) {
  const head = t.split(/[_:]/)[0];
  const named: Record<string, string> = {
    object: "Object",
    character: "Character",
    text: "Text",
    background: "Background",
    spot: "Spot",
    layout: "Layout",
    style: "Style",
    color: "Colour",
  };
  return named[head] ?? t.replace(/[_:]/g, " ");
}

type IC = Instr["instruction_caption"];
const withList = (c: Instr, k: ListKey, list: Entry[]): Instr => ({
  instruction_caption: { ...c.instruction_caption, [k]: list } as IC,
});
export const addEntry = (c: Instr, k: ListKey, type: string): Instr =>
  withList(c, k, [...c.instruction_caption[k], { type, desc: "" }]);
export const setEntry = (c: Instr, k: ListKey, i: number, e: Partial<Entry>): Instr =>
  withList(
    c,
    k,
    c.instruction_caption[k].map((x, j) => (j === i ? { ...x, ...e } : x)),
  );
export const removeEntry = (c: Instr, k: ListKey, i: number): Instr =>
  withList(
    c,
    k,
    c.instruction_caption[k].filter((_, j) => j !== i),
  );
export const duplicateEntry = (c: Instr, k: ListKey, i: number): Instr => {
  const list = [...c.instruction_caption[k]];
  list.splice(i + 1, 0, { ...list[i] });
  return withList(c, k, list);
};
export const moveEntry = (c: Instr, k: ListKey, i: number, to: ListKey): Instr => {
  if (k === to) return c;
  const e = c.instruction_caption[k][i];
  return withList(removeEntry(c, k, i), to, [...c.instruction_caption[to], e]);
};

/** An edit-instruction row's menu (ContextMenus frame 34): Edit, Duplicate, Move to › (its own list greyed), Delete. */
export const entryMenu = (
  k: ListKey,
  i: number,
  e: Entry,
  act: { edit: () => void; duplicate: () => void; move: (to: ListKey) => void; remove: () => void },
) => {
  const title = LISTS.find(([x]) => x === k)?.[1] ?? k;
  return {
    title: `${title} ${i + 1} · ${typeLabel(e.type)}`,
    items: [
      { id: "caption.entry.edit", label: "Edit", icon: Pencil, keys: "↵", onPick: act.edit },
      {
        id: "caption.entry.duplicate",
        label: "Duplicate",
        icon: CopyPlus,
        keys: "⌘D",
        onPick: act.duplicate,
      },
      {
        id: "caption.entry.move_to",
        label: "Move to",
        icon: ArrowRight,
        items: LISTS.map(([to, name]) => ({
          id: `caption.entry.move_to.${to}`,
          label: name,
          off: to === k ? "Here" : undefined,
          onPick: () => act.move(to),
        })),
      },
      "-",
      {
        id: "caption.entry.delete",
        label: "Delete",
        icon: Trash2,
        keys: "⌫",
        danger: true,
        onPick: act.remove,
      },
    ] as Item[],
  };
};

/** The inspector card's value (A1 "Open · inspector"): Plain, "4 elements", "3 changes". */
export function cardText(raw: string) {
  const c = raw.trim() ? parse(raw) : null;
  if (!c) return "Plain";
  if (isEdit(c)) {
    const n = LISTS.reduce((a, [k]) => a + c.instruction_caption[k].length, 0);
    return `${n} ${n === 1 ? "line" : "lines"}`;
  }
  const n = els(c).length;
  return `${n} ${n === 1 ? "element" : "elements"}`;
}
