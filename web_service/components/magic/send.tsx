"use client";
// Send to Timeline (MagicBoard frame 9; plan 39 phase G, API 1.82): the dialog (what goes, the joins kept or baked,
// the effects, the warnings, the bake estimate), the sends list with each one's revision and its right-click menu, the
// toast while a send bakes and once it is sent, and the morph (frame 4b): its block over its join and its dialog.
import { useHostLabel } from "@/components/create/memory-chip";
import { SavedTextArea } from "@/components/expand-text";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { openMenu } from "@/components/context-menu";
import { ErrorNote, Modal, Toast } from "@/components/kit";
import { DissolveIcon, FadeIcon, KIND_NAME, MorphIcon } from "@/components/magic/icons";
import { LENGTHS, joinMenu, type Act } from "@/components/magic/menus";
import { api, ApiError, getTimeline, message, ok, type S } from "@/lib/api";
import { Export } from "@/components/timeline/dialogs";
import {
  joins,
  secs,
  type Doc,
  type Lane,
  type MagicRequest,
  type Takes,
  type Transition,
  estText,
} from "@/lib/magic";
import type { Estimate, Kinds } from "@/lib/magic-standard";

export type Send = S<"MagicSend">;
export type SendPlan = S<"MagicSendPlan">;
export type SendResult = S<"MagicSendResult">;

/** What the page sends through: studio's routes for one board (null: none). */
export type SendApi = {
  /** the board's id: a new SendApi each render is the same one */
  key: string;
  /** the dry run: what a send would make, nothing stored; `reused`: this revision's send (API 1.143) */
  plan: () => Promise<SendResult>;
  /** name absent: studio's `<board> · send <n>` */
  send: (name?: string) => Promise<Send>;
  list: () => Promise<Send[]>;
  remove: (id: string) => Promise<void>;
};

const web = { "X-Helm-Client": "web" };
/** The Timeline's 409 at 100 sequences (its own words). */
const FULL = /You have \d+ sequences/;

/** Studio's sends of board `id` at `revision` (the board as the page has it). */
export function studioSends(id: string, revision: number): SendApi {
  const path = { params: { path: { board_id: id } } };
  return {
    key: id,
    plan: async () =>
      await ok(
        api.POST("/v1/studio/magic/boards/{board_id}/send", {
          ...path,
          headers: web,
          body: { revision, dry_run: true },
        }),
      ),
    send: async (name) => {
      const r = await ok(
        api.POST("/v1/studio/magic/boards/{board_id}/send", {
          ...path,
          headers: web,
          body: { revision, name },
        }),
      );
      return r.send!;
    },
    list: async () =>
      (await ok(api.GET("/v1/studio/magic/boards/{board_id}/sends", path))).sends ?? [],
    remove: async (send) => {
      await ok(
        api.DELETE("/v1/studio/magic/boards/{board_id}/sends/{send_id}", {
          params: { path: { board_id: id, send_id: send } },
        }),
      );
    },
  };
}

export const timelineHref = (id: string) => `/timeline?t=${encodeURIComponent(id)}`;

/** "now", "10:48", "yesterday", "26 Nov": when a send was made. */
export function when(at: string, now = new Date()): string {
  const t = new Date(at);
  if (now.getTime() - t.getTime() < 60_000) return "now";
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 86_400_000);
  if (days === 0) return t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "yesterday";
  return t.toLocaleDateString([], { day: "numeric", month: "short" });
}

const NOUN: Record<string, [string, string]> = {
  video: ["shot", "shots"],
  voice: ["line", "lines"],
  music: ["cue", "cues"],
  sound: ["sound", "sounds"],
  audio: ["sound", "sounds"],
};
const BADGE: Record<string, keyof typeof KIND_NAME> = {
  video: "video",
  voice: "voice",
  music: "music",
  sound: "sound",
  audio: "sound",
};
const JOIN_NAME: Record<string, string> = {
  dissolve: "Dissolve",
  fade: "Fade",
  wipe: "Wipe",
  morph: "Morph",
  fade_in: "Fade in",
  fade_out: "Fade out",
};
const HOW: [S<"MagicSendJoin">["how"], string][] = [
  ["kept", "kept as they are"],
  ["baked", "baked into a short clip"],
  ["clip", "its own clip"],
  ["cut", "sent as a cut"],
  ["skipped", "not sent"],
];

