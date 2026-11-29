"use client";
// Revoice (plan 47 phase 1, API 1.122; docs/mock/Revoice.dc.html frames 1, 2, 3 and 5; RevoiceDialog): the Gallery's
// dialog. Find speakers runs as it opens (POST …/speakers, then GET until ready or failed; a kept scan is ready at
// once); the take plays at the top (All, Dialogue, Background: the scan's stems, never takes); a row per speaker with
// its strip, a play button for its spans and its Voice pick (a library voice with a clip, Any take… with a trim, or
// Keep as is); Other sound rows (Give to ›) and Both speak kept as they are; the background level; Run (POST
// …/revoice) with its estimate. Then the steps from the run's phases, Stop; the new take next to the original, A / B
// in step, the sync line from its report.
import { useEffect, useRef, useState } from "react";
import { Check, Mic, Pause, Play, Square } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { ErrorNote, Modal } from "@/components/kit";
import { Range } from "@/components/range";
import { GalleryPicker } from "@/components/gallery/picker";
import { RangeBar } from "@/components/create/source";
import { clock } from "@/components/gallery/edit";
import { api, message, ok, type S } from "@/lib/api";
import { safeUrl, sleep } from "@/lib/format";
import { useVoices } from "@/lib/library";
import { fraction, isActive } from "@/lib/runs";
import {
  KEEP,
  MAX_PART_S,
  colourOf,
  dbText,
  estimate,
  lengthOf,
  levelText,
  needsConsent,
  phaseStates,
  pickText,
  reportOf,
  revoiceRequest,
  runOff,
  secs,
  spanStyle,
  syncLine,
  type StepState,
  type VoicePick,
} from "@/lib/revoice";

type Take = S<"Take">;
type Run = S<"Run">;
type Scan = S<"SpeakerScan">;
type Span = S<"TimeSpan">;

/** The revoice glyph (RevoiceDialog, ContextMenu): three bars and an arrow. */
export const RevoiceIcon = ({ className, size = 16 }: { className?: string; size?: number }) => (
  <svg
    aria-hidden
    className={className}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M2 10v3M6 6v11M10 3v18" />
    <path d="m15 9 3 3-3 3" />
    <path d="M14 12h8" />
  </svg>
);

const play = (m: HTMLMediaElement | null) => void m?.play?.()?.catch?.(() => undefined);

/** Media elements played in step: the first leads (its time is shown), the others follow it; `queue` plays only
 * those spans of the lead, then stops. */
function useLinked(n: number) {
  const els = useRef<(HTMLMediaElement | null)[]>(Array(n).fill(null));
  const queue = useRef<Span[] | null>(null);
  const [t, setT] = useState(0);
  const [on, setOn] = useState(false);
  const all = () => els.current.filter((m): m is HTMLMediaElement => !!m);
  const seek = (x: number) => {
    all().forEach((m) => (m.currentTime = x));
    setT(x);
  };
  const start = () => (all().forEach(play), setOn(true));
  const stop = () => {
    queue.current = null;
    all().forEach((m) => m.pause());
    setOn(false);
  };
  return {
    ref: (i: number) => (m: HTMLMediaElement | null) => void (els.current[i] = m),
    t,
    on,
    seek,
    toggle: () => (on ? stop() : start()),
    stop,
    spans: (sp: Span[]) => {
      if (!sp.length) return;
      queue.current = [...sp];
      seek(sp[0].start);
      start();
    },
    /** the lead's timeupdate: the time, the followers kept in step, the span queue */
    onTime: () => {
      const lead = els.current[0];
      if (!lead) return;
      const x = lead.currentTime;
      setT(x);
      for (const m of all())
        if (m !== lead && Math.abs(m.currentTime - x) > 0.15) m.currentTime = x;
      // ponytail: timeupdate comes about 4 times a second, so a span may run on up to 0.25 s; rAF if that matters
      const q = queue.current;
      if (q && x >= q[0].end) {
        q.shift();
        if (q.length) seek(q[0].start);
        else stop();
      }
    },
  };
}

