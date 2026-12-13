"use client";
// A block opened (plan 53, docs/mock/BlockDialog.dc.html: one screen, no scroll; MagicBoard frame 3 before it): the top
// bar (kind, name, time, status, Off with Turn on, the tie; Model, Variant, Run on, Mode and Film / Sketch), left the
// prompt (it fills the column) and the references (a dialogue: its lines), right the take on stage with Takes ·
// History · Notes, Compare and Pin, the foot a chip per setting (each opens its popup: ChipPop), the estimate and Run.
// Takes and runs have their right-click menus. Compare takes: two side by side.
import { GROW } from "@/components/magic/request";
import { SavedTextArea } from "@/components/expand-text";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AudioLines, ChevronDown, Columns2, Maximize2, MoreHorizontal, Pin } from "lucide-react";
import { OffBadge } from "@/components/fit";
import { Seg } from "@/components/gallery/revoice";
import {
  blockOff,
  detachOps,
  isMuted,
  isOff,
  laneOffOp,
  muteOp,
  offOps,
  takeHasAudio,
} from "@/lib/magic-off";
import { FullScreen } from "@/components/media";
import { safeUrl } from "@/lib/format";
import { useTakes } from "@/lib/take-cache";
import { useHosts } from "@/components/create/memory-chip";
import { machines, pinnedMachine, runnerWhy } from "@/lib/run-on";
import { DOWN_KEY, useHealth } from "@/lib/health";
import { failWords } from "@/lib/runs";
import { openMenu } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { KIND_NAME, LinkGlyph } from "@/components/magic/icons";
import { StatusChip } from "@/components/magic/lanes";
import { blockMenu, runMenu, takeMenu, type Act } from "@/components/magic/menus";
import { lineReferenceItem } from "@/components/magic/references";
import {
  ChipPop,
  EstimateLine,
  RequestForm,
  useOpenRequest,
  useVariant,
  type ReqChip,
  type RequestParts,
} from "@/components/magic/request";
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
  type TakeInfo,
  type BlockDraft,
  type Draft,
  estText,
  takeSizeText,
  panelTake,
} from "@/lib/magic";
import { FIT_LABEL } from "@/lib/timeline";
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
import { codeRunOf, isCodeBlock } from "@/lib/magic-code";
import { CodeRequest, type CodeParts } from "@/components/magic/code-dialog";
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
  // the board's actions as now, for the save on leaving: a layout effect runs before Body's unmount cleanup (passive)
  const live = useRef(act);
  useLayoutEffect(() => {
    live.current = act;
  });
  // the Body draws its own Modal: its top bar holds the request's dropdowns
  return (
    block && (
      <Body
        key={block.id}
        act={act}
        live={live}
        b={block}
        kinds={kinds}
        runs={runs.filter((r) => r.block === block.id)}
        estimate={estimate}
        onClose={onClose}
      />
    )
  );
}

/** A dialog's title as the board draws it: the kind's badge, then the name (MagicBoard 2c, 3). */
export function KindTitle({ block: b }: { block: Pick<Block, "kind" | "name" | "request"> }) {
  return (
    <span className="mg-title flex items-center gap-2">
      {isCodeBlock(b) ? (
        <span className={`kb k-${b.kind} cs-kb`} title="Video · Code">
          {"</>"}
        </span>
      ) : (
        <span className={`kb k-${b.kind}`}>{b.request.turns ? "Dialogue" : KIND_NAME[b.kind]}</span>
      )}
      {b.name}
    </span>
  );
}

