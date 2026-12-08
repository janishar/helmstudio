"use client";
// Code shots in Create (plan 59 phase 3, API 1.137; docs/mock/CodeShots.dc.html frames 1-4; design system CodeShot):
// the style tiles, options, texts and Advanced in the Inspector; the inputs, prompt, chips and the Generate key with
// its cost in the composer; the stills strip and, while Stills first waits, Fix and Render; Made with on a code take.
import { useEffect, useRef, useState } from "react";
import { Code2, Download, MoreHorizontal, Pencil, Plus, X } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { CodeOptions, CodeTexts, CustomSize, fieldOf } from "@/components/create/code-form";
import { useUser } from "@/components/shell";
import { ChipPop, Tile } from "@/components/create/form";
import { GalleryPicker } from "@/components/gallery/picker";
import { StylePicker } from "@/components/create/style-picker";
import { useTakes } from "@/lib/take-cache";
import { codeActions, downloadCode, openTakeDialog } from "@/components/take/dialogs";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl, clock } from "@/lib/format";
import { isActive, renderTime } from "@/lib/runs";
import {
  FPS,
  LENGTHS,
  MAX_S,
  MIN_S,
  SIZES,
  SOUNDS,
  clipLength,
  costText,
  fixGuess,
  formWhy,
  lengthText,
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
  type Sound,
} from "@/lib/code";

type Style = S<"CodeStyle">;
type Take = S<"Take">;
type Run = S<"Run">;
type Param = S<"ParamSchema">;

/** The styles that are on (GET /v1/studio/code/styles), once `on`; null while loading. `list` adds the packs and
 * your recent styles (alpha.11 row 18); asked again when `fresh` changes; `reload` asks again (a pack turned on or off,
 * Retry). */
export function useCodeStyles(on: boolean, fresh = 0) {
  const [list, setList] = useState<S<"CodeStyleList"> | null>(null);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    ok(api.GET("/v1/studio/code/styles"))
      .then((r) => !stop && (setList(r), setError("")))
      .catch((e) => !stop && setError(message(e)));
    return () => {
      stop = true;
    };
  }, [on, asked, fresh]);
  return { list, styles: list?.styles ?? null, error, reload: () => setAsked((n) => n + 1) };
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

export { fieldOf };
const SEED: Param = {
  name: "seed",
  type: "seed",
  label: "Seed",
  default: null,
} as unknown as Param;

// Options' first tiles in Create (CD14): Sound and Stills first as enums of their words
const SOUND_TILE = {
  name: "sound",
  type: "enum",
  label: "Sound",
  enum: SOUNDS.map(([, w]) => w),
} as unknown as Param;
const STILLS_TILE = {
  name: "stills",
  type: "enum",
  label: "Stills first",
  enum: ["On", "Off"],
} as unknown as Param;
const soundWords = (v: Sound) => SOUNDS.find(([x]) => x === v)![1];

/** The Code mark (cs-cm): a code take, on the stage tag, in Made with and on a strip tile. */
export function CodeMark({ children = "Code" }: { children?: React.ReactNode }) {
  return (
    <span className="cs-cm">
      <Code2 size={11} strokeWidth={2.25} aria-hidden />
      {children}
    </span>
  );
}

