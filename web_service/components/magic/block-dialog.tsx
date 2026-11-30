"use client";
// A block opened (MagicBoard frame 3; plan 39 phases D and H: music and sound too): left, its @ references, what is tied to it, notes the
// Assistant also reads and the run history (who ran it, how long); middle, the standard request with Advanced open
// and Generate with its estimate; right, the take on stage, the takes (the picked one outlined, the pinned one
// marked, a running one with its progress) and Pin. Takes and runs have their right-click menus. API 1.89: a
// dialogue's lines with their statuses, Run on, the tie with Unlink, and Compare takes (two side by side).
import { SavedTextArea } from "@/components/expand-text";
import { useState } from "react";
import { AudioLines, Columns2, Maximize2, Pin, TriangleAlert } from "lucide-react";
import { OffBadge } from "@/components/fit";
import { Seg } from "@/components/gallery/revoice";
import {
  blockOff,
  detachOps,
  isMuted,
  isOff,
  laneOffOp,
  levelOp,
  muteOp,
  offOps,
  takeHasAudio,
} from "@/lib/magic-off";
import { FullScreen } from "@/components/media";
import { useHosts } from "@/components/create/memory-chip";
import { machines, pinnedMachine, runnerWhy } from "@/lib/run-on";
import { DOWN_KEY, useHealth } from "@/lib/health";
import { failWords } from "@/lib/runs";
import { openMenu } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { KIND_NAME, LinkGlyph } from "@/components/magic/icons";
import { StatusChip, refText } from "@/components/magic/lanes";
import { runMenu, takeMenu, type Act } from "@/components/magic/menus";
import { lineReferenceItem } from "@/components/magic/references";
import { EstimateLine, RequestForm, useVariant } from "@/components/magic/request";
import { SoundMark, soundLook } from "@/components/magic/sound-mark";
import {
  AUDIO_KINDS,
  clock,
  dbText,
  end,
  shown,
  rateOf,
  speedWarning,
  FIT_KINDS,
  SPEED_KINDS,
  turnStatuses,
  type Block,
  type MagicRequest,
  type Ref,
  type TakeInfo,
  type BlockDraft,
  type Draft,
  estText,
  takeSizeText,
} from "@/lib/magic";
import {
  FORM_KINDS,
  madeBy,
  modelOf,
  runLine,
  type BlockRun,
  type Estimate,
  type Kinds,
} from "@/lib/magic-standard";
import { refLimit, refsAddon } from "@/lib/magic-refs";
import { Range } from "@/components/range";
import { FitTiles, RateLine, TimeSeg } from "@/components/fit";

