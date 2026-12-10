"use client";
// The Mixer's dialogs (board docs/mock/MixerBoard.dc.html MX6; design system ExportDialog, option A): Export with its
// four presets and setting cards, Send to Timeline (Mix | Stems), Split stems (MX2) and Versions. Export and Send
// render through `renderMix` (plan 64 phase 5), Split through `splitStems` (phase 6).
import { createElement, useEffect, useState } from "react";
import Link from "next/link";
import {
  AudioLines,
  Clock3,
  Drum,
  Guitar,
  MicVocal,
  Piano,
  Waves,
  AudioWaveform,
  Cpu,
  Disc3,
  FileArchive,
  FileAudio,
  Gauge,
  Music,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { NOT_YET } from "@/components/mixer/menus";
import { age } from "@/components/magic/header";
import { byOf } from "@/components/magic/assistant";
import { api, message, ok, type S } from "@/lib/api";
import { clock } from "@/lib/format";
import { LUFS, STEM_MODELS, dbText, mixRevisions, type Mix, type Stem } from "@/lib/mixer";

/** A stem chip's icon (owner, 2026-12-08: "icon for vocal etc"). */
const STEM_ICON: Record<Stem, typeof Drum> = {
  vocals: MicVocal,
  drums: Drum,
  bass: AudioWaveform,
  guitar: Guitar,
  piano: Piano,
  other: Waves,
};

export type RenderRequest = {
  kind: "mix" | "stems";
  format: "wav" | "mp3";
  /** null: as mixed */
  lufs: number | null;
  range: { from: number; to: number } | null;
  name: string;
};

function Orb({ Icon, k, size }: { Icon: typeof Music; k: string; size: number }) {
  return (
    <span
      className="orb"
      aria-hidden
      style={{ "--k": k, width: size, height: size } as React.CSSProperties}
    >
      <Icon size={15} strokeWidth={2.1} />
    </span>
  );
}

/** A setting card (`sc`): its value opens the shared menu with the choices. */
function Card({
  label,
  value,
  Icon,
  k,
  items,
}: {
  label: string;
  value: string;
  Icon: typeof Music;
  k: string;
  items?: { label: string; checked: boolean; onPick: () => void }[];
}) {
  return (
    <button
      type="button"
      className="sc"
      aria-haspopup={items ? "menu" : undefined}
      disabled={!items}
      onClick={(e) => items && openMenu(e, { title: label, items })}
    >
      <Orb Icon={Icon} k={k} size={26} />
      <span className="sv">
        <small className="l">{label}</small> <b className="mono">{value}</b>
      </span>
    </button>
  );
}

const PRESETS = [
  ["wav", "Mix WAV", "16-bit", Disc3, "#c48bf0"],
  ["mp3", "Mix MP3", "320 kb/s", Music, "#b8abff"],
  ["stems", "Stems ZIP", "WAV", FileArchive, "#9fd88a"],
  ["master", "Master −14", "LUFS", Gauge, "#ff9a6e"],
] as const;
type Preset = (typeof PRESETS)[number][0];

/** Export (MX6): the mix's waveform and name, Rate · Loudness · Size, the presets, Format · Range · Loudness · Runs on. */
export function ExportDialog({
  open,
  onClose,
  mix,
  length,
  loop,
  onRender,
  wave,
}: {
  open: boolean;
  onClose: () => void;
  mix: Mix;
  length: number;
  /** the looped section's range, if one is looped */
  loop: { name: string; from: number; to: number } | null;
  /** absent: the render is not in studio yet; `onStep` gets the render's progress (0..1) */
  onRender?: (r: RenderRequest, onStep: (f: number) => void) => Promise<void>;
  /** the hero's waveform */
  wave?: React.ReactNode;
}) {
  const [preset, setPreset] = useState<Preset>("wav");
  const [lufs, setLufs] = useState<number | null>(mix.doc.master.lufs ?? null);
  const [ranged, setRanged] = useState(false);
  const [name, setName] = useState(mix.name);
  const [error, setError] = useState("");
  /** MX6b: the render's share done while it runs; null when idle */
  const [pct, setPct] = useState<number | null>(null);
  const stems = preset === "stems";
  const format = preset === "mp3" ? "mp3" : "wav";
  const tracks = mix.doc.tracks.filter((t) => t.clips.length).length;
  const range = ranged && loop ? { from: loop.from, to: loop.to } : null;
  const secs = range ? range.to - range.from : length;
  const bytes =
    format === "mp3" ? (320_000 / 8) * secs : 48_000 * 2 * 2 * secs * (stems ? tracks : 1);
  const pick = (p: Preset) => {
    setPreset(p);
    if (p === "master") setLufs(-14);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export"
      width="w-[min(92vw,760px)]"
      foot={{
        status: error ? (
          <span className="text-bad">{error}</span>
        ) : (
          `${clock(secs)} · ${format.toUpperCase()}`
        ),
        actions: (
          <button
            type="button"
            className="key"
            disabled={!onRender || pct != null}
            title={onRender ? undefined : NOT_YET}
            onClick={() => {
              if (!onRender) return;
              setPct(0);
              setError("");
              onRender(
                { kind: stems ? "stems" : "mix", format, lufs: stems ? null : lufs, range, name },
                setPct,
              )
                .then(onClose, (e) => setError(message(e)))
                .finally(() => setPct(null));
            }}
          >
            {pct == null ? "Export" : `Rendering… ${Math.round(pct * 100)}%`}
          </button>
        ),
      }}
    >
      <div className="xset flex flex-col gap-3.5">
        <div className="xhero">
          <span className="xth mx-xth">
            {wave}
            <span className="dur mono">{clock(secs)}</span>
          </span>
          <div className="xhc">
            <label className="fname">
              <FileAudio size={15} aria-hidden />
              <input
                aria-label="File name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <span className="ext">{stems ? ".zip" : `.${format}`}</span>
            </label>
            <div className="xstats">
              <span title="Rate">
                <Clock3 size={13} aria-hidden />
                <b className="mono">48 kHz</b>
              </span>
              <span title="Loudness">
                <Gauge size={13} aria-hidden />
                <b className="mono">
                  {lufs == null || stems ? "As mixed" : `${dbText(lufs)} LUFS`}
                </b>
              </span>
              <span title="Size" className="big">
                <FileArchive size={13} aria-hidden />
                <b className="mono">≈ {Math.max(1, Math.round(bytes / 1e6))} MB</b>
              </span>
            </div>
          </div>
        </div>
        <div
          className="prs"
          style={{ gridTemplateColumns: "repeat(4,1fr)" }}
          role="radiogroup"
          aria-label="Presets"
        >
          {PRESETS.map(([p, label, meta, Icon, k]) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={preset === p}
              className={`pt bevel ${preset === p ? "on" : ""}`}
              onClick={() => pick(p)}
            >
              <Orb Icon={Icon} k={k} size={30} />
              <b>{label}</b>
              <span className="mono">{p === "stems" ? `${tracks} ${meta}` : meta}</span>
            </button>
          ))}
        </div>
        <div className="sets">
          <Card
            label="Format"
            value={format === "mp3" ? "MP3 · 320" : "WAV · 16-bit"}
            Icon={AudioLines}
            k="#c48bf0"
            items={[
              {
                label: "WAV · 16-bit",
                checked: format === "wav",
                onPick: () => pick(stems ? "stems" : "wav"),
              },
              { label: "MP3 · 320", checked: format === "mp3", onPick: () => pick("mp3") },
            ]}
          />
          <Card
            label="Range"
            value={range ? `${loop!.name} · ${clock(secs)}` : `Whole · ${clock(length)}`}
            Icon={SlidersHorizontal}
            k="#7cc7f2"
            items={
              loop
                ? [
                    {
                      label: `Whole · ${clock(length)}`,
                      checked: !ranged,
                      onPick: () => setRanged(false),
                    },
                    {
                      label: `${loop.name} · ${clock(loop.to - loop.from)}`,
                      checked: ranged,
                      onPick: () => setRanged(true),
                    },
                  ]
                : undefined
            }
          />
          <Card
            label="Loudness"
            value={lufs == null || stems ? "As mixed" : `${dbText(lufs)} LUFS`}
            Icon={Gauge}
            k="#ff9a6e"
            items={
              stems
                ? undefined
                : [
                    ...LUFS.map((v) => ({
                      label: `${dbText(v)} LUFS`,
                      checked: lufs === v,
                      onPick: () => setLufs(v),
                    })),
                    { label: "As mixed", checked: lufs == null, onPick: () => setLufs(null) },
                  ]
            }
          />
          <Card label="Runs on" value="Auto" Icon={Cpu} k="#9fd88a" />
        </div>
      </div>
    </Modal>
  );
}

