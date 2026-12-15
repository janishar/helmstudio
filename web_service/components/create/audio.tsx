"use client";
// Speech on the stage (docs/mock/CreateAudio.dc.html): the take's waveform with a playhead, play / pause, the time,
// a scrubber, Loop and the sound switch; and the shared "play one clip at a time" player the voice picker's play
// buttons use.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { clock } from "@/lib/format";
import {
  absPeaks,
  drawWave,
  followDetail,
  peakAt,
  peaksFailed,
  peaksOf as cachedPeaks,
  PEAK_RATE,
  waveAt,
  wavePaths,
  type Col,
  type Peaks,
} from "@/lib/timeline-detail";
import { useWaveLook } from "@/lib/hydrated";
import { followScroll, playerZoomMax, timeX, zoomAbout } from "@/lib/timeline-tools";
import { ErrorNote } from "@/components/kit";
import type { S } from "@/lib/api";
import { Range } from "@/components/range";
import { css, paint } from "@/components/timeline/detail";
import { useItemKeys } from "@/components/item-button";
import { useWheelZoom, ZoomGroup, zoomItems } from "@/components/timeline/tools";

/** How many bars the stage's waveform draws. */
const BARS = 100;

/** Each bar's height (0–1): the loudest sample of its slice of the clip, against the loudest of all. */
export function peaksOf(samples: Float32Array, n = BARS): number[] {
  const per = Math.max(1, Math.floor(samples.length / n));
  const out = Array.from({ length: n }, (_, i) => {
    let m = 0;
    for (let j = i * per; j < Math.min(samples.length, (i + 1) * per); j++)
      m = Math.max(m, Math.abs(samples[j]));
    return m;
  });
  const top = Math.max(...out);
  return top > 0 ? out.map((x) => x / top) : out;
}

/** The clip's bars, once it is fetched and decoded (lib/timeline-detail's cached decoder, keyed by the url); null
 * until then (or where the browser cannot decode); `failed` when the clip could not be fetched or decoded. `p` its
 * peaks, `top` its loudest |x| (the Wave's and the zoomed bars' full height). */
export function usePeaks(url?: string) {
  const [got, setGot] = useState<{ url: string; p: Peaks | null } | null>(null);
  useEffect(() => {
    if (!url || typeof OfflineAudioContext === "undefined") return;
    const read = () => {
      const p = cachedPeaks(url, url, 0);
      if (p || peaksFailed(url)) setGot({ url, p });
    };
    queueMicrotask(read);
    return followDetail(read);
  }, [url]);
  const mine = got && got.url === url ? got : null;
  const bars = useMemo(() => (mine?.p ? peaksOf(absPeaks(mine.p)) : null), [mine]);
  const p = mine?.p ?? null;
  const top = useMemo(() => (p ? Math.max(1e-6, peakAt(p, 0, Infinity)) : 1), [p]);
  return { bars, p, top, failed: !!mine && !mine.p };
}

/** A dialogue's speakers' colours, by first appearance (docs/mock/CreateAudio.dc.html: Mara a2, Jon a1). */
export const cueColor = (cues: S<"AudioCue">[], c: S<"AudioCue">) =>
  [...new Set(cues.map((x) => x.voice_id))].indexOf(c.voice_id) % 2 ? "var(--a1)" : "var(--a2)";

/** A song section's marker rule (RangeBar in the Design System): verse a1, chorus a2, intro and outro the sound
 * colour, bridge the music colour. */
export const sectionColor = (label: string) => {
  const l = label.toLowerCase();
  return l.startsWith("chorus")
    ? "var(--a2)"
    : l.startsWith("intro") || l.startsWith("outro")
      ? "var(--kind-sound)"
      : l.startsWith("bridge")
        ? "var(--kind-music)"
        : "var(--a1)";
};

/** A song's section markers over its waveform (API 1.79 `audio.sections`): a click calls `onPick` (seek, or in
 * Repaint take that section's range). */
