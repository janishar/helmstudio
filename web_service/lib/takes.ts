// Takes: the gallery's filters, labels and the upload flow (contracts/README.md "Takes, the gallery and uploads").
import { api, ApiError, errorText, ok, type S } from "@/lib/api";
import { clock, safeUrl } from "@/lib/format";
import { audioFormat } from "@/lib/media";
import { optimise, type Limits, type Optimised, type Step } from "@/lib/optimise";
import { actionOffers } from "@/lib/source";
import { prettyModel } from "@/lib/workflow";

type Take = S<"Take">;
type Run = S<"Run">;

/** The gallery's chips: a kind, starred, a source, a place and a batch combine (the API ANDs them); none set is
 * "All". */
export type Filter = {
  /** a take kind, or from API 1.79 a sound class (the audio takes of that class) */
  kind?: S<"TakeKind"> | S<"SoundClass">;
  starred?: boolean;
  /** a TakeSource, or from API 1.126 magic (a filter only: a board's takes and baked clips) */
  source?: S<"TakeSource"> | "magic";
  session_id?: string;
  /** API 1.126: a place's id (Take.place.id: a project, a board or a batch) */
  place?: string;
  batch_id?: string;
  /** API 1.44: the Gallery's sort (absent = newest) */
  order?: "newest" | "oldest" | "starred" | "name" | "longest";
  /** API 1.126: one item per stack (the Stack toggle) */
  stack?: boolean;
  /** API 1.139: one item per name group (the Names switch); (1.172) session: the takes by session, with `groups`. Sent
   * instead of `stack` */
  group?: "none" | "name" | "session";
  /** API 1.126: an opened stack, its members */
  stack_id?: string;
  /** API 1.139: an opened name stack, its members (the takes whose title stacks on this key) */
  name_key?: string;
};

/** The Stack toggle's key (plan 49: on by default, remembered per viewer). */
export const STACK_KEY = "helm.gallery.stack";
/** The Stack names switch's key (API 1.139: on by default, its off remembered per viewer; owner, 2026-12-06). */
export const NAMES_KEY = "helm.gallery.names";
/** View ▾ › Group: Session's key (API 1.172: off by default, remembered per viewer). */
export const SESSIONS_KEY = "helm.gallery.sessions";
/** The collapsed session headings, by session id ("none": No session), on this device (API 1.172). */
export const COLLAPSED_KEY = "helm.gallery.collapsed";

/** The list query for a filter, a search text and a page cursor: only what is set (a blank search is none). */
export function takeQuery(f: Filter, q: string, cursor?: string | null) {
  const text = q.trim().slice(0, 200);
  return {
    ...(f.kind && { kind: f.kind }),
    ...(f.starred && { starred: true }),
    ...(f.source && { source: f.source }),
    ...(f.session_id && { session_id: f.session_id }),
    ...(f.batch_id && { batch_id: f.batch_id }),
    ...(f.place && { place: f.place }),
    ...(f.order && f.order !== "newest" && { order: f.order }),
    ...(f.group && f.group !== "none" && { group: f.group }),
    ...(f.stack && !(f.group && f.group !== "none") && { stack: true }),
    ...(f.stack_id && { stack_id: f.stack_id }),
    ...(f.name_key && { name_key: f.name_key }),
    ...(text && { q: text }),
    ...(cursor && { cursor }),
  };
}

/** An audio take's sound class (API 1.79; voice when it names none, as studio reads takes made before 1.79); undefined
 * for an image, a video or a run output (which carries no class). */
export const soundOf = (t: Take | S<"RunOutput">): S<"SoundClass"> | undefined =>
  t.kind === "audio" && "source" in t ? (t.sound ?? "voice") : undefined;

export { PAGE } from "@/lib/page-sizes";

/** Whether a take is of a kind tab (a take kind or a sound class; none: every kind). */
export const kindFits = (t: Take, k?: Filter["kind"]) => !k || t.kind === k || soundOf(t) === k;

