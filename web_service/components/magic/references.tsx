"use client";
// A video block's References (API 1.116, plan 45, docs/mock/MagicReferences.dc.html frames 1 and 3): the thumbnails in
// order with their tags, + to pick an asset or a block's take or frame, the count line; on a model without references
// they stay greyed and kept with "Use References". The menus: References ›, Use as reference in ›, a thumbnail's own.
import { useState } from "react";
import { ArrowLeft, ArrowRight, AtSign, AudioLines, Eye, Images, Plus, Trash2 } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { refText } from "@/components/magic/lanes";
import type { Act } from "@/components/magic/menus";
import { SoundMark } from "@/components/magic/sound-mark";
import {
  lookKey,
  lookFor,
  lookParts,
  panelTake,
  shown,
  turnTakes,
  type Asset,
  type Block,
  type Doc,
  type MagicRequest,
  type Ref,
  type Takes,
} from "@/lib/magic";
import { modelOf, type Kinds, type Model } from "@/lib/magic-standard";
import { countLine, isVoice, refKey, refTags, retag } from "@/lib/magic-refs";

/** A request with its refs changed to `next`, the prompt's tags renumbered (a removed one's tag goes). */
export function withRefs(
  d: Doc,
  takes: Takes,
  req: MagicRequest,
  next: Ref[],
  m?: Model,
): MagicRequest {
  const lim = m?.refs ?? undefined;
  const prompt = retag(
    req.prompt ?? "",
    refTags(d, takes, req.refs ?? [], lim),
    refTags(d, takes, next, lim),
  );
  return { ...req, refs: next.length ? next : undefined, prompt: prompt || undefined };
}

/** The speaker of a voice pick (API 1.120): the asset whose voice it is, a dialogue line's speaker. */
function speakerOf(d: Doc, r: Ref): Asset | undefined {
  const id =
    "asset" in r
      ? r.asset
      : r.part === "turn"
        ? d.blocks.find((x) => x.id === r.block)?.request.turns?.[r.turn]?.speaker
        : undefined;
  return d.assets.find((a) => a.id === id);
}

/** A dialogue's line as a pick: "Good morning · Tom" (its text, cut short, then its speaker's name). */
function lineName(d: Doc, b: Block, i: number) {
  const t = b.request.turns?.[i];
  const text = (t?.text ?? "").trim() || `Line ${i + 1}`;
  const cut = text.length > 24 ? `${text.slice(0, 23).trimEnd()}…` : text;
  const who = d.assets.find((a) => a.id === t?.speaker)?.name;
  return who ? `${cut} · ${who}` : cut;
}

/** "Picture 1 · @mara", "Video 1 · Shot 3", "Audio 1 · Rain on tin", "Audio 2 · Mara · voice" (References ›). */
function refName(d: Doc, r: Ref, label: string) {
  if ("asset" in r)
    return `${label} · ${r.part ? `${speakerOf(d, r)?.name ?? "gone"} · voice` : refText(d, r)}`;
  const b = d.blocks.find((x) => x.id === r.block);
  if (r.part === "turn") return `${label} · ${b ? lineName(d, b, r.turn) : "gone"}`;
  const name = b?.name.split(" · ")[0] ?? "gone";
  if (r.part === "panel")
    return `${label} · ${name} · panel ${(b?.request.panels ?? []).findIndex((p) => p.id === r.panel) + 1}`;
  return `${label} · ${r.part === "take" ? name : `${name} ${r.part} frame`}`;
}

/** A thumbnail's picture: an asset's first view, a block's shown take (a sound has none). */
export function artOf(d: Doc, takes: Takes, r: Ref) {
  if (isVoice(r)) return undefined;
  if ("asset" in r) {
    const a = d.assets.find((x) => x.id === r.asset);
    return a?.sheet.map((t) => takes[t]?.art).find(Boolean);
  }
  const b = d.blocks.find((x) => x.id === r.block);
  if (!b) return undefined;
  if (r.part === "panel") {
    // a frame's panel: that panel's own picture, never the frame's shown take (it showed panel 1 for every panel)
    const p = b.request.panels?.find((x) => x.id === r.panel);
    return p && panelTake(b, p, takes)?.art;
  }
  return shown(b, takes)?.art;
}

