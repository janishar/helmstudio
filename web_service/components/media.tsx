"use client";
// The media viewer (plan 05-ui "Media viewer"): a take's media, and its full screen: Esc closes, the arrow keys step
// through the list it was opened from, video plays with the native controls.

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Mic,
  MoreHorizontal,
  Pause,
  Play,
  Star,
  X,
} from "lucide-react";
import { clock, safeUrl } from "@/lib/format";
import { thumbOf } from "@/lib/media";
import { coverOf, soundOf } from "@/lib/takes";
import { message, type S } from "@/lib/api";
import { setStarred, useTakes } from "@/lib/take-cache";
import { WavePlayer } from "@/components/create/audio";

type Take = S<"Take">;

/** A take's (or a run output's) image (its thumbnail, already loaded by the lists, painted under it until the full
 * file arrives: API 1.48), video (native controls, its full-size poster until it plays, fetched with Range requests
 * and only its metadata until then) or audio. */
export function Media({
  take: t,
  url,
  alt,
  className,
  style,
  videoRef,
  autoPlay,
  onPlaying,
}: {
  take: Take | S<"RunOutput">;
  url?: string;
  alt?: string;
  className: string;
  style?: React.CSSProperties;
  videoRef?: React.Ref<HTMLVideoElement>;
  autoPlay?: boolean;
  /** the video started (true) or stopped (false) playing */
  onPlaying?: (on: boolean) => void;
}) {
  const label = alt ?? ("title" in t ? t.title : "The take");
  const [loaded, setLoaded] = useState<string>();
  if (t.kind === "image") {
    const thumb = safeUrl(t.thumb_url);
    const under =
      thumb && thumb !== url && loaded !== url
        ? {
            backgroundImage: `url("${thumb}")`,
            backgroundSize: className.includes("object-cover") ? "cover" : "contain",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
          }
        : undefined;
    return (
      <img
        src={url}
        alt={label}
        className={className}
        style={{ ...under, ...style }}
        fetchPriority="high"
        onLoad={() => setLoaded(url)}
      />
    );
  }
  if (t.kind === "video")
    return (
      <video
        ref={videoRef}
        src={url}
        poster={safeUrl(t.video?.poster_url)}
        aria-label={label}
        controls
        playsInline
        preload="metadata"
        autoPlay={autoPlay}
        onPlay={() => onPlaying?.(true)}
        onPause={() => onPlaying?.(false)}
        className={className}
        style={style}
      />
    );
  return <audio src={url} controls className="w-full" />;
}

/** The badge's fill and text by class (styles/tokens.css kind-*). */
const KIND_LOOK = {
  music: { label: "Music", k: "var(--kind-music)", on: "var(--on-kind-music)" },
  sound: { label: "Sound", k: "var(--kind-sound)", on: "var(--on-kind-sound)" },
  voice: { label: "Voice", k: "var(--kind-voice)", on: "var(--on-kind-voice)" },
} as const;

/** The vinyl disc that peeks out of a music cover (the board's .disc). */
const DISC: React.CSSProperties = {
  background:
    "radial-gradient(circle, #e9e2f0 0 14%, #0d0b10 14% 16%, transparent 16%), repeating-radial-gradient(circle, #141018 0 2px, #262030 2px 3px)",
  boxShadow: "-6px 0 14px rgba(0,0,0,.45)",
};

// one card sound at a time: the card's play mark plays its take in place (owner 2026-11-29: "play button on hover is
// misleading as cliking on it doe snot play")
let cardAudio: HTMLAudioElement | null = null;
let cardPlaying: string | null = null;
const cardListeners = new Set<() => void>();
const cardChanged = (id: string | null) => {
  cardPlaying = id;
  cardListeners.forEach((f) => f());
};

function useCardPlaying(id: string) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const f = () => redraw((n) => n + 1);
    cardListeners.add(f);
    return () => {
      cardListeners.delete(f);
      // the last card gone (the page changed): the sound stops with it
      if (cardListeners.size) return;
      cardAudio?.pause();
      cardAudio = null;
      cardPlaying = null;
    };
  }, []);
  return cardPlaying === id;
}

/** The play mark on an audio or video card: shown on hover, and kept while it plays; a click plays or pauses its
 * take in place (a sound through one shared player, a video over its poster: `CardVideo`). */