/** Send to Timeline (MX6): Mix | Stems, the sequence, the track; at 0:00. */
export function SendDialog({
  open,
  onClose,
  stems: stemsAt,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  stems: boolean;
  onSend?: (r: { stems: boolean; timeline: string | null }) => Promise<void>;
}) {
  const [stems, setStems] = useState(stemsAt);
  const [list, setList] = useState<S<"TimelineSummary">[]>([]);
  const [to, setTo] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    ok(api.GET("/v1/studio/timelines", {}))
      .then((r) => setList((r as { timelines: S<"TimelineSummary">[] }).timelines ?? []))
      .catch(() => setList([]));
  }, [open]);
  const seq = list.find((t) => t.id === to);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send to Timeline"
      width="w-[min(92vw,460px)]"
      foot={{
        status: error ? <span className="text-bad">{error}</span> : "at 0:00",
        actions: (
          <button
            type="button"
            className="key"
            disabled={!onSend}
            title={onSend ? undefined : NOT_YET}
            onClick={() =>
              onSend?.({ stems, timeline: stems ? null : to }).then(onClose, (e) =>
                setError(message(e)),
              )
            }
          >
            Send
          </button>
        ),
      }}
    >
      <div className="xset flex flex-col gap-3.5">
        <div className="seg w-full" role="radiogroup" aria-label="What">
          {[false, true].map((s) => (
            <button
              key={String(s)}
              type="button"
              role="radio"
              aria-checked={stems === s}
              className="flex-1"
              onClick={() => setStems(s)}
            >
              {s ? "Stems" : "Mix"}
            </button>
          ))}
        </div>
        <div className="sets">
          <Card
            label="Sequence"
            value={(!stems && seq?.name) || "New"}
            Icon={Disc3}
            k="#f2b84b"
            items={[
              { label: "New sequence", checked: !to, onPick: () => setTo(null) },
              ...(stems ? [] : list).map((t) => ({
                label: t.name,
                checked: t.id === to,
                onPick: () => setTo(t.id),
              })),
            ]}
          />
          <Card
            label="Track"
            value={stems ? "A1… · new" : "A1 · new"}
            Icon={AudioLines}
            k="#7cc7f2"
          />
        </div>
      </div>
    </Modal>
  );
}

