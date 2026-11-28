"use client";
// The Canvas dialog (docs/mock/MagicCanvas.dc.html frame 1, plan 43, API 1.112): the header's size chip opens it. New
// board's size presets and Custom (steps of 8, a typed side snaps on leaving it), any fps with 24, 25 and 30 as quick
// picks, and the Fit for takes of another shape (greyed "same shape" when the shape stays). Apply is one board edit,
// the `canvas` op; studio's dry run says when the new size is big for a host.
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/kit";
import {
  apply,
  canvasText,
  sameShape,
  shown,
  snap8,
  type Doc,
  type Fit,
  type Op,
  type Takes,
} from "@/lib/magic";

/** The size presets of New board and Canvas (the web's, not the contract's). */
export const SIZES = [
  { label: "16:9 · 1280 × 720", w: 1280, h: 720 },
  { label: "16:9 · 1920 × 1080", w: 1920, h: 1080 },
  { label: "9:16 · 720 × 1280", w: 720, h: 1280 },
  { label: "9:16 · 1080 × 1920", w: 1080, h: 1920 },
  { label: "1:1 · 1024 × 1024", w: 1024, h: 1024 },
];
const QUICK = [24, 25, 30];
const field = "in h-[38px]";

const FITS: { fit: Fit; label: string; art: React.ReactNode }[] = [
  {
    fit: "crop",
    label: "Center crop",
    art: (
      <>
        <rect
          x="1"
          y="6"
          width="46"
          height="24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="2 2"
          opacity=".6"
        />
        <rect x="6" y="6" width="36" height="24" fill="currentColor" opacity=".35" />
      </>
    ),
  },
  {
    fit: "fit_width",
    label: "Fit width",
    art: (
      <>
        <rect x="6" y="11" width="36" height="14" fill="currentColor" opacity=".35" />
        <path
          d="M9 18h30M9 18l3-2.5M9 18l3 2.5M39 18l-3-2.5M39 18l-3 2.5"
          stroke="currentColor"
          strokeWidth="1.2"
          fill="none"
          strokeLinecap="round"
        />
      </>
    ),
  },
  {
    fit: "fit_height",
    label: "Fit height",
    art: (
      <>
        <rect x="17" y="6" width="14" height="24" fill="currentColor" opacity=".35" />
        <path
          d="M24 9v18M24 9l-2.5 3M24 9l2.5 3M24 27l-2.5-3M24 27l2.5-3"
          stroke="currentColor"
          strokeWidth="1.2"
          fill="none"
          strokeLinecap="round"
        />
      </>
    ),
  },
];

/** The canvas op for these choices against `doc`'s target: only what changed (null: nothing did). */
export function canvasOp(doc: Doc, w: number, h: number, fps: number, fit: Fit): Op | null {
  const t = doc.target;
  const op: Extract<Op, { op: "canvas" }> = { op: "canvas" };
  if (w !== t.width) op.width = w;
  if (h !== t.height) op.height = h;
  if (fps !== t.fps) op.fps = fps;
  // the fit counts only when the shape changes, or alone
  const shape = !sameShape(t, { width: w, height: h });
  if (fit !== (t.fit ?? "crop") && (shape || Object.keys(op).length === 1)) op.fit = fit;
  return Object.keys(op).length > 1 ? op : null;
}

export function CanvasDialog({
  open,
  doc,
  takes,
  onClose,
  onApply,
  onTry,
}: {
  open: boolean;
  doc: Doc;
  takes: Takes;
  onClose: () => void;
  /** applies the op (one board edit); false when it was refused */
  onApply: (op: Op) => boolean;
  /** studio's dry run: its warnings (absent: none) */
  onTry?: (op: Op) => Promise<string[]>;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Canvas"
      aside={<span className="mono text-[11px] text-t2">now {canvasText(doc.target)}</span>}
      width="w-[min(92vw,440px)]"
    >
      {open && (
        <CanvasForm doc={doc} takes={takes} onClose={onClose} onApply={onApply} onTry={onTry} />
      )}
    </Modal>
  );
}