/** The play button, the scrub and the time of a linked player. */
function Controls({
  p,
  d,
  children,
}: {
  p: ReturnType<typeof useLinked>;
  d: number;
  children?: React.ReactNode;
}) {
  return (
    <div className="rvctl">
      <button type="button" className="pb" aria-label={p.on ? "Pause" : "Play"} onClick={p.toggle}>
        {p.on ? (
          <Pause size={13} aria-hidden />
        ) : (
          <Play size={13} aria-hidden fill="currentColor" />
        )}
      </button>
      <Range
        aria-label="Time"
        min={0}
        max={d || 1}
        step={0.01}
        value={Math.min(p.t, d)}
        onChange={(e) => p.seek(Number(e.target.value))}
        className="min-w-0 flex-1 accent-t1"
      />
      <span className="mono text-[11px] text-t2">
        {clock(p.t, 1)} / {clock(d, 1)}
      </span>
      {children}
    </div>
  );
}

/** A segmented control (the board's .seg). */
function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

/** The take's picture (or nothing for audio) and its sound, as a linked player's element `i`. */
function TakeMedia({
  take: t,
  p,
  i,
  muted,
  mark,
  name,
}: {
  take: Take;
  p: ReturnType<typeof useLinked>;
  i: number;
  muted: boolean;
  mark?: string;
  name: string;
}) {
  const src = safeUrl(t.url);
  const own = {
    ref: p.ref(i),
    src,
    muted,
    preload: "auto",
    onTimeUpdate: i === 0 ? p.onTime : undefined,
    onEnded: i === 0 ? p.stop : undefined,
  };
  return t.kind === "video" ? (
    <div className="rvv">
      <video {...own} playsInline poster={safeUrl(t.video?.poster_url)} />
      {mark && <span className="rvmark">{mark}</span>}
      <span className="rvt">{name}</span>
    </div>
  ) : (
    <>
      <audio {...own} />
      {mark && (
        <div className="rvv flex h-12 items-center px-3 text-[12px] font-semibold">
          <span className="rvmark">{mark}</span>
          <span className="rvt">{name}</span>
        </div>
      )}
    </>
  );
}

type Stage =
  | { at: "picks" }
  | { at: "running"; run: Run; error?: string }
  | { at: "result"; run: Run; made: Take };

/** The Revoice dialog of a take; `onMade`: the new take landed (the Gallery puts it next to the original);
 * `onShow`: Show in Gallery (selects it). */