export function BlockDialog({
  act,
  block,
  kinds,
  runs,
  estimate,
  onClose,
}: {
  act: Act;
  block: Block | null;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  onClose: () => void;
}) {
  return (
    <Modal
      open={!!block}
      onClose={onClose}
      title={block ? `${KIND_NAME[block.kind]} · ${block.name}` : "Block"}
      heading={block && <KindTitle block={block} />}
      width="w-[min(96vw,1120px)]"
    >
      {block && (
        <Body
          key={block.id}
          act={act}
          b={block}
          kinds={kinds}
          runs={runs.filter((r) => r.block === block.id)}
          estimate={estimate}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

/** A dialog's title as the board draws it: the kind's badge, then the name (MagicBoard 2c, 3). */
export function KindTitle({ block: b }: { block: Pick<Block, "kind" | "name" | "request"> }) {
  return (
    <span className="mg-title flex items-center gap-2">
      <span className={`kb k-${b.kind}`}>{b.request.turns ? "Dialogue" : KIND_NAME[b.kind]}</span>
      {b.name}
    </span>
  );
}

/** A take on a stage: its player (a video, or an audio take's cover or orb over its player) or its picture. */
function Stage({ b, t, n }: { b: Block; t?: TakeInfo; n: number }) {
  const look = t ? soundLook(b, t) : null;
  const [full, setFull] = useState(false);
  // a video fills the box edge to edge, on no picture of its own (the thumbnail behind it showed round its edges)
  const video = t?.kind === "video" && !!t.url;
  return (
    <div
      className={`flex aspect-video items-end overflow-hidden rounded-xl bg-cover bg-center ${video ? "" : "p-2"}`}
      style={{
        backgroundColor: video ? "#000" : "var(--s3)",
        backgroundImage: look || video ? undefined : t?.art,
      }}
    >
      {t?.kind === "video" && t.url ? (
        <span className="relative h-full w-full">
          <video
            src={t.url}
            controls
            // the browser's own full screen did nothing inside the dialog (an embedded browser); ours is the viewer
            controlsList="nofullscreen"
            className="h-full w-full object-contain"
            aria-label={`Take ${n}`}
          />
          <button
            type="button"
            className="absolute top-2 right-2 grid size-8 place-items-center rounded-lg bg-black/55 text-white"
            aria-label="Full screen"
            title="Full screen"
            onClick={() => setFull(true)}
          >
            <Maximize2 size={15} aria-hidden />
          </button>
          {full && (
            <FullScreen
              take={
                {
                  id: t.id,
                  kind: "video",
                  url: t.url,
                  title: `Take ${n}`,
                } as unknown as Parameters<typeof FullScreen>[0]["take"]
              }
              onClose={() => setFull(false)}
              onStep={() => undefined}
            />
          )}
        </span>
      ) : t?.kind === "audio" && t.url ? (
        // plan 39 phase H: the take's cover or orb over its player
        <span className="flex w-full flex-col items-center gap-2">
          {look && <SoundMark look={look} art={t.art} large />}
          <audio src={t.url} controls aria-label={`Take ${n}`} className="w-full" />
        </span>
      ) : (
        !t && <span className="text-[12px] text-t2">No take yet</span>
      )}
    </div>
  );
}

/** Compare takes (MagicBoard frames 3 and 10, API 1.89): two of a block's takes side by side, each picked from its
 * takes, with Pin. */
/** API 1.124 (Upscale frame 4C): " · upscaled 1280×736" or " · draft 864×480" (a Draft, then upscale pair's). */
export const chainText = (t?: TakeInfo) =>
  !t || !(t.upscaled || t.draft)
    ? ""
    : ` · ${t.upscaled ? "upscaled" : "draft"}${t.width && t.height ? ` ${t.width}×${t.height}` : ""}`;

export function CompareDialog({
  act: a,
  block: b,
  onClose,
}: {
  act: Act;
  block: Block | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={!!b}
      onClose={onClose}
      title={b ? `Compare takes · ${b.name}` : "Compare takes"}
      width="w-[min(96vw,980px)]"
    >
      {b && <CompareBody key={b.id} a={a} b={b} />}
    </Modal>
  );
}

function CompareBody({ a, b }: { a: Act; b: Block }) {
  const done = b.takes.filter((id) => a.takes[id]?.status === "done");
  const shownId = shown(b, a.takes)?.id;
  // the shown take, and the newest other one
  const [pair, setPair] = useState<[string, string]>(() => {
    const first = shownId ?? done.at(-1) ?? "";
    return [first, done.findLast((id) => id !== first) ?? first];
  });
  const n = (id: string) => b.takes.indexOf(id) + 1;
  return (
    <div className="mg-add grid gap-4 md:grid-cols-2">
      {pair.map((id, side) => (
        <section
          key={side}
          className="flex min-w-0 flex-col gap-2"
          aria-label={side ? "Right" : "Left"}
        >
          <select
            aria-label={side ? "Right take" : "Left take"}
            className="in h-8 px-2 text-[13px]"
            value={id}
            onChange={(e) =>
              setPair((p) => (side ? [p[0], e.target.value] : [e.target.value, p[1]]))
            }
          >
            {done.map((t) => {
              const seed = a.takes[t]?.seed;
              return (
                <option key={t} value={t}>
                  Take {n(t)}
                  {chainText(a.takes[t])}
                  {seed != null && seed >= 0 ? ` · seed ${seed}` : ""}
                  {b.pinned === t ? " · pinned" : ""}
                </option>
              );
            })}
          </select>
          <div
            onContextMenu={(e) =>
              openMenu(
                e,
                takeMenu(a, b, id, n(id), () => undefined),
              )
            }
          >
            <Stage b={b} t={a.takes[id]} n={n(id)} />
          </div>
          <button
            type="button"
            className="chip bevel self-start rounded-[10px] bg-s4"
            disabled={b.pinned === id}
            onClick={() => a.edit({ op: "block", id: b.id, set: { pinned: id } })}
          >
            <Pin size={13} aria-hidden />
            {b.pinned === id ? `Take ${n(id)} is pinned` : `Pin take ${n(id)}`}
          </button>
        </section>
      ))}
    </div>
  );
}

/** An audio block's level (API 1.101): a dB slider and its number, -60 to 12 as a Timeline clip's gain; Play and
 * Send use it. Saved when let go. */
function Level({ a, b }: { a: Act; b: Block }) {
  const [db, setDb] = useState(b.gain_db ?? 0);
  const commit = (v: number) => {
    const n = Math.min(12, Math.max(-60, Number.isFinite(v) ? v : 0));
    setDb(n);
    if (n !== (b.gain_db ?? 0)) a.edit({ op: "block", id: b.id, set: { gain_db: n } });
  };
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px]">Level</h3>
      <div className="flex items-center gap-2">
        <Range
          aria-label="Level in decibels"
          className="grow"
          min={-60}
          max={12}
          step={1}
          value={db}
          onChange={(e) => setDb(Number(e.target.value))}
          onPointerUp={(e) => commit(Number(e.currentTarget.value))}
          onKeyUp={(e) => commit(Number(e.currentTarget.value))}
        />
        <span className="mono flex items-baseline gap-1 text-[13px]">
          <input
            type="number"
            aria-label="Level, dB"
            className="in mono w-14 px-1.5 py-0.5 text-right"
            min={-60}
            max={12}
            step={0.5}
            value={db}
            onChange={(e) => setDb(Number(e.target.value))}
            onBlur={(e) => commit(Number(e.target.value))}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          dB
        </span>
      </div>
    </div>
  );
}

/** API 1.115 (SoundAndDisable frames 1b and 1c), a video block: its own sound's level and Mute, Detach sound; a take
 * without sound says how to get one. */
function ItsSound({ a, b }: { a: Act; b: Block }) {
  const t = shown(b, a.takes);
  if (b.kind !== "video" || !t) return null;
  const db = b.gain_db ?? 0;
  const set = (v: number) => a.edit(levelOp({ ...b, gain_db: 0 }, v));
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px]">Its sound</h3>
      {takeHasAudio(t) ? (
        <>
          <div className="srow">
            <AudioLines size={16} aria-hidden />
            <span className="grow">Level</span>
            <button
              type="button"
              className="dbc"
              aria-label={`Level ${dbText(db)}`}
              onClick={(e) =>
                openMenu(e, {
                  title: "Level",
                  items: [
                    ...[-12, -6, -3, 0, 3].map((v) => ({
                      label: dbText(v),
                      checked: v === db,
                      onPick: () => set(v),
                    })),
                    "-",
                    {
                      label: "Typed…",
                      seconds: {
                        title: "Level",
                        value: db,
                        picks: [-6, 0],
                        min: -60,
                        max: 12,
                        unit: "dB",
                        note: "−60 to +12 dB. Enter sets it.",
                        onSet: (v: number) => set(Math.round(v)),
                      },
                    },
                  ],
                })
              }
            >
              {dbText(db)}
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={!isMuted(b)}
              aria-label="Sound on"
              className="dk-tog"
              onClick={() => a.edit(muteOp(b))}
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="chip bevel h-7 rounded-[10px] bg-s4 text-[12px]"
              onClick={() => (a.detach ? a.detach([b.id]) : a.edit(detachOps(a.doc, [b])))}
            >
              <AudioLines size={14} aria-hidden />
              Detach sound
            </button>
            <span className="mono text-[11px] text-t2">puts it on a Sound lane</span>
          </div>
        </>
      ) : (
        <span className="text-[12px] text-t2">
          This take has no sound. Make sound from video, or add a sound block.
        </span>
      )}
    </div>
  );
}

