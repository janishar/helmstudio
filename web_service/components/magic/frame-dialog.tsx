"use client";
// plan 62 MD7: the title line says the frame, its span, panels and status with ⋯ (its menu); the foot holds Model,
// Shot model, Look and Length as chips and one key: Draw N, or Make shot once every panel is drawn (its shot's status
// and Open before it).
// A storyboard frame opened (API 1.127, StoryboardPanels frame 2; plan 50 as plan 51 phase 3): left, the picked panel
// big, the look (Film, the default, or Sketch: each panel keeps one take per look) and Draw (the panels with no take
// in the look), then the panel list (thumb, number, length, action, line, camera; Redraw, ⋯) and + Panel; right, who
// and where (assets: their pictures feed every panel), what happens, the model and the shot's model, the picked
// panel's fields, and the shot made from it with Generate from board. Animatic plays the panels in time with the
// sound. Frames never go to the Timeline. Every change is kept when the dialog closes.
import { useState } from "react";
import { ChevronDown, Maximize2, MoreHorizontal, Plus, RefreshCw, X } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { FullScreen } from "@/components/media";
import { useTakes } from "@/lib/take-cache";
import { AtText } from "@/components/magic/at-text";
import { StatusChip } from "@/components/magic/lanes";
import { blockMenu, panelMenu, type Act } from "@/components/magic/menus";
import { ChipPop, VariantField, useOpenRequest, useVariant } from "@/components/magic/request";
import { plural } from "@/lib/format";
import {
  clock,
  end,
  estText,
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
  return (
    block && (
      <Body
        key={block.id}
        act={act}
        b={block}
        first={panel}
        kinds={kinds}
        runs={runs.filter((r) => r.block === block.id)}
        estimate={estimate}
        shotEstimate={shotEstimate}
        onClose={onClose}
      />
    )
  );
}

