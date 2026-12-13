"use client";
// Plan 56, take dialogs everywhere: What went in and Compare with original, mounted once (TakeDialogs in the shell),
// opened from any screen's take menu through takeActions (Gallery, Create, Magic, Timeline, batch review); plan 59
// phase 4 adds a code take's Edit code shot…, Re-render… and Download code; plan 65 an SVG take's view (Preview · Code
// · Original), Copy SVG and Download › SVG · PNG (docs/mock/ImageToSvgBoard.dc.html SV2, SV3).
import { useEffect, useState, useSyncExternalStore } from "react";
import { Columns2, Copy, Download, FileText, Pencil, RefreshCw, Save, Star } from "lucide-react";
import type { S } from "@/lib/api";
import { peekTake, setStarred, useTakes } from "@/lib/take-cache";
import { isUpscaled, UPSCALE_WORKFLOWS } from "@/lib/upscale";
import { isRevoiced, REVOICE_WORKFLOWS } from "@/lib/revoice";
import { Modal } from "@/components/kit";
import type { MenuItem } from "@/components/context-menu";
import { CompareView } from "@/components/create/compare";
import { WhatWentIn } from "@/components/take/what-went-in";
import { CodeEdit } from "@/components/take/code-edit";
import { ScoreDialog } from "@/components/take/score";
import { YUE2_FLOWS } from "@/lib/mixer";
import { ACE_MUSIC_FLOWS } from "@/lib/source";
import { isCodeTake } from "@/lib/code";
import { api, message, ok } from "@/lib/api";
import { safeUrl } from "@/lib/format";
import { isSvg, svgText } from "@/lib/takes";
import { openMenu } from "@/components/context-menu";

type Take = S<"Take">;

/** What is open: What went in on a take (or a Magic block with none yet), or a take against its original. */
export type TakeDialog =
  | { title: string; went?: string; board?: string; block?: string; prompt?: string }
  | { title: string; compare: string; original: string }
  /** plan 59 phase 4: Edit code shot… (`change`) or Re-render… */
  | { title?: string; code: string; change: boolean }
  /** plan 65 (SV2): an SVG take's view */
  | { title: string; svg: string }
  /** plan 69 phase 5: a YuE2 take's Score editor */
  | { title: string; score: string };

