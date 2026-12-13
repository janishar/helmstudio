"use client";
// The player (MagicBoard frame 1; plan 62 S5): docked at the side panel's top while it is open, else floating: small,
// dragged by its bar, resized at its corner, shrunk to a bar. It plays
// the board through the Timeline's player (lib/timeline-preview.ts) on the board as a sequence (lib/magic.ts
// toSequence); phase B's fake takes have no files, so the stage shows the shot's picture under the playhead. API 1.112:
// the stage has the canvas's shape and each take fills it by the board's fit; a video plays by its seconds, so a take
// at another fps is retimed.
import { useEffect, useRef, useState } from "react";
import { PanelRight, Pause, PictureInPicture2, Play, SkipBack, SkipForward } from "lucide-react";
import { clock, duration, objectFit, shown, type Doc, type Takes } from "@/lib/magic";
import { pictures, playable } from "@/lib/magic-play";
import { Preview } from "@/lib/timeline-preview";
import type { S } from "@/lib/api";

export type PlayerApi = {
  play: (from?: number) => void;
  pause: () => void;
  seek: (f: number) => void;
};

/** The player full screen, or back. */
function toggleFull(el: HTMLElement | null) {
  if (!el) return;
  if (document.fullscreenElement) return void document.exitFullscreen().catch(() => undefined);
  // the window filled instead when the browser refuses (an embedded browser can swallow requestFullscreen)
  if (el.classList.contains("fp-max")) return el.classList.remove("fp-max");
  // filled unless it truly covers the screen: an embedded browser can accept requestFullscreen and show nothing bigger
  const fill = () => {
    const r = el.getBoundingClientRect();
    if (document.fullscreenElement && r.width >= innerWidth - 4 && r.height >= innerHeight - 4)
      return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    el.classList.add("fp-max");
  };
  // the request may never settle (an embedded browser): look 0.4 s on whatever it did
  void el.requestFullscreen?.().catch(() => undefined);
  setTimeout(fill, 400);
}

