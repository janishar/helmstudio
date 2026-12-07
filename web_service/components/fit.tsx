"use client";
// A picture's fit and a take's time (alpha.8 rows 12 and 13, docs/mock/ClipFit.dc.html, API 1.113), shared by the
// Timeline and Magic: the fit tiles (the Canvas / Sequence settings dialog, the clip inspector, the block dialog), the
// Fit › and Speed / Time › menu rows, the Trim / Slow or fast to fill switch, the rate line and the marks on a clip or
// block. The picture itself is the browser's object-fit and playbackRate (lib/timeline-preview.ts).
import { Gauge, Power, Scan } from "lucide-react";
import type { Item } from "@/components/context-menu";
import { FIT_LABEL, type Fit } from "@/lib/timeline";

export { FIT_LABEL };

export const FITS: Fit[] = ["contain", "crop", "fit_width", "fit_height"];
const FIT_HINT: Partial<Record<Fit, string>> = { contain: "whole picture", crop: "center crop" };

const frame = (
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
);
const ART: Record<Fit | "default", React.ReactNode> = {
  default: (
    <>
      <rect
        x="6"
        y="6"
        width="36"
        height="24"
        rx="2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="3 2"
      />
      <path d="M17 18h14" stroke="currentColor" strokeWidth="1.2" />
    </>
  ),
  contain: (
    <>
      <rect x="12" y="6" width="24" height="24" fill="currentColor" opacity=".35" />
      {frame}
    </>
  ),
  crop: (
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
      {frame}
    </>
  ),
  fit_width: (
    <>
      <rect x="6" y="11" width="36" height="14" fill="currentColor" opacity=".35" />
      <path
        d="M9 18h30M9 18l3-2.5M9 18l3 2.5M39 18l-3-2.5M39 18l-3 2.5"
        stroke="currentColor"
        strokeWidth="1.2"
        fill="none"
        strokeLinecap="round"
      />
      {frame}
    </>
  ),
  fit_height: (
    <>
      <rect x="17" y="6" width="14" height="24" fill="currentColor" opacity=".35" />
      <path
        d="M24 9v18M24 9l-2.5 3M24 9l2.5 3M24 27l-2.5-3M24 27l2.5-3"
        stroke="currentColor"
        strokeWidth="1.2"
        fill="none"
        strokeLinecap="round"
      />
      {frame}
    </>
  ),
};

/** The fit tiles: an optional default first ("Sequence", "Board default": null), then the four fits. */
export function FitTiles({
  value,
  onChange,
  label,
  def,
  names = FIT_LABEL,
  disabled,
}: {
  value: Fit | null;
  onChange: (f: Fit | null) => void;
  /** the id of the label naming the group */
  label: string;
  /** the default tile's name; absent: no default tile */
  def?: string;
  names?: Record<Fit, string>;
  disabled?: boolean;
}) {
  const tiles: (Fit | null)[] = def ? [null, ...FITS] : FITS;
  return (
    <div
      className="fits"
      role="radiogroup"
      aria-labelledby={label}
      aria-disabled={disabled || undefined}
    >
      {tiles.map((f) => (
        <button
          key={f ?? "default"}
          type="button"
          className="fitb"
          role="radio"
          aria-checked={value === f}
          disabled={disabled}
          onClick={() => onChange(f)}
        >
          <svg aria-hidden width="48" height="36" viewBox="0 0 48 36">
            {ART[f ?? "default"]}
          </svg>
          {f ? names[f] : def}
        </button>
      ))}
    </div>
  );
}

/** The Fit › row: the default first, then the four (ClipFit frame 4). */
export function fitRow(
  cur: Fit | undefined,
  def: string,
  onSet: (f: Fit | null) => void,
  off?: string,
): Item {
  return {
    id: "fit",
    label: "Fit",
    icon: Scan,
    off,
    items: [
      { id: "fit.default", label: def, checked: !cur, onPick: () => cur && onSet(null) },
      ...FITS.map((f) => ({
        id: `fit.${f}`,
        label: FIT_LABEL[f],
        meta: FIT_HINT[f],
        checked: cur === f,
        onPick: () => cur !== f && onSet(f),
      })),
    ],
  };
}

