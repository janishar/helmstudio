"use client";
// A storyboard frame opened (API 1.127, StoryboardPanels frame 2; plan 50 as plan 51 phase 3): left, the picked panel
// big, the look (Film, the default, or Sketch: each panel keeps one take per look) and Draw (the panels with no take
// in the look), then the panel list (thumb, number, length, action, line, camera; Redraw, ⋯) and + Panel; right, who
// and where (assets: their pictures feed every panel), what happens, the model and the shot's model, the picked
// panel's fields, and the shot made from it with Generate from board. Animatic plays the panels in time with the
// sound. Frames never go to the Timeline. Every change is kept when the dialog closes.
import { useEffect, useRef, useState } from "react";
import { Film, Maximize2, MoreHorizontal, Plus, RefreshCw, X } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { useTakes } from "@/lib/take-cache";
import { AtText } from "@/components/magic/at-text";
import { StatusChip } from "@/components/magic/lanes";
import { panelMenu, type Act } from "@/components/magic/menus";
import { EstimateLine, VariantField, useOpenRequest, useVariant } from "@/components/magic/request";
import {
  clock,
  end,
  panelStarts,
  panelStatuses,
  panelTake,
  secs,
  type Block,
  type MagicRequest,
  type Op,
  type Panel,
  type PanelLook,
  type Ref,
} from "@/lib/magic";
import {
  kindOf,
  madeBy,
  modelOf,
  referencesModel,
  type BlockRun,
  type Estimate,
  type Kinds,
} from "@/lib/magic-standard";

const LOOKS: [PanelLook, string][] = [
  ["film", "Film"],
  ["sketch", "Sketch"],
];
const MAX_PANELS = 9;

export function FrameDialog({
  act,
  block,
  panel,
  kinds,
  runs,
  estimate,
  shotEstimate,
  onClose,
}: {
  act: Act;
  block: Block | null;
  /** the panel it opens on (absent: the first) */
  panel?: string;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  /** the estimate of the shot made from it */
  shotEstimate: (id: string) => Estimate | undefined;
  gallery?: boolean;
  onClose: () => void;
}) {
  const save = useRef<() => void>(() => undefined);
  return (
    <Modal
      open={!!block}
      onClose={() => {
        save.current();
        onClose();
      }}
      title={block ? `Board · ${block.name}` : "Board frame"}
      width="w-[min(96vw,1080px)]"
    >
      {block && (
        <Body
          key={block.id}
          act={act}
          b={block}
          first={panel}
          kinds={kinds}
          runs={runs.filter((r) => r.block === block.id)}
          estimate={estimate}
          shotEstimate={shotEstimate}
          saveRef={save}
        />
      )}
    </Modal>
  );
}