/** API 1.115: an off block's row at the top of the left pane, with Turn on (its lane's when the lane is off). */
function OffRow({ a, b }: { a: Act; b: Block }) {
  if (!isOff(a.doc, b)) return null;
  const lane = a.doc.lanes.find((l) => l.id === b.lane);
  const own = blockOff(b) || !lane;
  return (
    <div className="flex items-center gap-2 rounded-[10px] bg-s2 px-2.5 py-1.5 text-[12px]">
      <OffBadge />
      <span className="grow text-t2">
        {own ? "Skipped in Play, Send and runs" : `${lane.name} is off`}
      </span>
      <button
        type="button"
        className="chip bevel h-7 rounded-[10px] bg-s4 text-[12px]"
        onClick={() => a.edit(own ? offOps(a.doc, [b.id]) : [laneOffOp(lane)])}
      >
        {own ? "Turn on" : "Turn on lane"}
      </button>
    </div>
  );
}

/** API 1.113 (ClipFit frame 5): a frame, image or video block's own Picture (Board default first) and a video or
 * sound block's Time (Trim / hold, or Slow or fast to fill: its take retimed to the block, kept on a resize). */
function PictureTime({ a, b }: { a: Act; b: Block }) {
  const pic = FIT_KINDS.includes(b.kind);
  const timed = SPEED_KINDS.includes(b.kind);
  if (!pic && !timed) return null;
  const fps = a.doc.target.fps;
  const t = shown(b, a.takes);
  const rate = rateOf(b, t, fps);
  const k = t ? b.takes.indexOf(t.id) + 1 : 0;
  return (
    <>
      {pic && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-[13px]" id={`pic-${b.id}`}>
            Picture
          </h3>
          <FitTiles
            value={b.fit ?? null}
            def="Board default"
            label={`pic-${b.id}`}
            onChange={(fit) => a.edit({ op: "block", id: b.id, set: { fit } })}
          />
        </div>
      )}
      {timed && (
        <div className="flex flex-col gap-1.5">
          <h3 className="m-0 text-[13px]">Time</h3>
          <TimeSeg
            trim="Trim / hold"
            fill={b.speed === "fill"}
            onChange={(fill) =>
              a.edit({ op: "block", id: b.id, set: { speed: fill ? "fill" : null } })
            }
          />
          {b.speed === "fill" && (
            <p className="m-0 text-[12px] text-t2">
              the block&apos;s length, {(b.length / fps).toFixed(1)} s: resize the block to change
              it
            </p>
          )}
          {rate !== null && t?.duration && (
            <RateLine
              rate={rate}
              length={b.length / fps}
              plays={`take ${k || 1} is ${t.duration.toFixed(1)} s`}
              fix={speedWarning(b, rate)?.split("; ")[1]}
            />
          )}
          {timed && AUDIO_KINDS.includes(b.kind) && b.speed === "fill" && (
            <p className="mono m-0 text-[11px] text-t2">Audio keeps its pitch.</p>
          )}
        </div>
      )}
    </>
  );
}