function CardPlay({ take: t }: { take: Take }) {
  const on = useCardPlaying(t.id);
  const url = safeUrl(t.url);
  const toggle = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (!url) return;
    cardAudio?.pause();
    if (on) return cardChanged(null);
    if (t.kind === "audio") {
      cardAudio = new Audio(url);
      cardAudio.onended = () => cardPlaying === t.id && cardChanged(null);
      void cardAudio.play().catch(() => cardChanged(null));
    }
    cardChanged(t.id);
  };
  // a span, not a button: cards are buttons themselves
  return (
    <span
      role="button"
      tabIndex={url ? 0 : -1}
      aria-label={on ? `Pause ${t.title}` : `Play ${t.title}`}
      aria-pressed={on}
      className={`absolute top-1/2 left-1/2 z-[3] size-9 -translate-1/2 cursor-pointer place-items-center rounded-full bg-t1 text-ground shadow-[0_6px_14px_-4px_rgba(0,0,0,.6)] group-hover:grid ${on ? "grid" : "hidden"}`}
      onClick={toggle}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && toggle(e)}
    >
      {on ? (
        <Pause size={16} className="fill-current" />
      ) : (
        <Play size={16} className="fill-current" />
      )}
    </span>
  );
}

/** A video card's clip, over its poster only while its play mark plays it. */
function CardVideo({ take: t }: { take: Take }) {
  const on = useCardPlaying(t.id);
  if (!on) return null;
  return (
    <video
      src={safeUrl(t.url)}
      autoPlay
      playsInline
      className="absolute inset-0 z-[2] size-full object-cover"
      onEnded={() => cardPlaying === t.id && cardChanged(null)}
      onError={() => cardPlaying === t.id && cardChanged(null)}
    />
  );
}

/** An audio take's look (docs/mock/CreateMusicSound.dc.html frame 7, owner 2026-11-27): music an album cover (its
 * gradient from the prompt, a vinyl disc, the title), sound and voice one glowing orb (sky, amber); with `badge` the
 * kind badge, the length and the play mark on the card's hover (`group`). */
function SoundLook({
  take: t,
  sound,
  className,
  imgClassName,
  badge,
}: {
  take: Take;
  sound: S<"SoundClass">;
  className?: string;
  imgClassName: string;
  badge: boolean;
}) {
  const look = KIND_LOOK[sound];
  const length = t.audio ? clock(t.audio.duration_s) : "";
  const tag = (
    <span
      className={`absolute rounded-md px-1.5 text-[11px] leading-4 font-semibold ${sound === "music" ? "bottom-[22px] left-2" : "top-1.5 right-1.5"}`}
      style={{ background: look.k, color: look.on }}
    >
      {look.label}
    </span>
  );
  return (
    <span className={`relative block ${className ?? ""}`} data-sound={sound}>
      {sound === "music" ? (
        <span
          aria-hidden
          className={`relative block overflow-hidden ${imgClassName}`}
          style={{ background: coverOf(t) }}
        >
          <span
            className={`absolute top-1/2 aspect-square h-[74%] -translate-y-1/2 rounded-full ${badge ? "-right-[15%]" : "-left-[14%]"}`}
            style={DISC}
          />
          {badge && (
            <span className="absolute top-2.5 right-[35%] left-2.5 line-clamp-2 font-display text-[16px] leading-[18px] font-bold text-white [text-shadow:0_1px_3px_rgba(0,0,0,.45)]">
              {t.title}
            </span>
          )}
        </span>
      ) : (
        <span
          aria-hidden
          className={`relative block overflow-hidden ${imgClassName}`}
          style={{
            background: `radial-gradient(55% 75% at 50% 40%, color-mix(in srgb, ${look.k} 22%, transparent), transparent 72%), var(--s1)`,
          }}
        >
          <SoundOrb
            sound={sound}
            className="absolute top-[40%] left-1/2 aspect-square h-[42%] max-h-[50px] -translate-1/2"
          />
        </span>
      )}
      {badge && (
        <>
          {tag}
          {length && (
            <span
              className={`mono absolute text-[11px] leading-4 ${sound === "music" ? "bottom-1.5 left-2 text-white/85" : "right-0 bottom-2.5 left-0 text-center text-[11px] text-[var(--t1b)]"}`}
            >
              {length}
            </span>
          )}
          <CardPlay take={t} />
        </>
      )}
    </span>
  );
}

/** The voice or sound orb (the glowing circle with its mic or wave): a sound tile's centre and, small, the Gallery's
 * word faces (owner, 2026-11-30: "use current icon"). Size it with `className`. */
