"use client";
// Regenerate part on the page (plan 66 phase 5; board docs/mock/MixerRegenerateBoard.dc.html RG2-RG4): the popover
// anchored to the range (Repaint · Cover · New take, the style, Keep, Via ▾, Model ▾, Takes ▾, the estimate), and the
// Inspector's Range, Regenerating and Versions sections. Studio does the work (lib/mixer.ts regenerate); the page shows
// Mix.regens as they go and Mix.versions once placed.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { openMenu, type Item } from "@/components/context-menu";
import { message } from "@/lib/api";
import { clock } from "@/lib/format";
import {
  MODE_WORDS,
  VARIANTS,
  clipEnd,
  clockTenths,
  colourOf,
  find,
  ms,
  regenEstimate,
  regenerate,
  stemVars,
  versionWord,
  type Mix,
  type MixDoc,
  type Range,
  type Regen,
  type RegenMode,
  type Variant,
} from "@/lib/mixer";

/** What Regenerate was opened on: the mode and the clips (the range is the page's, when it is on these clips). */
export type Asking = { mode: RegenMode; clips: string[] };
export type Snap = "beat" | "tenth";

/** The popover (RG2): fits one screen, chips for the rest; anchored under the range (or the clip). */
export function RegenPopover({
  mix,
  doc,
  ask,
  range,
  snap,
  setSnap,
  onMode,
  onClose,
  onDone,
}: {
  mix: Mix;
  doc: MixDoc;
  ask: Asking;
  range: Range | null;
  snap: Snap;
  setSnap: (s: Snap) => void;
  onMode: (m: RegenMode) => void;
  onClose: () => void;
  onDone: (g: Regen) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [text, setText] = useState("");
  const [keep, setKeep] = useState(0.6);
  const [via, setVia] = useState<"song" | "stem">("song");
  const [variant, setVariant] = useState<Variant>("xl-turbo");
  const [takes, setTakes] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const span = range && ask.clips.every((id) => range.clips.includes(id)) ? range : null;
  const mode = ask.mode === "repaint" && !span ? "cover" : ask.mode;

  useLayoutEffect(() => {
    const el = ref.current;
    const at = (
      document.querySelector(".mx .rg-rng") ??
      document.querySelector(`.mx [data-clip="${ask.clips[0]}"]`)
    )?.getBoundingClientRect();
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    // no anchor on screen (scrolled away): centred
    if (!at) setPos({ left: (innerWidth - w) / 2, top: (innerHeight - h) / 2 });
    else
      setPos({
        left: Math.max(8, Math.min(innerWidth - w - 8, at.left)),
        top: at.bottom + 8 + h > innerHeight ? Math.max(8, at.top - h - 8) : at.bottom + 8,
      });
  }, [ask, span?.from, span?.to]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest(".rg-rng, .rg-bar, dialog, [role=menu]"))
        onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("pointerdown", down);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointerdown", down);
      removeEventListener("keydown", key);
    };
  }, [onClose]);

  const clips = ask.clips.map((id) => find(doc, id));
  const first = clips[0];
  if (!first?.clip || !first.track) return null;
  const take = mix.takes[first.clip.take_id];
  const stem = !!take?.stem;
  const ti = doc.tracks.indexOf(first.track);
  const names = clips.length > 1 ? `${clips.length} stems` : first.track.name;
  const len = span ? span.to - span.from : clipEnd(first.clip) - first.clip.at;
  const bad = span && (len < 3 - 1e-9 || len > 90 + 1e-9) ? "Range 3-90 s" : "";
  // the split the stem came from: BS-Roformer-SW makes guitar and piano, htdemucs does not
  const six = Object.values(mix.takes).some(
    (t) => t.stem_of && t.stem_of === take?.stem_of && (t.stem === "guitar" || t.stem === "piano"),
  );
  const split = stem && via === "song" ? (six ? "bs-roformer-sw" : "htdemucs") : "";
  const est = regenEstimate(mode, variant, split, take?.duration_s ?? len, len) * takes;
  const chip = (label: string, items: Item[], title: string) => (
    <button
      type="button"
      className="c"
      aria-haspopup="menu"
      onClick={(e) => openMenu(e, { title, items })}
    >
      {label} ▾
    </button>
  );
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const g = await regenerate(mix, {
        clips: ask.clips,
        mode,
        ...(span && { from: ms(span.from), to: ms(span.to) }),
        ...(mode !== "new_take" && text.trim() && { text: text.trim() }),
        ...(mode === "cover" && { keep }),
        ...(stem && { via }),
        variant,
        takes,
      });
      onDone(g);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };
  return (
    <div
      ref={ref}
      className="mx mx-pop rg-pop"
      role="dialog"
      aria-label="Regenerate"
      style={pos ?? { visibility: "hidden" }}
    >
      <div className="row g8">
        <div className="seg" role="tablist">
          {(Object.keys(MODE_WORDS) as RegenMode[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={mode === k}
              disabled={k === "repaint" && !span}
              title={k === "repaint" && !span ? "⌥ drag a range" : undefined}
              onClick={() => onMode(k)}
            >
              {MODE_WORDS[k]}
            </button>
          ))}
        </div>
        <span className="grow" />
        <button type="button" className="mx-rst" aria-label="Close" onClick={onClose}>
          <X size={14} aria-hidden />
        </button>
      </div>
      <div className="zrw">
        <span className="mx-bar sq" style={stemVars(colourOf(first.track, ti))} />
        <span className="col">
          <b className="font-medium">{names}</b>
          <small>
            {span
              ? `${clock(span.from)} – ${clock(span.to)} · ${Math.round(len)} s`
              : `Whole clip · ${clock(len)}`}
          </small>
        </span>
        <span className="grow" />
        {mode === "repaint" &&
          chip(
            `Snap: ${snap === "beat" && doc.bpm ? "beat" : "0.1 s"}`,
            [
              {
                id: "snap.beat",
                label: "Beat",
                off: doc.bpm ? undefined : "No BPM",
                checked: snap === "beat" && !!doc.bpm,
                onPick: () => setSnap("beat"),
              },
              {
                id: "snap.tenth",
                label: "0.1 s",
                checked: snap === "tenth" || !doc.bpm,
                onPick: () => setSnap("tenth"),
              },
            ],
            "Snap",
          )}
      </div>
      {mode !== "new_take" && (
        <textarea
          className="rg-ta"
          aria-label="Style"
          placeholder="The song's own style"
          value={text}
          maxLength={2000}
          onChange={(e) => setText(e.target.value)}
        />
      )}
      {mode === "cover" && (
        <label className="rg-sl">
          <span>Keep</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={keep}
            onChange={(e) => setKeep(Number(e.target.value))}
          />
          <span className="zdim">{keep.toFixed(2).replace(/0$/, "")}</span>
        </label>
      )}
      <div className="row g8">
        {stem &&
          chip(
            via === "song" ? "Via song" : "Stem only",
            [
              {
                id: "via.song",
                label: "Song, then split",
                checked: via === "song",
                onPick: () => setVia("song"),
              },
              {
                id: "via.stem",
                label: "Stem only",
                checked: via === "stem",
                off: clips.length > 1 ? "One stem" : undefined,
                onPick: () => setVia("stem"),
              },
              { id: "via.lego", label: "Lego", off: "base model" },
            ],
            "Via",
          )}
        {chip(
          VARIANTS.find(([v]) => v === variant)![1],
          VARIANTS.map(([v, label, note]) => ({
            id: `model.${v}`,
            label,
            meta: v === variant ? undefined : note,
            checked: v === variant,
            onPick: () => setVariant(v),
          })),
          "Model",
        )}
        {chip(
          takes === 2 ? "2 takes" : "1 take",
          [1, 2].map((n) => ({
            id: `takes.${n}`,
            label: n === 2 ? "2 takes" : "1 take",
            checked: takes === n,
            onPick: () => setTakes(n as 1 | 2),
          })),
          "Takes",
        )}
      </div>
      {via === "stem" && stem && <small className="rg-warn">May add other instruments</small>}
      <div className="row g8">
        <span className={bad || error ? "rg-err" : "zdim"} role={error ? "alert" : undefined}>
          {bad || error || `≈ ${clock(est)}`}
        </span>
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="key" disabled={!!bad || busy} onClick={() => void go()}>
          {MODE_WORDS[mode]}
        </button>
      </div>
    </div>
  );
}