/** A take on a stage: its player (a video, or an audio take's cover or orb over its player) or its picture. */
function Stage({ b, t, n, cls = "" }: { b: Block; t?: TakeInfo; n: number; cls?: string }) {
  const look = t ? soundLook(b, t) : null;
  const [full, setFull] = useState(false);
  // a video fills the box edge to edge, on no picture of its own (the thumbnail behind it showed round its edges)
  const video = t?.kind === "video" && !!t.url;
  return (
    <div
      className={`flex aspect-video items-end overflow-hidden rounded-xl bg-cover bg-center ${video ? "" : "p-2"} ${cls}`}
      style={{
        backgroundColor: video ? "#000" : "var(--s3)",
        backgroundImage: look || video ? undefined : t?.art,
      }}
    >
      {t?.kind === "video" && t.url ? (
        <span className="relative h-full w-full">
          <video
            // same-origin like every other player (safeUrl), so its Range seeks go where the page is
            src={safeUrl(t.url)}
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
            />
          )}
        </span>
      ) : t?.kind === "audio" && t.url ? (
        // plan 39 phase H: the take's cover or orb over its player
        <span className="flex w-full flex-col items-center gap-2">
          {look && <SoundMark look={look} art={t.art} large />}
          <audio src={safeUrl(t.url)} controls aria-label={`Take ${n}`} className="w-full" />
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
  useTakes(done); // their starred, for Star in their menus (alpha.12 row 5)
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
        <section key={side} className="flex min-w-0 flex-col gap-2" aria-label={side ? "B" : "A"}>
          <span className="flex items-center gap-2">
            <b className="mono text-meta text-t2">{side ? "B" : "A"}</b>
            <select
              aria-label={side ? "Take B" : "Take A"}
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
          </span>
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
            className="chip bevel self-start rounded-field bg-s4"
            disabled={b.pinned === id}
            onClick={() => a.edit({ op: "block", id: b.id, set: { pinned: id } })}
          >
            <Pin size={13} aria-hidden />
            {b.pinned === id ? "Pinned" : `Pin ${side ? "B" : "A"}`}
          </button>
        </section>
      ))}
    </div>
  );
}

/** A block's level (API 1.101; the Sound and Level chips, plan 53): a dB slider and its number, -60 to 12 as a
 * Timeline clip's gain (0 drops it); Play and Send use it. Saved when let go. */
function LevelSlider({ a, b }: { a: Act; b: Block }) {
  const [db, setDb] = useState(b.gain_db ?? 0);
  const commit = (v: number) => {
    const n = Math.min(12, Math.max(-60, Number.isFinite(v) ? v : 0));
    setDb(n);
    if (n !== (b.gain_db ?? 0)) a.edit({ op: "block", id: b.id, set: { gain_db: n || null } });
  };
  return (
    <span className="flex items-center gap-2">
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
    </span>
  );
}

/** A new draft's setting (Draft, then upscale): 480 tall, 3B. */
const DRAFT: Draft = { height: 480, model: "3b" };

/** The foot's chips in the board's order, in groups (BlockDialog frames 1-5; plan 62 MD9: the model's first): the
 * request's and the block's own; a Code shot's options go in a group of their own before Advanced. */
const GROUPS = [
  ["writer", "model", "variant", "mode", "panels", "runon"],
  ["voice", "length", "key", "bpm", "size", "seed", "from", "loop"],
  ["fit", "time", "upscale", "sound", "level", "fades", "look"],
];
const ORDER = [...GROUPS.flat(), "advanced"];
/** a chip's value that is its default, left off the chip (MD9: "Seed", not "Seed Random · 1") */
const DEFAULTS = /^(Board|Random( · 1)?|0 dB|Auto|Trim|Assistant)$/;

/** The block's own settings as chips (plan 53): Fit, Time, Upscale (Draft, then upscale), Sound (a shot's own:
 * on, level, Detach sound), Level and Fades (voice, music, sound). */
