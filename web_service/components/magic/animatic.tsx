"use client";
// The Animatic (API 1.127; StoryboardPanels frame 5): the Storyboard lane in time, each panel for its length in its
// frame's look (Film or Sketch for all), its line as a caption, with the board's voice, music and sound as Play plays
// them (levels, fades, ducking, off blocks silent). Space plays, ← → step panels, the strip seeks. Nothing is stored.
// Replaces the rough cut. plan 62 MD8: in the player dock while the side panel is open (AnimaticDock), its panel's
// name, length and action under it; this dialog while the panel is closed.
import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Pause, Play, SkipBack, SkipForward, X } from "lucide-react";
import { Modal } from "@/components/kit";
import {
  clock,
  lookOf,
  objectFit,
  panelTake,
  secs,
  type Doc,
  type PanelLook,
  type Takes,
} from "@/lib/magic";
import { animaticCuts, animaticPlayable } from "@/lib/magic-play";
import { Preview } from "@/lib/timeline-preview";

export function Animatic({
  doc,
  takes,
  from,
  onClose,
}: {
  doc: Doc;
  takes: Takes;
  /** the frame it starts at (undefined: the first); null: closed */
  from: string | null | undefined;
  onClose: () => void;
}) {
  return (
    <Modal open={from !== null} onClose={onClose} title="Animatic" width="w-[min(94vw,820px)]">
      {from !== null && <Body doc={doc} takes={takes} from={from} />}
    </Modal>
  );
}

/** MD8: the Animatic in the player dock (the side panel's top), × back to the board's player. */
export function AnimaticDock({
  doc,
  takes,
  from,
  onClose,
}: {
  doc: Doc;
  takes: Takes;
  from?: string;
  onClose: () => void;
}) {
  return <Body key={from} doc={doc} takes={takes} from={from} onClose={onClose} />;
}

