"use client";
// Gallery: every take of the user (docs/mock/Gallery.dc.html, plan 9.1). Search and chips filter the list (the API
// ANDs them), pages load as the grid scrolls, images (and wav, mp3, m4a or flac audio) upload from the picker or by dropping them
// on the grid, and the side panel shows the selected take with the actions that exist so far.
import { useHostLabel } from "@/components/create/memory-chip";
import { stored, useHydrated, useStoredFlag } from "@/lib/hydrated";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Film,
  Layers,
  Loader2,
  MapPin,
  Maximize,
  MoreHorizontal,
  Palette,
  Pencil,
  Play as PlayIcon,
  Plus,
  RotateCcw,
  Star,
  Tag,
  Trash2,
  UserRound,
  Wand2,
  Workflow,
  X,
} from "lucide-react";
import { key, menuGroups, openMenu, type Item, type MenuItem } from "@/components/context-menu";
import { FullScreen, Media, SoundOrb, Thumb, useFullScreenKey } from "@/components/media";
import { thumbOf, videoLine } from "@/lib/media";
import { renderTime } from "@/lib/runs";
import { EmptyState, ErrorNote, Modal, PageHeader, Toast, UploadStatus } from "@/components/kit";
import { RefThumbs } from "@/components/create/refs";
import { Inputs } from "@/components/gallery/inputs";
import { MoreText } from "@/components/expand-text";
import { CopyKey } from "@/components/take/what-went-in";
import {
  openTakeDialog,
  saveAsItem,
  svgDownload,
  scoreItem,
  takeActions,
  takeGroups,
  TakeButtons,
} from "@/components/take/dialogs";
import { ElementEditor } from "@/components/create/elements";
import {
  AddToTimeline,
  AddedNote,
  addToTimeline,
  addToTimelineItem,
  sequencesForMenu,
  type Seq,
} from "@/components/timeline/add";
import { SaveAsLook } from "@/components/create/looks";
import { lookGroupLabel } from "@/lib/looks";
import { useLooks } from "@/lib/library";
import { offerLabel } from "@/lib/source";
import { remember, useTakes } from "@/lib/take-cache";
import { api, message, ok, type S } from "@/lib/api";
import { audioDownloadItem } from "@/lib/audio-download";
import { SearchField } from "@/components/search";
import { clock, mb, safeUrl } from "@/lib/format";
import { useLoras } from "@/lib/lora-library";
import { madeWithLine } from "@/lib/loras";
import { FrameIn } from "@/components/create/frame-in";
import { useScreenTools } from "@/components/assistant/tools";
import { useLibraryDialog } from "@/components/assistant/library";
import { galleryTools } from "@/components/gallery/assistant";
import { sliceFrom, useGridWindow } from "@/components/gallery/window";
import { PAGE_GROUP } from "@/lib/page-sizes";
import {
  EditPanel,
  SavedToast,
  canEdit,
  saveAsNew,
  useMediaTools,
} from "@/components/gallery/edit";
import { RevoiceDialog, RevoiceIcon, useRevoiceFlows } from "@/components/gallery/revoice";
import { isRevoiced, revoiceOff } from "@/lib/revoice";
import { UpscaleDialog, UpscaleIcon, useUpscaleFlows } from "@/components/gallery/upscale";
import { isUpscaled, upscaleOff } from "@/lib/upscale";
import { CodeButtons, CodeMark, codeRows } from "@/components/create/code";
import type { LucideIcon } from "lucide-react";
import {
  AUDIO_ACCEPT,
  VIDEO_ACCEPT,
  UPLOAD_START,
  UPLOAD_TYPES,
  appendPage,
  COLLAPSED_KEY,
  groupKey,
  mergeGroups,
  SESSIONS_KEY,
  sessionSections,
  fits,
  joinStack,
  mergeFresh,
  placeTile,
  shortTime,
  stackCount,
  NAMES_KEY,
  STACK_KEY,
  lyricsOf,
  metaLine,
  sizeSeed,
  songLine,
  kindFits,
  PAGE,
  soundOf,
  soundTakeOf,
  splitOffers,
  isSvg,
  placeHref,
  placeLine,
  placeOpen,
  shortName,
  takeQuery,
  templateLine,
  uploadFile,
  wordsOf,
  type Filter,
  type UploadProgress,
} from "@/lib/takes";

type Take = S<"Take">;
type Upload = {
  id: number;
  name: string;
  p: UploadProgress;
  stop: AbortController;
  error?: string;
};

/** Plan 49: four kinds; Audio holds Voice, Music and Sound (API 1.79 classes) as a second segment. */
const KINDS: [NonNullable<Filter["kind"]>, string][] = [
  ["image", "Images"],
  ["video", "Video"],
  ["audio", "Audio"],
];
const CLASSES: readonly string[] = ["music", "sound", "voice"];
const AUDIO_CLASSES: [S<"SoundClass">, string][] = [
  ["voice", "Voice"],
  ["music", "Music"],
  ["sound", "Sound"],
];
/** Audio or one of its classes: the grid shows rows. */
export const isAudioKind = (k?: Filter["kind"]) => k === "audio" || CLASSES.includes(k ?? "");
/** The audio row's menu (Gallery2 frame 5C): these of the take menu. */
const ROW_ITEMS = ["take.play", "take.revoice", "take.star", "take.add_to_timeline", "take.delete"];
const SOURCES: [NonNullable<Filter["source"]>, string][] = [
  ["create", "Create"],
  ["magic", "Magic"],
  ["pipeline", "Pipelines"],
  ["export", "Timeline"],
  ["upload", "Uploads"],
];

/** What the take panel shows itself (TakeDialogs G1): its ⋯ holds the rest of the take's menu. */
export const PANEL = [
  "take.play",
  "take.full_screen",
  "take.reuse_settings",
  "take.what_went_in",
  "take.use_in",
  "take.add_to_timeline",
  "take.star",
  "take.rename",
  "take.export_file",
];

/** View ▾ Group section (RedesignCreate S7): None, Similar (lineage stacks, API 1.126), Name (name stacks, API 1.139)
 * or Session (a heading per session, API 1.172). */
type Group = "none" | "similar" | "name" | "session";
const GROUPS: [Group, string][] = [
  ["none", "None"],
  ["similar", "Similar"],
  ["name", "Name"],
  ["session", "Session"],
];
/** View ▾ Sort section (S7): Longest from API 1.144. */
const SORTS: NonNullable<Filter["order"]>[] = ["newest", "oldest", "longest", "starred", "name"];
const SORT_LABEL: Record<NonNullable<Filter["order"]>, string> = {
  newest: "Newest",
  oldest: "Oldest",
  longest: "Longest",
  starred: "Starred",
  name: "Name",
};

/** A take's menu (takeMenuOf): what openMenu shows, what runs once it is open, the items with offers. */
type TakeMenu = { title: string; items: Item[]; then?: () => void; load?: () => Promise<Item[]> };
export function Chip({
  pressed,
  onClick,
  children,
  disabled,
  title,
}: {
  pressed: boolean;
  onClick: () => void;
  children: React.ReactNode;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className="chip bevel"
    >
      {children}
    </button>
  );
}

/** An active filter under the bar (plan 49): its label and ×, which clears it. */
function OnChip({ label, name, onClear }: { label: string; name?: string; onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label={name ?? `Clear ${label}`}
      onClick={onClear}
      className="chip on"
    >
      {label}
      <X size={12} aria-hidden />
    </button>
  );
}

/** Save as pipeline: the take's lineage as a chain of steps (the new pipeline, or the 422 says why not). */
const pipelineOf = (id: string) =>
  ok(
    api.POST("/v1/studio/takes/{take_id}/pipeline", {
      params: { path: { take_id: id } },
      body: {},
    }),
  );
const usesOf = (id: string) =>
  ok(api.GET("/v1/studio/takes/{take_id}/uses", { params: { path: { take_id: id } } })).then(
    (r) => r.uses,
  );

/** A session's takes that match the list's filters and search (Select all N, API 1.172). ponytail: one page of 200. */
const sessionTakes = (sessionId: string, f: Filter, q: string) =>
  ok(
    api.GET("/v1/studio/takes", {
      params: {
        query: {
          ...takeQuery({ ...f, stack: false, group: undefined, session_id: sessionId }, q),
          limit: 200,
        },
      },
    }),
  ).then((p) => p.takes.map((t) => t.id));

/** A stack's members that match the list's filters and search, as its tile counts them (API 1.126). ponytail: one
 * page of 200; a stack larger than that is not expected. */
const membersOf = (stackId: string, f: Filter, q: string) =>
  ok(
    api.GET("/v1/studio/takes", {
      params: { query: { ...takeQuery({ ...f, stack: false, stack_id: stackId }, q), limit: 200 } },
    }),
  ).then((p) => p.takes.map((t) => t.id));