/** The Inspector's Range (RG1): From and To of the range on the picked clip. */
export function RangeRows({ range }: { range: Range }) {
  return (
    <div className="col g8">
      <h3 className="mx-ih">Range</h3>
      <div className="zrw">
        <span>From</span>
        <span className="grow" />
        <span className="mono mx-iv">{clockTenths(range.from)}</span>
      </div>
      <div className="zrw">
        <span>To</span>
        <span className="grow" />
        <span className="mono mx-iv">{clockTenths(range.to)}</span>
      </div>
    </div>
  );
}

/** A regenerate's step on the lane and in the Inspector: "Repaint", "Split", "Place". */
export const stepWord = (g: Regen) =>
  g.step === "repaint" ? MODE_WORDS[g.mode] : g.step === "split" ? "Split" : "Place";

/** The Inspector's Regenerating (RG3): its steps, the current one's %, Stop; a failed one its reason and Clear. */
export function RegenRows({ g, stop }: { g: Regen; stop: () => void }) {
  if (g.state === "failed")
    return (
      <div className="col g8">
        <h3 className="mx-ih">Regenerate failed</h3>
        <div className="zrw">
          <span className="rg-err">{g.error ?? "Failed"}</span>
        </div>
        <button type="button" className="chip justify-center" onClick={stop}>
          Clear
        </button>
      </div>
    );
  const steps: Regen["step"][] =
    g.via === "song" ? ["repaint", "split", "place"] : ["repaint", "place"];
  return (
    <div className="col g8">
      <h3 className="mx-ih">Regenerating</h3>
      {steps.map((s) => (
        <div key={s} className={`zrw${s === g.step ? " on" : ""}`}>
          <span className={`rg-dot${s === g.step ? " run" : ""}`} />
          <span>{stepWord({ ...g, step: s })}</span>
          <span className="grow" />
          <span className="mono">{s === g.step ? `${Math.round(g.progress * 100)}%` : ""}</span>
        </div>
      ))}
      <button type="button" className="chip justify-center" onClick={stop}>
        Stop
      </button>
    </div>
  );
}

