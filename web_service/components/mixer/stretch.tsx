"use client";
// Stretch and pitch one clip (plan 85 §2, board docs/mock/MixerExtrasBoard.dc.html XR6-XR8): the popup (Length and
// Pitch knobs, Formants, Reset, Apply: one `clip` op), the running band on the lane ("Stretch 42%" and ×), the badge
// ("120% · +2 st", or "Stretch failed" with why on hover) and the Inspector's rows.
import { useState } from "react";
import { KnobCell, ResetBtn } from "@/components/mixer/strips";
import {
  clipLen,
  clockTenths,
  formantsDefault,
  ratioIn,
  semisIn,
  stretchOf,
  stretchOp,
  stretchText,
  type Clip,
  type Mix,
  type Op,
  type StretchState,
  type Track,
} from "@/lib/mixer";

/** The popup (XR6, `mx-pop`): head Stretch and the clip's name, ↺; Length (%) and Pitch (st) knobs; the length before
 * and after; Formants; Apply. */
export function StretchPopup({
  c,
  t,
  mix,
  name,
  onSet,
}: {
  c: Clip;
  t: Track | undefined;
  mix: Pick<Mix, "takes">;
  name: string;
  onSet: (ops: Op[]) => void;
}) {
  const fDefault = formantsDefault(t, mix.takes[c.take_id]);
  // the exact ratio (a ⌥ drag's is not a whole percent): kept and not sent unless Length is touched
  const exact = c.stretch?.ratio ?? 1;
  const [pctSet, setPct] = useState<number | null>(null);
  const shownPct = pctSet ?? Math.round(exact * 100);
  const [st, setSt] = useState(c.stretch?.semitones ?? 0);
  const [formants, setFormants] = useState(c.stretch?.formants ?? fDefault);
  const span = c.out - c.in;
  const atDefault = shownPct === 100 && st === 0 && formants === fDefault;
  const touched = pctSet !== null;
  const ratio = touched ? ratioIn(pctSet / 100) : exact;
  const semitones = semisIn(st);
  const none = ratio === 1 && semitones === 0;
  return (
    <>
      <div className="hd">
        <b>Stretch</b>
        <span className="zdim">{name}</span>
        <span className="grow" />
        <ResetBtn
          name="Stretch"
          ops={atDefault ? null : []}
          onSet={() => (setPct(100), setSt(0), setFormants(fDefault))}
        />
      </div>
      <div className="mx-kr">
        <KnobCell
          label="Length"
          text={`${shownPct}%`}
          value={shownPct}
          min={50}
          max={200}
          reset={100}
          onDrag={setPct}
          onSet={setPct}
        />
        <KnobCell
          label="Pitch"
          text={`${st > 0 ? "+" : st < 0 ? "−" : ""}${Math.abs(st).toFixed(1)} st`}
          value={st}
          min={-12}
          max={12}
          step={0.1}
          reset={0}
          onDrag={(v) => setSt(Math.round(v * 10) / 10)}
          onSet={(v) => setSt(Math.round(v * 10) / 10)}
        />
      </div>
      <div className="zrw">
        <span>Length</span>
        <span className="grow" />
        <span className="mono mx-iv">
          {clockTenths(clipLen({ ...c, stretch: undefined }))} → {clockTenths(span * ratio)}
        </span>
      </div>
      <div className="zrw">
        <span>Formants</span>
        <span className="grow" />
        <button
          type="button"
          role="switch"
          aria-checked={formants}
          aria-label="Formants"
          className={`mx-tgl sm${formants ? "" : " off"}`}
          onClick={() => setFormants(!formants)}
        />
      </div>
      <div className="row g8">
        <span className="grow" />
        <button
          type="button"
          className="key"
          onClick={() =>
            onSet([
              stretchOp(c.id, none ? null : { ...(touched && { ratio }), semitones, formants }),
            ])
          }
        >
          Apply
        </button>
      </div>
    </>
  );
}

/** A stretch on the lane (XR7): running, a hatched band over the clip at its new length, "Stretch 42%" and × (Stop);
 * failed, nothing here (the clip's badge says it). */
export function StretchMark({
  c,
  s,
  pps,
  stop,
}: {
  c: Clip;
  s: StretchState;
  pps: number;
  stop: () => void;
}) {
  if (s.state !== "running") return null;
  return (
    <span
      className="rg-run"
      role="status"
      style={{ left: c.at * pps, width: Math.max(24, clipLen(c) * pps) }}
    >
      <b>Stretch {Math.round(s.progress * 100)}%</b>
      <span className="grow" />
      <button type="button" className="rg-x" aria-label="Stop" onClick={stop}>
        ×
      </button>
      <span className="bar" style={{ width: `${s.progress * 100}%` }} />
    </span>
  );
}

/** The clip's badge (XR8): done "120% · +2 st", failed "Stretch failed" (why on hover); none while it runs (the band)
 * or for a clip not stretched. `left`: beside a versions badge. */
export function StretchBadge({
  c,
  mix,
  left,
}: {
  c: Clip;
  mix: Pick<Mix, "stretches">;
  left?: boolean;
}) {
  if (!c.stretch) return null;
  const s = stretchOf(mix, c);
  if (s?.state === "running") return null;
  const bad = s?.state === "failed";
  return (
    <span
      className={`rg-vb st${bad ? " bad" : ""}`}
      style={left ? { left: 6, right: "auto" } : undefined}
      title={bad ? s?.error : undefined}
    >
      {bad ? "Stretch failed" : stretchText(c.stretch)}
    </span>
  );
}

/** The Inspector's Clip tab (XR7, XR8): running, heading Stretching, the dot, its key and %, Stop; else rows Stretch
 * "120% · +2.0 st" (Off) and Formants. */
export function StretchRows({
  c,
  mix,
  open,
  stop,
}: {
  c: Clip;
  mix: Pick<Mix, "stretches">;
  open: () => void;
  stop: () => void;
}) {
  const s = stretchOf(mix, c);
  if (c.stretch && s?.state === "running")
    return (
      <div className="col g8">
        <h3 className="mx-ih">Stretching</h3>
        <div className="zrw on">
          <span className="rg-dot run" />
          <span>{stretchText(c.stretch)}</span>
          <span className="grow" />
          <span className="mono">{Math.round(s.progress * 100)}%</span>
        </div>
        <button type="button" className="chip justify-center" onClick={stop}>
          Stop
        </button>
      </div>
    );
  return (
    <>
      <button type="button" className="zrw" onClick={open}>
        <span>Stretch</span>
        <span className="grow" />
        <span className="mono mx-iv">{c.stretch ? stretchText(c.stretch, true) : "Off"}</span>
      </button>
      {c.stretch && (
        <div className="zrw">
          <span>Formants</span>
          <span className="grow" />
          <span className="mono mx-iv">{c.stretch.formants ? "On" : "Off"}</span>
        </div>
      )}
    </>
  );
}
