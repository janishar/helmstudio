"use client";
// The Canvas dialog (Magic) and the Timeline's Sequence settings: one dialog (plan 62 P7, RedesignMagicDeep MD18 and
// RedesignTimelinePipelinesDeep TD4; API 1.112, 1.113): size chips by shape and Custom (steps of 8, a typed side
// snaps on leaving it), fps 24 25 30 60 with More (any typed; the Timeline's 23.976, 29.97, 59.94), the four Fit
// tiles (greyed "same shape" when only the fps changes); Magic's Draft line; the Timeline's "Re-render N at W×H…".
// Apply is one edit, the `canvas` op; studio's dry run says when the new size is big for a host.
import { useEffect, useRef, useState } from "react";
import { FIT_LABEL, FitTiles } from "@/components/fit";
import { Modal } from "@/components/kit";
import { Switch } from "@/components/hub";
import { Seg } from "@/components/gallery/revoice";
import { about, draftSize, upscaleSeconds } from "@/lib/upscale";
import {
  DRAFT_HEIGHTS,
  apply,
  sameShape,
  shown,
  snap8,
  type Doc,
  type Draft,
  type Fit,
  type Op,
  type Takes,
} from "@/lib/magic";

/** The size presets of New board, Canvas and Sequence settings (the web's, not the contract's). */
export const SIZES = [
  { label: "16:9 · 1280 × 720", w: 1280, h: 720 },
  { label: "16:9 · 1920 × 1080", w: 1920, h: 1080 },
  { label: "9:16 · 720 × 1280", w: 720, h: 1280 },
  { label: "9:16 · 1080 × 1920", w: 1080, h: 1920 },
  { label: "1:1 · 1024 × 1024", w: 1024, h: 1024 },
];
/** The dialog's size chips (TD4, MD18): one per shape, Custom besides. */
const CHIPS = [
  { r: "16:9", w: 1280, h: 720 },
  { r: "16:9", w: 1920, h: 1080 },
  { r: "9:16", w: 1080, h: 1920 },
  { r: "1:1", w: 1080, h: 1080 },
  { r: "4:3", w: 960, h: 720 },
];
const FPS = [24, 25, 30, 60];
/** The Timeline's rates under More, kept exact (any whole fps 1-120 typed besides). */
const NTSC = [23.976, 29.97, 59.94];
const field = "in h-[38px]";
/** The dialogs say Center crop for crop. */
const NAMES = { ...FIT_LABEL, crop: "Center crop" };

/** What a canvas dialog edits: a board's target or a sequence's. */
export type Canvas = { width: number; height: number; fps: number; fit?: Fit };
export type CanvasOp = {
  op: "canvas";
  width?: number;
  height?: number;
  fps?: number;
  fit?: Fit | null;
  /** API 1.124: Magic's Draft, then upscale (null turns it off) */
  draft?: Draft | null;
};

/** The canvas op for these choices against `t`: only what changed (null: nothing did). `def` is the fit an absent one
 * means (Magic crop, the Timeline contain); `nullDefault` sends the default as null (the Timeline's). */
export function canvasOp(
  t: Canvas,
  w: number,
  h: number,
  fps: number,
  fit: Fit,
  def: Fit = "crop",
  nullDefault = false,
): CanvasOp | null {
  const op: CanvasOp = { op: "canvas" };
  if (w !== t.width) op.width = w;
  if (h !== t.height) op.height = h;
  if (fps !== t.fps) op.fps = fps;
  // the fit counts when the shape changes, or alone
  const shape = !sameShape(t, { width: w, height: h });
  if (fit !== (t.fit ?? def) && (shape || Object.keys(op).length === 1))
    op.fit = nullDefault && fit === def ? null : fit;
  return Object.keys(op).length > 1 ? op : null;
}