/** Whether a take belongs in the list for this filter (search aside): a new upload joins only a list it fits. */
export const fits = (t: Take, f: Filter) =>
  kindFits(t, f.kind) &&
  (!f.starred || t.starred) &&
  (!f.source ||
    (f.source === "magic"
      ? t.source === "bake" || t.place?.kind === "magic"
      : t.source === f.source && (f.source !== "create" || t.place?.kind !== "magic"))) &&
  (!f.place || t.place?.id === f.place) &&
  (!f.session_id || t.session_id === f.session_id) &&
  (!f.batch_id || t.batch_id === f.batch_id) &&
  (!f.stack_id || t.stack_id === f.stack_id);

/** A page appended to the list; a take already there (it moved while paging) is not repeated. */
export function appendPage(list: Take[], page: Take[]): Take[] {
  const ids = new Set(list.map((t) => t.id));
  return [...list, ...page.filter((t) => !ids.has(t.id))];
}

type Group = S<"TakeGroup">;
/** A group's key: its session id, "none" for the takes with no session (API 1.172). */
export const groupKey = (g: { session_id?: string | null }) => g.session_id ?? "none";

/** A page's groups into the ones read before (API 1.172): a group read again takes its new count and title. */
export function mergeGroups(old: Group[], page: Group[] = []): Group[] {
  const by = new Map(old.map((g) => [groupKey(g), g]));
  for (const g of page) by.set(groupKey(g), g);
  return [...by.values()];
}

/** The takes by session (API 1.172), as the server orders them: a section per session in the order its first take
 * comes (a new take on top brings its session up), No session last; a group not read yet counts 0. */
export function sessionSections(takes: Take[], groups: Group[]) {
  const by = new Map(groups.map((g) => [groupKey(g), g]));
  const out = new Map<string, { key: string; group: Group; takes: Take[] }>();
  for (const t of takes) {
    const key = t.session_id ?? "none";
    let s = out.get(key);
    if (!s) {
      const group = by.get(key) ?? { session_id: t.session_id ?? null, title: "", place: null, count: 0 };
      out.set(key, (s = { key, group, takes: [] }));
    }
    s.takes.push(t);
  }
  const list = [...out.values()];
  return [...list.filter((s) => s.key !== "none"), ...list.filter((s) => s.key === "none")];
}

/** A stack's tile when it stands for more than one take (API 1.126). */
export const stackCount = (t: Take) => (t.stack && t.stack.count > 1 ? t.stack.count : 0);

/** A stack tile's identity: a name stack's (API 1.139) its kind and shared name, spaces and case ignored (a new cover
 * may spell it otherwise); else its stack_id. */
export const tileKey = (t: Take) =>
  t.stack?.name ? `${t.kind}:${t.stack.name.replace(/\s+/g, "").toLowerCase()}` : t.stack_id;

/** A new version (an edit, an upscale, a revoice) into the list: when its stack's tile shows, the tile stays for the
 * caller to read again (the server knows a made cover and the filters' count); else it goes next to its original.
 * Name stacks' tiles (API 1.139) are read again with placeTile instead. */
export function joinStack(list: Take[], made: Take, from: string): Take[] {
  const rest = list.filter((x) => x.id !== made.id);
  if (rest.some((x) => x.stack && !x.stack.name && x.stack_id === made.stack_id)) return rest;
  const j = rest.findIndex((x) => x.id === from) + 1;
  return [...rest.slice(0, j), made, ...rest.slice(j)];
}

/** A name stack's tile read again (API 1.139) into the list: it takes the place of the first of its group's tiles and
 * of `drop` (an old tile, a new take), which go; else it goes after `from`, else on top. No tile (nothing of the group
 * matches now): `drop` just goes. */
export function placeTile(
  list: Take[],
  tile: Take | undefined,
  drop: string[],
  from?: string,
): Take[] {
  const gone = (x: Take) =>
    drop.includes(x.id) ||
    (!!tile && (x.id === tile.id || (!!x.stack && tileKey(x) === tileKey(tile))));
  const at = list.findIndex(gone);
  const rest = list.filter((x) => !gone(x));
  if (!tile) return rest;
  const j = at >= 0 ? at : rest.findIndex((x) => x.id === from) + 1;
  return [...rest.slice(0, j), tile, ...rest.slice(j)];
}

