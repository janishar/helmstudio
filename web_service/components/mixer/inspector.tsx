"use client";
// The Inspector's rows (board docs/mock/MixerBoard.dc.html MX1, MX7, MixerBusesBoard BU2, BU7; design system
// MixerInspector): a track's or group's Level (Volume, Pan: a knob in the row; Output: a chip with the shared menu),
// Effects (EQ, Comp, Delay, Limiter: the value and an on/off switch; the row opens the effect's popup), Sends (a row
// per FX bus: Pre | Post, knob, dB); a group's Tracks and Ungroup; an FX bus's Effect, Return and Sources. Each row
// leads with its icon in its colour.
import {
  ArrowUpToLine,
  AudioWaveform,
  Gauge,
  MoveHorizontal,
  Repeat,
  Route,
  SlidersHorizontal,
  Volume2,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { openMenu, type Item, type MenuItem } from "@/components/context-menu";
import { Knob, type StripAct } from "@/components/mixer/strips";
import {
  FX_NAMES,
  NEW_EFFECT,
  NEW_SEND,
  NOTES,
  busColours,
  chipValue,
  dbText,
  eqText,
  panText,
  stemVars,
  colourOf,
  type Bus,
  type Effect,
  type FxEffect,
  type FxType,
  type MixDoc,
  type Op,
  type Strip,
} from "@/lib/mixer";

/** Each row's icon and colour (fixed, like the stem colours: they read on every theme). */
export const ROW_LOOK: Record<"volume" | "pan" | "output" | Effect | FxType, [LucideIcon, string]> =
  {
    volume: [Volume2, "#6d8bff"],
    pan: [MoveHorizontal, "#2bb3a6"],
    output: [Route, "#c9a227"],
    eq: [SlidersHorizontal, "#e0a030"],
    compressor: [Gauge, "#e0663a"],
    delay: [Repeat, "#2f9fe0"],
    limiter: [ArrowUpToLine, "#e0457a"],
    reverb: [Waves, "#8a6cf0"],
    chorus: [AudioWaveform, "#d946ef"],
  };

const FX: [Effect, string][] = [
  ["eq", "EQ"],
  ["compressor", "Comp"],
  ["delay", "Delay"],
  ["limiter", "Limiter"],
];

/** An effect's short value while on: "6 bands", "3:1", "1/8", "−1 dB". */
export function fxValue(t: Partial<Pick<Strip, Effect>>, fx: Effect): string {
  const v = t[fx];
  if (!v?.on) return "";
  if (fx === "eq") return eqText(t.eq);
  if (fx === "limiter") return `${chipValue(t as Strip, fx)} dB`;
  return chipValue(t as Strip, fx);
}

const Ic = ({ k, colour }: { k: keyof typeof ROW_LOOK; colour?: string }) => {
  const [I, c] = ROW_LOOK[k];
  return (
    <span className="mx-ic" style={{ "--fx": colour ?? c } as React.CSSProperties}>
      <I size={15} aria-hidden />
    </span>
  );
};

/** The submenu `id` of a menu (a strip's Output ›). */
const sub = (items: Item[], id: string) =>
  ((items.find((i) => i && i !== "-" && i.id === id) as MenuItem | undefined)?.items ??
    []) as Item[];

type Rows = {
  doc: MixDoc;
  openPopup: StripAct["openPopup"];
  onDrag: (ops: Op[]) => void;
  onSet: (ops: Op[]) => void;
  menu: (on: string) => Item[];
};

/** A knob row: icon, label, knob ("<strip> <label>" to a screen reader), value. */
function KnobRow({
  k,
  colour,
  of,
  label,
  text,
  ...knob
}: {
  k: keyof typeof ROW_LOOK;
  colour?: string;
  of: string;
  label: string;
  text: string;
} & Omit<React.ComponentProps<typeof Knob>, "label" | "size">) {
  return (
    <div className="zrw">
      <Ic k={k} colour={colour} />
      <span>{label}</span>
      <span className="grow" />
      <Knob {...knob} size={28} label={`${of} ${label.toLowerCase()}`} />
      <span className="mono mx-iv">{text}</span>
    </div>
  );
}

/** Effects: a row per insert (the popup), its value and switch. `owner` the strip's id. */
function EffectRows({
  s,
  owner,
  list,
  r,
}: {
  s: Partial<Pick<Strip, Effect>>;
  owner: string;
  list: [Effect, string][];
  r: Rows;
}) {
  return (
    <>
      {list.map(([fx, name]) => {
        const on = !!s[fx]?.on;
        return (
          <div key={fx} className={`zrw mx-ir${on ? " on" : ""}`}>
            <button
              type="button"
              className="mx-io"
              onClick={(e) =>
                r.openPopup(
                  { track: owner, fx },
                  e.currentTarget.parentElement!.getBoundingClientRect(),
                )
              }
            >
              <Ic k={fx} />
              <span>{name}</span>
              <span className="grow" />
              <span className="mono">{fxValue(s, fx)}</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={`${name} on`}
              className={`mx-tgl sm${on ? "" : " off"}`}
              onClick={() => r.onSet([{ op: fx, track: owner, set: { on: !on } } as Op])}
            />
          </div>
        );
      })}
    </>
  );
}

/** A track's or group's rows (BU2): Level with Output, Effects, Sends; a group's Tracks and Ungroup. */
export function StripRows({ s, r }: { s: Strip; r: Rows }) {
  const group = "kind" in s;
  const op = (set: object): Op[] =>
    group ? [{ op: "bus", id: s.id, set }] : [{ op: "track", id: s.id, set } as Op];
  const out = s.out ? r.doc.buses.find((b) => b.id === s.out) : undefined;
  const fxBuses = r.doc.buses.filter((b) => b.kind === "fx");
  const pan = s.pan ?? 0;
  const tracks = r.doc.tracks.filter((t) => t.out === s.id);
  const others = r.doc.tracks.filter((t) => t.out !== s.id);
  return (
    <div className="col g8">
      <h3 className="mx-ih">Level</h3>
      <KnobRow
        k="volume"
        of={s.name}
        label="Volume"
        text={`${dbText(s.gain_db)} dB`}
        value={s.gain_db}
        min={-60}
        max={12}
        step={0.5}
        reset={0}
        onDrag={(v) => r.onDrag(op({ gain_db: v }))}
        onSet={(v) => r.onSet(op({ gain_db: v }))}
      />
      <KnobRow
        k="pan"
        of={s.name}
        label="Pan"
        text={panText(pan)}
        value={pan}
        min={-100}
        max={100}
        bipolar
        reset={0}
        onDrag={(v) => r.onDrag(op({ pan: v }))}
        onSet={(v) => r.onSet(op({ pan: v }))}
      />
      <div className="zrw">
        <Ic k="output" />
        <span>Output</span>
        <span className="grow" />
        <button
          type="button"
          className="c sm"
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(e, {
              title: "Output",
              items: sub(r.menu(s.id), group ? "bus.output" : "strip.output"),
            })
          }
        >
          {out?.name ?? "Master"} ▾
        </button>
      </div>
      <h3 className="mx-ih">Effects</h3>
      <EffectRows s={s} owner={s.id} list={FX} r={r} />
      {fxBuses.length > 0 && <h3 className="mx-ih">Sends</h3>}
      {fxBuses.map((b) => {
        const x = s.sends?.[b.id];
        const send = (set: object | null): Op[] => [{ op: "send", from: s.id, bus: b.id, set }];
        return (
          <div
            key={b.id}
            className="zrw"
            onContextMenu={(e) =>
              openMenu(e, { title: `${s.name} → ${b.name}`, items: r.menu(`send:${s.id}:${b.id}`) })
            }
          >
            <Ic k={b.effect?.type ?? "reverb"} colour={busColours(r.doc, b)[0]} />
            <span>{b.name}</span>
            <span className="grow" />
            <span className="bu-pp" role="radiogroup" aria-label={`${b.name} tap`}>
              {(["Pre", "Post"] as const).map((t) => {
                const on = !!x && x.pre === (t === "Pre");
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={on ? "on" : ""}
                    onClick={() =>
                      r.onSet(send(x ? { pre: t === "Pre" } : { ...NEW_SEND, pre: t === "Pre" }))
                    }
                  >
                    {t}
                  </button>
                );
              })}
            </span>
            <Knob
              value={x?.on ? x.send_db : -60}
              min={-60}
              max={0}
              step={0.5}
              size={28}
              reset={-18}
              label={`${b.name} send`}
              onDrag={(v) => r.onDrag(send({ send_db: v, on: true }))}
              onSet={(v) => r.onSet(send({ send_db: v, on: true }))}
            />
            <span className="mono mx-iv">{x?.on ? `${dbText(x.send_db)} dB` : dbText(-60)}</span>
          </div>
        );
      })}
      {group && (
        <>
          <h3 className="mx-ih">Tracks</h3>
          <div className="row g8 bu-mem">
            {tracks.map((t) => (
              <button
                key={t.id}
                type="button"
                className="c sm"
                title="Remove"
                onClick={() => r.onSet([{ op: "route", tracks: [t.id], to: s.out ?? null }])}
              >
                {t.name}
              </button>
            ))}
            <button
              type="button"
              className="c sm mut"
              aria-label="Add a track"
              disabled={!others.length}
              onClick={(e) =>
                openMenu(e, {
                  title: "Add",
                  items: others.map((t) => ({
                    id: `group.add.${t.id}`,
                    label: t.name,
                    onPick: () => r.onSet([{ op: "route", tracks: [t.id], to: s.id }]),
                  })),
                })
              }
            >
              +
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** A group's foot: Ungroup (its tracks to its Output). */
export const UngroupBtn = ({ b, r }: { b: Bus; r: Rows }) => (
  <button
    type="button"
    className="chip justify-center"
    onClick={() => r.onSet([{ op: "bus_delete", id: b.id }])}
  >
    Ungroup
  </button>
);

/** An FX bus's rows (BU2): Effect (Reverb | Delay | Chorus and its own), Return (Volume, EQ), Sources. */
export function FxRows({ b, r }: { b: Bus; r: Rows }) {
  const e: FxEffect = b.effect ?? NEW_EFFECT.reverb;
  const colour = busColours(r.doc, b)[0];
  const set = (x: Partial<FxEffect>): Op[] => [{ op: "bus", id: b.id, set: { effect: x } }];
  const knob = (field: keyof FxEffect, v: number) => ({
    value: v,
    onDrag: (n: number) => r.onDrag(set({ [field]: n })),
    onSet: (n: number) => r.onSet(set({ [field]: n })),
  });
  const sources = [...r.doc.tracks, ...r.doc.buses].filter((s) => s.sends?.[b.id]?.on);
  const bpm = r.doc.bpm ?? 120;
  return (
    <div className="col g8">
      <h3 className="mx-ih">Effect</h3>
      <div className="seg bu-seg" role="tablist">
        {(Object.keys(FX_NAMES) as FxType[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={e.type === t}
            onClick={() => e.type !== t && r.onSet(set({ type: t }))}
          >
            {FX_NAMES[t]}
          </button>
        ))}
      </div>
      {e.type === "reverb" && (
        <>
          <div className="seg bu-seg" role="tablist" aria-label="Room">
            {(["room", "hall", "plate"] as const).map((x) => (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={e.room === x}
                onClick={() => r.onSet(set({ room: x }))}
              >
                {x[0].toUpperCase() + x.slice(1)}
              </button>
            ))}
          </div>
          <KnobRow
            k="reverb"
            of={b.name}
            colour={colour}
            label="Size"
            text={`${e.size} %`}
            min={50}
            max={200}
            reset={100}
            {...knob("size", e.size ?? 100)}
          />
          <KnobRow
            k="reverb"
            of={b.name}
            colour={colour}
            label="Mix"
            text={`${e.mix} %`}
            min={0}
            max={100}
            reset={100}
            {...knob("mix", e.mix ?? 100)}
          />
        </>
      )}
      {e.type === "delay" && (
        <>
          <div className="seg bu-seg" role="tablist" aria-label="Time">
            {NOTES.map((n) => (
              <button
                key={n}
                type="button"
                role="tab"
                aria-selected={e.note === n}
                onClick={() => r.onSet(set({ note: n }))}
              >
                {n}
              </button>
            ))}
          </div>
          <KnobRow
            k="delay"
            of={b.name}
            colour={colour}
            label="Time"
            text={
              e.note
                ? `${Math.round((60000 / bpm) * { "1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25 }[e.note])} ms`
                : `${e.time_ms} ms`
            }
            min={1}
            max={2000}
            reset={250}
            value={
              e.time_ms ??
              Math.round(
                (60000 / bpm) *
                  { "1/4": 1, "1/8": 0.5, "1/8.": 0.75, "1/16": 0.25 }[e.note ?? "1/4"],
              )
            }
            onDrag={(n) => r.onDrag(set({ time_ms: n }))}
            onSet={(n) => r.onSet(set({ time_ms: n }))}
          />
          <KnobRow
            k="delay"
            of={b.name}
            colour={colour}
            label="Feedback"
            text={`${e.feedback}%`}
            min={0}
            max={95}
            reset={35}
            {...knob("feedback", e.feedback ?? 35)}
          />
          <div className="zrw">
            <Ic k="delay" colour={colour} />
            <span>Ping-pong</span>
            <span className="grow" />
            <button
              type="button"
              role="switch"
              aria-checked={!!e.ping_pong}
              aria-label="Ping-pong"
              className={`mx-tgl sm${e.ping_pong ? "" : " off"}`}
              onClick={() => r.onSet(set({ ping_pong: !e.ping_pong }))}
            />
          </div>
        </>
      )}
      {e.type === "chorus" && (
        <>
          <KnobRow
            k="chorus"
            of={b.name}
            colour={colour}
            label="Rate"
            text={`${e.rate_hz} Hz`}
            min={0.1}
            max={10}
            step={0.1}
            reset={0.8}
            {...knob("rate_hz", e.rate_hz ?? 0.8)}
          />
          <KnobRow
            k="chorus"
            of={b.name}
            colour={colour}
            label="Depth"
            text={`${e.depth} %`}
            min={0}
            max={100}
            reset={40}
            {...knob("depth", e.depth ?? 40)}
          />
        </>
      )}
      <h3 className="mx-ih">Return</h3>
      <KnobRow
        k="volume"
        of={b.name}
        label="Volume"
        text={`${dbText(b.gain_db)} dB`}
        value={b.gain_db}
        min={-60}
        max={12}
        step={0.5}
        reset={0}
        onDrag={(v) => r.onDrag([{ op: "bus", id: b.id, set: { gain_db: v } }])}
        onSet={(v) => r.onSet([{ op: "bus", id: b.id, set: { gain_db: v } }])}
      />
      <EffectRows s={b} owner={b.id} list={[["eq", "EQ"]]} r={r} />
      {sources.length > 0 && <h3 className="mx-ih">Sources</h3>}
      {sources.map((s) => {
        const ti = r.doc.tracks.indexOf(s as never);
        const look =
          "kind" in s
            ? ({
                "--c1": busColours(r.doc, s)[0],
                "--c2": busColours(r.doc, s)[1],
              } as React.CSSProperties)
            : stemVars(colourOf(s, ti));
        return (
          <div key={s.id} className="zrw">
            <span className="mx-bar bu-dot" style={look} />
            <span>{s.name}</span>
            <span className="grow" />
            <span className="mono mx-iv">{dbText(s.sends![b.id].send_db)}</span>
          </div>
        );
      })}
    </div>
  );
}