function Body({
  act: a,
  b,
  first,
  kinds,
  runs,
  estimate,
  shotEstimate,
  saveRef,
}: {
  act: Act;
  b: Block;
  first?: string;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  shotEstimate: (id: string) => Estimate | undefined;
  saveRef: React.RefObject<() => void>;
}) {
  const d = a.doc;
  const fps = d.target.fps;
  const [req, setReq] = useOpenRequest(b.request);
  const [len, setLen] = useState(b.length);
  // a trim on the board while open moves in unless the dialog changed the length itself
  const [lenWas, setLenWas] = useState(b.length);
  if (lenWas !== b.length) {
    setLenWas(b.length);
    if (len === lenWas) setLen(b.length);
  }
  const changed = JSON.stringify(req) !== JSON.stringify(b.request);
  /** what the dialog changed, as ops */
  const changes = (): Op[] => [
    ...(changed ? [{ op: "block" as const, id: b.id, set: { request: req } }] : []),
    ...(len !== b.length ? [{ op: "trim" as const, id: b.id, length: len }] : []),
  ];
  const save = () => {
    const ops = changes();
    if (ops.length) a.edit(ops);
  };
  // the dialog's close keeps what changed
  useEffect(() => {
    saveRef.current = save;
  });
  const set = (p: Partial<MagicRequest>) => setReq((r) => ({ ...r, ...p }));
  const ps = req.panels ?? [];
  const setPanels = (panels: Panel[]) => set({ panels });
  const look = req.look ?? "film";
  const frame: Block = { ...b, request: req };
  const starts = panelStarts(frame);
  const [picked, setPicked] = useState(first ?? ps[0]?.id);
  const pi = Math.max(
    0,
    ps.findIndex((p) => p.id === picked),
  );
  const p = ps[pi];
  const stage = p ? panelTake(frame, p, a.takes, look) : undefined;
  // the drawn panels open full screen, arrows step through them (owner, 2026-12-01: "image full screen option")
  const drawn = ps.flatMap((x) => (panelTake(frame, x, a.takes, look) ? [x.takes![look]!] : []));
  const takeOf = useTakes(drawn);
  const [full, setFull] = useState<number | null>(null);
  const fullTake = full != null ? takeOf(drawn[full]) : null;
  const openFull = () => p && setFull(Math.max(0, drawn.indexOf(p.takes![look]!)));
  const status = panelStatuses(d, frame, a.takes, look);
  const toDraw = status.filter((s) => s.s !== "done" && s.s !== "running").length;
  const [extra, setExtra] = useState<Set<"line" | "camera">>(new Set());
  const models = kindOf(kinds, "frame")?.models ?? [];
  const model = modelOf(kinds, req);
  const variant = useVariant(model, req).title;
  const shotModels = kindOf(kinds, "video")?.models ?? [];
  const shotModel =
    shotModels.find((m) => m.workflow_id === req.shot_model) ??
    referencesModel(kinds) ??
    shotModels[0];
  const made = d.blocks.find((x) => x.from_frame === b.id);
  const shots = d.lanes.find((l) => l.role === "shots");
  const who = (req.refs ?? []).flatMap((r) =>
    "asset" in r ? d.assets.filter((x) => x.id === r.asset) : [],
  );
  // a panel's menu here edits the dialog's panels (saved on close); everything else acts on the board
  const local: Act = {
    ...a,
    doc: { ...d, blocks: d.blocks.map((x) => (x.id === b.id ? frame : x)) },
    edit: (op) => {
      const ops = Array.isArray(op) ? op : [op];
      const mine = ops.find((o) => o.op === "block" && o.id === b.id && o.set.request);
      if (mine && mine.op === "block") return setReq(mine.set.request!);
      return a.edit(op);
    },
    openPanel: (_, id) => setPicked(id),
    draw: (f, panels, l) => {
      save();
      a.draw?.(f, panels, l ?? look);
    },
  };
  const setPanel = (patch: Partial<Panel>) =>
    setPanels(ps.map((x, i) => (i === pi ? { ...x, ...patch } : x)));
  /** a panel's new length: the next panel gives or takes (the last: the one before), each at least a frame */
  const setLength = (frames: number) => {
    const j = pi < ps.length - 1 ? pi + 1 : pi - 1;
    if (j < 0) return;
    const room = ps[pi].length + ps[j].length - 1;
    const n = Math.max(1, Math.min(room, Math.round(frames)));
    setPanels(
      ps.map((x, i) =>
        i === pi ? { ...x, length: n } : i === j ? { ...x, length: room + 1 - n } : x,
      ),
    );
  };
  /** + Panel: the picked one split in half, the new one after it */
  const split = () => {
    if (!p || ps.length >= MAX_PANELS || p.length < 2) return;
    const half = Math.floor(p.length / 2);
    const taken = new Set(ps.map((x) => x.id));
    let k = 1;
    while (taken.has(`p${k}`)) k++;
    const add: Panel = { id: `p${k}`, length: p.length - half };
    setPanels([...ps.slice(0, pi), { ...p, length: half }, add, ...ps.slice(pi + 1)]);
    setPicked(add.id);
  };
  const draw = (only?: string[]) => {
    save();
    a.draw?.(b.id, only, look);
  };
  // the frame's changes and the shot go in one edit
  const generate = () => a.fromBoard?.(b.id, changes());
  const addWho = (e: React.MouseEvent) =>
    openMenu(e, {
      title: "Who and where",
      items: [
        ...d.assets
          .filter((x) => !who.includes(x))
          .map((x) => ({
            label: `@${x.handle}`,
            meta: x.kind,
            onPick: () => set({ refs: [...(req.refs ?? []), { asset: x.id } as Ref] }),
          })),
        ...(d.assets.length > who.length ? (["-"] as Item[]) : []),
        {
          label: "New asset…",
          icon: Plus,
          off: a.openAsset ? undefined : "Comes with the board",
          onPick: () => a.openAsset?.("new"),
        },
      ],
    });
  const runOff = a.runOff ?? (model ? undefined : "No image model on any host");
  const s = (f: number) => (f / fps).toFixed(1);
  const shows = (k: "line" | "camera") => !!p?.[k] || extra.has(k);
  return (
    <div className="mg-add flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-t2">
        <span>
          {d.lanes.find((l) => l.id === b.lane)?.name} ·{" "}
          <span className="mono">
            {clock(b.at, fps)} – {clock(end(b), fps)}
          </span>{" "}
          · {ps.length} panels
        </span>
        <StatusChip d={d} b={b} takes={a.takes} onStop={a.stop && (() => a.stop!([b.id]))} />
        <span className="grow" />
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          disabled={!a.animatic}
          onClick={() => {
            save();
            a.animatic?.(b.id);
          }}
        >
          <Film size={13} aria-hidden />
          Animatic
        </button>
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-2.5" aria-label="Panels">
          {fullTake && full != null && (
            <FullScreen
              take={fullTake}
              onClose={() => setFull(null)}
              onStep={(d) => setFull((full + d + drawn.length) % drawn.length)}
            />
          )}
          {stage ? (
            <div className="relative">
              <button
                type="button"
                aria-label={`Panel ${pi + 1} full screen`}
                className="block aspect-video w-full rounded-xl bg-cover bg-center"
                style={{ backgroundColor: "var(--s3)", backgroundImage: stage.art }}
                onClick={openFull}
              />
              <button
                type="button"
                aria-label="Full screen"
                title="Full screen"
                className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-lg bg-s3 text-t2 hover:text-t1"
                onClick={openFull}
              >
                <Maximize2 size={16} aria-hidden />
              </button>
            </div>
          ) : (
            <div
              className="flex aspect-video items-center justify-center rounded-xl p-2 text-center"
              style={{ backgroundColor: "var(--s3)" }}
              role="img"
              aria-label={`Panel ${pi + 1}, no picture yet`}
            >
              <span className="mono text-[28px] text-t2">{pi + 1}</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div className="seg" role="group" aria-label="Look">
              {LOOKS.map(([v, text]) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={look === v}
                  onClick={() => set({ look: v })}
                >
                  {text}
                </button>
              ))}
            </div>
            <EstimateLine
              est={changed ? undefined : estimate}
              model={model}
              block={{ ...b, request: req }}
              doc={d}
              variant={variant}
            />
            <span className="grow" />
            <button
              type="button"
              className="key h-9 rounded-xl px-3.5 text-[13px]"
              disabled={!!runOff || !a.draw}
              title={runOff}
              onClick={() => draw()}
            >
              Draw {toDraw || ps.length}
            </button>
          </div>
          {p && (
            <span className="mono text-[11px] text-t2">
              {[
                `Panel ${pi + 1} · ${s(starts[pi])} – ${s(starts[pi] + p.length)} s`,
                stage ? madeBy(kinds, runs, stage.id) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          )}
          <div className="flex flex-col gap-1" role="list" aria-label="Panel list">
            {ps.map((x, i) => {
              const t = panelTake(frame, x, a.takes, look);
              const st = status[i]?.s;
              const menu = (e: React.MouseEvent) =>
                openMenu(e, panelMenu(local, frame, x.id ?? ""));
              return (
                <div
                  key={x.id ?? i}
                  role="listitem"
                  aria-current={i === pi}
                  className={`flex items-center gap-2 rounded-lg p-1 ${i === pi ? "bg-s3" : ""}`}
                  onClick={() => setPicked(x.id)}
                  onContextMenu={menu}
                >
                  <span
                    className={`grid h-9 w-14 shrink-0 place-items-center rounded-md bg-cover bg-center ${t ? "" : "border border-dashed border-t3"}`}
                    style={{ backgroundImage: t?.art }}
                    aria-hidden
                  >
                    {!t && <span className="mono text-[11px] text-t2">{i + 1}</span>}
                  </span>
                  <span className="mono w-4 text-[11px] text-t2">{i + 1}</span>
                  <span className="min-w-0 grow truncate text-[12px]">
                    {x.action || <span className="text-t2">No action yet</span>}
                    {x.line && <span className="text-t2"> · “{x.line}”</span>}
                    {x.camera && <span className="text-t2"> · {x.camera}</span>}
                  </span>
                  <span className="mono shrink-0 text-[11px] whitespace-nowrap text-t2">
                    {secs(x.length, fps)}
                  </span>
                  {st === "running" && <span className="mst run">Drawing</span>}
                  <button
                    type="button"
                    className="chip h-7 rounded-[9px] bg-s4 px-2"
                    aria-label={`Redraw panel ${i + 1}`}
                    title={runOff ?? "Redraw"}
                    disabled={!!runOff || !a.draw}
                    onClick={(e) => {
                      e.stopPropagation();
                      draw([x.id ?? ""]);
                    }}
                  >
                    <RefreshCw size={12} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="chip h-7 rounded-[9px] bg-s4 px-2"
                    aria-label={`Panel ${i + 1} menu`}
                    onClick={(e) => {
                      e.stopPropagation();
                      menu(e);
                    }}
                  >
                    <MoreHorizontal size={12} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="chip bevel rounded-field bg-s4"
              disabled={ps.length >= MAX_PANELS || !p || p.length < 2}
              title={ps.length >= MAX_PANELS ? `At most ${MAX_PANELS}` : undefined}
              onClick={split}
            >
              <Plus size={13} aria-hidden />
              Panel
            </button>
            <span className="mono text-[11px] text-t2">
              {ps.length} of {MAX_PANELS}
            </span>
          </div>
        </section>
        <section className="flex min-w-0 flex-col gap-3" aria-label="The frame">
          <div className="fld">
            <span className="lb">Who and where</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {who.map((x) => (
                <span
                  key={x.id}
                  className={`rc big ${x.kind === "character" ? "ch" : ""} inline-flex items-center gap-1`}
                >
                  @{x.handle}
                  <button
                    type="button"
                    aria-label={`Take @${x.handle} off`}
                    onClick={() =>
                      set({
                        refs: (req.refs ?? []).filter((r) => !("asset" in r) || r.asset !== x.id),
                      })
                    }
                  >
                    <X size={11} aria-hidden />
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="chip h-7 rounded-[9px] bg-s4 px-2.5 text-[12px]"
                onClick={addWho}
              >
                <Plus size={12} aria-hidden />
                Add
              </button>
            </div>
          </div>
          <div className="fld">
            <span className="lb">What happens</span>
            <AtText
              doc={d}
              self={b.id}
              label="What happens"
              value={req.prompt ?? ""}
              refs={req.refs ?? []}
              onChange={(prompt, refs) => set({ prompt, refs })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="fld">
              <span className="lb">Model</span>
              {models.length ? (
                <div className="seg flex-wrap" role="group" aria-label="Model">
                  {models.map((m) => (
                    <button
                      key={m.workflow_id}
                      type="button"
                      aria-pressed={model?.workflow_id === m.workflow_id}
                      title={m.title}
                      // its variant is the model's own (API 1.94): another's Advanced goes (the picked one keeps it)
                      onClick={() =>
                        m.workflow_id !== model?.workflow_id &&
                        set({ model: m.workflow_id, advanced: undefined })
                      }
                    >
                      {m.name}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-[12px] text-t2">No image model on any host</span>
              )}
            </div>
            <VariantField model={model} req={req} set={set} />
          </div>
          <div className="fld">
            <span className="lb">Shot model</span>
            {shotModels.length ? (
              <div className="seg flex-wrap" role="group" aria-label="Shot model">
                {shotModels.map((m) => (
                  <button
                    key={m.workflow_id}
                    type="button"
                    aria-pressed={shotModel?.workflow_id === m.workflow_id}
                    title={m.title}
                    onClick={() => set({ shot_model: m.workflow_id })}
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            ) : (
              <span className="text-[12px] text-t2">No video model on any host</span>
            )}
          </div>
          {p && (
            <div
              className="flex flex-col gap-2 rounded-xl bg-s2 p-2.5"
              aria-label={`Panel ${pi + 1}`}
              role="group"
            >
              <div className="flex items-center gap-2">
                <b className="text-[12px]">Panel {pi + 1}</b>
                <span className="grow" />
                <label className="flex items-center gap-1.5 text-[12px] text-t2">
                  Length
                  <input
                    type="number"
                    aria-label="Panel length in seconds"
                    className="in mono h-7 w-16 px-2 text-[12px]"
                    min={0.1}
                    step={0.1}
                    disabled={ps.length < 2}
                    value={+(p.length / fps).toFixed(2)}
                    onChange={(e) => setLength(+e.target.value * fps)}
                  />
                </label>
              </div>
              <label className="fld">
                <span className="lb">Action</span>
                <input
                  aria-label="Action"
                  className="in h-8 px-2 text-[13px]"
                  maxLength={500}
                  value={p.action ?? ""}
                  onChange={(e) => setPanel({ action: e.target.value })}
                />
              </label>
              {shows("camera") && (
                <label className="fld">
                  <span className="lb">Camera</span>
                  <input
                    aria-label="Camera"
                    className="in h-8 px-2 text-[13px]"
                    maxLength={120}
                    placeholder="Same shot"
                    value={p.camera ?? ""}
                    onChange={(e) => setPanel({ camera: e.target.value })}
                  />
                </label>
              )}
              {shows("line") && (
                <label className="fld">
                  <span className="lb">Line</span>
                  <input
                    aria-label="Line"
                    className="in h-8 px-2 text-[13px]"
                    maxLength={500}
                    placeholder="Mara: …"
                    value={p.line ?? ""}
                    onChange={(e) => setPanel({ line: e.target.value })}
                  />
                </label>
              )}
              <div className="flex gap-1.5">
                {(["line", "camera"] as const)
                  .filter((k) => !shows(k))
                  .map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="chip h-7 rounded-[9px] bg-s4 px-2.5 text-[12px]"
                      onClick={() => setExtra((x) => new Set(x).add(k))}
                    >
                      <Plus size={12} aria-hidden />
                      {k === "line" ? "Line" : "Camera"}
                    </button>
                  ))}
              </div>
            </div>
          )}
          <div className="flex flex-col gap-2 rounded-xl bg-s2 p-2.5">
            {made && (
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="kb k-video">Video</span>
                <b>{made.name}</b>
                <StatusChip d={d} b={made} takes={a.takes} />
              </div>
            )}
            <div className="flex items-center gap-2">
              <EstimateLine
                est={made ? shotEstimate(made.id) : undefined}
                model={shotModel}
                block={made ?? { kind: "video", length: len, request: { kind: "video" } }}
                doc={d}
              />
              <span className="grow" />
              <button
                type="button"
                className="key h-9 rounded-xl px-3.5 text-[13px]"
                disabled={!a.fromBoard || (!made && !shots) || !shotModel}
                title={
                  !a.fromBoard
                    ? (a.runOff ?? "Runs come with the standard request")
                    : !made && !shots
                      ? "Add a Shots lane first"
                      : undefined
                }
                onClick={generate}
              >
                Generate from board
              </button>
            </div>
          </div>
          <label className="fld">
            <span className="lb">Frame length</span>
            <input
              type="number"
              aria-label="Length in seconds"
              className="in mono h-8 w-24 px-2 text-[13px]"
              min={0.5}
              step={0.5}
              value={+(len / fps).toFixed(2)}
              onChange={(e) => setLen(Math.max(1, Math.round(+e.target.value * fps)))}
            />
          </label>
        </section>
      </div>
    </div>
  );
}