/** The live refresh's first page into the list: new takes and stacks that grew go on top, in the server's order; a
 * stack whose cover changed shows once (its old tile goes; a name stack's by kind and name, API 1.139); a tile whose
 * count changed takes the new one. The same list when nothing changed. */
export function mergeFresh(old: Take[], fresh: Take[]): Take[] {
  const was = new Map(old.map((t) => [t.id, t]));
  const byId = new Map(fresh.map((t) => [t.id, t]));
  const n = (t?: Take) => t?.stack?.count ?? 0;
  const top = fresh.filter((t) => !was.has(t.id) || n(t) > n(was.get(t.id)));
  const up = new Set(top.map((t) => t.id));
  const moved = new Set(top.filter((t) => t.stack && !was.has(t.id)).map(tileKey));
  let changed = top.length > 0;
  const kept = old.flatMap((t) => {
    const f = byId.get(t.id);
    if (up.has(t.id) || (t.stack && moved.has(tileKey(t)))) return ((changed = true), []);
    if (f && n(f) !== n(t)) return ((changed = true), [f]);
    return [t];
  });
  return changed ? [...top, ...kept] : old;
}

/** A tile's name (plan 49): the title up to its first "(", ":" or ",", at most 6 words; the whole title on hover. A
 * joined title ("Board · Block", "… · trimmed 0:30–1:30") keeps its first 30 characters, as a refusal names the take
 * (studio's MediaTake.Name), so the Gallery and the Timeline's toast say the same name. */
export function shortName(title: string): string {
  if (title.includes(" · ")) {
    const r = [...title.trim()];
    return r.length > 30 ? r.slice(0, 30).join("").trimEnd() + "…" : r.join("");
  }
  const cut = title.split(/[(:,]/)[0].replace(/…$/, "").trim();
  return (cut || title).split(/\s+/).slice(0, 6).join(" ");
}

/** What made a take, its place when Take.place (API 1.126) names none. */
const PLACE: Record<S<"TakeSource">, string> = {
  create: "Create",
  pipeline: "Pipeline",
  export: "Timeline",
  upload: "Upload",
  import: "Import",
  frame: "Frame",
  tool: "Tools",
  bake: "Magic",
  mix: "Mixer",
};
export const placeOf = (t: Take) => t.place?.title || (PLACE[t.source] ?? "");

/** Where a place opens: its board, its project in Create or its batch. */
export const placeHref = (p: S<"TakePlace">) =>
  p.kind === "magic"
    ? `/magic?b=${encodeURIComponent(p.id)}`
    : p.kind === "batch"
      ? `/pipelines/batches/${encodeURIComponent(p.id)}`
      : `/?s=${encodeURIComponent(p.id)}`;

/** A place's Open item: "Open board", "Open project" or "Open batch". */
export const placeOpen = (p: S<"TakePlace">) =>
  `Open ${p.kind === "magic" ? "board" : p.kind === "batch" ? "batch" : "project"}`;

/** "14:02" today, "Mon" this week, "3 Nov" this year, else "3 Nov 2025"; "" when unreadable. */
export function shortTime(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d.toDateString() === now.toDateString()) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = (now.getTime() - d.getTime()) / 864e5;
  if (days > 0 && days < 6) return d.toLocaleDateString("en-GB", { weekday: "short" });
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
}

/** A tile's second line (plan 49): place · time. */
export const placeLine = (t: Take, now?: Date) =>
  [placeOf(t), shortTime(t.created_at, now)].filter(Boolean).join(" · ");

/** A voice or sound take's words for its face (plan 49): the first line of its prompt, else its title. */
export const wordsOf = (t: Take) =>
  (t.made_with?.prompt ?? "").trim().split("\n")[0].trim() || t.title;

