"use client";
// Code shots in Create (plan 59 phase 3, API 1.137; docs/mock/CodeShots.dc.html frames 1-4; design system CodeShot):
// the style tiles, options, texts and Advanced in the Inspector; the inputs, prompt, chips and the Generate key with
// its cost in the composer; the stills strip and, while Stills first waits, Fix and Render; Made with on a code take.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Code2, Download, Pencil, Plus, X } from "lucide-react";
import { useUser } from "@/components/shell";
import { hubHref } from "@/components/hub";
import { ChipPop, Switch, Tile } from "@/components/create/form";
import { GalleryPicker } from "@/components/gallery/picker";
import { useTakes } from "@/lib/take-cache";
import { downloadCode, openTakeDialog } from "@/components/take/dialogs";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl, clock } from "@/lib/format";
import { isActive, renderTime } from "@/lib/runs";
import type { Field, Raw } from "@/lib/workflow";
import {
  FPS,
  LENGTHS,
  MAX_S,
  MIN_S,
  SIZES,
  SOUNDS,
  costText,
  fixGuess,
  formWhy,
  lengthText,
  optionRaw,
  optionRules,
  optionValues,
  pickOption,
  shotBody,
  soundFits,
  soundOf,
  soundText,
  stillTime,
  stillsOn,
  styleId,
  tokensText,
  durText,
  NEW_FORM,
  type CodeForm,
  type Credit,
  type Sound,
} from "@/lib/code";

type Style = S<"CodeStyle">;
type Take = S<"Take">;
type Run = S<"Run">;
type Param = S<"ParamSchema">;

/** The styles that are on (GET /v1/studio/code/styles), once `on`; null while loading. */
export function useCodeStyles(on: boolean) {
  const [styles, setStyles] = useState<Style[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!on || styles) return;
    let stop = false;
    ok(api.GET("/v1/studio/code/styles"))
      .then((r) => !stop && setStyles(r.styles))
      .catch((e) => !stop && setError(message(e)));
    return () => {
      stop = true;
    };
  }, [on, styles]);
  return { styles, error };
}

/** A plan asked again 400 ms after its body settles (`post` answers it); `error` is studio's refusal in its words
 * ("No writer: set up the Assistant"). A plan of another body is no plan (its numbers would be wrong). */
export function usePlan<B>(body: B | null, post: (b: B) => Promise<S<"RunPlan">>) {
  const [plan, setPlan] = useState<{ key: string; plan?: S<"RunPlan">; error?: string } | null>(
    null,
  );
  const key = body ? JSON.stringify(body) : "";
  const poster = useRef(post);
  useEffect(() => {
    poster.current = post;
  });
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const t = setTimeout(() => {
      poster
        .current(JSON.parse(key) as B)
        .then((r) => !stop && setPlan({ key, plan: r }))
        .catch((e) => !stop && setPlan({ key, error: message(e) }));
    }, 400);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [key]);
  return plan?.key === key ? plan : null;
}

/** The shot's cost (POST …/code/shots with plan). */
export const useCodePlan = (body: S<"CodeShot"> | null) =>
  usePlan(body, (b) => ok(api.POST("/v1/studio/code/shots", { body: b })) as Promise<S<"RunPlan">>);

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
const SEED: Param = {
  name: "seed",
  type: "seed",
  label: "Seed",
  default: null,
} as unknown as Param;

/** The Code mark (cs-cm): a code take, on the stage tag, in Made with and on a strip tile. */
export function CodeMark({ children = "Code" }: { children?: React.ReactNode }) {
  return (
    <span className="cs-cm">
      <Code2 size={11} strokeWidth={2.25} aria-hidden />
      {children}
    </span>
  );
}

/** A style's tile (cs-st): its thumb with the 2D/3D badge, the name under it. */
function StyleTile({ s, on, onPick }: { s: Style; on: boolean; onPick: () => void }) {
  return (
    <button type="button" className="cs-st" aria-pressed={on} title={s.for} onClick={onPick}>
      <i>
        {safeUrl(s.thumb_url) && <img src={safeUrl(s.thumb_url)} alt="" loading="lazy" />}
        <u className={s.dim === "3d" ? "d3" : ""}>{s.dim === "3d" ? "3D" : "2D"}</u>
      </i>
      <b>{s.title}</b>
    </button>
  );
}