function Body({
  doc,
  takes,
  from,
  onClose,
}: {
  doc: Doc;
  takes: Takes;
  from?: string;
  /** docked (MD8): its × */
  onClose?: () => void;
}) {
  const dock = !!onClose;
  const fps = doc.target.fps;
  const cuts = useMemo(() => animaticCuts(doc), [doc]);
  const first = cuts.find((c) => c.block.id === from) ?? cuts[0];
  const [look, setLook] = useState<PanelLook | undefined>(first ? lookOf(first.block) : undefined);
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pv = useRef<Preview | null>(null);
  const [frame, setFrame] = useState(first?.at ?? 0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const p = new Preview(stage.current!, setFrame, (s) => setPlaying(s.playing));
    pv.current = p;
    p.seek(first?.at ?? 0);
    return () => p.destroy();
    // the engine lives as long as the dialog
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const p = pv.current;
    if (!p) return;
    p.fitOf = (id) => objectFit(doc.target, takes[id]?.width, takes[id]?.height);
    const seq = animaticPlayable(doc, takes, look);
    const urls = Object.fromEntries(Object.values(takes).map((t) => [t.id, t.url]));
    if (seq) p.setDoc(seq.doc, seq.facts, urls);
  }, [doc, takes, look]);
  const i = Math.max(
    0,
    cuts.findLastIndex((c) => c.at <= frame),
  );
  const now = cuts[i];
  const go = (k: number) => {
    const c = cuts[Math.min(cuts.length - 1, Math.max(0, k))];
    if (c) pv.current?.seek(c.at);
  };
  if (!cuts.length)
    return dock ? (
      <div className="flex items-center gap-2 rounded-xl bg-s2 px-3 py-2.5 text-meta">
        <b>Animatic</b>
        <span className="grow text-t2">No frames</span>
        <button type="button" aria-label="Close" className="text-t2" onClick={onClose}>
          <X size={14} aria-hidden />
        </button>
      </div>
    ) : (
      <p className="m-0 text-[13px] text-t2">No frames</p>
    );
  const take =
    now && frame < now.at + now.length ? panelTake(now.block, now.panel, takes, look) : undefined;
  const total = Math.max(...cuts.map((c) => c.at + c.length));
  const looks = (
    <div className="seg sm" role="group" aria-label="Look">
      {(["film", "sketch"] as const).map((l) => (
        <button key={l} type="button" aria-pressed={look === l} onClick={() => setLook(l)}>
          {l === "film" ? "Film" : "Sketch"}
        </button>
      ))}
    </div>
  );
  const keys = (e: React.KeyboardEvent) => {
    // Space on a button is that button's (Close, ⛶, a panel); elsewhere in the cut it plays or pauses
    if (e.key === " " && !(e.target as HTMLElement).closest("button")) {
      e.preventDefault();
      if (playing) pv.current?.pause();
      else pv.current?.play();
    } else if (e.key === "ArrowRight") go(i + 1);
    else if (e.key === "ArrowLeft") go(i - 1);
  };
  const strip = (h: string) => (
    <div className="flex gap-0.5" role="list" aria-label="Panels">
      {cuts.map((c, k) => (
        <button
          key={`${c.block.id}.${c.panel.id}`}
          type="button"
          role="listitem"
          aria-current={k === i}
          aria-label={`${c.block.name.split(" · ")[0]} · panel ${c.n}`}
          className={`${h} min-w-0 rounded-md bg-s3 bg-cover bg-center ${k === i ? "shadow-[inset_0_0_0_2px_var(--a1)]" : ""}`}
          style={{ flex: c.length, backgroundImage: panelTake(c.block, c.panel, takes, look)?.art }}
          onClick={() => go(k)}
        />
      ))}
    </div>
  );
  const picture = (
    <div
      className="relative flex aspect-video items-end justify-center overflow-hidden rounded-xl bg-black bg-contain bg-center bg-no-repeat"
      style={{ backgroundImage: take?.art }}
      role="img"
      aria-label={now ? `${now.block.name.split(" · ")[0]} · panel ${now.n}` : "Animatic"}
    >
      <div ref={stage} className="absolute inset-0" />
      {!take && now && (
        <span className="mono absolute inset-0 grid place-items-center text-[28px] text-t2">
          {now.n}
        </span>
      )}
      {!dock && now?.panel.line && (
        <p
          className="relative m-3 max-w-[90%] rounded-lg bg-black/70 px-3 py-1.5 text-center text-[14px] leading-5 text-white"
          aria-live="polite"
        >
          {now.panel.line.replace(/^\s*[^:]{1,40}:\s*/, "")}
        </p>
      )}
    </div>
  );
  if (dock)
    return (
      <>
        <div
          ref={box}
          className="flex shrink-0 flex-col gap-2 rounded-xl bg-s2 p-2"
          tabIndex={-1}
          onKeyDown={keys}
          aria-label="Animatic"
          role="group"
        >
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-s4 px-2.5 py-0.5 text-micro font-semibold">
              Animatic
            </span>
            <span className="grow" />
            {looks}
            <button
              type="button"
              aria-label="Full screen"
              className="grid size-7 place-items-center rounded-lg text-t2 hover:text-t1"
              onClick={() => void box.current?.requestFullscreen?.().catch(() => undefined)}
            >
              <Maximize2 size={14} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Close"
              className="grid size-7 place-items-center rounded-lg text-t2 hover:text-t1"
              onClick={onClose}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          {picture}
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="grid size-7 place-items-center rounded-full bg-t1 text-g"
              aria-label={playing ? "Pause" : "Play"}
              aria-keyshortcuts="Space"
              onClick={() => (playing ? pv.current?.pause() : pv.current?.play())}
            >
              {playing ? <Pause size={12} aria-hidden /> : <Play size={12} aria-hidden />}
            </button>
            <span className="mono text-meta">
              {clock(Math.round(frame), fps)}
              <span className="text-t2"> / {clock(total, fps)}</span>
            </span>
            <span className="relative h-1 grow rounded-full bg-s4">
              <span
                className="absolute inset-y-0 left-0 rounded-full bg-a1"
                style={{ width: `${(frame / Math.max(1, total)) * 100}%` }}
              />
            </span>
          </div>
          {strip("h-8")}
        </div>
        {now && (
          <div className="flex flex-col gap-1" aria-live="polite">
            <span className="flex items-baseline gap-2">
              <b className="font-display text-base">{now.block.name.split(" · ")[0]}</b>
              <span className="mono text-micro text-t2">
                panel {now.n} · {secs(now.length, fps)}
              </span>
            </span>
            {(now.panel.action || now.panel.line) && (
              <p className="m-0 text-meta">{now.panel.action || now.panel.line}</p>
            )}
          </div>
        )}
      </>
    );
  return (
    <div className="flex flex-col gap-3" tabIndex={-1} onKeyDown={keys}>
      {picture}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          aria-label="Previous panel"
          onClick={() => go(i - 1)}
        >
          <SkipBack size={13} aria-hidden />
        </button>
        <button
          type="button"
          className="key flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px]"
          aria-keyshortcuts="Space"
          onClick={() => (playing ? pv.current?.pause() : pv.current?.play())}
        >
          {playing ? <Pause size={13} aria-hidden /> : <Play size={13} aria-hidden />}
          {playing ? "Pause" : "Play"}
        </button>
        <button
          type="button"
          className="chip bevel rounded-field bg-s4"
          aria-label="Next panel"
          onClick={() => go(i + 1)}
        >
          <SkipForward size={13} aria-hidden />
        </button>
        <span className="mono text-[12px]">
          {clock(Math.round(frame), fps)}
          <span className="text-t2"> / {clock(total, fps)}</span>
        </span>
        <span className="grow" />
        {now && (
          <span className="text-[12px] text-t2">
            {now.block.name.split(" · ")[0]} · panel {now.n}
          </span>
        )}
        {looks}
      </div>
      {strip("h-10")}
    </div>
  );
}