function blockChips(a: Act, b: Block): Record<string, ReqChip> {
  const out: Record<string, ReqChip> = {};
  const fps = a.doc.target.fps;
  const t = shown(b, a.takes);
  if (FIT_KINDS.includes(b.kind))
    out.fit = {
      label: "Fit",
      value: b.fit ? FIT_LABEL[b.fit] : "Board",
      width: 340,
      body: (
        <>
          <span id={`fit-${b.id}`} className="sr-only">
            Fit
          </span>
          <FitTiles
            value={b.fit ?? null}
            def="Board"
            label={`fit-${b.id}`}
            onChange={(fit) => a.edit({ op: "block", id: b.id, set: { fit } })}
          />
        </>
      ),
    };
  if (SPEED_KINDS.includes(b.kind)) {
    const rate = rateOf(b, t, fps);
    const k = t ? b.takes.indexOf(t.id) + 1 : 0;
    out.time = {
      label: "Time",
      value: b.speed === "fill" ? "Fill" : "Trim",
      width: 320,
      body: (
        <>
          <TimeSeg
            trim="Trim / hold"
            fill={b.speed === "fill"}
            onChange={(fill) =>
              a.edit({ op: "block", id: b.id, set: { speed: fill ? "fill" : null } })
            }
          />
          {rate !== null && t?.duration && (
            <RateLine
              rate={rate}
              length={b.length / fps}
              plays={`take ${k || 1} is ${t.duration.toFixed(1)} s`}
              fix={speedWarning(b, rate)?.split("; ")[1]}
            />
          )}
        </>
      ),
    };
  }
  if (b.kind === "video" && !b.request.turns && !isCodeBlock(b)) {
    // API 1.124 (Upscale frame 4D): Board's (on or off), On (its own, from the board's or 480 · 3B), Off (never)
    const board = a.doc.target.draft;
    const v = !b.draft ? "board" : "off" in b.draft ? "off" : "on";
    const set = (draft: BlockDraft | null) => a.edit({ op: "block", id: b.id, set: { draft } });
    out.upscale = {
      label: "Upscale",
      value: v === "on" || (v === "board" && board) ? "On" : "Off",
      width: 260,
      body: (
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
      ),
    };
  }
  // API 1.115 (SoundAndDisable 1b, 1c): a shot's own sound
  if (b.kind === "video" && t && !isCodeBlock(b)) {
    const has = takeHasAudio(t);
    out.sound = {
      label: "Sound",
      value: !has ? "None" : isMuted(b) ? "Off" : dbText(b.gain_db ?? 0),
      width: 300,
      body: has ? (
        <>
          <span className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={!isMuted(b)}
              aria-label="Sound on"
              className="dk-tog shrink-0"
              onClick={() => a.edit(muteOp(b))}
            />
            <LevelSlider a={a} b={b} />
          </span>
          <button
            type="button"
            className="chip sm bevel self-start"
            onClick={() => (a.detach ? a.detach([b.id]) : a.edit(detachOps(a.doc, [b])))}
          >
            <AudioLines size={13} aria-hidden />
            Detach sound
          </button>
        </>
      ) : (
        <span className="text-[12px] text-t2">No sound</span>
      ),
    };
  }
  if (AUDIO_KINDS.includes(b.kind)) {
    out.level = {
      label: "Level",
      value: dbText(b.gain_db ?? 0),
      width: 280,
      body: <LevelSlider a={a} b={b} />,
    };
    // API 1.106 (AudioFades frame 1): in and out, typed in seconds (0 to 10; 0 removes)
    const fade = (k: "fade_in" | "fade_out", label: string) => (
      <label className="flex items-center gap-2 text-[12px] text-t2">
        <span className="w-8">{label}</span>
        <input
          key={`${k}:${b[k] ?? 0}`}
          type="number"
          aria-label={`Fade ${label.toLowerCase()}, s`}
          className="in mono w-20 px-1.5 py-1 text-right text-t1"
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
        s
      </label>
    );
    out.fades = {
      label: "Fades",
      value: `${+(b.fade_in ?? 0).toFixed(1)} · ${+(b.fade_out ?? 0).toFixed(1)} s`,
      width: 190,
      body: (
        <>
          {fade("fade_in", "In")}
          {fade("fade_out", "Out")}
        </>
      ),
    };
  }
  return out;
}

type Tab = "takes" | "history" | "notes";

/** The block dialog on one screen, no scroll (plan 53, docs/mock/BlockDialog.dc.html): the top bar (kind, name, time,
 * status; Model, Variant, Run on, Mode with Film / Sketch), left the prompt and the references, right the take on
 * stage with Takes · History · Notes and Pin, the foot a chip per setting, the estimate and Run. */