/** The Speed › (Timeline) or Time › (Magic) row: Trim (/ hold), Slow or fast to fill with its rate, and the Timeline
 * audio clip's Fill to the next clip. */
export function speedRow(
  label: "Speed" | "Time",
  fill: boolean,
  rate: number | null,
  onSet: (fill: boolean) => void,
  off?: string,
  extra?: Item,
): Item {
  return {
    id: label.toLowerCase(),
    label,
    icon: Gauge,
    off,
    items: [
      {
        id: `${label.toLowerCase()}.trim`,
        label: label === "Time" ? "Trim / hold" : "Trim",
        checked: !fill,
        onPick: () => fill && onSet(false),
      },
      {
        id: `${label.toLowerCase()}.fill`,
        label: "Slow or fast to fill",
        meta: fill && rate ? rateText(rate) : undefined,
        checked: fill,
        onPick: () => !fill && onSet(true),
      },
      extra,
    ],
  };
}

/** "0.8×", "1.25×" */
export const rateText = (r: number) => `${+r.toFixed(2)}×`;

/** Trim / Slow or fast to fill (the inspector's and the block dialog's Time). */
export function TimeSeg({
  fill,
  onChange,
  trim = "Trim",
  disabled,
}: {
  fill: boolean;
  onChange: (fill: boolean) => void;
  trim?: string;
  disabled?: boolean;
}) {
  return (
    <div className="seg w-fit" role="group" aria-label="Time">
      <button
        type="button"
        aria-pressed={!fill}
        disabled={disabled}
        onClick={() => fill && onChange(false)}
      >
        {trim}
      </button>
      <button
        type="button"
        aria-pressed={fill}
        disabled={disabled}
        onClick={() => !fill && onChange(true)}
      >
        Slow or fast to fill
      </button>
    </div>
  );
}

/** "0.8× to fill 5 s · the take plays 4.0 s"; amber past 0.25-4 with `fix` (the Timeline's: "make it 1.0 s or
 * longer", Magic's: it plays at the bound). */
export function RateLine({
  rate,
  length,
  plays,
  fix,
}: {
  rate: number;
  length: number;
  plays: string;
  fix?: string;
}) {
  const out = rate > 4 || rate < 0.25;
  return (
    <p className={`rline${out ? " amber" : ""}`} role={out ? "alert" : undefined}>
      <Gauge size={13} aria-hidden />
      <span>
        <b className="mono">{rateText(rate)}</b>{" "}
        {out
          ? `is past ${rate > 4 ? "4" : "0.25"}×${fix ? `: ${fix}` : ""}`
          : `to fill ${+length.toFixed(1)} s · ${plays}`}
      </span>
    </p>
  );
}

/** API 1.115 (SoundAndDisable frames 3 and 5): the small power badge on a turned-off block or clip. */
export const OffBadge = () => (
  <span className="offb" title="Turned off">
    <Power size={10} aria-hidden />
    Off
  </span>
);

/** The marks at a clip's or block's bottom right: its own fit's name and its rate (hover says which). */
export function Marks({ fit, rate }: { fit?: Fit; rate?: number | null }) {
  if (!fit && !rate) return null;
  return (
    <span className="cmarks">
      {fit && (
        <span className="cmark" title={`Fit: ${FIT_LABEL[fit]} (its own)`}>
          <Scan size={10} aria-hidden />
          {FIT_LABEL[fit]}
        </span>
      )}
      {!!rate && (
        <span className="cmark" title={`Speed: ${rateText(rate)} to fill`}>
          <Gauge size={10} aria-hidden />
          {rateText(rate)}
        </span>
      )}
    </span>
  );
}