export function Player({
  doc,
  takes,
  frame,
  onFrame,
  onPlaying,
  apiRef,
  docked = false,
  onPlace,
  fills,
  fillUrls,
}: {
  /** API 1.168: each slowed shot's fill versions (the ready current one plays 1:1) and their signed links */
  fills?: Record<string, S<"SlowmoFill">[]>;
  fillUrls?: Record<string, string | undefined>;
  doc: Doc;
  takes: Takes;
  frame: number;
  onFrame: (f: number) => void;
  onPlaying: (p: boolean) => void;
  apiRef: React.RefObject<PlayerApi | null>;
  /** at the side panel's top (S5), not floating */
  docked?: boolean;
  /** while the side panel is open: docked, Float (PictureInPicture2) floats it; floating, Dock puts it back */
  onPlace?: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // full screen (MagicBoard frame 1): ⛶ or F; Esc (the browser's) comes back
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      // Esc leaves the window-filling fallback (the browser's own full screen handles its Esc itself)
      if (e.key === "Escape" && root.current?.classList.contains("fp-max"))
        return root.current.classList.remove("fp-max");
      if (e.key !== "f" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t?.closest("input, textarea, select, [contenteditable=true], dialog")) return;
      e.preventDefault();
      toggleFull(root.current);
    };
    document.addEventListener("fullscreenchange", on);
    window.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", on);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const pv = useRef<Preview | null>(null);
  const [playing, setPlaying] = useState(false);
  const [box, setBox] = useState({ right: 14, bottom: 14, w: 220, h: 158 });
  const [small, setSmall] = useState(false);
  const fps = doc.target.fps;
  const total = duration(doc);

  // a seek is the board's (its playhead may sit past the last shot, where the engine would clamp it): the engine's
  // own frame is heard only while it plays
  const quiet = useRef(false);
  const seek = (f: number) => {
    quiet.current = true;
    pv.current?.seek(f);
    quiet.current = false;
    onFrame(f);
  };
  useEffect(() => {
    const p = new Preview(
      stage.current!,
      (f) => !quiet.current && onFrame(f),
      (s) => {
        setPlaying(s.playing);
        onPlaying(s.playing);
      },
    );
    pv.current = p;
    return () => {
      p.destroy();
      onPlaying(false); // docking or floating makes a new player: the old one stopped
    };
    // the engine lives as long as the player; its callbacks are the board's setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    // API 1.112: each picture fits the canvas by the board's fit (a video's seconds already keep its time)
    if (pv.current)
      pv.current.fitOf = (id, own) =>
        objectFit(
          { ...doc.target, fit: own ?? doc.target.fit },
          takes[id]?.width,
          takes[id]?.height,
        );
    const p = playable(doc, takes);
    // each take's file: without them the engine loads no clip and only the still under the playhead shows
    const urls = {
      ...Object.fromEntries(Object.values(takes).map((t) => [t.id, t.url])),
      ...fillUrls,
    };
    // API 1.168: a shot's ready fill version plays frame for frame while it is the shot's own (model and length)
    if (pv.current)
      pv.current.fills = Object.fromEntries(
        doc.blocks.flatMap((b) => {
          const f = fills?.[b.id]?.find((x) => x.current && x.state === "ready");
          return f?.take_id && b.frames === f.model && b.length === f.frames
            ? [[b.id, { take: f.take_id, from: 0 }]]
            : [];
        }),
      );
    if (p) pv.current?.setDoc(p.doc, p.facts, urls);
  }, [doc, takes, fills, fillUrls]);
  useEffect(() => {
    apiRef.current = {
      play: (from) => {
        if (from !== undefined) seek(from);
        pv.current?.play();
      },
      pause: () => pv.current?.pause(),
      seek,
    };
  });

  // the picture: the shot (or, with none, the Storyboard frame) under the playhead, its take's art
  const under = pictures(doc).find((b) => b.at <= frame && frame < b.at + b.length);
  const art = under ? shown(under, takes)?.art : undefined;

  const dragBar = (e: React.PointerEvent) => {
    if ((e.target as Element).closest("button")) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, ...box };
    const move = (m: PointerEvent) =>
      setBox((b) => ({
        ...b,
        right: Math.max(0, start.right - (m.clientX - start.x)),
        bottom: Math.max(0, start.bottom - (m.clientY - start.y)),
      }));
    const stop = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", stop);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", stop);
  };
  const resize = (e: React.PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, ...box };
    const move = (m: PointerEvent) =>
      setBox((b) => ({
        ...b,
        w: Math.max(180, start.w + m.clientX - start.x),
        h: Math.max(120, start.h + m.clientY - start.y),
        right: Math.max(0, start.right - (m.clientX - start.x)),
        bottom: Math.max(0, start.bottom - (m.clientY - start.y)),
      }));
    const stop = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", stop);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", stop);
  };

  const vid = (
    <div className="vid" hidden={small && !docked} aria-label="Board preview" role="img">
      {/* the canvas's shape inside the player, black round it; a fake take's still fills that shape, not the player */}
      <div
        ref={stage}
        className="absolute inset-0 m-auto overflow-hidden bg-cover bg-center"
        style={{
          backgroundImage: art,
          width: `min(100cqw, 100cqh * ${doc.target.width / doc.target.height})`,
          height: `min(100cqh, 100cqw * ${doc.target.height / doc.target.width})`,
        }}
      />
    </div>
  );
  const playBtn = (
    <button
      type="button"
      className="pb"
      aria-label={playing ? "Pause" : "Play"}
      aria-keyshortcuts="Space"
      onClick={() => (playing ? pv.current?.pause() : pv.current?.play())}
    >
      {playing ? (
        <Pause size={10} fill="currentColor" aria-hidden />
      ) : (
        <Play size={10} fill="currentColor" aria-hidden />
      )}
    </button>
  );
  const scrub = (
    <span
      className="scrub"
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        seek(Math.round(((e.clientX - r.left) / r.width) * total));
      }}
    >
      <span style={{ width: `${total ? Math.min(100, (frame / total) * 100) : 0}%` }} />
    </span>
  );
  const fullBtn = (
    <button
      type="button"
      aria-label={full ? "Leave full screen" : "Full screen"}
      aria-keyshortcuts="F"
      title={full ? "Leave full screen (Esc)" : "Full screen (F)"}
      onClick={() => toggleFull(root.current)}
    >
      ⛶
    </button>
  );

  // S5 (open point 2): docked at the side panel's top: the picture in the canvas's shape, then ⏮ ▷ ⏭, the bar,
  // the time and full screen
  if (docked)
    return (
      <div ref={root} className="fp dk" role="region" aria-label="Player">
        <div className="dkv" style={{ aspectRatio: `${doc.target.width} / ${doc.target.height}` }}>
          {vid}
        </div>
        <div className="ctl">
          <button type="button" className="skp" aria-label="To the start" onClick={() => seek(0)}>
            <SkipBack size={13} aria-hidden />
          </button>
          {playBtn}
          <button type="button" className="skp" aria-label="To the end" onClick={() => seek(total)}>
            <SkipForward size={13} aria-hidden />
          </button>
          {scrub}
          <span className="mono">
            {clock(frame, fps, true)}
            <span className="text-t2"> / {clock(total, fps, true)}</span>
          </span>
          {onPlace && (
            <button
              type="button"
              className="skp"
              aria-label="Float"
              title="Float"
              onClick={onPlace}
            >
              <PictureInPicture2 size={13} aria-hidden />
            </button>
          )}
          <span className="skp">{fullBtn}</span>
        </div>
      </div>
    );

  return (
    <div
      ref={root}
      className="fp"
      role="region"
      aria-label="Player, floating"
      style={{ right: box.right, bottom: box.bottom, width: box.w, height: small ? 56 : box.h }}
    >
      <div className="bar" title="Drag to move" onPointerDown={dragBar}>
        <span>Player</span>
        <span className="grow" />
        <button
          type="button"
          aria-label={small ? "Show the picture" : "Shrink to a bar"}
          onClick={() => setSmall((s) => !s)}
        >
          {small ? "▭" : "–"}
        </button>
        <button
          type="button"
          aria-label="Larger"
          onClick={() =>
            setBox((b) => (b.w > 300 ? { ...b, w: 220, h: 158 } : { ...b, w: 440, h: 300 }))
          }
        >
          ▢
        </button>
        {onPlace && (
          <button type="button" aria-label="Dock" title="Dock" onClick={onPlace}>
            <PanelRight size={12} aria-hidden />
          </button>
        )}
        {fullBtn}
      </div>
      {vid}
      <div className="ctl">
        {playBtn}
        {scrub}
        <span className="mono">
          {clock(frame, fps)}
          <span className="text-t2"> / {clock(total, fps)}</span>
        </span>
      </div>
      {!small && <span className="rz" aria-label="Resize" onPointerDown={resize} />}
    </div>
  );
}