/** What + offers (MagicReferences 1): the board's assets, then every other block's take (a shot's video, a still, a
 * voice, music or sound) and a shot's first and last frame. */
const lineOff = (d: Doc, b: Block, i: number, takes: Takes) =>
  turnTakes(b, takes, d)[i] ? undefined : "No take yet";

export function pickItems(
  d: Doc,
  takes: Takes,
  self: string,
  refs: Ref[],
  toggle: (r: Ref) => void,
): Item[] {
  const on = (r: Ref) => refs.some((x) => refKey(x) === refKey(r));
  const item = (r: Ref, label: string, off?: string): Item => ({
    id: `ref.${refKey(r)}`,
    label,
    checked: on(r),
    off,
    onPick: () => toggle(r),
  });
  const blocks = d.blocks.filter((b) => b.id !== self);
  return [
    d.assets.length > 0 && { label: "Assets", heading: true },
    ...d.assets.flatMap((a) => [
      item({ asset: a.id }, `@${a.handle}`, a.sheet.length ? undefined : "No picture yet"),
      // API 1.120: its voice as a sound
      !!a.voice_id && item({ asset: a.id, part: "voice" }, `${a.name} · voice`),
    ]),
    blocks.length > 0 && { label: "Blocks", heading: true },
    ...blocks.flatMap((b) => {
      const name = b.name.split(" · ")[0];
      const what = { video: "video", image: "still", frame: "frame" }[b.kind as string] ?? b.kind;
      return [
        item(
          { block: b.id, part: "take" },
          `${name} · ${what}`,
          b.takes.length ? undefined : "No take yet",
        ),
        b.kind === "video" && item({ block: b.id, part: "first" }, `${name} · first frame`),
        b.kind === "video" && item({ block: b.id, part: "last" }, `${name} · last frame`),
        // API 1.120: each line of a dialogue, its take as a sound
        ...(b.request.turns ?? []).map((_, i) =>
          item({ block: b.id, part: "turn", turn: i }, lineName(d, b, i), lineOff(d, b, i, takes)),
        ),
      ];
    }),
  ];
}

