"use client";
// Background runs in the Assistant (plan 80, API 1.169; docs/mock/AssistantBackground.dc.html BG1-BG7, ContextMenus
// 35): a run the chat stopped waiting on is a live line (progress read every 5 s while the drawer is open), then its
// result card (Continue, Open, Retry); "2 running" in the header lists them; a toast says when one ends while the
// drawer is closed. Each has its right-click menu (ids bgrun.*).
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Copy, Images, LoaderCircle, Play, RotateCcw, Square } from "lucide-react";
import { api, ok, type S } from "@/lib/api";
import { clock, safeUrl } from "@/lib/format";
import { useTakes } from "@/lib/take-cache";
import { openMenu, type Item } from "@/components/context-menu";
import { Modal } from "@/components/kit";

export type RunCard = S<"AssistantRunCard">;
type Probe = { status: string; pct?: number; ahead?: number; since: number; session: string };
const PROBE_MS = 5000;

/** The runs' state, read every 5 s while `on` (the drawer open); ponytail: one GET per running run, a thread-events
 * fan-out if many at once ever get heavy. */
export function useRunProbe(ids: string[], on: boolean): Record<string, Probe> {
  const [got, setGot] = useState<Record<string, Probe>>({});
  const key = ids.join();
  useEffect(() => {
    if (!on || !key) return;
    let stop = false;
    const read = () =>
      key.split(",").forEach((id) =>
        ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: id } } }))
          .then((r) => {
            if (stop) return;
            const p: Probe = {
              status: r.status,
              pct: r.progress ? Math.round((100 * r.progress.step) / r.progress.of) : undefined,
              ahead: r.status === "queued" && r.position ? r.position - 1 : undefined,
              since: Date.parse(r.created_at),
              session: r.session_id,
            };
            setGot((g) => ({ ...g, [id]: p }));
          })
          .catch(() => undefined),
      );
    read();
    const t = setInterval(read, PROBE_MS);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [key, on]);
  return got;
}

/** What a card's buttons and menu do (the drawer's hook gives them). */
export type RunActs = {
  continueRun: (runId: string) => void;
  retry: (c: RunCard) => void;
  open: (c: RunCard) => void;
  openRun: (runId: string) => void;
  gallery: (takeId: string) => void;
  stop: (c: RunCard) => void;
  /** Continue's reason it is greyed (the chat works: Auto goes on, or it is busy); undefined: it can */
  busy?: string;
};

const copyId = (id: string) => void navigator.clipboard?.writeText(id).catch(() => undefined);

/** The menu of a background run (ContextMenus 35): running, done, failed. */
export function runMenu(
  c: RunCard,
  p: Probe | undefined,
  x: RunActs,
): { title: string; items: Item[] } {
  const copy: Item = {
    id: "bgrun.copy_id",
    label: "Copy run id",
    icon: Copy,
    onPick: () => copyId(c.run_id),
  };
  const openRun: Item = {
    id: "bgrun.open",
    label: "Open run",
    icon: ArrowUpRight,
    onPick: () => x.openRun(c.run_id),
  };
  if (c.state === "running")
    return {
      title: p?.pct !== undefined ? `${c.title} · ${p.pct}%` : c.title,
      items: [
        openRun,
        copy,
        "-",
        {
          id: "bgrun.stop",
          label: "Stop run…",
          icon: Square,
          danger: true,
          onPick: () => x.stop(c),
        },
      ],
    };
  if (c.state === "done")
    return {
      title: c.title,
      items: [
        { id: "bgrun.take", label: "Open", icon: Play, keys: "↵", onPick: () => x.open(c) },
        c.take_ids.length > 0 && {
          id: "bgrun.gallery",
          label: "Show in Gallery",
          icon: Images,
          onPick: () => x.gallery(c.take_ids[0]),
        },
        {
          id: "bgrun.continue",
          label: "Continue",
          icon: RotateCcw,
          off: !c.continue ? "Already read" : x.busy,
          onPick: () => x.continueRun(c.run_id),
        },
        copy,
      ],
    };
  return {
    title: c.title,
    items: [
      { id: "bgrun.retry", label: "Retry", icon: RotateCcw, onPick: () => x.retry(c) },
      openRun,
      copy,
    ],
  };
}

/** "Running · 38% · Shot 2", "Waiting · 1 ahead · Shot 3" (`short`: the header list's "Shot 2 · 62%"). */
function runText(c: RunCard, p: Probe | undefined, short: boolean) {
  const where =
    p?.ahead !== undefined ? `${p.ahead} ahead` : p?.pct !== undefined ? `${p.pct}%` : "";
  if (short) return [c.title, where].filter(Boolean).join(" · ");
  return [p?.status === "queued" ? "Waiting" : "Running", where, c.title]
    .filter(Boolean)
    .join(" · ");
}