function CanvasForm({
  doc,
  takes,
  onClose,
  onApply,
  onTry,
}: {
  doc: Doc;
  takes: Takes;
  onClose: () => void;
  onApply: (op: Op) => boolean;
  onTry?: (op: Op) => Promise<string[]>;
}) {
  const t = doc.target;
  const [w, setW] = useState(String(t.width));
  const [h, setH] = useState(String(t.height));
  const [fps, setFps] = useState(String(t.fps));
  const [fit, setFit] = useState<Fit>(t.fit ?? "crop");
  const [hint, setHint] = useState("");
  const [big, setBig] = useState<string[]>([]);
  const preset = SIZES.findIndex((s) => String(s.w) === w && String(s.h) === h);
  const side = (v: string) => (/^\d+$/.test(v) && +v >= 1 && +v <= 8192 ? snap8(+v) : null);
  const W = side(w);
  const H = side(h);
  const F = /^\d+$/.test(fps) && +fps >= 1 && +fps <= 120 ? +fps : null;
  const op = W && H && F ? canvasOp(doc, W, H, F, fit) : null;
  const tried = op ? apply(doc, op) : null;
  const refused = tried && "error" in tried ? tried.error : "";
  const same = !!W && !!H && sameShape(t, { width: W, height: H });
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
        (key && tryRef.current ? tryRef.current(JSON.parse(key) as Op) : Promise.resolve([])).then(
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
  // what the change does to the takes already made: fitted (a new size) or retimed (an fps only)
  const resized = !!W && !!H && (W !== t.width || H !== t.height);
  const made = doc.blocks.filter(
    (b) =>
      (b.kind === "video" || (resized && b.kind === "image")) && shown(b, takes)?.status === "done",
  ).length;
  const note =
    made && resized
      ? `${made} shot${made > 1 ? "s were" : " was"} made at ${t.width} × ${t.height}: they're fitted, not re-run.`
      : made && F && F !== t.fps
        ? `${made} shot${made > 1 ? "s were" : " was"} made at ${t.fps} fps: they're retimed, not re-run.`
        : "";
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (op && !refused && onApply(op)) onClose();
      }}
    >
      <div>
        <label htmlFor="cv-size" className="label">
          Size
        </label>
        <select
          id="cv-size"
          className={field}
          value={preset}
          onChange={(e) => {
            const s = SIZES[+e.target.value];
            setHint("");
            if (!s) return;
            setW(String(s.w));
            setH(String(s.h));
          }}
        >
          {SIZES.map((s, i) => (
            <option key={s.label} value={i}>
              {s.label}
            </option>
          ))}
          <option value={-1}>Custom</option>
        </select>
      </div>
      <div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="cv-w" className="label">
              Width
            </label>
            <input
              id="cv-w"
              className={field}
              inputMode="numeric"
              value={w}
              onChange={(e) => setW(e.target.value)}
              onBlur={() => snapField(w, setW)}
            />
          </div>
          <div>
            <label htmlFor="cv-h" className="label">
              Height
            </label>
            <input
              id="cv-h"
              className={field}
              inputMode="numeric"
              value={h}
              onChange={(e) => setH(e.target.value)}
              onBlur={() => snapField(h, setH)}
            />
          </div>
        </div>
        {hint && <p className="m-0 mt-1 text-[11px] text-t2">{hint}</p>}
      </div>
      <div>
        <label htmlFor="cv-fps" className="label">
          Frame rate
        </label>
        <div className="flex items-center gap-2">
          <input
            id="cv-fps"
            className={`${field} w-[110px]`}
            inputMode="numeric"
            value={fps}
            onChange={(e) => setFps(e.target.value)}
          />
          <div className="seg" role="group" aria-label="Quick picks">
            {QUICK.map((r) => (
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
          <span className="mono ml-auto text-[11px] text-t2">fps</span>
        </div>
      </div>
      <div>
        <span className="label" id="cv-fit">
          Fit {same && <span className="fitoff">same shape</span>}
        </span>
        <div
          className="fits"
          role="radiogroup"
          aria-labelledby="cv-fit"
          aria-disabled={same || undefined}
        >
          {FITS.map((f) => (
            <button
              key={f.fit}
              type="button"
              className="fit"
              role="radio"
              aria-checked={fit === f.fit}
              disabled={same}
              onClick={() => setFit(f.fit)}
            >
              <svg aria-hidden width="48" height="36" viewBox="0 0 48 36">
                {f.art}
                <rect
                  x="6"
                  y="6"
                  width="36"
                  height="24"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              </svg>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {big.map((x) => (
        <div key={x} className="warn" role="status">
          <svg
            aria-hidden
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#e8c468"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
          <span>{x}</span>
        </div>
      ))}
      {refused && <p className="m-0 text-[12px] text-bad">{refused}</p>}
      {note && (
        <p className="cvn">
          <svg
            aria-hidden
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect width="12" height="20" x="6" y="2" rx="2" />
            <rect width="20" height="12" x="2" y="6" rx="2" />
          </svg>
          <span>{note}</span>
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="h-10 rounded-[10px] bg-a1 px-[18px] text-[13px] font-semibold text-on1 disabled:opacity-50"
          disabled={!op || !!refused}
        >
          Apply
        </button>
      </div>
    </form>
  );
}
