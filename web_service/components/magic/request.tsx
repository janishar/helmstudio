"use client";
// The standard request of a block (MagicBoard frames 2c-2h and 3's middle; contracts/README.md "Magic: the standard
// request"): the model, the kind's shared fields (the same few for every model), each one the picked model can't
// fill greyed with the reason, the model's own params under Advanced, and the GPU-time estimate before Generate.
import { useOffWorkflows } from "@/components/models/off";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Clock3, Dices, Plus, X } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { RunOnChip } from "@/components/create/run-on";
import { useHosts, useHostLabel } from "@/components/create/memory-chip";
import { TextArea } from "@/components/expand-text";
import { AtText, BOX } from "@/components/magic/at-text";
import { LinkGlyph } from "@/components/magic/icons";
import { STATUS, refText } from "@/components/magic/lanes";
import { turnMenu } from "@/components/magic/menus";
import { api, ok, type S } from "@/lib/api";
import { useVoices } from "@/lib/library";
import { machines, pinnedMachine, runnerWhy } from "@/lib/run-on";
import {
  estText,
  keyframeTimes,
  lookFor,
  rebaseRequest,
  secs,
  withLook,
  type Block,
  type Doc,
  type LookBook,
  type MagicRequest,
  type Ref,
  type Status,
  type Takes,
} from "@/lib/magic";
import { ReferencesField } from "@/components/magic/references";
import { refLimit } from "@/lib/magic-refs";

/** A dialog's copy of a block's request that follows the board: what the board changes while it is open (a run's
 * panel take, the Assistant's edit) moves in, the dialog's own edits stay; saving it never puts old values back. */
export function useOpenRequest(request: MagicRequest) {
  const [req, setReq] = useState(request);
  const [was, setWas] = useState(request);
  if (was !== request && JSON.stringify(was) !== JSON.stringify(request)) {
    setWas(request);
    setReq((r) => rebaseRequest(r, was, request));
  }
  return [req, setReq] as const;
}

/** A setting on the block dialog's foot (plan 53, BlockDialog frames 6 and 7; design system ChipPopup): the chip shows
 * its name over its value, a click opens its popup above it. A native popover: Esc closes it first and the focus
 * goes back to the chip; a press outside closes it. `off`: the model can't take it (the chip greyed, the reason on
 * top of the popup, the controls disabled). */
export function ChipPop({
  label,
  value,
  off,
  width = 280,
  chip,
  below,
  area,
  className = "",
  children,
}: {
  label: string;
  value: ReactNode;
  off?: string;
  width?: number;
  /** the chip's own look and content (the top bar's tie chip), in place of name over value */
  chip?: { className: string; body: ReactNode };
  /** opens under the chip (the top bar), not above it (the foot) */
  below?: boolean;
  /** the popup's position-area in place of `below`'s ("bottom span-left": a chip at the page's right edge) */
  area?: string;
  /** more classes on the popup */
  className?: string;
  children: ReactNode;
}) {
  const id = "cp" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`${chip?.className ?? "cp"} ${off ? "off" : ""}`}
        title={off}
        style={{ anchorName: `--${id}` } as React.CSSProperties}
      >
        {chip ? (
          chip.body
        ) : (
          <>
            <span className="cl">{label}</span> <b>{value}</b>
          </>
        )}
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className={`pop cpop ${className}`}
        onToggle={(e) => setOpen((e as unknown as { newState: string }).newState === "open")}
        style={
          {
            positionAnchor: `--${id}`,
            positionArea: area ?? (below ? "bottom span-right" : "top span-right"),
            [below || area?.startsWith("bottom") ? "marginTop" : "marginBottom"]: 6,
            width,
          } as React.CSSProperties
        }
      >
        {off && <span className="text-[11px] text-t2">{off}</span>}
        <fieldset disabled={!!off} className="m-0 contents border-0 p-0">
          {children}
        </fieldset>
      </div>
    </>
  );
}

/** A chip's part of a request (the block dialog's foot): its name, value, greyed reason and popup. */
export type ReqChip = {
  label: string;
  value: ReactNode;
  off?: string;
  width?: number;
  body: ReactNode;
  /** API 1.138: a switch in the chip, no popup (a Code shot's Stills first) */
  toggle?: { on: boolean; set: (on: boolean) => void };
  /** plan 62 MD9: a chip of its own in place of the popup chip (Run on's) */
  own?: ReactNode;
};

/** A request laid out by the block dialog (plan 53): the top bar's dropdowns, the left pane's texts and references,
 * and the foot's chips by field. */
export type RequestParts = {
  top: ReactNode;
  left: ReactNode;
  chips: Partial<Record<string, ReqChip>>;
};
import {
  FIELD_LABEL,
  KEYS,
  advancedBlocks,
  advancedOf,
  kindOf,
  modelOf,
  packSeconds,
  VARIANT,
  variantChoices,
  variantOf,
  type Estimate,
  type Field,
  type Kinds,
  type Model,
} from "@/lib/magic-standard";

/** A pick's key in a select. */
const keyOf = (r?: Ref) => (!r ? "" : "asset" in r ? `a:${r.asset}` : `b:${r.block}:${r.part}`);
const refOf = (k: string): Ref | undefined => {
  if (k.startsWith("a:")) return { asset: k.slice(2) };
  const [, block, part] = k.split(":");
  return block ? { block, part: part as "first" | "last" | "take" } : undefined;
};

/** What a frame or ref can pick on the board: other shots' first and last frames, stills' takes, assets. */
function picks(d: Doc, self: string): Ref[] {
  const out: Ref[] = [];
  for (const b of d.blocks) {
    if (b.id === self) continue;
    if (b.kind === "video") out.push({ block: b.id, part: "last" }, { block: b.id, part: "first" });
    else if (b.kind === "image" || b.kind === "frame") out.push({ block: b.id, part: "take" });
  }
  for (const a of d.assets) out.push({ asset: a.id });
  return out;
}

/** The estimate line: studio's for the block when it has one, else the pack's; both follow the variant (API 1.94),
 * named last ("≈ 6 s each · mac-studio · Turbo", MagicBoard 7). */