/** API 1.124 (Upscale frame 4D): a shot's own Draft, then upscale: Board's (on or off), On (its own, from the board's
 * or 480 · 3B), Off (never). */
function DraftRow({ a, b }: { a: Act; b: Block }) {
  if (b.kind !== "video" || b.request.turns) return null;
  const board = a.doc.target.draft;
  const v = !b.draft ? "board" : "off" in b.draft ? "off" : "on";
  const set = (draft: BlockDraft | null) => a.edit({ op: "block", id: b.id, set: { draft } });
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px]">Draft, then upscale</h3>
      <Seg
        label="Draft, then upscale"
        value={v}
        onChange={(x) =>
          v !== x &&
          set(x === "board" ? null : x === "off" ? { off: true } : { ...(board ?? DRAFT) })
        }
        options={[
          ["board", `Board's (${board ? "on" : "off"})`],
          ["on", "On"],
          ["off", "Off"],
        ]}
      />
      {(v === "off" || (v === "board" && !board)) && (
        <p className="m-0 text-[12px] text-t2">Off: full size</p>
      )}
    </div>
  );
}

/** A new draft's setting (Draft, then upscale): 480 tall, 3B. */
const DRAFT: Draft = { height: 480, model: "3b" };

/** API 1.106 (AudioFades frame 1): a sound block's fade in and out, typed in seconds (0 to 10; 0 removes), under
 * Level. */
function Fades({ a, b }: { a: Act; b: Block }) {
  const field = (k: "fade_in" | "fade_out", label: string) => (
    <label className="flex items-center gap-1.5 text-[13px]">
      {label}
      <input
        key={`${k}:${b[k] ?? 0}`}
        type="number"
        aria-label={`${label}, s`}
        className="in mono w-14 px-1.5 py-0.5 text-right"
        min={0}
        max={10}
        step={0.1}
        defaultValue={b[k] ?? 0}
        onBlur={(e) => {
          const n = Math.min(10, Math.max(0, Number(e.target.value) || 0));
          if (Math.abs(n - (b[k] ?? 0)) > 1e-6)
            a.edit({ op: "block", id: b.id, set: { [k]: n || null } });
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
      <span className="mono text-t2">s</span>
    </label>
  );
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px]">Fades</h3>
      <div className="flex flex-wrap items-center gap-4">
        {field("fade_in", "Fade in")}
        {field("fade_out", "Fade out")}
      </div>
    </div>
  );
}

