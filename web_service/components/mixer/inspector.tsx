"use client";
// The Inspector's Track rows (board docs/mock/MixerBoard.dc.html MX1, MX7; design system MixerInspector): Level
// (Volume, Pan: a knob in the row), Effects (EQ, Comp, Reverb, Delay, Limiter: the value and an on/off switch; the
// row opens the effect's popup), Automation. Each row leads with its icon in the effect's colour.
import {
  Activity,
  ArrowUpToLine,
  Gauge,
  MoveHorizontal,
  Repeat,
  SlidersHorizontal,
  Volume2,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { Knob, type StripAct } from "@/components/mixer/strips";
import {
  LANES,
  chipValue,
  dbText,
  eqText,
  panText,
  type Effect,
  type Lane,
  type Op,
  type Track,
} from "@/lib/mixer";

/** Each row's icon and colour (fixed, like the stem colours: they read on every theme). */
export const ROW_LOOK: Record<"volume" | "pan" | Effect | "automation", [LucideIcon, string]> = {
  volume: [Volume2, "#6d8bff"],
  pan: [MoveHorizontal, "#2bb3a6"],
  eq: [SlidersHorizontal, "#e0a030"],
  compressor: [Gauge, "#e0663a"],
  reverb: [Waves, "#8a6cf0"],
  delay: [Repeat, "#2f9fe0"],
  limiter: [ArrowUpToLine, "#e0457a"],
  automation: [Activity, "#3fbf7f"],
};

const FX: [Effect, string][] = [
  ["eq", "EQ"],
  ["compressor", "Comp"],
  ["reverb", "Reverb"],
  ["delay", "Delay"],
  ["limiter", "Limiter"],
];

/** An effect's short value while on: "+2 high", "3:1", "−18", "1/8 · 35%", "−1 dB". */
export function fxValue(t: Track, fx: Effect): string {
  const v = t[fx];
  if (!v?.on) return "";
  if (fx === "eq") return eqText(t);
  if (fx === "delay" && t.delay) return `${chipValue(t, fx)} · ${Math.round(t.delay.feedback)}%`;
  if (fx === "limiter") return `${chipValue(t, fx)} dB`;
  return chipValue(t, fx);
}

const Ic = ({ k }: { k: keyof typeof ROW_LOOK }) => {
  const [I, c] = ROW_LOOK[k];
  return (
    <span className="mx-ic" style={{ "--fx": c } as React.CSSProperties}>
      <I size={15} aria-hidden />
    </span>
  );
};

export function TrackRows({
  t,
  lane,
  openLane,
  openPopup,
  onDrag,
  onSet,
}: {
  t: Track;
  lane: { track: string; lane: Lane } | null;
  openLane: (track: string, lane: Lane | null) => void;
  openPopup: StripAct["openPopup"];
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
}) {
  const track = (set: Partial<Track>): Op[] => [{ op: "track", id: t.id, set }];
  const lanes = Object.keys(t.automation ?? {}) as Lane[];
  const laneOpen = lane?.track === t.id;
  return (
    <div className="col g8">
      <h3 className="mx-ih">Level</h3>
      <div className="zrw">
        <Ic k="volume" />
        <span>Volume</span>
        <span className="grow" />
        <Knob
          value={t.gain_db}
          min={-60}
          max={12}
          step={0.5}
          size={28}
          reset={0}
          label={`${t.name} volume`}
          onDrag={(v) => onDrag(track({ gain_db: v }))}
          onSet={(v) => onSet(track({ gain_db: v }))}
        />
        <span className="mono mx-iv">{dbText(t.gain_db)} dB</span>
      </div>
      <div className="zrw">
        <Ic k="pan" />
        <span>Pan</span>
        <span className="grow" />
        <Knob
          value={t.pan}
          min={-100}
          max={100}
          bipolar
          size={28}
          reset={0}
          label={`${t.name} pan`}
          onDrag={(v) => onDrag(track({ pan: v }))}
          onSet={(v) => onSet(track({ pan: v }))}
        />
        <span className="mono mx-iv">{panText(t.pan)}</span>
      </div>
      <h3 className="mx-ih">Effects</h3>
      {FX.map(([fx, name]) => {
        const on = !!t[fx]?.on;
        return (
          <div key={fx} className={`zrw mx-ir${on ? " on" : ""}`}>
            <button
              type="button"
              className="mx-io"
              onClick={(e) =>
                openPopup({ track: t.id, fx }, e.currentTarget.parentElement!.getBoundingClientRect())
              }
            >
              <Ic k={fx} />
              <span>{name}</span>
              <span className="grow" />
              <span className="mono">{fxValue(t, fx)}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={`${name} on`}
              className={`mx-tgl sm${on ? "" : " off"}`}
              onClick={() => onSet([{ op: fx, track: t.id, set: { on: !on } } as Op])}
            />
          </div>
        );
      })}
      <h3 className="mx-ih">Automation</h3>
      <button
        type="button"
        className={`zrw${laneOpen ? " on" : ""}`}
        aria-expanded={laneOpen}
        onClick={() => openLane(t.id, laneOpen ? null : (lanes[0] ?? "volume"))}
      >
        <Ic k="automation" />
        <span>Lanes</span>
        <span className="grow" />
        <span className="mono">
          {lanes.length ? lanes.map((l) => LANES.find((x) => x[0] === l)![1]).join(" · ") : "Off"}
        </span>
      </button>
    </div>
  );
}