type DialogProps = {
  open: boolean;
  /** "Canvas" (Magic), "Sequence settings" (the Timeline) */
  title: string;
  target: Canvas;
  /** the fit an absent one means */
  def: Fit;
  /** the Timeline's: the default goes as null; 23.976, 29.97 and 59.94 typed are kept */
  timeline?: boolean;
  onClose: () => void;
  /** applies the op (one edit); false when it was refused */
  onApply: (op: CanvasOp) => boolean;
  /** studio's dry run: its warnings (absent: none) */
  onTry?: (op: CanvasOp) => Promise<string[]>;
  /** why the op is refused ("" when it applies) */
  check: (op: CanvasOp) => string;
  /** what it changes beyond the op, in amber (the Timeline's dissolves) */
  warnings?: (op: CanvasOp) => string[];
  /** the note on what was made already, for the size and fps chosen */
  note: (w: number, h: number, fps: number) => string;
  /** API 1.124, Magic only: the board's Draft, then upscale (null: off); absent: no such section */
  draft?: Draft | null;
  /** its time line: the board's video model's GPU seconds per unit (a second at 1280 × 720), null unknown */
  rate?: number | null;
  /** the Timeline's (TD4): how many clips made at another size a re-render at W×H would redo, and opening it (the
   * dialog applies its edit first) */
  rerender?: { count: (w: number, h: number) => number; onPick: (w: number, h: number) => void };
};

/** Magic's Canvas dialog (MagicCanvas frame 1). */
export function MagicCanvasDialog({
  open,
  doc,
  takes,
  onClose,
  onApply,
  onTry,
  rate,
}: {
  open: boolean;
  doc: Doc;
  takes: Takes;
  onClose: () => void;
  onApply: (op: Op) => boolean;
  onTry?: (op: Op) => Promise<string[]>;
  rate?: number | null;
}) {
  const t = doc.target;
  return (
    <CanvasDialog
      open={open}
      title="Canvas"
      target={t}
      def="crop"
      draft={t.draft ?? null}
      rate={rate}
      onClose={onClose}
      onApply={(op) => onApply(op as Op)}
      onTry={onTry && ((op) => onTry(op as Op))}
      check={(op) => {
        const r = apply(doc, op as Op);
        return "error" in r ? r.error : "";
      }}
      note={(W, H, F) => {
        // what the change does to the takes already made: fitted (a new size) or retimed (an fps only)
        const resized = W !== t.width || H !== t.height;
        const made = doc.blocks.filter(
          (b) =>
            (b.kind === "video" || (resized && b.kind === "image")) &&
            shown(b, takes)?.status === "done",
        ).length;
        const n = `${made} shot${made > 1 ? "s" : ""}`;
        return made && resized
          ? `${n} fitted · not re-run`
          : made && F !== t.fps
            ? `${n} retimed · not re-run`
            : "";
      }}
    />
  );
}

/** Magic's Draft, then upscale on one line (MD18): the switch, the draft size (its short side 360, 480 or 576) and
 * the model; under it a 5 s shot's time without the draft and with it (when the board's model has a rate). */
function DraftPart({
  w,
  h,
  fps,
  value,
  onChange,
  rate,
}: {
  w: number;
  h: number;
  fps: number;
  value: Draft | null;
  onChange: (d: Draft | null) => void;
  rate: number | null;
}) {
  const on = value ?? { height: 480 as const, model: "3b" as const };
  const sized = (s: number) => draftSize({ width: w, height: h }, s);
  const d = sized(on.height);
  const full = rate === null ? null : (rate * 5 * w * h) / (1280 * 720);
  const with_ =
    rate === null
      ? null
      : (rate * 5 * d.width * d.height) / (1280 * 720) + upscaleSeconds(on.model, w, h, 5 * fps);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          on={!!value}
          label="Draft, then upscale"
          onClick={() => onChange(value ? null : on)}
        />
        <span className="text-[13px]">Draft</span>
        <span className="grow" />
        {value && (
          <>
            <Seg
              label="Draft"
              value={String(value.height)}
              onChange={(v) => onChange({ ...value, height: +v as Draft["height"] })}
              options={DRAFT_HEIGHTS.map((s) => {
                const z = sized(s);
                return [String(s), `${z.width}×${z.height}`];
              })}
            />
            <Seg
              label="Model"
              value={value.model}
              onChange={(m) => onChange({ ...value, model: m })}
              options={[
                ["3b", "3B"],
                ["7b", "7B"],
              ]}
            />
          </>
        )}
      </div>
      {value && full !== null && with_ !== null && (
        <span className="mono text-[12px] text-t2">
          5 s shot {about(full)} ({about(with_)} draft)
        </span>
      )}
    </div>
  );
}