/** What a plan says goes, row by row (frame 9's Goes). */
export function goesRows(p: SendPlan): { kind: string; text: string; note: string }[] {
  return p.goes.map((g) => {
    const [one, many] = NOUN[g.kind] ?? ["block", "blocks"];
    return {
      kind: BADGE[g.kind] ?? "sound",
      text: `${g.blocks} ${g.blocks === 1 ? one : many} on ${g.track}`,
      note:
        g.kind === "video"
          ? "picked takes"
          : g.linked
            ? g.linked === g.blocks
              ? "linked to their shots"
              : `${g.linked} linked to their shots`
            : "",
    };
  });
}

/** MD14's one line: "4 shots · 1 cue · 3 sounds · 2 joins" (the rows behind Show). */
export function sendSummary(p: SendPlan): string {
  const n = new Map<string, number>();
  for (const g of p.goes) {
    const k = BADGE[g.kind] ?? "sound";
    n.set(k, (n.get(k) ?? 0) + g.blocks);
  }
  const parts = [...n].map(([k, c]) => {
    const [one, many] = NOUN[k] ?? ["block", "blocks"];
    return `${c} ${c === 1 ? one : many}`;
  });
  const joins = p.joins.filter((j) => j.how !== "skipped").length;
  if (joins) parts.push(`${joins} join${joins === 1 ? "" : "s"}`);
  return parts.join(" · ") || "Nothing has a take yet";
}

/** The joins grouped by what happens to them (frame 9's Joins): "Dissolve, Cut" kept as they are. */
export function joinRows(
  p: SendPlan,
  cuts: number,
): { how: string; names: string; note: string }[] {
  const out: { how: string; names: string; note: string }[] = [];
  for (const [how, note] of HOW) {
    const names = [...new Set(p.joins.filter((j) => j.how === how).map((j) => JOIN_NAME[j.kind]))];
    if (how === "kept" && cuts) names.push("Cut");
    if (names.length) out.push({ how, names: names.join(", "), note });
  }
  return out;
}

/** Frame 9's icon per row of Joins: a bowtie kept, a half bowtie baked, the sparkle a morph, a pill the effects. */
const JOIN_HOW_ICON: Record<string, (p: { size: number }) => React.ReactNode> = {
  kept: DissolveIcon,
  baked: FadeIcon,
  clip: MorphIcon,
};
const EffectIcon = () => (
  <svg
    aria-hidden
    width={14}
    height={14}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flex: "0 0 auto" }}
  >
    <rect x="3" y="7" width="18" height="10" rx="5" />
  </svg>
);

/** The cuts V1 keeps: joins on the board's first Shots lane that have no transition. */
function cutsOf(d: Doc): number {
  const shots = d.lanes.find((l) => l.role === "shots");
  return shots ? joins(d, shots.id).filter((j) => j.kind === "cut" && j.between).length : 0;
}

/** The board's own sequence: its listed send of `revision` (the board unchanged since), done with its sequence still
 * there. Send to Timeline opens it; a send at this revision gets it back from studio (API 1.141). */
export function currentSend(list: Send[], revision: number): Send | undefined {
  return list.find(
    (s) => s.revision === revision && s.status === "done" && s.timeline_id && !s.timeline_gone,
  );
}

/** Send ▾'s three picks (RedesignMagicTimeline S3, S10): Send to Timeline (its dialog, a new sequence), Open in
 * Timeline (the newest send's sequence; the board unchanged since a send: that one, once studio's dry run still has it,
 * API 1.143; else the dialog) and Export (the board's sequence, then the Timeline's Export dialog over the board,
 * alpha.11 row 30). `line` says an Export's step while it sends and bakes; `ui` holds the dialogs and the error. */