/** A run in the background (BG2): spinner, what, its time, a 3 px bar. */
export function RunLine({
  c,
  p,
  x,
  short = false,
}: {
  c: RunCard;
  p: Probe | undefined;
  x: RunActs;
  short?: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div
      className="bgl"
      role="status"
      onContextMenu={(e) => {
        e.stopPropagation();
        openMenu(e, runMenu(c, p, x));
      }}
    >
      <div className="bgr">
        <LoaderCircle size={14} strokeWidth={2.2} aria-hidden className="run" />
        <span className="grow truncate">{runText(c, p, short)}</span>
        {p && <span className="text-t2 font-mono">{clock((now - p.since) / 1000)}</span>}
      </div>
      <span className="bar" aria-hidden>
        <i style={{ width: `${p?.pct ?? (p?.ahead !== undefined ? 4 : 0)}%` }} />
      </span>
    </div>
  );
}

/** An ended run's card (BG4, BG5, BG7): its take's thumbnail, title, "Done · 2:41"; Continue, Open; failed: Retry,
 * Open run. */
export function RunCardView({ c, x }: { c: RunCard; x: RunActs }) {
  const take = useTakes(c.take_ids.slice(0, 1))(c.take_ids[0] ?? "");
  const src = safeUrl(take?.thumb_url);
  const ok_ = c.state === "done";
  const why = c.state === "cancelled" ? "Stopped" : `Failed${c.error ? ` · ${c.error}` : ""}`;
  return (
    <div
      className={`rc${ok_ ? "" : " bad"}`}
      onContextMenu={(e) => {
        e.stopPropagation();
        openMenu(e, runMenu(c, undefined, x));
      }}
    >
      {ok_ ? (
        <span
          className="th"
          style={src ? { backgroundImage: `url(${src})` } : undefined}
          aria-hidden
        />
      ) : (
        <span className="th bad" aria-hidden>
          !
        </span>
      )}
      <div className="rcb">
        <b className="truncate">{c.title}</b>
        <span className="rcs truncate">{ok_ ? `Done · ${clock(c.took_s ?? 0)}` : why}</span>
        <div className="rca">
          {ok_ ? (
            <>
              {c.continue && !x.busy && (
                <button type="button" className="go sm" onClick={() => x.continueRun(c.run_id)}>
                  Continue
                </button>
              )}
              <button type="button" className="chip sm" onClick={() => x.open(c)}>
                Open
              </button>
            </>
          ) : (
            <>
              <button type="button" className="chip sm" onClick={() => x.retry(c)}>
                Retry
              </button>
              <button type="button" className="chip sm ghost" onClick={() => x.openRun(c.run_id)}>
                Open run
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** "2 running" in the header (BG3): a click lists them. */
export function RunsChip({
  runs,
  count,
  probe,
  x,
}: {
  runs: RunCard[];
  /** the chat's running count (AssistantThread.running): runs outside the loaded entries too */
  count: number;
  probe: Record<string, Probe>;
  x: RunActs;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", esc);
    };
  }, [open]);
  if (count < 2) return null;
  const n = `${count} running`;
  return (
    <span ref={box} className="rchw">
      <button type="button" className="st rch" aria-expanded={open} onClick={() => setOpen(!open)}>
        <LoaderCircle size={12} strokeWidth={2.2} aria-hidden className="run" />
        {n}
      </button>
      {open && (
        <div className="bgpop" role="dialog" aria-label={n}>
          <b>{n}</b>
          {runs.map((c) => (
            <RunLine key={c.run_id} c={c} p={probe[c.run_id]} x={x} short />
          ))}
        </div>
      )}
    </span>
  );
}

/** Stop run… (its menu): a confirm, then the run's own cancel. */
export function StopRunDialog({ c, onClose }: { c: RunCard | null; onClose: () => void }) {
  return (
    <Modal
      open={!!c}
      onClose={onClose}
      title={`Stop ${c?.title ?? ""}?`}
      foot={{
        actions: (
          <button
            type="button"
            className="key danger"
            onClick={() => {
              if (c)
                void api
                  .POST("/v1/studio/runs/{run_id}/cancel", {
                    params: { path: { run_id: c.run_id } },
                  })
                  .catch(() => undefined);
              onClose();
            }}
          >
            Stop
          </button>
        ),
      }}
    >
      {null}
    </Modal>
  );
}

/** The router's moves for a run: its session in Create, its take in the Gallery. */
export function useRunRoutes() {
  const router = useRouter();
  return {
    openRun: (runId: string) =>
      void ok(api.GET("/v1/studio/runs/{run_id}", { params: { path: { run_id: runId } } }))
        .then((r) => router.push(`/?s=${encodeURIComponent(r.session_id)}`))
        .catch(() => undefined),
    gallery: (takeId: string) => router.push(`/gallery?take=${encodeURIComponent(takeId)}`),
  };
}
