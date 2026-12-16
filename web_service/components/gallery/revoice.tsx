"use client";
// Revoice (plan 47 phases 1 and 2, API 1.122 and 1.123; docs/mock/Revoice.dc.html frames 1, 2, 3 and 5; RevoiceDialog):
// the dialog of a Gallery take, a Magic shot's shown take (`at.board`: the speakers guessed from its tied dialogue, the
// board's characters' voices first, Run posts the board run) or a Timeline clip's take. Find speakers runs as it opens (POST …/speakers, then GET until ready or failed; a kept scan is ready at
// once); the take plays at the top (All, Dialogue, Background: the scan's stems, never takes); a row per speaker with
// its strip, a play button for its spans and its Voice pick (a library voice with a clip, Any take… with a trim, or
// Keep as is); Other sound rows (Give to ›) and Both speak kept as they are; the background level; Run (POST
// …/revoice) with its estimate. Then the steps from the run's phases, Stop; the new take next to the original, A / B
// in step, the sync line from its report. Phase 2: a span drawn on a speaker's strip by dragging, its edges moved
// (that speaker's `spans` sent), and Speakers under More (Auto, 1 to 8: a new scan with `max_speakers`).
import { useHostLabel } from "@/components/create/memory-chip";
import { Fragment, useEffect, useRef, useState } from "react";
import { Check, Mic, Pause, Play, Square, TriangleAlert } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { CompareView } from "@/components/create/compare";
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
  REVOICE_WORKFLOWS,
  KEEP,
  MAX_PART_S,
  colourOf,
  dbText,
  drawSpan,
  estimate,
  guessPicks,
  lengthOf,
  levelText,
  moveEdge,
  needsConsent,
  noClip,
  phaseStates,
  pickText,
  reportOf,
  revoiceRequest,
  runOff,
  secs,
  spanSeconds,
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

/** API 1.122: the revoice workflows studio answers (never listed: asked for one by one); null while unknown. */
export function useRevoiceFlows(): string[] | null {
  const [flows, setFlows] = useState<string[] | null>(null);
  useEffect(() => {
    let stop = false;
    Promise.all(
      REVOICE_WORKFLOWS.map((id) =>
        api
          .GET("/v1/studio/workflows/{workflow_id}", { params: { path: { workflow_id: id } } })
          .then(
            (r) => (r.data ? id : null),
            () => null,
          ),
      ),
    ).then((ids) => !stop && setFlows(ids.filter((id): id is string => id !== null)));
    return () => void (stop = true);
  }, []);
  return flows;
}

/** Where the dialog is opened from (absent: the Gallery). */
export type RevoiceAt = {
  /** API 1.123, Magic: the scan's `board_id` and `block` (the guesses) */
  board?: { board_id: string; block: string };
  /** the head's place ("The Lost Lamb · Shot 1"); absent: "Gallery · <the take's title>" */
  place?: string;
  /** the board's characters' voices (ids), listed first under Characters */
  characters?: string[];
  /** posts the run and answers its id (Magic's board run); absent: the take route */
  start?: (body: S<"RevoiceRequest">) => Promise<string>;
};

const play = (m: HTMLMediaElement | null) => void m?.play?.()?.catch?.(() => undefined);

/** Media elements played in step: the first leads (its time is shown), the others follow it; `queue` plays only
 * those spans of the lead, then stops. */