/** The References field of the request form (a video block's, on a model with `refs`, or greyed and kept). */
export function ReferencesField({
  doc: d,
  self,
  takes,
  kinds,
  req,
  model,
  set,
  onShow,
  head,
  count: own,
}: {
  doc: Doc;
  self: string;
  takes: Takes;
  kinds: Kinds | null;
  req: MagicRequest;
  model?: Model;
  set: (req: MagicRequest) => void;
  onShow?: (r: Ref) => void;
  /** plan 53 (the block dialog): the label ("From Frame 1"), the count after it and the thumbs in a grid */
  head?: string;
  /** the count said instead of the references' own (a shot from a frame: its pictures line) */
  count?: React.ReactNode;
}) {
  const lim = model?.refs ?? undefined;
  const refs = req.refs ?? [];
  const tags = refTags(d, takes, refs, lim);
  const [drag, setDrag] = useState<number | null>(null);
  const put = (next: Ref[]) => set(withRefs(d, takes, req, next, model));
  const move = (i: number, to: number) => {
    const next = [...refs];
    const [r] = next.splice(i, 1);
    next.splice(to, 0, r);
    put(next);
  };
  const toggle = (r: Ref) =>
    put(
      refs.some((x) => refKey(x) === refKey(r))
        ? refs.filter((x) => refKey(x) !== refKey(r))
        : [...refs, r],
    );
  const thumbs = tags.map((t, i) => (
    <div
      key={refKey(t.r)}
      role="listitem"
      className={`rf ${isVoice(t.r) ? "vo" : t.kind === "audio" ? "au" : ""}`}
      style={t.kind === "audio" ? undefined : { backgroundImage: artOf(d, takes, t.r) }}
      title={`${t.label} · ${refText(d, t.r)}`}
      aria-label={refName(d, t.r, t.label)}
      draggable={!!lim}
      onDragStart={() => setDrag(i)}
      onDragOver={(e) => drag != null && e.preventDefault()}
      onDrop={() => {
        if (drag != null && drag !== i) move(drag, i);
        setDrag(null);
      }}
      onContextMenu={(e) =>
        lim &&
        openMenu(e, {
          title: refName(d, t.r, t.label),
          items: [
            {
              id: "ref.insert_tag",
              label: "Insert tag in prompt",
              icon: AtSign,
              onPick: () =>
                set({ ...req, prompt: `${(req.prompt ?? "").trimEnd()} ${t.tag}`.trim() }),
            },
            onShow && { id: "ref.show", label: "Show it", icon: Eye, onPick: () => onShow(t.r) },
            {
              id: "ref.move_earlier",
              label: "Move earlier",
              icon: ArrowLeft,
              off: i ? undefined : "first",
              onPick: () => move(i, i - 1),
            },
            {
              id: "ref.move_later",
              label: "Move later",
              icon: ArrowRight,
              off: i < refs.length - 1 ? undefined : "last",
              onPick: () => move(i, i + 1),
            },
            "-",
            {
              id: "ref.remove",
              label: "Remove",
              icon: Trash2,
              danger: true,
              onPick: () => put(refs.filter((_, j) => j !== i)),
            },
          ],
        })
      }
    >
      {isVoice(t.r) ? (
        // API 1.120: a voice orb with the speaker's name
        <>
          <SoundMark look="voice" />
          <b>{speakerOf(d, t.r)?.name}</b>
        </>
      ) : (
        t.kind === "audio" && <AudioLines size={16} aria-hidden />
      )}
      {/* a click puts the tag in the prompt (MagicReferences 2: "the tag you click on its thumbnail") */}
      <button
        type="button"
        className="contents"
        disabled={!lim}
        aria-label={`Insert ${t.label} in the prompt`}
        onClick={() => set({ ...req, prompt: `${(req.prompt ?? "").trimEnd()} ${t.tag}`.trim() })}
      >
        <i>{t.label}</i>
      </button>
    </div>
  ));
  // API 1.127: the board's Look key goes last, only when a picture slot is free (it drops out first)
  const blk = d.blocks.find((x) => x.id === self);
  const pictures = tags.filter((t) => t.kind === "image").length;
  const look =
    lim && blk && lookParts(d, { ...blk, request: req }).key
      ? pictures < lim.images && refs.length < lim.total
        ? "in"
        : "out"
      : null;
  const key = blk ? lookKey(lookFor(d, { ...blk, request: req })) : null;
  if (look === "in" && key)
    thumbs.push(
      <div
        key="look"
        role="listitem"
        className="rf shadow-[0_0_0_2px_var(--a1)]"
        style={{ backgroundImage: takes[key]?.art }}
        title="The board's Look: colour, light and texture only"
        aria-label="Look"
      >
        <i>Look</i>
      </div>,
    );
  if (!lim) {
    // the plain model: the references kept, not sent, and the model that takes them one click away
    const other = kindOf(kinds, model)?.find((m) => m.refs && m.family === model?.family);
    return (
      <div className="fld col-span-full">
        <span className="lb">References</span>
        {refs.length > 0 ? (
          <>
            <div className="flex flex-wrap gap-1.5 opacity-45" role="list" aria-label="References">
              {thumbs}
            </div>
            <div className="rd flex items-center gap-2 text-[12px] text-t2">
              <span className="grow">
                {refs.length} reference{refs.length === 1 ? "" : "s"} kept, not sent: {model?.name}{" "}
                can&apos;t take references.
              </span>
              {other && (
                <button
                  type="button"
                  className="chip bevel rounded-field bg-s4"
                  onClick={() => set({ ...req, model: other.workflow_id, advanced: undefined })}
                >
                  Use References
                </button>
              )}
            </div>
          </>
        ) : (
          <span className="text-[11px] text-t2 opacity-50">{model?.greyed.refs}</span>
        )}
      </div>
    );
  }
  const count = own ?? (
    <>
      {countLine(d, takes, refs, lim)}
      {look === "in" ? " · Look" : look === "out" ? " · Look left out" : ""}
    </>
  );
  const bad = look === "out" && own == null;
  return (
    <div className="fld col-span-full">
      <span className="lb">
        {head ?? "References"}
        {head && (
          <>
            {" · "}
            <span className={`cnt ${bad ? "bad" : ""}`}>{count}</span>
          </>
        )}
      </span>
      <div className={head ? "rfg" : "flex flex-wrap gap-1.5"} role="list" aria-label="References">
        {thumbs}
        <button
          type="button"
          className="rf add"
          title="Add a reference"
          aria-label="Add a reference"
          onClick={(e) =>
            openMenu(e, {
              title: "Add a reference",
              items: pickItems(d, takes, self, refs, toggle),
            })
          }
        >
          <Plus size={16} aria-hidden />
        </button>
      </div>
      {!head && <span className={`cnt ${bad ? "bad" : ""}`}>{count}</span>}
    </div>
  );
}