export function EstimateLine({
  est,
  model,
  block,
  doc,
  variant,
  addon,
}: {
  /** API 1.116: the add-on the run picks by itself ("Turbo Ref LoRA") */
  addon?: string;
  est?: Estimate;
  model?: Model;
  block: Pick<Block, "kind" | "length" | "request">;
  doc: Doc;
  /** the variant's title */
  variant?: string;
}) {
  const hostLabel = useHostLabel();
  const seconds = est?.seconds ?? packSeconds(model, block, doc);
  return (
    <span
      className="est"
      title={
        est?.source === "yours"
          ? `From your own recent runs of this model${variant ? ` at ${variant}` : ""}`
          : seconds == null
            ? `No runs of yours${variant ? ` at ${variant}` : ""} yet, and the model declares no rate for it`
            : "From the model's declared rate (no runs of yours yet)"
      }
    >
      <Clock3 size={13} aria-hidden />
      <b>{seconds == null ? "Time unknown" : estText(seconds)}</b>
      {est?.host ? ` · ${hostLabel(est.host)}` : ""}
      {addon ? ` · ${addon}` : ""}
      {variant ? ` · ${variant}` : ""}
    </span>
  );
}

// GET /models, shared by the dialogs' Variant fields for 30 s (titles, devices, which host has which variant)
let models: { at: number; p: Promise<S<"ModelList"> | null> } | null = null;

/** The models list (null before it comes and without studio). */
export function useModelList() {
  const [list, setList] = useState<S<"ModelList"> | null>(null);
  useEffect(() => {
    if (!models || Date.now() - models.at > 30_000)
      models = { at: Date.now(), p: ok(api.GET("/v1/studio/models")).catch(() => null) };
    let live = true;
    void models.p.then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, []);
  return list;
}

/** A request's variant (API 1.94): the choice, the picked one's title and why one cannot run (the picked one's
 * first). */
export function useVariant(model: Model | undefined, req: MagicRequest) {
  const list = useModelList();
  const mcs = machines(useHosts());
  const choices = variantChoices(model, req, list, mcs, pinnedMachine(mcs, req.host ?? ""));
  const cur = variantOf(model, req);
  const picked = choices.find((c) => c.id === cur);
  return {
    choices,
    cur,
    title: picked?.title,
    why: picked?.why ?? choices.find((c) => c.why)?.why,
  };
}

/** Variant beside Model (MagicBoard 3 and 7, API 1.94): the model's variants, one that cannot run greyed with why;
 * the pick is the request's Advanced model.variant (absent: the workflow's own). */
export function VariantField({
  model,
  req,
  set,
}: {
  model?: Model;
  req: MagicRequest;
  set: (p: Partial<MagicRequest>) => void;
}) {
  const { choices, cur, why } = useVariant(model, req);
  if (!choices.length) return null;
  const own = variantOf(model, { ...req, advanced: undefined });
  const pick = (id: string) => {
    const adv = { ...req.advanced };
    if (id === own) delete adv[VARIANT];
    else adv[VARIANT] = id;
    set({ advanced: Object.keys(adv).length ? adv : undefined });
  };
  return (
    <div className="fld">
      <span className="lb">Variant</span>
      <div className="seg flex-wrap" role="group" aria-label="Variant">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={cur === c.id}
            disabled={!!c.why && cur !== c.id}
            className="disabled:opacity-45"
            title={c.why}
            onClick={() => pick(c.id)}
          >
            {c.title}
          </button>
        ))}
      </div>
      {why && <span className="text-[11px] text-t2">{why}</span>}
    </div>
  );
}

/** What a block is tied to, as its form says it ("Tied to Shot 2 · moves with it", MagicBoard 2e, 2f), and Unlink. */
export type Tie = { to: string[]; onUnlink: () => void };

/** "Tied to Shot 2 · moves with it", "Tied to Shots 1–3 · stretches with them". */
export function tieText(d: Doc, to: string[]): string {
  const names = to.map(
    (id) => d.blocks.find((b) => b.id === id)?.name.split(" · ")[0] ?? "a gone shot",
  );
  if (names.length === 1) return `Tied to ${names[0]} · moves with it`;
  const nums = names.map((n) => /(\d+)$/.exec(n)?.[1]);
  const run = nums.every(Boolean) ? `Shots ${nums[0]}–${nums.at(-1)}` : names.join(", ");
  return `Tied to ${run} · stretches with them`;
}

/** Run on (MagicBoard frame 3, as Create's: docs/mock/RunOn.dc.html): Auto, or a host, greyed when it can't take the
 * model's workflow. */
export function RunOnField({
  req,
  env,
  set,
  bare,
}: {
  req: MagicRequest;
  env?: string;
  set: (p: Partial<MagicRequest>) => void;
  /** the chip alone (the block dialog's top bar) */
  bare?: boolean;
}) {
  const hosts = useHosts();
  const list = machines(hosts);
  const chosen = pinnedMachine(list, req.host ?? "");
  const chip = (
    <RunOnChip
      id="magic-run-on"
      list={list}
      chosen={chosen}
      env={env}
      picks={[]}
      // ErrorStates b2: the warn look when no runner for its env is on
      why={chosen && !chosen.live ? undefined : runnerWhy(hosts, env, chosen)?.line}
      onPick={(host) => set({ host: host || undefined })}
    />
  );
  if (bare) return chip;
  return (
    <div className="fld">
      <span className="lb">Run on</span>
      <span className="flex">{chip}</span>
    </div>
  );
}

/** A dialogue's lines (a Voice block with turns, API 1.89): each a speaker (a board asset with a voice) and its words,
 * its own status; Add a line; each row's menu moves or removes it. */
