"use client";
// The Timeline screen's dialogs (docs/mock/TimelineDialogs.dc.html): Sequences (switch, rename, clone, delete), New
// sequence, Re-render (a preset over the selected clips) and Export (the plan first, then the job's progress, cancel
// and the exported take in the media viewer).
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ErrorNote, Modal } from "@/components/kit";
import { Marked, NoMatch, SearchField, useSearch } from "@/components/search";
import { FullScreen } from "@/components/media";
import { Switch } from "@/components/hub";
import { about, belowCanvas } from "@/lib/upscale";
import { api, message, ok, type S } from "@/lib/api";
import { mb } from "@/lib/format";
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
}: {
  open: boolean;
  onClose: () => void;
  current: Timeline | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRenamed: (t: Timeline) => void;
  onDeleted: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Sequences" width="w-[min(92vw,440px)]">
      <SequenceList
        current={current}
        onOpen={onOpen}
        onNew={onNew}
        onRenamed={onRenamed}
        onDeleted={onDeleted}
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
  onClose,
}: {
  current: Timeline | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onRenamed: (t: Timeline) => void;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<Summary[] | null>(null);
  const [error, setError] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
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
  return (
    <div className="flex flex-col gap-3">
      {search.show && <SearchField {...search.field} label="Search sequences" autoFocus />}
      <button type="button" className="chip bevel justify-center rounded-[10px]" onClick={onNew}>
        + New sequence
      </button>
      {list === null && !error && <p className="m-0 text-t2">Loading…</p>}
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
              className={`h-9 w-full rounded-[10px] px-3 text-left text-[13px] aria-current:bg-s4 aria-current:font-semibold ${search.rows[search.active] === t ? "sf-on" : ""}`}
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
          <button type="submit" className="chip bevel rounded-[10px]" disabled={!name.trim()}>
            Save
          </button>
        </form>
      )}
      {current && name === null && !confirm && (
        <div className="flex gap-2">
          <button
            type="button"
            className="chip bevel rounded-[10px]"
            onClick={() => setName(current.name)}
          >
            Rename
          </button>
          <button
            type="button"
            className="chip bevel rounded-[10px]"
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
          <button
            type="button"
            className="chip bevel rounded-[10px] text-bad"
            onClick={() => setConfirm(true)}
          >
            Delete
          </button>
        </div>
      )}
      {current && confirm && (
        <div role="alert" className="flex flex-col gap-2 rounded-xl bg-s3 p-3 text-[13px]">
          Delete {current.name}? Its clips stay in the gallery; an unfinished export is cancelled.
          <div className="flex gap-2">
            <button
              type="button"
              className="chip bevel rounded-[10px]"
              onClick={() => setConfirm(false)}
            >
              Keep it
            </button>
            <button
              type="button"
              className="chip bevel rounded-[10px] text-bad"
              onClick={() =>
                void act(async () => {
                  await ok(
                    api.DELETE("/v1/studio/timelines/{timeline_id}", {
                      params: { path: { timeline_id: current.id } },
                    }),
                  );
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
        <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="h-10 rounded-[10px] bg-a1 px-[18px] text-[13px] font-semibold text-on1"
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
              className="chip bevel rounded-[10px] aria-pressed:outline-2 aria-pressed:outline-a1"
            >
              {p ?? "Each clip's own settings"}
            </button>
          ))}
        </div>
        {!n && <p className="m-0 text-[13px] text-t2">No clip here was made by a workflow.</p>}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex justify-end gap-2">
          <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="h-10 rounded-[10px] bg-a1 px-[18px] text-[13px] font-semibold text-on1"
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
const size = (b: number) => `${mb(b)} MB`;

/** The Export dialog: the plan (stream copy, or why it re-encodes; what blocks it), then the job. */
export function Export({
  open,
  onClose,
  tl,
}: {
  open: boolean;
  onClose: () => void;
  tl: Timeline;
}) {
  return (
    <Modal open={open} onClose={onClose} title={`Export ${tl.name}`} width="w-[min(92vw,480px)]">
      <ExportBody tl={tl} onClose={onClose} />
    </Modal>
  );
}

function ExportBody({ tl, onClose }: { tl: Timeline; onClose: () => void }) {
  const [plan, setPlan] = useState<S<"ExportPlan"> | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [take, setTake] = useState<S<"Take"> | null>(null);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  // API 1.124 (Upscale frame 5E): Upscale them first, on by default when shots are below the canvas
  const [upFirst, setUpFirst] = useState(true);
  const id = tl.id;

  useEffect(() => {
    const p = { params: { path: { timeline_id: id } } };
    Promise.all([
      ok(api.POST("/v1/studio/timelines/{timeline_id}/export/plan", { ...p, body: {} })),
      ok(api.GET("/v1/studio/timelines/{timeline_id}/exports", p)),
    ])
      .then(([pl, list]) => {
        setPlan(pl);
        const going = list.jobs.find((j) => !ended(j));
        if (going) setJob(going);
      })
      .catch((e) => setError(message(e)));
  }, [id]);

  // follow the job until it ends; then the take it made
  const jobId = job?.id;
  const done = job ? ended(job) : false;
  useEffect(() => {
    if (!jobId || done) return;
    const t = setInterval(() => {
      ok(api.GET("/v1/studio/media-jobs/{job_id}", { params: { path: { job_id: jobId } } }))
        .then(setJob)
        .catch((e) => setError(message(e)));
    }, 1000);
    return () => clearInterval(t);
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
                className="chip bevel rounded-[10px]"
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
              <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
                Close
              </button>
            </div>
          </>
        )}
        {job.status === "succeeded" && (
          <>
            <p className="m-0 text-[13px]">
              Exported · {job.mode === "copy" ? "stream copy" : "re-encode"}
              {take ? ` · ${size(take.bytes)}` : ""}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                disabled={!take}
                onClick={() => setFull(true)}
                className="h-10 rounded-[10px] bg-a1 px-[18px] text-[13px] font-semibold text-on1"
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
                className="chip bevel rounded-[10px]"
                onClick={() => setJob(null)}
              >
                Back to the plan
              </button>
            </div>
          </>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
        {full && take && (
          <FullScreen take={take} onClose={() => setFull(false)} onStep={() => {}} />
        )}
      </div>
    );
  }

  if (!plan)
    return error ? <ErrorNote>{error}</ErrorNote> : <p className="m-0 text-t2">Planning…</p>;
  const o = plan.output;
  const host = plan.host
    ? `${plan.host} · ${plan.hardware ? "VideoToolbox" : "software (libx264)"}`
    : "no host can run it now";
  const below = belowCanvas(plan.below_canvas, (clip) => {
    // its shot number, else its place (as studio says it)
    const i = tl.tracks[0]?.clips.findIndex((c) => c.id === clip) ?? -1;
    return tl.tracks[0]?.clips[i]?.number ?? i + 1;
  });
  const upscale = !!below && upFirst;
  // alpha.11 row 8: one line per (code, its own detail), the shot numbers in the line's popup (CountPopup)
  const shapeOf = (clip: string) => {
    const c = tl.tracks[0]?.clips.find((x) => x.id === clip);
    const t = c ? tl.takes[c.take_id!] : undefined;
    return t?.width && t?.height ? `${t.width} × ${t.height}` : null;
  };
  const lines = groupedReasons(
    plan.reasons,
    (r) => reasonDetail(r, shapeOf, tl.target),
    (clip) => {
      const i = tl.tracks[0]?.clips.findIndex((c) => c.id === clip) ?? -1;
      return tl.tracks[0]?.clips[i]?.number ?? i + 1;
    },
  );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-s3 px-3 py-2.5 text-[13px]">
        <b>{plan.stream_copy ? "Stream copy" : "Re-encode"}</b>
        <span className="mono text-[12px] text-t2">
          H.264
          {o.video_bitrate ? ` · ${(o.video_bitrate / 1e6).toFixed(1)} Mb/s` : " · copied"} · AAC
          192 kb/s
        </span>
      </div>
      {lines.length > 0 && (
        <div className="m-0 flex flex-col gap-1.5">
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
        </div>
      )}
      {plan.blocked.length > 0 && (
        <ul role="alert" className="m-0 flex flex-col gap-1 pl-[18px] text-[13px] text-bad">
          {plan.blocked.map((r, i) => (
            <li key={i}>{r.message}</li>
          ))}
        </ul>
      )}
      {below && (
        <>
          <CountLine warn text={below.text} numbers={below.numbers} />
          <label className="upsw">
            <Switch on={upFirst} label="Upscale them first" onClick={() => setUpFirst((v) => !v)} />
            <span>Upscale them first</span>
          </label>
        </>
      )}
      <p className="m-0 text-[12px] text-t2">Sound is always re-encoded, so cuts stay in sync.</p>
      <div className="flex justify-between gap-2.5 text-[13px]">
        <span>Length · size</span>
        <span className="mono text-[12px] text-t2">
          {timecode(plan.duration_s)} · about {size(plan.estimated_bytes)}
        </span>
      </div>
      <div className="flex justify-between gap-2.5 text-[13px]">
        <span>Runs on</span>
        <span className="mono text-[12px] text-t2">{host}</span>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex items-center justify-end gap-2">
        {upscale && <b className="mono mr-auto text-[12px] font-medium">{about(below.seconds)}</b>}
        <button type="button" className="chip bevel rounded-[10px]" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={plan.blocked.length > 0 || plan.revision !== tl.revision}
          className="h-10 rounded-[10px] bg-a1 px-[18px] text-[13px] font-semibold text-on1 disabled:opacity-55"
          onClick={() => {
            setError("");
            ok(
              api.POST("/v1/studio/timelines/{timeline_id}/export", {
                params: { path: { timeline_id: id } },
                body: { revision: plan.revision, ...(upscale ? { upscale: { model: "3b" } } : {}) },
              }),
            )
              .then(setJob)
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
  const other = p.reasons.length - words.reduce((s, [k]) => s + k, 0);
  words.push([other, "other", "other"]);
  const parts = words.filter(([k]) => k).map(([k, one, many]) => `${k} ${k === 1 ? one : many}`);
  return `re-encode · ${parts.join(", ")}`;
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
    return r.code === "size" ? `${s} · canvas ${target.width} × ${target.height}` : `${s} · non-square pixels`;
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
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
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
