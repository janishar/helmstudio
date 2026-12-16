"use client";
// Record from a mic (plan 85 §1, board docs/mock/MixerExtrasBoard.dc.html XR1-XR5): R arms a track (one), the Record
// button (R) counts in a bar and records while the mix plays, Stop writes a 24-bit WAV, uploads it as is and lands it
// as one clip_add (lib/record.ts). The input stays the user's: nothing here is the Assistant's (no strip.arm or
// mix.record.* in actions.json; the items are `yours`).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Item, MenuItem } from "@/components/context-menu";
import { desktop } from "@/lib/desktop";
import { clock } from "@/lib/format";
import { freshId, type Mix, type MixDoc, type Op } from "@/lib/mixer";
import type { MixEngine } from "@/lib/mixer-engine";
import {
  Capture,
  MAX_REC_S,
  armedOf,
  barS,
  click,
  inputs,
  landOps,
  placeAt,
  recPrefs,
  saveRecPrefs,
  setArmed,
  takeTitle,
  troubleOf,
  writeWav,
  type CountIn,
  type Level,
  type MicTrouble,
  type RecPrefs,
} from "@/lib/record";
import { uploadFile } from "@/lib/takes";

type Phase =
  | { k: "idle" }
  | { k: "count"; start: number; ctx0: number; track: string }
  | { k: "rec"; start: number; ctx0: number; track: string }
  | { k: "saving"; at: number; len: number; f: number; track: string }
  | {
      k: "failed";
      at: number;
      inAt: number;
      len: number;
      track: string;
      wav: Blob;
      title: string;
      why: string;
    };

export type Recorder = ReturnType<typeof useRecorder>;