const del = (id: string) =>
  ok(api.DELETE("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } } }));
const patch = (id: string, body: S<"TakePatch">) =>
  ok(api.PATCH("/v1/studio/takes/{take_id}", { params: { path: { take_id: id } }, body }));

/** The take list for a filter and a search (typed text, waited on): pages load as `sentinel` nears the view, a new
 * filter or search replaces the list. `initial` stands for the first page of `filter` with no search; `from`, when
 * given, is the filter it was read with: a first list of another query loads its own page (the initial one shows until
 * it comes, its cursor unused). Shared by the Gallery and the gallery picker. */
export function useTakePages(
  filter: Filter,
  q: string,
  initial?: S<"TakePage">,
  limit = PAGE,
  from?: Filter,
) {
  const [query, setQuery] = useState(q);
  const [takes, setTakes] = useState<Take[] | null>(initial?.takes ?? null);
  // the server's page stands for this list only when read with the same query (owner, 2026-12-06: a plain first page
  // under Stack names reshuffled at the first live read and paged on with another order's cursor)
  const [stands] = useState(
    () =>
      !!initial &&
      (!from || JSON.stringify(takeQuery(from, "")) === JSON.stringify(takeQuery(filter, q))),
  );
  const [next, setNext] = useState<string | null>(stands ? (initial?.next_cursor ?? null) : null);
  // group=session (API 1.172): the sessions of the pages read, their titles and counts
  const [groups, setGroups] = useState<S<"TakeGroup">[]>(stands ? (initial?.groups ?? []) : []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const sentinel = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  // the search waits for a pause in typing
  useEffect(() => {
    const t = setTimeout(() => setQuery(q), 300);
    return () => clearTimeout(t);
  }, [q]);

  /** Loads a page (null: the first, replacing the list); an answer for an older filter is dropped. */
  const fetchPage = useCallback(
    (cursor: string | null) => {
      const n = ++seq.current;
      setLoading(true);
      setError("");
      ok(
        api.GET("/v1/studio/takes", {
          params: { query: { ...takeQuery(filter, query, cursor), limit } },
        }),
      )
        .then((p) => {
          if (n !== seq.current) return;
          setTakes((old) => (cursor && old ? appendPage(old, p.takes) : p.takes));
          setGroups((old) => (cursor ? mergeGroups(old, p.groups) : (p.groups ?? [])));
          setNext(p.next_cursor);
        })
        .catch((e) => n === seq.current && setError(message(e)))
        .finally(() => n === seq.current && setLoading(false));
    },
    [filter, query, limit],
  );
  // a new filter or search: the first page replaces the list (the old one stays until it comes)
  // the server's first page stands for the unfiltered list (the first fetchPage) until the filter or search changes
  const serverPage = useRef(stands ? fetchPage : null);
  useEffect(() => {
    if (fetchPage !== serverPage.current) fetchPage(null);
  }, [fetchPage]);

  // new takes join on top by themselves (owner, 2026-11-30: "on new item the gallery did not update"): no stream spans
  // every session, so the first page is read again every 5 s while the tab shows, and at once when it shows again.
  // Newest first only (another order would move tiles); quiet: no spinner, a failure waits for the next try.
  // ponytail: a 5 s poll of one page; a user-wide event stream if this ever costs too much
  const newest = !filter.order || filter.order === "newest";
  useEffect(() => {
    if (!newest) return;
    const check = () => {
      if (document.hidden) return;
      const n = seq.current;
      ok(
        api.GET("/v1/studio/takes", {
          params: { query: { ...takeQuery(filter, query, null), limit } },
        }),
      )
        .then((p) => {
          if (n !== seq.current) return; // the filter or search changed meanwhile
          // a stack whose cover changed shows once; a count that changed is redrawn (API 1.126)
          setTakes((old) => old && mergeFresh(old, p.takes));
          if (p.groups) setGroups((old) => mergeGroups(old, p.groups));
        })
        .catch(() => undefined);
    };
    const timer = setInterval(check, 5_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [newest, filter, query, limit]);

  // the next page once the end of the grid comes near; again after each page while the end is still in view
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next || loading || error) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && fetchPage(next), {
      rootMargin: "600px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [next, loading, error, fetchPage]);

  return { takes, setTakes, next, loading, error, query, fetchPage, sentinel, groups, setGroups };
}

/** A take's marks as icons (plan 49): upscaled, edited, revoiced; the tooltip names each. */
export function Marks({ take: t, className = "" }: { take: Take; className?: string }) {
  const marks: [string, React.ReactNode][] = [
    ...(isUpscaled(t)
      ? [["Upscaled", <UpscaleIcon key="u" size={10} />] as [string, React.ReactNode]]
      : []),
    ...(t.source === "tool"
      ? [["Edited", <Pencil key="e" size={10} aria-hidden />] as [string, React.ReactNode]]
      : []),
    ...(isRevoiced(t)
      ? [["Revoiced", <RevoiceIcon key="r" size={10} />] as [string, React.ReactNode]]
      : []),
  ];
  if (!marks.length) return null;
  return (
    <span className={`flex gap-1 ${className}`}>
      {marks.map(([label, icon]) => (
        <span key={label} className="rvtag" title={label} aria-label={label} role="img">
          {icon}
        </span>
      ))}
    </span>
  );
}

/** A voice or sound take's face in a mixed grid (plan 49): its words, two lines, with the voice or sound orb the app uses (owner: \"use current icon\"). */
function WordsFace({ take: t, on }: { take: Take; on: boolean }) {
  const voice = soundOf(t) === "voice";
  return (
    <span
      data-sound={soundOf(t)}
      className={`relative flex aspect-[16/10] w-full flex-col justify-between rounded-field bg-s1 p-2.5 ${on ? "outline-2 -outline-offset-2 outline-a1" : ""}`}
    >
      <span className="line-clamp-2 text-[13px] leading-[17px] font-semibold text-t1">
        {wordsOf(t)}
      </span>
      <span className="flex items-center justify-between text-t2">
        <span role="img" aria-label={voice ? "Voice" : "Sound"}>
          <SoundOrb sound={voice ? "voice" : "sound"} className="size-6" />
        </span>
        {t.audio && <span className="mono text-[11px]">{clock(t.audio.duration_s)}</span>}
      </span>
    </span>
  );
}

/** One take in a grid (Cards 2.1, 2.3, 2.4): its picture (voice and sound: their words) with four corners — the
 * selection circle top left while selecting, the star top right (the ⋯ there on hover when `onMore`), the marks
 * bottom left, the length and a stack's ×N bottom right — then its kind dot, short name and place · time. A stack
 * (API 1.126) keeps its two offset edges; Enter or ×N opens it. While selecting, the takes not picked dim. */
export function TakeCard({
  take: t,
  on,
  selecting,
  disabled,
  onClick,
  onDoubleClick,
  sub,
  onOpen,
  onMore,
}: {
  take: Take;
  on: boolean;
  selecting: boolean;
  disabled?: boolean;
  onClick: () => void;
  /** a double-click (the Gallery: its full preview) */
  onDoubleClick?: () => void;
  /** the mono line, else place · time */
  sub?: string;
  /** a stack's tile: opens it (Enter, ×N) */
  onOpen?: () => void;
  /** the ⋯ on hover (Cards 2.4): opens the take's menu under it */
  onMore?: (e: React.MouseEvent) => void;
}) {
  const sound = soundOf(t);
  const count = onOpen ? stackCount(t) : 0;
  const hydrated = useHydrated();
  const length = t.kind === "video" ? thumbOf(t).length : undefined;
  const ring = on ? "outline-2 -outline-offset-2 outline-a1" : "";
  return (
    <div
      className={`group/c relative min-w-0 ${selecting && !on ? "opacity-[.85]" : ""}`}
      data-picked={selecting ? on : undefined}
    >
      <button
        type="button"
        aria-pressed={on}
        disabled={disabled}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onKeyDown={(e) => {
          if (!count || e.key !== "Enter") return;
          e.preventDefault();
          onOpen?.();
        }}
        title={t.title}
        data-kind={sound ?? t.kind}
        data-take={t.id}
        className="tcard group bevel flex w-full flex-col gap-1.5 rounded-field bg-transparent text-left disabled:opacity-50"
      >
        {/* the edges' 10px of room on every tile of a grid with stacks: one row height, so the edges stay in their own
          tile and the window's row stride holds (a taller stack row made the grid jump on scroll) */}
        <span className={`tc-face relative block w-full ${onOpen ? "mt-2.5" : ""}`}>
          {count > 0 && (
            // two cards behind the cover, offset up, lighter and ringed so a stack reads as a pile (Gallery2 frame 1;
            // owner, 2026-11-30: "stack is not visibly differentiable"; kept by plan 62's corrections)
            <>
              <span
                aria-hidden
                className="absolute inset-x-5 -top-[9px] h-6 rounded-t-[10px] bg-s4 ring-1 ring-s5"
              />
              <span
                aria-hidden
                className="absolute inset-x-2.5 -top-[5px] h-6 rounded-t-[10px] bg-s5 ring-1 ring-[color-mix(in_srgb,var(--t2)_40%,transparent)]"
              />
            </>
          )}
          {sound === "voice" || sound === "sound" ? (
            <WordsFace take={t} on={on} />
          ) : t.kind === "image" || t.kind === "video" || t.kind === "audio" ? (
            <Thumb
              take={t}
              noLength
              imgClassName={`block aspect-[16/10] w-full rounded-field bg-s1 object-cover ${ring}`}
            />
          ) : (
            <i
              className={`flex aspect-[16/10] flex-col items-center justify-center gap-1 rounded-field bg-s1 text-micro text-t2 not-italic ${on ? "border-2 border-a1" : "border border-dashed border-dash"}`}
            >
              <FileText size={16} aria-hidden />
              {t.kind}
            </i>
          )}
          {selecting && (
            <span
              aria-hidden
              className={`absolute top-2 left-2 z-[4] grid size-5 place-items-center rounded-full ${on ? "bg-a1 text-on1" : "bg-s1/70 ring-1 ring-t2"}`}
            >
              {on && <Check size={12} strokeWidth={3} />}
            </span>
          )}
          {t.starred && (
            <Star
              size={14}
              aria-label="starred"
              className={`absolute top-2 right-2 z-[4] fill-a1 text-a1 drop-shadow ${onMore ? "group-hover/c:invisible" : ""}`}
            />
          )}
          {isSvg(t) && !selecting && <span className="svg-badge z-[4]">SVG</span>}
          <Marks take={t} className="absolute bottom-2 left-2 z-[4]" />
          {(length || count > 0) && (
            <span className="mono absolute right-2 bottom-2 z-[4] flex items-center gap-1 rounded-md bg-s2/90 px-1.5 text-micro leading-[18px] text-t1">
              {length}
              {length && count > 0 && <span aria-hidden>·</span>}
              {count > 0 && (
                <span
                  aria-label={`Open stack of ${count}`}
                  role="img"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen?.();
                  }}
                  className="cursor-pointer font-semibold"
                >
                  ×{count}
                </span>
              )}
            </span>
          )}
        </span>
        <b className="truncate px-2 text-meta font-semibold">
          {/* Cards 2.1: the kind as a dot before the name */}
          <i className="kd" aria-hidden />
          {stackCount(t) && t.stack?.name ? t.stack.name : shortName(t.title)}
        </b>
        {/* the time is the viewer's (time zone, today): drawn after hydration, as the server's differs (React #418) */}
        <small className="mono truncate px-2 pb-2 text-micro text-t2">
          {hydrated ? (sub ?? placeLine(t)) : "\u00a0"}
        </small>
      </button>
      {onMore && !selecting && (
        // a sibling of the card's button (a button can't hold one): top right of the face, on hover and key focus
        <button
          type="button"
          aria-label={`More for ${t.title}`}
          aria-haspopup="menu"
          onClick={onMore}
          className={`absolute right-2 z-[5] grid size-7 place-items-center rounded-lg bg-s2/90 text-t1 opacity-0 group-hover/c:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 ${onOpen ? "top-[18px]" : "top-2"}`}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** An audio take as a 44 px row (plan 49, Gallery2 frame 3): ▶ · name · class · length · place · time · ★. */
function AudioRow({
  take: t,
  on,
  selecting,
  onClick,
  onPlay,
}: {
  take: Take;
  on: boolean;
  selecting: boolean;
  onClick: () => void;
  onPlay: () => void;
}) {
  const sound = soundOf(t) ?? "voice";
  const hydrated = useHydrated();
  return (
    <div
      className={`flex h-11 items-center gap-3 rounded-field px-2 ${on ? "bg-s3" : "hover:bg-s2"}`}
    >
      <button
        type="button"
        aria-label={`Play ${t.title}`}
        onClick={onPlay}
        className="grid size-7 shrink-0 place-items-center rounded-full bg-t1 text-ground"
      >
        <PlayIcon size={12} aria-hidden className="fill-current" />
      </button>
      <button
        type="button"
        aria-pressed={on}
        title={t.title}
        onClick={onClick}
        className="flex h-full min-w-0 flex-1 items-center gap-3 bg-transparent text-left"
      >
        {selecting && on && (
          <Check
            size={14}
            strokeWidth={3}
            aria-hidden
            className="shrink-0 rounded-full bg-a1 p-0.5 text-on1"
          />
        )}
        <b className="min-w-0 flex-1 truncate text-ui font-semibold">{shortName(t.title)}</b>
        <Marks take={t} />
        {/* TakeDialogs G3: the class as a tag in its kind colour */}
        <span className="w-14 shrink-0">
          <span
            className="rounded-md px-1.5 text-micro leading-4 font-semibold capitalize"
            style={{ background: `var(--kind-${sound})`, color: `var(--on-kind-${sound})` }}
          >
            {sound}
          </span>
        </span>
        <span className="mono w-10 shrink-0 text-right text-micro text-t2">
          {t.audio ? clock(t.audio.duration_s) : ""}
        </span>
        <span className="mono w-36 shrink-0 truncate text-micro text-t2 max-md:hidden">
          {hydrated && placeLine(t)}
        </span>
        <span className="w-4 shrink-0">
          {t.starred && <Star size={13} aria-label="starred" className="fill-a1 text-a1" />}
        </span>
      </button>
    </div>
  );
}

/** The Gallery screen; `initial` is the first page (of `batch` when given), read on the server. `batch`: the
 * Pipelines list's Open collection, shown as a clearable "Batch · <title>" chip. */
export function Gallery({
  initial,
  batch,
  take: shown,
  kind,
  group: urlGroup,
}: {
  initial?: S<"TakePage">;
  /** API 1.172: `?group=session` (the Assistant's navigate) opens it grouped by session */
  group?: "session";
  batch?: { id: string; title: string };
  /** plan 78: `?kind=` (Storage's Open in Gallery) starts on that kind */
  kind?: S<"TakeKind">;
  /** plan 62 G3: `?take=<id>` (Show in Gallery): that take selected, its card scrolled to */
  take?: string;
}) {
  const [filter, setFilter] = useState<Filter>({
    ...(batch && { batch_id: batch.id }),
    ...(kind && { kind }),
  });
  // Place in Filter ▾ (API 1.126): read once Filter opens, again as its search changes; titles seen name the chip
  const [placeQ, setPlaceQ] = useState("");
  const [places, setPlaces] = useState<S<"TakePlaceCount">[] | null>(null);
  const [placesOn, setPlacesOn] = useState(false);
  const [placeNames, setPlaceNames] = useState<Record<string, string>>({});
  const named = (list: S<"TakePlace">[]) =>
    setPlaceNames((n) => ({ ...n, ...Object.fromEntries(list.map((x) => [x.id, x.title])) }));
  useEffect(() => {
    if (!placesOn) return;
    const text = placeQ.trim().slice(0, 200);
    const t = setTimeout(
      () =>
        void ok(api.GET("/v1/studio/takes/places", { params: { query: text ? { q: text } : {} } }))
          .then((p) => {
            named(p.places);
            setPlaces(p.places);
          })
          .catch(() => setPlaces([])),
      text ? 200 : 0,
    );
    return () => clearTimeout(t);
  }, [placesOn, placeQ]);
  const placeTitle = (id: string) =>
    placeNames[id] ?? takes?.find((t) => t.place?.id === id)?.place?.title ?? "Place";
  // a cleared batch (or another kind) leaves the URL too, so a reload shows what is on screen
  useEffect(() => {
    const u = new URLSearchParams(location.search);
    const drop = [
      !filter.batch_id && u.has("batch") && "batch",
      u.has("kind") && u.get("kind") !== filter.kind && "kind",
    ].filter((k) => k !== false);
    if (!drop.length) return;
    for (const k of [...drop, "take"]) u.delete(k);
    history.replaceState(null, "", u.size ? `/gallery?${u}` : "/gallery");
  }, [filter.batch_id, filter.kind]);
  const [q, setQ] = useState("");
  // Stack (plan 49, API 1.126): on by default, remembered per viewer; an opened stack lists its members
  const [stacked, setStacked] = useStoredFlag(STACK_KEY);
  // Stack names (API 1.139): on by default (owner, 2026-12-06), its off remembered per viewer; wins over Stack, and
  // never sent with it. The two chips are one choice: picking either switches the other off
  const [byName, setByName] = useStoredFlag(NAMES_KEY);
  // View ▾ › Group: Session (API 1.172; GallerySessions): off by default, remembered per viewer; wins over the others
  const [bySession, setBySession] = useStoredFlag(SESSIONS_KEY, false);
  const [opened, setOpened] = useState<{ name: string; cover: string } | null>(null);
  // an opened name stack (API 1.139): its members are the takes that stack on its name and kind, listed by name_key
  const [nameOpen, setNameOpen] = useState<{ name: string; kind: Take["kind"] } | null>(null);
  const inStack = !!filter.stack_id || nameOpen !== null;
  const sessionView = bySession && !inStack; // the list shows a heading per session
  const nameTiles = byName && !bySession && !inStack; // the list shows name stacks' tiles
  const listFilter = useMemo(
    () =>
      nameOpen
        ? { ...filter, name_key: nameOpen.name, kind: filter.kind || nameOpen.kind }
        : filter.stack_id
          ? filter
          : bySession
            ? { ...filter, group: "session" as const }
            : byName
              ? { ...filter, group: "name" as const }
              : stacked
                ? { ...filter, stack: true }
                : filter,
    [filter, stacked, byName, bySession, nameOpen],
  );
  const { takes, setTakes, next, loading, error, query, fetchPage, sentinel, groups, setGroups } =
    useTakePages(
      listFilter,
      q,
      initial,
      PAGE,
      // what the page read on the server is (app/(app)/gallery/page.tsx)
      {
        ...(batch && { batch_id: batch.id }),
        ...(kind && { kind }),
        group: urlGroup ?? PAGE_GROUP,
      },
    );
  // ?group=session (the Assistant's navigate) picks Session, as the View ▾ choice does: again on each navigation to it
  // (a pick of another choice takes it out of the URL)
  const asked = useSearchParams()?.get("group");
  useEffect(() => {
    if (asked !== "session") return;
    setBySession(true);
    setByName(false);
    setStacked(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per URL; the setters are new each render
  }, [asked]);
  // the collapsed sessions (GallerySessions frame 2), by session id, on this device; "*": Collapse all, so sessions
  // read later come collapsed too, until an Expand (the server reads none; sections are drawn only once Session, off
  // on the server, is read)
  const [shutIds, setShutIds] = useState<string[]>(() => {
    const ids = stored.json<unknown>(COLLAPSED_KEY);
    return Array.isArray(ids) ? ids.filter((k): k is string => typeof k === "string") : [];
  });
  const keep = (now: string[]) => {
    stored.set(COLLAPSED_KEY, now.length ? JSON.stringify(now) : null);
    setShutIds(now);
  };
  const shut = shutIds.includes("*")
    ? [...new Set([...shutIds, ...groups.map(groupKey)])]
    : shutIds;
  const collapse = (keys: string[], on: boolean) =>
    keep(
      on ? [...new Set([...shut, ...keys])] : shut.filter((k) => k !== "*" && !keys.includes(k)),
    );
  // Delete with Undo (Cards 2.11, RedesignCreate S8; no restore API): the takes hide at once, the DELETE goes when
  // the toast ends or the Gallery is left; `hidden` holds them until it answered (a failed one shows again)
  const [hidden, setHidden] = useState<string[]>([]);
  const [undoable, setUndoable] = useState<string[] | null>(null);
  const visible = hidden.length && takes ? takes.filter((t) => !hidden.includes(t.id)) : takes;
  const openStack = (t: Take) => {
    if (t.stack?.name) {
      setOpened({ name: t.stack.name, cover: t.id });
      setNameOpen({ name: t.stack.name, kind: t.kind });
      history.pushState({ galleryStack: t.id }, "");
      return;
    }
    // the stack's name: the cover's before " · " (an upscale's size, a revoice's mark)
    setOpened({ name: shortName(t.title.split(" · ")[0]), cover: t.id });
    setFilter((f) => ({ ...f, stack_id: t.stack_id }));
    // one history step, so the browser's Back closes the stack instead of leaving the Gallery (owner, 2026-11-30:
    // "stack -> click -> list -> back then takes to login screen")
    history.pushState({ galleryStack: t.stack_id }, "");
  };
  // ×, Esc and Back close it the same way: back over the stack's history step when it is there
  const closeStack = () => {
    if ((history.state as { galleryStack?: string } | null)?.galleryStack) history.back();
    else {
      setNameOpen(null);
      setFilter((f) => ({ ...f, stack_id: undefined }));
    }
  };
  useEffect(() => {
    const onPop = () => {
      if (!(history.state as { galleryStack?: string } | null)?.galleryStack) {
        setNameOpen(null);
        setFilter((f) => (f.stack_id ? { ...f, stack_id: undefined } : f));
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setFilter]);
  const [currentId, setCurrentId] = useState<string | null>(shown ?? null);
  // a new ?take= while the Gallery is open selects it too
  const [seenShown, setSeenShown] = useState(shown);
  if (shown !== seenShown) {
    setSeenShown(shown);
    if (shown) setCurrentId(shown);
  }
  useEffect(() => {
    if (shown)
      document
        .querySelector(`[data-take="${CSS.escape(shown)}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [shown]);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [dragging, setDragging] = useState(false);
  const [modal, setModal] = useState<"rename" | null>(null);
  // Delete N takes… on a stack's tile: the tile it was asked on
  const [stackDel, setStackDel] = useState<Take | null>(null);
  const [actionError, setActionError] = useState("");
  // the takes a new element is being made from (Save as element)
  const [making, setMaking] = useState<Take[] | null>(null);
  const [lookOf, setLookOf] = useState<Take | null>(null);
  const [full, setFull] = useState(false);
  // Edit (alpha.2 item 11): the take being edited, Save as new's toast and why it failed
  const tools = useMediaTools();
  const [editing, setEditing] = useState<string | null>(null);
  const [saved, setSaved] = useState<
    { saving: true } | { saving: false; take: Take; from: string } | null
  >(null);
  const [editError, setEditError] = useState("");
  // Revoice (API 1.122): the take its dialog is open on, and the workflows that say whether Revoice is installed
  const [revoicing, setRevoicing] = useState<Take | null>(null);
  const flows = useRevoiceFlows();
  // Upscale (API 1.124): the take its dialog is open on, and the workflows that say whether Upscale is installed
  const [upscaling, setUpscaling] = useState<Take | null>(null);
  const upFlows = useUpscaleFlows();
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadSeq = useRef(0);
  // only the rows near the screen are drawn (item 32): uploads first, then the takes, as the grid holds them
  const grid = useRef<HTMLDivElement>(null);
  // the session headings stick under the header (GallerySessions frame 2): its height, kept as it changes
  const head = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(0);
  useEffect(() => {
    const el = head.current;
    if (!el || !sessionView || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setHeadH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [sessionView]);
  // a session heading's Rename… or Delete session… (GallerySessions frame 3)
  const [sessionAsk, setSessionAsk] = useState<{
    g: S<"TakeGroup">;
    ask: "rename" | "delete";
  } | null>(null);
  // by session the takes are drawn in their sections, unwindowed: the grid holds the uploads only
  const win = useGridWindow(grid, uploads.length + (sessionView ? 0 : (visible?.length ?? 0)));

  // a take picked from another one's lineage may not be in the list loaded
  const outside =
    currentId && !takes?.some((t) => t.id === currentId) && !hidden.includes(currentId)
      ? currentId
      : null;
  const lookup = useTakes(outside ? [outside] : []);
  const current =
    visible?.find((t) => t.id === currentId) ??
    (outside ? lookup(outside) : null) ??
    (selecting ? undefined : visible?.[0]);
  // a new kind, from a tab or the Assistant's filter (one path): a selected take of another kind is let go (the aside
  // shows the tab's own first), and a list drawn in the other layout (tiles, audio rows) goes until the kind's page
  // comes. Set while rendering, so the old list is never drawn in the new layout.
  const [shownKind, setShownKind] = useState(filter.kind);
  if (filter.kind !== shownKind) {
    setShownKind(filter.kind);
    if (current && !kindFits(current, filter.kind)) setCurrentId(null);
    if (isAudioKind(filter.kind) !== isAudioKind(shownKind)) setTakes(null);
  }
  // plan 65 (SV2): an SVG take's full view is its Preview · Code · Original
  const openFull = () =>
    current && isSvg(current)
      ? openTakeDialog({ svg: current.id, title: current.title })
      : setFull(true);
  useFullScreenKey(!!current && !modal && !full, openFull);
  // Esc closes an opened stack (Gallery2 frame 2)
  useEffect(() => {
    if (!inStack || modal || full) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeStack();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inStack, modal, full]);
  const madeFrom = takes?.filter((t) => picked.has(t.id) && t.kind === "image");
  /** A take changed (starred, renamed): its tile keeps its stack; a renamed name stack's tile (API 1.139) has its old
   * group, then its new one, read again. */
  const replace = (t: Take) => {
    const old = takes?.find((x) => x.id === t.id);
    setTakes((list) => list && list.map((x) => (x.id === t.id ? { ...t, stack: x.stack } : x)));
    if (nameTiles && old?.stack?.name && old.title !== t.title)
      void refreshName(old.stack.name, old.kind, []).then((tile) =>
        refreshName(t.title, t.kind, [t.id], tile?.id),
      );
  };
  /** Deleted takes leave the list; a stack's tile whose cover went is read again (its next cover, or gone); an opened
   * stack whose last take went goes back by itself. */
  const remove = (ids: string[]) => {
    const covers = (takes ?? []).filter((x) => ids.includes(x.id) && stackCount(x));
    covers.forEach((x) => void refreshStack(x));
    const keep = (x: Take) => !ids.includes(x.id) || covers.includes(x);
    if (inStack && !(takes ?? []).some(keep)) closeStack();
    setTakes((list) => list && list.filter(keep));
  };
  /** A name stack's group read again with the list's filters (API 1.139): `name` a stack.name or a title (the rule
   * normalises it), its tile into the list (placeTile); resolves to the tile. */
  const refreshName = (name: string, kind: Take["kind"], drop: string[], from?: string) =>
    ok(
      api.GET("/v1/studio/takes", {
        params: {
          query: {
            ...takeQuery(
              { ...filter, group: "name", name_key: name, kind: filter.kind || kind },
              query,
            ),
            limit: 1,
          },
        },
      }),
    )
      .then((p) => {
        setTakes((list) => list && placeTile(list, p.takes[0], drop, from));
        return p.takes[0];
      })
      .catch((e) => void setActionError(message(e)));
  /** A stack's tile read again with the list's filters: its cover now, else it goes. */
  const refreshStack = (old: Take) =>
    old.stack?.name
      ? refreshName(old.stack.name, old.kind, [old.id])
      : ok(
          api.GET("/v1/studio/takes", {
            params: {
              query: {
                ...takeQuery({ ...filter, stack: true, stack_id: old.stack_id }, query),
                limit: 1,
              },
            },
          }),
        )
          .then((p) =>
            setTakes(
              (list) =>
                list &&
                (p.takes[0]
                  ? list.map((x) => (x.id === old.id ? p.takes[0] : x))
                  : list.filter((x) => x.id !== old.id)),
            ),
          )
          .catch((e) => setActionError(message(e)));

  /** A new version into the list (joinStack); its stack's tile read again. */
  const joined = (made: Take, from: string) => {
    if (nameTiles) return void refreshName(made.title, made.kind, [made.id], from);
    const tile = takes?.find((x) => x.stack && x.stack_id === made.stack_id && x.id !== made.id);
    setTakes((list) => list && joinStack(list, made, from));
    if (tile) void refreshStack(tile);
  };

  /** Save as new: the new take goes next to the original and is selected, with the toast. */
  async function saveNew(from: Take, tool: string, input: Record<string, unknown>) {
    setSaved({ saving: true });
    setEditError("");
    try {
      const t = await saveAsNew(tool, input);
      remember([t]);
      joined(t, from.id);
      setEditing(null);
      setCurrentId(t.id);
      setSaved({ saving: false, take: t, from: from.id });
    } catch (e) {
      setSaved(null);
      setEditError(message(e));
    }
  }

  async function act(f: () => Promise<unknown>) {
    setActionError("");
    try {
      await f();
    } catch (e) {
      setActionError(message(e));
    }
  }

  function upload(files: FileList | File[]) {
    for (const f of Array.from(files)) {
      const id = ++uploadSeq.current;
      const set = (u: Partial<Upload>) =>
        setUploads((list) => list.map((x) => (x.id === id ? { ...x, ...u } : x)));
      const stop = new AbortController();
      setUploads((list) => [...list, { id, name: f.name, p: UPLOAD_START, stop }]);
      // an audio file takes the class of the filter it is dropped on (API 1.79; else voice)
      const sound = CLASSES.includes(filter.kind ?? "")
        ? (filter.kind as S<"SoundClass">)
        : undefined;
      uploadFile(f, (p) => set({ p }), undefined, {
        audio: true,
        video: true,
        signal: stop.signal,
        sound,
      })
        .then((t) => {
          setUploads((list) => list.filter((x) => x.id !== id));
          if (fits(t, filter) && !query.trim())
            setTakes((list) => list && [t, ...list.filter((x) => x.id !== t.id)]);
          // an image dropped on Audio is not shown there (it is in All and Images)
          if (kindFits(t, filter.kind)) setCurrentId(t.id);
        })
        .catch((e) => set({ error: message(e) }));
    }
  }

  async function bulk(
    f: (id: string) => Promise<unknown>,
    after: (ids: string[]) => void,
    ids = [...picked],
  ) {
    const results = await Promise.allSettled(ids.map(f));
    const done = ids.filter((_, i) => results[i].status === "fulfilled");
    after(done);
    const failed = results.find((r) => r.status === "rejected");
    setActionError(
      failed
        ? `${ids.length - done.length} of ${ids.length} failed: ${message(failed.reason)}`
        : "",
    );
  }

  /** Delete with Undo: hides `ids` now; the toast's end (or leaving) deletes them (sendRef). */
  const deleteLater = (ids: string[]) => {
    setHidden((h) => [...h, ...ids.filter((id) => !h.includes(id))]);
    setUndoable((u) => [...(u ?? []), ...ids.filter((id) => !u?.includes(id))]);
    setPicked((p) => new Set([...p].filter((id) => !ids.includes(id))));
  };
  // from the state itself, not this render's: the Assistant's Undo runs it later (an idempotent updater)
  const undoDelete = () =>
    setUndoable((u) => {
      if (u) setHidden((h) => h.filter((id) => !u.includes(id)));
      return null;
    });
  // the latest send, through a ref: the toast's end and the unmount run it
  const sendRef = useRef(() => {});
  useEffect(() => {
    sendRef.current = () => {
      const ids = undoable;
      if (!ids?.length) return;
      setUndoable(null);
      void bulk(
        del,
        (done) => {
          remove(done);
          setHidden((h) => h.filter((id) => !ids.includes(id)));
        },
        ids,
      );
    };
  });
  useEffect(() => () => sendRef.current(), []);

  // Add to timeline from a menu: its note under the selection bar
  const [added, setAdded] = useState<{ id: string; name: string; n: number } | null>(null);
  const addTo = (ids: string[], audio = false, to?: string) =>
    void act(async () => setAdded({ ...(await addToTimeline(ids, audio, to)), n: ids.length }));
  const [frameAt, setFrameAt] = useState<{ id: string; at: "first" | "last" } | null>(null);
  // a menu's Play: the panel plays that take once it shows it
  const [play, setPlay] = useState<string | null>(null);
  const starAll = (ids: string[]) =>
    void bulk(
      (id) => patch(id, { starred: true }),
      (done) =>
        setTakes(
          (list) => list && list.map((t) => (done.includes(t.id) ? { ...t, starred: true } : t)),
        ),
      ids,
    );

  // the Gallery's keys (RedesignCreate S11), while the grid (or nothing) has the focus: ↑ ↓ ← → move, Space shows an
  // image full screen (a video or sound plays: TakePanel), S stars, ⌫ deletes with Undo, ⌘A selects every take shown
  const keysRef = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keysRef.current = (e) => {
      const el = e.target as HTMLElement;
      const free =
        el === document.body || (el instanceof Element && !!el.closest('[aria-label="Takes"]'));
      if (modal || full || editing || !free) return;
      const list = visible ?? [];
      const ids = selecting ? [...picked] : current ? [current.id] : [];
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 0, ArrowDown: 0 }[e.key];
      if (step !== undefined && plain && !selecting && list.length) {
        const cols = isAudioKind(filter.kind)
          ? 1
          : getComputedStyle(grid.current!).gridTemplateColumns.split(" ").filter(Boolean).length ||
            1;
        const i = list.findIndex((t) => t.id === current?.id);
        const to =
          list[
            Math.min(
              list.length - 1,
              Math.max(0, i + (step || (e.key === "ArrowUp" ? -cols : cols))),
            )
          ];
        e.preventDefault();
        setCurrentId(to.id);
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-take="${to.id}"]`)?.focus(),
        );
      } else if (e.key === " " && plain && current?.kind === "image" && !selecting) {
        e.preventDefault();
        setFull(true);
      } else if (e.key.toLowerCase() === "s" && plain && ids.length) {
        e.preventDefault();
        if (selecting) starAll(ids);
        else if (current)
          void act(async () => replace(await patch(current.id, { starred: !current.starred })));
      } else if ((e.key === "Backspace" || e.key === "Delete") && plain && ids.length) {
        e.preventDefault();
        deleteLater(ids);
      } else if (e.key.toLowerCase() === "a" && (e.metaKey || e.ctrlKey) && list.length) {
        e.preventDefault();
        setSelecting(true);
        setPicked(new Set(list.map((t) => t.id)));
      }
    };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keysRef.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** A take's right-click menu (ContextMenus frame 4): the side panel's actions; with Select several on, the
   * selection bar's (a card outside the picked ones is picked alone first). */
  function takeMenuOf(t: Take): TakeMenu {
    if (selecting) {
      const ids = picked.has(t.id) ? [...picked] : [t.id];
      const list = (takes ?? []).filter((x) => ids.includes(x.id));
      const images = list.every((x) => x.kind === "image") && ids.length <= 4;
      const n = ids.length;
      return {
        title: n === 1 ? "1 take" : `${n} takes`,
        then: () => !picked.has(t.id) && setPicked(new Set([t.id])),
        items: [
          { id: "takes.star", label: "Star", icon: Star, onPick: () => starAll(ids) },
          {
            id: "takes.add_to_timeline",
            label: "Add to timeline",
            icon: Plus,
            onPick: () => addTo(ids),
          },
          {
            id: "takes.save_as_element",
            label: "Save as element",
            icon: UserRound,
            off: images ? undefined : "An element takes 1 to 4 images",
            onPick: () => setMaking(list),
          },
          {
            id: "takes.done",
            label: "Done",
            icon: Check,
            onPick: () => (setSelecting(false), setPicked(new Set())),
          },
          "-",
          {
            id: "takes.delete",
            label: n === 1 ? "Delete 1 take" : `Delete ${n} takes`,
            icon: Trash2,
            keys: key("Delete"),
            danger: true,
            onPick: () => deleteLater(ids),
          },
        ],
      };
    }
    const m = t.made_with;
    const session = t.session_id ? `s=${encodeURIComponent(t.session_id)}&` : "";
    const url = safeUrl(t.url);
    const inItem = (offers: S<"TakeOffer">[] | null): Item => {
      const frames: Item[] =
        t.kind === "video"
          ? [
              {
                id: "take.use_in.last_frame",
                label: "Last frame in…",
                icon: Film,
                onPick: () => setFrameAt({ id: t.id, at: "last" }),
              },
              {
                id: "take.use_in.first_frame",
                label: "First frame in…",
                icon: Film,
                onPick: () => setFrameAt({ id: t.id, at: "first" }),
              },
            ]
          : [];
      const list: Item[] = splitOffers(t, offers ?? []).rest.map((o) => ({
        id: `take.use_in.${o.workflow_id}.${o.param}`,
        label: offerLabel(o),
        onPick: () =>
          router.push(
            `/?${session}use=${encodeURIComponent(t.id)}&w=${encodeURIComponent(o.workflow_id)}`,
          ),
      }));
      // Menus 1.3: always a submenu, so nothing jumps: skeleton rows while read, greyed Nothing fits when none
      const rows: Item[] = !offers
        ? [
            { label: "", loading: true },
            { label: "", loading: true },
          ]
        : !list.length && !frames.length
          ? [{ id: "take.use_in.none", label: "Nothing fits", off: "No workflow takes it" }]
          : list;
      return {
        id: "take.use_in",
        label: "Use in",
        icon: ArrowRight,
        items: [...rows, ...(frames.length ? ["-" as const] : []), ...frames],
      };
    };
    const openOffer = (o: S<"TakeOffer">) =>
      router.push(
        `/?${session}use=${encodeURIComponent(t.id)}&w=${encodeURIComponent(o.workflow_id)}`,
      );
    const rvOff = revoiceOff(t, flows);
    const upOff = upscaleOff(t, upFlows);
    // music and sound (docs/mock/CreateMusicSound.dc.html 6a-6c): Play, the edits, Sound only; no looks or pipelines
    const sound = soundOf(t);
    const plain = sound === "music" || sound === "sound";
    const download: Item =
      !!url &&
      (t.kind === "audio"
        ? audioDownloadItem(
            { id: "take.export_file", yours: true, label: "Download", icon: Download },
            t.id,
            setActionError,
          )
        : // plan 65 (SV3): an SVG take's Download › SVG · PNG
          svgDownload(t, {
            id: "take.export_file",
            yours: true, // a file saved to your machine: yours (plan 18 decision 6)
            label: "Download",
            icon: Download,
            onPick: () => {
              const a = document.createElement("a");
              a.href = url;
              a.download = t.title;
              a.click();
            },
          }));
    // plan 54 (Gallery2 frame 8D): What went in is its panel at Made with; plan 56: Compare with original
    const g = takeGroups(t, {
      onError: setActionError,
      went: () => {
        setCurrentId(t.id);
        setTimeout(() => {
          const el = document.getElementById("made-with");
          if (el instanceof HTMLDetailsElement) el.open = true; // its fold opens
          el?.scrollIntoView({ block: "start" });
        });
      },
    });
    // the shared group order (Menus 1.2, TakeDialogs G7)
    const menu = (offers: S<"TakeOffer">[] | null, alone?: Take, seqs: Seq[] | null = null) => ({
      title: t.title,
      items: menuGroups({
        open: [
          t.kind !== "image" && {
            id: "take.play",
            label: "Play",
            icon: PlayIcon,
            keys: "Space",
            onPick: () => {
              setCurrentId(t.id);
              setPlay(t.id);
            },
          },
          t.kind !== "audio" && {
            id: "take.full_screen",
            label: "Full screen",
            icon: Maximize,
            keys: "F",
            // plan 65 (SV2): an SVG take opens its view (Preview · Code · Original)
            onPick: () =>
              isSvg(t) ? openTakeDialog({ svg: t.id, title: t.title }) : setFull(true),
          },
        ],
        run: [
          ...g.run,
          m && {
            id: "take.reuse_settings",
            label: "Reuse settings",
            icon: RotateCcw,
            onPick: () => router.push(`/?${session}reuse=${encodeURIComponent(t.id)}`),
          },
        ],
        take: [
          ...g.take,
          canEdit(tools, t) && {
            id: "take.edit",
            label: "Edit",
            icon: Pencil,
            onPick: () => (setEditError(""), setEditing(t.id)),
          },
          rvOff !== null && {
            id: "take.revoice",
            label: "Revoice…",
            icon: RevoiceIcon as unknown as LucideIcon,
            off: rvOff || undefined,
            onPick: () => setRevoicing(t),
          },
          upOff !== null && {
            id: "take.upscale",
            label: "Upscale…",
            icon: UpscaleIcon as unknown as LucideIcon,
            off: upOff || undefined,
            onPick: () => setUpscaling(t),
          },
          ...splitOffers(t, offers ?? []).edits.map((o) => ({
            id: `take.offer.${o.workflow_id}.${o.param}`,
            label: `${o.action}…`,
            icon: Wand2,
            onPick: () => openOffer(o),
          })),
          scoreItem(t), // plan 69 phase 5: after Extend…
          alone && {
            id: "take.sound_only",
            label: "Sound only",
            icon: AudioLines,
            onPick: () => setCurrentId(alone.id),
          },
        ],
        links: [
          inItem(offers),
          addToTimelineItem(seqs, (to) => addTo([t.id], t.kind === "audio", to)),
        ],
        organise: [
          {
            id: "take.star",
            label: t.starred ? "Unstar" : "Star",
            icon: Star,
            keys: "S",
            onPick: () => void act(async () => replace(await patch(t.id, { starred: !t.starred }))),
          },
          { id: "take.rename", label: "Rename", icon: Pencil, onPick: () => setModal("rename") },
          saveAsItem([
            t.kind === "image" && {
              id: "take.save_as_element",
              label: "Element",
              icon: UserRound,
              onPick: () => setMaking([t]),
            },
            m &&
              !plain && {
                id: "take.save_as_look",
                label: "Look",
                icon: Palette,
                onPick: () => setLookOf(t),
              },
            m &&
              !plain && {
                id: "take.save_as_pipeline",
                label: "Pipeline",
                icon: Workflow,
                onPick: () =>
                  void act(async () => router.push(`/pipelines/${(await pipelineOf(t.id)).id}`)),
              },
          ]),
          download,
        ],
        end: [
          {
            id: "take.delete",
            label: "Delete",
            icon: Trash2,
            keys: key("Delete"),
            danger: true,
            onPick: () => deleteLater([t.id]),
          },
        ],
      }),
    });
    const near = soundTakeOf(t, takes ?? []);
    const first = menu(null, near);
    return {
      title:
        stackCount(t) && !inStack ? `${t.stack?.name ?? t.title} ×${stackCount(t)}` : first.title,
      items: withStack(t, first.items),
      then: () => setCurrentId(t.id),
      load: () => {
        // a video's sound take may not be in the list loaded: its session's sound takes are looked through once
        const alone: Promise<Take | undefined> =
          near || t.kind !== "video" || !t.run_id || !t.session_id
            ? Promise.resolve(near)
            : ok(
                api.GET("/v1/studio/takes", {
                  params: { query: { session_id: t.session_id, kind: "sound", limit: 100 } },
                }),
              )
                .then((p) => soundTakeOf(t, p.takes))
                .catch(() => undefined);
        return Promise.all([
          usesOf(t.id).catch(() => []),
          alone,
          sequencesForMenu().catch(() => []),
        ]).then(([o, a, q]) => withStack(t, menu(o, a, q).items));
      },
    };
  }
  /** Plan 49 menus (Gallery2 frame 5, ContextMenus frame 19): a stack's tile adds Open stack, Star all, Add all to
   * timeline and Delete N takes… (for Delete); a version adds Show in stack (Stack off) and Make cover (in an opened
   * stack, not on its cover). Before the last group. */
  function withStack(t: Take, items: Item[]): Item[] {
    // a name stack's tile (API 1.139): Open stack and Unstack lead, then the take's rows (no lineage-stack bulk rows)
    if (t.stack?.name && !inStack && stackCount(t))
      return [
        {
          id: "stack.open",
          label: "Open stack",
          icon: Layers,
          keys: key("Enter"),
          onPick: () => openStack(t),
        },
        {
          id: "stack.unstack",
          label: "Names off",
          icon: Tag,
          onPick: () => setByName(false),
        },
        "-",
        ...items,
      ] as Item[];
    const n = inStack ? 0 : stackCount(t);
    const all = (f: (ids: string[]) => void) => () =>
      void act(async () => f(await membersOf(t.stack_id, filter, query)));
    const extra = (
      n
        ? [
            {
              id: "stack.open",
              label: "Open stack",
              icon: Layers,
              keys: key("Enter"),
              onPick: () => openStack(t),
            },
            { id: "stack.star_all", label: "Star all", icon: Star, onPick: all(starAll) },
            {
              id: "stack.add_all_to_timeline",
              label: "Add all to timeline",
              icon: Plus,
              onPick: all((ids) => addTo(ids, t.kind === "audio")),
            },
          ]
        : [
            !stacked &&
              !inStack && {
                id: "take.show_in_stack",
                label: "Show in stack",
                icon: Layers,
                onPick: () => openStack(t),
              },
            filter.stack_id &&
              opened?.cover !== t.id && {
                id: "take.make_cover",
                label: "Make cover",
                icon: Check,
                onPick: () =>
                  void act(async () => {
                    replace(await patch(t.id, { cover: true }));
                    setOpened((o) => o && { ...o, cover: t.id });
                  }),
              },
          ]
    ).filter(Boolean) as Item[];
    const i = items.lastIndexOf("-");
    const tail = items.slice(i).map((x) =>
      n && x && x !== "-" && x.id === "take.delete"
        ? {
            id: "stack.delete_all",
            label: `Delete ${n} takes…`,
            icon: Trash2,
            danger: true,
            onPick: () => setStackDel(t),
          }
        : x,
    );
    return [...items.slice(0, i), ...extra, ...tail];
  }
  function takeMenu(e: React.MouseEvent, t: Take) {
    const m = rowMenu(t, takeMenuOf(t));
    const h = openMenu(e, { title: m.title, items: m.items });
    if (!h) return;
    m.then?.();
    void m.load?.().then((items) => h.update({ title: m.title, items }));
  }

  /** The panel's ⋯ (the take's menu without what the panel shows; Last / First frame in… lifted out of Use in) and
   * its Use in › (that submenu's rows), TakeDialogs G1, G6. */
  function panelMenu(e: React.MouseEvent, t: Take, which: "more" | "use") {
    const m = takeMenuOf(t);
    const shape = (items: Item[]): Item[] => {
      const use = items.find((x): x is MenuItem => !!x && x !== "-" && x.id === "take.use_in");
      if (which === "use") return use?.items ?? [];
      const frames = (use?.items ?? []).filter(
        (x): x is MenuItem =>
          !!x &&
          x !== "-" &&
          !!x.id?.startsWith("take.use_in.") &&
          !!x.onPick &&
          x.id.endsWith("_frame"),
      );
      const out = items.flatMap((x): Item[] =>
        x && x !== "-" && PANEL.includes(x.id ?? "")
          ? []
          : x && x !== "-" && x.id === "take.edit"
            ? [x, ...frames]
            : [x],
      );
      if (frames.length && !out.some((x) => x && x !== "-" && x.id === "take.edit"))
        out.unshift(...frames, "-");
      // no separator first, last or twice
      return out.filter((x, i) => x !== "-" || (i > 0 && i < out.length - 1 && out[i - 1] !== "-"));
    };
    const h = openMenu(e, { title: m.title, items: shape(m.items) });
    if (!h) return;
    m.then?.();
    void m.load?.().then((items) => h.update({ title: m.title, items: shape(items) }));
  }

  /** Under Audio a take is a row: its menu is the row's (Gallery2 frame 5C); selecting keeps the selection's. */
  function rowMenu(t: Take, m: TakeMenu): TakeMenu {
    if (!rows || selecting || t.kind !== "audio") return m;
    const keep = (items: Item[]) =>
      items.filter((x) => x === "-" || (!!x && ROW_ITEMS.includes(x.id ?? "")));
    return { ...m, items: keep(m.items), load: m.load && (() => m.load!().then(keep)) };
  }

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const router = useRouter();
  const lib = useLibraryDialog();
  useScreenTools(
    galleryTools({
      q,
      setQ,
      filter,
      setFilter,
      stacked,
      setStacked,
      byName,
      setByName,
      bySession,
      setBySession,
      batchTitle: batch?.title,
      placeTitle,
      takes: visible,
      current,
      setCurrent: setCurrentId,
      selecting,
      picked,
      pick: (ids) => {
        setSelecting(!!ids);
        setPicked(new Set(ids ?? []));
      },
      replace,
      remove,
      push: (url) => router.push(url),
      dialog: lib.ask,
      menu: (t) => rowMenu(t, takeMenuOf(t)),
      undoDelete,
    }),
  );
  const narrowed = [filter.source, filter.starred, filter.session_id, filter.place].filter(
    Boolean,
  ).length;
  /** A place's menu (Gallery2 frame 5D, ContextMenus frame 20): Only this, Open board, project or batch. */
  const placeMenu = (e: React.MouseEvent, p: S<"TakePlace">) =>
    openMenu(e, {
      title: p.title,
      items: [
        {
          id: "place.only",
          label: "Only this",
          icon: MapPin,
          onPick: () => {
            named([p]);
            setFilter((f) => ({ kind: f.kind, order: f.order, place: p.id }));
          },
        },
        {
          id: "place.open",
          label: placeOpen(p),
          icon: ArrowRight,
          onPick: () => router.push(placeHref(p)),
        },
      ],
    });
  const rows = isAudioKind(filter.kind);
  const toKind = (k?: Filter["kind"]) => setFilter((f) => ({ ...f, kind: k }));
  /** Audio ▾ (TakeDialogs G3): All audio, Voice, Music, Sound, the one on ticked. */
  const classMenu = (e: React.MouseEvent) =>
    openMenu(e, {
      title: "Audio",
      items: [["audio", "All audio"] as [Filter["kind"], string], ...AUDIO_CLASSES].map(
        ([k, label]) => ({ label, checked: filter.kind === k, onPick: () => toKind(k) }),
      ),
    });
  // View ▾: one choice of None, Similar, Name and Session (owner, 2026-12-06: the groupings never both on)
  const group: Group = bySession ? "session" : byName ? "name" : stacked ? "similar" : "none";
  const toGroup = (g: Group) => {
    setBySession(g === "session");
    setByName(g === "name");
    setStacked(g === "similar");
    // a picked choice wins over ?group= (a reload shows what is on screen)
    const u = new URLSearchParams(location.search);
    if (u.has("group") && g !== "session") {
      u.delete("group");
      history.replaceState(null, "", u.size ? `/gallery?${u}` : "/gallery");
    }
  };
  const filtered = !!(
    filter.kind ||
    filter.starred ||
    filter.source ||
    filter.session_id ||
    filter.batch_id ||
    inStack ||
    query.trim()
  );

  /** A session heading's menu (GallerySessions frame 3, ContextMenus frame 37): its place's Open, Rename… and Delete
   * session… on a Create project's, Collapse or Expand, Collapse all, Select all N. */
  const sessionMenu = (e: React.MouseEvent, g: S<"TakeGroup">) => {
    const key = groupKey(g);
    const create = g.place?.kind === "create" && !!g.session_id;
    const loaded = (visible ?? []).filter((t) => (t.session_id ?? "none") === key);
    openMenu(e, {
      title: g.session_id ? g.title || "Untitled" : "No session",
      items: [
        g.place && {
          id: "session.open",
          label: placeOpen(g.place),
          icon: ArrowRight,
          onPick: () => router.push(placeHref(g.place!)),
        },
        create && {
          id: "session.rename",
          label: "Rename…",
          icon: Pencil,
          onPick: () => setSessionAsk({ g, ask: "rename" }),
        },
        !!g.place && "-",
        {
          id: "session.collapse",
          label: shut.includes(key) ? "Expand" : "Collapse",
          onPick: () => collapse([key], !shut.includes(key)),
        },
        {
          id: "session.collapse_all",
          label: "Collapse all",
          onPick: () => collapse(["*", ...groups.map(groupKey)], true),
        },
        {
          id: "session.select_all",
          // the number it picks: a session's up to 200; No session can't be asked for alone, so its loaded takes
          label: `Select all ${g.session_id ? Math.min(g.count, 200) : loaded.length}`,
          onPick: () =>
            void act(async () => {
              const ids = g.session_id
                ? await sessionTakes(g.session_id, filter, query)
                : loaded.map((t) => t.id);
              setSelecting(true);
              setPicked(new Set(ids));
            }),
        },
        create && "-",
        create && {
          id: "session.delete",
          label: "Delete session…",
          icon: Trash2,
          danger: true,
          onPick: () => setSessionAsk({ g, ask: "delete" }),
        },
      ],
    });
  };
  /** One take in the grid or a session's section (a session's takes show their time only, GallerySessions frame 2). */
  const takeTile = (t: Take, sub?: string) => {
    const on = selecting ? picked.has(t.id) : t.id === current?.id;
    return (
      <div key={t.id} role="listitem" className="min-w-0" onContextMenu={(e) => takeMenu(e, t)}>
        {rows && t.kind === "audio" ? (
          <AudioRow
            take={t}
            on={on}
            selecting={selecting}
            onClick={() => (selecting ? toggle(t.id) : setCurrentId(t.id))}
            onPlay={() => {
              setCurrentId(t.id);
              setPlay(t.id);
            }}
          />
        ) : (
          <TakeCard
            take={t}
            on={on}
            selecting={selecting}
            onClick={() => (selecting ? toggle(t.id) : setCurrentId(t.id))}
            // a double-click opens a stack, else the full preview, as the expand button (item 31)
            onDoubleClick={
              selecting
                ? undefined
                : stackCount(t)
                  ? () => openStack(t)
                  : () => {
                      setCurrentId(t.id);
                      setFull(true);
                    }
            }
            onOpen={selecting ? undefined : () => openStack(t)}
            onMore={(e) => takeMenu(e, t)}
            sub={sub ?? (inStack ? memberLine(t) : undefined)}
          />
        )}
      </div>
    );
  };
  // TakeDialogs G8–G10: Edit takes the main column and the side; the Gallery keeps its list meanwhile
  const editTake = current && editing === current.id && canEdit(tools, current) ? current : null;
  return (
    <>
      {editTake ? (
        <EditPanel
          key={editTake.id}
          take={editTake}
          saving={!!saved?.saving}
          error={editError}
          onCancel={() => setEditing(null)}
          onSave={(tool, input) => void saveNew(editTake, tool, input)}
        />
      ) : (
        <>
          <main
            id="main"
            className={`flex min-w-0 flex-[999_1_560px] flex-col gap-4 px-5 pt-4 pb-6 ${dragging ? "rounded-[28px] outline-2 -outline-offset-4 outline-a1 outline-dashed" : ""}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("Files")) return;
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={(e) => {
              if (!e.dataTransfer.files.length) return;
              e.preventDefault();
              setDragging(false);
              upload(e.dataTransfer.files);
            }}
          >
            {/* the header stays while the takes scroll (owner, 2026-11-30: "gallery make the header not scroll");
            RedesignCreate S7, TakeDialogs G1: one line (title, a short search, Kind with Audio ▾ holding its classes,
            Filter with its count, View ▾ with Group and Sort, Upload, Select, the count), then the filters that are on */}
            <div
              ref={head}
              className="sticky -top-4 z-10 -mx-5 -mt-4 flex flex-col gap-2 bg-[color-mix(in_srgb,var(--g)_88%,transparent)] px-5 pt-1 pb-3 backdrop-blur-md"
            >
              <PageHeader
                title="Gallery"
                search={
                  <>
                    <SearchField
                      id="q"
                      label="Search"
                      value={q}
                      onChange={setQ}
                      busy={!!q.trim() && loading}
                      // the line's give at narrow widths (1280: the title kept, the search narrower)
                      className="h-10 w-[min(16vw,200px)] min-w-24 shrink"
                    />
                    <div className="seg" role="group" aria-label="Kind">
                      <button
                        type="button"
                        aria-pressed={!filter.kind}
                        onClick={() => toKind(undefined)}
                      >
                        All
                      </button>
                      {KINDS.map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={k === "audio" ? rows : filter.kind === k}
                          aria-haspopup={k === "audio" ? "menu" : undefined}
                          // TakeDialogs G3: Audio ▾ lists its classes once it is on
                          onClick={(e) => (k === "audio" && rows ? classMenu(e) : toKind(k))}
                        >
                          {label}
                          {k === "audio" && <ChevronDown size={13} aria-hidden className="ml-1" />}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      popoverTarget="gallery-filter"
                      style={{ anchorName: "--gallery-filter" } as React.CSSProperties}
                      className="chip"
                      onClick={() => setPlacesOn(true)}
                    >
                      Filter
                      {narrowed > 0 && <span className="mono text-micro text-a1">{narrowed}</span>}
                    </button>
                    <div
                      id="gallery-filter"
                      popover="auto"
                      role="dialog"
                      aria-label="Filter"
                      className="pop w-[360px] max-w-[92vw] p-3 text-ui"
                      style={
                        {
                          positionAnchor: "--gallery-filter",
                          positionArea: "bottom span-right",
                          marginTop: 6,
                        } as React.CSSProperties
                      }
                    >
                      {/* TakeDialogs G2: From as radio rows, Starred a switch, Place searched with counts, Clear */}
                      <div className="flex flex-col gap-2.5">
                        <span className="px-1 text-micro text-t2">From</span>
                        <div role="group" aria-label="From" className="grid grid-cols-2 gap-0.5">
                          {[[undefined, "Any"] as const, ...SOURCES].map(([v, label]) => (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={filter.source === v}
                              onClick={() => setFilter((f) => ({ ...f, source: v }))}
                              className="flex h-8 items-center gap-2 rounded-lg bg-transparent px-2 text-left hover:bg-s2"
                            >
                              <span
                                aria-hidden
                                className={`size-3.5 shrink-0 rounded-full ${filter.source === v ? "border-4 border-a1" : "border border-t2"}`}
                              />
                              {label}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          aria-pressed={!!filter.starred}
                          onClick={() =>
                            setFilter((f) => ({ ...f, starred: !f.starred || undefined }))
                          }
                          className="flex h-11 items-center border-t border-s4 bg-transparent px-2 text-left"
                        >
                          Starred
                          <span aria-hidden className="dk-tog ml-auto" data-on={!!filter.starred} />
                        </button>
                        <span className="px-1 text-micro text-t2">Place</span>
                        <SearchField
                          value={placeQ}
                          onChange={setPlaceQ}
                          label="Search"
                          className="h-8"
                        />
                        <ul
                          role="list"
                          aria-label="Places"
                          className="m-0 flex max-h-48 list-none flex-col gap-0.5 overflow-y-auto p-0"
                        >
                          {places?.map((p) => (
                            <li key={p.id}>
                              <button
                                type="button"
                                aria-pressed={filter.place === p.id}
                                onClick={() =>
                                  setFilter((f) => ({
                                    ...f,
                                    place: f.place === p.id ? undefined : p.id,
                                  }))
                                }
                                onContextMenu={(e) => placeMenu(e, p)}
                                className="flex h-8 w-full items-center gap-2 rounded-lg bg-transparent px-2 text-left aria-pressed:bg-s3 hover:bg-s2"
                              >
                                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                                <span className="mono text-micro text-t2">{p.count}</span>
                              </button>
                            </li>
                          ))}
                          {places?.length === 0 && (
                            <li className="px-2 py-4 text-center text-meta text-t2">No places</li>
                          )}
                        </ul>
                        <div className="border-t border-s4 pt-2">
                          <button
                            type="button"
                            className="ghost h-8"
                            disabled={!narrowed}
                            onClick={() =>
                              setFilter((f) => ({
                                ...f,
                                source: undefined,
                                starred: undefined,
                                session_id: undefined,
                                place: undefined,
                              }))
                            }
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-haspopup="menu"
                      className="chip"
                      // RedesignCreate S7: one View ▾ holds Group (None, Similar, Name) and Sort
                      onClick={(e) =>
                        openMenu(e, {
                          title: "View",
                          items: [
                            { label: "Group", heading: true },
                            ...GROUPS.map(([g, label]) => ({
                              label,
                              checked: group === g,
                              onPick: () => toGroup(g),
                            })),
                            { label: "Sort", heading: true },
                            ...SORTS.map((o) => ({
                              label: SORT_LABEL[o],
                              checked: (filter.order ?? "newest") === o,
                              onPick: () =>
                                setFilter((f) => ({ ...f, order: o === "newest" ? undefined : o })),
                            })),
                          ],
                        })
                      }
                    >
                      View
                      <ChevronDown size={13} aria-hidden />
                    </button>
                  </>
                }
              >
                <input
                  ref={fileInput}
                  type="file"
                  accept={[...UPLOAD_TYPES, AUDIO_ACCEPT, VIDEO_ACCEPT].join(",")}
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) upload(e.target.files);
                    e.target.value = "";
                  }}
                />
                <button type="button" className="chip" onClick={() => fileInput.current?.click()}>
                  Upload
                </button>
                <button
                  type="button"
                  aria-pressed={selecting}
                  className="chip"
                  onClick={() => {
                    setSelecting((s) => !s);
                    setPicked(new Set());
                  }}
                >
                  Select
                </button>
                {visible && (
                  <span className="mono text-meta text-t2" title="Shown">
                    {visible.length}
                    {next ? "+" : ""}
                  </span>
                )}
              </PageHeader>

              {(narrowed > 0 || filter.batch_id || inStack) && (
                <div
                  role="group"
                  aria-label="Filters on"
                  className="flex flex-wrap items-center gap-2"
                >
                  {inStack && (
                    <OnChip
                      label={`Stack · ${opened?.name || "Versions"}`}
                      name="Close stack"
                      onClear={closeStack}
                    />
                  )}
                  {filter.source && (
                    <OnChip
                      label={SOURCES.find(([v]) => v === filter.source)?.[1] ?? filter.source}
                      onClear={() => setFilter((f) => ({ ...f, source: undefined }))}
                    />
                  )}
                  {filter.starred && (
                    <OnChip
                      label="Starred"
                      onClear={() => setFilter((f) => ({ ...f, starred: undefined }))}
                    />
                  )}
                  {filter.session_id && (
                    <OnChip
                      label="Project"
                      onClear={() => setFilter((f) => ({ ...f, session_id: undefined }))}
                    />
                  )}
                  {filter.place && (
                    <OnChip
                      label={placeTitle(filter.place)}
                      name={`Clear place ${placeTitle(filter.place)}`}
                      onClear={() => setFilter((f) => ({ ...f, place: undefined }))}
                    />
                  )}
                  {filter.batch_id && (
                    <OnChip
                      label={`Batch · ${batch?.title || filter.batch_id.slice(0, 8)}`}
                      name={`Clear batch ${batch?.title || ""}`.trim()}
                      onClear={() => setFilter((f) => ({ ...f, batch_id: undefined }))}
                    />
                  )}
                </div>
              )}
            </div>

            {added && <AddedNote {...added} />}
            {actionError && <ErrorNote>{actionError}</ErrorNote>}
            {error && (
              <ErrorNote onRetry={() => fetchPage(takes?.length ? next : null)}>{error}</ErrorNote>
            )}

            <div
              role="list"
              aria-label="Takes"
              aria-busy={loading}
              ref={grid}
              style={{ paddingTop: win.padTop, paddingBottom: win.padBottom }}
              className={
                rows
                  ? "grid grid-cols-1 gap-1"
                  : "grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3.5"
              }
            >
              {uploads.slice(win.start, win.end).map((u) => (
                // TakeDialogs G4: a card in the grid while it uploads, "Uploads · now" under its name
                <div key={u.id} role="listitem" className="flex flex-col gap-1.5">
                  <i
                    className={`relative flex flex-col items-center justify-center gap-1 rounded-field border border-dashed border-dash bg-s1 p-2 text-center text-micro not-italic ${rows ? "min-h-11" : `aspect-[16/10] ${selecting ? "" : "mt-2.5"}`} ${u.error ? "text-bad" : "text-t2"}`}
                  >
                    {u.error ? (
                      <span role="alert">{u.error}</span>
                    ) : (
                      <span className="flex w-3/5 flex-col items-center gap-1">
                        <UploadStatus p={u.p} name={u.name} />
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={u.error ? `Dismiss ${u.name}` : `Cancel the upload of ${u.name}`}
                      className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-s3 text-t1"
                      onClick={() => {
                        u.stop.abort();
                        setUploads((list) => list.filter((x) => x.id !== u.id));
                      }}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </i>
                  <b className="truncate px-2 text-meta font-semibold">{u.name}</b>
                  <small className="mono px-2 text-micro text-t2">Uploads · now</small>
                </div>
              ))}
              {!sessionView &&
                visible?.slice(...sliceFrom(win, uploads.length)).map((t) => takeTile(t))}
            </div>
            {sessionView && visible && (
              <SessionSections
                takes={visible}
                groups={groups}
                rows={rows}
                shut={shut}
                top={headH}
                onToggle={(k) => collapse([k], !shut.includes(k))}
                onMenu={sessionMenu}
                tile={(t) => takeTile(t, shortTime(t.created_at))}
              />
            )}

            {takes === null && !error && (
              // plan 49: skeleton tiles, no text (the status is for screen readers)
              <div
                role="status"
                aria-label="Loading"
                className={
                  rows
                    ? "grid gap-1"
                    : "grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3.5"
                }
              >
                {Array.from({ length: rows ? 8 : 12 }, (_, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={`sk block rounded-field ${rows ? "h-11" : "aspect-[16/10]"}`}
                  />
                ))}
              </div>
            )}
            {visible?.length === 0 && !uploads.length && !error && (
              // RedesignCreate S10: Nothing yet · Create · Upload; a filter with nothing: No match · Clear
              <EmptyState
                action={
                  filtered ? (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => {
                        setFilter({});
                        setQ("");
                      }}
                    >
                      Clear
                    </button>
                  ) : (
                    <span className="flex gap-2">
                      <Link href="/" className="key flex h-key items-center px-5">
                        Create
                      </Link>
                      <button
                        type="button"
                        className="chip"
                        onClick={() => fileInput.current?.click()}
                      >
                        Upload
                      </button>
                    </span>
                  )
                }
              >
                {filtered ? "No match" : "Nothing yet"}
              </EmptyState>
            )}
            {takes !== null && next && loading && (
              <p
                role="status"
                aria-label="Loading more"
                className="grid place-items-center text-t2"
              >
                <Loader2 size={16} aria-hidden className="animate-spin" />
              </p>
            )}
            <div ref={sentinel} aria-hidden className="h-px shrink-0" />
            {selecting && (
              // RedesignCreate S8: the selection bar floats at the bottom of the grid
              <div
                role="group"
                aria-label="Selection"
                className="pop sticky bottom-4 z-10 mx-auto flex items-center gap-2 p-2 pl-4"
              >
                <span className="mr-1 text-ui text-t2" aria-live="polite">
                  {picked.size} selected
                </span>
                <button
                  type="button"
                  className="chip"
                  disabled={!picked.size}
                  onClick={() => starAll([...picked])}
                >
                  <Star size={14} aria-hidden /> Star
                </button>
                <AddToTimeline takeIds={[...picked]} className="chip" />
                <button
                  type="button"
                  className="chip"
                  disabled={!madeFrom || madeFrom.length !== picked.size || picked.size > 4}
                  onClick={() => setMaking(madeFrom ?? null)}
                >
                  Save as element
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => (setSelecting(false), setPicked(new Set()))}
                >
                  Done
                </button>
                <span aria-hidden className="mx-1 h-6 w-px bg-s5" />
                <button
                  type="button"
                  className="danger"
                  disabled={!picked.size}
                  onClick={() => deleteLater([...picked])}
                >
                  <Trash2 size={14} aria-hidden /> Delete
                </button>
              </div>
            )}
          </main>

          <aside
            aria-label="Selected take"
            className="aside m-3.5 flex flex-[1_1_340px] flex-col gap-[18px] px-[18px] pt-4 pb-6 md:ml-0"
          >
            {current ? (
              <TakePanel
                take={current}
                onStar={() =>
                  void act(async () =>
                    replace(await patch(current.id, { starred: !current.starred })),
                  )
                }
                onRename={() => setModal("rename")}
                onFull={openFull}
                onPlace={placeMenu}
                onMore={(e) => panelMenu(e, current, "more")}
                onUseIn={(e) => panelMenu(e, current, "use")}
                onError={setActionError}
                frameStart={frameAt?.id === current.id ? frameAt.at : undefined}
                play={play === current.id}
                onPlayed={() => setPlay(null)}
                onPick={(t) => {
                  if ("url" in t) remember([t]);
                  setCurrentId(t.id);
                }}
              />
            ) : (
              <p className="text-ui text-t2">{selecting ? "Pick takes" : "Pick a take"}</p>
            )}
          </aside>
        </>
      )}
      {undoable && (
        <Toast
          key={undoable.join()}
          tone="ok"
          undo
          onClose={() => sendRef.current()}
          actions={
            <button type="button" className="chip h-chip-sm" onClick={undoDelete}>
              Undo
            </button>
          }
        >
          {undoable.length === 1 ? "Deleted" : `Deleted ${undoable.length}`}
        </Toast>
      )}
      {saved && (
        <SavedToast
          state={saved.saving ? saved : { saving: false, title: saved.take.title }}
          onClose={() => setSaved(null)}
          onUndo={() => {
            if (saved.saving) return;
            setSaved(null);
            void act(async () => {
              await del(saved.take.id);
              remove([saved.take.id]);
              setCurrentId(saved.from);
            });
          }}
        />
      )}
      {full && current && visible && (
        <FullScreen
          take={current}
          pos={`${visible.findIndex((t) => t.id === current.id) + 1} / ${visible.length}${next ? "+" : ""}`}
          onMenu={(e) => takeMenu(e, current)}
          onStar={replace}
          onClose={() => setFull(false)}
          onStep={(d) => {
            const i = visible.findIndex((t) => t.id === current.id) + d;
            if (i >= 0 && i < visible.length) setCurrentId(visible[i].id);
          }}
        />
      )}

      {upscaling && (
        <UpscaleDialog
          key={upscaling.id}
          take={upscaling}
          onClose={() => setUpscaling(null)}
          onMade={(made) => {
            const from = upscaling;
            remember([made]);
            joined(made, from.id);
          }}
          onShow={(made) => {
            setUpscaling(null);
            setCurrentId(made.id);
          }}
        />
      )}

      {revoicing && (
        <RevoiceDialog
          key={revoicing.id}
          take={revoicing}
          onClose={() => setRevoicing(null)}
          onMade={(made) => {
            const from = revoicing;
            remember([made]);
            joined(made, from.id);
          }}
          onShow={(made) => {
            setRevoicing(null);
            setCurrentId(made.id);
          }}
        />
      )}
      <ElementEditor open={!!making} onClose={() => setMaking(null)} takes={making ?? undefined} />
      <SaveAsLook take={lookOf} onClose={() => setLookOf(null)} />
      {lib.node}
      <Modal
        open={!!stackDel}
        onClose={() => setStackDel(null)}
        title={`Delete ${stackDel?.stack?.count ?? ""} takes?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key"
              onClick={() => {
                const t = stackDel;
                setStackDel(null);
                if (t)
                  void act(async () =>
                    bulk(del, remove, await membersOf(t.stack_id, filter, query)),
                  );
              }}
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">They leave the gallery and Create for good.</p>
      </Modal>
      <Modal
        open={sessionAsk?.ask === "rename"}
        onClose={() => setSessionAsk(null)}
        title="Rename session"
      >
        {sessionAsk?.ask === "rename" && sessionAsk.g.session_id && (
          <RenameForm
            title={sessionAsk.g.title}
            onCancel={() => setSessionAsk(null)}
            onSave={async (title) => {
              const id = sessionAsk.g.session_id!;
              const s = await ok(
                api.PATCH("/v1/studio/sessions/{session_id}", {
                  params: { path: { session_id: id } },
                  body: { title },
                }),
              );
              setGroups((list) =>
                list.map((g) =>
                  g.session_id === id
                    ? { ...g, title: s.title, place: g.place && { ...g.place, title: s.title } }
                    : g,
                ),
              );
              // the loaded takes' place says the new name too
              setTakes(
                (list) =>
                  list &&
                  list.map((t) =>
                    t.session_id === id && t.place?.id === id
                      ? { ...t, place: { ...t.place, title: s.title } }
                      : t,
                  ),
              );
              setSessionAsk(null);
            }}
          />
        )}
      </Modal>
      <Modal
        open={sessionAsk?.ask === "delete"}
        onClose={() => setSessionAsk(null)}
        title={`Delete ${sessionAsk?.g.title || "Untitled"}?`}
        foot={{
          actions: (
            <button
              type="button"
              className="danger h-key"
              onClick={() => {
                const id = sessionAsk?.g.session_id;
                setSessionAsk(null);
                if (id)
                  void act(async () => {
                    await ok(
                      api.DELETE("/v1/studio/sessions/{session_id}", {
                        params: { path: { session_id: id } },
                      }),
                    );
                    fetchPage(null); // its takes stay, under No session
                  });
              }}
            >
              Delete
            </button>
          ),
        }}
      >
        <p className="m-0 text-ui text-t2">Its takes stay, under No session.</p>
      </Modal>
      <Modal open={modal === "rename" && !!current} onClose={() => setModal(null)} title="Rename">
        {current && (
          <RenameForm
            title={current.title}
            onCancel={() => setModal(null)}
            onSave={async (title) => {
              replace(await patch(current.id, { title }));
              setModal(null);
            }}
          />
        )}
      </Modal>
    </>
  );
}

/** A fold of the take panel (TakeDialogs G1, G5): its name, an optional Copy, ▸ / ▾; Made with open and the rest
 * shut by default, the choice kept per viewer. */
function Fold({
  name,
  id,
  copy,
  peek,
  first,
  children,
}: {
  name: string;
  id?: string;
  /** open until the viewer shuts it (Made with); the rest start shut */
  first?: boolean;
  /** a Copy key in the head (the prompt, the lyrics) */
  copy?: string;
  /** shut, the first lines show under the head (the lyrics) */
  peek?: React.ReactNode;
  children: React.ReactNode;
}) {
  // a stored flag is on by default: Made with's says open, the others' say shut
  const [flag, setFlag] = useStoredFlag(
    `helm.gallery.fold.${name.toLowerCase().replace(/ /g, "-")}${first ? "" : ".shut"}`,
  );
  const shut = first ? !flag : flag;
  return (
    <details
      id={id}
      open={!shut}
      onToggle={(e) => {
        const open = (e.currentTarget as HTMLDetailsElement).open;
        if (open === shut) setFlag(first ? open : !open);
      }}
      className="group/f flex scroll-mt-2 flex-col gap-1.5"
    >
      <summary className="heading flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        {name}
        <span className="grow" />
        {copy && <CopyKey text={copy} what={name.toLowerCase()} />}
        <ChevronRight
          size={14}
          aria-hidden
          className="text-t2 transition-transform group-open/f:rotate-90"
        />
      </summary>
      <div className="mt-1.5 flex flex-col gap-1.5">{children}</div>
      {shut && peek}
    </details>
  );
}

/** The side panel (TakeDialogs G1, G3, G5, G6; RedesignCreate S9): the take large, its title and line, Use in ›,
 * Reuse settings and Add to timeline, then Star, Rename, Download and ⋯ (the rest of its menu), and the folds: Made with
 * (an upload's file and length shown as they are), Lyrics, Lineage, Versions. */
export function TakePanel({
  take: t,
  onStar,
  onRename,
  onFull,
  onPick,
  onPlace,
  onMore,
  onUseIn,
  onError,
  frameStart,
  play,
  onPlayed,
}: {
  /** a place's right-click menu (API 1.126) */
  onPlace?: (e: React.MouseEvent, p: S<"TakePlace">) => void;
  /** a menu's Last / First frame in…: opens its offers */
  frameStart?: "first" | "last";
  /** a menu's Play: plays the take now (then onPlayed) */
  play?: boolean;
  onPlayed?: () => void;
  take: Take;
  onStar: () => void;
  onRename: () => void;
  onFull: () => void;
  /** selects a take of its lineage */
  onPick: (t: Take | S<"TakeRef">) => void;
  /** ⋯: the take's menu without what the panel shows */
  onMore: (e: React.MouseEvent) => void;
  /** Use in ›: its rows as a menu */
  onUseIn: (e: React.MouseEvent) => void;
  onError: (msg: string) => void;
}) {
  const url = safeUrl(t.url);
  const m = t.made_with;
  const loras = useLoras();
  const looks = useLooks();
  const hostLabel = useHostLabel();
  const size = sizeSeed(t);
  // "Used in" is only on the take itself (GET /takes/{id}), not in lists
  const [children, setChildren] = useState<{ id: string; list: S<"TakeRef">[] } | null>(null);
  useEffect(() => {
    let stop = false;
    ok(api.GET("/v1/studio/takes/{take_id}", { params: { path: { take_id: t.id } } }))
      .then((d) => !stop && setChildren({ id: t.id, list: d.children ?? [] }))
      .catch(() => !stop && setChildren({ id: t.id, list: [] }));
    return () => {
      stop = true;
    };
  }, [t.id]);
  const used = children?.id === t.id ? children.list : null;
  const session = t.session_id ? `s=${encodeURIComponent(t.session_id)}&` : "";
  const sound = soundOf(t);
  const song = sound === "music" ? songLine(t) : "";
  const lyrics = sound === "music" ? lyricsOf(t) : "";
  const media = useRef<HTMLMediaElement>(null);
  // Play from the menu, and Space while the grid (or nothing) has the focus: plays or pauses the take shown
  useEffect(() => {
    if (!play) return;
    void media.current?.play().catch(() => undefined);
    onPlayed?.();
  }, [play, onPlayed]);
  useEffect(() => {
    if (t.kind === "image") return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== " " || !(el === document.body || el.closest('[role="list"]'))) return;
      const m = media.current;
      if (!m) return;
      e.preventDefault();
      if (m.paused) void m.play().catch(() => undefined);
      else m.pause();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [t.kind]);
  const lineage = t.parents.length > 0 || (used?.length ?? 0) > 0 || !!m?.elements?.length;
  const icon = "grid size-9 place-items-center rounded-field bg-s3 text-t1 hover:bg-s4";
  return (
    <>
      {t.kind === "audio" ? (
        // docs/mock/CreateMusicSound.dc.html frame 6: the cover or orb large, the player under it
        <div className="flex shrink-0 flex-col gap-2">
          <Thumb take={t} imgClassName="block aspect-video w-full rounded-pop" />
          <audio
            ref={media as React.Ref<HTMLAudioElement>}
            key={t.id}
            src={url}
            controls
            className="w-full"
          />
        </div>
      ) : (
        <div className="relative flex aspect-video shrink-0 items-center justify-center overflow-hidden rounded-pop text-ui text-t2">
          <Media
            key={t.id}
            take={t}
            url={url}
            videoRef={media as React.Ref<HTMLVideoElement>}
            className="max-h-full max-w-full rounded-field object-contain"
          />
          {isSvg(t) && <span className="svg-badge">SVG</span>}
          <button
            type="button"
            aria-label="Full screen"
            title="Full screen (F)"
            onClick={onFull}
            className="absolute right-2 bottom-2 grid size-8 place-items-center rounded-lg bg-s3 text-t1"
          >
            <Maximize aria-hidden size={16} strokeWidth={1.75} />
          </button>
        </div>
      )}

      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="m-0 truncate font-display text-title">{shortName(t.title)}</h2>
        <span className="mono truncate text-meta text-t2">{metaLine(t)}</span>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-haspopup="menu"
          className="key flex h-chip items-center px-4 text-ui"
          onClick={onUseIn}
        >
          Use in ›
        </button>
        {m && (
          <Link href={`/?${session}reuse=${encodeURIComponent(t.id)}`} className="chip">
            Reuse settings
          </Link>
        )}
        {/* an audio take goes on an audio track (API 1.32) */}
        <AddToTimeline key={t.id} takeIds={[t.id]} audio={t.kind === "audio"} className="chip" />
      </div>

      <div className="flex gap-1.5">
        <button
          type="button"
          aria-label={t.starred ? "Unstar" : "Star"}
          title={t.starred ? "Unstar (S)" : "Star (S)"}
          aria-pressed={t.starred}
          className={icon}
          onClick={onStar}
        >
          <Star size={16} aria-hidden className={t.starred ? "fill-a1 text-a1" : ""} />
        </button>
        <button
          type="button"
          aria-label="Rename"
          title="Rename"
          className={icon}
          onClick={onRename}
        >
          <Pencil size={16} aria-hidden />
        </button>
        {t.kind === "audio" ? (
          <button
            type="button"
            aria-label="Download"
            title="Download"
            aria-haspopup="menu"
            className={icon}
            onClick={(e) =>
              openMenu(e, {
                title: "Download",
                items: audioDownloadItem(
                  { id: "take.export_file", label: "Download" },
                  t.id,
                  onError,
                ).items!,
              })
            }
          >
            <Download size={16} aria-hidden />
          </button>
        ) : (
          <a href={url} download={t.title} aria-label="Download" title="Download" className={icon}>
            <Download size={16} aria-hidden />
          </a>
        )}
        <button
          type="button"
          aria-label="More"
          title="More"
          aria-haspopup="menu"
          className={icon}
          onClick={onMore}
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      </div>

      {t.kind === "video" && (
        // API 1.37 (docs/mock/H3Options.dc.html frame 7): the menu's Last / First frame in… lists its offers here
        <FrameIn
          takeId={t.id}
          start={frameStart}
          buttons={false}
          href={(id, o) =>
            `/?${session}use=${encodeURIComponent(id)}&w=${encodeURIComponent(o.workflow_id)}`
          }
        />
      )}

      {m || t.source !== "upload" ? (
        <Fold name="Made with" id="made-with" first copy={m?.prompt || undefined}>
          {t.code && (
            // plan 59 phase 4: a code shot's mark (docs/mock/CodeShots.dc.html frame 4)
            <CodeMark />
          )}
          {m?.prompt && (
            // plan 49: three lines, then More
            <MoreText key={t.id} text={m.prompt} lines={3} className="text-ui" />
          )}
          <Inputs sent={m?.sent} />
          {t.place && (
            // API 1.126: where it was made, a link to it
            <div className="flex justify-between gap-2.5 text-ui">
              <span>Place</span>
              <Link
                href={placeHref(t.place)}
                onContextMenu={(e) => onPlace?.(e, t.place!)}
                className="mono truncate text-right text-meta text-t2 hover:text-t1"
              >
                {t.place.title}
              </Link>
            </div>
          )}
          {m && <Row label="Template" value={templateLine(m)} />}
          {t.code && codeRows(t).map(([k, v]) => <Row key={k} label={k} value={v} />)}
          {m?.host && <Row label="Host" value={hostLabel(m.host)} />}
          {!!m?.looks?.length && (
            <Row
              label="Looks"
              value={m.looks
                .map((x) => {
                  const g = looks?.find((l) => l.id === x.id)?.group;
                  return g ? `${x.name} (${lookGroupLabel(g).toLowerCase()})` : x.name;
                })
                .join(" · ")}
            />
          )}
          {!!m?.loras?.length && (
            <Row label="LoRAs" value={m.loras.map((l) => madeWithLine(l, loras)).join("\n")} />
          )}
          {!m && <Row label="File" value={`${t.content_type} · ${mb(t.bytes)} MB`} />}
          {size && <Row label={m?.seed != null ? "Size · seed" : "Size"} value={size} />}
          {m?.render_s != null && <Row label="Render time" value={renderTime(m.render_s)} />}
          {t.video && <Row label="Length" value={videoLine(t.video)} />}
          {t.code && <CodeButtons take={t} />}
          {song ? (
            <Row label="Song" value={song} />
          ) : (
            t.audio && (
              <Row
                label="Kind · length"
                value={`${sound === "sound" ? "Sound" : "Voice"} · ${t.audio.duration_s.toFixed(1)} s`}
              />
            )
          )}
        </Fold>
      ) : (
        // TakeDialogs G6: an upload's file and length, shown as they are
        <div id="made-with" className="flex flex-col gap-1.5">
          <Row label="File" value={`${t.content_type} · ${mb(t.bytes)} MB`} />
          {size && <Row label="Size" value={size} />}
          {t.video && (
            <Row
              label="Length"
              value={`${t.video.duration_s.toFixed(1)} s · ${+t.video.fps.toFixed(3)} fps`}
            />
          )}
          {t.audio && (
            <Row
              label="Length"
              value={`${t.content_type === "audio/mpeg" ? "mp3" : "wav"} · ${t.audio.duration_s.toFixed(1)} s`}
            />
          )}
        </div>
      )}

      {lyrics && (
        <Fold
          name="Lyrics"
          copy={lyrics}
          peek={
            <p className="mono m-0 mt-1.5 line-clamp-3 text-meta break-words whitespace-pre-line text-t2">
              {lyrics}
            </p>
          }
        >
          <p className="mono m-0 text-meta break-words whitespace-pre-line text-t2">{lyrics}</p>
        </Fold>
      )}

      {t.score && scoreItem(t) && (
        // plan 69 phase 5: a YuE2 take's score, Edit score… opens the Score editor
        <Fold name="Score">
          <Row label="Plan" value={t.score.plan === "melody" ? "Melody" : "Full"} />
          <TakeButtons items={[scoreItem(t) as MenuItem]} />
        </Fold>
      )}

      {(lineage || used === null) && (
        <Fold name="Lineage">
          {used === null && !lineage ? (
            // TakeDialogs G6: lineage loading
            <span role="status" aria-label="Loading lineage" className="flex gap-1.5">
              {Array.from({ length: 4 }, (_, i) => (
                <span key={i} className="sk size-10 rounded-md" />
              ))}
            </span>
          ) : (
            <>
              {t.parents.length > 0 && (
                <div className="flex justify-between gap-2.5 text-ui">
                  <span>Made from</span>
                  <RefThumbs ids={t.parents} onPick={onPick} />
                </div>
              )}
              {!!m?.elements?.length && (
                <Row
                  label={t.parents.length ? "" : "Elements"}
                  value={m.elements.map((e) => `@${e.handle}`).join(" · ")}
                />
              )}
              {!!used?.length && (
                <div className="flex justify-between gap-2.5 text-ui">
                  <span className="shrink-0">Used in</span>
                  <span className="mono flex flex-wrap justify-end gap-x-1 text-right text-meta text-t2">
                    {used.map((c, i) => (
                      <span key={c.id}>
                        <button type="button" className="hover:text-t1" onClick={() => onPick(c)}>
                          {c.title}
                        </button>
                        {i < used.length - 1 && " ·"}
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </>
          )}
        </Fold>
      )}

      <Versions take={t} onPick={onPick} />
    </>
  );
}

/** A version's mark: "Up", "Edit" or "Voice"; "" for none. */
const markOf = (t: Take) =>
  isUpscaled(t) ? "Up" : t.source === "tool" ? "Edit" : isRevoiced(t) ? "Voice" : "";

/** A version's own label: its mark, else a Magic name's last part ("Toy shop · Front": "Front"; API 1.126). */
const labelOf = (t: Take) =>
  markOf(t) ||
  (t.place?.kind === "magic" && t.title.includes(" · ") ? t.title.split(" · ").at(-1)! : "");

/** A version's label in the strip: its label, else its short name. */
export const versionLabel = (t: Take) => labelOf(t) || shortName(t.title);

/** A member's second line in an opened stack: its label · time, else place · time. */
export const memberLine = (t: Take) =>
  labelOf(t) ? `${labelOf(t)} · ${shortTime(t.created_at)}` : placeLine(t);

/** The Versions strip (plan 49, API 1.126): the take's stack, oldest first; a click shows that version. Hidden when
 * the stack is the take alone. */
function Versions({ take: t, onPick }: { take: Take; onPick: (t: Take) => void }) {
  const [stack, setStack] = useState<{ id: string; list: Take[] } | null>(null);
  useEffect(() => {
    let stop = false;
    // the whole stack, not the filtered count: a tile's count is only its matching members
    ok(
      api.GET("/v1/studio/takes", {
        params: { query: { stack_id: t.stack_id, order: "oldest", limit: 200 } },
      }),
    )
      .then((p) => !stop && setStack({ id: t.stack_id, list: p.takes }))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [t.stack_id, t.id]);
  const list = stack?.id === t.stack_id ? stack.list : [];
  // plan 56: Compare with original beside Versions (else in ⋯)
  const compare = takeActions(t).filter((x) => x.id === "take.compare_original");
  if (list.length < 2) return null;
  return (
    <Fold name="Versions">
      <TakeButtons items={compare} />
      <div role="group" aria-label="Versions" className="flex gap-2 overflow-x-auto pb-1">
        {list.map((v) => (
          <button
            key={v.id}
            type="button"
            title={v.title}
            aria-pressed={v.id === t.id}
            onClick={() => onPick(v)}
            className="flex w-14 shrink-0 flex-col gap-1 bg-transparent text-left"
          >
            <Thumb
              take={v}
              badge={false}
              imgClassName={`block aspect-square w-14 rounded-md bg-s1 object-cover ${v.id === t.id ? "outline-2 -outline-offset-2 outline-a1" : ""}`}
            />
            <span className="truncate text-micro text-t2">{versionLabel(v)}</span>
          </button>
        ))}
      </div>
    </Fold>
  );
}

/** A label and its mono value (the mock's .row). */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2.5 text-[13px]">
      <span>{label}</span>
      <span className="mono text-right text-[12px] break-words whitespace-pre-line text-t2">
        {value}
      </span>
    </div>
  );
}

/** The Rename dialog's form (TakeDialogs G14): the title, trimmed; blank can't be saved. */
/** The takes by session (API 1.172; GallerySessions frame 2): a heading per session (a caret, the title, the place
 * pill, the count; it sticks under the header at `top`), its takes under it in the usual grid; a click collapses or
 * expands it (a collapsed session's takes are not drawn), a right-click opens its menu. No session last. */
export function SessionSections({
  takes,
  groups,
  rows,
  shut,
  top,
  onToggle,
  onMenu,
  tile,
}: {
  takes: Take[];
  groups: S<"TakeGroup">[];
  rows: boolean;
  shut: string[];
  top: number;
  onToggle: (key: string) => void;
  onMenu: (e: React.MouseEvent, g: S<"TakeGroup">) => void;
  tile: (t: Take) => React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3.5">
      {sessionSections(takes, groups).map(({ key, group: g, takes: list }) => {
        const open = !shut.includes(key);
        const title = g.session_id ? g.title || "Untitled" : "No session";
        return (
          <section key={key} aria-label={title} className="flex flex-col gap-2.5">
            <button
              type="button"
              aria-expanded={open}
              style={{ top: Math.max(0, top - 16) }}
              className="sticky z-[5] flex h-10 items-center gap-2.5 rounded-[12px_12px_12px_5px] bg-s1 pr-3 pl-2 text-left select-none"
              onClick={() => onToggle(key)}
              onContextMenu={(e) => onMenu(e, g)}
            >
              <ChevronDown
                size={16}
                aria-hidden
                className={`shrink-0 text-t2 transition-transform ${open ? "" : "-rotate-90"}`}
              />
              <b
                className={`truncate font-display text-[15px] leading-5 font-bold ${g.session_id ? "" : "text-t2"}`}
              >
                {title}
              </b>
              {g.place && (
                <span className="shrink-0 rounded-full bg-s4 px-2 text-micro leading-5 font-semibold text-t2">
                  {g.place.kind === "magic" ? "Magic" : "Create"}
                </span>
              )}
              <span className="mono ml-auto text-meta text-t2">{g.count || list.length}</span>
            </button>
            {open && (
              <div
                role="list"
                aria-label={title}
                className={
                  rows
                    ? "grid grid-cols-1 gap-1"
                    : "grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3.5"
                }
              >
                {list.map(tile)}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function RenameForm({
  title,
  onSave,
  onCancel,
}: {
  title: string;
  onSave: (title: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(title);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSave(value.trim());
        } catch (err) {
          setError(message(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        id="take-title"
        aria-label="Title"
        className="in"
        value={value}
        maxLength={200}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
      />
      {/* TakeDialogs G14: the field and the shared footer (RedesignDialogs 4.1) */}
      <div className="mfoot">
        {error && <span className="mfoot-st text-bad">{error}</span>}
        <span className="grow" />
        <button type="button" className="ghost h-key" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="key" disabled={busy || !value.trim()}>
          Save
        </button>
      </div>
    </form>
  );
}