/** One of the foot's list rows: ticked when picked; a pick closes the popup. */
function Pick({
  on,
  title,
  onPick,
  children,
}: {
  on: boolean;
  title?: string;
  onPick: () => void;
  children: React.ReactNode;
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

function Body({
  act: a,
  b,
  first,
  kinds,
  runs,
  estimate,
  shotEstimate,
  onClose,
}: {
  act: Act;
  b: Block;
  first?: string;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  shotEstimate: (id: string) => Estimate | undefined;
  onClose: () => void;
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
  const leave = () => {
    save();
    onClose();
  };
  const set = (p: Partial<MagicRequest>) => setReq((r) => ({ ...r, ...p }));
  const ps = req.panels ?? [];
  const setPanels = (panels: Panel[]) => set({ panels });
  const look = req.look ?? "film";
  const frame: Block = { ...b, request: req };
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
  const [line, setLine] = useState(false);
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
    // Generate from board: the frame's changes first, in one edit
    fromBoard: a.fromBoard && ((f) => a.fromBoard!(f, changes())),
    // the Animatic plays in the player dock, on the board: the dialog closes for it (MD8)
    animatic: a.animatic && ((from) => (leave(), a.animatic!(from))),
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
  const secsOf = (f: number) => `${+(f / fps).toFixed(1)} s`;
  const est = estimate?.seconds;
  const shotOff = !a.fromBoard
    ? (a.runOff ?? "Runs come with the standard request")
    : !made && !shots
      ? "Add a Shots lane first"
      : !shotModel
        ? "No video model on any host"
        : undefined;
  const heading = (
    <span className="mg-title flex min-w-0 items-center gap-2">
      <span className="kb k-frame">Frame</span>
      <span className="truncate">{b.name}</span>
      <span className="mono text-meta font-normal whitespace-nowrap text-t2">
        {clock(b.at, fps)}–{clock(end(b), fps)} · {plural(ps.length, "panel")}
      </span>
      <StatusChip d={d} b={b} takes={a.takes} onStop={a.stop && (() => a.stop!([b.id]))} />
    </span>
  );
  return (
    <Modal
      open
      onClose={leave}
      title={`Frame · ${b.name}`}
      heading={heading}
      end={
        <button
          type="button"
          className="chip bevel h-8 w-8 justify-center rounded-field bg-s4 px-0"
          aria-label="More"
          onClick={(e) => openMenu(e, blockMenu({ ...local, sel: [b.id] }, frame))}
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
      }
      width="bdlg w-[min(96vw,1180px)]"
    >
      <div className="mg-add flex flex-col gap-3">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <section className="flex min-w-0 flex-col gap-2" aria-label="Panels">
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
                  title={madeBy(kinds, runs, stage.id) || undefined}
                  className="block aspect-video max-h-[min(300px,34vh)] w-full rounded-xl bg-black bg-contain bg-center bg-no-repeat"
                  style={{ backgroundImage: stage.art }}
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
                className="flex aspect-video max-h-[min(300px,34vh)] items-center justify-center rounded-xl bg-black p-2 text-center"
                role="img"
                aria-label={`Panel ${pi + 1}, no picture yet`}
              >
                <span className="text-ui text-t2">{plural(ps.length, "panel")}</span>
              </div>
            )}
            <div
              className="flex max-h-[min(280px,30vh)] flex-col gap-1 overflow-y-auto"
              role="list"
              aria-label="Panel list"
            >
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
                    className={`flex items-center gap-2 rounded-field p-1 ${i === pi ? "bg-s4" : "bg-s2"}`}
                    onClick={() => setPicked(x.id)}
                    onContextMenu={menu}
                  >
                    <span
                      className={`grid h-9 w-14 shrink-0 place-items-center rounded-md bg-cover bg-center ${t ? "" : "border border-dashed border-t3"}`}
                      style={{ backgroundImage: t?.art }}
                      aria-hidden
                    />
                    <span className="mono w-4 text-micro text-t2">{i + 1}</span>
                    <span className="min-w-0 grow truncate text-meta">
                      {x.action || <span className="text-t2">No action yet</span>}
                    </span>
                    <span className="mono shrink-0 text-micro whitespace-nowrap text-t2">
                      {secs(x.length, fps)}
                    </span>
                    {st === "running" && <span className="mst run">Drawing</span>}
                    {t && (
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
                    )}
                    <button
                      type="button"
                      className="grid size-7 place-items-center rounded-lg text-t2 hover:text-t1"
                      aria-label={`Panel ${i + 1} menu`}
                      onClick={(e) => {
                        e.stopPropagation();
                        menu(e);
                      }}
                    >
                      <MoreHorizontal size={13} aria-hidden />
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="dashed self-start"
              disabled={ps.length >= MAX_PANELS || !p || p.length < 2}
              title={ps.length >= MAX_PANELS ? `At most ${MAX_PANELS}` : undefined}
              onClick={split}
            >
              <Plus size={13} aria-hidden />
              Panel
            </button>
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
                  className="grid size-7 place-items-center rounded-full bg-s4 text-t2"
                  aria-label="Add who or where"
                  onClick={addWho}
                >
                  <Plus size={13} aria-hidden />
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
            {p && (
              <div className="flex flex-col gap-2" aria-label={`Panel ${pi + 1}`} role="group">
                <span className="lb">Panel {pi + 1}</span>
                <input
                  aria-label="Action"
                  placeholder="Action"
                  className="in h-9 px-2.5 text-[13px]"
                  maxLength={500}
                  value={p.action ?? ""}
                  onChange={(e) => setPanel({ action: e.target.value })}
                />
                <textarea
                  aria-label="Camera"
                  placeholder="Camera"
                  className="in min-h-[52px] px-2.5 py-2 text-[13px] leading-[19px]"
                  maxLength={120}
                  value={p.camera ?? ""}
                  onChange={(e) => setPanel({ camera: e.target.value })}
                />
                {(!!p.line || line) && (
                  <input
                    aria-label="Line"
                    className="in h-9 px-2.5 text-[13px]"
                    maxLength={500}
                    placeholder="Mara: …"
                    value={p.line ?? ""}
                    onChange={(e) => setPanel({ line: e.target.value })}
                  />
                )}
                <div className="flex items-center gap-2">
                  {!p.line && !line && (
                    <button type="button" className="chip sm bevel" onClick={() => setLine(true)}>
                      <Plus size={12} aria-hidden />
                      Line
                    </button>
                  )}
                  <span className="grow" />
                  <ChipPop
                    label="Panel length"
                    value={secs(p.length, fps)}
                    below
                    width={200}
                    chip={{
                      className: "chip sm bevel",
                      body: (
                        <>
                          {secs(p.length, fps)}
                          <ChevronDown size={12} aria-hidden />
                        </>
                      ),
                    }}
                  >
                    <label className="flex items-center gap-2 text-meta">
                      <input
                        type="number"
                        aria-label="Panel length in seconds"
                        className="in mono h-8 w-20 px-2 text-[13px]"
                        min={0.1}
                        step={0.1}
                        disabled={ps.length < 2}
                        value={+(p.length / fps).toFixed(2)}
                        onChange={(e) => setLength(+e.target.value * fps)}
                      />
                      s
                    </label>
                  </ChipPop>
                </div>
              </div>
            )}
          </section>
        </div>
        <div className="mfoot flex-wrap">
          <ChipPop
            label="Model"
            value={model?.name ?? "None"}
            off={models.length ? undefined : "No image model on any host"}
            width={260}
          >
            <div className="vl" role="group" aria-label="Model">
              {models.map((m) => (
                <Pick
                  key={m.workflow_id}
                  on={model?.workflow_id === m.workflow_id}
                  title={m.title}
                  // its variant is the model's own (API 1.94): another's Advanced goes (the picked one keeps it)
                  onPick={() =>
                    m.workflow_id !== model?.workflow_id &&
                    set({ model: m.workflow_id, advanced: undefined })
                  }
                >
                  {m.name}
                </Pick>
              ))}
            </div>
            <VariantField model={model} req={req} set={set} />
          </ChipPop>
          <ChipPop
            label="Shot model"
            value={shotModel?.name ?? "None"}
            off={shotModels.length ? undefined : "No video model on any host"}
            width={260}
          >
            <div className="vl" role="group" aria-label="Shot model">
              {shotModels.map((m) => (
                <Pick
                  key={m.workflow_id}
                  on={shotModel?.workflow_id === m.workflow_id}
                  title={m.title}
                  onPick={() => set({ shot_model: m.workflow_id })}
                >
                  {m.name}
                </Pick>
              ))}
            </div>
          </ChipPop>
          <ChipPop label="Look" value={look === "film" ? "Film" : "Sketch"} width={200}>
            <div className="vl" role="group" aria-label="Look">
              {LOOKS.map(([v, text]) => (
                <Pick key={v} on={look === v} onPick={() => set({ look: v })}>
                  {text}
                </Pick>
              ))}
            </div>
          </ChipPop>
          <ChipPop label="Length" value={secsOf(len)} width={220}>
            <label className="flex items-center gap-2 text-meta">
              <input
                type="number"
                aria-label="Length in seconds"
                className="in mono h-8 w-24 px-2 text-[13px]"
                min={0.5}
                step={0.5}
                value={+(len / fps).toFixed(2)}
                onChange={(e) => setLen(Math.max(1, Math.round(+e.target.value * fps)))}
              />
              s
            </label>
          </ChipPop>
          <span className="grow" />
          {made && !toDraw && (
            <>
              <StatusChip d={d} b={made} takes={a.takes} />
              <button
                type="button"
                className="ghost h-8 text-a2"
                onClick={() => {
                  leave();
                  a.open(made.id);
                }}
              >
                Open
              </button>
            </>
          )}
          {toDraw > 0 || !a.fromBoard ? (
            <button
              type="button"
              className="key flex h-key items-center gap-1.5 rounded-field px-4 text-ui"
              disabled={!!runOff || !a.draw}
              title={[runOff, variant].filter(Boolean).join(" · ") || undefined}
              onClick={() => draw()}
            >
              Draw {toDraw || ps.length}
              {!changed && est != null && (
                <small className="mono font-normal opacity-75">{estText(est)}</small>
              )}
            </button>
          ) : (
            <button
              type="button"
              className="key flex h-key items-center gap-1.5 rounded-field px-4 text-ui"
              disabled={!!shotOff}
              title={shotOff}
              onClick={generate}
            >
              Make shot
              {made && shotEstimate(made.id)?.seconds != null && (
                <small className="mono font-normal opacity-75">
                  {estText(shotEstimate(made.id)!.seconds!)}
                </small>
              )}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