/** "Qwen Image · Base · int8": the workflow and the weights it used. */
export const templateLine = (m: S<"MadeWith">) =>
  [m.workflow_title, ...prettyModel([m.model?.variant ?? "", m.model?.precision ?? ""])]
    .filter(Boolean)
    .join(" · ");

/** "2752 × 1536 · 43": the size and the seed, either may be missing; "" when neither is known. */
export function sizeSeed(t: Take): string {
  const size = t.width && t.height ? `${t.width} × ${t.height}` : "";
  const seed = t.made_with?.seed;
  return [size, seed == null ? "" : String(seed)].filter(Boolean).join(" · ");
}

/** The value of the first input named `.<name>` ("music.bpm"), if any. */
const inputOf = (m: S<"MadeWith">, name: string) =>
  Object.entries(m.inputs).find(([k]) => k.endsWith(`.${name}`))?.[1];

/** A music take's Song row: "2:10 · 90 BPM · A minor" (BPM and key only when set: Auto is 0 or "auto"). */
/** A take's line under its title (TakeDialogs G1, G3, G6): its kind, length and model ("Video · 5 s · LTX 2.3",
 * "Music · 3:30 · ACE-Step", "Video · 60 s · Uploaded"). */
export function metaLine(t: Take): string {
  const sound = soundOf(t);
  const kind = sound
    ? sound[0].toUpperCase() + sound.slice(1)
    : t.kind[0].toUpperCase() + t.kind.slice(1);
  const length = t.video
    ? `${+t.video.duration_s.toFixed(1)} s`
    : t.audio
      ? clock(t.audio.duration_s)
      : t.width && t.height
        ? `${t.width} × ${t.height}`
        : "";
  const m = t.made_with;
  const from = m
    ? templateLine(m).split(" · ")[0]
    : t.source === "tool"
      ? "Edited"
      : t.source === "upload"
        ? "Uploaded"
        : "";
  return [kind, length, from].filter(Boolean).join(" · ");
}

