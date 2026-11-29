"use client";
// A video block's References (API 1.116, plan 45, docs/mock/MagicReferences.dc.html frames 1 and 3): the thumbnails in
// order with their tags, + to pick an asset or a block's take or frame, the count line; on a model without references
// they stay greyed and kept with "Use References". The menus: References ›, Use as reference in ›, a thumbnail's own.
import { useState } from "react";
import { ArrowLeft, ArrowRight, AtSign, AudioLines, Eye, Images, Plus, Trash2 } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { refText } from "@/components/magic/lanes";
import type { Act } from "@/components/magic/menus";
import { shown, type Block, type Doc, type MagicRequest, type Ref, type Takes } from "@/lib/magic";
import { modelOf, type Kinds, type Model } from "@/lib/magic-standard";
import { countLine, refKey, refTags, retag } from "@/lib/magic-refs";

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

/** The pick a block or an asset is as a reference: an asset's picture, a block's take. */
const pickOf = (id: string, asset: boolean): Ref =>
  asset ? { asset: id } : { block: id, part: "take" };

/** "Picture 1 · @mara", "Video 1 · Shot 3", "Audio 1 · Rain on tin" (References ›). */
function refName(d: Doc, r: Ref, label: string) {
  if ("asset" in r) return `${label} · ${refText(d, r)}`;
  const b = d.blocks.find((x) => x.id === r.block);
  const name = b?.name.split(" · ")[0] ?? "gone";
  return `${label} · ${r.part === "take" ? name : `${name} ${r.part} frame`}`;
}

/** A thumbnail's picture: an asset's first view, a block's shown take (a sound has none). */
function artOf(d: Doc, takes: Takes, r: Ref) {
  if ("asset" in r) {
    const a = d.assets.find((x) => x.id === r.asset);
    return a?.sheet.map((t) => takes[t]?.art).find(Boolean);
  }
  const b = d.blocks.find((x) => x.id === r.block);
  return b && shown(b, takes)?.art;
}

/** What + offers (MagicReferences 1): the board's assets, then every other block's take (a shot's video, a still, a
 * voice, music or sound) and a shot's first and last frame. */
function pickItems(d: Doc, self: string, refs: Ref[], toggle: (r: Ref) => void): Item[] {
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
    ...d.assets.map((a) =>
      item({ asset: a.id }, `@${a.handle}`, a.sheet.length ? undefined : "No picture yet"),
    ),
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
}: {
  doc: Doc;
  self: string;
  takes: Takes;
  kinds: Kinds | null;
  req: MagicRequest;
  model?: Model;
  set: (req: MagicRequest) => void;
  onShow?: (r: Ref) => void;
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
      className={`rf ${t.kind === "audio" ? "au" : ""}`}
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
      {t.kind === "audio" && <AudioLines size={16} aria-hidden />}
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
                  className="chip bevel rounded-[10px] bg-s4"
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
  return (
    <div className="fld col-span-full">
      <span className="lb">References</span>
      <div className="flex flex-wrap gap-1.5" role="list" aria-label="References">
        {thumbs}
        <button
          type="button"
          className="rf add"
          title="Add a reference"
          aria-label="Add a reference"
          onClick={(e) =>
            openMenu(e, { title: "Add a reference", items: pickItems(d, self, refs, toggle) })
          }
        >
          <Plus size={16} aria-hidden />
        </button>
      </div>
      <span className="cnt">{countLine(d, takes, refs, lim)}</span>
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
    keys: tags.length ? String(tags.length) : undefined,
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
  const d = a.doc;
  const self = !asset && d.blocks.find((x) => x.id === id);
  if (self && !self.takes.length) return null;
  const r = pickOf(id, asset);
  const shots = d.blocks.filter((x) => x.kind === "video" && x.id !== id);
  return {
    id: "block.use_as_reference",
    label: "Use as reference in",
    icon: Images,
    off: shots.length ? undefined : "No shot on the board yet",
    items: shots.map((s) => {
      const m = refsModel(a, s);
      const refs = s.request.refs ?? [];
      const on = refs.some((x) => refKey(x) === refKey(r));
      return {
        id: `block.use_as_reference.${s.id}`,
        label: s.name,
        checked: on,
        keys: m?.refs ? undefined : "not References",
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