/** Send to Magic (MX10): the board (recent, or New board), Mix | Stems; music blocks from 0:00. */
export function MagicDialog({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (r: { stems: boolean; board: string | null }) => Promise<void>;
}) {
  const [stems, setStems] = useState(false);
  const [list, setList] = useState<S<"MagicBoardSummary">[]>([]);
  const [to, setTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const close = () => {
    setError(""); // a stale error never shows on the next open
    onClose();
  };
  useEffect(() => {
    if (!open) return;
    ok(api.GET("/v1/studio/magic/boards", { params: { query: { limit: 8 } } }))
      .then((r) => setList(r.boards))
      .catch(() => setList([]));
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={close}
      title="Send to Magic"
      width="w-[min(92vw,460px)]"
      foot={{
        status: error ? <span className="text-bad">{error}</span> : "at 0:00",
        actions: (
          <button
            type="button"
            className="key"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError("");
              onSend({ stems, board: to })
                .then(onClose, (e) => setError(message(e)))
                .finally(() => setBusy(false));
            }}
          >
            {busy ? "Sending…" : "Send"}
          </button>
        ),
      }}
    >
      <div className="xset flex flex-col gap-3.5">
        <div className="seg w-full" role="radiogroup" aria-label="What">
          {[false, true].map((s) => (
            <button
              key={String(s)}
              type="button"
              role="radio"
              aria-checked={stems === s}
              className="flex-1"
              onClick={() => setStems(s)}
            >
              {s ? "Stems" : "Mix"}
            </button>
          ))}
        </div>
        <div className="sets">
          <Card
            label="Board"
            value={list.find((b) => b.id === to)?.name ?? "New"}
            Icon={Sparkles}
            k="#b8abff"
            items={[
              { label: "New board", checked: !to, onPick: () => setTo(null) },
              ...list.map((b) => ({
                label: b.name,
                checked: b.id === to,
                onPick: () => setTo(b.id),
              })),
            ]}
          />
          <Card
            label="Lane"
            value={stems ? "Music… · new" : "Music"}
            Icon={AudioLines}
            k="#7cc7f2"
          />
        </div>
      </div>
    </Modal>
  );
}