export function SoundOrb({ sound, className }: { sound: "voice" | "sound"; className?: string }) {
  const look = KIND_LOOK[sound];
  return (
    <span
      aria-hidden
      className={`grid place-items-center rounded-full ${className ?? ""}`}
      style={{
        color: look.on,
        background: `radial-gradient(circle at 34% 30%, color-mix(in srgb, ${look.k} 30%, #fff) 0, ${look.k} 42%, color-mix(in srgb, ${look.k} 45%, #000) 100%)`,
        boxShadow: `0 0 0 6px color-mix(in srgb, ${look.k} 16%, transparent), 0 0 30px 4px color-mix(in srgb, ${look.k} 45%, transparent)`,
      }}
    >
      {sound === "sound" ? (
        <AudioLines strokeWidth={2.2} className="size-2/5" />
      ) : (
        <Mic strokeWidth={2.2} className="size-2/5" />
      )}
    </span>
  );
}

/** A take's or run output's picture in a list: an image's thumbnail, a video's poster with its length and a play
 * mark (the video itself is never fetched here), an audio take's cover or orb by its class, else its kind. */
export function Thumb({
  take: t,
  className,
  imgClassName = "size-full object-cover",
  badge = true,
  noLength,
}: {
  take: Take | S<"RunOutput">;
  className?: string;
  imgClassName?: string;
  /** a video's length and play mark over the poster (false: the caller's label says it) */
  badge?: boolean;
  /** the play mark without the length (the Gallery card puts it in its own corner, Cards 2.3) */
  noLength?: boolean;
}) {
  const { src, length: len } = thumbOf(t);
  const length = noLength ? undefined : len;
  const sound = soundOf(t);
  if (sound)
    return (
      <SoundLook
        take={t as Take}
        sound={sound}
        className={className}
        imgClassName={imgClassName}
        badge={badge}
      />
    );
  // a run output's sound tile with its length (docs/mock/VideoSource.dc.html: an uploaded audio take)
  if (t.kind === "audio")
    return (
      <span className={`relative block ${className ?? ""}`}>
        <span aria-hidden className={`wave block ${imgClassName}`} />
        {badge && length && (
          <span className="mono absolute top-1 left-1 rounded bg-s2/90 px-1 text-[11px] leading-4 text-t1">
            {length}
          </span>
        )}
      </span>
    );
  if (!src)
    return (
      <span
        className={`flex flex-col items-center justify-center gap-1 text-t2 ${className ?? ""}`}
      >
        <ImageOff size={16} aria-hidden />
        {t.kind}
      </span>
    );
  return (
    <span className={`relative block ${className ?? ""}`}>
      <img src={safeUrl(src)} alt="" loading="lazy" decoding="async" className={imgClassName} />
      {badge && length && (
        <span className="mono absolute top-1 left-1 z-[3] flex items-center gap-0.5 rounded bg-s2/90 px-1 text-[11px] leading-4 text-t1">
          <Play size={9} aria-hidden className="fill-current" />
          {length}
        </span>
      )}
      {badge && t.kind === "video" && "url" in t && "title" in t && (
        <>
          <CardVideo take={t as Take} />
          <CardPlay take={t as Take} />
        </>
      )}
    </span>
  );
}

/** The media viewer's full screen (plan 5 "Media viewer"; TakeDialogs G11): the take's name and its place in the list
 * ("12 / 48"), a video's time, the take's menu (⋯ and right-click) and × along the top; Esc closes, the arrow keys
 * step through the list; a video plays at once; a sound plays as Create's stage plays it (cover, waveform, play row).
 * With no list (`onStep` absent) the arrow keys stay the video's own
 * seek. */
