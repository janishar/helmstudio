"use client";
// The Timeline screen's dialogs (docs/mock/TimelineDialogs.dc.html): Sequences (switch, rename, clone, delete), New
// sequence, Re-render (a preset over the selected clips) and Export (the plan first, then the job's progress, cancel
// and the exported take in the media viewer).
import { useHostLabel } from "@/components/create/memory-chip";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  AudioLines,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock,
  Copy,
  Cpu,
  Download,
  File as FileIcon,
  Film,
  Gauge,
  Gem,
  Image as ImageIcon,
  Link2,
  Maximize2,
  MonitorPlay,
  Pencil,
  Scan,
  Scissors,
  Smartphone,
  Trash2,
  TriangleAlert,
  Tv,
  MoreHorizontal,
  Plus,
  Upload,
} from "lucide-react";
import { key, openMenu, type Item } from "@/components/context-menu";
import { askName } from "@/components/name-dialog";
import { useMenuTools } from "@/components/assistant/tools";
import { EmptyState, Skeleton, ErrorNote, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { FullScreen } from "@/components/media";
import { ChipPop } from "@/components/magic/request";
import { Seg } from "@/components/gallery/revoice";
import {
  EXPORT_UPSCALES,
  approx,
  autoTitle,
  belowCanvas,
  exportProgress,
  upscalePick,
  type ExportPick,
} from "@/lib/upscale";
import { stored } from "@/lib/hydrated";
import { api, message, ok, type S } from "@/lib/api";
import {
  CODECS,
  PRESETS,
  QUALITIES,
  bytes,
  changed,
  hostsFor,
  is916,
  lastPreset,
  mbps,
  presetMeta,
  savePreset,
  sizeOf,
  type Preset,
  type Resolved,
  type Settings,
} from "@/lib/export-settings";
import { presetNames } from "@/lib/studio";
import { safeUrl } from "@/lib/format";
import { shotName } from "@/components/timeline/lanes";
import { RATES, shortTime, timecode } from "@/lib/timeline";

type Timeline = S<"Timeline">;
type Summary = S<"TimelineSummary">;
type Job = S<"MediaJob">;

const field = "in h-[38px]";

/** The sequence list (TD2): New, search, a row per sequence (its size · fps · length · clips) with its ⋯ menu: Open,
 * Rename, Clone, Export… (the open one), Delete… (its confirm, RD 4.1). */
export function Sequences({
  open,
  onClose,
  current,
  onOpen,
  onNew,
  onRenamed,
  onDeleted,
  onExport,
}: {
  open: boolean;
  onClose: () => void;
  current: Timeline | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRenamed: (t: Timeline) => void;
  onDeleted: () => void;
  /** Export… on the current sequence's row menu */
  onExport?: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Sequences"
      width="w-[min(92vw,480px)]"
      tools={
        <button type="button" className="chip h-chip-sm" onClick={onNew}>
          <Plus size={14} aria-hidden />
          New
        </button>
      }
      foot={{ cancel: "Close" }}
    >
      <SequenceList
        current={current}
        onOpen={onOpen}
        onNew={onNew}
        onRenamed={onRenamed}
        onDeleted={onDeleted}
        onExport={onExport}
        onClose={onClose}
      />
    </Modal>
  );
}

/** "1280×720 · 24 · 0:20 · 2 clips" */
const seqMeta = (t: Summary) =>
  [
    t.target && `${t.target.width}×${t.target.height} · ${t.target.fps}`,
    shortTime(t.duration_s),
    t.clips === 1 ? "1 clip" : `${t.clips} clips`,
  ]
    .filter(Boolean)
    .join(" · ");

function SequenceList({
  current,
  onOpen,
  onNew,
  onRenamed,
  onDeleted,
  onExport,
  onClose,
}: {
  current: Timeline | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRenamed: (t: Timeline) => void;
  onDeleted: () => void;
  onExport?: () => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<Summary[] | null>(null);
  const [error, setError] = useState("");
  // the sequence whose Delete waits for its confirm
  const [gone, setGone] = useState<Summary | null>(null);
  useEffect(() => {
    ok(api.GET("/v1/studio/timelines"))
      .then((r) => setList(r.timelines))
      .catch((e) => setError(message(e)));
  }, []);
  const act = (f: () => Promise<void>) => f().catch((e) => setError(message(e)));
  const pick = (t: Summary) => {
    onOpen(t.id);
    onClose();
  };
  // the whole list is loaded (at most 100 sequences a user): the browser searches it
  const search = useSearch({ items: list, text: (t) => [t.name], id: (t) => t.id, onPick: pick });
  const duplicate = (t: Summary) =>
    act(async () => {
      const n = await ok(api.POST("/v1/studio/timelines", { body: { from_timeline_id: t.id } }));
      onOpen(n.id);
      onClose();
    });
  const renameRow = (t: Summary) =>
    void askName("Rename sequence", t.name).then((v) => {
      if (v)
        void act(async () => {
          const n = await ok(
            api.PATCH("/v1/studio/timelines/{timeline_id}", {
              params: { path: { timeline_id: t.id } },
              body: { name: v },
            }),
          );
          if (n.id === current?.id) onRenamed(n);
          setList((l) => l && l.map((x) => (x.id === n.id ? { ...x, name: n.name } : x)));
        });
    });
  /** A sequence row's menu (Menus 1.11, TD2): Open ↵, Rename, Clone, Export… (the open one), Delete… ⌫. */
  const rowMenu = (t: Summary): { title: string; items: Item[] } => ({
    title: t.name,
    items: [
      {
        id: "sequence.open",
        label: "Open",
        icon: ArrowRight,
        keys: key("Enter"),
        onPick: () => pick(t),
      },
      { id: "sequence.rename", label: "Rename", icon: Pencil, onPick: () => renameRow(t) },
      { id: "sequence.duplicate", label: "Clone", icon: Copy, onPick: () => void duplicate(t) },
      {
        id: "sequence.export",
        label: "Export…",
        icon: Upload,
        off: t.id !== current?.id ? "Open it first" : onExport ? undefined : "Opens in the editor",
        onPick: () => (onClose(), onExport?.()),
      },
      "-",
      {
        id: "sequence.delete",
        label: "Delete…",
        icon: Trash2,
        keys: key("Delete"),
        danger: true,
        onPick: () => setGone(t),
      },
    ],
  });
  useMenuTools(
    "Timeline · Sequences",
    (on) => {
      const t = list?.find((x) => x.id === on);
      return t ? rowMenu(t) : null;
    },
    undefined,
    {
      screen: "timeline",
      confirms: ["sequence.delete"],
      shown: () => search.shown.map((x) => x.id),
    },
  );
  return (
    <div className="flex flex-col gap-3">
      {search.show && <SearchField {...search.field} label="Search sequences" autoFocus />}
      {list === null && !error && <Skeleton rows={4} />}
      {list?.length === 0 && (
        <EmptyState
          action={
            <button type="button" className="chip h-chip-sm" onClick={onNew}>
              New sequence
            </button>
          }
        >
          No sequences
        </EmptyState>
      )}
      {search.q && !search.rows.length && (
        <NoMatch what="sequences" onClear={() => search.setQ("")} />
      )}
      <ul className="m-0 flex max-h-[50dvh] list-none flex-col gap-1 overflow-y-auto p-0">
        {search.shown.map((t) => (
          <li key={t.id} className="group flex items-center gap-1">
            <button
              type="button"
              id={search.rowId(t)}
              aria-current={t.id === current?.id}
              onClick={() => pick(t)}
              onContextMenu={(e) => openMenu(e, rowMenu(t))}
              className={`flex min-w-0 grow items-center gap-2.5 rounded-field px-3 py-1.5 text-left text-[13px] hover:bg-s3 aria-current:bg-s4 aria-current:font-semibold ${search.rows[search.active] === t ? "sf-on" : ""}`}
            >
              {/* plan 63 TD2: the first clip's picture */}
              {safeUrl(t.thumb_url) ? (
                <img
                  src={safeUrl(t.thumb_url)}
                  alt=""
                  loading="lazy"
                  className="h-[27px] w-12 shrink-0 rounded-[4px] object-cover"
                />
              ) : (
                <span className="h-[27px] w-12 shrink-0 rounded-[4px] bg-s4" aria-hidden />
              )}
              <span className="flex min-w-0 flex-col items-start">
                <span className="max-w-full truncate">
                  <Marked text={t.name} q={search.q} />
                </span>
                <span className="mono text-[12px] font-normal text-t2">{seqMeta(t)}</span>
              </span>
            </button>
            <button
              type="button"
              aria-label={`${t.name}: menu`}
              aria-haspopup="menu"
              className="ghost size-8 shrink-0 px-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
              onClick={(e) => openMenu(e, rowMenu(t))}
            >
              <MoreHorizontal size={16} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={!!gone}
        onClose={() => setGone(null)}
        title={`Delete ${gone?.name ?? ""}?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key"
              onClick={() =>
                gone &&
                void act(async () => {
                  await ok(
                    api.DELETE("/v1/studio/timelines/{timeline_id}", {
                      params: { path: { timeline_id: gone.id } },
                    }),
                  );
                  if (gone.id !== current?.id) {
                    setList((l) => l && l.filter((x) => x.id !== gone.id));
                    setGone(null);
                    return;
                  }
                  setGone(null);
                  onDeleted();
                  onClose();
                })
              }
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-[13px] text-t2">Clips stay in Gallery.</p>
      </Modal>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

/** New sequence (TD3): a name and the Size chip (From first clip, the presets, Custom…); sound is 48 kHz. */
export function NewSequence({
  open,
  onClose,
  onMade,
}: {
  open: boolean;
  onClose: () => void;
  onMade: (t: Timeline) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="New sequence" width="w-[min(92vw,440px)]">
      <NewForm onClose={onClose} onMade={onMade} />
    </Modal>
  );
}

/** The New sequence size presets (TD3); none: from the first clip. */
const NEW_SIZES = [
  { r: "16:9", w: 1280, h: 720 },
  { r: "16:9", w: 1920, h: 1080 },
  { r: "9:16", w: 1080, h: 1920 },
  { r: "1:1", w: 1080, h: 1080 },
];

function NewForm({ onClose, onMade }: { onClose: () => void; onMade: (t: Timeline) => void }) {
  const [name, setName] = useState("");
  // "auto" (from the first clip), a preset's index, or "custom"
  const [size, setSize] = useState<"auto" | "custom" | number>("auto");
  const [w, setW] = useState("1280");
  const [h, setH] = useState("720");
  const [fps, setFps] = useState("24");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dim = (v: string) => Number.isInteger(Number(v)) && Number(v) >= 16 && Number(v) <= 4096;
  const target =
    size === "auto"
      ? null
      : size === "custom"
        ? { width: Number(w), height: Number(h) }
        : { width: NEW_SIZES[size].w, height: NEW_SIZES[size].h };
  const chip =
    size === "auto"
      ? "From first clip"
      : size === "custom"
        ? "Custom"
        : `${NEW_SIZES[size].r} ${NEW_SIZES[size].w}×${NEW_SIZES[size].h}`;
  const sizeMenu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: "Size",
      items: [
        {
          id: "size.auto",
          label: "From first clip",
          checked: size === "auto",
          onPick: () => setSize("auto"),
        },
        ...NEW_SIZES.map((s, i) => ({
          id: `size.${i}`,
          label: s.r,
          meta: `${s.w}×${s.h}`,
          checked: size === i,
          onPick: () => setSize(i),
        })),
        {
          id: "size.custom",
          label: "Custom…",
          checked: size === "custom",
          onPick: () => setSize("custom"),
        },
      ],
    });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        ok(
          api.POST("/v1/studio/timelines", {
            body: {
              name,
              ...(target && {
                target: {
                  ...target,
                  fps: Number(fps) as S<"TimelineTarget">["fps"],
                  sample_rate: 48000,
                },
              }),
            },
          }),
        )
          .then(onMade)
          .catch((e) => setError(message(e)))
          .finally(() => setBusy(false));
      }}
    >
      <label htmlFor="ns-name" className="label m-0">
        Name
      </label>
      <input
        id="ns-name"
        className={field}
        value={name}
        maxLength={120}
        placeholder="Untitled sequence"
        onChange={(e) => setName(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="chip h-chip-sm"
          aria-haspopup="menu"
          aria-label={`Size: ${chip}`}
          onClick={sizeMenu}
        >
          <span className="text-t2">Size ·</span> {chip}
          <ChevronDown size={14} aria-hidden />
        </button>
        {size !== "auto" && (
          <select
            aria-label="Frame rate"
            className="chip h-chip-sm mono appearance-none"
            value={fps}
            onChange={(e) => setFps(e.target.value)}
          >
            {RATES.map(([r]) => (
              <option key={r} value={r}>
                {r} fps
              </option>
            ))}
          </select>
        )}
      </div>
      {size === "custom" && (
        <div className="flex items-center gap-2">
          <input
            aria-label="Width"
            className={`${field} mono w-[96px]`}
            inputMode="numeric"
            value={w}
            onChange={(e) => setW(e.target.value)}
          />
          <span className="text-t2">×</span>
          <input
            aria-label="Height"
            className={`${field} mono w-[96px]`}
            inputMode="numeric"
            value={h}
            onChange={(e) => setH(e.target.value)}
          />
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mfoot">
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="key h-key px-[18px] text-[13px]"
          disabled={busy || (size === "custom" && !(dim(w) && dim(h)))}
        >
          Create
        </button>
      </div>
    </form>
  );
}

/** Re-render the selected clips (or the sequence) with one preset all their workflows have, or their own settings. */
export function Rerender({
  open,
  onClose,
  tl,
  clips,
  size = false,
  workflows,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  tl: Timeline;
  /** V1 clip ids; empty = every clip with a take */
  clips: string[];
  /** 1.113, Re-render at W × H: the sequence's width and height on each workflow's size fields */
  size?: boolean;
  workflows: S<"Workflow">[];
  onDone: (r: S<"TimelineRerenderAnswer">) => void;
}) {
  const v1 = tl.tracks[0].clips.filter((c) => c.take_id && !c.offline);
  // only clips a workflow made re-render (TD5: the others are listed greyed and not counted)
  const chosen = (clips.length ? v1.filter((c) => clips.includes(c.id)) : v1).filter(
    (c) => !!tl.takes[c.take_id!]?.workflow_id,
  );
  const wf = chosen.map((c) => workflows.find((w) => w.id === tl.takes[c.take_id!]?.workflow_id));
  const presets = wf.length
    ? presetNames(wf[0]?.studio).filter((p) =>
        wf.every((w) => w?.studio?.presets && p in w.studio.presets),
      )
    : [];
  const [preset, setPreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const n = chosen.length;
  // the V1 clips asked for that no workflow made (listed greyed: they keep their take)
  const asked = clips.length ? tl.tracks[0].clips.filter((c) => clips.includes(c.id)) : v1;
  const go = () => {
    setBusy(true);
    setError("");
    ok(
      api.POST("/v1/studio/timelines/{timeline_id}/rerender", {
        params: { path: { timeline_id: tl.id } },
        body: {
          revision: tl.revision,
          ...(clips.length && { clips: chosen.map((c) => c.id) }),
          ...(preset && { preset }),
          ...(size && { size: true }),
        },
      }),
    )
      .then(onDone)
      .catch((e) => setError(message(e)))
      .finally(() => setBusy(false));
  };
  // plan 62 TD5: the clips, Own settings or a preset, the runs; empty: nothing to re-render
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={n ? `Re-render · ${n === 1 ? "1 clip" : `${n} clips`}` : "Nothing to re-render"}
      aside={size && n ? `at ${tl.target.width}×${tl.target.height}` : undefined}
      width="w-[min(92vw,460px)]"
      foot={
        n
          ? {
              status: n === 1 ? "1 run" : `${n} runs`,
              actions: (
                <button
                  type="button"
                  className="key h-key px-[18px] text-[13px]"
                  disabled={busy}
                  onClick={go}
                >
                  Re-render
                </button>
              ),
            }
          : { cancel: "Close" }
      }
    >
      {n > 0 && (
        <div className="flex flex-col gap-3">
          <ul className="m-0 flex max-h-[40dvh] list-none flex-col gap-1 overflow-y-auto p-0">
            {asked.map((c) => {
              const made = chosen.includes(c);
              return (
                <li
                  key={c.id}
                  className={`flex h-8 items-center gap-2 rounded-lg bg-s2 px-3 text-[13px] ${made ? "" : "text-t2"}`}
                >
                  <span className="grow truncate">
                    {shotName(c, tl.takes[c.take_id ?? ""]?.title)}
                  </span>
                  {!made && <span className="mono text-[12px]">no workflow</span>}
                </li>
              );
            })}
          </ul>
          <div className="seg w-fit" role="group" aria-label="Settings">
            {[null, ...presets].map((p) => (
              <button
                key={p ?? ""}
                type="button"
                aria-pressed={preset === p}
                onClick={() => setPreset(p)}
              >
                {p ?? "Own settings"}
              </button>
            ))}
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
        </div>
      )}
    </Modal>
  );
}

const ended = (j: Job) => j.status !== "queued" && j.status !== "running";
/** plan 62 TD1: the Export dialog's one height, in every state */
const BOX = "flex min-h-[440px] flex-col gap-3.5";
type ExportReq = S<"TimelineExportCreate">;

const VID = "var(--kind-video)";
const PRESET_ICON: Record<Preset, [typeof Scan, string]> = {
  match: [Link2, "var(--kind-image)"],
  youtube_1080p: [MonitorPlay, "var(--kind-video)"],
  youtube_4k: [Tv, "var(--kind-video)"],
  reel: [Smartphone, "var(--kind-music)"],
  prores_master: [Clapperboard, "var(--warn)"],
};

/** A glowing orb with its glyph (RedesignTimelinePipelinesDeep T1b A; design system ExportDialog). */
function Orb({ Icon, k, size }: { Icon: typeof Scan; k: string; size: number }) {
  return (
    <span
      className="orb"
      aria-hidden
      style={{ ["--k" as string]: k, width: size, height: size } as React.CSSProperties}
    >
      <Icon size={15} strokeWidth={2.1} />
    </span>
  );
}

/** T1b A's preview strip: the sequence's first frame with its length, the file name, then size, rate and ≈ file
 * size as tiles ("—" until the plan comes). */
function Hero({
  thumb,
  plan,
  name,
  setName,
  ext,
  locked,
}: {
  thumb?: string;
  plan: S<"ExportPlan"> | null;
  name: string;
  setName: (n: string) => void;
  ext: string;
  /** a job is running: its name is fixed and the current plan's tiles may not be its settings */
  locked?: boolean;
}) {
  const o = plan?.output;
  return (
    <div className="xhero">
      <span
        className="xth"
        style={thumb ? { backgroundImage: `url(${JSON.stringify(thumb)})` } : undefined}
      >
        {plan && <span className="dur mono">{shortTime(plan.duration_s)}</span>}
      </span>
      <div className="xhc">
        <label className="fname">
          <FileIcon size={15} aria-hidden />
          <input
            aria-label="File name"
            value={name}
            readOnly={locked}
            onChange={(e) => setName(e.target.value)}
          />
          <span className="ext">{ext}</span>
        </label>
        {!locked && (
          <div className="xstats">
            <span title="Size">
              <Scan size={13} aria-hidden />
              <b className="mono">{o ? `${o.width}×${o.height}` : "—"}</b>
            </span>
            <span title="Frame rate">
              <Gauge size={13} aria-hidden />
              <b className="mono">{o ? `${fpsText(o.fps)} fps` : "—"}</b>
            </span>
            <span title="File size" className="big">
              <FileIcon size={13} aria-hidden />
              <b className="mono">{plan ? `≈ ${bytes(plan.estimated_bytes)}` : "—"}</b>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** The Export dialog (alpha.12 row 42, docs/mock/RedesignTimelinePipelinesDeep.dc.html #t1b-a; design system
 * ExportDialog): the preview strip with the file name, the presets as tiles, seven setting cards, the re-encode notes
 * as chips; then the job. `range`: the editor's In–out marks. */
export function Export({
  open,
  onClose,
  tl,
  range = null,
  sending,
}: {
  open: boolean;
  onClose: () => void;
  /** null while Magic's board is still being sent (plan 62 MD15) */
  tl: Timeline | null;
  range?: [number, number] | null;
  /** MD15: the board's send before the export: its step ("baking 1/2"), or why it failed, with Retry */
  sending?: { name: string; line: string | null; error?: string; onRetry: () => void };
}) {
  const [name, setName] = useState(tl?.name ?? sending?.name ?? "");
  const [ext, setExt] = useState(".mp4");
  return (
    <Modal open={open} onClose={onClose} title="Export" width="w-[min(92vw,760px)]">
      {tl ? (
        <ExportBody
          tl={tl}
          onClose={onClose}
          range={range}
          name={name}
          setName={setName}
          ext={ext}
          setExt={setExt}
        />
      ) : (
        <div className={`xset ${BOX}`}>
          <Hero plan={null} name={name} setName={setName} ext={ext} />
          {/* MD15: the board's send first, said in the dialog, Cancel stops waiting; a failure inline with Retry */}
          {sending?.error ? (
            <div className="flex items-center gap-2.5 rounded-field bg-s2 px-3 py-2 text-meta">
              <span className="grow text-bad">{sending.error}</span>
              <button type="button" className="chip sm" onClick={sending.onRetry}>
                Retry
              </button>
            </div>
          ) : (
            <div
              role="status"
              className="flex items-center gap-2.5 rounded-field bg-s2 px-3 py-2 text-meta"
            >
              <span className="grow">
                Sending the board{sending?.line ? ` · ${sending.line}` : ""}
              </span>
              <span className="relative h-1 w-24 overflow-hidden rounded-full bg-s4">
                <span
                  className="absolute inset-y-0 left-0 rounded-full bg-a1"
                  style={{ width: `${sendPct(sending?.line)}%` }}
                />
              </span>
              <button type="button" className="chip sm" onClick={onClose}>
                Cancel
              </button>
            </div>
          )}
          <Skeleton rows={5} />
          <div className="mfoot mt-auto">
            <span className="grow" />
            <button type="button" className="ghost h-key" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="key h-key px-[18px] text-[13px]" disabled>
              Export
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/** How far the board's send is ("baking 1/2": half), for its bar; sending alone a sliver. */
export const sendPct = (line?: string | null) => {
  const m = /(\d+)\/(\d+)/.exec(line ?? "");
  return m ? Math.round((Number(m[1]) / Math.max(1, Number(m[2]))) * 100) : 8;
};

/** A popup's row: ✓ when picked, a value at the right; a pick closes the popup. */
function Row({
  on,
  off,
  mono,
  title,
  onPick,
  children,
}: {
  on: boolean;
  off?: string;
  mono?: string;
  title?: string;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`vr ${on ? "on" : ""} ${off ? "dis" : ""}`}
      aria-pressed={on}
      aria-disabled={off ? true : undefined}
      title={title || off}
      onClick={(e) => {
        if (off) return;
        onPick();
        (e.currentTarget.closest("[popover]") as HTMLElement | null)?.hidePopover?.();
      }}
    >
      <span className="ck">{on ? "✓" : ""}</span>
      {children}
      {mono && <span className="mono">{mono}</span>}
    </button>
  );
}

/** A setting card (T1b A): its orb, its name over its value, the popup under it. */
function Chip({
  label,
  value,
  off,
  Icon,
  k,
  up,
  children,
}: {
  label: string;
  value: string;
  off?: string;
  Icon: typeof Scan;
  k: string;
  /** plan 82: opens upward (the last row's card), 250 wide */
  up?: boolean;
  children: React.ReactNode;
}) {
  return (
    <ChipPop
      label={label}
      value={value}
      off={off}
      width={up ? 250 : 230}
      below={!up}
      chip={{
        className: "sc",
        body: (
          <>
            <Orb Icon={Icon} k={k} size={26} />
            <span className="sv">
              <small className="l">{label}</small> <b>{value}</b>
            </span>
            <ChevronRight size={14} aria-hidden />
          </>
        ),
      }}
    >
      {children}
    </ChipPop>
  );
}

const Sep = () => <span className="sep2" />;
/** plan 82: the Upscale card's last pick (browser), as the last preset */
const UPSCALE_KEY = "helm.export.upscale";
/** plan 82 (T1c-e): Save to, the last pick (browser); first time Gallery */
const SAVE_KEY = "helm.export.save";
type Save = NonNullable<ExportReq["save"]>;
/** A downloaded export's file: an <a download> click on the job's url, named after the file name field. */
function saveFile(url: string, name: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}
const kHz = (r: number) => (r === 44100 ? "44.1" : "48");
const fpsText = (f: number) => String(+f.toFixed(3));

function ExportBody({
  tl,
  onClose,
  range,
  name,
  setName,
  ext,
  setExt,
}: {
  tl: Timeline;
  onClose: () => void;
  range: [number, number] | null;
  name: string;
  setName: (n: string) => void;
  ext: string;
  setExt: (e: string) => void;
}) {
  const hostLabel = useHostLabel();
  const t = tl.target;
  // the preview strip's picture: the first V1 shot that plays (on, online) with a take's thumbnail
  // ponytail: ignores the In–out range (needs clip start times); pick from the range start if that matters
  const first = tl.tracks[0]?.clips.find((c) => c.take_id && !c.off && !c.offline);
  const thumb = safeUrl(first?.take_id ? tl.takes[first.take_id]?.thumb_url : null);
  const [req, setReq] = useState<Settings>(() => ({ preset: lastPreset(t) }));
  const [host, setHost] = useState<string | null>(null);
  const [plan, setPlan] = useState<S<"ExportPlan"> | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [take, setTake] = useState<S<"Take"> | null>(null);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  // plan 82 (T1c): the Upscale card's pick, the last one remembered (first time Auto); the job's upscale runs
  const [saved, setSaved] = useState(() => stored.get(UPSCALE_KEY));
  const [upRuns, setUpRuns] = useState<S<"Run">[]>([]);
  const [save, setSave] = useState<Save>(() =>
    stored.get(SAVE_KEY) === "download" ? "download" : "gallery",
  );
  const [fileBytes, setFileBytes] = useState<number | null>(null);
  // TD1: Replan asks for a new plan; Retry sends the last export again
  const [nonce, setNonce] = useState(0);
  const [sent, setSent] = useState<ExportReq | null>(null);
  const id = tl.id;

  // an export already going (opened again while it runs)
  useEffect(() => {
    ok(
      api.GET("/v1/studio/timelines/{timeline_id}/exports", {
        params: { path: { timeline_id: id } },
      }),
    )
      .then((list) => {
        const going = list.jobs.find((j) => !ended(j));
        if (going) setJob(going);
      })
      .catch((e) => setError(message(e)));
  }, [id]);

  // every change re-plans; a refusal (Reel on 16:9, a host without the codec) keeps the last plan
  const want = JSON.stringify([req, host, nonce]);
  useEffect(() => {
    const [settings, h] = JSON.parse(want) as [Settings, string | null];
    ok(
      api.POST("/v1/studio/timelines/{timeline_id}/export/plan", {
        params: { path: { timeline_id: id } },
        body: { settings, ...(h ? { host: h } : {}) },
      }),
    )
      .then((p) => {
        setPlan(p);
        setError("");
        setExt(p.output.container === "mov" ? ".mov" : ".mp4");
      })
      .catch((e) => setError(message(e)));
  }, [id, want, setExt]);

  // follow the job until it ends; then the take it made
  const jobId = job?.id;
  const done = job ? ended(job) : false;
  useEffect(() => {
    if (!jobId || done) return;
    const iv = setInterval(() => {
      ok(api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: jobId } } }))
        .then(setJob)
        .catch((e) => setError(message(e)));
    }, 1000);
    return () => clearInterval(iv);
  }, [jobId, done]);
  // T1c-d: while the job waits for its upscales, their runs (each second, as the job)
  const waitRuns = job?.upscale?.waiting ? job.upscale.runs.map((r) => r.run_id).join() : "";
  useEffect(() => {
    if (!waitRuns) return;
    const tick = () =>
      Promise.all(
        waitRuns
          .split(",")
          .map((run_id) =>
            ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id } } })),
          ),
      )
        .then(setUpRuns)
        .catch(() => undefined); // the line keeps the last; the job's own poll says what failed
    void tick();
    const iv = setInterval(tick, 1000);
    return () => clearInterval(iv);
  }, [waitRuns]);
  const takeId = job?.status === "succeeded" ? job.take_id : null;
  // T1c-e Download: once it succeeds the browser saves the file (once per job); its size from the link
  const fileUrl = job?.status === "succeeded" && job.save === "download" ? safeUrl(job.url) : null;
  const fileName = `${name.trim() || tl.name}${ext}`;
  const savedJob = useRef("");
  useEffect(() => {
    if (!fileUrl || !jobId || savedJob.current === jobId) return;
    savedJob.current = jobId;
    saveFile(fileUrl, fileName);
    fetch(fileUrl, { method: "HEAD" })
      .then((r) => setFileBytes(Number(r.headers.get("content-length")) || null))
      .catch(() => undefined); // the line goes without its size
  }, [fileUrl, jobId, fileName]);
  useEffect(() => {
    if (!takeId) return;
    ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: takeId } } }))
      .then(setTake)
      .catch((e) => setError(message(e)));
  }, [takeId]);

  // plan 62 TD1: one height in every state; the foot holds the status and the actions
  const foot = (status: React.ReactNode, actions: React.ReactNode) => (
    <div className="mfoot mt-auto">
      {status != null && <span className="mfoot-st">{status}</span>}
      <span className="grow" />
      {actions}
    </div>
  );
  const send = (body: ExportReq) => {
    setError("");
    setSent(body);
    return ok(
      api.POST("/v1/studio/timelines/{timeline_id}/export", {
        params: { path: { timeline_id: id } },
        body,
      }),
    )
      .then((j) => {
        const p = body.settings?.preset ?? req.preset;
        if (p) savePreset(p);
        setJob(j);
      })
      .catch((e) => setError(message(e)));
  };
  const hero = (
    <Hero thumb={thumb} plan={plan} name={name} setName={setName} ext={ext} locked={!!job} />
  );
  // a clip's shot number, else its place (as studio says it)
  const shotOf = (clip: string) => {
    const i = tl.tracks[0]?.clips.findIndex((c) => c.id === clip) ?? -1;
    return tl.tracks[0]?.clips[i]?.number ?? i + 1;
  };
  if (job) {
    const bar = exportProgress(
      job,
      upRuns,
      (clip) => {
        const c = tl.tracks[0]?.clips.find((x) => x.id === clip);
        return (c?.take_id && tl.takes[c.take_id]?.video?.frames) || 0;
      },
      shotOf,
      plan?.frames ?? 0,
    );
    return (
      <div className={`xset ${BOX}`} aria-live="polite">
        {hero}
        {!done && (
          <>
            <span className="flex items-center gap-2">
              <span className="block h-1.5 flex-1 rounded-[3px] bg-s5">
                <span
                  className="block h-1.5 rounded-[3px] bg-a1"
                  style={{ width: `${bar.pct}%` }}
                />
              </span>
            </span>
            <span className="mono text-[13px]">
              {bar.line}
              {bar.tail && <span className="text-t2">{bar.tail}</span>}
            </span>
            {foot(
              null,
              <>
                <button
                  type="button"
                  className="ghost h-key"
                  onClick={() =>
                    ok(
                      api.POST("/v1/studio/media-jobs/{job_id}/cancel", {
                        params: { path: { job_id: job.id } },
                      }),
                    )
                      .then(setJob)
                      .catch((e) => setError(message(e)))
                  }
                >
                  Stop
                </button>
                <button type="button" className="chip" onClick={onClose}>
                  Close
                </button>
              </>,
            )}
          </>
        )}
        {job.status === "succeeded" && job.save === "download" && (
          <>
            <p className="m-0 font-display text-lg font-bold">Downloaded</p>
            <span className="mono text-[13px] text-t2">
              {[fileBytes && bytes(fileBytes), job.mode === "copy" ? "stream copy" : "re-encode"]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {foot(
              null,
              <>
                <button
                  type="button"
                  className="ghost h-key gap-1.5"
                  disabled={!fileUrl}
                  title={fileUrl ? undefined : "Link expired"}
                  onClick={() => fileUrl && saveFile(fileUrl, fileName)}
                >
                  <Download size={13} aria-hidden />
                  Again
                </button>
                <button type="button" className="key h-key px-[18px] text-[13px]" onClick={onClose}>
                  Close
                </button>
              </>,
            )}
          </>
        )}
        {job.status === "succeeded" && job.save !== "download" && (
          <>
            <p className="m-0 font-display text-lg font-bold">Exported</p>
            <span className="mono text-[13px] text-t2">
              {[take && bytes(take.bytes), job.mode === "copy" ? "stream copy" : "re-encode"]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {foot(
              null,
              <>
                <Link
                  href={take ? `/gallery?take=${encodeURIComponent(take.id)}` : "/gallery"}
                  className="chip"
                  onClick={onClose}
                >
                  Show in Gallery
                </Link>
                <button
                  type="button"
                  disabled={!take}
                  onClick={() => setFull(true)}
                  className="key h-key px-[18px] text-[13px]"
                >
                  Open
                </button>
              </>,
            )}
          </>
        )}
        {(job.status === "failed" || job.status === "cancelled") && (
          <>
            {job.status === "cancelled" ? (
              <p className="m-0 text-[13px]">Export stopped</p>
            ) : (
              <ErrorNote>
                Export failed
                <span className="mono block text-[12px] text-t2">
                  {job.failure?.detail ?? "the runner gave no reason"}
                </span>
              </ErrorNote>
            )}
            {foot(
              null,
              <>
                <button type="button" className="ghost h-key" onClick={() => setJob(null)}>
                  Back
                </button>
                {sent && (
                  <button
                    type="button"
                    className="key h-key px-[18px] text-[13px]"
                    onClick={() => void send(sent)}
                  >
                    Retry
                  </button>
                )}
              </>,
            )}
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        {full && take && <FullScreen take={take} onClose={() => setFull(false)} />}
      </div>
    );
  }

  if (!plan)
    return (
      <div className={`xset ${BOX}`}>
        {hero}
        {error ? <ErrorNote>{error}</ErrorNote> : <Skeleton rows={5} />}
        {foot(
          null,
          <>
            <button type="button" className="ghost h-key" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="key h-key px-[18px] text-[13px]" disabled>
              Export
            </button>
          </>,
        )}
      </div>
    );
  const s: Resolved = plan.settings ?? {
    preset: "match",
    video: "h264",
    container: "mp4",
    size: "sequence",
    fps: null,
    quality: "auto",
    audio: { sample_rate: t.sample_rate, kbps: 192 },
    range: null,
    name: null,
  };
  const o = plan.output;
  const set = (change: Partial<Settings>) => setReq(changed(s, change));
  const can = (v: Resolved["video"]) =>
    plan.hosts?.some((h) => h.encoders.some((e) => CODECS[v].encoders.includes(e))) ?? true;
  const [sw, sh] = sizeOf("sequence", t);
  const sizes = (["720p", "1080p", "4k"] as const)
    .map((z) => [z, sizeOf(z, t)] as const)
    .filter(([, [w, h]]) => w !== sw || h !== sh);
  const q = s.quality;
  const rate = (x: (typeof QUALITIES)[number]) => `${mbps(x, o.width, o.height, o.fps)} Mb/s`;
  const runs = hostsFor(plan.hosts ?? [], s.video);

  const below = belowCanvas(plan.below_canvas, shotOf, o);
  // plan 82: the Upscale card's pick and its row (Off: none); nothing below the output size, no upscale
  const pick = upscalePick(saved, plan.upscales);
  const upRow = below && pick !== "off" ? plan.upscales?.find((r) => r.model === pick) : undefined;
  const choose = (p: ExportPick) => {
    stored.set(UPSCALE_KEY, p);
    setSaved(p);
  };
  const naturalOff = !!plan.upscales?.find((r) => r.model === "natural")?.reason;
  // alpha.11 row 8: one line per (code, its own detail), the shot numbers in the line's popup (CountPopup)
  const shapeOf = (clip: string) => {
    const c = tl.tracks[0]?.clips.find((x) => x.id === clip);
    const tk = c ? tl.takes[c.take_id!] : undefined;
    return tk?.width && tk?.height ? `${tk.width} × ${tk.height}` : null;
  };
  const settingsLine = plan.reasons
    .filter((r) => r.code === "settings")
    .map((r) => r.message)
    .join(" · ");
  const lines = groupedReasons(
    plan.reasons.filter((r) => r.code !== "settings"),
    (r) => reasonDetail(r, shapeOf, t),
    shotOf,
  );
  const blocked = plan.blocked[0]?.message;
  // an edit landed since the plan (TD1 Blocked): Replan asks again
  const stale = plan.revision !== tl.revision;
  return (
    <div className={`xset ${BOX}`}>
      {hero}
      <div className="prs" role="radiogroup" aria-label="Presets">
        {PRESETS.map(([p, label]) => {
          const [Icon, k] = PRESET_ICON[p];
          const off = p === "reel" && !is916(t);
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={s.preset === p}
              aria-disabled={off || undefined}
              aria-label={label}
              title={off ? "Needs a 9:16 sequence" : undefined}
              className={`pt bevel ${s.preset === p ? "on" : ""} ${off ? "dis" : ""}`}
              onClick={() => !off && setReq({ preset: p, range: s.range })}
            >
              <Orb Icon={Icon} k={k} size={30} />
              <b>{label}</b>
              {/* TD1: what it makes, under its name */}
              <span className="mono">{presetMeta(p, t)}</span>
            </button>
          );
        })}
      </div>
      <div className="sets">
        <Chip
          label="Video"
          Icon={Film}
          k={VID}
          value={`${CODECS[s.video].label}${s.video !== "prores" && s.container === "mov" ? " · .mov" : ""}`}
        >
          {(["h264", "hevc", "prores"] as const).map((v) => [
            v === "prores" && s.video !== "prores" && (
              <div key="box" className="prow">
                <Seg
                  label="File"
                  value={s.container}
                  options={[
                    ["mp4", ".mp4"],
                    ["mov", ".mov"],
                  ]}
                  onChange={(c) => set({ container: c })}
                />
              </div>
            ),
            v === "prores" && <Sep key="sep" />,
            <Row
              key={v}
              on={s.video === v}
              off={can(v) ? undefined : `No live host encodes ${CODECS[v].label}`}
              mono={!can(v) ? "no host" : v === "prores" ? ".mov" : undefined}
              onPick={() => set({ video: v })}
            >
              {CODECS[v].label}
            </Row>,
          ])}
        </Chip>
        <Chip label="Size" Icon={Scan} k={VID} value={`${o.width} × ${o.height}`}>
          <Row
            on={s.size === "sequence"}
            mono={`${sw} × ${sh}`}
            onPick={() => set({ size: "sequence" })}
          >
            Sequence
          </Row>
          {sizes.length > 0 && <Sep />}
          {sizes.map(([z, [w, h]]) => (
            <Row key={z} on={s.size === z} mono={`${w} × ${h}`} onPick={() => set({ size: z })}>
              {z === "4k" ? "4K" : z}
            </Row>
          ))}
        </Chip>
        <Chip
          label="Frame rate"
          Icon={Gauge}
          k={VID}
          value={s.fps ? String(s.fps) : `Sequence · ${fpsText(t.fps)}`}
        >
          <Row on={s.fps === null} mono={fpsText(t.fps)} onPick={() => set({ fps: null })}>
            Sequence
          </Row>
          <Sep />
          {([24, 25, 30, 60] as const)
            .filter((f) => f !== t.fps)
            .map((f) => (
              <Row key={f} on={s.fps === f} onPick={() => set({ fps: f })}>
                {f}
              </Row>
            ))}
        </Chip>
        <Chip
          label="Quality"
          Icon={Gem}
          k={VID}
          value={q ? `${q[0].toUpperCase()}${q.slice(1)} · ${rate(q)}` : "—"}
          off={q ? undefined : "ProRes sets its own rate"}
        >
          {QUALITIES.map((x) => (
            <Row key={x} on={q === x} mono={rate(x)} onPick={() => set({ quality: x })}>
              {x[0].toUpperCase() + x.slice(1)}
            </Row>
          ))}
        </Chip>
        <Chip
          label="Audio"
          Icon={AudioLines}
          k="var(--kind-sound)"
          value={`AAC ${s.audio.kbps}k · ${kHz(s.audio.sample_rate)} kHz`}
        >
          <div className="prow">
            <span>Rate</span>
            <Seg
              label="Rate"
              value={String(s.audio.sample_rate)}
              options={[
                ["44100", "44.1"],
                ["48000", "48 kHz"],
              ]}
              onChange={(v) => set({ audio: { ...s.audio, sample_rate: Number(v) as 44100 } })}
            />
          </div>
          <div className="prow">
            <span>kb/s</span>
            <Seg
              label="kb/s"
              value={String(s.audio.kbps)}
              options={(["128", "192", "256", "384"] as const).map((k) => [k, k])}
              onChange={(v) => set({ audio: { ...s.audio, kbps: Number(v) as 128 } })}
            />
          </div>
        </Chip>
        <Chip
          label="Range"
          Icon={Scissors}
          k="var(--ok)"
          value={`${s.range ? "In–out" : "Whole"} · ${timecode(plan.duration_s)}`}
        >
          <div className="prow">
            <div className="seg" role="group" aria-label="Range">
              <button type="button" aria-pressed={!s.range} onClick={() => set({ range: null })}>
                Whole
              </button>
              <button
                type="button"
                aria-pressed={!!s.range}
                aria-disabled={range ? undefined : true}
                onClick={() => range && set({ range: { in: range[0], out: range[1] } })}
              >
                In–out
              </button>
            </div>
          </div>
          {s.range ? (
            <div className="prow mono">
              {timecode(s.range.in)} – {timecode(s.range.out)}
            </div>
          ) : (
            !range && <div className="why">No in–out marks (I, O)</div>
          )}
        </Chip>
        <Chip
          label="Runs on"
          Icon={Cpu}
          k="var(--ok)"
          value={host ? hostLabel(host) : `Auto · ${plan.host ? hostLabel(plan.host) : "none"}`}
        >
          <Row
            on={!host}
            mono={host || !plan.host ? undefined : hostLabel(plan.host)}
            onPick={() => setHost(null)}
          >
            Auto
          </Row>
          {runs.length > 0 && <Sep />}
          {runs.map((r) => (
            <Row
              key={r.host}
              on={host === r.host}
              off={r.encoder ? undefined : `Can't encode ${CODECS[s.video].label}`}
              mono={r.encoder ?? "—"}
              onPick={() => setHost(r.host)}
            >
              {hostLabel(r.host)}
            </Row>
          ))}
        </Chip>
        {/* plan 82 (T1c-a to c): Upscale, its pick and the shots below the output size; "—" when none */}
        <Chip
          label="Upscale"
          Icon={Maximize2}
          k="#7ee0c8"
          up
          off={below ? undefined : "All shots at size"}
          value={
            below
              ? `${EXPORT_UPSCALES.find(([p]) => p === pick)![1]}${pick === "off" ? "" : ` · ${below.numbers.length} ${below.numbers.length === 1 ? "shot" : "shots"}`}`
              : "—"
          }
        >
          {EXPORT_UPSCALES.map(([p, label, title]) => {
            const row = plan.upscales?.find((r) => r.model === p);
            return [
              p === "anime" && <Sep key="sep" />,
              <Row
                key={p}
                on={pick === p}
                off={row?.reason ?? undefined}
                mono={row ? (row.reason ?? approx(row.seconds)) : undefined}
                title={p === "auto" ? autoTitle(naturalOff) : title}
                onPick={() => choose(p)}
              >
                {label}
              </Row>,
            ];
          })}
        </Chip>
      </div>
      {/* T1b A: the plan's notes as chips; a counted one opens its shot numbers (CountPopup) */}
      <div className="xnotes">
        <span className="xn on">{plan.stream_copy ? "Stream copy" : "Re-encode"}</span>
        {settingsLine && (
          <span className="xn">
            Settings<span className="mono">{settingsLine}</span>
          </span>
        )}
        {lines.map((l, i) =>
          l.kind === "line" ? (
            <span key={i} className="xn w">
              <TriangleAlert size={13} aria-hidden />
              {l.message}
            </span>
          ) : (
            <CountLine
              key={i}
              warn
              text={reasonWord(l.code, l.count)}
              mono={l.detail || undefined}
              numbers={l.numbers}
            />
          ),
        )}
        {plan.blocked.map((r, i) => (
          <span key={i} role="alert" className="xn bad">
            {r.message}
          </span>
        ))}
        {below && <CountLine warn text={below.text} numbers={below.numbers} />}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      {foot(
        <span className="xct">
          {upRow ? <Clock size={13} aria-hidden /> : <Cpu size={13} aria-hidden />}
          {upRow && <span>{approx(upRow.seconds)}</span>}
          {upRow && " · "}
          {plan.host ?? "no host"}
          {stale && (
            <>
              {" · "}Plan changed ·{" "}
              <button type="button" className="lk" onClick={() => setNonce((n) => n + 1)}>
                Replan
              </button>
            </>
          )}
        </span>,
        <>
          {/* alpha.18 row 3 (T1c-f): Download + an Upscale clears its upscales once the file is saved */}
          <span className="flex flex-col items-center gap-1">
            <span className="seg" role="group" aria-label="Save to" title="Save to">
              {(
                [
                  ["gallery", "Gallery", ImageIcon],
                  ["download", "Download", Download],
                ] as const
              ).map(([v, label, Icon]) => (
                <button
                  key={v}
                  type="button"
                  className="gap-1.5"
                  aria-pressed={save === v}
                  onClick={() => {
                    stored.set(SAVE_KEY, v);
                    setSave(v);
                  }}
                >
                  <Icon size={13} aria-hidden />
                  {label}
                </button>
              ))}
            </span>
            {save === "download" && upRow && (
              <span className="font-mono text-[11px] text-t2">Upscales cleared after download</span>
            )}
          </span>
          <button type="button" className="ghost h-key" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={!!blocked || stale}
            title={blocked}
            className="key h-key px-[18px] text-[13px]"
            onClick={() => {
              const nm = name.trim();
              void send({
                revision: plan.revision,
                settings: { ...changed(s, {}), ...(nm && nm !== tl.name ? { name: nm } : {}) },
                ...(host ? { host } : {}),
                ...(upRow ? { upscale: { model: upRow.model } } : {}),
                ...(save === "download" ? { save } : {}),
              });
            }}
          >
            Export
          </button>
        </>,
      )}
    </div>
  );
}

/** The Export key's second line: "stream copy", "re-encode · 1 still, 3 trimmed", or what blocks it. */
export function planLine(p: S<"ExportPlan"> | null): string {
  if (!p) return "planning…";
  if (p.blocked.length)
    return p.blocked.some((b) => b.code === "offline") ? "blocked · offline clip" : "blocked";
  if (p.stream_copy) return "stream copy";
  const n = (code: string) => p.reasons.filter((r) => r.code === code).length;
  const words: [number, string, string][] = [
    [n("image"), "still", "stills"],
    [n("transition"), "dissolve", "dissolves"],
    [n("gap"), "gap", "gaps"],
    [n("trimmed"), "trimmed", "trimmed"],
  ];
  // the settings reasons are the key's preset (alpha.11 row 10)
  const other =
    p.reasons.filter((r) => r.code !== "settings").length - words.reduce((s, [k]) => s + k, 0);
  words.push([other, "other", "other"]);
  const parts = words.filter(([k]) => k).map(([k, one, many]) => `${k} ${k === 1 ? one : many}`);
  return parts.length ? `re-encode · ${parts.join(", ")}` : "re-encode";
}

// ------------------------------------------------------------------------------------------------ alpha.11 row 8

/** The Export plan's reasons, grouped (design system CountPopup; docs/mock/TimelineDialogs.dc.html, Export frame):
 * reasons sharing a code and its detail (reasonDetail) become one counted line with their shot numbers for the
 * line's popup; a reason that happens once, or one without a detail, stays its plain message. */
export type ReasonLine =
  | { kind: "line"; message: string }
  | { kind: "group"; code: string; count: number; detail: string; numbers: number[] };
export function groupedReasons(
  reasons: { code: string; clip: string | null; message: string }[],
  detailOf: (r: { code: string; clip: string | null; message: string }) => string | null,
  numberOf: (clip: string) => number,
): ReasonLine[] {
  const key = (r: { code: string; clip: string | null; message: string }) => {
    if (!r.clip) return null;
    const d = detailOf(r);
    return d === null ? null : `${r.code}|${d}`;
  };
  const counts = new Map<string, number>();
  for (const r of reasons) {
    const k = key(r);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const seen = new Set<string>();
  const out: ReasonLine[] = [];
  for (const r of reasons) {
    const k = key(r);
    if (!k || (counts.get(k) ?? 0) === 1) {
      out.push({ kind: "line", message: r.message });
      continue;
    }
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({
      kind: "group",
      code: r.code,
      count: counts.get(k)!,
      detail: detailOf(r)!,
      numbers: reasons.filter((o) => key(o) === k).map((o) => numberOf(o.clip!)),
    });
  }
  return out;
}

/** What a grouped line says after its count, in each code's own words: the take's size against the canvas (size,
 * aspect), its rate against the sequence's (frame_rate), else a short fact; "" when the count's word says it (a
 * still, a dissolve, a gap, trimmed); null (stays a plain line) when the detail is not known. */
const REASON_DETAIL: Record<string, string> = {
  container: "not MP4 or MOV",
  codec: "not H.264",
  pixel_format: "not yuv420p",
  field_order: "interlaced",
  not_probed: "no stream facts",
  speed: "speed fill",
  profile: "profile differs",
  level: "level differs",
  time_base: "time base differs",
  colour: "colour differs",
  parameter_sets: "parameter sets differ",
};
export function reasonDetail(
  r: { code: string; clip: string | null; message: string },
  shapeOf: (clip: string) => string | null,
  target: { width: number; height: number; fps: number },
): string | null {
  if (!r.clip) return null;
  if (r.code === "size" || r.code === "aspect") {
    const s = shapeOf(r.clip);
    if (!s) return null;
    return r.code === "size"
      ? `${s} · canvas ${target.width} × ${target.height}`
      : `${s} · non-square pixels`;
  }
  if (r.code === "frame_rate") {
    const fps = /runs at (\S+) fps/.exec(r.message)?.[1]; // studio's "Shot 3 runs at 30/1 fps; the sequence at 24"
    return fps ? `${fps.replace(/\/1$/, "")} fps, sequence ${target.fps}` : null;
  }
  return REASON_DETAIL[r.code] ?? "";
}

/** The grouped line's word for its code (the Export key's words, alpha.11 row 8): "3 dissolves", else "shots". */
export function reasonWord(code: string, n: number): string {
  const words: Record<string, [string, string]> = {
    image: ["still", "stills"],
    transition: ["dissolve", "dissolves"],
    gap: ["gap", "gaps"],
    trimmed: ["trimmed", "trimmed"],
  };
  const [one, many] = words[code] ?? ["shot", "shots"];
  return `${n} ${n === 1 ? one : many}`;
}

/** A line that counts N things and opens their numbers in a popup (design system CountPopup; docs/mock/
 * TimelineDialogs.dc.html, Export frame): the line never grows the dialog, the numbers scroll in their own pane. */
function CountLine({
  text,
  mono,
  numbers,
  warn,
}: {
  text: string;
  mono?: string;
  numbers: number[];
  warn?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pop = useId(); // one per line: several lines show at once
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("keydown", key);
    document.addEventListener("mousedown", away);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("mousedown", away);
    };
  }, [open]);
  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        className={warn ? "upwarn countline" : "countline"}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? pop : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {warn && <TriangleAlert size={13} aria-hidden />}
        {text}
        {mono && <span className="mono text-[12px] font-normal text-t2">{mono}</span>}
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div id={pop} role="dialog" aria-label={text} className="pop countpop">
          <div className="nums">{numbers.join(", ")}</div>
        </div>
      )}
    </div>
  );
}

/** A link to a re-render's batch. */
export const BatchLink = ({ id }: { id: string }) => (
  <Link href={`/pipelines/batches/${encodeURIComponent(id)}`} className="lk">
    Open the batch
  </Link>
);
