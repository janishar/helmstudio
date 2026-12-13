"use client";
// Plan 81 (docs/mock/AceMusic.dc.html AM1f): ACE Music Retake. Keep up to (Time | Bars) as a chip with its popup, and
// the take's waveform on the stage with the cut to drag: Kept before it, New after it.
import { useEffect, useState } from "react";
import { api, ok, type S } from "@/lib/api";
import { clock, safeUrl } from "@/lib/format";
import { barEnd } from "@/lib/score";
import type { Raw } from "@/lib/workflow";
import { Range } from "@/components/range";
import { Bars } from "@/components/create/audio";
import { ChipPop } from "@/components/create/form";

type Take = S<"Take">;
const KEEP = "retake.keep_s";
const BARS = "retake.keep_bars";

/** The cut as the chip reads it: "Bar 36 · 1:04" by bars (its time from the score, when read), else "1:04". */
const keepText = (raws: Record<string, Raw>, abc?: string | null) => {
  const bars = Number(raws[BARS] ?? 0);
  const at = bars > 0 && abc ? barEnd(abc, bars) : null;
  return bars > 0
    ? [`Bar ${bars}`, at != null && clock(at)].filter(Boolean).join(" · ")
    : clock(Number(raws[KEEP] ?? 0));
};

/** Keep up to: Time (0 to the take's length) or Bars (the score's opening bars; greyed "No score" without one). */
export function KeepChip({
  take,
  raws,
  onChange,
}: {
  take?: Take | null;
  raws: Record<string, Raw>;
  onChange: (key: string, raw: Raw) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const bars = Number(raws[BARS] ?? 0);
  const d = take?.audio?.duration_s ?? 600;
  // the score's ABC, once Bars is on: the bar's time beside it (AM1f "Bar 36 · 1:04")
  const [abc, setAbc] = useState<string | null>(null);
  const scored = !!take?.score && bars > 0 ? take.id : "";
  useEffect(() => {
    if (!scored) return;
    let alive = true;
    ok(api.GET("/v1/studio/takes/{take_id}/score", { params: { path: { take_id: scored } } }))
      .then((s) => alive && setAbc(s.abc))
      .catch(() => {});
    return () => void (alive = false);
  }, [scored]);
  return (
    <ChipPop
      id="keep-up-to"
      label="Keep up to"
      text={`Keep up to ${keepText(raws, scored ? abc : null)}`}
      open={open === "keep-up-to"}
      setOpen={setOpen}
      width="w-72"
    >
      <div className="seg self-start" role="group" aria-label="Keep by">
        <button type="button" aria-pressed={bars === 0} onClick={() => onChange(BARS, "0")}>
          Time
        </button>
        <button
          type="button"
          aria-pressed={bars > 0}
          aria-disabled={!take?.score || undefined}
          title={take?.score ? undefined : "No score"}
          onClick={() => take?.score && bars === 0 && onChange(BARS, "1")}
        >
          Bars
        </button>
      </div>
      {bars > 0 ? (
        <label className="flex items-center justify-between gap-2 text-[13px]">
          Bar
          <input
            aria-label="Bars"
            inputMode="numeric"
            value={String(bars)}
            onChange={(e) =>
              onChange(BARS, String(Math.min(400, Number(e.target.value.replace(/\D/g, "")) || 1)))
            }
            className="in mono w-20 text-right"
          />
        </label>
      ) : (
        <label className="flex flex-col gap-1.5 text-[13px]">
          <span className="flex justify-between">
            Time
            <span className="mono text-[12px] text-t2">{keepText(raws)}</span>
          </span>
          <Range
            min={0}
            max={d}
            step={0.04}
            value={Number(raws[KEEP] ?? 0)}
            onChange={(e) => onChange(KEEP, e.target.value)}
            className="w-full accent-a2"
          />
        </label>
      )}
    </ChipPop>
  );
}

/** The stage: the take's waveform, Kept up to the cut (drag it), New after; Cancel and Retake with its estimate or why
 * it is greyed. */
export function RetakeStage({
  take,
  raws,
  onChange,
  onCancel,
  onRun,
  estimate,
  why,
  busy,
}: {
  take: Take;
  raws: Record<string, Raw>;
  onChange: (key: string, raw: Raw) => void;
  onCancel: () => void;
  onRun: () => void;
  estimate?: string | null;
  why?: string;
  busy?: boolean;
}) {
  const d = take.audio?.duration_s ?? 0;
  const bars = Number(raws[BARS] ?? 0);
  const keep = Math.min(d, Number(raws[KEEP] ?? 0));
  const seed = take.made_with?.seed;
  return (
    <div className="panel relative flex min-h-min grow flex-col items-center justify-center gap-3 bg-inset px-6 pt-[68px] pb-6">
      <span className="mono absolute top-4 left-4 rounded-lg bg-s2/90 px-2.5 py-1.5 text-[12px]">
        {["Retake", seed != null ? `seed ${seed}` : take.title, clock(d)].join(" · ")}
      </span>
      <div className="flex w-full max-w-[860px] flex-col gap-2">
        <div className="flex justify-between text-[12px] text-t2">
          <span>Kept</span>
          <span>New</span>
        </div>
        <div className="relative">
          <Bars
            url={safeUrl(take.url)}
            n={100}
            className="h-[168px]"
            lit={bars > 0 || !d ? undefined : [0, keep / d]}
          />
          {bars === 0 && d > 0 && (
            <Range
              aria-label="Keep up to"
              aria-valuetext={clock(keep)}
              min={0}
              max={d}
              step={0.04}
              value={keep}
              onChange={(e) => onChange(KEEP, e.target.value)}
              className="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
            />
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2.5">
          <span className="mono text-[13px] text-t1">
            {bars > 0 ? `Kept: the score's bars 1–${bars}` : `${clock(keep)} / ${clock(d)}`}
          </span>
          <span className="grow" />
          {why && <span className="gen-why">{why}</span>}
          <button type="button" className="chip bevel rounded-field" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !!why}
            onClick={onRun}
            className="key flex h-9 items-center gap-1.5 bg-a2 px-4 text-[13px] text-[var(--on2)]"
          >
            Retake
            {estimate && <span className="mono text-[11px] font-medium">{estimate}</span>}
          </button>
        </div>
      </div>
    </div>
  );
}