export function songLine(t: Take): string {
  const m = t.made_with;
  const bpm = m && inputOf(m, "bpm");
  const key = m && inputOf(m, "key");
  return [
    t.audio && clock(t.audio.duration_s),
    typeof bpm === "number" && bpm > 0 && `${bpm} BPM`,
    typeof key === "string" && key && key !== "auto" && key,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A song's lyrics as typed, or "" (none, or Instrumental on). */
export function lyricsOf(t: Take): string {
  const m = t.made_with;
  if (!m || inputOf(m, "instrumental") === true) return "";
  const l = inputOf(m, "lyrics");
  return typeof l === "string" ? l.trim() : "";
}

/** The album cover's gradients (docs/mock/CreateMusicSound.dc.html frame 7): three stops, light to dark. */
const COVERS = [
  ["#3b4f7a", "#6a4c93", "#1f2340"],
  ["#e0a44a", "#a5582c", "#3d2414"],
  ["#ff5f8f", "#7a2fb8", "#1a1240"],
  ["#4fb7a0", "#2c6f7a", "#122630"],
  ["#f07a5a", "#b03a5b", "#2a1030"],
  ["#8fb86a", "#4c7a3a", "#16261a"],
  ["#6ab0f0", "#3a5fb0", "#141c3a"],
  ["#d0a0e0", "#8a4fa0", "#2a1436"],
];

/** A music take's cover gradient, picked in the client from a hash of its prompt (else its title): the same song
 * always gets the same cover (plan 38 44.10.9). */
export function coverOf(t: Take): string {
  return coverFor(t.made_with?.prompt || t.title);
}

/** The album cover's gradient for a text (a music take's prompt or title; a Magic music block's style). */
export function coverFor(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  const [a, b, c] = COVERS[Math.abs(h) % COVERS.length];
  return `linear-gradient(150deg, ${a}, ${b} 55%, ${c})`;
}

/** The edits an audio take's offers carry as their `action` (API 1.79, offers by class), in the menu's order. */
const EDITS = ["Repaint", "Cover", "Vary", "Extend"];

/** Plan 65: an SVG take (an image with `format: svg`: its sanitised .svg beside the PNG poster, Take.svg). */
export const isSvg = (t: { format?: string | null }) => t.format === "svg";

/** An SVG take's text (its signed .svg link, read same-origin). */
export async function svgText(t: Pick<Take, "svg">): Promise<string> {
  const u = safeUrl(t.svg?.url);
  if (!u) throw new Error("No SVG");
  const r = await fetch(u);
  if (!r.ok) throw new Error(`SVG: ${r.status}`);
  return r.text();
}

/** The image action lifted to the top level (ImageToSvgBoard SV3: To SVG… after Upscale…). */
export const TO_SVG = "To SVG";

/** A take's offers split for its menu and panel: an audio take's edits (docs/mock/CreateMusicSound.dc.html frame 6:
 * Repaint, Cover or Vary, Extend: one offer per action), an image's To SVG (plan 65; none on an SVG take), and the
 * rest, under Use in. Video: all under Use in. */
export function splitOffers(t: Take, offers: S<"TakeOffer">[]) {
  if (t.kind === "image") {
    // the real pack's before the echo fake (studio lists by id: echo-to-svg first), as Upscale picks
    const svg =
      offers.find((o) => o.action === TO_SVG && o.family !== "echo") ??
      offers.find((o) => o.action === TO_SVG);
    return {
      edits: svg && !isSvg(t) ? [svg] : [],
      rest: offers.filter((o) => o.action !== TO_SVG),
    };
  }
  if (t.kind !== "audio") return { edits: [], rest: offers };
  // the take's own family's edit first, else YuE2's (plan 69: Cover… on a MiniMax take opens YuE2 Cover)
  const own = offers.find((o) => o.workflow_id === t.made_with?.workflow_id)?.family;
  const by = actionOffers(offers, EDITS, own);
  const edits = EDITS.flatMap((a) => by[a] ?? []);
  // every edit offer stays out of Use in (a second family's Repaint too), as on Create's menu
  return { edits, rest: offers.filter((o) => !o.action || !EDITS.includes(o.action)) };
}

/** The sound take a video was made with (MMAudio: the other take of its run; Save with the video: its audio parent),
 * among `takes`; Sound only opens it. */
export const soundTakeOf = (t: Take, takes: Take[]) =>
  t.kind !== "video"
    ? undefined
    : takes.find(
        (x) =>
          x.kind === "audio" &&
          x.id !== t.id &&
          ((!!t.run_id && x.run_id === t.run_id) || t.parents.includes(x.id)),
      );

/** What the strip under Create's stage shows, newest first: the session's takes and the runs that have none to show
 * (still working, failed or stopped). A finished run is shown by its takes; until they are loaded, by itself. */
export type StripItem = { take: Take; run?: undefined } | { run: Run; take?: undefined };
export function stripItems(runs: Run[], takes: Take[]): StripItem[] {
  const covered = new Set(takes.map((t) => t.run_id));
  const items: { at: string; item: StripItem }[] = [
    ...takes.map((take) => ({ at: take.created_at, item: { take } })),
    ...runs
      .filter((r) => r.status !== "succeeded" || (!covered.has(r.id) && r.outputs.length > 0))
      .map((run) => ({ at: run.created_at, item: { run } })),
  ];
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).map((x) => x.item);
}

/** The types and the size an upload may have (UploadCreate; audio from 1.19, m4a from 1.38). */
export const UPLOAD_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export const AUDIO_TYPES = ["audio/wav", "audio/mpeg", "audio/mp4", "audio/flac"] as const;
/** A file input's accept for audio: the types and the extensions browsers may not type. */
export const AUDIO_ACCEPT = [...AUDIO_TYPES, ".wav", ".mp3", ".m4a", ".flac"].join(",");
/** API 1.152: the videos a browser may upload (converted to H.264 MP4 when they are not one). */
export const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export const VIDEO_ACCEPT = [...VIDEO_TYPES, ".mp4", ".mov", ".webm", ".m4v"].join(",");
export const MAX_UPLOAD = 52_428_800;
/** API 1.159: audio up to 300 MB (a 600 s 48 kHz stereo float WAV). */
export const MAX_AUDIO_UPLOAD = 314_572_800;
export const MAX_VIDEO_UPLOAD = 2_147_483_648;
export const MAX_AUDIO_S = 600;

/** The upload type of a file: browsers name wav, mp3 and m4a several ways (audio/x-wav, audio/mp3, audio/x-m4a). */
export function typeOf(f: { type: string; name?: string }): string {
  const ext = f.name?.split(".").pop()?.toLowerCase();
  if (/^audio\/(x-|vnd\.)?wave?$/.test(f.type) || (!f.type && ext === "wav")) return "audio/wav";
  if (/^audio\/(mpeg|mp3|x-mpeg)$/.test(f.type) || (!f.type && ext === "mp3")) return "audio/mpeg";
  if (/^audio\/(x-)?(m4a|mp4)$/.test(f.type) || (!f.type && ext === "m4a")) return "audio/mp4";
  if (/^audio\/(x-)?flac$/.test(f.type) || (!f.type && ext === "flac")) return "audio/flac";
  if (f.type === "video/x-m4v" || (!f.type && (ext === "mp4" || ext === "m4v"))) return "video/mp4";
  if (!f.type && ext === "mov") return "video/quicktime";
  if (!f.type && ext === "webm") return "video/webm";
  return f.type;
}
export const isAudio = (type: string) => (AUDIO_TYPES as readonly string[]).includes(type);
export const isVideo = (type: string) => (VIDEO_TYPES as readonly string[]).includes(type);

/** Why a file can't be uploaded (worded like studio_service's 422), or null. `audio` false: images only; `video` (API
 * 1.152) too. The type is the dropped file's; the cap is checked on the file that uploads, once optimised
 * (`checkSize`). */
export function checkFile(
  f: { type: string; size: number; name?: string },
  audio = false,
  video = false,
) {
  const t = typeOf(f);
  if (
    !(UPLOAD_TYPES as readonly string[]).includes(t) &&
    !(audio && isAudio(t)) &&
    !(video && isVideo(t))
  )
    return video
      ? "only png, jpeg and webp images, wav, mp3, m4a and flac audio or mp4, mov and webm video can be uploaded"
      : audio
        ? "only png, jpeg and webp images or wav, mp3, m4a and flac audio can be uploaded"
        : "only png, jpeg and webp images can be uploaded";
  if (f.size < 1) return "file is empty";
  return null;
}
/** The cap on the file that uploads: 50 MB, audio (API 1.159) 300 MB, a video (API 1.152) 2 GB. */
export function checkSize(b: Blob, type = "") {
  if (type === "video/mp4") return b.size > MAX_VIDEO_UPLOAD ? "file is larger than 2 GB" : null;
  if (isAudio(type)) return b.size > MAX_AUDIO_UPLOAD ? "audio is larger than 300 MB" : null;
  return b.size > MAX_UPLOAD ? "file is larger than 50 MB" : null;
}

/** A pending upload's state (docs/mock/UploadOptimise.dc.html): optimising (a fraction for audio, none for an
 * image), then uploading; `line` is the tile's mono line ("6000 × 4000", "12.4 → 1.9 MB · WebP", "as is"). */
export type UploadProgress = { step: "optimising" | "uploading"; f?: number; line?: string };
export const UPLOAD_START: UploadProgress = { step: "optimising" };
/** "Optimising…", "Optimising 62%", "Uploading 48%". */
export const progressText = (p: UploadProgress) =>
  p.step === "uploading"
    ? `Uploading ${Math.round((p.f ?? 0) * 100)}%`
    : p.f === undefined
      ? "Optimising…"
      : `Optimising ${Math.round(p.f * 100)}%`;

let limits: Promise<Limits> | null = null;
/** GET /v1/studio/uploads/limits, once per page session; the upload cap's side when it can't be read (no scaling). */
export function uploadLimits(): Promise<Limits> {
  limits ??= ok(api.GET("/v1/studio/uploads/limits")).catch(() => {
    limits = null;
    return { image_max_side: 16384 };
  });
  return limits;
}

/** An m4a's length from its moov's mvhd box (version 0 or 1), reading only the box headers and mvhd by slice: for
 * Apple Lossless, which Chrome can't decode (the server converts it to FLAC). Rejects when there is none. */
export async function mp4Duration(file: Blob): Promise<number> {
  const bytes = async (a: number, n: number) => new DataView(await file.slice(a, a + n).arrayBuffer());
  for (let at = 0; at + 8 <= file.size; ) {
    const h = await bytes(at, 16);
    const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => h.getUint8(i)));
    let size = h.getUint32(0);
    if (size === 1) size = Number(h.getBigUint64(8));
    else if (size === 0) size = file.size - at;
    if (size < 8) break;
    if (type === "moov") {
      // mvhd is moov's first child; the header needs 8 + 4 + up to 28 bytes
      const m = await bytes(at + 8, 44);
      if (m.byteLength >= 8 && String.fromCharCode(m.getUint8(4), m.getUint8(5), m.getUint8(6), m.getUint8(7)) === "mvhd") {
        const v1 = m.getUint8(8) === 1;
        const scale = m.getUint32(v1 ? 28 : 20);
        const dur = v1 ? Number(m.getBigUint64(32)) : m.getUint32(24);
        if (scale > 0 && dur > 0) return dur / scale;
      }
      break;
    }
    at += size;
  }
  throw new Error("could not read the audio's length");
}

