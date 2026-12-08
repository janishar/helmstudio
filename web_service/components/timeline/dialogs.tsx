"use client";
// The Timeline screen's dialogs (docs/mock/TimelineDialogs.dc.html): Sequences (switch, rename, clone, delete), New
// sequence, Re-render (a preset over the selected clips) and Export (the plan first, then the job's progress, cancel
// and the exported take in the media viewer).
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  Copy,
  Film,
  MonitorPlay,
  Pencil,
  Scan,
  Smartphone,
  Trash2,
  Upload,
} from "lucide-react";
import { key, openMenu, type Item } from "@/components/context-menu";
import { askName } from "@/components/name-dialog";
import { useMenuTools } from "@/components/assistant/tools";
import { Skeleton, ErrorNote, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { FullScreen } from "@/components/media";
import { Switch } from "@/components/hub";
import { ChipPop } from "@/components/magic/request";
import { Seg } from "@/components/gallery/revoice";
import { about, belowCanvas } from "@/lib/upscale";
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
  savePreset,
  sizeOf,
  type Preset,
  type Resolved,
  type Settings,
} from "@/lib/export-settings";
import { presetNames } from "@/lib/studio";
import { RATES, shortTime, timecode } from "@/lib/timeline";

type Timeline = S<"Timeline">;
type Summary = S<"TimelineSummary">;
type Job = S<"MediaJob">;

const field = "in h-[38px]";

/** The sequence list (the name's ⌄): open one, + New sequence, rename, clone (alpha.5 item 12) or delete the current one. */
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
    <Modal open={open} onClose={onClose} title="Sequences" width="w-[min(92vw,440px)]">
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
  const [name, setName] = useState<string | null>(null);
  // the sequence whose Delete waits for its confirm (the current one, or a row's menu)
  const [gone, setGone] = useState<Summary | Timeline | null>(null);
  const confirm = !!gone;
  const setConfirm = (on: boolean) => setGone(on ? current : null);
  const [cloning, setCloning] = useState(false);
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
  /** A sequence row's menu (Menus 1.11): Open ↵, Rename, Duplicate, Export… (the open one), Delete ⌫. */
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
      { id: "sequence.duplicate", label: "Duplicate", icon: Copy, onPick: () => void duplicate(t) },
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
        label: "Delete",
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
      <button type="button" className="chip bevel justify-center rounded-field" onClick={onNew}>
        + New sequence
      </button>
      {list === null && !error && <Skeleton rows={4} />}
      {search.q && !search.rows.length && (
        <NoMatch what="sequences" onClear={() => search.setQ("")} />
      )}
      <ul className="m-0 flex max-h-[50dvh] list-none flex-col gap-1 overflow-y-auto p-0">
        {search.shown.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              id={search.rowId(t)}
              aria-current={t.id === current?.id}
              onClick={() => pick(t)}
              onContextMenu={(e) => openMenu(e, rowMenu(t))}
              className={`h-9 w-full rounded-field px-3 text-left text-[13px] aria-current:bg-s4 aria-current:font-semibold ${search.rows[search.active] === t ? "sf-on" : ""}`}
            >
              <Marked text={t.name} q={search.q} />{" "}
              <span className="mono text-[12px] font-normal text-t2">
                · {t.clips === 1 ? "1 clip" : `${t.clips} clips`} · {shortTime(t.duration_s)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {current && name !== null && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              const t = await ok(
                api.PATCH("/v1/studio/timelines/{timeline_id}", {
                  params: { path: { timeline_id: current.id } },
                  body: { name },
                }),
              );
              onRenamed(t);
              setList((l) => l && l.map((x) => (x.id === t.id ? { ...x, name: t.name } : x)));
              setName(null);
            });
          }}
        >
          <label htmlFor="tl-name" className="sr-only">
            Name
          </label>
          <input
            id="tl-name"
            className={field}
            value={name}
            maxLength={120}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="chip bevel rounded-field" disabled={!name.trim()}>
            Save
          </button>
        </form>
      )}
      {current && name === null && !confirm && (
        <div className="flex gap-2">
          <button
            type="button"
            className="chip bevel rounded-field"
            onClick={() => setName(current.name)}
          >
            Rename
          </button>
          <button
            type="button"
            className="chip bevel rounded-field"
            title="A copy of this sequence: clips, sound, markers, cast, look, size; the same takes, nothing re-rendered"
            disabled={cloning}
            onClick={() => {
              setCloning(true);
              void act(async () => {
                const t = await ok(
                  api.POST("/v1/studio/timelines", { body: { from_timeline_id: current.id } }),
                );
                onOpen(t.id);
                onClose();
              }).finally(() => setCloning(false));
            }}
          >
            Clone
          </button>
          <button type="button" className="chip danger" onClick={() => setConfirm(true)}>
            Delete
          </button>
        </div>
      )}
      {gone && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl bg-s3 p-3 text-[13px]">
          Delete {gone.name}? Its clips stay in the gallery; an unfinished export is cancelled.
          <div className="flex gap-2">
            <button
              type="button"
              className="chip bevel rounded-field"
              onClick={() => setConfirm(false)}
            >
              Keep it
            </button>
            <button
              type="button"
              className="chip bevel rounded-field text-bad"
              onClick={() =>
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
                  onDeleted();
                  onClose();
                })
              }
            >
              Delete
            </button>
          </div>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