export function useLinked(n: number) {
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
export function Controls({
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

/** A segmented control (the board's .seg). `off`: options turned off, each with its reason as the tooltip. */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  off,
  className = "",
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  off?: Partial<Record<T, string>>;
  className?: string;
}) {
  return (
    <div className={`seg ${className}`} role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          aria-disabled={off?.[v] ? true : undefined}
          title={off?.[v]}
          onClick={() => !off?.[v] && onChange(v)}
        >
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
 * `onShow`: Show in Gallery (selects it; absent: no such button). */
export function RevoiceDialog({
  take: t,
  at,
  onClose,
  onMade,
  onShow,
}: {
  take: Take;
  at?: RevoiceAt;
  onClose: () => void;
  onMade: (made: Take) => void;
  onShow?: (made: Take) => void;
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
  // API 1.123: spans drawn or moved by hand, per speaker; the Speakers hint (0: Auto); More open
  const [spans, setSpans] = useState<Record<string, Span[]>>({});
  const [hint, setHint] = useState(0);
  const voices = useVoices();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  // Find speakers: once on open, again with a Speakers hint (a new scan: the picks start over)
  const boardId = at?.board?.board_id;
  const block = at?.board?.block;
  const seq = useRef(0);
  useEffect(() => {
    const n = ++seq.current;
    const now = () => alive.current && seq.current === n;
    const path = {
      params: {
        path: { take_id: t.id },
        ...(boardId && block ? { query: { board_id: boardId, block } } : {}),
      },
    };
    void (async () => {
      try {
        let s = await ok(
          api.POST("/v1/studio/takes/{take_id}/speakers", {
            ...path,
            body: hint ? { max_speakers: hint } : {},
          }),
        );
        while (now() && s.state === "scanning") {
          await sleep(1000);
          s = await ok(api.GET("/v1/studio/takes/{take_id}/speakers", path));
        }
        if (!now()) return;
        setPicks({});
        setGives({});
        setSpans({});
        setScan(s);
      } catch (e) {
        if (now()) setScanError(message(e));
      }
    })();
  }, [t.id, boardId, block, hint]);
  const again = (n: number) => {
    if (n === hint) return;
    setScan(null);
    setScanError("");
    setHint(n);
  };

  const ready = scan?.state === "ready" ? scan : null;
  // API 1.123: a Magic scan's guesses are the picks it starts on (once the voices are read)
  const [guessed, setGuessed] = useState<Scan | null>(null);
  if (ready && voices && guessed !== ready) {
    setGuessed(ready);
    setPicks((p) => ({ ...guessPicks(ready, voices), ...p }));
  }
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
      const body = revoiceRequest(ready, picks, gives, bg, consent, spans);
      const run = at?.start
        ? await ok(
            api.GET("/v1/studio/runs/{run_id}", {
              params: { path: { run_id: await at.start(body) } },
            }),
          )
        : await ok(
            api.POST("/v1/studio/takes/{take_id}/revoice", {
              params: { path: { take_id: t.id } },
              body,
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
  // TakeDialogs G16: Revoice and the take's name, one 1040 × 760 dialog for every stage
  const heading = (
    <span className="flex min-w-0 items-baseline gap-2">
      <span>Revoice</span>
      <span className="mono truncate text-meta font-normal text-t2">
        {at?.place ?? t.title} · {secs(d)}
      </span>
    </span>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={result ? "Revoiced" : "Revoice"}
      heading={heading}
      width="w-[min(94vw,1040px)]"
    >
      {/* the footers bleed to the dialog edge (.mfoot -20px): the pane reaches into the padding so nothing scrolls */}
      <div className="-mx-5 -mb-5 flex max-h-[min(80vh,640px)] flex-col gap-3 overflow-y-auto px-5 pb-5">
        {stage.at === "result" ? (
          <Result
            take={t}
            made={stage.made}
            run={stage.run}
            scan={ready}
            picks={picks}
            onAgain={() => setStage({ at: "picks" })}
            onShow={onShow && (() => onShow(stage.made))}
            onClose={onClose}
          />
        ) : stage.at === "running" ? (
          <>
            <Top take={t} scan={ready} />
            {ready && (
              <Speakers
                take={t}
                scan={ready}
                picks={picks}
                gives={gives}
                spans={spans}
                bg={bg}
                voices={voices}
                characters={[]}
                name={name}
                run={stage.run}
              />
            )}
            <Running
              run={stage.run}
              error={stage.error}
              onStop={() => stop(stage.run)}
              onAgain={() => setStage({ at: "picks" })}
              onClose={onClose}
            />
          </>
        ) : (
          <>
            <Top take={t} scan={ready} />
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
                spans={spans}
                bg={bg}
                voices={voices}
                characters={at?.characters ?? []}
                name={name}
                onSpans={(id, sp) => setSpans((x) => ({ ...x, [id]: sp }))}
                onPick={(id, p) => setPicks((x) => ({ ...x, [id]: p }))}
                onAnyTake={setChoosing}
                onGive={(to) =>
                  // G16: one Other lane; its pick gives every other sound
                  setGives(to ? Object.fromEntries(ready.others.map((_, i) => [i, to])) : {})
                }
                onBg={setBg}
              />
            )}
            {error && <ErrorNote>{error}</ErrorNote>}
            {(!scan || ready) && (
              // G16's footer: Speakers · Auto ▾ (a new scan with that count), the consent (open point 11 a: one plain
              // sentence that says what it consents to), the estimate, Cancel, Run
              <div className="mfoot flex-wrap">
                <button
                  type="button"
                  className="chip h-chip-sm"
                  aria-haspopup="menu"
                  onClick={(e) =>
                    openMenu(e, {
                      title: "Speakers",
                      items: ["Auto", ...Array.from({ length: 8 }, (_, i) => String(i + 1))].map(
                        (label, n) => ({
                          label,
                          checked: hint === n,
                          onPick: () => again(n),
                        }),
                      ),
                    })
                  }
                >
                  <span className="text-t2">Speakers</span>
                  {hint ? hint : "Auto"} ▾
                </button>
                {needsConsent(picks) && (
                  <label className="flex items-center gap-2 text-ui">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="size-4 accent-a1"
                    />
                    I have the right to clone this voice
                  </label>
                )}
                <span className="grow" />
                {why && <span className="mfoot-st text-warn">{why}</span>}
                {ready && <span className="mfoot-st">{estimate(d)}</span>}
                <button type="button" className="ghost h-key" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="key"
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

/** The take at the top (G16): its picture on the left (a video), All, Dialogue and Background (the scan's stems, in
 * step with the picture; greyed until the scan has them) over the player on the right. */
function Top({ take: t, scan }: { take: Take; scan: Scan | null }) {
  const [hear, setHear] = useState<"all" | "dialogue" | "background">("all");
  const p = useLinked(2);
  const stem = scan?.stems
    ? safeUrl(hear === "dialogue" ? scan.stems.dialogue_url : scan.stems.background_url)
    : undefined;
  return (
    <div className="rvtop">
      <TakeMedia take={t} p={p} i={0} muted={hear !== "all"} name={t.title} />
      {hear !== "all" && stem && <audio ref={p.ref(1)} src={stem} preload="auto" />}
      <div className="flex min-w-0 flex-1 flex-col justify-end gap-3">
        <div className="seg w-fit" role="group" aria-label="Hear">
          {(
            [
              ["all", "All"],
              ["dialogue", "Dialogue"],
              ["background", "Background"],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              aria-pressed={hear === v}
              disabled={v !== "all" && !scan?.stems}
              onClick={() => (p.stop(), setHear(v))}
            >
              {l}
            </button>
          ))}
        </div>
        <Controls p={p} d={lengthOf(t)} />
      </div>
    </div>
  );
}

/** "0:10": a ruler mark. */
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

/** The time ruler over the lanes (G16): up to 7 marks on a round step. */
function Ruler({ d, run }: { d: number; run?: boolean }) {
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((x) => d / x <= 6) ?? 600;
  const marks = Array.from({ length: Math.floor(d / step) + 1 }, (_, i) => i * step);
  return (
    <div className={run ? "rvln run rul" : "rvln rul"} aria-hidden>
      <span />
      <span className="rvrt">
        {marks.map((i) => (
          <span key={i} style={{ left: `${(100 * i) / (d || 1)}%` }}>
            {mmss(i)}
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

/** A step's mark in a running lane: ticked, a small spinner or a dot. */
const StateMark = ({ state }: { state: StepState }) => (
  <span
    className="st"
    aria-label={state === "done" ? "Done" : state === "run" ? "Running" : "Waiting"}
  >
    {state === "done" ? (
      <Check size={15} aria-hidden />
    ) : state === "run" ? (
      <span className="rvspin sm" aria-hidden />
    ) : (
      <span className="rvdot" aria-hidden />
    )}
  </span>
);

/** One lane (G16): its swatch (plays its spans), name and seconds; its strip; its pick; while running, its state. */
function Lane({
  label,
  colour,
  meta,
  play,
  title,
  className = "",
  children,
  pick,
  state,
}: {
  label: string;
  colour: string;
  meta?: string;
  play?: React.ReactNode;
  title?: string;
  className?: string;
  children: React.ReactNode;
  pick: React.ReactNode;
  state?: StepState;
}) {
  return (
    <div
      className={`rvln ${state ? "run" : ""} ${className}`}
      aria-label={label}
      title={title}
      style={{ "--c": colour } as React.CSSProperties}
    >
      <span className="nm">
        {play ?? <i className="rvsw" aria-hidden />}
        <b>{label}</b>
        {meta && <small>{meta}</small>}
      </span>
      {children}
      <span className="pk">{pick}</span>
      {state && <StateMark state={state} />}
    </div>
  );
}

/** API 1.123: a speaker's strip edited by hand: drag on it to draw a span, drag a span's edge (or arrow keys on it)
 * to move it. */
function EditStrip({
  label,
  spans,
  d,
  onChange,
}: {
  label: string;
  spans: Span[];
  d: number;
  onChange: (sp: Span[]) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [draft, setDraft] = useState<Span | null>(null);
  const at = (x: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(d, ((x - r.left) / (r.width || 1)) * d));
  };
  // a drag: window events until the pointer is up
  const drag = (move: (t: number) => void, up: (t: number) => void) => {
    const mv = (e: PointerEvent) => move(at(e.clientX));
    const end = (e: PointerEvent) => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", end);
      up(at(e.clientX));
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", end);
  };
  const edge = (i: number, e: "start" | "end") => (
    <span
      role="slider"
      tabIndex={0}
      className={`eg ${e}`}
      aria-label={`${label} span ${i + 1} ${e}`}
      aria-valuemin={0}
      aria-valuemax={d}
      aria-valuenow={spans[i][e]}
      aria-valuetext={secs(spans[i][e])}
      onPointerDown={(ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        drag(
          (t) => onChange(moveEdge(spans, i, e, t, d)),
          (t) => onChange(moveEdge(spans, i, e, t, d)),
        );
      }}
      onKeyDown={(ev) => {
        if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
        ev.preventDefault();
        const by = (ev.key === "ArrowLeft" ? -0.1 : 0.1) * (ev.shiftKey ? 10 : 1);
        onChange(moveEdge(spans, i, e, spans[i][e] + by, d));
      }}
    />
  );
  return (
    <span
      ref={ref}
      className="rvs ed"
      role="group"
      aria-label={`${label}'s spans`}
      title="Drag to draw a span; drag its edges to move them"
      onPointerDown={(ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        const a = at(ev.clientX);
        setDraft({ start: a, end: a });
        drag(
          (t) => setDraft({ start: Math.min(a, t), end: Math.max(a, t) }),
          (t) => {
            setDraft(null);
            const next = drawSpan(spans, a, t, d);
            if (next !== spans) onChange(next);
          },
        );
      }}
    >
      {spans.map((sp, i) => (
        <i key={i} className="sp" style={spanStyle(sp, d)}>
          {edge(i, "start")}
          {edge(i, "end")}
        </i>
      ))}
      {draft && <i className="sp dr" style={spanStyle(draft, d)} />}
    </span>
  );
}

/** The lanes (G16): a speaker per lane with its strip (drawn and moved by hand) and Voice pick; Other (every sound
 * not found as speech) with its Give to; Both (where two speak: kept as it is); the background's level. A lane's
 * swatch plays its spans of the take. With `run` the picks are read only and each lane shows its step's state. */
function Speakers({
  take: t,
  scan,
  picks,
  gives,
  spans,
  bg,
  voices,
  characters,
  name,
  run,
  onSpans,
  onPick,
  onAnyTake,
  onGive,
  onBg,
}: {
  take: Take;
  scan: Scan;
  picks: Record<string, VoicePick>;
  gives: Record<number, string>;
  spans: Record<string, Span[]>;
  bg: number;
  voices: ReturnType<typeof useVoices>;
  characters: string[];
  name: (s: S<"ScanSpeaker">) => string;
  /** Running: the lanes read only, each with its step's state */
  run?: Run;
  onSpans?: (id: string, sp: Span[]) => void;
  onPick?: (id: string, p: VoicePick) => void;
  onAnyTake?: (id: string) => void;
  onGive?: (to: string | null) => void;
  onBg?: (db: number) => void;
}) {
  const d = scan.duration_s ?? lengthOf(t);
  const st = run ? phaseStates(run) : null;
  // the lanes' play: the dialogue stem when there is one (the speaker alone), else the take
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
        <Square size={8} aria-hidden fill="currentColor" />
      ) : (
        <Play size={9} aria-hidden fill="currentColor" />
      )}
    </button>
  );
  const voiceMenu = (e: React.MouseEvent, s: S<"ScanSpeaker">) => {
    if (!onPick || !onAnyTake) return;
    const cur = picks[s.id] ?? KEEP;
    const row = (v: NonNullable<typeof voices>[number], character: boolean): Item => {
      const c = v.voice?.clip;
      return {
        id: "revoice.voice",
        label: v.name,
        meta: c ? secs(c.out - c.in) : "no clip",
        off: c ? undefined : noClip(v.name),
        checked: "voice_id" in cur && cur.voice_id === v.id,
        onPick: () => onPick(s.id, { voice_id: v.id, name: v.name, character }),
      };
    };
    // API 1.123 (frame 1b): the board's characters' voices first, under Characters (one with no clip kept, greyed
    // with its reason); then only the library voices with a clip (owner, 2026-11-30: "small and searchable")
    const chars = (voices ?? []).filter((v) => characters.includes(v.id));
    const lib = (voices ?? [])
      .filter((v) => !characters.includes(v.id) && v.voice?.clip)
      .map((v) => row(v, false));
    openMenu(e, {
      title: `Voice for ${name(s)}`,
      find: { label: "Search voices", what: "voices" },
      items: [
        ...(chars.length
          ? [{ label: "Characters", heading: true }, ...chars.map((v) => row(v, true))]
          : []),
        { label: "Library voices", heading: true },
        ...(voices === null
          ? [{ label: "Reading your voices", off: "Reading your voices" }]
          : lib.length
            ? lib
            : [{ label: "No voices with a clip", off: "Save or design a voice in Create" }]),
        "-",
        {
          id: "revoice.any_take",
          label: "Any take…",
          meta: "audio, or a video's sound",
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
  const to = scan.speakers.find((s) => s.id === gives[0]);
  const giveMenu = (e: React.MouseEvent) =>
    onGive &&
    openMenu(e, {
      title: "Give the sound to",
      items: [
        ...scan.speakers.map((s) => ({
          id: "revoice.give",
          label: name(s),
          checked: to?.id === s.id,
          onPick: () => onGive(s.id),
        })),
        "-",
        {
          id: "revoice.give_keep",
          label: "Keep as is",
          checked: !to,
          onPick: () => onGive(null),
        },
      ],
    });
  const sum = (sp: Span[]) => sp.reduce((a, o) => a + o.end - o.start, 0);
  /** a pick's chip: the name and ▾ (G16), read only while running */
  const chip = (
    label: string,
    aria: string,
    onClick: (e: React.MouseEvent) => void,
    bad?: boolean,
  ) => (
    <button
      type="button"
      className={bad ? "rvp bad" : "rvp"}
      aria-label={aria}
      aria-haspopup="menu"
      disabled={!!run}
      onClick={onClick}
    >
      <span>{label}</span>
      {!run && <small aria-hidden>▾</small>}
    </button>
  );
  return (
    <div className="flex flex-col gap-1.5">
      <audio ref={p.ref(0)} src={src} preload="auto" onTimeUpdate={p.onTime} onEnded={p.stop} />
      <Ruler d={d} run={!!run} />
      {scan.speakers.map((s, i) => {
        const pick = picks[s.id] ?? KEEP;
        const [label] = pickText(pick);
        const part = "take_id" in pick ? pick : null;
        const bad = "voice_id" in pick ? pick.bad : undefined;
        const own = spans[s.id] ?? s.spans;
        return (
          <div key={s.id} className="flex flex-col gap-1.5">
            <Lane
              label={name(s)}
              colour={colourOf(i)}
              meta={secs(spans[s.id] ? spanSeconds(own) : s.seconds)}
              play={playBtn(s.id, name(s), own)}
              pick={chip(label, `Voice for ${name(s)}`, (e) => voiceMenu(e, s), !!bad)}
              state={st ? ("keep" in pick ? "done" : st.convert) : undefined}
            >
              {run || !onSpans ? (
                <Strip spans={own} d={d} />
              ) : (
                <EditStrip label={name(s)} spans={own} d={d} onChange={(sp) => onSpans(s.id, sp)} />
              )}
            </Lane>
            {bad && <p className="rvbad">{bad}.</p>}
            {part && !run && onPick && (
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
        <Lane
          label="Other"
          colour="#aaa"
          meta={secs(sum(scan.others))}
          title="Not found as speech"
          play={playBtn("o", "the other sounds", scan.others)}
          pick={chip(to ? name(to) : "Keep as is", "Give to", giveMenu)}
          state={st?.mix}
        >
          <Strip spans={scan.others} d={d} />
        </Lane>
      )}
      {scan.overlaps.length > 0 && (
        <Lane
          label="Both"
          colour="var(--bad)"
          meta={secs(sum(scan.overlaps))}
          title="Where both speak"
          className="ovl"
          pick={
            <span className="rvkeep">
              <TriangleAlert size={14} aria-hidden />
              Kept as is
            </span>
          }
          state={st?.mix}
        >
          <Strip spans={scan.overlaps} d={d} />
        </Lane>
      )}
      <Lane
        label="Background"
        colour="var(--s5)"
        title={levelText(scan.background_db)}
        pick={<span className="mono text-[12px]">{dbText(bg)}</span>}
        state={st?.separate}
      >
        <Range
          aria-label="Background level"
          min={-24}
          max={6}
          step={1}
          value={bg}
          disabled={!!run || !onBg}
          onChange={(e) => onBg?.(Number(e.target.value))}
          className="min-w-0 flex-1 accent-a1"
        />
      </Lane>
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
export function Step({ state, label, note }: { state: StepState; label: string; note?: string }) {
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

/** Running (G16): the lanes show each step (above); the footer the bar, "20 s left · host", Stop and Close (it keeps
 * running); a failed run its reason and Revoice again. */
function Running({
  run,
  error,
  onStop,
  onAgain,
  onClose,
}: {
  run: Run;
  error?: string;
  onStop: () => void;
  onAgain: () => void;
  onClose: () => void;
}) {
  const hostLabel = useHostLabel();
  const left = run.progress?.eta_s;
  return (
    <>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        <span className="block h-1.5 w-[200px] overflow-hidden rounded-full bg-s4" aria-hidden>
          <span
            className="block h-1.5 rounded-full bg-a1"
            style={{ width: `${Math.round(fraction(run) * 100)}%` }}
          />
        </span>
        <span className="mfoot-st">
          {[left ? `${Math.round(left)} s left` : "", run.host ? hostLabel(run.host) : ""]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="grow" />
        {error ? (
          <button type="button" className="ghost h-key" onClick={onAgain}>
            Revoice again
          </button>
        ) : (
          <button type="button" className="ghost h-key" onClick={onStop}>
            Stop
          </button>
        )}
        <button type="button" className="ghost h-key" onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}

/** The result (G16, per G13): the original (A) and the new take (B) in step, Hear A / Hear B; what each speaker
 * became and the sync in one line; Revoice again, Show in Gallery, Done. */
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
  onShow?: () => void;
  onClose: () => void;
}) {
  const [hear, setHear] = useState<"a" | "b">("b");
  const p = useLinked(2);
  const rep = reportOf(run);
  return (
    <>
      {t.kind === "video" ? (
        // G16's result per G13: Wipe or Side by side, Hear A / Hear B
        <div className="flex h-[min(52vh,440px)] flex-col">
          <CompareView a={t} b={made} aLabel="Original" bLabel="Revoiced" hear />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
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
        </>
      )}
      {/* G16: what each speaker became and the sync, one line */}
      <p className="mono m-0 flex flex-wrap gap-x-1.5 text-[12px] text-t2">
        {(scan?.speakers ?? []).map((s) => {
          const to = targetName(picks[s.id]);
          return (
            <Fragment key={s.id}>
              <span>{to ? `${s.label || s.id} → ${to}` : `${s.label || s.id} kept`}</span>
              <span aria-hidden>·</span>
            </Fragment>
          );
        })}
        <span title={rep?.notes.join(" · ") || undefined}>{syncLine(rep)}</span>
      </p>
      <div className="mfoot">
        <button type="button" className="ghost h-key" onClick={onAgain}>
          Revoice again
        </button>
        {onShow && (
          <button type="button" className="ghost h-key" onClick={onShow}>
            Show in Gallery
          </button>
        )}
        <span className="grow" />
        <button type="button" className="key" onClick={onClose}>
          Done
        </button>
      </div>
    </>
  );
}