/** The page's recorder: arm, the input, count-in, recording, saving (one per mix). */
export function useRecorder({
  mix,
  doc,
  engine,
  edit,
}: {
  mix: Mix | null;
  doc: MixDoc;
  engine: React.RefObject<MixEngine | null>;
  /** one edit (ops built from the mix as it is then); resolves to studio's summary, or null on a refusal */
  edit: (ops: Op[] | ((m: Mix) => Op[])) => Promise<string | null>;
}) {
  const mixId = mix?.id ?? "";
  const [armedRaw, setArmedState] = useState<{ mix: string; track: string | null } | null>(null);
  const armed =
    armedRaw?.mix === mixId
      ? armedRaw.track
      : mixId && typeof window !== "undefined"
        ? armedOf(mixId)
        : null;
  // a track gone (deleted, undone) is not armed
  const armedTrack = armed && doc.tracks.some((t) => t.id === armed) ? armed : null;
  const [prefs, setPrefsState] = useState<RecPrefs>(() =>
    typeof window === "undefined" ? { count: 1, click: false, offsets: {} } : recPrefs(),
  );
  const setPrefs = (p: RecPrefs) => (setPrefsState(p), saveRecPrefs(p));
  const [trouble, setTrouble] = useState<MicTrouble | null>(null);
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  const [monitor, setMonitor] = useState(false);
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const cap = useRef<Capture | null>(null);
  const [capOpen, setCapOpen] = useState(false);
  const levels = useRef(new Set<(l: Level) => void>());
  const peaks = useRef<number[]>([]);
  const phaseRef = useRef(phase);
  useLayoutEffect(() => {
    phaseRef.current = phase;
  });

  const arm = useCallback(
    (track: string | null) => {
      if (!mixId) return;
      setArmed(mixId, track);
      setArmedState({ mix: mixId, track });
    },
    [mixId],
  );
  const toggleArm = (track: string) => arm(armedTrack === track ? null : track);

  // the input: opened while a track is armed (the meter, then recording), on the engine's own context
  // one open at a time: a second caller while getUserMedia is pending gets the same promise; a close (or unmount)
  // meanwhile bumps gen, so a Capture that resolves after it is closed at once (never a second stream left on)
  const pending = useRef<Promise<Capture | null> | null>(null);
  const gen = useRef(0);
  const open = useCallback((): Promise<Capture | null> => {
    if (cap.current) return Promise.resolve(cap.current);
    if (!pending.current) {
      const g = gen.current;
      pending.current = openNow(g).finally(() => {
        if (gen.current === g) pending.current = null;
      });
    }
    return pending.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, prefs.input]);
  const openNow = async (g: number): Promise<Capture | null> => {
    const e = engine.current;
    if (!e) return null;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setTrouble("Needs HTTPS");
      return null;
    }
    const mac = desktop();
    if (mac?.micAccess) {
      const s = await mac.micAccess().catch(() => "unknown" as const);
      if (s === "denied" || s === "restricted") {
        setTrouble("Mic off in System Settings");
        return null;
      }
    }
    try {
      const c = await Capture.open(e.raw, e.worklet, prefs.input);
      if (gen.current !== g) {
        c.close(); // closed while the prompt was up
        return null;
      }
      c.onLevel = (l) => {
        levels.current.forEach((f) => f(l));
        if (phaseRef.current.k === "rec") peaks.current.push(Math.max(...l.peak));
      };
      cap.current = c;
      setCapOpen(true);
      setTrouble(null);
      setDevices(await inputs());
      return c;
    } catch (err) {
      if (gen.current === g) setTrouble(troubleOf(err, !!mac));
      return null;
    }
  };
  const close = useCallback(() => {
    gen.current++;
    pending.current = null;
    engine.current?.monitor(null, null);
    cap.current?.close();
    cap.current = null;
    setCapOpen(false);
  }, [engine]);
  useEffect(() => {
    if (!armedTrack) return;
    const t = setTimeout(() => void open());
    return () => {
      clearTimeout(t);
      if (phaseRef.current.k === "idle" || phaseRef.current.k === "failed") close();
    };
  }, [armedTrack, open, close]);
  useEffect(() => () => close(), [close]);
  // Monitor: the input through the armed track's strip (off by default: latency)
  useEffect(() => {
    engine.current?.monitor(
      monitor && armedTrack && capOpen ? armedTrack : null,
      monitor && capOpen ? (cap.current?.source ?? null) : null,
    );
  }, [engine, monitor, armedTrack, capOpen]);

  // ------------------------------------------------------------ record and stop
  const clicks = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopClicks = () => {
    if (clicks.current) clearInterval(clicks.current);
    clicks.current = null;
  };

  const upload = useCallback(
    async (wav: Blob, title: string, track: string, at: number, inAt: number, len: number) => {
      setPhase({ k: "saving", at, len, f: 0, track });
      try {
        const take = await uploadFile(
          new File([wav], `${title}.wav`, { type: "audio/wav" }),
          (p) =>
            p.step === "uploading" &&
            setPhase((x) => (x.k === "saving" ? { ...x, f: p.f ?? 0 } : x)),
          undefined,
          { audio: true, asIs: true },
        );
        const s = await edit((m) =>
          landOps(m.doc, track, { id: take.id, title, seconds: inAt + len }, { at, in: inAt }),
        );
        if (s === null) throw new Error("Not placed");
        setPhase({ k: "idle" });
      } catch (err) {
        const why = err instanceof Error ? err.message : "Not saved";
        setPhase({ k: "failed", at, inAt, len, track, wav, title, why });
      }
    },
    [edit],
  );

  const stopping = useRef(false);
  const stop = useCallback(async () => {
    const p = phaseRef.current;
    const e = engine.current;
    const c = cap.current;
    stopClicks();
    if (p.k === "count") {
      e?.pause();
      c?.take(0, 0);
      setPhase({ k: "idle" });
      return;
    }
    if (p.k !== "rec" || !e || !c || !mix || stopping.current) return;
    const ctx1 = e.raw.currentTime;
    e.pause();
    stopping.current = true;
    await c.flush().finally(() => (stopping.current = false)); // the last partial chunk (up to ~43 ms)
    const chs = c.take(p.ctx0, Math.min(ctx1, p.ctx0 + MAX_REC_S - 0.1));
    const len = chs[0].length / c.rate;
    if (len < 0.05) return setPhase({ k: "idle" });
    const wav = new Blob([writeWav(chs, c.rate)], { type: "audio/wav" });
    const tr = doc.tracks.find((t) => t.id === p.track);
    const title = takeTitle(mix, tr?.name ?? "Mic");
    const place = placeAt(p.start, c.latency(), prefs.offsets[prefs.input ?? ""] ?? 0);
    void upload(wav, title, p.track, place.at, place.in, len - place.in);
  }, [engine, mix, doc, prefs, upload]);

  const record = useCallback(async () => {
    const p = phaseRef.current;
    if (p.k === "count" || p.k === "rec") return stop();
    if (p.k === "saving" || !mix) return;
    const e = engine.current;
    if (!e) return;
    let track = armedTrack;
    if (!track) {
      // nothing armed: a new track "Mic" first, armed
      const id = freshId(doc, "t");
      const s = await edit([{ op: "track_add", track: { id, name: "Mic" } }]);
      if (s === null) return;
      track = id;
      arm(id);
    }
    const c = await open();
    if (!c) return;
    const start = e.time;
    const count = (prefs.count * barS(doc.bpm)) as number;
    const beat = barS(doc.bpm) / 4;
    peaks.current = [];
    let ctx0: number;
    if (count > 0 && start - count >= 0) {
      await e.play(start - count);
      ctx0 = e.ctxAt(start)!;
    } else if (count > 0) {
      // too near 0:00 to play a bar before: the clicks first, the mix from the start on the bar's end
      ctx0 = e.raw.currentTime + 0.1 + count;
      const wait = (ctx0 - e.raw.currentTime) * 1000;
      setTimeout(() => {
        if (phaseRef.current.k !== "count") return;
        void e.play(start).then(() => {
          const at = e.ctxAt(start)!;
          c.keep(at);
          setPhase((x) => (x.k === "count" || x.k === "rec" ? { ...x, ctx0: at } : x));
        });
      }, wait);
    } else {
      await e.play(start);
      ctx0 = e.ctxAt(start)!;
    }
    for (let k = 0; k * beat < count - 1e-6; k++)
      click(e.raw, ctx0 - count + k * beat, k % 4 === 0);
    if (prefs.click) {
      // Click: the metronome on while recording, a second of clicks scheduled ahead
      let next = 0;
      const ahead = () => {
        const until = e.raw.currentTime + 1;
        for (; ctx0 + next * beat < until; next++)
          if (ctx0 + next * beat >= e.raw.currentTime)
            click(e.raw, ctx0 + next * beat, next % 4 === 0);
      };
      ahead();
      clicks.current = setInterval(ahead, 250);
    }
    c.keep(ctx0);
    setPhase(count > 0 ? { k: "count", start, ctx0, track } : { k: "rec", start, ctx0, track });
  }, [mix, engine, armedTrack, doc, edit, arm, open, prefs, stop]);

  // count-in → recording at its end; recording stops itself at the upload cap. `stop` by a ref: it changes on every
  // page render (a new `edit`), and a render each frame would clear the 50 ms check before it ever ran (e2e 2026-12-16)
  const stopRef = useRef(stop);
  useLayoutEffect(() => {
    stopRef.current = stop;
  });
  useEffect(() => {
    if (phase.k !== "count" && phase.k !== "rec") return;
    const t = setInterval(() => {
      const e = engine.current;
      const p = phaseRef.current;
      if (!e) return;
      const now = e.raw.currentTime;
      if (p.k === "count" && now >= p.ctx0) setPhase({ ...p, k: "rec" });
      if (p.k === "rec" && now - p.ctx0 >= MAX_REC_S - 0.1) void stopRef.current();
    }, 50);
    return () => clearInterval(t);
  }, [phase.k, engine]);

  // leaving the page asks first while a recording is not saved
  const unsaved = phase.k === "rec" || phase.k === "saving" || phase.k === "failed";
  useEffect(() => {
    if (!unsaved) return;
    const f = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", f);
    return () => removeEventListener("beforeunload", f);
  }, [unsaved]);

  const retry = () => {
    if (phase.k !== "failed") return;
    void upload(phase.wav, phase.title, phase.track, phase.at, phase.inAt, phase.len);
  };
  const download = () => {
    if (phase.k !== "failed") return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(phase.wav);
    a.download = `${phase.title}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const tryAgain = () => {
    setTrouble(null);
    void open();
  };
  const pickInput = (id: string) => {
    close();
    setPrefs({ ...prefs, input: id });
  };
  useEffect(() => {
    if (armedTrack && !cap.current && phase.k === "idle") void open();
  }, [prefs.input]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Record ▾ (XR11): Input ›, Count-in ›, Click, Offset… (none of them the Assistant's). */
  const menu = (): Item[] => [
    {
      id: "mix.record.input",
      label: "Input",
      yours: true,
      off: devices.length ? undefined : (trouble ?? "Arm a track first"),
      items: devices.map((d) => ({
        id: `mix.record.input.${d.id || "default"}`,
        label: d.label,
        yours: true,
        checked: (prefs.input ?? "") === d.id,
        onPick: () => pickInput(d.id),
      })),
    },
    {
      id: "mix.record.count_in",
      label: "Count-in",
      yours: true,
      items: ([0, 1, 2] as CountIn[]).map((n) => ({
        id: `mix.record.count_in.${n}`,
        label: COUNT_WORDS[n],
        yours: true,
        checked: prefs.count === n,
        onPick: () => setPrefs({ ...prefs, count: n }),
      })),
    },
    {
      id: "mix.record.click",
      label: "Click",
      yours: true,
      checked: prefs.click,
      onPick: () => setPrefs({ ...prefs, click: !prefs.click }),
    },
    {
      id: "mix.record.offset",
      label: "Offset…",
      yours: true,
      meta: `${prefs.offsets[prefs.input ?? ""] ?? 0} ms`,
      seconds: {
        title: "Offset",
        value: prefs.offsets[prefs.input ?? ""] ?? 0,
        picks: [0],
        min: -300,
        max: 300,
        unit: "ms",
        note: "",
        slider: { reset: 0 },
        onSet: (v) =>
          setPrefs({ ...prefs, offsets: { ...prefs.offsets, [prefs.input ?? ""]: Math.round(v) } }),
      },
    },
  ];

  return {
    armed: armedTrack,
    arm,
    toggleArm,
    trouble,
    tryAgain,
    devices,
    prefs,
    setPrefs,
    pickInput,
    monitor,
    setMonitor,
    phase,
    busy: phase.k === "count" || phase.k === "rec",
    record,
    stop,
    retry,
    download,
    menu,
    levels,
    peaks,
    capOpen,
    /** the context's clock now (the count-in's beats) */
    ctxNow: () => engine.current?.raw.currentTime ?? 0,
  };
}

export const COUNT_WORDS = ["Off", "1 bar", "2 bars"] as const;

/** Arm to record / Disarm (R) for a lane head's and a strip's menu (XR11): the user's, never the Assistant's. */
export const armItem = (rec: Recorder, track: string): MenuItem => ({
  id: "strip.arm",
  label: rec.armed === track ? "Disarm" : "Arm to record",
  keys: "R",
  yours: true,
  onPick: () => rec.toggleArm(track),
});

/** The Record button (XR1-XR5, `rec-b`): a red dot; counting in, a ring; recording, Stop; greyed with why. */
export function RecordButton({
  rec,
  onMenu,
}: {
  rec: Recorder;
  onMenu: (e: React.MouseEvent) => void;
}) {
  const p = rec.phase;
  const dis =
    rec.trouble === "Needs HTTPS" || rec.trouble === "Mic blocked" || rec.trouble === "No mic";
  const cls = p.k === "rec" ? " on" : p.k === "count" ? " blink" : dis ? " dis" : "";
  return (
    <button
      type="button"
      className={`rec-b${cls}`}
      aria-label={p.k === "rec" || p.k === "count" ? "Stop recording" : "Record"}
      aria-keyshortcuts="R"
      title={dis ? (rec.trouble ?? undefined) : "Record (R)"}
      aria-disabled={dis || p.k === "saving" || undefined}
      onClick={() => !dis && void rec.record()}
      onContextMenu={onMenu}
    >
      <i />
    </button>
  );
}

/** A note under the player (XR5): Mic blocked (Try again), Mic off in System Settings (Open), No mic, Needs HTTPS. */
export function RecNote({ rec }: { rec: Recorder }) {
  const t = rec.trouble;
  if (!t) return null;
  const warn = t === "No mic" || t === "Needs HTTPS";
  return (
    <div className="xr-note" role="status">
      <span className={`g${warn ? " w" : ""}`}>!</span>
      <span>{t}</span>
      <span className="grow" />
      {t === "Mic blocked" && (
        <button type="button" className="c sm" onClick={rec.tryAgain}>
          Try again
        </button>
      )}
      {t === "Mic off in System Settings" && (
        <button type="button" className="c sm" onClick={() => desktop()?.openMicSettings?.()}>
          Open
        </button>
      )}
    </div>
  );
}

/** What recording draws on the armed lane (XR2-XR5): the count-in's beat at the playhead, the red clip growing with
 * its live wave and "● 0:14", "Saving 40%", or "Not saved" with Retry and Download WAV. */
export function RecLane({
  rec,
  track,
  pps,
  time,
  bpm,
}: {
  rec: Recorder;
  track: string;
  pps: number;
  time: () => number;
  bpm?: number | null;
}) {
  const p = rec.phase;
  const [, tick] = useState(0);
  const live = (p.k === "count" || p.k === "rec") && p.track === track;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [live]);
  if (p.k === "idle" || p.track !== track) return null;
  if (p.k === "count") {
    // the beat by the context's clock (the clicks'), at the playhead
    const beat = barS(bpm) / 4;
    const n = Math.max(1, Math.floor((rec.ctxNow() - p.ctx0) / beat + rec.prefs.count * 4) + 1);
    return (
      <span className="rec-cnt" style={{ left: time() * pps }} aria-live="polite">
        {((n - 1) % 4) + 1}
      </span>
    );
  }
  if (p.k === "rec") {
    const len = Math.max(0, time() - p.start);
    const w = Math.max(2, len * pps);
    const pk = rec.peaks.current;
    // the live wave: a bar every 3 px from the chunks' peaks
    const bars: string[] = [];
    for (let x = 1; x < w && pk.length; x += 3) {
      const h = Math.max(
        1,
        (pk[Math.min(pk.length - 1, Math.floor((x / w) * pk.length))] ?? 0) * 30,
      );
      bars.push(`M${x} ${19 - h / 2}V${19 + h / 2}`);
    }
    return (
      <span className="rec-cl" style={{ left: p.start * pps, width: w }}>
        <svg className="wv" width={w} height={38} aria-hidden>
          <path d={bars.join("")} stroke="#fff" strokeWidth={2} opacity={0.55} />
        </svg>
        <b>● {clock(len)}</b>
      </span>
    );
  }
  const w = Math.max(24, p.len * pps);
  return p.k === "saving" ? (
    <span className="rec-cl" style={{ left: p.at * pps, width: w }} role="status">
      <span className="wv" />
      <b>Saving {Math.round(p.f * 100)}%</b>
      <span className="bar" style={{ width: `${p.f * 100}%` }} />
    </span>
  ) : (
    <span
      className="rec-cl err"
      style={{ left: p.at * pps, width: Math.max(w, 260) }}
      title={p.why}
    >
      <span className="wv" />
      <b>Not saved</b>
      <span className="grow" />
      <button type="button" className="c sm" onClick={rec.retry}>
        Retry
      </button>
      <button type="button" className="c sm" onClick={rec.download}>
        Download WAV
      </button>
    </span>
  );
}

/** The input meter (`im`, XR1): L R, two horizontal channels with peak hold, the clip light, the level in dB. */
function InputMeter({ rec }: { rec: Recorder }) {
  const ref = useRef<HTMLDivElement>(null);
  const hold = useRef([0, 0, 0, 0]);
  const clipAt = useRef(-Infinity);
  useEffect(() => {
    const f = (l: Level) => {
      const el = ref.current;
      if (!el) return;
      const now = performance.now();
      const pct = (a: number) =>
        Math.max(0, Math.min(100, ((20 * Math.log10(Math.max(a, 1e-6)) + 60) / 60) * 100));
      el.querySelectorAll<HTMLElement>(".imw i").forEach((ch, i) => {
        const v = pct(l.peak[i]);
        const b = ch.querySelector("b")!;
        b.style.width = `${v}%`;
        b.style.setProperty("--bs", `${v > 0 ? (100 / v) * 100 : 10000}%`);
        if (v >= hold.current[i] || now - hold.current[i + 2] > 1500) {
          hold.current[i] = v;
          hold.current[i + 2] = now;
        }
        ch.querySelector("em")!.style.left = `calc(${hold.current[i]}% - 3px)`;
      });
      if (l.clip) clipAt.current = now;
      el.querySelector(".led")?.classList.toggle("on", now - clipAt.current < 2000);
      const db = 20 * Math.log10(Math.max(l.peak[0], l.peak[1], 1e-6));
      const t = el.querySelector(".db");
      if (t) t.textContent = `${db <= -60 ? "−∞" : Math.round(db)} dB`;
    };
    const set = rec.levels.current;
    set.add(f);
    return () => void set.delete(f);
  }, [rec.levels]);
  return (
    <div ref={ref} className="im" aria-hidden>
      <span>L R</span>
      <div className="imw">
        {[0, 1].map((i) => (
          <i key={i}>
            <b style={{ width: 0 }} />
            <em />
          </i>
        ))}
      </div>
      <span className="led" />
      <span className="db">−∞ dB</span>
    </div>
  );
}

/** The Inspector's Input block of the armed track (XR1): Input chip, the meter, Count-in, Monitor. */
export function InputRows({
  rec,
  onInputs,
}: {
  rec: Recorder;
  onInputs: (e: React.MouseEvent) => void;
}) {
  const label =
    rec.devices.find((d) => d.id === (rec.prefs.input ?? ""))?.label ??
    rec.devices[0]?.label ??
    rec.trouble ??
    "Mic";
  return (
    <div className="col g8">
      <h3 className="mx-ih">Input</h3>
      <div className="zrw">
        <span>Input</span>
        <span className="grow" />
        <button type="button" className="c sm" aria-haspopup="menu" onClick={onInputs}>
          {label} ▾
        </button>
      </div>
      <div className="zrw">
        <InputMeter rec={rec} />
      </div>
      <div className="zrw">
        <span>Count-in</span>
        <span className="grow" />
        <div className="seg sm" role="tablist">
          {([0, 1, 2] as CountIn[]).map((n) => (
            <button
              key={n}
              type="button"
              role="tab"
              aria-selected={rec.prefs.count === n}
              onClick={() => rec.setPrefs({ ...rec.prefs, count: n })}
            >
              {COUNT_WORDS[n]}
            </button>
          ))}
        </div>
      </div>
      <div className="zrw">
        <span>Monitor</span>
        <span className="grow" />
        <button
          type="button"
          role="switch"
          aria-checked={rec.monitor}
          aria-label="Monitor"
          className={`mx-tgl sm${rec.monitor ? "" : " off"}`}
          onClick={() => rec.setMonitor(!rec.monitor)}
        />
      </div>
    </div>
  );
}