/** The Inspector of a code shot (frame 1): Style, Options, Text, Advanced, then Made with on a code take (CD14). */
export function CodeInspector({
  list,
  stylesError,
  reload,
  style,
  offStyle,
  form,
  setForm,
  take,
  hostLabel,
}: {
  /** the styles that are on, their packs and your recent ones */
  list: S<"CodeStyleList"> | null;
  stylesError: string;
  reload: () => void;
  style?: Style;
  /** the chosen style when its pack is off now */
  offStyle?: Style;
  form: CodeForm;
  setForm: (f: CodeForm) => void;
  /** the shown take: Made with when it is a code shot */
  take?: Take;
  hostLabel: (h: string) => string;
}) {
  const admin = !!useUser()?.roles.includes("admin");
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <StylePicker
        list={list}
        error={stylesError}
        reload={reload}
        chosen={style}
        offStyle={offStyle}
        // a new style starts from its own options and texts
        onUse={(s) => setForm({ ...form, style: styleId(s), options: {}, texts: {}, inputs: {} })}
      />
      {style && (
        <CodeOptions
          style={style}
          form={form}
          setForm={setForm}
          prefix="opt"
          open={open}
          setOpen={setOpen}
          // the composer's Sound and Stills first chips as the first tiles (RedesignCreateDeep CD14)
          lead={
            <>
              <Tile
                f={fieldOf(SOUND_TILE, "code.sound")}
                raw={soundWords(soundOf(form.sound, style))}
                choices={SOUNDS.filter(([v]) => soundFits(v, style)).map(([, w]) => w)}
                open={open === "code.sound"}
                setOpen={setOpen}
                onChange={(_, r) =>
                  setForm({ ...form, sound: SOUNDS.find(([, w]) => w === r)?.[0] ?? "off" })
                }
              />
              <Tile
                f={fieldOf(STILLS_TILE, "code.stills")}
                raw={stillsOn(form, style) ? "On" : "Off"}
                open={open === "code.stills"}
                setOpen={setOpen}
                onChange={(_, r) => setForm({ ...form, stills: r === "On" })}
              />
            </>
          }
        />
      )}
      {style && <CodeTexts style={style} form={form} setForm={setForm} />}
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
      {/* CD14: Made with last, one line */}
      {take?.code && <MadeWith take={take} styles={list?.styles ?? null} hostLabel={hostLabel} />}
    </>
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
    "bevel inline-flex h-9 items-center justify-center gap-1.5 rounded-field border border-s5 bg-s3 text-[13px] font-medium";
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

/** Made with on a code take (RedesignCreateDeep CD14): one line (style, tokens, render time, host) and a ⋯ with the
 * take's code rows (Edit code shot…, Re-render…, Download code); a right-click opens the same menu. */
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
  const [error, setError] = useState("");
  const line = [
    codeRows(take, styles)[0][1].split(" · ")[0],
    tokensText(take.code!.tokens),
    renderTime(take.made_with?.render_s).replace("⏱ ", ""),
    take.made_with?.host && hostLabel(take.made_with.host),
  ]
    .filter(Boolean)
    .join(" · ");
  const menu = (e: React.MouseEvent) =>
    openMenu(e, { title: take.title, items: codeActions(take, { onError: setError }) });
  return (
    <section aria-label="Made with" className="flex flex-col gap-2" onContextMenu={menu}>
      <h2 className="heading">Made with</h2>
      <div className="flex items-center gap-1.5">
        <span className="mono min-w-0 grow truncate text-meta text-t2" title={line}>
          {line}
        </span>
        <button
          type="button"
          className="ghost size-7 shrink-0 p-0"
          aria-label="More for Made with"
          aria-haspopup="menu"
          onClick={menu}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>
      {error && <p className="m-0 text-meta text-bad">{error}</p>}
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
  /** the take picked ("" when cleared) */
  onPick: (id: string, take?: Take) => void;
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
          <small className="mono text-[11px] text-t2">{input.label}</small>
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
        onPick={(ts) => ts[0] && onPick(ts[0].id, ts[0])}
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
  // CD14: "≈ 1 min · 30k" (the key says what the number is)
  const line =
    why ??
    (fits ? short(fits) : plan?.plan?.code ? costText(plan.plan.code).replace(/ tokens$/, "") : "");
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
              onPick={(id, t) =>
                setForm({
                  ...form,
                  inputs: { ...form.inputs, [i.name]: id },
                  // a clip under the shot: the shot as long as the clip; cleared: the default length
                  ...(i.accepts === "video" && t?.video
                    ? { length: clipLength(t.video.duration_s) }
                    : {}),
                  ...(i.accepts === "video" && !id ? { length: NEW_FORM.length } : {}),
                })
              }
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
            className="chip bevel rounded-field bg-s4"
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
          className="chip bevel inline-flex items-center rounded-field bg-s4"
          title={style?.title}
        >
          Code
        </span>
        {host && (
          <span className="chip bevel inline-flex items-center rounded-field bg-s4">{host}</span>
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
          {/* API 1.138 (MagicCodeShots 2b): six sizes and a custom one */}
          <span className="heading">Custom</span>
          <CustomSize
            key={pop === "code-size" ? "open" : "shut"} // each open starts from the size now
            width={form.width}
            height={form.height}
            onChange={(width, height) => setForm({ ...form, width, height })}
          />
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
        {/* CD14: a toggle chip, on when pressed */}
        <button
          type="button"
          className="chip"
          aria-pressed={stills}
          onClick={() => setForm({ ...form, stills: !stills })}
        >
          Stills first
        </button>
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
            className="rounded-field object-contain"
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
          className="aspect-video h-full max-h-[330px] max-w-full rounded-field object-cover"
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
  stop,
  focus,
  renderS,
}: {
  run: Run;
  style?: Style;
  onDone: (r: Run) => void;
  onError: (msg: string) => void;
  /** Magic's block dialog (MagicCodeShots frame 3): Stop beside Render */
  stop?: () => void;
  /** Magic's Fix… opens the dialog at the change line */
  focus?: boolean;
  /** Magic: the board plan's render time, when this shot's own plan gives none */
  renderS?: number;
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
  const render = plan?.plan?.code?.render_s ?? renderS;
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
    <FixBar
      label="Stills first"
      note={note}
      setNote={setNote}
      busy={busy}
      // CD15: after 3 rounds the field says so and only Render goes
      placeholder={canFix ? "Change" : `${c.round} / 3 fixes used`}
      canFix={canFix}
      guess={fixGuess(c)}
      onFix={() => void go("fix")}
      focus={focus}
      stop={stop}
    >
      <button
        type="button"
        className="key flex h-9 shrink-0 items-center gap-2 bg-a2 px-4 text-[var(--on2)]"
        disabled={busy}
        onClick={() => void go("render")}
      >
        <span className="text-ui">Render</span>
        <span className="mono text-micro">
          {render != null ? `≈ ${durText(render)} · ` : ""}0 tokens
        </span>
      </button>
    </FixBar>
  );
}

/** The wait bar (RedesignCreateDeep CD15): the change field, Fix with its token guess and Stop as ghosts, then the
 * key (Render) when there is one. */
function FixBar({
  label,
  note,
  setNote,
  busy,
  placeholder,
  canFix = true,
  guess,
  onFix,
  focus,
  stop,
  children,
}: {
  label: string;
  note: string;
  setNote: (s: string) => void;
  busy: boolean;
  placeholder: string;
  canFix?: boolean;
  /** Fix's token guess, when known */
  guess?: number;
  onFix: () => void;
  focus?: boolean;
  stop?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div
      className="panel flex shrink-0 items-center gap-2 bg-s2 p-2"
      role="group"
      aria-label={label}
    >
      <input
        autoFocus={focus}
        aria-label="Change"
        placeholder={placeholder}
        disabled={!canFix || busy}
        value={note}
        maxLength={500}
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && note.trim()) onFix();
        }}
        className="h-9 min-w-0 flex-1 rounded-field border-0 bg-s1 px-2.5 text-body text-t1 outline-0 placeholder:text-t2"
      />
      <button
        type="button"
        className="ghost shrink-0"
        disabled={!canFix || busy || !note.trim()}
        onClick={onFix}
      >
        Fix
        {guess != null && <span className="mono text-micro">≈ {tokensText(guess)}</span>}
      </button>
      {stop && (
        <button type="button" className="ghost shrink-0" disabled={busy} onClick={stop}>
          Stop
        </button>
      )}
      {children}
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
    <FixBar
      label="Fix"
      note={note}
      setNote={setNote}
      busy={busy}
      placeholder="Change"
      guess={run.code ? fixGuess(run.code) : undefined}
      onFix={() => void fix()}
    />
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