const kindOf = (kinds: Kinds | null, m?: Model) =>
  m && kinds?.kinds.find((k) => k.models.some((x) => x.workflow_id === m.workflow_id))?.models;

/** The model a block's request runs, with its reference limits (none: it takes none). */
const refsModel = (a: Act, b: Block) =>
  b.kind === "video" ? modelOf(a.kinds ?? null, b.request) : undefined;

/** References › on a shot whose model takes them (MagicReferences 3): each one (a click shows it), Add…, Clear. */
export function referencesItem(a: Act, b: Block): Item {
  const m = refsModel(a, b);
  if (!m?.refs) return null;
  const d = a.doc;
  const tags = refTags(d, a.takes, b.request.refs ?? [], m.refs);
  const set = (next: Ref[]) =>
    a.edit({ op: "block", id: b.id, set: { request: withRefs(d, a.takes, b.request, next, m) } });
  return {
    id: "block.references",
    label: "References",
    icon: Images,
    meta: tags.length ? String(tags.length) : undefined,
    items: [
      ...tags.map((t) => ({
        id: `block.references.${refKey(t.r)}`,
        label: refName(d, t.r, t.label),
        onPick: () => ("asset" in t.r ? a.openAsset?.(t.r.asset) : a.select([t.r.block])),
      })),
      tags.length > 0 && "-",
      { id: "block.references.add", label: "Add…", icon: Plus, onPick: () => a.open(b.id) },
      {
        id: "block.references.clear",
        label: "Clear references",
        icon: Trash2,
        off: tags.length ? undefined : "None yet",
        onPick: () => set([]),
      },
    ],
  };
}

/** Use as reference in › on a block with a take or an asset (MagicReferences 3): the shots, ticked where it is one,
 * greyed on a model without references. */
export function asReferenceItem(a: Act, id: string, asset = false): Item {
  const self = !asset && a.doc.blocks.find((x) => x.id === id);
  if (self && !self.takes.length) return null;
  return shotsItem(a, asset ? { asset: id } : { block: id, part: "take" });
}

/** API 1.120 (MagicReferences 4): Use voice as reference in › on an asset with a voice. */
export const voiceReferenceItem = (a: Act, x: Asset): Item =>
  x.voice_id
    ? shotsItem(
        a,
        { asset: x.id, part: "voice" },
        "block.use_as_reference.voice",
        "Use voice as reference in",
      )
    : null;

/** API 1.120 (MagicReferences 4): Use as reference in › on a dialogue's line i with a take. */
export const lineReferenceItem = (a: Act, b: Block, i: number): Item =>
  turnTakes(b, a.takes, a.doc)[i] ? shotsItem(a, { block: b.id, part: "turn", turn: i }) : null;

function shotsItem(
  a: Act,
  r: Ref,
  id = "block.use_as_reference",
  label = "Use as reference in",
): Item {
  const d = a.doc;
  const shots = d.blocks.filter((x) => x.kind === "video" && !("block" in r && x.id === r.block));
  return {
    id,
    label,
    icon: Images,
    off: shots.length ? undefined : "No shot on the board yet",
    items: shots.map((s) => {
      const m = refsModel(a, s);
      const refs = s.request.refs ?? [];
      const on = refs.some((x) => refKey(x) === refKey(r));
      return {
        id: `${id}.${s.id}`,
        label: s.name,
        checked: on,
        meta: m?.refs ? undefined : "not References",
        off: m?.refs ? undefined : `${m?.name ?? "Its model"} can't take references`,
        onPick: () =>
          a.edit({
            op: "block",
            id: s.id,
            set: {
              request: withRefs(
                d,
                a.takes,
                s.request,
                on ? refs.filter((x) => refKey(x) !== refKey(r)) : [...refs, r],
                m,
              ),
            },
          }),
      };
    }),
  };
}