export function useSendFlows({
  doc,
  name = "",
  sends,
  current,
  latest,
  onSent,
  onExport,
}: {
  doc: Doc;
  /** the board's name (the Export dialog's file name while it sends) */
  name?: string;
  sends: SendApi | null;
  /** the board's own sequence: a send of this revision */
  current?: Send;
  /** the newest send whose sequence is there */
  latest?: Send;
  onSent: (s: Send) => void;
  /** an Export's send (no toast: the Export dialog follows) */
  onExport?: (s: Send) => void;
}) {
  const [open, setOpen] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const [tl, setTl] = useState<S<"Timeline"> | null>(null);
  const [error, setError] = useState("");
  // MD15: the Export dialog opens at once; it says the send, and Cancel stops waiting for it (the send goes on)
  const [exporting, setExporting] = useState(false);
  const live = useRef(0);
  const send = () => setOpen(true);
  const openTimeline = async () => {
    const s = current ? (await sends?.plan().catch(() => null))?.send : latest;
    if (s?.status === "done" && s.timeline_id) window.location.assign(timelineHref(s.timeline_id));
    else setOpen(true);
  };
  const exportBoard = async () => {
    if (!sends || line !== null) return;
    const me = ++live.current;
    const mine = () => live.current === me;
    setError("");
    setTl(null);
    setExporting(true);
    setLine("sending");
    try {
      const s = await boardSequence(sends, (l) => mine() && setLine(l), onExport ?? onSent, mine);
      const got = await getTimeline(s.timeline_id!);
      if (mine()) setTl(got);
    } catch (e) {
      if (mine()) setError(message(e));
    } finally {
      if (mine()) setLine(null);
    }
  };
  const closeExport = () => {
    live.current++;
    setExporting(false);
    setTl(null);
    setLine(null);
    setError("");
  };
  const ui = (
    <>
      {sends && (
        <SendDialog
          open={open}
          doc={doc}
          sends={sends}
          onClose={() => setOpen(false)}
          onSent={(s) => {
            setOpen(false);
            onSent(s);
          }}
        />
      )}
      {exporting && (
        <Export
          open
          tl={tl}
          onClose={closeExport}
          sending={{
            name,
            line,
            error: error || undefined,
            onRetry: () => void exportBoard(),
          }}
        />
      )}
    </>
  );
  return { send, openTimeline, exportBoard, line, ui };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The board's sequence for Export: a send with studio's name, which studio answers with the board's current send
 * when the board has not changed since (API 1.141), its bakes waited for. `say` gets each step's line. */
export async function boardSequence(
  sends: SendApi,
  say: (line: string) => void,
  onSent: (s: Send) => void = () => undefined,
  /** false once the user stopped waiting (MD15: the Export dialog's Cancel) */
  still: () => boolean = () => true,
): Promise<Send> {
  say("sending");
  let s = await sends.send();
  onSent(s);
  while (s.status === "baking" && still()) {
    say(`baking ${s.baked}/${s.bakes}`);
    await wait(1500);
    const id = s.id;
    const now = (await sends.list()).find((x) => x.id === id);
    if (!now) throw new Error("The send was taken off the list");
    s = now;
  }
  if (s.status === "failed" || !s.timeline_id)
    throw new Error(`Not sent${s.failure ? `: ${s.failure}` : ""}`);
  onSent(s);
  return s;
}

function SendDialog({
  open,
  doc,
  sends,
  onClose,
  onSent,
}: {
  open: boolean;
  doc: Doc;
  sends: SendApi;
  onClose: () => void;
  onSent: (s: Send) => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Send to Timeline" width="w-[min(96vw,560px)]">
      {open && <SendBody doc={doc} sends={sends} onClose={onClose} onSent={onSent} />}
    </Modal>
  );
}

/** The dialog's body: studio's dry run of the board as it is now, then Send. */
function SendBody({
  doc,
  sends,
  onClose,
  onSent,
}: {
  doc: Doc;
  sends: SendApi;
  onClose: () => void;
  onSent: (s: Send) => void;
}) {
  const hostLabel = useHostLabel();
  const [plan, setPlan] = useState<SendPlan | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [full, setFull] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    sends.plan().then(
      ({ plan: p }) => {
        if (gone) return;
        setPlan(p);
        setName(p.name);
      },
      (e) => {
        if (gone) return;
        if (e instanceof ApiError && e.status === 409 && FULL.test(e.message)) setFull(true);
        else setError(message(e));
      },
    );
    return () => {
      gone = true;
    };
    // once, as it opens (the board as it is now); a new SendApi each render is the same board
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sends.key]);
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      onSent(await sends.send(name.trim() || plan!.name));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && FULL.test(e.message)) setFull(true);
      else setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const bakes = plan?.bakes ?? 0;
  // MD14: the name, one line of what goes (its rows behind Show), the warnings short; Bake N · ≈ time by Send
  return (
    <div className="mg-side flex flex-col gap-2.5">
      {error && <ErrorNote>{error}</ErrorNote>}
      {!plan && !full && !error && (
        <div role="status" aria-label="Loading" className="skl">
          <span className="sk h-9" />
          <span className="sk h-4" style={{ width: "60%" }} />
        </div>
      )}
      {plan && (
        <>
          <input
            aria-label="Name"
            className="in h-10 px-2.5 text-ui text-t1"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="flex items-center gap-2 text-ui">
            <span className="min-w-0 truncate">{sendSummary(plan)}</span>
            <button
              type="button"
              className="ghost h-7 px-2 text-meta"
              aria-expanded={more}
              aria-controls="send-rows"
              onClick={() => setMore((x) => !x)}
            >
              {more ? "Hide" : "Show"}
            </button>
          </div>
          <div id="send-rows" hidden={!more} className="flex flex-col gap-1.5">
            {goesRows(plan).map((g, i) => (
              <div key={i} className="nr">
                <span className={`kb k-${g.kind}`}>
                  {KIND_NAME[g.kind as keyof typeof KIND_NAME]}
                </span>
                {g.text}
                {g.note && <span className="mono">{g.note}</span>}
              </div>
            ))}
            {joinRows(plan, cutsOf(doc)).map((j) => (
              <div key={j.note} className="nr">
                {JOIN_HOW_ICON[j.how]?.({ size: 14 })}
                {j.names}
                <span className="mono">{j.note}</span>
              </div>
            ))}
            {plan.effects.map((e, i) => (
              <div key={`${e.block}-${i}`} className="nr">
                <EffectIcon />
                {e.name.split(" · ")[0]} on{" "}
                {doc.blocks.find((b) => b.id === e.block)?.name.split(" · ")[0] ?? e.block}
                <span className="mono">{e.how === "baked" ? "baked" : "not baked"}</span>
              </div>
            ))}
          </div>
          {plan.warnings.map((w) => (
            <span key={w} className="text-meta text-warn" role="note">
              {w.split(": ")[0]}
            </span>
          ))}
        </>
      )}
      {full && <Full />}
      <div className="-mx-5 mt-1 flex flex-wrap items-center gap-2 border-t border-s5 px-5 pt-3">
        {plan && bakes > 0 && (
          <span className="est" title="How long the bakes take on the media host">
            <Clock size={13} aria-hidden />
            <b>
              Bake {bakes}
              {plan.bake_seconds != null ? ` · ${estText(plan.bake_seconds, true)}` : ""}
            </b>
            {plan.host ? ` · ${hostLabel(plan.host)}` : ""}
          </span>
        )}
        <span className="grow" />
        <button type="button" className="ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="key h-key rounded-xl px-4 text-ui"
          disabled={!plan || full || busy}
          onClick={() => void go()}
        >
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}