/** New sequence: name, size and frame rate (or from the first clip); sound is 48 kHz. */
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

function NewForm({ onClose, onMade }: { onClose: () => void; onMade: (t: Timeline) => void }) {
  const [name, setName] = useState("");
  const [w, setW] = useState("1280");
  const [h, setH] = useState("720");
  const [fps, setFps] = useState("24");
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dim = (v: string) => Number.isInteger(Number(v)) && Number(v) >= 16 && Number(v) <= 4096;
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
              ...(!auto && {
                target: {
                  width: Number(w),
                  height: Number(h),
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
      <label htmlFor="ns-name" className="text-[13px]">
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
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label htmlFor="ns-w" className="label">
            Width
          </label>
          <input
            id="ns-w"
            className={field}
            inputMode="numeric"
            value={w}
            disabled={auto}
            onChange={(e) => setW(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="ns-h" className="label">
            Height
          </label>
          <input
            id="ns-h"
            className={field}
            inputMode="numeric"
            value={h}
            disabled={auto}
            onChange={(e) => setH(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="ns-fps" className="label">
            Frame rate
          </label>
          <select
            id="ns-fps"
            className={field}
            value={fps}
            disabled={auto}
            onChange={(e) => setFps(e.target.value)}
          >
            {RATES.map(([r]) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex items-center gap-2.5 text-[13px]">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => setAuto(e.target.checked)}
          className="accent-a1"
        />
        Size and frame rate from the first clip
      </label>
      <p className="m-0 text-[12px] text-t2">
        With no clip yet: 1280 × 720 · 24 fps. Sound is 48 kHz.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex justify-end gap-2">
        <button type="button" className="chip bevel rounded-field" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="h-10 rounded-field bg-a1 px-[18px] text-[13px] font-semibold text-on1"
          disabled={busy || (!auto && !(dim(w) && dim(h)))}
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
  const chosen = clips.length ? v1.filter((c) => clips.includes(c.id)) : v1;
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
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        size
          ? `Re-render ${n === 1 ? "" : `${n} `}at ${tl.target.width} × ${tl.target.height}`
          : clips.length
            ? `Re-render ${n === 1 ? "1 clip" : `${n} clips`}`
            : "Re-render the sequence"
      }
      width="w-[min(92vw,460px)]"
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[12px] text-t2">
          One pipeline, a step per clip with its own template, seed and inputs; a clip that starts
          from another&apos;s last frame waits for it. Runs as a batch; each result becomes the
          slot&apos;s current take.
          {size &&
            ` At the sequence's size, ${tl.target.width} × ${tl.target.height}: a workflow without size fields keeps its own.`}
        </p>
        <span className="text-[13px]" id="rr-preset">
          Preset
        </span>
        <div role="group" aria-labelledby="rr-preset" className="flex flex-wrap gap-2">
          {[null, ...presets].map((p) => (
            <button
              key={p ?? ""}
              type="button"
              aria-pressed={preset === p}
              onClick={() => setPreset(p)}
              className="chip bevel rounded-field aria-pressed:outline-2 aria-pressed:outline-a1"
            >
              {p ?? "Each clip's own settings"}
            </button>
          ))}
        </div>
        {!n && <p className="m-0 text-[13px] text-t2">No clip here was made by a workflow.</p>}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-2">
          <button type="button" className="chip bevel rounded-field" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="h-10 rounded-field bg-a1 px-[18px] text-[13px] font-semibold text-on1"
            disabled={busy || !n}
            onClick={() => {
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
            }}
          >
            Re-render
          </button>
        </div>
      </div>
    </Modal>
  );
}

const ended = (j: Job) => j.status !== "queued" && j.status !== "running";

const PRESET_ICON: Record<Preset, typeof Scan> = {
  match: Scan,
  youtube_1080p: MonitorPlay,
  youtube_4k: MonitorPlay,
  reel: Smartphone,
  prores_master: Film,
};

/** The Export dialog (alpha.11 row 10, docs/mock/ExportSettings.dc.html; design system ExportDialog): the file name, a
 * preset, seven setting chips, the plan's facts; then the job. `range`: the editor's In–out marks. */
export function Export({
  open,
  onClose,
  tl,
  range = null,
}: {
  open: boolean;
  onClose: () => void;
  tl: Timeline;
  range?: [number, number] | null;
}) {
  const [name, setName] = useState(tl.name);
  const [ext, setExt] = useState(".mp4");
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Export"
      width="w-[min(92vw,760px)]"
      tools={
        <label className="fname">
          <input aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} />
          <span className="ext">{ext}</span>
        </label>
      }
    >
      <ExportBody tl={tl} onClose={onClose} range={range} name={name} setExt={setExt} />
    </Modal>
  );
}

/** A popup's row: ✓ when picked, a value at the right; a pick closes the popup. */
function Row({
  on,
  off,
  mono,
  onPick,
  children,
}: {
  on: boolean;
  off?: string;
  mono?: string;
  onPick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`vr ${on ? "on" : ""} ${off ? "dis" : ""}`}
      aria-pressed={on}
      aria-disabled={off ? true : undefined}
      title={off}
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

/** A setting chip (ChipPopup's setting chip): its name over its value, the popup under it. */
function Chip({
  label,
  value,
  off,
  children,
}: {
  label: string;
  value: string;
  off?: string;
  children: React.ReactNode;
}) {
  return (
    <ChipPop
      label={label}
      value={value}
      off={off}
      width={230}
      below
      chip={{
        className: "sc",
        body: (
          <>
            <span className="v">
              <span className="l">{label}</span> <b>{value}</b>
            </span>
            <ChevronDown size={14} aria-hidden />
          </>
        ),
      }}
    >
      {children}
    </ChipPop>
  );
}

const Sep = () => <span className="sep2" />;
const kHz = (r: number) => (r === 44100 ? "44.1" : "48");
const fpsText = (f: number) => String(+f.toFixed(3));

function ExportBody({
  tl,
  onClose,
  range,
  name,
  setExt,
}: {
  tl: Timeline;
  onClose: () => void;
  range: [number, number] | null;
  name: string;
  setExt: (e: string) => void;
}) {
  const t = tl.target;
  const [req, setReq] = useState<Settings>(() => ({ preset: lastPreset(t) }));
  const [host, setHost] = useState<string | null>(null);
  const [plan, setPlan] = useState<S<"ExportPlan"> | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [take, setTake] = useState<S<"Take"> | null>(null);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  // API 1.124 (Upscale frame 5E): Upscale them first, on by default when shots are below the canvas
  const [upFirst, setUpFirst] = useState(true);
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
  const want = JSON.stringify([req, host]);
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
  const takeId = job?.status === "succeeded" ? job.take_id : null;
  useEffect(() => {
    if (!takeId) return;
    ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: takeId } } }))
      .then(setTake)
      .catch((e) => setError(message(e)));
  }, [takeId]);

  if (job) {
    const pr = job.progress;
    return (
      <div className="flex flex-col gap-3" aria-live="polite">
        {!done && (
          <>
            <span className="flex items-center gap-2">
              <span className="block h-1.5 flex-1 rounded-[3px] bg-s5">
                <span
                  className="block h-1.5 rounded-[3px] bg-a1"
                  style={{ width: `${pr ? (100 * pr.frames) / Math.max(1, pr.total) : 0}%` }}
                />
              </span>
              <small className="mono text-[12px] text-t2">
                {job.upscale?.waiting
                  ? `upscaling ${job.upscale.runs.length} first`
                  : pr
                    ? `frame ${pr.frames} / ${pr.total}`
                    : job.status}
              </small>
            </span>
            <p className="m-0 text-[12px] text-t2">
              You can leave this screen; the export keeps going and lands in the gallery.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="chip bevel rounded-field"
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
                Cancel export
              </button>
              <button type="button" className="chip bevel rounded-field" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
        {job.status === "succeeded" && (
          <>
            <p className="m-0 text-[13px]">
              Exported · {job.mode === "copy" ? "stream copy" : "re-encode"}
              {take ? ` · ${bytes(take.bytes)}` : ""}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="chip bevel rounded-field" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                disabled={!take}
                onClick={() => setFull(true)}
                className="h-10 rounded-field bg-a1 px-[18px] text-[13px] font-semibold text-on1"
              >
                Open the take
              </button>
            </div>
          </>
        )}
        {(job.status === "failed" || job.status === "cancelled") && (
          <>
            <p className="m-0 text-[13px] text-bad">
              {job.status === "cancelled"
                ? "Export cancelled."
                : `Export failed: ${job.failure?.detail ?? "the runner gave no reason"}`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="chip bevel rounded-field"
                onClick={() => setJob(null)}
              >
                Back to the plan
              </button>
            </div>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        {full && take && <FullScreen take={take} onClose={() => setFull(false)} />}
      </div>
    );
  }

  if (!plan)
    return error ? <ErrorNote>{error}</ErrorNote> : <p className="m-0 text-t2">Planning…</p>;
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

  const below = belowCanvas(plan.below_canvas, (clip) => {
    // its shot number, else its place (as studio says it)
    const i = tl.tracks[0]?.clips.findIndex((c) => c.id === clip) ?? -1;
    return tl.tracks[0]?.clips[i]?.number ?? i + 1;
  });
  const upscale = !!below && upFirst;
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
    (clip) => {
      const i = tl.tracks[0]?.clips.findIndex((c) => c.id === clip) ?? -1;
      return tl.tracks[0]?.clips[i]?.number ?? i + 1;
    },
  );
  const blocked = plan.blocked[0]?.message;
  return (
    <div className="xset flex flex-col gap-3.5">
      <div className="prs" role="radiogroup" aria-label="Presets">
        {PRESETS.map(([p, label]) => {
          const Icon = PRESET_ICON[p];
          const off = p === "reel" && !is916(t);
          return (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={s.preset === p}
              aria-disabled={off || undefined}
              title={off ? "Needs a 9:16 sequence" : undefined}
              className={`pt ${s.preset === p ? "on" : ""} ${off ? "dis" : ""}`}
              onClick={() => !off && setReq({ preset: p, range: s.range })}
            >
              <Icon size={16} aria-hidden />
              {label}
            </button>
          );
        })}
      </div>
      <div className="sets">
        <Chip
          label="Video"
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
        <Chip label="Size" value={`${o.width} × ${o.height}`}>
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
        <Chip label="Frame rate" value={s.fps ? String(s.fps) : `Sequence · ${fpsText(t.fps)}`}>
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
          value={q ? `${q[0].toUpperCase()}${q.slice(1)} · ${rate(q)}` : "—"}
          off={q ? undefined : "ProRes sets its own rate"}
        >
          {QUALITIES.map((x) => (
            <Row key={x} on={q === x} mono={rate(x)} onPick={() => set({ quality: x })}>
              {x[0].toUpperCase() + x.slice(1)}
            </Row>
          ))}
        </Chip>
        <Chip label="Audio" value={`AAC ${s.audio.kbps}k · ${kHz(s.audio.sample_rate)} kHz`}>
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
        <Chip label="Runs on" value={host ?? `Auto · ${plan.host ?? "none"}`}>
          <Row
            on={!host}
            mono={host ? undefined : (plan.host ?? undefined)}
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
              {r.host}
            </Row>
          ))}
        </Chip>
      </div>
      <div className="facts">
        <div className="fl">
          <b>{plan.stream_copy ? "Stream copy" : "Re-encode"}</b>
          <span className="m r">
            {timecode(plan.duration_s)} · about {bytes(plan.estimated_bytes)}
          </span>
        </div>
        {settingsLine && (
          <div className="xline flat">
            Settings<span className="m">{settingsLine}</span>
          </div>
        )}
        {lines.map((l, i) =>
          l.kind === "line" ? (
            <p key={i} className="m-0 text-[13px]">
              {l.message}
            </p>
          ) : (
            <CountLine
              key={i}
              text={reasonWord(l.code, l.count)}
              mono={l.detail || undefined}
              numbers={l.numbers}
            />
          ),
        )}
        {plan.blocked.map((r, i) => (
          <div key={i} role="alert" className="fl bad">
            {r.message}
          </div>
        ))}
        {below && (
          <>
            <CountLine warn text={below.text} numbers={below.numbers} />
            <label className="upsw">
              <Switch
                on={upFirst}
                label="Upscale them first"
                onClick={() => setUpFirst((v) => !v)}
              />
              <span>Upscale them first</span>
            </label>
          </>
        )}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex items-center justify-end gap-2">
        {upscale && <b className="mono mr-auto text-[12px] font-medium">{about(below.seconds)}</b>}
        <button type="button" className="chip bevel rounded-field" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={!!blocked || plan.revision !== tl.revision}
          title={blocked}
          className="h-10 rounded-field bg-a1 px-[18px] text-[13px] font-semibold text-on1 disabled:opacity-55"
          onClick={() => {
            setError("");
            const nm = name.trim();
            ok(
              api.POST("/v1/studio/timelines/{timeline_id}/export", {
                params: { path: { timeline_id: id } },
                body: {
                  revision: plan.revision,
                  settings: { ...changed(s, {}), ...(nm && nm !== tl.name ? { name: nm } : {}) },
                  ...(host ? { host } : {}),
                  ...(upscale ? { upscale: { model: "3b" } } : {}),
                },
              }),
            )
              .then((j) => {
                savePreset(s.preset);
                setJob(j);
              })
              .catch((e) => setError(message(e)));
          }}
        >
          Export
        </button>
      </div>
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
  <Link href={`/pipelines/batches/${encodeURIComponent(id)}`} className="underline">
    Open the batch
  </Link>
);