function Body({
  act: a,
  b,
  kinds,
  runs,
  estimate,
  onClose,
}: {
  act: Act;
  b: Block;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  onClose: () => void;
}) {
  const d = a.doc;
  const fps = d.target.fps;
  const [req, setReq] = useState<MagicRequest>(b.request);
  const changed = JSON.stringify(req) !== JSON.stringify(b.request);
  const lane = d.lanes.find((l) => l.id === b.lane);
  const takes = b.takes.filter((id) => a.takes[id]?.status === "done");
  const running = Object.values(a.takes).filter((t) => t.block === b.id && t.status === "running");
  const [chosen, setPicked] = useState<string | undefined>(shown(b, a.takes)?.id);
  // a take that arrives while the dialog is open shows too
  const picked = chosen ?? shown(b, a.takes)?.id;
  const stage = picked ? a.takes[picked] : undefined;
  const n = (id?: string) => (id ? b.takes.indexOf(id) + 1 : 0);
  const model = modelOf(kinds, req);
  // why Generate is greyed, a visible line under it (docs/mock/ErrorStates.dc.html b2): the studio down, no model of
  // the kind on any host, no runner for its env (the hosts now) or its Run on host offline
  const hosts = useHosts();
  const down = useHealth().down;
  const why = down
    ? null
    : !model
      ? { key: "No model", line: "No model for this kind on any host. Download one in Models." }
      : runnerWhy(hosts, model.env, pinnedMachine(machines(hosts), req.host ?? ""));
  // API 1.116 (MagicReferences 2): the pack's limits said before Run; the first greys it as its reason line
  const refLim = model?.refs && b.kind === "video" ? model.refs : undefined;
  const limit = refLim ? refLimit(d, a.takes, req.refs ?? [], refLim) : undefined;
  const form = FORM_KINDS.includes(b.kind);
  const refs: { r: Ref; why: string }[] = [
    ...(req.first ? [{ r: req.first, why: "first frame of this shot" }] : []),
    ...(req.last ? [{ r: req.last, why: "last frame of this shot" }] : []),
    ...(req.refs ?? []).map((r) => ({ r, why: "a reference" })),
  ];
  const tied = d.links.filter((l) => l.block === b.id || l.to.includes(b.id));
  const link = d.links.find((l) => l.block === b.id);
  const seconds = (changed ? undefined : estimate?.seconds) ?? undefined;
  const variant = useVariant(model, req).title;
  const save = () => changed && a.edit({ op: "block", id: b.id, set: { request: req } });
  const generate = () => {
    save();
    a.run([b.id]);
  };
  const close = () => {
    save();
    onClose();
  };
  return (
    <div className="mg-add flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-t2">
        <span>
          {lane?.name} ·{" "}
          <span className="mono">
            {clock(b.at, fps)} – {clock(end(b), fps)}
          </span>
        </span>
        <StatusChip
          d={d}
          b={b}
          takes={a.takes}
          step={a.step?.(b.id)}
          onStop={a.stop && (() => a.stop!([b.id]))}
        />
        <span className="grow" />
        {takes.length > 1 && a.compare && !b.request.turns && (
          <button
            type="button"
            className="chip bevel rounded-[10px] bg-s4"
            onClick={() => {
              save();
              a.compare!(b.id);
            }}
          >
            <Columns2 size={13} aria-hidden />
            Compare
          </button>
        )}
        {picked && b.pinned !== picked && !b.request.turns && (
          <button
            type="button"
            className="chip bevel rounded-[10px] bg-s4"
            onClick={() => a.edit({ op: "block", id: b.id, set: { pinned: picked } })}
          >
            <Pin size={13} aria-hidden />
            Pin take {n(picked)}
          </button>
        )}
      </div>
      <OffRow a={a} b={b} />
      <div className="grid gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
        <section className="flex min-w-0 flex-col gap-3" aria-label="About it">
          <div className="flex flex-col gap-1.5">
            <h3 className="m-0 text-[13px]">@ References</h3>
            {refs.length ? (
              refs.map(({ r, why }, i) => (
                <div key={i} className="flex flex-col">
                  <span className={`rc big self-start ${"block" in r ? "lk" : "ch"}`}>
                    {refText(d, r)}
                  </span>
                  <small className="text-[11px] text-t2">{why}</small>
                </div>
              ))
            ) : (
              <span className="text-[12px] text-t2">None</span>
            )}
          </div>
          {tied.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="m-0 text-[13px]">Tied</h3>
              {tied.map((l) => {
                const other = d.blocks.find((x) => x.id === (l.block === b.id ? l.to[0] : l.block));
                return (
                  other && (
                    <div key={l.block} className="nr">
                      <span className="lkm" aria-hidden>
                        <LinkGlyph />
                      </span>
                      <span className={`kb k-${other.kind}`}>{KIND_NAME[other.kind]}</span>
                      {other.name}
                      <span className="mono">moves with it</span>
                    </div>
                  )
                );
              })}
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <h3 className="m-0 text-[13px]">Notes</h3>
            <SavedTextArea
              expand="Notes"
              aria-label="Notes"
              className="in min-h-[77px] px-2.5 py-2 text-[13px] leading-[19px]"
              saved={b.note ?? ""}
              onSave={(note) => a.edit({ op: "block", id: b.id, set: { note } })}
            />
          </div>
          <PictureTime a={a} b={b} />
          <DraftRow a={a} b={b} />
          <ItsSound a={a} b={b} />
          {AUDIO_KINDS.includes(b.kind) && <Level a={a} b={b} />}
          {AUDIO_KINDS.includes(b.kind) && <Fades a={a} b={b} />}
          <RunHistory a={a} b={b} runs={runs} />
        </section>
        <section className="flex min-w-0 flex-col gap-3" aria-label="Request">
          {form ? (
            <>
              <RequestForm
                doc={d}
                block={b}
                kinds={kinds}
                request={req}
                onChange={setReq}
                advancedOpen
                runOn={!!a.gallery} // in studio: hosts to run on
                takes={a.takes}
                onShowRef={(r) => {
                  close();
                  if ("asset" in r) a.openAsset?.(r.asset);
                  else a.select([r.block]);
                }}
                turnStatuses={
                  req.turns ? turnStatuses(d, { ...b, request: req }, a.takes) : undefined
                }
                lineRef={(i) => lineReferenceItem(a, b, i)}
                onEditLook={
                  a.look
                    ? () => {
                        close();
                        a.look?.(undefined, b.id);
                      }
                    : undefined
                }
                tie={
                  link && (b.kind === "voice" || b.kind === "music")
                    ? { to: link.to, onUnlink: () => a.edit({ op: "unlink", block: b.id }) }
                    : null
                }
              />
              <div className="flex items-center gap-2">
                <EstimateLine
                  est={changed ? undefined : estimate}
                  model={model}
                  block={{ ...b, request: req }}
                  doc={d}
                  variant={variant}
                  addon={refsAddon(model, req)}
                />
                <span className="grow" />
                <button
                  type="button"
                  className="key h-9 rounded-xl px-3.5 text-[13px]"
                  disabled={!!a.runOff || !model || !!why || down || !!limit}
                  title={a.runOff ?? limit}
                  onClick={generate}
                >
                  Generate
                  {down || (why && model) ? (
                    <small className="ml-1.5 font-normal opacity-75">
                      {down ? DOWN_KEY : why!.key}
                    </small>
                  ) : (
                    /* "≈ 1:50" from your own recent runs (MagicBoard frame 3) */
                    seconds != null && (
                      <small className="ml-1.5 font-normal opacity-75">
                        {estText(seconds, true)}
                      </small>
                    )
                  )}
                </button>
              </div>
              {limit && !why && !a.runOff && (
                <p className="why" role="status">
                  <TriangleAlert size={14} aria-hidden />
                  {limit}
                </p>
              )}
              {why && !a.runOff && (
                <p className="why" role="status">
                  <TriangleAlert size={14} aria-hidden />
                  {why.line}
                </p>
              )}
            </>
          ) : (
            <p className="m-0 text-[13px] text-t2">
              {kinds?.kinds.find((k) => k.kind === b.kind)?.off ?? ""}
            </p>
          )}
        </section>
        <section className="flex min-w-0 flex-col gap-2.5" aria-label="Takes">
          <Stage b={b} t={stage} n={n(picked)} />
          {stage && (
            <span className="text-[12px] text-t2">
              Take {n(picked)}
              {b.pinned === picked ? " · pinned" : ""}
              {/* the model line (API 1.94): what made it, "LTX 2.5 · Distilled · seed 43" (MagicBoard 3) */}
              {madeBy(kinds, runs, picked!) && ` · ${madeBy(kinds, runs, picked!)}`}
              {stage.seed != null && stage.seed >= 0 ? ` · seed ${stage.seed}` : ""}
              {takeSizeText(stage) && ` · ${takeSizeText(stage)}`}
            </span>
          )}
          <h3 className="m-0 text-[13px]">
            Takes · <span className="mono">{takes.length}</span>
          </h3>
          <div className="flex flex-col gap-1" role="list" aria-label="Takes">
            {running.map((t) => (
              <div key={t.id} className="nr" role="listitem">
                <span className="mst run">Running · {Math.round(t.progress ?? 0)}%</span>
              </div>
            ))}
            {[...takes].reverse().map((id) => {
              const t = a.takes[id];
              const label = `Take ${n(id)}${t.seed != null && t.seed >= 0 ? ` · seed ${t.seed}` : ""}${t.variant ? ` · ${t.variant}` : ""}`;
              return (
                <button
                  key={id}
                  type="button"
                  role="listitem"
                  aria-label={label}
                  className={`flex items-center gap-2 rounded-[10px] bg-s2 px-2 py-1.5 text-left text-[12px] ${picked === id ? "shadow-[inset_0_0_0_1px_var(--a1)]" : ""}`}
                  aria-current={picked === id}
                  onClick={() => setPicked(id)}
                  onContextMenu={(e) =>
                    openMenu(
                      e,
                      takeMenu(a, b, id, n(id), () => setPicked(id)),
                    )
                  }
                >
                  {soundLook(b, t) ? (
                    <SoundMark look={soundLook(b, t)!} art={t.art} />
                  ) : (
                    <span
                      className="h-6 w-10 shrink-0 rounded bg-s3 bg-cover"
                      style={{ backgroundImage: t.art }}
                    />
                  )}
                  <b className="min-w-0 grow truncate">{label}</b>
                  {b.pinned === id && <Pin size={12} aria-label="pinned" />}
                </button>
              );
            })}
          </div>
        </section>
      </div>
      {changed && (
        <div className="flex items-center gap-2">
          <span className="grow" />
          <button
            type="button"
            className="h-9 rounded-[10px] px-3.5 text-[13px] font-medium text-t2"
            onClick={close}
          >
            Save and close
          </button>
        </div>
      )}
    </div>
  );
}

/** The newest SHOWN runs, then "Show all N runs": the rest in a scroll area of their own, so the dialog keeps its
 * height (owner, 2026-11-29: "its making the whole ui scroll"). */
const SHOWN = 3;
export function RunHistory({ a, b, runs }: { a: Act; b: Block; runs: BlockRun[] }) {
  const [all, setAll] = useState(false);
  const row = (r: BlockRun, i: number) => {
    const line = runLine(r, i + 1);
    return (
      <div
        key={r.run_id}
        className="flex flex-col rounded-[10px] bg-s2 px-2.5 py-1.5 text-[12px]"
        role="group"
        aria-label={line.title}
        // ErrorStates c2: a failed run's plain words (the raw text in its menu's details)
        title={r.status === "failed" ? `${failWords(r.error)} ${r.error ?? ""}`.trim() : undefined}
        onContextMenu={(e) => openMenu(e, runMenu(a, b, r, i + 1))}
      >
        <b className="text-t1">{line.title}</b>
        <span className="mono min-w-0 truncate text-[11px] text-t2">{line.sub}</span>
      </div>
    );
  };
  const newest = runs.map((r, i) => ({ r, i })).reverse();
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="m-0 text-[13px]">Run history</h3>
      {runs.length ? (
        <>
          {newest.slice(0, SHOWN).map(({ r, i }) => row(r, i))}
          {all && (
            <div
              className="flex max-h-44 flex-col gap-1.5 overflow-y-auto"
              role="list"
              aria-label="Older runs"
            >
              {newest.slice(SHOWN).map(({ r, i }) => row(r, i))}
            </div>
          )}
          {runs.length > SHOWN && (
            <button
              type="button"
              className="self-start text-[12px] text-t2 underline"
              onClick={() => setAll(!all)}
            >
              {all ? `Show the newest ${SHOWN}` : `Show all ${runs.length} runs`}
            </button>
          )}
        </>
      ) : (
        <span className="text-[12px] text-t2">No runs yet</span>
      )}
    </div>
  );
}