function Turns({
  doc,
  req,
  set,
  statuses,
  lineRef,
  grow,
}: {
  doc: Doc;
  req: MagicRequest;
  set: (p: Partial<MagicRequest>) => void;
  statuses?: Status[];
  lineRef?: (i: number) => Item;
  /** fills the block dialog's left pane, its lines scrolling inside (plan 53) */
  grow?: boolean;
}) {
  const turns = req.turns ?? [];
  const speakers = doc.assets.filter((a) => a.voice_id);
  const put = (next: { speaker: string; text: string }[]) => set({ turns: next });
  const move = (i: number, by: number) => {
    const next = [...turns];
    const [t] = next.splice(i, 1);
    next.splice(i + by, 0, t);
    put(next);
  };
  return (
    <div className={`fld col-span-full ${grow ? "min-h-0 grow" : ""}`}>
      <span className="lb">Lines · {turns.length}</span>
      <div
        className={`flex flex-col gap-1.5 ${grow ? "min-h-0 overflow-y-auto" : ""}`}
        role="list"
        aria-label="Lines"
      >
        {turns.map((t, i) => {
          const st = statuses?.[i];
          return (
            <div
              key={i}
              role="listitem"
              aria-label={`Line ${i + 1}`}
              className="flex items-center gap-1.5"
              onContextMenu={(e) =>
                openMenu(
                  e,
                  turnMenu(
                    i,
                    turns.length,
                    {
                      up: () => move(i, -1),
                      down: () => move(i, 1),
                      remove: () => put(turns.filter((_, j) => j !== i)),
                    },
                    lineRef?.(i),
                  ),
                )
              }
            >
              <select
                aria-label={`Line ${i + 1} speaker`}
                className="in h-8 w-[110px] shrink-0 px-2 text-[13px]"
                value={t.speaker}
                onChange={(e) =>
                  put(turns.map((x, j) => (j === i ? { ...x, speaker: e.target.value } : x)))
                }
              >
                <option value="">Speaker</option>
                {speakers.map((a) => (
                  <option key={a.id} value={a.id}>
                    @{a.handle}
                  </option>
                ))}
              </select>
              <input
                aria-label={`Line ${i + 1}`}
                className="in h-8 min-w-0 grow px-2 text-[13px]"
                value={t.text}
                placeholder="What they say"
                onChange={(e) =>
                  put(turns.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
                }
              />
              {st &&
                (st.s === "running" ? (
                  <span className="mst run">{Math.round(st.progress)}%</span>
                ) : (
                  <span
                    className={`mst ${STATUS[st.s][0]}`}
                    title={st.s === "failed" ? st.error : undefined}
                  >
                    {STATUS[st.s][1]}
                  </span>
                ))}
              <button
                type="button"
                aria-label={`Remove line ${i + 1}`}
                className="grid size-7 shrink-0 place-items-center rounded-lg text-t2 hover:bg-s3"
                onClick={() => put(turns.filter((_, j) => j !== i))}
              >
                <X size={14} aria-hidden />
              </button>
            </div>
          );
        })}
        {!speakers.length && (
          <span className="text-[11px] text-t2">Give an asset a voice to make it a speaker.</span>
        )}
        <button
          type="button"
          className="chip bevel self-start rounded-field bg-s4"
          disabled={turns.length >= 100}
          onClick={() =>
            put([...turns, { speaker: turns.at(-2)?.speaker ?? speakers[0]?.id ?? "", text: "" }])
          }
        >
          <Plus size={13} aria-hidden />
          Add a line
        </button>
      </div>
    </div>
  );
}

/** How a model takes a frame's panels (studio's shotMode): References (a model with references and no first frame),
 * Keyframes (LTX's timed frames) or First and last frame. */
export function shotMode(m?: Model): "references" | "keyframes" | "first_last" | null {
  if (!m) return null;
  if (m.refs && !m.fields.includes("first")) return "references";
  if (!m.fields.includes("first")) return null;
  return /ltx|keyframe/i.test(`${m.workflow_id} ${m.name}`) ? "keyframes" : "first_last";
}

type FrameArgs = {
  doc: Doc;
  id: string;
  req: MagicRequest;
  kinds: Kinds | null;
  model?: Model;
  takes?: Takes;
  set: (p: Partial<MagicRequest>) => void;
};

/** Seconds as the keyframe strip writes them: "0", "3.3", "13.4". */
const secs1 = (s: number) => String(+s.toFixed(1));

/** A shot made from a frame (API 1.127, StoryboardPanels frame 4): From Frame 2, its Mode (the model: References or
 * First and last frame; LTX Keyframes), its Panels set (Sketch only with References) and the count or why not yet.
 * Its parts, laid out by FromFrame (Add) or the block dialog's top bar and left pane (plan 53). */
function frameParts({ doc, id, req, kinds, model, takes, set }: FrameArgs) {
  const shot = doc.blocks.find((b) => b.id === id);
  const frame = shot?.from_frame ? doc.blocks.find((b) => b.id === shot.from_frame) : undefined;
  if (!frame) return null;
  const mode = shotMode(model);
  const models = kindOf(kinds, "video")?.models ?? [];
  const refsModel = models.find((m) => shotMode(m) === "references");
  const pairModel = models.find((m) => shotMode(m) === "first_last");
  const set_ = req.panels_look ?? "film";
  const ps = frame.request.panels ?? [];
  const sketchWhy =
    mode === "references"
      ? undefined
      : mode === "keyframes"
        ? "LTX: Film only"
        : "Only with References";
  const send =
    mode === "first_last"
      ? [0, ps.length - 1].filter((v, i, a) => a.indexOf(v) === i)
      : ps.map((_, i) => i);
  const missing = send.filter((i) => !(ps[i]?.takes?.[set_] && takes?.[ps[i].takes![set_]!]));
  const assets = (frame.request.refs ?? []).filter(
    (r) => "asset" in r && (doc.assets.find((a) => a.id === r.asset)?.sheet.length ?? 0) > 0,
  ).length;
  const max = model?.refs?.images ?? 9;
  const n = assets + ps.length;
  const lookIn = !!lookFor(doc, { ...frame, kind: "video", request: req })?.pictures.length;
  const name = frame.name.split(" · ")[0];
  const why = missing.length
    ? `${
        missing.length > 1
          ? `Panels ${missing
              .map((i) => i + 1)
              .join(", ")
              .replace(/, (\d+)$/, " and $1")} have`
          : `Panel ${missing[0] + 1} has`
      } no ${set_ === "film" ? "Film" : "Sketch"} take: draw ${missing.length > 1 ? "them" : "it"} first.`
    : mode === "references" && n > max
      ? `${n} pictures: at most ${max}. Take a panel or an asset off.`
      : "";
  const modeCtl =
    mode === "keyframes" ? (
      <span className="seg" role="group" aria-label="Mode">
        <button type="button" aria-pressed>
          Keyframes
        </button>
      </span>
    ) : (
      <span className="seg" role="group" aria-label="Mode">
        {(
          [
            ["references", "References", refsModel],
            ["first_last", "First and last frame", pairModel],
          ] as const
        ).map(([k, label, m]) => (
          <button
            key={k}
            type="button"
            aria-pressed={mode === k}
            disabled={!m}
            title={m ? m.name : "Not on any host"}
            onClick={() =>
              m &&
              set({
                model: m.workflow_id,
                advanced: undefined,
                ...(k === "first_last" ? { panels_look: undefined } : {}),
              })
            }
          >
            {label}
          </button>
        ))}
      </span>
    );
  const panelsCtl = (
    <span className="seg" role="group" aria-label="Panels">
      {(["film", "sketch"] as const).map((l) => (
        <button
          key={l}
          type="button"
          aria-pressed={set_ === l}
          disabled={l === "sketch" && !!sketchWhy}
          title={l === "sketch" ? sketchWhy : undefined}
          onClick={() => set({ panels_look: l === "film" ? undefined : l })}
        >
          {l === "film" ? "Film" : "Sketch"}
        </button>
      ))}
    </span>
  );
  // Keyframes: each panel at its time on the clip (scaled when the clip is shorter than the frame; BlockDialog 8)
  const kf = keyframeTimes(
    ps.map((p) => p.length),
    doc.target.fps,
    shot!.length,
    model?.frames ?? undefined,
  );
  const line =
    mode === "references"
      ? `${n} pictures (of ${max}): ${assets} assets, ${ps.length} panels${lookIn ? (n < max ? " · Look" : " · Look left out") : ""}`
      : mode === "first_last"
        ? `First: panel 1 · Last: panel ${ps.length}${ps.length > 2 ? ` · Panels 2–${ps.length - 1} as words` : ""}`
        : `${ps.length} keyframes · ${secs1(kf.clip)} s`;
  // the first and last panels' pictures in the set (BlockDialog frame 2)
  const art = (i: number) => {
    const t = ps[i]?.takes?.[set_];
    return t ? takes?.[t]?.art : undefined;
  };
  return {
    name,
    mode,
    modeCtl,
    panelsCtl,
    sketchWhy,
    why,
    line,
    n,
    max,
    panels: ps.length,
    pair: mode === "first_last" ? ([art(0), art(ps.length - 1)] as const) : null,
    keys: mode === "keyframes" ? ps.map((_, i) => ({ art: art(i), s: kf.times[i] })) : null,
  };
}

function FromFrame(p: FrameArgs) {
  const f = frameParts(p);
  if (!f) return null;
  return (
    <div
      className="flex flex-col gap-2 rounded-xl bg-s2 p-2.5"
      role="group"
      aria-label={`From ${f.name}`}
    >
      <div className="flex flex-wrap items-center gap-3">
        <b className="text-[12px]">From {f.name}</b>
        <div className="fld">
          <span className="lb">Mode</span>
          {f.modeCtl}
        </div>
        <div className="fld">
          <span className="lb">Panels</span>
          {f.panelsCtl}
          {f.sketchWhy && <span className="text-[11px] text-t2">{f.sketchWhy}</span>}
        </div>
      </div>
      <span className={`text-[12px] ${f.why ? "text-[var(--bad,#e0736a)]" : "text-t2"}`}>
        {f.why || f.line}
      </span>
    </div>
  );
}

/** API 1.127 (Own Look): the Look switch, Board · Own · Off (a scene: Board · Own); Own starts as a copy of the
 * board's. */
export function LookSwitch({
  value,
  board,
  scene = false,
  onChange,
}: {
  value: MagicRequest["look_book"];
  board?: LookBook;
  scene?: boolean;
  onChange: (v: MagicRequest["look_book"]) => void;
}) {
  const now = value === false ? "off" : typeof value === "object" ? "own" : "board";
  const pick = (k: string) =>
    k === now ||
    onChange(
      k === "off"
        ? false
        : k === "own"
          ? (structuredClone(board) ?? { words: "", palette: [], pictures: [] })
          : undefined,
    );
  return (
    <span className="seg" role="group" aria-label="Look">
      {(scene ? ["board", "own"] : ["board", "own", "off"]).map((k) => (
        <button key={k} type="button" aria-pressed={now === k} onClick={() => pick(k)}>
          {k === "board" ? "Board" : k === "own" ? "Own" : "Off"}
        </button>
      ))}
    </span>
  );
}

/** A text box that fills what its column leaves (the block dialog's prompt, plan 53): at least the 3 lines. */
export const GROW =
  "in min-h-[84px] grow resize-none overflow-y-auto py-2 pr-9 pl-2.5 text-[13px] leading-[22px]";

/** A row of a foot chip's list (Model, Writer): ticked when picked; a pick closes the popup. */
export function PickRow({
  on,
  title,
  onPick,
  children,
}: {
  on: boolean;
  title?: string;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="vr"
      aria-pressed={on}
      title={title}
      onClick={(e) => {
        onPick();
        (e.currentTarget.closest("[popover]") as HTMLElement | null)?.hidePopover?.();
      }}
    >
      {children}
    </button>
  );
}

export function RequestForm({
  doc,
  block,
  kinds,
  request: req,
  onChange,
  advancedOpen = false,
  tie,
  runOn = false,
  turnStatuses,
  lineRef,
  takes,
  onShowRef,
  onEditLook,
  slots,
}: {
  /** API 1.127 (Own Look): opens the Look panel for this block's own Look (the block dialog) */
  onEditLook?: () => void;
  /** API 1.116: the board's takes (a reference's kind, picture and seconds) and Show it on a reference */
  takes?: Takes;
  onShowRef?: (r: Ref) => void;
  doc: Doc;
  /** the block it is for (its id, kind and length; a draft in Add) */
  block: Pick<Block, "id" | "kind" | "length">;
  kinds: Kinds | null;
  request: MagicRequest;
  onChange: (req: MagicRequest) => void;
  advancedOpen?: boolean;
  /** a voice or music block's tie, said under its fields with Unlink */
  tie?: Tie | null;
  /** the block dialog's Run on (MagicBoard frame 3) */
  runOn?: boolean;
  /** a dialogue's turn statuses (the block dialog) */
  turnStatuses?: Status[];
  /** API 1.120: a line's Use as reference in › (the block dialog) */
  lineRef?: (i: number) => Item;
  /** plan 53: the block dialog lays the parts out itself (top bar, left pane, chips) */
  slots?: (p: RequestParts) => ReactNode;
}) {
  const voices = useVoices();
  const kind = kindOf(kinds, block.kind);
  const models = kind?.models ?? [];
  const model = modelOf(kinds, req);
  const variant = useVariant(model, req);
  const mcs = machines(useHosts());
  // API 1.41: an Advanced value whose add-on is missing is greyed with why (LTX's bf16 and int4: "bf16 files not downloaded")
  const advBlocks = advancedBlocks(
    model,
    req,
    useModelList(),
    mcs,
    pinnedMachine(mcs, req.host ?? ""),
  );
  // plan 70 (MD16): the block's model, turned off by the caller: kept, its chip greyed with Off
  const offModel = useOffWorkflows()[(!model && req.model) || ""];
  const fps = doc.target.fps;
  const set = (patch: Partial<MagicRequest>) => onChange({ ...req, ...patch });
  const greyed = (f: Field) => (model ? model.greyed[f] : undefined);
  const choices = picks(doc, block.id);

  // music's prompt is its style (MagicBoard 2f)
  const label = (f: Field) => (f === "prompt" && block.kind === "music" ? "Style" : FIELD_LABEL[f]);
  // API 1.116 (MagicReferences 1): a references model's First and Last frame say why in the board's words
  const whyOf = (f: Field) =>
    model?.refs?.not_with?.includes(f as "first" | "last")
      ? f === "first"
        ? `Not with references: ${model!.name} makes the shot from them`
        : "Not with references"
      : greyed(f);
  const field = (f: Field, body: React.ReactNode, cls = "") => {
    const why = whyOf(f);
    return (
      <div
        key={f}
        className={`fld ${f === "seed" && !req.turns ? "sm:col-span-2" : ""} ${f === "prompt" || f === "line" || f === "refs" || f === "lyrics" ? "col-span-full" : ""} ${why ? "opacity-50" : ""} ${cls}`}
      >
        <span className="lb">{label(f)}</span>
        <fieldset disabled={!!why} className="m-0 contents border-0 p-0">
          {body}
        </fieldset>
        {why && <span className="text-[11px] text-t2">{why}</span>}
      </div>
    );
  };
  const framePick = (f: "first" | "last") =>
    field(
      f,
      <select
        aria-label={FIELD_LABEL[f]}
        className="in h-8 px-2 text-[13px]"
        value={keyOf(req[f])}
        onChange={(e) => set({ [f]: refOf(e.target.value) })}
      >
        <option value="">None</option>
        {choices.map((r) => (
          <option key={keyOf(r)} value={keyOf(r)}>
            {refText(doc, r)}
          </option>
        ))}
      </select>,
    );

  // the controls alone; `field` names them in the form, a chip's popup in the block dialog (plan 53)
  const grow = (g: boolean) => (g ? GROW : BOX);
  const wrap = (g: boolean) => (g ? "min-h-0 grow" : undefined);
  const ctl = {
    prompt: (g = false) => (
      <AtText
        doc={doc}
        self={block.id}
        label={label("prompt")}
        value={req.prompt ?? ""}
        refs={req.refs ?? []}
        className={grow(g)}
        wrapClassName={wrap(g)}
        // a model that takes no refs keeps them out (its @ picks are then words only)
        onChange={(prompt, refs) => set(greyed("refs") ? { prompt } : { prompt, refs })}
      />
    ),
    line: (g = false) => (
      <TextArea
        expand="Line"
        aria-label="Line"
        className={grow(g)}
        wrapClassName={wrap(g)}
        value={req.line ?? ""}
        onChange={(e) => set({ line: e.target.value })}
      />
    ),
    lyrics: (g = false) => (
      <TextArea
        expand="Lyrics"
        aria-label="Lyrics"
        placeholder="Instrumental"
        className={grow(g)}
        wrapClassName={wrap(g)}
        value={req.lyrics ?? ""}
        onChange={(e) => set({ lyrics: e.target.value || undefined })}
      />
    ),
    // audio runs for the block's seconds; a video on its frames
    length: () =>
      block.kind === "music" || block.kind === "sound"
        ? secs(block.length, fps)
        : `${secs(block.length, fps)} · ${block.length} f`,
    key: () => (
      <select
        aria-label="Key"
        className="in h-8 px-2 text-[13px]"
        value={req.key ?? ""}
        onChange={(e) => set({ key: e.target.value || undefined })}
      >
        <option value="">Auto</option>
        {KEYS.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
    ),
    bpm: () => (
      <input
        type="number"
        aria-label="BPM"
        placeholder="Auto"
        className="in h-8 w-full px-2 text-[13px]"
        min={30}
        max={300}
        value={req.bpm ?? ""}
        onChange={(e) =>
          set({
            bpm:
              e.target.value === ""
                ? undefined
                : Math.min(300, Math.max(30, Math.round(+e.target.value))),
          })
        }
      />
    ),
    from: () => (
      <select
        aria-label="From"
        className="in h-8 px-2 text-[13px]"
        value={req.from ?? ""}
        // a model that takes no video keeps its prompt only; Advanced is the workflow's that runs
        onChange={(e) => set({ from: e.target.value || undefined, advanced: undefined })}
      >
        <option value="">A prompt</option>
        {doc.blocks
          .filter((x) => x.kind === "video")
          .map((x) => (
            <option key={x.id} value={x.id}>
              {x.name.split(" · ")[0]} video
            </option>
          ))}
      </select>
    ),
    size: () => (
      <span className="flex items-center gap-1.5 text-[13px]">
        <input
          type="number"
          aria-label="Width"
          className="in h-8 w-[68px] px-2"
          min={16}
          max={8192}
          value={req.width ?? doc.target.width}
          onChange={(e) => set({ width: Math.max(16, Math.round(+e.target.value)) || undefined })}
        />
        ×
        <input
          type="number"
          aria-label="Height"
          className="in h-8 w-[68px] px-2"
          min={16}
          max={8192}
          value={req.height ?? doc.target.height}
          onChange={(e) => set({ height: Math.max(16, Math.round(+e.target.value)) || undefined })}
        />
      </span>
    ),
    seedInput: () => (
      <input
        type="number"
        aria-label="Seed"
        placeholder="Random"
        className="in mono h-8 min-w-[84px] flex-1 px-2"
        min={-1}
        value={req.seed == null || req.seed < 0 ? "" : req.seed}
        onChange={(e) =>
          set({
            seed: e.target.value === "" ? undefined : Math.max(-1, Math.round(+e.target.value)),
          })
        }
      />
    ),
    voice: () => (
      <select
        aria-label="Voice"
        className="in h-8 px-2 text-[13px]"
        value={req.voice ? `a:${req.voice}` : req.voice_id ? `v:${req.voice_id}` : ""}
        onChange={(e) => {
          const v = e.target.value;
          set({
            voice: v.startsWith("a:") ? v.slice(2) : undefined,
            voice_id: v.startsWith("v:") ? v.slice(2) : undefined,
          });
        }}
      >
        <option value="">Pick a voice</option>
        {doc.assets
          .filter((a) => a.voice_id)
          .map((a) => (
            <option key={a.id} value={`a:${a.id}`}>
              @{a.handle}
            </option>
          ))}
        {(voices ?? []).map((v) => (
          <option key={v.id} value={`v:${v.id}`}>
            {v.name}
          </option>
        ))}
      </select>
    ),
    loop: () => (
      <span className="seg" role="group" aria-label="Loop">
        {[false, true].map((on) => (
          <button
            key={String(on)}
            type="button"
            disabled={!!req.from}
            aria-pressed={!!req.loop === on}
            onClick={() => set({ loop: on || undefined })}
          >
            {on ? "On" : "Off"}
          </button>
        ))}
      </span>
    ),
    look: () => (
      <>
        <LookSwitch
          value={req.look_book}
          board={doc.look_book}
          onChange={(v) => onChange(withLook(req, v))}
        />
        {typeof req.look_book === "object" && onEditLook && (
          <button type="button" className="chip sm bevel" onClick={onEditLook}>
            Edit
          </button>
        )}
      </>
    ),
  };

  const body: Record<Field, () => React.ReactNode> = {
    prompt: () => field("prompt", ctl.prompt()),
    line: () => field("line", ctl.line()),
    // API 1.116: a video block's References (thumbnails, tags, +, the count), greyed and kept on a model without
    refs: () =>
      block.kind === "video" ? (
        <ReferencesField
          key="refs"
          doc={doc}
          self={block.id}
          takes={takes ?? {}}
          kinds={kinds}
          req={req}
          model={model}
          set={onChange}
          onShow={onShowRef}
        />
      ) : (
        field(
          "refs",
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Refs">
            {choices
              .filter((r) => "asset" in r || r.part !== "first")
              .map((r) => {
                const on = (req.refs ?? []).some((x) => keyOf(x) === keyOf(r));
                return (
                  <button
                    key={keyOf(r)}
                    type="button"
                    className={`rc big ${on ? "lk" : ""}`}
                    aria-pressed={on}
                    onClick={() =>
                      set({
                        refs: on
                          ? (req.refs ?? []).filter((x) => keyOf(x) !== keyOf(r))
                          : [...(req.refs ?? []), r],
                      })
                    }
                  >
                    {refText(doc, r)}
                  </button>
                );
              })}
            {!choices.length && (
              <span className="text-[12px] text-t2">Nothing on the board to pick yet</span>
            )}
          </div>,
        )
      ),
    first: () => framePick("first"),
    last: () => framePick("last"),
    length: () => field("length", <span className="mono text-[13px]">{ctl.length()}</span>),
    // API 1.85: music's lyrics (empty: an instrumental), key and BPM; a sound made from a shot's video
    lyrics: () => field("lyrics", ctl.lyrics()),
    key: () => field("key", ctl.key()),
    bpm: () => field("bpm", ctl.bpm()),
    from: () => field("from", ctl.from()),
    size: () => field("size", ctl.size()),
    seed: () =>
      field(
        "seed",
        // "42 · 2 seeds" (MagicBoard 2c): the seed, then how many runs one Generate makes (seed, seed + 1, …)
        <span className="flex items-center gap-1.5 text-[13px]">
          {ctl.seedInput()}
          {!req.turns && (
            <>
              <span className="text-t2">·</span>
              <select
                aria-label="Seeds"
                className="in h-8 w-auto shrink-0 px-1.5 text-[13px]"
                value={req.count ?? 1}
                onChange={(e) =>
                  set({ count: +e.target.value === 1 ? undefined : +e.target.value })
                }
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "1 seed" : `${n} seeds`}
                  </option>
                ))}
              </select>
            </>
          )}
        </span>,
      ),
    voice: () => field("voice", ctl.voice()),
  };

  if (kind?.off) {
    const off = <p className="m-0 text-[13px] text-t2">{kind.off}</p>;
    return slots ? slots({ top: null, left: off, chips: {} }) : off;
  }
  const adv = advancedOf(model, req);
  const advValues = (req.advanced ?? {}) as Record<string, unknown>;
  // API 1.127 (Option sets): what a path runs with when Advanced leaves it out: a named sibling's sets, else its default
  const implied = (vals: Record<string, unknown>, p: string): unknown => {
    const [n, name] = p.split(".");
    for (const a of adv) {
      if (a.path.split(".")[0] !== n || !(a.path in vals)) continue;
      const s = a.param.sets?.[String(vals[a.path])];
      if (s && name in s) return s[name];
    }
    return adv.find((x) => x.path === p)?.param.default;
  };
  const advGrid = (cls: string) => (
    <div className={cls}>
      {adv.map(({ path, param }) => {
        const value = advValues[path] ?? implied(advValues, path);
        const put = (v: unknown) => {
          const next = { ...advValues };
          if (v === implied(next, path) || v === "" || v === undefined) delete next[path];
          else next[path] = v;
          // API 1.127 (Option sets): a Turbo also sets its steps
          const node = path.split(".")[0];
          for (const [name, sv] of Object.entries(param.sets?.[String(v)] ?? {})) {
            const t = adv.find((x) => x.path === `${node}.${name}`);
            if (!t) continue;
            if (sv === t.param.default) delete next[t.path];
            else next[t.path] = sv;
          }
          set({ advanced: Object.keys(next).length ? next : undefined });
        };
        const label = param.label ?? path;
        return (
          <label key={path} className="flex flex-col gap-1 text-[11px] text-t2">
            {label}
            {param.type === "bool" ? (
              <input
                type="checkbox"
                aria-label={label}
                checked={!!value}
                onChange={(e) => put(e.target.checked)}
              />
            ) : param.type === "enum" ? (
              <select
                aria-label={label}
                className="in h-7 px-1.5 text-[12px]"
                value={String(value ?? "")}
                onChange={(e) => put(e.target.value)}
              >
                {(param.enum ?? []).map((o) => {
                  const why = advBlocks[path]?.[o];
                  return (
                    <option key={o} value={o} disabled={!!why && o !== String(value)} title={why}>
                      {why ? `${o} · ${why}` : o}
                    </option>
                  );
                })}
              </select>
            ) : param.type === "string" || param.type === "text" ? (
              <input
                aria-label={label}
                className="in h-7 px-1.5 text-[12px]"
                value={String(value ?? "")}
                onChange={(e) => put(e.target.value)}
              />
            ) : (
              <input
                type="number"
                aria-label={label}
                className="in h-7 px-1.5 text-[12px]"
                min={param.min ?? undefined}
                max={param.max ?? undefined}
                step={param.step ?? (param.type === "float" ? "any" : 1)}
                value={value == null || value === "auto" ? "" : Number(value)}
                onChange={(e) => put(e.target.value === "" ? undefined : +e.target.value)}
              />
            )}
          </label>
        );
      })}
    </div>
  );
  const others = models.filter((m) => m.workflow_id !== model?.workflow_id).map((m) => m.name);
  // a dialogue's lines take the place of the line and the voice (API 1.89)
  const fields = (kind?.fields ?? []).filter((f) => !req.turns || (f !== "line" && f !== "voice"));
  const hasLook =
    (!!doc.look_book || typeof req.look_book === "object") &&
    ["frame", "image", "video"].includes(block.kind);
  const modelPick = (cls: string) => (
    <select
      aria-label="Model"
      className={cls}
      value={model?.workflow_id ?? ""}
      title={model?.title}
      // a model that takes no video drops the shot it was made from (its From would stay greyed)
      onChange={(e) => {
        const m = models.find((x) => x.workflow_id === e.target.value)!;
        set({
          model: m.workflow_id,
          advanced: undefined,
          ...(m.fields.includes("from") ? {} : { from: undefined }),
        });
      }}
    >
      {models.map((m) => (
        <option key={m.workflow_id} value={m.workflow_id}>
          {m.name}
        </option>
      ))}
    </select>
  );

  if (slots) {
    const ff =
      block.kind === "video"
        ? frameParts({ doc, id: block.id, req, kinds, model, takes, set })
        : null;
    const texts = (["prompt", "line", "lyrics"] as const).filter((f) => fields.includes(f));
    // the last text box fills the column (a shot's prompt, a voice's line, music's lyrics); a dialogue's lines do
    const big = req.turns ? null : texts.at(-1);
    const pairOk = (["first", "last"] as const).filter((f) => fields.includes(f) && !whyOf(f));
    const refsShown =
      fields.includes("refs") &&
      !ff?.pair &&
      (!greyed("refs") || (req.refs?.length ?? 0) > 0 || block.kind !== "video");
    // why Run is greyed by the references, said in place of their count (BlockDialog: in the error colour)
    const bad =
      ff?.why ||
      (block.kind === "video" && model?.refs
        ? refLimit(doc, takes ?? {}, req.refs ?? [], model.refs)
        : undefined);
    const left = (
      <>
        {req.turns && (
          <Turns doc={doc} req={req} set={set} statuses={turnStatuses} lineRef={lineRef} grow />
        )}
        {texts.map((f) => field(f, ctl[f](f === big), f === big ? "min-h-0 grow" : "shrink-0"))}
        {ff?.pair ? (
          <div className="fld shrink-0">
            <span className="lb">
              From {ff.name} ·{" "}
              <span className={`cnt ${ff.why ? "bad" : ""}`}>{ff.why || ff.line}</span>
            </span>
            <div className="flp">
              {ff.pair.map((art, i) => (
                <figure key={i}>
                  <div className="flimg" style={{ backgroundImage: art }}>
                    <i>{i ? "Last" : "First"}</i>
                  </div>
                  <figcaption>Panel {i ? ff.panels : 1}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        ) : (
          !ff &&
          pairOk.length > 0 && (
            <div className="grid shrink-0 grid-cols-2 gap-2.5">
              {pairOk.map((f) => framePick(f))}
            </div>
          )
        )}
        {ff && !ff.pair && !refsShown && (
          <div className="fld shrink-0">
            <span className="lb">
              From {ff.name} ·{" "}
              <span className={`cnt ${ff.why ? "bad" : ""}`}>{ff.why || ff.line}</span>
            </span>
            {ff.keys && (
              <div className="rfg" role="list" aria-label="Keyframes">
                {ff.keys.map((k, i) => (
                  <div
                    key={i}
                    role="listitem"
                    className="rf"
                    title={`Panel ${i + 1}`}
                    style={{ backgroundImage: k.art }}
                  >
                    <i>{secs1(k.s)} s</i>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {refsShown &&
          (block.kind === "video" ? (
            <div className="shrink-0">
              <ReferencesField
                doc={doc}
                self={block.id}
                takes={takes ?? {}}
                kinds={kinds}
                req={req}
                model={model}
                set={onChange}
                onShow={onShowRef}
                head={ff ? `From ${ff.name}` : "References"}
                count={
                  bad ? <span className="bad">{bad}</span> : ff ? `${ff.n} of ${ff.max}` : undefined
                }
              />
            </div>
          ) : (
            // many blocks: the list scrolls in its share of the pane, never cut off
            <div className="max-h-[40%] min-h-0 shrink overflow-y-auto">{body.refs()}</div>
          ))}
      </>
    );
    const chips: RequestParts["chips"] = {};
    const chip = (id: string, c: ReqChip) => (chips[id] = c);
    if (fields.includes("voice")) {
      const a = doc.assets.find((x) => x.id === req.voice);
      const v = (voices ?? []).find((x) => x.id === req.voice_id);
      const pick = (p: Partial<MagicRequest>) =>
        set({ voice: undefined, voice_id: undefined, ...p });
      chip("voice", {
        label: "Voice",
        value: a ? `@${a.handle}` : (v?.name ?? "Pick"),
        off: whyOf("voice"),
        width: 260,
        body: (
          <div className="vl" role="group" aria-label="Voices">
            {doc.assets
              .filter((x) => x.voice_id)
              .map((x) => (
                <button
                  key={x.id}
                  type="button"
                  className="vr"
                  aria-pressed={req.voice === x.id}
                  onClick={() => pick({ voice: x.id })}
                >
                  @{x.handle}
                  <span className="mono">asset</span>
                </button>
              ))}
            {(voices ?? []).map((x) => (
              <button
                key={x.id}
                type="button"
                className="vr"
                aria-pressed={req.voice_id === x.id}
                onClick={() => pick({ voice_id: x.id })}
              >
                {x.name}
                <span className="mono">mine</span>
              </button>
            ))}
          </div>
        ),
      });
    }
    if (fields.includes("length") || block.kind === "image")
      chip("length", {
        label: "Length",
        value: secs(block.length, fps),
        width: 220,
        body: (
          <span className="nm2">
            {block.kind === "image" ? secs(block.length, fps) : ctl.length()}
          </span>
        ),
      });
    if (fields.includes("key"))
      chip("key", {
        label: "Key",
        value: req.key ?? "Auto",
        off: whyOf("key"),
        width: 200,
        body: ctl.key(),
      });
    if (fields.includes("bpm"))
      chip("bpm", {
        label: "BPM",
        value: req.bpm ?? "Auto",
        off: whyOf("bpm"),
        width: 200,
        body: ctl.bpm(),
      });
    if (fields.includes("size"))
      chip("size", {
        label: "Size",
        value: `${req.width ?? doc.target.width} × ${req.height ?? doc.target.height}`,
        off: whyOf("size"),
        width: 250,
        body: ctl.size(),
      });
    if (fields.includes("seed"))
      chip("seed", {
        label: "Seed",
        value: `${req.seed == null || req.seed < 0 ? "Random" : req.seed}${req.turns ? "" : ` · ${req.count ?? 1}`}`,
        off: whyOf("seed"),
        body: (
          <>
            <span className="flex items-center gap-2">
              {ctl.seedInput()}
              <button
                type="button"
                className="chip sm bevel"
                onClick={() => set({ seed: undefined })}
              >
                <Dices size={13} aria-hidden />
                Random
              </button>
            </span>
            {!req.turns && (
              <span className="flex items-center gap-2">
                <span className="seg" role="group" aria-label="Seeds">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={(req.count ?? 1) === n}
                      onClick={() => set({ count: n === 1 ? undefined : n })}
                    >
                      {n}
                    </button>
                  ))}
                </span>
                <span className="text-[12px] text-t2">seeds</span>
              </span>
            )}
          </>
        ),
      });
    if (fields.includes("from")) {
      const src = doc.blocks.find((x) => x.id === req.from);
      chip("from", {
        label: "From",
        value: src ? src.name.split(" · ")[0] : "Prompt",
        off: whyOf("from"),
        width: 240,
        body: ctl.from(),
      });
    }
    if (block.kind === "sound")
      chip("loop", {
        label: "Loop",
        value: req.loop ? "On" : "Off",
        off: req.from ? "Not with a shot's video" : undefined,
        width: 180,
        body: ctl.loop(),
      });
    if (hasLook)
      chip("look", {
        label: "Look",
        value:
          req.look_book === false ? "Off" : typeof req.look_book === "object" ? "Own" : "Board",
        width: 280,
        body: <span className="flex items-center gap-2">{ctl.look()}</span>,
      });
    if (adv.length) {
      const steps = adv.find((x) => /steps?$/.test(x.path));
      const n = steps && (advValues[steps.path] ?? implied(advValues, steps.path));
      chip("advanced", {
        label: "Advanced",
        value: n != null ? `${n} steps` : `${adv.length} more`,
        width: 340,
        body: advGrid("grid grid-cols-2 gap-2"),
      });
    }
    // plan 62 MD9: the model, its variant, the mode and the panels' look, Run on: the foot's first chips
    const pickModel = (m: Model) =>
      // a model that takes no video drops the shot it was made from (its From would stay greyed)
      set({
        model: m.workflow_id,
        advanced: undefined,
        ...(m.fields.includes("from") ? {} : { from: undefined }),
      });
    chip("model", {
      label: "Model",
      value: offModel ? (
        <span className="opacity-55" title={`${offModel.title} is off`}>
          {offModel.title} <span className="tag off-tag">Off</span>
        </span>
      ) : (
        (model?.name ?? "None")
      ),
      off: models.length || offModel ? undefined : "No model for this kind on any host",
      width: 260,
      body: (
        <div className="vl" role="group" aria-label="Model">
          {models.map((m) => (
            <PickRow
              key={m.workflow_id}
              on={model?.workflow_id === m.workflow_id}
              title={m.title}
              onPick={() => pickModel(m)}
            >
              {m.name}
            </PickRow>
          ))}
          {offModel && (
            <button type="button" className="vr text-t2" aria-pressed disabled>
              {offModel.title}
              <span className="grow" />
              <span className="text-[11px]">Off</span>
            </button>
          )}
        </div>
      ),
    });
    if (variant.choices.length)
      chip("variant", {
        label: "Variant",
        value: variant.title ?? "",
        width: 260,
        body: <VariantField model={model} req={req} set={set} />,
      });
    if (ff) {
      chip("mode", {
        label: "Mode",
        value:
          ff.mode === "keyframes"
            ? "Keyframes"
            : ff.mode === "first_last"
              ? "First and last"
              : "References",
        width: 300,
        body: ff.modeCtl,
      });
      chip("panels", {
        label: "Panels",
        value: (req.panels_look ?? "film") === "film" ? "Film" : "Sketch",
        width: 220,
        body: ff.panelsCtl,
      });
    }
    if (runOn)
      chip("runon", {
        label: "Run on",
        value: "",
        body: null,
        own: <RunOnField req={req} env={model?.env} set={set} bare />,
      });
    return slots({ top: null, left, chips });
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        className={runOn ? "grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3" : "contents"}
      >
        <div className="fld">
          <span className="lb">Model</span>
          {models.length ? (
            // a select with the other models as its hint (MagicBoard 2c: "or MiniMax H3")
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              {modelPick("in h-8 min-w-0 px-2 text-[13px]")}
              {others.length > 0 && (
                <span className="text-[11px] text-t2">or {others.join(", ")}</span>
              )}
            </span>
          ) : (
            <span className="text-[12px] text-t2">No model for this kind on any host</span>
          )}
        </div>
        <VariantField model={model} req={req} set={set} />
        {runOn && <RunOnField req={req} env={model?.env} set={set} />}
      </div>
      {block.kind === "video" && (
        <FromFrame
          doc={doc}
          id={block.id}
          req={req}
          kinds={kinds}
          model={model}
          takes={takes}
          set={set}
        />
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
        {req.turns && (
          <Turns doc={doc} req={req} set={set} statuses={turnStatuses} lineRef={lineRef} />
        )}
        {fields.map((f) => body[f]())}
        {/* a still's place on the board (MagicBoard 2h) */}
        {block.kind === "image" && (
          <div className="fld">
            <span className="lb">Length on board</span>
            <span className="mono text-[13px]">{secs(block.length, fps)}</span>
          </div>
        )}
        {/* Loop (MagicBoard 2g, API 1.89): the take repeats to fill the block; a sound from a shot's video follows it */}
        {block.kind === "sound" && (
          <div className={`fld ${req.from ? "opacity-50" : ""}`}>
            <span className="lb">Loop</span>
            {ctl.loop()}
            {req.from && <span className="text-[11px] text-t2">Not with a shot&apos;s video</span>}
          </div>
        )}
        {/* API 1.127: the Look on this block's runs (Preproduction frame 5): the board's, its own or none */}
        {hasLook && (
          <div className="fld">
            <span className="lb">Look</span>
            {ctl.look()}
          </div>
        )}
      </div>
      {tie && (
        <div className="nr">
          <span className="lkm" aria-hidden>
            <LinkGlyph />
          </span>
          {tieText(doc, tie.to)}
          <span className="grow" />
          <button type="button" className="chip bevel rounded-field bg-s4" onClick={tie.onUnlink}>
            Unlink
          </button>
        </div>
      )}
      {adv.length > 0 && (
        <details className="fld" open={advancedOpen}>
          <summary className="lb cursor-pointer">
            Advanced · {adv.length} more · {model!.name}&apos;s own
          </summary>
          {advGrid("grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 pt-1.5")}
        </details>
      )}
    </div>
  );
}
