"use client";
// A code style's form, shared by Create's Inspector, Edit code shot and Magic's Code block dialog (plan 60 phase 2;
// docs/mock/MagicCodeShots.dc.html frame 2): one option's control (a tile, or a switch), the options as tiles with
// their rules' errors, the text fields (a line, or rows of credits), and a custom size (API 1.138: any even size).
import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Switch, Tile } from "@/components/create/form";
import type { S } from "@/lib/api";
import type { Field, Raw } from "@/lib/workflow";
import {
  MAX_SIDE,
  MIN_SIDE,
  optionRaw,
  optionRules,
  optionValues,
  pickOption,
  sizeWhy,
  formText,
  type CodeForm,
  type Credit,
} from "@/lib/code";

/** A rows field's lines; one stored as a string (older boards) read a line per line. */
const rowsOf = (v: string | Credit[] | undefined, t: Style["texts"][number]): Credit[] =>
  Array.isArray(v) ? v : (formText(v ?? "", t) as Credit[]);

type Style = S<"CodeStyle">;
type Param = S<"ParamSchema">;

/** A style's option, its seed or a text as the form's tiles take it. */
export const fieldOf = (p: Param, key: string): Field => ({
  key,
  node: "code",
  nodeTitle: "",
  param: p,
  initial: p.default,
  canvas: false,
  model: false,
});

/** One option's control: a switch for a bool, else a tile with its popup. */
export function OptionControl({
  style,
  form,
  setForm,
  p,
  prefix,
  open,
  setOpen,
}: {
  style: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  p: Param;
  /** the key's prefix (one per screen: `opt`, `edit`, `mc`) */
  prefix: string;
  open: string | null;
  setOpen: (k: string | null) => void;
}) {
  const f = fieldOf(p, `${prefix}.${p.name}`);
  const raw = optionRaw(p, form);
  const error = optionValues(style, form).errors[p.name];
  const set = (_: string, r: Raw) => setForm(pickOption(style, form, p.name, r));
  return p.type === "bool" ? (
    <Switch f={f} raw={raw} onChange={set} error={error} />
  ) : (
    <Tile f={f} raw={raw} error={error} open={open === f.key} setOpen={setOpen} onChange={set} />
  );
}

/** The style's rules its option values break, each a red line. */
export function OptionRules({ style, form }: { style: Style; form: CodeForm }) {
  return optionRules(style, form).map((r) => (
    <p key={r.name + r.text} role="alert" className="m-0 text-[12px] text-bad">
      {r.text}
    </p>
  ));
}

/** The style's options as tiles in `cols` columns, under their heading, with the rules' errors. */
export function CodeOptions({
  style,
  form,
  setForm,
  prefix,
  cols = "grid-cols-2",
  heading: H = "h2",
  gap = "gap-2",
  open,
  setOpen,
  lead,
}: {
  style: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  prefix: string;
  /** tiles before the style's own (Create's Sound and Stills first, RedesignCreateDeep CD14) */
  lead?: ReactNode;
  cols?: string;
  heading?: "h2" | "h3";
  gap?: string;
  /** the open popup, shared with the screen's other tiles (one open at a time) */
  open: string | null;
  setOpen: (k: string | null) => void;
}) {
  if (!style.options.length && !lead) return null;
  return (
    <section className={`flex flex-col ${gap}`} aria-label="Options">
      <H className="heading">Options</H>
      <div className={`grid ${cols} gap-2`}>
        {lead}
        {style.options.map((p) => (
          <OptionControl
            key={p.name}
            style={style}
            form={form}
            setForm={setForm}
            p={p}
            prefix={prefix}
            open={open}
            setOpen={setOpen}
          />
        ))}
      </div>
      <OptionRules style={style} form={form} />
    </section>
  );
}