/** At 100 sequences (MD14): the count and the way out, Open Timeline. */
function Full() {
  return (
    <div className="flex items-center gap-2 text-meta text-warn" role="alert">
      <b>100 sequences</b>
      <span className="grow" />
      <Link className="chip h-8" href="/timeline">
        Open Timeline
      </Link>
    </div>
  );
}

/** The sends of a board: a list that follows a baking one until it is done. */
export function useSends(sends: SendApi | null) {
  const [list, setList] = useState<Send[]>([]);
  const [tick, setTick] = useState(0);
  const key = sends?.key;
  useEffect(() => {
    if (!sends) return;
    let gone = false;
    sends.list().then(
      (l) => !gone && setList(Array.isArray(l) ? l : []),
      () => undefined,
    );
    return () => {
      gone = true;
    };
    // the board's sends: read again for another board and on reload, not for every render's new SendApi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick]);
  // a send still baking: read the list again until it is done
  const baking = list.some((s) => s.status === "baking");
  useEffect(() => {
    if (!baking) return;
    const t = setTimeout(() => setTick((n) => n + 1), 1500);
    return () => clearTimeout(t);
  }, [baking, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { list: key ? list : [], reload };
}

/** The toast while a send bakes (it stays) and once it is sent or failed (6 s; kit Toast). */
export function SendToast({ send, onClose }: { send: Send | null; onClose: () => void }) {
  if (!send) return null;
  if (send.status === "baking")
    return (
      <Toast key={send.id + "b"} tone="wait" ms={null} onClose={onClose}>
        Baking {send.baked}/{send.bakes} · {send.name}
      </Toast>
    );
  if (send.status === "failed")
    return (
      <Toast key={send.id + "f"} tone="bad" onClose={onClose}>
        Not sent · {send.name}
        {send.failure ? `: ${send.failure}` : ""}
      </Toast>
    );
  return (
    <Toast
      key={send.id + "d"}
      tone="ok"
      onClose={onClose}
      actions={
        send.timeline_id && (
          <Link className="chip" href={timelineHref(send.timeline_id)}>
            Open in Timeline
          </Link>
        )
      }
    >
      Sent · {send.name}
    </Toast>
  );
}

// ------------------------------------------------------------------------------------------------ morphs

/** A morph's state as the board shows it: running (its newest open run), done (a take), failed, draft. */
export function morphStatus(
  t: Transition,
  takes: Takes,
): { s: string; progress?: number; error?: string } {
  const mine = Object.values(takes).filter((x) => x.block === t.id);
  const run = mine.findLast((x) => x.status === "running");
  if (run) return { s: "running", progress: run.progress ?? 0 };
  if (t.takes?.length) return { s: "done" };
  const failed = mine.findLast((x) => x.status === "failed");
  return failed ? { s: "failed", error: failed.error } : { s: "draft" };
}

/** The take a morph shows: its pinned one, else its latest. */
export const morphTake = (t: Transition) => t.pinned ?? t.takes?.at(-1);

/** Each morph of a lane as its own block over its join (frame 4b): its take's picture, its length, its status. */
export function MorphBlocks({ act, lane, pf }: { act: Act; lane: Lane; pf: number }) {
  const d = act.doc;
  return (
    <>
      {joins(d, lane.id)
        .filter((j) => j.kind === "morph" && j.between)
        .map((j) => {
          const t = d.transitions.find((x) => x.between?.join() === j.between!.join());
          if (!t) return null;
          const st = morphStatus(t, act.takes);
          const take = morphTake(t);
          const w = Math.max(j.length * pf, 104);
          const label =
            st.s === "running"
              ? `${st.progress}%`
              : st.s === "done"
                ? "Done"
                : st.s === "failed"
                  ? "Failed"
                  : "Draft";
          return (
            <button
              key={t.id}
              type="button"
              className="absolute top-[62px] z-[3] flex h-[22px] items-center gap-1.5 overflow-hidden rounded-field bg-s3 px-1.5 text-[11px] font-semibold"
              style={{ left: j.at * pf + 16, width: w, boxShadow: "inset 0 0 0 1.5px #ff9ad0" }}
              aria-label={`Morph ${secs(j.length, d.target.fps)}, ${label}`}
              title={st.error ?? `Morph · ${secs(j.length, d.target.fps)}`}
              onClick={() => act.openMorph?.(t.id)}
              onContextMenu={(e) => openMenu(e, joinMenu(act, j))}
            >
              <span
                className="size-4 flex-none rounded-[5px] bg-s4 bg-cover bg-center"
                style={
                  take && act.takes[take]?.art
                    ? { backgroundImage: act.takes[take].art }
                    : undefined
                }
                aria-hidden
              />
              <span className="min-w-0 truncate">Morph</span>
              <span className="mono ml-auto text-[11px] font-medium text-t2">{label}</span>
            </button>
          );
        })}
    </>
  );
}

/** A morph opened (frame 4b): its model (one that takes a first and a last frame), its length, the estimate and
 * Generate; its takes, the shown one outlined, a click pins one. */
export function MorphDialog({
  act,
  id,
  kinds,
  estimate,
  onClose,
}: {
  act: Act;
  id: string | null;
  kinds: Kinds | null;
  estimate?: Estimate;
  onClose: () => void;
}) {
  const hostLabel = useHostLabel();
  const d = act.doc;
  const t = id ? d.transitions.find((x) => x.id === id && x.kind === "morph") : undefined;
  const short = (bid: string) => d.blocks.find((b) => b.id === bid)?.name.split(" · ")[0] ?? bid;
  const models = (kinds?.kinds.find((k) => k.kind === "video")?.models ?? []).filter(
    (m) => m.fields.includes("first") && m.fields.includes("last"),
  );
  const fps = d.target.fps;
  const set = (more: { request?: MagicRequest; pinned?: string | null; length?: number }) =>
    t?.between && act.edit({ op: "transition", between: t.between, kind: "morph", ...more });
  const model = t?.request?.model ?? models[0]?.workflow_id;
  const st = t ? morphStatus(t, act.takes) : { s: "draft" };
  return (
    <Modal
      open={!!t}
      onClose={onClose}
      title="Morph"
      aside={
        t?.between && (
          <span className="text-meta text-t2">
            {short(t.between[0])} → {short(t.between[1])}
          </span>
        )
      }
      width="w-[min(94vw,460px)]"
    >
      {/* MD20: the prompt, the takes, then Model ▾ and Length ▾ as chips by Generate */}
      {t && (
        <div className="mg-side flex flex-col gap-2.5">
          {/* API 1.89: the morph's own prompt (absent: the clip goes from one frame to the other with none) */}
          <SavedTextArea
            expand="Prompt"
            aria-label="Prompt"
            className="in min-h-[77px] px-2.5 py-2 text-ui leading-[19px] text-t1"
            placeholder="Prompt"
            saved={t.request?.prompt ?? ""}
            onSave={(text) => {
              const prompt = text.trim();
              if (prompt === (t.request?.prompt ?? "")) return;
              const request: MagicRequest = {
                ...(t.request ?? { kind: "video" }),
                kind: "video",
                prompt,
              };
              if (!prompt) delete request.prompt;
              set({ request });
            }}
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Takes">
            {(t.takes ?? []).map((tid, i) => {
              const shown = morphTake(t) === tid;
              return (
                <button
                  key={tid}
                  type="button"
                  className="h-12 w-20 rounded-[9px] bg-s4 bg-cover bg-center"
                  style={{
                    backgroundImage: act.takes[tid]?.art,
                    boxShadow: shown ? "0 0 0 2px var(--a1)" : undefined,
                  }}
                  aria-pressed={t.pinned === tid}
                  aria-label={`Take ${i + 1}${t.pinned === tid ? ", pinned" : ""}`}
                  title={t.pinned === tid ? "Pinned: click to unpin" : "Pin this take"}
                  onClick={() => set({ pinned: t.pinned === tid ? null : tid })}
                />
              );
            })}
            {!t.takes?.length && (
              <span className="text-meta text-t2">
                {st.s === "running"
                  ? `${st.progress}%`
                  : st.s === "failed"
                    ? `Failed: ${st.error}`
                    : "No takes yet"}
              </span>
            )}
          </div>
          <div className="-mx-5 flex flex-wrap items-center gap-2 border-t border-s5 px-5 pt-3">
            <select
              aria-label="Model"
              className="chip h-8 text-meta"
              value={model ?? ""}
              disabled={!models.length}
              onChange={(e) =>
                set({
                  request: {
                    ...(t.request ?? { kind: "video" }),
                    kind: "video",
                    model: e.target.value,
                  },
                })
              }
            >
              {models.map((m) => (
                <option key={m.workflow_id} value={m.workflow_id}>
                  {m.name}
                </option>
              ))}
              {!models.length && <option value="">Model</option>}
            </select>
            <select
              aria-label="Length"
              className="chip h-8 text-meta"
              value={t.length}
              onChange={(e) => set({ length: +e.target.value })}
            >
              {[...new Set([...LENGTHS.map((s) => Math.round(s * fps)), t.length])].map((f) => (
                <option key={f} value={f}>
                  {secs(f, fps)}
                </option>
              ))}
            </select>
            {!models.length && <span className="text-meta text-t2">No first-and-last model</span>}
            <span className="grow" />
            {estimate?.seconds != null && (
              <span className="est">
                <b>{estText(estimate.seconds, true)}</b>
                {estimate.host ? ` · ${hostLabel(estimate.host)}` : ""}
              </span>
            )}
            <button
              type="button"
              className="key h-key rounded-xl px-4 text-ui"
              disabled={!!act.runOff || !models.length || st.s === "running"}
              title={act.runOff}
              onClick={() => act.run([t.id])}
            >
              Generate
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