/** Versions: the mix's revisions, newest first; Restore brings one back as a new revision. */
export function Versions({
  open,
  onClose,
  mix,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  mix: Mix;
  onRestore: (to: number) => void;
}) {
  const [revs, setRevs] = useState<S<"MixRevisionItem">[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    mixRevisions(mix.id).then(setRevs, (e) => setError(message(e)));
  }, [open, mix.id, mix.revision]);
  return (
    <Modal open={open} onClose={onClose} title="Versions" width="w-[min(92vw,440px)]">
      {error && <p className="m-0 text-bad">{error}</p>}
      <div className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto">
        {revs?.map((r) => {
          const by = byOf(r);
          return (
            <div
              key={r.revision}
              className="flex items-center gap-2.5 rounded-field bg-s1 px-3 py-2 text-meta"
            >
              <span className="mono text-t2">{r.revision}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{r.ops_summary.replace(/_/g, " ")}</span>
                <small className="text-micro text-t2">
                  {by.text} · {age(r.saved_at)}
                </small>
              </span>
              {r.revision === mix.revision ? (
                <span className="text-micro text-t2">Now</span>
              ) : (
                <button
                  type="button"
                  className="chip sm"
                  onClick={() => (onRestore(r.revision), onClose())}
                >
                  Restore
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

/** Split stems (MX2): the source take, the parts to keep, the model; then Splitting with the run's progress. A model
 * not on this Mac is studio's 409, shown with a link to Models. */
export function SplitDialog({
  open,
  onClose,
  source,
  change,
  onSplit,
}: {
  open: boolean;
  onClose: () => void;
  source: { title: string; seconds: number } | null;
  /** picks another source (the Gallery) */
  change: () => void;
  onSplit: (model: S<"StemModel">, keep: Stem[], onStep: (f: number) => void) => Promise<void>;
}) {
  const [model, setModel] = useState<S<"StemModel">>("htdemucs");
  const [drop, setDrop] = useState<Stem[]>([]);
  const [step, setStep] = useState<number | null>(null);
  const [error, setError] = useState("");
  const parts = STEM_MODELS.find((m) => m[0] === model)![2];
  const keep = parts.filter((p) => !drop.includes(p));
  const close = () => (setStep(null), setError(""), onClose());
  return (
    <Modal
      open={open}
      onClose={close}
      title="Split stems"
      width="w-[min(92vw,460px)]"
      foot={{
        status: error ? (
          <span className="text-bad">
            {error}
            {/Models/.test(error) && (
              <>
                {" "}
                <Link className="underline" href="/models">
                  Models
                </Link>
              </>
            )}
          </span>
        ) : step != null ? (
          `Splitting ${Math.round(step * 100)}%`
        ) : (
          `${keep.length} stems`
        ),
        actions: (
          <button
            type="button"
            className="key"
            disabled={!source || !keep.length || step != null}
            onClick={() => {
              setError("");
              setStep(0);
              onSplit(model, keep, setStep).then(
                close,
                (e) => (setStep(null), setError(message(e))),
              );
            }}
          >
            Split
          </button>
        ),
      }}
    >
      <div className="xset flex flex-col gap-3.5">
        <div className="flex items-center gap-2.5 rounded-field bg-s1 px-3 py-2">
          <Music size={15} aria-hidden />
          <span className="min-w-0 flex-1 truncate">
            {source ? `${source.title} · ${clock(source.seconds)}` : "No take"}
          </span>
          <button type="button" className="chip sm" disabled={step != null} onClick={change}>
            Change
          </button>
        </div>
        <div
          className={`seg w-full ${parts.length > 4 ? "grid grid-cols-3" : ""}`}
          role="group"
          aria-label="Stems"
        >
          {parts.map((p) => (
            <button
              key={p}
              type="button"
              className="flex-1 inline-flex items-center justify-center gap-1.5"
              aria-pressed={!drop.includes(p)}
              onClick={() => setDrop((d) => (d.includes(p) ? d.filter((x) => x !== p) : [...d, p]))}
            >
              {createElement(STEM_ICON[p], { size: 14, "aria-hidden": true })}
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
        <div className="sets">
          <Card
            label="Model"
            value={STEM_MODELS.find((m) => m[0] === model)![1]}
            Icon={AudioLines}
            k="#d59bf6"
            items={STEM_MODELS.map(([v, label, ps]) => ({
              label: `${label} · ${ps.length}`,
              checked: v === model,
              onPick: () => setModel(v),
            }))}
          />
        </div>
      </div>
    </Modal>
  );
}