/** The style's text fields under their heading: a line each, a rows text as its rows. */
export function CodeTexts({
  style,
  form,
  setForm,
  height,
  heading: H = "h2",
  gap = "gap-2",
}: {
  style: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  /** the rows' most height before they scroll */
  height?: string;
  heading?: "h2" | "h3";
  gap?: string;
}) {
  if (!style.texts.length) return null;
  return (
    <section className={`flex flex-col ${gap}`} aria-label="Text">
      <H className="heading">Text</H>
      {style.texts.map((t) =>
        t.rows ? (
          <Rows
            key={t.name}
            t={t}
            height={height}
            rows={rowsOf(form.texts[t.name], t)}
            set={(rows) => setForm({ ...form, texts: { ...form.texts, [t.name]: rows } })}
          />
        ) : (
          <input
            key={t.name}
            aria-label={t.label}
            placeholder={t.label}
            maxLength={t.max}
            value={(form.texts[t.name] as string | undefined) ?? ""}
            onChange={(e) =>
              setForm({ ...form, texts: { ...form.texts, [t.name]: e.target.value } })
            }
            className="cs-fld"
          />
        ),
      )}
    </section>
  );
}

/** A rows text: a box per line, "Add line"; credits (API 1.151) a role and a name per line, "Add credit"; × to
 * remove; only this list scrolls. */
export function Rows({
  t,
  rows,
  set,
  height = "max-h-[220px]",
}: {
  t: Style["texts"][number];
  rows: Credit[];
  set: (rows: Credit[]) => void;
  /** the list's most height before it scrolls */
  height?: string;
}) {
  const one = t.credits ? "credit" : "line";
  const edit = (i: number, j: 0 | 1, v: string) =>
    set(rows.map((r, k) => (k === i ? ((j ? [r[0], v] : [v, r[1]]) as Credit) : r)));
  return (
    <div
      role="group"
      aria-label={t.label}
      className={`flex ${height} flex-col gap-2 overflow-y-auto`}
    >
      {rows.map((r, i) => (
        <div key={i} className={t.credits ? "cs-crow" : "cs-lrow"}>
          {t.credits && (
            <input
              aria-label={`${t.label} ${i + 1}, role`}
              placeholder="Role"
              maxLength={t.max}
              value={r[0]}
              onChange={(e) => edit(i, 0, e.target.value)}
              className="cs-fld"
            />
          )}
          <input
            aria-label={t.credits ? `${t.label} ${i + 1}, name` : `${t.label} ${i + 1}`}
            placeholder={t.credits ? "Name" : "Line"}
            maxLength={t.max}
            value={r[1]}
            onChange={(e) => edit(i, 1, e.target.value)}
            className="cs-fld"
          />
          <button
            type="button"
            aria-label={`Remove ${one} ${i + 1}`}
            className="cs-x"
            onClick={() => set(rows.filter((_, k) => k !== i))}
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      ))}
      {rows.length < (t.rows ?? 0) && (
        <button type="button" className="cs-add" onClick={() => set([...rows, ["", ""]])}>
          Add {one}
        </button>
      )}
    </div>
  );
}

/** A custom size (API 1.138, MagicCodeShots 2b): width × height, any even size 320 to 3840 a side, at most 3840 ×
 * 2160 pixels; `onChange` only with a size that fits, the reason under it otherwise. */
export function CustomSize({
  width,
  height,
  onChange,
}: {
  width: number;
  height: number;
  onChange: (w: number, h: number) => void;
}) {
  const [w, setW] = useState(String(width));
  const [h, setH] = useState(String(height));
  const why = sizeWhy(Number(w), Number(h));
  const put = (nw: string, nh: string) => {
    setW(nw);
    setH(nh);
    if (!sizeWhy(Number(nw), Number(nh))) onChange(Number(nw), Number(nh));
  };
  const box = "in mono h-8 w-[76px] px-2 text-[13px]";
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-1.5 text-[13px]">
        <input
          type="number"
          aria-label="Width"
          className={box}
          min={MIN_SIDE}
          max={MAX_SIDE}
          step={2}
          value={w}
          onChange={(e) => put(e.target.value, h)}
        />
        ×
        <input
          type="number"
          aria-label="Height"
          className={box}
          min={MIN_SIDE}
          max={MAX_SIDE}
          step={2}
          value={h}
          onChange={(e) => put(w, e.target.value)}
        />
      </span>
      <span
        className={`text-[11px] ${why ? "text-bad" : "text-t2"}`}
        role={why ? "alert" : undefined}
      >
        {why || `even · ${MIN_SIDE} to ${MAX_SIDE}`}
      </span>
    </span>
  );
}