/** The Inspector's Versions (RG4): A · Original | B · Take n, then a row per version: a press plays it at once
 * (heard, not saved); ✓ is the clip's take, and a heard row's ✓ saves it. */
export function VersionRows({
  versions,
  saved,
  heard,
  b,
  hear,
  use,
}: {
  versions: string[];
  saved: string;
  heard: string;
  b: string;
  hear: (take: string) => void;
  use: (take: string) => void;
}) {
  const bi = versions.indexOf(b);
  return (
    <div className="col g8">
      <h3 className="mx-ih">Versions</h3>
      <div className="seg rg-ab" role="tablist" aria-label="A/B">
        <button
          type="button"
          role="tab"
          aria-selected={heard === versions[0]}
          onClick={() => hear(versions[0])}
        >
          A · Original
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={heard !== versions[0]}
          aria-keyshortcuts="B"
          onClick={() => hear(b)}
        >
          B · {versionWord(bi)}
        </button>
      </div>
      {versions.map((v, i) => (
        <div key={v} className={`zrw${v === heard ? " on" : ""}`}>
          <button
            type="button"
            className="rg-row"
            aria-pressed={v === heard}
            onClick={() => hear(v)}
          >
            <span className={`rg-rd${v === heard ? " on" : ""}`} />
            <span>{versionWord(i)}</span>
          </button>
          <span className="grow" />
          {v === saved ? (
            <span className="ck" aria-label="In the mix">
              ✓
            </span>
          ) : v === heard ? (
            <button type="button" className="ck rg-use" aria-label="Use" onClick={() => use(v)}>
              ✓
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}