export function FullScreen({
  take,
  onClose,
  onStep,
  pos,
  onMenu,
  onStar,
}: {
  take: Take;
  onClose: () => void;
  /** the take starred or unstarred here (★ or S): the list it came from updates */
  onStar?: (t: Take) => void;
  onStep?: (delta: number) => void;
  /** its place in the list it was opened from: "12 / 48" */
  pos?: string;
  /** the take's menu (the ⋯ and a right-click) */
  onMenu?: (e: React.MouseEvent) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  // ★ (G11, alpha.12 row 5): what was set here, else the take's own, else the one known here (a Magic take has none)
  const [mine, setMine] = useState<{ id: string; on: boolean } | null>(null);
  const [starError, setStarError] = useState("");
  const known = useTakes(take.starred === undefined ? [take.id] : [])(take.id);
  const starred = mine?.id === take.id ? mine.on : (take.starred ?? known?.starred ?? false);
  const star = () => {
    const on = !starred;
    setMine({ id: take.id, on });
    setStarError("");
    setStarred(take.id, on)
      .then(onStar)
      .catch((e) => {
        setMine({ id: take.id, on: !on });
        setStarError(message(e));
      });
  };
  useEffect(() => {
    ref.current?.showModal();
    // the dialog itself takes focus, not its first button (a song's first section): Space plays and pauses
    ref.current?.focus();
    // the stage or preview copy behind the dialog stops: one copy of the clip (and its audio) plays
    document.querySelectorAll<HTMLMediaElement>("video, audio").forEach((v) => {
      if (!ref.current?.contains(v)) v.pause();
    });
  }, []);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const tick = () => setAt(v.currentTime);
    v.addEventListener("timeupdate", tick);
    return () => v.removeEventListener("timeupdate", tick);
  }, [take.id]);
  const len = take.video?.duration_s;
  const tc = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-label={take.title}
      onClose={onClose}
      onKeyDown={(e) => {
        if (onStep && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          onStep(e.key === "ArrowLeft" ? -1 : 1);
        } else if (e.key.toLowerCase() === "s" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation(); // the page behind keeps its own S (Split on Magic and Timeline)
          star();
        }
      }}
      onContextMenu={onMenu}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      className="m-0 h-dvh max-h-none w-dvw max-w-none place-items-center bg-black p-0 open:grid backdrop:bg-black"
    >
      {take.kind === "audio" ? (
        // a sound as Create's stage plays it (alpha.12 row 43, TakeDialogs G11): its cover or orb, the waveform with
        // the playhead, play, time, Loop and the sound switch, centred
        <div className="flex max-h-[calc(100dvh-140px)] w-[min(860px,calc(100vw-128px))] flex-col items-center gap-6">
          <Thumb
            take={take}
            badge={false}
            className="aspect-square w-[min(240px,28dvh)] shrink-0"
            imgClassName="size-full rounded-[22px_22px_22px_8px]"
          />
          <WavePlayer
            key={take.id}
            url={safeUrl(take.url)}
            duration={take.audio?.duration_s}
            cues={take.audio?.cues}
            sections={take.audio?.sections}
            space
            autoPlay
            zoomKeys
          />
        </div>
      ) : (
        <Media
          key={take.id}
          take={take}
          url={safeUrl(take.url)}
          videoRef={video}
          autoPlay
          // a video fills the screen (a 448 × 256 clip would play postage-stamp size); an image keeps its own size
          className={
            take.kind === "video"
              ? "h-dvh w-dvw object-contain"
              : "max-h-dvh max-w-dvw object-contain"
          }
        />
      )}
      {/* G11: ‹ › at the sides step through the list, as the arrow keys do */}
      {onStep &&
        ([-1, 1] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-label={d < 0 ? "Previous" : "Next"}
            onClick={() => onStep(d)}
            className={`absolute top-1/2 grid size-9 -translate-y-1/2 place-items-center rounded-full bg-s3/80 text-t1 hover:bg-s3 ${d < 0 ? "left-4" : "right-4"}`}
          >
            {d < 0 ? <ChevronLeft aria-hidden size={18} /> : <ChevronRight aria-hidden size={18} />}
          </button>
        ))}
      <div className="absolute inset-x-0 top-0 flex items-center gap-3 bg-gradient-to-b from-black/70 to-transparent px-4 pt-3 pb-6 text-white">
        <span className="min-w-0 truncate font-display text-title">{take.title}</span>
        {pos && <span className="mono shrink-0 text-meta text-white/70">{pos}</span>}
        <span className="grow" />
        {len != null && (
          <span className="mono shrink-0 text-meta text-white/80" aria-label="Time">
            {tc(at)} / {tc(len)}
          </span>
        )}
        {starError && (
          <span role="alert" className="shrink-0 text-meta text-bad">
            {starError}
          </span>
        )}
        <button
          type="button"
          aria-label={starred ? "Unstar" : "Star"}
          aria-pressed={starred}
          title={starred ? "Unstar · S" : "Star · S"}
          onClick={star}
          className={`grid size-8 place-items-center rounded-lg bg-s3 ${starred ? "text-a1 shadow-[inset_0_0_0_1px_var(--a1)]" : "text-t1"}`}
        >
          <Star aria-hidden size={16} className={starred ? "fill-current" : undefined} />
        </button>
        {onMenu && (
          <button
            type="button"
            aria-label="More"
            aria-haspopup="menu"
            onClick={onMenu}
            className="grid size-8 place-items-center rounded-lg bg-s3 text-t1"
          >
            <MoreHorizontal aria-hidden size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label="Close full screen"
          onClick={() => ref.current?.close()}
          className="grid size-8 place-items-center rounded-lg bg-s3 text-t1"
        >
          <X aria-hidden size={16} />
        </button>
      </div>
    </dialog>
  );
}

/** F opens the take shown full screen while `on` (not while typing or in a dialog). */
export function useFullScreenKey(on: boolean, open: () => void) {
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  });
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        e.key !== "f" ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        el.closest("input, textarea, dialog")
      )
        return;
      openRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);
}