/** An audio file's length as this browser decodes it, else (an m4a it can't decode) from its mvhd box (studio
 * records it; the runner reads the file itself). */
export function audioDuration(file: Blob): Promise<number> {
  return decodedDuration(file).catch((e: unknown) =>
    mp4Duration(file).catch(() => {
      throw e;
    }),
  );
}

function decodedDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (f: () => void) => {
      URL.revokeObjectURL(url);
      f();
    };
    a.preload = "metadata";
    a.onloadedmetadata = () =>
      done(() =>
        Number.isFinite(a.duration) && a.duration > 0
          ? resolve(a.duration)
          : reject(new Error("could not read the audio's length")),
      );
    a.onerror = () => done(() => reject(new Error("could not read the audio's length")));
    a.src = url;
  });
}

/** The three calls of an upload; the defaults go through the BFF and the signed link. */
export type UploadIO = {
  create: (body: S<"UploadCreate">) => Promise<S<"Upload">>;
  put: (
    url: string,
    file: Blob,
    contentType: string,
    onProgress: (f: number) => void,
    signal?: AbortSignal,
  ) => Promise<void>;
  complete: (takeId: string) => Promise<Take>;
  /** an audio file's length in seconds */
  duration: (file: Blob) => Promise<number>;
  /** the file that uploads (lib/optimise.ts) */
  optimise: (
    file: Blob,
    type: string,
    onStep: (s: Step) => void,
    signal?: AbortSignal,
  ) => Promise<Optimised>;
};