export function RevoiceDialog({
  take: t,
  onClose,
  onMade,
  onShow,
}: {
  take: Take;
  onClose: () => void;
  onMade: (made: Take) => void;
  onShow: (made: Take) => void;
}) {
  const d = lengthOf(t);
  const [scan, setScan] = useState<Scan | null>(null);
  const [scanError, setScanError] = useState("");
  const [picks, setPicks] = useState<Record<string, VoicePick>>({});
  const [gives, setGives] = useState<Record<number, string>>({});
  const [bg, setBg] = useState(0);
  const [consent, setConsent] = useState(false);
  const [stage, setStage] = useState<Stage>({ at: "picks" });
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState<string | null>(null); // the speaker Any take… picks for
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  // Find speakers: once on open
  useEffect(() => {
    const path = { params: { path: { take_id: t.id } } };
    void (async () => {
      try {
        let s = await ok(api.POST("/v1/studio/takes/{take_id}/speakers", { ...path, body: {} }));
        while (alive.current && s.state === "scanning") {
          await sleep(1000);
          s = await ok(api.GET("/v1/studio/takes/{take_id}/speakers", path));
        }
        if (alive.current) setScan(s);
      } catch (e) {
        if (alive.current) setScanError(message(e));
      }
    })();
  }, [t.id]);

  const ready = scan?.state === "ready" ? scan : null;
  const why = runOff(scan, picks, bg, consent);
  const name = (s: S<"ScanSpeaker">) => s.label || s.id;

  async function follow(run: Run) {
    setStage({ at: "running", run });
    try {
      // ponytail: polls the run each second, as Hear it does; the session stream could carry it if this matters
      while (isActive(run.status)) {
        await sleep(1000);
        if (!alive.current) return;
        run = await ok(
          api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: run.id } } }),
        );
        if (alive.current) setStage({ at: "running", run });
      }
      const id = run.outputs[0]?.take_id;
      if (run.status !== "succeeded" || !id)
        return setStage({ at: "running", run, error: run.error ?? `The run ${run.status}.` });
      const made = await ok(
        api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } }),
      );
      if (!alive.current) return;
      onMade(made);
      setStage({ at: "result", run, made });
    } catch (e) {
      if (alive.current) setStage({ at: "running", run, error: message(e) });
    }
  }

  async function go() {
    if (!ready || why) return;
    setError("");
    try {
      const run = await ok(
        api.POST("/v1/studio/takes/{take_id}/revoice", {
          params: { path: { take_id: t.id } },
          body: revoiceRequest(ready, picks, gives, bg, consent),
        }),
      );
      void follow(run);
    } catch (e) {
      setError(message(e));
    }
  }

  const stop = (run: Run) =>
    void api
      .POST("/v1/studio/runs/{run_id}/cancel", { params: { path: { run_id: run.id } } })
      .catch(() => undefined);

  const result = stage.at === "result";
  const heading = (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="rvi">
        <RevoiceIcon size={16} />
      </span>
      <h2 className="heading m-0">{result ? "Revoiced" : "Revoice"}</h2>
      <span className="mono truncate text-[11px] text-t2">
        {result ? `${t.title} · revoiced` : `Gallery · ${t.title} · ${secs(d)}`}
      </span>
    </span>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={result ? "Revoiced" : "Revoice"}
      heading={heading}
      width={result ? "w-[min(94vw,980px)]" : "w-[min(94vw,640px)]"}
    >
      <div className="flex flex-col gap-3">
        {stage.at === "result" ? (
          <Result
            take={t}
            made={stage.made}
            run={stage.run}
            scan={ready}
            picks={picks}
            onAgain={() => setStage({ at: "picks" })}
            onShow={() => onShow(stage.made)}
            onClose={onClose}
          />
        ) : stage.at === "running" ? (
          <Running
            take={t}
            run={stage.run}
            error={stage.error}
            scan={ready}
            picks={picks}
            onStop={() => stop(stage.run)}
            onAgain={() => setStage({ at: "picks" })}
            onClose={onClose}
          />
        ) : (
          <>
            <Top take={t} scan={ready} />
            <h3 className="m-0 flex items-center gap-2 text-[13px] font-semibold">
              Speakers
              {ready && (
                <span className="rounded-full bg-s4 px-2 text-[11px] font-medium text-t2">
                  {ready.speakers.length} found
                </span>
              )}
            </h3>
            {scanError ? (
              <ErrorNote>{scanError}</ErrorNote>
            ) : scan?.state === "failed" ? (
              /^No speech/.test(scan.error ?? "") ? (
                <div className="rvnone">
                  <Mic size={22} aria-hidden />
                  <b>{scan.error}</b>
                  <small>Revoice changes voices only.</small>
                </div>
              ) : (
                <ErrorNote>{scan.error || "Finding the speakers failed."}</ErrorNote>
              )
            ) : !ready ? (
              <>
                <div className="rvwait" role="status">
                  <span className="rvspin" aria-hidden />
                  <span>
                    <b>Finding speakers…</b>
                    <small>separating the dialogue from the background · about 6 s</small>
                  </span>
                </div>
                <div className="h-[34px] animate-pulse rounded-xl bg-s3" aria-hidden />
                <div className="h-[34px] animate-pulse rounded-xl bg-s3" aria-hidden />
              </>
            ) : (
              <Speakers
                take={t}
                scan={ready}
                picks={picks}
                gives={gives}
                name={name}
                onPick={(id, p) => setPicks((x) => ({ ...x, [id]: p }))}
                onAnyTake={setChoosing}
                onGive={(i, to) =>
                  setGives((g) => {
                    const n = { ...g };
                    if (to) n[i] = to;
                    else delete n[i];
                    return n;
                  })
                }
              />
            )}
            {ready && (
              <div className="rvbg">
                <span className="text-[13px] font-semibold">Background</span>
                <span className="mono text-[11px] text-t2">{levelText(ready.background_db)}</span>
                <Range
                  aria-label="Background level"
                  min={-24}
                  max={6}
                  step={1}
                  value={bg}
                  onChange={(e) => setBg(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-a1"
                />
                <span className="mono min-w-12 text-right text-[12px]">{dbText(bg)}</span>
              </div>
            )}
            {needsConsent(picks) && (
              <label className="rvcon">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5 size-4 accent-a1"
                />
                <span>
                  I have the right to use this voice
                  <small>
                    The take is cloned for the speaker. Library voices already have this.
                  </small>
                </span>
              </label>
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
            {(!scan || ready) && (
              <div className="flex flex-wrap items-center justify-end gap-2.5">
                {why && (
                  <span className="mr-auto text-[11px] whitespace-nowrap text-[#e8c468]">
                    {why}
                  </span>
                )}
                {ready && <span className="mono text-[11px] text-t2">{estimate(d)}</span>}
                <button type="button" className="chip bevel" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="key h-9 rounded-xl px-[18px] text-[13px] font-semibold"
                  disabled={!!why}
                  title={why || undefined}
                  onClick={() => void go()}
                >
                  Run
                </button>
              </div>
            )}
            {scan && !ready && (
              <div className="flex justify-end">
                <button type="button" className="chip bevel" onClick={onClose}>
                  Close
                </button>
              </div>
            )}
          </>
        )}
      </div>
      <GalleryPicker
        open={!!choosing}
        onClose={() => setChoosing(null)}
        max={1}
        kind={null}
        title="A voice from a take"
        only={(x) => x.kind === "audio" || (x.kind === "video" && !!x.video?.has_audio)}
        help="An audio take or a video's sound: the part you trim (at most 30 s) is the voice"
        onPick={([x]) => {
          const id = choosing;
          setChoosing(null);
          if (!x || !id) return;
          setPicks((p) => ({
            ...p,
            [id]: { take_id: x.id, in: 0, out: Math.min(MAX_PART_S, lengthOf(x)), title: x.title },
          }));
        }}
      />
    </Modal>
  );
}

/** The take at the top: All plays it, Dialogue and Background the scan's stems in step with its picture. */
function Top({ take: t, scan }: { take: Take; scan: Scan | null }) {
  const [hear, setHear] = useState<"all" | "dialogue" | "background">("all");
  const p = useLinked(2);
  const stem = scan?.stems
    ? safeUrl(hear === "dialogue" ? scan.stems.dialogue_url : scan.stems.background_url)
    : undefined;
  return (
    <>
      <TakeMedia take={t} p={p} i={0} muted={hear !== "all"} name={t.title} />
      {hear !== "all" && stem && <audio ref={p.ref(1)} src={stem} preload="auto" />}
      <Controls p={p} d={lengthOf(t)}>
        <Seg
          label="Hear"
          value={hear}
          onChange={(h) => (p.stop(), setHear(h))}
          options={[
            ["all", "All"],
            ...(scan?.stems
              ? ([
                  ["dialogue", "Dialogue"],
                  ["background", "Background"],
                ] as ["dialogue" | "background", string][])
              : []),
          ]}
        />
      </Controls>
    </>
  );
}

/** The seconds ruler over the first row. */
function Ruler({ d }: { d: number }) {
  const marks = Array.from({ length: Math.floor(d) + 1 }, (_, i) => i).filter(
    (i) => d <= 12 || i % Math.ceil(d / 10) === 0,
  );
  return (
    <div className="rvrul" aria-hidden>
      <span />
      <span />
      <span className="rvrt">
        {marks.map((i) => (
          <span key={i} style={{ left: `${(100 * i) / (d || 1)}%` }}>
            {i}s
          </span>
        ))}
      </span>
      <span />
    </div>
  );
}

/** A row's strip: its spans on the take's length. */
const Strip = ({ spans, d }: { spans: Span[]; d: number }) => (
  <span className="rvs">
    {spans.map((sp, i) => (
      <i key={i} className="sp" style={spanStyle(sp, d)} />
    ))}
  </span>
);

/** The speaker rows, Other sound rows and Both speak; a play button plays that row's spans of the take. */
function Speakers({
  take: t,
  scan,
  picks,
  gives,
  name,
  onPick,
  onAnyTake,
  onGive,
}: {
  take: Take;
  scan: Scan;
  picks: Record<string, VoicePick>;
  gives: Record<number, string>;
  name: (s: S<"ScanSpeaker">) => string;
  onPick: (id: string, p: VoicePick) => void;
  onAnyTake: (id: string) => void;
  onGive: (i: number, to: string | null) => void;
}) {
  const d = scan.duration_s ?? lengthOf(t);
  const voices = useVoices();
  // the rows' play: the dialogue stem when there is one (the speaker alone), else the take
  const p = useLinked(1);
  const src = safeUrl(scan.stems?.dialogue_url) ?? safeUrl(t.url);
  const [playing, setPlaying] = useState<string | null>(null);
  const playBtn = (key: string, label: string, spans: Span[]) => (
    <button
      type="button"
      className="rvplay"
      aria-label={`Play ${label}`}
      onClick={() => {
        if (p.on && playing === key) return p.stop();
        setPlaying(key);
        p.spans(spans);
      }}
    >
      {p.on && playing === key ? (
        <Square size={11} aria-hidden fill="currentColor" />
      ) : (
        <Play size={12} aria-hidden fill="currentColor" />
      )}
    </button>
  );
  const voiceMenu = (e: React.MouseEvent, s: S<"ScanSpeaker">) => {
    const cur = picks[s.id] ?? KEEP;
    const lib: Item[] = (voices ?? []).map((v) => {
      const c = v.voice?.clip;
      return {
        id: "revoice.voice",
        label: v.name,
        keys: c
          ? `${v.voice?.source} · ${secs(c.out - c.in)} clip`
          : `${v.group === "preset" ? "starter" : (v.voice?.source ?? "")} · no clip`,
        off: c
          ? undefined
          : `${v.name}'s voice has no clip: pick one of ${v.name}'s lines, or save a take as ${v.name}'s voice`,
        checked: "voice_id" in cur && cur.voice_id === v.id,
        onPick: () => onPick(s.id, { voice_id: v.id, name: v.name }),
      };
    });
    openMenu(e, {
      title: `Voice for ${name(s)}`,
      items: [
        { label: "Library voices", heading: true },
        ...(voices === null
          ? [{ label: "Reading your voices", off: "Reading your voices" }]
          : lib.length
            ? lib
            : [{ label: "No voices yet", off: "Save or design a voice in Create" }]),
        "-",
        {
          id: "revoice.any_take",
          label: "Any take…",
          keys: "audio, or a video's sound",
          checked: "take_id" in cur,
          onPick: () => onAnyTake(s.id),
        },
        {
          id: "revoice.keep",
          label: "Keep as is",
          checked: "keep" in cur,
          onPick: () => onPick(s.id, KEEP),
        },
      ],
    });
  };
  const giveMenu = (e: React.MouseEvent, i: number) =>
    openMenu(e, {
      title: "Give the sound to",
      items: [
        ...scan.speakers.map((s) => ({
          id: "revoice.give",
          label: name(s),
          checked: gives[i] === s.id,
          onPick: () => onGive(i, s.id),
        })),
        "-",
        {
          id: "revoice.give_keep",
          label: "Keep as is",
          checked: !gives[i],
          onPick: () => onGive(i, null),
        },
      ],
    });
  const overlap = scan.overlaps.reduce((a, o) => a + o.end - o.start, 0);
  return (
    <div className="flex flex-col gap-1.5">
      <audio ref={p.ref(0)} src={src} preload="auto" onTimeUpdate={p.onTime} onEnded={p.stop} />
      <Ruler d={d} />
      {scan.speakers.map((s, i) => {
        const pick = picks[s.id] ?? KEEP;
        const [label, kind] = pickText(pick);
        const part = "take_id" in pick ? pick : null;
        return (
          <div
            key={s.id}
            className="flex flex-col gap-1.5"
            style={{ "--c": colourOf(i) } as React.CSSProperties}
          >
            <div className="rvrow" aria-label={name(s)}>
              {playBtn(s.id, name(s), s.spans)}
              <span className="rvn">
                <b>{name(s)}</b>
                <small>{secs(s.seconds)}</small>
              </span>
              <Strip spans={s.spans} d={d} />
              <button
                type="button"
                className="rvp"
                aria-label={`Voice for ${name(s)}`}
                aria-haspopup="menu"
                onClick={(e) => voiceMenu(e, s)}
              >
                <span>{label}</span>
                {kind && <small>{kind}</small>}
              </button>
            </div>
            {part && (
              <Trim
                label={name(s)}
                pick={part}
                onChange={(a, b) => onPick(s.id, { ...part, in: a, out: b })}
              />
            )}
          </div>
        );
      })}
      {scan.others.length > 0 && (
        <p className="m-0 mt-1 text-[11px] text-t2">
          {scan.others.length === 1
            ? "1 sound not found as speech"
            : `${scan.others.length} sounds not found as speech`}{" "}
          · kept as it is
        </p>
      )}
      {scan.others.map((o, i) => {
        const to = scan.speakers.find((s) => s.id === gives[i]);
        return (
          <div key={`o${i}`} className="rvrow oth" aria-label={`Other sound ${i + 1}`}>
            {playBtn(`o${i}`, "the other sound", [o])}
            <span className="rvn">
              <b>Other sound</b>
              <small>{secs(o.end - o.start)} · not speech</small>
            </span>
            <Strip spans={[o]} d={d} />
            <span className="rvkeep">{to ? `given to ${name(to)}` : "kept as it is"}</span>
            <button
              type="button"
              className="rvp sm"
              aria-label="Give to"
              aria-haspopup="menu"
              onClick={(e) => giveMenu(e, i)}
            >
              <span>{to ? name(to) : "Give to"}</span>
            </button>
          </div>
        );
      })}
      {scan.overlaps.length > 0 && (
        <>
          <div className="rvrow ovl" aria-label="Both speak">
            <span />
            <span className="rvn">
              <b>Both speak</b>
              <small>{secs(overlap)}</small>
            </span>
            <Strip spans={scan.overlaps} d={d} />
            <span className="rvkeep">kept as it is</span>
          </div>
          <p className="m-0 text-[12px] text-[#e8c468]">
            {secs(overlap)} where both speak · kept as it is
          </p>
        </>
      )}
    </div>
  );
}

/** A take target's part: in and out over its length, at most 30 s. */
function Trim({
  label,
  pick,
  onChange,
}: {
  label: string;
  pick: Extract<VoicePick, { take_id: string }>;
  onChange: (a: number, b: number) => void;
}) {
  const [len, setLen] = useState<number | null>(null);
  useEffect(() => {
    let stop = false;
    ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: pick.take_id } } }))
      .then((x) => !stop && setLen(lengthOf(x) || pick.out))
      .catch(() => !stop && setLen(pick.out));
    return () => void (stop = true);
  }, [pick.take_id, pick.out]);
  const d = len ?? pick.out;
  const edge = (e: 0 | 1, x: number) =>
    e
      ? onChange(pick.in, Math.min(d, pick.in + MAX_PART_S, Math.max(pick.in + 0.5, x)))
      : onChange(Math.max(0, pick.out - MAX_PART_S, Math.min(pick.out - 0.5, x)), pick.out);
  return (
    <div className="ml-[38px] flex flex-col gap-1 rounded-xl bg-s2 px-3 py-2">
      <span className="text-[11px] text-t2">
        The part {label} speaks in · {secs(pick.out - pick.in)} of at most 30 s
      </span>
      <RangeBar
        label={`Part for ${label}, in ${pick.in.toFixed(1)} s, out ${pick.out.toFixed(1)} s`}
        duration={d}
        value={[pick.in, pick.out]}
        step={0.1}
        onEdge={edge}
      />
    </div>
  );
}