function Body({
  act: a,
  live,
  b,
  kinds,
  runs,
  estimate,
  onClose,
}: {
  act: Act;
  live: RefObject<Act>;
  b: Block;
  kinds: Kinds | null;
  runs: BlockRun[];
  estimate?: Estimate;
  onClose: () => void;
}) {
  const d = a.doc;
  const fps = d.target.fps;
  const [req, setReq] = useOpenRequest(b.request);
  const changed = JSON.stringify(req) !== JSON.stringify(b.request);
  const takes = b.takes.filter((id) => a.takes[id]?.status === "done");
  useTakes(takes); // their starred, for Star in their menus (alpha.12 row 5)
  const running = Object.values(a.takes).filter((t) => t.block === b.id && t.status === "running");
  const [chosen, setPicked] = useState<string | undefined>(shown(b, a.takes)?.id);
  const [tab, setTab] = useState<Tab>("takes");
  // a take that arrives while the dialog is open shows too
  const picked = chosen ?? shown(b, a.takes)?.id;
  const stage = picked ? a.takes[picked] : undefined;
  const n = (id?: string) => (id ? b.takes.indexOf(id) + 1 : 0);
  const model = modelOf(kinds, req);
  // why Run is greyed, said as its title (docs/mock/ErrorStates.dc.html b2; BlockDialog frame 1): the studio down, no
  // model of the kind on any host, no runner for its env (the hosts now) or its Run on host offline
  const hosts = useHosts();
  const down = useHealth().down;
  const why = down
    ? null
    : !model
      ? a.offModel?.(req.model)
        ? { key: "Off", line: `${a.offModel(req.model)!.title} is off` } // plan 70
        : { key: "No model", line: "No model for this kind on any host. Download one in Models." }
      : runnerWhy(hosts, model.env, pinnedMachine(machines(hosts), req.host ?? ""));
  // API 1.116 (MagicReferences 2): the pack's limits said before Run; the first greys it
  const refLim = model?.refs && b.kind === "video" ? model.refs : undefined;
  const limit = refLim ? refLimit(d, a.takes, req.refs ?? [], refLim) : undefined;
  const form = FORM_KINDS.includes(b.kind);
  const ties = d.links
    .filter((l) => l.block === b.id || l.to.includes(b.id))
    .flatMap((l) =>
      (l.block === b.id ? l.to : [l.block]).flatMap((id) => {
        const other = d.blocks.find((x) => x.id === id);
        return other ? [{ l, other }] : [];
      }),
    );
  // MD9: a shot from a frame says so at the left's top, with Open
  const fromFrame = b.from_frame ? d.blocks.find((x) => x.id === b.from_frame) : undefined;
  const seconds = (changed ? undefined : estimate?.seconds) ?? undefined;
  const variant = useVariant(model, req).title;
  // the dialog has no Save (plan 53): its request is saved by Run and on leaving it (×, Esc, a press outside)
  const saved = useRef(JSON.stringify(b.request));
  const save = () => {
    const now = JSON.stringify(req);
    if (now === saved.current || now === JSON.stringify(b.request)) return;
    // the board as now: a block deleted while open (undo, the Assistant) is not written back
    const cur = live.current;
    if (!cur.doc.blocks.some((x) => x.id === b.id)) return;
    saved.current = now;
    cur.edit({ op: "block", id: b.id, set: { request: req } });
  };
  const leave = useRef(save);
  useEffect(() => {
    leave.current = save;
  });
  useEffect(() => () => leave.current(), []);
  const generate = () => {
    save();
    a.run([b.id]);
  };
  const off = isOff(d, b);
  const lane = d.lanes.find((l) => l.id === b.lane);
  const ownOff = blockOff(b) || !lane;
  const reason = a.runOff ?? limit ?? (down ? DOWN_KEY : why?.line);

  const layout = ({
    top,
    left,
    chips,
    stage: own,
    foot,
    run,
  }: RequestParts & Partial<CodeParts>) => {
    const all: Partial<Record<string, ReqChip>> = { ...chips, ...blockChips(a, b) };
    const code = isCodeBlock(b) && a.runs ? codeRunOf(a.runs, b.id)?.code : undefined;
    const tools = (
      <>
        <span className="mono text-[12px] whitespace-nowrap text-t2">
          {clock(b.at, fps)} – {clock(end(b), fps)}
        </span>
        <StatusChip
          d={d}
          b={b}
          takes={a.takes}
          step={a.step?.(b.id)}
          code={code}
          rerender={isCodeBlock(b) && a.rerender?.(b.id)}
          // at its stills the foot has Stop (frame 3)
          onStop={code?.step === "wait" ? undefined : a.stop && (() => a.stop!([b.id]))}
        />
        {/* API 1.115: an off block (or its lane) says so with Turn on */}
        {off && (
          <>
            <OffBadge />
            <button
              type="button"
              className="chip sm bevel"
              title={ownOff ? "Skipped in Play, Send and runs" : `${lane!.name} is off`}
              onClick={() => a.edit(ownOff ? offOps(d, [b.id]) : [laneOffOp(lane!)])}
            >
              {ownOff ? "Turn on" : "Turn on lane"}
            </button>
          </>
        )}
        {ties.length > 0 && (
          <ChipPop
            label="Tied"
            value={ties.length}
            below
            width={320}
            chip={{
              className: "tie2",
              body: (
                <>
                  <LinkGlyph />
                  Tied {ties.length}
                  <ChevronDown size={12} aria-hidden />
                </>
              ),
            }}
          >
            {ties.map(({ l, other }) => (
              <span key={other.id} className="flex items-center gap-2 text-[13px]">
                <span className={`kb k-${other.kind}`}>{KIND_NAME[other.kind]}</span>
                <span className="min-w-0 grow truncate">{other.name}</span>
                {l.block === b.id && (
                  <button
                    type="button"
                    className="chip sm bevel"
                    onClick={() => a.edit({ op: "unlink", block: b.id })}
                  >
                    Unlink
                  </button>
                )}
              </span>
            ))}
          </ChipPop>
        )}
        {top}
      </>
    );
    return (
      <Modal
        open
        onClose={onClose}
        title={`${isCodeBlock(b) ? "Code" : KIND_NAME[b.kind]} · ${b.name}`}
        heading={<KindTitle block={b} />}
        tools={tools}
        end={
          <button
            type="button"
            className="chip bevel h-8 w-8 justify-center rounded-field bg-s4 px-0"
            aria-label="More"
            onClick={(e) => {
              save();
              openMenu(e, blockMenu({ ...a, sel: [b.id] }, b));
            }}
          >
            <MoreHorizontal size={14} aria-hidden />
          </button>
        }
        width="bdlg w-[min(96vw,1328px)] md:h-[min(92vh,820px)] open:flex open:flex-col"
      >
        <div className="mg-add flex min-h-0 grow flex-col gap-3">
          <div className="grid min-h-0 grow gap-3.5 md:grid-cols-[minmax(0,37%)_minmax(0,1fr)]">
            <section className="pane" aria-label="Request">
              {fromFrame && (
                <div className="flex shrink-0 items-center gap-2.5 rounded-field bg-s2 p-1.5 pr-3">
                  <span
                    className="h-10 w-16 shrink-0 rounded-md bg-s3 bg-cover bg-center"
                    style={{
                      backgroundImage: (() => {
                        const p0 = fromFrame.request.panels?.[0];
                        return p0 ? panelTake(fromFrame, p0, a.takes)?.art : undefined;
                      })(),
                    }}
                    aria-hidden
                  />
                  <span className="flex min-w-0 grow flex-col">
                    <b className="truncate text-meta">From {fromFrame.name.split(" · ")[0]}</b>
                    <span className="text-micro text-t2">
                      {fromFrame.request.panels?.length ?? 0} panels
                    </span>
                  </span>
                  <button
                    type="button"
                    className="ghost h-8 text-a2"
                    onClick={() => {
                      save();
                      onClose();
                      a.open(fromFrame.id);
                    }}
                  >
                    Open
                  </button>
                </div>
              )}
              {left}
            </section>
            <section className="pane" aria-label="Takes">
              {own ?? (
                <Stage b={b} t={stage} n={n(picked)} cls="max-h-[min(430px,44vh)] shrink-0" />
              )}
              {stage && (
                <span className="tl">
                  Take {n(picked)}
                  {/* the model line (API 1.94): what made it, "LTX 2.5 · Distilled · seed 43" (MagicBoard 3) */}
                  {madeBy(kinds, runs, picked!) && ` · ${madeBy(kinds, runs, picked!)}`}
                  {stage.seed != null && stage.seed >= 0 ? ` · seed ${stage.seed}` : ""}
                  {takeSizeText(stage) && ` · ${takeSizeText(stage)}`}
                </span>
              )}
              <div className="flex shrink-0 items-center gap-1.5">
                <div className="seg" role="group" aria-label="Show">
                  {(
                    [
                      ["takes", "Takes"],
                      ["history", "History"],
                      ["notes", "Notes"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={tab === k}
                      onClick={() => setTab(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="grow" />
                {takes.length > 1 && a.compare && !b.request.turns && (
                  <button
                    type="button"
                    className="chip sm bevel"
                    onClick={() => {
                      save();
                      a.compare!(b.id);
                    }}
                  >
                    <Columns2 size={13} aria-hidden />
                    Compare
                  </button>
                )}
                {picked && !b.request.turns && (
                  <button
                    type="button"
                    className={`chip sm bevel ${b.pinned === picked ? "on" : ""}`}
                    aria-pressed={b.pinned === picked}
                    title={`Take ${n(picked)}`}
                    onClick={() =>
                      b.pinned !== picked &&
                      a.edit({ op: "block", id: b.id, set: { pinned: picked } })
                    }
                  >
                    <Pin size={13} aria-hidden />
                    {b.pinned === picked ? "Pinned" : "Pin"}
                  </button>
                )}
              </div>
              <div className="flex min-h-0 grow flex-col gap-1.5 overflow-y-auto">
                {tab === "takes" && (
                  <div className="grid grid-cols-5 gap-2" role="list" aria-label="Takes">
                    {/* a Code shot at its stills has no take running yet (frame 3) */}
                    {(code?.step === "wait" ? [] : running).map((t) => (
                      <div key={t.id} className="nr" role="listitem">
                        <span className="mst run">Running · {Math.round(t.progress ?? 0)}%</span>
                      </div>
                    ))}
                    {isCodeBlock(b) &&
                      !takes.length &&
                      (code?.step === "wait" || !running.length) && (
                        <span className="text-[12px] text-t2">No take yet.</span>
                      )}
                    {[...takes].reverse().map((id) => {
                      const t = a.takes[id];
                      const label = `Take ${n(id)}${t.seed != null && t.seed >= 0 ? ` · seed ${t.seed}` : ""}${t.variant ? ` · ${t.variant}` : ""}`;
                      const sound = soundLook(b, t);
                      return (
                        <button
                          key={id}
                          type="button"
                          role="listitem"
                          aria-label={label}
                          title={label}
                          className={`tk relative grid aspect-video place-items-center overflow-hidden rounded-field bg-s3 bg-contain bg-center bg-no-repeat bg-origin-content p-[2px] ${picked === id ? "shadow-[0_0_0_2px_var(--a1)]" : ""}`}
                          style={sound ? undefined : { backgroundImage: t.art }}
                          aria-current={picked === id}
                          onClick={() => setPicked(id)}
                          onContextMenu={(e) =>
                            openMenu(
                              e,
                              takeMenu(a, b, id, n(id), () => setPicked(id)),
                            )
                          }
                        >
                          {sound && <SoundMark look={sound} art={t.art} />}
                          <i className="absolute top-1 left-1 rounded bg-black/70 px-1.5 text-micro font-semibold text-white not-italic">
                            {n(id)}
                          </i>
                          {b.pinned === id && (
                            <i className="absolute top-1 right-1 rounded bg-a1 px-1.5 text-micro font-semibold text-on1 not-italic">
                              Pin
                            </i>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
                {tab === "history" && <RunHistory a={a} b={b} runs={runs} />}
                {tab === "notes" && (
                  <SavedTextArea
                    expand="Notes"
                    aria-label="Notes"
                    className={GROW}
                    wrapClassName="min-h-0 grow"
                    saved={b.note ?? ""}
                    onSave={(note) => a.edit({ op: "block", id: b.id, set: { note } })}
                  />
                )}
              </div>
            </section>
          </div>
          {foot ?? (
            <div className="bb">
              {/* the groups (MD9), a line between; a Code shot's options and Stills first (API 1.138) before Advanced */}
              {[
                ...GROUPS,
                Object.keys(all).filter((k) => !ORDER.includes(k) && k !== "stills"),
                ["stills", "advanced"],
              ]
                .map((g) => g.filter((k) => all[k]))
                .filter((g) => g.length)
                .map((g, i) => [
                  i > 0 && <span key={`vs${i}`} className="vs" aria-hidden />,
                  ...g.map((k) => {
                    const c = all[k]!;
                    if (c.own) return <span key={k}>{c.own}</span>;
                    if (c.toggle)
                      return (
                        <span key={k} className="cp tg">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={c.toggle.on}
                            aria-label={c.label}
                            className="dk-tog"
                            onClick={() => c.toggle!.set(!c.toggle!.on)}
                          />
                          <span className="cl">{c.label}</span>
                        </span>
                      );
                    const dflt =
                      (typeof c.value === "string" && DEFAULTS.test(c.value)) ||
                      (k === "size" && c.value === `${d.target.width} × ${d.target.height}`);
                    return (
                      <ChipPop
                        key={k}
                        label={c.label}
                        value={dflt ? "" : c.value}
                        off={c.off}
                        width={c.width}
                      >
                        {c.body}
                      </ChipPop>
                    );
                  }),
                ])}
              <span className="grow" />
              {form && run?.off && <span className="mfoot-st">{run.off}</span>}
              {form && run && (
                <button
                  type="button"
                  className="key flex h-11 shrink-0 flex-col items-center justify-center rounded-xl px-4 text-[13px] leading-4"
                  disabled={!!a.runOff || !!why || down || !!run.off}
                  title={run.off ?? reason}
                  onClick={generate}
                >
                  {run.label}
                  {(down || why || (run.line && !run.off)) && (
                    <small className="font-normal opacity-75">
                      {down ? DOWN_KEY : why ? why.key : run.line}
                    </small>
                  )}
                </button>
              )}
              {form && !run && (
                <>
                  <EstimateLine
                    est={changed ? undefined : estimate}
                    model={model}
                    block={{ ...b, request: req }}
                    doc={d}
                    variant={variant}
                    addon={refsAddon(model, req)}
                  />
                  <button
                    type="button"
                    className="key flex h-11 shrink-0 flex-col items-center justify-center rounded-xl px-4 text-[13px] leading-4"
                    disabled={!!a.runOff || !model || !!why || down || !!limit}
                    title={reason}
                    onClick={generate}
                  >
                    Run
                    {down || (why && model) ? (
                      <small className="font-normal opacity-75">{down ? DOWN_KEY : why!.key}</small>
                    ) : (
                      /* "≈ 1:50" from your own recent runs (MagicBoard frame 3) */
                      seconds != null && (
                        <small className="font-normal opacity-75">{estText(seconds, true)}</small>
                      )
                    )}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </Modal>
    );
  };

  if (!form)
    return layout({
      top: null,
      left: (
        <p className="m-0 text-[13px] text-t2">
          {kinds?.kinds.find((k) => k.kind === b.kind)?.off ?? ""}
        </p>
      ),
      chips: {},
    });
  // API 1.138 (plan 60): a Code shot's own parts (MagicCodeShots frames 2 and 3)
  if (isCodeBlock({ ...b, request: req }))
    return (
      <CodeRequest
        act={a}
        doc={d}
        block={b}
        kinds={kinds}
        request={req}
        onChange={setReq}
        runs={runs}
        estimate={estimate}
        changed={changed}
        runOn={!!a.gallery}
        onEditLook={
          a.look
            ? () => {
                onClose();
                a.look?.(undefined, b.id);
              }
            : undefined
        }
        slots={layout}
      />
    );
  return (
    <RequestForm
      doc={d}
      block={b}
      kinds={kinds}
      request={req}
      onChange={setReq}
      runOn={!!a.gallery} // in studio: hosts to run on
      takes={a.takes}
      onShowRef={(r) => {
        onClose();
        if ("asset" in r) a.openAsset?.(r.asset);
        else a.select([r.block]);
      }}
      turnStatuses={req.turns ? turnStatuses(d, { ...b, request: req }, a.takes) : undefined}
      lineRef={(i) => lineReferenceItem(a, b, i)}
      onEditLook={
        a.look
          ? () => {
              onClose();
              a.look?.(undefined, b.id);
            }
          : undefined
      }
      slots={layout}
    />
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
        className="flex items-center gap-2 rounded-field bg-s2 px-2.5 py-1.5 text-meta"
        role="group"
        aria-label={line.title}
        // ErrorStates c2: a failed run's plain words (the raw text in its menu's details)
        title={r.status === "failed" ? `${failWords(r.error)} ${r.error ?? ""}`.trim() : undefined}
        onContextMenu={(e) => openMenu(e, runMenu(a, b, r, i + 1))}
      >
        <b className="text-t1">{line.title}</b>
        <span className="mono ml-auto min-w-0 truncate text-micro text-t2">{line.sub}</span>
      </div>
    );
  };
  const newest = runs.map((r, i) => ({ r, i })).reverse();
  return (
    <div className="flex flex-col gap-1.5">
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
              className="ghost h-7 self-start px-2 text-meta"
              onClick={() => setAll(!all)}
            >
              {all ? "Show less" : `Show all ${runs.length}`}
            </button>
          )}
        </>
      ) : (
        <span className="text-[12px] text-t2">No runs yet</span>
      )}
    </div>
  );
}
