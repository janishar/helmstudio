"use client";
// plan 62 MD11: Writer (the model) and Run on lead the foot; the style's options are one chip, Options · N, a row
// each.
// A Code shot opened (plan 60 phase 2, API 1.138; docs/mock/MagicCodeShots.dc.html frames 2, 2b and 3; design system
// MagicBlockDialog, Code mode): the block dialog's parts for a video block on the code workflow. Top: Model and Run on.
// Left: the style card and quick thumbs, Text, the prompt (it grows), the style's inputs as @ picks, Brief. Right: the
// style's sample until a take; at the wait its stills. Foot: Length, Size (Board or any even size), Seed, Fit, Time,
// Look, the style's options as chips, Stills first, Advanced; Run with time and tokens. At the wait the foot gives way
// to the change line, Fix, Stop and Render. One screen, no scrolling (plan 53).
import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, Dices } from "lucide-react";
import { api, ok, type S } from "@/lib/api";
import { Seg } from "@/components/gallery/revoice";
import { StylePicker } from "@/components/create/style-picker";
import { CodeTexts, CustomSize, OptionRules } from "@/components/create/code-form";
import {
  CodeFix,
  CodeStills,
  CodeWait,
  StillStage,
  StyleSample,
  useCodeStyles,
} from "@/components/create/code";
import { AtText } from "@/components/magic/at-text";
import { refText } from "@/components/magic/lanes";
import {
  ChipPop,
  GROW,
  LookSwitch,
  PickRow,
  RunOnField,
  type ReqChip,
  type RequestParts,
} from "@/components/magic/request";
import { costText, durText, optionRaw, pickOption, styleId, tokensText } from "@/lib/code";
import {
  lookFor,
  shown,
  withLook,
  type Block,
  type Doc,
  type MagicRequest,
  type Ref,
  type Takes,
} from "@/lib/magic";
import { openMenu } from "@/components/context-menu";
import {
  briefLine,
  briefOf,
  codeOf,
  codeRunOf,
  formOf,
  inputPicks,
  keptRunOf,
  offStyleOf,
} from "@/lib/magic-code";
import { kindOf, type BlockRun, type Estimate, type Kinds } from "@/lib/magic-standard";
import type { Act } from "@/components/magic/menus";

type Style = S<"CodeStyle">;
type Param = S<"ParamSchema">;

/** The block dialog's parts for a Code shot: RequestParts, the right pane's stage in place of the take's, the foot
 * in place of the chips (at the wait), and the Run key's words. */
export type CodeParts = RequestParts & {
  stage?: ReactNode;
  foot?: ReactNode;
  run: { label: string; line?: string; off?: string };
};

const keyOf = (r?: Ref) => (!r ? "" : "asset" in r ? `a:${r.asset}` : `b:${r.block}:${r.part}`);

/** A pick's picture: an asset's first sheet take, a block's shown take (a CSS background). */
function artOf(d: Doc, takes: Takes, r: Ref) {
  if ("asset" in r) {
    const t = d.assets.find((x) => x.id === r.asset)?.sheet[0];
    return t ? takes[t]?.art : undefined;
  }
  const x = d.blocks.find((y) => y.id === r.block);
  return x ? shown(x, takes)?.art : undefined;
}

/** An option's value as its chip says it: On/Off, the enum's value, the number. */
const optionText = (p: Param, raw: unknown) =>
  p.type === "bool" ? (raw === true || raw === "true" ? "On" : "Off") : String(raw ?? "—");

/** One option as a foot chip's popup: the enum's values, On / Off, a number or a line. */
function OptionBody({
  style,
  p,
  form,
  set,
}: {
  style: Style;
  p: Param;
  form: ReturnType<typeof formOf>;
  set: (f: ReturnType<typeof formOf>) => void;
}) {
  const raw = optionRaw(p, form);
  const put = (v: string | boolean) => set(pickOption(style, form, p.name, v as never));
  if (p.type === "enum")
    return (
      <div className="flex flex-col gap-1" role="group" aria-label={p.label ?? p.name}>
        {(p.enum ?? []).map((v) => (
          <button
            key={v}
            type="button"
            className="vr"
            aria-pressed={String(raw) === v}
            onClick={() => put(v)}
          >
            {v}
          </button>
        ))}
      </div>
    );
  if (p.type === "bool")
    return (
      <Seg
        label={p.label ?? p.name}
        value={raw === true || raw === "true" ? "on" : "off"}
        options={[
          ["off", "Off"],
          ["on", "On"],
        ]}
        onChange={(v) => put(v === "on")}
      />
    );
  const num = p.type === "int" || p.type === "float";
  return (
    <input
      type={num ? "number" : "text"}
      aria-label={p.label ?? p.name}
      className="in mono h-8 px-2 text-[13px]"
      min={p.min ?? undefined}
      max={p.max ?? undefined}
      step={p.step ?? (p.type === "float" ? "any" : 1)}
      value={String(raw ?? "")}
      onChange={(e) => put(e.target.value)}
    />
  );
}