/** The Inspector of a code shot (frame 1): Made with on a code take (frame 4), Style, Options, Text, Advanced. */
export function CodeInspector({
  styles,
  style,
  form,
  setForm,
  take,
  hostLabel,
}: {
  styles: Style[] | null;
  style?: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  /** the shown take: Made with when it is a code shot */
  take?: Take;
  hostLabel: (h: string) => string;
}) {
  const admin = !!useUser()?.roles.includes("admin");
  const [open, setOpen] = useState<string | null>(null);
  const { errors } = style ? optionValues(style, form) : { errors: {} as Record<string, string> };
  const rules = style ? optionRules(style, form) : [];
  return (
    <>
      {take?.code && <MadeWith take={take} styles={styles} hostLabel={hostLabel} />}
      <section className="flex flex-col gap-2" aria-label="Style">
        <h2 className="heading flex items-center">
          Style
          <span className="grow" />
          <span className="mono font-normal">{styles?.length ?? ""}</span>
        </h2>
        <div className="grid grid-cols-3 gap-2">
          {styles?.map((s) => (
            <StyleTile
              key={styleId(s)}
              s={s}
              on={s === style}
              // a new style starts from its own options and texts
              onPick={() =>
                s !== style &&
                setForm({ ...form, style: styleId(s), options: {}, texts: {}, inputs: {} })
              }
            />
          ))}
          {admin && (
            <Link className="cs-st more" href={hubHref("plugins")} title="Hub › Plugins">
              <i>+ Styles</i>
              <b>&nbsp;</b>
            </Link>
          )}
        </div>
      </section>
      {style && style.options.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Options">
          <h2 className="heading">Options</h2>
          <div className="grid grid-cols-2 gap-2">
            {style.options.map((p) => {
              const f = fieldOf(p, `opt.${p.name}`);
              const raw = optionRaw(p, form);
              const set = (_: string, r: Raw) => setForm(pickOption(style, form, p.name, r));
              return p.type === "bool" ? (
                <Switch key={f.key} f={f} raw={raw} onChange={set} error={errors[p.name]} />
              ) : (
                <Tile
                  key={f.key}
                  f={f}
                  raw={raw}
                  error={errors[p.name]}
                  open={open === f.key}
                  setOpen={setOpen}
                  onChange={set}
                />
              );
            })}
          </div>
          {rules.map((r) => (
            <p key={r.name + r.text} role="alert" className="m-0 text-[12px] text-bad">
              {r.text}
            </p>
          ))}
        </section>
      )}
      {style && style.texts.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Text">
          <h2 className="heading">Text</h2>
          {style.texts.map((t) =>
            t.rows ? (
              <Rows
                key={t.name}
                t={t}
                rows={(form.texts[t.name] as Credit[] | undefined) ?? []}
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
      )}
      <section className="flex flex-col gap-2" aria-label="Advanced">
        <h2 className="heading">Advanced</h2>
        <div className="grid grid-cols-2 gap-2">
          <Writer
            form={form}
            setForm={setForm}
            admin={admin}
            open={open === "writer"}
            setOpen={setOpen}
          />
          <Tile
            f={fieldOf(SEED, "code.seed")}
            raw={form.seed}
            open={open === "code.seed"}
            setOpen={setOpen}
            onChange={(_, r) => setForm({ ...form, seed: String(r) })}
          />
        </div>
      </section>
    </>
  );
}

/** A rows text (Credits): a role and a name per line, × to remove, "Add credit"; only this list scrolls. */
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
  const one = t.label.toLowerCase().replace(/s$/, "");
  const edit = (i: number, j: 0 | 1, v: string) =>
    set(rows.map((r, k) => (k === i ? ((j ? [r[0], v] : [v, r[1]]) as Credit) : r)));
  return (
    <div
      role="group"
      aria-label={t.label}
      className={`flex ${height} flex-col gap-2 overflow-y-auto`}
    >
      {rows.map((r, i) => (
        <div key={i} className="cs-crow">
          <input
            aria-label={`${t.label} ${i + 1}, role`}
            placeholder="Role"
            maxLength={t.max}
            value={r[0]}
            onChange={(e) => edit(i, 0, e.target.value)}
            className="cs-fld"
          />
          <input
            aria-label={`${t.label} ${i + 1}, name`}
            placeholder="Name"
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

/** Advanced's Writer: the Assistant's model, or (admins) an enabled server or remote provider's model. */
function Writer({
  form,
  setForm,
  admin,
  open,
  setOpen,
}: {
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  admin: boolean;
  open: boolean;
  setOpen: (k: string | null) => void;
}) {
  const [list, setList] = useState<S<"Provider">[] | null>(null);
  useEffect(() => {
    if (!open || list) return;
    ok(api.GET("/v1/studio/admin/providers"))
      .then((r) =>
        setList(
          r.providers.filter((p) => p.enabled && (p.kind === "server" || p.kind === "remote")),
        ),
      )
      .catch(() => setList([]));
  }, [open, list]);
  const text = form.writer ? form.writer.model : "Assistant";
  const tile = (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[12px] text-t2">Writer</span>
      <span className="truncate font-semibold">{text}</span>
    </span>
  );
  if (!admin)
    return (
      <div className="set flex flex-col" title="The Assistant's model">
        {tile}
      </div>
    );
  const pick = (w: S<"CodeWriter"> | null) => {
    setForm({ ...form, writer: w });
    setOpen(null);
  };
  const rows: { w: S<"CodeWriter"> | null; label: string; sub?: string }[] = [
    { w: null, label: "Assistant", sub: "Its model" },
    ...(list ?? []).flatMap((p) =>
      p.models.map((m) => ({
        w: { provider: p.name, model: m },
        label: m,
        sub: p.title ?? p.name,
      })),
    ),
  ];
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(open ? null : "writer")}
        className="set bevel flex items-center"
      >
        {tile}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Writer"
          className="col-span-2 flex max-h-[220px] flex-col gap-0.5 overflow-y-auto bg-s1 p-2"
          style={{ borderRadius: "18px 18px 18px 8px" }}
        >
          {rows.map((r) => (
            <button
              key={r.w ? `${r.w.provider} ${r.w.model}` : "assistant"}
              type="button"
              role="menuitemradio"
              aria-checked={
                r.w
                  ? form.writer?.provider === r.w.provider && form.writer.model === r.w.model
                  : !form.writer
              }
              className="mi"
              onClick={() => pick(r.w)}
            >
              <span>
                {r.label}
                {r.sub && <small>{r.sub}</small>}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** A code take's own Made with rows: its style and version, writer and tokens (Create's Made with, the Gallery's). */
export function codeRows(take: Take, styles?: Style[] | null): [string, string][] {
  const c = take.code!;
  const title =
    c.title ??
    styles?.find((x) => x.pack === c.style.pack && x.name === c.style.name)?.title ??
    c.style.name;
  return [
    ["Style", `${title} · ${c.style.version}`],
    ["Writer", c.writer ? c.writer.model : "—"], // a re-render had none
    ["Tokens", tokensText(c.tokens)],
    ...(c.sound ? [["Sound", soundText(c.sound)] as [string, string]] : []), // plan 59 phase 6
  ];
}

/** Edit… (the Edit dialog, Change first) and Code (downloads the bundle, GET …/takes/{id}/code) on a code take. */
export function CodeButtons({ take }: { take: Take }) {
  const [error, setError] = useState("");
  const btn =
    "bevel inline-flex h-9 items-center justify-center gap-1.5 rounded-[10px] border border-s5 bg-s3 text-[13px] font-medium";
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className={btn}
          title="Edit code shot"
          onClick={() => openTakeDialog({ code: take.id, title: take.title, change: true })}
        >
          <Pencil size={14} aria-hidden />
          Edit…
        </button>
        <button
          type="button"
          className={btn}
          title="Download code"
          onClick={() => downloadCode(take.id).catch((e) => setError(message(e)))}
        >
          <Download size={14} aria-hidden />
          Code
        </button>
      </div>
      {error && <p className="m-0 text-[12px] text-bad">{error}</p>}
    </>
  );
}

/** Made with on a code take (frame 4): style and version, writer, tokens, render time and host, size; Edit… and
 * Code. */
function MadeWith({
  take,
  styles,
  hostLabel,
}: {
  take: Take;
  /** the styles on: a style's title when the take carries none */
  styles: Style[] | null;
  hostLabel: (h: string) => string;
}) {
  const v = take.video;
  const size = [
    take.width && take.height && `${take.width} × ${take.height}`,
    v?.fps && `${+v.fps.toFixed(2)} fps`,
    v && lengthText(Math.round(v.duration_s)),
  ]
    .filter(Boolean)
    .join(" · ");
  const render = [
    renderTime(take.made_with?.render_s).replace("⏱ ", ""),
    take.made_with?.host && hostLabel(take.made_with.host),
  ]
    .filter(Boolean)
    .join(" · ");
  const rows: [string, string, boolean?][] = [
    ...codeRows(take, styles).map(
      ([k, val]) => [k, val, k === "Tokens"] as [string, string, boolean],
    ),
    ...(render ? [["Render", render, true] as [string, string, boolean]] : []),
    ...(size ? [["Size", size, true] as [string, string, boolean]] : []),
  ];
  return (
    <section
      aria-label="Made with"
      className="flex flex-col gap-2.5 rounded-[14px] bg-s1 px-3.5 py-3"
    >
      <h2 className="heading flex items-center">
        Made with
        <span className="grow" />
        <CodeMark />
      </h2>
      <dl className="m-0 grid grid-cols-[56px_1fr] gap-x-2.5 gap-y-1 text-[13px]">
        {rows.map(([k, val, mono]) => (
          <div key={k} className="contents">
            <dt className="text-t2">{k}</dt>
            <dd className={`m-0 ${mono ? "mono text-[12px]" : ""}`}>{val}</dd>
          </div>
        ))}
      </dl>
      <CodeButtons take={take} />
    </section>
  );
}

/** A style input's tile in the composer ("Logo · Pier mark"), its picker, × to clear. */
function InputTile({
  input,
  takeId,
  onPick,
  openerRef,
}: {
  input: Style["inputs"][number];
  takeId?: string;
  onPick: (id: string) => void;
  openerRef?: React.MutableRefObject<(() => void) | null>;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openerRef) openerRef.current = () => setOpen(true);
  }, [openerRef]);
  const t = useTakes(takeId ? [takeId] : [])(takeId ?? "");
  const name = takeId
    ? (t?.title ?? (t === null ? "gone" : "…"))
    : input.optional
      ? "None"
      : "Pick one";
  const thumb = t && t.kind !== "audio" ? safeUrl(t.thumb_url) : undefined;
  return (
    <div className="relative flex min-w-0 flex-[0_1_200px]">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${input.label}: ${name}`}
        onClick={() => setOpen(true)}
        className="bevel flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl bg-s3 px-3 py-1.5 text-left"
      >
        {thumb ? (
          <img src={thumb} alt="" className="h-7 w-11 shrink-0 rounded-md object-cover" />
        ) : (
          <span
            aria-hidden
            className={`h-7 w-11 shrink-0 rounded-md ${t?.kind === "audio" ? "wave" : "border border-dashed border-dash"}`}
          />
        )}
        <span className="flex min-w-0 flex-col">
          <small className="mono text-[10px] text-t2">{input.label}</small>
          <b className="truncate text-[13px] font-semibold">{name}</b>
        </span>
      </button>
      {takeId && (
        <button
          type="button"
          aria-label={`Clear ${input.label}`}
          onClick={() => onPick("")}
          className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-md bg-s4 text-t2"
        >
          <X size={13} aria-hidden />
        </button>
      )}
      <GalleryPicker
        open={open}
        onClose={() => setOpen(false)}
        max={1}
        title={input.label}
        kind={input.accepts === "audio" ? null : input.accepts}
        only={(x) => x.kind === input.accepts}
        audioUpload={input.accepts === "audio"}
        onPick={(ts) => ts[0] && onPick(ts[0].id)}
      />
    </div>
  );
}

/** The length chip and its popup: the picks, or any whole second from 2 s to 20 min typed (Create's composer, Edit). */
export function LengthChip({
  id,
  value,
  onChange,
  open,
  setOpen,
}: {
  id: string;
  value: number;
  onChange: (seconds: number) => void;
  open: boolean;
  setOpen: (id: string | null) => void;
}) {
  return (
    <ChipPop
      id={id}
      label="Length"
      text={lengthText(value)}
      open={open}
      setOpen={setOpen}
      width="w-72"
    >
      <span className="heading">Length</span>
      <div className="flex flex-wrap gap-1.5">
        {LENGTHS.map((s) => (
          <button
            key={s}
            type="button"
            className="opt bevel min-w-14 text-[13px]"
            aria-pressed={value === s}
            onClick={() => {
              onChange(s);
              setOpen(null);
            }}
          >
            {lengthText(s)}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[12px] text-t2">
        Seconds
        <input
          type="number"
          min={MIN_S}
          max={MAX_S}
          step={1}
          defaultValue={value}
          onChange={(e) => {
            const n = Math.round(Number(e.target.value));
            if (n >= MIN_S && n <= MAX_S) onChange(n);
          }}
          className="mono h-9 min-w-0 flex-1 rounded-lg border-0 bg-s4 px-2 text-[13px] font-semibold text-t1"
        />
      </label>
    </ChipPop>
  );
}

/** The Sound chip and its popup (plan 59 phase 6): Off, Music, Music + effects; a pick the style can't make is
 * greyed (Create's composer, Edit). */
export function SoundChip({
  id,
  value,
  style,
  onChange,
  open,
  setOpen,
}: {
  id: string;
  value: Sound;
  style?: Pick<Style, "sound">;
  onChange: (v: Sound) => void;
  open: boolean;
  setOpen: (id: string | null) => void;
}) {
  const shown = soundOf(value, style);
  return (
    <ChipPop
      id={id}
      label="Sound"
      text={soundText(shown)}
      open={open}
      setOpen={setOpen}
      width="w-60"
    >
      <span className="heading">Sound</span>
      <div className="flex flex-col gap-1.5">
        {SOUNDS.map(([v, words]) => (
          <button
            key={v}
            type="button"
            className="opt bevel text-[13px]"
            aria-pressed={shown === v}
            disabled={!soundFits(v, style)}
            onClick={() => {
              onChange(v);
              setOpen(null);
            }}
          >
            {words}
          </button>
        ))}
      </div>
    </ChipPop>
  );
}

/** The composer of a code shot (frames 1-2): the style's inputs, the prompt, the chips (Code, the host, size, fps,
 * length, Sound, Stills first, All settings) and Generate with its cost, or why it cannot go. */
export function CodeComposer({
  style,
  form,
  setForm,
  plan,
  host,
  busy,
  queue,
  blocked,
  settings,
  onSend,
}: {
  style?: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  plan: ReturnType<typeof useCodePlan>;
  /** the machine it would render on ("Mac"), once the plan says */
  host?: string;
  busy: boolean;
  /** a run is active: the key adds to the queue */
  queue: boolean;
  /** why nothing can be sent now (the studio is down) */
  blocked?: string | null;
  /** the All settings button */
  settings: React.ReactNode;
  onSend: () => void;
}) {
  const [pop, setPop] = useState<string | null>(null);
  const firstPicker = useRef<(() => void) | null>(null);
  const why = blocked ?? formWhy(style, form);
  const fits = plan?.plan?.code?.fits ?? plan?.error ?? null;
  const short = (s: string) => s.split(":")[0];
  const line = why ?? (fits ? short(fits) : plan?.plan?.code ? costText(plan.plan.code) : "");
  const stills = stillsOn(form, style);
  return (
    <form
      aria-label="Composer"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!why && !fits && !busy) onSend();
      }}
      className="panel flex min-w-0 flex-[1_1_520px] flex-col gap-2 bg-s2 px-2.5 py-2.5 [box-shadow:0_16px_40px_color-mix(in_srgb,var(--shd)_45%,transparent)]"
    >
      {style && style.inputs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {style.inputs.map((i, k) => (
            <InputTile
              key={i.name}
              input={i}
              takeId={form.inputs[i.name]}
              openerRef={k === 0 ? firstPicker : undefined}
              onPick={(id) => setForm({ ...form, inputs: { ...form.inputs, [i.name]: id } })}
            />
          ))}
        </div>
      )}
      <textarea
        rows={2}
        aria-label="Prompt"
        placeholder="What it shows"
        value={form.prompt}
        onChange={(e) => setForm({ ...form, prompt: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        className="min-h-[48px] w-full grow resize-none border-0 bg-transparent px-1.5 py-0.5 text-[15px] leading-[22px] text-t1 outline-0 placeholder:text-t2"
      />
      {fits && !why && (
        <p role="status" className="why">
          {fits}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {style && style.inputs.length > 0 && (
          <button
            type="button"
            className="chip bevel rounded-[10px] bg-s4"
            aria-label={`Add ${style.inputs
              .map((i) => i.accepts)
              .filter((x, i, a) => a.indexOf(x) === i)
              .join(" or ")}`}
            onClick={() => firstPicker.current?.()}
          >
            <Plus size={14} aria-hidden />
          </button>
        )}
        <span
          className="chip bevel inline-flex items-center rounded-[10px] bg-s4"
          title={style?.title}
        >
          Code
        </span>
        {host && (
          <span className="chip bevel inline-flex items-center rounded-[10px] bg-s4">{host}</span>
        )}
        <ChipPop
          id="code-size"
          label="Size"
          text={`${form.width} × ${form.height}`}
          open={pop === "code-size"}
          setOpen={setPop}
          width="w-64"
        >
          <span className="heading">Size</span>
          <div className="grid grid-cols-2 gap-1.5">
            {SIZES.map(([w, h]) => (
              <button
                key={`${w}x${h}`}
                type="button"
                className="opt bevel mono text-[12px]"
                aria-pressed={form.width === w && form.height === h}
                onClick={() => {
                  setForm({ ...form, width: w, height: h });
                  setPop(null);
                }}
              >
                {w} × {h}
              </button>
            ))}
          </div>
        </ChipPop>
        <ChipPop
          id="code-fps"
          label="fps"
          text={`${form.fps} fps`}
          open={pop === "code-fps"}
          setOpen={setPop}
          width="w-56"
        >
          <span className="heading">fps</span>
          <div className="flex gap-1.5">
            {FPS.map((n) => (
              <button
                key={n}
                type="button"
                className="opt bevel min-w-11 text-[13px]"
                aria-pressed={form.fps === n}
                onClick={() => {
                  setForm({ ...form, fps: n });
                  setPop(null);
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </ChipPop>
        <LengthChip
          id="code-length"
          value={form.length}
          onChange={(length) => setForm({ ...form, length })}
          open={pop === "code-length"}
          setOpen={setPop}
        />
        <SoundChip
          id="code-sound"
          value={form.sound}
          style={style}
          onChange={(sound) => setForm({ ...form, sound })}
          open={pop === "code-sound"}
          setOpen={setPop}
        />
        <span className="chip bevel inline-flex items-center gap-2 rounded-[10px] bg-s4">
          <span id="code-stills-l">Stills first</span>
          <button
            type="button"
            role="switch"
            aria-checked={stills}
            aria-labelledby="code-stills-l"
            onClick={() => setForm({ ...form, stills: !stills })}
            className="flex h-5 w-[34px] shrink-0 rounded-full border border-line p-0.5"
            style={{ background: stills ? "var(--a1)" : "var(--s1)" }}
          >
            <span
              className="block size-3.5 rounded-full transition-transform"
              style={{
                background: stills ? "var(--on1)" : "var(--t2)",
                transform: stills ? "translateX(14px)" : undefined,
              }}
            />
          </button>
        </span>
        {settings}
        <button
          type="submit"
          title="Generate (⌘ or Ctrl + Enter)"
          className="key ml-auto flex h-14 flex-col items-center justify-center gap-px bg-a2 px-6 text-[var(--on2)]"
          disabled={busy || !!why || !!fits}
        >
          <span className="text-sm">
            {busy
              ? "Sending…"
              : why === "Write a prompt"
                ? why
                : queue
                  ? "Add to queue"
                  : "Generate"}
          </span>
          {!busy && line && why !== "Write a prompt" && (
            <span className="mono text-[11px] font-medium">{line}</span>
          )}
        </button>
      </div>
    </form>
  );
}

/** The writer's stills under the run strip (cs-ss): the time on each; the one on the stage ringed. */
export function CodeStills({
  stills,
  current,
  onPick,
}: {
  stills: S<"CodeStill">[];
  current: number;
  onPick: (i: number) => void;
}) {
  return (
    <div role="group" aria-label="Stills" className="cs-ss shrink-0">
      {stills.map((s, i) => (
        <button
          key={`${s.t} ${i}`}
          type="button"
          className="sl"
          aria-current={i === current || undefined}
          aria-label={`Still at ${stillTime(s.t)}`}
          onClick={() => onPick(i)}
        >
          {safeUrl(s.url) && <img src={safeUrl(s.url)} alt="" />}
          <em>{stillTime(s.t)}</em>
        </button>
      ))}
    </div>
  );
}

/** A still on the stage ("Still · 0:04"), as large as fits. */
export function StillStage({
  still,
  size,
}: {
  still: S<"CodeStill">;
  size?: { w: number; h: number };
}) {
  return (
    <div className="panel relative min-h-[300px] grow bg-inset">
      <span className="mono absolute top-4 left-4 rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px]">
        Still · {stillTime(still.t)}
      </span>
      <div
        className="absolute inset-x-6 top-[56px] bottom-5 flex items-center justify-center"
        style={{ containerType: "size" }}
      >
        {safeUrl(still.url) && (
          <img
            src={safeUrl(still.url)}
            alt={`Still at ${stillTime(still.t)}`}
            className="rounded-[10px] object-contain"
            style={
              size
                ? {
                    width: `min(100cqw, 100cqh * ${size.w / size.h})`,
                    aspectRatio: `${size.w} / ${size.h}`,
                  }
                : { maxWidth: "100%", maxHeight: "100%" }
            }
          />
        )}
      </div>
    </div>
  );
}

/** The style's thumb on an empty Create ("Cutline · sample", frame 1). */
export function StyleSample({ style }: { style: Style }) {
  return (
    <div className="panel relative flex min-h-[300px] grow items-center justify-center bg-inset px-6 pt-14 pb-5">
      <span className="mono absolute top-4 left-4 rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px]">
        {style.title} · sample
      </span>
      {safeUrl(style.thumb_url) && (
        <img
          src={safeUrl(style.thumb_url)}
          alt={`${style.title} sample`}
          className="aspect-video h-full max-h-[330px] max-w-full rounded-[10px] object-cover"
        />
      )}
    </div>
  );
}

/** Stills first's wait (frame 3): the change line, Fix with its token guess, and the Render key with the render
 * time (the shot's plan at its size, fps and length) and 0 tokens. After 3 fix rounds only Render. */
export function CodeWait({
  run,
  style,
  onDone,
  onError,
}: {
  run: Run;
  style?: Style;
  onDone: (r: Run) => void;
  onError: (msg: string) => void;
}) {
  const c = run.code!;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const node = Object.keys(run.inputs)
    .find((k) => k.endsWith(".frames"))
    ?.split(".")[0];
  const n = (k: string) => Number(run.inputs[`${node}.${k}`]);
  const body =
    style && node && n("fps") > 0
      ? {
          ...shotBody(
            style,
            {
              ...NEW_FORM,
              stills: false,
              width: n("width"),
              height: n("height"),
              fps: n("fps"),
              length: Math.round(n("frames") / n("fps")),
            },
            null,
            true,
          ),
          options: undefined,
          texts: undefined,
        }
      : null;
  const plan = useCodePlan(body);
  const render = plan?.plan?.code?.render_s;
  const go = async (action: "render" | "fix") => {
    setBusy(true);
    try {
      onDone(
        await ok(
          api.POST("/v1/studio/runs/{run_id}/code", {
            params: { path: { run_id: run.id } },
            body: action === "fix" ? { action, note: note.trim() } : { action },
          }),
        ),
      );
      setNote("");
    } catch (e) {
      onError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const canFix = c.round < 3;
  return (
    <div
      className="panel flex shrink-0 items-center gap-2.5 bg-s2 p-2.5"
      role="group"
      aria-label="Stills first"
    >
      <input
        aria-label="Change"
        placeholder={canFix ? "What to change" : "Fixes used: Render"}
        disabled={!canFix || busy}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && note.trim()) void go("fix");
        }}
        className="h-11 min-w-0 flex-1 rounded-[10px] border-0 bg-s1 px-2.5 text-[14px] text-t1 outline-0 placeholder:text-t2"
      />
      <button
        type="button"
        className="bevel h-11 shrink-0 rounded-[10px] border border-s5 bg-s3 px-3.5 text-[13px] font-medium"
        disabled={!canFix || busy || !note.trim()}
        onClick={() => void go("fix")}
      >
        Fix{" "}
        <span className="mono text-[11px] font-normal text-t2">
          · ≈ {tokensText(fixGuess(c))} tokens
        </span>
      </button>
      <button
        type="button"
        className="key flex h-14 shrink-0 flex-col items-center justify-center gap-px bg-a2 px-6 text-[var(--on2)]"
        disabled={busy}
        onClick={() => void go("render")}
      >
        <span className="text-sm">Render</span>
        <span className="mono text-[11px] font-medium">
          {render != null ? `≈ ${durText(render)} · ` : ""}0 tokens
        </span>
      </button>
    </div>
  );
}

/** A shot that failed while it was written and kept its page (Token budget spent; Run.code.kept): one line, Fix makes
 * a new shot from that page (POST …/runs/{id}/code {action: fix}). */
export function CodeFix({
  run,
  onDone,
  onError,
}: {
  run: Run;
  onDone: (r: Run) => void;
  onError: (msg: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const fix = async () => {
    setBusy(true);
    try {
      onDone(
        await ok(
          api.POST("/v1/studio/runs/{run_id}/code", {
            params: { path: { run_id: run.id } },
            body: { action: "fix", note: note.trim() },
          }),
        ),
      );
      setNote("");
    } catch (e) {
      onError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className="panel flex shrink-0 items-center gap-2.5 bg-s2 p-2.5"
      role="group"
      aria-label="Fix"
    >
      <input
        aria-label="Change"
        placeholder="What to change"
        disabled={busy}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && note.trim()) void fix();
        }}
        className="h-11 min-w-0 flex-1 rounded-[10px] border-0 bg-s1 px-2.5 text-[14px] text-t1 outline-0 placeholder:text-t2"
      />
      <button
        type="button"
        className="bevel h-11 shrink-0 rounded-[10px] border border-s5 bg-s3 px-3.5 text-[13px] font-medium"
        disabled={busy || !note.trim()}
        onClick={() => void fix()}
      >
        Fix
      </button>
    </div>
  );
}

/** The right side of a code run's strip: tokens so far and the time left ("41k tokens · ≈ 2 min left"). */
export function codeRunLine(run: Run) {
  const c = run.code;
  if (!c) return "";
  const t = c.tokens_in + c.tokens_out;
  const left =
    run.progress?.eta_s != null && isActive(run.status)
      ? `≈ ${clock(run.progress.eta_s)} left`
      : "";
  return [t > 0 && `${tokensText(t)} tokens`, left].filter(Boolean).join(" · ");
}