/** "1280×720 · 24" (the dialog's title line) */
const dims = (t: Canvas) => `${t.width}×${t.height} · ${t.fps}`;

/** The Canvas dialog (Magic, MD18) and Sequence settings (the Timeline, TD4): one form on either document's target. */
export function CanvasDialog(p: DialogProps) {
  return (
    <Modal
      open={p.open}
      onClose={p.onClose}
      title={p.title}
      aside={
        <span className="mono">
          {dims(p.target)}
          {p.timeline && ` · ${FIT_LABEL[p.target.fit ?? p.def]}`}
        </span>
      }
      width="w-[min(92vw,520px)]"
    >
      {p.open && <CanvasForm {...p} />}
    </Modal>
  );
}

const Warn = ({ text }: { text: string }) => (
  <div className="cvwarn" role="status">
    <svg
      aria-hidden
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="var(--warn)"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4M12 17h.01" />
    </svg>
    <span>{text}</span>
  </div>
);

function CanvasForm({
  target: t,
  def,
  timeline,
  onClose,
  onApply,
  onTry,
  check,
  warnings,
  note: noteOf,
  draft,
  rate,
  rerender,
}: DialogProps) {
  const [dr, setDr] = useState<Draft | null>(draft ?? null);
  const [w, setW] = useState(String(t.width));
  const [h, setH] = useState(String(t.height));
  const [fps, setFps] = useState(String(t.fps));
  const [fit, setFit] = useState<Fit>(t.fit ?? def);
  const [hint, setHint] = useState("");
  const [big, setBig] = useState<string[]>([]);
  const preset = CHIPS.findIndex((s) => String(s.w) === w && String(s.h) === h);
  const [custom, setCustom] = useState(preset < 0);
  const [more, setMore] = useState(!FPS.includes(t.fps));
  const side = (v: string) => (/^\d+$/.test(v) && +v >= 1 && +v <= 8192 ? snap8(+v) : null);
  const W = side(w);
  const H = side(h);
  const F =
    /^\d+$/.test(fps) && +fps >= 1 && +fps <= 120
      ? +fps
      : timeline && NTSC.includes(+fps)
        ? +fps
        : null;
  const sized = W && H && F ? canvasOp(t, W, H, F, fit, def, timeline) : null;
  // API 1.124: the draft's change goes with it (alone too)
  const drafted = draft !== undefined && JSON.stringify(dr) !== JSON.stringify(draft);
  const op: CanvasOp | null =
    drafted && W && H && F ? { ...(sized ?? { op: "canvas" }), draft: dr } : sized;
  const refused = op ? check(op) : "";
  const amber = op && !refused && warnings ? warnings(op) : [];
  // greyed for a new fps on the same shape (nothing to fit); with nothing else changed the fit changes alone
  const same = !!W && !!H && sameShape(t, { width: W, height: H }) && F !== null && F !== t.fps;
  // a typed side snaps on leaving it
  const snapField = (v: string, set: (s: string) => void) => {
    const s = side(v);
    if (s === null || String(s) === v) return setHint("");
    set(String(s));
    setHint(`Steps of 8: ${v} became ${s}.`);
  };
  // studio's memory check, from a dry run of the size as it stands
  const key = op && !refused ? JSON.stringify(op) : "";
  const tryRef = useRef(onTry);
  useEffect(() => {
    tryRef.current = onTry;
  });
  useEffect(() => {
    let gone = false;
    const id = setTimeout(
      () =>
        (key && tryRef.current
          ? tryRef.current(JSON.parse(key) as CanvasOp)
          : Promise.resolve([])
        ).then(
          (ws) => !gone && setBig(ws.filter((x) => x.startsWith("Big for "))),
          () => !gone && setBig([]),
        ),
      300,
    );
    return () => {
      gone = true;
      clearTimeout(id);
    };
  }, [key]);
  const note = W && H && F ? noteOf(W, H, F) : "";
  const redo = rerender && W && H ? rerender.count(W, H) : 0;
  const ok = !!op && !refused;
  return (
    <form
      id="cv-form"
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok && onApply(op)) onClose();
      }}
    >
      <span className="label m-0" id="cv-size">
        Size
      </span>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby="cv-size">
        {CHIPS.map((s, i) => (
          <button
            key={`${s.w}x${s.h}`}
            type="button"
            className="chip h-chip-sm"
            aria-pressed={!custom && preset === i}
            onClick={() => {
              setCustom(false);
              setHint("");
              setW(String(s.w));
              setH(String(s.h));
            }}
          >
            {s.r}{" "}
            <span className="mono text-[12px] text-t2">
              {s.w}×{s.h}
            </span>
          </button>
        ))}
        <button
          type="button"
          className="chip h-chip-sm"
          aria-pressed={custom || preset < 0}
          onClick={() => setCustom(true)}
        >
          Custom
        </button>
      </div>
      {(custom || preset < 0) && (
        <div>
          <div className="flex items-center gap-2">
            <input
              aria-label="Width"
              className={`${field} mono w-[96px]`}
              inputMode="numeric"
              value={w}
              onChange={(e) => setW(e.target.value)}
              onBlur={() => snapField(w, setW)}
            />
            <span className="text-t2">×</span>
            <input
              aria-label="Height"
              className={`${field} mono w-[96px]`}
              inputMode="numeric"
              value={h}
              onChange={(e) => setH(e.target.value)}
              onBlur={() => snapField(h, setH)}
            />
          </div>
          {hint && <p className="m-0 mt-1 text-[11px] text-t2">{hint}</p>}
        </div>
      )}
      <span className="label m-0">Fps</span>
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg w-fit" role="group" aria-label="Fps">
          {FPS.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={fps === String(r)}
              onClick={() => setFps(String(r))}
            >
              {r}
            </button>
          ))}
          <button type="button" aria-expanded={more} onClick={() => setMore((x) => !x)}>
            More
          </button>
        </div>
        {more && (
          <>
            <input
              aria-label="Frame rate"
              className={`${field} mono w-[84px]`}
              inputMode="decimal"
              value={fps}
              onChange={(e) => setFps(e.target.value)}
            />
            {timeline && (
              <div className="seg w-fit" role="group" aria-label="NTSC">
                {NTSC.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={fps === String(r)}
                    onClick={() => setFps(String(r))}
                  >
                    {r}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <span className="label m-0" id="cv-fit">
        Fit {same && <span className="fitoff">same shape</span>}
      </span>
      <FitTiles
        value={fit}
        onChange={(f) => f && setFit(f)}
        label="cv-fit"
        names={timeline ? FIT_LABEL : NAMES}
        disabled={same}
      />
      {draft !== undefined && W && H && F && (
        <DraftPart w={W} h={H} fps={F} value={dr} onChange={setDr} rate={rate ?? null} />
      )}
      {[...amber, ...big].map((x) => (
        <Warn key={x} text={x} />
      ))}
      {refused && <p className="m-0 text-[12px] text-bad">{refused}</p>}
      {(note || redo > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {note && <span className="mono text-[12px] text-warn">{note}</span>}
          <span className="grow" />
          {redo > 0 && (
            <button
              type="button"
              className="chip h-chip-sm"
              onClick={() => {
                if (ok && !onApply(op)) return;
                rerender!.onPick(W!, H!);
              }}
            >
              Re-render {redo} at {W}×{H}…
            </button>
          )}
        </div>
      )}
      <div className="mfoot">
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="key h-key px-[18px] text-[13px]" disabled={!ok}>
          Apply
        </button>
      </div>
    </form>
  );
}