/** A run of the board read whole (CodeWait needs its inputs), again on each new round or step. */
function useRun(id?: string, key = "") {
  const [run, setRun] = useState<S<"Run"> | null>(null);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: id } } })).then(
      (r) => !stop && setRun(r),
      () => undefined,
    );
    return () => {
      stop = true;
    };
  }, [id, key]);
  return id && run?.id === id ? run : null;
}

export function CodeRequest({
  act: a,
  doc: d,
  block: b,
  kinds,
  request: req,
  onChange: setReq,
  runs,
  estimate,
  changed,
  runOn,
  onEditLook,
  slots,
}: {
  act: Act;
  doc: Doc;
  block: Block;
  kinds: Kinds | null;
  request: MagicRequest;
  onChange: (r: MagicRequest) => void;
  /** this block's runs */
  runs: BlockRun[];
  estimate?: Estimate;
  /** the request was changed in the dialog (the estimate is of the saved one) */
  changed: boolean;
  runOn: boolean;
  onEditLook?: () => void;
  slots: (p: CodeParts) => ReactNode;
}) {
  const fps = d.target.fps;
  const { list, styles, error, reload } = useCodeStyles(true);
  const c = req.code;
  const style = styles?.find((s) => styleId(s) === c?.style);
  const off = style || !styles ? undefined : offStyleOf(c?.style);
  // no style yet: the list's first (Create's), so the block shows one before its run
  useEffect(() => {
    if (!c?.style && styles?.length) setReq({ ...req, code: { ...c, style: styleId(styles[0]) } });
  }, [c, styles, req, setReq]);
  const form = formOf(style, c, req.prompt ?? "");
  const setForm = (f: typeof form) => style && setReq({ ...req, code: codeOf(style, f, c) });
  const [err, setErr] = useState("");
  const [still, setStill] = useState(-1);

  const live = codeRunOf(runs, b.id);
  const waiting = live?.code?.step === "wait" ? live : undefined;
  const kept = keptRunOf(runs, b.id);
  const full = useRun(waiting?.run_id, `${waiting?.code?.round}`);
  const stills = waiting?.code?.stills ?? [];
  const w = req.width ?? d.target.width;
  const h = req.height ?? d.target.height;
  const take = b.takes.some((id) => a.takes[id]?.status === "done");
  const brief = briefOf(d, { ...b, request: req });
  const look = lookFor(d, { ...b, request: req });

  const left = (
    <>
      <StylePicker
        list={list}
        error={error}
        reload={reload}
        chosen={style}
        offStyle={off}
        // a new style starts from its own options, texts and inputs
        onUse={(s) =>
          setReq({
            ...req,
            code: {
              ...c,
              style: styleId(s),
              options: undefined,
              texts: undefined,
              inputs: undefined,
            },
          })
        }
      />
      {style && (
        <div className="shrink-0">
          <CodeTexts
            style={style}
            form={form}
            setForm={setForm}
            height="max-h-[132px]"
            heading="h3"
          />
        </div>
      )}
      <div className="fld min-h-0 grow">
        <span className="lb">Prompt</span>
        <AtText
          doc={d}
          self={b.id}
          label="Prompt"
          value={req.prompt ?? ""}
          refs={[]}
          className={GROW}
          wrapClassName="min-h-0 grow"
          // Code takes no references: an @ pick is a word
          onChange={(prompt) => setReq({ ...req, prompt })}
        />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {/* the style's inputs as @ pick tiles (a click lists the board's picks of its kind), then Brief */}
        {style?.inputs.map((i) => {
          const cur = c?.inputs?.[i.name];
          const put = (r?: Ref) => {
            const inputs = { ...c?.inputs };
            if (r) inputs[i.name] = r;
            else delete inputs[i.name];
            setReq({
              ...req,
              code: { ...c, inputs: Object.keys(inputs).length ? inputs : undefined },
            });
          };
          return (
            <button
              key={i.name}
              type="button"
              className={`cx-it ${cur ? "" : "add"}`}
              aria-haspopup="menu"
              aria-label={`${i.label}: ${cur ? refText(d, cur) : i.optional ? "None" : "Pick one"}`}
              onClick={(e) =>
                openMenu(e, {
                  title: i.label,
                  items: [
                    ...inputPicks(d, b.id, i.accepts).map((r) => ({
                      id: `code.input.${keyOf(r)}`,
                      label: refText(d, r),
                      checked: keyOf(r) === keyOf(cur),
                      onPick: () => put(r),
                    })),
                    "-",
                    { id: "code.input.none", label: "None", onPick: () => put(undefined) },
                  ],
                })
              }
            >
              {cur ? (
                <>
                  <i
                    style={{
                      backgroundImage: artOf(d, a.takes, cur),
                      backgroundColor: "var(--s4)",
                    }}
                  />
                  <span>
                    <small>{i.label}</small>
                    {refText(d, cur)}
                  </span>
                </>
              ) : (
                `+ ${i.label}`
              )}
            </button>
          );
        })}
        <ChipPop
          label="Brief"
          value={briefLine(brief)}
          below
          width={360}
          chip={{
            className: "cx-br",
            body: (
              <>
                <span>
                  <small>Brief</small>
                  <b>{briefLine(brief)}</b>
                </span>
                <ArrowUpRight size={14} aria-hidden />
              </>
            ),
          }}
        >
          <span className="heading">Brief</span>
          <dl className="m-0 grid grid-cols-[52px_1fr] gap-x-2.5 gap-y-1.5 text-[12px]">
            {brief.scene && (
              <>
                <dt className="text-t2">Scene</dt>
                <dd className="m-0">
                  <b>{brief.scene.heading}</b>
                  {brief.scene.text && <span className="block text-t2">{brief.scene.text}</span>}
                </dd>
              </>
            )}
            {brief.panels > 0 && (
              <>
                <dt className="text-t2">Panels</dt>
                <dd className="m-0">{brief.panels}</dd>
              </>
            )}
            {brief.cast.length > 0 && (
              <>
                <dt className="text-t2">Cast</dt>
                <dd className="m-0">
                  {brief.cast.map((x) => (
                    <span key={x.id} className="block">
                      @{x.handle}
                      {x.note ? `: ${x.note}` : ""}
                    </span>
                  ))}
                </dd>
              </>
            )}
            {brief.look && (
              <>
                <dt className="text-t2">Look</dt>
                <dd className="m-0">
                  {[brief.look.words, brief.look.palette.map((p) => p.hex).join(" ")]
                    .filter(Boolean)
                    .join(" · ")}
                </dd>
              </>
            )}
          </dl>
        </ChipPop>
      </div>
      {style && <OptionRules style={style} form={form} />}
      {kept && !live && (
        <CodeFix run={{ id: kept.run_id } as S<"Run">} onDone={() => setErr("")} onError={setErr} />
      )}
      {err && (
        <p role="alert" className="m-0 shrink-0 text-[12px] text-bad">
          {err}
        </p>
      )}
    </>
  );

  const len = `${(b.length / fps).toFixed(1)} s`; // "5.0 s" (frame 2, call 5)
  // the right pane: at the wait the stills (the newest round's; a click shows one), with no take the style's sample
  const shownStill = stills[still] ?? stills[0];
  const stage =
    waiting && shownStill ? (
      <div className="flex shrink-0 flex-col gap-1.5">
        <div className="flex h-[min(360px,40vh)]">
          <StillStage still={shownStill} size={{ w, h }} />
        </div>
        <CodeStills stills={stills} current={stills.indexOf(shownStill)} onPick={setStill} />
        <span className="tl">
          Round {waiting.code!.round + 1} ·{" "}
          {tokensText(waiting.code!.tokens_in + waiting.code!.tokens_out)} tokens · {stills.length}{" "}
          stills
        </span>
      </div>
    ) : !take && style ? (
      <div className="flex shrink-0 flex-col gap-1.5">
        <div className="flex h-[min(430px,46vh)]">
          <StyleSample style={style} />
        </div>
        <span className="tl">
          Sample · {style.title} {style.version} · {w} × {h} · {len}
        </span>
      </div>
    ) : undefined;

  const chips: Partial<Record<string, ReqChip>> = {
    length: {
      label: "Length",
      value: len,
      width: 220,
      body: (
        <span className="nm2">
          {len} · {b.length} f
        </span>
      ),
    },
    size: {
      label: "Size",
      value: `${w} × ${h}`,
      width: 260,
      body: (
        <>
          <Seg
            label="Size"
            value={req.width || req.height ? "own" : "board"}
            options={[
              ["board", "Board"],
              ["own", "Own"],
            ]}
            onChange={(v) => {
              const r = { ...req };
              if (v === "board") {
                delete r.width;
                delete r.height;
              } else {
                r.width = w & ~1;
                r.height = h & ~1;
              }
              setReq(r);
            }}
          />
          {(req.width || req.height) && (
            <CustomSize
              width={w}
              height={h}
              onChange={(width, height) => setReq({ ...req, width, height })}
            />
          )}
        </>
      ),
    },
    seed: {
      label: "Seed",
      value: req.seed == null || req.seed < 0 ? "Random" : req.seed,
      body: (
        <span className="flex items-center gap-2">
          <input
            type="number"
            aria-label="Seed"
            placeholder="Random"
            className="in mono h-8 min-w-[84px] flex-1 px-2"
            min={-1}
            value={req.seed == null || req.seed < 0 ? "" : req.seed}
            onChange={(e) =>
              setReq({
                ...req,
                seed: e.target.value === "" ? undefined : Math.max(-1, Math.round(+e.target.value)),
              })
            }
          />
          <button
            type="button"
            className="chip sm bevel"
            onClick={() => setReq({ ...req, seed: undefined })}
          >
            <Dices size={13} aria-hidden />
            Random
          </button>
        </span>
      ),
    },
    look: {
      label: "Look",
      value: req.look_book === false ? "Off" : typeof req.look_book === "object" ? "Own" : "Board",
      width: 300,
      body: (
        <>
          <span className="flex items-center gap-2">
            <LookSwitch
              value={req.look_book}
              board={d.look_book}
              onChange={(v) => setReq(withLook(req, v))}
            />
            {typeof req.look_book === "object" && onEditLook && (
              <button type="button" className="chip sm bevel" onClick={onEditLook}>
                Edit
              </button>
            )}
          </span>
          {look?.words && <span className="text-[12px] text-t2">{look.words}</span>}
        </>
      ),
    },
  };
  // plan 62 MD11: the writer (the Code model) and Run on first; the style's options in one chip, a row each
  const codeModels = kindOf(kinds, "video")?.models ?? [];
  const writer = codeModels.find((m) => m.workflow_id === req.model);
  chips.writer = {
    label: "Writer",
    value: writer?.name ?? "",
    width: 260,
    body: (
      <div className="vl" role="group" aria-label="Writer">
        {codeModels.map((m) => (
          <PickRow
            key={m.workflow_id}
            on={req.model === m.workflow_id}
            title={m.title}
            // request.code is a Code shot's (another model: 422)
            onPick={() =>
              setReq({
                ...req,
                model: m.workflow_id,
                advanced: undefined,
                code: m.code ? c : undefined,
              })
            }
          >
            {m.name}
          </PickRow>
        ))}
      </div>
    ),
  };
  if (runOn)
    chips.runon = {
      label: "Run on",
      value: "",
      body: null,
      own: (
        <RunOnField
          req={req}
          env={codeModels.find((m) => m.code)?.env}
          set={(p) => setReq({ ...req, ...p })}
          bare
        />
      ),
    };
  const opts = style?.options ?? [];
  if (opts.length)
    chips.options = {
      label: "Options",
      value: String(opts.length),
      width: 280,
      body: (
        <div className="flex flex-col gap-2" role="group" aria-label="Options">
          {opts.map((p) => {
            const raw = optionRaw(p, form);
            return (
              <div key={p.name} className="flex items-center justify-between gap-3 text-[13px]">
                <span title={optionText(p, raw)}>{p.label ?? p.name}</span>
                {p.type === "bool" ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={raw === true || raw === "true"}
                    aria-label={p.label ?? p.name}
                    className="dk-tog"
                    onClick={() =>
                      setForm(
                        pickOption(
                          style!,
                          form,
                          p.name,
                          !(raw === true || raw === "true") as never,
                        ),
                      )
                    }
                  />
                ) : (
                  <OptionBody style={style!} p={p} form={form} set={setForm} />
                )}
              </div>
            );
          })}
        </div>
      ),
    };
  // a Toggle in the chip, off by default (a block waiting holds a writer)
  chips.stills = {
    label: "Stills first",
    value: c?.stills_first ? "On" : "Off",
    body: null,
    toggle: {
      on: !!c?.stills_first,
      set: (on) => setReq({ ...req, code: { ...c, stills_first: on || undefined } }),
    },
  };
  chips.advanced = {
    label: "Advanced",
    value: "Assistant",
    width: 220,
    body: (
      <span className="flex items-center justify-between text-[13px]">
        <span className="text-t2">Writer</span>
        <b>Assistant</b>
      </span>
    ),
  };

  // the Run key: studio's reason, else the cost of the saved request (a re-render: 0 tokens)
  const reason = changed ? undefined : estimate?.reason;
  // the cost of the saved request stays a fair guess while the dialog edits it (style, size and length set it)
  const cost = estimate?.code;
  const rerender = !changed && !!a.rerender?.(b.id);
  const run = {
    label: rerender ? "Re-render" : "Run",
    off: reason,
    line:
      reason ??
      (cost ? (rerender ? `≈ ${durText(cost.render_s)} · 0 tokens` : costText(cost)) : undefined),
  };
  const foot = full && (
    <CodeWait
      run={full}
      style={style}
      onDone={() => setErr("")}
      onError={setErr}
      stop={a.stop && (() => a.stop!([b.id]))}
      focus
      renderS={estimate?.code?.render_s}
    />
  );
  return slots({
    top: null,
    left,
    chips,
    stage,
    foot: waiting ? foot || <span /> : undefined,
    run,
  });
}
