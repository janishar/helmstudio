"use client";
// The Mixer's dialogs (board docs/mock/MixerBoard.dc.html MX6; design system ExportDialog, option A): Export with its
// four presets and setting cards, Send to Timeline (Mix | Stems), and Versions. Export and Send need the render
// (`render_mix`, plan 64 phase 5): until studio has it their button is greyed with why; `onRender` is the call.
import { useEffect, useState } from "react";
import {
  AudioLines,
  Clock3,
  Cpu,
  Disc3,
  FileArchive,
  FileAudio,
  Gauge,
  Music,
  SlidersHorizontal,
} from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { Modal } from "@/components/kit";
import { NOT_YET } from "@/components/mixer/menus";
import { age } from "@/components/magic/header";
import { byOf } from "@/components/magic/assistant";
import { api, message, ok, type S } from "@/lib/api";
import { clock } from "@/lib/format";
import { LUFS, dbText, mixRevisions, type Mix } from "@/lib/mixer";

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
  ["wav", "Mix WAV", "24-bit", Disc3, "#c48bf0"],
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
  /** absent: the render is not in studio yet */
  onRender?: (r: RenderRequest) => Promise<void>;
  /** the hero's waveform */
  wave?: React.ReactNode;
}) {
  const [preset, setPreset] = useState<Preset>("wav");
  const [lufs, setLufs] = useState<number | null>(mix.doc.master.lufs ?? null);
  const [ranged, setRanged] = useState(false);
  const [name, setName] = useState(mix.name);
  const [error, setError] = useState("");
  const stems = preset === "stems";
  const format = preset === "mp3" ? "mp3" : "wav";
  const tracks = mix.doc.tracks.filter((t) => t.clips.length).length;
  const range = ranged && loop ? { from: loop.from, to: loop.to } : null;
  const secs = range ? range.to - range.from : length;
  const bytes =
    format === "mp3" ? (320_000 / 8) * secs : 48_000 * 2 * 3 * secs * (stems ? tracks : 1);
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
            disabled={!onRender}
            title={onRender ? undefined : NOT_YET}
            onClick={() =>
              onRender?.({
                kind: stems ? "stems" : "mix",
                format,
                lufs: stems ? null : lufs,
                range,
                name,
              }).then(onClose, (e) => setError(message(e)))
            }
          >
            Export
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
            value={format === "mp3" ? "MP3 · 320" : "WAV · 24-bit"}
            Icon={AudioLines}
            k="#c48bf0"
            items={[
              {
                label: "WAV · 24-bit",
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
              onSend?.({ stems, timeline: to }).then(onClose, (e) => setError(message(e)))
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
            value={seq?.name ?? "New"}
            Icon={Disc3}
            k="#f2b84b"
            items={[
              { label: "New sequence", checked: !to, onPick: () => setTo(null) },
              ...list.map((t) => ({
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