export function Sections({
  sections,
  length,
  onPick,
  verb = "Jump to",
}: {
  sections: S<"AudioSection">[];
  length: number;
  onPick: (s: S<"AudioSection">) => void;
  verb?: string;
}) {
  if (!sections.length || !(length > 0)) return null;
  return (
    <div aria-label="Sections" role="group" className="relative h-7 w-full shrink-0">
      {sections.map((c, i) => (
        <button
          key={i}
          type="button"
          title={`${verb} ${c.label}`}
          aria-label={`${c.label}, ${clock(c.start_s)} to ${clock(c.end_s)}`}
          onClick={() => onPick(c)}
          className="mono absolute top-0 h-7 truncate rounded border-t-[3px] bg-[color-mix(in_srgb,var(--s2)_85%,transparent)] px-1.5 text-left text-[11px] text-t1"
          style={{
            left: `${(c.start_s / length) * 100}%`,
            width: `${Math.max(0, ((c.end_s - c.start_s) / length) * 100 - 0.6)}%`,
            borderTopColor: sectionColor(c.label),
          }}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
}

/** Zoom steps ×1.25 (wheelZoom's notch); a zoomed bar is 3 px with a 2 px gap. */
const ZOOM_STEP = 1.25;
const BAR_PX = 5;

/** The stage's player of an audio take: the waveform (Wave or Bars, plan 76; played in the accent, the playhead), then
 * play / pause, "0:03 / 0:07", the scrubber, Loop, the sound switch and the zoom. A dialogue (API 1.32) draws its cues:
 * a marker per line above the waveform (a click seeks to it), and each line's sound in its speaker's colour; a song
 * (API 1.79) its sections the same way. `space`: Space plays and pauses (music and sound, the take menu's "Play
 * Space"). Zoom and follow (§6): ⌘ + wheel or a pinch zooms about the pointer, − / + / Fit and their keys (while the
 * player has focus; `zoomKeys`: always) about the playhead; zoomed, a canvas of the visible span in a native sideways
 * scroller, the playhead kept in the middle while playing until a manual pan; a click on the waveform seeks. */
export function WavePlayer({
  url,
  duration,
  cues,
  nameOf,
  sections,
  space,
  autoPlay,
  zoomKeys,
}: {
  url?: string;
  duration?: number;
  cues?: S<"AudioCue">[];
  /** a cue's speaker ("Mara"), from its voice */
  nameOf?: (voiceId: string) => string;
  sections?: S<"AudioSection">[];
  space?: boolean;
  /** start playing once shown (the take menu's Play) */
  autoPlay?: boolean;
  /** the zoom's keys work without focus (the full-screen viewer) */
  zoomKeys?: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [len, setLen] = useState(duration ?? 0);
  const [loop, setLoop] = useState(false);
  const [muted, setMuted] = useState(false);
  const { bars, p: pk, top, failed: noPeaks } = usePeaks(url);
  const look = useWaveLook();
  const [broken, setBroken] = useState(false);
  // zoom and follow: the scroller's width, the zoom and its scroll; a scroll not set here is a pan, which stops follow
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState(0);
  // the zoom and the px in view it keeps still (null: the playhead)
  const [{ zoom, at: zoomAt }, setZoom] = useState<{ zoom: number; at: number | null }>({
    zoom: 1,
    at: null,
  });
  const [sl, setSl] = useState(0);
  const [focused, setFocused] = useState(false);
  const follow = useRef(true);
  const setTo = useRef(0);
  // the scroll as last seen or set (a zoom out's shrink clamps scrollLeft before the zoom's effect reads it; state lags
  // a fast pinch)
  const scrolled = useRef(0);
  const zoomed = zoom > 1;
  const full = view * zoom;
  const at = len > 0 ? Math.min(1, pos / len) : 0;
  const seek = (t: number) => {
    follow.current = true;
    setPos(t);
    if (ref.current) ref.current.currentTime = t;
  };
  /** zoom to `z` about `x` (px in view; the playhead by default) */
  const zoomTo = (z: number, x?: number) =>
    setZoom({
      zoom: Math.min(playerZoomMax(len, view), Math.max(1, z)),
      at: x ?? null,
    });
  const lineAt = (t: number) => cues?.find((c) => c.start_s <= t && t < c.end_s);
  /** the colour at `t`: its line's speaker or the rule colour in a dialogue, else the accent (Wave) */
  const toneAt = (t: number) => {
    if (!cues?.length) return "var(--a2)";
    const l = lineAt(t);
    return l ? cueColor(cues, l) : "var(--dash)";
  };
  /** a bar's colour and opacity at `t`, as before zoom (Bars) */
  const barLook = (t: number) => {
    const played = pos > 0 && t <= pos;
    return {
      background: cues?.length ? toneAt(t) : played ? "var(--a2)" : "var(--dash)",
      opacity: cues?.length && !played ? 0.55 : 1,
    };
  };
  const toggle = () => {
    const a = ref.current;
    if (a) void (a.paused ? a.play()?.catch(() => undefined) : a.pause());
  };
  const items = zoomItems({
    onZoomOut: () => zoomTo(zoom / ZOOM_STEP),
    onZoomIn: () => zoomTo(zoom * ZOOM_STEP),
    onFit: () => zoomTo(1),
    fitted: !zoomed,
  }).filter((i) => zoomed || i.id !== "zoom.fit");
  useItemKeys(
    items,
    focused || !!zoomKeys,
    "textarea, select, [contenteditable], input:not([type=range])",
  );
  useWheelZoom(box, (k, x) => zoomTo(zoom * k, x));
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setView(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // a new zoom keeps the time under its anchor still, and follows again
  const seen = useRef(1);
  useLayoutEffect(() => {
    const el = box.current;
    const was = seen.current;
    seen.current = zoom;
    if (!el || was === zoom || !(len > 0) || !(view > 0)) return;
    follow.current = true;
    el.scrollLeft = zoomAbout(
      scrolled.current,
      zoomAt ?? timeX(pos, len, view * was) - scrolled.current,
      (view * was) / len,
      (view * zoom) / len,
      0,
    );
    setTo.current = scrolled.current = el.scrollLeft;
  }, [zoom, zoomAt, view, len, pos]);
  // follow: zoomed and playing, the playhead each frame, kept in the middle (stopped at the ends)
  useEffect(() => {
    if (!playing || !zoomed) return;
    let id = 0;
    const tick = () => {
      const a = ref.current;
      const el = box.current;
      if (a && el) {
        setPos(a.currentTime);
        if (follow.current) {
          el.scrollLeft = followScroll(a.currentTime, len, view, zoom);
          setTo.current = scrolled.current = el.scrollLeft;
        }
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, zoomed, len, view, zoom]);
  // Wave: a column a device pixel over the visible span, played at full, the rest at 40%
  useEffect(() => {
    const c = canvas.current;
    if (look !== "wave" || !c || !pk || !(view > 0) || !(len > 0)) return;
    const draw = () => {
      const h = box.current?.clientHeight ?? 0;
      const x = paint(c, view, h);
      if (!x) return;
      const r = window.devicePixelRatio || 1;
      const gain = ((h / 2) * 0.94) / top;
      const tAt = (px: number) => ((sl + px) / full) * len;
      let run: Col[] = [];
      let key = "";
      let x0 = 0;
      const flush = () => {
        const [tone, alpha] = key.split("|");
        if (run.length) drawWave(x, run, h, gain, css(c, tone.slice(4, -1)), 1 / r, x0, +alpha);
        run = [];
      };
      for (let i = 0; i < Math.ceil(view * r); i++) {
        const a = tAt(i / r);
        const b = tAt((i + 1) / r);
        const k = `${toneAt(a)}|${pos > 0 && (a + b) / 2 <= pos ? 1 : 0.4}`;
        if (k !== key) {
          flush();
          key = k;
          x0 = i / r;
        }
        run.push(waveAt(pk, a, b));
      }
      flush();
    };
    draw();
    return followDetail(draw);
  });
  useEffect(() => {
    if (autoPlay) void ref.current?.play()?.catch(() => undefined);
  }, [autoPlay]);
  useEffect(() => {
    if (!space) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        e.key !== " " ||
        e.repeat ||
        t?.closest("input, textarea, select, button, [contenteditable]") ||
        // a full screen open over the stage: Space is its player's alone
        (!ref.current?.closest("dialog") && document.querySelector("dialog[open]"))
      )
        return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  /** a row over the waveform (cues, sections) on the same time-to-x map: zoomed, as wide as the waveform, scrolled */
  const along = (row: React.ReactNode) =>
    zoomed ? (
      <div className="w-full shrink-0 overflow-hidden px-[2px]">
        <div style={{ width: full || `${zoom * 100}%`, marginLeft: -sl }}>{row}</div>
      </div>
    ) : (
      row
    );
  const b0 = Math.floor(sl / BAR_PX);
  return (
    // never taller than its box: in a short stage the waveform gives way (168 px down to 56), its parts never overlap
    // (alpha.12 row 43)
    <div
      tabIndex={-1}
      onFocus={() => setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
      className="flex max-h-full w-full max-w-[860px] flex-col items-center gap-3.5 outline-none"
    >
      <audio
        ref={ref}
        src={url}
        preload="metadata"
        loop={loop}
        muted={muted}
        onLoadedMetadata={(e) =>
          Number.isFinite(e.currentTarget.duration) && setLen(e.currentTarget.duration)
        }
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onPlay={() => {
          follow.current = true;
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setBroken(true)}
      />
      {!!cues?.length &&
        len > 0 &&
        along(
          <div aria-label="Line cues" className="relative h-7 w-full shrink-0">
            {cues.map((c) => {
              const who = nameOf?.(c.voice_id) ?? "";
              return (
                <button
                  key={c.line}
                  type="button"
                  title="Jump to this line"
                  aria-label={`Line ${c.line}${who ? `, ${who}` : ""}, from ${c.start_s.toFixed(1)} s to ${c.end_s.toFixed(1)} s`}
                  onClick={() => seek(c.start_s)}
                  className="mono absolute top-0 h-7 truncate rounded border-t-[3px] bg-[color-mix(in_srgb,var(--s2)_85%,transparent)] px-1.5 text-left text-[11px] text-t1"
                  style={{
                    left: `${(c.start_s / len) * 100}%`,
                    width: `${Math.max(0, ((c.end_s - c.start_s) / len) * 100 - 0.6)}%`,
                    borderTopColor: cueColor(cues, c),
                  }}
                >
                  {c.line} {who}
                </button>
              );
            })}
          </div>,
        )}
      {!!sections?.length &&
        along(<Sections sections={sections} length={len} onPick={(c) => seek(c.start_s)} />)}
      <div
        role="group"
        aria-label="Waveform of the take"
        className="relative h-[168px] min-h-14 w-full shrink rounded-xl bg-s1 px-[2px]"
      >
        {/* a click seeks; ⌘ + wheel zooms; a sideways scroll pans (keys: the zoom group's) */}
        <div
          ref={box}
          onScroll={(e) => {
            const x = e.currentTarget.scrollLeft;
            if (Math.abs(x - setTo.current) > 1) follow.current = false;
            scrolled.current = x;
            setSl(x);
          }}
          onClick={(e) => {
            if (!(full > 0) || !(len > 0)) return;
            const r = e.currentTarget.getBoundingClientRect();
            seek(((e.clientX - r.left + e.currentTarget.scrollLeft) / full) * len);
          }}
          className="h-full overflow-x-auto overflow-y-hidden"
        >
          <div className="relative h-full" style={{ width: `${zoom * 100}%` }}>
            {look === "wave" ? (
              <canvas
                ref={canvas}
                aria-hidden
                className="pointer-events-none absolute top-0"
                style={{ left: sl }}
              />
            ) : !zoomed ? (
              <div className="absolute inset-0 flex items-center gap-[2px]">
                {Array.from({ length: BARS }, (_, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className="min-w-[2px] flex-1 rounded-[2px]"
                    style={{
                      height: `${bars ? Math.max(3, Math.round(bars[i] * 94)) : 3}%`,
                      ...barLook(((i + 0.5) / BARS) * len),
                    }}
                  />
                ))}
              </div>
            ) : (
              Array.from({ length: Math.ceil(view / BAR_PX) + 1 }, (_, k) => {
                const a = (((b0 + k) * BAR_PX) / full) * len;
                const b = (((b0 + k + 1) * BAR_PX) / full) * len;
                const v = pk ? peakAt(pk, a, b) / top : 0;
                return (
                  <span
                    key={b0 + k}
                    aria-hidden
                    className="absolute top-1/2 w-[3px] -translate-y-1/2 rounded-[2px]"
                    style={{
                      left: (b0 + k) * BAR_PX,
                      height: `${Math.max(3, Math.round(v * 94))}%`,
                      ...barLook((a + b) / 2),
                    }}
                  />
                );
              })
            )}
            <span
              aria-hidden
              className="pointer-events-none absolute top-1.5 bottom-1.5 -ml-px w-0.5 rounded-[1px] bg-t1"
              style={{ left: `${at * 100}%` }}
            />
          </div>
        </div>
      </div>
      <div className="flex w-full flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          aria-label={playing ? "Pause" : "Play"}
          onClick={toggle}
          className="grid size-11 place-items-center rounded-full bg-t1 text-ground"
        >
          {playing ? (
            <Pause size={14} aria-hidden className="fill-current" />
          ) : (
            <Play size={14} aria-hidden className="fill-current" />
          )}
        </button>
        <span className="mono min-w-[92px] text-[13px] text-t1">
          {clock(pos)} / {clock(len)}
        </span>
        <label htmlFor="scrub" className="sr-only">
          Scrub the take
        </label>
        <span className="relative flex min-w-0 flex-[1_1_120px] items-center">
          {zoomed && (
            <span
              aria-hidden
              className="absolute top-1/2 -mt-[11px] h-[22px] rounded-md bg-[color-mix(in_srgb,var(--a2)_18%,transparent)]"
              style={{ left: `${full > 0 ? (sl / full) * 100 : 0}%`, width: `${100 / zoom}%` }}
            />
          )}
          <Range
            id="scrub"
            min={0}
            max={len || 0}
            step={0.01}
            value={Math.min(pos, len)}
            onChange={(e) => seek(Number(e.target.value))}
            className="relative w-full accent-a2"
          />
        </span>
        <button
          type="button"
          aria-pressed={loop}
          onClick={() => setLoop((l) => !l)}
          className="chip bevel rounded-field"
        >
          Loop
        </button>
        <button
          type="button"
          aria-label={muted ? "Sound off" : "Volume"}
          aria-pressed={muted}
          title={muted ? "Sound off" : "Sound on"}
          onClick={() => setMuted((m) => !m)}
          className="chip bevel grid w-9 place-items-center rounded-field p-0"
        >
          {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
        </button>
        <ZoomGroup items={items} text={`×${zoom < 2 ? +zoom.toFixed(1) : Math.round(zoom)}`} />
      </div>
      {broken ? (
        <ErrorNote>
          This take&apos;s sound could not be played. Reload the page to try again.
        </ErrorNote>
      ) : (
        noPeaks && <ErrorNote>The waveform could not be drawn; the take may still play.</ErrorNote>
      )}
    </div>
  );
}

/** One clip at a time: `toggle(id, url)` plays it (stopping any other) or stops it; `playing` is its id. */
export function usePlayer() {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => ref.current?.pause(), []);
  const toggle = useCallback(
    (id: string, url: string) => {
      ref.current?.pause();
      if (playing === id) return setPlaying(null);
      const a = new Audio(url);
      a.onended = () => setPlaying((p) => (p === id ? null : p));
      ref.current = a;
      setPlaying(id);
      void a.play()?.catch(() => setPlaying((p) => (p === id ? null : p)));
    },
    [playing],
  );
  return { playing, toggle };
}

/** The waveform of a clip in a box (the variation card's and the Repaint stage's; `wb` in the Design System): Wave
 * (plan 76) or a2 bars on s1, as tall as the clip is loud, flat while it loads. */
export function Bars({
  url,
  n = 60,
  className = "h-[74px]",
  lit,
}: {
  url?: string;
  n?: number;
  className?: string;
  /** the part in the accent, as shares of the clip (Repaint's range); the rest dimmed */
  lit?: [number, number];
}) {
  const { bars, p, top } = usePeaks(url);
  const look = useWaveLook();
  if (look === "wave") {
    // Wave: n × 5 columns, the outside of `lit` at 35%; nothing while it loads
    const N = n * 5;
    const len = p ? p.len / PEAK_RATE : 0;
    const cols: Col[] = p
      ? Array.from({ length: N }, (_, i) => waveAt(p, (i / N) * len, ((i + 1) / N) * len))
      : [];
    const [i0, i1] = lit ? [Math.round(lit[0] * N), Math.round(lit[1] * N)] : [0, N];
    const part = (a: number, b: number, dim?: boolean) => {
      const [peak, rms] = wavePaths(cols.slice(a, b), 100, 47 / top, a);
      return (
        <g opacity={dim ? 0.35 : undefined}>
          <path d={peak} fill="color-mix(in srgb, var(--a2) 60%, #000)" />
          <path d={rms} fill="color-mix(in srgb, var(--a2) 70%, #fff)" />
        </g>
      );
    };
    return (
      <div aria-hidden className={`flex rounded-xl bg-s1 px-[2px] ${className}`}>
        {p && (
          <svg
            viewBox={`0 0 ${N} 100`}
            preserveAspectRatio="none"
            shapeRendering="crispEdges"
            className="block h-full min-w-0 flex-1"
          >
            {i0 > 0 && part(0, i0, true)}
            {part(i0, i1)}
            {i1 < N && part(i1, N, true)}
          </svg>
        )}
      </div>
    );
  }
  return (
    <div
      aria-hidden
      className={`flex items-center gap-[2px] rounded-xl bg-s1 px-[2px] ${className}`}
    >
      {Array.from({ length: n }, (_, i) => {
        const b = bars ? bars[Math.floor((i / n) * bars.length)] : 0;
        return (
          <span
            key={i}
            className="min-w-[2px] flex-1 rounded-[2px] bg-a2"
            style={{
              height: `${Math.max(4, Math.round(b * 94))}%`,
              opacity: lit && ((i + 0.5) / n < lit[0] || (i + 0.5) / n > lit[1]) ? 0.35 : 1,
            }}
          />
        );
      })}
    </div>
  );
}

/** One of Sound's variations on the stage (docs/mock/CreateMusicSound.dc.html frame 4, Variations in the Design
 * System): a play disc, "seed 42 · 0:06", kept; the waveform. A click keeps it in the strip (again: not kept); its
 * right-click menu is the take's. */
export function VariationCard({
  url,
  label,
  kept,
  playing,
  onPlay,
  onKeep,
  onMenu,
}: {
  url?: string;
  label: string;
  kept: boolean;
  playing: boolean;
  onPlay: () => void;
  onKeep: () => void;
  onMenu?: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={kept}
      aria-label={`Variation, ${label}${kept ? ", kept" : ""}`}
      title={kept ? "Kept in the strip; click to let it go" : "Click to keep it in the strip"}
      onClick={onKeep}
      onKeyDown={(e) => {
        if (e.key === "Enter") onKeep();
      }}
      onContextMenu={onMenu}
      className={`flex cursor-pointer flex-col gap-2 border-2 bg-s1 p-3 text-left ${kept ? "border-a2" : "border-transparent"}`}
      style={{ borderRadius: "14px 14px 14px 6px" }}
    >
      <span className="mono flex items-center gap-2 text-[11px] text-t2">
        <button
          type="button"
          aria-label={playing ? `Pause ${label}` : `Play ${label}`}
          onClick={(e) => {
            e.stopPropagation();
            onPlay();
          }}
          className="grid size-8 shrink-0 place-items-center rounded-full bg-t1 text-ground"
        >
          {playing ? (
            <Pause size={12} aria-hidden className="fill-current" />
          ) : (
            <Play size={12} aria-hidden className="fill-current" />
          )}
        </button>
        {label}
        {kept && <span className="ml-auto text-a2">kept</span>}
      </span>
      <Bars url={url} />
    </div>
  );
}