let open: TakeDialog | null = null;
const subs = new Set<() => void>();
export function openTakeDialog(d: TakeDialog | null) {
  open = d;
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

/** The host: once, at the app root. */
export function TakeDialogs() {
  const d = useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
  if (!d) return null;
  const close = () => openTakeDialog(null);
  if ("score" in d)
    return <ScoreDialog key={d.score} take={d.score} title={d.title} onClose={close} />;
  if ("svg" in d) return <SvgView key={d.svg} take={d.svg} title={d.title} onClose={close} />;
  if ("code" in d)
    return (
      <CodeEdit key={d.code} take={d.code} title={d.title} change={d.change} onClose={close} />
    );
  return "compare" in d ? (
    <CompareOriginal key={d.compare} take={d.compare} original={d.original} onClose={close} />
  ) : (
    <WhatWentIn
      key={`${d.went} ${d.block}`}
      take={d.went}
      board={d.board}
      block={d.block}
      title={d.title}
      prompt={d.prompt}
      onClose={close}
      onTake={(t) => openTakeDialog({ went: t.id, title: t.title })}
    />
  );
}

/** Download code: a code take's bundle zip (GET …/takes/{id}/code, signed for 10 min). */
export async function downloadCode(takeId: string) {
  const r = await ok(
    api.GET("/v1/studio/takes/{take_id}/code", { params: { path: { take_id: takeId } } }),
  );
  const u = safeUrl(r.url);
  if (u) window.location.assign(u);
}

/** A take as each screen holds it: a Take, a Timeline take, a Magic take, or a bare id (a batch candidate). */
export type TakeRef = {
  id: string;
  title?: string;
  kind?: string;
  source?: string;
  made_with?: { workflow_id?: string | null } | null;
  workflow_id?: string | null;
  parents?: string[];
  upscale_of?: string;
  revoice_of?: string;
  /** a Magic take's upscale source */
  of?: string;
  /** a code shot's take (Take.code; a Timeline take has only its workflow) */
  code?: unknown;
  /** absent (a Timeline, Magic or batch take): the take known here (take-cache) */
  starred?: boolean;
  /** plan 65: svg on an SVG take (Take.format) */
  format?: string | null;
  svg?: { url: string; bytes: number } | null;
  /** plan 69: a YuE2 take's ABC score (Take.score) */
  score?: unknown;
};

const MADE_FROM = [...UPSCALE_WORKFLOWS, ...REVOICE_WORKFLOWS];

/** The take it was made from when it is a version of it (upscaled, revoiced, edited); never on audio. */
export function originalOf(t: TakeRef): string | undefined {
  if (t.kind === "audio") return undefined;
  const of = t.upscale_of ?? t.revoice_of ?? t.of;
  if (of) return of;
  const w = t.made_with?.workflow_id ?? "";
  return t.source === "tool" || MADE_FROM.includes(w) ? t.parents?.[0] : undefined;
}

/** Made by a run (What went in has something to show): a bare id is taken as made. */
const made = (t: TakeRef) =>
  t.made_with !== undefined ? !!t.made_with : t.workflow_id !== undefined ? !!t.workflow_id : true;

/** A take's two rows, each only when it applies; `went` replaces What went in's (the Gallery's own panel); then a code
 * take's rows (codeActions) unless `code: false` (Create puts them after Star, CodeShots frame 4). */
export function takeActions(
  t: TakeRef,
  o: { went?: () => void; onError?: (msg: string) => void; code?: boolean } = {},
): MenuItem[] {
  const title = t.title ?? "Take";
  const original = originalOf(t);
  const rows: (MenuItem | false | undefined)[] = [
    made(t) && {
      id: "take.what_went_in",
      label: "What went in",
      icon: FileText,
      onPick: o.went ?? (() => openTakeDialog({ went: t.id, title })),
    },
    !!original && {
      id: "take.compare_original",
      label: "Compare with original",
      icon: Columns2,
      onPick: () => openTakeDialog({ compare: t.id, original, title }),
    },
  ];
  return [
    ...rows.filter((x): x is MenuItem => !!x),
    ...svgActions(t, o),
    ...(o.code === false ? [] : codeActions(t, o)),
  ];
}

/** Plan 65 (SV3): an SVG take's Copy SVG; none for another take. */
export function svgActions(t: TakeRef, o: { onError?: (msg: string) => void } = {}): MenuItem[] {
  if (!isSvg(t) || !t.svg) return [];
  const svg = t.svg;
  return [
    {
      id: "take.copy_svg",
      label: "Copy SVG",
      icon: Copy,
      onPick: () =>
        void svgText({ svg })
          .then((x) => navigator.clipboard.writeText(x))
          .catch((e) => o.onError?.(message(e))),
    },
  ];
}

/** A link saved as a file named `name`. */
function save(url: string | undefined, name: string) {
  if (!url) return;
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
}

/** Download: an SVG take's Download › SVG · PNG (SV2, SV3; its .svg and its poster); else `base` as it is. */
export function svgDownload(
  t: {
    title?: string;
    id: string;
    url?: string;
    format?: string | null;
    svg?: { url: string } | null;
  },
  base: MenuItem,
): MenuItem {
  if (!isSvg(t) || !t.svg) return base;
  const name = t.title || t.id;
  const svg = t.svg;
  return {
    ...base,
    onPick: undefined,
    items: [
      {
        id: "take.download.svg",
        yours: true,
        label: "SVG",
        onPick: () => save(safeUrl(svg.url), name),
      },
      {
        id: "take.download.png",
        yours: true,
        label: "PNG",
        onPick: () => save(safeUrl(t.url), name),
      },
    ],
  };
}

/** The take rows in the shared group order (Menus 1.2): a code take's Re-render… under Run; What went in, Compare
 * with original, Edit code shot… and Download code under Take; Star under Organise (alpha.12 row 5). */
export function takeGroups(
  t: TakeRef,
  o: { went?: () => void; onError?: (msg: string) => void; starKeys?: string } = {},
): { run: MenuItem[]; take: MenuItem[]; organise: MenuItem[] } {
  const all = takeActions(t, o);
  const run = all.filter((x) => x.id === "take.code_rerender");
  return {
    run,
    take: all.filter((x) => !run.includes(x)),
    organise: [starItem(t, { keys: o.starKeys, onError: o.onError })],
  };
}

/** Star / Unstar (take.star; ContextMenus frame 29, as Gallery's): from the take's own starred, else the one known
 * here. It sets what its label says, so a take not read yet (shown as Star) is starred, never unstarred. */
export function starItem(
  t: Pick<TakeRef, "id" | "starred">,
  o: { keys?: string; onError?: (msg: string) => void } = {},
): MenuItem {
  const on = t.starred ?? peekTake(t.id)?.starred ?? false;
  return {
    id: "take.star",
    label: on ? "Unstar" : "Star",
    icon: Star,
    keys: o.keys,
    onPick: () => void setStarred(t.id, !on).catch((e) => o.onError?.(message(e))),
  };
}

/** "Save as… ›" (Menus 1.2): element, look and pipeline in one submenu; none when it holds nothing. */
export function saveAsItem(items: (MenuItem | false | null | undefined)[]): MenuItem | null {
  const xs = items.filter((x): x is MenuItem => !!x);
  return xs.length ? { id: "take.save_as", label: "Save as…", icon: Save, items: xs } : null;
}

/** A code take's rows (plan 59 phase 4): Edit code shot…, Re-render…, Download code; none for another take. */
export function codeActions(t: TakeRef, o: { onError?: (msg: string) => void } = {}): MenuItem[] {
  if (!isCodeTake(t)) return [];
  const title = t.title ?? "Take";
  return [
    {
      id: "take.code_edit",
      label: "Edit code shot…",
      icon: Pencil,
      onPick: () => openTakeDialog({ code: t.id, title, change: true }),
    },
    {
      id: "take.code_rerender",
      label: "Re-render…",
      icon: RefreshCw,
      onPick: () => openTakeDialog({ code: t.id, title, change: false }),
    },
    {
      id: "take.code_download",
      label: "Download code",
      icon: Download,
      yours: true,
      onPick: () => void downloadCode(t.id).catch((e) => o.onError?.(message(e))),
    },
  ];
}

/** Plan 69 phase 5 (ContextMenus 32): a YuE2 take's Edit score… (after Extend…), greyed "No score" without one (Plan
 * Off); none on another take. `ace` (Create only, plan 81 ContextMenus 36): an ACE Music take's too (Score first off:
 * "No score"). */
export function scoreItem(t: TakeRef, ace = false): MenuItem | false {
  const w = t.made_with?.workflow_id ?? t.workflow_id ?? "";
  if (!YUE2_FLOWS.includes(w) && !(ace && ACE_MUSIC_FLOWS.includes(w))) return false;
  return {
    id: "take.edit_score",
    label: "Edit score…",
    off: t.score ? undefined : "No score",
    onPick: () => openTakeDialog({ score: t.id, title: t.title ?? "Take" }),
  };
}

/** The same rows as chips (a panel, the clip inspector). */
export function TakeButtons({ items }: { items: MenuItem[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((x) => {
        const Icon = x.icon;
        return (
          <button key={x.id} type="button" className="chip h-8" onClick={x.onPick}>
            {Icon && <Icon size={14} aria-hidden />}
            {x.label}
          </button>
        );
      })}
    </div>
  );
}

const markOf = (t: Take) =>
  isUpscaled(t) ? "Upscaled" : isRevoiced(t) ? "Revoiced" : t.source === "tool" ? "Edited" : "Take";
const sized = (name: string, t: Take) =>
  t.width && t.height ? `${name} ${t.width}×${t.height}` : name;

/** Compare with original: the A/B wipe, the original left, both in step with one play/pause. */
function CompareOriginal({
  take,
  original,
  onClose,
}: {
  take: string;
  original: string;
  onClose: () => void;
}) {
  const get = useTakes([take, original]);
  const [t, o] = [get(take), get(original)];
  return (
    <Modal
      open
      onClose={onClose}
      title="Compare with original"
      heading={t?.title ?? "Compare with original"}
      width="w-[min(94vw,960px)]"
    >
      {t && o ? (
        // TakeDialogs G13: one compare for all (Wipe, Side by side), as Upscale's and Revoice's results
        <div className="flex h-[min(70vh,640px)] flex-col">
          <CompareView
            a={o}
            b={t}
            aLabel={sized("Original", o)}
            bLabel={sized(markOf(t), t)}
            hear={isRevoiced(t)}
          />
        </div>
      ) : (
        <span className="text-[12px] text-t2">
          {t === null || o === null ? "Not found" : "Reading…"}
        </span>
      )}
    </Modal>
  );
}

/** Plan 65 (SV2): an SVG take: Preview (its .svg on a checker), Code (read-only) and Original (the take it was drawn
 * from); its line (Detail · size), Copy SVG and Download ›. */
function SvgView({ take, title, onClose }: { take: string; title: string; onClose: () => void }) {
  const t = useTakes([take])(take);
  const src = t ? sourceOf(t) : undefined;
  const o = useTakes(src ? [src] : [])(src ?? "");
  const [tab, setTab] = useState<"preview" | "code" | "original">("preview");
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (t?.svg && code === null) svgText(t).then(setCode, (e) => setError(message(e)));
  }, [t, code]);
  const detail =
    t?.made_with && Object.entries(t.made_with.inputs).find(([k]) => k.endsWith(".detail"))?.[1];
  const line = [
    typeof detail === "string" && detail[0].toUpperCase() + detail.slice(1),
    t?.svg && kb(t.svg.bytes),
  ]
    .filter(Boolean)
    .join(" · ");
  const tabs: [typeof tab, string][] = [
    ["preview", "Preview"],
    ["code", "Code"],
    ...(src ? [["original", "Original"] as [typeof tab, string]] : []),
  ];
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      heading={
        <span className="flex items-center gap-2">
          {title}
          <span className="svg-badge static">SVG</span>
        </span>
      }
      end={
        <span role="tablist" aria-label="View" className="flex gap-1.5">
          {tabs.map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={tab === v}
              aria-pressed={tab === v}
              className="chip h-7 px-2.5 text-[12px]"
              onClick={() => setTab(v)}
            >
              {l}
            </button>
          ))}
        </span>
      }
      width="w-[min(94vw,960px)]"
      foot={{
        status: error || line,
        cancel: false,
        actions: t && (
          <>
            <button
              type="button"
              className="chip"
              disabled={code === null}
              onClick={() =>
                void navigator.clipboard.writeText(code ?? "").catch((e) => setError(message(e)))
              }
            >
              Copy SVG
            </button>
            <button
              type="button"
              className="chip"
              onClick={(e) =>
                openMenu(e, {
                  title: "Download",
                  items: svgDownload(t, { label: "Download" }).items ?? [],
                })
              }
            >
              Download ›
            </button>
          </>
        ),
      }}
    >
      <div className="flex h-[min(64vh,600px)] min-h-0">
        {tab === "code" ? (
          <pre
            aria-label="SVG code"
            className="min-h-0 flex-1 overflow-auto rounded-[14px] bg-inset p-3.5 font-mono text-[12px] whitespace-pre-wrap text-t1b"
          >
            {code ?? "Reading…"}
          </pre>
        ) : (
          <div className="svg-stage min-h-0 flex-1">
            {tab === "original"
              ? o && <img src={safeUrl(o.url)} alt={`${o.title}, the original`} />
              : t?.svg && <img src={safeUrl(t.svg.url)} alt={title} />}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** The take an SVG was drawn from: its `source` input, else its first parent. */
function sourceOf(t: Take): string | undefined {
  const v =
    t.made_with && Object.entries(t.made_with.inputs).find(([k]) => k.endsWith(".source"))?.[1];
  const id = v && typeof v === "object" && "take_id" in v ? String(v.take_id) : undefined;
  return id ?? t.parents[0];
}

/** "18 KB", "1.2 MB". */
const kb = (n: number) =>
  n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`;