/** PUTs the bytes to a signed link with XHR (fetch has no upload progress); `onProgress` gets 0..1; the signal
 * aborts it. */
export function xhrPut(
  url: string,
  file: Blob,
  contentType: string,
  onProgress: (f: number) => void,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest();
    signal?.addEventListener("abort", () => x.abort(), { once: true });
    x.onabort = () => reject(signal?.reason ?? new DOMException("stopped", "AbortError"));
    x.open("PUT", url);
    x.setRequestHeader("Content-Type", contentType);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let body: unknown = null;
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      reject(new ApiError(x.status, errorText(x.status, body)));
    };
    x.onerror = () => reject(new ApiError(0, "The upload was interrupted. Try again."));
    if (signal?.aborted) return reject(signal.reason);
    x.send(file);
  });
}

const defaultIO: UploadIO = {
  create: (body) => ok(api.POST("/v1/studio/uploads", { body })),
  put: xhrPut,
  complete: (id) =>
    ok(api.POST("/v1/studio/uploads/{take_id}/complete", { params: { path: { take_id: id } } })),
  duration: audioDuration,
  optimise: async (file, type, onStep, signal) =>
    optimise(file, type, await uploadLimits(), onStep, signal),
};

export type UploadOptions = {
  /** audio too (a wav, mp3, m4a or flac) */
  audio?: boolean;
  /** API 1.152: video too (mp4, mov, webm; converted to H.264 MP4 when it is not one) */
  video?: boolean;
  /** a voice clip for cloning (the voice picker's Clone from a clip): never converted, the clone reads the WAV */
  asIs?: boolean;
  /** × on the pending tile: stops the optimising or the PUT (an AbortError) */
  signal?: AbortSignal;
  /** API 1.79: an audio file's class (the Gallery filter it came from); absent = voice; never sent for an image */
  sound?: S<"SoundClass">;
};