/** What each speaker becomes ("Tom's voice", "a take"), null when kept. */
const targetName = (p: VoicePick | undefined) =>
  !p || "keep" in p ? null : "voice_id" in p ? p.name : p.title;

/** A step row: ticked, running (ringed, a small spinner) or waiting. */
function Step({ state, label, note }: { state: StepState; label: string; note?: string }) {
  return (
    <div className={`rvstep ${state}`} aria-label={`${label} · ${state}`}>
      {state === "done" ? (
        <span className="rvok">
          <Check size={11} strokeWidth={3} aria-hidden />
        </span>
      ) : state === "run" ? (
        <span className="rvspin sm" aria-hidden />
      ) : (
        <span className="rvdot" aria-hidden />
      )}
      <span>{label}</span>
      <span className="mono">{note}</span>
    </div>
  );
}

/** Running (frame 2b): the take with Revoicing…, the steps from the run's phases, the bar, Stop and Close (it keeps
 * running). */
function Running({
  take: t,
  run,
  error,
  scan,
  picks,
  onStop,
  onAgain,
  onClose,
}: {
  take: Take;
  run: Run;
  error?: string;
  scan: Scan | null;
  picks: Record<string, VoicePick>;
  onStop: () => void;
  onAgain: () => void;
  onClose: () => void;
}) {
  const p = useLinked(1);
  const st = phaseStates(run);
  const left = run.progress?.eta_s;
  return (
    <>
      <TakeMedia take={t} p={p} i={0} muted={false} mark="Revoicing…" name={t.title} />
      <div className="rvsteps">
        <Step state={st.separate} label="Separate dialogue and background" />
        <Step state="done" label="Find speakers" note="from the scan" />
        {(scan?.speakers ?? []).map((s) => {
          const to = targetName(picks[s.id]);
          return (
            to && (
              <Step
                key={s.id}
                state={st.convert}
                label={`Convert ${s.label || s.id} → ${to}`}
                note={
                  st.convert === "run" && run.progress?.of
                    ? `${run.progress.step} of ${run.progress.of} steps`
                    : undefined
                }
              />
            )
          );
        })}
        <Step state={st.mix} label={t.kind === "video" ? "Mix and copy the picture" : "Mix"} />
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-s4" aria-hidden>
        <span
          className="block h-1.5 rounded-full bg-a1"
          style={{ width: `${Math.round(fraction(run) * 100)}%` }}
        />
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <span className="mono mr-auto text-[11px] text-t2">
          {[left ? `about ${Math.round(left)} s left` : "", run.host ?? ""]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {error ? (
          <button type="button" className="chip bevel" onClick={onAgain}>
            Revoice again
          </button>
        ) : (
          <button type="button" className="chip bevel" onClick={onStop}>
            <Square size={12} aria-hidden /> Stop
          </button>
        )}
        <button type="button" className="chip bevel" onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}

/** The result (frame 3a): the original (A) and the new take (B) in step, Hear A / Hear B, the sync line, each
 * speaker's line; Revoice again, Show in Gallery, Keep. */
function Result({
  take: t,
  made,
  run,
  scan,
  picks,
  onAgain,
  onShow,
  onClose,
}: {
  take: Take;
  made: Take;
  run: Run;
  scan: Scan | null;
  picks: Record<string, VoicePick>;
  onAgain: () => void;
  onShow: () => void;
  onClose: () => void;
}) {
  const [hear, setHear] = useState<"a" | "b">("b");
  const p = useLinked(2);
  const rep = reportOf(run);
  return (
    <>
      <div className={t.kind === "video" ? "grid grid-cols-2 gap-3" : "flex flex-col gap-2"}>
        <TakeMedia take={t} p={p} i={0} muted={hear !== "a"} mark="A" name="Original" />
        <TakeMedia take={made} p={p} i={1} muted={hear !== "b"} mark="B" name="Revoiced" />
      </div>
      <Controls p={p} d={lengthOf(t)}>
        <Seg
          label="Hear"
          value={hear}
          onChange={setHear}
          options={[
            ["a", "Hear A"],
            ["b", "Hear B"],
          ]}
        />
      </Controls>
      <div className="rvsum">
        <span className="rvok big">
          <Check size={16} strokeWidth={3} aria-hidden />
        </span>
        <span>
          <b>{syncLine(rep)}</b>
          <small>
            {rep?.notes.length
              ? rep.notes.join(" · ")
              : t.kind === "video"
                ? "every line fits its sample length; the video stream is copied"
                : "every line fits its sample length"}
          </small>
        </span>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
        {(scan?.speakers ?? []).map((s, i) => {
          const to = targetName(picks[s.id]);
          return (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-[10px] bg-s3 px-3 py-2 text-[13px]"
              style={{ "--c": colourOf(i) } as React.CSSProperties}
            >
              <i className="rvsw" />
              <span className="min-w-0 flex-1 truncate">
                {to ? `${s.label || s.id} → ${to}` : `${s.label || s.id} kept`}
              </span>
              <span className="mono text-[11px] text-t2">{secs(s.seconds)}</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <span className="mono mr-auto truncate text-[11px] text-t2">
          Made with Revoice · {made.title}
        </span>
        <button type="button" className="chip bevel" onClick={onAgain}>
          Revoice again
        </button>
        <button type="button" className="chip bevel" onClick={onShow}>
          Show in Gallery
        </button>
        <button
          type="button"
          className="key h-9 rounded-xl px-[18px] text-[13px] font-semibold"
          onClick={onClose}
        >
          Keep
        </button>
      </div>
    </>
  );
}