/** Uploads one image (or, with `audio`, a wav, mp3, m4a or flac with its length read here), the one way the browser
 * uploads media: checks its type, optimises it (contracts/README.md, Optimised uploads; `asIs`: not), checks the
 * size of what uploads, starts the upload, PUTs the bytes to the signed link (same-origin path, see safeUrl) and
 * completes it. Throws an Error fit to show, or the signal's AbortError. */
export async function uploadFile(
  file: File,
  onProgress: (p: UploadProgress) => void,
  io: UploadIO = defaultIO,
  { audio = false, video = false, asIs = false, signal, sound }: UploadOptions = {},
): Promise<Take> {
  const bad = checkFile(file, audio, video);
  if (bad) throw new Error(bad);
  const type = typeOf(file);
  let duration_s: number | undefined;
  if (isAudio(type)) {
    duration_s = await io.duration(file).catch(() => {
      throw new Error(`not a valid ${audioFormat(type)} file`);
    });
    if (duration_s > MAX_AUDIO_S) throw new Error(`audio is longer than ${MAX_AUDIO_S} s`);
  }
  signal?.throwIfAborted();
  const out =
    asIs && isAudio(type)
      ? { blob: file, type, line: type === "audio/wav" ? "voice clip · kept as WAV" : "as is" }
      : await io.optimise(file, type, (s) => onProgress({ step: "optimising", ...s }), signal);
  const big = checkSize(out.blob, out.type);
  if (big) throw new Error(big);
  const v = out.video;
  if (isVideo(type) && !v) throw new Error("not a valid video file");
  signal?.throwIfAborted();
  const up = await io.create({
    filename: file.name.slice(0, 255) || "upload",
    content_type: out.type as S<"UploadCreate">["content_type"],
    bytes: out.blob.size,
    ...(duration_s !== undefined && { duration_s }),
    ...(sound && isAudio(type) && { sound }),
    ...(v && {
      width: v.width,
      height: v.height,
      video: {
        duration_s: v.duration_s,
        fps: v.fps,
        frames: v.frames,
        has_audio: v.has_audio,
        poster: {
          content_type: v.poster.type as "image/webp",
          bytes: v.poster.size,
          width: v.poster_width,
          height: v.poster_height,
        },
      },
    }),
  });
  const url = safeUrl(up.upload_url);
  const posterUrl = v && safeUrl(up.poster_upload_url);
  if (!url || (v && !posterUrl)) throw new Error("The server gave an unusable upload link.");
  onProgress({ step: "uploading", f: 0, line: out.line });
  // The poster first: it is small, and its link expires 15 minutes after the upload is created.
  if (v && posterUrl) await io.put(posterUrl, v.poster, v.poster.type, () => undefined, signal);
  await io.put(
    url,
    out.blob,
    up.content_type,
    (f) => onProgress({ step: "uploading", f, line: out.line }),
    signal,
  );
  return io.complete(up.take_id);
}
